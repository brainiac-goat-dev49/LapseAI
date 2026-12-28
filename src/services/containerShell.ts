import type { CloudinaryAsset, CloudinaryConfig, DesktopServer } from '../types/desktop';
import {
  basenameOf,
  fmtBytes,
  joinPath,
  splitShellCommands,
  tokenizeShell,
} from '../utils/desktopLogic';
import { uploadBlobToCloudinary } from './cloudinary';
import { executeContainerJs } from './containerRuntime';
import type { ContainerVFS } from './containerVfs';
import { ContainerPackageManager } from './packageManager';

export interface ShellContext {
  vfs: ContainerVFS;
  cwd: string;
  setCwd: (dir: string) => void;
  env: Record<string, string>;
  setEnv: (k: string, v: string) => void;
  history: string[];
  clearScreen: () => void;
  servers: DesktopServer[];
  startServer: (root: string, port: number) => void;
  stopServer: (port: number) => void;
  openApp?: (appId: string, payload?: Record<string, string>) => void;
  cloudinaryConfig: CloudinaryConfig;
  onCloudinaryUploaded?: (asset: CloudinaryAsset) => void;
  onLog?: (msg: string) => void;
}

export interface ShellResult {
  output: string;
  error?: string;
  exitCode: number;
}

export async function runShellCommand(rawLine: string, ctx: ShellContext): Promise<ShellResult> {
  const line = rawLine.trim();
  if (!line) return { output: '', exitCode: 0 };

  const segments = splitShellCommands(line);
  const outputs: string[] = [];
  let lastCode = 0;
  let lastError: string | undefined;

  for (const seg of segments) {
    if (seg.op === '&&' && lastCode !== 0) continue;
    if (seg.op === '||' && lastCode === 0) continue;
    const res = await runPipeline(seg.cmd, ctx);
    if (res.output) outputs.push(res.output);
    if (res.error) lastError = res.error;
    lastCode = res.exitCode;
  }

  return {
    output: outputs.join('\n'),
    error: lastError,
    exitCode: lastCode,
  };
}

async function runPipeline(segment: string, ctx: ShellContext): Promise<ShellResult> {
  const stages = segment.split('|').map((s) => s.trim()).filter(Boolean);
  let stdin = '';
  let last: ShellResult = { output: '', exitCode: 0 };

  for (let i = 0; i < stages.length; i++) {
    const tokens = tokenizeShell(stages[i]).map((t) =>
      t.replace(/\$([A-Z_][A-Z0-9_]*)/gi, (_, name) => ctx.env[name] ?? '')
    );

    // Handle redirect > or >>
    let redirectMode: '>' | '>>' | null = null;
    let redirectTarget = '';
    const args: string[] = [];
    for (let j = 0; j < tokens.length; j++) {
      if ((tokens[j] === '>' || tokens[j] === '>>') && tokens[j + 1]) {
        redirectMode = tokens[j] as '>' | '>>';
        redirectTarget = tokens[++j];
      } else {
        args.push(tokens[j]);
      }
    }

    last = await runSingle(args, stdin, ctx);
    if (redirectMode && redirectTarget && i === stages.length - 1) {
      const target = joinPath(ctx.cwd, redirectTarget);
      try {
        if (redirectMode === '>>') await ctx.vfs.append(target, `${last.output}\n`);
        else await ctx.vfs.write(target, `${last.output}\n`);
        last = { output: '', exitCode: 0 };
      } catch (err) {
        return {
          output: '',
          error: err instanceof Error ? err.message : String(err),
          exitCode: 1,
        };
      }
    } else {
      stdin = last.output;
    }
  }
  return last;
}

async function runSingle(args: string[], stdin: string, ctx: ShellContext): Promise<ShellResult> {
  if (args.length === 0) return { output: '', exitCode: 0 };
  const cmd = args[0];
  const rest = args.slice(1);
  const { vfs } = ctx;
  const resolve = (p: string) => joinPath(ctx.cwd, p);

  try {
    switch (cmd) {
      case 'help':
        return {
          exitCode: 0,
          output: [
            'Forge Container Shell (fsh) — Offline & Online',
            '',
            'Files:     ls [-la], cd, pwd, cat, echo, touch, mkdir, rm [-r], mv, cp, tree, find, grep, head, tail, wc',
            'Runtime:   node <file.js>, js <code>, npm install <pkg>, npm remove <pkg>, npm list, npm view <pkg>',
            'Servers:   serve [dir] [port], servers, stop <port>, open <app|file|url>',
            'Storage:   df, du [dir], zip [path], download <file>, upload <file> (Cloudinary BYOV)',
            'Network:   curl <url>, online',
            'System:    env, export K=V, whoami, uname, date, history, clear',
          ].join('\n'),
        };

      case 'clear':
        ctx.clearScreen();
        return { output: '', exitCode: 0 };

      case 'pwd':
        return { output: ctx.cwd, exitCode: 0 };

      case 'whoami':
        return { output: ctx.env.USER || 'user', exitCode: 0 };

      case 'uname':
        return { output: 'LapseOS 2.0 browser-container x86_64/arm64 IndexedDB-VFS', exitCode: 0 };

      case 'date':
        return { output: new Date().toString(), exitCode: 0 };

      case 'online':
        return {
          output: navigator.onLine
            ? 'Network: online (npm registry, curl, and BYOV Cloudinary available)'
            : 'Network: offline (local VFS and cached /node_modules active)',
          exitCode: 0,
        };

      case 'history':
        return {
          output: ctx.history.map((h, i) => `${String(i + 1).padStart(3)}  ${h}`).join('\n'),
          exitCode: 0,
        };

      case 'env':
        return {
          output: Object.entries(ctx.env)
            .map(([k, v]) => `${k}=${v}`)
            .join('\n'),
          exitCode: 0,
        };

      case 'export': {
        for (const pair of rest) {
          const idx = pair.indexOf('=');
          if (idx > 0) ctx.setEnv(pair.slice(0, idx), pair.slice(idx + 1));
        }
        return { output: '', exitCode: 0 };
      }

      case 'echo':
        return { output: rest.join(' '), exitCode: 0 };

      case 'cd': {
        const target = rest[0] ? resolve(rest[0]) : '/home/user';
        if (!vfs.isDir(target)) {
          return { output: '', error: `cd: no such directory: ${target}`, exitCode: 1 };
        }
        ctx.setCwd(target);
        ctx.setEnv('PWD', target);
        return { output: '', exitCode: 0 };
      }

      case 'ls': {
        const flags = rest.filter((a) => a.startsWith('-')).join('');
        const targetArg = rest.find((a) => !a.startsWith('-'));
        const dir = targetArg ? resolve(targetArg) : ctx.cwd;
        if (!vfs.exists(dir)) {
          return { output: '', error: `ls: cannot access '${dir}': No such file or directory`, exitCode: 1 };
        }
        if (vfs.isFile(dir)) {
          const st = vfs.stat(dir)!;
          return { output: flags.includes('l') ? `${fmtBytes(st.size).padStart(8)}  ${st.name}` : st.name, exitCode: 0 };
        }
        const entries = vfs
          .list(dir)
          .filter((e) => flags.includes('a') || !e.name.startsWith('.'));
        if (entries.length === 0) return { output: '', exitCode: 0 };
        if (flags.includes('l')) {
          return {
            output: entries
              .map(
                (e) =>
                  `${e.type === 'dir' ? 'd' : '-'}rw-r--r--  ${(e.type === 'dir' ? '-' : fmtBytes(e.size)).padStart(8)}  ${e.name}${e.type === 'dir' ? '/' : ''}`
              )
              .join('\n'),
            exitCode: 0,
          };
        }
        return {
          output: entries.map((e) => `${e.name}${e.type === 'dir' ? '/' : ''}`).join('  '),
          exitCode: 0,
        };
      }

      case 'tree': {
        const dir = rest[0] ? resolve(rest[0]) : ctx.cwd;
        return { output: vfs.treeString(dir, 4), exitCode: 0 };
      }

      case 'cat': {
        if (rest.length === 0) return { output: stdin, exitCode: 0 };
        const parts: string[] = [];
        for (const p of rest) {
          parts.push(vfs.readText(resolve(p)));
        }
        return { output: parts.join('\n'), exitCode: 0 };
      }

      case 'head': {
        const n = rest[0] === '-n' && rest[1] ? parseInt(rest[1], 10) || 10 : 10;
        const fileArg = rest.find((a) => !a.startsWith('-') && a !== String(n));
        const text = fileArg ? vfs.readText(resolve(fileArg)) : stdin;
        return { output: text.split('\n').slice(0, n).join('\n'), exitCode: 0 };
      }

      case 'tail': {
        const n = rest[0] === '-n' && rest[1] ? parseInt(rest[1], 10) || 10 : 10;
        const fileArg = rest.find((a) => !a.startsWith('-') && a !== String(n));
        const text = fileArg ? vfs.readText(resolve(fileArg)) : stdin;
        const lines = text.split('\n');
        return { output: lines.slice(Math.max(0, lines.length - n)).join('\n'), exitCode: 0 };
      }

      case 'wc': {
        const fileArg = rest.find((a) => !a.startsWith('-'));
        const text = fileArg ? vfs.readText(resolve(fileArg)) : stdin;
        const lines = text ? text.split('\n').length : 0;
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        return { output: `${lines} lines  ${words} words  ${text.length} bytes`, exitCode: 0 };
      }

      case 'grep': {
        const pattern = rest[0];
        if (!pattern) return { output: '', error: 'usage: grep <pattern> [path]', exitCode: 1 };
        const target = rest[1];
        if (target) {
          const full = resolve(target);
          if (vfs.isFile(full)) {
            const rx = new RegExp(pattern, 'i');
            const matches = vfs
              .readText(full)
              .split('\n')
              .map((line, i) => ({ line, num: i + 1 }))
              .filter((x) => rx.test(x.line))
              .map((x) => `${x.num}: ${x.line}`);
            return { output: matches.join('\n'), exitCode: matches.length ? 0 : 1 };
          }
          const hits = vfs.searchText(pattern, full);
          return {
            output: hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join('\n'),
            exitCode: hits.length ? 0 : 1,
          };
        }
        const rx = new RegExp(pattern, 'i');
        const lines = stdin.split('\n').filter((l) => rx.test(l));
        return { output: lines.join('\n'), exitCode: lines.length ? 0 : 1 };
      }

      case 'find': {
        const start = rest[0] && !rest[0].startsWith('-') ? resolve(rest[0]) : ctx.cwd;
        const nameIdx = rest.indexOf('-name');
        const glob = nameIdx !== -1 ? rest[nameIdx + 1] || '*' : '*';
        return {
          output: vfs.find(glob, start).map((x) => x.path).join('\n'),
          exitCode: 0,
        };
      }

      case 'mkdir': {
        const targets = rest.filter((a) => !a.startsWith('-'));
        if (targets.length === 0) return { output: '', error: 'mkdir: missing operand', exitCode: 1 };
        for (const t of targets) await vfs.mkdir(resolve(t));
        return { output: '', exitCode: 0 };
      }

      case 'touch': {
        const targets = rest.filter((a) => !a.startsWith('-'));
        for (const t of targets) {
          const full = resolve(t);
          if (!vfs.exists(full)) await vfs.write(full, '');
        }
        return { output: '', exitCode: 0 };
      }

      case 'rm': {
        const recursive = rest.some((a) => a === '-r' || a === '-rf' || a === '-fr' || a === '-R');
        const targets = rest.filter((a) => !a.startsWith('-'));
        if (!targets.length) return { output: '', error: 'rm: missing operand', exitCode: 1 };
        for (const t of targets) {
          const full = resolve(t);
          if (recursive) await vfs.rm(full, { recursive: true });
          else await vfs.trash(full);
        }
        return {
          output: recursive ? 'Removed permanently.' : 'Moved to Recycle Bin.',
          exitCode: 0,
        };
      }

      case 'mv': {
        if (rest.length < 2) return { output: '', error: 'usage: mv <src> <dst>', exitCode: 1 };
        await vfs.mv(resolve(rest[0]), resolve(rest[1]));
        return { output: '', exitCode: 0 };
      }

      case 'cp': {
        if (rest.length < 2) return { output: '', error: 'usage: cp <src> <dst>', exitCode: 1 };
        await vfs.cp(resolve(rest[0]), resolve(rest[1]));
        return { output: '', exitCode: 0 };
      }

      case 'df': {
        const est = await navigator.storage?.estimate?.().catch(() => null);
        const quotaText = est?.quota ? fmtBytes(est.quota) : 'Browser default';
        const usedBrowser = est?.usage ? fmtBytes(est.usage) : fmtBytes(vfs.usage.bytes);
        return {
          output: [
            `Filesystem          Files    Used       Quota`,
            `IndexedDB-VFS       ${String(vfs.usage.files).padEnd(8)} ${fmtBytes(vfs.usage.bytes).padEnd(10)} ${quotaText}`,
            `Device Origin Usage          ${usedBrowser}`,
          ].join('\n'),
          exitCode: 0,
        };
      }

      case 'du': {
        const dir = rest[0] ? resolve(rest[0]) : ctx.cwd;
        const files = vfs.listDeep(dir, { filesOnly: true });
        const total = files.reduce((s, f) => s + f.size, 0);
        return { output: `${fmtBytes(total)}\t${dir} (${files.length} files)`, exitCode: 0 };
      }

      case 'node': {
        if (!rest[0]) return { output: '', error: 'usage: node <file.js>', exitCode: 1 };
        const file = resolve(rest[0]);
        const res = executeContainerJs(vfs.readText(file), vfs, file);
        const lines = [...res.stdout, ...res.stderr];
        if (res.error) {
          return { output: lines.join('\n'), error: res.error, exitCode: 1 };
        }
        return { output: lines.join('\n') || `(exited 0 in ${res.durationMs}ms)`, exitCode: 0 };
      }

      case 'js': {
        const code = rest.join(' ');
        if (!code) return { output: '', error: 'usage: js <expression or code>', exitCode: 1 };
        const wrapped = code.includes('console.') || code.includes('return ') ? code : `console.log(${code});`;
        const res = executeContainerJs(wrapped, vfs, `${ctx.cwd}/_eval.js`);
        const lines = [...res.stdout, ...res.stderr];
        if (res.error) return { output: lines.join('\n'), error: res.error, exitCode: 1 };
        return { output: lines.join('\n'), exitCode: 0 };
      }

      case 'npm': {
        const pm = new ContainerPackageManager(vfs);
        const sub = rest[0] || 'list';
        if (sub === 'install' || sub === 'i' || sub === 'add') {
          const specs = rest.slice(1).filter((a) => !a.startsWith('-'));
          const logs: string[] = [];
          const done = await pm.install(specs, (m) => {
            logs.push(m);
            ctx.onLog?.(m);
          });
          return {
            output: `${logs.join('\n')}\nDone. ${done.length} package(s) persisted in /node_modules (offline-ready).`,
            exitCode: 0,
          };
        }
        if (sub === 'remove' || sub === 'uninstall' || sub === 'rm') {
          const gone = await pm.remove(rest.slice(1));
          return { output: gone.length ? `Removed: ${gone.join(', ')}` : 'Nothing removed.', exitCode: 0 };
        }
        if (sub === 'list' || sub === 'ls') {
          const list = pm.list();
          if (list.length === 0) {
            return { output: 'No packages installed yet. Try: npm install is-even', exitCode: 0 };
          }
          return {
            output: list.map((p) => `${p.name}@${p.version}  (${fmtBytes(p.bytes || 0)})`).join('\n'),
            exitCode: 0,
          };
        }
        if (sub === 'view' || sub === 'info') {
          const info = await pm.view(rest[1] || '');
          return {
            output: `${info.name}@${info.version}\n${info.description}\nDeps: ${info.deps.join(', ') || 'none'}\nTarball: ${info.tarball}`,
            exitCode: 0,
          };
        }
        return { output: '', error: `Unknown npm subcommand: ${sub}`, exitCode: 1 };
      }

      case 'serve': {
        const dir = rest[0] ? resolve(rest[0]) : ctx.cwd;
        const port = parseInt(rest[1] || '8080', 10) || 8080;
        if (!vfs.isDir(dir)) return { output: '', error: `serve: directory not found: ${dir}`, exitCode: 1 };
        ctx.startServer(dir, port);
        return {
          output: `Serving ${dir} on http://localhost:${port} — open Browser app to view.`,
          exitCode: 0,
        };
      }

      case 'servers': {
        if (ctx.servers.length === 0) return { output: 'No running container servers.', exitCode: 0 };
        return {
          output: ctx.servers.map((s) => `:${s.port}  ->  ${s.root}  (${s.label})`).join('\n'),
          exitCode: 0,
        };
      }

      case 'stop': {
        const port = parseInt(rest[0] || '8080', 10) || 8080;
        ctx.stopServer(port);
        return { output: `Stopped server on port ${port}.`, exitCode: 0 };
      }

      case 'open': {
        const arg = rest[0];
        if (!arg) return { output: '', error: 'usage: open <browser|files|editor|notes|calc|paint|minesweeper|packages|monitor|settings|file>', exitCode: 1 };
        const apps = ['files', 'terminal', 'browser', 'editor', 'notes', 'calc', 'paint', 'minesweeper', 'packages', 'monitor', 'settings'];
        if (apps.includes(arg.toLowerCase())) {
          ctx.openApp?.(arg.toLowerCase());
          return { output: `Opened ${arg}.`, exitCode: 0 };
        }
        if (/^https?:\/\//i.test(arg)) {
          ctx.openApp?.('browser', { url: arg });
          return { output: `Opening ${arg} in Browser…`, exitCode: 0 };
        }
        const full = resolve(arg);
        if (vfs.isFile(full)) {
          ctx.openApp?.('editor', { path: full });
          return { output: `Opening ${full} in Editor…`, exitCode: 0 };
        }
        return { output: '', error: `open: not found: ${arg}`, exitCode: 1 };
      }

      case 'download': {
        const target = rest[0] ? resolve(rest[0]) : ctx.cwd;
        if (vfs.isDir(target)) {
          const count = await vfs.downloadZipToDevice(target);
          return { output: `Saved ZIP archive (${count} files) to your device downloads.`, exitCode: 0 };
        }
        vfs.downloadFileToDevice(target);
        return { output: `Saved ${basenameOf(target)} to your device downloads.`, exitCode: 0 };
      }

      case 'zip': {
        const target = rest[0] ? resolve(rest[0]) : ctx.cwd;
        const count = await vfs.downloadZipToDevice(target);
        return { output: `Exported ${count} file(s) from ${target} as ZIP to device storage.`, exitCode: 0 };
      }

      case 'upload': {
        if (!rest[0]) return { output: '', error: 'usage: upload <path>', exitCode: 1 };
        const full = resolve(rest[0]);
        const st = vfs.stat(full);
        if (!st || st.type !== 'file') return { output: '', error: `upload: file not found: ${full}`, exitCode: 1 };
        const bytes = vfs.readBytes(full);
        const blob = new Blob(
          [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
          { type: st.mime }
        );
        const asset = await uploadBlobToCloudinary(blob, st.name, ctx.cloudinaryConfig, full);
        ctx.onCloudinaryUploaded?.(asset);
        return {
          output: `Uploaded to Cloudinary BYOV!\nURL: ${asset.secureUrl}\nPublic ID: ${asset.publicId}`,
          exitCode: 0,
        };
      }

      case 'curl': {
        const url = rest.find((a) => !a.startsWith('-'));
        if (!url) return { output: '', error: 'usage: curl <url>', exitCode: 1 };
        if (!navigator.onLine) return { output: '', error: 'curl: device is offline', exitCode: 1 };
        const r = await fetch(url);
        const text = await r.text();
        return { output: text.slice(0, 8000), exitCode: r.ok ? 0 : 1 };
      }

      default:
        return {
          output: '',
          error: `${cmd}: command not found (type "help" for available commands)`,
          exitCode: 127,
        };
    }
  } catch (err) {
    return {
      output: '',
      error: err instanceof Error ? err.message : String(err),
      exitCode: 1,
    };
  }
}
