// A small code editor: a transparent textarea over a highlighted <pre>
// backdrop, a line-number gutter, tab/auto-indent, and language-specific
// highlighting. No dependencies, instant, works with no network.
//
//   const ed = createEditor({ value, language, onChange, onSave, onRun });
//   host.appendChild(ed.el);
//
// Pass `rich: true` and the same object is served by Monaco instead (src/monaco.js)
// as soon as it has loaded: the plain editor is mounted first and swapped out, so
// the surface is never empty and a CDN that cannot be reached just leaves the
// plain editor in place. Every caller uses the same methods either way.

import { loadMonaco, createMonacoEditor } from "./monaco.js";

const KEYWORDS_JS = "await async break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield true false null undefined NaN Infinity as get set";
const KEYWORDS_PY = "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None self";
const KEYWORDS_SH = "if then else elif fi for while do done case esac function return local export echo cd ls cat grep sed awk";

function esc(s){
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function wrap(cls, text){ return '<span class="tk-' + cls + '">' + esc(text) + "</span>"; }

// Tokenizers are deliberately line-oriented and forgiving: the cost of a
// mis-coloured token is zero, the cost of a thrown exception is a broken editor.
function hlJs(src){
  const out = [];
  const rx = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\b\d[\w.]*\b)|([A-Za-z_$][\w$]*)|([{}()[\];,.:?=+\-*/%<>!&|^~]+)|(\s+)/g;
  let m, last = 0;
  const kw = new Set(KEYWORDS_JS.split(" "));
  while ((m = rx.exec(src))) {
    if (m.index > last) out.push(esc(src.slice(last, m.index)));
    last = rx.lastIndex;
    if (m[1]) out.push(wrap("cm", m[1]));
    else if (m[2]) out.push(wrap("st", m[2]));
    else if (m[3]) out.push(wrap("nu", m[3]));
    else if (m[4]) out.push(kw.has(m[4]) ? wrap("kw", m[4]) : (src[rx.lastIndex] === "(" ? wrap("fn", m[4]) : esc(m[4])));
    else if (m[5]) out.push(wrap("op", m[5]));
    else out.push(esc(m[6]));
  }
  if (last < src.length) out.push(esc(src.slice(last)));
  return out.join("");
}

function hlPy(src){
  const kw = new Set(KEYWORDS_PY.split(" "));
  const out = [];
  const rx = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?)|(\b\d[\w.]*\b)|([A-Za-z_]\w*)|(\s+)|([^\sA-Za-z_0-9]+)/g;
  let m, last = 0;
  while ((m = rx.exec(src))) {
    if (m.index > last) out.push(esc(src.slice(last, m.index)));
    last = rx.lastIndex;
    if (m[1]) out.push(wrap("cm", m[1]));
    else if (m[2]) out.push(wrap("st", m[2]));
    else if (m[3]) out.push(wrap("nu", m[3]));
    else if (m[4]) out.push(kw.has(m[4]) ? wrap("kw", m[4]) : esc(m[4]));
    else if (m[5]) out.push(esc(m[5]));
    else out.push(wrap("op", m[6]));
  }
  if (last < src.length) out.push(esc(src.slice(last)));
  return out.join("");
}

function hlShell(src){
  const kw = new Set(KEYWORDS_SH.split(" "));
  const out = [];
  const rx = /(#[^\n]*)|("(?:\\.|[^"\\])*"|'[^']*')|(\$[\w@#?*!$-]*|\$\{[^}]*\})|(\b\d+\b)|(\s+)|([{}()[\];,.:?=+\-*/%<>!&|^~]+)|([A-Za-z_][\w-]*)/g;
  let m, last = 0;
  while ((m = rx.exec(src))) {
    if (m.index > last) out.push(esc(src.slice(last, m.index)));
    last = rx.lastIndex;
    if (m[1]) out.push(wrap("cm", m[1]));
    else if (m[2]) out.push(wrap("st", m[2]));
    else if (m[3]) out.push(wrap("va", m[3]));
    else if (m[4]) out.push(wrap("nu", m[4]));
    else if (m[5]) out.push(esc(m[5]));
    else if (m[6]) out.push(wrap("op", m[6]));
    else out.push(kw.has(m[7]) ? wrap("kw", m[7]) : esc(m[7]));
  }
  if (last < src.length) out.push(esc(src.slice(last)));
  return out.join("");
}

function hlHtml(src){
  const out = [];
  const rx = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:-]*)|("[^"]*"|'[^']*')|(\/?>)|([A-Za-z-]+)(?==)|(\s+)|([^\s]+)/g;
  let m, last = 0;
  while ((m = rx.exec(src))) {
    if (m.index > last) out.push(esc(src.slice(last, m.index)));
    last = rx.lastIndex;
    if (m[1]) out.push(wrap("cm", m[1]));
    else if (m[2]) out.push(wrap("tg", m[2]));
    else if (m[3]) out.push(wrap("st", m[3]));
    else if (m[4]) out.push(wrap("tg", m[4]));
    else if (m[5]) out.push(wrap("at", m[5]));
    else if (m[6]) out.push(esc(m[6]));
    else out.push(esc(m[7]));
  }
  if (last < src.length) out.push(esc(src.slice(last)));
  return out.join("");
}

function hlCss(src){
  const out = [];
  const rx = /(\/\*[\s\S]*?\*\/)|(@[\w-]+)|("[^"]*"|'[^']*')|(#[0-9a-fA-F]{3,8}\b)|(\d[\w.%]*)|\s*([{}:;])|\s*([\w-]+)(?=\s*:)|(\s+)|([^\s{}:;]+)/g;
  let m, last = 0;
  while ((m = rx.exec(src))) {
    if (m.index > last) out.push(esc(src.slice(last, m.index)));
    last = rx.lastIndex;
    if (m[1]) out.push(wrap("cm", m[1]));
    else if (m[2]) out.push(wrap("kw", m[2]));
    else if (m[3]) out.push(wrap("st", m[3]));
    else if (m[4]) out.push(wrap("nu", m[4]));
    else if (m[5]) out.push(wrap("nu", m[5]));
    else if (m[6]) out.push(wrap("op", m[6]));
    else if (m[7]) out.push(wrap("at", m[7]));
    else if (m[8]) out.push(esc(m[8]));
    else out.push(esc(m[9]));
  }
  if (last < src.length) out.push(esc(src.slice(last)));
  return out.join("");
}

function hlMd(src){
  const out = [];
  src.split("\n").forEach((line, i, arr) => {
    let h = esc(line);
    h = h.replace(/^(#{1,6} .*)$/g, '<span class="tk-kw">$1</span>');
    h = h.replace(/(\*\*[^*]+\*\*|__[^_]+__)/g, '<span class="tk-st">$1</span>');
    h = h.replace(/(`[^`]+`)/g, '<span class="tk-at">$1</span>');
    h = h.replace(/^(\s*[-*+] )/g, '<span class="tk-op">$1</span>');
    h = h.replace(/^(&gt;.*)$/g, '<span class="tk-cm">$1</span>');
    out.push(h);
    if (i < arr.length - 1) out.push("\n");
  });
  return out.join("");
}

export function highlight(src, lang){
  try {
    const l = String(lang || "").toLowerCase();
    if (/^(js|jsx|ts|tsx|javascript|typescript|json)$/.test(l)) return hlJs(src);
    if (/^(py|python)$/.test(l)) return hlPy(src);
    if (/^(sh|bash|shell|zsh|console)$/.test(l)) return hlShell(src);
    if (/^(html|htm|xml|svg|vue)$/.test(l)) return hlHtml(src);
    if (/^(css|scss|less)$/.test(l)) return hlCss(src);
    if (/^(md|markdown)$/.test(l)) return hlMd(src);
    return esc(src);
  } catch(e){ return esc(src); }
}

export function langFromPath(path){
  const m = String(path || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = m ? m[1] : "";
  const map = {
    js: "js", mjs: "js", cjs: "js", jsx: "js", ts: "js", tsx: "js", json: "json", jsonc: "json",
    py: "python", sh: "bash", bash: "bash", zsh: "bash", txt: "text", md: "markdown", markdown: "markdown",
    html: "html", htm: "html", xml: "xml", svg: "svg", css: "css", scss: "css", yml: "yaml", yaml: "yaml",
    csv: "csv", sql: "sql", c: "c", h: "c", cpp: "cpp", rs: "rust", go: "go", java: "java"
  };
  return map[ext] || "text";
}

function createPlainEditor(opts){
  opts = opts || {};
  const state = { value: String(opts.value == null ? "" : opts.value), lang: opts.language || "text", readOnly: !!opts.readOnly };

  function commentStyle(lang){
    const l = String(lang || "").toLowerCase();
    if (/^(js|jsx|ts|tsx|javascript|typescript|json|c|cpp|rs|rust|go|java)$/.test(l)) return { line: "//" };
    if (/^(py|python|sh|bash|shell|zsh|console|yaml|yml)$/.test(l)) return { line: "#" };
    if (/^(html|htm|xml|svg|vue|md|markdown)$/.test(l)) return { wrap: ["<!-- ", " -->"] };
    if (/^(css|scss|less)$/.test(l)) return { wrap: ["/* ", " */"] };
    return { line: "//" };
  }

  const el = document.createElement("div");
  el.className = "ed";
  const gutter = document.createElement("div");
  gutter.className = "ed-gutter";
  const curLine = document.createElement("div");
  curLine.className = "ed-curline";
  const code = document.createElement("pre");
  code.className = "ed-hl";
  code.setAttribute("aria-hidden", "true");
  const ta = document.createElement("textarea");
  ta.className = "ed-in";
  ta.spellcheck = false;
  ta.autocapitalize = "off";
  ta.autocomplete = "off";
  ta.setAttribute("autocorrect", "off");
  ta.wrap = "off";
  if (state.readOnly) ta.readOnly = true;
  el.appendChild(curLine);
  el.appendChild(gutter);
  el.appendChild(code);
  el.appendChild(ta);

  function lines(){ return state.value.split("\n").length; }
  function paintGutter(){
    const n = lines();
    let out = "";
    for (let i = 1; i <= n; i++) out += i + "\n";
    gutter.textContent = out;
  }
  // The current-line band is a separate element behind everything, positioned by
  // arithmetic on the line height — the textarea cannot tell us where a line is.
  let lineH = 0;
  function measureLine(){
    try {
      const cs = getComputedStyle(ta);
      lineH = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.5) || 18;
    } catch(e){ lineH = lineH || 18; }
    return lineH;
  }
  function paintCurLine(){
    const info = caretInfo();
    const lh = lineH || measureLine();
    curLine.style.height = lh + "px";
    curLine.style.transform = "translateY(" + Math.round((info.line - 1) * lh - ta.scrollTop + 8) + "px)";
  }
  function paint(){
    const v = state.value;
    code.innerHTML = highlight(v + (v.endsWith("\n") ? " " : ""), state.lang);
    paintGutter();
    syncScroll();
    if (!lineH) measureLine();
    paintCurLine();
  }
  function syncScroll(){
    code.style.transform = "translate(" + (-ta.scrollLeft) + "px," + (-ta.scrollTop) + "px)";
    gutter.scrollTop = ta.scrollTop;
    paintCurLine();
  }
  function setValue(v, keepCaret, reset){
    const caret = keepCaret ? ta.selectionStart : null;
    state.value = String(v == null ? "" : v);
    ta.value = state.value;
    paint();
    if (caret != null) { try { ta.selectionStart = ta.selectionEnd = Math.min(caret, state.value.length); } catch(e){} }
    if (reset) resetHistory();
    else commitNew();
  }
  function setLanguage(l){ state.lang = l || "text"; paint(); }

  // ---------------------------------------------------------------- history
  // A plain undo stack of {value, caret} snapshots. Edits that arrive within
  // COALESCE ms of each other merge into one undo step, so Ctrl+Z undoes a word
  // or a burst of typing rather than a single character. Programmatic setValue
  // goes through the same stack, so undo fixes an "insert snippet" too — call
  // resetHistory() after loading a document from disk, which is what the apps do.
  const COALESCE = 400;
  const MAX_HISTORY = 500;
  let hist = [{ v: state.value, s: 0, e: 0 }];
  let hIdx = 0;
  let hAt = 0;
  function historyInfo(){ return { canUndo: hIdx > 0, canRedo: hIdx < hist.length - 1, depth: hist.length, index: hIdx }; }
  function fireHistory(){ if (opts.onHistory) { try { opts.onHistory(historyInfo()); } catch(e){} } }
  function resetHistory(){
    hist = [{ v: state.value, s: ta.selectionStart, e: ta.selectionEnd }];
    hIdx = 0; hAt = Date.now();
    fireHistory();
  }
  function pushStep(){
    hist = hist.slice(0, hIdx + 1);
    hist.push({ v: ta.value, s: ta.selectionStart, e: ta.selectionEnd });
    if (hist.length > MAX_HISTORY) hist.shift();
    hIdx = hist.length - 1;
    fireHistory();
  }
  // Typing: merge into the current step while the keys keep coming.
  function commit(){
    const v = ta.value;
    if (v === hist[hIdx].v) return;
    const now = Date.now();
    if (now - hAt < COALESCE && hIdx === hist.length - 1) {
      hist[hIdx] = { v, s: ta.selectionStart, e: ta.selectionEnd };
      hAt = now;
      return;
    }
    hAt = now;
    pushStep();
  }
  // Anything that replaces text wholesale (a snippet, a tool button, a save-less
  // programmatic edit) gets its own undo step.
  function commitNew(){
    if (ta.value === hist[hIdx].v) return;
    hAt = 0;
    pushStep();
  }
  function restore(i){
    hIdx = Math.max(0, Math.min(hist.length - 1, i));
    const s = hist[hIdx];
    state.value = s.v;
    ta.value = s.v;
    paint();
    try { ta.selectionStart = s.s; ta.selectionEnd = s.e; } catch(e){}
    if (opts.onChange) opts.onChange(state.value);
    fireCursor();
    fireHistory();
    hAt = 0;   // the next edit starts a fresh step
    try { ta.focus(); } catch(e){}
    return state.value;
  }
  function undo(){ if (hIdx <= 0) return state.value; return restore(hIdx - 1); }
  function redo(){ if (hIdx >= hist.length - 1) return state.value; return restore(hIdx + 1); }

  function caretInfo(){
    const s = ta.selectionStart, en = ta.selectionEnd;
    const before = ta.value.slice(0, s);
    const line = (before.match(/\n/g) || []).length + 1;
    const col = s - (before.lastIndexOf("\n") + 1) + 1;
    return { start: s, end: en, line, col };
  }
  // A window can be mounted before it has been laid out (a desktop still sizing
  // itself, a tab revealed a frame later). A hidden textarea has no height, so a
  // scroll to line N lands at the top of the file instead; remember the request
  // and make it again on the first layout pass with room for it.
  let pendingLine = 0;
  function applyPendingScroll(){
    if (!pendingLine || !ta.clientHeight) return;
    const n = pendingLine;
    pendingLine = 0;
    scrollToLine(n);
  }
  function scrollToLine(n){
    n = Math.max(1, Math.min(lines(), parseInt(n, 10) || 1));
    let off = 0, seen = 1;
    while (seen < n) {
      const i = ta.value.indexOf("\n", off);
      if (i === -1) break;
      off = i + 1; seen++;
    }
    let lh = 20;
    try { lh = parseFloat(getComputedStyle(ta).lineHeight) || (parseFloat(getComputedStyle(ta).fontSize) * 1.5) || 20; } catch(e){}
    ta.scrollTop = Math.max(0, (n - 1) * lh - ta.clientHeight / 2 + lh / 2);
    ta.selectionStart = ta.selectionEnd = off;
    syncScroll();
    try { ta.focus(); } catch(e){}
    fireCursor();
    pendingLine = ta.clientHeight ? 0 : n;
    return off;
  }
  function fireCursor(){
    // The current-line band has to follow the caret for every way the caret can
    // move — an arrow key, a click, a programmatic setSelection — not just typing.
    paintCurLine();
    if (opts.onCursor) { try { opts.onCursor(caretInfo()); } catch(e){} }
  }

  function toggleComment(){
    const cs = commentStyle(state.lang);
    const v = ta.value;
    let s = ta.selectionStart, en = ta.selectionEnd;
    if (cs.wrap) {
      const sel = v.slice(s, en);
      if (!sel) return;
      const inner = sel.startsWith(cs.wrap[0]) && sel.endsWith(cs.wrap[1])
        ? sel.slice(cs.wrap[0].length, sel.length - cs.wrap[1].length)
        : cs.wrap[0] + sel + cs.wrap[1];
      setValue(v.slice(0, s) + inner + v.slice(en));
      ta.selectionStart = s; ta.selectionEnd = s + inner.length;
    } else {
      const tok = cs.line;
      const from = v.lastIndexOf("\n", s - 1) + 1;
      let to = v.indexOf("\n", en);
      if (to === -1) to = v.length;
      const block = v.slice(from, to);
      const rows = block.split("\n");
      const nonBlank = rows.filter(r => r.trim().length);
      const allCommented = nonBlank.length > 0 && nonBlank.every(r => r.trimStart().startsWith(tok));
      const out = rows.map(r => {
        if (!r.trim().length) return r;
        const ind = (r.match(/^[ \t]*/) || [""])[0];
        if (allCommented) {
          const rest = r.slice(ind.length);
          return ind + (rest.startsWith(tok + " ") ? rest.slice(tok.length + 1) : rest.startsWith(tok) ? rest.slice(tok.length) : rest);
        }
        return ind + tok + " " + r.slice(ind.length);
      }).join("\n");
      setValue(v.slice(0, from) + out + v.slice(to));
      ta.selectionStart = from; ta.selectionEnd = from + out.length;
    }
    state.value = ta.value;
    if (opts.onChange) opts.onChange(state.value);
    fireCursor();
  }

  ta.value = state.value;
  ta.addEventListener("input", () => {
    state.value = ta.value;
    commit();
    paint();
    if (opts.onChange) opts.onChange(state.value);
    fireCursor();
  });
  ta.addEventListener("scroll", syncScroll);
  ta.addEventListener("keyup", fireCursor);
  ta.addEventListener("click", fireCursor);
  ta.addEventListener("select", fireCursor);
  ta.addEventListener("focus", fireCursor);
  try { ta.addEventListener("selectionchange", fireCursor); } catch(e){}
  ta.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z" && !e.altKey) {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y" && !e.altKey) { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); if (opts.onSave) opts.onSave(state.value); return; }
    if (mod && e.key === "Enter") { e.preventDefault(); if (opts.onRun) opts.onRun(state.value); return; }
    if (mod && e.key.toLowerCase() === "l") { e.preventDefault(); setValue(""); return; }
    if (mod && (e.key === "/" || e.key === "?")) { e.preventDefault(); toggleComment(); return; }
    if (e.key === "Tab") {
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd;
      if (s !== en && ta.value.slice(s, en).includes("\n")) {
        const head = ta.value.slice(0, s), sel = ta.value.slice(s, en), tail = ta.value.slice(en);
        const indented = sel.split("\n").map(l => e.shiftKey ? l.replace(/^ {1,2}/, "") : "  " + l).join("\n");
        setValue(head + indented + tail);
        ta.selectionStart = s; ta.selectionEnd = s + indented.length;
      } else {
        setValue(ta.value.slice(0, s) + "  " + ta.value.slice(en));
        ta.selectionStart = ta.selectionEnd = s + 2;
      }
      state.value = ta.value;
      if (opts.onChange) opts.onChange(state.value);
      return;
    }
    if (e.key === "Enter") {
      const s = ta.selectionStart;
      const before = ta.value.slice(0, s);
      const line = before.slice(before.lastIndexOf("\n") + 1);
      const indent = (line.match(/^[ \t]*/) || [""])[0];
      const extra = /[{([]\s*$/.test(line) ? "  " : "";
      if (!indent && !extra) return;
      e.preventDefault();
      const ins = "\n" + indent + extra;
      setValue(before + ins + ta.value.slice(ta.selectionEnd));
      ta.selectionStart = ta.selectionEnd = s + ins.length;
      state.value = ta.value;
      if (opts.onChange) opts.onChange(state.value);
    }
  });

  paint();

  return {
    el,
    textarea: ta,
    getValue: () => state.value,
    setValue,
    undo,
    redo,
    canUndo: () => hIdx > 0,
    canRedo: () => hIdx < hist.length - 1,
    historyInfo,
    resetHistory,
    selection: caretInfo,
    setSelection(a, b){ if (b == null) b = a; ta.selectionStart = a; ta.selectionEnd = b; syncScroll(); fireCursor(); },
    scrollToLine,
    toggleComment,
    commentStyle: () => commentStyle(state.lang),
    setLanguage,
    getLanguage: () => state.lang,
    setReadOnly(v){ state.readOnly = !!v; ta.readOnly = !!v; },
    focus: () => { try { ta.focus(); } catch(e){} },
    resize(){ lineH = 0; paint(); applyPendingScroll(); },
    update(){ lineH = 0; paint(); applyPendingScroll(); },
    destroy(){ try { el.remove(); } catch(e){} }
  };
}

// ---------------------------------------------------------------------------
// The wrapper every caller actually gets.
//
// Usually this is just the plain editor. With `rich: true` the plain editor is
// mounted immediately inside a stable wrapper and Monaco replaces it as soon as
// it has loaded — the caller appended `el` once and never has to care. Anything
// typed during those seconds is carried across, and if Monaco never arrives the
// plain editor is simply what you keep.
export function createEditor(opts){
  opts = opts || {};
  const plain = createPlainEditor(opts);
  if (!opts.rich) return plain;

  const shell = document.createElement("div");
  shell.className = "ed rich";
  shell.appendChild(plain.el);

  let inner = plain;      // whichever editor is serving right now
  let monaco = null;
  let dead = false;

  loadMonaco().then(() => {
    if (dead) return;
    const host = document.createElement("div");
    host.className = "ed-monaco";
    shell.appendChild(host);
    const was = plain.selection();
    try {
      monaco = createMonacoEditor(host, Object.assign({}, opts, {
        value: plain.getValue(),
        language: plain.getLanguage(),
        caret: was ? was.start : 0,
        scrollLine: was ? was.line : 0
      }));
    } catch(e){
      console.warn("[editor] monaco would not start — keeping the plain editor", e);
      try { host.remove(); } catch(err){}
      return;
    }
    plain.el.hidden = true;
    inner = monaco;
  }).catch((e) => {
    console.warn("[editor] monaco unavailable — keeping the plain editor", e && e.message);
  });

  const api = { el: shell };
  ["getValue", "setValue", "undo", "redo", "canUndo", "canRedo", "historyInfo",
   "resetHistory", "selection", "setSelection", "scrollToLine", "toggleComment",
   "commentStyle", "setLanguage", "getLanguage", "setReadOnly", "focus",
   "resize", "update"].forEach((k) => {
    api[k] = function(){ return inner[k].apply(inner, arguments); };
  });
  Object.defineProperty(api, "textarea", { get(){ return inner.textarea; } });
  Object.defineProperty(api, "rich", { get(){ return !!monaco; } });
  api.destroy = function(){
    dead = true;
    try { if (monaco) monaco.destroy(); } catch(e){}
    try { plain.destroy(); } catch(e){}
    try { shell.remove(); } catch(e){}
  };
  return api;
}
