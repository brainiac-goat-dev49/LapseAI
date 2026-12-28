// The container's file manager.
//
// One component, used twice: it is the desktop's "Files" app, and it is the
// same widget the chat's Files dock mounts (see createFileManager below). It is
// a real file manager, not a list:
//
//   · breadcrumb + back / forward / up
//   · instant search: by name in this folder, by name across the whole disk,
//     or by file *contents* (with the matching line shown under each hit)
//   · multi-select (click, ctrl-click, shift-range, ctrl+a), plus drag-and-drop
//     onto folders or breadcrumb segments to move, and dropping OS files in
//   · a ⋯ menu on every row, and right-click opens the same menu: open, open in
//     the editor, preview, download, rename, duplicate, copy, cut, paste,
//     delete, compress to .zip, extract a .zip, copy path, properties
//   · clipboard: ctrl+c / ctrl+x / ctrl+v, with cut rows dimmed, and pasting a
//     file from the real OS clipboard (ctrl+v with files copied in your own
//     file manager) as well
//   · inline rename (f2) and inline "new file / new folder" rows
//   · sorting by name / size / modified / kind, dirs first, click to flip
//   · keyboard: enter, backspace, f2, delete, ctrl+a, esc
//   · a status bar that says how many items are selected and how big they are
//
// The component talks to the filesystem through the same small adapter shape
// the VFS class (src/vfs.js) and a container's scoped disk (src/container.js)
// both already have: list, stat, exists, isDir, mkdir, write, readBytes,
// readText, mv, cp, rm, listDeep, find, searchText, size.

import { normPath, joinPath, dirnameOf, basenameOf, extOf, guessMime, isTextPath, fmtBytes,
  resolveRef, webRootOf, codePathOf, looksLikePath, isWebRoot } from "../vfs.js";
import { iconEl, iconSvg } from "../icons.js";

function mk(tag, cls, text){
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = String(text);
  return el;
}
function btn(label, cls, title){
  const b = document.createElement("button");
  b.className = cls || "fmgBtn";
  b.textContent = label;
  if (title) b.title = title;
  return b;
}
// An icon button: the shared svg set (src/icons.js) instead of a text glyph.
function ibtn(ic, cls, title){
  const b = btn("", cls || "fmgIcon", title);
  b.appendChild(iconEl(ic));
  return b;
}
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function stamp(ts){
  if (!ts) return "";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  const now = Date.now();
  const diff = now - ts;
  if (diff < 60000) return "just now";
  if (diff < 3600000) return Math.floor(diff / 60000) + "m ago";
  if (diff < 86400000) return Math.floor(diff / 3600000) + "h ago";
  const y = d.getFullYear() !== new Date().getFullYear();
  return (y ? d.getFullYear() + "-" : "") + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") +
    " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

const ICONS = { dir: "🗂", text: "▤", code: "▦", image: "▣", archive: "🗜", audio: "♪", video: "▶", bin: "▢" };
const CODE_RX = /\.(js|mjs|cjs|jsx|ts|tsx|json|jsonl|sh|bash|zsh|py|rb|go|rs|c|h|cpp|java|php|css|scss|html?|xml|svg|yml|yaml|toml|ini|conf|sql|lua|vue|svelte)$/i;
const ARCHIVE_RX = /\.(zip|tar|gz|tgz|jar|whl|apk|epub)$/i;

function kindIcon(e){
  if (e.type === "dir") return ICONS.dir;
  const m = e.mime || guessMime(e.path);
  if (m.startsWith("image/") && !/\.svg$/i.test(e.path)) return ICONS.image;
  if (m.startsWith("audio/")) return ICONS.audio;
  if (m.startsWith("video/")) return ICONS.video;
  if (ARCHIVE_RX.test(e.path)) return ICONS.archive;
  if (CODE_RX.test(e.path)) return ICONS.code;
  if (isTextPath(e.path) || /json|javascript|plain|markdown|csv|xml/.test(m)) return ICONS.text;
  return ICONS.bin;
}
function kindName(e){
  if (e.type === "dir") return "folder";
  const ext = (extOf(e.path) || "").replace(/^\./, "").toLowerCase();
  if (!ext) return "file";
  if (CODE_RX.test(e.path)) return ext + " source";
  if (ARCHIVE_RX.test(e.path)) return "archive";
  return ext + " file";
}

let fflateP = null;
const loadFflate = () => (fflateP = fflateP || import("https://esm.sh/fflate@0.8.2"));

// "a.txt" next to an existing "a.txt" becomes "a (2).txt" — the same thing a
// desktop file manager does, rather than silently overwriting.
function uniqueIn(fs, dir, name){
  const base = basenameOf(name);
  if (!fs.exists(joinPath(dir, base))) return joinPath(dir, base);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let i = 2; i < 400; i++) {
    const cand = joinPath(dir, stem + " (" + i + ")" + ext);
    if (!fs.exists(cand)) return cand;
  }
  return joinPath(dir, stem + "-" + Date.now().toString(36) + ext);
}

export function createFileManager(opts){
  opts = opts || {};
  const fs = opts.fs;
  if (!fs) throw new Error("createFileManager: needs fs");
  const toast = opts.toast || (() => {});
  const confirmDlg = opts.confirm || (async () => true);
  const onSelect = opts.onSelect || (() => {});
  const onChange = opts.onChange || (() => {});
  const onOpenHook = opts.onOpen || null;
  const canUpload = opts.upload !== false;
  const canArchive = opts.archive !== false;

  // ------------------------------------------------------------------ state
  const st = {
    cwd: normPath(opts.cwd || "/"),
    sel: new Set(),
    anchor: null,
    clip: null,                    // { mode: "copy" | "cut", paths: [...] }
    sort: opts.sort || "name",
    dir: 1,
    view: opts.view === "grid" ? "grid" : "list",
    q: "",
    scope: "here",                 // here | deep
    match: "name",                 // name | text
    hist: [],
    hi: -1,
    renaming: null,
    creating: null,                // "file" | "dir"
    menu: null
  };

  // ------------------------------------------------------------------ chrome
  const el = mk("div", "fmg");
  const bar = mk("div", "fmgBar");
  const list = mk("div", "fmgList");
  list.tabIndex = 0;
  const status = mk("div", "fmgStatus");
  el.appendChild(bar); el.appendChild(list); el.appendChild(status);

  const backB = ibtn("back", "fmgIcon", "back");
  const fwdB = ibtn("forward", "fmgIcon", "forward");
  const upB = ibtn("chevronUp", "fmgIcon", "up one folder (backspace)");
  const crumb = mk("div", "fmgCrumb");
  const searchWrap = mk("div", "fmgSearch");
  const searchIcon = mk("span", "fmgSearchIcon");
  searchIcon.appendChild(iconEl("search"));
  const searchIn = mk("input", "fmgSearchIn");
  searchIn.placeholder = "search";
  searchIn.spellcheck = false;
  const searchClear = ibtn("close", "fmgSearchClear", "clear the search");
  const scopeSeg = mk("div", "fmgSeg");
  const hereB = btn("here", "fmgSegBtn on", "search only this folder");
  const deepB = btn("all", "fmgSegBtn", "search this folder and everything under it");
  const nameB = btn("names", "fmgSegBtn on", "match file names");
  const textB = btn("text", "fmgSegBtn", "match file contents");
  scopeSeg.appendChild(hereB); scopeSeg.appendChild(deepB);
  scopeSeg.appendChild(mk("span", "fmgSegGap"));
  scopeSeg.appendChild(nameB); scopeSeg.appendChild(textB);
  searchWrap.appendChild(searchIcon); searchWrap.appendChild(searchIn); searchWrap.appendChild(scopeSeg); searchWrap.appendChild(searchClear);

  // A real file manager has a location bar, and this one needs it for a reason
  // of its own: the paths that matter here are the ones written in code, and
  // those do not look like filesystem paths. "/css/style.css" in a page served
  // from /srv/site means /srv/site/css/style.css, so typing the code path has to
  // land on the real file. The bar says which reading it used.
  const locB = ibtn("target", "fmgIcon", "go to a path (ctrl+L) — paste one exactly as it appears in code, e.g. /css/style.css");
  const locWrap = mk("div", "fmgLoc");
  const locIcon = mk("span", "fmgLocIcon");
  locIcon.appendChild(iconEl("forward"));
  const locIn = mk("input", "fmgLocIn");
  const locHint = mk("span", "fmgLocHint");
  const locGoB = ibtn("check", "fmgLocGo", "go (enter)");
  const locXB = ibtn("close", "fmgLocX", "close (esc)");
  locIn.placeholder = "/css/style.css";
  locIn.spellcheck = false;
  locWrap.appendChild(locIcon); locWrap.appendChild(locIn); locWrap.appendChild(locHint);
  locWrap.appendChild(locGoB); locWrap.appendChild(locXB);
  locWrap.hidden = true;

  const sortB = ibtn("sort", "fmgIcon", "how to sort this list");
  const viewB = btn(st.view === "grid" ? "⊞ grid" : "☰ list", "fmgBtn sm", "switch between grid and list view");
  const fileB = btn("＋ file", "fmgBtn sm", "new file (ctrl+alt+n)");
  const dirB = btn("＋ folder", "fmgBtn sm", "new folder (ctrl+shift+n)");
  const upFileB = ibtn("upload", "fmgIcon", "upload files from your device");
  const moreB = ibtn("dots", "fmgIcon", "more actions");
  const refreshB = ibtn("refresh", "fmgIcon", "refresh from disk");

  bar.appendChild(backB); bar.appendChild(fwdB); bar.appendChild(upB);
  bar.appendChild(crumb);
  bar.appendChild(locB);
  bar.appendChild(locWrap);
  bar.appendChild(searchWrap);
  bar.appendChild(sortB);
  bar.appendChild(viewB);
  viewB.addEventListener("click", () => {
    st.view = st.view === "grid" ? "list" : "grid";
    viewB.textContent = st.view === "grid" ? "⊞ grid" : "☰ list";
    render();
  });
  const spacer = mk("span", "fmgSpacer");
  bar.appendChild(spacer);
  (opts.extraButtons || []).forEach(x => {
    const b = btn(x.label, "fmgBtn sm" + (x.cls ? " " + x.cls : ""), x.title);
    b.addEventListener("click", (e) => x.onClick(e));
    bar.appendChild(b);
  });
  bar.appendChild(fileB); bar.appendChild(dirB); bar.appendChild(upFileB); bar.appendChild(moreB); bar.appendChild(refreshB);

  // ------------------------------------------------------------------ modal
  const scrim = mk("div", "fmgScrim");
  const box = mk("div", "fmgBox");
  scrim.appendChild(box);
  scrim.hidden = true;
  el.appendChild(scrim);

  function closeBox(){ scrim.hidden = true; box.innerHTML = ""; }
  function openBox(children){
    box.innerHTML = "";
    (children || []).forEach(c => box.appendChild(c));
    scrim.hidden = false;
    const first = box.querySelector("input,textarea,button");
    if (first) setTimeout(() => { try { first.focus(); if (first.select) first.select(); } catch(e){} }, 0);
  }
  scrim.addEventListener("mousedown", (e) => { if (e.target === scrim) closeBox(); });

  // ------------------------------------------------------------------- menu
  function closeMenu(){
    if (st.menu) { st.menu.remove(); st.menu = null; }
    document.removeEventListener("mousedown", menuDismiss, true);
    document.removeEventListener("keydown", menuKey, true);
    window.removeEventListener("resize", closeMenu);
  }
  function menuDismiss(e){ if (st.menu && !st.menu.contains(e.target)) closeMenu(); }
  function menuKey(e){ if (e.key === "Escape") { e.preventDefault(); closeMenu(); } }
  function openMenu(items, x, y){
    closeMenu();
    const m = mk("div", "fmgMenu");
    items.forEach(it => {
      if (it.sep) { m.appendChild(mk("div", "fmgMenuSep")); return; }
      const row = mk("button", "fmgMenuItem" + (it.danger ? " danger" : "") + (it.disabled ? " off" : ""));
      row.appendChild(mk("span", "fmgMenuLabel", it.label));
      if (it.note) row.appendChild(mk("span", "fmgMenuNote", it.note));
      if (!it.disabled) row.addEventListener("click", (e) => { e.stopPropagation(); closeMenu(); it.onClick(); });
      m.appendChild(row);
    });
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 6)) + "px";
    m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 6)) + "px";
    st.menu = m;
    setTimeout(() => {
      document.addEventListener("mousedown", menuDismiss, true);
      document.addEventListener("keydown", menuKey, true);
      window.addEventListener("resize", closeMenu);
    }, 0);
  }

  // ------------------------------------------------------------------ paths
  function inCwd(p){ return dirnameOf(p) === st.cwd; }
  function selPaths(){ return [...st.sel]; }
  function singleSel(){ const a = selPaths(); return a.length === 1 ? a[0] : null; }

  // ----------------------------------------------------- reading a path
  // Paths are read the way code reads them. "/css/style.css" written in a page
  // served out of /srv/site means /srv/site/css/style.css, so a path pasted
  // straight from a page has to find that file even though it does not exist at
  // /. Each reading is tried in turn and the winner is reported, so the answer
  // is a real path plus why it is that path — never a shrug.
  function readPath(input){
    let s = String(input == null ? "" : input).trim();
    if (!s) return null;
    if (s === "~" || s.startsWith("~/")) s = "/home/user" + s.slice(1);
    const tries = [];
    const push = (p, how) => {
      const n = normPath(p);
      if (!tries.some(t => t.path === n)) tries.push({ path: n, how });
    };
    push(s, s.startsWith("/") ? "absolute" : "in " + st.cwd);
    push(resolveRef(fs, joinPath(st.cwd, "_"), s), s.startsWith("/") ? "from the site root" : "in " + st.cwd);
    const hit = tries.find(t => fs.exists(t.path));
    if (hit) return Object.assign({}, hit, { tried: tries });
    // A bare name, or a path that is simply wrong: fall back to the disk.
    const base = basenameOf(s);
    if (base && base !== "/"){
      const named = ((fs.listDeep ? fs.listDeep("/", { maxDepth: 8 }) : []) || [])
        .filter(e => e.name.toLowerCase() === base.toLowerCase());
      if (named.length) return {
        path: named[0].path, hintName: true, tried: tries,
        how: named.length === 1 ? "the only “" + base + "” on this disk" : "first of " + named.length + " called “" + base + "”"
      };
    }
    return Object.assign({}, tries[0], { tried: tries, missing: true });
  }
  // The rows a path-shaped search adds: the exact file the path resolves to.
  function pathHit(q){
    if (!looksLikePath(q)) return null;
    const r = readPath(q);
    if (!r || r.missing || !fs.exists(r.path)) return null;
    const s = fs.stat(r.path) || { type: "file", size: 0, mtime: 0 };
    return Object.assign({}, s, { name: basenameOf(r.path), rel: "resolved: " + r.path + " (" + r.how + ")", code: true });
  }

  // ------------------------------------------------------- the location bar
  function openLoc(prefill){
    locWrap.hidden = false;
    crumb.hidden = true;
    locIn.value = prefill || "";
    updateLoc();
    setTimeout(() => { try { locIn.focus(); locIn.select(); } catch(e){} }, 0);
  }
  function closeLoc(){
    if (locWrap.hidden) return;
    locWrap.hidden = true;
    crumb.hidden = false;
    locIn.value = "";
    locHint.textContent = "";
    locHint.className = "fmgLocHint";
    try { list.focus(); } catch(e){}
  }
  function updateLoc(){
    const v = locIn.value.trim();
    locHint.textContent = "";
    locHint.className = "fmgLocHint";
    const r = readPath(v);
    if (!r) return;
    if (r.missing){ locHint.textContent = "nothing there"; locHint.classList.add("bad"); return; }
    locHint.textContent = "→ " + r.path + " · " + r.how;
    locHint.classList.add(fs.exists(r.path) ? "ok" : "bad");
  }
  function locGo(){
    const typed = locIn.value.trim();
    const r = readPath(typed);
    if (!r || r.missing){ toast("nothing found for “" + typed + "”"); return; }
    const p = r.path;
    closeLoc();
    if (!fs.exists(p)){ toast("no such path: " + p); return; }
    if (fs.isDir(p)) { go(p); return; }
    go(dirnameOf(p), { keep: true });
    selectOnly(p);
    onChange();
    toast(basenameOf(p) + " · " + p + " · in code: " + codePathOf(fs, p));
  }
  locB.addEventListener("click", () => { if (locWrap.hidden) openLoc(st.cwd); else closeLoc(); });
  locGoB.addEventListener("click", locGo);
  locXB.addEventListener("click", closeLoc);
  locIn.addEventListener("input", updateLoc);
  locIn.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); locGo(); }
    else if (e.key === "Escape") { e.preventDefault(); closeLoc(); }
  });

  // ------------------------------------------------------------------- rows
  function sortEntries(rows){
    const by = st.sort, dir = st.dir;
    const key = (e) => {
      if (by === "size") return e.type === "dir" ? -1 : (e.size || 0);
      if (by === "mtime") return e.mtime || 0;
      if (by === "kind") return (e.type === "dir" ? "0" : "1") + kindName(e) + e.name.toLowerCase();
      return e.name.toLowerCase();
    };
    return rows.slice().sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      const ka = key(a), kb = key(b);
      let c;
      if (typeof ka === "number" && typeof kb === "number") c = ka - kb;
      else c = String(ka).localeCompare(String(kb));
      if (c === 0) c = a.name.localeCompare(b.name);
      return c * dir;
    });
  }

  function entries(){
    const q = st.q.trim();
    if (!q) {
      let kids = [];
      try { kids = fs.list(st.cwd) || []; } catch(e){ kids = []; }
      // The Bin's bookkeeping (.origins.json, .keep) is not something to open.
      if (st.cwd === "/.trash") kids = kids.filter(k => k.name !== ".origins.json" && k.name !== ".keep");
      return sortEntries(kids.map(k => Object.assign({}, k, { rel: "" })));
    }
    const lq = q.toLowerCase();
    try {
      if (st.match === "text") {
        const root = st.scope === "deep" ? "/" : st.cwd;
        const hits = (fs.searchText ? fs.searchText(q, root, {}) : []) || [];
        const byPath = new Map();
        for (const h of hits) {
          let e = byPath.get(h.path);
          if (!e) {
            const s = fs.stat(h.path) || { path: h.path, name: basenameOf(h.path), type: "file", size: 0, mtime: 0 };
            e = Object.assign({}, s, { hits: [], rel: dirnameOf(h.path) });
            byPath.set(h.path, e);
          }
          if (e.hits.length < 4) e.hits.push(h);
        }
        return sortEntries([...byPath.values()]);
      }
      if (st.scope === "deep") {
        const all = (fs.listDeep ? fs.listDeep("/", { filesOnly: false, maxDepth: 8 }) : []) || [];
        return sortEntries(all.filter(e => e.name.toLowerCase().includes(lq)).map(e => Object.assign({}, e, { rel: dirnameOf(e.path) })));
      }
      let kids = [];
      try { kids = fs.list(st.cwd) || []; } catch(e){}
      return sortEntries(kids.filter(e => e.name.toLowerCase().includes(lq)));
    } catch(e){ return []; }
  }

  function hl(text, q){
    const frag = document.createDocumentFragment();
    const s = String(text == null ? "" : text);
    if (!q) { frag.appendChild(document.createTextNode(s)); return frag; }
    const lower = s.toLowerCase(), lq = q.toLowerCase();
    let i = 0;
    for (;;) {
      const at = lower.indexOf(lq, i);
      if (at === -1) { frag.appendChild(document.createTextNode(s.slice(i))); break; }
      if (at > i) frag.appendChild(document.createTextNode(s.slice(i, at)));
      const b = mk("b", "fmgMark", s.slice(at, at + q.length));
      frag.appendChild(b);
      i = at + q.length;
    }
    return frag;
  }

  // --------------------------------------------------------------- rendering
  function renderCrumb(){
    crumb.innerHTML = "";
    const parts = st.cwd === "/" ? [] : st.cwd.split("/").filter(Boolean);
    const mkSeg = (label, path, last) => {
      const b = btn(label, "fmgCrumbBtn" + (last ? " on" : ""), path);
      b.addEventListener("click", () => { if (!last) go(path); });
      b.dataset.drop = path;
      b.addEventListener("dragover", (e) => { if (dragPaths.length) { e.preventDefault(); b.classList.add("over"); } });
      b.addEventListener("dragleave", () => b.classList.remove("over"));
      b.addEventListener("drop", (e) => {
        b.classList.remove("over");
        if (!dragPaths.length) return;
        e.preventDefault(); e.stopPropagation();
        const from = dragPaths.slice(); dragPaths = [];
        moveInto(from, path);
      });
      crumb.appendChild(b);
    };
    mkSeg("/", "/", parts.length === 0);
    parts.forEach((p, i) => mkSeg(p, "/" + parts.slice(0, i + 1).join("/"), i === parts.length - 1));
    const root = webRootOf(fs, joinPath(st.cwd, "_"));
    crumb.title = st.cwd + (root !== st.cwd ? "   ·   site root: " + root : "") +
      "\nclick ⌖ or press ctrl+L to type a path as it appears in code";
  }

  function render(){
    renderCrumb();
    if (!locWrap.hidden) crumb.hidden = true;
    list.innerHTML = "";
    list.classList.toggle("grid", st.view === "grid");
    const rows = entries();
    const q = st.q.trim();
    // A path pasted into the search box is a path, not a substring: resolve it
    // the way code would and put the file it names at the top.
    const hit = pathHit(q);
    if (hit && !rows.some(e => e.path === hit.path)) rows.unshift(hit);

    if (st.creating) list.appendChild(createRow());
    if (!rows.length && !st.creating) {
      const empty = mk("div", "fmgEmpty");
      if (q) empty.textContent = "nothing matches “" + q + "”" + (st.scope === "here" ? " in this folder — try “all”" : "");
      else empty.textContent = "this folder is empty\n\npress ＋ file, or drop files here";
      list.appendChild(empty);
    }

    for (const e of rows) {
      const on = st.sel.has(e.path);
      const row = mk("div", "fmgRow" + (e.type === "dir" ? " dir" : "") + (on ? " on" : "") + (isCut(e.path) ? " cut" : ""));
      row.dataset.path = e.path;
      row.draggable = !st.renaming;
      row.appendChild(mk("span", "fmgGlyph", kindIcon(e)));
      const nameWrap = mk("div", "fmgNameWrap");
      if (st.renaming === e.path) {
        nameWrap.appendChild(renameInput(e));
      } else {
        const nm = mk("span", "fmgName");
        nm.appendChild(hl(e.name, st.match === "name" || !q ? q : ""));
        nm.title = e.path;
        nameWrap.appendChild(nm);
      }
      if (e.hits && e.hits.length) {
        const h = e.hits[0];
        const sub = mk("div", "fmgSub");
        sub.appendChild(mk("span", "fmgSubNo", String(h.line)));
        sub.appendChild(mk("span", "fmgSubText", (h.text || "").trim().slice(0, 140)));
        nameWrap.appendChild(sub);
        if (e.hits.length > 1) nameWrap.appendChild(mk("span", "fmgSubMore", "+" + (e.hits.length - 1) + " more in this file"));
      } else if (e.code || (!inCwd(e.path) && q)) {
        nameWrap.appendChild(mk("div", "fmgSub", e.rel));
      }
      row.appendChild(nameWrap);
      if (e.type === "dir" && isWebRoot(fs, e.path)) row.appendChild(mk("span", "fmgTag", "root"));
      row.appendChild(mk("span", "fmgSize", e.type === "dir" ? "" : fmtBytes(e.size)));
      row.appendChild(mk("span", "fmgTime", stamp(e.mtime)));
      const dots = ibtn("dots", "fmgDots", "actions for " + e.name);
      dots.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!st.sel.has(e.path)) selectOnly(e.path);
        const r = dots.getBoundingClientRect();
        openMenu(rowMenu(e), r.left - 130, r.bottom + 2);
      });
      row.appendChild(dots);
      wireRow(row, e);
      list.appendChild(row);
    }
    renderStatus(rows);
    syncNav();
    onSelect(selPaths());
  }

  function isCut(p){ return !!st.clip && st.clip.mode === "cut" && st.clip.paths.includes(p); }

  function renameInput(e){
    const inp = mk("input", "fmgRename");
    const base = e.name;
    inp.value = base;
    setTimeout(() => {
      inp.focus();
      const dot = base.lastIndexOf(".");
      if (dot > 0) inp.setSelectionRange(0, dot); else inp.select();
    }, 0);
    let done = false;
    const commit = async (save) => {
      if (done) return;
      done = true;
      st.renaming = null;
      const v = inp.value.trim();
      if (save && v && v !== base) await renameTo(e.path, v);
      else render();
    };
    inp.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") { ev.preventDefault(); commit(true); }
      else if (ev.key === "Escape") { ev.preventDefault(); commit(false); }
    });
    inp.addEventListener("blur", () => commit(true));
    inp.addEventListener("click", (ev) => ev.stopPropagation());
    return inp;
  }

  function createRow(){
    const isDir = st.creating === "dir";
    const row = mk("div", "fmgRow creating" + (isDir ? " dir" : ""));
    row.appendChild(mk("span", "fmgGlyph", isDir ? ICONS.dir : ICONS.text));
    const inp = mk("input", "fmgRename");
    inp.value = isDir ? "new-folder" : "untitled.md";
    inp.placeholder = isDir ? "folder name" : "file name";
    const hint = mk("span", "fmgCreateHint", isDir ? "new folder" : "new file");
    row.appendChild(inp); row.appendChild(hint);
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const kind = st.creating;
      st.creating = null;
      const name = inp.value.trim();
      if (!save || !name) { render(); return; }
      try {
        const target = uniqueIn(fs, st.cwd, name);
        if (kind === "dir") await fs.mkdir(target);
        else await fs.write(target, "");
        onChange();
        go(st.cwd, { keep: true });
        st.sel.clear(); st.sel.add(target);
        render();
        if (kind === "file") openPath(target);
        toast("created " + basenameOf(target));
      } catch(e){ toast("could not create: " + ((e && e.message) || e)); render(); }
    };
    inp.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
      else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
    });
    inp.addEventListener("blur", () => finish(true));
    return row;
  }

  function renderStatus(rows){
    const sel = selPaths();
    const st2 = fs.size ? fs.size() : null;
    const bits = [];
    if (st.q.trim()) bits.push(rows.length + (rows.length === 1 ? " match" : " matches"));
    else bits.push(rows.length + (rows.length === 1 ? " item" : " items"));
    if (sel.length) {
      let bytes = 0, files = 0;
      for (const p of sel) {
        if (fs.isDir(p)) continue;
        const s = fs.stat(p);
        if (s) { bytes += s.size || 0; files++; }
      }
      bits.push(sel.length + " selected" + (files ? " · " + fmtBytes(bytes) : ""));
    }
    if (st.clip) bits.push("clipboard: " + st.clip.paths.length + " " + st.clip.mode);
    if (st2) bits.push(fmtBytes(st2.bytes || 0) + " used");
    status.textContent = bits.join("   ·   ");
    status.title = st.cwd;
  }

  function syncNav(){
    backB.disabled = st.hi <= 0;
    fwdB.disabled = st.hi >= st.hist.length - 1;
    upB.disabled = st.cwd === "/";
    backB.classList.toggle("off", backB.disabled);
    fwdB.classList.toggle("off", fwdB.disabled);
  }

  // -------------------------------------------------------------- selection
  function selectOnly(p){ st.sel.clear(); st.sel.add(p); st.anchor = p; render(); }
  function toggle(p){
    if (st.sel.has(p)) st.sel.delete(p); else st.sel.add(p);
    st.anchor = p;
    render();
  }
  function rangeTo(p){
    const rows = [...list.querySelectorAll(".fmgRow[data-path]")].map(r => r.dataset.path);
    const a = rows.indexOf(st.anchor == null ? p : st.anchor);
    const b = rows.indexOf(p);
    if (a === -1 || b === -1) return selectOnly(p);
    st.sel.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) st.sel.add(rows[i]);
    render();
  }
  function selectAllRows(){
    const rows = [...list.querySelectorAll(".fmgRow[data-path]")].map(r => r.dataset.path);
    st.sel = new Set(rows);
    render();
  }

  function wireRow(row, e){
    row.addEventListener("mousedown", (ev) => {
      if (ev.button === 2) {
        if (!st.sel.has(e.path)) selectOnly(e.path);
        return;
      }
      if (ev.button !== 0) return;
      if (ev.metaKey || ev.ctrlKey) { ev.preventDefault(); toggle(e.path); return; }
      if (ev.shiftKey && st.anchor) { ev.preventDefault(); rangeTo(e.path); return; }
      if (!st.sel.has(e.path)) { st.sel.clear(); st.sel.add(e.path); st.anchor = e.path; render(); }
    });
    row.addEventListener("click", (ev) => {
      if (ev.detail > 1) return;
      // mousedown keeps a multi-selection intact so it can be dragged as a
      // group; letting go on a row that was already part of it collapses the
      // selection onto that row, like every other file manager.
      if (st.sel.size > 1 && st.sel.has(e.path)) { selectOnly(e.path); return; }
      onSelect(selPaths());
    });
    row.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      if (e.type === "dir") { go(e.path); return; }
      openPath(e.path);
    });
    row.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      if (!st.sel.has(e.path)) selectOnly(e.path);
      openMenu(rowMenu(e), ev.clientX, ev.clientY);
    });
    row.addEventListener("dragstart", (ev) => {
      const paths = st.sel.has(e.path) ? selPaths() : [e.path];
      dragPaths = paths;
      try {
        ev.dataTransfer.setData("text/plain", paths.join("\n"));
        ev.dataTransfer.setData("application/x-lapse-paths", paths.join("\n"));
        ev.dataTransfer.effectAllowed = "copyMove";
      } catch(x){}
      row.classList.add("dragging");
    });
    row.addEventListener("dragend", () => { dragPaths = []; row.classList.remove("dragging"); list.classList.remove("dropin"); });
    if (e.type === "dir") {
      row.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        row.classList.add("over");
        list.classList.remove("dropin");
      });
      row.addEventListener("dragleave", () => row.classList.remove("over"));
      row.addEventListener("drop", async (ev) => {
        row.classList.remove("over");
        ev.preventDefault();
        ev.stopPropagation();
        list.classList.remove("dropin");
        await handleDrop(ev, e.path);
      });
    }
  }

  // ---------------------------------------------------------------- actions
  let dragPaths = [];

  async function handleDrop(ev, dir){
    const files = ev.dataTransfer && ev.dataTransfer.files;
    if (files && files.length) {
      await dropOsFiles(files, dir || st.cwd);
      return;
    }
    let paths = dragPaths.slice();
    if (!paths.length) {
      const raw = (ev.dataTransfer && (ev.dataTransfer.getData("application/x-lapse-paths") || ev.dataTransfer.getData("text/plain"))) || "";
      paths = raw.split("\n").map(s => s.trim()).filter(Boolean);
    }
    dragPaths = [];
    if (!paths.length) return;
    await moveInto(paths, dir || st.cwd);
  }

  async function dropOsFiles(files, dir){
    let n = 0;
    for (const f of files) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        // A dropped folder arrives as a zero-byte entry named like the folder;
        // nothing can be done with it in a browser, so say so instead of
        // creating a mystery empty file.
        if (!f.type && f.size === 0) { toast("skipped folder (browsers cannot copy folders): " + f.name); continue; }
        await fs.write(uniqueIn(fs, dir, f.name), bytes);
        n++;
      } catch(e){ toast(f.name + ": " + ((e && e.message) || e)); }
    }
    if (n) { toast("added " + n + " file" + (n === 1 ? "" : "s") + " to " + dir); onChange(); go(st.cwd, { keep: true }); }
  }

  async function moveInto(paths, dir){
    dir = normPath(dir);
    let n = 0;
    for (const p of paths) {
      if (p === dir) continue;
      if (fs.isDir(p) && (dir + "/").startsWith(p + "/")) { toast("cannot move a folder into itself"); continue; }
      if (dirnameOf(p) === dir) continue;
      const target = fs.exists(joinPath(dir, basenameOf(p)))
        ? uniqueIn(fs, dir, basenameOf(p))
        : joinPath(dir, basenameOf(p));
      try { await fs.mv(p, target); n++; } catch(e){ toast("move failed: " + ((e && e.message) || e)); }
    }
    if (n) {
      toast("moved " + n + " item" + (n === 1 ? "" : "s") + " → " + dir);
      st.sel.clear();
      onChange();
      go(st.cwd, { keep: true });
    }
  }

  async function renameTo(from, name){
    const to = joinPath(dirnameOf(from), name);
    if (to === from) { render(); return; }
    if (fs.exists(to)) { toast("something called “" + name + "” is already here"); render(); return; }
    try {
      await fs.mv(from, to);
      if (st.sel.has(from)) { st.sel.delete(from); st.sel.add(to); }
      if (opts.onRenamed) opts.onRenamed(from, to);
      onChange();
      go(st.cwd, { keep: true });
      render();
      toast("renamed to " + name);
    } catch(e){ toast("rename failed: " + ((e && e.message) || e)); render(); }
  }

  function trashOrigins(){
    try { return JSON.parse(fs.readText("/.trash/.origins.json")) || {}; }
    catch(e){ return {}; }
  }
  function saveOrigins(o){
    try { fs.write("/.trash/.origins.json", JSON.stringify(o)); } catch(e){}
  }
  function inTrash(p){ return p === "/.trash" || String(p).startsWith("/.trash/"); }

  async function restorePaths(paths){
    const origins = trashOrigins();
    let n = 0;
    for (const p of paths) {
      if (!inTrash(p) || p === "/.trash") continue;
      const base = basenameOf(p);
      let dir = origins[base] || "/home/user";
      try { if (!fs.exists(dir) || !fs.isDir(dir)) dir = "/home/user"; } catch(e){ dir = "/home/user"; }
      try {
        const target = uniqueIn(fs, dir, base);
        await fs.mv(p, target);
        delete origins[base];
        n++;
        if (st.sel.has(p)) st.sel.delete(p);
      } catch(e){ toast("restore failed: " + ((e && e.message) || e)); }
    }
    if (n) {
      saveOrigins(origins);
      toast("restored " + n + (n === 1 ? " item" : " items"));
      onChange();
      go(st.cwd, { keep: true });
    }
  }

  async function emptyTrash(){
    let kids = [];
    try { kids = fs.list("/.trash").filter(e => e.name !== ".origins.json" && e.name !== ".keep"); } catch(e){}
    if (!kids.length) { toast("Recycle Bin is already empty"); return; }
    const ok = await confirmDlg({
      title: "empty the Recycle Bin?",
      body: kids.length + " item" + (kids.length === 1 ? "" : "s") + " will be permanently deleted.\n\nthis cannot be undone.",
      danger: true, okLabel: "empty"
    });
    if (!ok) return;
    let n = 0;
    for (const k of kids) {
      try { await fs.rm(k.path, { recursive: true }); n++; } catch(e){}
    }
    saveOrigins({});
    st.sel.clear();
    toast("emptied " + n + (n === 1 ? " item" : " items"));
    onChange();
    go(st.cwd, { keep: true });
  }

  async function removePaths(paths, opts2){
    opts2 = opts2 || {};
    // Outside the Bin, delete means "move to the Recycle Bin" — the desktop
    // icon opens /.trash, where things can be restored or emptied for real.
    if (!opts2.permanent && !paths.every(inTrash) && st.cwd !== "/.trash") {
      try { if (!fs.exists("/.trash")) await fs.mkdir("/.trash"); } catch(e){}
      const origins = trashOrigins();
      let n = 0;
      for (const p of paths) {
        if (inTrash(p)) continue;
        try {
          const base = basenameOf(p);
          const target = uniqueIn(fs, "/.trash", base);
          await fs.mv(p, target);
          origins[basenameOf(target)] = dirnameOf(p);
          n++;
          if (st.sel.has(p)) st.sel.delete(p);
        } catch(e){ toast("could not recycle: " + ((e && e.message) || e)); }
      }
      if (n) {
        saveOrigins(origins);
        toast("moved " + n + (n === 1 ? " item" : " items") + " to the Recycle Bin");
        onChange();
        go(st.cwd, { keep: true });
      }
      return;
    }
    const only = paths.length === 1 ? basenameOf(paths[0]) : null;
    let hasDir = false;
    for (const p of paths) if (fs.isDir(p)) hasDir = true;
    const ok = opts2.silent ? true : await confirmDlg({
      title: paths.length === 1 ? "delete " + only + " forever?" : "delete " + paths.length + " items forever?",
      body: (paths.length === 1 ? paths[0] : paths.slice(0, 6).join("\n") + (paths.length > 6 ? "\n…" : "")) + (hasDir ? "\n\nfolders go with everything inside them." : "") + "\n\nthis cannot be undone.",
      danger: true, okLabel: "delete"
    });
    if (!ok) return;
    const origins = trashOrigins();
    let n = 0;
    for (const p of paths) {
      try { await fs.rm(p, { recursive: true }); n++; if (st.sel.has(p)) st.sel.delete(p); delete origins[basenameOf(p)]; }
      catch(e){ toast("delete failed: " + ((e && e.message) || e)); }
    }
    saveOrigins(origins);
    toast("deleted " + n + (n === 1 ? " item" : " items"));
    onChange();
    go(st.cwd, { keep: true });
  }

  async function duplicate(paths){
    let n = 0;
    for (const p of paths) {
      const target = uniqueIn(fs, dirnameOf(p), basenameOf(p));
      try { await fs.cp(p, target); n++; st.sel.add(target); } catch(e){ toast("copy failed: " + ((e && e.message) || e)); }
    }
    if (n) { onChange(); go(st.cwd, { keep: true }); toast("duplicated " + n); }
  }

  function setClip(mode, paths){
    if (!paths.length) return;
    st.clip = { mode, paths: paths.slice() };
    toast(paths.length + (paths.length === 1 ? " item " : " items ") + (mode === "cut" ? "cut" : "copied"));
    render();
  }

  async function pasteInto(dir){
    if (!st.clip || !st.clip.paths.length) return;
    const mode = st.clip.mode;
    const paths = st.clip.paths.slice();
    let n = 0;
    for (const p of paths) {
      if (mode === "cut" && dirnameOf(p) === dir) continue;
      const target = uniqueIn(fs, dir, basenameOf(p));
      try { if (mode === "cut") await fs.mv(p, target); else await fs.cp(p, target); n++; }
      catch(e){ toast("paste failed: " + ((e && e.message) || e)); }
    }
    if (mode === "cut") st.clip = null;
    if (n) { toast("pasted " + n + " item" + (n === 1 ? "" : "s") + " into " + dir); onChange(); go(st.cwd, { keep: true }); }
    else render();
  }

  async function copyPath(paths, note){
    const text = paths.length === 1 ? paths[0] : paths.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast(note || "path copied");
    } catch(e){
      const ta = mk("textarea", "fmgHidden");
      ta.value = text;
      el.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast(note || "path copied"); } catch(x){ toast("could not copy"); }
      ta.remove();
    }
  }

  async function downloadPath(p){
    try {
      if (opts.download) { opts.download(p); return; }
      const s = fs.stat(p);
      const bytes = fs.readBytes(p);
      const url = URL.createObjectURL(new Blob([bytes], { type: (s && s.mime) || "application/octet-stream" }));
      const a = mk("a");
      a.href = url; a.download = basenameOf(p);
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast("downloaded " + basenameOf(p));
    } catch(e){ toast("download failed: " + ((e && e.message) || e)); }
  }

  async function compress(paths){
    try {
      const { zipSync, strToU8 } = await loadFflate();
      const bag = {};
      const root = paths.length === 1 && fs.isDir(paths[0]) ? paths[0] : null;
      const files = [];
      for (const p of paths) {
        if (fs.isDir(p)) files.push(...fs.listDeep(p, { filesOnly: true }));
        else files.push(fs.stat(p));
      }
      if (!files.length) { toast("nothing to compress"); return; }
      for (const f of files) {
        const rel = (root ? f.path.slice(root.length + 1) : basenameOf(f.path));
        bag[rel] = fs.readBytes(f.path);
      }
      const bytes = zipSync(bag, { level: 6 });
      const base = paths.length === 1 ? basenameOf(paths[0]).replace(/\.[^.]+$/, "") : "archive";
      const out = uniqueIn(fs, st.cwd, base + ".zip");
      await fs.write(out, bytes, { mime: "application/zip" });
      onChange();
      go(st.cwd, { keep: true });
      st.sel.clear(); st.sel.add(out);
      render();
      toast("compressed " + files.length + " file" + (files.length === 1 ? "" : "s") + " → " + basenameOf(out) + " (" + fmtBytes(bytes.length) + ")");
    } catch(e){ toast("compress failed: " + ((e && e.message) || e)); }
  }

  async function extract(p){
    try {
      const { unzipSync, strFromU8 } = await loadFflate();
      const bytes = fs.readBytes(p);
      const out = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      const dir = uniqueIn(fs, st.cwd, basenameOf(p).replace(/\.(zip|jar|whl|apk|epub)$/i, "") || "extracted");
      await fs.mkdir(dir);
      let n = 0;
      for (const [name, data] of Object.entries(out)) {
        if (/\/$/.test(name)) { await fs.mkdir(joinPath(dir, name)); continue; }
        try { await fs.write(joinPath(dir, name), data); n++; } catch(e){}
      }
      onChange();
      go(st.cwd, { keep: true });
      st.sel.clear(); st.sel.add(dir);
      render();
      toast("extracted " + n + " file" + (n === 1 ? "" : "s") + " → " + basenameOf(dir));
    } catch(e){ toast("could not extract: " + ((e && e.message) || e)); }
  }

  function props(p){
    const s = fs.stat(p) || { size: 0, type: "file", mime: "" };
    const parts = [];
    parts.push(mk("div", "fmgBoxTitle", basenameOf(p)));
    const tbl = mk("div", "fmgProps");
    const add = (k, v) => {
      const r = mk("div", "fmgPropRow");
      r.appendChild(mk("span", null, k));
      r.appendChild(mk("b", null, v));
      tbl.appendChild(r);
    };
    add("kind", kindName(s));
    add("where", dirnameOf(p));
    add("size", s.type === "dir" ? fmtBytes((fs.listDeep ? fs.listDeep(p, { filesOnly: true }) : []).reduce((a, f) => a + (f.size || 0), 0)) : fmtBytes(s.size || 0));
    if (s.type === "file" && isTextPath(p)) {
      try { add("lines", String(fs.readText(p).split("\n").length)); } catch(e){}
    }
    add("type", s.mime || guessMime(p) || "?");
    add("modified", s.mtime ? new Date(s.mtime).toLocaleString() : "—");
    add("path", p);
    // What the path is inside the code that serves it, and which directory a
    // leading slash in that code is measured from.
    const code = codePathOf(fs, p);
    if (code !== p) add("in code", code);
    if (s.type === "file" && isTextPath(p)) {
      const root = webRootOf(fs, p);
      if (root !== dirnameOf(p)) add("web root", root);
    }
    if (s.type === "dir") {
      try { add("contains", (fs.listDeep(p, { filesOnly: true }) || []).length + " files"); } catch(e){}
    }
    parts.push(tbl);
    const row = mk("div", "fmgBoxRow");
    const copy = btn("copy path", "fmgBtn");
    copy.addEventListener("click", () => copyPath([p]));
    const dl = btn("download", "fmgBtn");
    dl.addEventListener("click", () => downloadPath(p));
    const ok = btn("close", "fmgBtn primary");
    ok.addEventListener("click", closeBox);
    row.appendChild(copy);
    if (s.type === "file") row.appendChild(dl);
    row.appendChild(ok);
    parts.push(row);
    openBox(parts);
  }

  function openPath(p){
    if (onOpenHook) return onOpenHook(p, kindName(fs.stat(p)));
    const kind = kindName(fs.stat(p));
    toast("no app for " + p + " (" + kind + ")");
  }

  function newHere(){
    st.creating = "file";
    render();
  }

  // --------------------------------------------------------------- menus
  function rowMenu(e){
    const p = e.path;
    const many = st.sel.size > 1;
    const paths = many ? selPaths() : [p];
    // Inside the Recycle Bin the menu is restore / destroy, not copy / move.
    if (inTrash(p) && p !== "/.trash") {
      return [
        { label: many ? "restore " + paths.length + " items" : "restore", note: "to " + ((trashOrigins()[basenameOf(p)] || "/home/user")), onClick: () => restorePaths(paths) },
        { sep: true },
        { label: "empty the Recycle Bin", danger: true, onClick: emptyTrash },
        { sep: true },
        { label: many ? "delete " + paths.length + " items forever" : "delete forever", danger: true, note: "del", onClick: () => removePaths(paths, { permanent: true }) }
      ];
    }
    const isDir = e.type === "dir";
    const items = [];
    if (!many) {
      items.push({ label: isDir ? "open" : "open", note: isDir ? "enter the folder" : "in the right app", onClick: () => { if (isDir) go(p); else openPath(p); } });
      if (!isDir) {
        items.push({ label: "open in the editor", onClick: () => (opts.onEdit ? opts.onEdit(p) : openPath(p)) });
        items.push({ label: "preview", onClick: () => (opts.onPreview ? opts.onPreview(p) : openPath(p)) });
      }
      items.push({ sep: true });
    }
    items.push({ label: many ? "copy " + paths.length + " items" : "copy", note: "ctrl+c", onClick: () => setClip("copy", paths) });
    items.push({ label: many ? "cut " + paths.length + " items" : "cut", note: "ctrl+x", onClick: () => setClip("cut", paths) });
    if (st.clip) items.push({ label: "paste into " + (isDir ? e.name : "this folder"), note: "ctrl+v", onClick: () => pasteInto(isDir ? p : st.cwd) });
    items.push({ label: "duplicate", onClick: () => duplicate(paths) });
    items.push({ label: "rename", note: "f2", disabled: many, onClick: () => { st.renaming = p; render(); } });
    items.push({ sep: true });
    if (!many && !isDir) items.push({ label: "download to your device", onClick: () => downloadPath(p) });
    items.push({ label: "copy path", note: many ? paths.length + " paths" : "", onClick: () => copyPath(paths) });
    // The other half of the path story: what this file is called inside the
    // code that serves it. /srv/site/css/style.css is /css/style.css there.
    if (!many) {
      const code = codePathOf(fs, p);
      items.push({ label: "copy path as code", note: code === p ? "" : code, onClick: () => copyPath([code], "code path copied") });
    }
    if (canArchive) {
      items.push({ label: "compress to .zip", onClick: () => compress(paths) });
      if (!many && !isDir && /\.zip$/i.test(p)) items.push({ label: "extract here", onClick: () => extract(p) });
    }
    items.push({ sep: true });
    if (!many) items.push({ label: "properties", onClick: () => props(p) });
    items.push({ label: many ? "delete " + paths.length + " items" : "delete", danger: true, note: "recycle", onClick: () => removePaths(paths) });
    return items;
  }

  function barMenu(){
    const has = st.sel.size > 0;
    const paths = selPaths();
    if (st.cwd === "/.trash") {
      return [
        { label: has ? "restore " + paths.length + " selected" : "restore", disabled: !has, onClick: () => restorePaths(paths) },
        { label: "empty the Recycle Bin", danger: true, onClick: emptyTrash },
        { sep: true },
        { label: has ? "delete " + paths.length + " selected forever" : "delete forever", danger: true, disabled: !has, onClick: () => removePaths(paths, { permanent: true }) }
      ];
    }
    return [
      { label: "select all", note: "ctrl+a", onClick: selectAllRows },
      { label: "new file", note: "ctrl+alt+n", onClick: newHere },
      { label: "new folder", note: "ctrl+shift+n", onClick: () => { st.creating = "dir"; render(); } },
      { sep: true },
      { label: "paste here", note: st.clip ? st.clip.paths.length + " on the clipboard" : "nothing copied", disabled: !st.clip, onClick: () => pasteInto(st.cwd) },
      { label: "upload files here", disabled: !canUpload, onClick: uploadFiles },
      { sep: true },
      { label: "open in the terminal", note: "cd " + st.cwd, onClick: () => (opts.onTerminal ? opts.onTerminal(st.cwd) : toast("no terminal here")) },
      { label: "go to a path…", note: "ctrl+L · /css/style.css", onClick: () => openLoc(st.cwd) },
      { label: "copy this path", onClick: () => copyPath([st.cwd]) },
      { label: "copy this path as code", note: codePathOf(fs, st.cwd), onClick: () => copyPath([codePathOf(fs, st.cwd)], "code path copied") },
      { sep: true },
      { label: has ? "properties of " + paths.length + " selected" : "properties of this folder", onClick: () => props(has ? paths[0] : st.cwd) },
      { label: has ? "delete " + paths.length + " selected" : "delete this folder", danger: true, disabled: !has, onClick: () => removePaths(paths) }
    ];
  }

  function sortMenu(x, y){
    const opts2 = [["name", "name"], ["size", "size"], ["mtime", "date modified"], ["kind", "kind"]];
    const items = opts2.map(([id, label]) => ({
      label: (st.sort === id ? "✓ " : "   ") + label,
      note: st.dir === 1 ? "a→z" : "z→a",
      onClick: () => { if (st.sort === id) st.dir = -st.dir; else { st.sort = id; st.dir = 1; } render(); }
    }));
    items.push({ sep: true });
    items.push({ label: "folders first", disabled: true });
    openMenu(items, x, y);
  }

  // ---------------------------------------------------------------- keyboard
  function key(e){
    const mod = e.ctrlKey || e.metaKey;
    const focused = document.activeElement;
    const typing = focused && (focused.tagName === "INPUT" || focused.tagName === "TEXTAREA");
    if (typing && focused !== searchIn) return;
    if (mod) {
      const k = e.key.toLowerCase();
      if (k === "a") { e.preventDefault(); selectAllRows(); return; }
      if (k === "c") { if (st.sel.size) { e.preventDefault(); setClip("copy", selPaths()); } return; }
      if (k === "x") { if (st.sel.size) { e.preventDefault(); setClip("cut", selPaths()); } return; }
      if (k === "v") { e.preventDefault(); pasteInto(st.cwd); return; }
      if (k === "n" && e.altKey) { e.preventDefault(); newHere(); return; }
      if (k === "n" && e.shiftKey) { e.preventDefault(); st.creating = "dir"; render(); return; }
      if (k === "f") { e.preventDefault(); searchIn.focus(); searchIn.select(); return; }
      if (k === "l") { e.preventDefault(); openLoc(st.cwd); return; }
      if (k === "r") { e.preventDefault(); refresh(); return; }
      return;
    }
    if (e.key === "/") { e.preventDefault(); openLoc(st.cwd + "/"); return; }
    if (e.key === "Escape") {
      if (!locWrap.hidden) { closeLoc(); return; }
      if (st.q || searchIn.value) { searchIn.value = ""; st.q = ""; render(); }
      else if (st.sel.size) { st.sel.clear(); render(); }
      return;
    }
    if (e.key === "Enter") {
      const one = singleSel();
      if (one) { e.preventDefault(); if (fs.isDir(one)) go(one); else openPath(one); }
      return;
    }
    if (e.key === "Backspace") { e.preventDefault(); up(); return; }
    if (e.key === "Delete") { if (st.sel.size) { e.preventDefault(); removePaths(selPaths()); } return; }
    if (e.key === "F2") { const one = singleSel(); if (one) { e.preventDefault(); st.renaming = one; render(); } return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const rows = [...list.querySelectorAll(".fmgRow[data-path]")].map(r => r.dataset.path);
      if (!rows.length) return;
      const cur = singleSel();
      let i = cur ? rows.indexOf(cur) : -1;
      i = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
      selectOnly(rows[i]);
      const rowEl = list.querySelector('.fmgRow[data-path="' + CSS.escape(rows[i]) + '"]');
      if (rowEl && rowEl.scrollIntoView) rowEl.scrollIntoView({ block: "nearest" });
    }
  }

  // ------------------------------------------------------------------ events
  function uploadFiles(){
    if (!canUpload) return;
    const inp = mk("input");
    inp.type = "file";
    inp.multiple = true;
    inp.addEventListener("change", async () => {
      let n = 0;
      for (const f of inp.files) {
        try { await fs.write(uniqueIn(fs, st.cwd, f.name), new Uint8Array(await f.arrayBuffer())); n++; }
        catch(e){ toast(f.name + ": " + ((e && e.message) || e)); }
      }
      if (n) { toast("uploaded " + n + " file" + (n === 1 ? "" : "s")); onChange(); go(st.cwd, { keep: true }); }
    });
    inp.click();
  }

  backB.addEventListener("click", () => { if (st.hi > 0) { st.hi--; st.cwd = st.hist[st.hi]; refresh(); } });
  fwdB.addEventListener("click", () => { if (st.hi < st.hist.length - 1) { st.hi++; st.cwd = st.hist[st.hi]; refresh(); } });
  upB.addEventListener("click", up);
  fileB.addEventListener("click", newHere);
  dirB.addEventListener("click", () => { st.creating = "dir"; render(); });
  upFileB.addEventListener("click", uploadFiles);
  refreshB.addEventListener("click", () => { refresh(); toast("refreshed"); });
  sortB.addEventListener("click", (e) => { const r = sortB.getBoundingClientRect(); sortMenu(r.left - 90, r.bottom + 2); });
  moreB.addEventListener("click", (e) => { const r = moreB.getBoundingClientRect(); openMenu(barMenu(), r.right - 240, r.bottom + 2); });
  searchClear.addEventListener("click", () => { searchIn.value = ""; st.q = ""; render(); searchIn.focus(); });
  searchIn.addEventListener("input", () => { st.q = searchIn.value; render(); });
  searchIn.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); searchIn.value = ""; st.q = ""; render(); list.focus(); }
    if (e.key === "Enter") {
      const first = list.querySelector(".fmgRow[data-path]");
      if (first) { const p = first.dataset.path; if (fs.isDir(p)) go(p); else openPath(p); }
    }
    if (e.key === "ArrowDown") { e.preventDefault(); list.focus(); }
  });
  function setScope(v){ st.scope = v; hereB.classList.toggle("on", v === "here"); deepB.classList.toggle("on", v === "deep"); render(); }
  function setMatch(v){ st.match = v; nameB.classList.toggle("on", v === "name"); textB.classList.toggle("on", v === "text"); render(); }
  hereB.addEventListener("click", () => setScope("here"));
  deepB.addEventListener("click", () => setScope("deep"));
  nameB.addEventListener("click", () => setMatch("name"));
  textB.addEventListener("click", () => setMatch("text"));

  list.addEventListener("keydown", key);
  // Focus can be on a toolbar button or a breadcrumb segment; keys typed there
  // should still act on the listing.
  el.addEventListener("keydown", (e) => { if (e.target !== list && e.target !== searchIn) key(e); });
  list.addEventListener("mousedown", (e) => {
    if (e.target === list) { st.sel.clear(); render(); list.focus(); }
  });
  list.addEventListener("contextmenu", (e) => {
    if (e.target !== list) return;
    e.preventDefault();
    openMenu(barMenu(), e.clientX, e.clientY);
  });
  list.addEventListener("paste", async (e) => {
    const items = e.clipboardData;
    if (!items) return;
    const files = [...(items.files || [])];
    if (files.length) { e.preventDefault(); await dropOsFiles(files, st.cwd); return; }
    if (st.clip && st.clip.paths.length) { e.preventDefault(); pasteInto(st.cwd); }
  });
  // Dropping onto the empty area of the list moves into the current folder.
  list.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (dragPaths.length) list.classList.add("dropin");
  });
  list.addEventListener("dragleave", () => list.classList.remove("dropin"));
  list.addEventListener("drop", async (e) => {
    e.preventDefault();
    list.classList.remove("dropin");
    if (e.target !== list && e.target.closest && e.target.closest(".fmgRow")) return;
    await handleDrop(e, st.cwd);
  });

  el.addEventListener("mousedown", (e) => {
    if (st.menu && !st.menu.contains(e.target)) closeMenu();
  }, true);

  // ------------------------------------------------------------------- nav
  function go(dir, o){
    const p = normPath(dir);
    if (p === st.cwd && !(o && o.keep)) { render(); return; }
    if (!fs.exists(p) || !fs.isDir(p)) { toast("no such folder: " + p); return; }
    if (!(o && o.keep)) {
      st.hi++;
      st.hist = st.hist.slice(0, st.hi);
      st.hist.push(p);
    }
    st.cwd = p;
    st.sel.clear();
    st.anchor = null;
    st.renaming = null;
    if (!(o && o.keepSearch)) st.q = "";
    if (searchIn.value) searchIn.value = "";
    render();
  }
  function up(){
    if (st.cwd === "/") return;
    go(dirnameOf(st.cwd));
  }
  function refresh(){
    // Never yank the rug out from under an in-progress rename or new-file row:
    // a disk change from the agent or the terminal can arrive mid-keystroke.
    if (st.renaming || st.creating) return;
    // A folder can vanish under us (the agent deleted it) — fall back to root.
    if (!fs.exists(st.cwd) || !fs.isDir(st.cwd)) {
      st.cwd = "/";
      st.hist = ["/"]; st.hi = 0;
    }
    render();
  }

  st.hist = [st.cwd]; st.hi = 0;
  // A narrow window hides the size/date columns rather than squeezing the names
  // into three characters.
  function fit(){
    const w = el.getBoundingClientRect().width || el.clientWidth || 0;
    if (w) el.classList.toggle("narrow", w < 430);
  }
  if (typeof ResizeObserver === "function") {
    try {
      const ro = new ResizeObserver(fit);
      ro.observe(el);
      el._ro = ro;
    } catch(e){}
  } else {
    window.addEventListener("resize", fit);
  }
  fit();
  render();
  setTimeout(() => { try { list.focus(); } catch(e){} }, 60);

  return {
    el,
    refresh,
    render,
    go,
    cwd: () => st.cwd,
    selected: () => selPaths(),
    selection: () => selPaths(),
    clipboard: () => st.clip,
    setSelection(paths){ st.sel = new Set(paths || []); render(); },
    focus: () => { try { list.focus(); } catch(e){} },
    select(path){ const p = normPath(path); if (dirnameOf(p) !== st.cwd) go(dirnameOf(p)); selectOnly(p); },
    setSort(s){ st.sort = s; render(); },
    destroy(){ closeMenu(); closeBox(); if (el._ro) try { el._ro.disconnect(); } catch(e){} window.removeEventListener("resize", fit); el.remove(); }
  };
}

// ---------------------------------------------------------------------------
// The desktop app. Everything real lives in createFileManager above; this is the
// thin desktop wrapper: open files in the right app, and offer "open terminal".
export const filesApp = {
  icon: "🗂",
  mount(win, ctx){
    const { c } = ctx;
    const { kindOf } = ctx.ui;

    function openPath(p){
      if (/\.(exe|com)$/i.test(p)) return ctx.open("runner", { path: p, key: p });
      const kind = kindOf(p);
      if (kind === "image") ctx.open("image", { path: p, key: p });
      else if (kind === "page") ctx.open("browser", { url: "file:" + p, path: p, key: p });
      else if (kind === "other") ctx.open("preview", { path: p, key: p });
      else ctx.open("editor", { path: p, key: p });
    }

    const fm = createFileManager({
      fs: c.fs,
      cwd: (ctx.opts.dir && c.fs.isDir(ctx.opts.dir)) ? ctx.opts.dir
        : (ctx.opts.path && c.fs.isDir(ctx.opts.path) ? ctx.opts.path : ctx.ui.defaultCwd(c)),
      toast: (m) => ctx.toast(m),
      confirm: (o) => ctx.ui.confirm(Object.assign({ danger: true }, o)),
      onOpen: (p) => openPath(p),
      onEdit: (p) => ctx.open("editor", { path: p, key: p }),
      onPreview: (p) => {
        if (kindOf(p) === "page") ctx.open("browser", { url: "file:" + p, path: p, key: p });
        else if (kindOf(p) === "image") ctx.open("image", { path: p, key: p });
        else ctx.open("preview", { path: p, key: p });
      },
      onTerminal: (dir) => ctx.open("terminal", { cmd: "cd " + dir + " && ls" }),
      onChange: () => c.touch(),
      onRenamed: (from, to) => { if (ctx.opts.key === from) ctx.opts.key = to; }
    });

    win.body.appendChild(fm.el);
    // Opening with { key: "/some/file" } means "show me this file" (this is how
    // "reveal in files" works from the notes app and the editor).
    if (ctx.opts.key && c.fs.exists(ctx.opts.key)) {
      try { fm.select(ctx.opts.key); } catch(e){}
    }
    const un = ctx.on((ev) => {
      if (ev.type === "container-touch" || ev.type === "container-job") fm.refresh();
    });
    ctx.setTitle("Files — " + fm.cwd());
    // A second `open("files", {...})` while this window is up must still take
    // you where it promised to (the browser's "open /downloads in Files", the
    // notes app's "reveal in files"): re-target the live window.
    win.onReuse = (o) => {
      o = o || {};
      if (o.dir && c.fs.isDir(o.dir)) fm.go(o.dir);
      else if (o.key && c.fs.exists(o.key)) fm.select(o.key);
      else if (o.path && c.fs.exists(o.path)) fm.go(o.path);
      fm.focus();
      ctx.setTitle("Files — " + fm.cwd());
    };
    return () => { un(); fm.destroy(); };
  }
};
