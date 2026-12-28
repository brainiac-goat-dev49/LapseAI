// Reading the web for real: search, docs, and following links.
//
// Everything here is pure — it takes a `getText(url) -> {status, text}` function
// and returns text. That is because two different machines use it: the main app's
// search_web / crawl_site tools (whose fetch is the CORS-free proxy) and a
// container's own search / crawl tools (whose fetch can also reach the container's
// own web server). One implementation, so both agree about what a result is.

// Hosts that are never the answer: search engines, social feeds, CDNs, trackers.
const JUNK_HOSTS = /(^|\.)(brave\.com|marginalia\.nu|duckduckgo\.com|google\.[a-z.]+|bing\.com|yandex\.[a-z]+|youtube\.com|youtu\.be|facebook\.com|twitter\.com|x\.com|instagram\.com|pinterest\.[a-z.]+|linkedin\.com|tiktok\.com|amazon\.[a-z.]+|w3\.org|schema\.org|gstatic\.com|googleapis\.com|cloudflare\.com|doubleclick\.net|adservice\.[a-z.]+|gravatar\.com|jquery\.com|bootstrapcdn\.com)$/i;
const JUNK_EXT = /\.(png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|woff2?|ttf|otf|eot|mp4|webm|mp3|ogg|pdf|zip|gz|tgz|rar|7z|exe|dmg|apk|iso)([?#]|$)/i;
const JUNK_TEXT = /^(sign in|log ?in|sign up|register|privacy|terms|cookies|settings|feedback|help|about|menu|search|images|videos|news|maps|shopping|next|previous|more|home)$/i;

export function hostOf(u){ try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch(e){ return ""; } }
export function absUrl(href, base){ try { return new URL(String(href).replace(/&amp;/g, "&"), base).href; } catch(e){ return null; } }
export function decodeEntities(s){
  return String(s).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&mdash;/g, "—").replace(/&ndash;/g, "–")
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d));
}

// Strip markup out of a slice that may begin or end in the middle of a tag
// (extractLinks works on raw HTML windows, so this really does happen).
function stripTags(s){
  return decodeEntities(String(s)
    .replace(/<[^>]*>/g, " ")
    .replace(/<[^>]*$/, " ")
    .replace(/^[^<]*>/, " "))
    .replace(/\s+/g, " ").trim();
}

// Attribute values are not always quoted (`href=/path class=foo` is legal HTML
// and Astro/Next emit it), so every attribute match here accepts all three
// spellings. This was a real bug: an Astro documentation page yielded zero links.
const ATTR = {
  href: /<a\b[^>]*\shref=(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi,
  title: /\stitle=(?:"([^"]{4,160})"|'([^']{4,160})'|([^\s=>]{4,160}))/g,
  titleDiv: /<div[^>]*\sclass=(?:"[^"]*\btitle\b[^"]*"|'[^']*\btitle\b[^']*'|[^\s>]*\btitle\b[^\s>]*)[^>]*>([\s\S]*?)<\/div>/gi
};

// The title of the result an anchor belongs to. Search engines put the anchor
// text and the title in different elements ("More on stackoverflow.com" vs the
// real heading), so look just before the anchor for a heading-ish element or a
// title attribute and prefer that.
function titleNear(html, at, fallback){
  const before = html.slice(Math.max(0, at - 1600), at);
  let best = null, bestAt = -1, m;
  ATTR.titleDiv.lastIndex = 0;
  while ((m = ATTR.titleDiv.exec(before))) { const t = stripTags(m[1]); if (t.length > 3) { best = t; bestAt = m.index; } }
  ATTR.title.lastIndex = 0;
  while ((m = ATTR.title.exec(before))) {
    const raw = m[1] || m[2] || m[3] || "";
    const t = decodeEntities(raw).replace(/\s+/g, " ").trim();
    if (/^https?:/i.test(t) || t.length < 4) continue;
    if (m.index > bestAt) { best = t; bestAt = m.index; }
  }
  const text = String(fallback || "").trim();
  // "More on example.com" is a link, not a title.
  if (best && (!text || /^more on /i.test(text) || text.length < 4)) return best;
  return text || best || "";
}

// Every link on a page, in document order: url, anchor text, and a snippet of
// whatever follows the anchor inside its container.
export function extractLinks(html, base){
  const out = [], seen = new Set();
  const re = ATTR.href;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(html))){
    const raw = m[1] || m[2] || m[3] || "";
    const url = absUrl(raw.trim(), base);
    if (!url || !/^https?:/i.test(url)) continue;
    const key = url.replace(/[#?].*$/, "").replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    const text = stripTags(m[4]);
    const title = titleNear(html, m.index, text);
    const snippet = stripTags(html.slice(re.lastIndex, re.lastIndex + 500)).slice(0, 260);
    out.push({ url, text, title, snippet });
  }
  return out;
}

// Is this link a plausible *result* rather than chrome, a nav item or an asset?
export function usableResult(l){
  const h = hostOf(l.url);
  if (!h || JUNK_HOSTS.test(h) || JUNK_EXT.test(l.url)) return false;
  if (!l.text || l.text.length < 3 || l.text.length > 160 || JUNK_TEXT.test(l.text)) return false;
  return true;
}

// Readable text from any HTML — the same shape htmlToText() returns elsewhere,
// kept here so a crawler has no dependency on the tool registry. Nav and footer
// are most of a documentation page's bytes and none of its answer, so a marked
// content area (`<main>`, `<article>`, or an element named like one) is used
// when the document has one.
export function pageText(html){
  let s = String(html == null ? "" : html);
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, "");
  const title = (s.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const substantial = (x) => x && stripTags(x).length > 300;
  const main = s.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i);
  const inner = s.match(/<div[^>]*(?:id|class)="[^"]*\b(content|article|post-content|entry-content|markdown-body|markdown|docContent|docs?-?body|main-content)\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (substantial(main && main[2])) s = main[2];
  else if (substantial(inner && inner[2])) s = inner[2];
  s = s.replace(/<\s(br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, "\n");
  s = s.replace(/<\s(h[1-6])[^>]*>/gi, "\n\n## ");
  s = s.replace(/<\s(li)[^>]*>/gi, "\n- ");
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  s = s.replace(/[ \t\u00a0]+/g, " ").replace(/\n{3,}/g, "\n\n").split("\n").map(l => l.trim()).join("\n").trim();
  return { title: title ? title.trim() : "", text: s };
}

function numbered(rows){
  return rows.map((r, i) => (i + 1) + ". " + r.title + (r.meta ? "  " + r.meta : "") + "\n   " + r.url +
    (r.snippet ? "\n   " + r.snippet : "")).join("\n");
}

// A web search. Brave, Marginalia and DuckDuckGo HTML are all queried and their
// results MERGED (not first-wins), so one engine — or one Wikipedia page —
// cannot become the whole answer. Hosts are de-duplicated (max 2 per host) so
// the list stays diverse; the DuckDuckGo instant-answer API is the last resort.
export async function webSearch(getText, q, count){
  const engines = [
    { name: "brave", url: "https://search.brave.com/search?q=" + encodeURIComponent(q) },
    { name: "marginalia", url: "https://search.marginalia.nu/search?query=" + encodeURIComponent(q) },
    { name: "duckduckgo", url: "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q) }
  ];
  const merged = [], seenUrl = new Set(), perHost = {};
  for (const e of engines) {
    let html = "";
    try { html = (await getText(e.url)).text; } catch(err){ continue; }
    if (!html || html.length < 500) continue;
    for (const l of extractLinks(html, e.url)) {
      if (!usableResult(l)) continue;
      const key = l.url.replace(/[#?].*$/, "").replace(/\/$/, "");
      if (seenUrl.has(key)) continue;
      seenUrl.add(key);
      const h = hostOf(l.url);
      perHost[h] = (perHost[h] || 0) + 1;
      // Max two hits per host: a query whose top 6 are all one domain
      // (often wikipedia.org) is exactly the "90% outdated single source"
      // failure. Force breadth.
      if (perHost[h] > 2) continue;
      merged.push({ url: l.url, title: ((l.title || l.text || "").slice(0, 140) || h), snippet: (l.snippet || "").slice(0, 220), via: e.name });
      if (merged.length >= count * 2) break;
    }
    if (merged.length >= count) break;
  }
  if (merged.length) {
    const rows = merged.slice(0, count).map(r => ({ url: r.url, title: r.title + "  [" + r.via + "]", snippet: r.snippet }));
    return "— the web (merged: " + Object.keys(perHost).length + " hosts) —\n" + numbered(rows) +
      "\n\nDo not rely on one page alone — open 2-3 of these (official docs first, newest first) before answering. Wikipedia alone is never enough.";
  }
  try {
    const j = JSON.parse((await getText("https://api.duckduckgo.com/?q=" + encodeURIComponent(q) + "&format=json&no_html=1&skip_disambig=1")).text);
    const bits = [];
    if (j.AbstractText) bits.push("· " + j.AbstractText + (j.AbstractURL ? "\n  " + j.AbstractURL : ""));
    for (const t of (j.RelatedTopics || []).slice(0, count)) if (t.Text) bits.push("· " + t.Text + (t.FirstURL ? "\n  " + t.FirstURL : ""));
    if (bits.length) return "— the web (duckduckgo instant answer — single source, verify elsewhere) —\n" + bits.join("\n") + "\n\nCross-check this with crawl_site on 1-2 independent pages before answering.";
  } catch(e){}
  return "— the web: the engines refused every request —";
}

// Documentation, packages, repositories and answers: what a coding question
// actually needs. Each source is independent — one being down is not a failure.
export async function codeSearch(getText, q, count){
  const out = [];
  const n = Math.min(10, count);
  try {
    const j = JSON.parse((await getText("https://developer.mozilla.org/api/v1/search?q=" + encodeURIComponent(q) + "&locale=en-US")).text);
    const docs = (j.documents || []).slice(0, count);
    if (docs.length) out.push("— docs (MDN) —\n" + numbered(docs.map(d => ({
      url: "https://developer.mozilla.org" + d.mdn_url, title: d.title,
      snippet: String(d.summary || "").replace(/\s+/g, " ").slice(0, 220)
    }))));
  } catch(e){}
  try {
    const j = JSON.parse((await getText("https://api.github.com/search/repositories?q=" + encodeURIComponent(q) + "&per_page=" + n)).text);
    const items = j.items || [];
    if (items.length) out.push("— repos (GitHub) —\n" + numbered(items.map(x => ({
      url: x.html_url, title: x.full_name,
      meta: (x.language ? "[" + x.language + "]" : "") + " ★" + x.stargazers_count,
      snippet: String(x.description || "").slice(0, 220)
    }))));
  } catch(e){}
  try {
    const j = JSON.parse((await getText("https://registry.npmjs.org/-/v1/search?text=" + encodeURIComponent(q) + "&size=" + n)).text);
    const objs = j.objects || [];
    if (objs.length) out.push("— packages (npm) —\n" + numbered(objs.map(o => {
      const p = o.package || {};
      return { url: "https://www.npmjs.com/package/" + p.name, title: p.name, meta: "v" + (p.version || "?"),
        snippet: String(p.description || "").slice(0, 220) };
    })));
  } catch(e){}
  try {
    const j = JSON.parse((await getText("https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&pagesize=" + n + "&site=stackoverflow&q=" + encodeURIComponent(q))).text);
    const items = j.items || [];
    if (items.length) out.push("— answers (Stack Overflow) —\n" + numbered(items.map(x => ({
      url: x.link, title: decodeEntities(String(x.title || "")),
      meta: "score " + x.score + " · " + (x.is_answered ? "answered" : "unanswered") + " · " + x.answer_count + " answers"
    }))));
  } catch(e){}
  return out;
}

// The whole search_web flow: pick sources, run them, join what came back.
export async function search(getText, q, opts){
  opts = opts || {};
  const count = Math.max(1, Math.min(20, parseInt(opts.count, 10) || 6));
  let sources = String(opts.sources || "auto").toLowerCase();
  const codeish = /(\.js\b|\.py\b|\.ts\b|\.tsx\b|javascript|python|node|npm|react|vue|svelte|css|html|api|function|error|exception|pip|git|sql|regex|library|package|sdk|framework|typescript|rust|golang|java|docker|bash|shell|linux|json|yaml|http|async|await|class|module|import|compile|debug|mongodb|postgres)/i.test(q);
  if (sources === "auto") sources = codeish ? "all" : "web";
  if (!/^(web|code|all)$/.test(sources)) sources = "web";
  const out = [];
  if (sources === "web" || sources === "all") out.push(await webSearch(getText, q, count));
  if (sources === "code" || sources === "all") {
    for (const s of await codeSearch(getText, q, count)) out.push(s);
  }
  const body = out.filter(Boolean).join("\n\n");
  return "query: " + q + "\n\n" + (body || "(no results — try different words, or open_page a URL you already know)") +
    "\n\nFreshness + multi-source rule: prefer official docs and pages updated in the last 2 years; never answer from a single page (and never from Wikipedia alone) — read the best 2-3 results with crawl_site or open_page, cross-check dates and facts, then write code.";
}

// Follow a page's links and read each one, breadth-first, staying on one site by
// default. A script-rendered page reads as nearly-empty text, so the reader
// proxy is tried as a second pass for those only.
export async function crawl(getText, start, opts){
  opts = opts || {};
  if (!/^https?:\/\//i.test(start)) return "ERROR: url must start with http(s)://";
  const maxPages = Math.max(1, Math.min(20, parseInt(opts.max_pages, 10) || 6));
  const maxDepth = Math.max(0, Math.min(3, parseInt(opts.max_depth, 10) || 1));
  const sameSite = opts.same_site !== false && opts.cross_site !== true;
  const budget = Math.max(2000, Math.min(40000, parseInt(opts.max_chars, 10) || 16000));
  const rootHost = hostOf(start);
  const seen = new Set();
  const queue = [{ url: start, depth: 0 }];
  const pages = [];
  let used = 0;
  while (queue.length && pages.length < maxPages) {
    const item = queue.shift();
    const key = item.url.replace(/[#?].*$/, "").replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    let html = "", status = 0;
    try { const r = await getText(item.url); html = r.text || ""; status = r.status; }
    catch(e){ pages.push({ url: item.url, error: String((e && e.message) || e) }); continue; }
    const ex = pageText(html);
    let text = ex.text;
    if (text.replace(/\s+/g, "").length < 300 && /<script/i.test(html)) {
      try {
        const rr = await getText("https://r.jina.ai/" + item.url);
        const md = String(rr.text || "").replace(/^(Title|URL Source|Published Time|Warning|Markdown Content):[^\n]*\n/gm, "").trim();
        if (md.replace(/\s+/g, "").length > text.replace(/\s+/g, "").length) text = md;
      } catch(e){}
    }
    const room = Math.max(600, budget - used);
    const slice = text.slice(0, Math.min(6000, room));
    used += slice.length;
    pages.push({ url: item.url, title: ex.title, status: status, text: slice, more: text.length > slice.length });
    if (item.depth < maxDepth) {
      for (const l of extractLinks(html, item.url)) {
        if (!usableResult(l)) continue;
        if (sameSite && hostOf(l.url) !== rootHost) continue;
        const k = l.url.replace(/[#?].*$/, "").replace(/\/$/, "");
        if (seen.has(k)) continue;
        if (pages.length + queue.length >= maxPages) break;
        queue.push({ url: l.url, depth: item.depth + 1 });
      }
    }
    if (used >= budget) break;
  }
  const body = pages.map(p => {
    if (p.error) return "### " + p.url + "\n(failed to fetch: " + p.error + ")";
    return "### " + (p.title || p.url) + "\n" + p.url + (p.status ? "  [" + p.status + "]" : "") + "\n\n" +
      (p.text || "(no readable text on the page)") + (p.more ? "\n… (truncated — fetch_url or open_page this URL for the rest)" : "");
  }).join("\n\n---\n\n");
  return "crawled " + pages.length + " page" + (pages.length === 1 ? "" : "s") + " from " + rootHost + "\n\n" + body;
}
