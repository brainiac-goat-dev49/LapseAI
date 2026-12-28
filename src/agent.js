// The agent loop: stream a reply → if it contains a tool block, run the tool,
// append the result to the transcript, and stream again. Keeps going until the
// model answers without a tool call, the step budget runs out, or the user stops.
//
// Prompt shape (deliberately prefix-cache friendly): static persona + tool docs
// first, then the append-only transcript, then the task line last.

const TOOL_BLOCK = /\u0060\u0060\u0060([a-zA-Z0-9_+-]*)\n([\s\S]*?)\u0060\u0060\u0060/g;

// Models reach for ```bash constantly, even with a JSON protocol in front of
// them. A fenced block in one of these languages is a command that was meant to
// run — without this it was merely displayed to the user and never executed,
// which is exactly what "it said it ran the command" looks like from the
// outside. A command the model wants to *show* rather than run goes in a
// ```text fence (and the preamble says so).
const SHELL_LANGS = /^(?:bash|sh|shell|zsh|fish|ksh|console|terminal|cmd|command|dos|powershell|ps1|pwsh|bat)$/;

// The assistant is forced (via `startWith`) to begin every reply with a persona
// prefix like "LapseAI:" or "Container:" so the model keeps its voice. The prefix
// is model-facing scaffolding, not something the reader should ever see.
// An odd number of ``` markers means a fence was opened and never closed — the
// message ends inside it, so the reply, the JSON, or both are incomplete.
export function unterminatedFence(text){
  const s = String(text == null ? "" : text);
  const n = (s.match(/\u0060\u0060\u0060/g) || []).length;
  return n % 2 === 1;
}

export function stripPersonaPrefix(text, name){
  const t = String(text == null ? "" : text);
  const names = ["Container", "LapseAI", name].filter(Boolean)
    .map(n => String(n).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter(Boolean);
  if (!names.length) return t;
  return t.replace(new RegExp("^\\s*(?:" + names.join("|") + ")\\s*:\\s+", "i"), "");
}

export function extractToolCall(text, known){
  const src = String(text || "");
  const blocks = [];
  let m;
  TOOL_BLOCK.lastIndex = 0;
  while ((m = TOOL_BLOCK.exec(src))) {
    blocks.push({ lang: (m[1] || "").toLowerCase(), body: m[2], start: m.index, end: TOOL_BLOCK.lastIndex });
  }
  const takeBlock = (b) => {
    const call = parseCall(b.body);
    if (!call) return null;
    // The canonical fences — ```tool, ```tool_call, ```call, and a bare fence —
    // are taken at face value, so a hallucinated name still comes back as a real
    // error from tools.run(). A ```json block is different: in an answer it is
    // far more often a sample the user asked for (`{"name": "Bob", "age": 3}`)
    // than a botched call, so there the name must be a tool we actually have.
    // Any other fence language likewise has to name a real tool — models fence
    // the block with the tool's own name often enough (` ```write_file `) that
    // throwing it away loses real work.
    const explicit = /^(tool|tool_call|toolcall|call)?$/.test(b.lang || "");
    if (!explicit && known && known.size && !known.has(call.name)) return null;
    return { call, start: b.start, end: b.end };
  };
  // Every valid block runs, not just the last one. A model that puts a
  // write_file and a container call in the same reply used to have the first
  // silently dropped — the user watched a file appear in the transcript that was
  // never written anywhere. Ordering is reading order, so a write-then-run pair
  // behaves the way it reads.
  const found = [];
  for (const b of blocks) { const hit = takeBlock(b); if (hit) found.push(hit); }
  if (!found.length) {
    // Only consulted when the model wrote no JSON call at all, so a reply that
    // follows the protocol is never second-guessed: a fenced shell block is a
    // command to run, not a code sample to admire. Inside a container the
    // command tool is `exec`; here it is `shell` — both take `{cmd}`.
    const shellName = (known && known.has("exec") && !known.has("shell")) ? "exec" : "shell";
    for (const b of blocks) {
      if (!SHELL_LANGS.test(String(b.lang || "").toLowerCase())) continue;
      const cmd = b.body.replace(/\s+$/, "");
      if (!cmd.trim()) continue;
      found.push({ call: { name: shellName, args: { cmd } }, start: b.start, end: b.end });
    }
  }
  if (!found.length) {
    const tagged = src.match(/<tool_call>([\s\S]*?)<\/tool_call>/i);
    if (tagged) {
      const call = parseCall(tagged[1]);
      if (call) found.push({ call, start: tagged.index, end: tagged.index + tagged[0].length });
    }
  }
  if (!found.length) {
    const marked = src.match(/\[?\s*tool\s*[-_]?\s*call\s*[:=]?\s*([a-zA-Z_][a-zA-Z0-9_]*)\b([^\n]*)/i);
    if (marked && (!known || !known.size || known.has(marked[1]))) {
      const tail = marked[2] || "";
      const braces = firstBalanced(tail) || "";
      const tailStart = marked.index + marked[0].length - tail.length;
      let spanEnd = tailStart + (braces ? tail.indexOf(braces) + braces.length : tail.length);
      if (src[spanEnd] === "]") spanEnd++;
      found.push({ call: { name: marked[1], args: tryJson(braces) || {} }, start: marked.index, end: spanEnd });
    }
  }
  if (!found.length) {
    const inline = findInlineJson(src);
    if (inline) {
      const call = parseCall(inline.json);
      // Gated on a *known* tool name, exactly like the last resort below: a JSON
      // snippet in an explanation (`{"name": "Bob", "age": 3}` on its own line)
      // is not a call, and treating it as one both hid the snippet and made the
      // transcript claim a tool named "Bob" had failed.
      if (call && (!known || !known.size || known.has(call.name))) found.push({ call, start: inline.start, end: inline.end });
    }
  }
  if (!found.length && known && known.size) {
    // Last resort: any balanced {...} anywhere in the message that parses to a
    // *known* tool. This catches a block the fence regex never saw — one that was
    // pretty-printed across lines, split by prose, or fenced with a language the
    // regex does not allow. Restricted to known names so that an ordinary JSON
    // snippet in an explanation (`{"name": "Bob"}`) cannot become a tool call.
    const loose = balancedObjects(src);
    for (let i = loose.length - 1; i >= 0; i--) {
      const call = parseCall(loose[i].json);
      if (call && known.has(call.name)) { found.push({ call, start: loose[i].start, end: loose[i].end }); break; }
    }
  }
  const all = dedupeCalls(found);
  const calls = all.slice(0, 8);
  if (calls.length) {
    // Strip every span consumed above — not only the eight that ran. A block the
    // model wrote as a call must never be left sitting in the message as prose,
    // including one that arrived after the run limit.
    const spans = all.slice().sort((a, b) => a.start - b.start);
    let clean = "", prev = 0;
    for (const s of spans) {
      if (s.start < prev) { prev = Math.max(prev, s.end); continue; }
      clean += src.slice(prev, s.start); prev = s.end;
    }
    const tail = src.slice(prev);
    const openIdx = openCallFenceIndex(tail, known);
    clean = (clean + (openIdx === -1 ? tail : tail.slice(0, openIdx)))
      .replace(/^\s*\u0060\u0060\u0060[a-z]*\s*$/gim, "").replace(/\n{3,}/g, "\n\n").trim();
    return { clean, call: calls[0].call, calls: calls.map(x => x.call), raw: src };
  }
  // Nothing to run — say *why*, so the note the user sees names the actual
  // fault instead of the unhelpful "it did not parse", and the model is told
  // what to fix rather than being asked to try again blindly.
  let problem = "";
  const openIdx = openCallFenceIndex(src, known);
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (isCallBlock(blocks[i], known)) { problem = whyNotParse(blocks[i].body); break; }
  }
  if (!problem && openIdx !== -1) problem = "the reply was cut off inside the tool block — the JSON was never closed";
  if (!problem && /<tool_call>/i.test(src)) problem = "the <tool_call> tag was never closed";
  if (!problem && TOOL_ATTEMPT.test(src)) problem = "a tool call was announced but no tool block was written";
  // Nothing ran — but the call the model *tried* to write still must not fall
  // through into the message the reader sees. A half-written fence holding raw
  // JSON and the first 12 KB of a file is precisely what "the AI code is
  // breaking into the chat" looks like. Strip the attempt, keep the prose.
  return { clean: scrubFailedCall(src, blocks, known, openIdx), call: null, raw: src, problem };
}

// The text that should be shown when a call did not run: everything except the
// blocks that meant to be calls, plus any fence or tag left open at the end.
function scrubFailedCall(src, blocks, known, openIdx){
  const spans = [];
  for (const b of blocks) if (isCallBlock(b, known)) spans.push({ start: b.start, end: b.end });
  if (openIdx !== undefined && openIdx !== -1) spans.push({ start: openIdx, end: src.length });
  let m;
  const rxTag = /<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi;
  while ((m = rxTag.exec(src))) spans.push({ start: m.index, end: m.index + m[0].length });
  const rxMarked = /\[\s*tool\s*[-_]?\s*call\s*[:=][^\]]*\]?/gi;
  while ((m = rxMarked.exec(src))) spans.push({ start: m.index, end: m.index + m[0].length });
  if (!spans.length) return src.trim();
  spans.sort((a, b) => a.start - b.start);
  let acc = "", prev = 0;
  for (const s of spans) {
    if (s.start < prev) { prev = Math.max(prev, s.end); continue; }
    acc += src.slice(prev, s.start);
    prev = s.end;
  }
  acc += src.slice(prev);
  return acc.replace(/^\s*\u0060\u0060\u0060[a-z]*\s*$/gim, "").replace(/\n{3,}/g, "\n\n").trim();
}

// A block that *meant* to be a tool call. Deliberately strict — an illustrative
// JSON snippet in an explanation is content the user asked for and must survive,
// so a block only counts as a call when it really looks like one:
//   * the canonical ```tool / ```tool_call fence,
//   * a shell command fence,
//   * a fence named after a tool we actually have (models write ```write_file),
//   * or a call-shaped body — `{"name": "...", "args": {...}` — in any fence.
// `{"name": "Bob", "age": 3}` in a ```json fence is *not* a call and is left
// exactly where the model put it.
function isCallBlock(b, known){
  const lang = String(b.lang || "").toLowerCase();
  if (/^(tool|tool_call|toolcall|call)$/.test(lang)) return true;
  if (SHELL_LANGS.test(lang)) return true;
  if (known && known.size && known.has(lang)) return true;
  return hasCallShape(b.body);
}

function hasCallShape(body){
  const b = String(body == null ? "" : body).slice(0, 800);
  if (!/^\s*\{/.test(b)) return false;
  if (!/"(?:name|tool|tool_name)"\s*:\s*"/.test(b)) return false;
  return /"(?:args|arguments|parameters|input|params)"\s*:/.test(b);
}

// The index of the ``` that opens a fence which never closes and is holding a
// tool call being written — the point from which the message stops being the
// assistant's message and starts being half of a file. -1 if the message does
// not end inside a call. Exported because the UI paints streamed text through
// this too: the truncated JSON must be invisible while it arrives, not merely
// after the message ends.
export function openCallFenceIndex(text, known){
  const s = String(text == null ? "" : text);
  let count = 0, last = -1, m;
  const rx = /\u0060\u0060\u0060/g;
  while ((m = rx.exec(s))) { count++; last = m.index; }
  if (count % 2 === 0 || last === -1) return -1;
  const after = s.slice(last + 3);
  const nl = after.indexOf("\n");
  const lang = (nl === -1 ? after : after.slice(0, nl)).trim().toLowerCase();
  const body = nl === -1 ? "" : after.slice(nl + 1);
  if (/^(?:tool|tool_call|toolcall|call)$/.test(lang)) return last;
  if (SHELL_LANGS.test(lang)) return last;
  if (known && known.size && known.has(lang)) return last;
  if (hasCallShape(body)) return last;
  return -1;
}

// The same call written twice in one reply (models re-emit the block they just
// wrote) should run once, not twice: a duplicated write_file is harmless, a
// duplicated `rm` or `curl` is not.
function dedupeCalls(list){
  const seen = new Set(), out = [];
  for (const item of list) {
    let key;
    try { key = item.call.name + "\u0000" + JSON.stringify(item.call.args); }
    catch(e){ key = item.call.name + "\u0000" + String(Math.random()); }
    if (seen.has(key)) continue;
    seen.add(key); out.push(item);
  }
  return out;
}

// A one-line diagnosis of a fenced block that did not yield a call.
function whyNotParse(body){
  const b = String(body || "").trim();
  if (!b) return "the fenced block was empty";
  if (b.indexOf("{") === -1) return "the fenced block held no JSON object";
  if (!firstBalanced(b)) return "the JSON object was never closed — the reply was cut off mid-call";
  const obj = tryJson(b) || salvageCall(b);
  if (!obj) return "the JSON was malformed beyond repair";
  if (!obj.name) return 'the object had no "name" field naming a tool';
  return 'the call named "' + String(obj.name).slice(0, 40) + '" but could not be read';
}

function balancedObjects(src){
  const found = [];
  let from = 0;
  for (;;) {
    const idx = src.indexOf("{", from);
    if (idx === -1) return found;
    const bal = firstBalanced(src.slice(idx));
    if (bal) { found.push({ json: bal, start: idx, end: idx + bal.length }); from = idx + bal.length; }
    else from = idx + 1;
  }
}

function stripSpan(s, a, b){
  return (s.slice(0, a) + s.slice(b)).replace(/^\s*```[a-z]*\s*$/gim, "").trim();
}

function parseCall(body){
  if (!body) return null;
  const obj = tryJson(body) || salvageCall(body);
  if (!obj || typeof obj !== "object") return null;
  const name = obj.name || obj.tool || obj.tool_name || obj.function || obj.action;
  if (!name || typeof name !== "string") return null;
  let args = obj.args || obj.arguments || obj.parameters || obj.input || obj.params || {};
  if (typeof args === "string") { try { args = JSON.parse(args); } catch(e){ args = { input: args }; } }
  if (obj.function_call && typeof obj.function_call === "object") {
    const ar = obj.function_call.arguments;
    if (typeof ar === "string") { try { args = JSON.parse(ar); } catch(e){} }
    else if (ar && typeof ar === "object") args = ar;
  }
  if (!args || typeof args !== "object") args = {};
  return { name: String(name).trim(), args };
}

// Models stream a tool call as text, and when the args carry a multi-line value
// — write_file's `content`, run_js's `code`, edit_file's `find`/`replace` — they
// put real newlines and tabs *inside the JSON string*. That is invalid JSON, so
// the whole call failed to parse and nothing ran: the single most common "the
// tools are not working" there is, and the model's own file writes were the
// thing that hit it hardest. This walks the text and escapes the control
// characters that appear inside strings, and drops trailing commas, so the call
// is recovered instead of thrown away. Valid JSON passes through unchanged.
function repairJson(s){
  let out = "", inStr = false;
  for (let i = 0; i < s.length; i++){
    const ch = s[i];
    if (!inStr) {
      if (ch === '"') inStr = true;
      out += ch; continue;
    }
    if (ch === '"') { inStr = false; out += ch; continue; }
    if (ch === "\\") {
      const nx = s[i + 1];
      // A valid escape is passed through untouched...
      if (nx === '"' || nx === "\\" || nx === "/" || nx === "b" || nx === "f" || nx === "n" || nx === "r" || nx === "t") {
        out += ch + nx; i++; continue;
      }
      if (nx === "u" && /^[0-9a-fA-F]{4}$/.test(s.substr(i + 2, 4))) {
        out += ch + nx + s.substr(i + 2, 4); i += 5; continue;
      }
      // ...and anything else means the model meant a LITERAL backslash, escaped
      // anyway: `\</div>`, `C:\Users\me`, `\d+`, `\alpha`, a trailing `\` at the
      // end of a line. `\<` is not a JSON escape, so it killed the whole call —
      // HTML closers alone were enough to make every page write fail.
      out += "\\\\"; continue;
    }
    if (ch === "\n") { out += "\\n"; continue; }
    if (ch === "\r") { out += "\\r"; continue; }
    if (ch === "\t") { out += "\\t"; continue; }
    if (ch < " ") continue;
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

function unescapeJsonString(s){
  return String(s).replace(/\\(u[0-9a-fA-F]{4}|.)/g, (m, g) => {
    if (g[0] === "u") return String.fromCharCode(parseInt(g.slice(1), 16));
    const map = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
    return map[g] !== undefined ? map[g] : g;
  });
}

// The deepest fallback: a block whose JSON cannot be repaired at all — nearly
// always an *unescaped* quote inside a long HTML/code string, so that
// `"content": "<div class="x">…"` ends the string early and the parse collapses.
// Rather than lose a 20 KB page the model just paid to write, pull the name and
// each simple field out by pattern. Only fires on something that opens with `{`,
// so prose and stray braces never become calls.
function salvageCall(body){
  const b = String(body || "");
  if (!/^\s*\{/.test(b)) return null;
  const nm = b.match(/"(?:name|tool|tool_name|function)"\s*:\s*"([A-Za-z0-9_.\-]+)"/);
  if (!nm) return null;
  const args = {};
  const strRx = /"([A-Za-z0-9_]+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = strRx.exec(b))) {
    if (m[1] === "name" || m[1] === "args") continue;
    if (args[m[1]] === undefined) args[m[1]] = unescapeJsonString(m[2]);
  }
  const litRx = /"([A-Za-z0-9_]+)"\s*:\s*(-?\d+(?:\.\d+)?|true|false|null)\s*(?=[,}])/g;
  while ((m = litRx.exec(b))) {
    if (args[m[1]] !== undefined) continue;
    args[m[1]] = m[2] === "true" ? true : m[2] === "false" ? false : m[2] === "null" ? null : Number(m[2]);
  }
  return { name: nm[1], args };
}

// A tool block that is still being streamed, for the live UI. At this point the
// model has not finished the JSON, so there is nothing to parse — this reads the
// fields that are already visible (name, path, and however much of `content` /
// `code` / `cmd` has arrived) so the user can watch the file being written.
// Nothing here is executed.
export function peekToolCall(text, known){
  const s = String(text || "");
  const fenceRx = /\u0060\u0060\u0060[ \t]*([a-zA-Z0-9_+-]*)[ \t]*\n/gi;
  let open = null, m;
  while ((m = fenceRx.exec(s))) {
    const lang = (m[1] || "").toLowerCase();
    const callish = !lang || /^(?:tool|tool_call|toolcall|call|json)$/.test(lang) || SHELL_LANGS.test(lang)
      || !!(known && known.size && known.has(lang));
    if (callish) { open = m; break; }
    // Not a call — skip its whole block and keep looking. A ```text sample with
    // the real tool call after it used to hide the draft completely.
    const close = s.indexOf("\u0060\u0060\u0060", m.index + m[0].length);
    if (close === -1) return null;
    fenceRx.lastIndex = close + 3;
  }
  if (!open) return null;
  const rest = s.slice(open.index + open[0].length);
  const closeAt = rest.indexOf("\u0060\u0060\u0060");
  // The block is finished once the closing fence arrives — but the message may
  // still be going, so the caller keeps the card up (and drops the caret) rather
  // than yanking it away for the second before the tool card replaces it.
  const body = closeAt === -1 ? rest : rest.slice(0, closeAt);
  // A shell fence is a command being written: the whole body is the cmd, so the
  // user watches the command arrive in a shell card rather than in the chat.
  if (SHELL_LANGS.test((open[1] || "").toLowerCase())) {
    return { name: "shell", args: { cmd: body.replace(/\s+$/, "") }, stream: body, streamKey: "cmd", open: "", bytes: body.length, closed: closeAt !== -1 };
  }
  const nm = body.match(/"(?:name|tool|tool_name|function)"\s*:\s*"([A-Za-z0-9_.\-]+)"/);
  const out = { name: nm ? nm[1] : "", args: {}, open: "", bytes: body.length, closed: closeAt !== -1 };
  const rx = /"([A-Za-z0-9_]+)"\s*:\s*"((?:[^"\\]|\\.)*)("?)/g;
  while ((m = rx.exec(body))) {
    if (m[1] === "name") continue;
    out.args[m[1]] = unescapeJsonString(m[2]);
    if (!m[3]) out.open = m[1];
  }
  for (const k of ["content", "code", "cmd", "command", "text", "find", "replace", "question", "prompt", "url", "title"]) {
    if (typeof out.args[k] === "string" && out.args[k]) { out.stream = out.args[k]; out.streamKey = k; break; }
  }
  return out;
}

function tryJson(s){
  s = String(s).trim();
  if (!s) return null;
  const braced = firstBalanced(s);
  const variants = [s];
  if (braced && braced !== s) variants.push(braced);
  const attempts = [];
  for (const v of variants) attempts.push(v, v.replace(/,\s*([}\]])/g, "$1"));
  for (const v of variants) attempts.push(repairJson(v), repairJson(v.replace(/'/g, '"')));
  for (const a of attempts) {
    try { return JSON.parse(a); } catch(e){}
  }
  return null;
}

function firstBalanced(s){
  const start = s.search(/[{[]/);
  if (start === -1) return null;
  const open = s[start], close = open === "{" ? "}" : "]";
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === open) depth++;
    else if (ch === close) { depth--; if (!depth) return s.slice(start, i + 1); }
  }
  return null;
}

function findInlineJson(src){
  const rx = /^[ \t]*(\{[\s\S]*?\})[ \t]*$/gm;
  let m;
  while ((m = rx.exec(src))) {
    const obj = tryJson(m[1]);
    if (obj && typeof obj === "object" && (obj.name || obj.tool) && typeof (obj.name || obj.tool) === "string") {
      return { json: m[1], start: m.index, end: m.index + m[0].length };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// A reply with no tool call is *not* automatically a finished answer, and the
// loop used to treat it as one. That is the "it stopped in the middle of
// getting ready" bug: the model writes its plan ("Right — first I'll scaffold
// the project, then..."), or its stream is cut and the text trails off, and
// because there is no tool block in it the run returned `done` and the plan was
// never carried out. A finished answer sounds like an answer; these three
// signals say it does not:
//   * the stream was cut and could not be resumed (`exhausted`),
//   * it stops on a colon or trails off with no terminal punctuation (a
//     half-written sentence, or the intro to a list that never came),
//   * it announces future action ("I'll", "let me", "next I", "here's the
//     plan") anywhere in its last stretch of text.
// The remedy is one more turn with a note telling it what it just did wrong —
// not a different prompt, so the prefix stays cached.
const FUTURE_INTENT = /\b(?:I'?ll\b|I'?m (?:going|about)\b|I will\b|I am (?:going|about)\b|I (?:need|have|want) to\b|let me\b|let's\b|next,? I\b|then I\b|now I\b|first,? I\b|here'?s (?:the|my) plan\b|starting (?:by|with|now)\b)/i;
// A reply that *announced* a tool call without writing one. Deliberately narrow:
// a ```json sample in an explanation is not an announcement, so it must not cost
// the model a wasted turn being told it forgot to write something.
const TOOL_ATTEMPT = /```\s*(?:tool|tool_call|toolcall|call)\b|<tool_call>|\btool\s*[-_]?\s*call\s*[:=]/i;

export function looksUnfinished(text, exhausted){
  const t = String(text == null ? "" : text).trim();
  if (exhausted) return true;
  if (!t) return true;
  if (/[:\-–—]\s*$/.test(t)) return true;
  if (t.length > 60 && !/[.!?)\]}"'`*>|]\s*$/.test(t)) return true;
  return FUTURE_INTENT.test(t.slice(-700));
}

export function createAgent(ctx){
  const { generateText, tools, vfs, getSystemPrompt, getSettings, emit } = ctx;

  function settings(){
    return Object.assign({ maxSteps: 12, autoRun: true, toolDocs: true, workspaceDigest: true, stallMs: 75000, maxResumes: 40, maxNudges: 4 }, getSettings ? getSettings() : {});
  }

  // A generation is not allowed to just die. If the stream stalls, the socket
  // drops, or the model is cut off, the next call starts from the exact
  // character we stopped at — `startWith` is the text so far, so the model
  // continues its own sentence instead of restarting it — and the pieces are
  // spliced together into one message. The prompt never changes, so after the
  // first call every continuation is a cache hit and starts almost instantly.
  function streamText(o){
    const s = settings();
    const stallMs = Math.max(15000, parseInt(s.stallMs, 10) || 75000);
    const maxResumes = Math.max(0, parseInt(s.maxResumes, 10) || 0);
    const base = String(o.startWith || "");
    const allowResume = o.resume !== false && maxResumes > 0;
    const signal = o.signal || { aborted: false };
    let text = "";
    let resumes = 0;

    return (async function(){
      let first = true;
      for (;;) {
        let p = null, stallTimer = 0, stalled = false, started = false;
        const arm = () => {
          if (stallTimer) clearTimeout(stallTimer);
          stallTimer = setTimeout(() => {
            stalled = true;
            if (p && p.stop) { try { p.stop(); } catch(e){} }
          }, stallMs);
        };
        let stopReason = "";
        try {
          arm();
          p = generateText({
            instruction: o.instruction,
            startWith: first ? base : text,
            stopSequences: o.stopSequences || [],
            onChunk: (d) => {
              started = true;
              const t = String(d.fullTextSoFar == null ? d.textChunk || "" : d.fullTextSoFar);
              if (t.length >= text.length) { text = t; o.onDelta && o.onDelta(text); }
              arm();
            }
          });
          ctx.setCurrent && ctx.setCurrent(p);
          const res = await p;
          if (stallTimer) { clearTimeout(stallTimer); stallTimer = 0; }
          stopReason = String((res && res.stopReason) || "");
          const full = res && typeof res.text === "string" ? res.text : "";
          if (full.length > text.length) { text = full; o.onDelta && o.onDelta(text); }
        } catch(e){
          if (stallTimer) { clearTimeout(stallTimer); stallTimer = 0; }
          if (!started && !text) throw e;   // nothing to continue from — the caller reports it
          stopReason = "error";
        }
        if (signal.aborted) return { text, stopReason: "user" };
        // An UNCLOSED fenced block is proof the reply is not finished, whatever
        // the plugin says about why it stopped. A tool call is written as one
        // fence containing one JSON object; when the response limit cuts the
        // model off in the middle of `write_file.content`, the text ends inside
        // a string with no closing fence — and that used to be handed to the
        // parser as a finished reply, which is exactly how a page the model was
        // halfway through writing vanished. Resume until the fence closes.
        const more = stalled || unterminatedFence(text)
          || stopReason === "interrupted" || stopReason === "error" || stopReason === "length";
        if (!more) return { text, stopReason: stopReason || "end" };
        if (!allowResume || resumes >= maxResumes) return { text, stopReason, exhausted: true };
        resumes++;
        o.onResume && o.onResume({ reason: stalled ? "stalled" : stopReason, n: resumes });
        await new Promise(r => setTimeout(r, 600));
        first = false;
      }
    })();
  }

  function toolPreamble(){
    const docs = typeof ctx.toolDocs === "function" ? ctx.toolDocs() : ctx.toolDocs;
    return [
      "You have tools. To use one, end your message with a fenced block exactly like this:",
      "",
      "```tool",
      "{\"name\": \"shell\", \"args\": {\"cmd\": \"ls -la\"}}",
      "```",
      "",
      "Rules:",
      "- One tool call per message, always the last thing in the message.",
      "- Nothing after the block. The tool's output comes back to you as a `Tool result` message.",
      "- Valid JSON only, double quotes, no comments.",
      "- For multi-line content (file text, code, a whole page), put \\n for every line break inside the string. A literal line break inside the JSON is invalid.",
      "- You may write normal text before the block (your reasoning, or what you are about to do — the user sees it).",
      "- When the task is finished, reply with your final answer and NO tool block.",
      "- Never invent tool output. If a call fails, read the error and adapt.",
      "- Chain calls freely: search, read, write, run, verify, then report.",
      "- Research before you write code — and never from a single page. For any library, API, framework, option or error message you are not certain of, call search_web first, then read the best 2-3 results with crawl_site or open_page and cross-check them. Prefer the real source (official docs, the package README, the actual source) over a blog post, prefer pages updated in the last 2 years, and never treat Wikipedia as authoritative or as your only source — it is outdated for anything fast-moving. A guessed API is a broken program.",
      "- Write real code, not a sketch. When a request needs a program, a page, a script or a config, write the complete file with write_file, then actually run it (shell, or run_js) and read the output — including any error — and fix it. A code answer that has never been executed is not finished. Never answer a coding request with a generic placeholder page or filler text unless that is literally what was asked for.",
      "- You are autonomous: do not ask the user for permission or clarification unless you are truly blocked (then use ask_user).",
      "- Announcing a step is not doing it. If you write that you are about to do something, that same message must end with the tool block that does it.",
      "- A fenced command block — ```bash, ```sh, ```shell — is run for you as a `shell` call whenever your message contains no JSON tool block, so write one when a command is what you mean. To *show* a command instead of running it (an example inside an explanation), mark that fence ```text or use inline code.",
      "- A code fence in any other language is shown to the user as code and is never executed; put code you want to run inside the `shell` or `run_js` tool's JSON instead.",
      "- You can see. `screenshot`, `view_image`, `generate_image` and a container's `shot` come back attached to your next message as real pixels — use them the way a person uses their eyes. Render the page, look at the picture, and fix what is actually wrong with it. A UI nobody has looked at is not finished: only say it works once the image agrees with you.",
      "- Build software the way a senior product engineer does, not the way a chatbot does. A 'dumb' page — default fonts, unstyled buttons, stacked divs, lorem ipsum — is a failure. Every page gets: a real design system (type scale + spacing rhythm, one accent colour, modern font like Inter/system-ui, generous whitespace), the states a person will hit (hover, focus, disabled, empty, loading, error, mobile menu), a layout that holds at 390px and at 1440px (mobile-first, flex/grid, no horizontal scroll), real content and real images (never lorem ipsum, never empty boxes), subtle motion (transitions, hover lifts) and dark-mode-class polish where it fits. Reach for Tailwind from a pinned CDN (e.g. https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css) + a framework when it earns its place, pin versions, and read the current docs with search_web before writing against any API.",
      "- Test what you build and iterate: run it, screenshot it, click through it, read the console and the exit codes, then fix it. Frameworks, build tools and design are all fair game — the standard is whether the result is something a person would believe was hand-made.",
      "- Your working directory is this conversation's own folder (see WORKSPACE below); relative paths land there, and / is the whole machine. Containers, terminals and the file panel belong to the conversation too, so a new chat starts clean.",
      "- When a decision is genuinely only the user's — permission for something destructive or irreversible, a key or credential you cannot obtain, a choice between real alternatives — call ask_user and wait. It puts buttons and a field in the conversation and the run continues with their answer. Never ask about anything you can decide or look up yourself.",
      "",
      "Big jobs get their own machine. When the work is a project with several files, a build, a server, a long loop, or something you want to run and watch over time, make a container with the `container` tool and do the work inside it: it has its own disk, shell, sandbox and web server, its jobs keep running in the background, its desktop appears in the conversation (the machine belongs to the conversation that made it, so a different chat has its own), and the user can keep talking to you while it works. Small jobs stay here in the workspace with the normal tools.",
      "",
      "Tools:",
      docs
    ].join("\n");
  }

  function knownToolNames(){
    const s = new Set();
    try { for (const n of tools.list()) s.add(n); } catch(e){}
    try { for (const t of (ctx.customTools ? ctx.customTools() : [])) if (t && t.name && t.enabled !== false) s.add(t.name); } catch(e){}
    return s;
  }

  // Pixels a tool (or the user) handed us: a screenshot, a generated picture, a
  // photo the reader attached. The newest one is attached to the next model call,
  // placed LAST in the instruction so everything above it stays a cache hit, and
  // only once — after that the model has seen it.
  function takeImage(convo){
    let pick = null;
    for (let i = convo.messages.length - 1; i >= 0; i--) {
      const m = convo.messages[i];
      if (m && m.image && m.image.bytes && !m.imageSeen) { pick = m; break; }
    }
    if (!pick) return null;
    pick.imageSeen = true;
    const im = pick.image;
    // Exactly one image lives in the transcript at a time: these are the largest
    // things in it, and an old screenshot has served its purpose.
    for (const m of convo.messages) if (m !== pick && m && m.image) m.image = null;
    return {
      bytes: im.bytes instanceof Uint8Array ? im.bytes : new Uint8Array(im.bytes),
      mime: im.mime || "image/png",
      label: im.label || "attached image"
    };
  }

  function workspaceDigest(convo){
    if (!settings().workspaceDigest || !vfs) return "";
    const s = vfs.size();
    const home = (convo && typeof convo.workdir === "string" && convo.workdir) ? convo.workdir : "/";
    const dir = (home !== "/" && vfs.exists(home) && vfs.isDir(home)) ? home : "/";
    const here = vfs.list(dir).slice(0, 30).map(k => k.name + (k.type === "dir" ? "/" : ""));
    return "[WORKSPACE: " + s.files + " file" + (s.files === 1 ? "" : "s") + ", " + Math.round(s.bytes / 1024) + " KB. " +
      "Your directory for this conversation is " + dir +
      (here.length ? " — it contains: " + here.join("  ") : " — it is empty") +
      (dir !== "/" ? ". The whole machine is below /; use cd / or absolute paths to reach the rest." : "") + "]";
  }

  function serialize(convo, opts){
    const parts = [];
    const sys = getSystemPrompt(opts.toolsOn);
    parts.push(sys);
    if (opts.toolsOn) parts.push("\n\n" + toolPreamble());
    const digest = workspaceDigest(convo);
    const log = [];
    if (convo.summary) log.push("[Earlier conversation, summarized]\n" + convo.summary);
    for (const m of convo.messages) {
      if (m.error) continue;
      if (m.role === "user") log.push("User: " + m.content + (m.image ? "\n[the user attached an image: " + (m.image.label || "image") + "]" : ""));
      else if (m.role === "assistant") {
        let s = "Assistant: " + (m.content || "").trim();
        for (const c of (m.tools && m.tools.length ? m.tools : (m.tool ? [m.tool] : []))) {
          s += "\n[Tool call: " + c.name + " " + JSON.stringify(c.args) + "]";
        }
        log.push(s);
      } else if (m.role === "tool") {
        const full = String(m.text == null ? "" : m.text);
        // The model has to see what the tool actually said — an elided result is
        // how an agent ends up "not noticing" the error it caused. 60k chars is
        // not a token policy, it is a guard against dumping a 10MB file into the
        // prompt; everything above it is truncated with an honest marker.
        const shown = full.length > 60000
          ? full.slice(0, 60000) + "\n…[" + (full.length - 60000) + " more characters — read the file or narrow the command if you need the rest]"
          : full;
        log.push("[Tool result: " + m.name + (m.ok === false ? " — FAILED" : "") + "]\n" + shown + "\n[/Tool result]");
      } else if (m.role === "note") {
        log.push("[" + (m.text || m.content) + "]");
      }
    }
    if (digest) parts.push("\n" + digest);
    parts.push("\n<CONVERSATION>\n" + log.join("\n\n") + "\n</CONVERSATION>\n");
    parts.push("TASK: " + (opts.task || "Continue. Reply as the assistant.") + "\n\n");
    return parts.join("");
  }

  async function run(convo, o){
    o = o || {};
    const s = settings();
    const signal = o.signal || { aborted: false };
    const toolsOn = o.toolsOn !== false;
    let step = 0;
    let window = 1;
    const perWindow = Math.max(1, parseInt(s.maxSteps, 10) || 12);
    // The step budget is per *window*, and a spent window just opens another one.
    // It used to stop dead the instant `maxSteps` was reached, which is exactly
    // what "it stops working" looks like from the user's side: a build that needs
    // twenty tool calls died on the twelfth, mid-task, with the model's own plan
    // left half-finished.
    const windows = Math.max(1, o.windows || 1);
    const results = [];
    const nudgeCap = parseInt(s.maxNudges, 10);
    const maxNudges = isNaN(nudgeCap) ? 4 : Math.max(0, nudgeCap);
    let nudges = 0;
    let nudgeTask = "";

    while (true) {
      if (signal.aborted) return { stopped: true, reason: "aborted", step };

      // Checked *between* steps, never in the middle of one: the tool call the
      // last message asked for has always been run, so the transcript the model
      // is handed next ends on a real tool result.
      if (step >= perWindow * window) {
        if (window >= windows) {
          emit({ type: "note", text: "Step limit (" + (perWindow * windows) + ") reached — stopped mid-task. Say \"continue\" and I will pick it up from here." });
          return { done: true, step, limit: true };
        }
        window++;
        emit({ type: "note", text: "step budget spent — carrying on (window " + window + " of " + windows + ")" });
      }

      // Working with the tab in the background means nobody is watching it work,
      // and a phone browser throttles a hidden page to a crawl. Wait at the
      // step boundary instead, and start again the moment it is in front again.
      if (o.pauseHidden !== false && settings().pauseHidden !== false && typeof document !== "undefined" && document.hidden) {
        while (document.hidden && !signal.aborted) await new Promise(r => setTimeout(r, 900));
        if (signal.aborted) return { stopped: true, reason: "aborted", step };
      }

      const instruction = serialize(convo, {
        toolsOn,
        task: o.task || nudgeTask || (step === 0
          ? "Work on the user's request. Reply as the assistant: if you need to act or find something out, call a tool; otherwise answer directly."
          : "Continue after that tool result. Call another tool if you still need to act or verify, otherwise give your final answer now.")
      });
      nudgeTask = "";

      // Look, don't assume: if the last tool call produced pixels (a screenshot,
      // a generated image, a photo the user attached), they go with this request.
      const pic = takeImage(convo);

      const assistant = { id: rid(), role: "assistant", content: "", ts: Date.now(), step };
      emit({ type: "assistant-start", message: assistant, step, instruction, image: pic ? pic.label : "" });
      if (!convo.messages.includes(assistant)) convo.messages.push(assistant);

      let gen;
      try {
        gen = await streamText({
          instruction: pic
            ? [instruction,
               "\n[An image is attached to this message: " + pic.label + ". Look at the actual pixels — say what is really there, and fix what is wrong.]\n",
               new Blob([pic.bytes], { type: pic.mime || "image/png" })]
            : instruction,
          startWith: o.startWith || "LapseAI:",
          stopSequences: o.stopSequences || [],
          signal,
          onDelta: (t) => { assistant.content = t; emit({ type: "chunk", text: t, message: assistant }); },
          onResume: (r) => emit({ type: "note", text: "the reply was cut off (" + r.reason + ") — continuing from where it stopped" })
        });
      } catch(e){
        assistant.error = true;
        assistant.content = "Request failed: " + (e && e.message ? e.message : String(e)) ;
        emit({ type: "assistant-end", message: assistant, error: true });
        return { error: true, step };
      }
      ctx.setCurrent && ctx.setCurrent(null);

      const text = gen.text || "";
      let cleanText = stripPersonaPrefix(text, o.personaName || "LapseAI");
      const parsed = toolsOn ? extractToolCall(cleanText, knownToolNames()) : { clean: cleanText.trim(), call: null };
      assistant.content = parsed.clean;
      assistant.raw = text;
      // One reply may carry several calls (a write_file *and* a container call,
      // say). They all run, in the order written; `tools` is what the transcript
      // and the UI read, `tool` stays for anything written against the old shape.
      const calls = (parsed.calls && parsed.calls.length) ? parsed.calls : (parsed.call ? [parsed.call] : []);
      assistant.tool = calls[0] || null;
      assistant.tools = calls;
      emit({ type: "assistant-end", message: assistant, step });

      if (!calls.length) {
        // Nothing parsed — but did the model *mean* to call a tool, or is this
        // simply not finished yet? Both get one more turn with a note that says
        // exactly what went wrong, instead of the run ending on a plan.
        if (toolsOn && nudges < maxNudges) {
          const problem = parsed.problem || "";
          const attempted = !!problem || TOOL_ATTEMPT.test(parsed.clean);
          if (attempted || looksUnfinished(parsed.clean, gen.exhausted)) {
            nudges++;
            if (attempted) console.warn("[agent] tool call did not run — " + (problem || "a tool was announced but none was written") + "\n" + parsed.clean.slice(-600));
            nudgeTask = attempted
              ? "Your tool call did not run: " + (problem || "no tool block was written") + ", so nothing was executed. Send it again as one fenced tool block containing only {\"name\": \"...\", \"args\": {...}} — double quotes, no trailing commas, nothing after the closing fence — and then continue the task."
              : (gen.exhausted
                ? "Your last message was cut off before it finished. Continue the task from the exact point it stopped, without repeating what you already wrote."
                : "You stopped without acting and without finishing: your message announced what you were about to do but contained no tool call, so no tool ran. Carry out the next real step now — call the tool — and keep going until the task is actually done.");
            convo.messages.push({ id: rid(), role: "note", text: nudgeTask, ts: Date.now() });
            emit({
              type: "note",
              text: attempted
                ? "the tool call did not run — " + (problem || "no tool block was written") + " — telling it to send it again"
                : "it stopped short of acting — telling it to continue"
            });
            continue;
          }
        }
        return { done: true, step, final: assistant };
      }

      step++;

      for (const call of calls) {
      emit({ type: "tool-start", call, step });
      if (!o.autoApprove && typeof o.approve === "function") {
        const ok = await o.approve(call, step);
        if (!ok) {
          const tmsg = { id: rid(), role: "tool", name: call.name, args: call.args, text: "The user declined to run this tool call.", ok: false, ts: Date.now() };
          convo.messages.push(tmsg);
          emit({ type: "tool-end", message: tmsg, step });
          continue;
        }
      }

      const t0 = Date.now();
      let out;
      try {
        const custom = typeof ctx.customTools === "function" ? ctx.customTools() : (ctx.customTools || []);
        out = await tools.run(call.name, call.args, custom);
      } catch(e){
        out = { text: "ERROR: " + (e && e.message ? e.message : String(e)) };
      }
      const tmsg = {
        id: rid(), role: "tool", name: call.name, args: call.args,
        text: out.text || "", display: out.display || null,
        // Pixels the tool produced. agent.js attaches the newest one to the next
        // model call and the UI ignores this field (it renders `display`).
        image: out.image || null,
        ok: !/^\s*ERROR:/.test(out.text || ""), ms: Date.now() - t0, ts: Date.now()
      };
      convo.messages.push(tmsg);
      results.push(tmsg);
      emit({ type: "tool-end", message: tmsg, step });

      if (out.stop) return { done: true, step, asked: true };
      } // end for calls
    }
  }

  return { run, serialize, extractToolCall };
}

export function rid(){
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
