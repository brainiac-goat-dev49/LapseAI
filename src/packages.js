// npm, in the browser, onto the container's own disk.
//
// A container is a real machine as far as this app is concerned, and a machine
// you cannot install anything on is a toy. So `npm install lodash` in a
// container's shell does what it says: the registry is asked what the package is
// and where its tarball lives, the tarball is fetched (through the same
// CORS-free fetch the shell's `curl` uses), gunzipped, un-tarred, and the files
// are written under `/node_modules/<name>` in that container's filesystem —
// where the sandbox's `require()`, the file manager, the editor and the agent
// can all see them like any other file.
//
// No bundler, no node, no node_modules-in-the-cloud service: the pieces that
// make npm work in a browser are the registry's JSON API, gzip (fflate) and the
// tar format, which is 60 lines of reader below.
//
//   const npm = createNpm({ fetchish, vfs, log });
//   await npm.install(["lodash@4"], { cwd: "/srv/site" });

import { joinPath, dirnameOf } from "./vfs.js";

const REGISTRY = "https://registry.npmjs.org";
const DEFAULT_MODULES = "/node_modules";

// Big enough for a real project's dependencies; small enough that a typo cannot
// silently fill the browser's storage quota.
const MAX_PACKAGES = 60;
const MAX_FILES = 24000;
const MAX_BYTES = 32 * 1024 * 1024;

let fflateP = null;
const loadFflate = () => (fflateP = fflateP || import("https://esm.sh/fflate@0.8.2"));

// ---------------------------------------------------------------- spec parsing
// Accepts the forms people actually type: name, name@1.2.3, @scope/name@^2,
// and a tarball URL.
export function parseSpec(spec){
  const s = String(spec == null ? "" : spec).trim();
  if (/^https?:\/\//i.test(s)) return { url: s, name: "", range: "" };
  const at = s.lastIndexOf("@");
  if (at > 0) return { name: s.slice(0, at), range: s.slice(at + 1) || "latest", url: "" };
  return { name: s, range: "latest", url: "" };
}

// ---------------------------------------------------------------- semver
// Enough of the range grammar that real-world installs work: `4`, `4.1`,
// `^1.2.3`, `~0.8`, `>=1 <2`, `1.2.x`, `*`, `1.2.3 - 2.0.0`, `a || b`, and the
// dist-tags (`latest`, `next`). Ranges stay honest about prereleases: a
// prerelease only matches when the range itself names a prerelease.
function vparts(v){
  const s = String(v == null ? "" : v).trim().replace(/^[v=]+/, "");
  const core = s.split("+")[0];
  const dash = core.indexOf("-");
  const nums = (dash === -1 ? core : core.slice(0, dash)).split(".").map(n => parseInt(n, 10) || 0);
  return { nums: [nums[0] || 0, nums[1] || 0, nums[2] || 0], pre: dash === -1 ? "" : core.slice(dash + 1) };
}
function cmpV(a, b){
  const A = vparts(a), B = vparts(b);
  for (let i = 0; i < 3; i++) if (A.nums[i] !== B.nums[i]) return A.nums[i] < B.nums[i] ? -1 : 1;
  if (A.pre === B.pre) return 0;
  if (!A.pre) return 1;
  if (!B.pre) return -1;
  return A.pre < B.pre ? -1 : 1;
}
function isPre(v){ return !!vparts(v).pre; }
// `1.2` means "1.2.x" and `1.2.3` means exactly 1.2.3 — the same x-range reading
// npm uses, which is why `npm install chalk@4` finds 4.1.2.
function xrange(nodes){
  if (nodes.length === 1) return v => vparts(v).nums[0] === nodes[0];
  return v => vparts(v).nums[0] === nodes[0] && vparts(v).nums[1] === nodes[1];
}
// One comparator → a predicate.
function comparator(text){
  const t = String(text).trim();
  if (!t || t === "*" || t === "x" || t === "X") return () => true;
  const m = /^(>=|<=|>|<|=|\^|~)?\s*v?([0-9][^\s]*)$/.exec(t);
  if (!m) return () => true;
  const op = m[1] || "";
  const parts = m[2].split(".");
  const nodes = [];
  for (const p of parts) { if (/^\d+$/.test(p)) nodes.push(parseInt(p, 10)); else break; }
  if (!nodes.length) return () => true;
  const wild = nodes.length < parts.length || /^[xX*]$/.test(parts[parts.length - 1] || "");
  const n = nodes.length;
  const base = [nodes[0] || 0, nodes[1] || 0, nodes[2] || 0].join(".");
  if (op === "^") {
    // ^1.2.3 → >=1.2.3 <2.0.0; ^0.2.3 → >=0.2.3 <0.3.0; ^0.0.3 → exactly 0.0.3
    if (nodes[0] > 0 || n === 1) return v => cmpV(v, base) >= 0 && vparts(v).nums[0] === nodes[0];
    if (nodes[1] > 0 || n === 2) return v => cmpV(v, base) >= 0 && vparts(v).nums[0] === 0 && vparts(v).nums[1] === nodes[1];
    return v => cmpV(v, base) === 0;
  }
  if (op === "~") {
    if (n === 1) return v => cmpV(v, base) >= 0 && vparts(v).nums[0] === nodes[0];
    return v => cmpV(v, base) >= 0 && vparts(v).nums[0] === nodes[0] && vparts(v).nums[1] === nodes[1];
  }
  if (op === ">") return v => cmpV(v, base) > 0;
  if (op === ">=") return v => cmpV(v, base) >= 0;
  if (op === "<") return v => cmpV(v, base) < 0;
  if (op === "<=") return v => cmpV(v, base) <= 0;
  if (n >= 3 && !wild) return v => cmpV(v, base) === 0;
  return xrange(nodes);
}
function rangePred(range){
  const text = String(range == null ? "" : range).trim();
  if (!text || text === "*" || text === "x" || text === "latest") return { any: true, pre: false, pass: () => true };
  const hyphen = /^([0-9][^\s]*)\s+-\s+([0-9][^\s]*)$/.exec(text);
  const clauses = hyphen ? [">=" + hyphen[1] + " <=" + hyphen[2]] : text.split("||");
  const tests = clauses.map(cl => {
    const fns = String(cl).trim().split(/\s+/).filter(Boolean).map(comparator);
    return v => fns.every(f => f(v));
  });
  const hasPre = /[0-9]-[a-z0-9]/i.test(text) || /(alpha|beta|rc|next|canary|dev|experimental)/i.test(text);
  return { any: false, pre: hasPre, pass: v => tests.some(f => f(v)) };
}
// Highest version in `versions` (a map from the registry's version key to its
// manifest) that satisfies `range`.
function maxSatisfying(versions, range){
  const pred = rangePred(range);
  let best = null;
  for (const v of Object.keys(versions || {})) {
    if (isPre(v) && !pred.pre) continue;
    if (!pred.pass(v)) continue;
    if (!versions[v] || !versions[v].dist) continue;
    if (!best || cmpV(v, best) > 0) best = v;
  }
  return best;
}
// The nearest versions to what was asked for, for the "no match" message: the
// releases just above and below the range, rather than a random slice.
function nearVersions(versions, range){
  const all = Object.keys(versions || {}).filter(v => !isPre(v) && versions[v] && versions[v].dist);
  all.sort(cmpV);
  const pred = rangePred(range);
  if (!all.length) return [];
  const mid = all.findIndex(pred.pass);
  if (mid !== -1) return all.slice(mid, mid + 6);
  const nodes = String(range).replace(/^[^0-9]*/, "").split(".").map(n => parseInt(n, 10) || 0);
  const target = nodes.join(".");
  let i = all.findIndex(v => cmpV(v, target) > 0);
  if (i === -1) i = all.length - 1;
  return all.slice(Math.max(0, i - 4), i + 3);
}

// ---------------------------------------------------------------- tar reader
// ustar. Files, directories and the long-name extension; symlinks are recorded
// but not followed (a package that links outside its own tree is not something
// to silently materialise).
function readTar(u8){
  const td = new TextDecoder();
  const out = [];
  let off = 0;
  const str = (b, from, to) => td.decode(b.subarray(from, to)).replace(/\0[\s\S]*$/, "");
  while (off + 512 <= u8.length) {
    const hdr = u8.subarray(off, off + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) if (hdr[i] !== 0) { allZero = false; break; }
    if (allZero) break;
    const size = parseInt(str(hdr, 124, 136).trim(), 8) || 0;
    const type = String.fromCharCode(hdr[156]) || "0";
    const prefix = str(hdr, 345, 500);
    let name = str(hdr, 0, 100);
    if (prefix) name = prefix + "/" + name;
    const body = u8.subarray(off + 512, off + 512 + size);
    if (type === "0" || type === "\0" || type === "7") out.push({ name, size, type: "file", bytes: body });
    else if (type === "5") out.push({ name, size: 0, type: "dir" });
    else if (type === "2") out.push({ name, size, type: "link", target: str(hdr, 157, 257) });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

// Everything inside a tarball lives under a top-level directory (npm uses
// `package/`); stripping it is what makes `/node_modules/<name>` come out right.
function stripTop(entries){
  const first = entries.find(e => e.name.includes("/"));
  if (!first) return entries;
  const top = first.name.split("/")[0] + "/";
  if (!entries.every(e => e.name.startsWith(top))) return entries;
  return entries.map(e => Object.assign({}, e, { name: e.name.slice(top.length) })).filter(e => e.name);
}

const guessMime = (p) => /\.js$/.test(p) ? "text/javascript"
  : /\.json$/.test(p) ? "application/json"
  : /\.css$/.test(p) ? "text/css"
  : /\.html?$/.test(p) ? "text/html"
  : /\.(md|markdown|txt)$/.test(p) ? "text/plain"
  : /\.svg$/.test(p) ? "image/svg+xml"
  : "application/octet-stream";

const isTexty = (p) => /\.(js|mjs|cjs|jsx|ts|json|css|html?|md|markdown|txt|yml|yaml|svg|map|d\.ts|csv|xml)$/i.test(p);

// ---------------------------------------------------------------- the installer
export function createNpm(deps){
  const { fetchish, vfs, log } = deps;
  // Where packages land: `<cwd>/node_modules` by default (the shell passes the
  // directory it is in, the way npm does), or one fixed tree for the whole
  // machine when nothing else makes sense.
  const MODULES = deps.modules || DEFAULT_MODULES;
  const LOCK = MODULES + "/.lapse-lock.json";
  const say = (m) => { try { if (log) log(m); } catch(e){} };

  function lock(){
    try { return JSON.parse(vfs.readText(LOCK)) || {}; } catch(e){ return {}; }
  }
  function saveLock(l){
    try { vfs.write(LOCK, JSON.stringify(l, null, 2) + "\n"); } catch(e){}
  }

  async function getJson(url){
    const r = await fetchish(url);
    if (!r || r.error) throw new Error(r && r.error ? r.error : "fetch failed");
    const text = r.textOk ? r.text : (r.bytes ? new TextDecoder().decode(r.bytes) : "");
    try { return JSON.parse(text); }
    catch(e){ throw new Error("registry returned non-JSON for " + url + " (" + (text || "").slice(0, 80) + ")"); }
  }
  async function getBytes(url){
    const r = await fetchish(url);
    if (!r || r.error) throw new Error(r && r.error ? r.error : "fetch failed");
    if (r.bytes) return r.bytes instanceof Uint8Array ? r.bytes : new Uint8Array(r.bytes);
    return new TextEncoder().encode(String(r.text || ""));
  }

  // One package by name (+ a range/version), straight from the registry.
  const REGISTRY_BASE = String(deps.registry || REGISTRY).replace(/\/+$/, "");
  const regUrl = (name) => REGISTRY_BASE + "/" + encodeURIComponent(name).replace(/%40/g, "@");
  async function metadata(name, range){
    const want = String(range || "latest").trim();
    if (want === "latest" || want === "*" || want === "") {
      const doc = await getJson(regUrl(name) + "/latest");
      return { name: doc.name || name, version: doc.version, tarball: doc.dist && doc.dist.tarball, deps: doc.dependencies || {}, doc };
    }
    const doc = await getJson(regUrl(name));
    const versions = doc.versions || {};
    const tags = doc["dist-tags"] || {};
    let resolved = null;
    if (tags[want]) resolved = tags[want];
    else if (versions[want] && versions[want].dist) resolved = want;
    else resolved = maxSatisfying(versions, want);
    if (!resolved || !versions[resolved]) {
      const near = nearVersions(versions, want);
      throw new Error("no version of " + name + " matches \"" + want + "\"" +
        (Object.keys(tags).length ? " (tags: " + Object.keys(tags).map(t => t + "=" + tags[t]).join(", ") + ")" : "") +
        (near.length ? " — nearby versions: " + near.join(", ") : ""));
    }
    const pick = versions[resolved];
    return { name: pick.name || name, version: pick.version, tarball: pick.dist && pick.dist.tarball, deps: pick.dependencies || {}, doc: pick, tags };
  }

  // Write a package's files under /node_modules/<name>, returning the manifest
  // entry. `spec` may carry a tarball URL instead of a name.
  async function unpack(spec, meta, opts){
    const into = MODULES + "/" + spec.name;
    say("npm: " + spec.name + "@" + meta.version + " — downloading");
    const raw = await getBytes(meta.tarball);
    const { gunzipSync, decompressSync } = await loadFflate();
    let tar;
    try { tar = gunzipSync(raw); }
    catch(e){ try { tar = decompressSync(raw); } catch(e2){ throw new Error("not a gzipped tarball: " + meta.tarball); } }
    const entries = stripTop(readTar(tar));
    if (!entries.length) throw new Error("empty tarball: " + meta.tarball);
    let files = 0, bytes = 0, skipped = 0;
    await vfs.mkdir(into);
    for (const e of entries) {
      if (e.type === "link") { skipped++; continue; }
      const path = into + "/" + e.name;
      if (e.type === "dir") { try { await vfs.mkdir(path); } catch(err){} continue; }
      if (bytes + e.size > (opts.maxBytes || MAX_BYTES)) throw new Error("package too large for this machine's storage (" + fmt(bytes + e.size) + ")");
      bytes += e.size;
      files++;
      if (files > (opts.maxFiles || MAX_FILES)) throw new Error("package has too many files (> " + (opts.maxFiles || MAX_FILES) + ")");
      try {
        if (isTexty(e.name)) await vfs.write(path, new TextDecoder().decode(e.bytes));
        else await vfs.write(path, e.bytes);
      } catch(err){ skipped++; }
    }
    // The tarball's own package.json is authoritative; keep the resolved version
    // in it so `ls node_modules` and a re-install agree.
    try {
      const pj = JSON.parse(vfs.readText(into + "/package.json"));
      pj._lapse = { resolved: meta.tarball, version: meta.version, installed: new Date().toISOString() };
      await vfs.write(into + "/package.json", JSON.stringify(pj, null, 2) + "\n");
    } catch(e){}
    say("npm: " + spec.name + "@" + meta.version + " — " + files + " files, " + fmt(bytes) +
        (skipped ? ", " + skipped + " skipped" : ""));
    return { name: spec.name, version: meta.version, tarball: meta.tarball, deps: meta.deps || {}, files, bytes, skipped };
  }

  // npm install [specs] — resolves, installs, then installs the dependencies of
  // everything installed, breadth first, skipping what is already at the wanted
  // version. Depth is bounded by the package count so a circular graph cannot
  // loop.
  async function install(specs, opts){
    opts = opts || {};
    const l = lock();
    const wanted = (specs && specs.length ? specs : await fromPackageJson()) .map(parseSpec)
      .filter(s => s.url || s.name);
    if (!wanted.length) throw new Error("nothing to install — name a package, or add dependencies to package.json");
    const done = [];
    const queue = wanted.slice();
    const seen = new Set();
    while (queue.length) {
      const spec = queue.shift();
      const key = spec.url ? spec.url : spec.name + "@" + spec.range;
      if (seen.has(key)) continue;
      seen.add(key);
      if (done.length >= (opts.maxPackages || MAX_PACKAGES)) {
        say("npm: stopping at " + done.length + " packages (install the rest by name if you need them)");
        break;
      }
      let meta;
      if (spec.url) {
        // A tarball URL — an uploaded package, a release asset, a mirror.
        const name = opts.as || (spec.url.split("/").pop() || "package").replace(/\.(tgz|tar\.gz)$/i, "").replace(/^[^a-z0-9]*/i, "") || "package";
        spec.name = name;
        say("npm: " + spec.url + " — fetching tarball");
        const raw = await getBytes(spec.url);
        const { gunzipSync } = await loadFflate();
        let tar; try { tar = gunzipSync(raw); } catch(e){ tar = raw; }
        const inner = stripTop(readTar(tar));
        const pjEntry = inner.find(e => e.name === "package.json");
        let pjName = name, pjVer = "0.0.0", pjDeps = {};
        if (pjEntry) { try { const pj = JSON.parse(new TextDecoder().decode(pjEntry.bytes)); pjName = pj.name || name; pjVer = pj.version || "0.0.0"; pjDeps = pj.dependencies || {}; } catch(e){} }
        spec.name = pjName;
        meta = { name: pjName, version: pjVer, tarball: spec.url, deps: pjDeps, tar: raw, pre: inner };
      } else {
        const have = l[spec.name];
        if (have && !opts.force && (spec.range === "latest" || have.version === spec.range ||
            (!!have.version && rangePred(spec.range).pass(have.version)))) {
          done.push({ name: spec.name, version: have.version, tarball: have.tarball, deps: {}, files: 0, bytes: 0, unchanged: true });
          for (const d of Object.keys(have.deps || {})) queue.push({ name: d, range: have.deps[d], url: "" });
          continue;
        }
        meta = await metadata(spec.name, spec.range);
      }
      const entry = meta.pre
        ? await writeEntries(spec.name, meta, opts)
        : await unpack(spec, meta, opts);
      done.push(entry);
      l[spec.name] = { version: entry.version, tarball: entry.tarball, deps: entry.deps || {} };
      saveLock(l);
      for (const [d, r] of Object.entries(entry.deps || {})) queue.push(parseSpec(d + "@" + r));
    }
    return { installed: done, lock: l };
  }

  // The URL path: the tarball bytes are already in hand.
  async function writeEntries(name, meta, opts){
    const into = MODULES + "/" + name;
    await vfs.mkdir(into);
    let files = 0, bytes = 0;
    for (const e of meta.pre) {
      if (e.type !== "file") continue;
      const path = into + "/" + e.name;
      bytes += e.size; files++;
      try {
        if (isTexty(e.name)) await vfs.write(path, new TextDecoder().decode(e.bytes));
        else await vfs.write(path, e.bytes);
      } catch(err){}
    }
    try {
      const pj = JSON.parse(vfs.readText(into + "/package.json"));
      pj._lapse = { resolved: meta.tarball, version: meta.version, installed: new Date().toISOString() };
      await vfs.write(into + "/package.json", JSON.stringify(pj, null, 2) + "\n");
    } catch(e){}
    say("npm: " + name + "@" + meta.version + " — " + files + " files, " + fmt(bytes));
    return { name, version: meta.version, tarball: meta.tarball, deps: meta.deps || {}, files, bytes, skipped: 0 };
  }

  async function fromPackageJson(){
    try {
      const pj = JSON.parse(vfs.readText(joinPath(dirnameOf(MODULES), "package.json")));
      const d = Object.assign({}, pj.dependencies || {}, pj.devDependencies || {});
      return Object.keys(d).map(k => k + "@" + d[k]);
    } catch(e){ return []; }
  }

  // npm removes the directory, the lock entry, and nothing else.
  async function remove(names){
    const l = lock();
    const gone = [];
    for (const n of names || []) {
      const p = MODULES + "/" + n;
      if (vfs.exists(p)) { await vfs.rm(p, { recursive: true }); gone.push(n); }
      delete l[n];
    }
    saveLock(l);
    return gone;
  }

  async function list(){
    const l = lock();
    const out = [];
    for (const name of Object.keys(l)) {
      out.push({ name, version: l[name].version, deps: Object.keys(l[name].deps || {}).length });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  // npm view <pkg> — what the registry says, without installing.
  async function view(name, range){
    const meta = await metadata(name, range || "latest");
    const d = meta.doc || {};
    return {
      name: meta.name, version: meta.version, description: d.description || "",
      dependencies: meta.deps, tarball: meta.tarball,
      homepage: d.homepage || "", license: d.license || "",
      unpackedSize: d.dist && d.dist.unpackedSize, versions: Object.keys(d.versions || {}).length
    };
  }

  return { install, remove, list, view, metadata, readTar, MODULES, LOCK };
}

function fmt(n){
  const b = Number(n) || 0;
  if (b < 1024) return b + " B";
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
  return (b / (1024 * 1024)).toFixed(1) + " MB";
}

export { readTar, fmt, maxSatisfying, rangePred, cmpV };
