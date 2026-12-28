// The agent's tool registry. Every tool returns
//   { text: "...", display?: {type, ...} }
// where `text` goes into the model's transcript and `display` is extra data the
// UI renders (charts, images, plans).

import { renderChart } from "./charts.js";
import { makeInsideTools } from "./container.js";
import { captureTarget } from "./shot.js";
import { search as webResearch, crawl as webCrawl } from "./research.js";
import { newAskId } from "./ask.js";
import { fmtBytes, joinPath, normPath, basenameOf, dirnameOf, isTextPath } from "./vfs.js";

// A tool result is what the model reads, so it is not trimmed for size (SPEC
// §9.2 — there is no token policy here). This is only a guard against a single
// call dumping a whole multi-megabyte file into the prompt; a research tool that
// returns a documentation page or a short crawl must fit comfortably inside it.
const MAX_RESULT_CHARS = 24000;

// The container's own toolset, reused from the outside so that running a
// command "in" a container and asking its own agent to run it are the same code.
function containerBridge(c){ return makeInsideTools(c); }

function containerLastAssistant(c){
  for (let i = c.chat.length - 1; i >= 0; i--) {
    const m = c.chat[i];
    if (m.role === "assistant" && String(m.content || "").trim()) return m;
  }
  return null;
}

export function htmlToText(html){
  let s = String(html);
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, "");
  const title = (s.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const links = [];
  s = s.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, txt) => {
    const label = String(txt).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (label && links.length < 120 && /^https?:/.test(href)) links.push("- " + label + " → " + href);
    return label + " ";
  });
  s = s.replace(/<\s(br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, "\n");
  s = s.replace(/<\s(h[1-6])[^>]*>/gi, "\n\n## ");
  s = s.replace(/<\s(li)[^>]*>/gi, "\n- ");
  s = s.replace(/<[^>]+>/g, "");
  s = s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
       .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&mdash;/g, "—").replace(/&ndash;/g, "–")
       .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d));
  s = s.replace(/[ \t\u00a0]+/g, " ").replace(/\n{3,}/g, "\n\n").split("\n").map(l => l.trim()).join("\n").trim();
  return { title: title ? title.trim() : "", text: s, links };
}

export function createTools(ctx){
  const vfs = ctx.vfs;
  const shell = ctx.shell;
  // The main agent's shell is whatever conversation it is working for; the
  // fallback keeps this module usable with a single fixed shell.
  const shellFor = () => (ctx.shellFor ? ctx.shellFor() : shell);
  const emit = ctx.emit || function(){};
  let chartCount = 0;

  // A tool result that carries pixels: `image` is handed to the model as a real
  // attachment on the next model call (agent.js), so the agent can *look* at what
  // it built instead of trusting its own description of it. The transcript keeps
  // only the newest image, and the UI keeps showing every one from its path.
  function imagePayload(bytes, mime, label){
    try {
      const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      if (b && b.length) return { bytes: b, mime: mime || "image/png", label: label || "" };
    } catch(e){}
    return null;
  }

  // The network pieces behind search_web/crawl_site: the same CORS-free fetch
  // the shell's curl uses, handed to the pure research module.
  async function getText(url){
    const r = await ctx.superFetch(url);
    return { status: r.status, text: await r.text() };
  }

  // Put a window on a container's desktop. Returns the result to hand back to
  // the model, or null when there is no desktop to open it on (the caller then
  // falls back to queueing the request on the container itself).
  function openOnDesktop(c, spec){
    const D = ctx.desktops && ctx.desktops();
    if (!D || !D.openSpec) return null;
    const want = String(spec.app || spec.application || "").toLowerCase().replace(/\s+/g, "").trim();
    const target = String(spec.target || spec.path || spec.url || spec.file || "").trim();
    const app = (want && D.APP_TITLE && D.APP_TITLE[want])
      ? want
      : (D.appForTarget ? D.appForTarget(target || String(spec.cmd || spec.command || "")) : "terminal");
    const r = D.openSpec(c.id, Object.assign({}, spec, { app: app, target: target }));
    if (!r) return null;
    c.write("◈ " + app + (target ? " " + target : "") + " — opened on the desktop", "info");
    return {
      text: "opened a " + app + " window on " + c.name + "'s desktop" + (target ? " on " + target : "") +
        (app === "terminal" && (spec.cmd || spec.command) ? " and ran: " + (spec.cmd || spec.command) : ""),
      display: { type: "container", id: c.id, name: c.name }
    };
  }

  const T = {
    shell: {
      doc: "shell(cmd) — run a shell command in the persistent virtual filesystem. Pipes, >, >>, &&, ;, quotes and * globs work. Commands: ls, cd, cat, head, tail, wc, grep, find, sort, uniq, cut, tr, sed, jq, du, tree, mkdir, touch, rm, mv, cp, echo, printf, zip, unzip, curl, wget, open, js (=node), seq, tee, nl, npm/pkg (install real packages from the npm registry into node_modules — `npm install lodash`, `pkg install cowsay` for a global command on PATH — then require() them from run_js), upload (put a file on the public upload host and get a URL). Example: {\"name\":\"shell\",\"args\":{\"cmd\":\"pkg install cowsay && cowsay hi\"}}",
      async run(args){
        const cmd = args.cmd || args.command || "";
        const sh = shellFor();
        const r = await sh.run(cmd);
        if (ctx.shellSync) ctx.shellSync(sh);
        return {
          text: (r.stdout || "") + (r.stderr ? (r.stdout ? "\n" : "") + "[stderr] " + r.stderr : "") + (r.code ? "[exit " + r.code + "]" : ""),
          display: { type: "shell", cmd, cwd: r.cwd, code: r.code }
        };
      }
    },

    read_file: {
      doc: "read_file(path, start?, end?) — read a text file. Use start/end (1-based, inclusive) for large files; the result reports the total line count.",
      async run(args){
        const p = normPath(args.path);
        if (!vfs.exists(p)) return { text: "ERROR: no such file: " + p + (suggest(p, vfs) || "") };
        if (vfs.isDir(p)) return { text: "ERROR: " + p + " is a directory — use list_dir" };
        const st = vfs.stat(p);
        if (!isTextPath(p) && !/json|javascript|plain|markdown|csv/.test(st.mime)) {
          return { text: "ERROR: " + p + " is binary (" + st.mime + ", " + fmtBytes(st.size) + "). Use shell `js` to process it." };
        }
        const lines = vfs.readText(p).split("\n");
        const total = lines.length;
        const start = Math.max(1, parseInt(args.start, 10) || 1);
        const end = Math.min(total, parseInt(args.end, 10) || total);
        const slice = lines.slice(start - 1, end);
        const numbered = args.number !== false && slice.length > 1;
        const body = numbered
          ? slice.map((l, i) => String(start + i).padStart(Math.max(3, String(end).length), " ") + "| " + l).join("\n")
          : slice.join("\n");
        const head = "FILE " + p + " (" + total + " lines, " + fmtBytes(st.size) + ")" + (start > 1 || end < total ? " — showing " + start + ".." + end : "");
        return { text: head + "\n" + body + (end < total ? "\n… (" + (total - end) + " more lines)" : "") };
      }
    },

    write_file: {
      doc: "write_file(path, content) — create or overwrite a file. Parent directories are created automatically. Use this to write code, data, notes, JSON, CSV, markdown, etc.",
      async run(args){
        const p = normPath(args.path);
        const st = await vfs.write(p, String(args.content == null ? "" : args.content));
        return { text: "wrote " + p + " (" + fmtBytes(st.size) + ", " + (String(args.content || "").split("\n").length) + " lines)" };
      }
    },

    edit_file: {
      doc: "edit_file(path, find, replace, all?) — exact string replacement in a text file. Fails if `find` is absent. Set all=true to replace every occurrence.",
      async run(args){
        const p = normPath(args.path);
        if (!vfs.exists(p)) return { text: "ERROR: no such file: " + p };
        const r = await vfs.edit(p, String(args.find == null ? "" : args.find), String(args.replace == null ? "" : args.replace), { all: !!args.all });
        if (!r.changed) return { text: "ERROR: `find` text not found in " + p + " — read the file first and copy the exact text." };
        return { text: "edited " + p + " (" + r.changed + " replacement" + (r.changed > 1 ? "s" : "") + ")" };
      }
    },

    list_dir: {
      doc: "list_dir(path?) — list a directory's immediate children with sizes. Defaults to \"/\".",
      async run(args){
        const p = normPath(args.path || "/");
        if (!vfs.exists(p)) return { text: "ERROR: no such directory: " + p + (suggest(p, vfs) || "") };
        if (!vfs.isDir(p)) return { text: p + " is a file (" + fmtBytes(vfs.stat(p).size) + ")" };
        const kids = vfs.list(p);
        if (!kids.length) return { text: p + " is empty" };
        return { text: p + "/\n" + kids.map(k => (k.type === "dir" ? "  [dir]  " : "  " + fmtBytes(k.size).padStart(9) + "  ") + k.name).join("\n") };
      }
    },

    tree: {
      doc: "tree(path?, depth?) — recursive directory listing. Use it to get your bearings before acting.",
      async run(args){
        const p = normPath(args.path || "/");
        if (!vfs.exists(p)) return { text: "ERROR: no such path: " + p };
        return { text: vfs.treeString(p, { maxDepth: Math.min(6, parseInt(args.depth, 10) || 4) }) };
      }
    },

    search_files: {
      doc: "search_files(pattern, path?) — find files by name glob, e.g. \"*.py\" or \"**/test_*.js\".",
      async run(args){
        const hits = vfs.find(args.pattern || "*", args.path || "/");
        if (!hits.length) return { text: "no matches for " + args.pattern };
        return { text: hits.length + " match(es):\n" + hits.map(h => h.path + (h.type === "dir" ? "/" : "  " + fmtBytes(h.size))).join("\n") };
      }
    },

    grep_files: {
      doc: "grep_files(pattern, path?, caseSensitive?) — search file contents with a regular expression. Returns path:line: text.",
      async run(args){
        const hits = vfs.searchText(args.pattern || "", args.path || "/", { caseSensitive: !!args.caseSensitive });
        if (!hits.length) return { text: "no matches for /" + args.pattern + "/" };
        return { text: hits.length + " hit(s):\n" + hits.map(h => h.path + ":" + h.line + ": " + h.text.trim()).join("\n") };
      }
    },

    delete_path: {
      doc: "delete_path(path, recursive?) — delete a file or directory. Set recursive=true for non-empty directories.",
      async run(args){
        const p = normPath(args.path);
        if (!vfs.exists(p)) return { text: "ERROR: no such path: " + p };
        const n = await vfs.rm(p, { recursive: !!args.recursive });
        return { text: "deleted " + p + " (" + n + " entr" + (n === 1 ? "y" : "ies") + ")" };
      }
    },

    move_path: {
      doc: "move_path(from, to, copy?) — move (or copy with copy=true) a file or directory.",
      async run(args){
        const from = normPath(args.from), to = normPath(args.to);
        if (!vfs.exists(from)) return { text: "ERROR: no such path: " + from };
        if (args.copy) { await vfs.cp(from, to); return { text: "copied " + from + " → " + to }; }
        const r = await vfs.mv(from, to);
        return { text: "moved " + r.from + " → " + r.to };
      }
    },

    make_dir: {
      doc: "make_dir(path) — create a directory (parents included).",
      async run(args){
        await vfs.mkdir(normPath(args.path));
        return { text: "created directory " + normPath(args.path) };
      }
    },

    fetch_url: {
      doc: "fetch_url(url, save_path?, raw?) — HTTP GET through a CORS-free proxy. Returns readable text (HTML is converted to text). If save_path is given the raw bytes are saved there instead, and only the size is reported. Use raw=true to get the untransformed body text.",
      async run(args){
        const url = String(args.url || "");
        if (!/^https?:\/\//.test(url)) return { text: "ERROR: url must start with http(s)://" };
        if (!ctx.superFetch) return { text: "ERROR: network tool unavailable" };
        emit({ type: "toolProgress", text: "GET " + url });
        let res;
        try { res = await ctx.superFetch(url); }
        catch(e){ return { text: "ERROR: request failed: " + (e && e.message ? e.message : e) }; }
        if (!res || res.ok === false) return { text: "ERROR: HTTP " + (res ? res.status : "?") + " for " + url };
        const bytes = new Uint8Array(await res.arrayBuffer());
        const ctype = (res.headers && res.headers.get && res.headers.get("content-type")) || "";
        if (args.save_path) {
          const p = await vfs.write(normPath(args.save_path), bytes);
          return { text: "saved " + p.path + " (" + fmtBytes(p.size) + ", " + (ctype || "unknown type") + ")" };
        }
        const isText = /text|json|xml|javascript|csv|html|markdown/i.test(ctype) || looksTexty(bytes);
        if (!isText) return { text: "binary content (" + ctype + ", " + fmtBytes(bytes.length) + ") — pass save_path to store it, then use shell/js to process it" };
        let text = new TextDecoder().decode(bytes);
        let note = "";
        if (/html/i.test(ctype) && !args.raw) {
          const ex = htmlToText(text);
          note = (ex.title ? "Title: " + ex.title + "\n" : "") + "(HTML converted to text)\n";
          text = ex.text.slice(0, 60000) + (ex.links.length ? "\n\nLINKS:\n" + ex.links.slice(0, 60).join("\n") : "");
        }
        return { text: note + text.slice(0, 60000) + (text.length > 60000 ? "\n… (truncated, " + fmtBytes(text.length) + " total)" : "") };
      }
    },

    open_page: {
      doc: "open_page(url) — fetch a web page and return it as clean readable text plus its links. Good for research.",
      async run(args){
        if (!ctx.superFetch) return { text: "ERROR: network tool unavailable" };
        const url = String(args.url || "");
        emit({ type: "toolProgress", text: "reading " + url });
        try {
          const res = await ctx.superFetch(url);
          const html = await res.text();
          const ex = htmlToText(html);
          return { text: "URL: " + url + "\n" + (ex.title ? "Title: " + ex.title + "\n" : "") + "\n" + ex.text.slice(0, 50000) +
            (ex.links.length ? "\n\nLINKS:\n" + ex.links.slice(0, 60).join("\n") : "") };
        } catch(e){ return { text: "ERROR: " + (e && e.message ? e.message : e) }; }
      }
    },

    search_web: {
      doc: "search_web(query, sources?, count?) — search the web (Brave + Marginalia + DuckDuckGo, merged across hosts for breadth) and return titles, URLs and snippets. sources: \"auto\" (default — code sources when the query looks like a programming question, plus the web), \"web\", \"code\", \"all\". Code sources are MDN docs, npm packages, GitHub repositories and Stack Overflow. Freshness rule: prefer official docs and pages from the last 2 years, cross-check 2-3 independent results, and never rely on Wikipedia alone (it is stale for fast-moving topics). After searching, read the best 2-3 results with crawl_site or open_page — do not answer from memory when the docs are one call away.",
      async run(args){
        const q = String(args.query || args.q || "").trim();
        if (!q) return { text: "ERROR: query is required" };
        if (!ctx.superFetch) return { text: "ERROR: network tool unavailable" };
        emit({ type: "toolProgress", text: "searching · " + q });
        try { return { text: await webResearch(getText, q, { sources: args.sources, count: args.count }) }; }
        catch(e){ return { text: "ERROR: search failed: " + ((e && e.message) || e) }; }
      }
    },

    crawl_site: {
      doc: "crawl_site(url, max_pages?, max_depth?, same_site?, max_chars?) — fetch a page and follow its links, returning the readable text of each page. Defaults: 6 pages, depth 1, stay on the same site, 16000 characters total. Use it to read a documentation section, a tutorial's parts, or several pages of one resource in one call instead of fetching them one at a time. Check the page's date/version; if it looks stale, search again and cross-check a newer source rather than trusting one page.",
      async run(args){
        if (!ctx.superFetch) return { text: "ERROR: network tool unavailable" };
        const start = String(args.url || "").trim();
        if (!/^https?:\/\//i.test(start)) return { text: "ERROR: url must start with http(s)://" };
        emit({ type: "toolProgress", text: "crawling " + start });
        try { return { text: await webCrawl(getText, start, args) }; }
        catch(e){ return { text: "ERROR: crawl failed: " + ((e && e.message) || e) }; }
      }
    },

    download_file: {
      doc: "download_file(url, path) — download any file (binary included: images, zips, PDFs, audio) straight into the filesystem.",
      async run(args){
        if (!ctx.superFetch) return { text: "ERROR: network tool unavailable" };
        const url = String(args.url || "");
        let path = normPath(args.path || joinPath("/downloads", basenameOf(new URL(url).pathname) || "download.bin"));
        emit({ type: "toolProgress", text: "downloading " + url });
        try {
          const res = await ctx.superFetch(url);
          if (res.status >= 400) return { text: "ERROR: HTTP " + res.status };
          const bytes = new Uint8Array(await res.arrayBuffer());
          const st = await vfs.write(path, bytes);
          return { text: "downloaded " + url + " → " + st.path + " (" + fmtBytes(st.size) + ")" };
        } catch(e){ return { text: "ERROR: " + (e && e.message ? e.message : e) }; }
      }
    },

    upload: {
      doc: "upload(path, days?) — put a file, or a whole directory (zipped first), on the public upload host and return its URL. Use it when the user needs to download something you built, or when a file has to be handed to another machine or a person outside this browser. Returns the URL and, when the host provides one, a deletion URL.",
      async run(args){
        if (!ctx.upload) return { text: "ERROR: the upload service is not available in this build" };
        const p = normPath(args.path || args.dir || "");
        if (!vfs.exists(p)) return { text: "ERROR: no such path: " + p };
        const st = vfs.stat(p);
        const days = Math.max(0, parseInt(args.days, 10) || 0);
        const opts = days > 0 ? { expires: Date.now() + days * 86400000 } : {};
        try {
          let payload, name = basenameOf(p);
          if (st.type === "dir") {
            if (!ctx.zip) return { text: "ERROR: cannot zip a directory (no zip service)" };
            const bag = {};
            bag[name + "/"] = new Uint8Array(0);
            for (const f of vfs.listDeep(p, { filesOnly: true })) bag[f.path.slice(p.length + 1)] = vfs.readBytes(f.path);
            payload = new Blob([await ctx.zip(bag)], { type: "application/zip" });
            name += ".zip";
          } else {
            payload = new Blob([vfs.readBytes(p)], { type: st.mime || "application/octet-stream" });
          }
          emit({ type: "toolProgress", text: "uploading " + name + " (" + fmtBytes(payload.size) + ")" });
          const r = await ctx.upload(payload, opts);
          if (!r || r.error) return { text: "ERROR: upload failed: " + ((r && r.error) || "no response") };
          return { text: "uploaded " + (st.type === "dir" ? name + " (the directory, zipped)" : name) + " (" + fmtBytes(payload.size) + ")\n" + r.url + (r.deletionUrl ? "\ndelete: " + r.deletionUrl : "") };
        } catch(e){ return { text: "ERROR: " + ((e && e.message) || e) }; }
      }
    },

    zip_paths: {
      doc: "zip_paths(paths, output) — create a .zip archive from files/directories.",
      async run(args){
        if (!ctx.zip) return { text: "ERROR: zip unavailable" };
        const list = Array.isArray(args.paths) ? args.paths : [args.paths];
        const files = {};
        for (const a of list) {
          const p = normPath(a);
          const st = vfs.stat(p);
          if (!st) return { text: "ERROR: no such path: " + p };
          if (st.type === "dir") {
            files[p.replace(/^\//, "") + "/"] = new Uint8Array(0);
            for (const f of vfs.listDeep(p, { filesOnly: true })) files[f.path.replace(/^\//, "")] = vfs.readBytes(f.path);
          } else files[p.replace(/^\//, "")] = vfs.readBytes(p);
        }
        const bytes = await ctx.zip(files);
        const out = normPath(args.output || "/archive.zip");
        const st = await vfs.write(out, bytes, { mime: "application/zip" });
        return { text: "created " + st.path + " (" + fmtBytes(st.size) + ") with " + Object.keys(files).length + " entries:\n" + Object.keys(files).join("\n") };
      }
    },

    unzip_file: {
      doc: "unzip_file(path, dest?) — extract a .zip archive into the filesystem (default: a folder named after the archive).",
      async run(args){
        if (!ctx.unzip) return { text: "ERROR: unzip unavailable" };
        const p = normPath(args.path);
        if (!vfs.exists(p)) return { text: "ERROR: no such file: " + p };
        const dest = normPath(args.dest || joinPath(dirnameOf(p), basenameOf(p).replace(/\.zip$/i, "")));
        emit({ type: "toolProgress", text: "extracting " + p });
        const entries = await ctx.unzip(vfs.readBytes(p));
        let n = 0, skipped = 0, dirs = 0;
        for (const e of entries) {
          if (e.name.endsWith("/")) { await vfs.mkdir(joinPath(dest, e.name)); dirs++; continue; }
          try { await vfs.write(joinPath(dest, e.name), e.bytes); n++; } catch(err){ skipped++; }
        }
        const sample = entries.filter(e => !e.name.endsWith("/")).slice(0, 40).map(e => "  " + e.name + " (" + fmtBytes(e.bytes.length) + ")").join("\n");
        return { text: "extracted " + n + " files (" + dirs + " dirs) into " + dest + (skipped ? ", " + skipped + " skipped (too large)" : "") + "\n" + sample };
      }
    },

    run_js: {
      doc: "run_js(code, timeout_ms?) — execute JavaScript in a sandboxed worker with the filesystem mounted as the global `fs` (prefer the global: fs.readFile(path), fs.writeFile(path, data), fs.append, fs.readTextFile, fs.writeTextFile, fs.readJSON, fs.writeJSON, fs.list(dir), fs.files, fs.exists, fs.delete, fs.cwd — though require('fs') works too). require() also gives you node's standard library (path, os, events, util, assert, buffer/Buffer, stream, zlib with sync gzip/gunzip, crypto with md5/sha1/sha256/HMAC/PBKDF2/randomBytes, url, querystring, string_decoder, process) and any package installed with `npm install` in the shell — CommonJS only, resolved from node_modules up the tree, exports subpaths included (require('csv-parse/sync')). console.log for output, and `return` a value to get it back as the result. Dynamic import() of any esm.sh package works (e.g. await import('https://esm.sh/d3-dsv@3')). Files written through fs land on the real filesystem. Use this for computation, parsing, data wrangling, generating files, and maths.",
      async run(args){
        if (!ctx.runJs) return { text: "ERROR: runtime unavailable" };
        // Room for the project and for whatever npm has installed under it — the
        // sandbox's require() reads those files out of this snapshot.
        const snap = vfs.snapshot({ maxBytes: 8 * 1024 * 1024 });
        const t = Math.min(120000, Math.max(1000, parseInt(args.timeout_ms, 10) || 20000));
        emit({ type: "toolProgress", text: "running JS…" });
        const written = [];
        const r = await ctx.runJs(String(args.code || ""), {
          files: snap.files, dirs: snap.dirs, cwd: args.cwd || (ctx.activeCwd ? ctx.activeCwd() : "/"), timeoutMs: t,
          onLog: (text) => emit({ type: "toolLog", text }),
          onFile: (path) => written.push(path)
        });
        // persist files the worker created or changed
        if (r.files) {
          let changed = 0;
          for (const [p, text] of Object.entries(r.files)) {
            if (snap.files[p] === text) continue;
            try { await vfs.write(p, text); changed++; } catch(e){}
          }
          if (changed) emit({ type: "toolProgress", text: changed + " file(s) written" });
        }
        let out = (r.logs || []).join("\n");
        if (r.error) out += (out ? "\n" : "") + "ERROR: " + r.error;
        if (r.result !== undefined && r.result !== null) out += (out ? "\n" : "") + "returned: " + r.result;
        if (!out) out = "(no output — use console.log or return a value)";
        return { text: out };
      }
    },

    chart: {
      doc: "chart(spec) — render a chart in the conversation (and save an .svg copy). spec is JSON: {\"type\":\"bar|line|area|scatter|pie|donut|histogram\",\"title\":\"…\",\"labels\":[..],\"series\":[{\"name\":\"…\",\"values\":[..]}],\"stacked\":false,\"xLabel\":\"…\",\"yLabel\":\"…\"}. Shorthand also works: {\"type\":\"bar\",\"data\":[{\"label\":\"A\",\"value\":3},…]} or {\"type\":\"pie\",\"data\":{\"A\":3,\"B\":5}}. Series values must be numbers.",
      async run(args){
        const spec = args.spec || args;
        let svg;
        try { svg = renderChart(spec); } catch(e){ return { text: "ERROR: " + e.message }; }
        chartCount++;
        const name = "/charts/" + (slug(spec.title) || "chart") + "-" + chartCount + ".svg";
        await vfs.write(name, svg, { mime: "image/svg+xml" }).catch(() => {});
        const d = describeSpec(spec);
        return { text: "chart rendered" + (d ? " (" + d + ")" : "") + " and saved to " + name, display: { type: "chart", svg, path: name } };
      }
    },

    generate_image: {
      doc: "generate_image(prompt, path?, resolution?) — generate an image from a text description and save it to the filesystem as a PNG. resolution is one of 512x512, 512x768, 768x512, 768x768.",
      async run(args){
        if (!ctx.generateImage) return { text: "ERROR: image generation unavailable" };
        const res = String(args.resolution || "768x768");
        emit({ type: "toolProgress", text: "generating image…" });
        try {
          const r = await ctx.generateImage(String(args.prompt || ""), { resolution: res });
          const dataUrl = r && (r.dataUrl || r.url);
          if (!dataUrl) return { text: "ERROR: image generation returned nothing" };
          const path = normPath(args.path || ("/images/" + (slug(args.prompt) || "image") + ".png"));
          const bytes = dataUrlToBytes(dataUrl);
          const st = await vfs.write(path, bytes, { mime: "image/png" });
          return {
            text: "image generated and saved to " + st.path + " (" + fmtBytes(st.size) + ") — it is attached to this message, so check it actually shows what was asked for",
            display: { type: "image", path: st.path },
            image: imagePayload(bytes, "image/png", st.path)
          };
        } catch(e){ return { text: "ERROR: " + (e && e.message ? e.message : e) }; }
      }
    },

    view_image: {
      doc: "view_image(path) — look at an image that is already in the filesystem (png/jpg/webp/gif/svg): it is shown to the user and attached to your next turn, so you see the actual pixels. Use it to check a screenshot, a generated picture, or a diagram.",
      async run(args){
        const p = normPath(String(args.path || args.target || args.file || args.url_or_path || "").trim());
        if (!vfs.exists(p)) return { text: "ERROR: no such file: " + p };
        const mime = vfs.stat(p).mime || "";
        let image = null;
        if (/^image\/(png|jpe?g|webp)$/i.test(mime)) {
          try { image = imagePayload(vfs.readBytes(p), mime, p); } catch(e){}
        }
        return {
          text: "showing " + p + (image ? " — the image is attached to this message; look at it before you describe it." : " (this format cannot be attached; it is shown to the user only)"),
          display: { type: "image", path: p },
          image
        };
      }
    },

    ask: {
      doc: "ask(question, context?) — send a focused sub-question to a fresh model call with no conversation history attached. Use it to think in isolation, extract structure from messy text, or draft something without polluting the main thread. Returns the answer text.",
      async run(args){
        if (!ctx.generateText) return { text: "ERROR: unavailable" };
        emit({ type: "toolProgress", text: "thinking…" });
        const instruction = "You are a precise assistant. Answer the request directly and concisely. Do not add pleasantries.\n\n" +
          (args.context ? "CONTEXT:\n" + String(args.context).slice(0, 20000) + "\n\n" : "") +
          "REQUEST:\n" + String(args.question || "");
        const r = await ctx.generateText(instruction);
        return { text: String(r.text || "").trim().slice(0, 20000) };
      }
    },

    todo_write: {
      doc: "todo_write(todos) — publish/update your visible task list. todos is an array of {\"text\":\"…\",\"status\":\"pending|in_progress|done\"}. Use it for anything with more than two steps, and keep it current.",
      async run(args){
        let todos = args.todos || args.items || [];
        if (typeof todos === "string") { try { todos = JSON.parse(todos); } catch(e){ todos = todos.split("\n").map(t => ({ text: t, status: "pending" })); } }
        todos = todos.map(t => typeof t === "string" ? { text: t, status: "pending" } : { text: String(t.text || t.task || ""), status: t.status || t.state || "pending" });
        const done = todos.filter(t => t.status === "done").length;
        return {
          text: "plan updated (" + done + "/" + todos.length + " done):\n" + todos.map(t => "- [" + (t.status === "done" ? "x" : t.status === "in_progress" ? "~" : " ") + "] " + t.text).join("\n"),
          display: { type: "plan", todos }
        };
      }
    },

    ask_user: {
      doc: "ask_user(question, kind?, options?, secret?, placeholder?, detail?) — put a question in front of the user and WAIT for the answer; the run continues with it. Use it for a decision only they can make, for permission before something destructive or irreversible, or for a value you cannot obtain yourself (an API key, a name, a preference). kind: \"confirm\" (Allow / No buttons), \"choice\" (a button per option), \"input\" (a text field — the default). secret:true masks what they type (passwords, keys). Returns \"The user answered: …\". Ask one question at a time, and only when you are genuinely stuck — everything else, decide and get on with it.",
      async run(args){
        const question = String(args.question || args.q || args.prompt || "").trim();
        if (!question) return { text: "ERROR: give a question" };
        let kind = String(args.kind || args.type || "").toLowerCase().trim();
        if (kind === "yesno" || kind === "permission") kind = "confirm";
        if (!kind) kind = (Array.isArray(args.options) && args.options.length) ? "choice" : ((args.confirm || args.permission) ? "confirm" : "input");
        const display = {
          type: "ask", id: newAskId(), question, kind,
          secret: !!args.secret,
          options: Array.isArray(args.options) ? args.options : null,
          placeholder: String(args.placeholder || ""),
          detail: String(args.detail || args.context || args.note || "")
        };
        emit({ type: "toolProgress", text: "waiting for your answer…" });
        if (typeof ctx.requestAsk !== "function") {
          // No interactive transcript (a headless build): don't pretend it asked.
          display.answer = null;
          return { text: "ERROR: asking the user is unavailable here", display };
        }
        // Register the question BEFORE showing it: the card asks whether it is
        // still open, so a promise created after the paint would render as an
        // already-answered question.
        const pending = ctx.requestAsk(Object.assign({}, display));
        emit({ type: "ask-open", display });
        const answer = await pending;
        display.answer = answer == null ? null : String(answer);
        if (answer == null) {
          return {
            text: "The user did not answer (the question was dismissed, or the run was stopped). Do not ask again — carry on with your best judgement, and say clearly what you assumed.",
            display
          };
        }
        return { text: "The user answered: " + display.answer, display };
      }
    },

    screenshot: {
      doc: "screenshot(target, width?) — get the actual pixels of something and LOOK at them: an https page (rendered by an external screenshot service), or a file you already have (/page.html, /chart.svg, /photo.png, /script.py — html renders, images pass through untouched, text renders as a dark code card). `target` may be named target, path or url. It saves a real PNG under /shots/, shows it to the user, and the image is attached to your next turn — so this is how you check what you built: render it, look at it, fix it.",
      async run(args){
        const target = String(args.target || args.path || args.url || args.url_or_path || args.source || args.src || args.file || "").trim();
        if (!target) return { text: "ERROR: give me something to capture — screenshot({target: \"/page.html\"}) or ({target: \"https://…\"})" };
        emit({ type: "toolProgress", text: "capturing " + target });
        let r;
        try {
          const local = !/^(https?:)?\/\//i.test(target);
          const file = local ? normPath(target) : null;
          const getRef = local ? async (ref) => {
            const p = resolveRef(vfs, file, ref);
            if (!p || !vfs.exists(p) || vfs.isDir(p)) return null;
            return { bytes: vfs.readBytes(p), mime: vfs.stat(p).mime };
          } : null;
          r = await captureTarget({
            target, fs: vfs, fetchBytes: (u) => ctx.fetchBytes(u), getRef,
            width: args.width, height: args.height
          });
        } catch(e){ return { text: "ERROR: " + ((e && e.message) || e) }; }
        const ext = r.mime === "image/jpeg" ? ".jpg" : (r.mime === "image/gif" ? ".gif" : ".png");
        const name = "/shots/" + (slug(basenameOf(target.split("?")[0]).replace(/\.[a-z0-9]+$/i, "")) || "shot") + "-" + Date.now().toString(36) + ext;
        const st = await vfs.write(name, r.bytes, { mime: r.mime });
        const image = /^image\/(png|jpeg|jpg|webp)$/i.test(r.mime || "") ? imagePayload(r.bytes, r.mime, st.path) : null;
        return {
          text: "screenshot of " + r.label + " → " + st.path + " (" + fmtBytes(st.size) + ")" +
            (image ? " — the image is attached to this message: LOOK at the actual pixels and judge the result before you say it works." : ""),
          display: { type: "image", path: st.path },
          image
        };
      }
    },

    container: {
      doc: "container(action, ...) — a container is a whole machine of its own running inside this app: its own filesystem (/containers/<name>), its own shell, a JavaScript sandbox, its own static web server, a browser and its own agent — with a live desktop rendered right in the conversation. Its jobs keep running in the background, so you can keep talking to the user while it works. Use it for anything big enough to deserve its own machine: multi-file projects, builds, servers, long loops, experiments you want to keep off the main workspace.\n" +
        "actions: new {name?, purpose?} | list | status {id} | exec {id, cmd, wait?, timeout_ms?} | node {id, code, wait?} | read {id, path} | write {id, path, content} | edit {id, path, find, replace} | ls {id, path} | rm {id, path, recursive?} | mkdir {id, path} | serve {id, dir?, port?} | browse {id, url} | search {id, query, sources?, count?} | crawl {id, url, max_pages?, max_depth?, same_site?} | open {id, target, app?} | app {id, do?, app?, target?, cmd?, path?, url?, key?} | shot {id, target?, note?} | ask {id, task, wait?} | log {id, job?} | stop {id, job?} | watch {id, on} | destroy {id}\n" +
        "watching: while a machine has watching on (the default), the user is not told about the work afterwards — they see it happen. Every `exec`/`node` brings the terminal window to the front with the command and its output scrolling live, every `write`/`edit` opens the file in the editor, `ls` opens the files window, and `serve` loads the site in the browser. You never have to open these yourself, and you should not narrate them; just do the work. `watch {id, on:false}` switches it off for a machine the user would rather not watch.\n" +
        "`app` is how you put something in front of the user's eyes: it opens a window on that container's desktop and returns at once. app+cmd opens a terminal that has already run the command ({action:'app',id:X,app:'terminal',cmd:'ls -la /'}), app+path opens a file in the app that suits it (editor for code, preview for text, image for pictures, browser for html), app:'browser'+url opens a page, app:'chart'+spec draws one, and app:'canvas'+code runs a canvas program. do:'list' shows every open window; do:'close'/'minimise'/'focus' acts on one (match it by app, and by key when several are open). `exec` and `node` wait for the result unless you pass wait=false, which hands you a job id instead. `ask` gives a task to the container's own agent (it has its own tools and its own head) — pass wait=false for anything long. `serve` starts a static server and returns a localhost URL; `browse` reads it back as text. `browse` also takes a plain container path (e.g. \"/srv/site/index.html\") and reads the file off the disk. `shot` screenshots it so you can see it. A served page's paths are read the way a web server reads them: an absolute \"/css/style.css\" inside the page means <the server's dir>/css/style.css, so keep the page and its css/js under the served dir and reference them with a leading slash. In the shell, `node file.js` and `node -e \"...\"` run JavaScript, and `js` is an alias. `node(code)` runs with the container's files already in scope as `fs` (and `log`, `args`) — do not re-declare those. The container belongs to the conversation that created it: `list` reports this conversation's machines (and, separately, any made before machines had an owner), while an id from another conversation still resolves. Example: {\"name\":\"container\",\"args\":{\"action\":\"new\",\"name\":\"scraper\",\"purpose\":\"fetch three front pages and chart the domains\"}}",
      async run(args){
        const R = ctx.containers;
        if (!R) return { text: "ERROR: containers are unavailable in this build" };
        // Containers belong to the conversation that made them: the same chat that
        // can see a machine's desktop is the chat that has that machine. Machines
        // from before this rule (conv "") stay visible everywhere.
        const convId = () => (ctx.activeConvoId ? String(ctx.activeConvoId() || "") : "");
        const isMine = (c) => !c.conv || c.conv === convId();
        const mine = () => R.list().filter(isMine);
        const lineOf = (c) => c.id + "  " + c.name.padEnd(14) + " " + c.status.padEnd(9) + " " + (c.jobs.filter(j => j.status === "running").length) + " running  " + c.fs.size().files + " files  " + c.root + (c.purpose ? "  — " + c.purpose : "");
        const action = String(args.action || args.command || "").toLowerCase().trim();
        if (!action) return { text: "ERROR: action is required — one of new, list, status, exec, node, read, write, edit, ls, rm, mkdir, serve, browse, open, app, shot, ask, log, stop, destroy" };
        if (action === "new" || action === "create") {
          if (R.count() >= 6) return { text: "ERROR: six containers is the limit — destroy one first (" + R.list().map(c => c.id + "=" + c.name).join(", ") + ")" };
          const c = await R.create({ name: args.name || args.title, purpose: String(args.purpose || args.about || ""), conv: convId() });
          return {
            text: "container '" + c.name + "' is up (id " + c.id + ", files under " + c.root + ")\n" +
              "it has its own disk, shell, sandbox, web server and agent, its desktop is in this conversation, and it belongs to this conversation.\n" +
              "next: {\"name\":\"container\",\"args\":{\"action\":\"exec\",\"id\":\"" + c.id + "\",\"cmd\":\"ls -la / && cat /etc/motd\"}}",
            display: { type: "container", id: c.id, name: c.name }
          };
        }
        if (action === "list") {
          const all = R.list();
          if (!all.length) return { text: "no containers yet — make one with {\"action\":\"new\",\"name\":\"...\",\"purpose\":\"...\"} (it will belong to this conversation)" };
          const inHere = all.filter(isMine), elsewhere = all.filter(c => !isMine(c));
          return {
            text: "containers in this conversation:\n" + (inHere.length ? inHere.map(lineOf).join("\n") : "  (none — make one with action:new)") +
              (elsewhere.length ? "\nother machines (another conversation, or made before machines belonged to one — still usable by id):\n" + elsewhere.map(lineOf).join("\n") : "")
          };
        }
        const c = R.resolve(args.id || args.name || args.container);
        if (!c) return { text: "ERROR: no such container: " + (args.id || args.name || args.container || "?") + (mine().length ? " — in this conversation: " + mine().map(x => x.name).join(", ") : " — this conversation has no containers yet (action: new)") };

        if (action === "status") {
          const running = c.jobs.filter(j => j.status === "running");
          const st = c.fs.size();
          return {
            text: "container " + c.name + " (id " + c.id + ") — " + c.status + ", " + st.files + " files, " + fmtBytes(st.bytes) +
              ", shell cwd " + c.shell.cwd + "\n" +
              (running.length ? "running: " + running.map(j => j.id + " " + j.kind + " \"" + String(j.title).slice(0, 50) + "\"").join("; ") + "\n" : "nothing running\n") +
              "servers: " + (c.servers.length ? c.servers.map(s => s.url + " → " + s.dir).join(", ") : "none") + "\n" +
              "last jobs:\n" + (c.jobs.slice(-8).map(j => "  " + j.id + " " + j.status + " " + String(j.title).slice(0, 60)).join("\n") || "  (none)"),
            display: { type: "container", id: c.id, name: c.name }
          };
        }
        if (action === "watch" || action === "watching") {
          const want = args.on === undefined ? args.enabled : args.on;
          if (want === undefined) return { text: "live watching is " + (c.watch === false ? "off" : "on") + " on " + c.name + " — pass on:true/false to change it" };
          c.watch = !!want;
          return { text: "live watching " + (c.watch ? "on" : "off") + " on " + c.name + (c.watch ? " — every command it runs and every file it writes now brings up the matching window on its desktop" : " — its desktop will stay still while it works") };
        }
        if (action === "exec" || action === "shell") {
          const tools2 = containerBridge(c);
          return tools2.run("exec", args);
        }
        if (action === "node" || action === "js") return containerBridge(c).run("node", args);
        if (action === "search") return containerBridge(c).run("search", args);
        if (action === "crawl") return containerBridge(c).run("crawl", args);
        if (action === "read") return containerBridge(c).run("read", args);
        if (action === "write") return containerBridge(c).run("write", args);
        if (action === "edit") return containerBridge(c).run("edit", args);
        if (action === "ls" || action === "list_dir") return containerBridge(c).run("ls", args);
        if (action === "mkdir") return containerBridge(c).run("mkdir", args);
        if (action === "rm" || action === "delete") return containerBridge(c).run("rm", args);
        if (action === "serve") {
          const r = await containerBridge(c).run("serve", args);
          return r;
        }
        if (action === "browse") {
          const r = await containerBridge(c).run("browse", args);
          if (r.display && r.display.type === "image" && r.display.path) r.display = { type: "image", path: c.fs.toHost(r.display.path), container: c.id };
          return r;
        }
        if (action === "shot" || action === "screenshot") {
          const r = await containerBridge(c).run("shot", args);
          if (args.note) c.notify(String(args.note));
          let image = r.image || null;
          if (r.display && r.display.type === "image" && r.display.path) {
            const cpath = r.display.path;
            // The path the inside tool reported is container-relative; re-read the
            // bytes so this agent sees the same pixels (not just the path).
            if (!image && /^image\/(png|jpe?g|webp)$/i.test((c.fs.stat(cpath) || {}).mime || "")) {
              try { image = imagePayload(c.fs.readBytes(cpath), c.fs.stat(cpath).mime, cpath); } catch(e){}
            }
            r.display = { type: "image", path: c.fs.toHost(cpath), container: c.id, label: cpath };
          }
          if (image) r.image = image;
          return r;
        }
        if (action === "open" || action === "focus") {
          if (action === "focus" || (!args.target && !args.path && !args.url && !args.file && !args.app && !args.cmd && !args.command)) {
            c.emit({ type: "container-focus" });
            return { text: "opened the " + c.name + " desktop full-screen for the user" };
          }
          const r = openOnDesktop(c, args);
          if (r) return r;
          return containerBridge(c).run("open", args);
        }
        if (action === "app" || action === "apps" || action === "window" || action === "windows") {
          const D = ctx.desktops && ctx.desktops();
          if (!D) return { text: "ERROR: the container desktop is unavailable in this build" };
          const sub = String(args.do || args.op || args.operate || "open").toLowerCase().trim();
          const want = String(args.app || args.application || "").toLowerCase().replace(/\s+/g, "").trim();
          const target = String(args.target || args.path || args.url || args.file || "").trim();
          const key = String(args.key || "").trim();
          const m = D.ensure(c.id);
          const open = m.wm.list.slice().sort((a, b) => a.z - b.z);
          const describe = () => open.length
            ? open.map(w => "  " + w.app + (w.key ? "  " + w.key : "") + (w.min ? "  (minimised)" : "")).join("\n")
            : "  (no windows open)";
          if (sub === "list" || (!want && !target && !args.cmd && !args.command && !args.code)) {
            return {
              text: "windows on " + c.name + "'s desktop:\n" + describe() + "\napps: " + Object.keys(D.APP_TITLE || {}).join(", "),
              display: { type: "container", id: c.id, name: c.name }
            };
          }
          if (sub === "close" || sub === "minimise" || sub === "minimize" || sub === "focus") {
            const hits = open.filter(w => (!want || w.app === want) && (!key || String(w.key) === key));
            const which = hits[hits.length - 1];
            if (!which) return { text: "ERROR: no matching window on " + c.name + "\n" + describe() };
            if (sub === "close") { m.wm.close(which); return { text: "closed the " + which.app + " window on " + c.name } }
            if (sub === "minimise" || sub === "minimize") { m.wm.minimise(which); return { text: "minimised the " + which.app + " window on " + c.name } }
            m.wm.focus(which);
            return { text: "focused the " + which.app + " window on " + c.name };
          }
          const r = openOnDesktop(c, args);
          return r || { text: "ERROR: no such app '" + (want || "?") + "' — apps: " + Object.keys(D.APP_TITLE || {}).join(", ") };
        }
        if (action === "notify") return containerBridge(c).run("notify", args);
        if (action === "jobs") return containerBridge(c).run("jobs", args);
        if (action === "log") {
          if (args.job) return containerBridge(c).run("job_log", { id: args.job });
          const tail = c.log.slice(-40).map(l => l.text).join("\n");
          return { text: "container " + c.name + " log (last 40 lines)\n" + (tail || "(empty)") };
        }
        if (action === "stop") {
          if (args.job) return { text: c.stopJob(String(args.job)) ? "stopped " + args.job + " in " + c.name : "ERROR: nothing running with that id" };
          c.stopAll();
          return { text: "stopped everything running in " + c.name };
        }
        if (action === "destroy" || action === "remove" || action === "delete_container") {
          const name = c.name;
          await R.remove(c.id);
          return { text: "destroyed container " + name + " and everything on its disk" };
        }
        if (action === "ask") {
          const task = String(args.task || args.prompt || args.question || "").trim();
          if (!task) return { text: "ERROR: task is required for action:ask" };
          const job = c.startJob("agent", { task, title: "agent: " + task.slice(0, 60), maxSteps: +args.max_steps || 0 });
          if (args.wait === false) {
            return { text: "handed the task to " + c.name + "'s own agent (job " + job.id + "). It is working in the background — read it any time with {\"action\":\"log\",\"id\":\"" + c.id + "\",\"job\":\"" + job.id + "\"}", display: { type: "container", id: c.id, name: c.name } };
          }
          const timeout = Math.min(240000, Math.max(10000, (+args.timeout_ms) || 150000));
          await c.waitJob(job, timeout);
          const last = containerLastAssistant(c);
          const out = job.out || "";
          if (job.status === "running") return { text: "still working (job " + job.id + ") — check it later with action:log", display: { type: "container", id: c.id, name: c.name } };
          return {
            text: "[" + c.name + "'s agent, job " + job.id + ", " + job.status + "]\n" + (last ? String(last.content || "").trim() : "") + (out ? "\n\n(log tail)\n" + out.slice(-1500) : ""),
            display: { type: "container", id: c.id, name: c.name }
          };
        }
        return { text: "ERROR: unknown action '" + action + "'. Try new, list, status, exec, node, read, write, edit, ls, rm, mkdir, serve, browse, open, app, shot, ask, log, stop, destroy" };
      }
    }
  };

  const defs = T;

  function list(){ return Object.keys(defs); }

  function docs(extra){
    const lines = [];
    for (const name of Object.keys(defs)) lines.push("- " + defs[name].doc);
    if (extra) for (const c of extra) lines.push("- " + c.doc);
    return lines.join("\n");
  }

  async function run(name, args, custom){
    args = args || {};
    let def = defs[name];
    if (!def && custom) {
      const c = custom.find(x => x.name === name);
      if (c) {
        if (!ctx.runJs) return { text: "ERROR: custom tool runtime unavailable" };
        emit({ type: "toolProgress", text: "custom tool " + name + "…" });
        const snap = vfs.snapshot({ maxBytes: 2 * 1024 * 1024 });
        const r = await ctx.runJs(String(c.code || ""), {
          files: snap.files, dirs: snap.dirs, cwd: "/", timeoutMs: 20000, args,
          onLog: (text) => emit({ type: "toolLog", text }),
          onFile: () => {}
        });
        if (r.files) for (const [p, text] of Object.entries(r.files)) { if (snap.files[p] !== text) { try { await vfs.write(p, text); } catch(e){} } }
        let out = (r.logs || []).join("\n");
        if (r.error) out += (out ? "\n" : "") + "ERROR: " + r.error;
        if (r.result !== undefined && r.result !== null) out += (out ? "\n" : "") + "returned: " + r.result;
        return { text: out || "(custom tool produced no output)" };
      }
    }
    if (!def) return { text: "ERROR: unknown tool '" + name + "'. Available: " + list().join(", ") };
    let res;
    try { res = await def.run(args); }
    catch(e){ res = { text: "ERROR: " + (e && e.message ? e.message : String(e)) }; }
    if (!res) res = { text: "(no result)" };
    res.text = String(res.text == null ? "" : res.text);
    if (res.text.length > MAX_RESULT_CHARS) {
      res.text = res.text.slice(0, MAX_RESULT_CHARS) + "\n… [truncated: " + res.text.length + " chars total. Use head/grep/start/end arguments for the rest.]";
    }
    return res;
  }

  return { list, docs, run, defs };
}

function slug(s){
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}
function looksTexty(bytes){
  const n = Math.min(bytes.length, 512);
  let bad = 0;
  for (let i = 0; i < n; i++) { const b = bytes[i]; if (b === 0) return false; if (b < 9 || (b > 13 && b < 32)) bad++; }
  return bad / Math.max(1, n) < 0.05;
}
function dataUrlToBytes(dataUrl){
  const m = String(dataUrl).match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!m) throw new Error("unexpected image payload");
  const isB64 = !!m[2];
  const body = m[3];
  if (!isB64) return new TextEncoder().encode(decodeURIComponent(body));
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function describeSpec(spec){
  if (!spec || typeof spec !== "object") return "";
  const t = spec.type || "bar";
  const n = spec.labels ? spec.labels.length : (Array.isArray(spec.data) ? spec.data.length : 0);
  return t + (n ? ", " + n + " points" : "");
}
function suggest(p, vfs){
  const base = basenameOf(p);
  const hits = vfs.find("*" + base.replace(/[^\w.]/g, "") + "*", "/").slice(0, 5);
  if (!hits.length) {
    const deep = vfs.listDeep("/", { limit: 8, filesOnly: false });
    if (!deep.length) return " (the filesystem is empty — start with list_dir \"/\")";
    return " (did you mean: " + deep.map(h => h.path).join(", ") + "?)";
  }
  return " (did you mean: " + hits.map(h => h.path).join(", ") + "?)";
}
