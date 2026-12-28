// Rich views for the transcript: live canvases, sandboxed HTML previews, and
// the code / preview / edit switching that every code block gets.

export function htmlPreview(html, opts){
  opts = opts || {};
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", opts.scripts === false ? "" : "allow-scripts allow-forms allow-modals allow-popups");
  f.setAttribute("referrerpolicy", "no-referrer");
  f.srcdoc = String(html == null ? "" : html);
  f.style.height = (opts.height || 420) + "px";
  return f;
}

export function htmlDocument(inner, opts){
  opts = opts || {};
  const base = opts.base || "";
  return "<!doctype html><html><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
    (base ? "<base href=\"" + base + "\">" : "") +
    "<style>html,body{margin:0;padding:12px;background:#fff;color:#111;font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;}" +
    "img,svg,canvas,video{max-width:100%;}" +
    (opts.css || "") + "</style></head><body>" + inner + "</body></html>";
}

// A canvas that is not on screen must not draw. A phone runs the whole app on
// one battery, and a window that has been minimised (or a desktop scrolled far
// out of the chat) would otherwise keep burning frames at 60 Hz for nothing.
// These two helpers are the single place that notices a program becoming
// visible again: one shared timer polls the quiet ones, so a restored window,
// a scrolled-into-view desktop, or a returning tab all revive on their own
// without every caller having to wire up a visibility hook.
const idlePrograms = new Set();
let idleTimer = 0;
function idleRevive(){
  if (!idlePrograms.size) { clearInterval(idleTimer); idleTimer = 0; return; }
  if (typeof document !== "undefined" && document.hidden) return;
  for (const p of [...idlePrograms]) if (p.__revive()) idlePrograms.delete(p);
}
function idleAdd(p){
  idlePrograms.add(p);
  if (!idleTimer) idleTimer = setInterval(idleRevive, 450);
}
function idleDrop(p){
  if (idlePrograms.delete(p) && !idlePrograms.size && idleTimer) {
    clearInterval(idleTimer); idleTimer = 0;
  }
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (!document.hidden) idleRevive(); });
}

// A canvas program. The code either defines draw(ctx, w, h, t, frame) or is the
// body of such a function — either way it is re-run every frame when it looks
// time-dependent, and drawn once when it does not.
export function canvasProgram(code, opts){
  opts = opts || {};
  const pane = document.createElement("div");
  pane.className = "canvasPane";
  const cv = document.createElement("canvas");
  pane.appendChild(cv);
  const ctx = cv.getContext("2d");
  let dpr = 1, raf = 0, t0 = performance.now(), frame = 0, stopped = false;

  const src = String(code == null ? "" : code);
  const animated = opts.animate != null ? !!opts.animate : /\b(t|frame|time|anim|Date\.now|performance\.now)\b/.test(src);

  let drawFn = null;
  try {
    const body = /(^|\n)\s*(function\s+draw\b|const\s+draw\s*=|let\s+draw\s*=|var\s+draw\s*=)/.test(src)
      ? "let exportsDraw = null;\n" + src.replace(/\b(?:const|let|var)\s+draw\s*=/, "exportsDraw =") + "\nreturn typeof draw === 'function' ? draw : exportsDraw;"
      : "return function(ctx, w, h, t, frame){\n" + src + "\n};";
    const factory = new Function("ctx", "w", "h", "t", "frame", body);
    drawFn = factory();
  } catch(e){ drawFn = { error: e }; }

  // Assigning canvas.width/height reallocates the backing store, so it is only
  // done when the size really changed — the draw loop measures every frame, and
  // on a phone that reallocation was pure waste on 59 frames out of 60.
  let pxW = 0, pxH = 0;
  function size(){
    const rect = pane.getBoundingClientRect();
    const w = Math.max(80, Math.round(opts.width || rect.width || 480));
    // With an aspect, the height follows the width (so the picture keeps its
    // shape in a narrow column); opts.height is then a ceiling, not a size.
    let h;
    if (opts.aspect) {
      h = Math.round(w / opts.aspect);
      if (opts.height) h = Math.min(h, Math.round(opts.height));
    } else {
      h = Math.round(opts.height || 300);
    }
    h = Math.max(60, h);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (pw !== pxW || ph !== pxH) {
      pxW = pw; pxH = ph;
      cv.width = pw;
      cv.height = ph;
    }
    cv.style.height = h + "px";
    return { w, h };
  }

  function once(){
    const { w, h } = size();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (drawFn && drawFn.error) throw drawFn.error;
    if (typeof drawFn === "function") drawFn(ctx, w, h, (performance.now() - t0) / 1000, frame, dpr);
  }

  // Width/height are zero for a canvas inside a minimised window (display:none)
  // or one that was detached from the document, which is exactly the case that
  // must stop costing frames.
  function onScreen(){
    if (typeof document !== "undefined" && document.hidden) return false;
    if (!cv.isConnected) return false;
    const r = pane.getBoundingClientRect();
    return r.width > 3 && r.height > 3;
  }

  // How long one draw takes, smoothed, decides the frame rate: a phone filling a
  // big canvas gets 30 fps (half the work, and these are drawings, not games),
  // while a fast device keeps a smooth 60.
  let lastDraw = 0, cost = 0, target = 0;
  function loop(){
    raf = 0;
    if (stopped) return;
    if (!onScreen()) { idleAdd(api); return; }
    const now = performance.now();
    if (target && now - lastDraw < target - 1) { raf = requestAnimationFrame(loop); return; }
    try { once(); frame++; } catch(e){ pane.dataset.error = String(e && e.message || e); return; }
    const end = performance.now();
    cost = cost ? cost * 0.9 + (end - now) * 0.1 : (end - now);
    lastDraw = end;
    target = cost > 12 ? 33 : 0;
    if (animated) raf = requestAnimationFrame(loop);
  }
  function start(){ if (!raf && !stopped) raf = requestAnimationFrame(loop); }
  function stop(){ stopped = true; idleDrop(api); if (raf) cancelAnimationFrame(raf); raf = 0; }
  function restart(){ stopped = false; t0 = performance.now(); frame = 0; idleDrop(api); start(); }
  function render(){
    idleDrop(api);
    if (animated) { stopped = false; start(); }
    else { try { once(); } catch(e){ pane.dataset.error = String(e && e.message || e); } }
  }
  // Called by the shared reaper; true means "taken care of, stop polling me".
  function __revive(){
    if (stopped || !animated) return true;
    if (!onScreen()) return false;
    start();
    return true;
  }

  let ro = null;
  if (typeof ResizeObserver !== "undefined") {
    // Redraw only on a real width change — height changes are our own doing and
    // re-entering here would spin the observer.
    let lastW = 0;
    ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (Math.abs(w - lastW) < 2) return;
      lastW = w;
      try { size(); } catch(e){ return; }
      if (!animated) { try { once(); } catch(e){} }
    });
    try { ro.observe(pane); } catch(e){}
  }

  const api = {
    el: pane, canvas: cv, animated,
    start, stop, restart, render,
    size, onScreen,
    error: () => drawFn && drawFn.error ? drawFn.error : (pane.dataset.error || null),
    watch(node){ if (ro && node) ro.observe(node); },
    capture: () => cv.toDataURL("image/png"),
    __revive
  };
  return api;
}

// A tiny control bar shared by the canvas and preview panes.
export function viewBar(left, buttons){
  const bar = document.createElement("div");
  bar.className = "vwbar";
  if (left) {
    const s = document.createElement("span");
    s.textContent = left;
    bar.appendChild(s);
  }
  const sp = document.createElement("span");
  sp.className = "spacer";
  bar.appendChild(sp);
  (buttons || []).forEach(b => {
    const el = document.createElement("button");
    el.className = "cb-btn";
    el.textContent = b.label;
    el.addEventListener("click", b.onClick);
    bar.appendChild(el);
  });
  return bar;
}
