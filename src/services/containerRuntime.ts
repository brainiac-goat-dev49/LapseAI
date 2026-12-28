import { basenameOf, dirnameOf, joinPath, normPath } from '../utils/desktopLogic';
import type { ContainerVFS } from './containerVfs';

export interface JsRunResult {
  stdout: string[];
  stderr: string[];
  error?: string;
  durationMs: number;
}

export function executeContainerJs(
  code: string,
  vfs: ContainerVFS,
  filename = '/script.js'
): JsRunResult {
  const start = performance.now();
  const stdout: string[] = [];
  const stderr: string[] = [];
  const moduleCache = new Map<string, { exports: unknown }>();

  const fmt = (args: unknown[]) =>
    args
      .map((a) => {
        if (typeof a === 'string') return a;
        try {
          return JSON.stringify(a, null, 2);
        } catch {
          return String(a);
        }
      })
      .join(' ');

  const sandboxConsole = {
    log: (...args: unknown[]) => stdout.push(fmt(args)),
    info: (...args: unknown[]) => stdout.push(fmt(args)),
    warn: (...args: unknown[]) => stderr.push(`[warn] ${fmt(args)}`),
    error: (...args: unknown[]) => stderr.push(`[error] ${fmt(args)}`),
  };

  const pathShim = {
    join: (...parts: string[]) => normPath(parts.join('/')),
    resolve: (...parts: string[]) => normPath(parts.join('/')),
    dirname: dirnameOf,
    basename: basenameOf,
    extname: (p: string) => {
      const b = basenameOf(p);
      const i = b.lastIndexOf('.');
      return i > 0 ? b.slice(i) : '';
    },
    sep: '/',
  };

  const fsShim = {
    existsSync: (p: string) => vfs.exists(p),
    readFileSync: (p: string) => vfs.readText(p),
    readdirSync: (p: string) => vfs.list(p).map((x) => x.name),
    writeFileSync: (p: string, data: string) => {
      void vfs.write(p, String(data));
    },
    statSync: (p: string) => {
      const st = vfs.stat(p);
      if (!st) throw new Error(`ENOENT: ${p}`);
      return {
        size: st.size,
        isFile: () => st.type === 'file',
        isDirectory: () => st.type === 'dir',
        mtimeMs: st.mtime,
      };
    },
  };

  const processShim = {
    env: { NODE_ENV: 'production', HOME: '/home/user', SHELL: '/bin/fsh' },
    cwd: () => dirnameOf(filename),
    platform: 'browser-container',
    version: 'v20.0.0-forge',
    stdout: { write: (s: string) => stdout.push(String(s)) },
  };

  const resolveModulePath = (req: string, fromFile: string): string | null => {
    const baseDir = dirnameOf(fromFile);
    const tryPaths = (base: string): string | null => {
      const cands = [base, `${base}.js`, `${base}.json`, `${base}/index.js`];
      for (const c of cands) {
        if (vfs.isFile(c)) return c;
      }
      if (vfs.isFile(`${base}/package.json`)) {
        try {
          const pj = JSON.parse(vfs.readText(`${base}/package.json`));
          if (pj.main) {
            const m = joinPath(base, String(pj.main));
            if (vfs.isFile(m)) return m;
            if (vfs.isFile(`${m}.js`)) return `${m}.js`;
          }
        } catch {
          // ignore
        }
      }
      return null;
    };

    if (req.startsWith('./') || req.startsWith('../') || req.startsWith('/')) {
      return tryPaths(joinPath(baseDir, req));
    }
    return tryPaths(`/node_modules/${req}`);
  };

  const loadModule = (modPath: string): unknown => {
    const cached = moduleCache.get(modPath);
    if (cached) return cached.exports;
    if (modPath.endsWith('.json')) {
      const parsed = JSON.parse(vfs.readText(modPath));
      moduleCache.set(modPath, { exports: parsed });
      return parsed;
    }
    const mod = { exports: {} as unknown };
    moduleCache.set(modPath, mod);
    const src = vfs.readText(modPath);
    const localRequire = (spec: string) => customRequire(spec, modPath);
    const fn = new Function(
      'require',
      'module',
      'exports',
      '__filename',
      '__dirname',
      'console',
      'process',
      src
    );
    fn(localRequire, mod, mod.exports, modPath, dirnameOf(modPath), sandboxConsole, processShim);
    return mod.exports;
  };

  const customRequire = (spec: string, fromFile: string): unknown => {
    const clean = spec.replace(/^node:/, '');
    if (clean === 'path') return pathShim;
    if (clean === 'fs') return fsShim;
    if (clean === 'process') return processShim;
    if (clean === 'os') {
      return {
        platform: () => 'browser',
        homedir: () => '/home/user',
        EOL: '\n',
      };
    }
    const resolved = resolveModulePath(spec, fromFile);
    if (!resolved) {
      throw new Error(`Cannot find module "${spec}". Try running "npm install ${spec}" in Terminal.`);
    }
    return loadModule(resolved);
  };

  try {
    const mod = { exports: {} as unknown };
    const fn = new Function(
      'require',
      'module',
      'exports',
      '__filename',
      '__dirname',
      'console',
      'process',
      code
    );
    fn(
      (spec: string) => customRequire(spec, filename),
      mod,
      mod.exports,
      filename,
      dirnameOf(filename),
      sandboxConsole,
      processShim
    );
    return {
      stdout,
      stderr,
      durationMs: Math.round(performance.now() - start),
    };
  } catch (err) {
    return {
      stdout,
      stderr,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.round(performance.now() - start),
    };
  }
}
