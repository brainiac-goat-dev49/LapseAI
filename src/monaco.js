// Monaco, for when a real IDE editor is wanted.
//
// `createEditor` in editor.js is the editor that is always there: a textarea
// over a highlighted <pre>, no dependencies, instant, works with no network.
// Callers that want the real thing — the Editor app, Notes — ask for
// `rich: true`; editor.js mounts the plain editor immediately and swaps Monaco
// in the moment it has loaded. That way the window is never empty, a slow CDN
// costs nothing but a delay, and an unreachable CDN leaves a perfectly usable
// editor behind instead of an error.
//
// The pinned AMD build is loaded from jsDelivr. Monaco's workers cannot be
// created from a cross-origin URL (`new Worker(cdnUrl)` throws on every site,
// not just here), and the usual workaround — a Blob whose body `importScripts()`s
// the CDN copy — fails here too, because this page is cross-origin isolated
// (COEP) and a Blob worker's cross-origin importScripts is refused with a
// NetworkError.
//
// Monaco's first postMessage to a worker is the AMD module id it wants (e.g.
// "vs/language/json/jsonWorker"), and the worker bootstrap loads that module
// through the AMD loader it carries inside it. So the worker body is a
// same-origin Blob holding the bootstrap plus a shim that turns the loader's
// importScripts calls into synchronous XHR + eval against the CDN (see
// workerPreamble). `getWorker` may return a promise — monaco awaits it — which
// is what lets the source be fetched on the page, where the CDN is reachable.

const CDN = "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min";

// The monaco language id for the app's own language names (see langFromPath).
const LANGS = {
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  javascript: "javascript", ts: "typescript", tsx: "typescript", typescript: "typescript",
  json: "json", jsonc: "json",
  py: "python", python: "python",
  sh: "shell", bash: "shell", shell: "shell", zsh: "shell", console: "shell",
  html: "html", htm: "html", vue: "html", handlebars: "handlebars",
  xml: "xml", svg: "xml",
  css: "css", scss: "scss", less: "less",
  md: "markdown", markdown: "markdown",
  yml: "yaml", yaml: "yaml",
  c: "c", h: "c", cpp: "cpp", hpp: "cpp", cc: "cpp",
  rs: "rust", rust: "rust", go: "go", java: "java",
  sql: "sql", toml: "ini", ini: "ini", cfg: "ini", conf: "ini",
  txt: "plaintext", text: "plaintext", csv: "plaintext", csvt: "plaintext"
};
// The one file every worker is built from: monaco's worker bootstrap. It is
// told which language module to load by postMessage, so a single blob serves
// json, css, html and typescript alike (each in its own worker instance).
const BOOTSTRAP = "vs/base/worker/workerMain.js";

export function monacoLang(lang){
  return LANGS[String(lang == null ? "" : lang).toLowerCase()] || "plaintext";
}

let loading = null;
let isReady = false;
export function monacoReady(){ return isReady; }

// Worker source text, fetched once per file and kept for the life of the page.
const workerText = new Map();
function fetchWorkerSource(file){
  let p = workerText.get(file);
  if (!p) {
    p = fetch(CDN + "/" + file).then((r) => {
      if (!r.ok) throw new Error("worker " + file + " → " + r.status);
      return r.text();
    });
    p.catch(() => workerText.delete(file));
    workerText.set(file, p);
  }
  return p;
}

function blobWorker(src){
  const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
  const w = new Worker(url);
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch(e){} }, 60000);
  return w;
}

// The head of every worker blob. It sets the env the worker bootstrap reads, and
// then fixes the one thing a worker on this page cannot do: pull a script off
// another origin. `importScripts` — which the AMD loader inside the worker uses
// for every module — is a no-CORS request and is refused outright once the page
// is cross-origin isolated (COEP). The replacement is a synchronous XHR (legal
// in a worker, and CORS is fine because jsDelivr sends
// access-control-allow-origin: *) whose text is evaluated in the worker global,
// which is exactly what importScripts does. It also normalises any
// page-relative or page-origin `/vs/...` URL onto the CDN, so it does not matter
// whether the loader resolved the path against the blob or against the page.
function workerPreamble(){
  return [
    "var LAPSE_CDN = " + JSON.stringify(CDN + "/") + ";",
    "globalThis.MonacoEnvironment = { baseUrl: LAPSE_CDN };",
    "globalThis._VSCODE_NLS_MESSAGES = [];",
    "globalThis._VSCODE_NLS_LANGUAGE = undefined;",
    "globalThis._VSCODE_FILE_ROOT = '';",
    "(function(){",
    "  function fix(u){",
    "    var s = (u && u.toString) ? u.toString() : String(u);",
    "    var at = s.indexOf('vs/');",
    "    if (at > 0) s = s.slice(at);",
    "    if (!/^https?:\\/\\//.test(s)) s = LAPSE_CDN + s.replace(/^\\.?\\//, '');",
    "    return s;",
    "  }",
    "  var realFetch = globalThis.fetch;",
    "  globalThis.fetch = function(u, o){",
    "    var s = (u && u.toString) ? u.toString() : String(u);",
    "    return realFetch.call(this, /vs\\//.test(s) ? fix(s) : u, o);",
    "  };",
    "  globalThis.importScripts = function(){",
    "    for (var i = 0; i < arguments.length; i++){",
    "      var url = fix(arguments[i]);",
    "      var x = new XMLHttpRequest();",
    "      x.open('GET', url, false); x.send();",
    "      if (x.status && x.status !== 200) throw new Error('monaco module ' + url + ' -> ' + x.status);",
    "      (0, eval)(x.responseText + '\\n//# sourceURL=' + url);",
    "    }",
    "  };",
    "})();"
  ].join("\n");
}

function blankWorker(){
  const url = URL.createObjectURL(new Blob(["/*noop*/"], { type: "text/javascript" }));
  return new Worker(url);
}

function workerEnvironment(){
  const env = {
    // Monaco awaits whatever this returns, so returning the fetch promise is
    // fine — it simply posts the module id once the blob exists.
    getWorker(){
      return fetchWorkerSource(BOOTSTRAP).then(
        // The bootstrap brings its own AMD loader — do not load vs/loader.js
        // first, or the loader sees a require already installed and the bundle's
        // own module definitions fail.
        (bootstrap) => blobWorker(workerPreamble() + "\n" + bootstrap),
        (err) => {
          // The fetch is the only thing that can fail. Without it monaco cannot
          // have a worker at all here, so hand back something inert and let
          // monaco notice and fall back to the main thread (it still edits,
          // highlights and completes; it is just less smooth).
          console.warn("[monaco] could not fetch the worker bootstrap — " + (err && err.message));
          return blankWorker();
        }
      );
    }
  };
  // Never clobber an environment something else set up.
  if (!(window.MonacoEnvironment && window.MonacoEnvironment.getWorker)) window.MonacoEnvironment = env;
}

// The colours the plain editor uses, so a swap does not flash a different app.
// Two faces: "lapse" (dark, the chat-side editor) and "lapse-xp" (Notepad
// white, used automatically for editors living inside an XP desktop window).
function defineTheme(m){
  if (m.__lapseTheme) return;
  const rules = [
    { token: "comment", foreground: "5a5a74", fontStyle: "italic" },
    { token: "string", foreground: "86d99a" },
    { token: "number", foreground: "ffb86b" },
    { token: "regexp", foreground: "ffb86b" },
    { token: "keyword", foreground: "c792ea" },
    { token: "type", foreground: "7fd1e6" },
    { token: "type.identifier", foreground: "7fd1e6" },
    { token: "function", foreground: "82aaff" },
    { token: "identifier", foreground: "c3c3dc" },
    { token: "tag", foreground: "ff7597" },
    { token: "attribute.name", foreground: "ffcb6b" },
    { token: "attribute.value", foreground: "86d99a" },
    { token: "delimiter", foreground: "8a8aa5" },
    { token: "operator", foreground: "8a8aa5" },
    { token: "variable", foreground: "7fd1e6" },
    { token: "constant", foreground: "ffb86b" }
  ];
  m.editor.defineTheme("lapse", {
    base: "vs-dark",
    inherit: true,
    rules,
    colors: {
      "editor.background": "#08080d",
      "editor.foreground": "#c3c3dc",
      "editorLineNumber.foreground": "#42425a",
      "editorLineNumber.activeForeground": "#9a9ab8",
      "editor.lineHighlightBackground": "#12121d",
      "editor.lineHighlightBorder": "#00000000",
      "editorCursor.foreground": "#c8b6ff",
      "editor.selectionBackground": "#3b2f63",
      "editor.inactiveSelectionBackground": "#282042",
      "editor.selectionHighlightBackground": "#2c2547",
      "editorIndentGuide.background1": "#1b1b28",
      "editorIndentGuide.activeBackground1": "#33334d",
      "editorGutter.background": "#0a0a11",
      "editorBracketMatch.background": "#2c2547",
      "editorBracketMatch.border": "#6d5bd0",
      "editorWidget.background": "#0e0e17",
      "editorWidget.border": "#22223a",
      "editorSuggestWidget.background": "#0e0e17",
      "editorSuggestWidget.selectedBackground": "#241f3d",
      "editorHoverWidget.background": "#0e0e17",
      "editorHoverWidget.border": "#22223a",
      "input.background": "#14141f",
      "input.border": "#22223a",
      "scrollbarSlider.background": "#2a2a4466",
      "scrollbarSlider.hoverBackground": "#3a3a5a99",
      "scrollbarSlider.activeBackground": "#4a4a7599",
      "editorOverviewRuler.border": "#00000000"
    }
  });
  m.editor.defineTheme("lapse-xp", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "008000", fontStyle: "italic" },
      { token: "string", foreground: "a31515" },
      { token: "number", foreground: "098658" },
      { token: "keyword", foreground: "0000ff" },
      { token: "type", foreground: "267f99" },
      { token: "function", foreground: "795e26" },
      { token: "identifier", foreground: "001080" },
      { token: "tag", foreground: "800000" },
      { token: "attribute.name", foreground: "ff0000" },
      { token: "attribute.value", foreground: "0000ff" },
      { token: "delimiter", foreground: "444444" }
    ],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#111111",
      "editorLineNumber.foreground": "#888888",
      "editorLineNumber.activeForeground": "#111111",
      "editor.lineHighlightBackground": "#f5f4ea",
      "editorCursor.foreground": "#000000",
      "editor.selectionBackground": "#316ac5aa",
      "editor.inactiveSelectionBackground": "#dbe9fdaa",
      "editorIndentGuide.background1": "#e0dcc8",
      "editorGutter.background": "#f1efe2",
      "editorWidget.background": "#f1efe2",
      "editorWidget.border": "#716f64",
      "editorSuggestWidget.background": "#ffffff",
      "editorSuggestWidget.selectedBackground": "#316ac5",
      "editorHoverWidget.background": "#ffffe1",
      "editorHoverWidget.border": "#716f64"
    }
  });
  m.__lapseTheme = true;
}

export function loadMonaco(){
  if (loading) return loading;
  const p = new Promise((resolve, reject) => {
    if (window.monaco && window.monaco.editor) { isReady = true; return resolve(window.monaco); }
    workerEnvironment();
    const s = document.createElement("script");
    s.src = CDN + "/vs/loader.js";
    s.async = true;
    s.onerror = () => reject(new Error("could not reach the monaco cdn"));
    s.onload = () => {
      try {
        window.require.config({ paths: { vs: CDN + "/vs" } });
        window.require(["vs/editor/editor.main"], () => {
          try { defineTheme(window.monaco); } catch(e){}
          isReady = true;
          resolve(window.monaco);
        }, (err) => reject(err || new Error("monaco modules would not load")));
      } catch(e){ reject(e); }
    };
    document.head.appendChild(s);
  });
  // A failure must not poison later attempts: drop the cached promise so the
  // next editor that asks tries again (the tab may have been offline).
  loading = p.catch(err => { loading = null; throw err; });
  return loading;
}

// An editor with the same shape as the plain one (see editor.js for the list of
// methods every caller may use). `host` is filled with monaco's DOM.
export function createMonacoEditor(host, opts){
  opts = opts || {};
  const M = window.monaco;
  const mono = (() => {
    try { return getComputedStyle(document.documentElement).getPropertyValue("--mono").trim(); } catch(e){ return ""; }
  })();
  const ed = M.editor.create(host, {
    value: String(opts.value == null ? "" : opts.value),
    language: monacoLang(opts.language),
    theme: (host && host.closest && host.closest(".dt")) ? "lapse-xp" : "lapse",
    readOnly: !!opts.readOnly,
    automaticLayout: true,
    fontSize: opts.fontSize || 12,
    fontFamily: opts.fontFamily || mono || "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    lineNumbers: "on",
    lineNumbersMinChars: 3,
    glyphMargin: false,
    lineDecorationsWidth: 8,
    folding: true,
    showFoldingControls: "mouseover",
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    renderLineHighlight: "all",
    renderWhitespace: "selection",
    tabSize: opts.tabSize || 2,
    insertSpaces: true,
    detectIndentation: false,
    wordWrap: opts.wrap ? "on" : "off",
    wrappingIndent: "same",
    smoothScrolling: true,
    cursorBlinking: "smooth",
    bracketPairColorization: { enabled: true },
    guides: { indentation: true, bracketPairs: "active" },
    padding: { top: 8, bottom: 8 },
    overviewRulerLanes: 0,
    hideCursorInOverviewRuler: true,
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false, alwaysConsumeMouseWheel: false },
    quickSuggestions: { other: true, comments: false, strings: false },
    suggestOnTriggerCharacters: true,
    links: true,
    colorDecorators: false,
    stickyScroll: { enabled: false },
    fixedOverflowWidgets: true,
    contextmenu: true,
    mouseWheelZoom: false
  });

  let lang = String(opts.language || "text");
  let suppress = false;
  const fire = (fn, arg) => { if (opts[fn]) { try { opts[fn](arg); } catch(e){ console.warn("[monaco]", e); } } };
  const model = () => ed.getModel();

  function selection(){
    const m = model();
    const s = ed.getSelection();
    const p = s ? s.getStartPosition() : { lineNumber: 1, column: 1 };
    return {
      start: m ? m.getOffsetAt(p) : 0,
      end: m ? m.getOffsetAt(s ? s.getEndPosition() : p) : 0,
      line: p.lineNumber,
      col: p.column
    };
  }
  function historyInfo(){
    const m = model();
    return {
      canUndo: !!(m && m.canUndo && m.canUndo()),
      canRedo: !!(m && m.canRedo && m.canRedo()),
      depth: 1, index: 0
    };
  }
  function fireCursor(){ fire("onCursor", selection()); }
  function fireHistory(){ fire("onHistory", historyInfo()); }

  ed.onDidChangeCursorPosition(fireCursor);
  ed.onDidChangeCursorSelection(fireCursor);
  ed.onDidChangeModelContent(() => {
    if (suppress) return;
    fire("onChange", ed.getValue());
    fireHistory();
  });
  // Ctrl+S / Ctrl+Enter are the two chords every other editor in the app uses and
  // monaco has no default for the first (the model has one for the second), so
  // they are intercepted before monaco's own key handling.
  ed.onKeyDown((e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = e.keyCode;
    if (k === M.KeyCode.KeyS && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); fire("onSave", ed.getValue()); return; }
    if (k === M.KeyCode.Enter) { e.preventDefault(); e.stopPropagation(); fire("onRun", ed.getValue()); }
  });

  function setValue(v, keepCaret, reset){
    const m = model();
    if (!m) return;
    const val = String(v == null ? "" : v);
    const pos = keepCaret ? ed.getPosition() : null;
    suppress = true;
    try {
      if (reset) {
        // setValue() is the one call that drops monaco's undo stack — exactly
        // what loading a file wants, and exactly what a snippet insert does not.
        m.setValue(val);
      } else {
        ed.pushUndoStop();
        ed.executeEdits("lapse", [{ range: m.getFullModelRange(), text: val, forceMoveMarkers: true }]);
        ed.pushUndoStop();
      }
    } finally { suppress = false; }
    if (pos) { try { ed.setPosition(pos); } catch(e){} }
    fireHistory();
  }
  function setSelection(a, b){
    const m = model();
    if (!m) return;
    if (b == null) b = a;
    const len = m.getValueLength();
    const clamp = (n) => Math.max(0, Math.min(parseInt(n, 10) || 0, len));
    const p1 = m.getPositionAt(clamp(a)), p2 = m.getPositionAt(clamp(b));
    ed.setSelection(new M.Selection(p1.lineNumber, p1.column, p2.lineNumber, p2.column));
    ed.revealPositionInCenterIfOutsideViewport(p2);
    ed.focus();
    fireCursor();
  }
  // A window can be mounted before it has been laid out (a desktop that is
  // still sizing itself, a tab revealed a frame later). Asking monaco to scroll
  // at zero height puts the caret where you want it but cannot move the viewport,
  // so the request is remembered and re-applied by the first layout pass that
  // has room for it.
  let pending = null;
  function room(){
    try { const i = ed.getLayoutInfo(); return i.height > 24 && i.width > 24; } catch(e){ return false; }
  }
  function applyPending(){
    if (!pending || !room()) return false;
    const m = model();
    if (!m) return false;
    const line = Math.max(1, Math.min(m.getLineCount(), pending));
    const pos = new M.Position(line, 1);
    pending = null;
    ed.revealLineInCenter(line);
    ed.setPosition(pos);
    ed.focus();
    fireCursor();
    return true;
  }

  function scrollToLine(n){
    const m = model();
    if (!m) return 0;
    const line = Math.max(1, Math.min(m.getLineCount(), parseInt(n, 10) || 1));
    const pos = new M.Position(line, 1);
    ed.revealLineInCenter(line);
    ed.setPosition(pos);
    ed.focus();
    fireCursor();
    pending = room() ? null : line;
    return m.getOffsetAt(pos);
  }
  function relayout(){
    try { ed.layout(); } catch(e){}
    applyPending();
  }

  // The plain editor was what the user was looking at while this was loading, so
  // land where it was rather than at the top of the file.
  if (opts.scrollLine && opts.scrollLine > 1) scrollToLine(opts.scrollLine);

  return {
    el: host,
    textarea: (() => { try { return ed.getDomNode().querySelector("textarea"); } catch(e){ return null; } })(),
    getValue: () => ed.getValue(),
    setValue,
    undo(){ ed.trigger("lapse", "undo", null); },
    redo(){ ed.trigger("lapse", "redo", null); },
    canUndo: () => historyInfo().canUndo,
    canRedo: () => historyInfo().canRedo,
    historyInfo,
    resetHistory(){
      const m = model();
      if (!m) return;
      suppress = true;
      try { m.setValue(m.getValue()); } catch(e){}
      finally { suppress = false; }
      fireHistory();
    },
    selection,
    setSelection,
    scrollToLine,
    toggleComment(){ try { ed.getAction("editor.action.commentLine").run(); fireHistory(); } catch(e){} },
    commentStyle: () => ({}),
    setLanguage(l){ lang = String(l || "text"); const m = model(); if (m) M.editor.setModelLanguage(m, monacoLang(lang)); },
    getLanguage: () => lang,
    setReadOnly(v){ ed.updateOptions({ readOnly: !!v }); },
    focus(){ try { ed.focus(); } catch(e){} },
    resize(){ relayout(); },
    // Called when a tab becomes visible; the box only has a size once the browser
    // has laid it out, so the layout pass waits for the next frame.
    update(){ requestAnimationFrame(relayout); },
    revealSelection(){ const s = ed.getSelection(); if (s) ed.revealSelection(s); },
    destroy(){
      try { const m = model(); ed.dispose(); if (m) m.dispose(); } catch(e){}
      try { host.remove(); } catch(e){}
    }
  };
}
