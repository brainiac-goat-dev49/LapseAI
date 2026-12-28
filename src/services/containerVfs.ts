import { openDB, type IDBPDatabase } from 'idb';
import JSZip from 'jszip';
import type { TrashMetaItem, VfsNode, VfsStat } from '../types/desktop';
import {
  ancestorsOf,
  basenameOf,
  dirnameOf,
  escapeRx,
  fmtBytes,
  globToRegex,
  guessMime,
  isTextPath,
  joinPath,
  normPath,
} from '../utils/desktopLogic';

const DB_NAME = 'forge-desktop-vfs-v1';
const DB_VERSION = 1;
const STORE_NODES = 'nodes';
const STORE_META = 'meta';

const TRASH_DIR = '/.trash';
const TRASH_META_PATH = '/.trash/.meta.json';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NODES)) {
          db.createObjectStore(STORE_NODES);
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
      },
    });
  }
  return dbPromise;
}

const SEED_FILES: { path: string; content: string; mime?: string }[] = [
  {
    path: '/home/user/Welcome.md',
    content: `# Welcome to LapseXP Desktop OS

This is a real, persistent **virtual desktop container** stored directly inside your browser and device storage (IndexedDB). Everything you create, edit, or install survives reloads and works offline.

## Quick Tour
- **Terminal**: Run real shell commands (\`ls\`, \`cd\`, \`grep\`, \`npm install\`, \`node\`, \`serve\`, \`upload\`, \`download\`, \`zip\`).
- **Files (Explorer)**: Browse, search by name or content, drag/upload from your phone, download to your phone, or upload directly to your own **Cloudinary (BYOV)**.
- **Code Editor**: Multi-tab editor with line numbers, save (\`Ctrl+S\`), find, and Run button.
- **Browser**: Preview local sites like \`http://localhost:8080\` served from \`/srv/site\`.
- **Packages**: Real browser \`npm\` — installs packages into \`/node_modules\` saved to your device storage so they stay available offline.
- **Paint, Notes, Calculator & Minesweeper**: Real offline desktop apps whose files and scores live on disk.

## Online + Offline + BYOV
Configure **Bring Your Own Variables (BYOV)** for Cloudinary in **Settings** or **Desktop Settings** to back up files and media to your own cloud while keeping offline local copies.
`,
  },
  {
    path: '/home/user/notes.md',
    content: `# Scratch Notes

- Use \`npm install lodash\` inside Terminal while online to cache it into \`/node_modules\`.
- Run \`serve /srv/site 8080\` then open Browser to preview your site.
- Run \`zip /home/user\` or use Files → Export ZIP to save files to your phone storage.
`,
  },
  {
    path: '/home/user/documents/Termux-Guide.md',
    content: `# Mobile / Termux Offline Workflow

1. Install packages from the Terminal or Packages app while connected to Wi-Fi.
2. Packages and project files are persisted in your phone's IndexedDB storage.
3. Tap **Save to Phone / Export ZIP** anytime in Files or Data Vault to write a portable archive to your Android Downloads folder.
4. Optional: Enable **Cloudinary BYOV** with your Cloud Name and Unsigned Upload Preset to sync images or backups to your own cloud bucket.
`,
  },
  {
    path: '/srv/site/index.html',
    content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Local Container Site</title>
  <link rel="stylesheet" href="/css/style.css" />
</head>
<body>
  <main class="card">
    <span class="badge">Served from /srv/site</span>
    <h1>Hello from LapseXP Desktop</h1>
    <p>Edit <code>/srv/site/index.html</code>, <code>/css/style.css</code>, or <code>/js/app.js</code> in the Code Editor, then refresh this tab.</p>
    <div class="counter">
      <button id="dec" type="button">−</button>
      <span id="val">0</span>
      <button id="inc" type="button">+</button>
    </div>
    <p class="hint" id="stamp">Ready offline.</p>
  </main>
  <script src="/js/app.js"></script>
</body>
</html>
`,
    mime: 'text/html',
  },
  {
    path: '/srv/site/css/style.css',
    content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: system-ui, -apple-system, sans-serif;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  background: radial-gradient(circle at top right, #1e293b, #0f172a 70%);
  color: #f8fafc;
}
.card {
  width: min(520px, 100%);
  padding: 32px;
  border-radius: 18px;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.25);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
}
.badge {
  display: inline-block;
  font-size: 11px;
  font-family: ui-monospace, monospace;
  letter-spacing: 0.04em;
  color: #93c5fd;
  margin-bottom: 12px;
}
h1 { font-size: 28px; margin-bottom: 10px; }
p { font-size: 14px; line-height: 1.6; color: #cbd5e1; margin-bottom: 18px; }
code {
  background: rgba(148, 163, 184, 0.16);
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 12px;
}
.counter {
  display: inline-flex;
  align-items: center;
  gap: 16px;
  padding: 8px 12px;
  border-radius: 12px;
  background: rgba(30, 41, 59, 0.9);
  border: 1px solid rgba(148, 163, 184, 0.2);
}
button {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: #3b82f6;
  color: #fff;
  font-size: 18px;
  cursor: pointer;
}
button:hover { background: #2563eb; }
#val { font-size: 20px; font-weight: 700; min-width: 32px; text-align: center; font-variant-numeric: tabular-nums; }
.hint { margin-top: 16px; margin-bottom: 0; font-size: 12px; color: #94a3b8; }
`,
    mime: 'text/css',
  },
  {
    path: '/srv/site/js/app.js',
    content: `let count = 0;
const val = document.getElementById('val');
const stamp = document.getElementById('stamp');
function update() {
  val.textContent = String(count);
  stamp.textContent = 'Updated locally at ' + new Date().toLocaleTimeString();
}
document.getElementById('inc').addEventListener('click', () => { count++; update(); });
document.getElementById('dec').addEventListener('click', () => { count--; update(); });
`,
    mime: 'text/javascript',
  },
  {
    path: '/projects/hello/package.json',
    content: JSON.stringify(
      {
        name: 'hello-container',
        version: '1.0.0',
        description: 'Sample Node-style script running in LapseXP Desktop OS',
        main: 'index.js',
        scripts: {
          start: 'node index.js',
        },
        dependencies: {},
      },
      null,
      2
    ) + '\n',
    mime: 'application/json',
  },
  {
    path: '/projects/hello/index.js',
    content: `const path = require('path');
const fs = require('fs');

console.log('Running from:', __filename);
console.log('Joined path:', path.join('/srv', 'site', 'index.html'));

try {
  const pkg = JSON.parse(fs.readFileSync('/projects/hello/package.json'));
  console.log('Project:', pkg.name, 'v' + pkg.version);
} catch (err) {
  console.error('Could not read package.json:', err.message);
}

console.log('Tip: Run "npm install lodash" in Terminal, then require("lodash") here!');
`,
    mime: 'text/javascript',
  },
];

export class ContainerVFS {
  private map = new Map<string, VfsNode>();
  private listeners = new Set<() => void>();
  public ready = false;
  public usage = { bytes: 0, files: 0 };

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.recount();
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore listener failure
      }
    }
  }

  private recount() {
    let bytes = 0;
    let files = 0;
    for (const node of this.map.values()) {
      if (node.type !== 'file') continue;
      files++;
      if (typeof node.content === 'string') bytes += node.content.length;
      else if (node.content instanceof Uint8Array) bytes += node.content.byteLength;
    }
    this.usage = { bytes, files };
  }

  async init(): Promise<this> {
    if (this.ready) return this;
    try {
      const db = await getDb();
      const keys = await db.getAllKeys(STORE_NODES);
      for (const rawKey of keys) {
        const key = String(rawKey);
        const node = (await db.get(STORE_NODES, key)) as VfsNode | undefined;
        if (node && node.type) {
          this.map.set(normPath(key), node);
        }
      }
    } catch (err) {
      console.warn('[containerVfs] IndexedDB load failed, using memory mode', err);
    }

    if (!this.map.has('/')) {
      this.map.set('/', { type: 'dir', mtime: Date.now() });
    }

    // Rebuild implied ancestors
    for (const p of [...this.map.keys()]) {
      if (p === '/') continue;
      for (const anc of ancestorsOf(p)) {
        if (!this.map.has(anc)) {
          this.map.set(anc, { type: 'dir', mtime: Date.now() });
        }
      }
    }

    // Seed defaults once on first boot
    const hasSeeded = await this.getMeta<boolean>('seeded_v1');
    if (!hasSeeded) {
      await this.seedDefaults();
      await this.setMeta('seeded_v1', true);
    }

    this.recount();
    this.ready = true;
    this.emit();
    return this;
  }

  async seedDefaults() {
    const dirs = [
      '/home',
      '/home/user',
      '/home/user/documents',
      '/home/user/pictures',
      '/home/user/downloads',
      '/projects',
      '/projects/hello',
      '/srv',
      '/srv/site',
      '/srv/site/css',
      '/srv/site/js',
      '/node_modules',
      TRASH_DIR,
    ];
    for (const d of dirs) {
      if (!this.map.has(d)) await this.mkdir(d);
    }
    for (const f of SEED_FILES) {
      if (!this.map.has(f.path)) {
        await this.write(f.path, f.content, { mime: f.mime });
      }
    }
    if (!this.map.has(TRASH_META_PATH)) {
      await this.write(TRASH_META_PATH, '[]', { mime: 'application/json' });
    }
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    try {
      const db = await getDb();
      return (await db.get(STORE_META, key)) as T | undefined;
    } catch {
      return undefined;
    }
  }

  async setMeta<T>(key: string, value: T): Promise<void> {
    try {
      const db = await getDb();
      await db.put(STORE_META, value, key);
    } catch {
      // ignore
    }
  }

  private async persistNode(path: string, node: VfsNode) {
    try {
      const db = await getDb();
      await db.put(STORE_NODES, node, path);
    } catch {
      // ignore quota error silently; memory copy remains usable
    }
  }

  private async removePersistedNode(path: string) {
    try {
      const db = await getDb();
      await db.delete(STORE_NODES, path);
    } catch {
      // ignore
    }
  }

  exists(p: string): boolean {
    return this.map.has(normPath(p));
  }

  isDir(p: string): boolean {
    const n = this.map.get(normPath(p));
    return Boolean(n && n.type === 'dir');
  }

  isFile(p: string): boolean {
    const n = this.map.get(normPath(p));
    return Boolean(n && n.type === 'file');
  }

  stat(p: string): VfsStat | null {
    const np = normPath(p);
    const n = this.map.get(np);
    if (!n) return null;
    const size =
      n.type === 'file'
        ? typeof n.content === 'string'
          ? n.content.length
          : n.content instanceof Uint8Array
          ? n.content.byteLength
          : 0
        : 0;
    return {
      path: np,
      name: basenameOf(np),
      type: n.type,
      mime: n.mime || (n.type === 'file' ? guessMime(np) : ''),
      size,
      mtime: n.mtime || 0,
    };
  }

  async mkdir(p: string): Promise<string> {
    const np = normPath(p);
    if (np === '/') return '/';
    for (const anc of ancestorsOf(np)) {
      if (!this.map.has(anc)) {
        const node: VfsNode = { type: 'dir', mtime: Date.now() };
        this.map.set(anc, node);
        await this.persistNode(anc, node);
      }
    }
    this.emit();
    return np;
  }

  async write(
    p: string,
    data: string | Uint8Array | ArrayBuffer,
    opts?: { mime?: string }
  ): Promise<VfsStat> {
    const np = normPath(p);
    let mime = opts?.mime || guessMime(np);
    let content: string | Uint8Array;
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
      const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
      if (isTextPath(np) || mime.startsWith('text/') || mime === 'application/json') {
        content = new TextDecoder('utf-8', { fatal: false }).decode(u8);
      } else {
        content = u8;
      }
    } else {
      content = String(data);
    }

    const bytes = typeof content === 'string' ? content.length : content.byteLength;
    if (bytes > MAX_FILE_BYTES) {
      throw new Error(`File too large: ${fmtBytes(bytes)} (limit ${fmtBytes(MAX_FILE_BYTES)})`);
    }
    if (this.usage.bytes + bytes > MAX_TOTAL_BYTES) {
      throw new Error(`Container storage full: ${fmtBytes(this.usage.bytes)} / ${fmtBytes(MAX_TOTAL_BYTES)}`);
    }

    const parent = dirnameOf(np);
    if (parent !== '/' && !this.map.has(parent)) {
      await this.mkdir(parent);
    }
    const node: VfsNode = {
      type: 'file',
      mime,
      content,
      mtime: Date.now(),
      size: bytes,
    };
    this.map.set(np, node);
    await this.persistNode(np, node);
    this.emit();
    return this.stat(np)!;
  }

  readText(p: string): string {
    const np = normPath(p);
    const n = this.map.get(np);
    if (!n) throw new Error(`No such file: ${np}`);
    if (n.type !== 'file') throw new Error(`Is a directory: ${np}`);
    if (typeof n.content === 'string') return n.content;
    return new TextDecoder('utf-8', { fatal: false }).decode(n.content || new Uint8Array());
  }

  readBytes(p: string): Uint8Array {
    const np = normPath(p);
    const n = this.map.get(np);
    if (!n) throw new Error(`No such file: ${np}`);
    if (n.type !== 'file') throw new Error(`Is a directory: ${np}`);
    if (typeof n.content === 'string') return new TextEncoder().encode(n.content);
    return n.content instanceof Uint8Array ? n.content : new Uint8Array();
  }

  readDataUrl(p: string): string {
    const st = this.stat(p);
    if (!st || st.type !== 'file') return '';
    const bytes = this.readBytes(p);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return `data:${st.mime};base64,${btoa(binary)}`;
  }

  async append(p: string, text: string): Promise<VfsStat> {
    if (!this.exists(p)) return this.write(p, text);
    return this.write(p, this.readText(p) + text);
  }

  list(dir: string): VfsStat[] {
    const np = normPath(dir);
    const prefix = np === '/' ? '/' : `${np}/`;
    const out: VfsStat[] = [];
    for (const p of this.map.keys()) {
      if (p === np || !p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (rest.includes('/')) continue;
      const st = this.stat(p);
      if (st) out.push(st);
    }
    out.sort((a, b) =>
      a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1
    );
    return out;
  }

  listDeep(
    dir: string,
    opts?: { filesOnly?: boolean; maxDepth?: number; limit?: number }
  ): VfsStat[] {
    const np = normPath(dir);
    const prefix = np === '/' ? '/' : `${np}/`;
    const out: VfsStat[] = [];
    for (const [p, n] of this.map) {
      if (p === np || !p.startsWith(prefix)) continue;
      if (opts?.filesOnly && n.type !== 'file') continue;
      const rel = p.slice(prefix.length);
      if (opts?.maxDepth && rel.split('/').length > opts.maxDepth) continue;
      const st = this.stat(p);
      if (st) out.push(st);
      if (opts?.limit && out.length >= opts.limit) break;
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }

  treeString(dir: string, maxDepth = 4): string {
    const np = normPath(dir);
    const lines: string[] = [np];
    let count = 0;
    const walk = (d: string, depth: number, prefix: string) => {
      if (depth > maxDepth || count >= 250) return;
      const kids = this.list(d).filter((k) => !k.path.startsWith('/node_modules/.'));
      kids.forEach((k, i) => {
        if (count >= 250) return;
        count++;
        const last = i === kids.length - 1;
        lines.push(
          `${prefix}${last ? '└── ' : '├── '}${k.name}${
            k.type === 'dir' ? '/' : `  (${fmtBytes(k.size)})`
          }`
        );
        if (k.type === 'dir') {
          walk(k.path, depth + 1, prefix + (last ? '    ' : '│   '));
        }
      });
    };
    walk(np, 1, '');
    return lines.join('\n');
  }

  find(glob: string, dir = '/'): VfsStat[] {
    const q = (glob || '*').trim().toLowerCase();
    const rx = globToRegex(q);
    const byName = !q.includes('/');
    const out: VfsStat[] = [];
    for (const st of this.listDeep(dir)) {
      if (rx.test(byName ? st.name.toLowerCase() : st.path.toLowerCase())) {
        out.push(st);
      }
      if (out.length >= 250) break;
    }
    return out;
  }

  searchText(
    pattern: string,
    dir = '/',
    opts?: { caseSensitive?: boolean }
  ): { path: string; line: number; text: string }[] {
    const flags = opts?.caseSensitive ? 'g' : 'gi';
    let rx: RegExp;
    try {
      rx = new RegExp(pattern, flags);
    } catch {
      rx = new RegExp(escapeRx(pattern), flags);
    }
    const results: { path: string; line: number; text: string }[] = [];
    for (const f of this.listDeep(dir, { filesOnly: true, limit: 400 })) {
      if (!isTextPath(f.path) || f.size > 512 * 1024) continue;
      let text = '';
      try {
        text = this.readText(f.path);
      } catch {
        continue;
      }
      const lines = text.split('\n');
      let hits = 0;
      for (let i = 0; i < lines.length; i++) {
        rx.lastIndex = 0;
        if (rx.test(lines[i])) {
          hits++;
          results.push({ path: f.path, line: i + 1, text: lines[i].slice(0, 260) });
          if (hits >= 15 || results.length >= 160) break;
        }
      }
      if (results.length >= 160) break;
    }
    return results;
  }

  async rm(p: string, opts?: { recursive?: boolean }): Promise<number> {
    const np = normPath(p);
    if (np === '/') throw new Error('Refusing to delete root');
    const n = this.map.get(np);
    if (!n) throw new Error(`No such path: ${np}`);
    if (n.type === 'dir' && !opts?.recursive && this.list(np).length > 0) {
      throw new Error(`Directory not empty: ${np} (use -r)`);
    }
    const doomed = [np, ...this.listDeep(np).map((x) => x.path)];
    for (const d of doomed) {
      this.map.delete(d);
      await this.removePersistedNode(d);
    }
    this.emit();
    return doomed.length;
  }

  async mv(from: string, to: string): Promise<{ from: string; to: string }> {
    const src = normPath(from);
    let dst = normPath(to);
    if (!this.exists(src)) throw new Error(`No such path: ${src}`);
    if (this.isDir(dst) && !dst.startsWith(src + '/')) {
      dst = joinPath(dst, basenameOf(src));
    }
    if (src === dst) return { from: src, to: dst };
    if (dst.startsWith(src + '/')) throw new Error('Cannot move a folder into itself');

    const moves: [string, string][] = [[src, dst]];
    if (this.isDir(src)) {
      for (const n of this.listDeep(src)) {
        moves.push([n.path, dst + n.path.slice(src.length)]);
      }
    }
    const captured = moves.map(([a, b]) => ({ a, b, node: this.map.get(a)! }));
    for (const { a } of captured) {
      this.map.delete(a);
      await this.removePersistedNode(a);
    }
    const parent = dirnameOf(dst);
    if (parent !== '/' && !this.map.has(parent)) {
      await this.mkdir(parent);
    }
    for (const { b, node } of captured) {
      this.map.set(b, node);
      await this.persistNode(b, node);
    }
    this.emit();
    return { from: src, to: dst };
  }

  async cp(from: string, to: string): Promise<string> {
    const src = normPath(from);
    let dst = normPath(to);
    if (!this.exists(src)) throw new Error(`No such path: ${src}`);
    if (this.isDir(dst)) dst = joinPath(dst, basenameOf(src));
    const n = this.map.get(src)!;
    if (n.type === 'file') {
      const content =
        typeof n.content === 'string'
          ? n.content
          : (n.content || new Uint8Array()).slice(0);
      await this.write(dst, content, { mime: n.mime });
      return dst;
    }
    await this.mkdir(dst);
    for (const f of this.listDeep(src, { filesOnly: true })) {
      const target = dst + f.path.slice(src.length);
      const node = this.map.get(f.path)!;
      const content =
        typeof node.content === 'string'
          ? node.content
          : (node.content || new Uint8Array()).slice(0);
      await this.write(target, content, { mime: f.mime });
    }
    return dst;
  }

  // -------------------------------------------------------------------------
  // Recycle Bin
  // -------------------------------------------------------------------------

  getTrashMeta(): TrashMetaItem[] {
    try {
      const parsed = JSON.parse(this.readText(TRASH_META_PATH));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private async saveTrashMeta(items: TrashMetaItem[]) {
    await this.mkdir(TRASH_DIR);
    await this.write(TRASH_META_PATH, JSON.stringify(items, null, 2), { mime: 'application/json' });
  }

  async trash(p: string): Promise<TrashMetaItem> {
    const np = normPath(p);
    const st = this.stat(np);
    if (!st) throw new Error(`No such path: ${np}`);
    if (np.startsWith(`${TRASH_DIR}/`) || np === TRASH_DIR) {
      await this.rm(np, { recursive: true });
      return {
        id: `del-${Date.now()}`,
        originalPath: np,
        trashPath: np,
        name: st.name,
        type: st.type,
        size: st.size,
        deletedAt: Date.now(),
      };
    }
    await this.mkdir(TRASH_DIR);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const trashPath = `${TRASH_DIR}/${id}__${st.name}`;
    await this.mv(np, trashPath);
    const item: TrashMetaItem = {
      id,
      originalPath: np,
      trashPath,
      name: st.name,
      type: st.type,
      size: st.size,
      deletedAt: Date.now(),
    };
    const meta = this.getTrashMeta();
    meta.unshift(item);
    await this.saveTrashMeta(meta);
    return item;
  }

  async restoreTrash(id: string): Promise<string> {
    const meta = this.getTrashMeta();
    const item = meta.find((m) => m.id === id);
    if (!item) throw new Error('Trash item not found');
    const targetDir = dirnameOf(item.originalPath);
    if (!this.exists(targetDir)) await this.mkdir(targetDir);
    let target = item.originalPath;
    if (this.exists(target)) {
      const name = basenameOf(target);
      target = joinPath(targetDir, `restored-${name}`);
    }
    await this.mv(item.trashPath, target);
    await this.saveTrashMeta(meta.filter((m) => m.id !== id));
    return target;
  }

  async emptyTrash(): Promise<number> {
    const items = this.getTrashMeta();
    let count = 0;
    for (const item of items) {
      if (this.exists(item.trashPath)) {
        count += await this.rm(item.trashPath, { recursive: true });
      }
    }
    await this.saveTrashMeta([]);
    return count;
  }

  // -------------------------------------------------------------------------
  // Export to Device / Phone (ZIP & Single File)
  // -------------------------------------------------------------------------

  async exportToZipBlob(rootPath = '/'): Promise<{ blob: Blob; fileCount: number }> {
    const zip = new JSZip();
    const np = normPath(rootPath);
    if (this.isFile(np)) {
      zip.file(basenameOf(np), this.readBytes(np));
      const blob = await zip.generateAsync({ type: 'blob' });
      return { blob, fileCount: 1 };
    }
    const files = this.listDeep(np, { filesOnly: true }).filter(
      (f) => !f.path.startsWith(`${TRASH_DIR}/`)
    );
    const prefix = np === '/' ? '/' : `${np}/`;
    for (const f of files) {
      const rel = f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.name;
      zip.file(rel, this.readBytes(f.path));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    return { blob, fileCount: files.length };
  }

  downloadFileToDevice(path: string): void {
    const st = this.stat(path);
    if (!st || st.type !== 'file') throw new Error(`File not found: ${path}`);
    const bytes = this.readBytes(path);
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: st.mime || 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = st.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async downloadZipToDevice(rootPath = '/', filename?: string): Promise<number> {
    const { blob, fileCount } = await this.exportToZipBlob(rootPath);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug =
      filename ||
      `forge-${basenameOf(rootPath) === '/' ? 'container-all' : basenameOf(rootPath)}-${new Date()
        .toISOString()
        .slice(0, 10)}.zip`;
    a.href = url;
    a.download = slug;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return fileCount;
  }

  async resetAll(): Promise<void> {
    try {
      const db = await getDb();
      await db.clear(STORE_NODES);
      await db.delete(STORE_META, 'seeded_v1');
    } catch {
      // ignore
    }
    this.map.clear();
    this.map.set('/', { type: 'dir', mtime: Date.now() });
    await this.seedDefaults();
    await this.setMeta('seeded_v1', true);
    this.emit();
  }
}

export const desktopVfs = new ContainerVFS();
