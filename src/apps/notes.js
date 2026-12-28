// The container's notes app.
//
// Markdown (and plain text) files that live on the container's disk, edited in a
// split view with a live preview, autosaved, searchable by name and by content,
// with markdown shortcuts and a word/reading-time readout. Notes are just files
// in /home/user/notes — the agent, the terminal and the editor all see the same
// bytes, which is the point.
//
//   ctx.open("notes", { path: "/home/user/notes/ideas.md" })

import { createEditor } from "../editor.js";
import { normPath, joinPath, dirnameOf, basenameOf, fmtBytes } from "../vfs.js";

const ROOTS = ["/home/user/notes", "/home/user", "/notes", "/workspace"];
const NOTE_RX = /\.(md|markdown|txt|text|log)$/i;

export const notesApp = {
  mount(win, ctx){
    const { c } = ctx;
    const { mk, btn, lines, icon, iconEl, ago, renderMarkdown, hydrateMarkdown, copyText, downloadText } = ctx.ui;

    let files = [];          // [{ path, name, size, mtime }]
    let current = null;      // path
    let dirty = false;
    let saveTimer = null;
    let mode = "split";      // edit | split | read
    let searchText = false;
    let sortBy = "mtime";    // mtime | name

    // ----------------------------------------------------------------- chrome
    const root = mk("div", "dtNoteApp");
    const list = mk("div", "dtNoteList");
    const top = mk("div", "dtNoteTop");
    const filterIn = mk("input", "dtNoteFilter");
    filterIn.placeholder = "filter notes — or search inside them";
    const contentBtn = btn("name", "dtBtn sm", "search file contents instead of names");
    const sortBtn = btn("recent", "dtBtn sm", "sort by name");
    const newBtn = btn("＋ note", "dtBtn sm", "new note (ctrl+n)");
    const todayBtn = btn("today", "dtBtn sm", "open today's daily note");
    filterIn.value = "";
    top.appendChild(filterIn);
    top.appendChild(contentBtn); top.appendChild(sortBtn);
    top.appendChild(mk("span", "spacer"));
    top.appendChild(newBtn); top.appendChild(todayBtn);

    const side = mk("aside", "dtNoteSide");
    side.appendChild(top); side.appendChild(list);

    const pane = mk("section", "dtNotePane");
    const bar = mk("div", "dtNoteBar");
    const sideBtn = btn("", "dtBtn sm", "show / hide the note list");
    sideBtn.appendChild(iconEl("menu"));
    const titleEl = mk("div", "dtNoteTitle", "no note open");
    const modeBtn = btn("split", "dtBtn sm", "edit / split / read (ctrl+e)");
    const saveBtn = btn("save", "dtBtn sm", "save now (ctrl+s)");
    const openEd = btn("code", "dtBtn sm", "open in the code editor");
    const copyBtn = btn("copy", "dtBtn sm", "copy the whole note");
    const dlBtn = btn("export", "dtBtn sm", "download this note");
    const renBtn = btn("rename", "dtBtn sm", "rename this note");
    const delBtn = btn("delete", "dtBtn sm danger", "delete this note");
    bar.appendChild(sideBtn); bar.appendChild(titleEl); bar.appendChild(mk("span", "spacer"));
    // Each button carries a glyph too, so a cramped window can drop the words
    // and keep the icons (see the .narrow rules).
    [[modeBtn, "◫"], [saveBtn, "⤓"], [openEd, "✎"], [copyBtn, "⧉"], [dlBtn, "⇩"], [renBtn, "⇄"], [delBtn, "✕"]]
      .forEach(([b, ico]) => { b.dataset.ico = ico; bar.appendChild(b); });

    const tools = mk("div", "dtNoteTools");
    const split = mk("div", "dtNoteSplit");
    const editHost = mk("div", "dtNoteEdit");
    const prevHost = mk("div", "dtNotePrev");
    split.appendChild(editHost); split.appendChild(prevHost);
    const stat = mk("div", "dtNoteStat", "");
    pane.appendChild(bar); pane.appendChild(tools); pane.appendChild(split); pane.appendChild(stat);

    root.appendChild(side); root.appendChild(pane);
    win.body.appendChild(root);
    win.el.tabIndex = 0;

    const editor = createEditor({
      value: "",
      language: "markdown",
      onChange: () => { dirty = true; scheduleSave(); renderPreview(); updateStat(); },
      onSave: () => save(),
      onCursor: () => updateStat()
    });
    editHost.appendChild(editor.el);

    // ------------------------------------------------------------------- files
    function scan(){
      const seen = new Set();
      const out = [];
      for (const dir of ROOTS) {
        try {
          if (!c.fs.exists(dir) || !c.fs.isDir(dir)) continue;
          const found = dir === "/home/user" ? c.fs.list(dir).filter(f => f.type === "file") : c.fs.listDeep(dir, { filesOnly: true, maxDepth: 3 });
          for (const f of found) {
            if (f.type !== "file" || !NOTE_RX.test(f.path) || seen.has(f.path)) continue;
            seen.add(f.path);
            out.push({ path: f.path, name: basenameOf(f.path), size: f.size || 0, mtime: f.mtime || 0, dir: dirnameOf(f.path) });
          }
        } catch(e){}
      }
      out.sort((a, b) => sortBy === "name" ? a.name.localeCompare(b.name) : (b.mtime - a.mtime));
      files = out;
    }

    function renderList(){
      list.innerHTML = "";
      const q = filterIn.value.trim();
      let rows = files;
      if (q && searchText) {
        const hits = c.fs.searchText(q, "/", {});
        const byFile = new Map();
        for (const h of hits) {
          if (!NOTE_RX.test(h.path)) continue;
          if (!byFile.has(h.path)) byFile.set(h.path, []);
          byFile.get(h.path).push(h);
        }
        for (const [path, hs] of byFile) {
          const head = mk("div", "dtNoteHitHead", basenameOf(path));
          head.title = path;
          head.addEventListener("click", () => openNote(path));
          list.appendChild(head);
          for (const h of hs.slice(0, 3)) {
            const r = mk("div", "dtNoteHit");
            r.appendChild(mk("span", "dtNoteHitNo", String(h.line)));
            r.appendChild(mk("span", "dtNoteHitText", h.text.trim().slice(0, 120)));
            r.addEventListener("click", () => openNote(path, h.line));
            list.appendChild(r);
          }
        }
        if (!byFile.size) list.appendChild(mk("div", "dtCodeEmpty", "no note contains “" + q + "”"));
        return;
      }
      if (q) rows = files.filter(f => f.name.toLowerCase().includes(q.toLowerCase()) || f.path.toLowerCase().includes(q.toLowerCase()));
      if (!rows.length) {
        list.appendChild(mk("div", "dtCodeEmpty", q ? "no notes match “" + q + "”" : "no notes yet — press ＋ note"));
        return;
      }
      for (const f of rows) {
        const r = mk("div", "dtNoteItem" + (f.path === current ? " on" : ""));
        r.appendChild(mk("span", "dtNoteItemIcon", iconGlobal(f.name)));
        const wrap = mk("div", "dtNoteItemWrap");
        wrap.appendChild(mk("div", "dtNoteItemName", f.name));
        wrap.appendChild(mk("div", "dtNoteItemMeta", f.dir + " · " + fmtBytes(f.size) + " · " + ago(f.mtime) + " ago"));
        r.appendChild(wrap);
        const dots = btn("⋯", "dtNoteItemMenu", "more — rename, duplicate, delete…");
        dots.addEventListener("click", (e) => {
          e.stopPropagation();
          const b = dots.getBoundingClientRect();
          noteMenu(f, b.left - 150, b.bottom + 3);
        });
        r.appendChild(dots);
        r.title = f.path;
        r.addEventListener("click", () => openNote(f.path));
        r.addEventListener("contextmenu", (e) => { e.preventDefault(); noteMenu(f, e.clientX, e.clientY); });
        r.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); noteMenu(f, e.clientX, e.clientY); } });
        list.appendChild(r);
      }
    }
    function iconGlobal(name){ return /\.(txt|text|log)$/i.test(name) ? "≡" : "✐"; }

    function openNote(path, line){
      const p = normPath(path);
      if (!c.fs.exists(p)) { ctx.toast("gone: " + p); scan(); renderList(); return; }
      if (dirty && current && current !== p) save();
      current = p;
      editor.setValue(c.fs.readText(p), true, true);
      editor.setLanguage("markdown");
      dirty = false;
      renderList(); renderPreview(); updateStat();
      titleEl.textContent = basenameOf(p);
      ctx.setTitle("Notes — " + basenameOf(p));
      if (line) editor.scrollToLine(line);
      setMode(mode);
    }

    function setMode(m){
      mode = m;
      modeBtn.textContent = m;
      split.classList.toggle("edit-only", m === "edit");
      split.classList.toggle("read-only", m === "read");
      if (m !== "edit") renderPreview();
      editor.resize();
    }
    modeBtn.addEventListener("click", () => setMode(mode === "split" ? "edit" : mode === "edit" ? "read" : "split"));
    // Narrow windows: the sidebar would eat the note, so fold it away — until
    // the reader says otherwise.
    let sideChoice = null;
    sideBtn.addEventListener("click", () => {
      root.classList.toggle("noside");
      sideChoice = root.classList.contains("noside") ? "hide" : "show";
    });
    function fitSide(){
      const w = root.getBoundingClientRect().width || (win.el.clientWidth || 0);
      if (!w) return;
      root.classList.toggle("narrow", w < 430);
      if (!sideChoice) root.classList.toggle("noside", w < 340);
    }
    ctx.onResize(fitSide);
    fitSide();

    function renderPreview(){
      if (!current) { prevHost.innerHTML = ""; return; }
      const text = editor.getValue();
      prevHost.innerHTML = "";
      const box = mk("div", "dtNoteMd");
      if (/\.(md|markdown)$/i.test(current)) box.innerHTML = renderMarkdown(text);
      else box.appendChild(mk("pre", "dtNotePlain", text));
      prevHost.appendChild(box);
      hydrateMarkdown(box);
    }

    function updateStat(){
      const text = editor.getValue();
      const words = (text.trim().match(/\S+/g) || []).length;
      const mins = words ? Math.max(1, Math.round(words / 200)) : 0;
      const sel = editor.selection();
      stat.textContent = [
        current || "(no note)",
        words + (words === 1 ? " word" : " words"),
        text.length + " chars",
        lines(text).length + " lines",
        mins ? mins + " min read" : "",
        "Ln " + sel.line + ", Col " + sel.col,
        dirty ? "● unsaved — autosaving" : "saved"
      ].filter(Boolean).join("  ·  ");
    }

    function scheduleSave(){
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 900);
    }
    async function save(){
      if (!current || !editor) return;
      const text = editor.getValue();
      try {
        await c.fs.write(current, text);
        dirty = false;
        updateStat();
        scan(); renderList();
      } catch(e){ ctx.toast("save failed: " + ((e && e.message) || e)); }
    }
    saveBtn.addEventListener("click", () => save().then(() => ctx.toast("saved " + basenameOf(current || ""))));

    async function create(text, name){
      const dir = c.fs.isDir("/home/user/notes") ? "/home/user/notes" : "/home/user";
      let p = joinPath(dir, name || "note.md");
      let n = 2;
      while (c.fs.exists(p)) p = joinPath(dir, (name || "note.md").replace(/(\.\w+)?$/, "") + "-" + n++ + ".md");
      try {
        await c.fs.write(p, text == null ? "# " + basenameOf(p).replace(/\.\w+$/, "") + "\n\n" : text);
        scan(); openNote(p);
        ctx.toast("created " + p);
      } catch(e){ ctx.toast("could not create: " + e.message); }
    }
    newBtn.addEventListener("click", async () => {
      const name = await ctx.ui.ask({ title: "new note", value: "note.md", okLabel: "create" });
      if (name == null) return;
      create(null, /\.[a-z]+$/i.test(name) ? name : name + ".md");
    });
    todayBtn.addEventListener("click", () => {
      const d = new Date();
      const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      const p = (c.fs.isDir("/home/user/notes") ? "/home/user/notes/" : "/home/user/") + iso + ".md";
      if (c.fs.exists(p)) return openNote(p);
      create("# " + iso + "\n\n", iso + ".md").then(() => { if (current !== p) openNote(p); });
    });
    openEd.addEventListener("click", () => { if (current) ctx.open("editor", { path: current, key: current }); });
    copyBtn.addEventListener("click", () => copyText(editor.getValue()).then(ok => ctx.toast(ok ? "note copied" : "copy failed")));
    dlBtn.addEventListener("click", () => {
      if (!current) return;
      downloadText(editor.getValue(), basenameOf(current));
      ctx.toast("exported " + basenameOf(current));
    });
    renBtn.addEventListener("click", () => { if (current) rename(current); });
    delBtn.addEventListener("click", () => { if (current) remove(current); });

    async function rename(path){
      const from = normPath(path);
      const to = await ctx.ui.ask({ title: "rename / move", value: from, okLabel: "move" });
      if (!to || normPath(to) === from) return;
      c.fs.mv(from, to).then(() => {
        if (current === from) { current = normPath(to); titleEl.textContent = basenameOf(current); }
        scan(); renderList(); ctx.toast("moved to " + normPath(to));
      }).catch(e => ctx.toast("rename failed: " + e.message));
    }
    async function remove(path){
      const p = normPath(path);
      if (!await ctx.ui.confirm({ title: "delete " + basenameOf(p) + "?", body: p, danger: true })) return;
      c.fs.rm(p).then(() => {
        if (current === p) { current = null; editor.setValue(""); prevHost.innerHTML = ""; titleEl.textContent = "no note open"; }
        scan(); renderList(); updateStat(); ctx.toast("deleted " + p);
      }).catch(e => ctx.toast("delete failed: " + e.message));
    }

    // ------------------------------------------------------------------- menus
    // One ⋯ button per row and the same menu on right-click, the way the file
    // manager does it: the dropdown is appended to <body> and positioned fixed so
    // a window edge never clips it.
    let menuEl = null;
    function closeMenu(){
      if (menuEl) { menuEl.remove(); menuEl = null; }
      document.removeEventListener("mousedown", menuDismiss, true);
      document.removeEventListener("keydown", menuKey, true);
      window.removeEventListener("resize", closeMenu);
    }
    function menuDismiss(e){ if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
    function menuKey(e){ if (e.key === "Escape") { e.preventDefault(); closeMenu(); } }
    function openMenu(items, x, y){
      closeMenu();
      const m = mk("div", "fmgMenu");
      items.forEach((it) => {
        if (it.sep) { m.appendChild(mk("div", "fmgMenuSep")); return; }
        const row = mk("button", "fmgMenuItem" + (it.danger ? " danger" : "") + (it.disabled ? " off" : ""));
        row.appendChild(mk("span", "fmgMenuLabel", it.label));
        if (it.note) row.appendChild(mk("span", "fmgMenuNote", it.note));
        if (!it.disabled) row.addEventListener("click", (e) => { e.stopPropagation(); closeMenu(); it.onClick(); });
        m.appendChild(row);
      });
      document.body.appendChild(m);
      const r = m.getBoundingClientRect();
      m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 6)) + "px";
      m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 6)) + "px";
      menuEl = m;
      setTimeout(() => {
        document.addEventListener("mousedown", menuDismiss, true);
        document.addEventListener("keydown", menuKey, true);
        window.addEventListener("resize", closeMenu);
      }, 0);
    }
    function noteMenu(f, x, y){
      const p = f.path;
      const isMd = /\.(md|markdown)$/i.test(p);
      openMenu([
        { label: "open", note: "enter", disabled: p === current, onClick: () => openNote(p) },
        { label: "open in the code editor", onClick: () => ctx.open("editor", { path: p, key: p }) },
        { label: isMd ? "preview as plain text" : "preview", onClick: () => { openNote(p); setMode("read"); } },
        { sep: true },
        { label: "rename…", note: "f2", onClick: () => rename(p) },
        { label: "duplicate", onClick: () => duplicate(p) },
        { label: "copy path", onClick: () => copyText(p).then((ok) => ctx.toast(ok ? "copied " + p : "copy failed")) },
        { label: "copy the whole note", onClick: async () => { try { const ok = await copyText(c.fs.readText(p)); ctx.toast(ok ? "note copied" : "copy failed"); } catch(e){ ctx.toast("could not read it"); } } },
        { label: "reveal in files", onClick: () => ctx.open("files", { path: dirnameOf(p), key: p }) },
        { label: "export", note: "download", onClick: () => { try { downloadText(c.fs.readText(p), basenameOf(p)); ctx.toast("exported " + basenameOf(p)); } catch(e){ ctx.toast("could not read it"); } } },
        { sep: true },
        { label: "delete…", danger: true, onClick: () => remove(p) }
      ], x, y);
    }
    async function duplicate(path){
      const p = normPath(path);
      const dir = dirnameOf(p), base = basenameOf(p);
      const stem = base.replace(/\.\w+$/, ""), ext = base.slice(stem.length);
      let out = joinPath(dir, stem + " copy" + ext), n = 2;
      while (c.fs.exists(out)) out = joinPath(dir, stem + " copy " + n++ + ext);
      try {
        await c.fs.write(out, c.fs.readText(p));
        scan(); renderList();
        ctx.toast("duplicated to " + out);
      } catch(e){ ctx.toast("could not duplicate: " + ((e && e.message) || e)); }
    }

    filterIn.addEventListener("input", renderList);
    filterIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { const first = list.querySelector(".dtNoteItem") || list.querySelector(".dtNoteHit"); if (first) first.click(); }
      if (e.key === "Escape") { filterIn.value = ""; renderList(); }
    });
    contentBtn.addEventListener("click", () => {
      searchText = !searchText;
      contentBtn.textContent = searchText ? "text" : "name";
      contentBtn.classList.toggle("on", searchText);
      renderList();
    });
    sortBtn.addEventListener("click", () => {
      sortBy = sortBy === "mtime" ? "name" : "mtime";
      sortBtn.textContent = sortBy === "mtime" ? "recent" : "a-z";
      scan(); renderList();
    });

    // ------------------------------------------------------ markdown shortcuts
    // Toggles: pressing B on text that is already bold removes the markers
    // instead of stacking another pair (****bold**** is not bold).
    function wrapSel(before, after){
      after = (after == null ? before : after);
      const sel = editor.selection();
      const v = editor.getValue();
      const start = sel.start, end = sel.end;
      let inner = v.slice(start, end);
      let next, selStart;
      if (inner.length >= before.length + after.length && inner.startsWith(before) && inner.endsWith(after)) {
        inner = inner.slice(before.length, inner.length - after.length);
        next = v.slice(0, start) + inner + v.slice(end);
        selStart = start;
      } else if (v.slice(start - before.length, start) === before && v.slice(end, end + after.length) === after) {
        next = v.slice(0, start - before.length) + inner + v.slice(end + after.length);
        selStart = start - before.length;
      } else {
        next = v.slice(0, start) + before + inner + after + v.slice(end);
        selStart = start + before.length;
      }
      editor.setValue(next);
      editor.setSelection(selStart, selStart + inner.length);
      dirty = true; scheduleSave(); renderPreview(); updateStat();
    }
    function prefixLines(prefix){
      const sel = editor.selection();
      const v = editor.getValue();
      const from = v.lastIndexOf("\n", sel.start - 1) + 1;
      let to = v.indexOf("\n", sel.end);
      if (to === -1) to = v.length;
      const block = v.slice(from, to).split("\n");
      const all = block.every(l => l.startsWith(prefix) || !l.trim());
      const out = block.map(l => !l.trim() ? l : all ? l.slice(prefix.length) : prefix + l).join("\n");
      editor.setValue(v.slice(0, from) + out + v.slice(to));
      editor.setSelection(from, from + out.length);
      dirty = true; scheduleSave(); renderPreview(); updateStat();
    }
    function insertAt(text, back){
      const v = editor.getValue();
      const p = editor.selection().end;
      editor.setValue(v.slice(0, p) + text + v.slice(p));
      editor.setSelection(p + (back == null ? text.length : back), p + (back == null ? text.length : back));
      dirty = true; scheduleSave(); renderPreview(); updateStat();
      editor.focus();
    }
    const TOOLS = [
      ["B", "bold (**text**)", () => wrapSel("**", "**")],
      ["I", "italic (*text*)", () => wrapSel("*", "*")],
      ["⌫", "strikethrough (~~text~~)", () => wrapSel("~~", "~~")],
      ["H", "heading", () => prefixLines("## ")],
      ["•", "bullet list", () => prefixLines("- ")],
      ["1.", "numbered list", () => prefixLines("1. ")],
      ["☐", "task list", () => prefixLines("- [ ] ")],
      ["❝", "quote", () => prefixLines("> ")],
      ["`", "inline code", () => wrapSel("`", "`")],
      ["{}", "code block", () => insertAt("\n```\n\n```\n", 4)],
      ["🔗", "link ([text](url))", () => wrapSel("[", "](https://)")],
      ["―", "horizontal rule", () => insertAt("\n\n---\n\n")],
      ["▦", "table", () => insertAt("\n\n| column | column |\n| --- | --- |\n| value | value |\n\n")],
      ["⊞", "details block", () => insertAt("<details>\n<summary>more</summary>\n\ntext\n\n</details>\n")]
    ];
    for (const [label, title, fn] of TOOLS) {
      const b = btn(label, "dtBtn sm", title);
      b.addEventListener("click", fn);
      tools.appendChild(b);
    }

    // ---------------------------------------------------------------- shortcuts
    win.el.addEventListener("keydown", (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) {
        if (e.key === "F2" && current) { e.preventDefault(); rename(current); }
        else if (e.key === "Escape") closeMenu();
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "d" && current) { e.preventDefault(); duplicate(current); return; }
      if (k === "s") { e.preventDefault(); save(); }
      else if (k === "n") { e.preventDefault(); newBtn.click(); }
      else if (k === "e") { e.preventDefault(); modeBtn.click(); }
      else if (k === "o") { e.preventDefault(); filterIn.focus(); }
      else if (k === "b") { e.preventDefault(); wrapSel("**", "**"); }
      else if (k === "i") { e.preventDefault(); wrapSel("*", "*"); }
      else if (k === "k") { e.preventDefault(); wrapSel("[", "](https://)"); }
    }, true);

    // ------------------------------------------------------------------- events
    let refreshTimer = null;
    const un = ctx.on((ev) => {
      try {
        if (ev.type !== "container-touch") return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          scan(); renderList();
          if (current && !dirty) {
            try {
              const disk = c.fs.readText(current);
              if (disk !== editor.getValue()) { editor.setValue(disk, true, true); renderPreview(); updateStat(); }
            } catch(e){}
          }
        }, 500);
      } catch(e){ console.warn("[notes] event failed", e); }
    });

    // --------------------------------------------------------------------- boot
    scan();
    const start = ctx.opts.path || ctx.opts.key || null;
    if (start && c.fs.exists(start)) openNote(start, ctx.opts.line);
    else if (files.length) openNote(files[0].path);
    else { renderList(); updateStat(); }
    setMode(mode);
    win.onReuse = (o) => {
      o = o || {};
      const p = o.path || o.key;
      if (p && c.fs.exists(p)) openNote(p, o.line);
    };
    return () => { clearTimeout(saveTimer); clearTimeout(refreshTimer); un(); closeMenu(); editor.destroy(); };
  }
};
