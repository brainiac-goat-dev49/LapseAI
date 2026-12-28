// Sandboxed JS execution: a throwaway module Worker with a text-file snapshot of
// the VFS. console.* is captured and streamed back live; changed/created files
// are streamed back too. The worker is terminated on timeout, so runaway code
// cannot freeze the page.

const WORKER_SRC = `
(function(){
  var FILES = {}, CWD = '/', DIRS = ['/'], ARGV = [], ENV = {};
  function norm(p) {
    p = String(p == null ? '' : p).replace(/\\\\/g, '/');
    if (!p) p = CWD;
    if (p.charAt(0) !== '/') p = (CWD === '/' ? '' : CWD) + '/' + p;
    var out = [];
    p.split('/').forEach(function (s) { if (!s || s === '.') return; if (s === '..') { out.pop(); return; } out.push(s); });
    return '/' + out.join('/');
  }
  function safeStringify(v, d) {
    try { return JSON.stringify(v, function (k, x) { return typeof x === 'function' ? '[function]' : x; }, d ? 0 : 2); }
    catch (e) { try { return String(v); } catch (e2) { return '[unserializable]'; } }
  }
  function fmt(v, d) {
    if (typeof v === 'string') return d ? JSON.stringify(v) : v;
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
    if (typeof v === 'function') return '[function ' + (v.name || 'anonymous') + ']';
    if (v instanceof Error) return v.name + ': ' + v.message;
    if (v instanceof Map) return 'Map(' + v.size + ') ' + safeStringify(Array.from(v.entries()));
    if (v instanceof Set) return 'Set(' + v.size + ') ' + safeStringify(Array.from(v.values()));
    if (v && v.byteLength !== undefined && typeof v.length === 'number' && typeof v !== 'string') {
      return v.constructor.name + '(' + v.length + ') [' + Array.prototype.slice.call(v, 0, 40).join(', ') + (v.length > 40 ? ', ...' : '') + ']';
    }
    return safeStringify(v);
  }
  var LOGS = [], ID = null;
  function send(type, payload) { try { self.postMessage(Object.assign({ type: type, id: ID }, payload)); } catch (e) {} }
  function emit(line) {
    LOGS.push(line);
    if (LOGS.length > 2000) LOGS.shift();
    send('log', { text: line });
  }
  console.log = console.info = console.debug = function () { emit(Array.prototype.map.call(arguments, function (a) { return fmt(a); }).join(' ')); };
  console.warn = function () { emit('[warn] ' + Array.prototype.map.call(arguments, function (a) { return fmt(a); }).join(' ')); };
  console.error = function () { emit('[error] ' + Array.prototype.map.call(arguments, function (a) { return fmt(a); }).join(' ')); };
  console.table = function (rows) {
    if (!Array.isArray(rows)) { emit(fmt(rows)); return; }
    var keys = Object.keys(rows[0] || {});
    emit(keys.join(' | '));
    rows.forEach(function (r) { emit(keys.map(function (k) { return String(r[k]); }).join(' | ')); });
  };
  var fs = {
    cwd: function () { return CWD; },
    exists: function (p) { var k = norm(p); return Object.prototype.hasOwnProperty.call(FILES, k) || DIRS.indexOf(k) !== -1; },
    readFile: function (p) { var k = norm(p); if (!Object.prototype.hasOwnProperty.call(FILES, k)) throw new Error('ENOENT: ' + k); return FILES[k]; },
    readJSON: function (p) { return JSON.parse(fs.readFile(p)); },
    writeFile: function (p, c) { var k = norm(p); FILES[k] = (typeof c === 'string' ? c : JSON.stringify(c, null, 2)); send('fs', { path: k, text: FILES[k] }); return k; },
    writeJSON: function (p, o) { return fs.writeFile(p, JSON.stringify(o, null, 2)); },
    append: function (p, c) { var k = norm(p); FILES[k] = (FILES[k] || '') + c; send('fs', { path: k, text: FILES[k] }); return k; },
    delete: function (p) { delete FILES[norm(p)]; },
    mkdir: function (p) { DIRS.push(norm(p)); },
    list: function (dir) {
      var d = norm(dir || '.');
      var pre = d === '/' ? '/' : d + '/';
      var out = [];
      Object.keys(FILES).forEach(function (k) {
        if (k.indexOf(pre) !== 0) return;
        var rest = k.slice(pre.length);
        if (!rest) return;
        if (rest.indexOf('/') !== -1) { var head = rest.split('/')[0] + '/'; if (out.indexOf(head) === -1) out.push(head); return; }
        out.push(rest);
      });
      return out.sort();
    },
    files: function () { return Object.keys(FILES); }
  };
  // Node-ish aliases so code written for node usually just works.
  fs.readFileSync = fs.readFile; fs.writeFileSync = fs.writeFile; fs.appendFileSync = fs.append;  fs.existsSync = fs.exists; fs.mkdirSync = fs.mkdir; fs.readdirSync = fs.list;
  fs.unlinkSync = fs.delete; fs.rmSync = fs.delete; fs.rmdirSync = fs.delete;
  fs.statSync = function (p) {
    var k = norm(p);
    if (Object.prototype.hasOwnProperty.call(FILES, k)) return { path: k, size: FILES[k].length, isFile: function () { return true; }, isDirectory: function () { return false; } };
    if (DIRS.indexOf(k) !== -1) return { path: k, size: 0, isFile: function () { return false; }, isDirectory: function () { return true; } };
    throw new Error('ENOENT: ' + k);
  };
  fs.renameSync = function (a, b) { var k = norm(a), t = norm(b); if (!Object.prototype.hasOwnProperty.call(FILES, k)) throw new Error('ENOENT: ' + k); FILES[t] = FILES[k]; delete FILES[k]; send('fs', { path: t, text: FILES[t] }); };
  // Friendly aliases — these are the names models reach for first.
  fs.readText = fs.readTextFile = fs.readFile;
  fs.writeText = fs.writeTextFile = fs.writeFile;
  fs.readDir = fs.list;
  // ------------------------------------------------------------- require()
  // Installed packages. The shell command "npm install lodash" writes real files
  // into /node_modules/lodash; this is the resolver and the CommonJS loader that
  // makes require('lodash') work here, walking up node_modules the way node does.
  var MODS = {};
  // The node standard library, installed by the prelude glued in front of this
  // worker (see src/sandbox-builtins.js). Built-ins win over node_modules, the
  // way node itself resolves them.
  var BUILTINS = (function(){
    var mk = globalThis.__lapseBuiltins;
    if (!mk) return {};
    try { return mk({ files: function(){ return FILES; }, dirs: function(){ return DIRS; }, cwd: function(){ return CWD; }, norm: norm, fmt: fmt, log: emit, fs: fs, argv: function(){ return ARGV; }, env: function(){ return ENV; } }); }
    catch (e) { return {}; }
  })();
  // A package that only ships ESM cannot be require()d; say so plainly instead of
  // letting the model stare at "Unexpected token 'export'".
  function esmOnly(dir){
    var pj = FILES[norm(dir + '/package.json')];
    if (!pj) return false;
    try {
      var p = JSON.parse(pj);
      if (p.type !== 'module') return false;
      var main = String(p.main || '');
      return !(main && main.slice(-4) !== '.mjs');
    } catch (e) { return false; }
  }
 // /a/node_modules/@scope/pkg/lib/x.js -> /a/node_modules/@scope/pkg
 // (regex literals with slashes are avoided in here: this whole file body has
 // already been through a template literal, which eats the backslashes)
  // A file installed from npm often starts with a hashbang (#!/usr/bin/env node).
  // That line is fine as a file but it is not valid inside new Function / the
  // AsyncFunction body the sandbox compiles, where it parses as a broken regex
  // and every globally-installed command fails with "Invalid regular expression
  // flags". Strip it before compiling. String ops only — no regex with slashes.
  function stripHashbang(src){
    src = String(src == null ? '' : src);
    if (src.charCodeAt(0) === 35 && src.charCodeAt(1) === 33) {
      var nl = src.indexOf(String.fromCharCode(10));
      return nl === -1 ? '' : src.slice(nl + 1);
    }
    return src;
  }
  function pkgDirOf(path){
    var parts = String(path).split('/');
    var i = parts.lastIndexOf('node_modules');
    if (i === -1) return null;
    var take = (parts[i + 1] && parts[i + 1].charAt(0) === '@') ? i + 3 : i + 2;
    return parts.slice(0, take).join('/') || null;
  }
  function tryFile(base){
    var cands = [base, base + '.js', base + '.json', base + '/index.js', base + '/index.json'];
    for (var i = 0; i < cands.length; i++) {
      var c = norm(cands[i]);
      if (Object.prototype.hasOwnProperty.call(FILES, c)) return c;
    }
    var pj = FILES[norm(base + '/package.json')];
    if (pj) {
      try {
        var p = JSON.parse(pj);
        var m = p.main || (typeof p.exports === 'string' ? p.exports : null) || 'index.js';
        return tryFile(norm(base + '/' + m));
      } catch (e) {}
    }
    return null;
  }
  function parentDir(p){ var i = String(p).lastIndexOf('/'); return i <= 0 ? '/' : String(p).slice(0, i); }
  function isJson(p){ return String(p).slice(-5).toLowerCase() === '.json'; }
  // Modern packages describe their entry points with package.json "exports"
  // ("csv-parse/sync" -> ./dist/cjs/sync.cjs). Resolve that first, the way node
  // does, then fall back to plain path guessing.
  function pkgDirOf2(spec, fromDir){
    var parts = String(spec).split('/');
    var name = parts[0].charAt(0) === '@' ? parts.slice(0, 2).join('/') : parts[0];
    var d = fromDir || '/';
    for (;;) {
      var cand = norm((d === '/' ? '' : d) + '/node_modules/' + name);
      if (Object.prototype.hasOwnProperty.call(FILES, norm(cand + '/package.json'))) return { dir: cand, name: name };
      if (d === '/' || !d) break;
      d = parentDir(d);
    }
    var top = norm('/node_modules/' + name);
    if (Object.prototype.hasOwnProperty.call(FILES, norm(top + '/package.json'))) return { dir: top, name: name };
    return null;
  }
  // Pick the CommonJS-most condition out of an exports entry.
  function condPick(v){
    if (typeof v === 'string') return v;
    if (!v || typeof v !== 'object') return null;
    var order = ['require', 'node', 'default', 'browser', 'import'];
    for (var i = 0; i < order.length; i++) {
      if (Object.prototype.hasOwnProperty.call(v, order[i])) { var r = condPick(v[order[i]]); if (r) return r; }
    }
    return null;
  }
  function exportsTarget(pkg, sub){
    var pj = FILES[norm(pkg.dir + '/package.json')];
    if (!pj) return null;
    var exp; try { exp = JSON.parse(pj).exports; } catch (e) { return null; }
    if (!exp) return null;
    var key = sub ? './' + sub : '.';
    if (typeof exp === 'string') return sub ? null : exp;
    if (Object.prototype.hasOwnProperty.call(exp, key)) return condPick(exp[key]);
    var keys = Object.keys(exp);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], star = k.indexOf('*');
      if (star === -1) continue;
      var head = k.slice(0, star), tail = k.slice(star + 1);
      if (key.indexOf(head) !== 0) continue;
      if (tail && key.slice(-tail.length) !== tail) continue;
      var rest = key.slice(head.length, tail ? key.length - tail.length : key.length);
      var tgt = condPick(exp[k]);
      if (tgt) return tgt.split('*').join(rest);
    }
    return null;
  }
  function exportsFor(spec, fromDir){
    var pkg = pkgDirOf2(spec, fromDir);
    if (!pkg) return null;
    var sub = spec.length > pkg.name.length ? spec.slice(pkg.name.length + 1) : '';
    var t = exportsTarget(pkg, sub);
    if (!t) return null;
    var rel = t.indexOf('./') === 0 ? t.slice(2) : t;
    return tryFile(norm((pkg.dir === '/' ? '' : pkg.dir) + '/' + rel));
  }
  function resolveRequest(spec, fromDir){
    spec = String(spec);
    if (spec.charAt(0) === '.') return tryFile(norm((fromDir === '/' ? '' : fromDir) + '/' + spec));
    if (spec.charAt(0) === '/') return tryFile(norm(spec));
    var viaExports = exportsFor(spec, fromDir);
    if (viaExports) return viaExports;
    var d = fromDir || '/';
    for (;;) {
      var hit = tryFile(norm((d === '/' ? '' : d) + '/node_modules/' + spec));
      if (hit) return hit;
      if (d === '/' || !d) break;
      d = parentDir(d);
    }
    return tryFile(norm('/node_modules/' + spec));
  }
  function makeRequire(fromDir){
    function req(spec){
      var name = String(spec).replace(/^node:/, '');
      if (Object.prototype.hasOwnProperty.call(BUILTINS, name)) return BUILTINS[name];
      var key = fromDir + '|' + name;
      if (Object.prototype.hasOwnProperty.call(MODS, key)) return MODS[key].exports;
      var path = resolveRequest(name, fromDir);
      if (!path) throw new Error("Cannot find module '" + name + "' — run npm install " + name + " in the shell first (installed packages live in node_modules)");
      var dir = parentDir(path);
      if (esmOnly(pkgDirOf(path) || dir)) {
        throw new Error("cannot require('" + name + "'): the installed copy is ESM-only (package.json says type: module), and require() only loads CommonJS — install an older major that ships CommonJS (e.g. " + name.split('/').pop() + "@4)");
      }
      var mod = { exports: {}, id: path, filename: path };
      MODS[key] = mod;
      if (isJson(path)) { mod.exports = JSON.parse(FILES[path]); return mod.exports; }
      var src = stripHashbang(FILES[path]);
      var fn = new Function('exports', 'require', 'module', '__filename', '__dirname', src);
      try { fn(mod.exports, makeRequire(dir), mod, path, dir); }
      catch (e) {
        if (/Unexpected token '?export|Cannot use import statement/.test(String(e && e.message))) {
          throw new Error("cannot require('" + name + "'): it is an ES module, and require() only loads CommonJS — try npm install " + name.split('/').pop() + "@4 for a CommonJS build");
        }
        throw e;
      }
      return mod.exports;
    }
    req.resolve = function (spec) { return resolveRequest(spec, fromDir); };
    req.cache = MODS;
    return req;
  }
  self.onmessage = async function (ev) {
    var d = ev.data || {};
    if (d.type !== 'run') return;
    FILES = {}; Object.keys(d.files || {}).forEach(function (k) { FILES[norm(k)] = d.files[k]; });
    DIRS = d.dirs || ['/'];
    CWD = d.cwd || '/';
    ARGV = d.argv || [];
    ENV = d.env || {};
    LOGS = [];
    var id = d.id;
    ID = id;
    try {
      var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      var req = makeRequire(CWD);
      try { globalThis.require = req; } catch (e) {}
      var fn = new AsyncFunction('fs', 'log', 'args', 'require', stripHashbang(d.code));
      var result = await fn(fs, function () { emit(Array.prototype.map.call(arguments, function (a) { return fmt(a); }).join(' ')); }, d.args || {}, req);
      send('done', { id: id, logs: LOGS, result: result === undefined ? undefined : String(fmt(result)), files: FILES, dirs: DIRS });
    } catch (e) {
      send('done', { id: id, logs: LOGS, error: (e && e.message) ? ((e.name || 'Error') + ': ' + e.message) : String(e), exitCode: (e && e.exitCode != null) ? e.exitCode : null, files: FILES, dirs: DIRS });
    }
  };
})();
`;

// The node standard-library shims live in src/sandbox-builtins.js as ordinary
// source (so a human can read and edit them) and are fetched as TEXT here, then
// glued in front of the worker below. If the fetch fails the sandbox still runs
// — it just has no built-ins for installed packages to require().
const BUILTINS_URL = new URL("./sandbox-builtins.js", import.meta.url).href;
let builtinsP = null;
function loadBuiltins(){
  return (builtinsP = builtinsP || fetch(BUILTINS_URL)
    .then((r) => (r.ok ? r.text() : ""))
    .catch(() => ""));
}

// fflate is preloaded inside the worker so zlib's sync API can be honest.
const WORKER_PRELUDE = "\nimport{gunzipSync,deflateSync,inflateSync,gzipSync,zipSync,unzipSync}from'https://esm.sh/fflate@0.8.2';\n" +
  "globalThis.__lapseFflate={gunzipSync,deflateSync,inflateSync,gzipSync,zipSync,unzipSync};\n";

export function createRunner(){
  let worker = null, seq = 0, blobUrl = null;
  const pending = new Map();

  async function ensure(){
    if (worker) return worker;
    if (!blobUrl) {
      const builtins = await loadBuiltins();
      blobUrl = URL.createObjectURL(new Blob([WORKER_PRELUDE, builtins, WORKER_SRC], { type: "text/javascript" }));
    }
    worker = new Worker(blobUrl, { type: "module" });
    worker.onmessage = (e) => {
      const msg = e.data || {};
      const p = pending.get(msg.id);
      if (msg.type === "log") { if (p && p.onLog) p.onLog(msg.text); return; }
      if (msg.type === "fs") { if (p && p.onFile) p.onFile(msg.path, msg.text); return; }
      if (msg.type === "done" && p) { pending.delete(msg.id); p.resolve(msg); }
    };
    worker.onerror = (e) => {
      const err = { error: "worker crashed: " + (e && e.message ? e.message : "the sandbox worker failed to start") };
      for (const [, p] of pending) p.resolve(err);
      pending.clear();
      try { worker.terminate(); } catch(e2){}
      worker = null;
    };
    return worker;
  }

  async function run(code, o){
    o = o || {};
    const w = await ensure();
    const id = ++seq;
    const timeout = o.timeoutMs || 20000;
    return await new Promise((resolve) => {
      let timer = null;
      const finish = (v) => { clearTimeout(timer); pending.delete(id); resolve(v); };
      pending.set(id, { resolve: finish, onLog: o.onLog, onFile: o.onFile });
      timer = setTimeout(() => {
        pending.delete(id);
        try { w.terminate(); } catch(e){}
        worker = null;
        resolve({ error: "timeout: killed after " + timeout + "ms", logs: [], killed: true, files: {} });
      }, timeout);
      try {
        w.postMessage({
          type: "run", id, code: String(code == null ? "" : code),
          files: o.files || {}, dirs: o.dirs || ["/"], cwd: o.cwd || "/", args: o.args || null,
          argv: o.argv || [], env: o.env || {}
        });
      } catch(e){ finish({ error: "could not post to worker: " + e.message, logs: [], files: {} }); }
    });
  }

  run.dispose = function(){ try { if (worker) worker.terminate(); } catch(e){} worker = null; };
  return run;
}
