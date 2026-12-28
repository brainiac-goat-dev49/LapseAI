// Markdown renderer tuned for chat output: GFM tables, task lists, nested
// lists, blockquotes, links, images, and fenced code blocks that collapse when
// long, with a header (language / copy / wrap / download) and switchable views
// (code · preview · canvas · chart · edit).

import { htmlPreview, htmlDocument, canvasProgram, viewBar } from "./views.js";
import { createEditor } from "./editor.js";
import { renderChart } from "./charts.js";
import { downloadDataUrl } from "./shot.js";

const COLLAPSE_AFTER = 18;

export function escapeHtml(s){
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inline(s, opts){
  // s is already HTML-escaped
  const codes = [];
  s = s.replace(/`([^`\n]+)`/g, (m, c) => { codes.push(c); return "\u0001" + (codes.length - 1) + "\u0001"; });
  // images ![alt](src)
  s = s.replace(/!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (m, alt, src, title) => {
    let href = src;
    if (opts && opts.resolveAsset) href = opts.resolveAsset(src);
    if (!href) return m;
    return '<img class="md-img" src="' + href + '" alt="' + alt + '"' + (title ? ' title="' + title + '"' : "") + ' loading="lazy">';
  });
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
    if (/^https?:/i.test(href)) return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + label + "</a>";
    if (opts && opts.resolveAsset) {
      const r = opts.resolveAsset(href);
      if (r) return '<a href="' + r + '" download>' + label + "</a>";
    }
    return label;
  });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (m, pre, url) => pre + '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + "</a>");
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[\s(>])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/(^|[\s(>])_([^_\n]+)_/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/==([^=]+)==/g, "<mark>$1</mark>");
  s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => "<code>" + codes[+i] + "</code>");
  return s;
}

function codeBlock(lang, code, opts){
  const full = code.replace(/\n$/, "");
  const lines = full.split("\n");
  const long = lines.length > COLLAPSE_AFTER;
  const id = "cb" + Math.random().toString(36).slice(2, 9);
  const shown = long ? lines.slice(0, COLLAPSE_AFTER).join("\n") : full;
  const label = lang || "text";
  const low = String(label).toLowerCase();
  const canPreview = /^(html|htm)$/.test(low);
  const canSvg = /^(svg|xml)$/.test(low);
  const canMd = /^(md|markdown)$/.test(low);
  const canCanvas = /^(canvas|canvasjs)$/.test(low);
  const canChart = /^(chart|chartjson)$/.test(low);
  const tabs = ['<span class="vwtabs">',
    '<button class="vwtab on" data-code-act="view" data-view="code" data-target="' + id + '">code</button>'];
  if (canPreview || canSvg) tabs.push('<button class="vwtab" data-code-act="view" data-view="preview" data-target="' + id + '">preview</button>');
  if (canMd) tabs.push('<button class="vwtab" data-code-act="view" data-view="preview" data-target="' + id + '">rendered</button>');
  if (canCanvas) tabs.push('<button class="vwtab" data-code-act="view" data-view="canvas" data-target="' + id + '">canvas</button>');
  if (canChart) tabs.push('<button class="vwtab" data-code-act="view" data-view="chart" data-target="' + id + '">chart</button>');
  tabs.push('<button class="vwtab" data-code-act="view" data-view="edit" data-target="' + id + '">edit</button>');
  tabs.push("</span>");
  const head = '<div class="codehead" data-code-act="toggle" data-target="' + id + '" title="collapse / expand">' +
    '<span class="cbchev">' + (long ? "▸" : "▾") + "</span>" +
    '<span class="clang">' + escapeHtml(label) + "</span>" +
    tabs.join("") +
    '<span class="cbtns">' +
    '<button class="cb-btn" data-code-act="wrap" data-target="' + id + '">wrap</button>' +
    '<button class="cb-btn" data-code-act="copy" data-target="' + id + '">copy</button>' +
    '<button class="cb-btn" data-code-act="dl" data-target="' + id + '">save</button>' +
    "</span></div>";
  const body = '<pre class="cb-body" id="' + id + '"><code class="language-' + escapeHtml(String(label).replace(/[^\w-]/g, "")) + '" data-full="' + encodeAttr(full) + '" data-lang="' + escapeHtml(low) + '" data-long="' + (long ? "1" : "0") + '">' + escapeHtml(shown) + "</code></pre>";
  const more = long ? '<button class="cb-more" data-code-act="more" data-target="' + id + '">show all ' + lines.length + " lines</button>" : "";
  const view = '<div class="cb-view" data-target="' + id + '"></div>';
  const startOpen = canCanvas ? "view-on" : "";
  return '<div class="cb' + (long ? " long" : " open") + (startOpen ? " " + startOpen : "") + '" data-code-id="' + id + '">' + head + body + more + view + "</div>";
}

function previewText(full){
  const lines = String(full == null ? "" : full).split("\n");
  return lines.length > COLLAPSE_AFTER ? lines.slice(0, COLLAPSE_AFTER).join("\n") : String(full == null ? "" : full);
}

function encodeAttr(s){
  return escapeHtml(s).replace(/\n/g, "&#10;");
}

// Total on purpose: this runs inside a requestAnimationFrame while the model is
// streaming, so a renderer edge case must never surface as "an error has
// occurred somewhere in your code" in the middle of a chat — it falls back to
// the plain, escaped text instead. renderMarkdownRaw does the real work.
export function renderMarkdown(src, opts){
  try { return renderMarkdownRaw(src, opts); }
  catch (e){
    try { console.warn("[markdown] render failed — showing plain text", e); } catch(_){}
    try { return "<p>" + escapeHtml(src == null ? "" : String(src)).replace(/\n/g, "<br>") + "</p>"; }
    catch (_){ return ""; }
  }
}

function renderMarkdownRaw(src, opts){
  opts = opts || {};
  if (src == null) return "";
  let text = String(src);
  const blocks = [];

  text = text.replace(/\u0060\u0060\u0060([a-zA-Z0-9_+.#-]*)[ \t]*\n?([\s\S]*?)(?:\u0060\u0060\u0060|$)/g, (m, lang, code) => {
    blocks.push({ lang: (lang || "").toLowerCase(), code });
    return "\u0000F" + (blocks.length - 1) + "\u0000";
  });

  const lines = escapeHtml(text).split("\n");
  const out = [];
  let i = 0;
  const para = [];

  const flush = () => {
    if (!para.length) return;
    const joined = para.join("\n");
    const hard = /\n/.test(joined);
    out.push("<p>" + inline(joined, opts).replace(/\n/g, "<br>") + "</p>");
    para.length = 0;
  };

  while (i < lines.length) {
    const raw = lines[i];
    const t = raw.trim();

    const fenceIdx = t.match(/^\u0000F(\d+)\u0000$/);
    if (fenceIdx) {
      flush();
      const b = blocks[+fenceIdx[1]];
      out.push(codeBlock(b.lang, b.code, opts));
      i++;
      continue;
    }
    if (!t) { flush(); i++; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); out.push("<hr>"); i++; continue; }

    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); const lv = Math.min(6, h[1].length); out.push("<h" + lv + ">" + inline(h[2], opts) + "</h" + lv + ">"); i++; continue; }

    if (/^>\s?/.test(t)) {
      flush();
      const q = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
      out.push("<blockquote>" + inline(q.join("\n"), opts).replace(/\n/g, "<br>") + "</blockquote>");
      continue;
    }

    // table
    if (t.indexOf("|") !== -1 && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && /-/.test(lines[i + 1])) {
      flush();
      const headCells = splitRow(t);
      const aligns = splitRow(lines[i + 1]).map(c => {
        const l = c.trim(), left = l.startsWith(":"), right = l.endsWith(":");
        return left && right ? "center" : right ? "right" : left ? "left" : "";
      });
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].indexOf("|") !== -1 && lines[i].trim()) { rows.push(splitRow(lines[i])); i++; }
      out.push('<div class="tablewrap"><table><thead><tr>' +
        headCells.map((c, k) => "<th" + (aligns[k] ? ' style="text-align:' + aligns[k] + '"' : "") + ">" + inline(c.trim(), opts) + "</th>").join("") +
        "</tr></thead><tbody>" +
        rows.map(r => "<tr>" + headCells.map((_, k) => "<td" + (aligns[k] ? ' style="text-align:' + aligns[k] + '"' : "") + ">" + inline((r[k] || "").trim(), opts) + "</td>").join("") + "</tr>").join("") +
        "</tbody></table></div>");
      continue;
    }

    // lists (task lists included, two levels of nesting)
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(raw)) {
      flush();
      const ordered = /^\s*\d+[.)]\s+/.test(raw);
      const items = [];
      let j = i;
      while (j < lines.length && /^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[j])) {
        const m = lines[j].match(/^(\s*)(?:[-*+]|\d+[.)])\s+([\s\S]*)$/);
        const indent = m[1].length;
        const body = m[2];
        // gather continuation lines
        let k = j + 1;
        const extra = [];
        while (k < lines.length && lines[k].trim() && !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[k]) && !/^\u0000F\d+\u0000$/.test(lines[k].trim())) { extra.push(lines[k].trim()); k++; }
        items.push({ indent, body, extra, sub: [] });
        j = k;
      }
      // Build a real tree from the indent levels. The old version assumed the
      // shape "one flat run of top-level items, then a run of nested ones", and a
      // nested item whose parent had been pushed as a plain item read
      // `parent.sub.push` on an item that had no `sub` — TypeError, and the whole
      // render (and the page with it) fell over. A stack keyed on indent cannot.
      const base = Math.min(...items.map(x => x.indent));
      const roots = [];
      const stack = [];
      for (const it of items) {
        const depth = Math.max(0, Math.round((it.indent - base) / 2));
        it.depth = depth;
        while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
        const parent = stack[stack.length - 1];
        if (parent) parent.sub.push(it); else roots.push(it);
        stack.push(it);
      }
      const tag = ordered ? "ol" : "ul";
      const li = (it) => {
        const task = it.body.match(/^\[( |x|X)\]\s*(.*)$/);
        const inner = task
          ? '<label class="task"><input type="checkbox" disabled' + (task[1].toLowerCase() === "x" ? " checked" : "") + '><span>' + inline(task[2], opts) + "</span></label>"
          : inline(it.body, opts) + (it.extra.length ? "<br>" + inline(it.extra.join(" "), opts) : "");
        const sub = it.sub && it.sub.length ? "<" + tag + ">" + it.sub.map(li).join("") + "</" + tag + ">" : "";
        return "<li" + (task ? ' class="has-task"' : "") + ">" + inner + sub + "</li>";
      };
      out.push("<" + tag + ">" + roots.map(li).join("") + "</" + tag + ">");
      i = j;
      continue;
    }

    para.push(raw);
    i++;
  }
  flush();
  return out.join("");
}

function splitRow(line){
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|");
}

// Attach behaviour to a rendered container: copy/save/wrap/expand buttons.
export function hydrateMarkdown(root){
  if (!root || root.dataset.hydrated === "1") return;
  root.dataset.hydrated = "1";
  // Blocks that opened straight into a view (canvas programs) need their pane
  // built now — nothing was clicked.
  requestAnimationFrame(() => {
    try {
      root.querySelectorAll(".cb.view-on").forEach(cb => {
        const pane = cb.querySelector(".cb-view");
        const code = cb.querySelector("code");
        if (!pane || !code || pane.childNodes.length) return;
        const v = (pane.dataset.view) || (code.dataset.lang === "canvas" || code.dataset.lang === "canvasjs" ? "canvas" : "preview");
        pane.dataset.view = "";
        showView(cb, code, v);
      });
    } catch(e){}
  });
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-code-act]");
    if (!btn) return;
    const wrap = btn.closest(".cb");
    const code = wrap && wrap.querySelector("code");
    if (!code) return;
    const act = btn.dataset.codeAct;
    if (act === "copy") {
      copyText(code.dataset.full != null ? code.dataset.full : code.textContent).then(ok => flash(btn, ok ? "copied" : "failed"));
    } else if (act === "dl") {
      const lang = (code.className.match(/language-([\w-]+)/) || [, "txt"])[1];
      downloadText(code.dataset.full != null ? code.dataset.full : code.textContent, "snippet." + extFor(lang));
      flash(btn, "saved");
    } else if (act === "wrap") {
      wrap.classList.toggle("wrapped");
      flash(btn, wrap.classList.contains("wrapped") ? "wrapped" : "nowrap");
    } else if (act === "toggle" || act === "more") {
      const open = wrap.classList.toggle("open");
      const chev = wrap.querySelector(".cbchev");
      if (chev) chev.textContent = open ? "▾" : "▸";
      const full = code.dataset.full;
      if (open) { if (full != null && code.textContent !== full) code.textContent = full; }
      else if (code.dataset.long === "1") code.textContent = previewText(full);
    } else if (act === "view") {
      showView(wrap, code, btn.dataset.view);
    }
  });
}

// code / preview / canvas / chart / edit — built the first time it is asked for.
function showView(wrap, code, v){
  const pane = wrap.querySelector(".cb-view");
  if (!pane) return;
  [...wrap.querySelectorAll(".vwtab")].forEach(t => t.classList.toggle("on", t.dataset.view === v));
  const full = code.dataset.full != null ? code.dataset.full : code.textContent;
  const lang = code.dataset.lang || "text";
  if (v === "code") { wrap.classList.remove("view-on"); return; }
  wrap.classList.add("view-on");
  wrap.classList.add("open");
  if (pane.dataset.view === v && pane.childNodes.length) return;
  pane.dataset.view = v;
  pane.innerHTML = "";
  try {
    if (v === "preview") {
      if (/^(md|markdown)$/.test(lang)) pane.appendChild(htmlPreview(htmlDocument(renderMarkdown(full))));
      else if (/^(svg|xml)$/.test(lang)) pane.appendChild(htmlPreview(htmlDocument(full)));
      else pane.appendChild(htmlPreview(full));
    } else if (v === "canvas") {
      const prog = canvasProgram(full);
      pane.appendChild(viewBar(prog.animated ? "live canvas" : "canvas (static — use t or frame to animate)", [
        { label: "restart", onClick: () => prog.restart() },
        { label: "save png", onClick: () => downloadDataUrl(prog.capture(), "canvas.png") },
        { label: "fit", onClick: () => { prog.render(); } }
      ]));
      pane.appendChild(prog.el);
      prog.start();
    } else if (v === "chart") {
      let spec = null;
      try { spec = JSON.parse(full); } catch(e){}
      if (!spec) {
        pane.appendChild(viewBar("not valid chart JSON", []));
      } else {
        const cw = document.createElement("div");
        cw.className = "chartwrap";
        cw.innerHTML = renderChart(spec);
        pane.appendChild(cw);
      }
    } else if (v === "edit") {
      pane.appendChild(viewBar(lang + " · editable — tab indents, ⌘/Ctrl+S saves", [
        { label: "copy", onClick: () => copyText(ed.getValue()).then(ok => flash(pane.querySelector(".vwbar .cb-btn"), ok ? "copied" : "failed")) },
        { label: "save", onClick: () => downloadText(ed.getValue(), "snippet." + extFor(lang)) },
        { label: "reset", onClick: () => ed.setValue(full) }
      ]));
      const host = document.createElement("div");
      host.className = "edWrap";
      pane.appendChild(host);
      const ed = createEditor({ value: full, language: lang, onSave: (val) => { downloadText(val, "snippet." + extFor(lang)); } });
      host.appendChild(ed.el);
      ed.focus();
    }
  } catch(e){
    pane.innerHTML = "";
    pane.appendChild(viewBar("view failed: " + (e && e.message ? e.message : e), []));
  }
}

function flash(btn, text){
  const old = btn.textContent;
  btn.textContent = text;
  setTimeout(() => { btn.textContent = old; }, 1100);
}
function extFor(lang){
  const map = { javascript: "js", typescript: "ts", python: "py", bash: "sh", shell: "sh", json: "json", html: "html", css: "css", markdown: "md", yaml: "yml", text: "txt" };
  return map[lang] || lang || "txt";
}
export async function copyText(text){
  try { await navigator.clipboard.writeText(text); return true; }
  catch(e){
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch(e2){ return false; }
  }
}
export function downloadText(text, filename, mime){
  const blob = new Blob([text], { type: mime || "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename || "download.txt";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
