// The questions the UI asks the reader.
//
// Native prompt()/confirm() are the wrong tool here: they are suppressed inside
// a sandboxed frame (the generator runs in one), they look nothing like the rest
// of the app, and on a phone they cover the whole screen. So every question is
// drawn with the page's own CSS.
//
//   import { ask, confirmBox } from "./dialog.js";
//   const name = await ask(hostEl, { title: "rename", value: old });
//   if (await confirmBox(hostEl, { title: "delete " + p, danger: true })) …

function el(tag, cls, text){
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function open(host, o, kind){
  if (!host || !host.isConnected) host = document.body;
  const fixed = host === document.body || host === document.documentElement;
  return new Promise((resolve) => {
    const scrim = el("div", "dlgScrim" + (fixed ? " dlgFix" : ""));
    const box = el("div", "dlgBox" + (o.danger ? " danger" : ""));
    if (o.title) box.appendChild(el("div", "dlgTitle", o.title));
    if (o.body) box.appendChild(el("div", "dlgBody", o.body));
    let input = null;
    if (kind === "ask") {
      input = el("input", "dlgIn");
      input.type = o.type || "text";
      input.value = o.value == null ? "" : String(o.value);
      input.placeholder = o.placeholder || "";
      input.spellcheck = false;
      box.appendChild(input);
    }
    const row = el("div", "dlgRow");
    const info = kind === "info";
    const cancel = el("button", "dtBtn", o.cancelLabel || "cancel");
    const ok = el("button", "dtBtn " + (o.danger ? "danger" : "primary"),
      o.okLabel || (kind === "ask" ? "ok" : info ? "close" : (o.danger ? "delete" : "yes")));
    if (info) ok.className = "dtBtn primary";
    if (!info) row.appendChild(cancel);
    row.appendChild(ok);
    box.appendChild(row);
    scrim.appendChild(box);
    host.appendChild(scrim);

    let closed = false;
    function done(v){
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", key, true);
      scrim.remove();
      resolve(v);
    }
    function key(e){
      if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); done(kind === "ask" ? null : false); }
      else if (e.key === "Enter" && (kind === "ask" || kind === "info")) { e.stopPropagation(); e.preventDefault(); done(kind === "ask" ? input.value.trim() : true); }
    }
    document.addEventListener("keydown", key, true);
    cancel.addEventListener("click", (e) => { e.stopPropagation(); done(kind === "ask" ? null : false); });
    ok.addEventListener("click", (e) => { e.stopPropagation(); done(kind === "ask" ? input.value.trim() : true); });
    scrim.addEventListener("pointerdown", (e) => { if (e.target === scrim) { e.stopPropagation(); done(kind === "ask" ? null : false); } });
    setTimeout(() => { try { input ? (input.focus(), input.select()) : ok.focus(); } catch(e){} }, 30);
  });
}

// Resolves with the trimmed text, or null if the reader cancelled or left it empty.
export function ask(host, o){ return open(host, o || {}, "ask").then(v => (v == null || v === "" ? null : v)); }
export function confirmBox(host, o){ return open(host, o || {}, "confirm"); }
// A read-only notice with one "close" button (properties boxes, explanations).
export function infoBox(host, o){ return open(host, o || {}, "info"); }
