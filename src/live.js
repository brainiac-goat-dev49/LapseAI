// The live layer: the client half of the container registry.
//
// The server side (the `x-server-plugin` script at the top of index.html) is the
// only storage that survives a reload, a second tab or another device, and it is
// deliberately dumb: it holds a small record per machine and a lease per running
// job. This module is the half that talks to it.
//
//   · join(conv)      — tell the server which conversation this tab is looking at,
//                       subscribe to its topic, and take the current registry.
//   · announce(recs)  — mirror this tab's machines into the registry (the records
//                       are summaries; the disks never leave the browser).
//   · claim / release / heartbeat — take and hold a job's lease, so exactly one
//                       tab is executing it. When a tab holding a lease goes away
//                       the server publishes `orphan`, and another tab can take
//                       the job over.
//
// Two rules this module never breaks, because a socket here can be backed by the
// unsaved-preview server emulator, which runs the server script on this same
// thread:
//
//   1. Nothing runs inside a socket callback. Inbound frames are queued and
//      handled from a task; outbound frames are queued and flushed from a task.
//      A callback therefore never re-enters the emulator, and never touches the
//      DOM.
//   2. Nothing connects until there is a machine worth keeping alive — and, in the
//      editor preview, not even then unless go() is called, because the preview
//      server's state is thrown away on the next reload anyway. Production (the
//      saved generator) connects automatically.
//
// None of it is required for a machine to work: the container, its disk and its
// jobs belong to the page. When the socket is unavailable (offline, an in-app
// browser, an embedded frame the plugin refuses) everything keeps working locally
// and this layer only reports `status`. A 4403 is never retried: that is the
// platform saying sockets are not allowed in this frame.

const HB_EVERY = 6000;      // how often a held lease is refreshed
const HB_AFTER = 4000;      // ...but not more often than this since the last one
const MAX_OUT = 80;         // queued outbound frames before the oldest are dropped
const MAX_IN = 400;         // frames processed per drain, so a burst cannot spin

export function createLive(opts){
  opts = opts || {};
  const getClient = opts.getClient || (() => "");
  const onEvent = opts.onEvent || (() => {});
  const make = opts.socketFactory || (() => root.createServerSocket());
  const auto = opts.auto !== false;         // false: wait for go() (editor preview)

  let socket = null, status = "idle", reason = "";
  let conv = "", tabs = 1, rev = 0, backoff = 800, myId = "";
  let retryT = null, hbT = null, flushT = null, drainT = null, openT = null;
  let started = false, weClosed = false, fails = 0;
  const outbox = [];
  const inbox = [];
  const remote = new Map();                 // cid -> the server's record (this conversation)
  const leases = new Map();                 // "cid/jid" -> { cid, jid, at }
  let announced = new Set();                // machine ids this tab last mirrored

  function emit(ev){ try { onEvent(ev); } catch(e){} }
  function setStatus(s, why){
    if (s === status && why === reason) return;
    status = s; reason = why || "";
    emit({ type: "live-status", status: status, reason: reason });
  }

  // ---------------------------------------------------------------- outbound
  function send(obj){
    let text;
    try { text = JSON.stringify(obj); } catch(e){ return; }
    if (outbox.length >= MAX_OUT) {
      // A newer sync supersedes an older one; hello and leases are never dropped.
      if (obj.t === "sync") { for (let i = outbox.length - 1; i >= 0; i--) if (outbox[i].t === "sync") { outbox[i] = text; return; } }
      if (outbox.length >= MAX_OUT * 2) return;
    }
    outbox.push({ t: obj.t, text: text });
    scheduleFlush();
  }
  function scheduleFlush(){
    if (flushT) return;
    flushT = setTimeout(() => { flushT = null; flushOut(); }, 0);
  }
  function flushOut(){
    if (!socket || socket.readyState !== 1) return;
    let n = 0;
    while (outbox.length && n++ < MAX_OUT) {
      const f = outbox.shift();
      try { socket.send(f.text); } catch(e){ outbox.unshift(f); break; }
    }
    if (outbox.length) scheduleFlush();
  }

  // ---------------------------------------------------------------- inbound
  function scheduleDrain(){
    if (drainT) return;
    drainT = setTimeout(() => { drainT = null; drain(); }, 0);
  }
  function drain(){
    let n = 0;
    while (inbox.length && n++ < MAX_IN) {
      let m = null;
      try { m = JSON.parse(inbox.shift()); } catch(e){ continue; }
      if (m && typeof m.t === "string") { try { handle(m); } catch(e){} }
    }
    if (inbox.length) scheduleDrain();
    flushOut();
  }
  function handle(m){
    switch (m.t) {
      case "welcome":
        rev = +m.rev || 0;
        tabs = +m.tabs || 1;
        myId = m.you || myId;
        remote.clear();
        (m.cs || []).forEach(r => { if (r && r.id) remote.set(r.id, r); });
        emit({ type: "live-registry", records: [...remote.values()] });
        emit({ type: "live-tabs", n: tabs });
        break;
      case "tabs":
        tabs = +m.n || 1;
        emit({ type: "live-tabs", n: tabs });
        break;
      case "sync":
        // Our own echo still teaches us what the server actually stored (ids,
        // leases, last-seen); it just is not news worth an event.
        (m.cs || []).forEach(r => { if (r && r.id) remote.set(r.id, r); });
        if (m.from && m.from === getClient()) return;
        emit({ type: "live-sync", records: m.cs || [] });
        break;
      case "claim":
        if (m.cid && m.jid && remote.has(m.cid)) {
          const r = remote.get(m.cid), j = r.jobs && r.jobs[m.jid];
          if (j) { j.by = m.by; j.client = m.client; j.status = "running"; }
        }
        if (m.by !== myId) emit({ type: "live-claim", cid: m.cid, jid: m.jid, title: m.title });
        break;
      case "release":
        if (m.cid && m.jid && remote.has(m.cid)) {
          const r = remote.get(m.cid), j = r.jobs && r.jobs[m.jid];
          if (j) { j.by = ""; j.status = m.status || "done"; }
        }
        break;
      case "taken":
        emit({ type: "live-taken", cid: m.cid, jid: m.jid });
        break;
      case "orphan":
        if (m.cid && m.jid && remote.has(m.cid)) {
          const r = remote.get(m.cid), j = r.jobs && r.jobs[m.jid];
          if (j) { j.by = ""; j.status = "orphaned"; }
        }
        emit({ type: "live-orphan", cid: m.cid, jid: m.jid, title: m.title, kind: m.kind });
        break;
    }
  }

  // ---------------------------------------------------------------- socket
  function open(){
    if (socket || weClosed) return;
    let s;
    try { s = make(); } catch(e){ setStatus("unavailable", (e && e.message) || "no server socket"); return; }
    if (!s || typeof s.addEventListener !== "function") { setStatus("unavailable", "no server socket"); return; }
    socket = s;
    setStatus("connecting");
    // Every listener below only records state or posts a zero-delay task. No
    // socket API is called from inside a callback, and no DOM is touched.
    s.addEventListener("open", () => {
      backoff = 800;
      fails = 0;
      setStatus("on");
      hello();
      scheduleFlush();
      if (openT) clearTimeout(openT);
      openT = setTimeout(() => { openT = null; emit({ type: "live-open" }); }, 0);
    });
    s.addEventListener("message", (ev) => {
      if (typeof ev.data !== "string") return;
      if (inbox.length < MAX_IN * 4) inbox.push(ev.data);
      scheduleDrain();
    });
    s.addEventListener("close", (ev) => {
      socket = null;
      const code = ev && ev.code;
      if (weClosed) { setStatus("off"); return; }
      if (code === 4403) { setStatus("blocked", "the live layer is not available in an embedded frame"); return; }
      fails++;
      if (fails > 6) {
        // Stop hammering a server that is not answering: the machines keep
        // working regardless, and the badge offers a retry.
        setStatus("off", "the live layer could not stay connected");
        return;
      }
      setStatus("off", (ev && ev.reason) || ("connection closed (" + code + ")"));
      if (retryT) clearTimeout(retryT);
      retryT = setTimeout(() => { retryT = null; open(); }, backoff);
      backoff = Math.min(15000, Math.round(backoff * 1.7));
    });
    s.addEventListener("error", () => {});
  }
  function hello(){
    announced = new Set();          // the welcome carries the registry; nothing is "gone" yet
    send({ t: "hello", client: getClient(), conv: conv });
  }
  function startHeartbeat(){
    if (hbT) return;
    hbT = setInterval(() => {
      const now = Date.now();
      for (const l of leases.values()) {
        if (now - l.at < HB_AFTER) continue;
        l.at = now;
        send({ t: "hb", client: getClient(), cid: l.cid, jid: l.jid });
      }
    }, HB_EVERY);
  }

  return {
    // Connect now, even in the editor preview. Only useful for testing the layer
    // where the platform has no production server to talk to.
    go(){
      if (started) return;
      started = true;
      open();
    },
    // Try again after the layer gave up (or was blocked). Safe to call any time.
    retry(){
      if (!started) return;
      weClosed = false; fails = 0; backoff = 800;
      if (socket) return;
      open();
    },
    // Which conversation this tab is looking at. Safe to call repeatedly.
    join(id){
      id = String(id || "");
      if (id === conv) return;
      conv = id;
      remote.clear();
      announced = new Set();
      emit({ type: "live-registry", records: [] });
      if (started) { hello(); scheduleFlush(); }
      else if (auto) this.go();
    },
    // Mirror this tab's machines into the registry. Records are summaries; ids
    // that were mirrored before but are absent now are removed.
    announce(records){
      if (!conv || !started) return;
      const cs = (records || []).filter(r => r && r.id);
      const ids = new Set(cs.map(r => r.id));
      const gone = [...announced].filter(id => !ids.has(id));
      announced = ids;
      send({ t: "sync", client: getClient(), conv: conv, cs: cs, gone: gone });
    },
    claim(cid, jid){
      if (!conv || !started || !cid || !jid) return;
      leases.set(cid + "/" + jid, { cid: cid, jid: jid, at: Date.now() });
      send({ t: "claim", client: getClient(), cid: cid, jid: jid });
      startHeartbeat();
    },
    release(cid, jid, st){
      if (!cid || !jid) return;
      leases.delete(cid + "/" + jid);
      if (started) send({ t: "release", client: getClient(), cid: cid, jid: jid, status: st || "done" });
    },
    // Give a lease up without claiming a result (the user stopped the job).
    forget(cid, jid){
      if (!cid || !jid) return;
      leases.delete(cid + "/" + jid);
      if (started) send({ t: "forget", client: getClient(), cid: cid, jid: jid });
    },
    status(){
      const held = [];
      for (const l of leases.values()) held.push(l.cid + "/" + l.jid);
      return { status: status, reason: reason, conv: conv, started: started, auto: auto, me: myId,
        tabs: tabs, rev: rev, machines: remote.size, held: held, remote: [...remote.values()] };
    },
    close(){
      weClosed = true;
      if (retryT) { clearTimeout(retryT); retryT = null; }
      if (hbT) { clearInterval(hbT); hbT = null; }
      if (flushT) { clearTimeout(flushT); flushT = null; }
      if (drainT) { clearTimeout(drainT); drainT = null; }
      const s = socket;
      socket = null;
      if (s) { try { s.close(1000, "page closed"); } catch(e){} }
      setStatus("off");
    }
  };
}
