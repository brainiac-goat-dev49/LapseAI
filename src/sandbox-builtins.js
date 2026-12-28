// Node built-ins for the run_js sandbox.
//
// This file is NOT imported as a module. src/runtime.js fetches its text and
// glues it in front of the sandbox worker's source, so the worker sees these
// functions and installs the result as its require() table. So: no export, no
// import here — plain code that attaches one function to globalThis at the end.
//
// Why it exists: `npm install` puts real packages on the machine, and real
// packages were written for node and reach for node's standard library. This is
// that library, as much of it as a browser can honestly provide —
// path / os / events / util / assert / process / url / querystring /
// string_decoder / buffer / stream / zlib / crypto / fs — with clear errors for
// the parts that cannot exist here (sockets, child processes, vm).
//
// ctx = { files(), dirs(), cwd(), norm(p), fmt(v), log(line), fs, send(type,payload) }

const START = Date.now();

globalThis.__lapseBuiltins = function makeBuiltins(ctx) {
  const TE = new TextEncoder();
  const TD = new TextDecoder();
  const files = ctx.files;
  const cwdOf = ctx.cwd;
  const norm = ctx.norm;
  const log = ctx.log || function () {};
  // argv/env belong to the run, not the worker, so they are read lazily — one
  // worker is reused for every execution (see runtime.js).
  const argvOf = ctx.argv || function () { return []; };
  const envOf = ctx.env || function () { return {}; };
  const asString = (b) => typeof b === "string" ? b : TD.decode(b);

  // ------------------------------------------------------------------ errors
  function err(code, msg) {
    const e = new Error(msg);
    e.code = code;
    return e;
  }

  // ------------------------------------------------------------------- path
  const path = (function () {
    const sep = "/";
    const isAbs = (p) => String(p).charAt(0) === "/";
    function normalize(p) {
      p = String(p == null ? "" : p).replace(/\\/g, "/");
      const abs = isAbs(p);
      const out = [];
      for (const part of p.split("/")) {
        if (!part || part === ".") continue;
        if (part === "..") { if (out.length && out[out.length - 1] !== "..") out.pop(); else if (!abs) out.push(".."); continue; }
        out.push(part);
      }
      const s = out.join("/");
      return (abs ? "/" : "") + s || (abs ? "/" : ".");
    }
    function join() {
      const parts = Array.prototype.filter.call(arguments, (p) => p !== undefined && p !== null && p !== "");
      if (!parts.length) return ".";
      return normalize(parts.join("/"));
    }
    function resolve() {
      let out = "";
      for (let i = arguments.length - 1; i >= 0; i--) {
        const p = String(arguments[i] == null ? "" : arguments[i]);
        if (!p) continue;
        out = out ? p + "/" + out : p;
        if (isAbs(p)) return normalize(out);
      }
      return normalize((cwdOf() || "/") + "/" + out);
    }
    function dirname(p) {
      p = String(p);
      if (!p) return ".";
      const i = p.lastIndexOf("/");
      if (i === -1) return ".";
      if (i === 0) return "/";
      return p.slice(0, i);
    }
    function basename(p, ext) {
      p = String(p).replace(/\/+$/, "");
      const i = p.lastIndexOf("/");
      let b = i === -1 ? p : p.slice(i + 1);
      if (ext && b.endsWith(ext) && b !== ext) b = b.slice(0, -ext.length);
      return b;
    }
    function extname(p) {
      const b = basename(p);
      const i = b.lastIndexOf(".");
      return i <= 0 ? "" : b.slice(i);
    }
    function relative(from, to) {
      const a = resolve(from).split("/").filter(Boolean);
      const b = resolve(to).split("/").filter(Boolean);
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i++;
      return a.slice(i).map(() => "..").concat(b.slice(i)).join("/") || "";
    }
    function parse(p) {
      const s = String(p);
      const ext = extname(s), base = basename(s), dir = dirname(s);
      const root = isAbs(s) ? "/" : "";
      const name = ext ? base.slice(0, -ext.length) : base;
      return { root, dir, base, ext, name };
    }
    function format(o) {
      const dir = o.dir || o.root || "";
      return (dir && dir !== "/" ? dir + "/" : dir) + (o.base || (o.name || "") + (o.ext || ""));
    }
    function toNamespacedPath(p) { return p; }
    const posix = { sep, delimiter: ":", normalize, join, resolve, dirname, basename, extname, relative, isAbsolute: isAbs, parse, format, toNamespacedPath };
    return Object.assign({}, posix, { posix, win32: posix });
  })();

  // --------------------------------------------------------------------- os
  const os = {
    EOL: "\n", devNull: "/dev/null",
    platform: () => "linux", type: () => "Linux", release: () => "lapse-browser",
    arch: () => "x64", endianness: () => "LE", machine: () => "x86_64",
    hostname: () => "lapse", tmpdir: () => "/tmp", homedir: () => "/home/user",
    userInfo: () => ({ username: "user", homedir: "/home/user", shell: "/bin/sh", uid: 1000, gid: 1000 }),
    cpus: () => [{ model: "browser", speed: 1000, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }],
    totalmem: () => 4 * 1024 * 1024 * 1024, freemem: () => 2 * 1024 * 1024 * 1024,
    uptime: () => (Date.now() - START) / 1000, loadavg: () => [0, 0, 0],
    networkInterfaces: () => ({}), constants: {}
  };

  // ----------------------------------------------------------------- events
  class EventEmitter {
    constructor() { this._events = Object.create(null); }
    on(name, fn) { (this._events[name] = this._events[name] || []).push(fn); return this; }
    addListener(name, fn) { return this.on(name, fn); }
    prependListener(name, fn) { (this._events[name] = this._events[name] || []).unshift(fn); return this; }
    once(name, fn) {
      const wrap = (...a) => { this.removeListener(name, wrap); fn.apply(this, a); };
      wrap.listener = fn;
      return this.on(name, wrap);
    }
    prependOnceListener(name, fn) { const wrap = (...a) => { this.removeListener(name, wrap); fn.apply(this, a); }; wrap.listener = fn; return this.prependListener(name, wrap); }
    off(name, fn) { return this.removeListener(name, fn); }
    removeListener(name, fn) {
      const list = this._events[name];
      if (!list) return this;
      const i = list.findIndex((f) => f === fn || f.listener === fn);
      if (i !== -1) list.splice(i, 1);
      if (!list.length) delete this._events[name];
      return this;
    }
    removeAllListeners(name) { if (name === undefined) this._events = Object.create(null); else delete this._events[name]; return this; }
    emit(name) {
      const list = this._events[name];
      if (!list || !list.length) {
        if (name === "error") throw (arguments[1] instanceof Error ? arguments[1] : new Error(String(arguments[1])));
        return false;
      }
      const args = Array.prototype.slice.call(arguments, 1);
      for (const fn of list.slice()) { try { fn.apply(this, args); } catch (e) { if (name !== "error") log("[stream] listener threw: " + (e && e.message)); else throw e; } }
      return true;
    }
    listeners(name) { return (this._events[name] || []).slice(); }
    rawListeners(name) { return (this._events[name] || []).slice(); }
    listenerCount(name) { return (this._events[name] || []).length; }
    eventNames() { return Object.keys(this._events); }
    setMaxListeners() { return this; }
    getMaxListeners() { return 10; }
  }
  const once = (emitter, name) => new Promise((res, rej) => {
    emitter.once(name, (...a) => res(a));
    if (name !== "error") emitter.once("error", rej);
  });

  // ------------------------------------------------------------------- util
  const util = {
    format(...args) {
      if (typeof args[0] !== "string") return args.map((a) => util.inspect(a)).join(" ");
      let i = 0;
      const s = args[0].replace(/%[sdifjoO%]/g, (m) => {
        switch (m) {
          case "%%": return "%";
          case "%s": return String(args[++i]);
          case "%d": case "%i": return String(Number(args[++i]));
          case "%j": try { return JSON.stringify(args[++i]); } catch (e) { return "[Circular]"; }
          case "%f": return String(parseFloat(args[++i]));
          default: return util.inspect(args[++i]);
        }
      });
      const rest = args.slice(i + 1).map((a) => typeof a === "string" ? a : util.inspect(a));
      return rest.length ? s + " " + rest.join(" ") : s;
    },
    inspect(v, opts) {
      if (typeof v === "string") return opts && opts.depth === 0 ? v : "'" + v + "'";
      try { return ctx.fmt ? ctx.fmt(v) : JSON.stringify(v); } catch (e) { return String(v); }
    },
    inherits(ctor, superCtor) {
      Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
      Object.defineProperty(ctor.prototype, "constructor", { value: ctor, writable: true, configurable: true });
    },
    deprecate(fn) { return fn; },
    promisify(fn) {
      return function (...args) {
        return new Promise((res, rej) => {
          fn.call(this, ...args, (err, val) => err ? rej(err) : res(val));
        });
      };
    },
    callbackify(fn) {
      return function (...args) {
        const cb = args.pop();
        fn.apply(this, args).then((v) => cb(null, v), (e) => cb(e));
      };
    },
    isDeepStrictEqual(a, b) { return deepEq(a, b); },
    types: {
      isDate: (v) => v instanceof Date, isRegExp: (v) => v instanceof RegExp,
      isArray: Array.isArray, isNativeError: (v) => v instanceof Error,
      isPromise: (v) => v && typeof v.then === "function", isTypedArray: (v) => ArrayBuffer.isView(v),
      isMap: (v) => v instanceof Map, isSet: (v) => v instanceof Set
    },
    TextEncoder, TextDecoder, callbackify_: null
  };
  function deepEq(a, b) {
    if (a === b) return true;
    if (typeof a !== typeof b || a === null || b === null) return false;
    if (typeof a !== "object") return Number.isNaN(a) && Number.isNaN(b);
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => deepEq(a[k], b[k]));
  }
  delete util.callbackify_;

  // ----------------------------------------------------------------- assert
  class AssertionError extends Error {
    constructor(o) { super(o && o.message ? o.message : "Assertion failed"); this.name = "AssertionError"; Object.assign(this, o || {}); this.code = "ERR_ASSERTION"; }
  }
  function check(cond, msg) { if (!cond) throw new AssertionError({ message: msg || "Assertion failed", actual: cond, expected: true, operator: "==" }); }
  const assert = function (v, m) { check(v, m); };
  Object.assign(assert, {
    ok: (v, m) => check(v, m), AssertionError,
    equal: (a, b, m) => check(a == b, m || (util.inspect(a) + " == " + util.inspect(b))),
    notEqual: (a, b, m) => check(a != b, m || (util.inspect(a) + " != " + util.inspect(b))),
    strictEqual: (a, b, m) => check(a === b, m || (util.inspect(a) + " === " + util.inspect(b))),
    notStrictEqual: (a, b, m) => check(a !== b, m),
    deepEqual: (a, b, m) => check(deepEq(a, b), m), deepStrictEqual: (a, b, m) => check(deepEq(a, b), m),
    notDeepEqual: (a, b, m) => check(!deepEq(a, b), m), notDeepStrictEqual: (a, b, m) => check(!deepEq(a, b), m),
    fail: (m) => check(false, m || "Failed"),
    ifError: (v) => { if (v) throw v; },
    throws: (fn, m) => { let threw = false; try { fn(); } catch (e) { threw = true; } check(threw, m || "Expected function to throw"); },
    doesNotThrow: (fn, m) => { try { fn(); } catch (e) { check(false, m || ("Expected no throw, got " + e.message)); } },
    match: (s, re, m) => check(re.test(s), m),
    rejects: async (p, m) => { try { await p; } catch (e) { return; } check(false, m || "Expected promise to reject"); },
    strict: null
  });
  assert.strict = assert;

  // ---------------------------------------------------------------- process
  const process = new EventEmitter();
  Object.assign(process, {
    platform: "linux", arch: "x64",
    pid: 1, ppid: 0, title: "node", browser: true, version: "v20.0.0",
    versions: { node: "20.0.0", v8: "11.0.0", browser: "lapse" },
    cwd: () => cwdOf(), chdir: (p) => { throw err("ERR_UNSUPPORTED", "process.chdir is not available in the sandbox"); },
    exit: (code) => { const e = new Error("process.exit(" + (code || 0) + ")"); e.exitCode = code || 0; throw e; },
    nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
    hrtime: Object.assign((prev) => { const t = Date.now() * 1e6 + (performance.now() % 1) * 1e6; return prev ? [Math.round((t - (prev[0] * 1e9 + prev[1])) / 1e9), 0] : [Math.floor(t / 1e9), t % 1e9]; },
      { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
    memoryUsage: () => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0 }),
    uptime: () => (Date.now() - START) / 1000,
    emitWarning: (w) => log("[warn] " + (w && w.message ? w.message : w)),
    stdout: { write: (s) => { log(String(s).replace(/\n$/, "")); return true; }, isTTY: false, columns: 100, rows: 30 },
    stderr: { write: (s) => { log("[err] " + String(s).replace(/\n$/, "")); return true; }, isTTY: false },
    stdin: { on: () => process.stdin, read: () => null, isTTY: false, resume: () => {}, pause: () => {} }
  });
  // argv/env are per-run: a program installed from npm sees the arguments the
  // shell gave it, and the shell's own environment.
  try {
    Object.defineProperty(process, "argv", { get: () => ["node"].concat(argvOf() || []), enumerable: true, configurable: true });
    Object.defineProperty(process, "env", { get: () => envOf() || {}, enumerable: true, configurable: true });
  } catch (e) {}
  // Packages assume these are globals, not modules.
  try { if (!globalThis.process) globalThis.process = process; } catch (e) {}
  try { if (!globalThis.global) globalThis.global = globalThis; } catch (e) {}
  if (!globalThis.setImmediate) {
    globalThis.setImmediate = (fn, ...a) => setTimeout(fn, 0, ...a);
    globalThis.clearImmediate = clearTimeout;
  }

  // ------------------------------------------------------------------- url
  const querystring = {
    parse(s) { const u = new URLSearchParams(String(s || "")); const o = {}; for (const [k, v] of u) { if (o[k] === undefined) o[k] = v; else if (Array.isArray(o[k])) o[k].push(v); else o[k] = [o[k], v]; } return o; },
    stringify(o, sep = "&", eq = "=") { return Object.keys(o || {}).filter((k) => o[k] !== undefined).map((k) => {
      const v = o[k]; const vs = Array.isArray(v) ? v : [v];
      return vs.map((x) => encodeURIComponent(k).replace(/%20/g, "+") + eq + encodeURIComponent(x == null ? "" : x).replace(/%20/g, "+")).join(sep);
    }).join(sep); },
    escape: (s) => encodeURIComponent(s), unescape: (s) => decodeURIComponent(s),
    encode: (s) => querystring.stringify(s), decode: (s) => querystring.parse(s)
  };
  function urlParse(str) {
    const o = { protocol: null, slashes: null, auth: null, host: null, port: null, hostname: null, hash: null, search: null, query: null, pathname: null, path: null, href: String(str) };
    try {
      const u = new URL(String(str), "http://localhost/");
      o.protocol = u.protocol; o.slashes = true; o.auth = u.username ? u.username + (u.password ? ":" + u.password : "") : null;
      o.host = u.host; o.port = u.port || null; o.hostname = u.hostname; o.hash = u.hash || null;
      o.search = u.search || null; o.query = u.search ? u.search.slice(1) : null;
      o.pathname = u.pathname; o.path = u.pathname + (u.search || "");
      o.href = u.href;
    } catch (e) {}
    return o;
  }
  const url = {
    parse: urlParse, format(o) {
      if (o instanceof URL) return o.href;
      if (typeof o === "string") return o;
      return (o.protocol ? o.protocol + "//" : "") + (o.host || o.hostname || "") + (o.pathname || "") + (o.search ? (o.search.charAt(0) === "?" ? o.search : "?" + o.search) : "") + (o.hash || "");
    },
    resolve: (from, to) => String(new URL(String(to), String(from)).href),
    URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams, urlToHttpOptions: (u) => ({ ...u }),
    domainToASCII: (d) => String(d), domainToUnicode: (d) => String(d)
  };

  // --------------------------------------------------------- string_decoder
  class StringDecoder {
    constructor(enc) {
      this.encoding = (enc || "utf8").toLowerCase();
      // TextDecoder already holds back a partial multi-byte sequence when it is
      // fed a stream, which is exactly what a StringDecoder is for.
      const label = this.encoding === "hex" || this.encoding === "base64" || this.encoding === "base64url" ? "utf-8" : this.encoding;
      try { this._td = new TD(label, { fatal: false }); } catch (e) { this._td = new TD("utf-8"); }
      this._raw = this.encoding === "hex" || this.encoding === "base64" || this.encoding === "base64url";
    }
    write(buf) {
      const b = typeof buf === "string" ? TE.encode(buf) : toU8(buf);
      if (this._raw) return Buffer.from(b).toString(this.encoding);
      return this._td.decode(b, { stream: true });
    }
    end(buf) { const s = buf ? this.write(buf) : ""; return s + (this._raw ? "" : this._td.decode()); }
    text(buf, off) { return this._raw ? Buffer.from(buf).toString(this.encoding) : this._td.decode(buf.subarray(off || 0)); }
  }

  // ----------------------------------------------------------------- buffer
  const Buffer = class Buffer extends Uint8Array {
    static from(v, enc) {
      if (typeof v === "string") {
        const e = String(enc || "utf8").toLowerCase();
        if (e === "hex") { const out = new Buffer(v.length >> 1); for (let i = 0; i < out.length; i++) out[i] = parseInt(v.substr(i * 2, 2), 16) || 0; return out; }
        if (e === "base64" || e === "base64url") { const bin = atob(v.replace(/-/g, "+").replace(/_/g, "/")); const out = new Buffer(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
        if (e === "latin1" || e === "binary" || e === "ascii") { const out = new Buffer(v.length); for (let i = 0; i < v.length; i++) out[i] = v.charCodeAt(i) & 255; return out; }
        return new Buffer(TE.encode(v));
      }
      if (v instanceof ArrayBuffer) return new Buffer(new Uint8Array(v));
      if (ArrayBuffer.isView(v)) return new Buffer(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
      if (Array.isArray(v) || (v && typeof v.length === "number")) return new Buffer(Uint8Array.from(v));
      throw new TypeError("unsupported Buffer.from() input");
    }
    static alloc(n, fill, enc) { const b = new Buffer(Number(n) || 0); if (fill !== undefined) b.fill(fill); return b; }
    static allocUnsafe(n) { return new Buffer(Number(n) || 0); }
    static allocUnsafeSlow(n) { return new Buffer(Number(n) || 0); }
    static isBuffer(b) { return b instanceof Buffer; }
    static byteLength(s, enc) { return typeof s === "string" ? (String(enc || "utf8") === "hex" ? s.length >> 1 : TE.encode(s).length) : (s && s.byteLength) || 0; }
    static concat(list, total) {
      list = list || [];
      const n = total === undefined ? list.reduce((a, b) => a + b.length, 0) : total;
      const out = new Buffer(n); let at = 0;
      for (const b of list) { if (at >= n) break; const src = b instanceof Uint8Array ? b : Buffer.from(b); out.set(src.subarray(0, Math.max(0, n - at)), at); at += src.length; }
      return out;
    }
    static compare(a, b) { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return a.length - b.length; }
    static isEncoding(enc) { return ["utf8", "utf-8", "hex", "base64", "base64url", "latin1", "binary", "ascii", "ucs2", "utf16le"].includes(String(enc || "").toLowerCase()); }
    toString(enc, start, end) {
      const b = (start === undefined && end === undefined) ? this : this.subarray(start || 0, end === undefined ? this.length : end);
      const e = String(enc || "utf8").toLowerCase();
      if (e === "hex") { let s = ""; for (const x of b) s += (x < 16 ? "0" : "") + x.toString(16); return s; }
      if (e === "base64" || e === "base64url") { let s = ""; for (const x of b) s += String.fromCharCode(x); const o = btoa(s); return e === "base64url" ? o.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : o; }
      if (e === "latin1" || e === "binary") { let s = ""; for (const x of b) s += String.fromCharCode(x); return s; }
      return TD.decode(b);
    }
    toJSON() { return { type: "Buffer", data: Array.from(this) }; }
    equals(b) { return this.length === b.length && Buffer.compare(this, b) === 0; }
    compare(b) { return Buffer.compare(this, b); }
    write(s, off) { const b = TE.encode(String(s)); this.set(b.subarray(0, Math.max(0, this.length - (off || 0))), off || 0); return b.length; }
    indexOf(needle, off) { const n = typeof needle === "string" ? TE.encode(needle) : needle; return this._find(n, off || 0, 1); }
    lastIndexOf(needle) { const n = typeof needle === "string" ? TE.encode(needle) : needle; return this._find(n, 0, -1); }
    includes(needle, off) { return this.indexOf(needle, off) !== -1; }
    _find(n, off, dir) {
      const first = n[0] || 0;
      if (dir > 0) { for (let i = off; i <= this.length - n.length; i++) { if (this[i] === first && n.every((x, j) => this[i + j] === x)) return i; } return -1; }
      for (let i = this.length - n.length; i >= 0; i--) { if (this[i] === first && n.every((x, j) => this[i + j] === x)) return i; }
      return -1;
    }
  };
  Object.defineProperty(Buffer.prototype, "_find", { enumerable: false });
  const bufferMod = { Buffer, SlowBuffer: Buffer, kMaxLength: 2 ** 31 - 1, INSPECT_MAX_BYTES: 50, constants: { MAX_LENGTH: 2 ** 31 - 1 } };
  globalThis.Buffer = Buffer;

  // ------------------------------------------------------------------- zlib
  const fflate = globalThis.__lapseFflate || null;
  const zlib = fflate ? {
    gzipSync: (b, o) => Buffer.from(fflate.gzipSync(toU8(b), o)),
    gunzipSync: (b, o) => Buffer.from(fflate.gunzipSync(toU8(b), o)),
    deflateSync: (b, o) => Buffer.from(fflate.deflateSync(toU8(b), o)),
    inflateSync: (b, o) => Buffer.from(fflate.inflateSync(toU8(b), o)),
    deflateRawSync: (b, o) => Buffer.from(fflate.deflateSync(toU8(b), o)),
    inflateRawSync: (b, o) => Buffer.from(fflate.inflateSync(toU8(b), o)),
    unzipSync: (b, o) => fflate.unzipSync(toU8(b), o),
    zipSync: (b, o) => Buffer.from(fflate.zipSync(b, o)),
    constants: { Z_OK: 0, Z_STREAM_END: 1, Z_NO_FLUSH: 0, Z_FINISH: 4, Z_DEFAULT_COMPRESSION: -1 }
  } : {};
  ["gzip", "gunzip", "deflate", "inflate", "deflateRaw", "inflateRaw"].forEach((k) => {
    if (zlib[k + "Sync"]) zlib[k] = (b, o, cb) => { if (typeof o === "function") { cb = o; o = {}; } try { const r = zlib[k + "Sync"](b, o); if (cb) cb(null, r); return Promise.resolve(r); } catch (e) { if (cb) { cb(e); return; } throw e; } };
  });
  const toU8 = (b) => typeof b === "string" ? TE.encode(b) : b instanceof Uint8Array ? b : new Uint8Array(b || []);

  // ------------------------------------------------------------------ crypto
  function padBE(bytes) {
    const len = bytes.length, withOne = len + 1;
    const padded = withOne + (((56 - withOne) % 64) + 64) % 64;
    const out = new Uint8Array(padded + 8);
    out.set(bytes); out[len] = 0x80;
    const bits = len * 8, hi = Math.floor(bits / 4294967296);
    out[padded] = (hi >>> 24) & 255; out[padded + 1] = (hi >>> 16) & 255; out[padded + 2] = (hi >>> 8) & 255; out[padded + 3] = hi & 255;
    out[padded + 4] = (bits >>> 24) & 255; out[padded + 5] = (bits >>> 16) & 255; out[padded + 6] = (bits >>> 8) & 255; out[padded + 7] = bits & 255;
    return out;
  }
  function padLE(bytes) {
    const len = bytes.length, withOne = len + 1;
    const padded = withOne + (((56 - withOne) % 64) + 64) % 64;
    const out = new Uint8Array(padded + 8);
    out.set(bytes); out[len] = 0x80;
    const bits = len * 8, hi = Math.floor(bits / 4294967296);
    out[padded] = bits & 255; out[padded + 1] = (bits >>> 8) & 255; out[padded + 2] = (bits >>> 16) & 255; out[padded + 3] = (bits >>> 24) & 255;
    out[padded + 4] = hi & 255; out[padded + 5] = (hi >>> 8) & 255; out[padded + 6] = (hi >>> 16) & 255; out[padded + 7] = (hi >>> 24) & 255;
    return out;
  }
  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
  const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;
  const beWords = (b) => { const w = new Uint32Array(b.length >> 2); for (let i = 0; i < w.length; i++) w[i] = ((b[i * 4] << 24) | (b[i * 4 + 1] << 16) | (b[i * 4 + 2] << 8) | b[i * 4 + 3]) >>> 0; return w; };
  const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  const MD5_K = (() => { const k = new Uint32Array(64); for (let i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0; return k; })();
  function md5(bytes) {
    const w = (() => { const p = padLE(bytes); const o = new Uint32Array(p.length >> 2); for (let i = 0; i < o.length; i++) o[i] = (p[i * 4] | (p[i * 4 + 1] << 8) | (p[i * 4 + 2] << 16) | (p[i * 4 + 3] << 24)) >>> 0; return o; })();
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let off = 0; off < w.length; off += 16) {
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const tmp = d; d = c; c = b;
        b = ((b + rotl((a + f + MD5_K[i] + w[off + g]) | 0, MD5_S[i])) | 0) >>> 0;
        a = tmp;
      }
      a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
    }
    const out = new Uint8Array(16);
    [a0, b0, c0, d0].forEach((v, i) => { out[i * 4] = v & 255; out[i * 4 + 1] = (v >>> 8) & 255; out[i * 4 + 2] = (v >>> 16) & 255; out[i * 4 + 3] = (v >>> 24) & 255; });
    return out;
  }
  function sha1(bytes) {
    const w = beWords(padBE(bytes));
    const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    const K = [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6];
    for (let off = 0; off < w.length; off += 16) {
      const m = new Uint32Array(80);
      for (let i = 0; i < 16; i++) m[i] = w[off + i];
      for (let i = 16; i < 80; i++) m[i] = rotl(m[i - 3] ^ m[i - 8] ^ m[i - 14] ^ m[i - 16], 1);
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
      for (let i = 0; i < 80; i++) {
        const s = (i / 20) | 0;
        const f = s === 0 ? (b & c) | (~b & d) : s === 1 ? b ^ c ^ d : s === 2 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
        const t = ((rotl(a, 5) + f + e + K[s] + m[i]) | 0) >>> 0;
        e = d; d = c; c = rotl(b, 30); b = a; a = t;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0; h[4] = (h[4] + e) >>> 0;
    }
    const out = new Uint8Array(20);
    h.forEach((v, i) => { out[i * 4] = (v >>> 24) & 255; out[i * 4 + 1] = (v >>> 16) & 255; out[i * 4 + 2] = (v >>> 8) & 255; out[i * 4 + 3] = v & 255; });
    return out;
  }
  const SHA256_K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256(bytes) {
    const w = beWords(padBE(bytes));
    const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    for (let off = 0; off < w.length; off += 16) {
      const m = new Uint32Array(64);
      for (let i = 0; i < 16; i++) m[i] = w[off + i];
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(m[i - 15], 7) ^ rotr(m[i - 15], 18) ^ (m[i - 15] >>> 3);
        const s1 = rotr(m[i - 2], 17) ^ rotr(m[i - 2], 19) ^ (m[i - 2] >>> 10);
        m[i] = (m[i - 16] + s0 + m[i - 7] + s1) >>> 0;
      }
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + SHA256_K[i] + m[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    const out = new Uint8Array(32);
    h.forEach((v, i) => { out[i * 4] = (v >>> 24) & 255; out[i * 4 + 1] = (v >>> 16) & 255; out[i * 4 + 2] = (v >>> 8) & 255; out[i * 4 + 3] = v & 255; });
    return out;
  }
  const HASHES = { md5: { fn: md5, block: 64 }, sha1: { fn: sha1, block: 64 }, sha256: { fn: sha256, block: 64 } };
  function hashName(alg) {
    const a = String(alg || "").toLowerCase().replace(/-/g, "");
    if (a === "md5") return "md5";
    if (a === "sha1") return "sha1";
    if (a === "sha256") return "sha256";
    return null;
  }
  function makeHash(alg) {
    const name = hashName(alg);
    if (!name) throw err("ERR_UNSUPPORTED", "crypto.createHash: only md5, sha1 and sha256 are available in the sandbox (asked for " + alg + ")");
    const chunks = [];
    const api = {
      update(data, enc) { chunks.push(typeof data === "string" ? TE.encode(data) : toU8(data)); return api; },
      digest(enc) { const out = HASHES[name].fn(concatU8(chunks)); if (enc) return Buffer.from(out).toString(enc); return Buffer.from(out); },
      copy() { return makeHash(alg); }
    };
    return api;
  }
  function hmacRaw(name, key, data) {
    const block = HASHES[name].block;
    let k = typeof key === "string" ? TE.encode(key) : toU8(key);
    if (k.length > block) k = HASHES[name].fn(k);
    const padded = new Uint8Array(block); padded.set(k);
    const ipad = padded.map((b) => b ^ 0x36), opad = padded.map((b) => b ^ 0x5c);
    return HASHES[name].fn(concatU8([opad, HASHES[name].fn(concatU8([ipad, data]))]));
  }
  function makeHmac(alg, key) {
    const name = hashName(alg);
    if (!name) throw err("ERR_UNSUPPORTED", "crypto.createHmac: only md5, sha1 and sha256 are available in the sandbox");
    const chunks = [];
    const api = {
      update(d) { chunks.push(typeof d === "string" ? TE.encode(d) : toU8(d)); return api; },
      digest(enc) { const out = hmacRaw(name, key, concatU8(chunks)); return enc ? Buffer.from(out).toString(enc) : Buffer.from(out); }
    };
    return api;
  }
  function concatU8(list) {
    const n = list.reduce((a, b) => a + b.length, 0);
    const out = new Uint8Array(n); let at = 0;
    for (const b of list) { out.set(b, at); at += b.length; }
    return out;
  }
  const crypto = {
    randomBytes(n, cb) {
      const b = new Uint8Array(Number(n) || 0);
      (globalThis.crypto || {}).getRandomValues ? globalThis.crypto.getRandomValues(b) : b.forEach((_, i) => b[i] = Math.floor(Math.random() * 256));
      const out = Buffer.from(b);
      if (cb) { cb(null, out); return; }
      return out;
    },
    randomFillSync(b) { const t = Buffer.from(b); (globalThis.crypto.getRandomValues ? globalThis.crypto.getRandomValues(t) : t.forEach((_, i) => t[i] = Math.floor(Math.random() * 256))); return b; },
    randomUUID: () => (globalThis.crypto && crypto.randomUUID ? globalThis.crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); })),
    randomInt(a, b) { const lo = b === undefined ? 0 : a, hi = b === undefined ? a : b; return lo + Math.floor(Math.random() * (hi - lo)); },
    getRandomValues: (b) => globalThis.crypto.getRandomValues(b),
    createHash: makeHash, createHmac: makeHmac,
    timingSafeEqual: (a, b) => { const x = toU8(a), y = toU8(b); if (x.length !== y.length) throw err("ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH", "Input buffers must have the same byte length"); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0; },
    webcrypto: globalThis.crypto, subtle: globalThis.crypto && globalThis.crypto.subtle,
    constants: { RSA_PKCS1_PADDING: 1 }, getCurves: () => [], getCiphers: () => ["aes-256-gcm", "aes-128-cbc"],
    // Real PBKDF2 (RFC 2898) over the hashes above — cheap to do properly.
    pbkdf2Sync(pass, salt, iters, len, alg) {
      const name = hashName(alg) || "sha1";
      const pw = typeof pass === "string" ? TE.encode(pass) : toU8(pass);
      const sa = typeof salt === "string" ? TE.encode(salt) : toU8(salt);
      const want = len || 32, out = new Uint8Array(want);
      const blocks = Math.ceil(want / HASHES[name].fn(new Uint8Array(0)).length) || 1;
      let at = 0;
      for (let i = 1; i <= blocks; i++) {
        const idx = new Uint8Array([(i >>> 24) & 255, (i >>> 16) & 255, (i >>> 8) & 255, i & 255]);
        let u = hmacRaw(name, pw, concatU8([sa, idx]));
        const acc = u.slice();
        for (let n = 1; n < Math.max(1, Number(iters) || 1); n++) {
          u = hmacRaw(name, pw, u);
          for (let j = 0; j < acc.length; j++) acc[j] ^= u[j];
        }
        for (let j = 0; j < acc.length && at < want; j++) out[at++] = acc[j];
      }
      return Buffer.from(out);
    },
    createCipheriv() { throw err("ERR_UNSUPPORTED", "crypto.createCipheriv is not available in the browser sandbox — use crypto.subtle (WebCrypto) instead"); },
    createDecipheriv() { throw err("ERR_UNSUPPORTED", "crypto.createDecipheriv is not available in the browser sandbox — use crypto.subtle (WebCrypto) instead"); }
  };
  // `crypto` on a window/worker global is getter-only, so only define ours if the
  // host does not already provide a WebCrypto implementation.
  try { if (!globalThis.crypto) globalThis.crypto = crypto; } catch (e) {}

  // ----------------------------------------------------------------- stream
  const stream = (function () {
    class Stream extends EventEmitter {
      pipe(dest) {
        this.on("data", (c) => dest.write(c));
        this.on("end", () => dest.end());
        this.on("error", (e) => dest.emit("error", e));
        return dest;
      }
    }
    class Readable extends Stream {
      constructor(opts) { super(); this.readable = true; this._buf = []; this._flowing = false; this._ended = false; this._enc = null; this._err = null; if (opts && opts.read) this._read = opts.read; }
      _read() {}
      push(chunk) {
        if (chunk === null || chunk === undefined) { this._ended = true; this.emit("end"); this.emit("close"); return false; }
        const c = this._enc && typeof chunk === "string" ? chunk : chunk;
        this._buf.push(c);
        if (this._flowing) this._flush();
        else this.emit("readable");
        return true;
      }
      unshift(c) { this._buf.unshift(c); }
      _flush() { while (this._buf.length) { const c = this._buf.shift(); this.emit("data", this._enc && c instanceof Uint8Array ? TD.decode(c) : c); } }
      read() { const c = this._buf.shift(); return c === undefined ? null : c; }
      setEncoding(enc) { this._enc = enc; return this; }
      pause() { this._flowing = false; return this; }
      resume() { this._flowing = true; this._flush(); return this; }
      isPaused() { return !this._flowing; }
      destroy() { this.emit("close"); }
      on(ev, fn) { const r = super.on(ev, fn); if (ev === "data") { this._flowing = true; queueMicrotask(() => this._flush()); } if (ev === "readable") queueMicrotask(() => this._read()); return r; }
      [Symbol.asyncIterator]() {
        const self = this; const q = []; let done = false; let wait = null;
        self.on("data", (c) => { if (wait) { const w = wait; wait = null; w({ value: c, done: false }); } else q.push(c); });
        self.on("end", () => { done = true; if (wait) { const w = wait; wait = null; w({ value: undefined, done: true }); } });
        self.on("error", (e) => { if (wait) { const w = wait; wait = null; w(Promise.reject(e)); } else self._err = e; });
        return { next() { if (q.length) return Promise.resolve({ value: q.shift(), done: false }); if (self._err) return Promise.reject(self._err); if (done) return Promise.resolve({ value: undefined, done: true }); return new Promise((r) => { wait = r; }); }, return() { done = true; return Promise.resolve({ done: true }); } };
      }
      static from(iterable) {
        const r = new Readable();
        queueMicrotask(async () => {
          try {
            for await (const c of iterable) r.push(typeof c === "string" ? Buffer.from(c) : c);
            r.push(null);
          } catch (e) { r.emit("error", e); r.push(null); }
        });
        return r;
      }
    }
    class Writable extends Stream {
      constructor(opts) { super(); this.writable = true; this._closed = false; this._write = opts && opts.write; this._finishCb = null; this._count = 0; }
      write(chunk, enc, cb) {
        if (typeof enc === "function") { cb = enc; enc = undefined; }
        if (this._closed) { const e = new Error("write after end"); if (cb) cb(e); this.emit("error", e); return false; }
        this._count++;
        try {
          if (this._write) this._write(chunk, enc, cb || (() => {}));
          else if (cb) cb();
        } catch (e) { if (cb) cb(e); this.emit("error", e); return false; }
        this.emit("drain");
        return true;
      }
      end(chunk, enc, cb) {
        if (typeof chunk === "function") { cb = chunk; chunk = null; }
        else if (typeof enc === "function") { cb = enc; enc = undefined; }
        if (chunk != null) this.write(chunk, enc);
        this._closed = true;
        const done = () => { this.emit("finish"); this.emit("close"); if (cb) cb(); };
        if (this._write && this._finishCb) this._finishCb(done); else done();
      }
      cork() {} uncork() {} setDefaultEncoding() { return this; } destroy() { this.emit("close"); }
    }
    class Duplex extends Readable {
      constructor(opts) { super(opts); this.writable = true; this._write = (opts && opts.write) || null; this._finishCb = (opts && opts.final) || null; this._closed = false; }
    }
    for (const k of ["write", "end", "cork", "uncork", "destroy", "setDefaultEncoding"]) Object.defineProperty(Duplex.prototype, k, { value: Writable.prototype[k], configurable: true });
    class Transform extends Duplex {
      constructor(opts) { super(opts); }
      _transform(chunk, enc, cb) { cb(null, chunk); }
      _write(chunk, enc, cb) { try { this._transform(chunk, enc, (e, out) => { if (e) return cb(e); if (out !== undefined && out !== null) this.push(out); cb(); }); } catch (e) { cb(e); } }
    }
    class PassThrough extends Transform {}
    const pipeline = (...args) => {
      const cb = typeof args[args.length - 1] === "function" ? args.pop() : () => {};
      let i = 0;
      const step = () => {
        const cur = args[i], next = args[i + 1];
        if (!next) return cb(null);
        cur.on("error", cb);
        cur.pipe(next);
        i++;
        if (i < args.length - 1) queueMicrotask(step); else next.on("finish", () => cb(null));
      };
      step();
    };
    const finished = (s, cb) => { s.on("end", () => cb(null)); s.on("finish", () => cb(null)); s.on("error", (e) => cb(e)); };
    return { Stream, Readable, Writable, Duplex, Transform, PassThrough, pipeline, finished, promises: { pipeline: (a, b) => new Promise((res, rej) => pipeline(a, b, (e) => e ? rej(e) : res())) } };
  })();

  // --------------------------------------------------------------------- fs
  const raw = ctx.fs;
  const nodeFs = {
    constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_TRUNC: 512, O_APPEND: 1024 },
    existsSync: (p) => raw.exists(p),
    readFileSync(p, opts) {
      if (!raw.exists(p)) throw err("ENOENT", "ENOENT: no such file or directory, open '" + p + "'");
      const enc = typeof opts === "string" ? opts : (opts && opts.encoding);
      const data = raw.readFile(p);
      if (!enc || enc === "buffer") return Buffer.from(TE.encode(data));
      if (enc === "utf8" || enc === "utf-8") return data;
      return Buffer.from(TE.encode(data)).toString(enc);
    },
    writeFileSync(p, data, opts) { raw.writeFile(p, dump(data, typeof opts === "string" ? opts : (opts && opts.encoding))); },
    appendFileSync(p, data, opts) { raw.append(p, dump(data, typeof opts === "string" ? opts : (opts && opts.encoding))); },
    mkdirSync(p, opts) { raw.mkdir(p); if (opts && opts.recursive) { const parts = String(p).split("/"); let cur = ""; for (const s of parts) { if (!s) continue; cur += "/" + s; raw.mkdir(cur); } } },
    rmdirSync: (p) => raw.delete(p),
    unlinkSync: (p) => raw.delete(p),
    rmSync: (p) => raw.delete(p), rm: (p, o, cb) => { raw.delete(p); if (typeof o === "function") o(null); else if (cb) cb(null); },
    readdirSync(p, opts) { const l = raw.list(p); return opts && opts.withFileTypes ? l.map((n) => ({ name: n.replace(/\/$/, ""), isDirectory: () => n.endsWith("/"), isFile: () => !n.endsWith("/") })) : l.map((n) => n.replace(/\/$/, "")); },
    statSync(p) {
      if (!raw.exists(p)) throw err("ENOENT", "ENOENT: no such file or directory, stat '" + p + "'");
      return raw.statSync(p);
    },
    lstatSync(p) { return nodeFs.statSync(p); },
    fstatSync: () => { throw err("ERR_UNSUPPORTED", "fs.fstatSync: file descriptors do not exist in the sandbox"); },
    copyFileSync(a, b) { raw.writeFile(b, raw.readFile(a)); },
    cpSync(a, b) { fsCp(a, b); },
    renameSync(a, b) { raw.renameSync(a, b); },
    truncateSync(p, n) { const d = raw.readFile(p); raw.writeFile(p, d.slice(0, n === undefined ? 0 : n)); },
    readlinkSync() { throw err("EINVAL", "readlink: symlinks do not exist in the sandbox"); },
    realpathSync: (p) => norm(p),
    chmodSync() {}, chownSync() {}, utimesSync() {},
    accessSync(p) { if (!raw.exists(p)) throw err("ENOENT", "no such file or directory: " + p); },
    createReadStream(p, opts) {
      opts = opts || {};
      const enc = typeof opts === "string" ? opts : opts.encoding;
      const out = new stream.Readable();
      queueMicrotask(() => {
        try {
          const data = raw.readFile(p);
          const bytes = TE.encode(data);
          const size = opts.highWaterMark || 65536;
          for (let i = 0; i < bytes.length; i += size) out.push(enc ? TD.decode(bytes.subarray(i, i + size)) : Buffer.from(bytes.subarray(i, i + size)));
          if (!bytes.length) out.push(enc ? "" : Buffer.from([]));
          out.push(null);
        } catch (e) { out.emit("error", e); out.push(null); }
      });
      return out;
    },
    createWriteStream(p) {
      const chunks = [];
      const out = new stream.Writable({
        write(chunk, enc, cb) { chunks.push(typeof chunk === "string" ? chunk : TD.decode(chunk)); cb(); }
      });
      out.on("finish", () => { try { raw.writeFile(p, chunks.join("")); out.emit("close"); } catch (e) { out.emit("error", e); } });
      return out;
    }
  };
  function dump(data, enc) {
    if (typeof data === "string") return data;
    if (data instanceof Uint8Array) return TD.decode(data);
    if (ArrayBuffer.isView(data)) return TD.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    if (data instanceof ArrayBuffer) return TD.decode(new Uint8Array(data));
    return String(data);
  }
  function fsCp(a, b) {
    const st = raw.statSync(a);
    if (st.isDirectory()) { raw.mkdir(b); for (const n of raw.list(a)) fsCp(a + "/" + n.replace(/\/$/, ""), b + "/" + n.replace(/\/$/, "")); }
    else raw.writeFile(b, raw.readFile(a));
  }
  const fsp = { promises: {} };
  for (const k of ["readFile", "writeFile", "appendFile", "mkdir", "readdir", "stat", "lstat", "unlink", "rm", "rmdir", "copyFile", "rename", "access", "realpath"]) {
    const sync = k + "Sync";
    if (typeof nodeFs[sync] !== "function") continue;
    fsp.promises[k] = (...a) => new Promise((res, rej) => { try { res(nodeFs[sync](...a)); } catch (e) { rej(e); } });
  }
  const fs = Object.assign({}, nodeFs, { promises: fsp.promises, exists: nodeFs.existsSync, readFile: nodeFs.readFileSync, writeFile: nodeFs.writeFileSync });
  // Async forms of the common calls, callback shape included.
  for (const k of ["readFile", "writeFile", "appendFile", "mkdir", "unlink", "rmdir", "rm", "rename", "copyFile", "readdir", "stat"]) {
    const s = k + "Sync";
    fs[k] = (...a) => {
      const cb = typeof a[a.length - 1] === "function" ? a.pop() : null;
      let out, error = null;
      try { out = nodeFs[s](...a); } catch (e) { error = e; }
      if (cb) { queueMicrotask(() => error ? cb(error) : cb(null, out)); return; }
      if (error) throw error;
      return out;
    };
  }

  // ------------------------------------------------------------------ stubs
  function unavailable(name, hint) {
    const make = () => { throw err("ERR_UNSUPPORTED", "require('" + name + "') — " + (hint || "this is not available in the browser sandbox")); };
    return new Proxy({}, { get: () => make() });
  }

  // ------------------------------------------------------------------ table
  const table = {
    path, os, events: { EventEmitter, EventEmitterAsyncResource: EventEmitter, once, on: (e, n) => { e.on(n); return () => {}; } },
    util, assert, process, fs, url, querystring, string_decoder: { StringDecoder }, buffer: bufferMod, stream, zlib, crypto,
    timers: { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate: (f, ...a) => setTimeout(f, 0, ...a), clearImmediate: clearTimeout, unref: () => {}, ref: () => {} },
    tty: { isatty: () => false, ReadStream: stream.Readable, WriteStream: stream.Writable },
    perf_hooks: { performance: globalThis.performance, PerformanceObserver: class { observe() {} disconnect() {} }, now: () => performance.now(), monitorEventLoopDelay: () => ({ enable() {}, disable() {}, reset() {}, mean: 0 }) },
    constants: nodeFs.constants
  };
  table["path/posix"] = table["path/win32"] = path;
  const stub = (name, hint) => { table[name] = unavailable(name, hint); };
  stub("net", "sockets do not exist in a browser page — use the shell's `curl`, the fetch/web tools, or the container's web server");
  stub("http", "there is no raw HTTP stack here — use fetch() or the web_fetch tool; to serve, use a container (container action:serve)");
  stub("https", "there is no raw HTTP stack here — use fetch() or the web_fetch tool");
  stub("http2", "not available in the browser sandbox");
  stub("tls", "not available in the browser sandbox");
  stub("dgram", "not available in the browser sandbox");
  stub("dns", "not available in the browser sandbox");
  stub("child_process", "there is no process spawning in a browser page — use the shell tool (shell(cmd)) or a container");
  stub("cluster", "not available in the browser sandbox");
  stub("worker_threads", "not available inside the sandbox worker");
  stub("vm", "not available in the browser sandbox — run_js itself is the sandbox");
  stub("readline", "not available in the browser sandbox");
  stub("repl", "not available in the browser sandbox");
  stub("v8", "not available in the browser sandbox");
  stub("inspector", "not available in the browser sandbox");
  stub("async_hooks", "not available in the browser sandbox");
  stub("diagnostics_channel", "not available in the browser sandbox");
  stub("wasi", "not available in the browser sandbox");
  stub("trace_events", "not available in the browser sandbox");
  return table;
};
