import type { CloudinaryConfig } from '../types/desktop';

// ---------------------------------------------------------------------------
// Path utilities (reused & typed from LapseOS src/vfs.js)
// ---------------------------------------------------------------------------

const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx',
  'html', 'htm', 'css', 'scss', 'less', 'csv', 'tsv', 'xml', 'svg', 'yaml', 'yml',
  'toml', 'ini', 'cfg', 'conf', 'log', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h',
  'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'zsh', 'sql', 'env', 'gitignore', 'lock',
  'tex', 'r', 'lua', 'swift', 'kt', 'dart', 'pl', 'vim', 'bat', 'ps1', 'diff', 'patch',
]);

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  json: 'application/json',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  md: 'text/markdown',
  csv: 'text/csv',
  txt: 'text/plain',
  xml: 'application/xml',
};

export function extOf(path: string): string {
  const base = String(path).split('/').pop() || '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function guessMime(path: string): string {
  const e = extOf(path);
  if (MIME_BY_EXT[e]) return MIME_BY_EXT[e];
  if (TEXT_EXT.has(e)) return 'text/plain';
  return 'application/octet-stream';
}

export function isTextPath(path: string): boolean {
  const e = extOf(path);
  const m = MIME_BY_EXT[e];
  return TEXT_EXT.has(e) || Boolean(m && (m.startsWith('text/') || m === 'application/json'));
}

export function fmtBytes(n: number): string {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  if (v < 1024 * 1024 * 1024) return `${(v / 1048576).toFixed(2)} MB`;
  return `${(v / 1073741824).toFixed(2)} GB`;
}

export function normPath(p: string): string {
  let s = String(p ?? '').trim().replace(/\\/g, '/');
  if (!s) return '/';
  if (s === '~') return '/home/user';
  if (s.startsWith('~/')) s = '/home/user/' + s.slice(2);
  if (s[0] !== '/') s = '/' + s;
  const parts: string[] = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return '/' + parts.join('/');
}

export function dirnameOf(p: string): string {
  const np = normPath(p);
  if (np === '/') return '/';
  const i = np.lastIndexOf('/');
  return i <= 0 ? '/' : np.slice(0, i);
}

export function basenameOf(p: string): string {
  const np = normPath(p);
  return np === '/' ? '/' : np.slice(np.lastIndexOf('/') + 1);
}

export function joinPath(a: string, b: string): string {
  const bb = String(b || '').trim();
  if (bb.startsWith('/') || bb === '~' || bb.startsWith('~/')) return normPath(bb);
  return normPath(`${normPath(a)}/${bb}`);
}

export function ancestorsOf(p: string): string[] {
  const np = normPath(p);
  const out: string[] = [];
  const parts = np.split('/').filter(Boolean);
  let cur = '';
  for (const seg of parts) {
    cur += '/' + seg;
    out.push(cur);
  }
  return out;
}

export interface PathLookup {
  exists: (p: string) => boolean;
  isDir: (p: string) => boolean;
  list: (p: string) => { name: string; type: 'file' | 'dir' }[];
}

const WEBROOT_NAME = /^(public|public_html|www|wwwroot|htdocs|html|site|website|web|dist|build|out)$/i;
const ASSET_DIR = /^(css|js|scripts|styles|assets|static|img|images|media|fonts)$/i;
const INDEX_FILES = ['index.html', 'index.htm', 'default.html'];

export function webRootOf(fs: PathLookup, path: string, hintRoot?: string): string {
  const start = dirnameOf(path);
  if (hintRoot) {
    const r = normPath(hintRoot);
    if (r !== '/' && fs.isDir(r) && (start === r || start.startsWith(r + '/'))) return r;
  }
  const parts = start.split('/').filter(Boolean);
  let named: string | null = null;
  let indexed: string | null = null;
  let assets: string | null = null;
  for (let i = 1; i <= parts.length; i++) {
    const dir = '/' + parts.slice(0, i).join('/');
    const kids = fs.list(dir);
    if (!named && WEBROOT_NAME.test(parts[i - 1])) named = dir;
    if (!indexed && kids.some((e) => e.type === 'file' && INDEX_FILES.includes(e.name.toLowerCase()))) {
      indexed = dir;
    }
    if (!assets && kids.some((e) => e.type === 'dir' && ASSET_DIR.test(e.name))) {
      assets = dir;
    }
  }
  return named || indexed || assets || start;
}

export function resolveRef(
  fs: PathLookup,
  file: string,
  ref: string,
  hintRoot?: string
): string | null {
  let s = String(ref ?? '').trim().replace(/^["']|["']$/g, '');
  if (!s) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(s)) return null;
  s = s.split('#')[0].split('?')[0];
  if (!s) return null;
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep raw
  }
  if (s.startsWith('/')) {
    const cands: string[] = [];
    const push = (d: string) => {
      const n = normPath(d);
      if (!cands.includes(n)) cands.push(n);
    };
    push(hintRoot || webRootOf(fs, file, hintRoot));
    const parts = dirnameOf(file).split('/').filter(Boolean);
    for (let i = parts.length; i >= 0; i--) push('/' + parts.slice(0, i).join('/'));
    for (const dir of cands) {
      const p = normPath(`${normPath(dir)}/${s.replace(/^\/+/, '')}`);
      if (fs.exists(p)) return p;
    }
    return normPath(`${normPath(cands[0])}/${s.replace(/^\/+/, '')}`);
  }
  return joinPath(dirnameOf(file), s);
}

export function codePathOf(fs: PathLookup, path: string, hintRoot?: string): string {
  const p = normPath(path);
  const root = hintRoot ? normPath(hintRoot) : webRootOf(fs, p, hintRoot);
  if (root && root !== '/' && p.startsWith(root + '/')) return p.slice(root.length);
  return p;
}

export function escapeRx(s: string): string {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function globToRegex(glob: string): RegExp {
  let s = String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&');
  s = s.replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\u0001/g, '.*').replace(/\?/g, '.');
  try {
    return new RegExp(`^${s}$`);
  } catch {
    return new RegExp(escapeRx(glob));
  }
}

// ---------------------------------------------------------------------------
// Semver utilities (for real browser npm package resolution)
// ---------------------------------------------------------------------------

export function parsePackageSpec(spec: string): { name: string; range: string; url: string } {
  const s = String(spec ?? '').trim();
  if (/^https?:\/\//i.test(s)) return { url: s, name: '', range: '' };
  const at = s.lastIndexOf('@');
  if (at > 0) return { name: s.slice(0, at), range: s.slice(at + 1) || 'latest', url: '' };
  return { name: s, range: 'latest', url: '' };
}

function vparts(v: string): { nums: [number, number, number]; pre: string } {
  const s = String(v ?? '').trim().replace(/^[v=]+/, '');
  const core = s.split('+')[0];
  const dash = core.indexOf('-');
  const nums = (dash === -1 ? core : core.slice(0, dash))
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  return {
    nums: [nums[0] || 0, nums[1] || 0, nums[2] || 0],
    pre: dash === -1 ? '' : core.slice(dash + 1),
  };
}

export function compareSemver(a: string, b: string): number {
  const A = vparts(a);
  const B = vparts(b);
  for (let i = 0; i < 3; i++) {
    if (A.nums[i] !== B.nums[i]) return A.nums[i] < B.nums[i] ? -1 : 1;
  }
  if (A.pre === B.pre) return 0;
  if (!A.pre) return 1;
  if (!B.pre) return -1;
  return A.pre < B.pre ? -1 : 1;
}

function comparator(text: string): (v: string) => boolean {
  const t = text.trim();
  if (!t || t === '*' || t === 'x' || t === 'X') return () => true;
  const m = /^(>=|<=|>|<|=|\^|~)?\s*v?([0-9][^\s]*)$/.exec(t);
  if (!m) return () => true;
  const op = m[1] || '';
  const parts = m[2].split('.');
  const nodes: number[] = [];
  for (const p of parts) {
    if (/^\d+$/.test(p)) nodes.push(parseInt(p, 10));
    else break;
  }
  if (!nodes.length) return () => true;
  const wild = nodes.length < parts.length || /^[xX*]$/.test(parts[parts.length - 1] || '');
  const n = nodes.length;
  const base = [nodes[0] || 0, nodes[1] || 0, nodes[2] || 0].join('.');
  if (op === '^') {
    if (nodes[0] > 0 || n === 1) {
      return (v) => compareSemver(v, base) >= 0 && vparts(v).nums[0] === nodes[0];
    }
    if (nodes[1] > 0 || n === 2) {
      return (v) =>
        compareSemver(v, base) >= 0 &&
        vparts(v).nums[0] === 0 &&
        vparts(v).nums[1] === nodes[1];
    }
    return (v) => compareSemver(v, base) === 0;
  }
  if (op === '~') {
    if (n === 1) return (v) => compareSemver(v, base) >= 0 && vparts(v).nums[0] === nodes[0];
    return (v) =>
      compareSemver(v, base) >= 0 &&
      vparts(v).nums[0] === nodes[0] &&
      vparts(v).nums[1] === nodes[1];
  }
  if (op === '>') return (v) => compareSemver(v, base) > 0;
  if (op === '>=') return (v) => compareSemver(v, base) >= 0;
  if (op === '<') return (v) => compareSemver(v, base) < 0;
  if (op === '<=') return (v) => compareSemver(v, base) <= 0;
  if (n >= 3 && !wild) return (v) => compareSemver(v, base) === 0;
  if (n === 1) return (v) => vparts(v).nums[0] === nodes[0];
  return (v) => vparts(v).nums[0] === nodes[0] && vparts(v).nums[1] === nodes[1];
}

export function satisfiesSemver(version: string, range: string): boolean {
  const text = String(range ?? '').trim();
  if (!text || text === '*' || text === 'x' || text === 'latest') return true;
  const hyphen = /^([0-9][^\s]*)\s+-\s+([0-9][^\s]*)$/.exec(text);
  const clauses = hyphen ? [`>=${hyphen[1]} <=${hyphen[2]}`] : text.split('||');
  const hasPre =
    /[0-9]-[a-z0-9]/i.test(text) ||
    /(alpha|beta|rc|next|canary|dev|experimental)/i.test(text);
  if (vparts(version).pre && !hasPre) return false;
  return clauses.some((cl) => {
    const fns = cl.trim().split(/\s+/).filter(Boolean).map(comparator);
    return fns.every((fn) => fn(version));
  });
}

export function maxSatisfyingVersion(versions: string[], range: string): string | null {
  let best: string | null = null;
  for (const v of versions) {
    if (!satisfiesSemver(v, range)) continue;
    if (!best || compareSemver(v, best) > 0) best = v;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Safe recursive-descent math calculator (no eval / new Function)
// ---------------------------------------------------------------------------

export function evaluateMathExpression(raw: string): number {
  const src = raw
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, `(${Math.PI})`)
    .replace(/\bpi\b/gi, `(${Math.PI})`)
    .replace(/\be\b/g, `(${Math.E})`);

  const tokens: string[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < src.length && /[0-9.]/.test(src[i])) num += src[i++];
      if (num.split('.').length > 2) throw new Error('Invalid number');
      tokens.push(num);
      continue;
    }
    if (/[a-z]/i.test(ch)) {
      let id = '';
      while (i < src.length && /[a-z0-9]/i.test(src[i])) id += src[i++];
      tokens.push(id.toLowerCase());
      continue;
    }
    if ('+-*/%^()!'.includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    throw new Error(`Unexpected symbol "${ch}"`);
  }

  if (tokens.length === 0) throw new Error('Empty expression');

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const factorial = (n: number): number => {
    if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n || n > 170) {
      throw new Error('Invalid factorial');
    }
    let res = 1;
    for (let k = 2; k <= n; k++) res *= k;
    return res;
  };

  function parseExpr(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const rhs = parsePower();
      if (op === '*') val *= rhs;
      else if (op === '/') {
        if (rhs === 0) throw new Error('Division by zero');
        val /= rhs;
      } else {
        if (rhs === 0) throw new Error('Modulo by zero');
        val %= rhs;
      }
    }
    return val;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    return parsePostfix();
  }

  function parsePostfix(): number {
    let val = parsePrimary();
    while (peek() === '!') {
      consume();
      val = factorial(val);
    }
    return val;
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');
    if (tok === '(') {
      consume();
      const val = parseExpr();
      if (consume() !== ')') throw new Error('Missing closing parenthesis');
      return val;
    }
    if (/^[0-9.]/.test(tok)) {
      consume();
      const num = Number(tok);
      if (Number.isNaN(num)) throw new Error('Invalid number');
      return num;
    }
    if (/^[a-z]/.test(tok)) {
      const fn = consume();
      if (consume() !== '(') throw new Error(`Expected "(" after ${fn}`);
      const arg = parseExpr();
      if (consume() !== ')') throw new Error(`Missing ")" after ${fn}`);
      switch (fn) {
        case 'sin': return Math.sin(arg);
        case 'cos': return Math.cos(arg);
        case 'tan': return Math.tan(arg);
        case 'asin': return Math.asin(arg);
        case 'acos': return Math.acos(arg);
        case 'atan': return Math.atan(arg);
        case 'sqrt': if (arg < 0) throw new Error('Negative sqrt'); return Math.sqrt(arg);
        case 'abs': return Math.abs(arg);
        case 'ln': if (arg <= 0) throw new Error('Domain error'); return Math.log(arg);
        case 'log': if (arg <= 0) throw new Error('Domain error'); return Math.log10(arg);
        case 'floor': return Math.floor(arg);
        case 'ceil': return Math.ceil(arg);
        case 'round': return Math.round(arg);
        case 'exp': return Math.exp(arg);
        default: throw new Error(`Unknown function "${fn}"`);
      }
    }
    throw new Error(`Unexpected token "${tok}"`);
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new Error(`Unexpected token "${tokens[pos]}"`);
  if (!Number.isFinite(result)) throw new Error('Result is not finite');
  return result;
}

// ---------------------------------------------------------------------------
// Shell tokenizer & pipeline splitter
// ---------------------------------------------------------------------------

export function tokenizeShell(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: "'" | '"' | null = null;
  let inTok = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (quote === '"' && ch === '\\' && i + 1 < line.length) {
        cur += line[++i];
      } else {
        cur += ch;
      }
      inTok = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inTok = true;
      continue;
    }
    if (ch === '\\' && i + 1 < line.length) {
      cur += line[++i];
      inTok = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inTok) {
        out.push(cur);
        cur = '';
        inTok = false;
      }
      continue;
    }
    if (ch === '>' && line[i + 1] === '>') {
      if (inTok) { out.push(cur); cur = ''; inTok = false; }
      out.push('>>');
      i++;
      continue;
    }
    if (ch === '>' || ch === '|') {
      if (inTok) { out.push(cur); cur = ''; inTok = false; }
      out.push(ch);
      continue;
    }
    cur += ch;
    inTok = true;
  }
  if (inTok) out.push(cur);
  return out;
}

export function splitShellCommands(line: string): { op: 'start' | '&&' | '||' | ';'; cmd: string }[] {
  const out: { op: 'start' | '&&' | '||' | ';'; cmd: string }[] = [];
  let cur = '';
  let op: 'start' | '&&' | '||' | ';' = 'start';
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ';') {
      if (cur.trim()) out.push({ op, cmd: cur.trim() });
      cur = '';
      op = ';';
      continue;
    }
    if (ch === '&' && line[i + 1] === '&') {
      if (cur.trim()) out.push({ op, cmd: cur.trim() });
      cur = '';
      op = '&&';
      i++;
      continue;
    }
    if (ch === '|' && line[i + 1] === '|') {
      if (cur.trim()) out.push({ op, cmd: cur.trim() });
      cur = '';
      op = '||';
      i++;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push({ op, cmd: cur.trim() });
  return out;
}

// ---------------------------------------------------------------------------
// Cloudinary BYOV validation
// ---------------------------------------------------------------------------

export function validateCloudinaryConfig(cfg: Partial<CloudinaryConfig>): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const cloudName = (cfg.cloudName || '').trim();
  const apiKey = (cfg.apiKey || '').trim();
  const apiSecret = (cfg.apiSecret || '').trim();
  if (!cloudName) errors.push('Cloud Name is required (from your Cloudinary dashboard).');
  else if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cloudName)) {
    errors.push('Cloud Name contains invalid characters.');
  }
  if (!apiKey) {
    errors.push('API Key is required for signed BYOV sync.');
  }
  if (!apiSecret) {
    errors.push('API Secret is required for server-side SHA-1 signing.');
  }
  return { valid: errors.length === 0, errors };
}

export function buildCloudinaryUploadUrl(cloudName: string, resourceType: 'auto' | 'image' | 'raw' = 'auto'): string {
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName.trim())}/${resourceType}/upload`;
}
