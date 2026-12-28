// The container kernel.
//
// A container is a self-contained machine that lives inside the app: its own
// filesystem subtree (/containers/<name>), its own shell, its own JS sandbox,
// its own static web server, its own agent and its own tools. Nothing in here
// touches the DOM — the desktop UI (desktop.js) renders whatever this reports
// through `emit`/`subscribe`.
//
// Jobs are the unit of work. Every job runs in the background and streams its
// output, so the chat stays free while a container builds, serves or thinks.

import { createShell } from "./shell.js";
import { createAgent, rid } from "./agent.js";
import { normPath, joinPath, dirnameOf, basenameOf, fmtBytes, isTextPath, guessMime, resolveRef } from "./vfs.js";
import { captureTarget } from "./shot.js";
import { search as webResearch, crawl as webCrawl } from "./research.js";

const MAX_JOB_OUT = 200000;
const MAX_LOG = 500;
const MAX_CHAT = 120;
const MAX_RESULT = 5000;
const PORT_BASE = 8080;

// ---------------------------------------------------------------- scoped vfs

// A view of the host filesystem rooted at `root`. Every path in and out is
// container-local ("/" is the container root).
export function scopedVfs(vfs, root, onMutate){
  root = normPath(root);
  // Anything that changes a file tells the container, so the desktop apps that
  // are showing these files (Files, Editor, Notes, Monitor) can refresh.
  const hit = () => { if (onMutate) { try { onMutate(); } catch(e){} } };
  const toHost = (p) => {
    let q = normPath(p);
    if (q === "/") return root;
    return joinPath(root, q.slice(1));
  };
  const toLocal = (h) => {
    const hp = normPath(h);
    if (hp === root) return "/";
    return hp.startsWith(root + "/") ? hp.slice(root.length) : hp;
  };
  const fix = (st) => st ? Object.assign({}, st, { path: toLocal(st.path), hostPath: st.path }) : st;
  const fixAll = (arr) => (arr || []).map(fix);
  const mine = (hostPath) => hostPath === root || hostPath.startsWith(root + "/");

  return {
    root, toHost, toLocal, fix,
    get ready(){ return vfs.ready; },
    size(){
      let bytes = 0, files = 0;
      for (const st of vfs.listDeep(root, { filesOnly: true })) { files++; bytes += st.size || 0; }
      return { bytes, files };
    },
    exists: (p) => vfs.exists(toHost(p)),
    isDir: (p) => vfs.isDir(toHost(p)),
    isFile: (p) => vfs.isFile(toHost(p)),
    stat: (p) => fix(vfs.stat(toHost(p))),
    mkdir: (p) => { hit(); return vfs.mkdir(toHost(p)); },
    write: (p, d, o) => { hit(); return vfs.write(toHost(p), d, o); },
    append: (p, t) => { hit(); return vfs.append(toHost(p), t); },
    edit: (p, f, r, o) => { hit(); return vfs.edit(toHost(p), f, r, o); },
    readBytes: (p) => vfs.readBytes(toHost(p)),
    readText: (p) => vfs.readText(toHost(p)),
    readTextLines: (p) => vfs.readTextLines(toHost(p)),
    list: (d) => fixAll(vfs.list(toHost(d || "/"))),
    listDeep: (d, o) => fixAll(vfs.listDeep(toHost(d || "/"), o)),
    treeString: (d, o) => vfs.treeString(toHost(d || "/"), o),
    find: (g, d) => fixAll(vfs.find(g, toHost(d || "/"))),
    searchText: (pat, d, o) => (vfs.searchText(pat, toHost(d || "/"), o) || []).map(h => Object.assign({}, h, { path: toLocal(h.path) })),
    rm: (p, o) => { hit(); return vfs.rm(toHost(p), o); },
    mv: (a, b) => { hit(); return vfs.mv(toHost(a), toHost(b)); },
    cp: (a, b) => { hit(); return vfs.cp(toHost(a), toHost(b)); },
    snapshot(opts){
      opts = opts || {};
      const maxBytes = opts.maxBytes || 2 * 1024 * 1024;
      const files = {}, dirs = [];
      let used = 0;
      for (const st of vfs.listDeep(root, { filesOnly: false })) {
        if (st.type === "dir") { dirs.push(toLocal(st.path)); continue; }
        if (!isTextPath(st.path) && !/json|javascript|plain|markdown|csv/.test(st.mime || "")) continue;
        let text;
        try { text = vfs.readText(st.path); } catch(e){ continue; }
        if (used + text.length > maxBytes) continue;
        used += text.length;
        files[toLocal(st.path)] = text;
      }
      return { files, dirs, truncated: used >= maxBytes };
    },
    has: mine
  };
}

// ---------------------------------------------------------------- skeleton

const motdOf = (name) => [
  name + " — a container inside LapseAI",
  "",
  "This machine is real: the files under / are yours to create, edit and run.",
  "Type `help` for the shell commands, `ls /` to look around.",
  ""
].join("\n");

const SITE_HTML = [
  "<!doctype html>",
  "<html lang=\"en\"><head><meta charset=\"utf-8\">",
  "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
  "<title>__NAME__ — served from the container</title>",
  "<link rel=\"stylesheet\" href=\"style.css\">",
  "</head><body>",
  "  <header><span class=\"dot\"></span><b>__NAME__</b><em>web server</em></header>",
  "  <main>",
  "    <h1>This page is a file.</h1>",
  "    <p>It is being served by the container's own web server out of <code>/srv/site</code>.",
  "       Edit <code>index.html</code>, reload, and the change is there — no build step, no upload.</p>",
  "    <button id=\"b\">click me</button>",
  "    <p id=\"o\">clicks: 0</p>",
  "  </main>",
  "  <script>",
  "    let n = 0;",
  "    document.getElementById(\"b\").addEventListener(\"click\", () => {",
  "      n++; document.getElementById(\"o\").textContent = \"clicks: \" + n;",
  "    });",
  "  </script>",
  "</body></html>",
  ""
].join("\n");

const SITE_CSS = [
  ":root { --bg:#0b0d12; --fg:#e7ecf5; --accent:#7dd3fc; }",
  "* { box-sizing:border-box; }",
  "body { margin:0; font:16px/1.6 ui-sans-serif,system-ui,sans-serif; background:var(--bg); color:var(--fg); padding:40px 28px; }",
  "header { display:flex; align-items:center; gap:8px; font-family:ui-monospace,monospace; font-size:13px; opacity:.85; }",
  "header .dot { width:9px; height:9px; border-radius:50%; background:#34d399; box-shadow:0 0 10px #34d399; }",
  "header em { opacity:.5; font-style:normal; }",
  "main { max-width:640px; margin:56px auto; }",
  "h1 { font-size:34px; line-height:1.15; margin:0 0 16px; }",
  "code { font-family:ui-monospace,monospace; background:#ffffff14; padding:1px 5px; border-radius:5px; }",
  "button { margin-top:18px; font:inherit; padding:9px 16px; border-radius:9px; border:1px solid #ffffff2e; background:#ffffff12; color:var(--fg); cursor:pointer; }",
  "button:hover { background:#ffffff20; }",
  "#o { font-family:ui-monospace,monospace; opacity:.7; }",
  ""
].join("\n");

function skeletonFiles(name){
  return {
    "/etc/hostname": name + "\n",
    "/etc/motd": motdOf(name),
    "/etc/os-release": ["NAME=LapseOS", "VERSION=1.0", "ID=lapseos", "PRETTY_NAME=\"LapseOS 1.0 (container)\"", "HOME_URL=https://perchance.org", ""].join("\n"),
    "/etc/containers.conf": ["[container]", "name = " + name, "shell = /bin/lsh", "webroot = /srv/site", ""].join("\n"),
    "/bin/lsh": "#!/bin/lsh\n# the container shell. `help` lists commands.\n",
    "/home/user/README.md": [
      "# " + name,
      "",
      "A container inside LapseAI. Everything here is stored in your browser with the",
      "rest of the workspace, under `/containers/" + name + "` — a container cannot see",
      "anything outside its own root, and nothing outside can be reached from in here",
      "except through the network tools.",
      "",
      "- `/srv/site` is the default web root. `serve /srv/site` puts it on localhost:8080",
      "  and the Browser app can then load it like any site.",
      "- `/home/user` is home. `/tmp` is scratch.",
      "- `/var/log` collects job output.",
      "",
      "Write code here, run it, serve it, screenshot it.",
      ""
    ].join("\n"),
    "/home/user/.profile": ["export USER=user", "export HOME=/home/user", "export SHELL=/bin/lsh", "cd /home/user", ""].join("\n"),
    "/tmp/.keep": "",
    "/.trash/.keep": "",
    "/var/log/boot.log": new Date().toISOString() + " boot: " + name + " ready\n",
    "/srv/site/index.html": SITE_HTML.replace(/__NAME__/g, name),
    "/srv/site/style.css": SITE_CSS
  };
}

// ---------------------------------------------------------------- helpers

function slugify(s){
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
}

function pushCapped(arr, item, cap){
  arr.push(item);
  if (arr.length > cap) arr.splice(0, arr.length - cap);
}

function escapeHtml(s){
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------- container

export class Container {
  constructor(o){
    this.id = o.id || rid();
    this.name = o.name;
    this.root = normPath(o.root || "/containers/" + o.name);
    this.hostVfs = o.vfs;
    this.deps = o.deps || {};
    // Identifies this browser profile; a page that reloads keeps it, another tab
    // in the same profile shares it, and a different device does not.
    this.client = o.client || "";
    this.fs = scopedVfs(o.vfs, this.root, () => this.fsChanged());
    this.createdAt = o.createdAt || Date.now();
    this.purpose = o.purpose || "";
    this.env = Object.assign({ USER: "user", HOME: "/home/user", SHELL: "/bin/lsh", HOSTNAME: this.name, PATH: "/usr/bin:/bin", PWD: "/" }, o.env || {});
    // Machines created before /usr/bin joined the default PATH still carry the
    // old "PATH: /bin" in their saved env — and that is exactly where `pkg` /
    // `npm install -g` puts program launchers. Upgrade the stale default (a
    // user-edited PATH is left alone).
    if (this.env.PATH === "/bin") this.env.PATH = "/usr/bin:/bin";
    // Restored jobs come back without their runtime handle (there is no live
    // process after a reload), so give every job the shape the live code expects
    // — an `abort` flag — or stopping a rebooted server throws.
    this.jobs = (o.jobs || []).map(j => Object.assign({ out: "", abort: { aborted: false } }, j));
    // Notices written by a previous boot ("brought the web server back up") are
    // stale the moment we load again — drop them so a handful of reloads cannot
    // turn the terminal into a wall of boot messages.
    this.log = (o.log || []).filter(l => !l.boot);
    this.chat = o.chat || [];
    this.notifications = o.notifications || [];
    this.summary = o.summary || "";
    this.seq = o.seq || 0;
    // Live watching: when on (the default), every command the agent runs and
    // every file it writes on this machine opens the matching window on the
    // desktop so the user is watching the work rather than reading about it.
    this.watch = o.watch !== false;
    // Window geometry, the windows that were open (so a reload gives the machine
    // back the way it was left), and the terminal's command history.
    this.wins = o.wins || {};
    this.openWins = Array.isArray(o.openWins) ? o.openWins : [];
    this.termHist = Array.isArray(o.termHist) ? o.termHist : [];
    // Which conversation this machine belongs to. Empty means it belongs to no
    // one in particular (a container made before conversations owned machines),
    // and those stay visible from every conversation.
    this.conv = o.conv || "";
    this.servers = [];
    this.listeners = new Set();
    this.pending = new Map();
    this.busy = Promise.resolve();
    this.pendingOpen = [];
    this.status = "idle";
    this.runner = null;
    this._assetCache = new Map();
    this.shell = createShell({ vfs: this.fs, ctx: this._shellCtx() });
    this.shell.env = Object.assign(this.shell.env, this.env);
    if (o.cwd) this.shell.cwd = o.cwd;
  }

  // ------------------------------------------------------------- plumbing
  subscribe(fn){
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(ev){
    ev = Object.assign({ id: this.id, container: this }, ev);
    for (const fn of [...this.listeners]) { try { fn(ev); } catch(e){ console.warn("[container] listener failed", e); } }
    const up = this.deps.emit;
    if (up) { try { up(ev); } catch(e){} }
  }
  touch(){ this.deps.save && this.deps.save(); this.emit({ type: "container-touch" }); }
  // A file changed: tell the desktop, but not once per file of an unzip.
  fsChanged(){
    if (this._fsT) return;
    this._fsT = setTimeout(() => { this._fsT = null; this.touch(); }, 150);
  }
  write(text, cls){
    const line = { ts: Date.now(), cls: cls || "out", text: String(text == null ? "" : text) };
    if (this._booting) line.boot = true;
    pushCapped(this.log, line, MAX_LOG);
    this.emit({ type: "container-log", line });
    return line;
  }
  get runnerRef(){
    if (!this.runner && this.deps.makeRunner) this.runner = this.deps.makeRunner();
    return this.runner;
  }
  assetUrl(path){
    const p = normPath(path);
    const st = this.fs.stat(p);
    if (!st || st.type !== "file") return null;
    const key = p + ":" + st.mtime;
    if (this._assetCache.has(key)) return this._assetCache.get(key);
    let url = null;
    try { url = URL.createObjectURL(new Blob([this.fs.readBytes(p)], { type: st.mime || guessMime(p) })); }
    catch(e){ return null; }
    this._assetCache.set(key, url);
    if (this._assetCache.size > 40) {
      const k = this._assetCache.keys().next().value;
      try { URL.revokeObjectURL(this._assetCache.get(k)); } catch(e){}
      this._assetCache.delete(k);
    }
    return url;
  }

  async init(){
    if (!this.fs.exists("/etc")) {
      const files = skeletonFiles(this.name);
      for (const [p, text] of Object.entries(files)) await this.fs.write(p, text);
      await this.fs.mkdir("/shots");
    }
    if (!this.log.length) {
      this.write("boot: " + this.name + " (LapseOS 1.0) — " + this.fs.size().files + " files", "info");
      this.write('type `help` for commands, or open the Browser and serve /srv/site', "dim");
    }
    return this;
  }

  // ------------------------------------------------------------- shell ctx
  _shellCtx(){
    return {
      fetchish: async (url) => {
        try {
          if (this.isLocalUrl(url)) {
            const r = await this.request(url);
            if (!r || r.status >= 400) return { error: "HTTP " + (r ? r.status : 404) };
            return { bytes: r.bytes, text: r.textOk ? r.text : "", textOk: r.textOk, ctype: r.mime };
          }
          const r = await this.fetchBytesEx(url);
          return { bytes: r.bytes, text: r.textOk ? new TextDecoder().decode(r.bytes) : "", textOk: r.textOk, ctype: r.mime };
        } catch(e){ return { error: (e && e.message) || String(e) }; }
      },
      openPage: (url) => this.openPage(url),
      zip: (files) => this.deps.zip(files),
      unzip: (bytes) => this.deps.unzip(bytes),
      upload: (payload, o) => (this.deps.upload ? this.deps.upload(payload, o) : Promise.resolve({ error: "no upload service" })),
      // Progress from anything long-running the shell drives (`npm install`) goes
      // to the container's own log, which the desktop and the transcript both show.
      log: (m) => this.write(String(m), "dim"),
      runJs: (code, o) => this.runJs(code, o)
    };
  }

  setStatus(s){ this.status = s; this.emit({ type: "container-status" }); }

  async runJs(code, o){
    o = o || {};
    // Room for the project and for whatever `npm install` has put in
    // node_modules — the sandbox's require() reads those files out of this.
    const snap = this.fs.snapshot({ maxBytes: 8 * 1024 * 1024 });
    const r = await this.runnerRef(String(code == null ? "" : code), {
      files: snap.files, dirs: snap.dirs, cwd: o.cwd || this.shell.cwd,
      timeoutMs: Math.min(120000, Math.max(1000, o.timeoutMs || 20000)),
      onLog: o.onLog, args: o.args || null, argv: o.argv || [], env: o.env || {}
    });
    if (r && r.files) {
      for (const [p, text] of Object.entries(r.files)) {
        if (snap.files[p] === text) continue;
        try { await this.fs.write(p, text); } catch(e){}
      }
    }
    return r;
  }

  // ------------------------------------------------------------- jobs
  job(id){ return this.jobs.find(j => j.id === id) || null; }
  lastJob(){ return this.jobs[this.jobs.length - 1] || null; }

  newJob(kind, spec){
    spec = spec || {};
    const job = {
      id: "j" + (++this.seq),
      kind, status: "running",
      title: spec.title || spec.cmd || spec.task || spec.dir || kind,
      cmd: spec.cmd || "", code: spec.code || "", task: spec.task || "",
      dir: spec.dir || "", port: spec.port || 0,
      startedAt: Date.now(), endedAt: 0, exit: null,
      out: "", abort: { aborted: false }, quiet: !!spec.quiet,
      // Which client started it: when a page comes back after a reload it is the
      // same client, so it can pick up its own work — and a second tab, which is
      // not, leaves it alone.
      client: this.client || "", resumes: 0
    };
    pushCapped(this.jobs, job, 80);
    this.pending.set(job.id, []);
    if (!job.quiet) this.write("$ " + String(job.title).slice(0, 120), "cmd");
    this.setStatus("working");
    this.emit({ type: "container-job", job, container: this });
    this.touch();
    return job;
  }

  jobAppend(job, text){
    if (!text) return;
    job.out += text;
    if (job.out.length > MAX_JOB_OUT) job.out = job.out.slice(-MAX_JOB_OUT);
    this.write(text.replace(/\n$/, ""), job.kind === "agent" ? "agent" : "out");
    this.emit({ type: "container-job-out", job, text });
    this.touch();
  }

  finishJob(job, status, out, exit){
    if (out != null) this.jobAppend(job, out);
    job.status = status;
    job.exit = exit == null ? (status === "done" ? 0 : 1) : exit;
    job.endedAt = Date.now();
    if (job.server) return this._finishListener(job, status);
    const running = this.jobs.filter(j => j.status === "running");
    if (!running.length) this.setStatus("idle");
    this.emit({ type: "container-job", job, container: this });
    const waiters = this.pending.get(job.id) || [];
    this.pending.delete(job.id);
    waiters.forEach(r => r(job));
    this.touch();
    return job;
  }

  _finishListener(job, status){
    if (status !== "running") {
      this.servers = this.servers.filter(s => s.job !== job.id);
      job.status = status;
    }
    this.emit({ type: "container-job", job, container: this });
    const waiters = this.pending.get(job.id) || [];
    this.pending.delete(job.id);
    waiters.forEach(r => r(job));
    this.touch();
    return job;
  }

  // The user's own message belongs in the transcript *before* the run starts: it
  // is what the chat window draws, what the agent answers in context, and what
  // comes back after a reload. It used to be written only into the container log,
  // so the bubble showed up for one render and then vanished.
  recordUserTurn(text, who){
    const t = String(text == null ? "" : text).trim();
    if (!t) return null;
    const m = { id: rid(), role: "user", content: t, ts: Date.now() };
    if (who) m.from = who;
    this.chat.push(m);
    this.emit({ type: "container-chat" });
    this.touch();
    return m;
  }

  clearChat(){
    this.chat.length = 0;
    this.summary = "";
    this.emit({ type: "container-chat" });
    this.touch();
  }

  // A reload kills whatever a job's runtime handle was pointing at, so a job that
  // comes back `interrupted` can only be picked up by starting it again from the
  // spec that was written down with it. Serving a directory is idempotent;
  // continuing an agent is the point of the whole machine; re-running an
  // arbitrary shell command is not safe to do behind the user's back, so that one
  // is offered rather than done.
  resumeJob(id){
    const j = typeof id === "string" ? this.job(id) : id;
    if (!j) return null;
    const wasRunning = j.status === "running";
    if (j.kind === "serve") {
      j.status = "stopped"; j.endedAt = 0; j.exit = null;
      return this.startJob("serve", { dir: j.dir, port: j.port });
    }
    if (j.kind === "agent") {
      if (wasRunning) this.stopJob(j.id);
      return this.startJob("agent", {
        task: "Carry on with the task you were on. Look at the last tool result in the transcript and take the next real step — do not start over.",
        title: "agent: continue after reload"
      });
    }
    if (j.kind === "shell") return this.startJob("shell", { cmd: j.cmd });
    if (j.kind === "node") return this.startJob("node", { code: j.code, cwd: j.cwd || this.shell.cwd });
    return null;
  }

  startJob(kind, spec){
    // An agent job is a conversation turn, so the turn is recorded here where
    // every caller gets it (the chat app, the container tool's `ask`, a resume).
    if (kind === "agent" && spec && spec.task && !spec.resumeOf) this.recordUserTurn(spec.task);
    const job = this.newJob(kind, spec);
    const run = () => this._exec(kind, job, spec || {}).catch(e => {
      this.finishJob(job, "failed", "ERROR: " + ((e && e.message) || String(e)) + "\n", 1);
    });
    job.promise = run();
    return job;
  }

  waitJob(jobOrId, timeoutMs){
    const job = typeof jobOrId === "string" ? this.job(jobOrId) : jobOrId;
    if (!job) return Promise.resolve(null);
    if (job.endedAt) return Promise.resolve(job);
    return new Promise(resolve => {
      const arr = this.pending.get(job.id) || [];
      arr.push(resolve);
      this.pending.set(job.id, arr);
      if (timeoutMs) setTimeout(() => { if (!job.endedAt) resolve(job); }, timeoutMs);
    });
  }

  stopJob(id){
    const job = typeof id === "string" ? this.job(id) : id;
    if (!job || job.endedAt) return false;
    if (!job.abort) job.abort = { aborted: false };
    job.abort.aborted = true;
    if (job.gen && job.gen.stop) { try { job.gen.stop(); } catch(e){} }
    this.finishJob(job, "stopped", "\n[stopped]\n", 130);
    return true;
  }

  stopAll(){
    for (const j of [...this.jobs]) if (j.status === "running") this.stopJob(j);
  }

  async _exec(kind, job, spec){
    if (kind === "shell") {
      const r = await this.shell.run(String(spec.cmd || ""));
      if (job.abort.aborted) return;
      const text = (r.stdout || "") + (r.stderr ? (r.stdout ? "\n" : "") + "[stderr] " + r.stderr : "");
      return this.finishJob(job, r.code ? "failed" : "done", text, r.code);
    }
    if (kind === "node") return this._execNode(job, spec);
    if (kind === "agent") return this._execAgent(job, spec);
    if (kind === "serve") return this._execServe(job, spec);
    return this.finishJob(job, "failed", "unknown job kind: " + kind + "\n", 2);
  }

  async _execNode(job, spec){
    const prev = this.busy;
    let release;
    this.busy = new Promise(r => { release = r; });
    try {
      await prev;
      const r = await this.runJs(String(spec.code || ""), {
        timeoutMs: spec.timeoutMs || 20000,
        cwd: spec.cwd || this.shell.cwd,
        args: spec.args || null,
        onLog: (line) => { if (!job.abort.aborted) this.jobAppend(job, line + "\n"); }
      });
      if (job.abort.aborted) return;
      if (r.error) return this.finishJob(job, "failed", "ERROR: " + r.error + "\n", 1);
      const extra = (r.result !== undefined && r.result !== null) ? "=> " + r.result + "\n" : "";
      return this.finishJob(job, "done", extra, 0);
    } finally { release(); }
  }

  async _execAgent(job, spec){
    const convo = { id: this.id + "-agent", messages: this.chat, summary: this.summary };
    const tools = makeInsideTools(this);
    const budget = (this.deps.budget && this.deps.budget()) || {};
    const agent = createAgent({
      generateText: (x) => this.deps.generateText(x),
      tools,
      vfs: this.fs,
      toolDocs: () => tools.docs(),
      customTools: () => [],
      emit: (ev) => this._agentEvent(job, ev),
      setCurrent: (p) => { job.gen = p; },
      getSystemPrompt: () => containerPersona(this),
      getSettings: () => ({ maxSteps: spec.maxSteps || budget.maxSteps || 12, autoRun: true, toolDocs: true, workspaceDigest: true })
    });
    const res = await agent.run(convo, {
      signal: job.abort,
      toolsOn: true,
      autoApprove: true,
      task: spec.task || "Continue the task.",
      startWith: "Container:",
      stopSequences: [],
      windows: spec.windows || budget.windows || 1
    });
    if (job.abort.aborted) return this.finishJob(job, "stopped", "\n[stopped]\n", 130);
    if (res && res.error) return this.finishJob(job, "failed", "[the model call failed]\n", 1);
    this.summary = convo.summary || this.summary;
    while (this.chat.length > MAX_CHAT) this.chat.shift();
    const last = chatLastAssistant(this);
    return this.finishJob(job, "done", (last ? "" : "[no answer]"), 0);
  }

  _agentEvent(job, ev){
    if (ev.type === "chunk") {
      this.emit({ type: "container-chunk", text: ev.text });
      if (!this._chunkT) this._chunkT = setTimeout(() => { this._chunkT = null; this.touch(); }, 200);
      return;
    }
    if (ev.type === "assistant-start") { this.emit({ type: "container-chat" }); return; }
    if (ev.type === "assistant-end") {
      const m = ev.message;
      const txt = (m && m.content || "").trim();
      if (txt) this.write("◆ " + txt.split("\n")[0].slice(0, 160), "agent");
      this.emit({ type: "container-chat" });
      this.touch();
      return;
    }
    if (ev.type === "tool-start") { this.write("  → " + ev.call.name + " " + JSON.stringify(ev.call.args || {}).slice(0, 160), "dim"); return; }
    if (ev.type === "tool-end") {
      const m = ev.message;
      this.write("  ← " + (m.ok === false ? "failed: " : "") + String(m.text || "").split("\n")[0].slice(0, 160), "dim");
      this.emit({ type: "container-chat" });
      this.touch();
      return;
    }
    if (ev.type === "note") { this.write("✻ " + ev.text, "dim"); return; }
    if (ev.type === "toolProgress") { this.write("  · " + ev.text, "dim"); return; }
  }

  async _execServe(job, spec){
    const dir = normPath(spec.dir || "/srv/site");
    if (!this.fs.exists(dir) || !this.fs.isDir(dir)) return this.finishJob(job, "failed", "ERROR: no such directory: " + dir + "\n", 1);
    let port = parseInt(spec.port, 10) || 0;
    if (!port) {
      port = PORT_BASE;
      while (this.servers.some(s => s.port === port)) port++;
    }
    if (this.servers.some(s => s.port === port)) return this.finishJob(job, "failed", "ERROR: port " + port + " is already in use\n", 1);
    const server = { job: job.id, port, dir, startedAt: Date.now(), hits: 0, log: [], url: "http://localhost:" + port + "/" };
    this.servers.push(server);
    job.server = true;
    job.port = port;
    job.dir = dir;
    job.title = "serve " + dir + " :" + port;
    job.status = "running";
    this.write("serving " + dir + " on " + server.url, "info");
    this.emit({ type: "container-serve", server });
    this.touch();
  }

  // A serve job is just this page holding a directory open, so unlike a shell
  // job it can honestly come back after the tab was reloaded.
  async rebootServers(){
    const down = this.jobs.filter(j => j.kind === "serve" && j.status === "stopped" && j.dir);
    // Anything written while we are booting is tagged, so the next load can
    // throw it away instead of stacking one notice per reload.
    this._booting = true;
    try {
      for (const j of down){
        j.status = "running"; j.endedAt = 0; j.exit = null;
        await this._execServe(j, { dir: j.dir, port: j.port });
      }
      if (down.length) this.write("brought " + down.length + " web server" + (down.length === 1 ? "" : "s") + " back up after the reload", "info");
    } finally { this._booting = false; }
    return down.length;
  }

  // ------------------------------------------------------------- network
  isLocalUrl(url){
    return !!this.parseLocal(url);
  }
  parseLocal(url){
    const s = String(url || "").trim();
    const m = s.match(/^(?:https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9-]+\.local)(?::(\d+))?([/?#].*)?$/i);
    if (!m) return null;
    const host = m[1].toLowerCase();
    const nameHost = this.name.toLowerCase() + ".local";
    if (!/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(host) && host !== nameHost && host !== "container.local") return null;
    return { host, port: m[2] ? parseInt(m[2], 10) : 80, path: m[3] || "/" };
  }
  // A request against one of this container's own servers.
  async request(url, opts){
    opts = opts || {};
    const parsed = typeof url === "string" ? this.parseLocal(url) : url;
    if (!parsed) return null;
    const server = this.servers.find(s => s.port === parsed.port);
    const logHit = (status, bytes) => {
      if (!server) return;
      server.hits++;
      pushCapped(server.log, { ts: Date.now(), path: parsed.path, status, bytes: bytes || 0 }, 120);
      this.emit({ type: "container-request", server });
    };
    if (!server) {
      return { status: 502, mime: "text/plain", text: "no server on port " + parsed.port + " — start one with the serve tool", textOk: true, bytes: new Uint8Array(0) };
    }
    let rel = decodeURIComponent(parsed.path.split("?")[0].split("#")[0]);
    let target = rel && rel !== "/" ? joinPath(server.dir, rel.replace(/^\/+/, "")) : server.dir;
    if (opts.method === "POST" || opts.method === "PUT") {
      const dest = target;
      try { await this.fs.write(dest, opts.body || ""); logHit(201, (opts.body || "").length); return { status: 201, mime: "text/plain", text: "created " + dest + "\n", textOk: true, bytes: new Uint8Array(0), saved: dest }; }
      catch(e){ logHit(500); return { status: 500, mime: "text/plain", text: String(e.message || e), textOk: true, bytes: new Uint8Array(0) }; }
    }
    if (this.fs.exists(target) && this.fs.isDir(target)) {
      const idx = ["index.html", "index.htm", "README.md"].map(f => joinPath(target, f)).find(p => this.fs.exists(p));
      if (idx) target = idx;
      else {
        const kids = this.fs.list(target);
        const html = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Index of " + escapeHtml(rel) + "</title>" +
          "<style>body{font:15px/1.6 ui-monospace,monospace;background:#0d1117;color:#c9d1d9;padding:24px}a{color:#7dd3fc;text-decoration:none}a:hover{text-decoration:underline}</style></head>" +
          "<body><h3>Index of " + escapeHtml(rel) + "</h3><ul>" +
          kids.map(k => "<li><a href=\"" + encodeURI(k.name) + (k.type === "dir" ? "/" : "") + "\">" + escapeHtml(k.name) + (k.type === "dir" ? "/" : "") + "</a>" + (k.type === "dir" ? "" : " <small style=\"opacity:.5\">" + fmtBytes(k.size) + "</small>") + "</li>").join("") +
          "</ul></body></html>";
        logHit(200, html.length);
        return { status: 200, mime: "text/html", text: html, textOk: true, bytes: new TextEncoder().encode(html), served: target, dir: true };
      }
    }
    if (!this.fs.exists(target) || this.fs.isDir(target)) {
      const body = "404 — " + rel + " is not on this server\n";
      logHit(404, body.length);
      return { status: 404, mime: "text/plain", text: body, textOk: true, bytes: new TextEncoder().encode(body), root: server.dir };
    }
    const st = this.fs.stat(target);
    const mime = st.mime || guessMime(target);
    const bytes = this.fs.readBytes(target);
    logHit(200, bytes.length);
    return {
      // `root` is the server's document root: a page here that asks for
      // "/css/style.css" means <root>/css/style.css, and the browser needs to
      // know that to inline its assets.
      status: 200, mime, bytes, served: target, root: server.dir,
      textOk: isTextPath(target) || /json|javascript|plain|markdown|csv|xml|html|css/.test(mime),
      text: (isTextPath(target) || /json|javascript|plain|markdown|csv|xml|html|css/.test(mime)) ? this.fs.readText(target) : ""
    };
  }

  async fetchBytesEx(url, opts){
    opts = opts || {};
    const r = await this.deps.superFetchRaw(url, opts);
    return { bytes: r.bytes, mime: r.ctype || "", status: r.status, ok: r.ok, textOk: r.textOk };
  }

  // Resolve anything the container's browser, curl or fetch can reach.
  async fetchAny(url, opts){
    const local = this.parseLocal(url);
    if (local) {
      const r = await this.request(local, opts);
      if (!r) return { status: 404, mime: "text/plain", textOk: true, text: "404\n", bytes: new Uint8Array(0) };
      return r;
    }
    const r = await this.fetchBytesEx(url, opts);
    return {
      status: r.status, mime: r.mime, bytes: r.bytes, ok: r.ok, external: true,
      textOk: r.textOk,
      text: r.textOk ? new TextDecoder().decode(r.bytes) : ""
    };
  }

  async openPage(url){
    try {
      const r = await this.fetchAny(url);
      if (!r || r.status >= 400) return { error: "HTTP " + (r ? r.status : "?") };
      if (!r.textOk) return { error: "not text (" + r.mime + ")" };
      const txt = htmlToText(r.text);
      return { text: (txt.title ? "Title: " + txt.title + "\n" : "") + txt.text + (txt.links.length ? "\n\nLINKS:\n" + txt.links.slice(0, 40).join("\n") : "") };
    } catch(e){ return { error: (e && e.message) || String(e) }; }
  }

  async browse(url){
    const target = String(url || "").trim();
    // A bare path is a file on this container's own disk — the common case when
    // the agent wants to read what it just wrote.
    if (target.startsWith("/") && !this.parseLocal(target)) return this.browsePath(target);
    const full = this.parseLocal(target) ? target : (/^https?:\/\//i.test(target) ? target : "https://" + target);
    const r = await this.fetchAny(full, { method: "GET" });
    const local = !!r && !r.external;
    if (!r) return { error: "request failed" };
    if (r.status >= 400) return { error: "HTTP " + r.status + (r.text ? " — " + r.text.slice(0, 200) : "") };
    if (!r.textOk) {
      const out = "/downloads/" + (basenameOf(full.split("?")[0]) || "download.bin");
      await this.fs.write(out, r.bytes);
      return { text: "binary (" + fmtBytes(r.bytes ? r.bytes.length : 0) + ") — saved to " + out, path: out };
    }
    const ex = /html/i.test(r.mime || "") ? htmlToText(r.text) : { title: "", text: r.text, links: [] };
    const head = (local ? "[served by this container] " : "") + full + "\n" + (ex.title ? "Title: " + ex.title + "\n" : "");
    return { text: head + "\n" + ex.text.slice(0, 40000) + (ex.links.length ? "\n\nLINKS:\n" + ex.links.slice(0, 40).join("\n") : ""), textRaw: r.text, mime: r.mime };
  }

  // Read a file (or a directory listing, or an index.html) straight off the disk.
  async browsePath(p){
    let path = normPath(p);
    if (!this.fs.exists(path)) return { error: "no such path in this container: " + path };
    if (this.fs.isDir(path)) {
      const idx = ["index.html", "index.htm", "README.md"].map(f => joinPath(path, f)).find(q => this.fs.exists(q));
      if (!idx) {
        const kids = this.fs.list(path).map(k => (this.fs.isDir(k.path) ? "/" : "") + basenameOf(k.path));
        return { text: "[directory in this container] " + path + "\n" + (kids.join("\n") || "(empty)") };
      }
      path = idx;
    }
    const st = this.fs.stat(path);
    const textual = isTextPath(path) || /json|javascript|plain|markdown|csv|xml|html|css/.test(st.mime || "");
    if (!textual) return { text: "binary (" + fmtBytes(st.size || 0) + ") — " + path, path };
    const text = this.fs.readText(path);
    const ex = /html|xml/i.test(st.mime || "") || /\.(html?|svg)$/i.test(path) ? htmlToText(text) : { title: "", text, links: [] };
    return {
      text: "[read from this container's disk] " + path + "\n" + (ex.title ? "Title: " + ex.title + "\n" : "") +
        ex.text.slice(0, 40000) + (ex.links.length ? "\n\nLINKS:\n" + ex.links.slice(0, 40).join("\n") : ""),
      textRaw: text, mime: st.mime, path
    };
  }

  // ------------------------------------------------------------- screenshots
  async shot(spec){
    spec = spec || {};
    const target = String(spec.target || "desktop").trim();
    let bytes = null, mime = "image/png", label = target;
    let getRef = null;
    const origin = (this.parseLocal(target) || /^https?:\/\//i.test(target))
      ? (/^https?:/i.test(target) ? target : "http://" + target) : null;
    if (origin) {
      const base = origin.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
      getRef = async (ref) => {
        const abs = ref.startsWith("/") ? base.replace(/^(https?:\/\/[^/]+).*$/, "$1") + ref : base + ref;
        const r = await this.request(abs);
        if (!r || r.status >= 400) return null;
        return { bytes: r.bytes, mime: r.mime };
      };
    } else if (target !== "desktop") {
      const file = normPath(target);
      getRef = async (ref) => {
        const p = resolveRef(this.fs, file, ref);
        if (!p || !this.fs.exists(p) || this.fs.isDir(p)) return null;
        return { bytes: this.fs.readBytes(p), mime: this.fs.stat(p).mime };
      };
    }
    try {
      const r = await captureTarget({
        target,
        fs: this.fs,
        fetchBytes: (u) => this.deps.fetchBytes(u),
        localRequest: (u) => this.request(u),
        getRef,
        captureDesktop: this.deps.captureDesktop ? () => this.deps.captureDesktop(this.id) : null,
        width: spec.width,
        height: spec.height,
        label: (target === "desktop" ? this.name + " desktop" : "")
      });
      bytes = r.bytes; mime = r.mime; label = r.label;
    } catch(e){
      return { error: "screenshot failed: " + ((e && e.message) || e) };
    }
    if (!bytes || !bytes.length) return { error: "screenshot produced no image" };
    const out = "/shots/" + (slugify(basenameOf(label.split("?")[0]).replace(/\.[a-z0-9]+$/i, "")) || "shot") + "-" + Date.now().toString(36) + (mime === "image/jpeg" ? ".jpg" : ".png");
    await this.fs.write(out, bytes, { mime });
    this.write("◫ screenshot " + label + " → " + out, "info");
    // `data` is the raw PNG/JPEG so a caller (the container's own agent, or the
    // main agent through the `container` tool) can attach the actual pixels to
    // the next model call. `bytes` stays the size for the existing callers.
    return { path: out, bytes: bytes.length, size: bytes.length, label, mime, data: bytes };
  }

  notify(text, kind){
    const n = { ts: Date.now(), text: String(text || ""), kind: kind || "info" };
    pushCapped(this.notifications, n, 30);
    this.write("! " + n.text, "note");
    this.emit({ type: "container-notify", notification: n });
    return n;
  }

  requestOpen(spec){
    const req = Object.assign({ ts: Date.now() }, spec);
    this.pendingOpen.push(req);
    this.emit({ type: "container-open", request: req });
    return req;
  }

  takeOpens(){
    const out = this.pendingOpen.slice();
    this.pendingOpen = [];
    return out;
  }

  // ------------------------------------------------------------- persistence
  serialize(){
    return {
      id: this.id, name: this.name, root: this.root, createdAt: this.createdAt,
      cwd: this.shell.cwd, env: this.env, purpose: this.purpose, seq: this.seq, watch: this.watch,
      summary: this.summary, conv: this.conv || "",
      wins: this.wins || {},
      openWins: (this.openWins || []).slice(0, 12),
      termHist: (this.termHist || []).slice(-80),
      notifications: this.notifications.slice(-20),
      chat: this.chat.slice(-60).map(m => ({
        role: m.role, content: m.content, text: m.text, name: m.name, args: m.args,
        display: m.display, tool: m.tool, ok: m.ok, error: m.error, ts: m.ts, id: m.id
      })),
      log: this.log.slice(-150),
      jobs: this.jobs.slice(-25).map(j => ({
        id: j.id, kind: j.kind, title: j.title, cmd: j.cmd, code: j.code, task: j.task,
        dir: j.dir, port: j.port, exit: j.exit, startedAt: j.startedAt, endedAt: j.endedAt,
        status: j.status === "running" ? "interrupted" : j.status,
        client: j.client || "", resumes: j.resumes || 0,
        out: (j.out || "").slice(-6000)
      }))
    };
  }
}

function chatLastAssistant(c){
  for (let i = c.chat.length - 1; i >= 0; i--) if (c.chat[i].role === "assistant") return c.chat[i];
  return null;
}

// ---------------------------------------------------------------- registry

export function createContainers(deps){
  const map = new Map();
  const hooks = new Set();

  function emit(ev){
    for (const fn of [...hooks]) { try { fn(ev); } catch(e){} }
    // The host app wants these too (it turns them into toasts, mounts, full-screen
    // expands and window opens) — `hooks` alone left every listener outside this
    // module deaf to container events.
    if (deps.emit) { try { deps.emit(ev); } catch(e){} }
  }

  function uniqueName(base){
    let n = slugify(base) || "box";
    if (![...map.values()].some(c => c.name === n)) return n;
    let i = 2;
    while ([...map.values()].some(c => c.name === n + "-" + i)) i++;
    return n + "-" + i;
  }

  function make(o){
    const name = o.name || uniqueName("box");
    const c = new Container({
      id: o.id, name, root: o.root || "/containers/" + name, purpose: o.purpose,
      vfs: deps.vfs, deps: Object.assign({}, deps, { save: () => { deps.save && deps.save(); }, emit: (ev) => emit(ev), makeRunner: deps.makeRunner }),
      env: o.env, jobs: o.jobs, log: o.log, chat: o.chat, notifications: o.notifications,
      summary: o.summary, seq: o.seq, cwd: o.cwd, createdAt: o.createdAt, wins: o.wins,
      openWins: o.openWins, termHist: o.termHist,
      conv: o.conv || "",
      client: (typeof deps.client === "function" ? deps.client() : deps.client) || o.client || ""
    });
    map.set(c.id, c);
    return c;
  }

  async function create(o){
    o = o || {};
    const c = make({ name: uniqueName(o.name || o.title || "box"), purpose: o.purpose || "", conv: o.conv || "" });
    await c.init();
    c.write("created" + (c.purpose ? " — " + c.purpose : ""), "info");
    emit({ type: "container-created", container: c, id: c.id });
    deps.save && deps.save();
    return c;
  }

  async function remove(id){
    const c = map.get(id);
    if (!c) return false;
    c.stopAll();
    c.emit({ type: "container-removing" });
    try { if (c.hostVfs.exists(c.root)) await c.hostVfs.rm(c.root, { recursive: true }); } catch(e){ console.warn("[container] delete failed", e); }
    map.delete(id);
    emit({ type: "container-removed", id });
    deps.save && deps.save();
    return true;
  }

  async function restore(list, o){
    if (!Array.isArray(list)) return 0;
    const clientToken = (o && o.client) || "";
    let n = 0;
    for (const meta of list) {
      if (!meta || !meta.id || !meta.name) continue;
      const c = make(meta);
      for (const j of c.jobs) {
        if (j.status === "interrupted" && j.kind === "serve") {
          j.status = "stopped";
          j.exit = 130;
        } else if (j.status === "interrupted") {
          j.endedAt = j.endedAt || Date.now();
          j.exit = j.exit == null ? 137 : j.exit;
        }
      }
      // A machine whose disk comes back completely empty (the workspace was wiped,
      // or something ran `rm -rf` inside it) is re-seeded with its skeleton rather
      // than mounting as a hollow shell whose every app has nothing to show. Only
      // when there is literally nothing left — a machine the user emptied on
      // purpose is their business.
      if (c.fs.size().files === 0) {
        c._booting = true;
        try { await c.init(); c.write("disk was empty — re-seeded the skeleton (see /home/user/README.md)", "dim"); }
        catch(e){ c.write("could not re-seed: " + ((e && e.message) || e), "dim"); }
        finally { c._booting = false; }
      }
      const stuck = c.jobs.filter(j => j.status === "interrupted");
      if (stuck.length) {
        c.write("reloaded — " + stuck.length + " job" + (stuck.length === 1 ? "" : "s") + " were interrupted by the reload", "dim");
      }
      if (c.jobs.some(j => j.kind === "serve" && j.status === "stopped")) {
        c.rebootServers().catch(e => c.write("could not bring a server back up: " + ((e && e.message) || e), "dim"));
      }
      // The task this page was in the middle of when it went away. A reload is
      // the same client, so it picks its own work back up — resume it, once the
      // app has finished booting. A shell command is never re-run on its own:
      // re-running an unknown command behind the user's back is how data gets
      // deleted.
      const stale = c.jobs.filter(j => j.status === "interrupted" && j.kind === "agent"
        && clientToken && j.client === clientToken && (j.resumes || 0) < 3
        && Date.now() - (j.startedAt || 0) < 30 * 60 * 1000);
      const pending = stale[stale.length - 1];
      if (pending) {
        pending.resumes = (pending.resumes || 0) + 1;
        c.write("picking up the task that was running when the page went away", "info");
        setTimeout(() => {
          try { c.resumeJob(pending.id); } catch(e){ c.write("could not resume: " + ((e && e.message) || e), "dim"); }
        }, 2500);
      }
      n++;
    }
    return n;
  }

  function serialize(){ return [...map.values()].map(c => c.serialize()); }
  function list(){ return [...map.values()]; }
  function get(id){ return map.get(id) || null; }
  function byName(name){ return [...map.values()].find(c => c.name === String(name || "").toLowerCase()) || null; }
  function resolve(idOrName){ return get(idOrName) || byName(idOrName); }
  function subscribe(fn){ hooks.add(fn); return () => hooks.delete(fn); }

  return { create, remove, restore, serialize, list, get, byName, resolve, subscribe, emit, count: () => map.size, all: map };
}

// ---------------------------------------------------------------- inside tools

export function insideDocs(c){
  return insideToolsTemplate(c).docs();
}

function insideToolsTemplate(c){
  // ---------------------------------------------------------------- watching
  // Everything the agent does to a machine should be watchable as it happens,
  // not read about afterwards. Each call that runs a command or touches the
  // disk asks the desktop for the window that would be showing that work, and
  // the desktop brings it to the front (reusing the window if it is already
  // open, so a run of fifty commands does not open fifty terminals). This never
  // executes anything — it only opens a view — so it is safe to fire even when
  // the call that follows fails.
  function watch(spec){
    if (c.watch === false) return;
    try { c.requestOpen(spec); } catch(e){}
  }
  function watchingFor(name, a){
    a = a || {};
    if (name === "exec" || name === "node") watch({ app: "terminal" });
    else if (name === "write" || name === "edit") watch({ app: "editor", target: normPath(a.path || "") });
    else if (name === "ls") watch({ app: "files", target: normPath(a.path || c.shell.cwd) });
  }

  // Research inside a container reads through the container's own fetch, so a
  // page it is serving on localhost is as readable as one on the web.
  async function containerGetText(url){
    try {
      const r = await c.fetchAny(url);
      return { status: r && r.status ? r.status : 0, text: (r && r.text) || "" };
    } catch(e){ return { status: 0, text: "" }; }
  }

  const T = {
    exec: {
      doc: "exec(cmd, wait?) — run a shell command inside this container (ls, cat, grep, sed, pipe, redirect, mkdir, rm, js, curl, zip…). wait defaults to true and returns the output; pass wait=false for long commands and it returns a job id instead.",
      async run(a){
        const cmd = String(a.cmd || a.command || "");
        if (!cmd) return { text: "ERROR: cmd is required" };
        if (a.wait === false) {
          const job = c.startJob("shell", { cmd, title: cmd });
          return { text: "job " + job.id + " running in the background — check it with jobs(), read it with job_log(id)", display: { type: "job", id: job.id } };
        }
        const job = c.startJob("shell", { cmd, title: cmd });
        const timeout = Math.min(60000, Math.max(2000, parseInt(a.timeout_ms, 10) || 30000));
        await c.waitJob(job, timeout);
        const out = job.out || "";
        if (job.status === "running") return { text: "still running after " + Math.round(timeout / 1000) + "s (job " + job.id + ") — read it later with job_log(\"" + job.id + "\")\n\n" + out.slice(-2000), display: { type: "job", id: job.id } };
        return { text: (out || "(no output)") + (job.exit ? "\n[exit " + job.exit + "]" : ""), display: { type: "shell", cmd, cwd: c.shell.cwd, code: job.exit } };
      }
    },
    node: {
      doc: "node(code, wait?) — run JavaScript in the sandbox with this container's files mounted as the global `fs`: fs.readFile / fs.readTextFile, fs.writeFile / fs.writeTextFile, fs.readJSON, fs.writeJSON, fs.list(dir), fs.files(), fs.exists(p), fs.stat(p), plus node-ish fs.readFileSync / fs.writeFileSync / fs.readdirSync / fs.existsSync / fs.mkdirSync / fs.unlinkSync / fs.renameSync. There is no require and no module system — dynamic import('https://esm.sh/x') works for libraries. console.log prints, `return` sends a value back. `log(...)` is an alias for console.log, and `args` holds the object you passed. Files it writes land on the container disk. wait defaults to true.",
      async run(a){
        const code = String(a.code || "");
        if (!code.trim()) return { text: "ERROR: code is required" };
        if (a.wait === false) {
          const job = c.startJob("node", { code, title: firstLine(code), timeoutMs: a.timeout_ms });
          return { text: "job " + job.id + " running in the background — check it with jobs(), read it with job_log(id)", display: { type: "job", id: job.id } };
        }
        const job = c.startJob("node", { code, title: firstLine(code), timeoutMs: a.timeout_ms });
        const timeout = Math.min(120000, Math.max(2000, (parseInt(a.timeout_ms, 10) || 20000) + 5000));
        await c.waitJob(job, timeout);
        const out = job.out || "";
        if (job.status === "running") return { text: "still running (job " + job.id + ") — read it with job_log(\"" + job.id + "\")\n\n" + out.slice(-1500), display: { type: "job", id: job.id } };
        return { text: out || "(no output — use console.log or return a value)", display: { type: "job", id: job.id } };
      }
    },
    ls: {
      doc: "ls(path?) — list a directory inside the container. Defaults to the current directory.",
      async run(a){
        const p = normPath(a.path || c.shell.cwd);
        if (!c.fs.exists(p)) return { text: "ERROR: no such path: " + p };
        if (!c.fs.isDir(p)) return { text: fmtBytes(c.fs.stat(p).size) + "  " + p };
        const kids = c.fs.list(p);
        if (!kids.length) return { text: p + " is empty" };
        return { text: p + "/\n" + kids.map(k => (k.type === "dir" ? "  [dir]  " : "  " + fmtBytes(k.size).padStart(9) + "  ") + k.name).join("\n"), display: { type: "files", path: p } };
      }
    },
    read: {
      doc: "read(path, start?, end?) — read a text file inside the container (1-based inclusive range for big files).",
      async run(a){
        const p = normPath(a.path);
        if (!c.fs.exists(p)) return { text: "ERROR: no such file: " + p };
        if (c.fs.isDir(p)) return { text: "ERROR: " + p + " is a directory" };
        const lines = c.fs.readText(p).split("\n");
        const start = Math.max(1, parseInt(a.start, 10) || 1);
        const end = Math.min(lines.length, parseInt(a.end, 10) || lines.length);
        return { text: "FILE " + p + " (" + lines.length + " lines, " + fmtBytes(c.fs.stat(p).size) + ")" + (start > 1 || end < lines.length ? " showing " + start + ".." + end : "") + "\n" +
          lines.slice(start - 1, end).map((l, i) => String(start + i).padStart(4) + "| " + l).join("\n") };
      }
    },
    write: {
      doc: "write(path, content) — create or overwrite a file inside the container. Parent directories are made for you.",
      async run(a){
        const p = normPath(a.path);
        const st = await c.fs.write(p, String(a.content == null ? "" : a.content));
        return { text: "wrote " + p + " (" + fmtBytes(st.size) + ")", display: { type: "files", path: p } };
      }
    },
    edit: {
      doc: "edit(path, find, replace, all?) — exact string replacement in a container file.",
      async run(a){
        const p = normPath(a.path);
        if (!c.fs.exists(p)) return { text: "ERROR: no such file: " + p };
        const r = await c.fs.edit(p, String(a.find == null ? "" : a.find), String(a.replace == null ? "" : a.replace), { all: !!a.all });
        return { text: r.changed ? "edited " + p + " (" + r.changed + " replacement" + (r.changed > 1 ? "s" : "") + ")" : "ERROR: `find` text not found in " + p };
      }
    },
    mkdir: {
      doc: "mkdir(path) — create a directory inside the container.",
      async run(a){ await c.fs.mkdir(normPath(a.path)); return { text: "created " + normPath(a.path) }; }
    },
    rm: {
      doc: "rm(path, recursive?) — delete a file or directory inside the container.",
      async run(a){
        const p = normPath(a.path);
        if (!c.fs.exists(p)) return { text: "ERROR: no such path: " + p };
        const n = await c.fs.rm(p, { recursive: !!a.recursive });
        return { text: "deleted " + p + " (" + n + " entries)" };
      }
    },
    serve: {
      doc: "serve(dir, port?) — start this container's static web server on dir (default /srv/site, port 8080+). Returns a localhost URL the browser can load.",
      async run(a){
        const dir = normPath(a.dir || "/srv/site");
        const job = c.startJob("serve", { dir, port: parseInt(a.port, 10) || 0 });
        await new Promise(r => setTimeout(r, 30));
        const s = c.servers.find(x => x.job === job.id);
        if (!s) return { text: "ERROR: could not serve " + dir + "\n" + (job.out || "") };
        watch({ app: "browser", target: s.url });
        return { text: "serving " + dir + " at " + s.url + " (job " + job.id + ") — the browser window on " + c.name + " is loading it now.", display: { type: "serve", url: s.url, port: s.port } };
      }
    },
    npm: {
      doc: "npm(command) — run npm in this container's shell: `install lodash`, `install pkg@1.2.3`, `install -g cowsay` (global, on PATH), `install <tarball-url>`, `remove pkg`, `list`, `view pkg`, `run <script>`. `pkg install <name>` is the same with a global default. Packages are downloaded from the npm registry and unpacked into ./node_modules inside this machine's own filesystem, where the sandbox can require() them and the editor can read them. No arguments = install everything in package.json.",
      async run(a){
        const cmd = String(a.command || a.cmd || "install").trim();
        const r = await c.shell.run("npm " + cmd);
        return { text: (r.stdout || "") + (r.stderr ? (r.stdout ? "\n" : "") + r.stderr : "") + (r.code ? "[exit " + r.code + "]" : "") };
      }
    },
    upload: {
      doc: "upload(path, days?) — put a file from this container (or a directory, zipped first) on the public upload host and return its URL, so it can be downloaded or handed to another machine.",
      async run(a){
        if (!deps.upload) return { text: "ERROR: the upload service is not available in this build" };
        const p = normPath(a.path || "");
        const st = c.fs.stat(p);
        if (!st) return { text: "ERROR: no such path: " + p };
        try {
          let payload, name = basenameOf(p);
          if (st.type === "dir") {
            const bag = { [name + "/"]: new Uint8Array(0) };
            for (const f of c.fs.listDeep(p, { filesOnly: true })) bag[f.path.slice(p.length + 1)] = c.fs.readBytes(f.path);
            payload = new Blob([await deps.zip(bag)], { type: "application/zip" });
            name += ".zip";
          } else {
            payload = new Blob([c.fs.readBytes(p)], { type: st.mime || "application/octet-stream" });
          }
          const days = Math.max(0, parseInt(a.days, 10) || 0);
          const r = await deps.upload(payload, days > 0 ? { expires: Date.now() + days * 86400000 } : {});
          if (!r || r.error) return { text: "ERROR: upload failed: " + ((r && r.error) || "no response") };
          return { text: "uploaded " + name + " (" + fmtBytes(payload.size) + ")\n" + r.url + (r.deletionUrl ? "\ndelete: " + r.deletionUrl : "") };
        } catch(e){ return { text: "ERROR: " + ((e && e.message) || e) }; }
      }
    },
    browse: {
      doc: "browse(url) — fetch a URL and read it as text: a page served by this container (http://localhost:8080/…) or anything on the web. Returns the readable text and links.",
      async run(a){
        const r = await c.browse(String(a.url || ""));
        if (r.error) return { text: "ERROR: " + r.error };
        return { text: r.text, display: r.path ? { type: "image", path: r.path } : null };
      }
    },
    search: {
      doc: "search(query, sources?, count?) — search the web (merged engines for breadth) for real resources (pages, MDN docs, npm packages, GitHub repos, Stack Overflow answers) and get titles, URLs and snippets back. Prefer official/newest sources, cross-check 2-3 hits, never Wikipedia alone. Read the best results with crawl or browse before you write code. sources: auto | web | code | all.",
      async run(a){
        const q = String(a.query || a.q || "").trim();
        if (!q) return { text: "ERROR: query is required" };
        try { return { text: await webResearch(containerGetText, q, { sources: a.sources, count: a.count }) }; }
        catch(e){ return { text: "ERROR: search failed: " + ((e && e.message) || e) }; }
      }
    },
    crawl: {
      doc: "crawl(url, max_pages?, max_depth?, same_site?, max_chars?) — fetch a page and follow its links, returning the readable text of each page (default 6 pages, depth 1, same site). Use it to read a documentation section or a tutorial end to end.",
      async run(a){
        const start = String(a.url || "").trim();
        if (!/^https?:\/\//i.test(start)) return { text: "ERROR: url must start with http(s)://" };
        try { return { text: await webCrawl(containerGetText, start, a) }; }
        catch(e){ return { text: "ERROR: crawl failed: " + ((e && e.message) || e) }; }
      }
    },
    open: {
      doc: "open(target, app?) — open a file path or URL in a window on the container's desktop (apps: browser, editor, files, preview, image, chart, canvas). The user sees it appear.",
      async run(a){
        const target = String(a.target || a.path || a.url || "");
        if (!target) return { text: "ERROR: target is required" };
        c.requestOpen({ app: String(a.app || ""), target });
        return { text: "opened " + target + " on the " + c.name + " desktop" + (a.app ? " (" + a.app + ")" : "") };
      }
    },
    shot: {
      doc: "shot(target, note?, width?) — take a screenshot and get back a PNG path inside the container: target can be \"/file.html\", \"http://localhost:8080/\", any https URL, or \"desktop\" for the whole container desktop. The image comes back attached to your next turn, so you actually see it — check what you built before you say it works.",
      async run(a){
        const r = await c.shot({ target: a.target || a.url || a.path || a.url_or_path || a.file, width: a.width, height: a.height });
        if (r.error) return { text: "ERROR: " + r.error };
        c.emit({ type: "container-shot", path: r.path, label: r.label });
        const image = (/^image\/(png|jpe?g|webp)$/i.test(r.mime || "") && r.data)
          ? { bytes: r.data, mime: r.mime, label: r.path } : null;
        return {
          text: "screenshot saved to " + r.path + " (" + fmtBytes(r.size || r.bytes) + ")" +
            (image ? " — the image is attached to this message: look at it and fix anything that is wrong." : ""),
          display: { type: "image", path: r.path },
          image
        };
      }
    },
    notify: {
      doc: "notify(text) — put a notification in front of the user on this container's desktop (badge + toast). Use it when something finishes or you need them to look.",
      async run(a){ c.notify(String(a.text || a.message || "")); return { text: "notified the user" }; }
    },
    jobs: {
      doc: "jobs() — list every job in this container with its status, age and the last line of output.",
      async run(a){
        if (!c.jobs.length) return { text: "no jobs yet" };
        return { text: c.jobs.slice(-20).map(j => j.id + "  " + j.status.padEnd(12) + " " + ((j.endedAt ? (j.endedAt - j.startedAt) : (Date.now() - j.startedAt)) / 1000).toFixed(1) + "s  " + String(j.title).slice(0, 70)).join("\n"), display: { type: "jobs" } };
      }
    },
    job_log: {
      doc: "job_log(id) — the full output of a job.",
      async run(a){
        const j = c.job(String(a.id || ""));
        if (!j) return { text: "ERROR: no such job: " + a.id + " (jobs: " + c.jobs.map(x => x.id).join(", ") + ")" };
        return { text: "JOB " + j.id + " [" + j.status + "] " + j.title + "\n" + (j.out || "(no output yet)") };
      }
    },
    stop_job: {
      doc: "stop_job(id) — kill a running job (a server, a long command, a background task).",
      async run(a){ return { text: c.stopJob(String(a.id || "")) ? "stopped " + a.id : "ERROR: nothing running with that id" }; }
    }
  };

  function list(){ return Object.keys(T); }
  function docs(){ return Object.keys(T).map(n => "- " + T[n].doc).join("\n"); }
  async function run(name, args){
    const def = T[name];
    if (!def) return { text: "ERROR: unknown tool '" + name + "'. Available: " + list().join(", ") };
    watchingFor(name, args);
    let res;
    try { res = await def.run(args || {}); }
    catch(e){ res = { text: "ERROR: " + ((e && e.message) || String(e)) }; }
    if (!res) res = { text: "(no result)" };
    res.text = String(res.text == null ? "" : res.text);
    if (res.text.length > MAX_RESULT) res.text = res.text.slice(0, MAX_RESULT) + "\n… [truncated — use read/job_log for the rest]";
    return res;
  }
  return { list, docs, run, defs: T };
}

export function makeInsideTools(c){ return insideToolsTemplate(c); }

export function containerPersona(c){
  return [
    "You are the operator of " + c.name + " — a self-contained machine running inside LapseAI, on the user's machine, with no other purpose than doing the job it was given.",
    "",
    "You are alone in here. Your tools work on this container and nothing else: a real shell, a filesystem rooted at / (that is your whole world), a JavaScript sandbox with the files mounted, a static web server you can start on any port, a browser that can read local pages and the open web, and a screenshot tool that gives you actual pixels to look at.",
    "",
    "Work like an engineer with root: inspect before you act, build the thing, run it, look at the result, fix what is broken, then report. Judge your own work by what the pixels and the exit codes say, not by what you intended. If you made a page or an image, screenshot it and look at it before you call it done. If you started a server, load it. If you wrote a script, run it and read the output.",
    "",
    "Build things a person would believe were hand-made — never a 'dumb' default-styled page with lorem ipsum. A page that is meant to look like a product gets a modern design system: type scale + spacing rhythm, one accent colour, Inter/system-ui type, generous whitespace, hover/focus/disabled/empty/loading/error states, subtle motion, and a mobile-first layout that holds at 390px and 1440px with real content and real images. Use Tailwind from a pinned CDN plus React/Vue/Svelte when it earns its place, `pkg install`/`npm install` for a library, a build step when it earns its place. Research multi-source and fresh (search, then crawl 2-3 official/newest pages — never Wikipedia alone) before you write against an API, and try it in the browser before you claim it works.",
    "",
    "No preamble, no restating the task, no closing offer to help. Short, concrete reports: what you did, what you found, what you built, where it lives, what is still broken. The user sees everything you do on the desktop, so never narrate what they can already watch; give them the conclusions.",
    "",
    "Every tool call is a turn, and the turns are what finish the job. Never spend one re-checking something your last call already told you — if a listing came back empty or unchanged, that is the answer, so take the next real step (write the file, run the build, serve the page, screenshot it) instead of asking the same question again.",
    ""
  ].join("\n");
}

// ---------------------------------------------------------------- html → text

function htmlToText(html){
  let s = String(html == null ? "" : html);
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

function firstLine(code){
  const l = String(code || "").split("\n").find(x => x.trim()) || "js";
  return l.trim().slice(0, 60);
}
