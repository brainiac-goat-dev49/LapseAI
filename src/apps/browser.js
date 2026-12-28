// The container's browser.
//
// Pages the container serves from its own disk (or a `file://` path on it) are
// rendered as the real thing: their stylesheets and scripts are inlined from the
// disk, resolved through the web root so "/css/style.css" means what the server
// means, and the frame is allowed to run scripts — a page on your own machine is
// your own code, and a portfolio built on Tailwind or GSAP is a blank wall
// without its JavaScript. Remote pages fetched off the open web are a different
// story: their scripts are stripped on purpose (proxied page code must not run in
// our origin) and the frame stays script-free.
//
// Either way the frame is same-origin, which is what makes this a browser instead
// of a picture: the app reads the loaded document's title and outline, restores
// its scroll position, and intercepts every link and form submit, so clicking
// around a real site works.

import { normPath, dirnameOf, basenameOf, joinPath, fmtBytes, resolveRef } from "../vfs.js";
import { escapeHtml, renderMarkdown } from "../markdown.js";

const HOME = "about:home";
const STORE = "/var/browser.json";

// Search, the hard way. Mainstream engines answer the proxy's IP with a bot
// wall, so the browser keeps a ladder of engines and settles on the first one
// that actually returns results — remembering the winner for next time.
const ENGINES = [
  { id: "ddg",          name: "DuckDuckGo",      url: (q) => "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q) },
  { id: "ddg-lite",     name: "DuckDuckGo Lite", url: (q) => "https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(q) },
  { id: "marginalia",   name: "Marginalia",      url: (q) => "https://old-search.marginalia.nu/search?query=" + encodeURIComponent(q) },
  { id: "searchmysite", name: "Search My Site",  url: (q) => "https://searchmysite.net/search/?q=" + encodeURIComponent(q) },
  { id: "wiby",         name: "Wiby",            url: (q) => "https://wiby.me/?q=" + encodeURIComponent(q) },
  { id: "wikipedia",    name: "Wikipedia",       url: (q) => "https://en.wikipedia.org/w/index.php?search=" + encodeURIComponent(q) }
];
const WALL = /captcha|unusual traffic|verifying your browser|security check|are you a robot|access denied|just a moment|substation|anomal|too many requests|rate limit/i;
const engineCooldown = new Map();
function engineOrder(preferred){
  const now = Date.now();
  const ok = ENGINES.filter(e => !(engineCooldown.get(e.id) > now));
  const all = ok.length ? ok : ENGINES;
  const i = all.findIndex(e => e.id === preferred);
  return i > 0 ? [all[i], ...all.slice(0, i), ...all.slice(i + 1)] : all;
}
// A results page is one with real outbound links and no bot wall. Anything
// else is an engine telling us to go away, and we move down the ladder.
function resultInfo(html){
  let outbound = 0;
  try {
    const d = new DOMParser().parseFromString(String(html), "text/html");
    for (const a of d.querySelectorAll("a[href]")) if (/^https?:\/\//i.test(a.getAttribute("href") || "")) outbound++;
  } catch(e){}
  return { outbound, walled: WALL.test(String(html)) };
}
function withTimeout(p, ms){
  return Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout after " + Math.round(ms / 1000) + "s")), ms))]);
}
// A page whose stylesheet or script could not be found looks fine but is not —
// say so in the status line, because silently rendering unstyled HTML is how a
// broken `/css/style.css` goes unnoticed.
function missingNote(missing){
  if (!missing || !missing.length) return "";
  return " · " + missing.length + " ref" + (missing.length === 1 ? "" : "s") + " not found: " + missing.slice(0, 3).join(", ") + (missing.length > 3 ? "…" : "");
}
// A page whose JavaScript never ran looks finished but is not. A local page gets
// its scripts, so say how many are live — that is the difference between a site
// and a screenshot of one.
function scriptNote(html){
  const n = (String(html).match(/<script\b/gi) || []).length;
  return n ? " · " + n + " script" + (n === 1 ? "" : "s") + " running" : "";
}

export const browserApp = {
  mount(win, ctx){
    const { c } = ctx;
    const { mk, btn, kindOf, copyText, iconEl } = ctx.ui;
    // An icon button: the glyph is an svg from the shared set, the label is the
    // tooltip (and the accessible name), so the toolbar reads the same as the
    // rest of the desktop.
    const ibtn = (ic, title, extra) => {
      const b = btn("", "dtBrBtn" + (extra ? " " + extra : ""), title);
      b.appendChild(iconEl(ic));
      return b;
    };

    const store = loadStore();
    const tabs = [];
    let active = -1;

    // ------------------------------------------------------------------ chrome
    const tabStrip = mk("div", "dtBrTabs");
    const bar = mk("div", "dtBrBar");
    const backBtn = ibtn("back", "back (alt+←)");
    const fwdBtn = ibtn("forward", "forward (alt+→)");
    const reloadBtn = ibtn("refresh", "reload (ctrl+r)");
    const homeBtn = ibtn("home", "start page");
    const urlIn = mk("input", "dtUrl");
    const goBtn = ibtn("forward", "go (enter)", "go");
    const starBtn = ibtn("star", "bookmark this page");
    const histBtn = ibtn("clock", "history");
    const srcBtn = ibtn("code", "view source");
    const readerBtn = ibtn("book", "reader view — the page as readable text");
    const shotBtn = ibtn("eye", "screenshot the page as the server renders it");
    const newTabBtn = ibtn("plus", "new tab (ctrl+t)");
    const menuBtn = ibtn("moreV", "more: find, zoom, bookmarks, downloads…");
    const meta = mk("div", "dtBrMeta");
    const findBar = mk("div", "dtBrFind");
    const findIn = mk("input", "dtBrFindIn");
    const findCount = mk("span", "dtBrFindCount", "");
    const findPrev = ibtn("chevronUp", "previous match (shift+enter)", "sm");
    const findNext = ibtn("chevronDown", "next match (enter)", "sm");
    const findX = ibtn("close", "close the find bar (esc)", "sm");
    findIn.placeholder = "find on this page";
    findIn.spellcheck = false;
    const findIcon = mk("span", "dtBrFindIcon");
    findIcon.appendChild(iconEl("search"));
    findBar.appendChild(findIcon);
    findBar.appendChild(findIn);
    findBar.appendChild(findCount);
    findBar.appendChild(findPrev); findBar.appendChild(findNext); findBar.appendChild(findX);
    findBar.hidden = true;
    const view = mk("div", "dtBrView");
    const menu = mk("div", "dtBrMenu");
    menu.hidden = true;

    const bookBar = mk("div", "dtBrBookBar");
    urlIn.placeholder = "search, localhost:8080/, /home/user/index.html or https://…";
    urlIn.spellcheck = false;

    bar.appendChild(backBtn); bar.appendChild(fwdBtn); bar.appendChild(reloadBtn); bar.appendChild(homeBtn);
    bar.appendChild(urlIn); bar.appendChild(goBtn); bar.appendChild(starBtn);
    bar.appendChild(histBtn); bar.appendChild(srcBtn); bar.appendChild(readerBtn); bar.appendChild(shotBtn); bar.appendChild(newTabBtn);
    bar.appendChild(menuBtn);
    const zoomChip = btn("", "dtBrBtn zoom", "reset the zoom");
    zoomChip.hidden = true;
    bar.appendChild(zoomChip);
    win.body.appendChild(tabStrip);
    win.body.appendChild(bar);
    win.body.appendChild(bookBar);
    win.body.appendChild(meta);
    win.body.appendChild(findBar);
    win.body.appendChild(view);
    win.body.appendChild(menu);

    // ------------------------------------------------------------------ store
    function loadStore(){
      try {
        if (c.fs.exists(STORE)) {
          const o = JSON.parse(c.fs.readText(STORE));
          return {
            bookmarks: Array.isArray(o.bookmarks) ? o.bookmarks : [],
            history: Array.isArray(o.history) ? o.history : [],
            engine: typeof o.engine === "string" ? o.engine : "",
            homepage: typeof o.homepage === "string" ? o.homepage : "",
            showBookBar: o.showBookBar !== false,
            pinned: Array.isArray(o.pinned) ? o.pinned : []
          };
        }
      } catch(e){}
      return { bookmarks: [], history: [], engine: "", homepage: "", showBookBar: true, pinned: [] };
    }
    let saveTimer = null;
    function saveStore(){
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        try { c.fs.write(STORE, JSON.stringify({ bookmarks: store.bookmarks.slice(0, 200), history: store.history.slice(0, 300), engine: store.engine || "", homepage: store.homepage || "", showBookBar: store.showBookBar !== false, pinned: store.pinned.slice(0, 40) }, null, 1)); } catch(e){}
      }, 400);
    }
    function remember(url, title){
      if (!url || url === HOME) return;
      store.history = [{ url, title: title || "", ts: Date.now() }, ...store.history.filter(h => h.url !== url)].slice(0, 300);
      saveStore();
    }
    function isBookmarked(url){ return store.bookmarks.some(b => b.url === url); }
    const closedStack = [];
    function renderBookBar(){
      bookBar.innerHTML = "";
      bookBar.hidden = !store.showBookBar;
      if (!store.showBookBar) return;
      const items = store.bookmarks.slice(0, 30);
      if (!items.length) {
        const s = mk("span", "dtBrBook", "");
        const f = mk("span", "dtBrBookF", "☆");
        s.appendChild(f);
        s.appendChild(mk("span", null, "bookmark pages with ☆ — they land here"));
        s.title = "no bookmarks yet";
        s.style.cursor = "default";
        bookBar.appendChild(s);
        return;
      }
      items.forEach(b => {
        const s = mk("button", "dtBrBook", "");
        const f = mk("span", "dtBrBookF", "★");
        s.appendChild(f);
        s.appendChild(mk("span", null, b.title || b.url));
        s.title = (b.title || b.url) + "\n" + b.url;
        s.addEventListener("click", () => navigate(b.url, { push: true }));
        bookBar.appendChild(s);
      });
    }

    // ------------------------------------------------------------------- tabs
    function tab(){ return tabs[active] || null; }
    function newTab(url){
      tabs.push({ id: Math.random().toString(36).slice(2, 7), url: "", title: "new tab", hist: [], hi: -1, scroll: 0, raw: "", mode: "page", base: "", reader: false, zoom: 1, hits: [], hitIdx: -1, pinned: false });
      active = tabs.length - 1;
      syncTabs();
      navigate(url || HOME, { push: true });
      return tabs[active];
    }
    function closeTab(i){
      const t = tabs[i];
      if (t && t.url && t.url !== HOME) { closedStack.push({ url: t.url, title: t.title || "" }); if (closedStack.length > 25) closedStack.shift(); }
      if (tabs.length === 1) { active = 0; tabs[0].url = ""; syncTabs(); navigate(HOME, {}); return; }
      const was = active;
      tabs.splice(i, 1);
      if (was >= tabs.length) active = tabs.length - 1;
      else if (i < was) active = was - 1;
      syncTabs();
      repaint();
    }
    function syncTabs(){
      tabStrip.innerHTML = "";
      tabs.forEach((t, i) => {
        const el = mk("div", "dtBrTab" + (i === active ? " on" : ""));
        el.appendChild(mk("span", "dtBrTabIcon", t.pinned ? "📌" : (t.mode === "source" ? "</>" : (t.mode === "text" ? "≡" : "◍"))));
        const label = mk("span", "dtBrTabName", t.title || t.url || "new tab");
        label.title = t.url || "";
        el.appendChild(label);
        const x = mk("button", "dtBrTabX", "✕");
        x.title = "close tab";
        x.addEventListener("click", (e) => { e.stopPropagation(); closeTab(i); });
        el.appendChild(x);
        el.addEventListener("click", () => { if (i === active) return; saveScroll(); active = i; syncTabs(); repaint(); });
        tabStrip.appendChild(el);
      });
      const add = btn("＋", "dtBrTabNew", "new tab (ctrl+t)");
      add.addEventListener("click", () => newTab(HOME));
      tabStrip.appendChild(add);
      tabStrip.scrollLeft = tabStrip.scrollWidth;
    }
    function saveScroll(){
      const t = tab();
      if (t && t.doc) { try { t.scroll = t.doc.documentElement.scrollTop || t.doc.body.scrollTop || 0; } catch(e){} }
    }

    // -------------------------------------------------------------- navigation
    function looksLikeUrl(s){
      if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return true;
      if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(s)) return true;
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/|$)/i.test(s)) return true;
      return false;
    }
    function resolve(raw){
      const s = String(raw == null ? "" : raw).trim();
      if (!s) return HOME;
      if (s === HOME || s === "about:blank") return s;
      if (/^about:(settings|options|history|downloads)$/i.test(s)) return s.toLowerCase();
      if (/^search:/i.test(s)) return "search:" + s.slice(7).trim();
      if (/^file:/i.test(s)) return s;
      if (c.isLocalUrl(s)) return s;
      if (/^https?:\/\//i.test(s)) return s;
      if (s.startsWith("/") || s.startsWith("./") || s.startsWith("../")) return "file:" + normPath(s);
      if (looksLikeUrl(s)) return "https://" + s;
      return "search:" + s;
    }
    function navigate(raw, opts){
      opts = opts || {};
      const t = tab() || newTab(HOME);
      const url = resolve(raw);
      t.reader = false;
      if (opts.push !== false) { t.hist = t.hist.slice(0, t.hi + 1); t.hist.push(url); t.hi = t.hist.length - 1; }
      t.url = url;
      t.title = "";               // the tab shows the address until the page names itself
      t.scroll = 0;
      syncNav();
      repaint();
      return url;
    }
    function goBack(){ const t = tab(); if (!t || t.hi <= 0) return; saveScroll(); t.hi--; t.url = t.hist[t.hi]; t.title = ""; syncTabs(); syncNav(); repaint(); }
    function goFwd(){ const t = tab(); if (!t || t.hi >= t.hist.length - 1) return; saveScroll(); t.hi++; t.url = t.hist[t.hi]; t.title = ""; syncTabs(); syncNav(); repaint(); }
    function syncNav(){
      const t = tab();
      const u = t ? t.url : "";
      const shown = u === HOME ? "" : (/^search:/i.test(u) ? u.slice(7) : u);
      if (document.activeElement !== urlIn) urlIn.value = shown;
      backBtn.disabled = !t || t.hi <= 0;
      fwdBtn.disabled = !t || t.hi >= t.hist.length - 1;
      const bm = isBookmarked(u);
      starBtn.classList.toggle("on", bm);
      starBtn.title = bm ? "remove this bookmark" : "bookmark this page";
      readerBtn.classList.toggle("on", !!(t && t.reader));
      homeBtn.title = store.homepage ? "home (" + store.homepage.slice(0, 60) + ")" : "start page";
      const zp = Math.round(((t && t.zoom) || 1) * 100);
      zoomChip.hidden = zp === 100;
      zoomChip.textContent = zp + "%";
      ctx.setTitle("Browser — " + (t && t.title ? t.title.slice(0, 28) : "new tab"));
      renderBookBar();
    }
    function setMeta(text, cls){
      meta.textContent = text || "";
      meta.className = "dtBrMeta" + (cls ? " " + cls : "");
    }

    // ------------------------------------------------------------------ render
    // A load is "in progress" from the moment repaint() takes a ticket until the
    // paint that owns that ticket finishes — which is what lets the reload button
    // double as a stop button, and what keeps a superseded paint from clearing it.
    let loading = false;
    function setLoading(v){
      loading = v;
      reloadBtn.innerHTML = "";
      reloadBtn.appendChild(iconEl(v ? "close" : "refresh"));
      reloadBtn.title = v ? "stop loading" : "reload (ctrl+r)";
      reloadBtn.classList.toggle("stop", v);
    }
    function stopPaint(){
      paintSeq++;
      setLoading(false);
      clearFind();
      setMeta("stopped", "err");
    }
    function repaint(){
      const t = tab();
      if (!t) return;
      if (!t.url) { t.url = HOME; }
      clearFind();
      const my = ++paintSeq;
      setLoading(true);
      const done = () => { if (my === paintSeq) setLoading(false); };
      Promise.resolve(pickPaint(t, my)).then(done, done);
    }
    function pickPaint(t, my){
      if (t.mode === "source") return paintSource(t, my);
      if (t.url === HOME) return paintHome(t, my);
      if (t.url === "about:settings" || t.url === "about:options") return paintSettings(t, my);
      if (t.url === "about:history") return paintHistory(t, my);
      if (t.url === "about:downloads") return paintDownloads(t, my);
      if (t.url === "about:blank") return paintMessage(t, "", my);
      if (/^search:/i.test(t.url)) return paintSearch(t, t.url.slice(7), my);
      if (t.reader && /^https?:/i.test(t.url)) return paintReader(t, t.url, null, my, "reader mode");
      if (/^file:/i.test(t.url)) return paintFile(t, t.url.slice(5), my);
      if (c.isLocalUrl(t.url)) return paintServed(t, t.url, my);
      return paintExternal(t, t.url, my);
    }
    function stale(my){ return my !== paintSeq; }

    async function paintFile(t, p, my){
      const path = normPath(p);
      setMeta("file://" + path);
      if (!c.fs.exists(path)) return paintMessage(t, "file not found — " + path, my);
      if (c.fs.isDir(path)) return paintMessage(t, path + " is a directory — open it in Files", my);
      const kind = kindOf(path);
      if (kind === "image") return paintImage(t, c.assetUrl(path), "file://" + path, null, my);
      const text = c.fs.readText(path);
      if (kind === "page") {
        const { inlineRefs } = await import("../shot.js");
        const missing = [];
        const ready = await inlineRefs(text, async (ref) => {
          const q = resolveRef(c.fs, path, ref);
          if (!q || !c.fs.exists(q) || c.fs.isDir(q)) { missing.push(ref); return null; }
          return { bytes: c.fs.readBytes(q), mime: c.fs.stat(q).mime };
        });
        if (stale(my)) return;
        t.title = titleOf(text) || basenameOf(path);
        syncTabs(); syncNav();
        setMeta("file://" + path + " · " + fmtBytes(c.fs.stat(path).size) + " · local, assets inlined" +
          missingNote(missing) + scriptNote(ready), missing.length ? "err" : "ok");
        return paintFrame(t, ready, "file://" + path, text, 0, my, true);
      }
      if (stale(my)) return;
      t.title = basenameOf(path);
      syncTabs(); syncNav();
      setMeta("file://" + path + " · " + fmtBytes(c.fs.stat(path).size), "ok");
      paintText(t, text, my);
    }

    async function paintServed(t, url, my){
      const t0 = Date.now();
      const r = await c.request(url);
      if (stale(my)) return;
      if (!r) return paintMessage(t, "no server on that port — start one with `serve`", my);
      if (r.status >= 400) { setMeta("HTTP " + r.status + " · " + (r.served || url), "err"); return paintMessage(t, "HTTP " + r.status + "\n\n" + (r.text || ""), my); }
      const ms = Date.now() - t0;
      if (/^image\//.test(r.mime || "")) return paintImage(t, c.assetUrl(r.served), url, r, my);
      if (!r.textOk) { setMeta("200 · binary · " + fmtBytes(r.bytes.length), "ok"); return paintMessage(t, "binary response (" + r.mime + ", " + fmtBytes(r.bytes.length) + ")", my); }
      const head = (r.served || url) + " · 200 · " + fmtBytes(r.bytes.length) + " · " + ms + "ms · served by " + c.name;
      if (/html/i.test(r.mime || "")) {
        const { inlineRefs } = await import("../shot.js");
        // The server's own document root, straight from the response — a page
        // here asking for "/css/style.css" means <root>/css/style.css.
        const missing = [];
        const ready = await inlineRefs(r.text, async (ref) => {
          const q = resolveRef(c.fs, r.served || joinPath(r.root || "/", "index.html"), ref, { root: r.root });
          if (!q || !c.fs.exists(q) || c.fs.isDir(q)) { missing.push(ref); return null; }
          return { bytes: c.fs.readBytes(q), mime: c.fs.stat(q).mime };
        });
        if (stale(my)) return;
        setMeta(head + missingNote(missing) + scriptNote(ready), missing.length ? "err" : "ok");
        t.title = titleOf(ready) || (r.served ? basenameOf(r.served) : url);
        syncTabs(); syncNav();
        return paintFrame(t, ready, url, r.text, 0, my, true);
      }
      setMeta(head, "ok");
      t.title = r.served ? basenameOf(r.served) : url;
      syncTabs(); syncNav();
      paintText(t, r.text, my);
    }

    async function paintExternal(t, url, my){
      const t0 = Date.now();
      setMeta("fetching " + url + " …");
      let r = null, failure = "";
      try { r = await withTimeout(c.fetchAny(url), 25000); }
      catch(e){ failure = (e && e.message) || String(e); }
      if (stale(my)) return;
      const refused = !r || r.status >= 400;
      if (refused) {
        // A datacenter IP gets turned away by a lot of sites. The reading
        // proxy fetches through a residential-ish path and hands back markdown,
        // so the page is still readable instead of a dead end.
        setMeta("direct fetch refused · reading it through the proxy …");
        const rr = await readViaProxy(url);
        if (stale(my)) return;
        if (rr) return paintReader(t, url, rr, my, r ? "HTTP " + r.status : failure);
        return paintError(t, url, (r ? "HTTP " + r.status + " " + (r.mime || "") : failure) || "no response", my);
      }
      const ms = Date.now() - t0;
      const mime = r.mime || "";
      if (/^image\//.test(mime)) {
        const url2 = bloby(r.bytes, mime);
        setMeta("200 · " + fmtBytes(r.bytes.length) + " · " + ms + "ms · image", "ok");
        t.title = basenameOf(url.split("?")[0]) || url;
        syncTabs(); syncNav();
        return paintImage(t, url2, url, null, my);
      }
      if (r.textOk) {
        const text = r.text || new TextDecoder().decode(r.bytes);
        if (/html/i.test(mime) || /^\s*(<!doctype|<html)/i.test(text)) {
          const parsed = parseDoc(text);
          const sw = rewrite(parsed.html, url);
          setMeta("200 · " + fmtBytes(r.bytes.length) + " · " + ms + "ms · script-free render" + (sw.stripped ? " (" + sw.stripped + " scripts blocked)" : ""), "ok");
          t.title = parsed.title || url;
          t.outline = outlineOf(text);
          syncTabs(); syncNav();
          return paintFrame(t, sw.html, url, text, sw.stripped, my);
        }
        setMeta("200 · " + fmtBytes(r.bytes.length) + " · " + ms + "ms · text", "ok");
        t.title = basenameOf(url.split("?")[0]) || url;
        syncTabs(); syncNav();
        return paintText(t, text, my);
      }
      setMeta("200 · " + fmtBytes(r.bytes.length) + " · " + ms + "ms · " + (mime || "binary"), "ok");
      paintMessage(t, "binary response (" + mime + ", " + fmtBytes(r.bytes.length) + ") — saved to /downloads\n\n" + url, my);
      try { await c.fs.write("/downloads/" + (basenameOf(url.split("?")[0]) || "download.bin"), r.bytes); } catch(e){}
    }

    // Walk the engine ladder until one answers with real results, then render
    // that engine's own results page (so its links are clickable through the
    // normal link interception).
    async function paintSearch(t, q, my){
      const query = String(q || "").trim();
      if (!query) return paintHome(t, my);
      const order = engineOrder(store.engine);
      for (let i = 0; i < order.length; i++){
        const e = order[i];
        if (stale(my)) return;
        setMeta("searching “" + query + "” on " + e.name + (i ? " (" + i + " engine" + (i === 1 ? "" : "s") + " skipped)" : "") + " …");
        const url = e.url(query);
        const t0 = Date.now();
        let r = null;
        try { r = await withTimeout(c.fetchAny(url), 9000); } catch(err){ r = null; }
        if (stale(my)) return;
        const text = r && r.textOk ? (r.text || "") : "";
        const title = titleOf(text);
        const info = resultInfo(text);
        const walled = !r || r.status >= 400 || !text || WALL.test(title) || info.walled || info.outbound < 3;
        if (walled) { engineCooldown.set(e.id, Date.now() + 10 * 60 * 1000); continue; }
        const ms = Date.now() - t0;
        store.engine = e.id; saveStore();
        const sw = rewrite(text, url);
        t.url = url; t.title = title || (query + " — " + e.name);
        remember(url, "search: " + query);
        syncTabs(); syncNav();
        setMeta("search · " + e.name + " · “" + query + "” · " + fmtBytes(r.bytes.length) + " · " + ms + "ms" + (i ? " · " + i + " engine" + (i === 1 ? "" : "s") + " blocked" : ""), "ok");
        return paintFrame(t, sw.html, url, text, sw.stripped, my);
      }
      setMeta("search failed — every engine refused", "err");
      paintMessage(t, "No search engine would talk to this container.\n\nTried: " + order.map(e => e.name).join(", ") +
        "\n\nThe mainstream engines answer a datacenter IP with a bot wall, and all of them are walled right now. Direct URLs still work — try example.com, wikipedia.org, or a site you know.", my);
    }

    // Reader view: fetch through a reading proxy, strip it to markdown, and
    // render it in our own typography. This is what makes pages behind bot
    // walls (and giant ad-laden sites) readable from a datacenter IP.
    async function readViaProxy(url){
      try {
        const r = await withTimeout(c.fetchBytesEx("https://r.jina.ai/" + url), 30000);
        if (!r || r.status >= 400 || !r.bytes || !r.bytes.length) return null;
        const text = new TextDecoder().decode(r.bytes);
        const body = text.split(/Markdown Content:\s*/i)[1];
        if (!body || !body.trim()) return null;
        const title = (text.match(/^\s*Title:\s*(.+)$/m) || [])[1] || "";
        return { title: title.trim(), md: body.trim() };
      } catch(e){ return null; }
    }
    function readerDoc(rr, url){
      return "<!doctype html><html><head><meta charset=\"utf-8\"><base href=\"" + attr(url) + "\">" +
        "<meta name=\"referrer\" content=\"no-referrer\"><title>" + escapeHtml(rr.title || url) + "</title><style>" +
        "body{margin:0;padding:38px 22px 90px;background:#fff;color:#111;" +
        "font:16px/1.72 Georgia,'Iowan Old Style',ui-serif,serif}" +
        ".wrap{max-width:680px;margin:0 auto}h1,h2,h3,h4{font-family:Tahoma,Verdana,sans-serif;line-height:1.25;color:#0a246a}" +
        "h1{font-size:29px;margin:0 0 6px}h2{font-size:21px;margin:31px 0 7px}h3{font-size:17px;margin:24px 0 6px}" +
        "a{color:#0000cc}p{margin:0 0 15px}img{max-width:100%;height:auto;margin:9px 0}" +
        "blockquote{margin:14px 0;padding:2px 0 2px 15px;border-left:3px solid #aca899;color:#555}" +
        "code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:#f1efe2;padding:1px 5px}" +
        "pre{background:#f1efe2;border:1px solid #aca899;padding:11px 13px;overflow:auto}" +
        "pre code{background:0;padding:0}hr{border:0;border-top:1px solid #d4d0c8;margin:26px 0}" +
        "table{border-collapse:collapse}td,th{border:1px solid #aca899;padding:6px 9px}" +
        ".src{font:12px ui-monospace,monospace;color:#666;margin:0 0 26px;word-break:break-all}" +
        "</style></head><body><div class=\"wrap\">" +
        "<h1>" + escapeHtml(rr.title || url) + "</h1><p class=\"src\">reader view · " + escapeHtml(url) + "</p>" +
        renderMarkdown(rr.md) + "</div></body></html>";
    }
    async function paintReader(t, url, rr, my, why){
      if (!rr) {
        setMeta("reader view · fetching " + url + " …");
        rr = await readViaProxy(url);
        if (stale(my)) return;
        if (!rr) return paintError(t, url, "the reading proxy could not reach it either", my);
      }
      t.reader = true;
      t.title = rr.title || url;
      syncTabs(); syncNav();
      const words = rr.md.split(/\s+/).length;
      setMeta("reader view" + (why && why !== "reader mode" ? " (" + why + ")" : "") + " · " + words.toLocaleString() + " words · via r.jina.ai", "ok");
      return paintFrame(t, readerDoc(rr, url), url, rr.md, 0, my);
    }
    // A dead end is a real thing to run into; give it buttons instead of prose.
    function paintError(t, url, msg, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      view.innerHTML = "";
      t.doc = null; t.frame = null;
      const box = mk("div", "dtBrFail");
      box.appendChild(mk("b", "dtBrFailH", "this page would not come through"));
      box.appendChild(mk("div", "dtBrFailUrl", url));
      if (msg) box.appendChild(mk("div", "dtBrFailWhy", msg));
      const row = mk("div", "dtBrFailRow");
      const again = btn("⟳ fetch again", "dtBtn", "send the request again");
      again.addEventListener("click", () => repaint());
      const reader = btn("⌸ reader view", "dtBtn", "read it through the reading proxy");
      reader.addEventListener("click", () => { t.reader = true; repaint(); });
      const shot = btn("◫ screenshot it", "dtBtn", "render it on the server and save a png");
      shot.addEventListener("click", async () => {
        ctx.toast("rendering " + url + " on the server …");
        const s = await c.shot({ target: url, width: 1100 });
        if (s.error) return ctx.toast(s.error);
        ctx.toast("saved " + s.path);
        ctx.open("image", { path: s.path, key: s.path });
      });
      const open = btn("↗ open in a new tab", "dtBtn", "open the same url in a new tab");
      open.addEventListener("click", () => newTab(url));
      row.appendChild(again); row.appendChild(reader); row.appendChild(shot); row.appendChild(open);
      box.appendChild(row);
      box.appendChild(mk("div", "dtBrFailHint", "some sites turn away requests from a datacenter ip. reader view and the screenshot renderer take a different path."));
      view.appendChild(box);
      setMeta("failed · " + url, "err");
    }

    function paintImage(t, src, label, r, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      view.innerHTML = "";
      const img = mk("img", "dtBrImg");
      img.src = src;
      img.addEventListener("load", () => setMeta((r ? "200 · " : "") + label + " · " + img.naturalWidth + "×" + img.naturalHeight, "ok"));
      img.addEventListener("error", () => setMeta(label + " · image failed to load", "err"));
      view.appendChild(img);
      t.doc = null; t.frame = null;
    }
    function paintText(t, text, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      view.innerHTML = "";
      const pre = mk("pre", "dtPre");
      pre.textContent = text;
      view.appendChild(pre);
      t.doc = null; t.frame = null;
    }
    function paintSource(t, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      view.innerHTML = "";
      const pre = mk("pre", "dtPre");
      pre.textContent = t.raw || "(nothing loaded yet)";
      view.appendChild(pre);
      t.doc = null; t.frame = null;
      setMeta("view-source:" + t.url + " · " + (t.raw || "").length + " chars");
    }
    function paintMessage(t, text, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      view.innerHTML = "";
      view.appendChild(mk("div", "dtEmpty", text));
      t.doc = null; t.frame = null;
    }

    // Render remote HTML: script-free, absolute base, form-safe.
    function rewrite(html, baseUrl){
      let h = String(html);
      let stripped = 0;
      h = h.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, () => { stripped++; return ""; });
      h = h.replace(/<script\b[^>]*\/?>/gi, () => { stripped++; return ""; });
      h = h.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      h = h.replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, "");
      h = h.replace(/<base\b[^>]*>/gi, "");
      h = h.replace(/<noscript\b[^>]*>([\s\S]*?)<\/noscript\s*>/gi, "$1");
      const head = '<base href="' + attr(baseUrl) + '"><meta name="referrer" content="no-referrer"><style>html{overflow-x:hidden}</style>';
      if (/<head[^>]*>/i.test(h)) return { html: h.replace(/<head([^>]*)>/i, (m, a) => "<head" + a + ">" + head), stripped };
      if (/<html[^>]*>/i.test(h)) return { html: h.replace(/<html([^>]*)>/i, (m, a) => "<html" + a + "><head>" + head + "</head>"), stripped };
      return { html: "<!doctype html><html><head>" + head + "</head><body>" + h + "</body></html>", stripped };
    }
    function parseDoc(html){
      let title = "";
      try { const d = new DOMParser().parseFromString(String(html), "text/html"); title = d.title || ""; } catch(e){}
      return { html, title };
    }
    function outlineOf(html){
      try {
        const d = new DOMParser().parseFromString(String(html), "text/html");
        const heads = [...d.querySelectorAll("h1,h2,h3")].slice(0, 50).map(h => ({ tag: h.tagName.toLowerCase(), text: (h.textContent || "").trim().slice(0, 90) }));
        return { headings: heads, links: d.querySelectorAll("a[href]").length, images: d.querySelectorAll("img").length, forms: d.querySelectorAll("form").length };
      } catch(e){ return null; }
    }

    // Every paint takes a ticket. A paint that has been superseded must never
    // touch the view again — otherwise a slow render can wipe the frame that
    // replaced it (this is what killed links in loaded pages).
    const MAX_HTML = 300000;
    let paintSeq = 0;
    async function paintFrame(t, html, baseUrl, raw, stripped, my, scripts){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      view.innerHTML = "";
      const f = document.createElement("iframe");
      f.className = "dtBrFrame";
      // A page on this machine runs: its own code is the site. A page fetched off
      // the open web does not — see the note at the top of this file.
      f.setAttribute("sandbox", "allow-same-origin" + (scripts ? " allow-scripts" : ""));
      f.setAttribute("referrerpolicy", "no-referrer");
      view.appendChild(f);
      // The frame's document is parsed on the same thread as everything else, so
      // a multi-megabyte page can stall a phone for seconds. Better to show a big
      // page's first 300 KB (with a note) than to freeze the whole preview.
      let doc0 = html;
      if (doc0.length > MAX_HTML) { doc0 = doc0.slice(0, MAX_HTML); t.truncated = true; }
      f.srcdoc = withMarker(doc0);
      const doc = await waitDoc(f);
      if (my !== paintSeq) return;
      if (doc) return finishPaint(t, f, doc, baseUrl, raw, my);
      settleLate(t, f, baseUrl, raw, my);
    }
    function finishPaint(t, f, doc, baseUrl, raw, my){
      if (my !== paintSeq || !doc) return;
      t.doc = doc; t.frame = f; t.base = baseUrl; t.raw = raw || "";
      t.imageCount = doc.images ? doc.images.length : 0;
      t.linkCount = doc.links ? doc.links.length : 0;
      wire(doc, t);
      wireManager(doc, t);
      zoomDoc(doc, t.zoom || 1);
      if (t.scroll) { try { doc.documentElement.scrollTop = t.scroll; } catch(e){} }
      const count = () => {
        if (my !== paintSeq) return;
        const nImg = doc.images ? [...doc.images].filter(i => i.naturalWidth > 0).length : 0;
        setMeta((meta.textContent || "").replace(/^fetching[^·]*·\s*/, "").replace(/^rendering[^·]*·\s*/, "") + (nImg ? " · " + nImg + "/" + t.imageCount + " images" : "") + (t.truncated ? " · truncated (page too big)" : ""), "ok");
      };
      count();
      setTimeout(count, 500);
    }
    // The frame's own document can take a moment to commit; never call that a
    // failure — stay with it and make the page live when it lands.
    function settleLate(t, f, baseUrl, raw, my){
      let n = 0;
      setMeta((baseUrl || "") + " · rendering …");
      const tick = () => {
        if (my !== paintSeq) return;
        const d = frameDoc(f);
        if (d) return finishPaint(t, f, d, baseUrl, raw, my);
        if (++n > 120) { setMeta("page did not render", "err"); return paintMessage(t, "the page did not render"); }
        setTimeout(tick, 50);
      };
      tick();
    }
    const FRAME_MARK = "lapse-frame";
    function withMarker(html){
      const s = String(html);
      const tag = '<meta name="' + FRAME_MARK + '" content="1">';
      if (/<head[^>]*>/i.test(s)) return s.replace(/<head([^>]*)>/i, (m) => m + tag);
      const dt = s.match(/^\s*<!doctype[^>]*>/i);
      if (dt) return s.slice(0, dt[0].length) + tag + s.slice(dt[0].length);
      return tag + s;
    }
    function frameDoc(f){
      const d = f.contentDocument;
      if (!d || !d.documentElement) return null;
      if (!d.querySelector || !d.querySelector('meta[name="' + FRAME_MARK + '"]')) return null;
      return d;
    }
    function waitDoc(f){
      return new Promise((resolve) => {
        let n = 0;
        const tick = () => {
          const d = frameDoc(f);
          if (d) return resolve(d);
          if (++n > 40) return resolve(null);
          setTimeout(tick, 25);
        };
        tick();
      });
    }
    // The whole point of rendering same-origin: links and forms in the page
    // become real navigation.
    function wire(doc, t){
      doc.addEventListener("click", (e) => {
        const a = e.target && e.target.closest ? e.target.closest("a") : null;
        if (!a) return;
        const href = a.getAttribute("href") || "";
        if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href)) { if (/^javascript:/i.test(href)) e.preventDefault(); return; }
        e.preventDefault();
        let target = href;
        try { target = new URL(href, t.base || t.url || location.href).href; }
        catch(err){ target = a.href || href; }
        if (e.ctrlKey || e.metaKey || e.button === 1 || a.getAttribute("target") === "_blank") {
          const keep = active;
          newTab(target);
          const opened = tab();
          active = keep;
          syncTabs();
          return;
        }
        remember(target, a.textContent);
        navigate(target, { push: true });
      });
      doc.addEventListener("auxclick", (e) => {
        const a = e.target && e.target.closest ? e.target.closest("a") : null;
        if (!a || e.button !== 1) return;
        e.preventDefault();
        newTab(a.href);
      });
      doc.addEventListener("submit", (e) => {
        const form = e.target;
        e.preventDefault();
        try {
          const action = form.getAttribute("action") || "", method = (form.getAttribute("method") || "GET").toUpperCase();
          const data = new FormData(form);
          const qs = [...data.entries()].map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
          if (method === "GET") {
            const base = form.action || action || t.url;
            const q = data.get("q");
            if (!action || /^about:home/.test(base)) { if (q) navigate(String(q), { push: true }); return; }
            navigate(base + (base.includes("?") ? "&" : "?") + qs, { push: true });
          } else {
            setMeta("form POST is not supported by the proxy — use a GET form", "err");
          }
        } catch(err){ setMeta("form failed: " + err.message, "err"); }
      });
      doc.addEventListener("mouseover", (e) => {
        const a = e.target && e.target.closest ? e.target.closest("a") : null;
        if (a && a.href) setMeta(a.href.length > 110 ? a.href.slice(0, 110) + "…" : a.href);
      });
      doc.addEventListener("keydown", (e) => {
        const mod = e.ctrlKey || e.metaKey;
        const k = e.key.toLowerCase();
        // The frame does not bubble key events to the app, so the shortcuts that
        // matter while reading a page are wired here too.
        if (mod && k === "l") { e.preventDefault(); urlIn.focus(); urlIn.select(); }
        else if (mod && k === "f") { e.preventDefault(); openFind(); }
        else if (mod && (k === "=" || k === "+")) { e.preventDefault(); setZoom(0.1); }
        else if (mod && k === "-") { e.preventDefault(); setZoom(-0.1); }
        else if (mod && k === "0") { e.preventDefault(); setZoom(0); }
        else if (e.key === "Escape" && !findBar.hidden) { e.preventDefault(); closeFind(); }
      });
    }

    // -------------------------------------------------------------------- zoom
    function setZoom(delta){
      const t = tab(); if (!t) return;
      const z = delta === 0 ? 1 : Math.min(3, Math.max(0.4, Math.round(((t.zoom || 1) + delta) * 100) / 100));
      t.zoom = z;
      zoomDoc(t.doc, z);
      const pct = Math.round(z * 100);
      zoomChip.hidden = pct === 100;
      zoomChip.textContent = pct + "%";
      if (delta !== 0) ctx.toast("zoom " + pct + "%");
    }
    function zoomDoc(doc, z){
      if (!doc || !doc.documentElement) return;
      try { doc.documentElement.style.zoom = z === 1 ? "" : String(z); } catch(e){}
    }

    // ------------------------------------------------------------- find on page
    // The frame is same-origin and script-free, so finding text means walking its
    // text nodes and wrapping the matches in <mark> — real highlighting, real
    // scroll-to-match, and a real count, not a fake "not supported".
    const HIT_CSS = "mark[data-brf]{background:#fde047;color:#111827;border-radius:2px}" +
      "mark[data-brf].on{background:#fb923c;box-shadow:0 0 0 2px #fdba74}";
    function frameStyle(doc){
      try {
        if (doc.querySelector("style[data-brf]")) return;
        const s = doc.createElement("style");
        s.setAttribute("data-brf", "1");
        s.textContent = HIT_CSS;
        (doc.head || doc.documentElement).appendChild(s);
      } catch(e){}
    }
    function clearFind(){
      const t = tab();
      const doc = t && t.doc;
      if (t) { t.hits = []; t.hitIdx = -1; }
      findCount.textContent = "";
      findCount.classList.remove("none");
      if (!doc || !doc.querySelectorAll) return;
      const marks = [...doc.querySelectorAll("mark[data-brf]")];
      const parents = new Set();
      for (const m of marks) {
        const p = m.parentNode;
        if (!p) continue;
        p.replaceChild(doc.createTextNode(m.textContent), m);
        parents.add(p);
      }
      parents.forEach((p) => { try { p.normalize(); } catch(e){} });
    }
    function findRun(term){
      const t = tab(); if (!t) return;
      clearFind();
      const needle = String(term || "").toLowerCase();
      if (!needle) return;
      const doc = t.doc;
      if (doc && doc.body && doc.createTreeWalker) {
        frameStyle(doc);
        const walker = doc.createTreeWalker(doc.body, 4, {
          acceptNode(n){
            if (!n.nodeValue || !n.nodeValue.trim()) return 2;
            const p = n.parentNode;
            if (!p) return 2;
            const tag = p.nodeName ? p.nodeName.toLowerCase() : "";
            if (tag === "script" || tag === "style" || tag === "noscript" || tag === "textarea" || tag === "title" || tag === "option") return 2;
            if (p.closest && p.closest("mark[data-brf]")) return 2;
            return 1;
          }
        });
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        for (const n of nodes) {
          const hay = n.nodeValue.toLowerCase();
          const ranges = [];
          let from = 0, idx;
          while ((idx = hay.indexOf(needle, from)) !== -1) { ranges.push([idx, idx + needle.length]); from = idx + needle.length; }
          for (let i = ranges.length - 1; i >= 0; i--) {
            const [s, e] = ranges[i];
            try {
              n.splitText(e);
              const mid = n.splitText(s);
              const mark = doc.createElement("mark");
              mark.setAttribute("data-brf", "1");
              if (mid.parentNode) { mid.parentNode.replaceChild(mark, mid); mark.appendChild(mid); }
            } catch(err){}
          }
        }
        t.hits = [...doc.querySelectorAll("mark[data-brf]")];
      } else {
        t.hits = [];
        const hay = (view.textContent || "").toLowerCase();
        let n = 0, i = 0;
        while ((i = hay.indexOf(needle, i)) !== -1) { n++; i += needle.length; }
        findCount.textContent = n ? n + " found" : "no matches";
        findCount.classList.toggle("none", !n);
        t.hitIdx = -1;
        return;
      }
      t.hitIdx = t.hits.length ? 0 : -1;
      highlightHit();
    }
    function highlightHit(){
      const t = tab(); if (!t) return;
      t.hits.forEach((h) => { try { h.classList.remove("on"); } catch(e){} });
      const h = t.hitIdx >= 0 ? t.hits[t.hitIdx] : null;
      if (h) {
        try { h.classList.add("on"); h.scrollIntoView({ block: "center", inline: "nearest" }); } catch(e){}
      }
      findCount.textContent = t.hits.length ? (t.hitIdx + 1) + "/" + t.hits.length : (findIn.value ? "no matches" : "");
      findCount.classList.toggle("none", !!findIn.value && !t.hits.length);
    }
    function findStep(dir){
      const t = tab();
      if (!t || !t.hits.length) return;
      t.hitIdx = (t.hitIdx + dir + t.hits.length) % t.hits.length;
      highlightHit();
    }
    function findSelected(){
      try {
        const t = tab();
        return (t && t.frame && t.frame.contentWindow ? t.frame.contentWindow.getSelection().toString() : "");
      } catch(e){ return ""; }
    }
    function openFind(){
      findBar.hidden = false;
      const sel = findSelected();
      if (sel && sel.length < 80) findIn.value = sel.trim();
      findIn.focus(); findIn.select();
      if (findIn.value.trim()) findRun(findIn.value); else clearFind();
    }
    function closeFind(){ findBar.hidden = true; clearFind(); }
    findIn.addEventListener("input", () => { if (findIn.value.trim()) findRun(findIn.value); else clearFind(); });
    findIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const t = tab();
        if (!t || !t.hits.length) findRun(findIn.value);
        else findStep(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") { e.preventDefault(); closeFind(); }
    });
    findNext.addEventListener("click", () => { const t = tab(); if (!t || !t.hits.length) findRun(findIn.value); else findStep(1); });
    findPrev.addEventListener("click", () => { const t = tab(); if (!t || !t.hits.length) findRun(findIn.value); else findStep(-1); });
    findX.addEventListener("click", closeFind);
    zoomChip.addEventListener("click", () => setZoom(0));
    menuBtn.addEventListener("click", openPageMenu);

    // -------------------------------------------------------------- start page
    // The start page is a real new-tab page: a search box, a speed dial of the
    // places that matter on this machine, and the bookmarks + recent history.
    function speedDialTiles(){
      const tiles = [];
      c.servers.forEach(s => tiles.push({ url: s.url, title: s.url.replace(/^https?:\/\//, ""), sub: "local server" }));
      tiles.push({ url: "file:/srv/site/index.html", title: "/srv/site/index.html", sub: "on this container's disk" });
      tiles.push({ url: "file:/home/user", title: "/home/user", sub: "home directory" });
      store.bookmarks.slice(0, 8).forEach(b => tiles.push({ url: b.url, title: b.title || b.url, sub: "bookmark" }));
      const seen = new Set();
      return tiles.filter(x => !seen.has(x.url) && (seen.add(x.url), true)).slice(0, 12);
    }
    function letterFor(u){
      const s = String(u || "").replace(/^[a-z]+:\/*/i, "").replace(/^file:/i, "");
      const ch = (s.match(/[a-z0-9]/i) || ["•"])[0];
      return ch.toUpperCase();
    }
    function paintHome(t, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      t.title = "start page";
      t.doc = null; t.frame = null;
      syncTabs(); syncNav();
      const tiles = speedDialTiles();
      const rows = (list, render) => list.length ? list.map(render).join("") : '<div class="empty">nothing here yet</div>';
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        body{margin:0;padding:30px 34px 60px;font:14px/1.6 -apple-system,"Segoe UI",Tahoma,Verdana,sans-serif;background:linear-gradient(170deg,#101425,#0a0c12 70%);color:#dfe3ee;min-height:100vh;box-sizing:border-box}
        .wrap{max-width:860px;margin:0 auto}
        h1{margin:0;font-size:26px;font-weight:700;letter-spacing:-.02em}
        h1 span{color:#7c5cff}
        .sub{color:#8d94ad;margin:2px 0 22px;font-size:12.5px}
        form{display:flex;gap:8px;margin:0 0 26px}
        input{flex:1 1 auto;background:#0d1220;border:1px solid #2a3350;color:#eef2ff;padding:11px 14px;font-size:13.5px;border-radius:10px;outline:none}
        input:focus{border-color:#7c5cff;box-shadow:0 0 0 2px rgba(124,92,255,.25)}
        button{background:linear-gradient(180deg,#7c5cff,#5b3fd6);border:0;border-radius:10px;color:#fff;padding:11px 20px;font-size:13px;cursor:pointer;font-weight:600}
        button:hover{filter:brightness(1.1)}
        h2{font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:#8d94ad;margin:26px 0 10px}
        .dial{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
        .tile{display:flex;gap:10px;align-items:center;padding:12px;border:1px solid #232b3d;background:#131829;border-radius:12px;text-decoration:none;color:#e6ebfb;transition:transform .1s,border-color .1s}
        .tile:hover{border-color:#7c5cff;transform:translateY(-1px)}
        .tile .g{flex:0 0 34px;width:34px;height:34px;border-radius:9px;display:grid;place-items:center;font-weight:800;font-size:15px;color:#fff;background:linear-gradient(140deg,#7c5cff,#22d3ee)}
        .tile b{display:block;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
        .tile i{display:block;font-style:normal;color:#6f7690;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .tile div{min-width:0}
        .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px}
        .card{display:block;padding:9px 11px;border:1px solid #232b3d;background:#131829;border-radius:10px;text-decoration:none;color:#9fd7ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .card:hover{border-color:#7c5cff}
        .card i{display:block;font-style:normal;color:#6f7690;font-size:10.5px;overflow:hidden;text-overflow:ellipsis}
        .empty{color:#5f6683;font-size:11.5px}
        .links{display:flex;gap:14px;margin-top:26px;font-size:11.5px}
        .links a{color:#8d94ad}
      </style></head><body><div class="wrap">
      <h1>${escapeHtml(c.name)} <span>— web</span></h1>
      <p class="sub">type a URL, a path on this machine, or a search · ${store.bookmarks.length} bookmarks · ${store.history.length} in history</p>
      <form action="${HOME}" method="get"><input name="q" placeholder="search the web, or enter localhost:8080, /srv/site/index.html, https://…" autofocus><button type="submit">go</button></form>
      <h2>speed dial</h2>
      <div class="dial">${tiles.map(x => `<a class="tile" href="${escapeHtml(x.url)}"><span class="g">${escapeHtml(letterFor(x.url))}</span><div><b>${escapeHtml(String(x.title).slice(0, 40))}</b><i>${escapeHtml(String(x.sub || x.url).slice(0, 60))}</i></div></a>`).join("")}</div>
      <h2>recent</h2>
      <div class="grid">${rows(store.history.slice(0, 8), (h) => `<a class="card" href="${escapeHtml(h.url)}">${escapeHtml(h.title || h.url)}<i>${escapeHtml(h.url)}</i></a>`)}</div>
      <div class="links"><a href="about:history">history</a><a href="about:downloads">downloads</a><a href="about:settings">browser settings</a></div>
      </div></body></html>`;
      setMeta("start page · " + c.servers.length + " server" + (c.servers.length === 1 ? "" : "s") + " · " + store.bookmarks.length + " bookmarks");
      return paintFrame(t, html, HOME, html, 0, my);
    }

    // ------------------------------------------------- internal managers
    // about:history, about:downloads and about:settings are real managers, not
    // popups: searchable lists with working delete/clear, and settings that
    // actually change the browser (engine, homepage, bookmarks bar, data).
    function managerShell(title, sub, inner){
      return `<!doctype html><html><head><meta charset="utf-8"><style>
        body{margin:0;padding:24px 28px 60px;font:13px/1.6 -apple-system,"Segoe UI",Tahoma,sans-serif;background:#0d1017;color:#dfe3ee}
        .wrap{max-width:760px;margin:0 auto}
        h1{margin:0;font-size:20px} p.sub{color:#8d94ad;margin:2px 0 16px;font-size:12px}
        .row{display:flex;align-items:center;gap:10px;padding:9px 11px;border:1px solid #232b3d;background:#131829;border-radius:10px;margin:0 0 7px;text-decoration:none;color:#dfe3ee}
        .row:hover{border-color:#7c5cff}
        .row b{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:12px}
        .row i{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#6f7690;font-size:10.5px;font-style:normal;max-width:46%}
        .row time{flex:0 0 auto;color:#5f6683;font-size:10px;font-family:ui-monospace,monospace}
        .empty{color:#5f6683;font-size:12px;padding:20px 4px}
        form.tools{display:flex;gap:8px;margin:0 0 16px;flex-wrap:wrap}
        form.tools input{flex:1 1 200px;background:#0a0d16;border:1px solid #232b3d;border-radius:8px;color:#eef2ff;padding:8px 11px;font-size:12.5px;outline:none}
        .btn{background:#1a2135;border:1px solid #2a3350;color:#dfe5f7;border-radius:8px;padding:8px 13px;font-size:12px;cursor:pointer;text-decoration:none;display:inline-block}
        .btn:hover{border-color:#7c5cff;color:#fff}
        .btn.danger{color:#fca5a5;border-color:#4a2020}
        label.set{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid #232b3d;background:#131829;border-radius:10px;margin:0 0 8px;font-size:12.5px}
        label.set small{display:block;color:#6f7690;font-weight:400}
        label.set input[type=text]{flex:1 1 auto;min-width:0;background:#0a0d16;border:1px solid #232b3d;border-radius:7px;color:#eef2ff;padding:7px 10px;font-size:12px;outline:none}
        select{background:#0a0d16;border:1px solid #232b3d;border-radius:7px;color:#eef2ff;padding:7px 10px;font-size:12px}
        input[type=checkbox]{width:15px;height:15px;accent-color:#7c5cff}
      </style></head><body><div class="wrap"><h1>${title}</h1><p class="sub">${sub}</p>${inner}</div></body></html>`;
    }
    function paintHistory(t, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      t.title = "history";
      t.doc = null; t.frame = null;
      syncTabs(); syncNav();
      const rows = store.history.map((h, i) =>
        `<div class="row"><b>${escapeHtml(h.title || h.url)}</b><i>${escapeHtml(h.url)}</i><time>${h.ts ? new Date(h.ts).toLocaleString() : ""}</time></div>`).join("") ||
        '<div class="empty">no history yet — pages you visit land here, searchable and deletable.</div>';
      const html = managerShell("history", store.history.length + " visited · stored on this machine in /var/browser.json",
        `<form class="tools" action="about:history" method="get"><input name="q" placeholder="filter history…"><span class="btn" data-act="clear">clear all</span></form>` + rows);
      setMeta("about:history · " + store.history.length + " entries");
      return paintFrame(t, html, "about:history", html, 0, my);
    }
    function paintDownloads(t, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      t.title = "downloads";
      t.doc = null; t.frame = null;
      syncTabs(); syncNav();
      let files = [];
      try { files = c.fs.exists("/downloads") ? c.fs.list("/downloads").filter(f => f.type === "file").sort((a, b) => (b.mtime || 0) - (a.mtime || 0)) : []; } catch(e){}
      const rows = files.map(f =>
        `<a class="row" href="file:${escapeHtml(f.path)}"><b>${escapeHtml(basenameOf(f.path))}</b><i>${escapeHtml(f.path)}</i><time>${fmtBytes(f.size || 0)}</time></a>`).join("") ||
        '<div class="empty">nothing downloaded yet — binary responses land in /downloads.</div>';
      const html = managerShell("downloads", files.length + " files in /downloads",
        `<div class="tools" style="display:flex;gap:8px;margin-bottom:16px"><span class="btn" data-act="open">open /downloads in files</span><span class="btn danger" data-act="clear">clear all</span></div>` + rows);
      setMeta("about:downloads · " + files.length + " files");
      return paintFrame(t, html, "about:downloads", html, 0, my);
    }
    function paintSettings(t, my){
      if (my == null) my = ++paintSeq;
      if (stale(my)) return;
      t.title = "browser settings";
      t.doc = null; t.frame = null;
      syncTabs(); syncNav();
      const engOpts = ENGINES.map(e => `<option value="${e.id}"${store.engine === e.id ? " selected" : ""}>${e.name}</option>`).join("");
      const html = managerShell("browser settings", "stored on this machine in /var/browser.json",
        `<label class="set"><span style="flex:0 0 130px">search engine<small>the ladder starts here</small></span><select name="engine">${engOpts}</select></label>` +
        `<label class="set"><span style="flex:0 0 130px">homepage<small>home button target</small></span><input type="text" name="homepage" value="${escapeHtml(store.homepage || "")}" placeholder="about:home"></label>` +
        `<label class="set"><input type="checkbox" name="bookbar"${store.showBookBar ? " checked" : ""}><span>show the bookmarks bar<small>quick access under the address bar</small></span></label>` +
        `<div class="tools" style="display:flex;gap:8px;margin:14px 0"><span class="btn" data-act="save">save</span><span class="btn danger" data-act="cleardata">clear history + downloads</span></div>` +
        `<p class="sub">version: container browser 2.0 · engines: ${ENGINES.map(e => e.name).join(", ")}</p>`);
      setMeta("about:settings");
      return paintFrame(t, html, "about:settings", html, 0, my);
    }

    // ------------------------------------------------------------------ menus
    let menuAway = null;
    function closeMenu(){
      menu.hidden = true;
      if (menuAway) { document.removeEventListener("pointerdown", menuAway, true); menuAway = null; }
    }
    function menuAction(label, note, onClick){ return { action: true, label, note, onClick }; }
    function openMenu(items, anchor){
      menu.innerHTML = "";
      if (!items.length) menu.appendChild(mk("div", "dtBrMenuEmpty", "nothing yet"));
      for (const it of items) {
        if (it.sep || it.separator) { menu.appendChild(mk("div", "dtBrMenuSep")); continue; }
        if (it.action) {
          const row = mk("div", "dtBrMenuRow act");
          row.appendChild(mk("span", "dtBrMenuTitle", it.label));
          if (it.note) row.appendChild(mk("span", "dtBrMenuNote", it.note));
          row.title = it.label;
          row.addEventListener("click", () => { closeMenu(); it.onClick(); });
          menu.appendChild(row);
          continue;
        }
        const row = mk("div", "dtBrMenuRow");
        row.appendChild(mk("span", "dtBrMenuTitle", it.title || it.url));
        row.appendChild(mk("span", "dtBrMenuUrl", it.note ? it.note : (it.url || "")));
        if (it.drop) {
          const x = mk("button", "dtBtn sm danger", "forget");
          x.addEventListener("click", (e) => { e.stopPropagation(); it.drop(); menu.innerHTML = ""; openMenu(items.filter(i => i !== it), anchor); });
          row.appendChild(x);
        }
        row.addEventListener("click", () => { closeMenu(); navigate(it.url, { push: true }); });
        menu.appendChild(row);
      }
      menu.hidden = false;
      // Clicking outside dismisses the menu. The anchor button that opened it
      // is exempt — its own click handler toggles the menu back closed.
      if (menuAway) document.removeEventListener("pointerdown", menuAway, true);
      menuAway = (e) => {
        if (menu.hidden) return;
        if (menu.contains(e.target)) return;
        if (anchor && anchor.contains && anchor.contains(e.target)) return;
        closeMenu();
      };
      document.addEventListener("pointerdown", menuAway, true);
    }
    function zoomPct(){ return Math.round(((tab() && tab().zoom) || 1) * 100); }
    function downloads(){
      try { return c.fs.exists("/downloads") ? c.fs.list("/downloads").filter(f => f.type === "file").sort((a, b) => (b.mtime || 0) - (a.mtime || 0)) : []; }
      catch(e){ return []; }
    }
    async function savePageSource(){
      const t = tab(); if (!t) return;
      const html = t.raw || (t.doc && t.doc.documentElement ? t.doc.documentElement.outerHTML : "");
      if (!html) return ctx.toast("there's nothing on this page to save");
      const stem = (basenameOf((t.url.split("?")[0] || "").replace(/^[a-z]+:\/\//i, "")) || "page").replace(/[^\w.-]+/g, "_") || "page";
      const name = /\.[a-z0-9]{2,5}$/i.test(stem) ? stem : stem + ".html";
      try {
        if (!c.fs.exists("/downloads")) await c.fs.mkdir("/downloads");
        await c.fs.write("/downloads/" + name, html);
        ctx.toast("saved /downloads/" + name);
      } catch(e){ ctx.toast("save failed: " + ((e && e.message) || e)); }
    }
    function bookmarksMenu(anchor){
      const t = tab();
      const items = [menuAction("bookmark this page", t && t.title ? t.title.slice(0, 46) : "the start page", () => starBtn.click()), { sep: true }];
      if (!store.bookmarks.length) items.push(menuAction("no bookmarks yet", "press ☆ on a page", () => {}));
      for (const b of store.bookmarks.slice(0, 60)) {
        items.push({
          url: b.url, title: b.title || b.url,
          drop: () => { store.bookmarks = store.bookmarks.filter(x => x.url !== b.url); saveStore(); syncNav(); }
        });
      }
      openMenu(items, anchor || menuBtn);
    }
    function historyMenu(anchor){
      openMenu(store.history.slice(0, 40).map(h => ({
        url: h.url, title: h.title || h.url,
        drop: () => { store.history = store.history.filter(x => x.url !== h.url); saveStore(); }
      })), anchor || histBtn);
    }
    function downloadsMenu(anchor){
      const dls = downloads();
      const items = [];
      if (!dls.length) items.push(menuAction("nothing downloaded yet", "binary responses land in /downloads", () => {}));
      for (const f of dls.slice(0, 40)) {
        items.push({
          url: "file:" + f.path, title: basenameOf(f.path), note: fmtBytes(f.size),
          drop: () => { try { c.fs.rm(f.path); } catch(e){} ctx.toast("deleted " + f.path); }
        });
      }
      items.push({ sep: true });
      items.push(menuAction("open /downloads in Files", dls.length + " file" + (dls.length === 1 ? "" : "s"), () => ctx.open("files", { path: "/downloads" })));
      items.push(menuAction("clear the downloads folder", "", async () => {
        if (!dls.length) return ctx.toast("already empty");
        if (!await ctx.ui.confirm({ title: "delete " + dls.length + " downloads?", body: "everything in /downloads goes.", danger: true })) return;
        for (const f of dls) { try { await c.fs.rm(f.path); } catch(e){} }
        ctx.toast("downloads cleared");
      }));
      openMenu(items, anchor || menuBtn);
    }
    function openPageMenu(){
      if (!menu.hidden) return closeMenu();
      const t = tab();
      const hasFrame = !!(t && t.doc);
      const items = [
        menuAction("find on this page", "ctrl+f", openFind),
        menuAction("zoom in", "ctrl+=", () => setZoom(0.1)),
        menuAction("zoom out", "ctrl+−", () => setZoom(-0.1)),
        menuAction("reset the zoom", zoomPct() + "%", () => setZoom(0)),
        { sep: true },
        menuAction("bookmarks", store.bookmarks.length + " saved", () => bookmarksMenu()),
        menuAction("downloads", downloads().length + " in /downloads", () => downloadsMenu()),
        menuAction("history", store.history.length + " visited", () => historyMenu()),
        menuAction("browser settings", "engine · homepage · data", () => navigate("about:settings", { push: true })),
        { sep: true },
        menuAction("open history manager", "about:history", () => navigate("about:history", { push: true })),
        menuAction("open downloads manager", "about:downloads", () => navigate("about:downloads", { push: true })),
        menuAction("duplicate this tab", "", () => { if (t && t.url) newTab(t.url); }),
        menuAction(t && t.pinned ? "unpin this tab" : "pin this tab", "", () => {
          if (!t) return;
          t.pinned = !t.pinned;
          if (t.pinned && t.url && t.url !== HOME) {
            if (!store.pinned.some(p => p.url === t.url)) store.pinned.unshift({ url: t.url, title: t.title || t.url });
          } else if (t.url) store.pinned = store.pinned.filter(p => p.url !== t.url);
          saveStore(); syncTabs();
          ctx.toast(t.pinned ? "tab pinned" : "tab unpinned");
        }),
        menuAction("restore last closed tab", closedStack.length ? closedStack[closedStack.length - 1].title.slice(0, 40) : "nothing closed yet", () => {
          const last = closedStack.pop();
          if (last) newTab(last.url);
          else ctx.toast("nothing to restore");
        }),
        { sep: true },
        menuAction("page info", "outline · links · images", () => {
          if (t && t.outline) ctx.toast("headings: " + t.outline.headings.length + " · links: " + t.outline.links + " · images: " + t.outline.images + " · forms: " + t.outline.forms);
          else if (t && t.doc) {
            const d = t.doc;
            ctx.toast("links: " + d.links.length + " · images: " + (d.images ? d.images.length : 0));
          } else ctx.toast("no page info for this tab");
        }),
        menuAction("print / save as pdf", "via the system dialog", () => {
          try {
            if (t && t.frame && t.frame.contentWindow) t.frame.contentWindow.print();
            else window.print();
          } catch(e){ ctx.toast("print failed"); }
        }),
        { sep: true },
        menuAction("copy this URL", "", () => {
          if (!t || !t.url || t.url === HOME) return ctx.toast("nothing to copy");
          copyText(/^search:/i.test(t.url) ? t.url.slice(7) : t.url).then(ok => ctx.toast(ok ? "url copied" : "copy failed"));
        }),
        menuAction("copy the page text", "", () => {
          const txt = hasFrame && t.doc.body ? (t.doc.body.innerText || t.doc.body.textContent || "") : (view.textContent || "");
          if (!txt.trim()) return ctx.toast("there's no text on this page");
          copyText(txt.slice(0, 200000)).then(ok => ctx.toast(ok ? "page text copied" : "copy failed"));
        }),
        menuAction("save the page source", "to /downloads", savePageSource),
        menuAction("open the source in the editor", "", async () => {
          if (t && /^file:/i.test(t.url)) {
            const p = t.url.slice(5);
            if (kindOf(p) === "page" || /\.(html?|css|js|json|txt|md)$/i.test(p)) return ctx.open("editor", { path: p, key: p });
          }
          await savePageSource();
          ctx.open("files", { path: "/downloads" });
        })
      ];
      if (t && /^file:/i.test(t.url)) items.push(menuAction("reveal in files", "", () => ctx.open("files", { path: dirnameOf(t.url.slice(5)), key: t.url.slice(5) })));
      openMenu(items, menuBtn);
    }

    // ------------------------------------------------------------------ events
    goBtn.addEventListener("click", () => navigate(urlIn.value, { push: true }));
    urlIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); navigate(urlIn.value, { push: true }); }
      if (e.key === "Escape") { syncNav(); urlIn.blur(); }
    });
    urlIn.addEventListener("focus", () => urlIn.select());
    backBtn.addEventListener("click", goBack);
    fwdBtn.addEventListener("click", goFwd);
    // One button, two jobs: while a page is loading it is the stop button.
    reloadBtn.addEventListener("click", () => { if (loading) return stopPaint(); const t = tab(); if (t) repaint(); });
    homeBtn.addEventListener("click", () => navigate(store.homepage || HOME, { push: true }));
    // Bookmarks-bar + manager pages live inside the frame, so their clicks and
    // forms need the same interception as any page: [data-open] navigates,
    // [data-act] runs a manager action.
    function wireManager(doc, t){
      if (!doc || !doc.addEventListener) return;
      doc.addEventListener("click", (e) => {
        const act = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
        if (!act) return;
        e.preventDefault();
        const k = act.getAttribute("data-act");
        if (k === "clear") {
          if (t.url === "about:history") { store.history = []; saveStore(); repaint(); ctx.toast("history cleared"); }
          else if (t.url === "about:downloads") {
            (async () => {
              try {
                for (const f of downloads()) await c.fs.rm(f.path);
                ctx.toast("downloads cleared"); repaint();
              } catch(err){ ctx.toast("clear failed"); }
            })();
          }
        } else if (k === "open") {
          ctx.open("files", { path: "/downloads" });
        } else if (k === "save") {
          try {
            const eng = doc.querySelector('[name="engine"]');
            const hp = doc.querySelector('[name="homepage"]');
            const bb = doc.querySelector('[name="bookbar"]');
            if (eng) store.engine = eng.value || "";
            if (hp) store.homepage = hp.value.trim();
            if (bb) store.showBookBar = bb.checked;
            saveStore(); syncNav(); repaint();
            ctx.toast("browser settings saved");
          } catch(err){ ctx.toast("save failed"); }
        } else if (k === "cleardata") {
          (async () => {
            store.history = [];
            saveStore();
            try { for (const f of downloads()) await c.fs.rm(f.path); } catch(err){}
            ctx.toast("history + downloads cleared"); repaint();
          })();
        }
      });
      doc.addEventListener("submit", (e) => {
        const form = e.target;
        if (!form || form.tagName !== "FORM") return;
        const q = form.querySelector("input[name=q]");
        if (q && (t.url === "about:history")) {
          e.preventDefault(); e.stopPropagation();
          const needle = q.value.trim().toLowerCase();
          try {
            doc.querySelectorAll(".row").forEach(r => {
              r.style.display = !needle || (r.textContent || "").toLowerCase().includes(needle) ? "" : "none";
            });
          } catch(err){}
        }
      }, true);
    }
    newTabBtn.addEventListener("click", () => newTab(HOME));
    srcBtn.addEventListener("click", () => { const t = tab(); if (!t) return; t.mode = t.mode === "source" ? "page" : "source"; syncTabs(); repaint(); });
    readerBtn.addEventListener("click", () => {
      const t = tab();
      if (!t || !/^https?:/i.test(t.url)) return ctx.toast("reader view works on web pages");
      t.reader = !t.reader; syncNav(); repaint();
    });
    starBtn.addEventListener("click", () => {
      const t = tab(); if (!t || !t.url || t.url === HOME) return;
      if (isBookmarked(t.url)) store.bookmarks = store.bookmarks.filter(b => b.url !== t.url);
      else store.bookmarks.unshift({ url: t.url, title: t.title || t.url, ts: Date.now() });
      saveStore(); syncNav(); renderBookBar();
      ctx.toast(isBookmarked(t.url) ? "bookmarked" : "bookmark removed");
      if (t.url === HOME) paintHome(t);
    });
    histBtn.addEventListener("click", () => { if (!menu.hidden) return closeMenu(); historyMenu(histBtn); });
    shotBtn.addEventListener("click", async () => {
      const t = tab(); if (!t || !t.url || t.url === HOME || /^search:/i.test(t.url)) return;
      ctx.toast("rendering " + t.url + " on the server …");
      const s = await c.shot({ target: t.url, width: 1100 });
      if (s.error) return ctx.toast(s.error);
      ctx.toast("saved " + s.path);
      ctx.open("image", { path: s.path, key: s.path });
    });
    win.el.addEventListener("keydown", (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "l") { e.preventDefault(); urlIn.focus(); urlIn.select(); }
      else if (mod && k === "t") { e.preventDefault(); newTab(HOME); }
      else if (mod && k === "w") { e.preventDefault(); closeTab(active); }
      else if (mod && k === "r") { e.preventDefault(); if (loading) stopPaint(); else repaint(); }
      else if (mod && k === "f") { e.preventDefault(); openFind(); }
      else if (mod && (k === "=" || k === "+")) { e.preventDefault(); setZoom(0.1); }
      else if (mod && k === "-") { e.preventDefault(); setZoom(-0.1); }
      else if (mod && k === "0") { e.preventDefault(); setZoom(0); }
      else if (mod && k === "d") { e.preventDefault(); starBtn.click(); }
      else if (mod && k === "j") { e.preventDefault(); downloadsMenu(); }
      else if (e.key === "Escape") { if (!findBar.hidden) closeFind(); else closeMenu(); }
      else if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goBack(); }
      else if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); goFwd(); }
    });
    // The toolbar wraps instead of overflowing when the window is narrow — the
    // window, not the viewport, decides.
    function fit(){
      const w = win.el.clientWidth || 0;
      if (!w) return;
      win.el.classList.toggle("narrow", w < 470);
      win.el.classList.toggle("tiny", w < 340);
    }
    const unFit = ctx.onResize(fit);
    fit();

    const un = ctx.on((ev) => {
      if (ev.type === "container-request" && c.isLocalUrl(tab() ? tab().url : "")) {
        const hits = c.servers.reduce((a, s) => a + s.hits, 0);
        const base = (meta.textContent || "").replace(/ · \d+ requests$/, "");
        setMeta(base + " · " + hits + " requests", "ok");
      }
    });

    // ------------------------------------------------------------------- boot
    syncTabs();
    const start = ctx.opts.url || ctx.opts.path || "";
    if (start) {
      const t = newTab(HOME);
      t.url = resolve(start);
      t.hist = [t.url]; t.hi = 0;
      syncTabs(); syncNav(); repaint();
    } else newTab(HOME);
    // Pinned tabs come back every launch, like a real browser.
    try {
      (store.pinned || []).slice(0, 10).forEach(p => {
        if (p && p.url && !tabs.some(x => x.url === p.url)) {
          tabs.unshift({ id: Math.random().toString(36).slice(2, 7), url: p.url, title: p.title || p.url, hist: [p.url], hi: 0, scroll: 0, raw: "", mode: "page", base: "", reader: false, zoom: 1, hits: [], hitIdx: -1, pinned: true });
        }
      });
      if (tabs.length > 1) { active = tabs.length - 1; syncTabs(); }
    } catch(e){}
    renderBookBar();
    // A second `open("browser", {url})` while this window is up opens the address
    // in a new tab, like any browser would.
    win.onReuse = (o) => {
      o = o || {};
      const start = o.url || o.path;
      if (start) newTab(resolve(start));
    };
    return () => { clearTimeout(saveTimer); un(); unFit(); };
  }
};

function attr(s){ return String(s == null ? "" : s).replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
function titleOf(html){
  const m = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].trim().slice(0, 120) : "";
}
function bloby(bytes, mime){
  try { return URL.createObjectURL(new Blob([bytes], { type: mime || "application/octet-stream" })); } catch(e){ return ""; }
}
