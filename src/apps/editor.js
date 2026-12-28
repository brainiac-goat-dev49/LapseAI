// The container's code editor.
//
// A real one: a lazily-expanded file tree over the container's own filesystem,
// tabs, syntax highlighting, find & replace, go-to-line, a fuzzy file palette,
// and a run/console panel wired to actual container jobs (node for .js, sh for
// .sh, the browser for .html, the preview for .md, a parse check for .json).
// (There is no python in a LapseOS container yet, so a .py file opens as text
// and `run` says so instead of pretending.)
//
//   ctx.open("editor", { path: "/home/user/hello.js", line: 12 })

import { createEditor, langFromPath } from "../editor.js";
import { normPath, joinPath, dirnameOf, basenameOf, fmtBytes } from "../vfs.js";

const SIDEBAR_DEFAULT = ["/", "/home", "/home/user", "/srv", "/etc", "/var", "/workspace", "/tmp", "/notes"];

export const editorApp = {
  mount(win, ctx){
    const { c } = ctx;
    const { mk, btn, kindOf, lines, icon, iconEl, kindIcon, ago, copyText, downloadText, guessMime } = ctx.ui;

    // ------------------------------------------------------------------ state
    const docs = [];               // open files: { path, editor, dirty, savedAt }
    const expanded = new Set(SIDEBAR_DEFAULT);
    let active = -1;
    let sidebarOn = true, consoleOn = false, sideChoice = false;
    let findOn = false, findCount = 0;
    const fileJobs = new Set();    // job ids started from this editor

    // ----------------------------------------------------------------- chrome
    const root = mk("div", "dtCode");
    const bar = mk("div", "dtCodeBar");
    const sideToggle = btn("", "dtBtn sm", "toggle the file tree (ctrl+b)");
    sideToggle.appendChild(iconEl("files"));
    const filterIn = mk("input", "dtCodeFilter");
    filterIn.placeholder = "filter files — or search their contents";
    const searchMode = btn("name", "dtBtn sm", "switch between filtering names and searching contents");
    const body = mk("div", "dtCodeBody");
    const side = mk("aside", "dtCodeSide");
    const treeBox = mk("div", "dtCodeTree");
    const pane = mk("section", "dtCodePane");
    const tabBar = mk("div", "dtCodeTabs");
    const edHost = mk("div", "dtCodeHost");
    const findBar = mk("div", "dtCodeFind");
    const con = mk("div", "dtCodeCon");
    const conHead = mk("div", "dtCodeConHead");
    const conOut = mk("div", "dtCodeOut");
    const status = mk("div", "dtCodeStatus");

    root.appendChild(bar); root.appendChild(body);
    side.appendChild(filterIn);
    const sideActions = mk("div", "dtCodeSideActions");
    side.appendChild(treeBox); side.appendChild(sideActions);
    body.appendChild(side); body.appendChild(pane);
    pane.appendChild(tabBar); pane.appendChild(edHost); pane.appendChild(findBar); pane.appendChild(con);
    con.appendChild(conHead); con.appendChild(conOut);
    win.body.appendChild(root); win.body.appendChild(status);
    findBar.hidden = true; con.hidden = true;
    win.el.tabIndex = 0;

    bar.appendChild(sideToggle);
    bar.appendChild(mk("span", "dtCodeBrand", "editor"));
    const barActions = [
      ["save", "save (ctrl+s)", () => saveCur(), "save"],
      ["undo", "undo (ctrl+z)", () => undoCur(), "undo"],
      ["redo", "redo (ctrl+shift+z)", () => redoCur(), "redo"],
      ["play", "run (ctrl+enter)", () => runCur()],
      ["stop", "stop the running job", () => stopRun()],
      ["eye", "open this file in the preview / browser", () => previewCur()],
      ["search", "find & replace (ctrl+f)", () => toggleFind(true)],
      ["terminal", "show the run console (ctrl+`)", () => toggleConsole()],
      ["folder", "fuzzy file palette (ctrl+p)", () => palette()],
      ["json", "format (pretty-print JSON)", () => formatCur()],
      ["saveAll", "save every file with unsaved changes", () => saveAll(), "saveAll"]
    ];
    const barBtns = {};
    for (const [ic, title, fn, key] of barActions) {
      const b = btn("", "dtBtn sm", title);
      b.appendChild(iconEl(ic));
      b.addEventListener("click", fn);
      if (key) barBtns[key] = b;
      bar.appendChild(b);
    }
    bar.appendChild(mk("span", "spacer"));

    // A modal inside the app: used for new-file prompts, go-to-line, the palette.
    const dlg = mk("div", "dtCodeDlg");
    dlg.hidden = true;
    root.appendChild(dlg);

    // -------------------------------------------------------------------- docs
    function cur(){ return docs[active] || null; }
    // Comparing against the last-saved text is what makes the tab's dot clear
    // itself when you type a change and then type it back. It costs one string
    // compare per keystroke, which is nothing next to the re-highlight.
    function markDirty(d){
      d.dirty = d.editor.getValue() !== d.savedValue;
      renderTabs(); updateStatus(); updateHistoryButtons(); treeFlash(d.path);
      if (d === cur()) ctx.setTitle("Editor — " + basenameOf(d.path) + (d.dirty ? " ●" : ""));
    }

    function openPath(path, opts){
      opts = opts || {};
      const p = normPath(path);
      const st = c.fs.stat(p);
      if (!st || st.type !== "file") { ctx.toast("no such file: " + p); return null; }
      const at = docs.findIndex(d => d.path === p);
      if (at !== -1) {
        active = at;
        renderTabs(); paint();
        if (opts.line) cur().editor.scrollToLine(opts.line);
        return docs[at];
      }
      let doc = null;
      const editor = createEditor({
        value: c.fs.readText(p),
        language: langFromPath(p),
        rich: true,
        onChange: () => { if (doc) markDirty(doc); },
        onSave: () => saveCur(),
        onRun: () => runCur(),
        onCursor: () => updateStatus(),
        onHistory: () => updateHistoryButtons()
      });
      doc = { path: p, editor, dirty: false, savedAt: c.fs.stat(p).mtime || Date.now(), savedValue: editor.getValue() };
      docs.push(doc);
      edHost.appendChild(editor.el);
      active = docs.length - 1;
      renderTabs(); paint();
      if (opts.line) editor.scrollToLine(opts.line);
      updateHistoryButtons();
      return doc;
    }
    // Closing a tab that has unsaved changes asks first — the container's disk is
    // the only copy of the file, and losing an edit to a stray click is rude.
    async function closeDoc(i){
      const d = docs[i];
      if (!d) return;
      if (!await confirmDiscard(d)) return;
      d.editor.destroy();
      docs.splice(i, 1);
      if (!docs.length) { active = -1; paint(); renderTabs(); return; }
      active = Math.min(active >= i ? active - 1 : active, docs.length - 1);
      if (active < 0) active = 0;
      renderTabs(); paint();
    }
    async function confirmDiscard(d){
      if (!d || !d.dirty) return true;
      const keep = await ctx.ui.confirm({
        title: "“" + basenameOf(d.path) + "” has unsaved changes",
        body: d.path,
        okLabel: "discard",
        cancelLabel: "keep editing",
        danger: true
      });
      return !!keep;
    }
    function dirtyDocs(){ return docs.filter(d => d.dirty); }
    async function saveAll(){
      const list = dirtyDocs();
      if (!list.length) { ctx.toast("nothing to save"); return; }
      let n = 0;
      for (const d of list) { if (await saveCur(d)) n++; }
      ctx.toast("saved " + n + (n === 1 ? " file" : " files"));
    }
    function undoCur(){ stepHistory("undo"); }
    function redoCur(){ stepHistory("redo"); }
    // After an undo/redo we can tell exactly whether the buffer matches the copy
    // on disk, so the tab's dirty dot clears itself when you undo back to saved.
    function stepHistory(which){
      const d = cur();
      if (!d) return;
      d.editor[which]();
      d.dirty = d.editor.getValue() !== d.savedValue;
      renderTabs(); updateStatus(); updateHistoryButtons(); runFindIfOpen();
      ctx.setTitle("Editor — " + basenameOf(d.path) + (d.dirty ? " ●" : ""));
    }
    function runFindIfOpen(){ if (findOn) runFind(); }
    function updateHistoryButtons(){
      const d = cur();
      const info = d ? d.editor.historyInfo() : { canUndo: false, canRedo: false };
      if (barBtns.undo) { barBtns.undo.disabled = !info.canUndo; barBtns.undo.title = "undo (ctrl+z)" + (info.canUndo ? "" : " — nothing to undo"); }
      if (barBtns.redo) { barBtns.redo.disabled = !info.canRedo; barBtns.redo.title = "redo (ctrl+shift+z)" + (info.canRedo ? "" : " — nothing to redo"); }
      if (barBtns.saveAll) { barBtns.saveAll.disabled = !dirtyDocs().length; }
      if (barBtns.save) { barBtns.save.disabled = !d || !d.dirty; }
    }

    function renderTabs(){
      tabBar.innerHTML = "";
      if (!docs.length) {
        tabBar.appendChild(mk("span", "dtCodeNoTabs", "no open files — click one in the tree on the left"));
        return;
      }
      docs.forEach((d, i) => {
        const t = mk("div", "dtCodeTab" + (i === active ? " on" : "") + (d.dirty ? " dirty" : ""));
        t.appendChild(iconEl(kindIcon(kindOf(d.path)), "dtCodeTabIcon"));
        t.appendChild(mk("span", "dtCodeTabName", basenameOf(d.path)));
        t.title = d.path + (d.dirty ? " · unsaved" : "");
        const x = mk("button", "dtCodeTabX", d.dirty ? "●" : "✕");
        x.title = d.dirty ? "unsaved changes" : "close";
        x.addEventListener("click", (e) => { e.stopPropagation(); closeDoc(i); });
        t.appendChild(x);
        t.addEventListener("click", () => { if (i === active) return; active = i; renderTabs(); paint(); });
        t.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); closeDoc(i); } });
        tabBar.appendChild(t);
      });
    }

    function paint(){
      docs.forEach((d, i) => {
        const on = i === active;
        d.editor.el.hidden = !on;
        if (on) { d.editor.update(); if (findOn) runFind(); }
      });
      updateStatus();
      updateHistoryButtons();
      ctx.setTitle(cur() ? "Editor — " + basenameOf(cur().path) + (cur().dirty ? " ●" : "") : "Editor");
    }

    function updateStatus(){
      const d = cur();
      if (!d) { status.textContent = c.name + " · no file open"; return; }
      const sel = d.editor.selection();
      const v = d.editor.getValue();
      const bits = [
        d.path,
        "Ln " + sel.line + ", Col " + sel.col,
        (sel.end - sel.start) ? "sel " + (sel.end - sel.start) : "",
        d.editor.getLanguage(),
        lines(v).length + " lines",
        fmtBytes(v.length),
        d.dirty ? "● unsaved" : "saved " + ago(d.savedAt) + " ago"
      ].filter(Boolean);
      status.textContent = bits.join("  ·  ");
      status.className = "dtCodeStatus" + (d.dirty ? " dirty" : "");
    }

    async function saveCur(doc){
      const d = doc || cur();
      if (!d) return false;
      try {
        await c.fs.write(d.path, d.editor.getValue());
        d.dirty = false;
        d.savedValue = d.editor.getValue();
        d.savedAt = Date.now();
        renderTabs(); updateStatus(); updateHistoryButtons(); treeFlash(d.path);
        if (d === cur()) ctx.setTitle("Editor — " + basenameOf(d.path));
        ctx.toast("saved " + basenameOf(d.path));
        return true;
      } catch(e){ ctx.toast("save failed: " + ((e && e.message) || e)); return false; }
    }

    // ------------------------------------------------------------------- tree
    let treeDirty = false;
    function renderTree(){
      treeBox.innerHTML = "";
      const q = filterIn.value.trim();
      if (q && searchMode.dataset.mode === "text") return renderHits(q);
      const walk = (dir, depth) => {
        let kids;
        try { kids = c.fs.list(dir); } catch(e){ return; }
        for (const it of kids) {
          if (it.name === "." || it.name === "..") continue;
          const isDir = it.type === "dir";
          const hit = !q || it.name.toLowerCase().includes(q.toLowerCase());
          if (!hit && isDir) {
            renderDir(it, depth, true);
            continue;
          }
          if (!hit) continue;
          if (isDir) renderDir(it, depth, false);
          else treeBox.appendChild(fileRow(it, depth));
        }
      };
      const renderDir = (it, depth, ghost) => {
        const open = expanded.has(it.path);
        const row = mk("div", "dtCodeRow dir" + (ghost ? " ghost" : ""));
        row.style.paddingLeft = (4 + depth * 11) + "px";
        row.appendChild(iconEl(open ? "chevronDown" : "chevron", "dtCodeChev"));
        row.appendChild(iconEl("folder", "dtCodeRowIcon"));
        row.appendChild(mk("span", "dtCodeRowName", it.name));
        row.appendChild(rowDots(it.path, true));
        row.addEventListener("click", () => {
          if (expanded.has(it.path)) expanded.delete(it.path); else expanded.add(it.path);
          renderTree();
        });
        row.addEventListener("contextmenu", (ev) => { ev.preventDefault(); showRowMenu(it.path, true, ev); });
        treeBox.appendChild(row);
        if (open || q) walk(it.path, depth + 1);
      };
      walk("/", 0);
      if (!treeBox.childNodes.length) treeBox.appendChild(mk("div", "dtCodeEmpty", "nothing here"));
    }
    function fileRow(it, depth){
      const open = docs.some(d => d.path === it.path);
      const row = mk("div", "dtCodeRow" + (open && docs[active] && docs[active].path === it.path ? " on" : ""));
      row.style.paddingLeft = (4 + depth * 11) + "px";
      row.appendChild(iconEl(kindIcon(kindOf(it.path)), "dtCodeRowIcon"));
      row.appendChild(mk("span", "dtCodeRowName", it.name));
      const b = mk("span", "dtCodeRowSize", fmtBytes(it.size));
      row.appendChild(b);
      row.appendChild(rowDots(it.path, false));
      row.title = it.path;
      row.addEventListener("click", () => openPath(it.path));
      row.addEventListener("contextmenu", (ev) => { ev.preventDefault(); showRowMenu(it.path, false, ev); });
      return row;
    }
    // Every row gets its own ⋯ — the editor's tree has its own menu, whose
    // items are the things you do to a file *while editing it* (open, run,
    // preview, rename, copy path, reveal in Files), not the file manager's.
    function rowDots(path, isDir){
      const d = mk("button", "dtCodeDots", "");
      d.appendChild(iconEl("dots"));
      d.title = isDir ? "folder options" : "file options";
      d.tabIndex = -1;
      d.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const r = d.getBoundingClientRect();
        openRowMenu(rowItems(path, isDir), r.right - 178, r.bottom + 2);
      });
      return d;
    }
    // ------------------------------------------------------------- row menu
    let rowMenuEl = null;
    function closeRowMenu(){
      if (rowMenuEl) { rowMenuEl.remove(); rowMenuEl = null; }
      document.removeEventListener("mousedown", rowMenuDismiss, true);
      document.removeEventListener("keydown", rowMenuKey, true);
      window.removeEventListener("resize", closeRowMenu);
    }
    function rowMenuDismiss(e){ if (rowMenuEl && !rowMenuEl.contains(e.target)) closeRowMenu(); }
    function rowMenuKey(e){ if (e.key === "Escape") { e.preventDefault(); closeRowMenu(); } }
    function openRowMenu(items, x, y){
      closeRowMenu();
      const m = mk("div", "dtCodeMenu");
      items.forEach(it => {
        if (it.sep) { m.appendChild(mk("div", "dtCodeMenuSep")); return; }
        const row = mk("button", "dtCodeMenuItem" + (it.danger ? " danger" : "") + (it.disabled ? " off" : ""));
        row.appendChild(iconEl(it.icon || "file"));
        row.appendChild(mk("span", "dtCodeMenuLabel", it.label));
        if (it.note) row.appendChild(mk("span", "dtCodeMenuNote", it.note));
        if (!it.disabled) row.addEventListener("click", (e) => { e.stopPropagation(); closeRowMenu(); it.onClick(); });
        m.appendChild(row);
      });
      root.appendChild(m);
      const rr = root.getBoundingClientRect();
      const mr = m.getBoundingClientRect();
      m.style.left = Math.max(4, Math.min(x - rr.left, rr.width - mr.width - 6)) + "px";
      m.style.top = Math.max(4, Math.min(y - rr.top, rr.height - mr.height - 6)) + "px";
      rowMenuEl = m;
      setTimeout(() => {
        document.addEventListener("mousedown", rowMenuDismiss, true);
        document.addEventListener("keydown", rowMenuKey, true);
        window.addEventListener("resize", closeRowMenu);
      }, 0);
    }
    function rowItems(path, isDir){
      const p = normPath(path);
      const st = c.fs.stat(p) || {};
      const kind = kindOf(p);
      const out = [];
      if (isDir) {
        out.push({ icon: "files", label: "open in Files", onClick: () => ctx.open("files", { dir: p }) });
        out.push({ icon: "plus", label: "new file here", onClick: () => newFileIn(p) });
        out.push({ icon: "folder", label: "new folder here", onClick: () => newDirIn(p) });
      } else {
        out.push({ icon: "editor", label: "open in editor", onClick: () => openPath(p) });
        if (kind === "page") out.push({ icon: "browser", label: "open in browser", onClick: () => ctx.open("browser", { path: p }) });
        else if (kind === "image") out.push({ icon: "image", label: "open image", onClick: () => ctx.open("image", { path: p }) });
        else out.push({ icon: "eye", label: "preview this file", onClick: () => ctx.open("preview", { path: p }) });
        if (kind === "node" || kind === "shell") out.push({ icon: "play", label: "run it in a job", onClick: () => runPathInJob(p) });
      }
      out.push({ sep: true });
      out.push({ icon: "rename", label: "rename / move", onClick: () => renamePath(p) });
      out.push({ icon: "duplicate", label: "duplicate", onClick: () => duplicatePath(p) });
      out.push({ icon: "copy", label: "copy path", note: p, onClick: () => { copyText(p); ctx.toast("copied " + p); } });
      if (!isDir) out.push({ icon: "download", label: "download", onClick: () => downloadPath(p) });
      out.push({ icon: "files", label: "reveal in Files", onClick: () => ctx.open("files", { dir: dirnameOf(p), path: p }) });
      out.push({ icon: "info", label: "properties", onClick: () => showProperties(p) });
      out.push({ sep: true });
      out.push({ icon: "trash", label: "delete", danger: true, onClick: () => deletePath(p) });
      return out;
    }
    function showProperties(p){
      const st = c.fs.stat(p) || {};
      const lines2 = [p, st.type === "dir" ? "folder" : "file"];
      if (st.type === "file") lines2.push("size: " + fmtBytes(st.size) + "  ·  " + (st.mime || guessMime(p)));
      if (st.mtime) lines2.push("modified: " + new Date(st.mtime).toLocaleString());
      if (st.type === "dir") {
        try { lines2.push("entries: " + c.fs.list(p).length); } catch(e){}
      }
      ctx.ui.info({ title: basenameOf(p), body: lines2.join("\n") });
    }
    function openExternally(p){ const k = kindOf(p); ctx.open(k === "page" ? "browser" : k === "image" ? "image" : "preview", { path: p }); }

    function renderHits(q){
      const hits = c.fs.searchText(q, "/", {});
      if (!hits.length) { treeBox.appendChild(mk("div", "dtCodeEmpty", "no text matches for “" + q + "”")); return; }
      let last = "";
      for (const h of hits) {
        if (h.path !== last) {
          last = h.path;
          const head = mk("div", "dtCodeHitPath", h.path.replace(/^\//, ""));
          head.addEventListener("click", () => openPath(h.path));
          treeBox.appendChild(head);
        }
        const row = mk("div", "dtCodeHit");
        row.appendChild(mk("span", "dtCodeHitNo", String(h.line)));
        row.appendChild(mk("span", "dtCodeHitText", h.text.trim()));
        row.addEventListener("click", () => openPath(h.path, { line: h.line }));
        treeBox.appendChild(row);
      }
    }
    function treeFlash(path){
      const rows = [...treeBox.querySelectorAll(".dtCodeRow")];
      const hit = rows.find(r => r.title === path);
      if (!hit) return;
      hit.classList.add("flash");
      setTimeout(() => hit.classList.remove("flash"), 700);
    }

    // ------------------------------------------------------- sidebar controls
    filterIn.addEventListener("input", () => renderTree());
    filterIn.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { filterIn.value = ""; renderTree(); }
      if (e.key === "Enter") {
        const first = treeBox.querySelector(".dtCodeRow:not(.dir)");
        if (first) { first.click(); e.preventDefault(); }
      }
    });
    searchMode.addEventListener("click", () => {
      const m = searchMode.dataset.mode === "text" ? "name" : "text";
      searchMode.dataset.mode = m;
      searchMode.textContent = m;
      searchMode.classList.toggle("on", m === "text");
      renderTree();
    });
    searchMode.dataset.mode = "name";

    function sideBtn(label, title, fn, cls){
      const b = btn("", "dtBtn sm" + (cls ? " " + cls : ""), title);
      b.appendChild(iconEl(label));
      b.addEventListener("click", fn);
      sideActions.appendChild(b);
      return b;
    }
    // --- the path-level operations, shared by the sidebar buttons and by each
    // row's own ⋯ menu, so the two can never drift apart ---------------------
    function currentDir(){
      return (cur() && cur().path) ? dirnameOf(cur().path) : (c.fs.isDir("/home/user") ? "/home/user" : "/");
    }
    function newFileIn(dir){
      promptBox("new file", joinPath(dir || currentDir(), "untitled.js"), "path inside the container").then(async (v) => {
        if (v == null) return;
        const p = normPath(v);
        if (c.fs.exists(p)) { ctx.toast("already exists: " + p); return openPath(p); }
        try { await c.fs.write(p, ""); expanded.add(dirnameOf(p)); renderTree(); openPath(p); }
        catch(e){ ctx.toast("could not create: " + e.message); }
      });
    }
    function newDirIn(dir){
      promptBox("new folder", joinPath(dir || currentDir(), "new-folder"), "path inside the container").then(async (v) => {
        if (v == null) return;
        const p = normPath(v);
        try { await c.fs.mkdir(p); expanded.add(dir || dirnameOf(p)); renderTree(); ctx.toast("created " + p); }
        catch(e){ ctx.toast("could not create: " + e.message); }
      });
    }
    function renamePath(p){
      promptBox("rename / move", p, "new path").then(async (v) => {
        if (v == null) return;
        const to = normPath(v);
        if (to === p) return;
        try {
          await c.fs.mv(p, to);
          const d = docs.find(x => x.path === p);
          if (d) { d.path = to; d.editor.setLanguage(langFromPath(to)); d.dirty = false; renderTabs(); }
          docs.forEach(x => { if (x.path === p) x.path = to; });
          renderTree(); updateStatus();
          ctx.toast("moved to " + to);
        } catch(e){ ctx.toast("rename failed: " + e.message); }
      });
    }
    async function deletePath(p){
      const st = c.fs.stat(p) || {};
      if (!await ctx.ui.confirm({ title: "delete " + p + "?", body: (st.type === "dir" ? "Everything inside this folder" : "This file") + " goes from the container's disk. Nothing here can be undone.", danger: true })) return;
      try {
        await c.fs.rm(p, { recursive: true });
        const at = docs.findIndex(d => d.path === p || d.path.startsWith(p.replace(/\/$/, "") + "/"));
        if (at !== -1) { docs.splice(at, 1); active = Math.min(active, docs.length - 1); renderTabs(); paint(); }
        renderTree();
        ctx.toast("deleted " + p);
      } catch(e){ ctx.toast("delete failed: " + e.message); }
    }
    function duplicatePath(p){
      const m = p.match(/^(.*?)(\.[^./]+)?$/);
      let to = m[1] + "-copy" + (m[2] || "");
      let n = 1;
      while (c.fs.exists(to)) { n++; to = m[1] + "-copy" + n + (m[2] || ""); }
      c.fs.cp(p, to).then(() => { renderTree(); if (!c.fs.isDir(to)) openPath(to); ctx.toast("copied to " + to); })
        .catch(e => ctx.toast("copy failed: " + e.message));
    }
    function downloadPath(p){
      if (c.fs.isDir(p)) { ctx.toast("folders are downloaded from the Files app (⋯ → download)"); return; }
      try { downloadText(c.fs.readText(p), basenameOf(p), guessMime(p)); }
      catch(e){ try { downloadText(c.fs.readBytes(p), basenameOf(p), guessMime(p)); } catch(e2){ ctx.toast("download failed"); } }
    }
    function runPathInJob(p){
      const k = kindOf(p);
      const doc = docs.find(d => d.path === p);
      const run = () => {
        if (k === "node") runSpec("node", { title: basenameOf(p), code: c.fs.readText(p), cwd: dirnameOf(p) }, "node " + basenameOf(p));
        else if (k === "shell") runSpec("shell", { title: basenameOf(p), cmd: "sh " + p }, "sh " + basenameOf(p));
        else if (k === "page") ctx.open("browser", { url: "file:" + p, key: p });
        else ctx.toast("nothing to run for " + basenameOf(p));
      };
      if (doc && doc.dirty) saveCur(doc).then(run); else run();
    }
    function newFile(){ newFileIn(currentDir()); }
    function newDir(){ newDirIn(cur() ? dirnameOf(cur().path) : "/home/user"); }
    function renameCur(){ if (cur()) renamePath(cur().path); }
    function duplicateCur(){ if (cur()) duplicatePath(cur().path); }
    function deleteCur(){ if (cur()) deletePath(cur().path); }
    sideBtn("plus", "new file", newFile);
    sideBtn("folder", "new folder", newDir);
    sideBtn("rename", "rename / move the current file", renameCur);
    sideBtn("duplicate", "duplicate the current file", duplicateCur);
    sideBtn("trash", "delete the current file", deleteCur, "danger");
    sideBtn("refresh", "refresh the tree from the container's disk", () => { renderTree(); ctx.toast("tree refreshed"); });

    // ------------------------------------------------------------- find & replace
    const findIn = mk("input", "dtCodeFindIn");
    const replIn = mk("input", "dtCodeFindIn");
    const findMsg = mk("span", "dtCodeFindMsg", "");
    findIn.placeholder = "find";
    replIn.placeholder = "replace with";
    const findPrev = btn("", "dtBtn sm", "previous match");
    findPrev.appendChild(iconEl("chevronUp"));
    const findNext = btn("", "dtBtn sm", "next match");
    findNext.appendChild(iconEl("chevronDown"));
    const findOne = btn("replace", "dtBtn sm", "replace this match");
    const findAll = btn("all", "dtBtn sm", "replace every match");
    const findClose = btn("", "dtBtn sm", "close (esc)");
    findClose.appendChild(iconEl("close"));
    [findIn, replIn, findMsg, findPrev, findNext, findOne, findAll, findClose].forEach(el => findBar.appendChild(el));

    function toggleFind(on){
      findOn = on == null ? !findOn : on;
      findBar.hidden = !findOn;
      if (findOn) {
        const sel = cur() ? cur().editor.selection() : null;
        if (sel && sel.end > sel.start) {
          const v = cur().editor.getValue();
          findIn.value = v.slice(sel.start, sel.end).split("\n")[0].slice(0, 80);
        }
        runFind();
        findIn.focus(); findIn.select();
      }
    }
    function occurrences(){
      const d = cur();
      const q = findIn.value;
      if (!d || !q) return [];
      const v = d.editor.getValue(), out = [];
      let i = v.indexOf(q);
      while (i !== -1) { out.push(i); i = v.indexOf(q, i + Math.max(1, q.length)); if (out.length > 5000) break; }
      return out;
    }
    function runFind(){
      if (!findOn) return;
      const q = findIn.value;
      findCount = q ? occurrences().length : 0;
      findMsg.textContent = q ? findCount + (findCount === 1 ? " match" : " matches") : "";
      findMsg.className = "dtCodeFindMsg" + (q && !findCount ? " bad" : "");
    }
    function selectAt(idx, len){
      const d = cur();
      if (!d || idx < 0) return;
      const v = d.editor.getValue();
      d.editor.setSelection(idx, idx + len);
      d.editor.scrollToLine(v.slice(0, idx).split("\n").length);
      d.editor.setSelection(idx, idx + len);
    }
    function step(dir){
      const d = cur();
      const q = findIn.value;
      if (!d || !q) return;
      const v = d.editor.getValue();
      const sel = d.editor.selection();
      let idx;
      if (dir > 0) {
        idx = v.indexOf(q, sel.end);
        if (idx === -1) idx = v.indexOf(q);
      } else {
        idx = v.lastIndexOf(q, Math.max(0, sel.start - 1));
        if (idx === -1) idx = v.lastIndexOf(q);
      }
      if (idx === -1) { findMsg.textContent = "no match"; findMsg.className = "dtCodeFindMsg bad"; return; }
      selectAt(idx, q.length);
      runFind();
    }
    findNext.addEventListener("click", () => step(1));
    findPrev.addEventListener("click", () => step(-1));
    findIn.addEventListener("input", () => { runFind(); if (findIn.value) step(1); });
    findIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
      if (e.key === "Escape") { e.preventDefault(); toggleFind(false); }
    });
    replIn.addEventListener("keydown", (e) => { if (e.key === "Escape") toggleFind(false); });
    findOne.addEventListener("click", () => {
      const d = cur();
      const q = findIn.value;
      if (!d || !q) return;
      const sel = d.editor.selection();
      const v = d.editor.getValue();
      if (v.slice(sel.start, sel.end) === q) {
        d.editor.setValue(v.slice(0, sel.start) + replIn.value + v.slice(sel.end));
        markDirty(d);
        selectAt(sel.start + replIn.value.length, 0);
      }
      step(1);
      runFind();
    });
    findAll.addEventListener("click", () => {
      const d = cur();
      const q = findIn.value;
      if (!d || !q) return;
      const v = d.editor.getValue();
      const n = occurrences().length;
      if (!n) return;
      d.editor.setValue(v.split(q).join(replIn.value));
      markDirty(d);
      runFind();
      ctx.toast("replaced " + n + (n === 1 ? " match" : " matches"));
    });
    findClose.addEventListener("click", () => toggleFind(false));

    // ------------------------------------------------------------------- dialog
    let dlgCleanup = null;
    function closeDlg(){
      dlg.hidden = true;
      dlg.innerHTML = "";
      if (dlgCleanup) { try { dlgCleanup(); } catch(e){} dlgCleanup = null; }
    }
    function promptBox(title, value, placeholder){
      return new Promise((resolve) => {
        dlg.innerHTML = "";
        dlg.hidden = false;
        const t = mk("div", "dtCodeDlgTitle", title);
        const input = mk("input", "dtCodeDlgIn");
        input.value = value || "";
        input.placeholder = placeholder || "";
        const ok = btn("ok", "dtBtn sm primary");
        const cancel = btn("cancel", "dtBtn sm");
        const row = mk("div", "dtCodeDlgRow");
        row.appendChild(input); row.appendChild(ok); row.appendChild(cancel);
        dlg.appendChild(t); dlg.appendChild(row);
        const done = (v) => { closeDlg(); resolve(v); };
        ok.addEventListener("click", () => done(input.value.trim()));
        cancel.addEventListener("click", () => done(null));
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") { e.preventDefault(); done(input.value.trim()); }
          if (e.key === "Escape") { e.preventDefault(); done(null); }
        });
        setTimeout(() => { input.focus(); input.select(); }, 0);
        dlgCleanup = null;
      });
    }
    function listBox(title, placeholder, getItems){
      return new Promise((resolve) => {
        dlg.innerHTML = "";
        dlg.hidden = false;
        const t = mk("div", "dtCodeDlgTitle", title);
        const input = mk("input", "dtCodeDlgIn");
        input.placeholder = placeholder || "";
        const list = mk("div", "dtCodeDlgList");
        dlg.appendChild(t); dlg.appendChild(input); dlg.appendChild(list);
        let items = [], idx = 0;
        const done = (v) => { closeDlg(); resolve(v); };
        function render(){
          list.innerHTML = "";
          if (!items.length) { list.appendChild(mk("div", "dtCodeEmpty", "nothing matches")); return; }
          items.forEach((it, i) => {
            const r = mk("div", "dtCodeDlgItem" + (i === idx ? " on" : ""));
            r.appendChild(mk("span", "dtCodeDlgName", it.label));
            if (it.sub) r.appendChild(mk("span", "dtCodeDlgSub", it.sub));
            r.addEventListener("click", () => done(it.value));
            r.addEventListener("mousemove", () => { if (idx !== i) { idx = i; render(); } });
            list.appendChild(r);
          });
          const on = list.querySelector(".on");
          if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
        }
        function refresh(){
          try { items = (getItems(input.value) || []).slice(0, 60); } catch(e){ items = []; }
          idx = 0; render();
        }
        input.addEventListener("input", refresh);
        input.addEventListener("keydown", (e) => {
          if (e.key === "Down") { e.preventDefault(); idx = Math.min(items.length - 1, idx + 1); render(); }
          else if (e.key === "Up") { e.preventDefault(); idx = Math.max(0, idx - 1); render(); }
          else if (e.key === "Enter") { e.preventDefault(); done(items[idx] ? items[idx].value : null); }
          else if (e.key === "Escape") { e.preventDefault(); done(null); }
        });
        refresh();
        setTimeout(() => input.focus(), 0);
        dlgCleanup = null;
      });
    }
    function fuzzy(q, s){
      q = q.toLowerCase(); s = s.toLowerCase();
      if (!q) return 1;
      let i = 0, score = 0, streak = 0;
      for (const ch of s) {
        if (ch === q[i]) { i++; streak++; score += 1 + streak / 4 + (ch === "/" ? 0.2 : 0); }
        else streak = 0;
        if (i >= q.length) break;
      }
      return i >= q.length ? score - s.length / 200 : 0;
    }
    function palette(){
      listBox("open file", "type part of a path…", (q) => {
        return c.fs.find("*", "/")
          .filter(f => f.type === "file")
          .map(f => ({ f, score: fuzzy(q, f.path) }))
          .filter(x => x.score > 0)
          .sort((a, b) => b.score - a.score)
          .map(x => ({ label: basenameOf(x.f.path), sub: dirnameOf(x.f.path), value: x.f.path }));
      }).then(p => { if (p) openPath(p); });
    }

    // -------------------------------------------------------------------- runs
    function logLine(text, cls){
      const d = mk("div", "dtCodeLine" + (cls ? " " + cls : ""));
      d.textContent = text;
      conOut.appendChild(d);
      while (conOut.childNodes.length > 2000) conOut.firstChild.remove();
      conOut.scrollTop = conOut.scrollHeight;
    }
    function clearLog(){ conOut.innerHTML = ""; }
    function toggleConsole(on){
      consoleOn = on == null ? !consoleOn : on;
      con.hidden = !consoleOn;
    }
    let running = null;
    const streamed = new Set();   // jobs whose output already arrived line by line
    function stopRun(){
      if (!running) return;
      c.stopJob(running.id);
      running = null;
    }
    function runSpec(kind, spec, label){
      toggleConsole(true);
      const job = c.startJob(kind, spec);
      running = job;
      fileJobs.add(job.id);
      streamed.delete(job.id);
      logLine("▶ " + label + "  (" + job.id + ")", "cmd");
      ctx.setBusy(true);
      job.promise.then(() => {
        if (running && running.id === job.id) running = null;
        ctx.setBusy(false);
        updateStatus();
      });
      return job;
    }
    function runCur(){
      const d = cur();
      if (!d) { ctx.toast("open a file first"); return; }
      const kind = kindOf(d.path);
      if (kind === "page") { ctx.open("browser", { url: "file:" + d.path, key: d.path }); return; }
      if (kind === "image") { ctx.open("image", { path: d.path, key: d.path }); return; }
      if (/\.(md|markdown)$/i.test(d.path)) { ctx.open("preview", { path: d.path, key: d.path }); return; }
      if (/\.py$/i.test(d.path)) {
        toggleConsole(true);
        logLine("✕ this container has no python runtime — a .py file is just text here.", "bad");
        logLine("  write the same logic as .js (run with node) or .sh (run with sh).", "dim");
        return;
      }
      if (/\.json$/i.test(d.path)) {
        const p = JSON.stringify(d.path);
        return runSpec("node", {
          title: basenameOf(d.path),
          code: 'var raw = fs.readText(' + p + ');\nvar v = JSON.parse(raw);\nvar n = Array.isArray(v) ? v.length + " items" : typeof v;\n' +
            'if (!Array.isArray(v)) n = Object.keys(v).length + " keys";\nlog("valid json — " + n + ", " + raw.length + " bytes");'
        }, "node " + basenameOf(d.path));
      }
      if (kind === "node") {
        saveCur(d).then(() => runSpec("node", { title: basenameOf(d.path), code: c.fs.readText(d.path), cwd: dirnameOf(d.path) }, "node " + basenameOf(d.path)));
        return;
      }
      if (kind === "shell") {
        saveCur(d).then(() => runSpec("shell", { title: basenameOf(d.path), cmd: "sh " + d.path }, "sh " + basenameOf(d.path)));
        return;
      }
      toggleConsole(true);
      logLine("nothing to run for " + basenameOf(d.path) + " (" + (d.editor.getLanguage() || "text") + ")", "dim");
      logLine("  try: preview · or write a .js/.sh/.html file", "dim");
    }
    function previewCur(){
      const d = cur();
      if (!d) return;
      const kind = kindOf(d.path);
      if (kind === "page") ctx.open("browser", { url: "file:" + d.path, key: d.path });
      else if (kind === "image") ctx.open("image", { path: d.path, key: d.path });
      else ctx.open("preview", { path: d.path, key: d.path });
    }
    function formatCur(){
      const d = cur();
      if (!d) return;
      try {
        const v = d.editor.getValue();
        const pretty = JSON.stringify(JSON.parse(v), null, 2) + "\n";
        const caret = d.editor.selection().start;
        d.editor.setValue(pretty);
        markDirty(d);
        runFind();
        d.editor.setSelection(Math.min(caret, pretty.length), Math.min(caret, pretty.length));
        ctx.toast("formatted");
      } catch(e){ ctx.toast("not valid JSON: " + e.message); }
    }
    const conStop = btn("■ stop", "dtBtn sm", "stop the running job");
    const conClear = btn("clear", "dtBtn sm", "clear the console");
    conStop.addEventListener("click", stopRun);
    conClear.addEventListener("click", clearLog);
    conHead.appendChild(mk("span", "dtCodeConTitle", "console"));
    conHead.appendChild(mk("span", "spacer"));
    conHead.appendChild(conStop);
    conHead.appendChild(conClear);

    // ---------------------------------------------------------------- shortcuts
    function key(e){
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) {
        if (e.key === "Escape") { if (!dlg.hidden) closeDlg(); else if (findOn) toggleFind(false); }
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "s") { e.preventDefault(); if (e.shiftKey) saveAll(); else saveCur(); }
      else if (k === "z" && !e.altKey) { e.preventDefault(); if (e.shiftKey) redoCur(); else undoCur(); }
      else if (k === "y" && !e.altKey) { e.preventDefault(); redoCur(); }
      else if (k === "enter") { e.preventDefault(); runCur(); }
      else if (k === "f") { e.preventDefault(); toggleFind(true); }
      else if (k === "h") { e.preventDefault(); toggleFind(true); replIn.focus(); replIn.select(); }
      else if (k === "g") {
        e.preventDefault();
        promptBox("go to line", String(cur() ? cur().editor.selection().line : 1), "line number").then(v => {
          if (v && cur()) cur().editor.scrollToLine(parseInt(v, 10) || 1);
        });
      }
      else if (k === "p") { e.preventDefault(); palette(); }
      else if (k === "b") { e.preventDefault(); sideChoice = true; setSide(!sidebarOn); }
      else if (k === "`") { e.preventDefault(); toggleConsole(); }
      else if (k === "n") { e.preventDefault(); newFile(); }
      else if (k === "w") { e.preventDefault(); if (docs.length) closeDoc(active); }
    }
    win.el.addEventListener("keydown", (e) => { if (!e.target || e.target.tagName !== "TEXTAREA") key(e); });
    // Ctrl+Z/Y are the textarea's own business while it has focus (it owns the
    // caret), so this capture listener must not also act on them.
    const OWN_KEYS = ["s", "enter", "/", "?", "z", "y"];
    edHost.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !OWN_KEYS.includes(e.key.toLowerCase()) && e.key !== "Tab") key(e); }, true);

    sideToggle.addEventListener("click", () => { sideChoice = true; setSide(!sidebarOn); });

    // A window can be narrow even on a wide screen, so the layout adapts to the
    // editor's own width rather than to the viewport's.
    function setSide(on){
      sidebarOn = on;
      root.classList.toggle("noside", !on);
    }
    function fit(){
      const w = root.getBoundingClientRect().width || win.el.clientWidth || 0;
      if (w) {
        if (!sideChoice) setSide(w >= 380);
        root.classList.toggle("narrow", w < 470);
        root.classList.toggle("tiny", w < 320);
      }
    }
    ctx.onResize(fit);
    fit();

    // ------------------------------------------------------------------- events
    let refreshTimer = null;
    const un = ctx.on((ev) => {
      try {
        if (ev.type === "container-job-out" && fileJobs.has(ev.job.id)) {
          const t = ev.text || "";
          streamed.add(ev.job.id);
          if (t.trim()) logLine(t.replace(/\n$/, ""), "out");
          return;
        }
        if (ev.type === "container-job" && fileJobs.has(ev.job.id) && ev.job.endedAt) {
          const j = ev.job;
          // shell jobs run as one block rather than streaming, so their output
          // only shows up here
          const body = (j.out || "").trim();
          if (body && !streamed.has(j.id)) logLine(body.split("\n").slice(-60).join("\n"), "out");
          logLine("■ " + j.title + " → " + j.status + (j.exit != null ? " (exit " + j.exit + ")" : "") + "  " + (j.endedAt - j.startedAt) + "ms", j.status === "done" ? "ok" : "bad");
          return;
        }
        if (ev.type === "container-touch") {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => {
            if (findOn) runFind();
            renderTree();
            // the container's agent (or the terminal) may have edited a file we
            // have open and clean — show the new contents rather than the stale copy
            for (const d of docs) {
              if (d.dirty) continue;
              try {
                const disk = c.fs.readText(d.path);
                if (disk !== d.editor.getValue()) { d.editor.setValue(disk, true, true); d.savedAt = Date.now(); d.savedValue = disk; updateHistoryButtons(); }
              } catch(e){}
            }
          }, 400);
        }
      } catch(e){ console.warn("[editor] event failed", e); }
    });

    // --------------------------------------------------------------------- boot
    // Re-targeting an already-open editor window ("open this file in the code
    // editor" from Files or Notes) must open the file rather than do nothing.
    win.onReuse = (o) => {
      o = o || {};
      const p = o.path || o.key;
      if (p && c.fs.exists(p) && !c.fs.isDir(p)) openPath(p, { line: o.line });
      else if (p) ctx.toast("no such file: " + p);
    };
    // Closing the window must not silently throw away edits either.
    win.beforeClose = async () => {
      const list = dirtyDocs();
      if (!list.length) return true;
      return await ctx.ui.confirm({
        title: list.length === 1 ? "“" + basenameOf(list[0].path) + "” has unsaved changes" : list.length + " files have unsaved changes",
        body: list.map(d => d.path).join("  ·  "),
        okLabel: "discard",
        cancelLabel: "keep editing",
        danger: true
      });
    };
    const start = ctx.opts.path || ctx.opts.key || null;
    if (start && c.fs.exists(start) && !c.fs.isDir(start)) openPath(start, { line: ctx.opts.line });
    else if (start) ctx.toast("no such file: " + start);
    expanded.add("/");
    renderTree(); renderTabs(); paint();
    return () => { clearTimeout(refreshTimer); un(); docs.forEach(d => d.editor.destroy()); };
  }
};
