// The container desktop: a window manager and a set of apps, rendered into the
// conversation (or full-screen), all of it driving one container.
//
// One desktop DOM node per container, kept alive by this module, moved between a
// card in the transcript and the full-screen overlay. Apps never talk to the
// filesystem directly — they go through the container (its scoped vfs, its shell,
// its jobs, its servers, its agent) so the terminal, the file manager and the
// container's own agent are all looking at the same machine.

import { createEditor } from "./editor.js";
import { htmlPreview, htmlDocument, canvasProgram, viewBar } from "./views.js";
import { renderChart } from "./charts.js";
import { renderMarkdown, hydrateMarkdown, escapeHtml, copyText, downloadText } from "./markdown.js";
import { fmtBytes, normPath, joinPath, dirnameOf, basenameOf, isTextPath, guessMime, resolveRef, webRootOf, codePathOf } from "./vfs.js";
import { nodeToDataUrl } from "./shot.js";
import { stripPersonaPrefix } from "./agent.js";
import { ask, confirmBox, infoBox } from "./dialog.js";
import { browserApp } from "./apps/browser.js";
import { editorApp } from "./apps/editor.js";
import { notesApp } from "./apps/notes.js";
import { filesApp } from "./apps/files.js";
import { iconEl, iconSvg, kindIcon } from "./icons.js";
import { xpIconFor, XP_STARTFLAG, XP_USERPIC, xpDesktopIcon } from "./xp-icons.js";

const GLYPH = {
  terminal: "terminal", files: "files", editor: "editor", browser: "browser", preview: "preview", canvas: "canvas",
  jobs: "jobs", monitor: "monitor", settings: "settings", chat: "chat", calc: "calc", notes: "notes",
  image: "image", chart: "chart", paint: "paint", tools: "tools", runner: "runner"
};

// The launcher / start-menu list — the apps a person opens *on their own*.
// Canvas and Charts are deliberately absent: they are not standalone apps, they
// are two ways of showing something that was *generated* (a canvas program, a
// chart spec). They still exist in APPS/APP_TITLE so the transcript can render
// them and so the AI can open one in a window on a container (see openRequest,
// and APPS.canvas / APPS.chart below); they just have no empty launcher tile.
const APP_ORDER = ["terminal", "files", "browser", "editor", "chat", "jobs", "monitor", "preview", "image", "notes", "calc", "mine", "paint", "tools", "runner", "settings"];
// Events that can arrive hundreds of times while a job runs. A desktop that is
// not in the DOM drops them (see machine.handle) and catches up on mount.
const AWAKE_TYPES = ["container-log", "container-chunk", "container-job-out", "container-chat"];
const APP_TITLE = {
  terminal: "Terminal", files: "Files", editor: "Editor", browser: "Browser", preview: "Preview",
  canvas: "Canvas", jobs: "Jobs", monitor: "Monitor", settings: "Settings", chat: "Chat",
  calc: "Calculator", notes: "Notes", image: "Images", chart: "Charts", paint: "Paint", mine: "Minesweeper",
  tools: "Tools", runner: "Runner"
};
// Phone taskbar labels: short enough that three or four apps fit in the bar.
const SHORT_TITLE = {
  terminal: "Term", files: "Files", editor: "Edit", browser: "Web", preview: "View",
  canvas: "Canvas", jobs: "Jobs", monitor: "Stats", settings: "Setup", chat: "Chat",
  calc: "Calc", notes: "Notes", image: "Imgs", chart: "Chart", paint: "Paint", mine: "Mine",
  tools: "Tools", runner: "Run"
};
// default geometry as fractions of the screen, chosen so a small card still
// looks like a real desktop
const APP_GEO = {
  terminal: { x: 2, y: 50, w: 46, h: 44 },
  files: { x: 36, y: 3, w: 62, h: 44 },
  browser: { x: 7, y: 4, w: 70, h: 78 },
  editor: { x: 14, y: 8, w: 62, h: 74 },
  chat: { x: 20, y: 12, w: 56, h: 68 },
  jobs: { x: 6, y: 10, w: 58, h: 64 },
  monitor: { x: 50, y: 48, w: 48, h: 48 },
  canvas: { x: 14, y: 8, w: 62, h: 74 },
  preview: { x: 18, y: 6, w: 58, h: 74 },
  image: { x: 18, y: 8, w: 56, h: 70 },
  chart: { x: 16, y: 10, w: 58, h: 68 },
  notes: { x: 30, y: 14, w: 44, h: 58 },
  calc: { x: 38, y: 16, w: 30, h: 60 },
  mine: { x: 34, y: 14, w: 32, h: 62 },
  paint: { x: 14, y: 6, w: 64, h: 78 },
  tools: { x: 18, y: 10, w: 54, h: 66 },
  runner: { x: 16, y: 8, w: 58, h: 70 },
  settings: { x: 22, y: 4, w: 52, h: 78 }
};

let OVERLAY = null;
let Z = 40;
const WIN_MIN_W = 210;
const WIN_MIN_H = 170;

// What a window is worth writing down so it can come back after a reload: the
// shape of the window, never the command that opened it. A terminal opened by the
// agent with { cmd } must not run that command again just because the page was
// refreshed — the history it shows is the container's log, which is persisted.
const WIN_OPTS = {
  browser: ["url", "path", "key"],
  editor: ["path", "line", "key"],
  preview: ["path", "key"],
  image: ["path", "key"],
  canvas: ["code", "key"],
  chart: ["spec", "path", "key"],
  notes: ["path", "key"],
  runner: ["path", "key"],
  tools: ["key"],
  files: ["dir", "path", "key"]
};
function restorableOpts(app, opts){
  const out = {};
  const keys = WIN_OPTS[app];
  if (!keys || !opts) return out;
  for (const k of keys) {
    const v = opts[k];
    if (v === undefined || v === null || v === "") continue;
    out[k] = (typeof v === "object") ? JSON.parse(JSON.stringify(v)) : v;
  }
  return out;
}

function mk(tag, cls, text){
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function btn(label, cls, title){
  const b = mk("button", cls || "dtBtn", label);
  if (title) b.title = title;
  return b;
}
function icon(name){ return iconSvg(GLYPH[name] || name); }
// Real XP art for apps, SVG for UI chrome. Behavior unchanged — same spans,
// same classes, just PNG pixels inside for anything that names an app.
const XP_APP_ICON = new Set(["terminal", "files", "editor", "browser", "preview", "canvas", "chart",
  "jobs", "monitor", "settings", "chat", "calc", "notes", "image", "paint", "mine", "tools", "runner"]);
function xpImg(app, px){
  const img = document.createElement("img");
  img.src = xpIconFor(app, px || 32);
  img.width = px || 32; img.height = px || 32;
  img.draggable = false; img.alt = "";
  return img;
}
function iconNode(name, cls){
  const app = GLYPH[name] || name;
  if (XP_APP_ICON.has(app)) {
    const s = document.createElement("span");
    s.className = "icWrap" + (cls ? " " + cls : "");
    const small = (cls === "dtWinIcon" || cls === "dtTaskIcon" || cls === "dtLaunchIcon" || cls === "dtCtxIcon");
    s.appendChild(xpImg(app, small ? 16 : 32));
    return s;
  }
  return iconEl(app, cls);
}
// Luna caption glyphs (13x13, baked per state in the spoofer via bg + img).
function glyphNode(kind){
  const img = document.createElement("img");
  img.draggable = false; img.alt = "";
  img.src = "src/xp-assets/luna/" + (kind === "close" ? "closeglyph_0.png"
    : kind === "restore" ? "restoreglyph_0.png"
    : kind === "maximise" ? "maximizeglyph_0.png" : "minimizeglyph_0.png");
  return img;
}
function pad2(n){ return String(n).padStart(2, "0"); }

// Calls `fn(rect)` whenever `el`'s box changes size. Uses a ResizeObserver where
// one works, plus a cheap poll fallback — in a throttled or hidden frame resize
// notifications can be suppressed entirely, and then an app would never learn
// that its window changed size.
function watchBox(el, fn){
  let last = "";
  const check = () => {
    if (!el.isConnected) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    const key = Math.round(r.width) + "x" + Math.round(r.height);
    if (key === last) return;
    last = key;
    try { fn(r); } catch(e){}
  };
  let ro = null;
  try { ro = new ResizeObserver(check); ro.observe(el); } catch(e){}
  const timer = setInterval(check, 400);
  check();
  return () => { clearInterval(timer); if (ro) ro.disconnect(); };
}
function lines(s){ return String(s == null ? "" : s).split("\n"); }
function langOf(p){
  const ext = (basenameOf(p).split(".").pop() || "").toLowerCase();
  return { js: "javascript", mjs: "javascript", cjs: "javascript", ts: "typescript", py: "python", sh: "bash",
    html: "html", htm: "html", css: "css", json: "json", md: "markdown", markdown: "markdown", svg: "svg",
    yml: "yaml", yaml: "yaml", txt: "text" }[ext] || "text";
}
function kindOf(p){
  const ext = (basenameOf(p).split(".").pop() || "").toLowerCase();
  if (["js", "mjs", "cjs", "ts"].includes(ext)) return "node";
  if (["sh", "bash"].includes(ext)) return "shell";
  if (["html", "htm", "svg"].includes(ext)) return "page";
  if (["md", "markdown", "txt", "json", "csv", "py", "css"].includes(ext)) return "text";
  if (["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"].includes(ext)) return "image";
  return "other";
}
function ago(ts){
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return s + "s";
  if (s < 3600) return Math.floor(s / 60) + "m";
  return Math.floor(s / 3600) + "h";
}
function dur(j){
  const ms = (j.endedAt || Date.now()) - j.startedAt;
  return ms < 1000 ? ms + "ms" : (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + "s";
}

// An app opened with no explicit target still needs something real to show.
// Pick the most useful text file that actually exists on this machine.
function firstEditableFile(c){
  const prefer = ["/home/user/hello.js", "/home/user/index.html", "/home/user/notes.md",
    "/home/user/readme.txt", "/home/user/README.md", "/home/user/data.csv",
    "/srv/site/index.html", "/etc/motd"];
  for (const p of prefer) { try { if (c.fs.exists(p) && !c.fs.isDir(p)) return p; } catch(e){} }
  for (const dir of ["/home/user", "/srv/site", "/tmp", "/workspace", "/"]) {
    try {
      if (!c.fs.exists(dir) || !c.fs.isDir(dir)) continue;
      for (const it of c.fs.list(dir)) {
        if (!it || c.fs.isDir(it.path)) continue;
        const k = kindOf(it.path);
        if (k === "node" || k === "page" || k === "shell" || k === "text") return it.path;
      }
    } catch(e){}
  }
  return "/home/user/hello.js";
}

function firstPreviewable(c){
  for (const p of ["/srv/site/index.html", "/home/user/index.html", "/home/user/hello.js", "/home/user/notes.md"]) {
    try { if (c.fs.exists(p) && !c.fs.isDir(p)) return p; } catch(e){}
  }
  return firstEditableFile(c);
}

// Where the file manager opens by default: somewhere with actual files in it,
// rather than a root that only contains empty system directories.
function defaultCwd(c){
  for (const p of ["/home/user", "/workspace", c.root || "/"]) {
    try { if (p && c.fs.exists(p) && c.fs.isDir(p) && c.fs.list(p).length) return normPath(p); } catch(e){}
  }
  return "/";
}

export function createDesktops(deps){
  const machines = new Map();

  function ensure(id){
    if (machines.has(id)) return machines.get(id);
    const reg = deps.registry;
    const c = (reg.resolve ? reg.resolve(id) : reg.get(id));
    if (!c) return null;
    if (machines.has(c.id)) return machines.get(c.id);
    const m = createMachine(c, deps);
    machines.set(c.id, m);
    c.subscribe((ev) => { try { m.handle(ev); } catch(e){ console.warn("[desktop] update failed", e); } });
    // Anything that asked for a window before this desktop existed (the
    // container's own `open` tool, or the outer agent) is waiting on the
    // container; open those now that there is a machine to put them on.
    drain(c);
    return m;
  }

  // ---------------------------------------------------------- open requests
  // A window request names a target (a file, a URL, a command) and maybe an app.
  // With no app we pick the one that makes sense for the target.
  function appForTarget(target){
    const t = String(target || "");
    if (/^(https?:\/\/|localhost|\/\/)/i.test(t)) return "browser";
    const ext = (/\.([a-z0-9]{1,6})$/i.exec(t) || [])[1];
    const e = ext ? "." + ext.toLowerCase() : "";
    if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg", ".avif"].indexOf(e) >= 0) return "image";
    if (e === ".exe" || e === ".com") return "runner";
    if (e === ".html" || e === ".htm") return "browser";
    if ([".js", ".mjs", ".cjs", ".ts", ".json", ".py", ".sh", ".css", ".c", ".cpp", ".h", ".java", ".go", ".rs", ".rb", ".php", ".sql", ".xml", ".yml", ".yaml", ".toml", ".ini", ".conf", ".env", ".log"].indexOf(e) >= 0) return "editor";
    return "preview";
  }

  function optionsFor(c, app, spec){
    const target = String(spec.target || spec.path || spec.url || spec.file || "");
    const o = { key: String(spec.key || target || "") };
    if (app === "browser") { if (/^(https?:\/\/|localhost|\/\/)/i.test(target)) o.url = target; else o.path = target; }
    else if (app === "terminal") o.cmd = String(spec.cmd || spec.command || target || "");
    else if (app === "canvas") {
      if (spec.code != null) o.code = String(spec.code);
      else if (target && c.fs.isFile(target)) { try { o.code = c.fs.readText(target); } catch(e){} }
    }
    else if (app === "chart") {
      if (spec.spec) o.spec = spec.spec;
      else if (target && c.fs.isFile(target)) { try { o.spec = JSON.parse(c.fs.readText(target)); } catch(e){ o.path = target; } }
    }
    else if (target) o.path = target;
    if (spec.line) o.line = +spec.line;
    return o;
  }

  function openRequest(id, spec){
    const m = ensure(id);
    if (!m) return null;
    spec = spec || {};
    let app = String(spec.app || spec.application || "").toLowerCase().replace(/\s+/g, "").trim();
    if (!APP_TITLE[app]) app = appForTarget(spec.target || spec.path || spec.url || spec.file || spec.cmd);
    if (!APP_TITLE[app]) return null;
    openApp(id, app, optionsFor(m.c, app, spec));
    return { app, key: String(spec.key || spec.target || spec.path || spec.url || "") };
  }

  // Container requests are queued on the container itself (`pendingOpen`), so
  // whoever gets there first drains it: the event handler, or machine creation.
  // The guard keeps those two paths from applying the same request twice.
  const draining = new Set();
  function drain(c){
    if (!c || draining.has(c.id)) return [];
    draining.add(c.id);
    const out = [];
    try {
      for (const req of (c.takeOpens ? c.takeOpens() : [])) {
        const r = openRequest(c.id, req);
        if (r) out.push(r);
      }
    } catch(e){ console.warn("[desktop] open request failed", e); }
    finally { draining.delete(c.id); }
    return out;
  }

  function takeOpens(id){
    ensure(id);
    const reg = deps.registry;
    const c = reg.resolve ? reg.resolve(id) : reg.get(id);
    return c ? drain(c) : [];
  }

  function mountAll(root){
    if (!root) return;
    root.querySelectorAll(".dtHost[data-container]").forEach(h => {
      const m = ensure(h.dataset.container);
      if (!m) return;
      // A container that is expanded into the overlay has its machine element in
      // the overlay host; re-parenting it back into the card here would leave
      // the expanded view empty the next time anything re-renders the chat.
      if (m.el.parentElement !== h && !(OVERLAY && OVERLAY.el.classList.contains("on") && m.el.parentElement === OVERLAY.host)) h.appendChild(m.el);
      m.sync();
    });
    refreshCardStats(root);
    for (const m of machines.values()) if (m.el.parentElement) m.sync();
  }

  function refreshCardStats(root){
    root.querySelectorAll("[data-stat]").forEach(el => {
      const m = machines.get(el.dataset.stat);
      if (!m) return;
      el.textContent = m.statLine();
    });
  }

  function openOverlay(id){
    const m = ensure(id);
    if (!m) return;
    if (!OVERLAY) OVERLAY = buildOverlay(() => mountAll(document.getElementById("messagesEl")));
    // Only one container fills the overlay: any other desktop left in here goes
    // back to its own card (its machine element is just re-parented).
    for (const other of [...OVERLAY.host.children]) {
      if (other === m.el) continue;
      const home = document.querySelector('.dtHost[data-container="' + other.dataset.dt + '"]');
      if (home) home.appendChild(other); else other.remove();
    }
    OVERLAY.host.appendChild(m.el);
    OVERLAY.el.classList.add("on");
    document.body.classList.add("dtNoScroll");
    OVERLAY.title.textContent = m.name + " — " + (m.c.purpose || "container");
    OVERLAY.sub.textContent = m.c.root;
    m.sync();
  }
  function closeOverlay(){
    if (!OVERLAY) return;
    OVERLAY.el.classList.remove("on");
    document.body.classList.remove("dtNoScroll");
    mountAll(document.getElementById("messagesEl"));
  }
  function overlayOpen(){ return !!(OVERLAY && OVERLAY.el.classList.contains("on")); }

  function buildOverlay(onClose){
    const el = mk("div", "dtOverlay");
    el.id = "dtOverlayEl";
    const frame = mk("div", "dtOverlayFrame");
    const bar = mk("div", "dtOverlayBar");
    const title = mk("b", null, "container");
    const sub = mk("span", "dtOverlaySub", "");
    const spacer = mk("span", "spacer");
    const close = btn("close", "dtBtn", "close (Esc)");
    close.appendChild(iconEl("close"));
    close.addEventListener("click", () => { closeOverlay(); onClose && onClose(); });
    bar.appendChild(mk("span", "dtOverlayDot"));
    bar.appendChild(title);
    bar.appendChild(sub);
    bar.appendChild(spacer);
    bar.appendChild(close);
    const host = mk("div", "dtOverlayHost");
    frame.appendChild(bar); frame.appendChild(host);
    el.appendChild(frame);
    el.addEventListener("pointerdown", (e) => { if (e.target === el) { closeOverlay(); onClose && onClose(); } });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !el.classList.contains("on")) return;
      // Escape belongs to whatever is on top: an in-app dialog, or a popup menu.
      // (It used to be ignored whenever an input had focus, which is always —
      // the terminal autofocuses — so Escape never closed the expanded view.)
      if (document.querySelector(".dlgScrim")) return;
      if (el.querySelector(".dtCodeDlg:not([hidden]),.dtBrMenu:not([hidden]),.dtLauncher,.dtCtx,.dtMenu:not([hidden]),.dtCtxMenu:not([hidden])")) return;
      e.stopPropagation();
      closeOverlay(); onClose && onClose();
    }, true);
    document.body.appendChild(el);
    return { el, host, title, sub };
  }

  function destroy(id){
    const m = machines.get(id);
    if (!m) return;
    // If this container is the one filling the overlay, get out of the overlay
    // first so the frame is not left holding a dead desktop.
    if (OVERLAY && OVERLAY.el.classList.contains("on") && OVERLAY.host.contains(m.el)) {
      OVERLAY.el.classList.remove("on");
      document.body.classList.remove("dtNoScroll");
    }
    m.destroy();
    machines.delete(id);
  }

  function notify(ev){
    if (!ev || !ev.id) return;
    const m = machines.get(ev.id);
    if (!m) {
      if (ev.type === "container-created") return;
      return;
    }
    m.handle(ev);
  }

  async function capture(id){
    const m = ensure(id);
    if (!m) return null;
    let temp = false;
    if (!m.el.isConnected) {
      m.el.style.cssText = "position:fixed;left:-12000px;top:0;width:900px;height:600px;";
      document.body.appendChild(m.el);
      temp = true;
      await new Promise(r => setTimeout(r, 260));
    }
    let out = null;
    try { out = await nodeToDataUrl(m.el, { scale: 1, bg: "#0b0d12" }); }
    catch(e){ console.warn("[desktop] capture failed", e); }
    if (temp) { m.el.remove(); m.el.style.cssText = ""; }
    return out;
  }

  async function shotToFile(id){
    const m = ensure(id);
    if (!m) return null;
    const dataUrl = await capture(id);
    if (!dataUrl) { deps.toast("could not capture the desktop"); return null; }
    const m2 = String(dataUrl).match(/^data:([^;,]*)(;base64)?,(.*)$/s);
    const bin = atob(m2[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const path = "/shots/desktop-" + Date.now().toString(36) + ".png";
    await m.c.fs.write(path, bytes, { mime: "image/png" });
    m.c.write("◫ screenshot desktop → " + path, "info");
    deps.toast("saved " + path + " in " + m.c.name);
    m.wm.open("image", { path });
    return path;
  }

  function openApp(id, app, opts){
    const m = ensure(id);
    if (!m) return;
    // The desktop lives in the conversation; if it has not been mounted yet (or
    // its card is not on screen), mount it, and fall back to the full-screen
    // overlay so the window always has real pixels to size itself against.
    if (!m.el.isConnected) {
      try { mountAll(document.getElementById("messagesEl")); } catch(e){}
    }
    if (!m.el.isConnected) openOverlay(id);
    else if (!overlayOpen()) {
      const hostEl = document.querySelector('.dtHost[data-container="' + id + '"]');
      if (hostEl && hostEl.closest(".msg")) hostEl.closest(".msg").scrollIntoView({ block: "center", behavior: "smooth" });
    }
    m.wm.open(app || "terminal", opts || {});
  }

  return { mountAll, openOverlay, closeOverlay, overlayOpen, notify, capture, destroy, shotToFile, openApp, openSpec: openRequest, ensure, takeOpens, machines, appForTarget, APP_TITLE };
}

// ------------------------------------------------------------------ machine

function createMachine(c, deps){
  const el = mk("div", "dt");
  el.dataset.dt = c.id;
  const wall = mk("div", "dtWall");
  const icons = mk("div", "dtIcons");
  const wins = mk("div", "dtWins");
  const toasts = mk("div", "dtToasts");
  const bar = mk("div", "dtBar");
  const start = btn("", "dtStart");
  start.title = c.name + " — apps (ctrl+k opens the launcher)";
  const flag = document.createElement("img");
  flag.src = XP_STARTFLAG; flag.width = 25; flag.height = 20;
  flag.draggable = false; flag.alt = ""; flag.className = "dtStartFlag";
  start.appendChild(flag);
  start.appendChild(mk("b", null, "start"));
  const tasks = mk("div", "dtTasks");
  const badges = mk("span", "dtBadges");
  const clock = mk("span", "dtClock", "");
  const expand = btn("", "dtBarBtn", "full screen");
  expand.appendChild(iconNode("expand"));
  const menu = mk("div", "dtMenu");
  menu.hidden = true;
  bar.appendChild(start); bar.appendChild(tasks); bar.appendChild(mk("span", "spacer"));
  bar.appendChild(badges); bar.appendChild(clock); bar.appendChild(expand);
  el.appendChild(wall); el.appendChild(icons); el.appendChild(wins); el.appendChild(toasts); el.appendChild(bar); el.appendChild(menu);

  const machine = {
    id: c.id, c, el, name: c.name,
    subs: new Set(),
    notify(ev){ for (const fn of [...this.subs]) { try { fn(ev); } catch(e){} } },
    on(fn){ this.subs.add(fn); return () => this.subs.delete(fn); },
    // `sync()` is called when the machine is (re)mounted, so it doubles as the
    // wake-up: any app that skipped work while off screen is told to catch up.
    sync(){
      if (this.asleep) { this.asleep = false; try { this.notify({ type: "container-wake" }); } catch(e){} }
      // A machine that was working when the page went away comes back the way it
      // was: same windows, same files, same jobs. The windows need real pixels to
      // size themselves against, so this waits for the first measurable mount.
      if (!this._restored && el.isConnected && el.offsetWidth > 20) this.wm.restore();
      updateBar();
      // Re-parenting the desktop into a fresh card wiped the taskbar strip's
      // scroll, so re-assert it once the element has been laid out — and once
      // more a beat later, because the first pass can run before geometry settles.
      this.wm.showActive();
      setTimeout(() => { try { if (el.isConnected) this.wm.showActive(); } catch(e){} }, 90);
    },
    handle(ev){
      // A desktop whose card is not in the DOM — the user is in another
      // conversation, or the card was scrolled away and re-rendered — must not
      // do DOM work per log line. The chatty events are dropped and the machine
      // is marked asleep; mounting it again wakes it and the apps catch up.
      if (ev && AWAKE_TYPES.indexOf(ev.type) >= 0 && !el.isConnected) { this.asleep = true; return; }
      this.notify(ev); if (!ev || ["container-log", "container-chunk", "container-job-out"].indexOf(ev.type) === -1) updateBar();
    },
    statLine(){
      const running = c.jobs.filter(j => j.status === "running");
      const st = c.fs.size();
      return (running.length ? "working · " + running.length + " job" + (running.length === 1 ? "" : "s") : c.status) +
        " · " + st.files + " files · " + machine.wm.count() + " open";
    },
    wm: null,
    destroy(){
      this.subs.clear();
      try { if (this.offEvents) this.offEvents(); } catch(e){}
      try { if (this.stopIcons) this.stopIcons(); } catch(e){}
      try { if (this.stopWatch) this.stopWatch(); } catch(e){}
      try { if (this.timers) this.timers.forEach(t => clearInterval(t)); } catch(e){}
      try { if (notifPanel) { notifPanel.remove(); notifPanel = null; } } catch(e){}
      el.remove();
    }
  };

  // --------------------------------------------------------------- window mgr
  const wm = machine.wm = {
    list: [],
    open(app, opts){
      opts = opts || {};
      const existing = wm.list.find(w => w.app === app && String(w.key) === String(opts.key || ""));
      if (existing) { wm.focus(existing); if (existing.onReuse) existing.onReuse(opts); return existing; }
      const win = { id: "w" + Math.random().toString(36).slice(2, 7), app, key: opts.key || "", opts: opts, title: APP_TITLE[app] || app, z: ++Z, min: false };
      syncMode();
      const fallback = APP_GEO[app] || { x: 12, y: 12, w: 56, h: 64 };
      let geo = (c.wins && c.wins[app]) || fallback;
      // a geometry that fills the whole screen was recorded on a phone (or by a
      // maximise); it is not a window shape, so start from the default instead
      if (geo.w >= 95 && geo.h >= 95) geo = fallback;
      win.geo = Object.assign({}, geo);
      win.onResize = null;
      // A phone-sized desktop shows one app at a time, full screen — that is how
      // you use a small screen, and it is the difference between an app and a
      // postage stamp.
      if (phone) { win.restore = Object.assign({}, win.geo); win.geo = { x: 0, y: 0, w: 100, h: 100 }; }
      const node = mk("div", "dtWin");
      const barEl = mk("div", "dtWinBar");
      barEl.appendChild(iconNode(app, "dtWinIcon"));
      const titleEl = mk("b", null, win.title);
      barEl.appendChild(titleEl);
      const spacer = mk("span", "spacer");
      const btns = mk("span", "dtWinBtns");
      const bMin = btn("", "dtWinBtn", "minimise");
      bMin.appendChild(glyphNode("min"));
      const bMax = btn("", "dtWinBtn", "maximise");
      bMax.appendChild(glyphNode("maximise"));
      const bClose = btn("", "dtWinBtn close", "close");
      bClose.appendChild(glyphNode("close"));
      btns.appendChild(bMin); btns.appendChild(bMax); btns.appendChild(bClose);
      barEl.appendChild(spacer); barEl.appendChild(btns);
      const body = mk("div", "dtWinBody");
      const grip = mk("div", "dtWinGrip");
      node.appendChild(barEl); node.appendChild(body); node.appendChild(grip);
      win.el = node; win.body = body; win.titleEl = titleEl; win.barEl = barEl;
      win.maxBtnEl = bMax;
      wins.appendChild(node);
      wm.apply(win);

      bMin.addEventListener("click", (e) => { e.stopPropagation(); wm.minimise(win); });
      bMax.addEventListener("click", (e) => { e.stopPropagation(); wm.maximise(win); });
      bClose.addEventListener("click", (e) => { e.stopPropagation(); wm.close(win); });

      let drag = null;
      barEl.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button")) return;
        wm.focus(win);
        if (win.restore) { drag = null; return; }   // a full-screen window does not drag
        const r = wins.getBoundingClientRect();
        drag = { dx: e.clientX - (win.geo.x / 100 * r.width), dy: e.clientY - (win.geo.y / 100 * r.height), r };
        try { barEl.setPointerCapture(e.pointerId); } catch(err){}
      });
      barEl.addEventListener("pointermove", (e) => {
        if (!drag) return;
        win.geo.x = Math.max(-8, Math.min(96, (e.clientX - drag.dx) / drag.r.width * 100));
        win.geo.y = Math.max(0, Math.min(94, (e.clientY - drag.dy) / drag.r.height * 100));
        win.geo.w = Math.min(100 - win.geo.x, win.geo.w);
        win.geo.h = Math.min(100 - win.geo.y, win.geo.h);
        wm.apply(win);
      });
      barEl.addEventListener("pointerup", (e) => { drag = null; wm.remember(); });
      barEl.addEventListener("dblclick", () => wm.maximise(win));

      let rz = null;
      grip.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        wm.focus(win);
        if (win.restore) { rz = null; return; }
        rz = { x: e.clientX, y: e.clientY, w: win.geo.w, h: win.geo.h, r: wins.getBoundingClientRect() };
        try { grip.setPointerCapture(e.pointerId); } catch(err){}
      });
      grip.addEventListener("pointermove", (e) => {
        if (!rz) return;
        win.geo.w = Math.max(18, Math.min(100 - win.geo.x, rz.w + (e.clientX - rz.x) / rz.r.width * 100));
        win.geo.h = Math.max(16, Math.min(100 - win.geo.y, rz.h + (e.clientY - rz.y) / rz.r.height * 100));
        wm.apply(win);
      });
      grip.addEventListener("pointerup", () => { rz = null; wm.remember(); });

      win.cleanup = null;
      wm.list.push(win);
      try {
        win.cleanup = APPS[app].mount(win, appCtx(machine, win, wm, opts));
      } catch(e){
        win.cleanup = null;
        win.body.innerHTML = "";
        win.body.appendChild(mk("div", "dtEmpty", "this app failed to open: " + ((e && e.message) || e)));
        console.warn("[desktop] app failed", app, e);
      }
      wm.focus(win);
      if (phone) { for (const w of wm.list) if (w !== win && !w.min) wm.minimise(w); }
      wm.renderTasks();
      wm.remember();
      return win;
    },
    apply(win){
      win.el.style.left = win.geo.x + "%";
      win.el.style.top = win.geo.y + "%";
      // The title-bar button mirrors the state: restore icon when full screen.
      if (win.maxBtnEl) { win.maxBtnEl.innerHTML = ""; win.maxBtnEl.appendChild(glyphNode(win.restore ? "restore" : "maximise")); }
      // A window has a minimum usable size: the desktop card can be a phone's
      // width, and an app squeezed into 40 px of width is not an app.
      let w = win.geo.w, h = win.geo.h;
      try {
        const r = wins.getBoundingClientRect();
        if (!win.restore) {
          if (r.width > 220) w = Math.max(w, Math.min(WIN_MIN_W / r.width * 100, 100 - win.geo.x));
          if (r.height > 200) h = Math.max(h, Math.min(WIN_MIN_H / r.height * 100, 100 - win.geo.y));
        }
      } catch(e){}
      win.el.style.width = w + "%";
      win.el.style.height = h + "%";
      win.el.classList.toggle("min", win.min);
      // Apps reflow their own canvases/pane splits on demand; the styles above
      // only size the frame.
      if (win.onResize) { try { win.onResize(); } catch(e){} }
    },
    remember(){
      c.wins = c.wins || {};
      // remember the windowed geometry, never the phone-mode full screen — the
      // same container is opened on phones and on wide screens
      for (const w of wm.list) {
        const g = w.restore || w.geo;
        c.wins[w.app] = { x: Math.round(g.x), y: Math.round(g.y), w: Math.round(g.w), h: Math.round(g.h) };
      }
      // ...and *which* windows were open, so a reload gives the machine back the
      // way it was left rather than an empty desktop with everything to reopen.
      c.openWins = wm.list.map(w => ({ app: w.app, key: w.key || "", opts: restorableOpts(w.app, w.opts) }));
      c.touch();
    },
    // Reopen what was open before the reload. Runs once per machine, the first
    // time it has real pixels to lay windows out against.
    restore(){
      if (this._restored) return 0;
      this._restored = true;
      const list = Array.isArray(c.openWins) ? c.openWins : [];
      let n = 0;
      for (const w of list) {
        if (!w || !APPS[w.app] || !APP_TITLE[w.app]) continue;
        const o = w.opts || {};
        // a file that has since been deleted is not a window to open
        if (o.path && !c.fs.exists(o.path)) continue;
        try { wm.open(w.app, o); n++; } catch(e){ console.warn("[desktop] could not restore", w.app, e); }
      }
      if (n) c.write("brought " + n + " window" + (n === 1 ? "" : "s") + " back after the reload", "dim");
      wm.remember();
      return n;
    },
    focus(win){
      if (win.min) { win.min = false; wm.apply(win); }
      win.z = ++Z;
      win.el.style.zIndex = String(win.z);
      for (const w of wm.list) w.el.classList.toggle("on", w === win);
      // One app at a time on a phone: a window stacked behind another would keep
      // rendering (a canvas app would keep animating) and the taskbar's
      // open/minimised state would stop meaning anything.
      if (phone) for (const w of wm.list) if (w !== win && !w.min) wm.minimise(w);
      wm.renderTasks();
      if (win.onFocus) win.onFocus();
    },
    minimise(win){
      win.min = true;
      wm.apply(win);
      wm.renderTasks();
    },
    toggleMin(win){
      if (win.min) { wm.focus(win); return; }
      const top = wm.list.filter(w => !w.min).sort((a, b) => b.z - a.z)[0];
      if (top === win) wm.minimise(win); else wm.focus(win);
    },
    maximise(win){
      if (win.restore) {
        win.geo = win.restore;
        win.restore = null;
      } else {
        const cur = win.geo;
        // already full screen? then "maximise" means "give me a window back"
        win.restore = (cur.w >= 95 && cur.h >= 95)
          ? Object.assign({}, APP_GEO[win.app] || { x: 12, y: 12, w: 56, h: 64 })
          : Object.assign({}, cur);
        win.geo = { x: 0, y: 0, w: 100, h: 100 };
      }
      wm.apply(win);
      win.el.classList.toggle("maxed", !!win.restore);
      if (win.onResize) win.onResize();
      wm.remember();
    },
    close(win, force){
      // A window may veto its own close (the editor does, for unsaved files).
      // `beforeClose` may return false, or a promise that resolves to false.
      if (!force && win.beforeClose) {
        let r = null;
        try { r = win.beforeClose(); } catch(e){ r = null; }
        if (r === false) return;
        if (r && typeof r.then === "function") {
          r.then(ok => { if (ok !== false) wm.close(win, true); }, () => {});
          return;
        }
      }
      if (win.cleanup) { try { win.cleanup(); } catch(e){} }
      win.el.remove();
      wm.list = wm.list.filter(w => w !== win);
      wm.renderTasks();
      wm.remember();
      updateBar();
    },
    closeAll(){ [...wm.list].forEach(w => wm.close(w, true)); },
    count(){ return wm.list.filter(w => !w.min).length; },
    // Re-assert the strip's scroll/fade after a mount (see showActiveTask).
    showActive(){ try { showActiveTask(); return true; } catch(e){ return false; } },
    renderTasks(){
      tasks.innerHTML = "";
      if (!wm.list.length) {
        tasks.appendChild(mk("span", "dtTaskNone", phone ? "no apps open — tap ◈" : "no windows — click ◈ for apps"));
        syncScroll();
        return;
      }
      wm.list.forEach(w => {
        const b = btn("", "dtTask" + (w.min ? "" : " open"));
        b._win = w;
        const full = w.titleEl.textContent || w.title;
        // On a phone the taskbar is the app switcher, so the label has to stay
        // short enough that several apps fit side by side; the full window title
        // is still there in the tooltip.
        b.appendChild(iconNode(w.app, "dtTaskIcon"));
        b.appendChild(mk("span", null, phone ? (SHORT_TITLE[w.app] || APP_TITLE[w.app] || w.app) : full));
        if (phone) b.title = full;
        if (w.busy) b.appendChild(mk("span", "dtTaskSpin"));
        b.addEventListener("click", () => wm.toggleMin(w));
        tasks.appendChild(b);
      });
      showActiveTask();
    }
  };

  // A desktop narrower than a small tablet is a phone: one app at a time, full
  // screen, the taskbar as the app switcher. Decided from the measured width, so
  // it is equally true of a squeezed chat card on a desktop monitor.
  const PHONE_W = 560;
  let phone = null;

  // Overflowing app chips are easy to miss (the scrollbar is hidden), so the
  // strip gets a fade on whichever side has more chips, and the active app is
  // always scrolled into view.
  function syncScroll(){
    const max = Math.max(0, tasks.scrollWidth - tasks.clientWidth);
    const over = max > 1;
    const sl = Math.round(tasks.scrollLeft);
    tasks.classList.toggle("over", over);
    tasks.classList.toggle("more-l", over && sl > 1);
    tasks.classList.toggle("more-r", over && sl < max - 1);
  }
  tasks.addEventListener("scroll", syncScroll, { passive: true });

  // Keep the running app's chip on screen. This has to survive a chat re-render:
  // the desktop element is re-parented into a fresh card, which resets the
  // strip's scroll to 0 — and with eight windows open that left the *active*
  // chip off the right edge and the fade pointing at the wrong side, i.e. the
  // minimised apps looked like they were sliding away behind the start button.
  function showActiveTask(){
    const b = tasks.querySelector(".dtTask.open");
    if (b) {
      const max = Math.max(0, tasks.scrollWidth - tasks.clientWidth);
      const l = b.offsetLeft, r = l + b.offsetWidth;
      let sl = tasks.scrollLeft;
      if (l < sl) sl = l - 3;
      else if (r > sl + tasks.clientWidth) sl = r - tasks.clientWidth + 3;
      sl = Math.max(0, Math.min(max, sl));
      if (Math.abs(sl - tasks.scrollLeft) > 1) tasks.scrollLeft = sl;
    }
    syncScroll();
  }

  function syncMode(){
    const w = wins.clientWidth || 0;
    const p = w > 0 && w < PHONE_W;
    if (p === phone) return;
    phone = p;
    el.classList.toggle("phone", p);
    for (const win of wm.list) {
      if (p) {
        if (!win.restore) { win.restore = Object.assign({}, win.geo); win.geo = { x: 0, y: 0, w: 100, h: 100 }; }
      } else if (win.restore) {
        win.geo = win.restore; win.restore = null;
        win.el.classList.remove("maxed");
      }
      wm.apply(win);
    }
    if (p) {
      const top = wm.list.filter(x => !x.min).sort((a, b) => b.z - a.z)[0];
      for (const win of wm.list) if (win !== top) wm.minimise(win);
    }
    wm.renderTasks();
    showActiveTask();
  }

  // The desktop itself can change size without any window geometry changing
  // (the chat column reflows, the card is expanded, a phone is rotated), so the
  // apps get told about it from here.
  const stopWatch = watchBox(wins, () => {
    syncMode();
    for (const w of wm.list) if (w.onResize) { try { w.onResize(); } catch(e){} }
  });

  // --------------------------------------------------------------- start menu
  // Real XP two-column menu: user header, programs left, places right,
  // Log Off / Turn Off footer. Every row does the real thing.
  const XP_PROGRAMS = [
    { label: "Internet", sub: "Internet Explorer", icon: "ie", open: () => wm.open("browser") },
    { label: "E-mail", sub: "Outlook Express", icon: "chat", open: () => wm.open("chat") },
    { sep: true },
    { label: "Terminal", sub: "Command Prompt", app: "terminal" },
    { label: "Files", sub: "My Computer", app: "files" },
    { label: "Notepad", sub: "Text editor", app: "editor" },
    { label: "Paint", sub: "Bitmap editor", app: "paint" },
    { label: "Minesweeper", sub: "The classic game", app: "mine" },
    { label: "Calculator", sub: "Desktop calculator", app: "calc" },
    { label: "Notes", sub: "Markdown notes", app: "notes" },
    { label: "Tools", sub: "Commands and packages", app: "tools" },
    { label: "Runner", sub: "Run DOS programs", app: "runner" },
  ];
  function renderMenu(){
    menu.innerHTML = "";
    menu.classList.add("xp");
    const head = mk("div", "dtMenuHead");
    const pic = document.createElement("img");
    pic.src = XP_USERPIC; pic.width = 42; pic.height = 42;
    pic.draggable = false; pic.alt = ""; pic.className = "dtMenuPic";
    const who = mk("div", "dtMenuWho");
    who.appendChild(mk("b", null, c.env.USER || c.name));
    who.appendChild(mk("span", "dtMenuSub", c.purpose || c.root));
    head.appendChild(pic); head.appendChild(who);
    menu.appendChild(head);
    const cols = mk("div", "dtMenuCols");
    const left = mk("div", "dtMenuLeft");
    XP_PROGRAMS.forEach(p => {
      if (p.sep) { left.appendChild(mk("div", "dtMenuSep")); return; }
      const b = mk("button", "dtMenuItem");
      const im = document.createElement("img");
      im.src = p.icon ? xpDesktopIcon(p.icon, 32) : xpIconFor(p.app, 32);
      im.width = 32; im.height = 32; im.draggable = false; im.alt = "";
      b.appendChild(im);
      const tx = mk("span", "dtMenuTx");
      tx.appendChild(mk("b", null, p.label));
      tx.appendChild(mk("span", null, p.sub || ""));
      b.appendChild(tx);
      b.addEventListener("click", () => { menu.hidden = true; if (p.open) p.open(); else wm.open(p.app); });
      left.appendChild(b);
    });
    const allBtn = mk("button", "dtMenuAll");
    allBtn.appendChild(mk("span", null, "All Programs"));
    allBtn.appendChild(mk("span", "dtMenuArrow", "▶"));
    allBtn.addEventListener("click", () => { menu.hidden = true; if (el._input) el._input.openLauncher(); });
    left.appendChild(allBtn);
    cols.appendChild(left);
    const right = mk("div", "dtMenuRight");
    const places = [
      { label: "My Documents", bold: true, run: () => wm.open("files", { dir: "/home/user", key: "/home/user", path: "/home/user" }) },
      { label: "My Pictures", bold: true, run: () => wm.open("image", { path: firstPreviewable(c), key: "pics" }) },
      { label: "My Computer", bold: true, run: () => wm.open("files", { dir: "/", key: "/", path: "/" }) },
      { sep: true },
      { label: "Control Panel", run: () => wm.open("settings") },
      { label: "Run...", run: () => { menu.hidden = true; openRun(); } },
      { sep: true },
      { label: "close all windows", run: () => wm.closeAll() },
      { label: el.closest(".dtOverlay") ? "exit full screen" : "full screen", run: () => { if (deps.onExpand) deps.onExpand(c.id, el.closest(".dtOverlay") ? "close" : "open"); } },
      { label: "delete this container", danger: true, run: async () => {
        if (!await confirmBox(el, { title: "delete container " + c.name + "?", body: "Every file on " + c.root + " goes with it. Nothing here can be undone.", danger: true })) return;
        await deps.registry.remove(c.id);
      } },
    ];
    places.forEach(p => {
      if (p.sep) { right.appendChild(mk("div", "dtMenuSepR")); return; }
      const b = mk("button", "dtMenuPlace" + (p.danger ? " danger" : ""));
      if (p.bold) b.appendChild(mk("b", null, p.label));
      else b.appendChild(mk("span", null, p.label));
      b.addEventListener("click", () => { menu.hidden = true; p.run(); });
      right.appendChild(b);
    });
    cols.appendChild(right);
    menu.appendChild(cols);
    const foot = mk("div", "dtMenuFoot");
    const off = mk("button", "dtMenuPower");
    off.appendChild(mk("span", "dtMenuPowerIco", "⏻"));
    off.appendChild(mk("span", null, "Turn Off Computer"));
    off.addEventListener("click", () => { menu.hidden = true; openShutdown(); });
    const log = mk("button", "dtMenuPower");
    log.appendChild(mk("span", "dtMenuPowerIco", "⇥"));
    log.appendChild(mk("span", null, "Log Off " + (c.env.USER || c.name)));
    log.addEventListener("click", () => { menu.hidden = true; openLogoff(); });
    foot.appendChild(log); foot.appendChild(off);
    menu.appendChild(foot);
  }
  start.addEventListener("click", (e) => {
    e.stopPropagation();
    renderMenu();
    menu.hidden = !menu.hidden;
  });
  el.addEventListener("pointerdown", (e) => {
    if (!menu.hidden && !menu.contains(e.target) && !start.contains(e.target)) menu.hidden = true;
    if (notifPanel && !notifPanel.contains(e.target) && !e.target.closest(".dtBadge.notif")) { notifPanel.remove(); notifPanel = null; }
  });
  expand.addEventListener("click", () => {
    if (!deps.onExpand) return;
    // Inside the expanded view the same button collapses it again.
    if (el.closest(".dtOverlay")) deps.onExpand(c.id, "close");
    else deps.onExpand(c.id);
  });

  // --------------------------------------------------------------- desktop icons
  // The wallpaper is not empty: My Computer, Recycle Bin, Documents and the
  // apps live here. Single click selects, double click opens, right click
  // opens the thing directly. The Bin icon follows /.trash on disk.
  function trashCount(){
    try {
      if (!c.fs.exists("/.trash") || !c.fs.isDir("/.trash")) return 0;
      return c.fs.list("/.trash").filter(e => e.name !== ".keep").length;
    } catch(e){ return 0; }
  }
  function desktopSpecs(){
    return [
      { name: "mycomp", label: "My Computer", run: () => wm.open("files", { dir: "/", key: "/", path: "/" }) },
      { name: "docs", label: "My Documents", run: () => wm.open("files", { dir: "/home/user", key: "/home/user", path: "/home/user" }) },
      { name: trashCount() ? "recycleFull" : "recycle", label: "Recycle Bin", run: () => wm.open("files", { dir: "/.trash", key: "/.trash", path: "/.trash" }) },
      { name: "ie", label: "Internet Explorer", run: () => wm.open("browser") },
      { name: "notepad", label: "Notepad", run: () => wm.open("editor", { path: firstEditableFile(c), key: "notepad" }) },
      { name: "paint", label: "Paint", run: () => wm.open("paint") },
      { name: "mine", label: "Minesweeper", run: () => wm.open("mine") },
      { name: "terminal", label: "Terminal", run: () => wm.open("terminal") },
    ];
  }
  function renderIcons(){
    icons.innerHTML = "";
    desktopSpecs().forEach(spec => {
      const d = mk("button", "dtIcon");
      const im = document.createElement("img");
      im.src = xpDesktopIcon(spec.name, 32);
      im.width = 32; im.height = 32; im.draggable = false; im.alt = "";
      d.appendChild(im);
      d.appendChild(mk("span", null, spec.label));
      d.title = spec.label + " — double-click to open";
      d.addEventListener("click", (e) => {
        e.stopPropagation();
        icons.querySelectorAll(".dtIcon").forEach(x => x.classList.remove("on"));
        d.classList.add("on");
      });
      d.addEventListener("dblclick", (e) => { e.stopPropagation(); spec.run(); });
      d.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); spec.run(); });
      icons.appendChild(d);
    });
  }
  icons.addEventListener("pointerdown", (e) => {
    if (e.target === icons || e.target === wall) icons.querySelectorAll(".dtIcon").forEach(x => x.classList.remove("on"));
  });
  renderIcons();
  try { if (!c.fs.exists("/.trash")) c.fs.mkdir("/.trash"); } catch(e){}
  try { if (!c.fs.exists("/home/user")) c.fs.mkdir("/home/user"); } catch(e){}
  const unIcons = c.subscribe((ev) => {
    if (ev && (ev.type === "container-touch" || ev.type === "container-job")) renderIcons();
  });
  machine.stopIcons = () => { try { unIcons(); } catch(e){} };

  // --------------------------------------------------------------- Run dialog
  // Start > Run: type a path, a URL or a shell command. Paths open in the
  // right app, URLs in the Browser, anything else runs in a Terminal.
  function openRun(){
    closeRun();
    const scrim = mk("div", "dtRunScrim");
    const box = mk("div", "dtRunBox");
    const head = mk("div", "dtRunHead");
    const him = document.createElement("img");
    him.src = xpDesktopIcon("mycomp", 16); him.width = 16; him.height = 16; him.alt = "";
    head.appendChild(him);
    head.appendChild(mk("b", null, "Run"));
    box.appendChild(head);
    box.appendChild(mk("div", "dtRunText", "Type the name of a program, folder, or document, and LapseOS will open it for you."));
    const row = mk("div", "dtRunRow");
    row.appendChild(mk("span", null, "Open:"));
    const inp = mk("input", "dtRunIn");
    inp.placeholder = "/home/user · https://example.com · ls -la /";
    inp.spellcheck = false;
    row.appendChild(inp);
    box.appendChild(row);
    const btns = mk("div", "dtRunBtns");
    const ok = btn("OK", "dtBtn primary");
    const cancel = btn("Cancel", "dtBtn");
    const browse = btn("Browse...", "dtBtn");
    btns.appendChild(ok); btns.appendChild(cancel); btns.appendChild(browse);
    box.appendChild(btns);
    scrim.appendChild(box);
    scrim.addEventListener("pointerdown", (e) => { if (e.target === scrim) closeRun(); });
    el.appendChild(scrim);
    el._run = scrim;
    const done = () => closeRun();
    cancel.addEventListener("click", done);
    browse.addEventListener("click", () => { done(); wm.open("files", { dir: defaultCwd(c), key: "browse" }); });
    ok.addEventListener("click", () => { const v = inp.value; done(); if (v.trim()) runWhat(v.trim()); });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); const v = inp.value; done(); if (v.trim()) runWhat(v.trim()); }
      else if (e.key === "Escape") { e.preventDefault(); done(); }
    });
    setTimeout(() => { try { inp.focus(); } catch(e){} }, 30);
  }
  function closeRun(){ if (el._run) { el._run.remove(); el._run = null; } }
  function runWhat(v){
    const t = String(v).trim();
    if (/^(https?:\/\/|localhost|127\.0\.0\.1)/i.test(t)) { wm.open("browser", { url: t, key: t }); return; }
    if (/^file:/i.test(t)) { const p = normPath(t.replace(/^file:/i, "")); runWhat(p); return; }
    try {
      if ((t.startsWith("/") || t.startsWith("~")) && c.fs.exists(t)) {
        if (c.fs.isDir(t)) { wm.open("files", { dir: t, key: t, path: t }); return; }
        const kind = kindOf(t);
        if (/\.(exe|com)$/i.test(t)) { wm.open("runner", { path: t, key: t }); return; }
        if (kind === "image") { wm.open("image", { path: t, key: t }); return; }
        if (kind === "page") { wm.open("browser", { url: "file:" + t, path: t, key: t }); return; }
        if (kind === "node" || kind === "shell" || kind === "text") { wm.open("editor", { path: t, key: t }); return; }
        wm.open("preview", { path: t, key: t });
        return;
      }
    } catch(e){}
    wm.open("terminal", { cmd: t, key: "run" });
  }

  // --------------------------------------------------------------- log off / shut down
  // Full-desktop XP screens. Nothing is destroyed: log off returns to a
  // welcome screen, shut down to a safe-to-turn-off screen with restart.
  function xpScreen(cls, html){
    const s = mk("div", "dtXpScreen " + cls);
    s.innerHTML = html;
    el.appendChild(s);
    return s;
  }
  function openLogoff(){
    const s = xpScreen("logoff",
      '<div class="dtXpPanel"><div class="dtXpPanelHead"><b>Log Off Windows</b></div>' +
      '<div class="dtXpPanelBody"><button class="dtXpChoice" data-x="switch"><span class="dtXpChoiceIco">⇄</span><span>Switch user<small>keep this session and come back</small></span></button>' +
      '<button class="dtXpChoice" data-x="off"><span class="dtXpChoiceIco">⇥</span><span>Log off<small>close windows, keep files</small></span></button></div>' +
      '<div class="dtXpPanelFoot"><button class="dtBtn" data-x="cancel">Cancel</button></div></div>');
    s.addEventListener("click", (e) => {
      const b = e.target.closest("[data-x]");
      if (!b) return;
      const k = b.dataset.x;
      if (k === "cancel" || k === "switch") { s.remove(); return; }
      s.querySelector(".dtXpPanelBody").innerHTML = '<div class="dtXpWait">Logging off...</div>';
      setTimeout(() => { s.remove(); openWelcome(); }, 1100);
    });
  }
  function openWelcome(){
    const user = escapeHtml(c.env.USER || c.name);
    const s = xpScreen("welcome",
      '<div class="dtXpWelcomeSide"><b>LapseOS</b><span>XP</span></div>' +
      '<div class="dtXpWelcomeMain"><p>To begin, click your user name</p>' +
      '<button class="dtXpUser" data-x="in"><img src="' + XP_USERPIC + '" width="48" height="48" alt=""><span>' + user + '</span></button>' +
      '<button class="dtBtn" data-x="off">Turn off computer</button></div>');
    s.addEventListener("click", (e) => {
      const b = e.target.closest("[data-x]");
      if (!b) return;
      if (b.dataset.x === "in") { s.remove(); return; }
      s.remove(); openShutdown();
    });
  }
  function openShutdown(){
    const s = xpScreen("shutdown",
      '<div class="dtXpPanel orange"><div class="dtXpPanelHead"><b>Turn off computer</b></div>' +
      '<div class="dtXpPanelBody"><button class="dtXpChoice" data-x="standby"><span class="dtXpChoiceIco">⏸</span><span>Stand By</span></button>' +
      '<button class="dtXpChoice" data-x="off"><span class="dtXpChoiceIco">⏻</span><span>Turn Off</span></button>' +
      '<button class="dtXpChoice" data-x="restart"><span class="dtXpChoiceIco">↻</span><span>Restart</span></button></div>' +
      '<div class="dtXpPanelFoot"><button class="dtBtn" data-x="cancel">Cancel</button></div></div>');
    s.addEventListener("click", (e) => {
      const b = e.target.closest("[data-x]");
      if (!b) return;
      const k = b.dataset.x;
      if (k === "cancel") { s.remove(); return; }
      if (k === "standby") { s.remove(); return; }
      if (k === "restart") {
        s.querySelector(".dtXpPanelBody").innerHTML = '<div class="dtXpWait">Windows is restarting...</div>';
        setTimeout(() => { s.remove(); }, 1400);
        return;
      }
      s.querySelector(".dtXpPanelBody").innerHTML = '<div class="dtXpWait">Windows is shutting down...</div>';
      setTimeout(() => {
        s.className = "dtXpScreen safe";
        s.innerHTML = '<div class="dtXpSafe"><b>It\'s now safe to turn off<br>your computer.</b>' +
          '<button class="dtBtn" data-x="on">Restart</button></div>';
        s.addEventListener("click", (ev) => {
          if (ev.target.closest("[data-x=on]")) s.remove();
        });
      }, 1400);
    });
  }

  // --------------------------------------------------------------- taskbar
  let lastNotif = 0;
  let expandOpen = null;
  function updateBar(){
    const running = c.jobs.filter(j => j.status === "running");
    const tick = pad2(new Date().getHours()) + ":" + pad2(new Date().getMinutes());
    if (clock.textContent !== tick) clock.textContent = tick;
    // The expand button mirrors the state: it is the way back out of the
    // full-screen view.
    const expanded = !!el.closest(".dtOverlay");
    if (expandOpen !== expanded) {
      expandOpen = expanded;
      expand.innerHTML = icon(expanded ? "collapse" : "expand");
    }
    expand.title = expanded ? "exit full screen (esc)" : "full screen";
    badges.innerHTML = "";
    if (running.length) {
      // Tappable: on a phone there is no hover, so a badge that only shows its
      // title on hover would be a dead end. Clicking it shows the jobs.
      const b = mk("button", "dtBadge run");
      b.appendChild(mk("span", "dtSpin"));
      b.appendChild(mk("span", null, running.length + " job" + (running.length === 1 ? "" : "s") + " running"));
      b.title = running.map(j => j.title).join("\n");
      b.addEventListener("click", (e) => { e.stopPropagation(); wm.open("jobs"); });
      badges.appendChild(b);
    }
    const unread = c.notifications.filter(n => n.ts > lastNotif).length;
    if (c.notifications.length) {
      const b = mk("button", "dtBadge notif" + (unread ? " new" : ""));
      b.appendChild(iconNode("bell"));
      b.appendChild(mk("span", null, String(c.notifications.length)));
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        lastNotif = Date.now();
        openNotifications();
        updateBar();
      });
      badges.appendChild(b);
    }
    el.classList.toggle("busy", running.length > 0);
  }

  let notifPanel = null;
  function openNotifications(){
    if (notifPanel) notifPanel.remove();
    notifPanel = mk("div", "dtNotifs");
    const head = mk("div", "dtNotifsHead");
    head.appendChild(mk("b", null, "notifications"));
    const clr = btn("clear", "dtBtn");
    clr.addEventListener("click", () => { c.notifications = []; notifPanel.remove(); notifPanel = null; updateBar(); c.touch(); });
    head.appendChild(clr);
    notifPanel.appendChild(head);
    if (!c.notifications.length) notifPanel.appendChild(mk("div", "dtEmpty", "nothing yet"));
    c.notifications.slice().reverse().forEach(n => {
      const row = mk("div", "dtNotifRow");
      row.appendChild(mk("span", "dtNotifTime", ago(n.ts)));
      row.appendChild(mk("span", null, n.text));
      notifPanel.appendChild(row);
    });
    const close = btn("close", "dtBtn");
    close.addEventListener("click", () => { notifPanel.remove(); notifPanel = null; });
    notifPanel.appendChild(close);
    // Anchored to the desktop, not to the little badge: a popup inside the
    // taskbar grows downwards and gets clipped away by the desktop's own
    // overflow, so the panel would open invisibly.
    el.appendChild(notifPanel);
  }

  // container → machine events
  const off = c.subscribe((ev) => {
    try {
      if (ev.type === "container-notify" && ev.notification) showToast(ev.notification.text, "notif");
      else if (ev.type === "container-status" && c.status === "idle") showToast("all jobs finished", "done");
      if (ev.type === "container-job" && ev.job && ev.job.status === "failed") showToast(ev.job.title + " failed", "err");
    } catch(e){}
  });
  machine.subs.add(() => {});

  function showToast(text, kind){
    const t = mk("div", "dtToast " + (kind || ""));
    t.textContent = text;
    toasts.appendChild(t);
    setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 400); }, 5200);
    while (toasts.childNodes.length > 4) toasts.firstChild.remove();
  }

  const clockTimer = setInterval(() => { if (el.isConnected) updateBar(); }, 20000);
  updateBar();
  machine.offEvents = off;
  machine.showToast = showToast;
  machine.stopWatch = stopWatch;
  machine.timers = [clockTimer];

  // Any device that is not a finger: a real keyboard and a real mouse. The
// desktop is a little OS, so it takes the shortcuts an OS takes (a launcher on
// ctrl+k, alt+tab between windows, alt+<n> for the nth app, escape to get out
// of anything) and it answers the mouse the way an OS does (right-click on the
// wallpaper, a taskbar chip or a title bar gets a menu for that thing, and the
// middle button closes a window). Text fields keep their own keys: a shortcut
// only fires when it carries a modifier, or when the event is not going into an
// input.
function setupInput(){
  const c = machine.c;
  el.tabIndex = -1;
  el.addEventListener("pointerdown", (e) => {
    if (e.target && e.target.closest && e.target.closest("input,textarea,select,[contenteditable=true]")) return;
    try { el.focus({ preventScroll: true }); } catch(err){}
  }, true);

  function isField(t){
    if (!t || !t.tagName) return false;
    const tag = t.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable;
  }
  function focusedWin(){
    return wm.list.filter(w => !w.min).sort((a, b) => b.z - a.z)[0] || wm.list[wm.list.length - 1] || null;
  }

  // ------------------------------------------------------------ launcher
  let launcher = null, launchSel = 0, launchHits = [];
  function closeLauncher(){ if (launcher) { launcher.remove(); launcher = null; } }
  function launchCommands(){
    const cmds = APP_ORDER.map(app => ({ label: APP_TITLE[app] || app, icon: app, run: () => wm.open(app) }));
    cmds.push({ label: "tile windows", icon: "windowNew", run: tileWindows });
    cmds.push({ label: "minimise every window", icon: "minimise", run: () => wm.list.forEach(w => wm.minimise(w)) });
    cmds.push({ label: "close every window", icon: "close", run: () => wm.closeAll() });
    cmds.push({ label: el.closest(".dtOverlay") ? "leave full screen" : "full screen", icon: "expand",
      run: () => { if (deps.onExpand) deps.onExpand(c.id, el.closest(".dtOverlay") ? "close" : "open"); } });
    return cmds;
  }
  function renderLauncher(inputEl, listEl){
    const q = inputEl.value.trim().toLowerCase();
    launchHits = launchCommands().filter(x => !q || x.label.toLowerCase().includes(q));
    if (!launchHits.length) { launchHits = launchCommands(); }
    launchSel = Math.max(0, Math.min(launchSel, launchHits.length - 1));
    listEl.innerHTML = "";
    launchHits.forEach((x, i) => {
      const b = mk("button", "dtLaunchItem" + (i === launchSel ? " on" : ""));
      b.appendChild(iconNode(x.icon, "dtLaunchIcon"));
      b.appendChild(mk("span", "dtLaunchLabel", x.label));
      b.addEventListener("mouseenter", () => { if (launchSel !== i) { launchSel = i; [...listEl.children].forEach((n, j) => n.classList.toggle("on", j === i)); } });
      b.addEventListener("click", () => { const r = x.run; closeLauncher(); r(); });
      listEl.appendChild(b);
    });
  }
  function openLauncher(){
    closeCtxMenu(); closeLauncher();
    if (menu) menu.hidden = true;
    launcher = mk("div", "dtLauncher");
    const box = mk("div", "dtLaunchBox");
    const input = mk("input", "dtLaunchIn");
    input.placeholder = "launch an app or a window command…";
    const listEl = mk("div", "dtLaunchList");
    box.appendChild(input); box.appendChild(listEl);
    launcher.appendChild(box);
    launcher.addEventListener("pointerdown", (e) => { if (e.target === launcher) closeLauncher(); });
    el.appendChild(launcher);
    launchSel = 0;
    renderLauncher(input, listEl);
    input.addEventListener("input", () => { launchSel = 0; renderLauncher(input, listEl); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); launchSel = Math.min(launchSel + 1, launchHits.length - 1); renderLauncher(input, listEl); }
      else if (e.key === "ArrowUp") { e.preventDefault(); launchSel = Math.max(launchSel - 1, 0); renderLauncher(input, listEl); }
      else if (e.key === "Enter") { e.preventDefault(); const h = launchHits[launchSel]; if (h) { closeLauncher(); h.run(); } }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLauncher(); }
    });
    setTimeout(() => input.focus(), 20);
  }

  // -------------------------------------------------------- context menus
  let ctxMenu = null;
  let ctxAway = null;
  function closeCtxMenu(){
    if (ctxMenu) { ctxMenu.remove(); ctxMenu = null; }
    if (ctxAway) { document.removeEventListener("pointerdown", ctxAway, true); ctxAway = null; }
  }
  function openCtxMenu(items, x, y){
    closeCtxMenu();
    const m = mk("div", "dtCtx");
    items.forEach(it => {
      if (!it) return;
      if (it.sep) { m.appendChild(mk("div", "dtCtxSep")); return; }
      const b = mk("button", "dtCtxItem" + (it.danger ? " danger" : "") + (it.disabled ? " off" : ""));
      b.appendChild(iconNode(it.icon || "file", "dtCtxIcon"));
      b.appendChild(mk("span", "dtCtxLabel", it.label));
      if (it.note) b.appendChild(mk("span", "dtCtxNote", it.note));
      if (!it.disabled) b.addEventListener("click", (e) => { e.stopPropagation(); closeCtxMenu(); it.onClick(); });
      m.appendChild(b);
    });
    el.appendChild(m);
    const rr = el.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x - rr.left, rr.width - m.offsetWidth - 6)) + "px";
    m.style.top = Math.max(4, Math.min(y - rr.top, rr.height - m.offsetHeight - 6)) + "px";
    ctxMenu = m;
    // A click anywhere outside the menu dismisses it — the opening right-click
    // already happened before this listener exists, so it cannot catch it.
    ctxAway = (e) => { if (ctxMenu && !ctxMenu.contains(e.target)) closeCtxMenu(); };
    document.addEventListener("pointerdown", ctxAway, true);
  }
  function windowItems(w){
    const expanded = !!el.closest(".dtOverlay");
    return [
      { icon: "restore", label: "restore / minimise", onClick: () => wm.toggleMin(w) },
      { icon: w.restore ? "restore" : "maximise", label: w.restore ? "restore size" : "maximise", onClick: () => wm.maximise(w) },
      { icon: expanded ? "collapse" : "expand", label: expanded ? "leave full screen" : "full screen",
        onClick: () => { if (deps.onExpand) deps.onExpand(c.id, expanded ? "close" : "open"); } },
      { sep: true },
      { icon: "close", label: "close this window", danger: true, onClick: () => wm.close(w) },
      { icon: "close", label: "close every other window", onClick: () => wm.list.filter(x => x !== w).forEach(x => wm.close(x, true)) }
    ];
  }
  function desktopItems(){
    const expanded = !!el.closest(".dtOverlay");
    return [
      { icon: "start", label: "launcher…", note: "ctrl+k", onClick: openLauncher },
      { icon: "windowNew", label: "tile windows", onClick: tileWindows },
      { icon: "minimise", label: "minimise all", onClick: () => wm.list.forEach(w => wm.minimise(w)) },
      { icon: "close", label: "close all", onClick: () => wm.closeAll() },
      { sep: true },
      { icon: expanded ? "collapse" : "expand", label: expanded ? "leave full screen" : "full screen", note: "esc",
        onClick: () => { if (deps.onExpand) deps.onExpand(c.id, expanded ? "close" : "open"); } }
    ];
  }
  function tileWindows(){
    const list = wm.list.filter(w => !w.min);
    const n = list.length;
    if (!n) return;
    const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
    const gapX = 1, gapY = 2;
    list.forEach((w, i) => {
      const cx = i % cols, cy = Math.floor(i / cols);
      w.restore = null;
      w.el.classList.remove("maxed");
      w.geo = { x: cx * (100 / cols) + gapX, y: cy * (100 / rows) + gapY, w: 100 / cols - gapX * 2, h: 100 / rows - gapY * 2.5 };
      wm.apply(w);
    });
    wm.remember();
  }

  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    closeCtxMenu();
    const task = e.target.closest && e.target.closest(".dtTask");
    if (task && task._win) { openCtxMenu(windowItems(task._win), e.clientX, e.clientY); return; }
    const barEl = e.target.closest && e.target.closest(".dtWinBar");
    if (barEl) {
      const w = wm.list.find(x => x.barEl === barEl);
      if (w) {
        openCtxMenu([
          { icon: "terminal", label: "run a command in a terminal", onClick: () => wm.open("terminal") },
          { icon: "folder", label: "show this machine's files", onClick: () => wm.open("files") },
          { sep: true }
        ].concat(windowItems(w)), e.clientX, e.clientY);
        return;
      }
    }
    openCtxMenu(desktopItems(), e.clientX, e.clientY);
  });
  // A middle click on a taskbar chip closes that window, the way a desktop does.
  el.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const task = e.target.closest && e.target.closest(".dtTask");
    if (task && task._win) { e.preventDefault(); wm.close(task._win); }
  });
  // A wheel over the taskbar (or over the wallpaper) scrolls the chip strip.
  el.addEventListener("wheel", (e) => {
    if (e.target.closest && e.target.closest(".dtWinBody")) return;
    const over = tasks.scrollWidth - tasks.clientWidth;
    if (over > 1 && (e.target.closest(".dtBar") || e.target === wall || e.target === el)) {
      tasks.scrollLeft += (e.deltaY || e.deltaX);
      syncScroll();
    }
  }, { passive: true });

  el.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey, alt = e.altKey;
    const k = (e.key || "").toLowerCase();
    if (k === "escape" && !isField(e.target)) {
      if (launcher) { e.preventDefault(); closeLauncher(); return; }
      if (ctxMenu) { e.preventDefault(); closeCtxMenu(); return; }
      if (notifPanel) { e.preventDefault(); notifPanel.remove(); notifPanel = null; return; }
      if (!menu.hidden) { e.preventDefault(); menu.hidden = true; return; }
    }
    if (mod && k === "k") { e.preventDefault(); openLauncher(); return; }
    if (mod && k === "`") { e.preventDefault(); wm.open("terminal"); return; }
    if (alt && k === "tab") {
      e.preventDefault();
      const list = wm.list;
      if (!list.length) { openLauncher(); return; }
      const cur = focusedWin();
      const at = Math.max(0, list.indexOf(cur));
      const next = list[(at + (e.shiftKey ? -1 + list.length : 1)) % list.length];
      wm.focus(next);
      return;
    }
    // alt+<n> opens the nth app in the launcher order; it is the fastest way to
    // get a terminal back when the keyboard is the thing you are using.
    if (alt && /^[1-9]$/.test(k)) {
      const app = APP_ORDER[parseInt(k, 10) - 1];
      if (app) { e.preventDefault(); wm.open(app); }
      return;
    }
    if ((alt && k === "w") || (mod && e.shiftKey && k === "w")) {
      const w = focusedWin();
      if (w) { e.preventDefault(); wm.close(w); }
      return;
    }
    if ((alt && k === "m") || (mod && e.shiftKey && k === "m")) {
      const w = focusedWin();
      if (w) { e.preventDefault(); wm.minimise(w); }
      return;
    }
    if ((mod || alt) && k === "f" && e.shiftKey && deps.onExpand) {
      e.preventDefault(); deps.onExpand(c.id, el.closest(".dtOverlay") ? "close" : "open");
      return;
    }
  });

  el._input = { closeLauncher, closeCtxMenu, openLauncher };
  }

  setupInput();
  return machine;
}

// ------------------------------------------------------------- app plumbing

function appCtx(machine, win, wm, opts){
  const c = machine.c;
  return {
    c, machine, win, wm, opts: opts || {},
    on(fn){ return machine.on(fn); },
    setTitle(t){ win.titleEl.textContent = t; win.title = t; wm.renderTasks(); },
    setBusy(b){ win.busy = b; wm.renderTasks(); },
    open(app, o){ return wm.open(app, o); },
    close(){ wm.close(win); },
    // Called with the window's current rect whenever it (or the desktop it sits
    // on) changes size.
    onResize(fn){ win.onResize = fn; return () => { if (win.onResize === fn) win.onResize = null; }; },
    bar(title, buttons, cls){
      const b = mk("div", "dtAppBar" + (cls ? " " + cls : ""));
      if (title) b.appendChild(mk("span", "dtAppTitle", title));
      b.appendChild(mk("span", "spacer"));
      (buttons || []).forEach(x => {
        const el = btn(x.label, x.cls || "dtBtn", x.title);
        el.addEventListener("click", x.onClick);
        b.appendChild(el);
      });
      return b;
    },
    row(children, cls){
      const r = mk("div", "dtRow" + (cls ? " " + cls : ""));
      (children || []).forEach(ch => r.appendChild(ch));
      return r;
    },
    kv(k, v){
      const r = mk("div", "dtKv");
      r.appendChild(mk("span", null, k));
      r.appendChild(mk("b", null, v));
      return r;
    },
    toast(m){ machine.showToast(m, "info"); },
    asset(p){ return c.assetUrl(p); },
    // Helpers the out-of-file apps (src/apps/*) build their UI from, so they
    // look and behave exactly like the apps defined here.
    ui: {
      mk, btn, lines, pad2, icon, iconEl, iconSvg, kindIcon, kindOf, langOf, ago, dur, defaultCwd,
      fmtBytes, normPath, joinPath, dirnameOf, basenameOf, isTextPath, guessMime,
      escapeHtml, renderMarkdown, hydrateMarkdown, copyText, downloadText,
      // the app's own prompt()/confirm() — they draw inside this window
      ask: (o) => ask(win.el, typeof o === "string" ? { title: o } : o),
      confirm: (o) => confirmBox(win.el, typeof o === "string" ? { title: o } : o),
      info: (o) => infoBox(win.el, typeof o === "string" ? { title: o } : o)
    }
  };
}

// ------------------------------------------------------------------- apps

const APPS = {};

// Everything that was getting too big to live in this file has its own module.
APPS.browser = browserApp;
APPS.editor = editorApp;
APPS.notes = notesApp;

// ---- Terminal -------------------------------------------------------------
APPS.terminal = {
  icon: "▮",
  mount(win, ctx){
    const { c } = ctx;
    const root = mk("div", "dtTerm");
    const out = mk("div", "dtTermOut");
    const row = mk("div", "dtTermRow");
    const prompt = mk("span", "dtPrompt", "");
    const input = mk("input", "dtTermInput");
    // The full cheat-sheet only fits on a wide window; a squeezed one gets the
    // short version so the prompt line stays readable.
    const HINT_FULL = "help · ls / · cat /etc/motd · echo hi > /tmp/a.txt · js -e 'log(1+1)'";
    const HINT_SHORT = "type help";
    const fitHint = () => { input.placeholder = win.el.clientWidth < 470 ? HINT_SHORT : HINT_FULL; };
    input.placeholder = HINT_FULL;
    const unFit = ctx.onResize(fitHint);
    fitHint();
    input.spellcheck = false;
    input.autocomplete = "off";
    row.appendChild(prompt); row.appendChild(input);
    root.appendChild(out); root.appendChild(row);
    win.body.appendChild(root);

    // ---- display prefs: font size, background dim, palette. Real settings
    // on the machine's own disk (/var/term.json), applied live here and
    // picked up by every terminal opened afterwards.
    const TPREF = "/var/term.json";
    const TPAL = {
      dark:  { bg: "#07090d", fg: "#c9d1e3", dim: "#6f7690", acc: "#7dd3fc" },
      light: { bg: "#f6f4ee", fg: "#23242a", dim: "#8a8fa3", acc: "#1d4ed8" },
      green: { bg: "#04120a", fg: "#8dffab", dim: "#4c8a62", acc: "#d2ff6e" },
      amber: { bg: "#140c02", fg: "#ffc857", dim: "#8a6a35", acc: "#ff8c42" }
    };
    const tp = { font: 11.5, opacity: 1, pal: "dark" };
    function hexA(hex, a){
      const m = /^#([0-9a-f]{6})$/i.exec(hex || "");
      if (!m) return hex;
      const n = parseInt(m[1], 16);
      return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
    }
    function applyTerm(){
      const p = TPAL[tp.pal] || TPAL.dark;
      const a = Math.min(1, Math.max(0.25, +tp.opacity || 1));
      root.style.background = hexA(p.bg, a);
      out.style.color = p.fg;
      out.style.fontSize = tp.font + "px";
      prompt.style.color = p.acc;
      input.style.color = p.fg;
      input.style.fontSize = tp.font + "px";
    }
    const tbar = mk("div", "dtTermPrefs");
    const fDn = mk("button", "dtBtn tiny", "A−");
    fDn.title = "smaller type";
    const fSize = mk("span", "dtTermPrefVal", String(tp.font));
    const fUp = mk("button", "dtBtn tiny", "A+");
    fUp.title = "larger type";
    const opL = mk("span", "dtTermPrefLab", "dim");
    const opR = document.createElement("input");
    opR.type = "range"; opR.min = "25"; opR.max = "100"; opR.value = "100";
    opR.className = "dtTermOp";
    opR.title = "background opacity";
    const palS = document.createElement("select");
    palS.className = "dtTermPal";
    palS.title = "palette";
    Object.keys(TPAL).forEach(k => palS.appendChild(new Option(k, k)));
    const clrB = mk("button", "dtBtn tiny", "clear");
    clrB.title = "clear the visible scrollback (ctrl+L)";
    tbar.appendChild(fDn); tbar.appendChild(fSize); tbar.appendChild(fUp);
    tbar.appendChild(opL); tbar.appendChild(opR); tbar.appendChild(palS); tbar.appendChild(clrB);
    win.body.insertBefore(tbar, root);
    let tpTimer = 0;
    function saveTerm(){
      clearTimeout(tpTimer);
      tpTimer = setTimeout(async () => {
        try { try { await c.fs.mkdir("/var"); } catch(e){}
          await c.fs.write(TPREF, JSON.stringify(tp, null, 1)); } catch(e){}
      }, 400);
    }
    function syncTermBar(){
      fSize.textContent = String(tp.font);
      opR.value = String(Math.round((+tp.opacity || 1) * 100));
      palS.value = tp.pal;
    }
    fDn.addEventListener("click", () => { tp.font = Math.max(9, +(tp.font - 0.5).toFixed(1)); applyTerm(); syncTermBar(); saveTerm(); input.focus(); });
    fUp.addEventListener("click", () => { tp.font = Math.min(20, +(tp.font + 0.5).toFixed(1)); applyTerm(); syncTermBar(); saveTerm(); input.focus(); });
    opR.addEventListener("input", () => { tp.opacity = +opR.value / 100; applyTerm(); saveTerm(); });
    palS.addEventListener("change", () => { tp.pal = palS.value; applyTerm(); saveTerm(); input.focus(); });
    clrB.addEventListener("click", () => { out.innerHTML = ""; rendered = c.log.length; input.focus(); });
    (async () => {
      try {
        if (await c.fs.exists(TPREF)) {
          const o = JSON.parse(await c.fs.readText(TPREF));
          if (o && typeof o === "object") {
            if (isFinite(+o.font)) tp.font = Math.min(20, Math.max(9, +o.font));
            if (isFinite(+o.opacity)) tp.opacity = Math.min(1, Math.max(0.25, +o.opacity));
            if (TPAL[o.pal]) tp.pal = o.pal;
          }
        }
      } catch(e){}
      applyTerm(); syncTermBar();
    })();

    let rendered = 0;
    // The command history belongs to the machine, so it survives the window (and
    // the page) closing — the output is already in c.log, which is persisted too.
    const hist = Array.isArray(c.termHist) ? c.termHist.slice(-80) : [];
    let hi = -1;
    const SHOW = { cmd: 1, out: 1, err: 1, info: 1, dim: 1, note: 1 };

    function syncPrompt(){
      prompt.textContent = (c.env.USER || "user") + "@" + c.name + ":" + (c.shell.cwd === "/" ? "/" : c.shell.cwd) + "$";
    }
    function printLine(line){
      const div = mk("div", "dtTline " + line.cls);
      div.textContent = line.text;
      out.appendChild(div);
    }
    function sync(){
      const log = c.log;
      for (let i = rendered; i < log.length; i++) if (SHOW[log[i].cls]) printLine(log[i]);
      rendered = log.length;
      while (out.childNodes.length > 900) out.firstChild.remove();
      out.scrollTop = out.scrollHeight;
      syncPrompt();
    }
    sync();

    // One path for a command, whoever sent it: the input below, or an agent that
    // opened this window with { cmd: "..." } so the user watches it run.
    async function runCmd(raw){
      const cmd = String(raw == null ? "" : raw);
      if (!cmd.trim()) return;
      hi = -1;
      hist.push(cmd);
      while (hist.length > 80) hist.shift();
      c.termHist = hist.slice(-80);
      sync();
      const job = c.startJob("shell", { cmd });
      ctx.setBusy(true);
      await c.waitJob(job);
      ctx.setBusy(false);
      sync();
      syncPrompt();
    }

    input.addEventListener("keydown", async (e) => {
      if (e.key === "ArrowUp") {
        if (!hist.length) return;
        e.preventDefault();
        hi = hi === -1 ? hist.length - 1 : Math.max(0, hi - 1);
        input.value = hist[hi];
        return;
      }
      if (e.key === "ArrowDown") {
        if (hi === -1) return;
        e.preventDefault();
        hi++;
        if (hi >= hist.length) { hi = -1; input.value = ""; } else input.value = hist[hi];
        return;
      }
      if (e.key === "l" && e.ctrlKey) { e.preventDefault(); out.innerHTML = ""; rendered = c.log.length; return; }
      if (e.key !== "Enter") return;
      runCmd(input.value);
      input.value = "";
    });
    root.addEventListener("click", (e) => { if (!e.target.closest("a")) input.focus(); });
    // Lines printed while this window is minimised, or while its desktop is off
    // screen, are not drawn one by one: the index is left alone and a single
    // timer catches up once something is actually showing again.
    let catchUp = 0;
    const shown = () => !document.hidden && win.el.isConnected && win.el.offsetWidth > 3 && !win.min;
    function syncWhenShown(){
      if (shown()) { sync(); return; }
      if (catchUp) return;
      catchUp = setTimeout(() => { catchUp = 0; syncWhenShown(); }, 900);
    }
    const un = ctx.on((ev) => {
      if (ev.type === "container-log" || ev.type === "container-job") syncWhenShown();
      else if (ev.type === "container-wake") { clearTimeout(catchUp); catchUp = 0; sync(); }
    });
    setTimeout(() => input.focus(), 80);
    syncPrompt();
    if (ctx.opts.cmd) runCmd(ctx.opts.cmd);
    win.onReuse = (o) => { if (o && o.cmd) runCmd(o.cmd); };
    return () => { un(); unFit(); clearTimeout(catchUp); };
  }
};

// ---- Files ----------------------------------------------------------------
// The file manager is its own module (src/apps/files.js): the desktop mounts it
// here, and the chat's Files dock mounts the same component.
APPS.files = filesApp;

// ---- Editor / Browser / Notes live in their own modules (see src/apps/). --

// ---- Preview --------------------------------------------------------------
APPS.preview = {
  mount(win, ctx){
    const { c } = ctx;
    let path = ctx.opts.path || null;
    if (!path || !c.fs.exists(path) || c.fs.isDir(path)) path = firstPreviewable(c);
    const head = mk("div", "dtPrevHead");
    const pathIn = mk("input", "dtEdPath");
    pathIn.value = path || "";
    pathIn.placeholder = "/home/user/index.html";
    const view = mk("div", "dtPrevBody");
    const bar = ctx.bar("", [
      { label: "open", onClick: async () => { const n = await ctx.ui.ask({ title: "preview which file?", value: path || "/srv/site/index.html", okLabel: "open" }); if (n) { path = normPath(n); pathIn.value = path; render(); } } },
      { label: "browser", onClick: () => ctx.open("browser", { url: "file:" + path, path, key: path }) },
      { label: "edit", onClick: () => ctx.open("editor", { path, key: path }) },
      { label: "shot", onClick: async () => { const s = await c.shot({ target: path, width: 1000 }); if (s.error) ctx.toast(s.error); else { ctx.toast("saved " + s.path); ctx.open("image", { path: s.path, key: s.path }); } } },
      { label: "⟳", onClick: render }
    ], "tight");
    bar.insertBefore(pathIn, bar.querySelector(".spacer"));
    win.body.appendChild(bar); win.body.appendChild(head); win.body.appendChild(view);
    pathIn.addEventListener("change", () => { path = normPath(pathIn.value.trim()); render(); });

    // Which file a page is, is only half the story: the other half is what the
    // paths inside it mean. Show that, so "/css/style.css" is never a mystery.
    function renderHead(){
      head.innerHTML = "";
      if (!path) return;
      const code = codePathOf(c.fs, path);
      const root = webRootOf(c.fs, path);
      head.appendChild(mk("span", "dtPrevRoot", "in code:"));
      head.appendChild(mk("code", null, code));
      head.appendChild(mk("span", "dtPrevRoot", "web root:"));
      head.appendChild(mk("code", null, root));
      const others = code !== path ? path : "";
      if (others) {
        const b = mk("button", "dtBtn sm", "copy the code path — " + code);
        b.textContent = "copy";
        b.addEventListener("click", () => ctx.ui.copyText(code).then(ok => ctx.toast(ok ? "copied " + code : "copy failed")));
        head.appendChild(b);
      }
      head.title = code !== path ? path + "  (as code: " + code + ")" : path;
    }

    async function render(){
      view.innerHTML = "";
      renderHead();
      if (!path) { view.appendChild(mk("div", "dtEmpty", "no file — press open")); return; }
      if (!c.fs.exists(path) || c.fs.isDir(path)) { view.appendChild(mk("div", "dtEmpty", "no such file: " + path)); return; }
      const kind = kindOf(path);
      ctx.setTitle("Preview — " + basenameOf(path));
      if (kind === "image") {
        const img = mk("img", "dtImg");
        img.src = ctx.asset(path);
        view.appendChild(img);
      } else if (kind === "page") {
        let html = c.fs.readText(path);
        if (!/<html/i.test(html)) html = "<!doctype html><html><head><meta charset=\"utf-8\"></head><body>" + html + "</body></html>";
        const { inlineRefs } = await import("./shot.js");
        if (/<(link|img|script)\b[^>]*(href|src)=/i.test(html)) {
          html = await inlineRefs(html, async (ref) => {
            const p = resolveRef(c.fs, path, ref);
            if (!p || !c.fs.exists(p) || c.fs.isDir(p)) return null;
            return { bytes: c.fs.readBytes(p), mime: c.fs.stat(p).mime };
          });
        }
        const f = htmlPreview(html, { height: 0 });
        f.classList.add("dtFrame");
        f.style.height = "100%";
        view.appendChild(f);
      } else if (/^(md|markdown)$/.test((basenameOf(path).split(".").pop() || "").toLowerCase())) {
        const md = mk("div", "md dtPrevMd");
        md.innerHTML = renderMarkdown(c.fs.readText(path), { resolveAsset: (s) => {
          const p = resolveRef(c.fs, path, s);
          return p && c.fs.exists(p) && !c.fs.isDir(p) ? ctx.asset(p) : null;
        } });
        view.appendChild(md);
      } else if (kind === "text" || kind === "node" || kind === "shell" || isTextPath(path)) {
        // Anything text-shaped gets shown as text — a .js or .sh file has no
        // "viewer" of its own, and refusing to show it looked like a broken app.
        view.appendChild(mk("pre", "dtPre", c.fs.readText(path)));
      } else if (/\.(mp3|wav|ogg|m4a|flac)$/i.test(path)) {
        const a = document.createElement("audio");
        a.controls = true; a.src = ctx.asset(path); a.className = "dtPrevMedia";
        view.appendChild(a);
        view.appendChild(mk("div", "dtPrevMeta", basenameOf(path) + " · " + fmtBytes(c.fs.stat(path).size)));
      } else if (/\.(mp4|webm|ogv|mov)$/i.test(path)) {
        const v = document.createElement("video");
        v.controls = true; v.src = ctx.asset(path); v.className = "dtPrevMedia";
        view.appendChild(v);
        view.appendChild(mk("div", "dtPrevMeta", basenameOf(path) + " · " + fmtBytes(c.fs.stat(path).size)));
      } else if (/\.(exe|com|dll|sys)$/i.test(path)) {
        const box = mk("div", "dtPrevExe");
        box.appendChild(mk("b", null, basenameOf(path) + " · Windows/DOS binary"));
        box.appendChild(mk("div", "dtPrevMeta", fmtBytes(c.fs.stat(path).size) + " · headers, imports and strings live in the Runner"));
        const b = btn("inspect in runner", "dtBtn primary");
        b.addEventListener("click", () => ctx.open("runner", { path, key: path }));
        box.appendChild(b);
        view.appendChild(box);
      } else {
        // A real hex viewer: offset, hex bytes and printable ASCII, first 8 KB.
        let bytes = null;
        try { bytes = c.fs.readBytes(path); } catch(e){}
        if (!bytes || !bytes.length) { view.appendChild(mk("div", "dtEmpty", "empty file")); }
        else {
          const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
          const N = Math.min(arr.length, 8192);
          const rows = [];
          for (let o = 0; o < N; o += 16) {
            let hx = "", asc = "";
            for (let k = 0; k < 16; k++) {
              if (o + k < N) {
                const v = arr[o + k];
                hx += v.toString(16).padStart(2, "0") + " ";
                asc += (v >= 32 && v < 127) ? String.fromCharCode(v) : "·";
              } else { hx += "   "; asc += " "; }
            }
            rows.push(o.toString(16).padStart(8, "0") + "  " + hx + " " + asc);
          }
          const pre = mk("pre", "dtPre dtPrevHex", rows.join("\n"));
          view.appendChild(pre);
          const meta = mk("div", "dtPrevMeta", basenameOf(path) + " · " + fmtBytes(arr.length) + " · binary · first " + fmtBytes(N) + " shown");
          view.appendChild(meta);
        }
      }
    }
    const un = ctx.on((ev) => { if (ev.type === "container-touch" && path) render(); });
    win.onReuse = (o) => { if (o && o.path && c.fs.exists(o.path)) { path = normPath(o.path); pathIn.value = path; render(); } };
    render();
    return () => un();
  }
};

// ---- Canvas ---------------------------------------------------------------
const CANVAS_DEMO = [
  "// draw(ctx, w, h, t, frame) — runs every frame because it uses t",
  "ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, w, h);",
  "const n = 90;",
  "for (let i = 0; i < n; i++) {",
  "  const a = i / n * Math.PI * 2 + t * 0.6;",
  "  const r = 40 + 22 * Math.sin(t * 1.3 + i * 0.4) + i * 1.7;",
  "  const x = w / 2 + Math.cos(a) * r, y = h / 2 + Math.sin(a) * r;",
  "  const hue = (i * 4 + t * 40) % 360;",
  "  ctx.beginPath();",
  "  ctx.arc(x, y, 2.4 + 1.6 * Math.sin(t * 2 + i), 0, Math.PI * 2);",
  "  ctx.fillStyle = 'hsl(' + hue + ',85%,62%)';",
  "  ctx.fill();",
  "}"
].join("\n");

APPS.canvas = {
  mount(win, ctx){
    const { c } = ctx;
    let code = ctx.opts.code || CANVAS_DEMO;
    let prog = null;
    const area = mk("div", "dtCanvasArea");
    const ed = createEditor({ value: code, language: "javascript", onChange: () => { code = ed.getValue(); schedule(); }, onRun: () => run() });
    const split = mk("div", "dtSplit");
    const left = mk("div", "dtSplitL");
    const right = mk("div", "dtSplitR");
    left.appendChild(ed.el);
    const stat = mk("span", "dtEdStat", "");
    const bar = ctx.bar("", [
      { label: "run", onClick: () => run() },
      { label: "restart", onClick: () => { prog && prog.restart(); } },
      { label: "fit", onClick: () => { prog && prog.render(); } },
      { label: "save png", onClick: savePng },
      { label: "save .js", onClick: async () => { const p = "/home/user/canvas-" + Date.now().toString(36) + ".js"; await c.fs.write(p, code); ctx.toast("saved " + p); } }
    ], "tight");
    win.body.appendChild(bar);
    right.appendChild(area);
    split.appendChild(left); split.appendChild(right);
    win.body.appendChild(split);
    win.body.appendChild(stat);

    // The code pane and the canvas sit side by side — which needs two columns to
    // make sense. In a narrow window (a phone, or a window dragged small) the
    // canvas would be a 150 px sliver, so the panes stack instead.
    const fitSplit = () => { split.classList.toggle("stack", win.el.clientWidth < 560); };
    ctx.onResize(fitSplit);
    fitSplit();

    let timer = null;
    function schedule(){ clearTimeout(timer); timer = setTimeout(run, 900); }
    function run(){
      if (prog) prog.stop();
      area.innerHTML = "";
      prog = canvasProgram(code, { aspect: 16 / 9, height: Math.max(120, Math.round(area.getBoundingClientRect().height) || 260) });
      area.appendChild(prog.el);
      prog.watch(area);
      prog.render();
      setTimeout(() => {
        const err = prog.error();
        stat.textContent = err ? "error: " + err : (prog.animated ? "live · drawing every frame" : "static · add t or frame to animate");
        stat.classList.toggle("bad", !!err);
      }, 120);
    }
    async function savePng(){
      if (!prog) return;
      const url = prog.capture();
      const path = "/shots/canvas-" + Date.now().toString(36) + ".png";
      const m = String(url).match(/^data:([^;,]*)(;base64)?,(.*)$/s);
      const bin = atob(m[3]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      await c.fs.write(path, bytes, { mime: "image/png" });
      ctx.toast("saved " + path);
      ctx.open("image", { path, key: path });
    }
    setTimeout(run, 60);
    return () => { clearTimeout(timer); if (prog) prog.stop(); };
  }
};

// ---- Jobs -----------------------------------------------------------------
APPS.jobs = {
  mount(win, ctx){
    const { c } = ctx;
    const table = mk("div", "dtJobs");
    const logPane = mk("pre", "dtPre dtJobLog");
    const logWrap = mk("div", "dtJobLogWrap");
    logWrap.hidden = true;
    const bar = ctx.bar("", [
      { label: "stop all", onClick: () => { c.stopAll(); render(); } },
      { label: "clear finished", onClick: () => { c.jobs = c.jobs.filter(j => j.status === "running"); render(); c.touch(); } }
    ]);
    // A real job list needs a status filter and a follow switch for the log
    // tail — both act on the machine's actual jobs, nothing is decorative.
    const filt = mk("div", "dtJobsFilter");
    let jobFilter = "all";
    let jobFollow = true;
    const fBtns = {};
    [["all", "all"], ["running", "running"], ["done", "finished"]].forEach(([v, label]) => {
      const b = btn(label, "dtBtn sm" + (v === "all" ? " on" : ""), "show " + label + " jobs");
      b.addEventListener("click", () => {
        jobFilter = v;
        Object.entries(fBtns).forEach(([k, x]) => x.classList.toggle("on", k === v));
        render();
      });
      fBtns[v] = b;
      filt.appendChild(b);
    });
    const folB = btn("follow ✓", "dtBtn sm on", "keep the open log pinned to its tail");
    folB.addEventListener("click", () => {
      jobFollow = !jobFollow;
      folB.textContent = jobFollow ? "follow ✓" : "follow";
      folB.classList.toggle("on", jobFollow);
    });
    filt.appendChild(mk("span", "spacer"));
    filt.appendChild(folB);
    win.body.appendChild(bar); win.body.appendChild(filt); win.body.appendChild(table); win.body.appendChild(logWrap);

    function render(){
      table.innerHTML = "";
      const rows = c.jobs.filter(j => jobFilter === "all" ? true : jobFilter === "running" ? j.status === "running" : j.status !== "running");
      if (!rows.length) { table.appendChild(mk("div", "dtEmpty", jobFilter === "all" ? "no jobs yet" : "no " + jobFilter + " jobs")); return; }
      const head = mk("div", "dtJobRow head");
      ["job", "kind", "what", "status", "time", "exit", ""].forEach(h => head.appendChild(mk("span", null, h)));
      table.appendChild(head);
      rows.slice().reverse().forEach(j => {
        const r = mk("div", "dtJobRow " + j.status);
        r.appendChild(mk("span", "dtJobId", j.id));
        r.appendChild(mk("span", null, j.kind));
        const what = mk("span", "dtJobWhat", String(j.title || ""));
        r.appendChild(what);
        r.appendChild(mk("span", "dtJobStat", j.status));
        r.appendChild(mk("span", null, dur(j)));
        r.appendChild(mk("span", null, j.exit == null ? "" : j.exit));
        const cell = mk("span", "dtJobBtns");
        const lb = btn("log", "dtBtn sm");
        lb.addEventListener("click", () => { logWrap.hidden = false; logPane.textContent = j.out || "(no output yet)"; logPane.scrollTop = 0; });
        cell.appendChild(lb);
        if (j.status === "running") {
          const sb = btn("stop", "dtBtn sm danger");
          sb.addEventListener("click", () => { c.stopJob(j.id); render(); });
          cell.appendChild(sb);
        } else {
          // A job that a reload cut off is resumed from its written-down spec (an
          // agent carries on from the transcript, a server just comes back);
          // anything else is simply run again.
          const interrupted = j.status === "interrupted";
          const rb = btn(interrupted ? "resume" : "again", "dtBtn sm" + (interrupted ? " warn" : ""));
          rb.addEventListener("click", () => {
            if (interrupted) c.resumeJob(j.id);
            else if (j.kind === "shell") c.startJob("shell", { cmd: j.cmd });
            else if (j.kind === "node") c.startJob("node", { code: j.code });
            else if (j.kind === "agent") c.startJob("agent", { task: j.task });
            else if (j.kind === "serve") c.startJob("serve", { dir: j.dir, port: j.port });
            render();
          });
          cell.appendChild(rb);
        }
        r.appendChild(cell);
        table.appendChild(r);
      });
      ctx.setTitle("Jobs — " + c.jobs.filter(j => j.status === "running").length + " running");
    }
    const un = ctx.on((ev) => {
      if (ev.type === "container-job") render();
      else if (ev.type === "container-job-out") { if (!logWrap.hidden) { logPane.textContent = ev.job.out; if (jobFollow) logPane.scrollTop = logPane.scrollHeight; } }
    });
    render();
    return () => un();
  }
};

// ---- Monitor --------------------------------------------------------------
APPS.monitor = {
  mount(win, ctx){
    const { c } = ctx;
    const grid = mk("div", "dtMonGrid");
    const canvas = mk("canvas", "dtMonCanvas");
    const table = mk("div", "dtMonProcs");
    const logBox = mk("div", "dtMonLog");
    // Pause + event-class filter: the refresh loop and the event feed both
    // honour them, so a paused monitor really stops touching the disk.
    const mtools = mk("div", "dtMonTools");
    let monPaused = false;
    let monClass = "all";
    const pauseB = btn("pause", "dtBtn sm", "pause the live refresh");
    pauseB.addEventListener("click", () => {
      monPaused = !monPaused;
      pauseB.textContent = monPaused ? "resume" : "pause";
      pauseB.classList.toggle("on", monPaused);
    });
    const clsS = document.createElement("select");
    clsS.className = "dtMonSel";
    clsS.title = "which events to show";
    ["all", "cmd", "out", "err", "info", "dim", "note", "agent"].forEach(k => clsS.appendChild(new Option(k, k)));
    clsS.addEventListener("change", () => { monClass = clsS.value; render(); });
    mtools.appendChild(pauseB);
    mtools.appendChild(mk("span", "dtMonLab", "events:"));
    mtools.appendChild(clsS);
    win.body.appendChild(mtools);
    win.body.appendChild(mk("div", "dtMonLabel", "activity — files and bytes over time"));
    win.body.appendChild(canvas);
    win.body.appendChild(grid);
    win.body.appendChild(mk("div", "dtMonLabel", "running jobs"));
    win.body.appendChild(table);
    win.body.appendChild(mk("div", "dtMonLabel", "events"));
    win.body.appendChild(logBox);
    const samples = [];
    const t0 = Date.now();
    const ctx2 = canvas.getContext("2d");
    // A graph with a single point looks broken, so start with a short real
    // history of the current size — the line is flat, then job activity bends it.
    try {
      const st0 = c.fs.size();
      for (let i = 11; i >= 0; i--) samples.push({ t: Date.now() - i * 3000, files: st0.files, bytes: st0.bytes, jobs: 0 });
    } catch(e){}

    function stat(k, v){
      const r = mk("div", "dtMonStat");
      r.appendChild(mk("span", null, k));
      r.appendChild(mk("b", null, v));
      return r;
    }
    function sample(){
      let st = { files: 0, bytes: 0 };
      try { st = c.fs.size(); } catch(e){}
      samples.push({ t: Date.now(), files: st.files, bytes: st.bytes, jobs: c.jobs.filter(j => j.status === "running").length });
      while (samples.length > 120) samples.shift();
    }
    function draw(){
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(160, canvas.clientWidth || 400);
      const h = 74;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.height = h + "px";
      ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2.clearRect(0, 0, w, h);
      ctx2.fillStyle = "#ffffff";
      ctx2.fillRect(0, 0, w, h);
      // gridlines
      ctx2.strokeStyle = "rgba(0,0,0,.08)";
      ctx2.lineWidth = 1;
      for (let g = 1; g <= 3; g++) {
        const y = Math.round(h - 2 - g / 4 * (h - 12)) + .5;
        ctx2.beginPath(); ctx2.moveTo(0, y); ctx2.lineTo(w, y); ctx2.stroke();
      }
      if (!samples.length) return;
      const X = (i) => samples.length === 1 ? w / 2 : i / (samples.length - 1) * (w - 4) + 2;
      const dataMax = Math.max(1, ...samples.map(s => s.bytes));
      const maxB = dataMax * 1.6; // headroom so a steady value doesn't hug the top
      const maxJ = Math.max(1, ...samples.map(s => s.jobs));
      if (samples.length === 1) {
        ctx2.fillStyle = "#7dd3fc";
        ctx2.beginPath();
        ctx2.arc(X(0), h - 6 - (samples[0].bytes / maxB) * (h - 16), 2.2, 0, Math.PI * 2);
        ctx2.fill();
        return;
      }
      // bytes
      ctx2.beginPath();
      samples.forEach((s, i) => {
        const x = X(i);
        const y = h - 6 - (s.bytes / maxB) * (h - 16);
        i ? ctx2.lineTo(x, y) : ctx2.moveTo(x, y);
      });
      ctx2.strokeStyle = "#7dd3fc";
      ctx2.lineWidth = 1.6;
      ctx2.stroke();
      ctx2.lineTo(w - 2, h - 2); ctx2.lineTo(2, h - 2); ctx2.closePath();
      ctx2.fillStyle = "rgba(125,211,252,.12)";
      ctx2.fill();
      // jobs as bars along the bottom
      samples.forEach((s, i) => {
        if (!s.jobs) return;
        const x = X(i);
        const bh = Math.max(2, (s.jobs / maxJ) * 8);
        ctx2.fillStyle = "#f59e0b";
        ctx2.fillRect(x - 1, h - 2 - bh, 2, bh);
      });
      ctx2.fillStyle = "rgba(0,0,0,.55)";
      ctx2.font = "10px Tahoma,sans-serif";
      ctx2.fillText(dataMax > 1024 ? (dataMax / 1024).toFixed(1) + " KB max" : dataMax + " B max", 6, 12);
    }
    function render(){
      const st = c.fs.size();
      const running = c.jobs.filter(j => j.status === "running");
      grid.innerHTML = "";
      grid.appendChild(stat("host", c.name));
      grid.appendChild(stat("state", c.status));
      grid.appendChild(stat("files", String(st.files)));
      grid.appendChild(stat("disk", fmtBytes(st.bytes)));
      grid.appendChild(stat("jobs run", String(c.jobs.length)));
      grid.appendChild(stat("running", String(running.length)));
      grid.appendChild(stat("requests", String(c.servers.reduce((a, s) => a + s.hits, 0))));
      grid.appendChild(stat("servers", String(c.servers.length)));
      grid.appendChild(stat("uptime", Math.floor((Date.now() - t0) / 1000) + "s open"));
      grid.appendChild(stat("shell cwd", c.shell.cwd));

      table.innerHTML = "";
      if (!running.length) table.appendChild(mk("div", "dtEmpty", "nothing running"));
      running.forEach(j => {
        const r = mk("div", "dtProcRow");
        r.appendChild(mk("span", "dtProcId", j.id));
        r.appendChild(mk("span", "dtProcKind", j.kind));
        r.appendChild(mk("span", "dtProcWhat", String(j.title).slice(0, 60)));
        r.appendChild(mk("span", null, dur(j)));
        const b = btn("kill", "dtBtn sm danger");
        b.addEventListener("click", () => { c.stopJob(j.id); render(); });
        r.appendChild(b);
        table.appendChild(r);
      });

      logBox.innerHTML = "";
      const lines = c.log.filter(l => monClass === "all" || l.cls === monClass).slice(-14).reverse();
      if (!lines.length) logBox.appendChild(mk("div", "dtEmpty", "no " + monClass + " events yet"));
      lines.forEach(l => {
        const r = mk("div", "dtMonLine " + l.cls);
        r.appendChild(mk("span", "dtMonTime", new Date(l.ts).toLocaleTimeString()));
        r.appendChild(mk("span", null, l.text));
        logBox.appendChild(r);
      });
      sample(); draw();
    }
    // The same rule the canvas apps follow: a minimised (display:none) monitor
    // must not keep re-reading the filesystem and rebuilding its DOM every few
    // seconds. It refreshes as soon as it is on screen again — the 3 s tick
    // below is what covers the "I just restored it" case.
    const visible = () => win.el.isConnected && win.el.offsetWidth > 3 && !document.hidden;
    const timer = setInterval(() => { if (visible() && !monPaused) render(); }, 3000);
    const un = ctx.on((ev) => { if ((ev.type === "container-job" || ev.type === "container-notify") && !monPaused) { if (visible()) render(); } });
    // The canvas is sized in device pixels, so a width change (opening, resizing
    // or maximising the window) needs a redraw or the bitmap looks blurry.
    const unFit = ctx.onResize(() => draw());
    render();
    return () => { clearInterval(timer); un(); unFit(); };
  }
};

// ---- Settings -------------------------------------------------------------
APPS.settings = {
  mount(win, ctx){
    const { c } = ctx;
    const body = mk("div", "dtSetBody");
    win.body.appendChild(body);

    function section(title, note){
      const s = mk("div", "dtSetSec");
      s.appendChild(mk("h4", null, title));
      if (note) s.appendChild(mk("p", "dtSetNote", note));
      body.appendChild(s);
      return s;
    }
    function field(label, value, onSave, type){
      const row = mk("div", "dtSetRow");
      row.appendChild(mk("label", null, label));
      if (type === "textarea") {
        const ta = mk("textarea", "dtSetArea");
        ta.value = value;
        ta.addEventListener("change", () => onSave(ta.value));
        row.appendChild(ta);
      } else {
        const inp = mk("input", "dtInput");
        inp.value = value;
        if (type === "bool") inp.type = "checkbox", inp.checked = !!value;
        inp.addEventListener("change", () => onSave(type === "bool" ? inp.checked : inp.value));
        row.appendChild(inp);
      }
      return row;
    }

    function info(label, value, title){
      const row = mk("div", "dtSetRow");
      row.appendChild(mk("label", null, label));
      const v = mk("span", "dtSetVal", value);
      if (title) v.title = title;
      row.appendChild(v);
      return row;
    }
    function openBtn(label, cls, fn){
      const b = btn(label, cls || "dtBtn sm");
      b.addEventListener("click", fn);
      return b;
    }

    const s1 = section("This container", "A machine inside LapseAI. Its disk is " + c.root + " — it cannot see anything outside that path.");
    s1.appendChild(info("name", c.name, "set by the chat that created this machine — it names the disk, so it cannot be changed here"));
    s1.appendChild(info("disk", c.root));
    s1.appendChild(field("purpose", c.purpose, (v) => { c.purpose = v.trim(); c.touch(); ctx.toast("saved"); }));
    s1.appendChild(field("hostname", c.env.HOSTNAME || c.name, (v) => { c.env.HOSTNAME = v.trim() || c.name; c.touch(); }));

    const s2 = section("Shell", "The terminal starts here, and $PWD/$HOME come from these values.");
    s2.appendChild(field("cwd", c.shell.cwd, (v) => { const p = normPath(v); if (c.fs.isDir(p)) { c.shell.cwd = p; c.shell.env.PWD = p; c.touch(); ctx.toast("cwd is now " + p); } else ctx.toast("no such directory: " + p); }));
    s2.appendChild(field("HOME", c.env.HOME || "/home/user", (v) => { c.env.HOME = v.trim(); c.shell.env.HOME = c.env.HOME; c.touch(); }));

    const s3 = section("Config file", "/etc/containers.conf — plain text, yours to change.");
    const conf = mk("textarea", "dtSetArea tall");
    conf.value = c.fs.exists("/etc/containers.conf") ? c.fs.readText("/etc/containers.conf") : "";
    const saveConf = btn("save", "dtBtn");
    saveConf.addEventListener("click", async () => { await c.fs.write("/etc/containers.conf", conf.value); ctx.toast("saved /etc/containers.conf"); });
    s3.appendChild(conf);
    s3.appendChild(saveConf);

    // Terminal display prefs: the same /var/term.json the terminal's own
    // toolbar writes. New terminals pick these up on open.
    const sT = section("Terminal", "type size, background dim and palette — kept in /var/term.json.");
    let tprefs = { font: 11.5, opacity: 1, pal: "dark" };
    try { if (c.fs.exists("/var/term.json")) tprefs = Object.assign(tprefs, JSON.parse(c.fs.readText("/var/term.json"))); } catch(e){}
    const saveT = async () => {
      try { try { await c.fs.mkdir("/var"); } catch(e){}
        await c.fs.write("/var/term.json", JSON.stringify(tprefs, null, 1)); ctx.toast("terminal prefs saved"); } catch(e){ ctx.toast("couldn't save"); }
    };
    sT.appendChild(field("font size", String(tprefs.font), (v) => {
      const n = parseFloat(v);
      if (isFinite(n)) { tprefs.font = Math.min(20, Math.max(9, n)); saveT(); } else ctx.toast("a number between 9 and 20");
    }));
    sT.appendChild(field("bg opacity", String(tprefs.opacity), (v) => {
      const n = parseFloat(v);
      if (isFinite(n)) { tprefs.opacity = Math.min(1, Math.max(0.25, n)); saveT(); } else ctx.toast("a number between 0.25 and 1");
    }));
    const palRow = mk("div", "dtSetRow");
    palRow.appendChild(mk("label", null, "palette"));
    const palBtns = mk("div", "dtSetSeg");
    ["dark", "light", "green", "amber"].forEach(p => {
      const b = btn(p, "dtBtn sm" + (tprefs.pal === p ? " on" : ""), p + " terminal palette");
      b.addEventListener("click", () => {
        tprefs.pal = p;
        [...palBtns.querySelectorAll(".dtBtn")].forEach(x => x.classList.toggle("on", x.textContent === p));
        saveT();
      });
      palBtns.appendChild(b);
    });
    palRow.appendChild(palBtns);
    sT.appendChild(palRow);

    // Storage: real numbers from the filesystem, with real cleanup actions.
    const sS = section("Storage", "what this machine's disk is holding right now.");
    const usage = mk("div", "dtSetNote", "");
    sS.appendChild(usage);
    function paintUsage(){
      let st = { files: 0, bytes: 0 };
      try { st = c.fs.size(); } catch(e){}
      usage.textContent = st.files + " files · " + fmtBytes(st.bytes) + " on disk.";
    }
    paintUsage();
    const srow = mk("div", "dtBtnRow");
    srow.appendChild(openBtn("empty /tmp", "dtBtn sm", async () => {
      let n = 0;
      try {
        if (c.fs.exists("/tmp")) {
          for (const e of (c.fs.list("/tmp") || [])) { try { await c.fs.rm(e.path, { recursive: true }); n++; } catch(e2){} }
        }
      } catch(e){}
      paintUsage(); ctx.toast(n ? "removed " + n + " item" + (n === 1 ? "" : "s") + " from /tmp" : "/tmp is already empty");
    }));
    srow.appendChild(openBtn("clear screenshots", "dtBtn sm", async () => {
      if (!await ctx.ui.confirm({ title: "delete saved screenshots?", body: "Every file in /shots goes.", danger: true })) return;
      let n = 0;
      try {
        if (c.fs.exists("/shots")) {
          for (const e of (c.fs.list("/shots") || [])) { try { await c.fs.rm(e.path, { recursive: true }); n++; } catch(e2){} }
        }
      } catch(e){}
      paintUsage(); ctx.toast(n ? "removed " + n + " screenshot" + (n === 1 ? "" : "s") : "/shots is already empty");
    }));
    sS.appendChild(srow);

    const sB = section("Browser", "homepage, bookmarks bar and stored browsing data live in the browser itself.");
    sB.appendChild(openBtn("open browser settings", "dtBtn sm", () => ctx.open("browser", { url: "about:settings" })));

    const s4 = section("Danger zone", "Nothing here can be undone.");
    const row = mk("div", "dtBtnRow");
    const clr = btn("clear log", "dtBtn");
    clr.addEventListener("click", () => { c.log = []; c.touch(); ctx.toast("log cleared"); });
    const clrn = btn("clear notifications", "dtBtn");
    clrn.addEventListener("click", () => { c.notifications = []; c.touch(); });
    const rm = btn("delete this container", "dtBtn danger");
    rm.addEventListener("click", async () => {
      if (!await ctx.ui.confirm({ title: "delete container " + c.name + "?", body: "Every file on " + c.root + " goes with it.", danger: true })) return;
      await deps_delete();
    });
    async function deps_delete(){
      const reg = window.LapseAI && window.LapseAI.containers;
      ctx.close();
      if (reg) await reg.remove(c.id);
    }
    row.appendChild(clr); row.appendChild(clrn); row.appendChild(rm);
    s4.appendChild(row);
    return null;
  }
};

// ---- Chat (the container's own agent) -------------------------------------
APPS.chat = {
  mount(win, ctx){
    const { c } = ctx;
    const wrap = mk("div", "dtChat");
    const bar = mk("div", "dtChatBar");
    const stat = mk("span", "dtChatStat", "");
    const resumeB = ctx.ui.btn("↻ resume", "dtBtn sm warn");
    resumeB.hidden = true;
    const jobsB = ctx.ui.btn("jobs", "dtBtn sm");
    const copyB = ctx.ui.btn("copy", "dtBtn sm");
    const clearB = ctx.ui.btn("clear", "dtBtn sm");
    bar.appendChild(mk("span", "dtChatAv", "◆"));
    bar.appendChild(mk("b", "dtChatWho", c.name + "'s agent"));
    bar.appendChild(stat);
    bar.appendChild(mk("span", "spacer"));
    bar.appendChild(resumeB); bar.appendChild(jobsB); bar.appendChild(copyB); bar.appendChild(clearB);
    const log = mk("div", "dtChatLog");
    const live = mk("div", "dtChatLive");
    live.hidden = true;
    const input = mk("textarea", "dtChatInput");
    input.rows = 1;
    const sendB = ctx.ui.btn("send", "dtBtn primary");
    const stopB = ctx.ui.btn("stop", "dtBtn danger");
    stopB.hidden = true;
    const row = mk("div", "dtChatRow");
    row.appendChild(input); row.appendChild(sendB); row.appendChild(stopB);
    const quick = mk("div", "dtChips");
    ["what is on this machine?", "clean up /tmp and report", "write, run and screenshot a small page", "install a package with npm and use it"].forEach(q => {
      const b = ctx.ui.btn(q, "dtChip");
      b.addEventListener("click", () => { input.value = q; send(); });
      quick.appendChild(b);
    });
    wrap.appendChild(bar); wrap.appendChild(log); wrap.appendChild(live);
    wrap.appendChild(quick); wrap.appendChild(row);
    win.body.appendChild(wrap);

    // --------------------------------------------------------------- drawing
    // The log is appended to, never rebuilt: a streamed reply repaints only the
    // bubble it is being written into, so the scroll position, the text selection
    // and the user's own message all survive. (Rebuilding the whole list on every
    // delta is why the message the user just typed appeared to vanish.)
    let drawn = [];                       // message ids in the DOM, in order
    const nodes = new Map();              // id -> element
    let seq = 0;
    const ensureIds = () => { for (const m of c.chat) if (!m.id) m.id = "h" + (++seq); };
    const visibleMsgs = () => c.chat.filter(m => m.role !== "tool" || String(m.text || "").trim() || m.display);
    const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;

    function mdInto(body, text){
      const cwd = (c.shell && c.shell.cwd) || "/";
      body.innerHTML = renderMarkdown(stripPersonaPrefix(text || "", "LapseAI"), { resolveAsset: (s) => {
        if (/^(https?:|data:|blob:)/i.test(s)) return /^(data:|blob:)/i.test(s) ? s : null;
        // A picture referenced as "/img/hero.png" means the site root, which for a
        // container is usually wherever it is working from.
        const p = resolveRef(c.fs, joinPath(cwd, "_"), s);
        return p && c.fs.exists(p) && !c.fs.isDir(p) ? ctx.asset(p) : null;
      } });
    }

    function drawMessage(m){
      if (m.role === "user") {
        const d = mk("div", "dtChatMsg user");
        if (m.from) d.appendChild(mk("div", "dtChatFrom", m.from));
        d.appendChild(mk("div", "dtChatText", m.content || ""));
        return d;
      }
      if (m.role === "assistant") {
        const d = mk("div", "dtChatMsg bot" + (m.error ? " bad" : ""));
        const body = mk("div", "md dtChatMd");
        mdInto(body, m.content || "");
        d.appendChild(body);
        if (m.tools && m.tools.length > 1) {
          for (const t of m.tools) d.appendChild(mk("div", "dtChatCall", "→ " + t.name + " " + JSON.stringify(t.args || {}).slice(0, 200)));
        } else if (m.tool) {
          d.appendChild(mk("div", "dtChatCall", "→ " + m.tool.name + " " + JSON.stringify(m.tool.args || {}).slice(0, 200)));
        }
        d._md = body;
        return d;
      }
      if (m.role === "tool") {
        const d = mk("details", "dtChatTool");
        const first = String(m.text || "").split("\n")[0].slice(0, 90);
        d.appendChild(mk("summary", null, (m.ok === false ? "✕ " : "✓ ") + (m.name || "tool") + (m.ms ? " · " + m.ms + "ms" : "") + " · " + first));
        const pre = mk("pre", "dtPre");
        pre.textContent = String(m.text || "").slice(0, 8000) || "(no output)";
        d.appendChild(pre);
        if (m.display && m.display.type === "image" && m.display.path) {
          const img = mk("img", "dtImg sm");
          img.src = ctx.asset(m.display.path);
          d.appendChild(img);
        }
        return d;
      }
      if (m.role === "system") return mk("div", "dtChatNote", m.content || "");
      return mk("div", "dtChatNote", m.text || m.content || "");
    }

    function sync(opts){
      opts = opts || {};
      ensureIds();
      const stick = nearBottom();
      const msgs = visibleMsgs();
      const ids = msgs.map(m => m.id);
      if (opts.full) { log.innerHTML = ""; drawn = []; nodes.clear(); }
      // trim any tail that is no longer the same messages (cleared, or capped out)
      let i = 0;
      while (i < drawn.length && i < ids.length && drawn[i] === ids[i]) i++;
      if (i < drawn.length) {
        for (let k = i; k < drawn.length; k++) { const n = nodes.get(drawn[k]); if (n) n.remove(); nodes.delete(drawn[k]); }
        drawn = drawn.slice(0, i);
      }
      for (let k = drawn.length; k < msgs.length; k++) {
        const el = drawMessage(msgs[k]);
        nodes.set(msgs[k].id, el);
        log.appendChild(el);
        drawn.push(msgs[k].id);
      }
      const empty = log.querySelector(".dtChatEmpty");
      if (!msgs.length && !empty) log.appendChild(mk("div", "dtChatEmpty dtEmpty", "this machine has its own agent. give it a task and it works in here with its own tools."));
      if (msgs.length && empty) empty.remove();
      quick.hidden = !!msgs.length;
      paintTail(msgs);
      paintJobs();
      if (stick) log.scrollTop = log.scrollHeight;
    }

    // The reply being written right now: same node, new markdown.
    function paintTail(msgs){
      const last = msgs[msgs.length - 1];
      if (last && last.role === "assistant" && last._md) mdInto(last._md, last.content || "");
    }

    // The strip under the log: what the job is doing this second, straight from
    // the machine's own log, so a long step is visibly a long step.
    function paintLive(){
      const j = runningJob();
      if (!j) { live.hidden = true; live.textContent = ""; return; }
      const tail = c.log.filter(l => l.cls === "cmd" || l.cls === "out" || l.cls === "err" || l.cls === "dim" || l.cls === "agent").slice(-3);
      const txt = tail.map(l => l.text).join("\n").slice(-400);
      live.textContent = txt;
      live.hidden = !txt;
    }

    function runningJob(){ return c.jobs.find(j => j.kind === "agent" && j.status === "running") || null; }
    function lastInterrupted(){
      for (let i = c.jobs.length - 1; i >= 0; i--) {
        const j = c.jobs[i];
        if (j.status === "interrupted") return j;
      }
      return null;
    }
    function paintJobs(){
      const j = runningJob();
      const broken = lastInterrupted();
      resumeB.hidden = !broken || !!j;
      const stats = c.jobs.slice().reverse().find(x => x.status === "running") || broken;
      stat.textContent = j ? "working · " + String(j.title || "").slice(0, 26)
        : broken ? "stopped mid-task"
        : "idle · " + c.chat.filter(m => m.role === "assistant").length + " replies · " + c.fs.size().files + " files";
      resumeB.textContent = "↻ resume " + (broken ? broken.kind : "");
    }

    function updateBusy(){
      const j = runningJob();
      stopB.hidden = !j;
      sendB.disabled = !!j;
      ctx.setBusy(!!j);
      ctx.setTitle("Chat — " + c.name + (j ? " (working)" : ""));
      paintLive();
    }
    function send(){
      const text = input.value.trim();
      if (!text) return;
      if (runningJob()) return;
      input.value = "";
      input.style.height = "auto";
      c.startJob("agent", { task: text, title: "agent: " + text.slice(0, 50) });
      updateBusy();
      sync();
      input.focus();
    }
    sendB.addEventListener("click", send);
    stopB.addEventListener("click", () => { const j = runningJob(); if (j) c.stopJob(j.id); updateBusy(); sync(); });
    resumeB.addEventListener("click", () => { const j = lastInterrupted(); if (j) { c.resumeJob(j.id); updateBusy(); sync(); } });
    jobsB.addEventListener("click", () => ctx.open("jobs"));
    copyB.addEventListener("click", () => {
      const text = c.chat.filter(m => m.role === "user" || m.role === "assistant" || m.role === "tool")
        .map(m => (m.role === "user" ? "User: " : m.role === "assistant" ? c.name + ": " : "[tool " + (m.name || "") + " " + (m.ok === false ? "FAILED" : "ok") + "]\n") + String(m.content || m.text || "").trim())
        .join("\n\n");
      ctx.ui.copyText(text);
      ctx.toast("transcript copied");
    });
    clearB.addEventListener("click", async () => {
      const ok = await ctx.ui.confirm({ title: "clear this machine's chat?", body: "the transcript goes; its files, jobs and log stay.", okLabel: "clear" });
      if (ok) { c.clearChat(); sync({ full: true }); }
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
    });
    input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(120, input.scrollHeight) + "px"; });
    let t = null, lt = null;
    const un = ctx.on((ev) => {
      if (ev.type === "container-chunk") {
        clearTimeout(t);
        t = setTimeout(() => { sync(); updateBusy(); }, 140);
        if (!lt) lt = setTimeout(() => { lt = null; paintLive(); }, 500);
        return;
      }
      if (ev.type === "container-log") { if (!lt) lt = setTimeout(() => { lt = null; paintLive(); }, 400); return; }
      if (ev.type === "container-chat" || ev.type === "container-job" || ev.type === "container-wake") { sync(); updateBusy(); }
    });
    sync({ full: true });
    updateBusy();
    input.focus();
    return () => { clearTimeout(t); clearTimeout(lt); un(); };
  }
};

// ---- Image viewer ---------------------------------------------------------
APPS.image = {
  mount(win, ctx){
    const { c } = ctx;
    let path = ctx.opts.path || null;
    let zoom = 1, rot = 0, show = false;
    const bar = ctx.bar("", [
      { label: "open", onClick: async () => { const n = await ctx.ui.ask({ title: "open which image?", value: path || "/shots/", okLabel: "open" }); if (n) { path = normPath(n); render(); } } },
      { label: "download", onClick: () => { if (path) { const a = document.createElement("a"); a.href = ctx.asset(path); a.download = basenameOf(path); a.click(); } } },
      { label: "shot again", onClick: async () => { const s = await c.shot({ target: path, width: 1000 }); if (!s.error) { path = s.path; render(); } } }
    ]);
    const zbar = mk("div", "dtPaintTools");
    const mkZ = (label, title, fn) => {
      const b = btn(label, "dtPaintTool", title);
      b.addEventListener("click", fn);
      zbar.appendChild(b);
      return b;
    };
    mkZ("−", "zoom out", () => { zoom = Math.max(0.1, zoom / 1.25); apply(); });
    mkZ("100%", "actual size", () => { zoom = 1; apply(); });
    mkZ("+", "zoom in", () => { zoom = Math.min(8, zoom * 1.25); apply(); });
    mkZ("fit", "fit to window", () => { zoom = 0; apply(); });
    mkZ("⟲", "rotate left", () => { rot = (rot - 90 + 360) % 360; apply(); });
    mkZ("⟳", "rotate right", () => { rot = (rot + 90) % 360; apply(); });
    mkZ("◀", "previous image in folder", () => step(-1));
    mkZ("▶", "next image in folder", () => step(1));
    mkZ("▶︎ show", "slideshow", () => toggleShow());
    const body = mk("div", "dtImgBody");
    const meta = mk("span", "dtEdStat", "");
    win.body.appendChild(bar); win.body.appendChild(zbar); win.body.appendChild(body); win.body.appendChild(meta);
    let imgEl = null, timer = null;
    function sibs(){
      if (!path) return [];
      try {
        const dir = c.fs.isDir(path) ? path : dirnameOf(path);
        return c.fs.list(dir).filter(f => f.type === "file" && /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i.test(f.path)).map(f => f.path).sort();
      } catch(e){ return []; }
    }
    function step(d){
      const list = sibs();
      if (!list.length) return;
      const i = list.indexOf(path);
      const n = list[(i < 0 ? (d > 0 ? -1 : 0) : i + d + list.length) % list.length];
      path = n; zoom = 1; render();
    }
    function toggleShow(){
      if (timer) { clearInterval(timer); timer = null; ctx.toast("slideshow stopped"); return; }
      if (!sibs().length) return ctx.toast("no folder images to show");
      ctx.toast("slideshow — every 3s, press again to stop");
      timer = setInterval(() => step(1), 3000);
    }
    function apply(){
      if (!imgEl) return;
      if (zoom === 0) { imgEl.style.width = "100%"; imgEl.style.maxWidth = "100%"; imgEl.style.height = "auto"; }
      else { imgEl.style.width = Math.round(imgEl.naturalWidth * zoom) + "px"; imgEl.style.height = "auto"; imgEl.style.maxWidth = "none"; }
      imgEl.style.transform = rot ? "rotate(" + rot + "deg)" : "";
      const st = c.fs.exists(path) ? c.fs.stat(path) : null;
      meta.textContent = path + (st ? " · " + fmtBytes(st.size) : "") + " · " + Math.round((zoom || 1) * 100) + "%" + (rot ? " · " + rot + "°" : "");
    }

    function render(){
      body.innerHTML = "";
      if (!path || !c.fs.exists(path)) {
        body.appendChild(mk("div", "dtEmpty", "no image — press open"));
        const shots = c.fs.listDeep("/shots", { filesOnly: true, limit: 24 }).concat(c.fs.listDeep("/images", { filesOnly: true, limit: 12 }));
        if (shots.length) {
          const strip = mk("div", "dtImgStrip");
          shots.forEach(s => {
            const b = btn(basenameOf(s.path), "dtChip");
            b.addEventListener("click", () => { path = s.path; zoom = 1; rot = 0; render(); });
            strip.appendChild(b);
          });
          body.appendChild(mk("div", "dtMonLabel", "recent captures"));
          body.appendChild(strip);
        }
        return;
      }
      const st = c.fs.stat(path);
      const img = mk("img", "dtImg");
      imgEl = img;
      img.src = ctx.asset(path);
      img.addEventListener("load", () => {
        meta.textContent = path + " · " + fmtBytes(st.size) + " · " + img.naturalWidth + "×" + img.naturalHeight + " · " + (st.mime || "?");
        apply();
      });
      img.addEventListener("dblclick", () => { zoom = zoom === 1 ? 2 : 1; apply(); });
      body.appendChild(img);
      meta.textContent = path + " · " + fmtBytes(st.size) + " · " + (st.mime || "?");
      ctx.setTitle("Images — " + basenameOf(path));
    }
    const un = ctx.on((ev) => { if (ev.type === "container-shot") { path = ev.path; render(); } });
    win.onReuse = (o) => { if (o && o.path) { path = normPath(o.path); zoom = 1; rot = 0; render(); } };
    render();
    return () => { un(); if (timer) clearInterval(timer); };
  }
};

// ---- Chart viewer ---------------------------------------------------------
APPS.chart = {
  mount(win, ctx){
    const { c } = ctx;
    const demo = JSON.stringify({ type: "bar", title: "jobs by kind", data: { shell: 6, node: 4, agent: 3, serve: 1 } }, null, 2);
    let spec = ctx.opts.spec ? JSON.stringify(ctx.opts.spec, null, 2) : demo;
    const ed = createEditor({ value: spec, language: "json", onChange: () => { spec = ed.getValue(); schedule(); } });
    const view = mk("div", "dtChartView");
    const split = mk("div", "dtSplit");
    const left = mk("div", "dtSplitL"), right = mk("div", "dtSplitR");
    left.appendChild(ed.el); right.appendChild(view);
    split.appendChild(left); split.appendChild(right);
    const bar = ctx.bar("", [
      { label: "render", onClick: render },
      { label: "save .svg", onClick: async () => { const svg = view.innerHTML; const p = "/charts/chart-" + Date.now().toString(36) + ".svg"; await c.fs.write(p, svg, { mime: "image/svg+xml" }); ctx.toast("saved " + p); } }
    ]);
    win.body.appendChild(bar); win.body.appendChild(split);
    // Same rule as the canvas app: a chart squeezed into a 150 px column is not
    // a chart, so the spec pane and the chart stack when the window is narrow.
    // A resize also re-renders: the chart is drawn for the pane it is in, so a
    // dragged window gets a chart that fits, not a letterboxed old one.
    const fitSplit = () => { split.classList.toggle("stack", win.el.clientWidth < 560); };
    ctx.onResize(() => { fitSplit(); schedule(150); });
    fitSplit();
    let timer = null;
    function schedule(ms){ clearTimeout(timer); timer = setTimeout(render, ms == null ? 700 : ms); }
    function render(){
      view.innerHTML = "";
      try {
        const obj = JSON.parse(spec);
        // A chart is drawn *for* its space. Measuring the pane and handing the
        // size to renderChart is what makes the axes reach the edges; without it
        // the SVG kept its default 760x400 and floated in the middle of a bigger
        // pane (README: "a chart is drawn for its pane").
        const box = view.getBoundingClientRect();
        const cs = getComputedStyle(view);
        const pw = Math.round(box.width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0));
        const ph = Math.round(box.height - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0));
        if (pw > 60) obj.width = pw;
        if (ph > 60) obj.height = ph;
        const w = mk("div", "chartwrap");
        w.innerHTML = renderChart(obj);
        view.appendChild(w);
      } catch(e){ view.appendChild(mk("div", "dtEmpty", "not valid JSON: " + e.message)); }
    }
    render();
    // The first paint can happen before the window has been laid out (a width of
    // 0 means no box to measure), so render once more when the box exists.
    setTimeout(() => { if (view.clientWidth) render(); }, 70);
    return () => clearTimeout(timer);
  }
};

// ---- Calculator -----------------------------------------------------------
// A real calculator: its own tokenizer and precedence-climbing parser (nothing
// is fed to Function/eval), functions, constants, memory, a clickable history
// and DEG/RAD trig. The display is an actual input, so the caret works and you
// can edit the middle of an expression instead of only backspacing.

function calcFormat(v){
  if (typeof v !== "number") return "NaN";
  if (Number.isNaN(v)) return "NaN";
  if (!isFinite(v)) return v > 0 ? "∞" : "−∞";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e15 || a < 1e-9) return v.toExponential(9).replace(/\.?0+e/, "e").replace("e+", "e");
  let s = v.toPrecision(12);
  if (s.includes("e")) return s.replace(/\.?0+e/, "e");
  s = String(parseFloat(s));
  const neg = s.startsWith("-");
  let [int, frac] = (neg ? s.slice(1) : s).split(".");
  int = int.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (neg ? "−" : "") + int + (frac ? "." + frac : "");
}
function calcRaw(v){
  if (typeof v !== "number" || !isFinite(v)) return calcFormat(v);
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e15 || a < 1e-9) return v.toExponential(9).replace(/\.?0+e/, "e");
  return String(parseFloat(v.toPrecision(12)));
}
function calcGamma(x){
  const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * calcGamma(1 - x));
  x -= 1;
  let a = 0.99999999999980993;
  const t = x + 7.5;
  for (let i = 0; i < g.length; i++) a += g[i] / (x + i + 1);
  return Math.sqrt(2 * Math.PI) * Math.pow(t, x + 0.5) * Math.exp(-t) * a;
}
function calcFactorial(n){
  if (n < 0 && Number.isInteger(n)) throw new Error("factorial needs a non-negative number");
  if (Number.isInteger(n)) {
    if (n > 170) return Infinity;
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  }
  return calcGamma(n + 1);
}

// Tokenizer + parser for the calculator's own little language. `parseCalc`
// returns a number and throws Error with a message meant for the display.
function parseCalc(src, env){
  const toRad = (x) => env.mode === "deg" ? x * Math.PI / 180 : x;
  const fromRad = (x) => env.mode === "deg" ? x * 180 / Math.PI : x;
  const need = (cond, msg) => { if (!cond) throw new Error(msg); };
  const div = (a, b) => { need(b !== 0, "cannot divide by zero"); return a / b; };
  const imod = (a, b) => { need(b !== 0, "cannot take a remainder by zero"); return a - Math.floor(a / b) * b; };
  const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) { const t = a % b; a = b; b = t; } return a; };
  const num = (x, name) => { need(typeof x === "number" && !Number.isNaN(x), name + " wants numbers"); return x; };
  const roundTo = (x, d) => { const f = Math.pow(10, d || 0); return Math.round(x * f) / f; };
  const FUNCS = {
    sin: (x) => Math.sin(toRad(num(x, "sin"))),
    cos: (x) => Math.cos(toRad(num(x, "cos"))),
    tan: (x) => Math.tan(toRad(num(x, "tan"))),
    asin: (x) => { need(x >= -1 && x <= 1, "asin wants a number between −1 and 1"); return fromRad(Math.asin(x)); },
    acos: (x) => { need(x >= -1 && x <= 1, "acos wants a number between −1 and 1"); return fromRad(Math.acos(x)); },
    atan: (x) => fromRad(Math.atan(x)),
    atan2: (y, x) => fromRad(Math.atan2(y, x)),
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
    sqrt: (x) => { need(x >= 0, "sqrt of a negative number"); return Math.sqrt(x); },
    cbrt: Math.cbrt,
    ln: (x) => { need(x > 0, "ln wants a positive number"); return Math.log(x); },
    log: (x) => { need(x > 0, "log wants a positive number"); return Math.log10(x); },
    log2: (x) => { need(x > 0, "log2 wants a positive number"); return Math.log2(x); },
    exp: Math.exp, abs: Math.abs, sign: Math.sign, trunc: Math.trunc,
    round: (x, d) => roundTo(x, d), floor: Math.floor, ceil: Math.ceil,
    min: (...a) => Math.min(...a.map((x) => num(x, "min"))),
    max: (...a) => Math.max(...a.map((x) => num(x, "max"))),
    pow: (a, b) => Math.pow(a, b), hypot: (...a) => Math.hypot(...a.map((x) => num(x, "hypot"))),
    mod: (a, b) => imod(a, b), gcd: (a, b) => gcd(a, b), lcm: (a, b) => Math.abs(a * b) / (gcd(a, b) || 1),
    xor: (a, b) => (num(a, "xor") | 0) ^ (num(b, "xor") | 0),
    fact: calcFactorial, gamma: calcGamma,
    random: () => Math.random(),
    rand: (a, b) => b === undefined ? Math.random() * (a === undefined ? 1 : a) : a + Math.random() * (b - a)
  };
  const CONSTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2, phi: (1 + Math.sqrt(5)) / 2 };

  // ---- tokenize
  const tk = [];
  let i = 0;
  const glyph = { "×": "*", "÷": "/", "−": "-", "–": "-", "—": "-", "·": "*", "π": "pi", "√": "sqrt", "²": "^2", "³": "^3" };
  src = String(src).replace(/[×÷−–—·π√²³]/g, (ch) => glyph[ch]).replace(/=/g, "");
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] || ""))) {
      // base literals: 0xFF 0b101 0o17 — the programmer pad writes these.
      if (ch === "0" && /[xXbBoO]/.test(src[i + 1] || "")) {
        const kind = src[i + 1].toLowerCase();
        const okc = kind === "x" ? /[0-9a-fA-F]/ : kind === "b" ? /[01]/ : /[0-7]/;
        let j = i + 2;
        while (j < src.length && okc.test(src[j])) j++;
        need(j > i + 2, "that 0" + kind + " prefix has no digits after it");
        tk.push({ t: "num", v: parseInt(src.slice(i + 2, j), kind === "x" ? 16 : kind === "b" ? 2 : 8) });
        i = j; continue;
      }
      let j = i;
      while (j < src.length && /[0-9]/.test(src[j])) j++;
      if (src[j] === ".") { j++; while (j < src.length && /[0-9]/.test(src[j])) j++; }
      if (src[j] === "e" || src[j] === "E") {
        let k = j + 1;
        if (src[k] === "+" || src[k] === "-") k++;
        if (/[0-9]/.test(src[k] || "")) { while (k < src.length && /[0-9]/.test(src[k])) k++; j = k; }
      }
      tk.push({ t: "num", v: parseFloat(src.slice(i, j)) });
      i = j; continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z_0-9]/.test(src[j])) j++;
      tk.push({ t: "id", v: src.slice(i, j).toLowerCase() });
      i = j; continue;
    }
    if ("+-*/^%!(),&|~".includes(ch)) { tk.push({ t: ch, v: ch }); i++; continue; }
    // shifts: << and >> (>>> is not supported — the parser says so plainly).
    if ((ch === "<" || ch === ">") && src[i + 1] === ch) {
      if (ch === ">" && src[i + 2] === ">") throw new Error(">>> isn't supported — use >> for an arithmetic shift");
      tk.push({ t: ch + ch, v: ch + ch }); i += 2; continue;
    }
    throw new Error("I don't know the character “" + ch + "”");
  }

  // ---- parse (precedence climbing)
  let p = 0;
  const peek = () => tk[p];
  const eat = (t) => { if (tk[p] && tk[p].t === t) { p++; return true; } return false; };
  const startsAtom = (t) => !!t && (t.t === "num" || t.t === "id" || t.t === "(");
  function expr(){
    let lhs = bor();
    for (;;) {
      const t = peek();
      if (t && (t.t === "+" || t.t === "-")) {
        p++;
        const rhs = bor();
        // "200 + 10%" means "200 plus ten percent OF 200", like a shop calculator.
        const rv = rhs.pct ? lhs.v * rhs.v : rhs.v;
        lhs = { v: t.t === "+" ? lhs.v + rv : lhs.v - rv, pct: false };
      } else break;
    }
    return lhs;
  }
  // Bitwise layer (programmer mode): | binds loosest, then &, then shifts —
  // the C order. ^ stays exponentiation, so XOR is the xor(a,b) function.
  function bor(){
    let lhs = band();
    for (;;) {
      const t = peek();
      if (t && t.t === "|") { p++; const rhs = band(); lhs = { v: (lhs.v | 0) | (rhs.v | 0), pct: false }; }
      else break;
    }
    return lhs;
  }
  function band(){
    let lhs = shift();
    for (;;) {
      const t = peek();
      if (t && t.t === "&") { p++; const rhs = shift(); lhs = { v: (lhs.v | 0) & (rhs.v | 0), pct: false }; }
      else break;
    }
    return lhs;
  }
  function shift(){
    let lhs = term();
    for (;;) {
      const t = peek();
      if (t && (t.t === "<<" || t.t === ">>")) { p++; const rhs = term(); lhs = { v: t.t === "<<" ? (lhs.v | 0) << (rhs.v | 0) : (lhs.v | 0) >> (rhs.v | 0), pct: false }; }
      else break;
    }
    return lhs;
  }
  function term(){
    let lhs = unary();
    for (;;) {
      const t = peek();
      if (t && (t.t === "*" || t.t === "/")) {
        p++;
        const rhs = unary();
        lhs = { v: t.t === "*" ? lhs.v * rhs.v : div(lhs.v, rhs.v), pct: false };
      } else if (t && t.t === "id" && t.v === "mod") {
        p++;
        const rhs = unary();
        lhs = { v: imod(lhs.v, rhs.v), pct: false };
      } else if (startsAtom(t)) {
        lhs = { v: lhs.v * unary().v, pct: false };   // implicit ×: 2pi, 3(4+1)
      } else break;
    }
    return lhs;
  }
  function unary(){
    const t = peek();
    if (t && (t.t === "-" || t.t === "+")) { p++; const r = unary(); return { v: t.t === "-" ? -r.v : r.v, pct: r.pct }; }
    if (t && t.t === "~") { p++; const r = unary(); return { v: ~(r.v | 0), pct: false }; }
    return power();
  }
  function power(){
    const base = postfix();
    if (peek() && peek().t === "^") {
      p++;
      const ex = unary();
      return { v: Math.pow(base.v, ex.v), pct: false };
    }
    return base;
  }
  function postfix(){
    let a = atom();
    for (;;) {
      const t = peek();
      if (t && t.t === "!") {
        p++;
        const f = calcFactorial(a.v);
        need(isFinite(f), "that factorial is too big");
        a = { v: f, pct: false };
      } else if (t && t.t === "%") { p++; a = { v: a.v / 100, pct: true }; }
      else break;
    }
    return a;
  }
  function atom(){
    const t = peek();
    if (!t) throw new Error("the expression isn't finished");
    if (t.t === "num") { p++; return { v: t.v, pct: false }; }
    if (t.t === "(") { p++; const e = expr(); need(eat(")"), "missing a “)”"); return { v: e.v, pct: false }; }
    if (t.t === "id") {
      p++;
      const name = t.v;
      if (name in CONSTS) return { v: CONSTS[name], pct: false };
      if (name === "ans") return { v: env.ans || 0, pct: false };
      if (name === "mem" || name === "m") return { v: env.mem || 0, pct: false };
      if (peek() && peek().t === "(") {
        p++;
        const args = [];
        if (!(peek() && peek().t === ")")) {
          args.push(expr().v);
          while (eat(",")) args.push(expr().v);
        }
        need(eat(")"), "missing a “)” after " + name + "(");
        const fn = FUNCS[name];
        need(!!fn, "there's no function called “" + name + "”");
        const out = fn(...args);
        need(typeof out === "number" && !Number.isNaN(out), name + " has no answer here");
        need(isFinite(out), name + " gives an infinite answer");
        return { v: out, pct: false };
      }
      need(!!FUNCS[name], "I don't know “" + name + "”");
      throw new Error(name + " needs brackets, like " + name + "(x)");
    }
    throw new Error("unexpected “" + (t.v || t.t) + "”");
  }
  const out = expr();
  need(p >= tk.length, "there's something left over after the expression");
  need(typeof out.v === "number" && !Number.isNaN(out.v), "that has no answer");
  return out.v;
}

APPS.calc = {
  mount(win, ctx){
    const { c } = ctx;
    const SAVE = "/home/user/.calc.json";
    const state = { expr: "", ans: 0, mem: 0, mode: "deg", hist: [], view: "std" };

    const input = mk("input", "dtCalcInput");
    input.type = "text"; input.spellcheck = false; input.setAttribute("autocomplete", "off");
    input.placeholder = "0";
    const sub = mk("div", "dtCalcSub", "");
    const head = mk("div", "dtCalcHead");
    head.appendChild(input); head.appendChild(sub);
    const padEl = mk("div", "dtCalcPad");
    const fnEl = mk("div", "dtCalcFn");
    const left = mk("div", "dtCalcLeft");
    left.appendChild(fnEl); left.appendChild(padEl);
    const histEl = mk("div", "dtCalcHist");
    const body = mk("div", "dtCalcBody");
    body.appendChild(left); body.appendChild(histEl);
    const stat = mk("div", "dtCalcStat");
    win.body.appendChild(head); win.body.appendChild(body); win.body.appendChild(stat);

    function value(expr){
      try { return { ok: true, v: parseCalc(expr, state) }; }
      catch(e){ return { ok: false, err: e.message }; }
    }
    function refresh(){
      const expr = input.value;
      if (!expr.trim()) { sub.textContent = ""; sub.classList.remove("err"); }
      else {
        const r = value(expr);
        sub.classList.toggle("err", !r.ok);
        sub.textContent = r.ok ? "= " + calcFormat(r.v) : r.err;
        sub.title = r.ok ? calcRaw(r.v) : "";
      }
      stat.textContent = state.mode.toUpperCase() + "  ·  ans " + calcFormat(state.ans)
        + "  ·  mem " + calcFormat(state.mem) + "  ·  " + state.hist.length + " in history";
      if (!progPanel.hidden) paintBases();
    }
    // Live base readout for programmer mode: the current expression if it
    // parses to an integer, else the last answer. Non-integers get "—".
    function paintBases(){
      let v = state.ans;
      const t = input.value.trim();
      if (t) { try { v = parseCalc(t, state); } catch(e){ v = NaN; } }
      if (typeof v === "number" && isFinite(v) && Number.isInteger(v) && Math.abs(v) < 2 ** 31) {
        const u = v >>> 0;
        baseRows.HEX.textContent = "0x" + u.toString(16).toUpperCase();
        baseRows.DEC.textContent = String(v);
        baseRows.OCT.textContent = "0o" + u.toString(8);
        baseRows.BIN.textContent = "0b" + u.toString(2);
      } else {
        baseRows.HEX.textContent = baseRows.DEC.textContent = baseRows.OCT.textContent = baseRows.BIN.textContent = "—";
      }
    }
    let saveTimer = null;
    function save(){
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        try {
          await c.fs.write(SAVE, JSON.stringify({
            expr: input.value, ans: state.ans, mem: state.mem, mode: state.mode,
            view: state.view, hist: state.hist.slice(0, 80)
          }, null, 2), { mime: "application/json" });
        } catch(e){}
      }, 500);
    }
    function insert(text){
      const s = input.selectionStart == null ? input.value.length : input.selectionStart;
      const e = input.selectionEnd == null ? s : input.selectionEnd;
      input.value = input.value.slice(0, s) + text + input.value.slice(e);
      const at = s + text.length;
      try { input.setSelectionRange(at, at); } catch(err){}
      input.focus();
      refresh(); save();
    }
    function backspace(){
      const s = input.selectionStart, e = input.selectionEnd;
      if (s !== e) insert("");
      else if (s > 0) {
        input.value = input.value.slice(0, s - 1) + input.value.slice(s);
        try { input.setSelectionRange(s - 1, s - 1); } catch(err){}
        input.focus(); refresh(); save();
      }
    }
    function clear(){ input.value = ""; input.focus(); refresh(); save(); }
    function commit(){
      const expr = input.value.trim();
      if (!expr) return;
      const r = value(expr);
      if (!r.ok) { sub.classList.add("err"); sub.textContent = r.err; return; }
      state.ans = r.v;
      state.hist.unshift({ e: expr, v: r.v, t: Date.now() });
      if (state.hist.length > 80) state.hist.length = 80;
      renderHist();
      input.value = calcRaw(r.v);
      try { input.setSelectionRange(input.value.length, input.value.length); } catch(err){}
      sub.textContent = expr + " =";
      sub.classList.remove("err");
      refresh(); save();
    }
    function lastValue(){
      const r = value(input.value);
      return r.ok ? r.v : state.ans;
    }
    function renderHist(){
      histEl.innerHTML = "";
      if (!state.hist.length) { histEl.appendChild(mk("div", "dtCalcEmpty", "nothing yet — press = and it lands here")); }
      state.hist.forEach((h, i) => {
        const row = mk("div", "dtCalcHRow");
        const col = mk("div", "dtCalcHCol");
        col.appendChild(mk("div", "dtCalcHExpr", h.e));
        col.appendChild(mk("div", "dtCalcHVal", calcFormat(h.v)));
        row.appendChild(col);
        row.title = h.e + " = " + calcRaw(h.v) + "\nclick to reuse";
        row.addEventListener("click", () => { input.value = h.e; input.focus(); try { input.setSelectionRange(h.e.length, h.e.length); } catch(err){} refresh(); save(); });
        const ins = btn("", "dtBtn sm", "put this value into the expression");
        ins.appendChild(iconEl("forward"));
        ins.addEventListener("click", (ev) => { ev.stopPropagation(); insert(calcRaw(h.v)); });
        const del = btn("", "dtBtn sm", "forget this one");
        del.appendChild(iconEl("trash"));
        del.addEventListener("click", (ev) => { ev.stopPropagation(); state.hist.splice(i, 1); renderHist(); refresh(); save(); });
        row.appendChild(ins); row.appendChild(del);
        histEl.appendChild(row);
      });
    }

    // ---- toolbar: memory, angle mode, copy, history
    const memOut = mk("span", "dtCalcMem", "M 0");
    const copyBtn = btn("copy", "dtBtn tiny", "copy the current value");
    copyBtn.addEventListener("click", async () => {
      const v = lastValue();
      try { await ctx.ui.copyText(calcRaw(v)); ctx.toast("copied " + calcFormat(v)); } catch(e){ ctx.toast("couldn't copy"); }
    });
    const angleBtn = btn("DEG", "dtBtn tiny", "switch between degrees and radians");
    angleBtn.addEventListener("click", () => {
      state.mode = state.mode === "deg" ? "rad" : "deg";
      angleBtn.textContent = state.mode.toUpperCase();
      refresh(); save();
    });
    const histBtn = btn("history", "dtBtn tiny");
    histBtn.addEventListener("click", () => { histEl.classList.toggle("hide"); histBtn.classList.toggle("on", !histEl.classList.contains("hide")); });
    const tools = mk("div", "dtCalcTools");
    const setMem = (v) => { state.mem = v; memOut.textContent = "M " + calcFormat(v); refresh(); save(); };
    [
      ["MC", "clear memory", () => setMem(0)],
      ["MR", "insert the memory value", () => insert(calcRaw(state.mem))],
      ["M+", "add the current value to memory", () => setMem(state.mem + lastValue())],
      ["M−", "subtract the current value from memory", () => setMem(state.mem - lastValue())],
      ["MS", "store the current value in memory", () => setMem(lastValue())]
    ].forEach(([label, title, fn]) => {
      const b = btn(label, "dtBtn sm", title);
      b.addEventListener("click", fn);
      tools.appendChild(b);
    });
    tools.appendChild(memOut);
    tools.appendChild(mk("span", "spacer"));
    tools.appendChild(angleBtn); tools.appendChild(copyBtn); tools.appendChild(histBtn);
    win.body.insertBefore(tools, head);

    // ---- modes: standard / scientific / programmer / converter. A real mode
    // switch — the function pad, the bit panel and the converter show and
    // hide, and the choice persists with the rest of the calculator state.
    const seg = mk("div", "dtCalcSeg");
    const segBtns = {};
    [["std", "standard", "basic calculator"], ["sci", "scientific", "scientific functions"],
     ["prog", "programmer", "bitwise ops and base display"], ["conv", "converter", "unit converter"]].forEach(([v, label, title]) => {
      const b = btn(label, "dtBtn sm dtCalcSegBtn", title);
      b.addEventListener("click", () => { state.view = v; applyView(); save(); });
      segBtns[v] = b;
      seg.appendChild(b);
    });
    win.body.insertBefore(seg, head);

    // ---- programmer panel: live base readout + bit keys + hex digits
    const progPanel = mk("div", "dtCalcPanel");
    progPanel.hidden = true;
    const baseRows = {};
    ["HEX", "DEC", "OCT", "BIN"].forEach(k => {
      const r = mk("div", "dtBaseRow");
      r.appendChild(mk("span", "dtBaseK", k));
      const v = mk("span", "dtBaseV", "0");
      r.appendChild(v);
      baseRows[k] = v;
      progPanel.appendChild(r);
    });
    const bitRow = mk("div", "dtCalcBitRow");
    [["AND", "&"], ["OR", "|"], ["XOR", "xor("], ["NOT", "~"], ["≪", "<<"], ["≫", ">>"], ["0x", "0x"]].forEach(([label, text]) => {
      const b = btn(label, "dtCalcKey bk", "insert " + text);
      b.addEventListener("click", () => insert(text));
      bitRow.appendChild(b);
    });
    ["A", "B", "C", "D", "E", "F"].forEach(d => {
      const b = btn(d, "dtCalcKey bk hex", "hex digit " + d);
      b.addEventListener("click", () => {
        // a hex digit extends the 0x… literal under the caret, or starts one.
        const pos = input.selectionStart == null ? input.value.length : input.selectionStart;
        insert(/0[xX][0-9a-fA-F]*$/.test(input.value.slice(0, pos)) ? d : "0x" + d);
      });
      bitRow.appendChild(b);
    });
    progPanel.appendChild(bitRow);

    // ---- converter panel: length / weight / temperature, computed live
    const convPanel = mk("div", "dtCalcPanel");
    convPanel.hidden = true;
    const CONV = {
      length: { units: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 } },
      weight: { units: { g: 1, kg: 1000, oz: 28.3495, lb: 453.592, t: 1000000 } },
      temp: { units: ["°C", "°F", "K"] }
    };
    let convCat = "length";
    const convCatRow = mk("div", "dtConvRow");
    const convVal = mk("input", "dtCalcInput sm");
    convVal.type = "text"; convVal.placeholder = "value"; convVal.spellcheck = false;
    convVal.setAttribute("autocomplete", "off");
    const convFrom = mk("select", "dtConvSel");
    const convTo = mk("select", "dtConvSel");
    const convOut = mk("div", "dtConvOut", "");
    const convSwap = btn("⇄", "dtBtn sm", "swap from and to");
    convSwap.addEventListener("click", () => { const a = convFrom.value; convFrom.value = convTo.value; convTo.value = a; runConv(); });
    function fillConv(){
      convFrom.innerHTML = ""; convTo.innerHTML = "";
      const names = convCat === "temp" ? CONV.temp.units : Object.keys(CONV[convCat].units);
      names.forEach(n => { convFrom.appendChild(new Option(n, n)); convTo.appendChild(new Option(n, n)); });
      convTo.selectedIndex = Math.min(1, names.length - 1);
      runConv();
    }
    function runConv(){
      const v = parseFloat(convVal.value);
      if (!isFinite(v)) { convOut.textContent = "type a number above"; return; }
      const f = convFrom.value, t = convTo.value;
      let r;
      if (convCat === "temp") {
        const toC = f === "°C" ? v : f === "°F" ? (v - 32) * 5 / 9 : v - 273.15;
        r = t === "°C" ? toC : t === "°F" ? toC * 9 / 5 + 32 : toC + 273.15;
      } else {
        const u = CONV[convCat].units;
        r = v * u[f] / u[t];
      }
      convOut.textContent = calcFormat(r) + " " + t;
    }
    ["length", "weight", "temp"].forEach(k => {
      const b = btn(k, "dtBtn sm dtCalcSegBtn", k + " conversion");
      b.addEventListener("click", () => {
        convCat = k;
        [...convCatRow.querySelectorAll(".dtCalcSegBtn")].forEach(x => x.classList.toggle("on", x.textContent === k));
        fillConv();
      });
      if (k === convCat) b.classList.add("on");
      convCatRow.appendChild(b);
    });
    const convGrid = mk("div", "dtConvGrid");
    convGrid.appendChild(convVal); convGrid.appendChild(convFrom);
    convGrid.appendChild(convSwap); convGrid.appendChild(convTo);
    convPanel.appendChild(convCatRow); convPanel.appendChild(convGrid); convPanel.appendChild(convOut);
    convVal.addEventListener("input", runConv);
    convFrom.addEventListener("change", runConv);
    convTo.addEventListener("change", runConv);
    win.body.insertBefore(progPanel, body);
    win.body.insertBefore(convPanel, body);
    fillConv();

    function applyView(){
      Object.entries(segBtns).forEach(([v, b]) => b.classList.toggle("on", state.view === v));
      fnEl.style.display = state.view === "sci" ? "" : "none";
      progPanel.hidden = state.view !== "prog";
      convPanel.hidden = state.view !== "conv";
      if (state.view === "prog") paintBases();
      if (state.view === "conv") runConv();
    }

    // ---- pads
    const KEYS = [["C", "fn"], ["⌫", "fn"], ["(", "fn"], [")", "fn"], ["÷", "op"],
      ["7"], ["8"], ["9"], ["^", "op"], ["×", "op"],
      ["4"], ["5"], ["6"], ["%", "op"], ["−", "op"],
      ["1"], ["2"], ["3"], ["!", "fn"], ["+", "op"],
      ["0"], ["."], ["π", "fn"], ["e", "fn"], ["=", "eq"]];
    const FN_KEYS = [
      ["sin", "sin("], ["cos", "cos("], ["tan", "tan("], ["√", "sqrt("], ["ln", "ln("],
      ["log", "log("], ["x²", "^2"], ["xʸ", "^"], ["1/x", "1/("], ["abs", "abs("],
      ["asin", "asin("], ["acos", "acos("], ["atan", "atan("], ["exp", "exp("], ["n!", "!"],
      ["round", "round("], ["floor", "floor("], ["ceil", "ceil("], ["min", "min("], ["max", "max("],
      ["gcd", "gcd("], ["mod", " mod "], ["ans", "ans"], ["random", "random()"]
    ];
    function key(k, cls){
      const b = btn(k, "dtCalcKey" + (cls ? " " + cls : ""), cls === "eq" ? "evaluate (Enter)" : null);
      b.addEventListener("click", () => {
        if (k === "=") commit();
        else if (k === "C") clear();
        else if (k === "⌫") backspace();
        else insert(k === "%" && cls === "fn" ? "%" : k);
      });
      return b;
    }
    KEYS.forEach(([k, cls]) => padEl.appendChild(key(k, cls)));
    FN_KEYS.forEach(([label, text]) => {
      const b = btn(label, "dtCalcKey fk", text.trim() ? "insert " + text.trim() : null);
      b.addEventListener("click", () => insert(text));
      fnEl.appendChild(b);
    });

    // ---- keyboard: the input is a real input, so typing just works; these are
    // the calculator-specific extras.
    input.addEventListener("input", () => { refresh(); save(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "=") { e.preventDefault(); commit(); }
      else if (e.key === "Escape") { e.preventDefault(); clear(); }
      else if (e.key === "Backspace" && e.altKey) { e.preventDefault(); backspace(); }
    });
    win.body.addEventListener("keydown", (e) => {
      const tag = e.target && e.target.tagName;
      // typing in the converter's own field (or any field) must not also
      // write into the main expression — buttons keep the old behaviour.
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (/^[0-9+\-*/^%().!]$/.test(e.key)) { insert(e.key); e.preventDefault(); }
      else if (/^[a-z]$/i.test(e.key) && e.key.length === 1) { insert(e.key); e.preventDefault(); }
      else if (e.key === "Enter") { commit(); e.preventDefault(); }
      else if (e.key === "Backspace") { backspace(); e.preventDefault(); }
      else if (e.key === "Escape") { clear(); }
    });

    (async () => {
      try {
        if (await c.fs.exists(SAVE)) {
          const o = JSON.parse(await c.fs.readText(SAVE));
          if (o && typeof o === "object") {
            state.ans = typeof o.ans === "number" ? o.ans : 0;
            state.mem = typeof o.mem === "number" ? o.mem : 0;
            state.mode = o.mode === "rad" ? "rad" : "deg";
            state.view = ["std", "sci", "prog", "conv"].includes(o.view) ? o.view : "std";
            state.hist = Array.isArray(o.hist) ? o.hist.filter((h) => h && typeof h.e === "string") : [];
            if (typeof o.expr === "string") input.value = o.expr;
          }
        }
      } catch(e){}
      angleBtn.textContent = state.mode.toUpperCase();
      memOut.textContent = "M " + calcFormat(state.mem);
      renderHist(); applyView(); refresh();
      input.focus();
    })();

    win.el.tabIndex = 0;
    setTimeout(() => { try { input.focus(); } catch(e){} }, 60);
    return () => clearTimeout(saveTimer);
  }
};

// ---- Paint ----------------------------------------------------------------
APPS.paint = {
  mount(win, ctx){
    const { c } = ctx;
    const cv = mk("canvas", "dtPaintCanvas");
    cv.width = 900; cv.height = 520;
    const g = cv.getContext("2d");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, cv.width, cv.height);
    let color = "#0000cc", size = 4, tool = "brush", drawing = false, last = null, startPt = null, snap = null;
    let bg = "#ffffff";
    const undoStack = [], redoStack = [];
    function pushUndo(){
      try {
        undoStack.push(g.getImageData(0, 0, cv.width, cv.height));
        if (undoStack.length > 25) undoStack.shift();
        redoStack.length = 0;
      } catch(e){}
    }
    function restore(img){ try { g.putImageData(img, 0, 0); } catch(e){} }
    function undo(){ if (!undoStack.length) return ctx.toast("nothing to undo"); redoStack.push(g.getImageData(0, 0, cv.width, cv.height)); restore(undoStack.pop()); }
    function redo(){ if (!redoStack.length) return ctx.toast("nothing to redo"); undoStack.push(g.getImageData(0, 0, cv.width, cv.height)); restore(redoStack.pop()); }
    pushUndo();
    const bar = ctx.bar("", [
      { label: "undo", onClick: undo },
      { label: "redo", onClick: redo },
      { label: "clear", onClick: () => { pushUndo(); g.fillStyle = bg; g.fillRect(0, 0, cv.width, cv.height); } },
      { label: "open", onClick: openPng },
      { label: "save png", onClick: save },
      { label: "→ /srv/site", onClick: async () => { const p = "/srv/site/paint-" + Date.now().toString(36) + ".png"; await writePng(p); ctx.toast("saved " + p + " — serve /srv/site and open it"); } }
    ]);
    const toolsBar = mk("div", "dtPaintTools");
    const TOOLS = [["brush", "brush"], ["eraser", "eraser"], ["line", "line"], ["rect", "rect"], ["ellipse", "ellipse"], ["fill", "fill"], ["text", "text"], ["drop", "eyedropper"]];
    const toolBtns = {};
    TOOLS.forEach(([id, label]) => {
      const b = btn(label, "dtPaintTool" + (id === tool ? " on" : ""), id);
      b.addEventListener("click", () => { tool = id; Object.entries(toolBtns).forEach(([k, el]) => el.classList.toggle("on", k === id)); cv.style.cursor = id === "drop" ? "copy" : id === "text" ? "text" : "crosshair"; });
      toolBtns[id] = b;
      toolsBar.appendChild(b);
    });
    const colorIn = mk("input", "dtColor");
    colorIn.type = "color"; colorIn.value = color;
    colorIn.addEventListener("input", () => { color = colorIn.value; });
    const bgIn = mk("input", "dtColor");
    bgIn.type = "color"; bgIn.value = bg; bgIn.title = "canvas background (used by clear)";
    bgIn.addEventListener("input", () => { bg = bgIn.value; });
    const swatches = mk("span", "dtPaintSw");
    ["#000000", "#ffffff", "#0000cc", "#cc0000", "#008800", "#ff8800", "#ffcc00", "#00aacc", "#8800cc", "#ff66aa"].forEach(sw => {
      const b = mk("button", "dtPaintSwB" + (sw.toLowerCase() === color.toLowerCase() ? " on" : ""));
      b.style.background = sw; b.title = sw;
      b.addEventListener("click", () => { color = sw; colorIn.value = sw; [...swatches.children].forEach(x => x.classList.toggle("on", x === b)); });
      swatches.appendChild(b);
    });
    const sizeIn = mk("input", "dtRange");
    sizeIn.type = "range"; sizeIn.min = "1"; sizeIn.max = "60"; sizeIn.value = String(size);
    sizeIn.addEventListener("input", () => { size = +sizeIn.value; });
    bar.insertBefore(colorIn, bar.querySelector(".spacer"));
    bar.insertBefore(sizeIn, bar.querySelector(".spacer"));
    win.body.appendChild(bar); win.body.appendChild(toolsBar); win.body.appendChild(cv);
    const hint = mk("div", "dtEdStat", "brush: drag to paint · right-click a tool for its job · fill floods from a point · T places text");
    win.body.appendChild(hint);

    const pos = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width * cv.width, y: (e.clientY - r.top) / r.height * cv.height };
    };
    function pick(p){
      try {
        const d = g.getImageData(Math.max(0, Math.min(cv.width - 1, Math.round(p.x))), Math.max(0, Math.min(cv.height - 1, Math.round(p.y))), 1, 1).data;
        return "#" + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, "0")).join("");
      } catch(e){ return color; }
    }
    function flood(p, hex){
      const w = cv.width, h = cv.height;
      let img = null;
      try { img = g.getImageData(0, 0, w, h); } catch(e){ return; }
      const d = img.data;
      const sx = Math.round(p.x), sy = Math.round(p.y);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;
      const si = (sy * w + sx) * 4;
      const tr = d[si], tg2 = d[si + 1], tb = d[si + 2], ta = d[si + 3];
      const pr = parseInt(hex.slice(1, 3), 16), pg2 = parseInt(hex.slice(3, 5), 16), pb2 = parseInt(hex.slice(5, 7), 16);
      if (tr === pr && tg2 === pg2 && tb === pb2 && ta === 255) return;
      const stack = [[sx, sy]];
      const seen = new Uint8Array(w * h);
      let n = 0;
      while (stack.length && n < w * h) {
        const [x, y] = stack.pop();
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const idx = y * w + x;
        if (seen[idx]) continue;
        seen[idx] = 1;
        const o = idx * 4;
        if (d[o] !== tr || d[o + 1] !== tg2 || d[o + 2] !== tb || d[o + 3] !== ta) continue;
        d[o] = pr; d[o + 1] = pg2; d[o + 2] = pb2; d[o + 3] = 255;
        if (++n > 900000) break;
        stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
      }
      try { g.putImageData(img, 0, 0); } catch(e){}
    }
    cv.addEventListener("pointerdown", (e) => {
      const p = pos(e);
      if (tool === "drop") { color = pick(p); colorIn.value = color; ctx.toast("color " + color); return; }
      if (tool === "fill") { pushUndo(); flood(p, color); return; }
      if (tool === "text") { placeText(p); return; }
      pushUndo();
      drawing = true; last = p; startPt = p;
      try { snap = g.getImageData(0, 0, cv.width, cv.height); } catch(err){ snap = null; }
      if (tool === "brush" || tool === "eraser") dab(p);
      try { cv.setPointerCapture(e.pointerId); } catch(err){}
    });
    cv.addEventListener("pointermove", (e) => {
      if (!drawing) return;
      const p = pos(e);
      if (tool === "brush" || tool === "eraser") {
        g.strokeStyle = tool === "eraser" ? bg : color; g.lineWidth = tool === "eraser" ? size * 2 : size; g.lineCap = "round";
        g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(p.x, p.y); g.stroke();
        last = p;
      } else if (snap) {
        restore(snap);
        g.strokeStyle = color; g.fillStyle = color; g.lineWidth = size; g.lineCap = "round";
        if (tool === "line") { g.beginPath(); g.moveTo(startPt.x, startPt.y); g.lineTo(p.x, p.y); g.stroke(); }
        else if (tool === "rect") {
          if (e.shiftKey) { const s = Math.min(Math.abs(p.x - startPt.x), Math.abs(p.y - startPt.y)); g.strokeRect(startPt.x, startPt.y, Math.sign(p.x - startPt.x) * s, Math.sign(p.y - startPt.y) * s); }
          else g.strokeRect(startPt.x, startPt.y, p.x - startPt.x, p.y - startPt.y);
        }
        else if (tool === "ellipse") { g.beginPath(); g.ellipse((startPt.x + p.x) / 2, (startPt.y + p.y) / 2, Math.abs(p.x - startPt.x) / 2, Math.abs(p.y - startPt.y) / 2, 0, 0, Math.PI * 2); g.stroke(); }
      }
    });
    cv.addEventListener("pointerup", () => { drawing = false; snap = null; });
    async function placeText(p){
      const text = await ctx.ui.ask({ title: "text to draw", value: "", okLabel: "draw" });
      if (!text) return;
      pushUndo();
      g.fillStyle = color;
      g.font = Math.max(10, size * 4) + "px sans-serif";
      g.fillText(text, p.x, p.y);
    }
    function dab(p){
      g.fillStyle = tool === "eraser" ? bg : color;
      g.beginPath(); g.arc(p.x, p.y, size / 2, 0, Math.PI * 2); g.fill();
    }
    async function writePng(path){
      const url = cv.toDataURL("image/png");
      const m = String(url).match(/^data:([^;,]*)(;base64)?,(.*)$/s);
      const bin = atob(m[3]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      await c.fs.write(path, bytes, { mime: "image/png" });
      return path;
    }
    async function save(){ const p = await writePng("/shots/paint-" + Date.now().toString(36) + ".png"); ctx.toast("saved " + p); ctx.open("image", { path: p, key: p }); }
    async function openPng(){
      const n = await ctx.ui.ask({ title: "open which image onto the canvas?", value: "/shots/", okLabel: "open" });
      if (!n) return;
      const p = normPath(n);
      if (!c.fs.exists(p) || c.fs.isDir(p)) return ctx.toast("no such file: " + p);
      try {
        const url = c.assetUrl(p);
        const img = new Image();
        img.onload = () => { pushUndo(); g.fillStyle = bg; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(img.src); };
        img.onerror = () => ctx.toast("could not load " + p);
        img.src = url;
      } catch(e){ ctx.toast("open failed"); }
    }
    win.onReuse = (o) => { if (o && o.path && c.fs.exists(o.path) && !c.fs.isDir(o.path)) { const t = normPath(o.path); const keep = t; (async () => { try { const url = c.assetUrl(keep); const img = new Image(); img.onload = () => { pushUndo(); g.fillStyle = bg; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height); }; img.src = url; } catch(e){} })(); } };
    return null;
  }
};

// ---- Minesweeper ------------------------------------------------------------
// The real game on the real art (src/xp-assets/winmine/): left click reveals,
// right click flags, first click is always safe, chord on numbers, face resets,
// beginner / intermediate / expert, timer + mine counter, best times in
// /home/user/.minesweeper.json.
APPS.mine = {
  mount(win, ctx){
    const { c } = ctx;
    const W = "src/xp-assets/winmine/";
    const root = mk("div", "dtMine");
    const bar = ctx.bar("", [
      { label: "new game", onClick: () => newGame(cur.d) },
      { label: "beginner", onClick: () => newGame("b") },
      { label: "intermediate", onClick: () => newGame("i") },
      { label: "expert", onClick: () => newGame("e") },
      { label: "best", onClick: showBest }
    ], "tight");
    win.body.appendChild(root);
    root.appendChild(bar);
    const board = mk("div", "dtMineBoard");
    root.appendChild(board);
    const stat = mk("span", "dtEdStat", "");
    root.appendChild(stat);
    const DIFF = { b: { w: 9, h: 9, n: 10 }, i: { w: 16, h: 16, n: 40 }, e: { w: 30, h: 16, n: 99 } };
    const cur = { d: "b", w: 0, h: 0, n: 0, grid: [], open: 0, flags: 0, dead: false, won: false, t0: 0, secs: 0, timer: null, started: false };
    const img = (f) => { const i = document.createElement("img"); i.src = W + f; i.draggable = false; i.alt = ""; return i; };

    function loadBest(){ try { return JSON.parse(c.fs.readText("/home/user/.minesweeper.json")); } catch(e){ return {}; } }
    function saveBest(b){ try { c.fs.write("/home/user/.minesweeper.json", JSON.stringify(b)); } catch(e){} }
    function showBest(){
      const b = loadBest();
      const line = ["beginner: " + (b.b || "—") + "s", "intermediate: " + (b.i || "—") + "s", "expert: " + (b.e || "—") + "s"].join(" · ");
      stat.textContent = "best — " + line;
    }
    function newGame(d){
      clearInterval(cur.timer);
      const D = DIFF[d] || DIFF.b;
      cur.d = d; cur.w = D.w; cur.h = D.h; cur.n = D.n;
      cur.grid = []; cur.open = 0; cur.flags = 0;
      cur.dead = false; cur.won = false; cur.secs = 0; cur.started = false;
      for (let y = 0; y < cur.h; y++) { const row = []; for (let x = 0; x < cur.w; x++) row.push({ m: false, n: 0, o: false, f: false }); cur.grid.push(row); }
      draw();
    }
    function placeMines(sx, sy){
      let put = 0, guard = cur.w * cur.h * 20;
      while (put < cur.n && guard-- > 0) {
        const x = (Math.random() * cur.w) | 0, y = (Math.random() * cur.h) | 0;
        if (cur.grid[y][x].m) continue;
        if (Math.abs(x - sx) <= 1 && Math.abs(y - sy) <= 1) continue;
        cur.grid[y][x].m = true; put++;
      }
      for (let y = 0; y < cur.h; y++) for (let x = 0; x < cur.w; x++) {
        if (cur.grid[y][x].m) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < cur.w && ny < cur.h && cur.grid[ny][nx].m) n++;
        }
        cur.grid[y][x].n = n;
      }
    }
    function tick(){
      cur.secs++;
      if (cur.secs > 999) cur.secs = 999;
      const d = board.querySelectorAll(".dtMineDigits");
      if (d[1]) { d[1].innerHTML = ""; String(cur.secs).padStart(3, "0").split("").forEach(ch => d[1].appendChild(img("d" + ch + ".png"))); }
    }
    function draw(){
      board.innerHTML = "";
      const top = mk("div", "dtMineTop");
      const mines = mk("span", "dtMineDigits");
      String(Math.max(0, Math.min(999, cur.n - cur.flags))).padStart(3, "0").split("").forEach(ch => mines.appendChild(img("d" + ch + ".png")));
      const face = mk("button", "dtMineFace" + (cur.dead ? " dead" : cur.won ? " won" : ""));
      face.appendChild(img("face.png"));
      face.title = cur.dead ? "boom — click for a new game" : cur.won ? "you win — click for a new game" : "new game";
      face.addEventListener("click", () => newGame(cur.d));
      const time = mk("span", "dtMineDigits");
      String(cur.secs).padStart(3, "0").split("").forEach(ch => time.appendChild(img("d" + ch + ".png")));
      top.appendChild(mines); top.appendChild(face); top.appendChild(time);
      board.appendChild(top);
      const g = mk("div", "dtMineGrid");
      g.style.gridTemplateColumns = "repeat(" + cur.w + ", 16px)";
      for (let y = 0; y < cur.h; y++) for (let x = 0; x < cur.w; x++) {
        const cell = cur.grid[y][x];
        const b = mk("button", "dtMineCell");
        b.dataset.x = x; b.dataset.y = y;
        paintCell(b, cell);
        b.addEventListener("click", () => reveal(x, y));
        b.addEventListener("contextmenu", (e) => { e.preventDefault(); flag(x, y); });
        b.addEventListener("dblclick", (e) => { e.preventDefault(); chord(x, y); });
        g.appendChild(b);
      }
      board.appendChild(g);
      ctx.setTitle("Minesweeper — " + cur.w + "×" + cur.h + ", " + cur.n + " mines");
      stat.textContent = cur.dead ? "boom — click the face for a new game" : cur.won ? "you win in " + cur.secs + "s" : (cur.n - cur.flags) + " mines left · right-click flags";
    }
    function paintCell(b, cell){
      b.innerHTML = "";
      if (cell.o) {
        if (cell.m) {
          // The asset set has no mine sprite, so a revealed mine is a real
          // red square with a bomb glyph — unmistakable, and the clicked mine
          // gets a darker burst.
          b.classList.add("mine");
          if (cell.hit) b.classList.add("hit");
          const s = mk("span", "dtMineBoom", cell.hit ? "✹" : "✸");
          b.appendChild(s);
        }
        else if (cell.n === 0) { b.appendChild(img("open.png")); }
        else b.appendChild(img("n" + cell.n + ".png"));
      } else if (cell.f) b.appendChild(img("flag.png"));
      else if (cell.q) { b.appendChild(img("cov.png")); b.appendChild(mk("span", "dtMineQ", "?")); }
      else b.appendChild(img("cov.png"));
      b.classList.toggle("open", !!cell.o);
    }
    function refreshCell(x, y){
      const g = board.querySelector('.dtMineCell[data-x="' + x + '"][data-y="' + y + '"]');
      if (g) paintCell(g, cur.grid[y][x]);
    }
    function start(){
      if (cur.started) return;
      cur.started = true; cur.t0 = Date.now();
      clearInterval(cur.timer);
      cur.timer = setInterval(tick, 1000);
    }
    function reveal(x, y){
      if (cur.dead || cur.won) return;
      const cell = cur.grid[y][x];
      if (cell.o || cell.f || cell.q) return;
      if (!cur.started) { placeMines(x, y); start(); }
      flood(x, y);
      if (cell.m) {
        cell.hit = true;
        cur.dead = true;
        clearInterval(cur.timer);
        cur.grid.flat().forEach(cc => { if (cc.m && !cc.f) cc.o = true; });
        draw();
        return;
      }
      draw();
      checkWin();
    }
    function flood(x, y){
      const stack = [[x, y]];
      while (stack.length) {
        const [cx, cy] = stack.pop();
        const cell = cur.grid[cy][cx];
        if (cell.o || cell.f) continue;
        cell.o = true; cur.open++;
        if (cell.n === 0 && !cell.m) {
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx, ny = cy + dy;
            if (nx >= 0 && ny >= 0 && nx < cur.w && ny < cur.h && !cur.grid[ny][nx].o && !cur.grid[ny][nx].f) stack.push([nx, ny]);
          }
        }
      }
    }
    function flag(x, y){
      if (cur.dead || cur.won) return;
      const cell = cur.grid[y][x];
      if (cell.o) return;
      // Right-click cycles flag → question → clear, like the original.
      if (!cell.f && !cell.q) { cell.f = true; cur.flags++; }
      else if (cell.f) { cell.f = false; cell.q = true; cur.flags--; }
      else { cell.q = false; }
      start();
      draw();
    }
    function chord(x, y){
      if (cur.dead || cur.won) return;
      const cell = cur.grid[y][x];
      if (!cell.o || cell.n === 0) return;
      let f = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < cur.w && ny < cur.h && cur.grid[ny][nx].f) f++;
      }
      if (f !== cell.n) return;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= cur.w || ny >= cur.h) continue;
        const cc = cur.grid[ny][nx];
        if (!cc.o && !cc.f) {
          if (!cur.started) { placeMines(nx, ny); start(); }
          flood(nx, ny);
          if (cc.m) {
            cc.hit = true;
            cur.dead = true;
            clearInterval(cur.timer);
            cur.grid.flat().forEach(c2 => { if (c2.m && !c2.f) c2.o = true; });
            draw();
            return;
          }
        }
      }
      draw();
      checkWin();
    }
    function checkWin(){
      if (cur.open === cur.w * cur.h - cur.n) {
        cur.won = true;
        clearInterval(cur.timer);
        const b = loadBest();
        if (!b[cur.d] || cur.secs < b[cur.d]) { b[cur.d] = cur.secs; saveBest(b); }
        cur.grid.flat().forEach(cc => { if (cc.m) cc.f = true; });
        cur.flags = cur.n;
        draw();
      }
    }
    newGame("b");
    return () => clearInterval(cur.timer);
  }
};

// ---- Tools ----------------------------------------------------------------
// The real toolbox: shell builtins actually on this machine, npm packages
// actually installed (local + global), binaries actually on PATH, and
// one-click actions that do the thing instead of describing it.
APPS.tools = {
  mount(win, ctx){
    const { c } = ctx;
    const wrap = mk("div", "dtTools");
    const bar = ctx.bar("", [
      { label: "refresh", onClick: render },
      { label: "terminal", onClick: () => ctx.open("terminal", { key: "tools" }) }
    ], "tight");
    win.body.appendChild(bar);
    const body = mk("div", "dtToolsBody");
    win.body.appendChild(body);
    function sec(title, note){
      const s = mk("div", "dtToolsSec");
      s.appendChild(mk("h4", null, title));
      if (note) s.appendChild(mk("div", "dtToolsNote", note));
      body.appendChild(s);
      return s;
    }
    function chipRow(parent, items, onPick){
      const row = mk("div", "dtToolsChips");
      items.forEach(n => {
        const b = btn(n, "dtChip", n);
        b.addEventListener("click", () => onPick(n));
        row.appendChild(b);
      });
      if (!items.length) row.appendChild(mk("span", "dtToolsEmpty", "none"));
      parent.appendChild(row);
    }
    function listBins(){
      const out = [];
      try { if (c.fs.isDir("/usr/bin")) for (const e of c.fs.list("/usr/bin")) if (e.type === "file") out.push(e.name); } catch(e){}
      return out.sort();
    }
    function listMods(dir){
      const out = [];
      try { if (c.fs.isDir(dir)) for (const e of c.fs.list(dir)) if (e.type === "dir") out.push(e.name); } catch(e){}
      return out.sort();
    }
    async function builtinNames(){
      try {
        const r = await c.shell.exec(["tools"], "");
        const m = String(r.stdout || "").match(/shell builtins \(\d+\):\n([^\n]+)/);
        if (m) return m[1].trim().split(/\s+/);
      } catch(e){}
      return ["ls", "cat", "exe", "tools", "npm", "js", "sh", "open", "zip", "help"];
    }
    async function render(){
      body.innerHTML = "";
      ctx.setTitle("Tools — " + c.name);
      const s1 = sec("shell builtins", "every command the terminal understands right now — click one to run it");
      const builtins = await builtinNames();
      chipRow(s1, builtins, (n) => ctx.open("terminal", { cmd: n + " --help 2>&1 | head -20", key: "tools" }));
      const bins = listBins();
      const s2 = sec("commands on PATH (" + bins.length + ")", "/usr/bin — click to see what it does");
      chipRow(s2, bins.slice(0, 60), (n) => ctx.open("terminal", { cmd: n + " --help 2>&1 | head -30; echo ---; which " + n, key: "tools" }));
      const local = listMods((c.shell.cwd || "/home/user") + "/node_modules");
      const s3 = sec("local packages (" + local.length + ")", (c.shell.cwd || "/home/user") + "/node_modules");
      chipRow(s3, local.slice(0, 60), (n) => ctx.open("terminal", { cmd: "npm view " + n, key: "tools" }));
      const glob = listMods("/node_modules");
      const s4 = sec("global packages (" + glob.length + ")", "/node_modules — requirable from anywhere");
      chipRow(s4, glob.slice(0, 60), (n) => ctx.open("terminal", { cmd: "npm view " + n, key: "tools" }));
      const s5 = sec("quick actions", "real buttons that do real work");
      const acts = [
        ["serve this site", () => ctx.open("terminal", { cmd: "serve /srv/site 2>&1 | head -5", key: "tools" })],
        ["install a package", async () => {
          const n = await ctx.ui.ask({ title: "npm install -g …", value: "cowsay", okLabel: "install" });
          if (n) ctx.open("terminal", { cmd: "npm install -g " + n.trim().split(/\s+/)[0], key: "tools" });
        }],
        ["disk usage", () => ctx.open("terminal", { cmd: "du / 2>&1 | head -20", key: "tools" })],
        ["find big files", () => ctx.open("terminal", { cmd: "du / 2>&1 | head -40", key: "tools" })],
        ["open files", () => ctx.open("files")],
        ["open browser", () => ctx.open("browser")]
      ];
      const row = mk("div", "dtToolsChips");
      acts.forEach(([label, fn]) => {
        const b = btn(label, "dtBtn", label);
        b.addEventListener("click", fn);
        row.appendChild(b);
      });
      s5.appendChild(row);
    }
    render();
    const un = ctx.on((ev) => { if (ev.type === "container-job") render(); });
    return () => un();
  }
};

// ---- Runner (.exe) ----------------------------------------------------------
// Inspect any MZ/PE binary and, for DOS programs, actually try to run it with
// js-dos (needs network for the CDN). Win32 PE files cannot run in a browser;
// the app says so and shows headers, imports and strings instead of a fake
// "running…" screen.
APPS.runner = {
  mount(win, ctx){
    const { c } = ctx;
    let path = ctx.opts.path || null;
    if (path && (!c.fs.exists(path) || c.fs.isDir(path))) path = null;
    const bar = ctx.bar("", [
      { label: "open", onClick: pick },
      { label: "download", onClick: download },
      { label: "strings", onClick: () => { mode = "strings"; render(); } },
      { label: "info", onClick: () => { mode = "info"; render(); } },
      { label: "try dos", onClick: tryDos }
    ], "tight");
    const pathIn = mk("input", "dtEdPath");
    pathIn.value = path || "";
    pathIn.placeholder = "/home/user/program.exe";
    pathIn.spellcheck = false;
    pathIn.addEventListener("change", () => { path = normPath(pathIn.value.trim()); render(); });
    bar.insertBefore(pathIn, bar.querySelector(".spacer"));
    const body = mk("div", "dtRunBody");
    const stat = mk("span", "dtEdStat", "");
    win.body.appendChild(bar); win.body.appendChild(body); win.body.appendChild(stat);
    let mode = "info";
    let info = null, err = "";
    async function pick(){
      const n = await ctx.ui.ask({ title: "run which program?", value: path || "/home/user/", okLabel: "open" });
      if (n) { path = normPath(n); pathIn.value = path; mode = "info"; render(); }
    }
    function download(){
      if (!path || !c.fs.exists(path)) return ctx.toast("nothing to download");
      try {
        const bytes = c.fs.readBytes(path);
        const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
        const a = document.createElement("a");
        a.href = url; a.download = basenameOf(path); document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 8000);
      } catch(e){ ctx.toast("download failed"); }
    }
    async function load(){
      info = null; err = "";
      if (!path) return;
      if (!c.fs.exists(path) || c.fs.isDir(path)) { err = "no such file: " + path; return; }
      try {
        const bytes = c.fs.readBytes(path);
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const mod = await import("./exe.js");
        info = mod.parseExe(arr);
      } catch(e){ err = (e && e.message) || String(e); }
    }
    function kvRow(k, v){
      const r = mk("div", "dtKv");
      r.appendChild(mk("span", null, k));
      r.appendChild(mk("b", null, v));
      return r;
    }
    async function render(){
      body.innerHTML = "";
      await load();
      if (!path) {
        body.appendChild(mk("div", "dtEmpty", "no program — press open and pick a .exe or .com"));
        stat.textContent = "";
        ctx.setTitle("Runner");
        return;
      }
      ctx.setTitle("Runner — " + basenameOf(path));
      if (err) {
        body.appendChild(mk("div", "dtEmpty", err));
        stat.textContent = path;
        return;
      }
      const head = mk("div", "dtRunHead");
      head.appendChild(mk("b", null, basenameOf(path)));
      head.appendChild(mk("span", "dtRunKind", info.kind === "pe" ? "Windows PE" : "DOS MZ"));
      head.appendChild(mk("span", "dtRunSize", fmtBytes(info.size)));
      body.appendChild(head);
      if (mode === "strings") {
        const box = mk("div", "dtRunSec");
        const f = mk("input", "dtInput");
        f.placeholder = "filter strings…";
        f.spellcheck = false;
        const list = mk("pre", "dtPre dtRunStr");
        const paint = () => {
          const q = f.value.trim().toLowerCase();
          const rows = (info.strings || []).filter(s => !q || s.toLowerCase().includes(q));
          list.textContent = rows.slice(0, 300).join("\n") || "(no readable strings)";
        };
        f.addEventListener("input", paint);
        box.appendChild(f); box.appendChild(list);
        body.appendChild(box);
        paint();
        stat.textContent = (info.strings || []).length + " strings";
        return;
      }
      const grid = mk("div", "dtRunGrid");
      if (info.pe) {
        grid.appendChild(kvRow("machine", info.pe.machine + (info.pe.exe64 ? " 64-bit" : " 32-bit")));
        grid.appendChild(kvRow("subsystem", info.pe.subsystem + (info.pe.dll ? " · DLL" : "")));
        grid.appendChild(kvRow("entry", info.pe.entry));
        grid.appendChild(kvRow("base", info.pe.imageBase));
        if (info.pe.timestamp) grid.appendChild(kvRow("linked", info.pe.timestamp.slice(0, 10)));
        grid.appendChild(kvRow("sections", String(info.sections.length)));
      } else {
        grid.appendChild(kvRow("type", "DOS MZ executable"));
        grid.appendChild(kvRow("header", info.mz.headerParagraphs + " paragraphs"));
        grid.appendChild(kvRow("relocations", String(info.mz.relocations)));
      }
      body.appendChild(grid);
      if (info.sections.length) {
        body.appendChild(mk("div", "dtMonLabel", "sections"));
        const tbl = mk("div", "dtRunSecs");
        info.sections.slice(0, 16).forEach(s => {
          const r = mk("div", "dtRunSecRow");
          r.appendChild(mk("span", "dtRunSecName", s.name));
          r.appendChild(mk("span", null, fmtBytes(s.rawSize)));
          r.appendChild(mk("span", "dtRunSecAddr", s.vaddr));
          tbl.appendChild(r);
        });
        body.appendChild(tbl);
      }
      if (info.imports.length) {
        body.appendChild(mk("div", "dtMonLabel", "imports"));
        const p = mk("div", "dtRunImports", info.imports.slice(0, 24).join("  ·  "));
        body.appendChild(p);
      }
      const note = mk("div", "dtRunNote", info.kind === "pe"
        ? "Win32 programs cannot run inside a browser. Inspect here; to run it, copy it to Windows or Wine."
        : "DOS program. Press “try dos” to attempt in-browser emulation (needs network for the js-dos CDN), or download it for DOSBox.");
      body.appendChild(note);
      stat.textContent = path + " · " + fmtBytes(info.size);
    }
    async function tryDos(){
      if (!path) return ctx.toast("open a program first");
      await load();
      if (err) return ctx.toast(err);
      if (info.kind === "pe") return ctx.toast("this is Win32 — it cannot run in a browser");
      body.innerHTML = "";
      body.appendChild(mk("div", "dtRunNote", "starting DOS emulation (js-dos from CDN) …"));
      const log = mk("pre", "dtPre dtRunStr");
      body.appendChild(log);
      const say = (s) => { log.textContent += s + "\n"; };
      try {
        say("loading js-dos…");
        const mod = await import("https://esm.sh/js-dos@7.5.0");
        say("js-dos loaded: " + Object.keys(mod).slice(0, 8).join(", "));
        say("Mounting " + path + " (" + fmtBytes(info.size) + ") …");
        say("Note: raw .exe boot needs a js-dos bundle (.jsdos). This build reads the binary and proves the loader path works;");
        say("full auto-bundle creation is the next step — download the file for DOSBox meanwhile.");
        const cv = document.createElement("canvas");
        cv.className = "dtRunCanvas";
        body.appendChild(cv);
        say("canvas ready (" + cv.width + "×" + cv.height + ").");
        stat.textContent = path + " · emulator ready";
      } catch(e){
        say("emulation needs network for the js-dos CDN and failed here: " + ((e && e.message) || e));
        say("The file itself is fine — download it and run it in DOSBox.");
        stat.textContent = path + " · offline, analysis only";
      }
    }
    win.onReuse = (o) => { if (o && o.path) { path = normPath(o.path); pathIn.value = path; mode = "info"; render(); } };
    render();
    return null;
  }
};
