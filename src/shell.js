// A small POSIX-ish shell over the VFS: pipes, redirection, quoting, globbing.
// Used both by the terminal panel and by the agent's `shell` tool.

import { normPath, joinPath, dirnameOf, basenameOf, fmtBytes } from "./vfs.js";
import { createNpm, parseSpec } from "./packages.js";

const NPM_USAGE = "usage: npm <command>\n" +
  "  npm install [pkg[@ver] ...]   install (no arguments = everything in package.json)\n" +
  "  npm install -g <pkg>          install globally (requirable from anywhere)\n" +
  "  npm install <tarball-url>     install from a URL (e.g. one you uploaded)\n" +
  "  npm remove <pkg ...>          delete it from node_modules\n" +
  "  npm list                      what is installed\n" +
  "  npm view <pkg>[@ver]          ask the registry without installing\n" +
  "  npm run [script]              list scripts, or run one from package.json\n" +
  "Flags: -g/--global  -D/--save-dev  -f/--force  -E/--save-exact  --no-save\n" +
  "Packages land in ./node_modules on this machine's own filesystem; the sandbox\n" +
  "can then `require()` them. -g installs into the machine-wide /node_modules.\n" +
  "`pkg` is an alias for npm (Termux-style): `pkg install <name>` works like\n" +
  "`npm install -g <name>` so the command is on PATH right away.\n";

// A global install goes here (the root node_modules the sandbox's require() falls
// back to from any directory), and a package's `bin` scripts get a launcher in
// /usr/bin, which is on the shell's PATH — so `npm install -g cowsay` then
// `cowsay hi` actually runs it (see `exec` / runExternal below).
const GLOBAL_MODULES = "/node_modules";
const BIN_DIR = "/usr/bin";

// After a global install, write a launcher into /usr/bin for every `bin` a
// globally-installed package declares. The launcher requires the real file from
// where it lives, so the program's own relative requires still resolve.
// `onlyNames` limits the scan to freshly-installed packages, so installing a
// library with no bins (dayjs) does not re-announce every command already on
// PATH (cowsay) as if it were new.
function linkBins(vfs, onlyNames){
  const out = [];
  let names = [];
  try {
    names = vfs.list(GLOBAL_MODULES).filter(e => e.type === "dir").map(e => e.name);
    if (onlyNames && onlyNames.length) {
      const want = new Set(onlyNames.map(n => String(n).split("/").pop()));
      names = names.filter(n => want.has(n) || want.has(String(n).split("/").pop()));
    }
  } catch(e){ return out; }
  for (const name of names) {
    let pj = null;
    try { pj = JSON.parse(vfs.readText(GLOBAL_MODULES + "/" + name + "/package.json")); } catch(e){ continue; }
    if (!pj || !pj.bin) continue;
    const bins = typeof pj.bin === "string" ? { [(pj.name || name).replace(/^@[^/]+\//, "")]: pj.bin } : pj.bin;
    for (const binName of Object.keys(bins || {})) {
      const rel = String(bins[binName]).replace(/^\.?\//, "");
      const src = GLOBAL_MODULES + "/" + name + "/" + rel;
      if (!vfs.isFile(src)) continue;
      try {
        vfs.write(BIN_DIR + "/" + binName, "#!/usr/bin/env node\nrequire(" + JSON.stringify(src) + ");\n");
        out.push(binName);
      } catch(e){}
    }
  }
  return out;
}

// package.json is how npm remembers what a project wants, so installing with a
// name adds it there — that is the whole point of `npm install` with no args.
async function saveDeps(vfs, dir, specs, field, removeNames){
  if (!vfs || (!specs.length && !(removeNames && removeNames.length))) return;
  const path = joinPath(dir, "package.json");
  let pj = null;
  try { pj = JSON.parse(vfs.readText(path)); } catch(e){ pj = null; }
  if (!pj || typeof pj !== "object") pj = { name: basenameOf(dir) || "machine", version: "1.0.0", private: true };
  if (specs.length) {
    const key = field || "dependencies";
    pj[key] = pj[key] || {};
    for (const s of specs) {
      const sp = parseSpec(s);
      if (!sp.name) continue;
      pj[key][sp.name] = sp.range && sp.range !== "latest" ? sp.range : "*";
    }
  }
  if (removeNames && removeNames.length) {
    for (const key of ["dependencies", "devDependencies"]) {
      if (!pj[key]) continue;
      for (const n of removeNames) delete pj[key][n];
    }
  }
  try { await vfs.write(path, JSON.stringify(pj, null, 2) + "\n"); } catch(e){}
}

export function tokenize(line){
  const out = [];
  let cur = "", quote = null, esc = false, has = false;
  const push = () => { if (has) { out.push(cur); cur = ""; has = false; } };
  const s = String(line);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (esc) { cur += ch; esc = false; has = true; continue; }
    if (ch === "\\" && quote !== "'") { esc = true; continue; }
    if (quote) { if (ch === quote) quote = null; else { cur += ch; has = true; } continue; }
    if (ch === "'" || ch === '"') { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { push(); continue; }
    if (ch === "|" || ch === ">" || ch === "<" || ch === "&" || ch === ";") {
      push();
      const two = s.slice(i, i + 2);
      if (two === ">>" || two === "&&" || two === "||") { out.push(two); i++; }
      else out.push(ch);
      continue;
    }
    cur += ch; has = true;
  }
  push();
  return out;
}

export function unescapeArg(s){
  return String(s).replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\r/g, "\r").replace(/\\\\/g, "\\");
}

function expandVars(arg, env, lastCode){
  return String(arg).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*|[0-9]+)\}|\$([A-Za-z_][A-Za-z0-9_]*|\?|[0-9]+)/g, (m, braced, plain) => {
    const name = braced || plain;
    if (name === "?") return String(lastCode == null ? 0 : lastCode);
    const v = env ? env[name] : undefined;
    return v == null ? "" : String(v);
  });
}

function evalTest(args, shell, vfs){
  const a = args || [];
  if (!a.length) return false;
  const P = x => shell.resolve(x);
  const num = x => { const n = Number(x); return Number.isNaN(n) ? 0 : n; };
  if (a.length === 1) return !!a[0] && a[0] !== "0";
  if (a.length === 2) {
    const op = a[0], v = a[1];
    if (op === "-e") return vfs.exists(P(v));
    if (op === "-f") return vfs.isFile(P(v));
    if (op === "-d") return vfs.isDir(P(v));
    if (op === "-s") { const st = vfs.exists(P(v)) ? vfs.stat(P(v)) : null; return !!(st && st.size > 0); }
    if (op === "-z") return String(v) === "";
    if (op === "-n") return String(v) !== "";
    if (op === "!") return !(v && v !== "0");
    return false;
  }
  if (a.length === 3) {
    const l = a[0], op = a[1], r = a[2];
    if (op === "=" || op === "==") return l === r;
    if (op === "!=") return l !== r;
    if (op === "-eq") return num(l) === num(r);
    if (op === "-ne") return num(l) !== num(r);
    if (op === "-lt") return num(l) < num(r);
    if (op === "-le") return num(l) <= num(r);
    if (op === "-gt") return num(l) > num(r);
    if (op === "-ge") return num(l) >= num(r);
    return false;
  }
  return false;
}

// "-la" -> ["-l","-a"], leaves "-n5" and "--long" alone
function unpackFlags(args){
  const out = [];
  for (const a of args) {
    if (/^-[a-zA-Z]{2,}$/.test(a)) { for (const c of a.slice(1)) out.push("-" + c); }
    else out.push(a);
  }
  return out;
}
function has(args, ...names){
  let found = false;
  for (let i = args.length - 1; i >= 0; i--) {
    if (names.includes(args[i])) { args.splice(i, 1); found = true; }
  }
  return found;
}
// value flag: `-n 20` or `-n20`; returns null when absent, true-value never
function val(args, name){
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name) {
      const v = args[i + 1];
      args.splice(i, 2);
      return v == null ? "" : v;
    }
    if (args[i].startsWith(name) && args[i].length > name.length && !/^--/.test(args[i])) {
      const v = args[i].slice(name.length);
      args.splice(i, 1);
      return v;
    }
  }
  return null;
}
function lines(s){ return String(s == null ? "" : s).replace(/\n$/, "").split("\n"); }
// `-n 20`, `-n20`, `-20` and a bare `20` all mean a line count. `head -3 file`
// is what people actually type, and it used to be read as a filename — which is
// one of the ways a command "just doesn't work".
function lineCount(args){
  let n = null;
  const v = val(args, "-n");
  if (v != null && /^\d+$/.test(String(v).trim())) n = +String(v).trim();
  if (n == null) {
    const i = args.findIndex(a => /^-\d+$/.test(a));
    if (i >= 0) n = +args.splice(i, 1)[0].slice(1);
  }
  if (n == null && args[0] && /^\d+$/.test(args[0])) n = +args.shift();
  if (n == null || isNaN(n)) n = 10;
  return n;
}
function expandTr(s){
  s = unescapeArg(s);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i + 1] === "-" && i + 2 < s.length) {
      const a = s.charCodeAt(i), b = s.charCodeAt(i + 2);
      if (a <= b) { for (let c = a; c <= b; c++) out += String.fromCharCode(c); i += 2; continue; }
    }
    out += s[i];
  }
  return out;
}
function pad(s, n){ s = String(s); return s.length >= n ? s : " ".repeat(n - s.length) + s; }
function padR(s, n){ s = String(s); return s.length >= n ? s : s + " ".repeat(n - s.length); }
function nLines(s){ return s ? String(s).split("\n").length : 0; }

export function createShell(deps){
  const vfs = deps.vfs;
  const ctx = deps.ctx || {};
  const shell = {
    cwd: "/",
    env: { USER: "user", HOME: "/", SHELL: "/bin/lapse-sh", PWD: "/", PATH: "/usr/bin:/usr/local/bin:/bin" },
    history: [],

    resolve(p, base){
      const cwd = base || shell.cwd;
      if (p == null || p === "") return cwd;
      p = String(p);
      if (p === "~") return "/";
      if (p === "-") return shell.env.OLDPWD || "/";
      if (p.startsWith("/")) return normPath(p);
      return normPath(cwd + "/" + p);
    },

    async run(line, opts){
      opts = opts || {};
      line = String(line == null ? "" : line);
      if (line.trim()) shell.history.push(line.trim());
      let tokens;
      try { tokens = tokenize(line); } catch(e){ return { stdout: "", stderr: "parse error\n", code: 1, cwd: shell.cwd }; }
      if (!tokens.length) return { stdout: "", stderr: "", code: 0, cwd: shell.cwd };

      // split into command groups on ; && ||
      const groups = [[]], ops = [];
      for (const t of tokens) {
        if (t === ";" || t === "&&" || t === "||") { ops.push(t); groups.push([]); }
        else groups[groups.length - 1].push(t);
      }

      let stdout = "", stderr = "", code = 0;
      for (let g = 0; g < groups.length; g++) {
        const prev = g === 0 ? null : ops[g - 1];
        if (prev === "&&" && code !== 0) continue;
        if (prev === "||" && code === 0) continue;
        let grp = groups[g];
        if (!grp.length) continue;
        // NAME=value sets a variable; `NAME=value cmd` runs cmd with it set, the
        // way a real shell does. Scripts need this to be worth anything.
        const asg = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(grp[0]);
        if (asg) {
          shell.env[asg[1]] = expandVars(asg[2], shell.env, code);
          if (grp.length === 1) continue;
          grp = grp.slice(1);
        }
        const res = await shell.pipeline(grp, opts.stdin != null ? String(opts.stdin) : "", code);
        stdout += res.stdout; stderr += res.stderr; code = res.code;
        if (res.clear) return { stdout: "", stderr: "", code: 0, clear: true, cwd: shell.cwd };
      }
      return { stdout, stderr, code, cwd: shell.cwd };
    },

    async pipeline(tokens, initialStdin, prevCode){
      const stages = [[]];
      for (const t of tokens) {
        if (t === "|") stages.push([]);
        else stages[stages.length - 1].push(t);
      }
      let stdin = initialStdin || "";
      let stdout = "", stderr = "", code = 0;
      const ex = (a) => (a == null ? a : expandVars(a, shell.env, code));
      for (let i = 0; i < stages.length; i++) {
        const stage = (stages[i][0] === "test" || stages[i][0] === "[") ? stages[i].slice() : unpackFlags(stages[i]);
        let redir = null, append = false, inFile = null, errRedir = null, errAppend = false, merge = false;
        for (let j = 0; j < stage.length; j++) {
          if (stage[j] === "2" && (stage[j + 1] === ">" || stage[j + 1] === ">>")) {
            const two = stage[j + 1] === ">>";
            const a = stage[j + 2], b = stage[j + 3];
            if (a === "&1" || (a === "&" && b === "1")) { merge = true; stage.splice(j, a === "&1" ? 3 : 4); j--; continue; }
            errRedir = ex(a || null); errAppend = two; stage.splice(j, 3); j--; continue;
          }
          if (stage[j] === "<") { inFile = ex(stage[j + 1] || null); stage.splice(j, 2); j--; continue; }
          if (stage[j] === ">") { redir = ex(stage[j + 1] || null); append = false; stage.splice(j, 3); break; }
          if (stage[j] === ">>") { redir = ex(stage[j + 1] || null); append = true; stage.splice(j, 3); break; }
        }
        let stageStdin = stdin;
        if (inFile != null) {
          const src = shell.resolve(inFile);
          if (!vfs.exists(src)) { stderr += "sh: " + src + ": no such file\n"; code = 1; continue; }
          stageStdin = vfs.readText(src);
        }
        const res = await shell.exec(stage.map(a => expandVars(a, shell.env, prevCode)), stageStdin);
        stdout = res.stdout; stderr = res.stderr; code = res.code;
        if (res.clear) return { stdout: "", stderr: "", code: 0, clear: true };
        if (merge) { stdout = stdout + stderr; stderr = ""; }
        if (errRedir != null) {
          try {
            const t = shell.resolve(errRedir);
            if (t === "/dev/null") stderr = "";
            else if (t === "/dev/stdout") { stdout = stdout + stderr; stderr = ""; }
            else { if (errAppend && vfs.exists(t)) await vfs.append(t, stderr); else await vfs.write(t, stderr); stderr = ""; }
          } catch(e){ /* keep stderr */ }
        }
        if (redir != null) {
          try {
            const target = shell.resolve(redir);
            if (target === "/dev/stdout") { /* already going to stdout */ }
            else {
              if (append && vfs.exists(target)) await vfs.append(target, stdout);
              else await vfs.write(target, stdout);
              stdout = "";
            }
          } catch(e){ stderr += "redirect failed: " + e.message + "\n"; code = 1; }
        }
        stdin = stdout;
      }
      return { stdout, stderr, code };
    },

    async exec(argv, stdin){
      if (!argv.length) return { stdout: "", stderr: "", code: 0 };
      const name = argv[0];
      const fn = COMMANDS[name];
      if (!fn) {
        // Not a builtin: it may be a program installed from npm (`npm install -g
        // cowsay` writes a launcher into /usr/bin). Run it in the sandbox.
        const ext = await runExternal(name, argv.slice(1));
        if (ext) return ext;
        return { stdout: "", stderr: name + ": command not found (try `help`; install a command with `npm install -g <package>`)\n", code: 127 };
      }
      try {
        const r = await fn({ args: argv.slice(1), stdin: stdin || "", shell, vfs, ctx }) || {};
        if (r.clear) return { stdout: "", stderr: "", code: 0, clear: true };
        return { stdout: r.stdout == null ? "" : String(r.stdout), stderr: r.stderr || "", code: r.code == null ? 0 : r.code };
      } catch(e){
        return { stdout: "", stderr: name + ": " + (e && e.message ? e.message : String(e)) + "\n", code: 1 };
      }
    }
  };

  // A command that is not a builtin may be a program installed from npm. Look it
  // up on PATH (and in ./node_modules/.bin, the way npm links a project's own
  // bins) and, if it is there, run it in the sandbox so its require()/process
  // work. Returns null when there is no such program, so the caller can say
  // "command not found".
  async function runExternal(name, args){
    if (!ctx.runJs || /[\/\\]/.test(name)) return null;
    const dirs = String(shell.env.PATH || "").split(":").filter(Boolean);
    dirs.unshift(shell.cwd + "/node_modules/.bin");
    let file = null;
    for (const d of dirs) {
      const p = normPath(d + "/" + name);
      if (vfs.isFile(p)) { file = p; break; }
    }
    if (!file) return null;
    let code = "";
    try { code = vfs.readText(file); } catch(e){ return null; }
    code = code.replace(/^#![^\n]*\n?/, "");   // a shebang is not JavaScript
    const logs = [];
    let r = null;
    try {
      r = await ctx.runJs(code, {
        cwd: dirnameOf(file),
        args: {},
        argv: [name].concat(args),
        env: shell.env,
        maxBytes: 12 * 1024 * 1024,
        onLog: (line) => logs.push(line)
      });
    } catch(e){
      return { stdout: logs.length ? logs.join("\n") + "\n" : "", stderr: name + ": " + ((e && e.message) || e) + "\n", code: 1 };
    }
    const text = (r && r.logs && r.logs.length ? r.logs : logs).join("\n");
    if (r && r.error) {
      const ec = r.exitCode != null ? r.exitCode : 1;
      return ec === 0
        ? { stdout: text ? text + "\n" : "", stderr: "", code: 0 }
        : { stdout: "", stderr: name + ": " + r.error + "\n", code: ec };
    }
    return { stdout: text ? text + "\n" : "", stderr: "", code: 0 };
  }

  function expand(args, base){
    const out = [];
    for (const a of args) {
      if (/[*?]/.test(a)) {
        const dir = a.startsWith("/") ? dirnameOf(a) : (base != null ? base : shell.cwd);
        const pat = a.startsWith("/") ? basenameOf(a) : a;
        const hits = vfs.find(pat, dir);
        if (hits.length) { for (const h of hits) out.push(h.path); continue; }
      }
      out.push(a);
    }
    return out;
  }
  function longLine(st){
    const date = new Date(st.mtime || Date.now()).toISOString().slice(0, 16).replace("T", " ");
    return (st.type === "dir" ? "drwxr-xr-x" : "-rw-r--r--") + "  " + padR(st.type === "dir" ? "-" : fmtBytes(st.size), 9) + " " + date + "  " + st.name + (st.type === "dir" ? "/" : "");
  }

  const COMMANDS = {
    async help(){
      return { stdout: "LapseAI shell — persistent virtual filesystem.\n\n" +
        Object.keys(COMMANDS).sort().join("  ") +
        "\n\nPipes (|), redirection (> >>), quotes, and * globs all work.\n" +
        "The filesystem is shared with the agent and the file explorer.\n" };
    },
    async pwd({ shell }){ return { stdout: shell.cwd + "\n" }; },
    async cd({ args, shell, vfs }){
      const target = shell.resolve(args[0] || "/");
      if (!vfs.exists(target)) return { stderr: "cd: no such directory: " + target + "\n", code: 1 };
      if (!vfs.isDir(target)) return { stderr: "cd: not a directory: " + target + "\n", code: 1 };
      shell.env.OLDPWD = shell.cwd;
      shell.cwd = target; shell.env.PWD = target;
      return {};
    },
    async ls({ args, shell, vfs }){
      const long = has(args, "-l", "--long");
      has(args, "-a", "--all");
      const rec = has(args, "-R");
      const rest = expand(args);
      const targets = rest.length ? rest.map(t => shell.resolve(t)) : [shell.cwd];
      const out = [];
      for (const t of targets) {
        const st = vfs.stat(t);
        if (!st) return { stderr: "ls: cannot access '" + t + "': no such file or directory\n", code: 2 };
        if (st.type === "file") { out.push(long ? longLine(st) : st.name); continue; }
        if (targets.length > 1) out.push(t + ":");
        if (rec) {
          out.push(long ? longLine(st) : t + "/");
          for (const f of vfs.listDeep(t, { filesOnly: false })) out.push(long ? longLine(f) : f.path);
        } else if (long) {
          vfs.list(t).forEach(k => out.push(longLine(k)));
        } else {
          const kids = vfs.list(t);
          if (kids.length) out.push(kids.map(k => k.name + (k.type === "dir" ? "/" : "")).join("   "));
        }
      }
      return { stdout: out.join("\n") + (out.length ? "\n" : "") };
    },
    async tree({ args, shell, vfs }){
      const depth = val(args, "-L");
      const target = shell.resolve(args[0] || ".");
      if (!vfs.exists(target)) return { stderr: "tree: " + target + ": no such directory\n", code: 1 };
      return { stdout: vfs.treeString(target, { maxDepth: depth ? +depth : 4 }) + "\n" };
    },
    async cat({ args, shell, vfs, ctx }){
      const numbered = has(args, "-n");
      args = expand(args);
      if (!args.length && ctx.readStdin != null) return { stdout: ctx.readStdin() };
      let out = "";
      for (const a of args) {
        const p = shell.resolve(a);
        if (!vfs.exists(p)) return { stderr: "cat: " + p + ": no such file\n", code: 1 };
        if (vfs.isDir(p)) return { stderr: "cat: " + p + ": is a directory\n", code: 1 };
        let text = vfs.readText(p);
        if (numbered) {
          const ls = text.split("\n");
          if (ls.length && ls[ls.length - 1] === "") ls.pop();
          text = ls.map((l, i) => pad(i + 1, 5) + "\t" + l).join("\n") + "\n";
        }
        out += text;
        if (!out.endsWith("\n")) out += "\n";
      }
      return { stdout: out };
    },
    async head({ args, shell, vfs, stdin }){
      const n = lineCount(args);
      if (!args.length) return { stdout: stdin ? lines(stdin).slice(0, n).join("\n") + "\n" : "" };
      const p = shell.resolve(args[0]);
      if (!vfs.exists(p)) return { stderr: "head: " + args[0] + ": no such file\n", code: 1 };
      if (vfs.isDir(p)) return { stderr: "head: " + args[0] + ": is a directory\n", code: 1 };
      return { stdout: lines(vfs.readText(p)).slice(0, n).join("\n") + "\n" };
    },
    async tail({ args, shell, vfs, stdin }){
      const n = lineCount(args);
      if (!args.length) return { stdout: stdin ? lines(stdin).slice(-n).join("\n") + "\n" : "" };
      const p = shell.resolve(args[0]);
      if (!vfs.exists(p)) return { stderr: "tail: " + args[0] + ": no such file\n", code: 1 };
      if (vfs.isDir(p)) return { stderr: "tail: " + args[0] + ": is a directory\n", code: 1 };
      return { stdout: lines(vfs.readText(p)).slice(-n).join("\n") + "\n" };
    },
    async wc({ args, shell, vfs, stdin }){
      const l = has(args, "-l"), w = has(args, "-w"), c = has(args, "-c");
      const sources = [];
      for (const a of expand(args)) {
        const p = shell.resolve(a);
        if (!vfs.exists(p)) return { stderr: "wc: " + p + ": no such file\n", code: 1 };
        if (vfs.isDir(p)) return { stderr: "wc: " + p + ": is a directory\n", code: 1 };
        sources.push({ name: a, text: vfs.readText(p) });
      }
      if (!sources.length) sources.push({ name: "", text: stdin });
      const out = sources.map(s => {
        const nl = nLines(s.text.endsWith("\n") ? s.text.slice(0, -1) : s.text);
        const nw = (s.text.match(/\S+/g) || []).length;
        const nc = s.text.length;
        const parts = [];
        if (l || (!l && !w && !c)) parts.push(nl);
        if (w || (!l && !w && !c)) parts.push(nw);
        if (c || (!l && !w && !c)) parts.push(nc);
        return parts.map(x => pad(x, 7)).join(" ") + (s.name ? " " + s.name : "");
      });
      return { stdout: out.join("\n") + "\n" };
    },
    async echo({ args }){
      return { stdout: args.join(" ").replace(/\\n/g, "\n").replace(/\\t/g, "\t") + "\n" };
    },
    async printf({ args }){
      const fmt = args.shift() || "";
      let i = 0;
      const out = fmt.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/%(s|d|f)/g, (m, k) => {
        const v = args[i++];
        if (v == null) return "";
        if (k === "d") return String(parseInt(v, 10) || 0);
        if (k === "f") return String(parseFloat(v) || 0);
        return v;
      });
      return { stdout: out };
    },
    async ":"(){ return {}; },
    async true(){ return {}; },
    async false(){ return { code: 1 }; },
    async test({ args, shell, vfs }){
      const ok = evalTest(args, shell, vfs);
      return { code: ok ? 0 : 1 };
    },
    async "["({ args, shell, vfs }){
      if (args[args.length - 1] === "]") args = args.slice(0, -1);
      const ok = evalTest(args, shell, vfs);
      return { code: ok ? 0 : 1 };
    },
    async mkdir({ args, shell, vfs }){
      has(args, "-p");
      args = expand(args);
      if (!args.length) return { stderr: "mkdir: missing operand\n", code: 1 };
      for (const a of args) await vfs.mkdir(shell.resolve(a));
      return {};
    },
    async touch({ args, shell, vfs }){
      for (const a of expand(args)) {
        const p = shell.resolve(a);
        if (!vfs.exists(p)) await vfs.write(p, "");
        else await vfs.write(p, vfs.readText(p));
      }
      return {};
    },
    async rm({ args, shell, vfs }){
      has(args, "-r", "-R");
      const force = has(args, "-f");
      args = expand(args);
      if (!args.length) return { stderr: "rm: missing operand\n", code: 1 };
      for (const a of args) {
        const p = shell.resolve(a);
        if (!vfs.exists(p)) { if (force) continue; return { stderr: "rm: cannot remove '" + p + "': no such file\n", code: 1 }; }
        await vfs.rm(p, { recursive: true });
      }
      return {};
    },
    async mv({ args, shell, vfs }){
      args = expand(args);
      if (args.length < 2) return { stderr: "mv: missing destination\n", code: 1 };
      const to = shell.resolve(args.pop());
      for (const a of args) await vfs.mv(shell.resolve(a), to);
      return {};
    },
    async cp({ args, shell, vfs }){
      has(args, "-r", "-R");
      args = expand(args);
      if (args.length < 2) return { stderr: "cp: missing destination\n", code: 1 };
      const to = shell.resolve(args.pop());
      for (const a of args) await vfs.cp(shell.resolve(a), to);
      return {};
    },
    async find({ args, shell, vfs }){
      let name = null, type = null, path = null;
      for (let i = 0; i < args.length; i++) {
        if (args[i] === "-name") { name = args[++i]; continue; }
        if (args[i] === "-type") { type = args[++i]; continue; }
        if (!path) path = args[i];
      }
      const root = shell.resolve(path || ".");
      const st = vfs.stat(root);
      if (!st) return { stderr: "find: '" + root + "': no such path\n", code: 1 };
      const rx = name ? new RegExp("^" + String(name).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i") : null;
      const all = [st].concat(st.type === "dir" ? vfs.listDeep(root, { filesOnly: false }) : []);
      const out = all.filter(n => {
        if (type === "f" && n.type !== "file") return false;
        if (type === "d" && n.type !== "dir") return false;
        if (rx && !rx.test(n.name)) return false;
        return true;
      }).map(n => n.path);
      return { stdout: out.join("\n") + (out.length ? "\n" : "") };
    },
    async grep({ args, shell, vfs, stdin }){
      const ins = has(args, "-i"), num = has(args, "-n"), rec = has(args, "-r", "-R"), inv = has(args, "-v"), only = has(args, "-o"), count = has(args, "-c");
      has(args, "-E", "-e", "-F", "-H", "-h");
      const pat = args.shift();
      if (pat == null) return { stderr: "grep: missing pattern\n", code: 1 };
      let rx;
      try { rx = new RegExp(pat, ins ? "ig" : "g"); }
      catch(e){ rx = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), ins ? "ig" : "g"); }
      const test = l => { rx.lastIndex = 0; return inv ? !rx.test(l) : rx.test(l); };
      const matches = l => {
        if (!test(l)) return [];
        if (!only) return [l];
        rx.lastIndex = 0;
        const out = []; let m;
        while ((m = rx.exec(l)) !== null) { out.push(m[0]); if (m.index === rx.lastIndex) rx.lastIndex++; }
        return out;
      };
      const scan = (text, prefix, name) => {
        const ls = String(text == null ? "" : text).split("\n");
        if (ls.length && ls[ls.length - 1] === "") ls.pop();
        let hits = 0, out = "";
        ls.forEach((l, i) => {
          for (const m of matches(l)) { hits++; if (!count) out += prefix + (num ? (i + 1) + ":" : "") + m + "\n"; }
        });
        if (count) return { out: (prefix ? name + ":" : "") + hits + "\n", hits };
        return { out, hits };
      };
      if (!args.length) { const r = scan(stdin, "", ""); return { stdout: r.out, code: r.hits ? 0 : 1 }; }
      let out = "", err = "", files = [];
      for (const a of expand(args)) {
        const p = shell.resolve(a);
        if (!vfs.exists(p)) { err += "grep: " + p + ": no such file\n"; continue; }
        if (vfs.isDir(p) || rec) files = files.concat(vfs.listDeep(p, { filesOnly: true }).map(f => f.path));
        else files.push(p);
      }
      const many = files.length > 1;
      let total = 0;
      for (const f of files) {
        let text; try { text = vfs.readText(f); } catch(e){ continue; }
        const r = scan(text, many ? f + ":" : "", f);
        out += r.out; total += r.hits;
      }
      return { stdout: out, stderr: err, code: (total || !err) ? 0 : 2 };
    },
    async sort({ args, stdin, vfs, shell }){
      const numeric = has(args, "-n"), rev = has(args, "-r"), uniq = has(args, "-u");
      const text = stdin || (args[0] ? vfs.readText(shell.resolve(args[0])) : "");
      let ls = lines(text).filter(l => l !== "");
      ls.sort(numeric ? (a, b) => parseFloat(a) - parseFloat(b) : (a, b) => a.localeCompare(b));
      if (uniq) ls = ls.filter((v, i) => i === 0 || v !== ls[i - 1]);
      if (rev) ls.reverse();
      return { stdout: ls.join("\n") + (ls.length ? "\n" : "") };
    },
    async uniq({ args, stdin }){
      const c = has(args, "-c");
      const out = [];
      let cur = null, n = 0;
      for (const l of lines(stdin)) {
        if (cur === null) { cur = l; n = 1; continue; }
        if (l === cur) { n++; continue; }
        out.push(c ? pad(n, 7) + cur : cur); cur = l; n = 1;
      }
      if (cur !== null) out.push(c ? pad(n, 7) + cur : cur);
      return { stdout: out.join("\n") };
    },
    async cut({ args, stdin, vfs, shell }){
      const d = val(args, "-d"); const f = val(args, "-f");
      const delim = d == null ? "\t" : d;
      const spec = (f == null ? "1" : f).split(",");
      const text = stdin || (args[0] ? vfs.readText(shell.resolve(args[0])) : "");
      const out = lines(text).map(l => {
        const parts = l.split(delim);
        const picked = [];
        for (const s of spec) {
          if (s.includes("-")) {
            const [a, b] = s.split("-").map(Number);
            for (let i = a; i <= (b || parts.length); i++) if (i >= 1 && i <= parts.length) picked.push(parts[i - 1]);
          } else if (+s >= 1 && +s <= parts.length) picked.push(parts[+s - 1]);
        }
        return picked.join(delim);
      });
      return { stdout: out.join("\n") };
    },
    async tr({ args, stdin }){
      const del = has(args, "-d");
      const from = args[0] == null ? null : expandTr(args[0]);
      let to = args[1] == null ? "" : expandTr(args[1]);
      if (from == null) return { stderr: "tr: missing operand\n", code: 1 };
      if (!del && to.length && to.length < from.length) to = to + to[to.length - 1].repeat(from.length - to.length);
      let out = "";
      for (const ch of stdin) {
        const i = from.indexOf(ch);
        if (del) { if (i === -1) out += ch; continue; }
        out += i === -1 ? ch : (to[i] != null ? to[i] : "");
      }
      return { stdout: out };
    },
    async sed({ args, stdin, vfs, shell }){
      const script = args.shift() || "";
      const m = script.match(/^s(.)(.*?)\1(.*?)\1(g?)$/);
      if (!m) return { stderr: "sed: only s/pattern/replacement/[g] is supported\n", code: 1 };
      let rx;
      try { rx = new RegExp(m[2], m[4] ? "g" : ""); } catch(e){ return { stderr: "sed: bad pattern\n", code: 1 }; }
      const text = args.length ? vfs.readText(shell.resolve(args[0])) : stdin;
      const out = text.replace(rx, m[3].replace(/\\n/g, "\n"));
      return { stdout: out.endsWith("\n") || !out ? out : out + "\n" };
    },
    async jq({ args, stdin, vfs, shell }){
      const expr = args.shift() || ".";
      const compact = has(args, "-c");
      const text = args.length ? vfs.readText(shell.resolve(args[0])) : stdin;
      let data;
      try { data = JSON.parse(text); } catch(e){ return { stderr: "jq: invalid JSON: " + e.message + "\n", code: 1 }; }
      let v;
      try { v = jqEval(expr, data); } catch(e){ return { stderr: "jq: " + e.message + "\n", code: 1 }; }
      return { stdout: (compact ? JSON.stringify(v) : JSON.stringify(v, null, 2)) + "\n" };
    },
    async du({ args, shell, vfs }){
      const target = shell.resolve(args[0] || ".");
      const files = vfs.listDeep(target, { filesOnly: true }).sort((a, b) => b.size - a.size);
      const rows = files.slice(0, 40).map(f => padR(fmtBytes(f.size), 10) + " " + f.path);
      const total = files.reduce((a, f) => a + f.size, 0);
      return { stdout: rows.join("\n") + (rows.length ? "\n" : "") + padR(fmtBytes(total), 10) + " total (" + files.length + " files)\n" };
    },
    async df({ vfs }){
      const s = vfs.size();
      return { stdout: "Filesystem  Used        Files\nvfs         " + padR(fmtBytes(s.bytes), 12) + s.files + "\n" };
    },
    async which({ args, shell, vfs }){
      // Builtins live in /bin, installed programs live on PATH (and in the
      // project's own node_modules/.bin). `which cowsay` must find a global
      // install, otherwise the terminal looks broken right after a good install.
      const out = [];
      const pathDirs = String(shell.env.PATH || "").split(":").filter(Boolean);
      for (const a of args) {
        if (COMMANDS[a]) { out.push("/bin/" + a); continue; }
        if (/[\/\\]/.test(a)) continue;
        let found = "";
        const dirs = [shell.cwd + "/node_modules/.bin"].concat(pathDirs);
        for (const d of dirs) {
          try { if (vfs.isFile(normPath(d + "/" + a))) { found = normPath(d + "/" + a); break; } } catch(e){}
        }
        if (found) out.push(found);
      }
      if (!out.length) return { stdout: "", stderr: args.length ? "which: no " + args[0] + " in PATH\n" : "", code: args.length ? 1 : 0 };
      return { stdout: out.join("\n") + "\n" };
    },
    async whoami(){ return { stdout: "user\n" }; },
    async export({ args, shell }){
      if (!args.length) return { stdout: Object.keys(shell.env).sort().map(k => "export " + k + "=" + shell.env[k]).join("\n") + "\n" };
      const out = [];
      for (const a of args) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/.exec(a);
        if (!m) { out.push("export: " + a + ": not a valid name\n"); continue; }
        shell.env[m[1]] = m[2] === undefined ? (shell.env[m[1]] == null ? "" : shell.env[m[1]]) : expandVars(m[2], shell.env, 0);
      }
      return out.length ? { stderr: out.join(""), code: 1 } : {};
    },
    async unset({ args, shell }){
      for (const a of args) delete shell.env[a];
      return {};
    },
    async uname(){ return { stdout: "LapseAI-sh 1.0 (web)\n" }; },
    async date(){ return { stdout: new Date().toString() + "\n" }; },
    async env({ shell }){
      return { stdout: Object.entries(shell.env).map(([k, v]) => k + "=" + v).join("\n") + "\n" };
    },
    async seq({ args }){
      const nums = args.map(Number).filter(n => !isNaN(n));
      let start = 1, end = 1, step = 1;
      if (nums.length === 1) end = nums[0];
      else if (nums.length === 2) { start = nums[0]; end = nums[1]; }
      else if (nums.length >= 3) { start = nums[0]; step = nums[1]; end = nums[2]; }
      if (!step) step = 1;
      const out = [];
      for (let i = start; step > 0 ? i <= end : i >= end; i += step) { out.push(i); if (out.length > 100000) break; }
      return { stdout: out.join("\n") + "\n" };
    },
    async rev({ stdin }){ return { stdout: lines(stdin).map(l => [...l].reverse().join("")).join("\n") }; },
    async nl({ stdin }){ return { stdout: lines(stdin).map((l, i) => pad(i + 1, 6) + "\t" + l).join("\n") }; },
    async tac({ stdin }){ return { stdout: lines(stdin).reverse().join("\n") }; },
    async tee({ args, stdin, shell, vfs }){
      const append = has(args, "-a");
      for (const a of args) {
        const p = shell.resolve(a);
        if (append && vfs.exists(p)) await vfs.append(p, stdin);
        else await vfs.write(p, stdin);
      }
      return { stdout: stdin };
    },
    async basename({ args }){ return { stdout: args.map(a => basenameOf(a)).join("\n") + "\n" }; },
    async dirname({ args }){ return { stdout: args.map(a => dirnameOf(a)).join("\n") + "\n" }; },
    async realpath({ args, shell }){ return { stdout: args.map(a => shell.resolve(a)).join("\n") + "\n" }; },
    async clear(){ return { clear: true }; },
    async exit(){ return {}; },
    async notimplemented({ args }){
      return { stderr: (args[0] || "command") + ": not implemented — use `js -e` for arbitrary computation\n", code: 1 };
    },
    async curl(o){ return fetchish(o, { binary: false }); },
    async wget(o){ return fetchish(o, { binary: true }); },
    // ---------------------------------------------------------------- packages
    // `npm install lodash` really installs it: the registry's tarball is pulled,
    // unpacked, and written to node_modules in this machine's filesystem. See
    // packages.js — and note that a directory and a file land in the same place,
    // so the editor, the file manager and the sandbox's require() all see it.
    async npm(o){
      const { args, shell, vfs, ctx } = o;
      const cwd = shell.cwd;
      // `npm`, `npm --help` and `npm -h` show usage — they are not an install
      // with zero packages. This used to fall through to install and answer
      // "nothing to install", which reads as "npm is broken".
      const rawHelp = args.some(a => a === "-h" || a === "--help");
      if (!args.length || rawHelp) {
        // `npm install --help` still means help, but `npm install lodash --help`
        // almost certainly means "install lodash" with a stray flag — only
        // short-circuit when there is no package-looking arg alongside the flag.
        const hasPkg = args.some(a => a && a.charAt(0) !== "-" && a.toLowerCase() !== "help");
        if (!hasPkg) return { stdout: NPM_USAGE };
      }
      // Parse the flags ourselves, and never let one reach the resolver. They
      // used to be handed straight to `npm.install` along with the package
      // names, so `npm install -g lodash` asked the registry for a package
      // called "-g" and came back "npm: HTTP 404" — which is what "the terminal
      // doesn't work for npm installs" looked like from the outside. A flag is
      // not a package. (Only the long spellings used to be filtered, which is
      // why `--save-dev` worked and `-D` did not.)
      const flags = { global: false, dev: false, force: false, save: true, exact: false };
      const opt = {};
      const pos = [];
      const BOOL = {
        "-g": "global", "--global": "global",
        "-D": "dev", "--save-dev": "dev", "--dev": "dev",
        "-S": "save", "--save": "save",
        "-E": "exact", "--save-exact": "exact",
        "-f": "force", "--force": "force"
      };
      const SWALLOW = ["--production", "-P", "--save-prod", "--quiet", "-q", "--silent", "-s",
        "--yes", "-y", "--no-audit", "--no-fund", "--audit", "--fund", "--legacy-peer-deps",
        "--legacy-bundling", "--color", "--no-color", "--progress", "--no-progress", "--verbose",
        "--json", "--parseable", "--optional", "--no-optional", "--ignore-scripts",
        "--no-ignore-scripts", "--package-lock", "--no-package-lock", "--dry-run",
        "-h", "--help"];
      const VALUED = { "--registry": "registry", "--prefix": "prefix", "--as": "as", "--omit": "omit", "--include": "include" };
      for (let i = 0; i < args.length; i++) {
        const a = String(args[i]);
        if (a === "--no-save") { flags.save = false; continue; }
        if (BOOL[a]) { flags[BOOL[a]] = true; continue; }
        if (SWALLOW.indexOf(a) >= 0) continue;
        const eq = /^(--[A-Za-z-]+)=(.*)$/.exec(a);
        if (eq && VALUED[eq[1]]) { opt[VALUED[eq[1]]] = eq[2]; continue; }
        if (VALUED[a]) { const v = args[i + 1]; i++; opt[VALUED[a]] = v == null ? "" : String(v); continue; }
        if (a.length > 1 && a.charAt(0) === "-") continue;   // an unknown flag is still not a package
        pos.push(a);
      }
      const dev = flags.dev, force = flags.force, asName = opt.as || "", global = flags.global;
      const sub = (pos[0] || "install").toLowerCase();
      const rest = pos.slice(1);
      // A global install lands in the machine-wide /node_modules — the last place
      // the sandbox's require() looks — so `npm install -g x` makes x requirable
      // from anywhere, the way a global install should. A local install lands in
      // ./node_modules, like npm's.
      const modules = global ? null : joinPath(cwd, "node_modules");
      const npm = createNpm({
        fetchish: (url) => ctx.fetchish ? ctx.fetchish(url) : Promise.resolve({ error: "network unavailable" }),
        vfs,
        modules,
        registry: opt.registry || "",
        log: (m) => { try { if (ctx.log) ctx.log(m); } catch(e){} }
      });
      const where = global ? GLOBAL_MODULES : modules;
      try {
        if (sub === "help" || sub === "-h" || sub === "--help") return { stdout: NPM_USAGE };
        if (sub === "install" || sub === "i" || sub === "add" || sub === "update" || sub === "up") {
          const r = await npm.install(rest, { force, as: asName });
          if (!global && flags.save && rest.length && !/^https?:/i.test(rest[0])) {
            await saveDeps(vfs, cwd, r.installed.filter(e => !e.unchanged).map(e => e.name + "@^" + e.version), dev ? "devDependencies" : "dependencies");
          }
          const list = r.installed.map(e => "  " + (e.unchanged ? "✓ " : "+ ") + e.name + "@" + e.version + (e.unchanged ? " (already there)" : "  " + e.files + " files, " + fmtBytes(e.bytes)));
          const bins = global ? linkBins(vfs) : [];
          return { stdout: "installed " + r.installed.length + " package" + (r.installed.length === 1 ? "" : "s") +
            (global ? " globally" : " in " + modules) + "\n" + list.join("\n") + "\n" +
            (bins.length ? "commands now on PATH: " + bins.join(", ") + " (try `" + bins[0] + " --help`)\n" : "") +
            (global ? "" : "\nTip: `npm install -g <pkg>` puts its commands on PATH everywhere; `pkg install <pkg>` does the same.\n") };
        }
        if (sub === "remove" || sub === "uninstall" || sub === "rm" || sub === "r") {
          if (!rest.length) return { stderr: "usage: npm remove <package...>\n", code: 1 };
          const gone = await npm.remove(rest);
          if (!global) await saveDeps(vfs, cwd, [], "", rest);
          return { stdout: gone.length ? "removed " + gone.join(" ") + "\n" : "nothing to remove\n" };
        }
        if (sub === "list" || sub === "ls" || sub === "all") {
          const rows = await npm.list();
          // A local `npm list` that says "no packages" right after a global
          // install reads as broken. Show both trees when listing locally.
          if (global) {
            if (!rows.length) return { stdout: "no global packages installed — `npm install -g <name>`\n" };
            return { stdout: where + "\n" + rows.map(p => "  " + p.name + "@" + p.version + (p.deps ? "  (" + p.deps + " deps)" : "")).join("\n") + "\n" };
          }
          let out = "";
          if (!rows.length) out += "no local packages in " + modules + " — `npm install <name>`\n";
          else out += modules + "\n" + rows.map(p => "  " + p.name + "@" + p.version + (p.deps ? "  (" + p.deps + " deps)" : "")).join("\n") + "\n";
          try {
            const gNpm = createNpm({ fetchish: (url) => ctx.fetchish ? ctx.fetchish(url) : Promise.resolve({ error: "network unavailable" }), vfs, modules: null, registry: opt.registry || "", log: () => {} });
            const gRows = await gNpm.list();
            if (gRows.length) out += "\nglobal " + GLOBAL_MODULES + "\n" + gRows.slice(0, 30).map(p => "  " + p.name + "@" + p.version).join("\n") + "\n";
          } catch(e){}
          return { stdout: out };
        }
        if (sub === "view" || sub === "info" || sub === "show") {
          if (!rest.length) return { stderr: "usage: npm view <package>[@version]\n", code: 1 };
          const spec = parseSpec(rest[0]);
          const v = await npm.view(spec.name, spec.range);
          const out = [v.name + "@" + v.version];
          if (v.description) out.push(v.description);
          if (v.license) out.push("license: " + v.license);
          if (v.homepage) out.push("homepage: " + v.homepage);
          if (v.unpackedSize) out.push("unpacked: " + fmtBytes(v.unpackedSize));
          const deps = Object.entries(v.dependencies || {});
          out.push("dependencies: " + (deps.length ? deps.map(([k, r]) => k + "@" + r).join(", ") : "none"));
          out.push("tarball: " + v.tarball);
          return { stdout: out.join("\n") + "\n" };
        }
        if (sub === "run" || sub === "run-script") {
          const pkgPath = joinPath(cwd, "package.json");
          let pj = null;
          try { pj = JSON.parse(vfs.readText(pkgPath)); } catch(e){ pj = null; }
          if (!pj) return { stderr: "npm: no package.json in " + cwd + "\n", code: 1 };
          const scripts = pj.scripts || {};
          const name = rest[0];
          if (!name) {
            const keys = Object.keys(scripts);
            return { stdout: "scripts in " + pkgPath + ":\n" + (keys.length ? keys.map(k => "  " + k + "  —  " + scripts[k]).join("\n") : "  (none)") + "\n" };
          }
          const cmd = scripts[name];
          if (!cmd) return { stderr: "npm: no script \"" + name + "\" in " + pkgPath + "\n", code: 1 };
          const r = await shell.run(cmd, {});
          return { stdout: "> " + cmd + "\n" + r.stdout, stderr: r.stderr, code: r.code };
        }
        return { stderr: "npm: unknown command \"" + sub + "\"\n" + NPM_USAGE, code: 1 };
      } catch(e){
        return { stderr: "npm: " + ((e && e.message) || e) + "\n", code: 1 };
      }
    },
    // Give a file on this machine a public URL (or a whole directory, zipped).
    async upload(o){
      const { args, shell, vfs, ctx } = o;
      if (!ctx.upload) return { stderr: "upload: no upload service in this build\n", code: 1 };
      const daysArg = val(args, "-d") || val(args, "--days") || val(args, "--expires");
      const days = +daysArg || 0;
      const rest = expand(args).filter(a => !/^-/.test(a));
      const target = rest[0];
      if (!target) return { stderr: "usage: upload <file|dir> [-d days]\n  a directory is zipped first; the URL is public\n", code: 1 };
      const p = shell.resolve(target);
      const st = vfs.stat(p);
      if (!st) return { stderr: "upload: " + p + ": no such path\n", code: 1 };
      const opts = days > 0 ? { expires: Date.now() + days * 86400000 } : {};
      try {
        let payload, name = basenameOf(p);
        if (st.type === "dir") {
          if (!ctx.zip) return { stderr: "upload: cannot zip a directory in this build\n", code: 1 };
          const bag = {};
          bag[name + "/"] = new Uint8Array(0);
          for (const f of vfs.listDeep(p, { filesOnly: true })) bag[f.path.slice(p.length + 1)] = vfs.readBytes(f.path);
          const bytes = await ctx.zip(bag);
          payload = new Blob([bytes], { type: "application/zip" });
          name += ".zip";
        } else {
          payload = new Blob([vfs.readBytes(p)], { type: st.mime || "application/octet-stream" });
        }
        const r = await ctx.upload(payload, opts);
        if (!r || r.error) return { stderr: "upload failed: " + ((r && r.error) || "no response") + "\n", code: 1 };
        return { stdout: (r.url || "") + "\n" +
          (r.deletionUrl ? "delete: " + r.deletionUrl + "\n" : "") +
          (st.type === "dir" ? name + " (zipped)" : name) + " · " + fmtBytes(payload.size) + "\n" };
      } catch(e){
        return { stderr: "upload: " + ((e && e.message) || e) + "\n", code: 1 };
      }
    },
    async open({ args, shell, vfs, ctx }){
      if (!ctx.openPage) return { stderr: "open: unavailable\n", code: 1 };
      const url = args.find(a => /^https?:\/\//.test(a));
      if (!url) return { stderr: "open: missing url\n", code: 1 };
      const r = await ctx.openPage(url);
      if (r.error) return { stderr: "open: " + r.error + "\n", code: 1 };
      return { stdout: r.text.slice(0, 200000) + "\n" };
    },
    async zip({ args, shell, vfs, ctx }){
      let out = null;
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "-o") { out = args[++i]; continue; }
        if (/^-/.test(a)) continue;
        if (!/\.zip$/i.test(a)) { rest.push(a); continue; }
        if (!out) out = a; else rest.push(a);
      }
      if (!out && rest.length > 1 && /\.zip$/i.test(rest[rest.length - 1])) out = rest.pop();
      if (!out) return { stderr: "usage: zip [-r] archive.zip path...\n", code: 1 };
      const targets = expand(rest);
      if (!targets.length) return { stderr: "zip: nothing to add\n", code: 1 };
      const files = {};
      for (const a of targets) {
        const p = shell.resolve(a);
        const st = vfs.stat(p);
        if (!st) return { stderr: "zip: " + p + ": no such path\n", code: 1 };
        if (st.type === "dir") {
          files[p.replace(/^\//, "") + "/"] = new Uint8Array(0);
          for (const f of vfs.listDeep(p, { filesOnly: true })) files[f.path.replace(/^\//, "")] = vfs.readBytes(f.path);
        } else {
          files[p.replace(/^\//, "")] = vfs.readBytes(p);
        }
      }
      let bytes;
      try { bytes = await ctx.zip(files); }
      catch(e){ return { stderr: "zip: " + e.message + "\n", code: 1 }; }
      await vfs.write(shell.resolve(out), bytes, { mime: "application/zip" });
      return { stdout: "added " + Object.keys(files).length + " entries to " + shell.resolve(out) + " (" + fmtBytes(bytes.length) + ")\n" +
        Object.keys(files).map(f => "  " + f).join("\n") + "\n" };
    },
    async unzip({ args, shell, vfs, ctx }){
      const listOnly = has(args, "-l");
      has(args, "-o", "-q", "-n");
      const d = val(args, "-d");
      const file = args.shift();
      if (!file) return { stderr: "usage: unzip file.zip [-d dir] [-l]\n", code: 1 };
      const src = shell.resolve(file);
      if (!vfs.exists(src)) return { stderr: "unzip: " + src + ": no such file\n", code: 1 };
      const entries = await ctx.unzip(vfs.readBytes(src));
      if (listOnly) return { stdout: entries.map(e => padR(fmtBytes(e.bytes.length), 10) + " " + e.name).join("\n") + "\n" };
      const dest = shell.resolve(d || ".");
      let n = 0, skipped = 0;
      for (const e of entries) {
        if (e.name.endsWith("/")) { await vfs.mkdir(joinPath(dest, e.name)); continue; }
        try { await vfs.write(joinPath(dest, e.name), e.bytes); n++; }
        catch(err){ skipped++; }
      }
      return { stdout: "extracted " + n + " files to " + dest + (skipped ? " (" + skipped + " skipped: too large)" : "") + "\n" };
    },
    async js({ args, shell, vfs, ctx, stdin }){
      if (!ctx.runJs) return { stderr: "js: runtime unavailable\n", code: 1 };
      let code = "";
      const e = val(args, "-e");
      if (e != null) code = e;
      else if (args[0]) {
        const p = shell.resolve(args[0]);
        if (!vfs.exists(p)) return { stderr: "js: " + p + ": no such file\n", code: 1 };
        code = vfs.readText(p);
      } else code = stdin;
      const r = await ctx.runJs(code, { cwd: shell.cwd });
      let out = (r.logs || []).join("\n");
      if (out && !out.endsWith("\n")) out += "\n";
      if (r.error) return { stdout: out, stderr: "Error: " + r.error + "\n", code: 1 };
      if (r.result !== undefined && r.result !== null) out += "=> " + r.result + "\n";
      return { stdout: out };
    },
    // A real shell can run a script file, so this one can too: line by line, in
    // the same shell (so cd/export keep working), with $1.. and $# set, in a
    // subshell as far as cwd is concerned, and `-e` to stop at the first failure.
    async sh({ args, shell, vfs }){
      const stopOnErr = has(args, "-e");
      const file = args.shift();
      if (!file) return { stderr: "usage: sh [-e] script.sh [args...]\n", code: 1 };
      const p = shell.resolve(file);
      if (!vfs.exists(p) || vfs.isDir(p)) return { stderr: "sh: " + p + ": no such file\n", code: 1 };
      const argv = args.slice();
      const saved = {};
      const setenv = (k, v) => { if (!(k in saved)) saved[k] = shell.env[k]; if (v === undefined) delete shell.env[k]; else shell.env[k] = v; };
      argv.forEach((a, i) => setenv(String(i + 1), a));
      setenv("0", p); setenv("#", String(argv.length));
      const cwd = shell.cwd;
      const parts = [];
      let code = 0;
      for (const raw of vfs.readText(p).split("\n")) {
        const line = raw.replace(/\r$/, "").trim();
        if (!line || line.startsWith("#")) continue;
        parts.push("$ " + line + "\n");
        const r = await shell.run(line);
        code = r.code ? r.code : 0;
        if (r.stdout) parts.push(r.stdout.endsWith("\n") ? r.stdout : r.stdout + "\n");
        if (r.stderr) parts.push("[stderr] " + r.stderr);
        if (r.clear || (r.code && stopOnErr)) break;
      }
     for (const k of Object.keys(saved)) setenv(k, saved[k]);
     return { stdout: parts.join(""), stderr: "", code, cwd };
    },
    // .exe files: inspect them, and say plainly what can run where. DOS MZ
    // programs run in the Runner app (js-dos); Win32 PE files cannot run in a
    // browser — the Runner shows their headers, imports and strings instead.
    async exe({ args, shell, vfs }){
      const sub = String(args[0] || "help").toLowerCase();
      const rest = args.slice(1);
      const usage = "usage: exe <info|strings|run> <file.exe>\n  exe info file.exe     headers, sections, imports\n  exe strings file.exe  readable text inside the binary\n  exe run file.exe      how to run it (DOS runs in the Runner app)\n";
      if (!rest.length && (sub === "help" || sub === "-h" || sub === "--help" || sub === "help")) return { stdout: usage };
      if (sub !== "info" && sub !== "strings" && sub !== "run") return { stderr: usage, code: 1 };
      const p = shell.resolve(rest[0] || "");
      if (!rest[0]) return { stderr: usage, code: 1 };
      if (!vfs.exists(p)) return { stderr: "exe: " + p + ": no such file\n", code: 1 };
      if (vfs.isDir(p)) return { stderr: "exe: " + p + ": is a directory\n", code: 1 };
      let bytes = null;
      try { bytes = vfs.readBytes(p); }
      catch(e){ return { stderr: "exe: cannot read " + p + "\n", code: 1 }; }
      const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const { parseExe, formatExeInfo, extractStrings } = await import("./exe.js");
      let info = null;
      try { info = parseExe(arr); }
      catch(e){ return { stderr: "exe: " + p + ": " + ((e && e.message) || e) + "\n", code: 1 }; }
      if (sub === "info") return { stdout: formatExeInfo(info, p) + "\n" };
      if (sub === "strings") {
        const strs = info.strings && info.strings.length ? info.strings : extractStrings(arr, 120);
        if (!strs.length) return { stdout: "(no readable strings)\n" };
        return { stdout: strs.join("\n") + "\n" };
      }
      if (info.kind === "pe") {
        return { stdout: formatExeInfo(info, p) + "\n\nThis is a Windows (Win32) program, and a browser cannot run Win32 code.\nOpen it in Files (double-click) to inspect it in the Runner app: headers, imports, strings.\nTo actually run it you need Windows or Wine — copy it to a Windows machine.\nDOS (.com / DOS .exe) programs are different: those DO run in the Runner app.\n" };
      }
      return { stdout: formatExeInfo(info, p) + "\n\nDOS program — open it in Files (double-click) or with `open` to run it in the Runner app.\n" };
    },
    // What this machine can do: builtins, installed npm packages, and where
    // the desktop Tools app lives. `help` lists names; `tools` says what is
    // actually installed and runnable right now.
    async tools({ args, shell, vfs }){
      const names = Object.keys(COMMANDS).sort();
      const locals = [];
      const globals = [];
      try {
        if (vfs.isDir(shell.cwd + "/node_modules")) {
          for (const e of vfs.list(shell.cwd + "/node_modules")) if (e.type === "dir") locals.push(e.name);
        }
      } catch(e){}
      try {
        if (vfs.isDir("/node_modules")) {
          for (const e of vfs.list("/node_modules")) if (e.type === "dir") globals.push(e.name);
        }
      } catch(e){}
      const a = String(args[0] || "").toLowerCase();
      if (a === "bins" || a === "bin") {
        const bins = [];
        try {
          if (vfs.isDir("/usr/bin")) for (const e of vfs.list("/usr/bin")) if (e.type === "file") bins.push(e.name);
        } catch(e){}
        return { stdout: "commands on PATH (/usr/bin):\n" + (bins.length ? bins.sort().join("  ") + "\n" : "(none — `npm install -g <pkg>` puts commands here)\n") };
      }
      let out = "shell builtins (" + names.length + "):\n" + names.join("  ") + "\n\n";
      out += "local node_modules (" + locals.length + "): " + (locals.length ? locals.sort().slice(0, 40).join("  ") + "\n" : "(none in " + shell.cwd + ")\n");
      out += "global /node_modules (" + globals.length + "): " + (globals.length ? globals.sort().slice(0, 40).join("  ") + "\n" : "(none — try `npm install -g cowsay`)\n");
      out += "\nTip: the desktop Tools app (start menu) shows the same lists with buttons.\n";
      return { stdout: out };
    },
  };
  // People (and models) type `node file.js` far more often than `js file.js`.
  COMMANDS.node = COMMANDS.js;
  COMMANDS.bash = COMMANDS.sh;
  COMMANDS.source = COMMANDS.sh;
  COMMANDS.toolbox = COMMANDS.tools;
  // Termux-style package manager: `pkg install <name>` just works. It is npm
  // underneath, defaulting to a global install so the program lands on PATH
  // immediately. `pkg update` / `pkg upgrade` refresh what is installed.
  COMMANDS.pkg = async function (o) {
    const a = (o.args || []).slice();
    const sub = String(a[0] || "help").toLowerCase();
    if (!a.length || sub === "help" || sub === "-h" || sub === "--help") {
      return { stdout: "usage: pkg <command>\n  pkg install [pkg...]   install packages (global, on PATH)\n  pkg remove <pkg...>      uninstall\n  pkg list                 what is installed\n  pkg view <pkg>           registry info\n  pkg update|upgrade       update everything installed here\n  pkg help                 this text\n\n`pkg` is npm with a global default. `npm` works too — see `npm --help`.\n" };
    }
    if (sub === "update" || sub === "upgrade") {
      const hasG = a.some(x => x === "-g" || x === "--global");
      const rest = [sub === "update" ? "update" : "update"].concat(a.slice(1));
      if (!hasG) rest.unshift("-g");
      return COMMANDS.npm({ args: rest, shell: o.shell, vfs: o.vfs, ctx: o.ctx });
    }
    if (sub === "install" || sub === "i" || sub === "add" || sub === "remove" || sub === "uninstall" || sub === "rm" || sub === "r" || sub === "list" || sub === "ls" || sub === "view" || sub === "info" || sub === "show") {
      const hasScope = a.some(x => x === "-g" || x === "--global" || x === "--local");
      const mapped = a.slice();
      // Default to global so `pkg install cowsay` then `cowsay hi` works from
      // any directory — the thing a newcomer expects. Pass --local for a
      // project-local ./node_modules install instead.
      if (!hasScope) {
        const at = 1;
        mapped.splice(at, 0, "-g");
      } else {
        const li = mapped.indexOf("--local");
        if (li !== -1) mapped.splice(li, 1);
      }
      return COMMANDS.npm({ args: mapped, shell: o.shell, vfs: o.vfs, ctx: o.ctx });
    }
    // `pkg <name>` shorthand — treat it as `pkg install <name>`.
    if (!String(a[0]).startsWith("-")) {
      return COMMANDS.npm({ args: ["install", "-g"].concat(a), shell: o.shell, vfs: o.vfs, ctx: o.ctx });
    }
    return COMMANDS.npm({ args: a, shell: o.shell, vfs: o.vfs, ctx: o.ctx });
  };

  async function fetchish({ args, shell, vfs, ctx }, o){
    const save = val(args, "-o");
    const url = args.find(a => /^https?:\/\//.test(a) || /^[\w.-]+\.[a-z]{2,}\//i.test(a));
    if (!url) return { stderr: "missing url\n", code: 1 };
    if (!ctx.fetchish) return { stderr: "network unavailable\n", code: 1 };
    const full = /^https?:/.test(url) ? url : "https://" + url;
    const r = await ctx.fetchish(full, { binary: o.binary || !!save });
    if (r.error) return { stderr: "fetch failed: " + r.error + "\n", code: 1 };
    if (save) {
      const payload = r.bytes != null && (o.binary || !r.textOk) ? r.bytes : r.text;
      await vfs.write(shell.resolve(save), payload);
      const size = typeof payload === "string" ? payload.length : payload.length;
      return { stdout: "saved " + shell.resolve(save) + " (" + fmtBytes(size) + ")\n" };
    }
    if (o.binary) return { stderr: "wget: use -o FILE to save binary data\n", code: 1 };
    return { stdout: r.text || "" };
  }
  return shell;
}

export function jqEval(expr, data){
  expr = String(expr).trim();
  if (expr === "." || expr === "") return data;
  const segs = expr.replace(/^\./, "").split(/\.(?![^\[]*\])/).filter(Boolean);
  let cur = data;
  for (const seg of segs) {
    const m = seg.match(/^([^\[\]]*)((\[[^\]]*\])*)$/);
    if (!m) throw new Error("cannot parse: " + seg);
    if (m[1]) cur = cur == null ? cur : cur[m[1]];
    for (const ix of (m[2].match(/\[[^\]]*\]/g) || [])) {
      const inner = ix.slice(1, -1).replace(/^["']|["']$/g, "");
      cur = cur == null ? cur : cur[/^\d+$/.test(inner) ? +inner : inner];
    }
  }
  if (cur === undefined) throw new Error("no value for " + expr);
  return cur;
}
