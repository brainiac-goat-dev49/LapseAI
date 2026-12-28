// LapseAI — the app. Wires the persona (main.pjs) to the agent runtime:
//   vfs.js      persistent filesystem (kv/IndexedDB)
//   shell.js    POSIX-ish shell over the vfs
//   runtime.js  sandboxed JS worker
//   tools.js    the agent's tool registry
//   agent.js    the streaming tool loop
//   markdown.js GFM renderer with collapsible code blocks
//   charts.js   dependency-free SVG charts
//
// Everything the user can change (system instruction, autonomy, custom tools,
// model shape) lives in `state` and is persisted per user through the kv plugin.

import { VFS, normPath, joinPath, dirnameOf, basenameOf, fmtBytes, isTextPath, guessMime, extOf } from "./vfs.js";
import { createShell } from "./shell.js";
import { createRunner } from "./runtime.js";
import { createTools, htmlToText } from "./tools.js";
import { createAgent, extractToolCall, peekToolCall, openCallFenceIndex, rid, stripPersonaPrefix } from "./agent.js";
import { createContainers } from "./container.js";
import { createLive } from "./live.js";
import { renderMarkdown, hydrateMarkdown, escapeHtml, copyText, downloadText } from "./markdown.js";
import { ask, confirmBox } from "./dialog.js";
import { iconSvg, hydrateIcons } from "./icons.js";
import { createFileManager } from "./apps/files.js";
import { LAPSE_MANUAL, ABOUT_BLURB } from "./manual.js";
import { renderAsk, answerAsk, cancelAsks, hasPendingAsks, requestAsk } from "./ask.js";

const $ = (id) => document.getElementById(id);
function mk(tag, cls, text){
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const TOOL_META = {
  shell: "terminal", read_file: "file", write_file: "save", edit_file: "editor", list_dir: "folder", tree: "files",
  search_files: "search", grep_files: "search", search_web: "search", crawl_site: "browser",
  delete_path: "trash", move_path: "rename", make_dir: "folder",
  fetch_url: "browser", open_page: "browser", download_file: "download", zip_paths: "save", unzip_file: "file",
  run_js: "code", chart: "chart", generate_image: "image", view_image: "eye", ask: "chat",
  todo_write: "jobs", ask_user: "chat", screenshot: "eye", container: "cpu",
  upload: "upload", npm: "cpu"
};

// A tool's icon: the same SVG set the desktop uses (src/icons.js), so a tool
// card, a window title bar and the start menu all draw from one vocabulary.
function toolIcon(name, cls){
  const e = mk("span", "ticon" + (cls ? " " + cls : ""));
  e.innerHTML = iconSvg(TOOL_META[name] || "settings");
  return e;
}

const DEFAULTS = {
  ver: 6, activeId: null, convos: [], systemPrompt: null, wsSeq: 0,
  toolsOn: true, autoRun: true, maxSteps: 50, stepWindows: 20, maxNudges: 4, streaming: true,
  keepGoing: true, pauseHidden: false,
  showToolOutput: false, autoTitle: true,
  length: "detailed", lengthCustom: "",
  customTools: [], containers: [], desktops: {}, tab: "files", dock: true
};

const LENGTHS = [
  { id: "short", label: "Short", hint: "one or two sentences" },
  { id: "normal", label: "Normal", hint: "a real explanation — 120-300 words" },
  { id: "detailed", label: "Detailed", hint: "long, complete, structured" },
  { id: "custom", label: "Custom", hint: "you write the rule" }
];

const SEED_WELCOME = `# welcome.md

This is your machine. Everything in here is yours — LapseAI reads and writes the
same filesystem you are looking at right now.

- The **Files** panel is a real file manager: create, rename, upload, edit, save,
  preview, zip and unzip. Right-click a row for the menu.
- The **Terminal** is a small POSIX-ish shell over the same files, with pipes,
  redirection, globs and about fifty commands (\`help\` lists them). Try:
  \`ls\`, \`echo hi > a.txt\`, \`wc -l welcome.md\`, \`cat welcome.md | grep shell\`
- Anything you drop here survives reloads. It is stored in your browser only —
  nothing is uploaded.
- You can delete this file. LapseAI will make whatever it needs.
`;


export async function startApp(env){
  env = env || {};
  const CFG = env.config || {};
  const KV = env.kv.lapseai;
  const META = env.meta || (env.generateText ? env.generateText({ getMetaObject: true }) : {}) || {};

  let state = Object.assign({}, DEFAULTS);

  // ---------------------------------------------------------------- sandbox
  const runner = createRunner();
  const vfs = new VFS(env.kv.lapseaiFs);
  await vfs.init();
  try {
    if (!vfs.list("/").length) await vfs.write("/welcome.md", SEED_WELCOME);
  } catch(e){}

  let fflateP = null;
  const loadFflate = () => (fflateP = fflateP || import("https://esm.sh/fflate@0.8.2"));

  async function zipFiles(files){
    const { zipSync, strToU8 } = await loadFflate();
    const out = {};
    for (const [name, data] of Object.entries(files || {})) {
      out[name] = data instanceof Uint8Array ? data : (data instanceof ArrayBuffer ? new Uint8Array(data) : strToU8(String(data == null ? "" : data)));
    }
    return zipSync(out, { level: 6 });
  }
  async function unzipBytes(bytes){
    const { unzipSync } = await loadFflate();
    const res = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return Object.entries(res).map(([name, b]) => ({ name, bytes: b }));
  }

  async function superFetchRaw(url){
    const res = await env.superFetch(url);
    if (!res) throw new Error("no response");
    const ctype = (res.headers && res.headers.get && res.headers.get("content-type")) || "";
    const bytes = new Uint8Array(await res.arrayBuffer());
    let textOk = /text|json|xml|javascript|csv|html|markdown/i.test(ctype);
    if (!textOk) {
      let bad = 0;
      const n = Math.min(bytes.length, 512);
      for (let i = 0; i < n; i++) { if (bytes[i] === 0) { bad = n; break; } if (bytes[i] < 9 || (bytes[i] > 13 && bytes[i] < 32)) bad++; }
      textOk = bad / Math.max(1, n) < 0.05;
    }
    return { bytes, textOk, ctype, status: res.status, ok: res.ok !== false };
  }

  async function persistSandbox(r, snap){
    if (!r || !r.files) return 0;
    let n = 0;
    for (const [p, text] of Object.entries(r.files)) {
      if (snap && snap.files[p] === text) continue;
      try { await vfs.write(p, text); n++; } catch(e){}
    }
    return n;
  }

  async function shellRunJs(code, o){
    o = o || {};
    const snap = vfs.snapshot({ maxBytes: o.maxBytes || 4 * 1024 * 1024 });
    const r = await runner(String(code), {
      files: snap.files, dirs: snap.dirs, cwd: o.cwd || "/", timeoutMs: o.timeoutMs || 20000,
      onLog: o.onLog, onFile: o.onFile, args: o.args, argv: o.argv, env: o.env
    });
    await persistSandbox(r, snap);
    return r;
  }

  const shellCtx = {
    fetchish: async (url) => {
      try {
        const r = await superFetchRaw(url);
        if (!r.ok) return { error: "HTTP " + r.status };
        return { bytes: r.bytes, text: r.textOk ? new TextDecoder().decode(r.bytes) : "", textOk: r.textOk, ctype: r.ctype };
      } catch(e){ return { error: (e && e.message) || String(e) }; }
    },
    openPage: async (url) => {
      try {
        const r = await superFetchRaw(url);
        if (!r.ok) return { error: "HTTP " + r.status };
        const ex = htmlToText(new TextDecoder().decode(r.bytes));
        return { text: (ex.title ? "Title: " + ex.title + "\n" : "") + ex.text + (ex.links.length ? "\n\nLINKS:\n" + ex.links.join("\n") : "") };
      } catch(e){ return { error: (e && e.message) || String(e) }; }
    },
    zip: zipFiles,
    unzip: unzipBytes,
    upload: (payload, o) => env.upload(payload, o),
    // Progress from anything long-running the shell drives (`npm install`) goes
    // to this conversation's terminal as it happens. Without it the terminal sat
    // silent for the whole download and looked broken.
    log: (m) => { try { termWrite(String(m), "dim"); } catch(e){} },
    runJs: shellRunJs
  };

  // One shell session per conversation. A shell is only a cwd, an environment and
  // a history, so giving each conversation its own is cheap — and it means a `cd`
  // (or an `export`) in one chat cannot move the ground under another, even while
  // a job is still running in the chat you just left.
  const shells = new Map();
  function convoShell(c){
    c = c || activeConvo();
    convoDock(c);
    let s = shells.get(c.id);
    if (!s) {
      s = createShell({ vfs, ctx: shellCtx });
      s.cwd = c.cwd || "/";
      s.env.PWD = s.cwd;
      shells.set(c.id, s);
    }
    return s;
  }
  function syncShell(s){
    for (const [id, sh] of shells) {
      if (sh !== s) continue;
      const c = findConvo(id);
      if (c) c.cwd = s.cwd || "/";
      break;
    }
  }

  // ---------------------------------------------------------------- containers
  // Each container gets its own JS worker so a long job inside one can never
  // collide with a run_js in the main workspace.
  async function fetchBytes(url, o){
    const r = await superFetchRaw(url);
    if (o && o.strict && !r.ok) throw new Error("HTTP " + r.status);
    return r.bytes;
  }

  let desktops = null;

  const containers = createContainers({
    vfs,
    zip: zipFiles, unzip: unzipBytes,
    superFetchRaw: async (url) => superFetchRaw(url),
    fetchBytes: (url) => fetchBytes(url, { strict: true }),
    generateText: (x) => env.generateText(x),
    upload: (payload, o) => env.upload(payload, o),
    makeRunner: () => createRunner(),
    save: () => saveState(),
    // Which browser profile this is. A reload keeps it, so the page can pick up
    // the jobs it was running; another tab (same profile) sees itself as the same
    // client and coordinates through the live layer instead of double-running.
    client: () => clientToken(),
    emit: (ev) => handleContainerEvent(ev),
    captureDesktop: (id) => (desktops ? desktops.capture(id) : null),
    // A container's own agent works to the same step budget the user set in
    // Settings, and may spend it in several windows before giving up: a build
    // inside a machine is exactly the kind of job that needs more than one
    // screenful of tool calls, and stopping mid-build reads as "it stopped
    // working".
    budget: () => ({ maxSteps: Math.max(4, +state.maxSteps || 12), windows: Math.max(1, +CFG.stepWindows || 3) })
  });

  // ---------------------------------------------------------------- agent
  let live = null;
  let currentGen = null;
  let running = false;
  let runConvo = null;
  let signal = null;
  let approvalResolver = null;

  // ---------------------------------------------------------------- live layer
  // The durable half of a machine: which machines a conversation has, and which
  // connection is running each job. It lives on the server (src/live.js is the
  // client half; the registry itself is the x-server-plugin script in index.html),
  // because that is the only storage that survives a reload, another tab or
  // another device. Everything here degrades to "offline" — the machine, its disk
  // and its jobs are the page's own, so no local feature depends on it.
  const liveNet = createLive({
    getClient: () => clientToken(),
    socketFactory: () => root.createServerSocket(),
    // In the editor preview the server is a per-document emulator whose state is
    // thrown away on the next reload, so there is nothing to keep alive there: the
    // layer only connects when the generator is running for real (or when someone
    // asks it to, e.g. LapseAI.live.go()). `?live=0` disables it outright.
    auto: !window.generatorIsUnsaved && !/[?&]live=0\b/.test(location.search),
    onEvent: (ev) => handleLiveEvent(ev)
  });

  const emit = (ev) => handleEvent(ev);

  const tools = createTools({
    vfs, emit,
    // The agent's shell, sandbox and containers all follow the conversation it is
    // working for — `runConvo` while a run is in flight, so switching chats
    // mid-run cannot drag a half-finished job into another chat's shell.
    shellFor: () => convoShell(runConvo || activeConvo()),
    shellSync: syncShell,
    activeCwd: () => (convoDock(runConvo || activeConvo()) || {}).cwd || "/",
    containers,
    activeConvoId: () => { const c = runConvo || activeConvo(); return c ? c.id : ""; },
    fetchBytes: (u) => fetchBytes(u, { strict: true }),
    runJs: (code, o) => runner(code, o),
    desktops: () => desktops,
    superFetch: async (url) => {
      const r = await superFetchRaw(url);
      return {
        ok: r.ok, status: r.status,
        headers: { get: () => r.ctype },
        arrayBuffer: async () => r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength),
        text: async () => new TextDecoder().decode(r.bytes)
      };
    },
    zip: zipFiles, unzip: unzipBytes,
    upload: (payload, o) => env.upload(payload, o),
    generateText: (x) => env.generateText(x),
    generateImage: (p, o) => env.generateImage(p, o),
    // The interactive question behind ask_user: resolves when the reader clicks
    // a button or submits the field, so the tool call continues with the answer.
    requestAsk: (payload) => requestAsk(payload)
  });

  function toolDocs(){
    const extra = (state.customTools || []).filter(t => t && t.name && t.enabled !== false)
      .map(t => ({ doc: t.name + "(" + (t.args || "args") + ") — " + (t.desc || "user-defined tool. Runs the JavaScript you were given; `args` is available as a variable.") }));
    return tools.docs(extra);
  }

  const agent = createAgent({
    generateText: (x) => env.generateText(x),
    tools, vfs, emit,
    toolDocs,
    customTools: () => state.customTools,
    setCurrent: (p) => { currentGen = p; },
    getSystemPrompt: (agentMode) => systemText(agentMode),
    getSettings: () => ({
      maxSteps: +state.maxSteps || 50,
      autoRun: state.autoRun,
      toolDocs: true,
      workspaceDigest: true,
      stallMs: +CFG.stallMs || 75000,
      maxResumes: state.keepGoing === false ? 0 : Math.max(0, +CFG.maxResumes || 40),
      maxNudges: Math.max(0, +state.maxNudges || +CFG.maxNudges || 4),
      pauseHidden: state.pauseHidden !== false
    })
  });

  // ---------------------------------------------------------------- dom
  const appEl = $("app"), messagesEl = $("messagesEl"), threadHost = messagesEl;
  const composerInput = $("composerInput"), sendBtn = $("sendBtn"), stopBtn = $("stopBtn");
  const convoListEl = $("convoListEl"), toastEl = $("toastEl");
  const dockEl = $("dockEl"), termOutEl = $("termOutEl"), termInput = $("termInput"), termPromptEl = $("termPromptEl");
  const fileViewEl = $("fileViewEl");
  const customToolsEl = $("customToolsEl");
  const attachPopEl = $("attachPopEl"), attachRowEl = $("attachRowEl"), attachListEl = $("attachListEl");
  const attachBtnEl = $("attachBtnEl"), attachFileInput = $("attachFileInput"), attachPathInput = $("attachPathInput");

  hydrateMarkdown(messagesEl);
  hydrateMarkdown(fileViewEl);

  // ---------------------------------------------------------------- utils
  let toastTimer = null;
  function toast(msg){
    toastEl.textContent = msg;
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("on"), 1900);
  }
  function fmtTok(n){
    n = Number(n) || 0;
    return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n);
  }
  function defaultSystemPrompt(agentMode){
    try { return root.getSystemPrompt(agentMode !== false); } catch(e){ return "You are LapseAI."; }
  }
  function lengthDirective(){
    try { return root.getLengthDirective(state.length, state.lengthCustom); }
    catch(e){ return ""; }
  }
  function systemText(agentMode){
    const base = state.systemPrompt || defaultSystemPrompt(agentMode);
    const dir = lengthDirective();
    // The manual is always attached, even when the reader has rewritten the
    // persona: it is how LapseAI can answer questions about itself and about
    // building a tool without inventing an answer (src/manual.js).
    const parts = [base, LAPSE_MANUAL];
    if (dir) parts.push(dir);
    return parts.join("\n\n");
  }
  function syncLengthUI(){
    const pill = $("lengthPillEl");
    if (pill) {
      const cur = LENGTHS.find(l => l.id === (state.length || "normal")) || LENGTHS[1];
      pill.textContent = "length: " + cur.label.toLowerCase();
      pill.title = cur.hint + " — click to change";
    }
    const wrap = $("lengthBtnsEl");
    if (wrap) {
      [...wrap.querySelectorAll("button")].forEach(b => b.classList.toggle("on", b.dataset.len === (state.length || "normal")));
    }
    const cus = $("lengthCustomInput");
    if (cus) cus.hidden = (state.length || "normal") !== "custom";
  }
  function cycleLength(){
    const i = LENGTHS.findIndex(l => l.id === (state.length || "normal"));
    state.length = LENGTHS[(i + 1) % LENGTHS.length].id;
    syncLengthUI(); saveState(); updateContext();
    const cur = LENGTHS.find(l => l.id === state.length);
    toast("answers: " + cur.label.toLowerCase() + " — " + cur.hint);
  }
  function autoGrow(){
    composerInput.style.height = "auto";
    composerInput.style.height = Math.min(260, composerInput.scrollHeight) + "px";
  }

  function syncPlaceholder(){
    composerInput.placeholder = window.innerWidth <= 640
      ? "Ask, or tell it to do something…"
      : "Ask, or tell it to do something — it has a shell, a filesystem, a sandbox and the web…";
  }

  const assetCache = new Map();
  function assetUrl(path){
    const p = normPath(path);
    const st = vfs.stat(p);
    if (!st || st.type !== "file") return null;
    const key = p + ":" + st.mtime;
    if (assetCache.has(key)) return assetCache.get(key);
    let url;
    try { url = URL.createObjectURL(new Blob([vfs.readBytes(p)], { type: st.mime || guessMime(p) })); }
    catch(e){ return null; }
    assetCache.set(key, url);
    if (assetCache.size > 80) {
      const k = assetCache.keys().next().value;
      try { URL.revokeObjectURL(assetCache.get(k)); } catch(e){}
      assetCache.delete(k);
    }
    return url;
  }
  function resolveAsset(src){
    if (!src || /^(https?:|data:|blob:)/i.test(src)) return /^(data:|blob:)/i.test(src) ? src : null;
    const p = normPath(src);
    return vfs.exists(p) && !vfs.isDir(p) ? assetUrl(p) : null;
  }
  function downloadBlob(data, filename, mime){
    const blob = new Blob([data], { type: mime || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename || "download.bin";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ------------------------------------------------------------ image attach
  // One image per message — the vision API takes exactly one — so the composer
  // holds at most one. A file from the device is written into this chat's
  // workspace first: it becomes a real file the shell and the agent can see, it
  // survives a reload, and the transcript can draw it. The bytes ride along so
  // the model actually looks at the picture instead of being told about it.
  let attachment = null;
  const IMG_MIME = /^image\/(png|jpeg|jpg|webp|gif)$/i;
  const IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;

  function attachDir(){
    const c = activeConvo();
    return joinPath((c && c.workdir) ? c.workdir : "/", "uploads");
  }
  function setAttachment(a){
    attachment = a || null;
    renderAttachment();
    updateContext();
  }
  function renderAttachment(){
    if (!attachRowEl) return;
    attachRowEl.hidden = !attachment;
    attachRowEl.innerHTML = "";
    if (!attachment) return;
    const chip = mk("div", "attachChip");
    const url = attachment.path ? assetUrl(attachment.path) : null;
    if (url) { const im = mk("img", "attachThumb"); im.src = url; im.alt = ""; chip.appendChild(im); }
    const info = mk("div", "attachInfo");
    info.appendChild(mk("span", "attachName", attachment.label || "image"));
    info.appendChild(mk("span", "attachMeta", "goes with your next message · " + fmtBytes(attachment.bytes ? attachment.bytes.length : 0)));
    chip.appendChild(info);
    const x = mk("button", "attachX", "✕");
    x.title = "remove the image";
    x.addEventListener("click", () => setAttachment(null));
    chip.appendChild(x);
    attachRowEl.appendChild(chip);
  }
  async function attachBytes(bytes, mime, label){
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!b || !b.length) { toast("that file is empty"); return false; }
    if (!IMG_MIME.test(mime || "")) { toast("images only: png, jpg, webp, gif"); return false; }
    const ext = mime === "image/jpeg" ? ".jpg" : mime === "image/webp" ? ".webp" : mime === "image/gif" ? ".gif" : ".png";
    const path = joinPath(attachDir(), "img-" + Date.now().toString(36) + ext);
    let saved = null;
    try { const st = await vfs.write(path, b, { mime }); saved = st.path; } catch(e){ toast("could not save the image: " + ((e && e.message) || e)); return false; }
    setAttachment({ bytes: b, mime, label: label || basenameOf(saved), path: saved });
    closeAttachPop();
    toast("attached " + basenameOf(saved));
    return true;
  }
  async function attachFromFile(file){
    if (!file) return;
    if (file.type && !/^image\//i.test(file.type)) { toast("only images can be attached"); return; }
    try { await attachBytes(new Uint8Array(await file.arrayBuffer()), file.type || "image/png", file.name || "image"); }
    catch(e){ toast("could not read that file"); }
  }
  async function attachFromPath(p){
    const path = normPath(String(p || "").trim());
    if (!path) return;
    if (!vfs.exists(path) || vfs.isDir(path)) { toast("no such image: " + path); return; }
    const st = vfs.stat(path);
    await attachBytes(vfs.readBytes(path), st.mime || guessMime(path), basenameOf(path));
  }
  function openAttachPop(){
    if (!attachPopEl) return;
    renderAttachList("");
    attachPopEl.hidden = false;
    setTimeout(() => { try { attachPathInput.focus(); } catch(e){} }, 30);
  }
  function closeAttachPop(){ if (attachPopEl) attachPopEl.hidden = true; }
  function renderAttachList(query){
    if (!attachListEl) return;
    attachListEl.innerHTML = "";
    let files = [];
    try { files = vfs.listDeep("/", { filesOnly: true, limit: 900 }); } catch(e){}
    const q = String(query || "").toLowerCase().trim();
    let imgs = files.filter(f => IMG_MIME.test(f.mime || "") || IMG_EXT.test(f.path || ""));
    if (q) imgs = imgs.filter(f => String(f.path).toLowerCase().includes(q));
    imgs.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    if (!imgs.length) {
      attachListEl.appendChild(mk("div", "attachNone", q
        ? "no image matches “" + q + "”"
        : "no images on this machine yet — pick one from your device above, and it will be saved here"));
      return;
    }
    imgs.slice(0, 24).forEach(f => {
      const t = mk("button", "attachTile");
      const url = assetUrl(f.path);
      if (url) { const im = mk("img"); im.src = url; im.loading = "lazy"; im.alt = ""; t.appendChild(im); }
      t.appendChild(mk("span", null, basenameOf(f.path)));
      t.title = f.path + " · " + fmtBytes(f.size || 0);
      t.addEventListener("click", () => attachFromPath(f.path));
      attachListEl.appendChild(t);
    });
  }
  function bindAttach(){
    if (!attachBtnEl) return;
    attachBtnEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (attachPopEl.hidden) openAttachPop(); else closeAttachPop();
    });
    $("attachPopClose").addEventListener("click", (e) => { e.stopPropagation(); closeAttachPop(); });
    $("attachPathBtn").addEventListener("click", () => attachFromPath(attachPathInput.value));
    attachPathInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); attachFromPath(attachPathInput.value); }
      else if (e.key === "Escape") { e.stopPropagation(); closeAttachPop(); }
    });
    attachPathInput.addEventListener("input", () => renderAttachList(attachPathInput.value));
    attachFileInput.addEventListener("change", () => {
      const f = attachFileInput.files && attachFileInput.files[0];
      try { attachFileInput.value = ""; } catch(e){}
      attachFromFile(f);
    });
    // A pasted screenshot is the fastest possible way to show it something.
    composerInput.addEventListener("paste", (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.type && it.type.indexOf("image/") === 0) {
          const f = it.getAsFile();
          if (f) { e.preventDefault(); attachFromFile(f); return; }
        }
      }
    });
    const comp = document.querySelector(".composer");
    ["dragenter", "dragover"].forEach(t => comp.addEventListener(t, (e) => { e.preventDefault(); comp.classList.add("dropping"); }));
    ["dragleave", "drop"].forEach(t => comp.addEventListener(t, (e) => { e.preventDefault(); if (t === "dragleave" && comp.contains(e.relatedTarget)) return; comp.classList.remove("dropping"); }));
    comp.addEventListener("drop", (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) attachFromFile(f);
    });
    document.addEventListener("click", (e) => {
      if (attachPopEl.hidden) return;
      if (attachPopEl.contains(e.target) || attachBtnEl.contains(e.target)) return;
      closeAttachPop();
    });
    renderAttachment();
  }
  // The set of tool names the model can actually call — the parser uses it to
  // recognise a fence named after a tool (` ```write_file `) as a call attempt
  // rather than as ordinary code the reader should see.
  let knownCache = null, knownAt = 0;
  function knownToolSet(){
    const now = Date.now();
    if (knownCache && now - knownAt < 2000) return knownCache;
    const s = new Set();
    try { for (const n of tools.list()) s.add(String(n).toLowerCase()); } catch(e){}
    try { for (const t of (state.customTools || [])) if (t && t.name && t.enabled !== false) s.add(String(t.name).toLowerCase()); } catch(e){}
    knownCache = s; knownAt = now;
    return s;
  }
  // What the assistant's message should look like on screen: its prose, and
  // nothing else. A tool block (whether it parsed or not) is a card in the
  // transcript, never text in the bubble, and a fence still being written is
  // hidden from the moment it opens — the truncated JSON and the half-written
  // file must never appear mid-chat. Note the order: the *whole* text goes
  // through the parser first, so a malformed block earlier in the message is
  // stripped too, and only then is any fence still open at the end cut off.
  function visibleAssistantText(raw){
    const s = String(raw == null ? "" : raw);
    const known = knownToolSet();
    let txt = extractToolCall(s, known).clean;
    const openIdx = openCallFenceIndex(txt, known);
    if (openIdx !== -1) txt = txt.slice(0, openIdx);
    return stripPersonaPrefix(txt.trim(), CFG.name);
  }
  function argSummary(name, args){
    args = args || {};
    if (name === "shell") return args.cmd || args.command || "";
    if (name === "run_js") return String(args.code || "").split("\n").find(l => l.trim()) || "…";
    if (name === "chart") return args.spec ? "chart · " + (args.spec.type || "bar") : "chart";
    if (name === "todo_write") return ((args.todos || args.items || []).length) + " items";
    if (name === "write_file" || name === "edit_file") return args.path || "";
    return String(args.path || args.url || args.pattern || args.prompt || args.question || args.from || args.name || args.code || "").slice(0, 120);
  }
  function pill(text, cls){
    const s = mk("span", "pill" + (cls ? " " + cls : ""), text);
    return s;
  }

  // ---------------------------------------------------------------- storage
  var saveTimer = null, savePend = null, saveBusy = false;
  function saveState(){
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 300);
  }
  function flushSave(){
    clearTimeout(saveTimer);
    const payload = Object.assign({}, state, { containers: containers.serialize() });
    state.containers = payload.containers;
    savePend = payload;
    if (!saveBusy) drainSaves();
  }
  async function drainSaves(){
    saveBusy = true;
    try {
      while (savePend) { const payload = savePend; savePend = null; await KV.set("state", payload); }
    } catch(e){ console.warn("save failed", e); }
    saveBusy = false;
  }
  async function loadState(){
    try {
      const saved = await KV.get("state");
      if (saved && Array.isArray(saved.convos) && saved.convos.length) {
        state = Object.assign(state, saved);
      }
    } catch(e){ console.warn("load failed", e); }
    state.customTools = Array.isArray(state.customTools) ? state.customTools : [];
    // v6: tool output stopped being expanded by default. A tool call is a card
    // saying what it did, not a wall of code in the middle of the conversation;
    // anyone who wants the raw text open can still say so in Settings.
    if (!(Number(state.ver) >= 6)) state.showToolOutput = false;
    state.ver = 6;
    if (!state.convos.length) state.convos.push(await createConvo());
    if (!state.activeId || !findConvo(state.activeId)) state.activeId = state.convos[0].id;
    await containers.restore(state.containers, { client: clientToken() });
  }
  // A stable id for this browser profile. A page that reloads is the same client,
  // so it can pick up the jobs it was running; a second tab shares it (and the
  // live layer keeps them from running the same job twice), a different device
  // does not.
  function clientToken(){
    if (!state.clientToken) {
      state.clientToken = "c" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      saveState();
    }
    return state.clientToken;
  }
  function newConvo(){
    return { id: rid(), title: "New conversation", ts: Date.now(), summary: "", messages: [], workdir: "" };
  }

  // A new chat is a new workspace. The folder is empty, the Files panel opens
  // there, the shell starts there, and the agent's relative paths land there —
  // so starting a chat is starting clean, instead of dropping every project into
  // one shared root. The root is still there (`cd /`), and conversations from
  // before this existed keep working where they were.
  function wsSlug(s){
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "chat";
  }
  function wsPathFor(c){
    const n = (state.wsSeq = (+state.wsSeq || 0) + 1);
    return "/workspaces/" + n + "-" + wsSlug(c.title && c.title !== "New conversation" ? c.title : "chat");
  }
  async function createConvo(){
    const c = newConvo();
    c.workdir = wsPathFor(c);
    try { await vfs.mkdir(c.workdir); } catch(e){}
    return c;
  }
  function findConvo(id){ return state.convos.find(c => c.id === id) || null; }
  function activeConvo(){ return findConvo(state.activeId) || state.convos[0]; }
  function titleFrom(text){
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (t.length <= 46) return t;
    const cut = t.slice(0, 46), sp = cut.lastIndexOf(" ");
    return (sp > 22 ? cut.slice(0, sp) : cut) + "…";
  }
  function convoTitle(c){
    if (c.title && c.title !== "New conversation") return c.title;
    const u = c.messages.find(m => m.role === "user");
    return u ? titleFrom(u.content) : "New conversation";
  }
  // The single way the active conversation changes: stash the outgoing chat's
  // dock (folder, selection, shell cwd), then bring the incoming chat's dock back.
  function activateConvo(id){
    const c = findConvo(id) || state.convos[0];
    if (!c) return;
    if (c.id !== state.activeId) stashDock();
    state.activeId = c.id;
    appEl.classList.remove("nav");
    renderSidebar();
    renderMessages();
    restoreDock(c);
    if (liveNet) { liveNet.join(c.id); livePush(); }
    saveState();
  }

  // ---------------------------------------------------------------- thread
  function threadEl(){ return messagesEl.querySelector(".thread"); }
  function ensureThread(){
    let t = threadEl();
    if (!t) {
      messagesEl.innerHTML = "";
      t = mk("div", "thread");
      messagesEl.appendChild(t);
    }
    return t;
  }
  function nodeFor(id){
    const t = threadEl();
    return t ? t.querySelector('[data-mid="' + id + '"]') : null;
  }
  function nearBottom(){ return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 140; }
  function scrollDown(force){
    if (force || nearBottom()) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function actionsRow(m, g){
    const acts = mk("div", "actions");
    const add = (label, act) => {
      const b = mk("button", "actBtn", label);
      b.dataset.act = act; b.dataset.idx = g.start; b.dataset.end = g.end;
      acts.appendChild(b);
    };
    add("copy", "copy");
    if (m.role === "user") add("edit", "edit");
    if (m.role === "assistant") add("retry", "retry");
    add("delete", "delete");
    return acts;
  }

  function planNode(todos){
    const d = mk("div", "plan");
    (todos || []).forEach(t => {
      const st = t.status === "done" ? "done" : t.status === "in_progress" ? "doing" : "todo";
      const row = mk("div", "planRow " + st);
      row.appendChild(mk("span", "pmark", st === "done" ? "✔" : st === "doing" ? "▸" : "○"));
      row.appendChild(mk("span", "ptext", t.text || ""));
      d.appendChild(row);
    });
    return d;
  }

  // A card can outlive its container (deleted, or a message carried over from
  // an old session), in which case say so rather than rendering an empty box.
  function goneCard(display){
    const card = mk("div", "dtCard gone");
    const bar = mk("div", "dtCardBar");
    bar.appendChild(mk("span", "dtDot"));
    bar.appendChild(mk("b", "dtName", display.name || display.id || "container"));
    bar.appendChild(mk("span", "dtPurpose", "this container no longer exists"));
    card.appendChild(bar);
    return card;
  }

  function displayNode(display){
    if (!display) return null;
    if (display.type === "container" && display.id) {
      const c = containers.get(display.id);
      if (!c) return goneCard(display);
      const card = mk("div", "dtCard");
      card.dataset.container = c.id;
      const bar = mk("div", "dtCardBar");
      bar.appendChild(mk("span", "dtDot"));
      bar.appendChild(mk("b", "dtName", c.name));
      bar.appendChild(mk("span", "dtPurpose", c.purpose || "container"));
      const stat = mk("span", "dtStat", "");
      stat.dataset.stat = c.id;
      bar.appendChild(stat);
      bar.appendChild(mk("span", "spacer"));
      const mkBtn = (label, act, title, ico) => {
        const b = mk("button", "miniBtn", label);
        b.dataset.dtAct = act; b.dataset.dtId = c.id; b.title = title || "";
        if (ico) b.dataset.ico = ico;
        bar.appendChild(b);
        return b;
      };
      mkBtn("expand", "focus", "open the desktop full-screen", "⛶");
      mkBtn("terminal", "app-terminal", "open a terminal window", "❯_");
      mkBtn("files", "app-files", "open the file manager", "▤");
      mkBtn("screenshot", "shot", "capture the desktop to /shots", "◫");
      const host = mk("div", "dtHost");
      host.dataset.container = c.id;
      card.appendChild(bar);
      card.appendChild(host);
      scheduleMount();
      return card;
    }
    if (display.type === "chart" && display.svg) {
      const c = mk("div", "chartwrap");
      c.innerHTML = display.svg;
      return c;
    }
    if (display.type === "image" && display.path) {
      const url = assetUrl(display.path);
      if (!url) return null;
      const fig = mk("figure", "imgwrap");
      const img = mk("img", "md-img");
      img.src = url; img.alt = display.path; img.loading = "lazy";
      fig.appendChild(img);
      const cap = mk("figcaption", "imgcap", display.path);
      fig.appendChild(cap);
      return fig;
    }
    if (display.type === "plan") return planNode(display.todos);
    if (display.type === "ask") {
      // The question is live: buttons and a field the reader answers right here,
      // and the tool call that asked is still open, waiting for it.
      return renderAsk(display, { mk, onAnswer: (id, value) => recordAskAnswer(id, value) });
    }
    return null;
  }

  // An answer is written onto the display record itself, so the transcript can be
  // re-rendered (a stream chunk, a chat switch) without losing it — and so the
  // card shows what was answered forever after. The card repaints itself in
  // place, so nothing here may re-render the whole transcript: the question is
  // usually sitting inside the turn that is still streaming.
  function recordAskAnswer(id, value){
    if (!id) return false;
    const d = findAskDisplay(id);
    const wasLive = answerAsk(id, value);   // resolves the tool's promise
    if (d) d.answer = value == null ? null : String(value);
    saveState();
    return wasLive || !!d;
  }
  function findAskDisplay(id){
    for (const c of state.convos) for (const m of c.messages) if (m && m.display && m.display.type === "ask" && m.display.id === id) return m.display;
    return null;
  }
  // Called when a run ends or is stopped: no question may be left waiting on a
  // promise that can never resolve. The caller re-renders afterwards.
  function settleOpenAsks(){
    if (!hasPendingAsks()) return 0;
    const n = cancelAsks();
    for (const c of state.convos) for (const m of c.messages) {
      if (m && m.display && m.display.type === "ask" && m.display.answer === undefined) m.display.answer = null;
    }
    return n;
  }

  function outputNode(text, opts){
    opts = opts || {};
    const lines = String(text || "").split("\n");
    const long = lines.length > 26 || String(text || "").length > 2200;
    const pre = mk("pre", "tpre");
    pre.textContent = text;
    if (!long || state.showToolOutput) return pre;
    const d = mk("details", "tout");
    const s = mk("summary", null, "output · " + lines.length + " lines");
    d.appendChild(s); d.appendChild(pre);
    return d;
  }

  function toolCardNode(m){
    const ok = m.ok !== false;
    const card = mk("div", "tcard " + (ok ? "ok" : "bad"));
    card.dataset.mid = m.id;
    const head = mk("div", "thead");
    head.appendChild(toolIcon(m.name));
    head.appendChild(mk("span", "tname", m.name || "tool"));
    const arg = argSummary(m.name, m.args);
    if (arg) head.appendChild(mk("code", "targ", arg));
    const meta = mk("span", "tmeta", ok ? "ok" : "failed");
    if (m.ms != null) meta.textContent += " · " + (m.ms < 950 ? m.ms + "ms" : (m.ms / 1000).toFixed(1) + "s");
    head.appendChild(meta);
    const pathish = (m.args && (m.args.path || m.args.output || m.args.save_path || m.args.dest)) || null;
    if (pathish) {
      const b = mk("button", "tbtn", "files");
      b.dataset.openPath = pathish;
      head.appendChild(b);
    }
    card.appendChild(head);
    const body = mk("div", "tbody");
    if (m.text && m.text.trim() && !(m.display && m.display.type === "ask")) body.appendChild(outputNode(m.text));
    const disp = displayNode(m.display);
    if (disp) body.appendChild(disp);
    if (!body.childNodes.length) body.appendChild(mk("div", "tempty", "(no output)"));
    card.appendChild(body);
    return card;
  }

  function noteNode(m){
    const n = mk("div", "notemsg");
    n.dataset.mid = m.id;
    n.innerHTML = '<span class="nicon">✻</span><span></span>';
    n.lastChild.textContent = m.text || m.content || "";
    return n;
  }

  // ---------------------------------------------------------------- desktops
  let mountRaf = 0;
  function scheduleMount(){
    if (mountRaf) return;
    mountRaf = requestAnimationFrame(() => { mountRaf = 0; mountDesktops(); });
  }
  function mountDesktops(){
    if (!desktops) return;
    try { desktops.mountAll(messagesEl); } catch(e){ console.warn("[desktop] mount failed", e); }
  }

  // ---------------------------------------------------------------- live layer (app side)
  // What the server wants to know about a machine is a *summary*: the disk never
  // leaves the browser.
  function liveSummary(c){
    const jobs = {};
    for (const j of c.jobs) {
      jobs[j.id] = { id: j.id, kind: j.kind, title: j.title, status: j.status, started: j.startedAt, ended: j.endedAt };
    }
    return {
      id: c.id, name: c.name, purpose: c.purpose, created: c.createdAt, cwd: c.shell.cwd,
      wins: (c.openWins || []).map(w => w.app),
      jobs: jobs
    };
  }
  function liveMachines(){
    return containers.list().filter(c => !c.conv || c.conv === state.activeId);
  }
  function livePush(){
    if (!liveNet || !liveNet.status().conv) return;
    liveNet.announce(liveMachines().map(liveSummary));
  }
  let liveTimer = null;
  function livePushSoon(){
    if (liveTimer) return;
    liveTimer = setTimeout(() => { liveTimer = null; livePush(); renderLiveBadge(); }, 400);
  }
  function liveOn(ev){
    if (!liveNet || !ev) return;
    if (ev.type === "container-job" && ev.container && ev.job) {
      if (ev.job.status === "running") liveNet.claim(ev.container.id, ev.job.id);
      else liveNet.release(ev.container.id, ev.job.id, ev.job.status);
      livePushSoon();
    } else if (ev.type === "container-created" || ev.type === "container-removed" || ev.type === "container-removing" || ev.type === "container-status") {
      livePushSoon();
    }
  }
  // A job whose running tab went away. If this tab can take it, it does — that is
  // the whole point of the lease, and it is what makes "the container keeps
  // working" true across tabs as well as across reloads.
  function liveOrphan(ev){
    const c = containers.get(ev.cid);
    if (!c) return;
    const j = c.job(ev.jid);
    if (!j || j.promise) return;                       // we are running it ourselves
    if (j.status !== "interrupted" && j.status !== "orphaned") return;
    const agent = ev.kind === "agent" || j.kind === "agent";
    c.write("the tab that was running " + (ev.title || j.title || j.kind) + " went away", "dim");
    if (agent && (j.resumes || 0) < 3) {
      j.resumes = (j.resumes || 0) + 1;
      c.write("picking it up here", "info");
      setTimeout(() => {
        try { c.resumeJob(j.id); } catch(e){ c.write("could not resume: " + ((e && e.message) || e), "dim"); }
      }, 1500);
      toast(c.name + ": took over the job another tab left behind");
    } else {
      c.emit({ type: "container-job", job: j, container: c });
      toast(c.name + ": a job lost its tab — resume it from Jobs");
    }
    saveState();
  }
  function handleLiveEvent(ev){
    if (!ev) return;
    switch (ev.type) {
      case "live-open": livePush(); renderLiveBadge(); return;
      case "live-orphan": liveOrphan(ev); renderLiveBadge(); return;
      case "live-status":
      case "live-tabs":
      case "live-registry":
      case "live-sync":
      case "live-claim":
      case "live-taken":
        renderLiveBadge(); return;
    }
  }
  function renderLiveBadge(){
    const el = $("liveEl");
    if (!el) return;
    const info = liveNet ? liveNet.status() : { status: "off", tabs: 1, reason: "" };
    const mine = liveMachines().length;
    const idle = !info.started && info.auto === false;
    const word = info.status === "on" ? "live"
      : info.status === "connecting" ? "connecting"
      : info.status === "blocked" ? "not allowed in an embedded frame"
      : info.status === "unavailable" ? "no server here"
      : idle ? "preview — not registered"
      : "offline";
    el.hidden = false;
    el.className = "sbLive " + (info.status === "on" ? "on" : info.status === "connecting" ? "wait" : "off");
    el.textContent = (info.status === "on" ? "● " : "○ ") + word
      + (info.status === "on" && info.tabs > 1 ? " · " + info.tabs + " tabs" : "")
      + (info.status === "on" ? " · " + mine + " machine" + (mine === 1 ? "" : "s") : "");
    el.title = info.status === "on"
      ? "Machines and running jobs are registered on the server, so a reload, another tab or another device can pick this conversation's work back up. Exactly one tab holds each job; if that tab goes away the job is handed on."
      : idle
        ? "The live layer switches on in the saved version of this generator: in the editor the server is a per-document stand-in that cannot persist anything. Everything still works — machines and jobs simply are not registered outside this tab."
        : (info.reason || "The live layer is offline: everything still works in this tab, but nothing is registered outside it (a reload cannot hand a job to another tab).");
  }

  function handleContainerEvent(ev){
    if (!ev) return;
    if (desktops) { try { desktops.notify(ev); } catch(e){ console.warn("[desktop] event failed", e); } }
    if (ev.type === "container-notify") {
      const c = containers.get(ev.id);
      toast((c ? "[" + c.name + "] " : "") + (ev.notification ? ev.notification.text : ev.text || ""));
    } else if (ev.type === "container-focus") {
      if (desktops) desktops.openOverlay(ev.id);
    } else if (ev.type === "container-created") {
      scheduleMount();
      scheduleSidebar();
    } else if (ev.type === "container-open") {
      // Something asked for a window on this desktop (the container's own `open`
      // tool, or the outer agent's app action). The request sits on the
      // container; takeOpens opens it and empties the queue.
      if (desktops) { try { desktops.takeOpens(ev.id); } catch(e){ console.warn("[desktop] open failed", e); } }
    } else if (ev.type === "container-removed") {
      if (desktops) desktops.destroy(ev.id);
      scheduleSidebar();
    }
    liveOn(ev);
    scheduleStats();
  }

  // The conversation list shows how many machines a chat owns, so it has to
  // follow container churn — on the same kind of slow throttle as the cards.
  let sidebarTimer = null;
  function scheduleSidebar(){
    if (sidebarTimer) return;
    sidebarTimer = setTimeout(() => { sidebarTimer = null; renderSidebar(); }, 300);
  }

  // The card's status line has to keep up with jobs, but reading it on every
  // container event would hammer the layout, so it rides a slow throttle.
  let statTimer = null;
  function scheduleStats(){
    if (statTimer) return;
    statTimer = setTimeout(() => {
      statTimer = null;
      if (!desktops) return;
      for (const el of messagesEl.querySelectorAll("[data-stat]")) {
        const m = desktops.machines.get(el.dataset.stat);
        if (m) el.textContent = m.statLine();
      }
    }, 450);
  }

  function dtAction(act, id){
    const c = containers.get(id);
    if (!c) return;
    if (!desktops) return;
    if (act === "focus") desktops.openOverlay(id);
    else if (act === "shot") desktops.shotToFile(id);
    else {
      const app = act.replace(/^app-/, "");
      desktops.openApp(id, app);
    }
  }

  // One user message, or one whole agent run (thought → tool → thought → … → answer),
  // is a single turn: one avatar, one action row at the end.
  function groupTurns(msgs){
    const groups = [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === "user") { groups.push({ kind: "user", start: i, end: i, items: [m] }); continue; }
      let g = groups[groups.length - 1];
      if (!g || g.kind === "user") { g = { kind: "aide", start: i, end: i, items: [] }; groups.push(g); }
      g.items.push(m); g.end = i;
    }
    return groups;
  }

  function lastAssistant(items){
    for (let i = items.length - 1; i >= 0; i--) if (items[i].role === "assistant") return items[i];
    return null;
  }

  function buildTurn(g){
    const wrap = mk("div", "msg " + (g.kind === "user" ? "user" : "assistant"));
    wrap.dataset.idx = g.start;
    wrap.dataset.end = g.end;
    const av = mk("div", "av", g.kind === "user" ? "U" : "L");
    const bubble = mk("div", "bubble");
    if (g.kind === "user") {
      const m = g.items[0];
      wrap.dataset.mid = m.id;
      if (m.who) bubble.appendChild(mk("div", "userWho", m.who));
      if (m.image && m.image.path) {
        const url = assetUrl(m.image.path);
        if (url) {
          const im = mk("img", "userImg");
          im.src = url; im.alt = m.image.label || "attached image"; im.loading = "lazy";
          im.title = m.image.path;
          bubble.appendChild(im);
        } else if (m.image.label) bubble.appendChild(mk("div", "userImgGone", "image: " + m.image.label));
      }
      if (m.content) bubble.appendChild(mk("div", "userText", m.content));
      bubble.appendChild(actionsRow(m, g));
    } else {
      g.items.forEach((m, k) => {
        if (m.role === "tool") { bubble.appendChild(toolCardNode(m)); return; }
        if (m.role === "note") { bubble.appendChild(noteNode(m)); return; }
        if (m.error) { bubble.appendChild(mk("div", "msgErr", m.content || "Request failed.")); return; }
        const md = mk("div", "md");
        md.innerHTML = renderMarkdown(visibleAssistantText(m.content), { resolveAsset });
        bubble.appendChild(md);
        if (!k) wrap._md = md;
      });
      const tail = g.items[g.items.length - 1];
      if (tail && tail.id) wrap.dataset.mid = tail.id;
      const last = lastAssistant(g.items);
      if (last && !last.error) {
        bubble.appendChild(actionsRow(last, g));
        if (last.prompt) {
          const d = mk("details", "inspect");
          const s = mk("summary", null, "view prompt sent · " + fmtTok(countTokens(last.prompt)) + " tokens");
          const p = mk("pre");
          p.textContent = last.prompt;
          d.appendChild(s); d.appendChild(p);
          bubble.appendChild(d);
        }
      }
    }
    wrap.appendChild(av); wrap.appendChild(bubble);
    wrap._bubble = bubble;
    return wrap;
  }

  function renderMessages(){
    const c = activeConvo();
    messagesEl.innerHTML = "";
    if (!c.messages.length) {
      messagesEl.appendChild(welcomeNode());
    } else {
      const t = mk("div", "thread");
      groupTurns(c.messages).forEach(g => t.appendChild(buildTurn(g)));
      messagesEl.appendChild(t);
    }
    $("topTitleEl").textContent = convoTitle(c);
    const nUser = c.messages.filter(m => m.role === "user").length;
    $("topSubEl").textContent = !nUser ? "LapseAI responds to anything" :
      (nUser + (nUser === 1 ? " message" : " messages") + " · " + vfs.size().files + " files in workspace");
    $("brandNameEl").textContent = CFG.name || "LapseAI";
    $("brandTagEl").textContent = CFG.tagline || "";
    updateContext();
    scrollDown(true);
    mountDesktops();
  }

  function welcomeNode(){
    const w = mk("div", "welcome");
    w.innerHTML = '<div class="bigGlyph"></div>' +
      '<h1>' + escapeHtml(CFG.name || "LapseAI") + "</h1>" +
      '<p>' + escapeHtml(CFG.tagline || "") + "</p>" +
      '<div class="sub">A shell, a filesystem, a sandbox and the open web &mdash; it does the work instead of describing it.</div>';
    const chips = mk("div", "chips");
    let prompts = [];
    try { prompts = root.welcomePrompts ? root.welcomePrompts.selectAll.map(x => String(x.evaluateItem)) : []; } catch(e){}
    if (!prompts.length) prompts = ["List every file in the workspace and tell me what is in each one."];
    prompts.forEach(q => {
      const b = mk("button", "chip", q);
      b.dataset.fill = q;
      chips.appendChild(b);
    });
    w.appendChild(chips);
    return w;
  }

  // ---------------------------------------------------------------- live run
  function handleEvent(ev){
    if (!ev) return;
    if (ev.type === "assistant-start") {
      startLive(ev.message, ev.instruction);
    } else if (ev.type === "chunk") {
      streamLive(ev.text);
    } else if (ev.type === "assistant-end") {
      endLive(ev.message);
    } else if (ev.type === "tool-start") {
      startTool(ev.call, ev.step);
    } else if (ev.type === "tool-log") {
      appendToolLog(ev.text);
    } else if (ev.type === "toolProgress") {
      if (live && live.runEl) {
        const meta = live.runEl.querySelector(".tmeta");
        if (meta) meta.textContent = ev.text || "working…";
      }
    } else if (ev.type === "ask-open") {
      appendLiveAsk(ev.display);
    } else if (ev.type === "tool-end") {
      endTool(ev.message);
    } else if (ev.type === "note") {
      appendNote(ev.text);
    }
  }

  // A tool is asking the reader something right now: the interactive question
  // goes inside the card that is still running, so it is answered in place and
  // the call resumes by itself.
  function appendLiveAsk(display){
    if (!display || !live || !live.runEl) return;
    const body = live.runEl.querySelector(".tbody");
    if (!body) return;
    const card = renderAsk(display, { mk, onAnswer: (id, v) => recordAskAnswer(id, v) });
    const old = body.querySelector(".askCard");
    if (old) old.replaceWith(card); else body.appendChild(card);
    const meta = live.runEl.querySelector(".tmeta");
    if (meta) meta.textContent = "waiting for your answer…";
    live.runEl.classList.add("waiting");
    scrollDown(true);
  }

  function liveTurn(){
    const t = ensureThread();
    let node = t.lastElementChild;
    if (!node || !node.classList.contains("live")) {
      node = mk("div", "msg assistant live");
      node.appendChild(mk("div", "av", "L"));
      const b = mk("div", "bubble");
      node.appendChild(b);
      node._bubble = b;
      t.appendChild(node);
    }
    return node;
  }
  function startLive(m, instruction){
    m.prompt = instruction || m.prompt;
    const turn = liveTurn();
    const md = mk("div", "md");
    md.innerHTML = '<div class="think"><span class="tdot"></span><span class="tdot"></span><span class="tdot"></span><span class="tlabel">thinking…</span></div>';
    turn._bubble.appendChild(md);
    live = { m, node: turn, md, raf: 0, started: false };
    scrollDown(true);
  }
  function streamLive(text){
    if (!live) return;
    live.m.raw = text;
    live.m.content = text;
    if (live.md && !live.started && String(text).length) { live.started = true; live.md.innerHTML = ""; }
    if (!state.streaming) return;
    if (live.raf) return;
    live.raf = requestAnimationFrame(() => {
      // `live` can have been swapped for a bare {} by startTool (a tool call
      // that arrived before the model's message finished streaming), or nulled
      // by endLive — either way the rAF we scheduled belongs to a previous
      // message and there is nothing here to paint.
      if (!live) return;
      live.raf = 0;
      // Nothing that happens while painting may escape into the page: an
      // uncaught error thrown from a frame surfaces as the platform's "An error
      // has occurred somewhere in your code" overlay on top of a chat that is
      // still streaming. The message simply keeps the last good paint.
      try { paintLive(); }
      catch(e){ try { console.warn("[live] paint failed", e); } catch(_){} }
    });
  }
  function paintLive(){
    if (!live || !live.m) return;
    // Is the model, right now, part-way through writing a tool call? If so
    // there is nothing to execute yet, but a great deal to watch — a
    // write_file's content arrives as a growing string, and a 20 KB page
    // hidden behind a spinner for a minute looks exactly like a hang.
    const draft = peekToolCall(live.m.content, knownToolSet());
    const showDraft = !!(draft && (draft.name || draft.stream || draft.closed));
    // Repainting a 10 KB markdown document 60 times a second is what turns
    // "watch it write" into a stuttering page — the text only changes when a
    // chunk arrives, so paint on change and leave the frames alone otherwise.
    const txt = visibleAssistantText(live.m.content);
    const paintKey = txt.length + "|" + (showDraft ? 1 : 0);
    if (live.md && live.started && paintKey !== live.painted) {
      live.painted = paintKey;
      live.md.innerHTML = renderMarkdown(txt, { resolveAsset }) +
        (showDraft ? "" : '<span class="caret"></span>');
    }
    if (showDraft) renderDraft(draft); else clearDraft();
    scrollDown(false);
  }

  // The live view of a tool call that is still being streamed: name, target,
  // bytes so far, and the text itself (file content, code, or the command)
  // scrolling as it arrives. Nothing here is executed — this is a preview of the
  // call, not the call. When the message ends, `startTool` replaces it with the
  // real card and the tool actually runs.
  function renderDraft(draft){
    if (!live) return;
    if (!live.draftEl) {
      const card = mk("div", "tcard run draft");
      const head = mk("div", "thead");
      head.appendChild(toolIcon(draft.name));
      head.appendChild(mk("span", "tname", draft.name || "tool call"));
      const arg = mk("code", "targ", "");
      head.appendChild(arg);
      const meta = mk("span", "tmeta", "writing…");
      head.appendChild(meta);
      head.appendChild(mk("span", "spinner"));
      card.appendChild(head);
      const body = mk("div", "tbody");
      // What the model is writing is not the answer, and a 20 KB page arriving
      // one line at a time does not belong in the middle of a conversation. By
      // default the card says what is being written and how much of it there is;
      // the text itself is there behind the summary for anyone who wants to
      // watch it land (and is open from the start if that is what was asked for
      // in Settings).
      const watch = mk("details", "tout draftwatch");
      const sum = mk("summary", null, "");
      const pre = mk("pre", "tpre draftlog");
      watch.appendChild(sum); watch.appendChild(pre);
      if (state.showToolOutput) watch.open = true;
      body.appendChild(watch);
      card.appendChild(body);
      live.draftEl = card; live.draftArg = arg; live.draftMeta = meta;
      live.draftPre = pre; live.draftSum = sum; live.draftWatch = watch;
      live.draftLen = -1; live.draftClosed = null;
      liveTurn()._bubble.appendChild(card);
    }
    live.draftArg.textContent = argSummary(draft.name, draft.args) || draft.streamKey || "";
    const body = draft.stream || "";
    const isCmd = draft.streamKey === "cmd" || draft.streamKey === "command";
    // The body only changes when a chunk arrives: rewriting 12 KB of textContent
    // every frame for an unchanged string is pure main-thread waste.
    if (body.length === live.draftLen && draft.closed === live.draftClosed) return;
    live.draftLen = body.length; live.draftClosed = draft.closed;
    const kb = body.length < 1000 ? body.length + " B" : (body.length / 1024).toFixed(1) + " KB";
    const nLines = body ? body.split("\n").length : 0;
    live.draftMeta.textContent = draft.closed
      ? (isCmd ? "ready — running" : kb + " — running")
      : body
        ? (isCmd ? "running…" : kb + " — still writing")
        : "streaming…";
    if (isCmd) {
      live.draftSum.textContent = "the command";
      live.draftPre.textContent = body.slice(-4000) || "(waiting for the arguments…)";
    } else {
      live.draftSum.textContent = (draft.closed ? "written" : "writing") + " · " + nLines + " lines · " + kb +
        (live.draftWatch.open ? "" : " — click to watch it arrive");
      live.draftPre.textContent = (body.length > 12000 ? "…\n" + body.slice(-12000) : body) || "(waiting for the arguments…)";
    }
    live.draftPre.scrollTop = live.draftPre.scrollHeight;
  }
  function clearDraft(){
    if (!live || !live.draftEl) return;
    try { live.draftEl.remove(); } catch(e){}
    live.draftEl = null; live.draftArg = null; live.draftMeta = null; live.draftPre = null;
  }
  function endLive(m){
    clearDraft();
    if (live && live.md) {
      const txt = visibleAssistantText(m.content);
      if (!txt) live.md.remove();
      else {
        const md = mk("div", "md");
        md.innerHTML = renderMarkdown(txt, { resolveAsset });
        live.md.replaceWith(md);
      }
      live.md = null;
    }
    live = null;
    scrollDown(false);
  }

  function startTool(call, step){
    clearDraft();
    const card = mk("div", "tcard run");
    card.dataset.run = "1";
    const head = mk("div", "thead");
    const tic = toolIcon(call.name);
    tic.classList.add("spin");
    head.appendChild(tic);
    head.appendChild(mk("span", "tname", call.name));
    const arg = argSummary(call.name, call.args);
    if (arg) head.appendChild(mk("code", "targ", arg));
    head.appendChild(mk("span", "tmeta", "running…"));
    head.appendChild(mk("span", "spinner"));
    card.appendChild(head);
    const body = mk("div", "tbody");
    const pre = mk("pre", "tpre runlog");
    body.appendChild(pre);
    card.appendChild(body);
    if (!state.autoRun) {
      const row = mk("div", "approveRow");
      const yes = mk("button", "miniBtn", "Run it");
      const no = mk("button", "miniBtn danger", "Skip");
      row.appendChild(yes); row.appendChild(no);
      card.appendChild(row);
      const decide = (v) => () => { row.remove(); const r = approvalResolver; approvalResolver = null; if (r) r(v); };
      yes.addEventListener("click", decide(true), { once: true });
      no.addEventListener("click", decide(false), { once: true });
    }
    liveTurn()._bubble.appendChild(card);
    live = live || {};
    live.runEl = card;
    live.runPre = pre;
    live.runBuf = "";
    scrollDown(true);
  }
  // Live output while a tool runs. A command that prints for ten minutes must
  // not grow the DOM to match it: the log keeps the tail and says what was
  // snipped, and the finished card gets the whole thing (collapsed if long).
  const RUNLOG_MAX = 20000;
  function appendToolLog(text){
    if (!live || !live.runPre) return;
    live.runBuf = (live.runBuf || "") + (live.runBuf ? "\n" : "") + text;
    if (live.runBuf.length > RUNLOG_MAX) live.runBuf = "… (earlier output trimmed)\n" + live.runBuf.slice(-(RUNLOG_MAX - 3000));
    live.runPre.textContent = live.runBuf;
    scrollDown(false);
  }
  function endTool(m){
    if (live && live.runEl) live.runEl.replaceWith(toolCardNode(m));
    scrollDown(false);
    mountDesktops();
  }
  function appendNote(text){
    const node = noteNode({ id: rid(), role: "note", text });
    const t = ensureThread();
    const turn = t.lastElementChild;
    if (turn && turn.classList.contains("live")) turn._bubble.appendChild(node);
    else t.appendChild(node);
    scrollDown(false);
  }

  // ---------------------------------------------------------------- prompts
  function countTokens(s){
    try { return META.countTokens ? META.countTokens(s) : Math.round(String(s).length / 4); }
    catch(e){ return Math.round(String(s).length / 4); }
  }
  function buildPrompt(convo, task, toolsOn){
    return agent.serialize(convo, { toolsOn: toolsOn !== false, task });
  }
  function updateContext(){
    const c = activeConvo();
    // An image costs ~570 context tokens whatever its size, and the composer's
    // attachment is not in the transcript yet — so it is counted here.
    const n = countTokens(buildPrompt(c, "", state.toolsOn)) + (attachment ? 570 : 0);
    $("ctxTextEl").textContent = fmtTok(n) + " tokens" + (attachment ? " + image" : "");
    $("modeTextEl").textContent = running ? "working…" : (state.toolsOn ? "agent mode" : "chat mode") + " · " + (state.length || "detailed");
    const s = vfs.size();
    const st = $("drStorageEl");
    if (st) st.textContent = s.files + " files · " + fmtBytes(s.bytes);
    const dt = $("drTokensEl");
    if (dt) dt.textContent = n.toLocaleString();
    const turns = $("drTurnsEl");
    if (turns) turns.textContent = c.messages.length.toLocaleString() + (c.summary ? " (includes an old summary)" : "");
  }

  // ---------------------------------------------------------------- sidebar
  function renderSidebar(){
    convoListEl.innerHTML = "";
    state.convos.slice().sort((a, b) => b.ts - a.ts).forEach(c => {
      const item = mk("div", "convoItem" + (c.id === state.activeId ? " on" : ""));
      item.dataset.id = c.id;
      item.title = "Double-click to rename";
      item.appendChild(mk("div", "t", convoTitle(c)));
      const owned = containers.list().filter(x => x.conv && x.conv === c.id);
      if (owned.length) {
        const badge = mk("span", "boxes", "▨ " + owned.length);
        badge.title = owned.map(x => x.name).join(", ");
        item.appendChild(badge);
      }
      const d = mk("button", "del", "✕");
      d.title = "Delete";
      item.appendChild(d);
      convoListEl.appendChild(item);
    });
    // Every machine this chat owns gets a row, so the desktop inside it is one
    // click away even when the card that created it has scrolled out of the
    // transcript — otherwise a container's apps are only reachable by scrolling
    // back to the tool call that made it, which is how "the apps aren't real"
    // gets reported.
    const mine = containers.list().filter(x => !x.conv || x.conv === state.activeId);
    const mLabel = $("machineLabelEl"), mList = $("machineListEl");
    if (mLabel) mLabel.hidden = !mine.length;
    if (mList) {
      mList.innerHTML = "";
      mine.forEach(box => {
        const row = mk("div", "machineItem");
        row.title = "Open " + box.name + "'s desktop";
        row.appendChild(mk("span", "miDot"));
        const txt = mk("div", "miText");
        txt.appendChild(mk("b", "miName", box.name));
        let files = "";
        try { files = box.fs.list().length + " files"; } catch(e){}
        txt.appendChild(mk("span", "miSub", (box.purpose || "container") + (files ? " · " + files : "")));
        row.appendChild(txt);
        row.appendChild(mk("span", "miGo", "open ▸"));
        row.addEventListener("click", () => {
          appEl.classList.remove("nav");
          if (desktops) desktops.openOverlay(box.id);
        });
        mList.appendChild(row);
      });
    }
    const s = vfs.size();
    const w = $("wsStatEl");
    if (w) w.textContent = s.files + " files · " + fmtBytes(s.bytes);
    renderLiveBadge();
  }

  // ---------------------------------------------------------------- running
  function setBusy(on){
    running = on;
    sendBtn.disabled = on;
    stopBtn.style.display = on ? "block" : "none";
    updateContext();
  }

  async function send(text){
    text = String(text || "").trim();
    const img = attachment;
    if (!text && !img) return;
    if (running) return;
    const c = activeConvo();
    const explicitAgent = /^[/!]/.test(text);
    if (explicitAgent) text = text.slice(1).trim();
    const um = { id: rid(), role: "user", content: text, ts: Date.now() };
    // The picture goes with the message that asked about it (agent.js attaches
    // the newest image to the next model call, once).
    if (img) um.image = { bytes: img.bytes, mime: img.mime, label: img.label, path: img.path };
    c.messages.push(um);
    c.ts = Date.now();
    if (!c.renamed && !c.messages.some(m => m.role === "assistant") && state.autoTitle && text) c.title = titleFrom(text);
    composerInput.value = "";
    autoGrow();
    setAttachment(null);
    renderMessages();
    renderSidebar();
    saveState();
    await runAgent(c);
  }

  async function runAgent(c, o){
    o = o || {};
    setBusy(true);
    runConvo = c;
    signal = { aborted: false };
    const t = ensureThread();
    if (t) scrollDown(true);
    let res;
    try {
      res = await agent.run(c, {
        signal,
        toolsOn: state.toolsOn,
        autoApprove: state.autoRun,
        startWith: CFG.startWith || "LapseAI:",
        stopSequences: state.toolsOn ? [] : (CFG.stopSequences || []),
        windows: Math.max(1, +state.stepWindows || +CFG.stepWindows || 20),
        pauseHidden: state.pauseHidden !== false,
        approve: (call, step) => new Promise(resolve => {
          if (signal && signal.aborted) return resolve(false);
          approvalResolver = resolve;
        })
      });
    } catch(e){
      c.messages.push({ id: rid(), role: "note", text: "Run failed: " + ((e && e.message) || e) });
      console.warn("agent run failed", e);
      res = { error: true };
    }
    currentGen = null;
    signal = null;
    runConvo = null;
    setBusy(false);
    live = null;
    // A question still on screen when the run ends (it was stopped, or the model
    // gave up) gets settled so its card never says "waiting" forever.
    settleOpenAsks();
    renderMessages();
    renderSidebar();
    saveState();
    if (!res || res.error) return;
    if (res.stopped) return;
    refreshConversationStats();
  }

  function stop(){
    if (signal) signal.aborted = true;
    if (currentGen && currentGen.stop) { try { currentGen.stop(); } catch(e){} }
    // A question that is on screen has a tool call waiting on it; stopping must
    // release that call or the run can never end.
    if (settleOpenAsks()) renderMessages();
    toast("Stopped");
  }

  function regenerate(){
    if (running) return;
    const c = activeConvo();
    let lastUser = -1;
    for (let i = c.messages.length - 1; i >= 0; i--) if (c.messages[i].role === "user") { lastUser = i; break; }
    if (lastUser === -1) return;
    if (c.messages.length - 1 > lastUser) c.messages.splice(lastUser + 1);
    renderMessages(); saveState();
    runAgent(c);
  }

  // Nothing is ever folded away behind the user's back: the conversation they
  // see is the conversation the model gets, in full, every time. There used to
  // be a token-budget compaction pass here that replaced old turns with a terse
  // summary the moment the prompt passed a soft "ideal" size — which is exactly
  // how an agent ends up forgetting the job halfway through and answering in
  // two vague sentences. It is gone.
  function refreshConversationStats(){
    updateContext();
  }

  // ---------------------------------------------------------------- dock
  // The dock belongs to the conversation, not to the app. Each chat remembers
  // where its file manager was looking, which file was selected, and its own
  // terminal scrollback — so switching chats swaps the whole side panel instead
  // of carrying one chat's session into another.
  function convoDock(c){
    if (!c) return null;
    // The chat's own workspace folder, if it has one (see createConvo).
    const ws = (c.workdir && typeof c.workdir === "string") ? c.workdir : "";
    if (!c.cwd || typeof c.cwd !== "string") c.cwd = ws || "/";
    if (!Array.isArray(c.termOut)) c.termOut = [];
    if (!Array.isArray(c.termHist)) c.termHist = [];
    if (typeof c.filesDir !== "string" || !c.filesDir) c.filesDir = ws || "/";
    if (c.filesSel === undefined) c.filesSel = null;
    if (typeof c.termHistIdx !== "number") c.termHistIdx = -1;
    return c;
  }
  function stashDock(){
    const c = convoDock(activeConvo());
    if (!c) return;
    c.cwd = convoShell(c).cwd || "/";
    c.filesSel = fmSel;
    if (fm) { try { c.filesDir = fm.cwd(); } catch(e){} }
  }
  function restoreDock(c){
    convoDock(c);
    termSeed(c);
    // A folder or cwd this chat remembers can be gone (the agent deleted it, or
    // the workspace was wiped); fall back to the chat's own workspace folder, or
    // to the root, rather than toasting an error every time the chat is opened.
    const home = (c.workdir && vfs.exists(c.workdir) && vfs.isDir(c.workdir)) ? c.workdir : "/";
    const dir = (c.filesDir && vfs.exists(c.filesDir) && vfs.isDir(c.filesDir)) ? c.filesDir : home;
    const cwd = (c.cwd && vfs.exists(c.cwd) && vfs.isDir(c.cwd)) ? c.cwd : home;
    c.filesDir = dir; c.cwd = cwd;
    const sh = convoShell(c);
    sh.cwd = cwd;
    sh.env.PWD = cwd;
    termPrompt();
    termRender();
    fmSel = c.filesSel || null;
    if (fm) {
      try { fm.go(dir, { keep: true }); } catch(e){}
      if (fmSel && vfs.exists(fmSel)) { try { fm.select(fmSel); } catch(e){} }
    }
    renderFileView();
  }
  function openDock(tab){
    state.dock = true; state.tab = tab || state.tab || "files";
    appEl.classList.add("dock-open");
    dockEl.hidden = false;
    [...dockEl.querySelectorAll(".dockTab")].forEach(b => b.classList.toggle("on", b.dataset.tab === state.tab));
    [...dockEl.querySelectorAll(".dockPane")].forEach(p => p.hidden = p.dataset.pane !== state.tab);
    $("dockCloseBtn").hidden = false;
    if (state.tab === "files") { mountFiles(); if (fm) fm.refresh(); }
    if (state.tab === "terminal") setTimeout(() => termInput.focus(), 40);
    if (state.tab === "about") mountAbout();
    saveState();
  }
  function closeDock(keepPref){
    if (!keepPref) state.dock = false;
    appEl.classList.remove("dock-open");
    dockEl.hidden = true;
    if (!keepPref) saveState();
  }

  // ----------------------------------------------------------------- about
  // The About pane: what this thing is (the same manual the AI is given), the
  // real numbers, and the public feedback stream. The comments plugin is a
  // heavy embed, so it is only mounted the first time the pane is opened.
  let aboutMounted = false, commentsMounted = false;
  function aboutFacts(){
    let files = 0, bytes = 0;
    try { const s = vfs.size(); files = s.files; bytes = s.bytes; } catch(e){}
    let machines = 0;
    try { machines = containers.list().length; } catch(e){}
    let nTools = 0;
    try { nTools = tools.list().length; } catch(e){}
    return [
      ["shell", "POSIX-ish, with npm install"],
      ["filesystem", files + " file" + (files === 1 ? "" : "s") + " · " + Math.round(bytes / 1024) + " KB"],
      ["machines", machines + " container" + (machines === 1 ? "" : "s")],
      ["tools", nTools + " built in · add your own in Settings"],
      ["storage", "this browser only — nothing uploaded"]
    ];
  }
  function mountAbout(){
    if (!aboutMounted) {
      aboutMounted = true;
      const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
      set("aboutNameEl", CFG.name || "LapseAI");
      set("aboutTagEl", CFG.tagline || "");
      set("aboutBlurbEl", ABOUT_BLURB);
      const facts = $("aboutFactsEl");
      if (facts) {
        facts.innerHTML = "";
        for (const [k, v] of aboutFacts()) {
          const row = mk("div", "aboutFact");
          row.appendChild(mk("span", "aboutFactK", k));
          row.appendChild(mk("b", "aboutFactV", v));
          facts.appendChild(row);
        }
      }
      const man = $("aboutManualEl");
      if (man) { man.innerHTML = renderMarkdown(LAPSE_MANUAL); }
      const link = $("aboutPageLinkEl");
      if (link) link.href = "https://perchance.org/" + (window.generatorName || "");
      const copyBtn = $("aboutCopyLinkBtn");
      if (copyBtn) copyBtn.addEventListener("click", () => {
        copyText("https://perchance.org/" + (window.generatorName || ""));
        toast("share link copied");
      });
    }
    mountComments();
  }
  async function mountComments(){
    if (commentsMounted) return;
    const ctn = $("commentsCtnEl");
    if (!ctn) return;
    if (!env.comments) {
      ctn.innerHTML = "";
      ctn.appendChild(mk("p", "hint", "The comments plugin did not load — feedback is unavailable right now."));
      return;
    }
    commentsMounted = true;
    try {
      const opts = env.commentOptions || { channel: "lapseai-feedback", height: 540, forceColorScheme: "dark" };
      const v = env.comments(opts);
      const html = (v && typeof v.then === "function") ? await v : v;
      ctn.innerHTML = (html == null ? "" : String(html));
      hydrateMarkdown(ctn);
    } catch(e){
      commentsMounted = false;
      ctn.innerHTML = "";
      ctn.appendChild(mk("p", "hint", "feedback could not load: " + ((e && e.message) || e)));
    }
  }

  // ---------------------------------------------------------------- files
  // The Files pane is the same file manager the container desktop mounts
  // (src/apps/files.js): search, copy/cut/paste, rename, the ... row menu,
  // multi-select, drag-and-drop onto folders, keyboard, properties.
  let fm = null;
  let fmSel = null;

  function renderFileView(path){
    if (path !== undefined) fmSel = path;
    fileViewEl.innerHTML = "";
    const p = fmSel;
    if (!p || !vfs.exists(p) || vfs.isDir(p)) {
      fileViewEl.appendChild(mk("div", "fempty", p ? basenameOf(p) + " is a folder — open it above" : "select a file"));
      return;
    }
    const st = vfs.stat(p);
    const bar = mk("div", "fvHead");
    bar.appendChild(mk("b", null, basenameOf(p)));
    bar.appendChild(mk("span", "fvMeta", fmtBytes(st.size) + " · " + (st.mime || "?")));
    const btns = mk("div", "fvBtns");
    const bdl = mk("button", "miniBtn", "download");
    bdl.addEventListener("click", () => downloadBlob(vfs.readBytes(p), basenameOf(p), st.mime));
    btns.appendChild(bdl);
    bar.appendChild(btns);
    fileViewEl.appendChild(bar);

    const mime = st.mime || guessMime(p);
    if (mime.startsWith("image/") || /\.svg$/i.test(p)) {
      const url = assetUrl(p);
      if (url) {
        const fig = mk("figure", "imgwrap");
        const img = mk("img", "md-img");
        img.src = url;
        fig.appendChild(img);
        fileViewEl.appendChild(fig);
      }
    }
    if (isTextPath(p) || /json|javascript|plain|markdown|csv|xml/.test(mime)) {
      const ta = mk("textarea", "fileEdit");
      ta.spellcheck = false;
      ta.value = vfs.readText(p);
      fileViewEl.appendChild(ta);
      const row = mk("div", "fvBtns");
      const save = mk("button", "miniBtn", "save");
      save.addEventListener("click", async () => {
        try {
          await vfs.write(p, ta.value, { mime: st.mime });
          toast("saved " + basenameOf(p));
          if (fm) fm.refresh();
          if (/\.(svg|html?)$/i.test(p)) renderFileView();
        } catch(e){ toast(e.message); }
      });
      const dl = mk("button", "miniBtn", "download");
      dl.addEventListener("click", () => downloadText(ta.value, basenameOf(p)));
      row.appendChild(save); row.appendChild(dl);
      row.appendChild(mk("span", "fvMeta", ta.value.split("\n").length + " lines"));
      fileViewEl.appendChild(row);
    } else if (!mime.startsWith("image/")) {
      fileViewEl.appendChild(mk("div", "fempty", "binary file — download it, or process it with the shell/js tool"));
    }
  }

  function mountFiles(){
    if (fm) return fm;
    const host = $("fileMgrEl");
    if (!host) return null;
    fm = createFileManager({
      fs: vfs,
      cls: "fmg",
      cwd: (convoDock(activeConvo()) || {}).filesDir || "/",
      toast: (m) => toast(m),
      confirm: (o) => confirmBox(fileViewEl, o),
      download: (f) => { const s = vfs.stat(f); downloadBlob(vfs.readBytes(f), basenameOf(f), s && s.mime); },
      onSelect: (paths) => { const p = paths.length === 1 ? paths[0] : null; if (p !== fmSel) renderFileView(p); },
      onOpen: (f) => renderFileView(f),
      onChange: () => saveState(),
      onRenamed: (from, to) => { if (fmSel === from) fmSel = to; },
      onTerminal: (dir) => { openDock("terminal"); termInput.value = "cd " + dir + " && ls"; setTimeout(() => termInput.focus(), 50); }
    });
    host.appendChild(fm.el);
    return fm;
  }

  // ---------------------------------------------------------------- terminal
  // The scrollback and the command history live on the conversation, so each
  // chat's terminal is genuinely its own.
  function termPrompt(){
    const cwd = convoShell(activeConvo()).cwd || "/";
    const p = cwd === "/" ? "~" : "~" + cwd;
    termPromptEl.textContent = "lapse:" + p + "$";
  }
  function termSeed(c){
    if (!c || c.greeted) return;
    c.greeted = true;
    if (!c.termOut.length) {
      c.termOut.push({ t: "LapseAI shell — the filesystem below is the one the agent uses. Type `help` for commands.", cls: "info" });
      c.termOut.push({ t: "", cls: "info" });
    }
  }
  function termRender(){
    const c = convoDock(activeConvo());
    termOutEl.innerHTML = "";
    if (c) for (const l of c.termOut) {
      const line = mk("div", "tline" + (l.cls ? " " + l.cls : ""));
      line.textContent = l.t;
      termOutEl.appendChild(line);
    }
    termOutEl.scrollTop = termOutEl.scrollHeight;
  }
  function termWrite(text, cls){
    const c = convoDock(activeConvo());
    if (c) {
      c.termOut.push({ t: text, cls: cls || "" });
      if (c.termOut.length > 500) c.termOut.splice(0, c.termOut.length - 500);
    }
    const line = mk("div", "tline" + (cls ? " " + cls : ""));
    line.textContent = text;
    termOutEl.appendChild(line);
    termOutEl.scrollTop = termOutEl.scrollHeight;
  }
  async function termRun(cmd){
    cmd = String(cmd || "");
    const c = convoDock(activeConvo());
    const sh = convoShell(activeConvo());
    const cwd = sh.cwd || "/";
    termWrite(cwd === "/" ? "~$ " + cmd : "~" + cwd + "$ " + cmd, "cmd");
    if (!cmd.trim()) return;
    if (c) {
      c.termHist.push(cmd);
      if (c.termHist.length > 300) c.termHist.splice(0, c.termHist.length - 300);
      c.termHistIdx = -1;
    }
    let r;
    try { r = await sh.run(cmd); }
    catch(e){ termWrite((e && e.message) || String(e), "err"); return; }
    if (r.clear) { if (c) c.termOut = []; termOutEl.innerHTML = ""; saveState(); return; }
    if (r.stdout) termWrite(r.stdout.replace(/\n$/, ""), "out");
    if (r.stderr) termWrite(r.stderr.replace(/\n$/, ""), "err");
    if (c) c.cwd = sh.cwd || "/";
    termPrompt();
    if (state.tab === "files") { mountFiles(); if (fm) fm.refresh(); }
    saveState();
  }

  // ---------------------------------------------------------------- settings
  function renderCustomTools(){
    customToolsEl.innerHTML = "";
    if (!state.customTools.length) customToolsEl.appendChild(mk("div", "fempty", "no custom tools yet"));
    state.customTools.forEach((t, i) => {
      const card = mk("div", "ctool");
      const head = mk("div", "ctoolHead");
      const nameIn = mk("input", "miniInput");
      nameIn.placeholder = "name"; nameIn.value = t.name || "";
      nameIn.addEventListener("input", () => { t.name = nameIn.value.replace(/[^\w-]/g, ""); saveState(); });
      const argsIn = mk("input", "miniInput");
      argsIn.placeholder = "args hint"; argsIn.value = t.args || "";
      argsIn.addEventListener("input", () => { t.args = argsIn.value; saveState(); });
      const en = mk("input"); en.type = "checkbox"; en.checked = t.enabled !== false;
      en.title = "enabled";
      en.addEventListener("change", () => { t.enabled = en.checked; saveState(); });
      const del = mk("button", "miniBtn danger", "✕");
      del.addEventListener("click", () => { state.customTools.splice(i, 1); saveState(); renderCustomTools(); });
      head.appendChild(nameIn); head.appendChild(argsIn); head.appendChild(en); head.appendChild(del);
      const desc = mk("input", "miniInput wide");
      desc.placeholder = "what it does (the agent reads this)";
      desc.value = t.desc || "";
      desc.addEventListener("input", () => { t.desc = desc.value; saveState(); });
      const code = mk("textarea", "fileEdit ctoolCode");
      code.spellcheck = false;
      code.placeholder = "// args is available; use console.log / return\n// fs.readFile('/a.txt'), await import('https://esm.sh/...')";
      code.value = t.code || "";
      code.addEventListener("input", () => { t.code = code.value; saveState(); });
      card.appendChild(head); card.appendChild(desc); card.appendChild(code);
      customToolsEl.appendChild(card);
    });
  }

  function markTemplate(){ return defaultSystemPrompt().trim(); }

  function bindSettings(){
    const sysIn = $("sysPromptInput");
    sysIn.value = state.systemPrompt || defaultSystemPrompt();
    $("saveSystemBtnEl").addEventListener("click", () => {
      const v = sysIn.value;
      state.systemPrompt = v.trim() && v.trim() !== markTemplate() ? v : null;
      saveState(); updateContext();
      toast("instructions saved");
    });
    $("resetSystemBtnEl").addEventListener("click", () => {
      state.systemPrompt = null;
      sysIn.value = defaultSystemPrompt();
      saveState(); updateContext();
      toast("reset");
    });
    const bind = (id, key, type) => {
      const el = $(id);
      if (!el) return;
      if (type === "check") el.checked = !!state[key]; else el.value = state[key];
      el.addEventListener("change", () => {
        state[key] = type === "check" ? el.checked : (type === "num" ? +el.value : el.value);
        saveState(); updateContext(); renderMessages();
      });
    };
    bind("toolsOnToggle", "toolsOn", "check");
    bind("autoRunToggle", "autoRun", "check");
    bind("streamToggle", "streaming", "check");
    bind("showToolOutputToggle", "showToolOutput", "check");
    bind("autoTitleToggle", "autoTitle", "check");
    bind("maxStepsInput", "maxSteps", "num");
    bind("stepWindowsInput", "stepWindows", "num");
    bind("maxNudgesInput", "maxNudges", "num");
    bind("keepGoingToggle", "keepGoing", "check");
    bind("pauseHiddenToggle", "pauseHidden", "check");
    const lenWrap = $("lengthBtnsEl");
    if (lenWrap) {
      LENGTHS.forEach(l => {
        const b = mk("button", "miniBtn", l.label);
        b.dataset.len = l.id;
        b.title = l.hint;
        b.addEventListener("click", () => { state.length = l.id; syncLengthUI(); saveState(); updateContext(); });
        lenWrap.appendChild(b);
      });
    }
    const cusIn = $("lengthCustomInput");
    if (cusIn) {
      cusIn.addEventListener("change", () => { state.lengthCustom = cusIn.value; saveState(); updateContext(); });
    }
    const pillEl = $("lengthPillEl");
    if (pillEl) pillEl.addEventListener("click", cycleLength);
    $("addToolBtn").addEventListener("click", () => {
      state.customTools.push({ name: "my_tool", desc: "", args: "", code: "", enabled: true });
      saveState(); renderCustomTools();
    });
    $("exportAllBtnEl").addEventListener("click", () => {
      downloadBlob(JSON.stringify(state, null, 2), "lapseai.json", "application/json");
      toast("exported");
    });
    $("importBtnEl").addEventListener("click", () => {
      const inp = mk("input"); inp.type = "file"; inp.accept = ".json,application/json";
      inp.addEventListener("change", () => {
        const f = inp.files[0];
        if (!f) return;
        const rd = new FileReader();
        rd.onload = async () => {
          try {
            const d = JSON.parse(rd.result);
            if (d && Array.isArray(d.convos)) {
              state = Object.assign(state, d);
              if (!state.convos.length) state.convos.push(await createConvo());
              if (!findConvo(state.activeId)) state.activeId = state.convos[0].id;
              shells.clear();
              saveState(); renderSidebar(); renderMessages(); renderCustomTools(); bindSettingsValues();
              restoreDock(activeConvo());
              toast("imported");
            } else toast("not a LapseAI export");
          } catch(e){ toast("import failed"); }
        };
        rd.readAsText(f);
      });
      inp.click();
    });
    $("wipeBtnEl").addEventListener("click", async () => {
      if (!await confirmBox(document.body, { title: "wipe everything?", body: "Every conversation, setting, container and file stored in this browser is removed. There is no undo.", danger: true, okLabel: "wipe it all" })) return;
      const keepTools = [];
      state = Object.assign({}, DEFAULTS, { convos: [], customTools: keepTools });
      state.convos.push(await createConvo());
      state.activeId = state.convos[0].id;
      shells.clear();
      await KV.set("state", state).catch(() => {});
      for (const c of [...containers.list()]) { try { await containers.remove(c.id); } catch(e){} }
      try { await vfs.clearAll(); } catch(e){}
      saveState();
      renderSidebar(); renderMessages(); mountFiles(); restoreDock(state.convos[0]); renderCustomTools(); bindSettingsValues();
      toast("everything deleted");
    });
  }
  function bindSettingsValues(){
    const set = (id, key, type) => {
      const el = $(id);
      if (!el) return;
      if (type === "check") el.checked = !!state[key]; else el.value = state[key];
    };
    set("toolsOnToggle", "toolsOn", "check");
    set("autoRunToggle", "autoRun", "check");
    set("streamToggle", "streaming", "check");
    set("showToolOutputToggle", "showToolOutput", "check");
    set("autoTitleToggle", "autoTitle", "check");
    set("maxStepsInput", "maxSteps", "num");
    set("stepWindowsInput", "stepWindows", "num");
    set("maxNudgesInput", "maxNudges", "num");
    set("keepGoingToggle", "keepGoing", "check");
    set("pauseHiddenToggle", "pauseHidden", "check");
    const cusIn = $("lengthCustomInput");
    if (cusIn) cusIn.value = state.lengthCustom || "";
    syncLengthUI();
  }

  // ---------------------------------------------------------------- events
  function bind(){
    $("newChatBtn").addEventListener("click", async () => {
      if (running) stop();
      const c = await createConvo();
      state.convos.push(c);
      activateConvo(c.id);
      composerInput.focus();
    });
    $("menuBtn").addEventListener("click", () => appEl.classList.toggle("nav"));
    $("backdropEl").addEventListener("click", () => {
      // On a narrow screen the backdrop belongs to whichever drawer is open: the
      // dock if it is up (it is the one that lies across the conversation), else
      // the navigation sidebar.
      if (appEl.classList.contains("dock-open") && window.innerWidth <= 900) { closeDock(); return; }
      appEl.classList.remove("nav");
    });

    sendBtn.addEventListener("click", () => send(composerInput.value));
    stopBtn.addEventListener("click", stop);
    bindAttach();
    composerInput.addEventListener("input", autoGrow);
    composerInput.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
        e.preventDefault();
        send(composerInput.value);
      }
    });
    $("regenBtnEl").addEventListener("click", regenerate);
    $("clearBtnEl").addEventListener("click", () => {
      const c = activeConvo();
      c.messages = []; c.summary = ""; c.title = "New conversation";
      renderMessages(); renderSidebar(); saveState();
    });
    $("exportChatBtnEl").addEventListener("click", () => {
      const c = activeConvo();
      const lines = ["# " + convoTitle(c), ""];
      c.messages.forEach(m => {
        if (m.error || m.role === "note") return;
        if (m.role === "user") lines.push("**You:**", "", m.content, "");
        else if (m.role === "assistant") lines.push("**LapseAI:**", "", m.content, "");
        else if (m.role === "tool") lines.push("<details><summary>tool · " + m.name + "</summary>", "", "```", m.text || "", "```", "", "</details>", "");
      });
      downloadText(lines.join("\n"), "lapseai-chat.md", "text/markdown");
      toast("exported");
    });

    messagesEl.addEventListener("click", e => {
      const dt = e.target.closest("[data-dt-act]");
      if (dt) { dtAction(dt.dataset.dtAct, dt.dataset.dtId); return; }
      const fill = e.target.closest("[data-fill]");
      if (fill) { composerInput.value = fill.dataset.fill; autoGrow(); composerInput.focus(); return; }
      const open = e.target.closest("[data-open-path]");
      if (open) {
        const p = normPath(open.dataset.openPath);
        openDock("files");
        mountFiles();
        if (fm) fm.select(p);
        renderFileView(p);
        return;
      }
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const idx = +b.dataset.idx, end = b.dataset.end == null ? idx : +b.dataset.end;
      const act = b.dataset.act, c = activeConvo();
      const m = c.messages[idx];
      if (!m) return;
      if (act === "copy") {
        const text = c.messages.slice(idx, end + 1)
          .filter(x => x.role === "assistant" || x.role === "user")
          .map(x => (x.role === "assistant" ? visibleAssistantText(x.content) : (x.content || x.text || "")))
          .filter(Boolean).join("\n\n");
        copyText(text);
      }
      else if (act === "retry") regenerate();
      else if (act === "delete") { c.messages.splice(idx, end - idx + 1); renderMessages(); saveState(); }
      else if (act === "edit") {
        const el = messagesEl.querySelector('[data-idx="' + idx + '"] .bubble');
        if (!el) return;
        el.innerHTML = "";
        const ta = mk("textarea", "editBox");
        ta.value = m.content;
        const row = mk("div", "actions");
        row.style.opacity = "1";
        const s = mk("button", "actBtn", "save & resend");
        const x = mk("button", "actBtn", "cancel");
        row.appendChild(s); row.appendChild(x);
        el.appendChild(ta); el.appendChild(row);
        ta.focus();
        s.addEventListener("click", () => {
          const v = ta.value.trim();
          if (!v) return;
          m.content = v;
          c.messages.splice(idx + 1);
          renderMessages(); saveState();
          runAgent(c);
        });
        x.addEventListener("click", renderMessages);
      }
    });

    convoListEl.addEventListener("click", async e => {
      const item = e.target.closest(".convoItem");
      if (!item) return;
      if (e.target.classList.contains("del")) {
        // The machines outlive the conversation that owned them: no data is thrown
        // away, they simply stop belonging to it (and show up as "other machines").
        for (const box of containers.list()) if (box.conv === item.dataset.id) box.conv = "";
        shells.delete(item.dataset.id);
        const removed = state.convos.length;
        state.convos = state.convos.filter(c => c.id !== item.dataset.id);
        if (!state.convos.length && removed) state.convos.push(await createConvo());
        if (!findConvo(state.activeId)) {
          state.activeId = state.convos[0].id;
          renderSidebar(); renderMessages();
          restoreDock(activeConvo());
          saveState();
        } else {
          renderSidebar(); saveState();
        }
        return;
      }
      activateConvo(item.dataset.id);
    });

    convoListEl.addEventListener("dblclick", async e => {
      const item = e.target.closest(".convoItem");
      if (!item) return;
      const c = findConvo(item.dataset.id);
      if (!c) return;
      const name = await ask(document.body, { title: "rename conversation", value: c.title || "", okLabel: "rename" });
      if (name == null || !name.trim()) return;
      c.title = name.trim().slice(0, 120);
      c.renamed = true;
      renderSidebar(); renderMessages(); saveState();
    });

    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        if (document.activeElement === termInput) return;
        if (running) stop();
        if (state.dock && (window.innerWidth <= 900 || dockEl.contains(document.activeElement)) && !$("sysPromptInput").contains(document.activeElement)) closeDock();
        appEl.classList.remove("nav");
      }
    });

    [...dockEl.querySelectorAll(".dockTab")].forEach(b => b.addEventListener("click", () => openDock(b.dataset.tab)));
    $("dockCloseBtn").addEventListener("click", closeDock);
    const liveEl = $("liveEl");
    if (liveEl) liveEl.addEventListener("click", () => {
      const info = liveNet.status();
      if (info.status === "on") {
        toast("live: " + info.tabs + " tab" + (info.tabs === 1 ? "" : "s") + ", " + info.machines + " machine" + (info.machines === 1 ? "" : "s") + " registered"
          + (info.held.length ? ", holding " + info.held.length + " job" + (info.held.length === 1 ? "" : "s") : ""));
        return;
      }
      if (!info.started && info.auto === false) { toast("the live layer switches on in the saved version of this generator"); return; }
      if (info.started && info.status !== "connecting") { liveNet.retry(); toast("live layer: reconnecting…"); renderLiveBadge(); return; }
      toast(info.reason || "the live layer is offline");
    });
    // Tell the server this tab is going away instead of waiting for the socket to
    // time out: it can hand the leases over immediately.
    window.addEventListener("pagehide", () => { try { liveNet.close(); } catch(e){} });
    [...document.querySelectorAll("[data-dock]")].forEach(b => b.addEventListener("click", () => {
      if (state.dock && state.tab === b.dataset.dock) closeDock(); else openDock(b.dataset.dock);
      appEl.classList.remove("nav");
    }));

    // terminal
    termInput.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        const cmd = termInput.value;
        termInput.value = "";
        termRun(cmd);
      } else if (e.key === "ArrowUp") {
        const c = convoDock(activeConvo());
        if (!c || !c.termHist.length) return;
        c.termHistIdx = c.termHistIdx === -1 ? c.termHist.length - 1 : Math.max(0, c.termHistIdx - 1);
        termInput.value = c.termHist[c.termHistIdx];
        e.preventDefault();
      } else if (e.key === "ArrowDown") {
        const c = convoDock(activeConvo());
        if (!c || c.termHistIdx === -1) return;
        c.termHistIdx++;
        if (c.termHistIdx >= c.termHist.length) { c.termHistIdx = -1; termInput.value = ""; }
        else termInput.value = c.termHist[c.termHistIdx];
        e.preventDefault();
      }
    });
    termOutEl.addEventListener("click", () => termInput.focus());

    // dock resize
    let drag = null;
    $("dockGrip").addEventListener("pointerdown", e => {
      drag = { x: e.clientX, w: dockEl.getBoundingClientRect().width };
      $("dockGrip").setPointerCapture(e.pointerId);
    });
    $("dockGrip").addEventListener("pointermove", e => {
      if (!drag) return;
      const w = Math.max(300, Math.min(window.innerWidth - 320, drag.w - (e.clientX - drag.x)));
      dockEl.style.width = w + "px";
    });
    $("dockGrip").addEventListener("pointerup", () => { drag = null; });

    // vfs changes → refresh the explorer (debounced)
    let vt = null;
    vfs.onChange = () => {
      clearTimeout(vt);
      vt = setTimeout(() => {
        if (!dockEl.hidden && state.tab === "files" && fm) fm.refresh();
        if (fmSel && !vfs.exists(fmSel)) { fmSel = null; renderFileView(null); }
      }, 250);
    };

    // Any card that references a container gets its (single, persistent) desktop
    // node moved into it — including cards rebuilt by a full re-render.
    try {
      // Only remount when the *structure* changed in a way that can orphan a
      // desktop: a message/card was added or removed. Watching every mutation
      // would retrigger on our own mount work (moving a .dt into its host,
      // taskbar clocks, monitor ticks, terminal output, …) and feed itself
      // forever. Text/attribute churn and the .dt moves we perform are ignored.
      const structural = (node) => {
        if (!node || node.nodeType !== 1) return false;
        if (node.matches(".dtHost,.msg,.thread")) return true;
        return !!node.querySelector(".dtHost,.msg,.thread");
      };
      const mo = new MutationObserver((records) => {
        let relevant = false;
        for (const r of records) {
          if (r.type !== "childList") continue;
          for (const n of r.addedNodes) if (structural(n)) { relevant = true; break; }
          if (!relevant) for (const n of r.removedNodes) if (structural(n)) { relevant = true; break; }
          if (!relevant && r.target === messagesEl) relevant = true;
          if (relevant) break;
        }
        if (!relevant) return;
        for (const h of messagesEl.querySelectorAll(".dtHost[data-container]")) {
          if (!h.querySelector(":scope > .dt")) { scheduleMount(); return; }
        }
      });
      mo.observe(messagesEl, { childList: true, subtree: true });
    } catch(e){ console.warn("[desktop] observer unavailable", e); }
  }

  // ---------------------------------------------------------------- boot
  hydrateIcons(document);
  $("brandNameEl").textContent = CFG.name || "LapseAI";
  $("brandTagEl").textContent = CFG.tagline || "";
  await loadState();
  try {
    const mod = await import("./desktop.js");
    desktops = mod.createDesktops({
      registry: containers,
      hostAsset: (p) => assetUrl(p),
      toast: (msg) => toast(msg),
      onExpand: (id, action) => {
        try { if (action === "close") desktops.closeOverlay(); else desktops.openOverlay(id); }
        catch(e){ console.warn("[desktop] expand failed", e); }
      }
    });
  } catch(e){ console.warn("[desktop] failed to load", e); }
  bindSettings();
  bindSettingsValues();
  renderCustomTools();
  bind();
  renderSidebar();
  renderMessages();
  syncPlaceholder();
  autoGrow();
  restoreDock(activeConvo());
  liveNet.join(state.activeId);
  livePush();
  if (state.dock && window.innerWidth > 900) openDock(state.tab); else closeDock();
  composerInput.focus();

  // Only react to real WIDTH changes: an on-screen keyboard fires resize too, and
  // closing the panel out from under the input the user just tapped is obnoxious.
  let lastW = window.innerWidth;
  window.addEventListener("resize", () => {
    const w = window.innerWidth;
    if (Math.abs(w - lastW) > 40) {
      lastW = w;
      if (w <= 900 && !dockEl.hidden && !dockEl.contains(document.activeElement)) closeDock(true);
      if (w > 900 && appEl.classList.contains("nav")) appEl.classList.remove("nav");
    }
    syncPlaceholder(); autoGrow();
  });

  window.LapseAI = {
    send, stop, renderMessages, runAgent,
    getState: () => state,
    vfs, tools, agent, containers,
    live: liveNet,
    shell: () => convoShell(activeConvo()),
    shells,
    files: () => fm,
    desktops: () => desktops,
    openDock, closeDock,
    restoreDock, activateConvo,
    liveEvent: (ev) => handleLiveEvent(ev),
    event: (ev) => handleEvent(ev),
    asks: { answer: recordAskAnswer, settle: settleOpenAsks, display: findAskDisplay, pending: hasPendingAsks },
    activateTool: (tabName) => openDock(tabName || "files")
  };
  return window.LapseAI;
}
