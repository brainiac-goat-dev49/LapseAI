// Virtual filesystem, persisted per-user in the kv-plugin (IndexedDB).
// Every path is absolute, e.g. "/projects/readme.md". Directories are explicit
// nodes so empty dirs survive. Files are stored one kv key each ("f:<path>") so
// writes are incremental instead of rewriting a whole blob.

const TEXT_EXT = {
  txt:1, md:1, markdown:1, json:1, jsonl:1, js:1, mjs:1, cjs:1, jsx:1, ts:1, tsx:1,
  html:1, htm:1, css:1, scss:1, less:1, csv:1, tsv:1, xml:1, svg:1, yaml:1, yml:1,
  toml:1, ini:1, cfg:1, conf:1, log:1, cow:1, py:1, rb:1, go:1, rs:1, java:1, c:1, h:1,
  cpp:1, hpp:1, cs:1, php:1, sh:1, bash:1, zsh:1, sql:1, env:1, gitignore:1, lock:1,
  tex:1, r:1, lua:1, swift:1, kt:1, dart:1, pl:1, vim:1, bat:1, ps1:1, diff:1, patch:1
};

const MIME_BY_EXT = {
  png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", gif:"image/gif", webp:"image/webp",
  svg:"image/svg+xml", bmp:"image/bmp", ico:"image/x-icon", avif:"image/avif",
  mp3:"audio/mpeg", wav:"audio/wav", ogg:"audio/ogg", m4a:"audio/mp4", flac:"audio/flac",
  mp4:"video/mp4", webm:"video/webm", mov:"video/quicktime",
  pdf:"application/pdf", zip:"application/zip", gz:"application/gzip", tar:"application/x-tar",
  json:"application/json", html:"text/html", css:"text/css", js:"text/javascript",
  md:"text/markdown", csv:"text/csv", txt:"text/plain", xml:"application/xml"
};

export function extOf(path){
  const base = String(path).split("/").pop() || "";
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
}
export function guessMime(path){
  const e = extOf(path);
  if (MIME_BY_EXT[e]) return MIME_BY_EXT[e];
  if (TEXT_EXT[e]) return "text/plain";
  return "application/octet-stream";
}
export function isTextPath(path){
  const e = extOf(path);
  return !!(TEXT_EXT[e] || MIME_BY_EXT[e] && MIME_BY_EXT[e].startsWith("text/") || MIME_BY_EXT[e] === "application/json");
}
export function fmtBytes(n){
  n = Number(n) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
  if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(2) + " MB";
  return (n / 1073741824).toFixed(2) + " GB";
}
export const DEVICES = { "/dev/null": true, "/dev/stdout": true };
export function normPath(p){
  p = String(p == null ? "" : p).trim().replace(/\\/g, "/");
  if (!p) return "/";
  if (p[0] !== "/") p = "/" + p;
  const parts = [];
  for (const seg of p.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { parts.pop(); continue; }
    parts.push(seg);
  }
  return "/" + parts.join("/");
}
export function dirnameOf(p){
  p = normPath(p);
  if (p === "/") return "/";
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}
export function basenameOf(p){
  p = normPath(p);
  return p === "/" ? "/" : p.slice(p.lastIndexOf("/") + 1);
}
export function joinPath(a, b){
  return normPath(normPath(a) + "/" + String(b || ""));
}

// ---------------------------------------------------------------------------
// "Where does `/css/style.css` actually point?"
//
// A page is written by a person, not by the filesystem: a page at
// /srv/site/about/index.html that says `href="/css/style.css"` means
// /srv/site/css/style.css — the slash means "from the site root", and the site
// root is not /. Everything in here that renders or screenshots a page has to
// agree on that, or the stylesheet the model wrote silently never loads.
//
// The rules, in order:
//   · a known root — the directory a server is serving, or the file's own root
//     for a markdown embed — wins outright;
//   · otherwise every ancestor of the page is tried, nearest first, and the
//     first one that actually contains the referenced path wins (so a page in
//     /srv/site/about can say "/css/style.css" and find /srv/site/css/style.css
//     without anyone having to declare where the site root is);
//   · otherwise the best guess is returned, so error messages name a real path.
const WEBROOT_NAME = /^(public|public_html|www|wwwroot|htdocs|html|site|website|web|dist|build|out)$/i;
const ASSET_DIR = /^(css|js|scripts|styles|assets|static|img|images|media|fonts)$/i;
const INDEX_FILES = ["index.html", "index.htm", "default.html"];

function kidsOf(fs, dir){
  try { return fs.list(dir) || []; } catch(e){ return []; }
}
// Does this folder look like the root of a site — the place a leading slash in
// its pages is measured from?
export function isWebRoot(fs, dir){
  const d = normPath(dir);
  if (d === "/") return false;
  if (WEBROOT_NAME.test(basenameOf(d))) return true;
  const kids = kidsOf(fs, d);
  return kids.some(e => e.type === "file" && INDEX_FILES.indexOf(e.name.toLowerCase()) !== -1) &&
    kids.some(e => e.type === "dir" && ASSET_DIR.test(e.name));
}
// The most plausible "site root" for a file, when nothing tells us directly.
export function webRootOf(fs, path, hints){
  const start = dirnameOf(path);
  if (hints && hints.root){
    const r = normPath(hints.root);
    if (r !== "/" && fs.isDir(r) && (start === r || start.startsWith(r + "/"))) return r;
  }
  const parts = start.split("/").filter(Boolean);
  let named = null, indexed = null, assets = null;
  for (let i = 1; i <= parts.length; i++){
    const dir = "/" + parts.slice(0, i).join("/");
    const kids = kidsOf(fs, dir);
    if (!named && WEBROOT_NAME.test(parts[i - 1])) named = dir;
    if (!indexed && kids.some(e => e.type === "file" && INDEX_FILES.indexOf(e.name.toLowerCase()) !== -1)) indexed = dir;
    if (!assets && kids.some(e => e.type === "dir" && ASSET_DIR.test(e.name))) assets = dir;
  }
  return named || indexed || assets || start;
}
// Every directory a leading-slash reference from `file` could be relative to.
export function refCandidates(fs, file, hints){
  const out = [];
  const push = (d) => { const n = normPath(d); if (!out.includes(n)) out.push(n); };
  if (hints && hints.root) push(hints.root);
  else push(webRootOf(fs, file, hints));
  const parts = dirnameOf(file).split("/").filter(Boolean);
  for (let i = parts.length; i >= 0; i--) push("/" + parts.slice(0, i).join("/"));
  return out;
}
// Resolve one reference from a page — `src`/`href`/`poster`/`url()` — the way a
// web server would. Returns an absolute fs path, or null when the reference is
// not ours to resolve (http:, data:, //cdn, #anchor, mailto:).
export function resolveRef(fs, file, ref, hints){
  let s = String(ref == null ? "" : ref).trim().replace(/^["']|["']$/g, "");
  if (!s) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(s)) return null;
  s = s.split("#")[0].split("?")[0];
  if (!s) return null;
  try { s = decodeURIComponent(s); } catch(e){}
  if (s.startsWith("/")){
    const cands = refCandidates(fs, file, hints);
    for (const dir of cands){
      const p = joinPath(dir, s);
      if (fs.exists(p)) return p;
    }
    return joinPath(cands[0], s);
  }
  return joinPath(dirnameOf(file), s);
}
// The reverse: how a file would be written in code, i.e. relative to its site
// root. /srv/site/css/style.css → /css/style.css.
export function codePathOf(fs, path, hints){
  const p = normPath(path);
  const root = (hints && hints.root) ? normPath(hints.root) : webRootOf(fs, p, hints);
  if (root && root !== "/" && p.startsWith(root + "/")) return p.slice(root.length);
  return p;
}
// Does this look like a path rather than a search term?
export function looksLikePath(s){
  s = String(s == null ? "" : s).trim();
  if (!s) return false;
  if (s.startsWith("/") || s.startsWith("./") || s.startsWith("../") || s.startsWith("~/")) return true;
  return s.includes("/") && !/\s/.test(s) && /[a-z0-9._-]\/[a-z0-9._-]|\/$/i.test(s);
}
export function ancestorsOf(p){
  p = normPath(p);
  const out = [];
  const parts = p.split("/").filter(Boolean);
  let cur = "";
  for (const s of parts) { cur += "/" + s; out.push(cur); }
  return out;
}

export class VFS {
  constructor(folder, opts){
    this.kv = folder;
    this.opts = Object.assign({ maxFileBytes: 6 * 1024 * 1024, maxTotalBytes: 160 * 1024 * 1024 }, opts);
    this.map = new Map();          // path -> {type, mime, content, mtime}
    this.ready = false;
    this.onChange = null;
    this._idxTimer = null;
    this._busy = Promise.resolve();
    this.usage = { bytes: 0, files: 0 };
  }

  _touch(){ if (this.onChange) try { this.onChange(); } catch(e){} }

  async init(){
    const paths = new Set();
    try {
      const idx = await this.kv.get("index");
      if (idx && Array.isArray(idx.paths)) for (const p of idx.paths) paths.add(p);
    } catch(e){ console.warn("[vfs] index load failed", e); }
    // Union with a raw key scan: the index is written lazily, so a reload right
    // after a write can otherwise miss the newest files.
    try {
      for (const k of await this.kv.keys()) if (k.startsWith("f:")) paths.add(k.slice(2));
    } catch(e){ console.warn("[vfs] key scan failed", e); }
    for (const p of paths) {
      try {
        const node = await this.kv.get("f:" + p);
        if (node && node.type) this.map.set(normPath(p), node);
      } catch(e){ console.warn("[vfs] failed to load", p, e); }
    }
    // Empty directories are stored under their own key space (there is no file
    // path to imply them), so that a folder you made and left empty is still
    // there after a reload.
    try {
      for (const k of await this.kv.keys()) {
        if (!k.startsWith("d:")) continue;
        const node = await this.kv.get(k);
        if (node && node.type === "dir") this.map.set(normPath(k.slice(2)), node);
      }
    } catch(e){}
    // A write can land while the page is tearing down, so the index/scan may be a
    // beat behind. Re-scan once for anything we missed before giving up on it.
    try {
      for (const k of await this.kv.keys()) {
        if (!k.startsWith("f:")) continue;
        const p = normPath(k.slice(2));
        if (this.map.has(p)) continue;
        const node = await this.kv.get(k);
        if (node && node.type) this.map.set(p, node);
      }
    } catch(e){}
    if (!this.map.has("/")) this.map.set("/", { type: "dir", mtime: Date.now() });
    // Directories are not stored individually, so rebuild the ones implied by the
    // file paths we just loaded (otherwise their children are unreachable).
    for (const p of [...this.map.keys()]) {
      if (p === "/") continue;
      for (const a of ancestorsOf(p)) {
        if (!this.map.has(a)) this.map.set(a, { type: "dir", mtime: Date.now() });
      }
    }
    this._recount();
    this.ready = true;
    return this;
  }

  _recount(){
    let bytes = 0, files = 0;
    for (const [p, n] of this.map) {
      if (n.type !== "file") continue;
      files++;
      bytes += n.content ? (typeof n.content === "string" ? n.content.length : n.content.byteLength || 0) : 0;
    }
    this.usage = { bytes, files };
  }

  size(){ return this.usage; }

  _scheduleIndex(){
    clearTimeout(this._idxTimer);
    this._idxTimer = setTimeout(() => {
      const paths = [];
      for (const [p, n] of this.map) if (n.type === "file") paths.push(p);
      this.kv.set("index", { v: 1, ts: Date.now(), paths }).catch(e => console.warn("[vfs] index save failed", e));
    }, 500);
  }

  exists(p){ const np = normPath(p); return this.map.has(np) || DEVICES[np] === true; }
  isDir(p){ const n = this.map.get(normPath(p)); return !!n && n.type === "dir"; }
  isFile(p){ const np = normPath(p); if (DEVICES[np] === true) return true; const n = this.map.get(np); return !!n && n.type === "file"; }

  stat(p){
    p = normPath(p);
    if (DEVICES[p] === true) return { path: p, name: basenameOf(p), type: "file", mime: "text/plain", size: 0, mtime: 0, device: true };
    const n = this.map.get(p);
    if (!n) return null;
    return {
      path: p, name: basenameOf(p), type: n.type, mime: n.mime || (n.type === "file" ? guessMime(p) : ""),
      size: n.type === "file" ? (typeof n.content === "string" ? n.content.length : (n.content && n.content.byteLength) || 0) : 0,
      mtime: n.mtime || 0
    };
  }

  async mkdir(p){
    p = normPath(p);
    if (p === "/") return "/";
    const made = [];
    for (const a of ancestorsOf(p)) {
      if (!this.map.has(a)) { this.map.set(a, { type: "dir", mtime: Date.now() }); made.push(a); }
    }
    for (const d of made) { try { await this.kv.set("d:" + d, this.map.get(d)); } catch(e){} }
    this._scheduleIndex();
    this._touch();
    return p;
  }

  async write(p, data, opts){
    p = normPath(p);
    if (DEVICES[p] === true) return { path: p, name: basenameOf(p), type: "file", mime: "text/plain", size: 0, mtime: Date.now(), device: true };
    opts = opts || {};
    let content = data;
    let mime = opts.mime || guessMime(p);
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
      content = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (mime.startsWith("text/") || mime === "application/json") {
        try { content = new TextDecoder().decode(content); if (mime === "application/octet-stream") mime = "text/plain"; } catch(e){}
      }
    } else if (typeof data !== "string") {
      content = JSON.stringify(data, null, opts.pretty ? 2 : 0);
      if (!opts.mime) mime = "application/json";
    }
    const bytes = typeof content === "string" ? content.length : content.byteLength;
    if (bytes > this.opts.maxFileBytes) throw new Error("file too big: " + fmtBytes(bytes) + " (limit " + fmtBytes(this.opts.maxFileBytes) + ")");
    if (this.usage.bytes + bytes > this.opts.maxTotalBytes) throw new Error("storage full: " + fmtBytes(this.usage.bytes) + " / " + fmtBytes(this.opts.maxTotalBytes));
    const parent = dirnameOf(p);
    if (parent !== "/" && !this.map.has(parent)) await this.mkdir(parent);
    this.map.set(p, { type: "file", mime, content, mtime: Date.now(), size: bytes });
    await this.kv.set("f:" + p, this.map.get(p));
    this._scheduleIndex();
    this._recount();
    this._touch();
    return this.stat(p);
  }

  readBytes(p){
    p = normPath(p);
    if (DEVICES[p] === true) return new Uint8Array(0);
    const n = this.map.get(p);
    if (!n) throw new Error("no such file: " + p);
    if (n.type !== "file") throw new Error("is a directory: " + p);
    if (typeof n.content === "string") return new TextEncoder().encode(n.content);
    return n.content instanceof Uint8Array ? n.content : new Uint8Array(n.content || []);
  }

  readText(p){
    p = normPath(p);
    if (DEVICES[p] === true) return "";
    const n = this.map.get(p);
    if (!n) throw new Error("no such file: " + p);
    if (n.type !== "file") throw new Error("is a directory: " + p);
    if (typeof n.content === "string") return n.content;
    try { return new TextDecoder("utf-8", { fatal: false }).decode(n.content); }
    catch(e){ return ""; }
  }

  readTextLines(p){
    const t = this.readText(p);
    return t.length ? t.split("\n") : [];
  }

  async append(p, text){
    if (!this.exists(p)) return this.write(p, String(text));
    return this.write(p, this.readText(p) + String(text));
  }

  async edit(p, find, replace, opts){
    const text = this.readText(p);
    const all = opts && opts.all;
    if (!text.includes(find)) return { changed: 0 };
    let out, n;
    if (all) { n = text.split(find).length - 1; out = text.split(find).join(replace); }
    else { n = 1; out = text.replace(find, replace); }
    await this.write(p, out, { mime: this.stat(p).mime });
    return { changed: n };
  }

  list(dir){
    dir = normPath(dir);
    const prefix = dir === "/" ? "/" : dir + "/";
    const out = [];
    for (const [p, n] of this.map) {
      if (p === dir || !p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (rest.indexOf("/") !== -1) continue; // not an immediate child
      out.push(this.stat(p));
    }
    out.sort((a, b) => (a.type === b.type) ? a.name.localeCompare(b.name) : (a.type === "dir" ? -1 : 1));
    return out;
  }

  listDeep(dir, opts){
    opts = opts || {};
    dir = normPath(dir);
    const prefix = dir === "/" ? "/" : dir + "/";
    const out = [];
    for (const [p, n] of this.map) {
      if (p === dir || !p.startsWith(prefix)) continue;
      if (opts.filesOnly && n.type !== "file") continue;
      const rel = p.slice(prefix.length);
      if (opts.maxDepth && rel.split("/").length > opts.maxDepth) continue;
      out.push(this.stat(p));
      if (opts.limit && out.length >= opts.limit) break;
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }

  treeString(dir, opts){
    opts = opts || {};
    const maxDepth = opts.maxDepth || 4;
    const maxEntries = opts.maxEntries || 400;
    dir = normPath(dir);
    let count = 0, lines = [];
    lines.push(dir);
    const walk = (d, depth, prefix) => {
      if (depth > maxDepth || count >= maxEntries) return;
      const kids = this.list(d);
      kids.forEach((k, i) => {
        const last = i === kids.length - 1;
        if (count >= maxEntries) return;
        count++;
        lines.push(prefix + (last ? "└── " : "├── ") + k.name + (k.type === "dir" ? "/" : "  (" + fmtBytes(k.size) + ")"));
        if (k.type === "dir") walk(k.path, depth + 1, prefix + (last ? "    " : "│   "));
      });
    };
    walk(dir, 1, "");
    if (count >= maxEntries) lines.push("… (truncated)");
    return lines.join("\n");
  }

  find(glob, dir){
    let q = String(glob || "").toLowerCase().trim();
    if (!q || q === "*" || q === "**") q = "*";
    const rx = globToRegex(q);
    const byName = q.indexOf("/") === -1;
    const out = [];
    for (const n of this.listDeep(dir || "/", { filesOnly: false })) {
      if (rx.test(byName ? n.name.toLowerCase() : n.path.toLowerCase())) out.push(n);
      if (out.length >= 300) break;
    }
    return out;
  }

  searchText(pattern, dir, opts){
    opts = opts || {};
    const flags = opts.caseSensitive ? "g" : "gi";
    let rx;
    try { rx = new RegExp(pattern, flags); } catch(e){ rx = new RegExp(escapeRx(pattern), flags); }
    const results = [];
    const files = this.listDeep(dir || "/", { filesOnly: true, limit: 400 });
    for (const f of files) {
      if (!isTextPath(f.path) && !/json|javascript|plain/.test(f.mime)) continue;
      if (f.size > 1024 * 1024) continue;
      let text;
      try { text = this.readText(f.path); } catch(e){ continue; }
      const lines = text.split("\n");
      let hits = 0;
      for (let i = 0; i < lines.length; i++) {
        rx.lastIndex = 0;
        if (rx.test(lines[i])) {
          hits++;
          results.push({ path: f.path, line: i + 1, text: lines[i].slice(0, 300) });
          if (hits >= 20 || results.length >= 200) break;
        }
      }
      if (results.length >= 200) break;
    }
    return results;
  }

  async rm(p, opts){
    opts = opts || {};
    p = normPath(p);
    if (DEVICES[p] === true) return 0;
    if (p === "/") throw new Error("refusing to delete root");
    const n = this.map.get(p);
    if (!n) throw new Error("no such path: " + p);
    if (n.type === "dir" && !opts.recursive) {
      const kids = this.list(p);
      if (kids.length) throw new Error("directory not empty: " + p + " (pass recursive)");
    }
    const doomed = [p, ...this.listDeep(p, { filesOnly: false }).map(x => x.path)];
    for (const d of doomed) {
      const node = this.map.get(d);
      this.map.delete(d);
      if (node && node.type === "file") { try { await this.kv.delete("f:" + d); } catch(e){} }
      if (node && node.type === "dir") { try { await this.kv.delete("d:" + d); } catch(e){} }
    }
    this._scheduleIndex();
    this._recount();
    this._touch();
    return doomed.length;
  }

  async mv(from, to){
    from = normPath(from); to = normPath(to);
    if (!this.exists(from)) throw new Error("no such path: " + from);
    if (this.isDir(to) && !to.startsWith(from + "/")) {
      to = joinPath(to, basenameOf(from));
    }
    if (from === to) return { from, to };
    if (to.startsWith(from + "/")) throw new Error("cannot move a directory into itself");
    const moves = [[from, to]];
    if (this.isDir(from)) {
      for (const n of this.listDeep(from, { filesOnly: false })) moves.push([n.path, to + n.path.slice(from.length)]);
    }
    const captured = moves.map(([a]) => [a, this.map.get(a)]);
    for (const [a] of moves) this.map.delete(a);
    for (const [a, node] of captured) {
      const target = moves.find(m => m[0] === a)[1];
      this.map.set(target, node);
      if (node.type === "file") {
        try { await this.kv.delete("f:" + a); } catch(e){}
        try { await this.kv.set("f:" + target, node); } catch(e){}
      } else if (node.type === "dir") {
        try { await this.kv.delete("d:" + a); } catch(e){}
        try { await this.kv.set("d:" + target, node); } catch(e){}
      }
    }
    const parent = dirnameOf(normPath(to));
    if (parent !== "/" && !this.map.has(parent)) await this.mkdir(parent);
    this._scheduleIndex();
    this._touch();
    return { from, to };
  }

  async cp(from, to){
    from = normPath(from); to = normPath(to);
    if (!this.exists(from)) throw new Error("no such path: " + from);
    if (this.isDir(to)) to = joinPath(to, basenameOf(from));
    const n = this.map.get(from);
    if (n.type === "file") return this.write(to, typeof n.content === "string" ? n.content : n.content.slice(0), { mime: n.mime });
    await this.mkdir(to);
    for (const f of this.listDeep(from, { filesOnly: true })) {
      const dst = to + f.path.slice(from.length);
      const src = this.map.get(f.path);
      const data = typeof src.content === "string" ? src.content : src.content.slice(0);
      await this.write(dst, data, { mime: f.mime });
    }
    return { copied: to };
  }

  async clearAll(){
    for (const [p, n] of [...this.map]) {
      if (n.type === "file") { try { await this.kv.delete("f:" + p); } catch(e){} }
      else if (n.type === "dir") { try { await this.kv.delete("d:" + p); } catch(e){} }
    }
    this.map.clear();
    this.map.set("/", { type: "dir", mtime: Date.now() });
    this._scheduleIndex();
    this._recount();
    this._touch();
  }

  // Text snapshot for handing to a worker sandbox (caps total bytes).
  // A project's own files matter more than its dependencies: an installed
  // package tree can be megabytes on its own, and if it filled the budget first
  // the code the sandbox was actually asked to run would be the part left out.
  // So node_modules is offered whatever room is left, second.
  snapshot(opts){
    opts = opts || {};
    const maxBytes = opts.maxBytes || 2 * 1024 * 1024;
    const out = {}, dirs = [];
    let used = 0;
    const take = (p, n) => {
      // Text files always go. Anything else under node_modules that is small
      // and has no NUL byte is almost certainly text too (cowsay's .cow files,
      // .txt data, certs) — excluding it is what makes an installed command
      // fail with ENOENT on a file that is plainly on disk.
      const knownText = isTextPath(p) || /json|javascript|plain|markdown|csv/.test(n.mime || "");
      if (!knownText) {
        const sz = n.type === "file" ? (typeof n.content === "string" ? n.content.length : (n.content && n.content.byteLength) || 0) : 0;
        if (!p.includes("/node_modules/") || sz > 200 * 1024) return;
      }
      let text;
      try { text = this.readText(p); } catch(e){ return; }
      if (!knownText && text.indexOf(String.fromCharCode(0)) !== -1) return;
      if (used + text.length > maxBytes) return;
      used += text.length;
      out[p] = text;
    };
    for (const [p, n] of this.map) {
      if (n.type === "dir") { dirs.push(p); continue; }
      if (p.includes("/node_modules/")) continue;
      take(p, n);
    }
    for (const [p, n] of this.map) {
      if (n.type === "dir" || !p.includes("/node_modules/")) continue;
      take(p, n);
    }
    return { files: out, dirs, truncated: used >= maxBytes };
  }
}

export function globToRegex(glob){
  let s = String(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&");
  s = s.replace(/\*\*/g, "\u0001").replace(/\*/g, "[^/]*").replace(/\u0001/g, ".*").replace(/\?/g, ".");
  try { return new RegExp("^" + s + "$"); } catch(e){ return new RegExp(escapeRx(glob)); }
}
export function escapeRx(s){ return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
