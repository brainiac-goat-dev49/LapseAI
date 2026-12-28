// Screenshots. Everything the agent can only "see" as pixels has to become a
// real PNG in the filesystem before it can look at it: canvases, DOM nodes (the
// container desktop, a rendered page), a preview that is running inside a
// window, or a remote URL rendered by an external screenshot service.
//
// Nothing here touches the VFS — the callers save the bytes and hand the path
// to view_image.

const THUM = "https://image.thum.io/get";
const MSHOTS = "https://s0.wp.com/mshots/v1";

let htiP = null;
function loadHti(){
  if (!htiP) htiP = import("https://esm.sh/html-to-image@1.11.11");
  return htiP;
}

export function parseDataUrl(dataUrl){
  const m = String(dataUrl).match(/^data:([^;,]*)(;base64)?,(.*)$/s);
  if (!m) throw new Error("not a data URL");
  const mime = m[1] || "application/octet-stream";
  const body = m[3];
  if (!m[2]) return { mime, bytes: new TextEncoder().encode(decodeURIComponent(body)) };
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { mime, bytes };
}

export function bytesToDataUrl(bytes, mime){
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return "data:" + (mime || "image/png") + ";base64," + btoa(bin);
}

// A DOM node (a window, the desktop, a rendered preview) → PNG data URL.
export async function nodeToDataUrl(node, opts){
  opts = opts || {};
  const m = await loadHti();
  const rect = node.getBoundingClientRect();
  const width = Math.max(1, Math.round(opts.width || rect.width));
  const height = Math.max(1, Math.round(opts.height || rect.height));
  return m.toPng(node, {
    pixelRatio: Math.min(2, opts.scale || 1),
    width, height,
    backgroundColor: opts.bg || "#0b0d12",
    cacheBust: true,
    filter: opts.filter,
    style: opts.style
  });
}

export function canvasToDataUrl(canvas, opts){
  opts = opts || {};
  return canvas.toDataURL(opts.mime || "image/png", opts.quality);
}

// A same-origin iframe that we own (a preview page): rasterize its body.
export async function frameToDataUrl(frame, opts){
  const doc = frame.contentDocument;
  if (!doc || !doc.body) throw new Error("nothing to capture (the frame is not ready)");
  const html = "<!doctype html><html><head>" + doc.head.innerHTML + "</head><body>" + doc.body.innerHTML + "</body></html>";
  return htmlToDataUrl(html, opts);
}

// Standalone HTML → PNG, by rasterizing it in an offscreen iframe.
export async function htmlToDataUrl(html, opts){
  opts = opts || {};
  const width = Math.max(1, opts.width || 1024);
  const wanted = Math.max(0, opts.height || 0);
  const height = Math.max(1, wanted || 768);
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-scripts");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:" + width + "px;height:" + height + "px;border:0;background:#fff;";
  document.body.appendChild(frame);
  try {
    frame.srcdoc = String(html);
    await waitFrame(frame, opts.wait || 350);
    const doc = frame.contentDocument;
    const h = Math.max(wanted || 0, doc && doc.body ? doc.body.scrollHeight : height, 1);
    frame.style.height = h + "px";
    await new Promise(r => setTimeout(r, 120));
    return await nodeToDataUrl(frame.contentDocument.documentElement, { width, height: h, scale: opts.scale, bg: opts.bg || "#ffffff" });
  } finally {
    frame.remove();
  }
}

function waitFrame(frame, ms){
  return new Promise(resolve => {
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    frame.addEventListener("load", () => setTimeout(fin, ms), { once: true });
    setTimeout(fin, ms + 4000);
  });
}

// A remote URL → PNG, via a rendering service. We cannot read pixels out of a
// cross-origin iframe, so the page is rendered server-side and the image is
// fetched back through the proxy.
export async function urlToDataUrl(fetchBytes, url, opts){
  opts = opts || {};
  const w = opts.width || 1100;
  const attempts = [];
  attempts.push(THUM + "/width/" + w + (opts.crop ? "/crop/" + opts.crop : "") +
    (opts.wait ? "/wait/" + Math.min(30, Math.round(opts.wait / 1000)) : "") + "/" + url);
  if (!opts.noFallback) {
    attempts.push(MSHOTS + "/" + encodeURIComponent(url) + "?w=" + w + (opts.crop ? "&h=" + opts.crop : ""));
  }
  let lastErr = null;
  for (const endpoint of attempts) {
    try {
      const bytes = await fetchBytes(endpoint);
      if (!bytes || bytes.length < 200) { lastErr = new Error("screenshot service returned " + (bytes ? bytes.length + " bytes" : "nothing")); continue; }
      if (!looksPng(bytes) && !looksJpeg(bytes)) { lastErr = new Error("screenshot service did not return an image"); continue; }
      return { bytes, mime: looksPng(bytes) ? "image/png" : "image/jpeg", source: endpoint };
    } catch(e){ lastErr = e; }
  }
  throw lastErr || new Error("screenshot failed");
}

function looksPng(b){ return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47; }
function looksJpeg(b){ return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff; }

export function isDataUrl(s){ return /^data:/i.test(String(s || "")); }

// Build a data URL from an <img>/<canvas> source (used by the desktop's
// "capture this window" buttons).
export function elementSourceToDataUrl(el){
  if (el && el.tagName === "CANVAS") return canvasToDataUrl(el);
  return null;
}

export function downloadDataUrl(dataUrl, filename){
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename || "screenshot.png";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function textDoc(text, title){
  const esc = String(text == null ? "" : text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return "<!doctype html><html><head><meta charset=\"utf-8\"><title>" + esc.slice(0, 60) + "</title>" +
    "<style>html,body{margin:0;background:#0d1117;color:#c9d1d9;}" +
    "pre{padding:18px 20px;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;}" +
    "</style></head><body><pre>" + esc + "</pre></body></html>";
}

// A page captured off-screen has no origin, so every relative reference in it
// (stylesheets, images, scripts) would resolve against the app's own URL and
// fail. Inline them: the caller supplies `getRef(ref) -> {bytes, mime} | null`.
export async function inlineRefs(html, getRef){
  if (!getRef) return html;
  const dataUrl = (bytes, mime) => bytesToDataUrl(bytes, mime || "application/octet-stream");
  const isAbs = (u) => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|data:)/i.test(String(u).trim());
  const grab = async (ref) => {
    const r0 = String(ref || "").trim().split(/\s+/)[0];
    if (!r0 || isAbs(r0)) return null;
    try { return await getRef(r0); } catch(e){ return null; }
  };
  let out = String(html);

  const links = [...out.matchAll(/<link\b[^>]*>/gi)];
  for (const m of links) {
    const tag = m[0];
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) continue;
    const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
    const got = href ? await grab(href) : null;
    if (!got) continue;
    const css = new TextDecoder().decode(got.bytes);
    out = out.replace(tag, "<style>\n" + css.replace(/<\/(style)/gi, "<\\/$1") + "\n</style>");
  }

  const imgs = [...out.matchAll(/<(?:img|source|video|audio|iframe)\b[^>]*>/gi)];
  for (const m of imgs) {
    const tag = m[0];
    const sm = tag.match(/\b(src|poster)\s*=\s*["']([^"']+)["']/i);
    if (!sm) continue;
    const got = await grab(sm[2]);
    if (!got) continue;
    out = out.replace(tag, tag.replace(sm[0], sm[1] + '="' + dataUrl(got.bytes, got.mime) + '"'));
  }

  const scripts = [...out.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>\s*<\/script>/gi)];
  for (const m of scripts) {
    const got = await grab(m[1]);
    if (!got) continue;
    const code = new TextDecoder().decode(got.bytes).replace(/<\/(script)/gi, "<\\/$1");
    out = out.replace(m[0], "<script>\n" + code + "\n</script>");
  }
  return out;
}

// One entry point for "turn that thing into pixels", shared by the workspace
// screenshot tool and the container shot tool.
//
//   target         a path in `fs`, an https URL, a localhost URL, or "desktop"
//   fs             a vfs (host or a container-scoped facade)
//   fetchBytes(url)  → Uint8Array, for remote rendering services and downloads
//   localRequest(url) → a served response, for the container's own web server
//   captureDesktop()  → a data URL of the mounted desktop, if there is one
export async function captureTarget(spec){
  spec = spec || {};
  const target = String(spec.target == null ? "" : spec.target).trim();
  if (!target) throw new Error("nothing to capture");
  const width = Math.max(200, Math.min(1600, parseInt(spec.width, 10) || 1100));
  const height = Math.max(150, Math.min(1600, parseInt(spec.height, 10) || 0)) || 0;
  const prepare = spec.getRef ? (html) => inlineRefs(html, spec.getRef) : (html) => html;

  if (target === "desktop") {
    if (!spec.captureDesktop) throw new Error("no desktop is mounted to capture");
    const dataUrl = await spec.captureDesktop();
    if (!dataUrl) throw new Error("the desktop capture returned nothing");
    const p = parseDataUrl(dataUrl);
    return { bytes: p.bytes, mime: p.mime, label: spec.label || "desktop" };
  }

  if (/^(https?:)?\/\//i.test(target) || /^(localhost|127\.0\.0\.1|[a-z0-9-]+\.local)(:\d+)?(\/|$)/i.test(target)) {
    const url = /^https?:\/\//i.test(target) ? target : "http://" + target;
    const local = spec.localRequest ? await spec.localRequest(url) : null;
    if (local) {
      if (local.status >= 400) throw new Error("HTTP " + local.status + " from " + url);
      if (local.bytes && isImageBytes(local.bytes, local.mime)) return { bytes: local.bytes, mime: local.mime, label: url };
      const raw = local.textOk ? local.text : textDoc("(binary response — " + (local.mime || "?") + ")", url);
      const html = await prepare(raw);
      const png = await htmlToDataUrl(html, { width, height: height || 760 });
      return { bytes: parseDataUrl(png).bytes, mime: "image/png", label: url };
    }
    const r = await urlToDataUrl((u) => spec.fetchBytes(u), url, { width, crop: height });
    return { bytes: r.bytes, mime: r.mime, label: url };
  }

  const fs = spec.fs;
  if (!fs) throw new Error("no filesystem to read " + target + " from");
  const p = target;
  if (!fs.exists(p)) throw new Error("no such path: " + p);
  if (fs.isDir(p)) throw new Error(p + " is a directory — point the screenshot at a file or a URL");
  const st = fs.stat(p);
  if (isImageBytes(null, st.mime || "") || /\.(png|jpe?g|gif|webp|avif)$/i.test(p)) {
    return { bytes: fs.readBytes(p), mime: st.mime || "image/png", label: p };
  }
  const text = fs.readText(p);
  const raw = /\.(html?|svg)$/i.test(p)
    ? (/<html/i.test(text) ? text : "<!doctype html><html><body>" + text + "</body></html>")
    : textDoc(text, p);
  const html = await prepare(raw);
  const png = await htmlToDataUrl(html, { width, height: height || 760 });
  return { bytes: parseDataUrl(png).bytes, mime: "image/png", label: p };
}

function isImageBytes(bytes, mime){
  if (/^image\//.test(mime || "")) return true;
  if (!bytes || bytes.length < 12) return false;
  return (bytes[0] === 0x89 && bytes[1] === 0x50) || (bytes[0] === 0xff && bytes[1] === 0xd8) ||
    (bytes[0] === 0x47 && bytes[1] === 0x49) || (bytes[8] === 0x57 && bytes[9] === 0x45);
}
