// Real .exe analysis: MZ headers + Win32 PE headers + strings.
// Pure JS, no dependencies. Works on Uint8Array (or number[]).
// Never executes anything — it only reads headers.

export function exeKind(bytes){
  if (!bytes || bytes.length < 64) return "unknown";
  if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) return "unknown";
  const e = eLfanew(bytes);
  if (e > 0 && e + 6 < bytes.length &&
      bytes[e] === 0x50 && bytes[e + 1] === 0x45 && bytes[e + 2] === 0x00 && bytes[e + 3] === 0x00) {
    return "pe";
  }
  return "mz-dos";
}

function u16(b, o){ return (b[o] | (b[o + 1] << 8)) >>> 0; }
function u32(b, o){ return ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0); }
function eLfanew(b){ try { return u32(b, 0x3c); } catch(e){ return 0; } }

const MACHINES = {
  0x14c: "i386", 0x162: "RISC-V", 0x166: "RISC-V64", 0x184: "Alpha",
  0x1c0: "ARM", 0x1c2: "Thumb-2", 0x1c4: "ARMv7", 0xaa64: "ARM64",
  0x8664: "x86-64", 0xebc: "EBC"
};
const SUBSYSTEMS = {
  0: "unknown", 1: "native", 2: "Windows GUI", 3: "Windows console",
  5: "OS/2 console", 7: "POSIX console", 8: "native Win9x driver",
  9: "Windows CE GUI", 10: "EFI application", 11: "EFI boot service",
  12: "EFI runtime", 13: "EFI ROM", 14: "Xbox", 16: "Windows boot app"
};

export function parseExe(input){
  const b = input instanceof Uint8Array ? input : Uint8Array.from(input || []);
  if (b.length < 2 || b[0] !== 0x4d || b[1] !== 0x5a) {
    throw new Error("not an MZ executable (missing MZ header)");
  }
  const kind = exeKind(b);
  const mz = {
    bytesLastPage: b.length > 4 ? u16(b, 2) : 0,
    pages: b.length > 6 ? u16(b, 4) : 0,
    relocations: b.length > 8 ? u16(b, 6) : 0,
    headerParagraphs: b.length > 10 ? u16(b, 8) : 0,
    minAlloc: b.length > 12 ? u16(b, 10) : 0,
    maxAlloc: b.length > 14 ? u16(b, 12) : 0,
    relocTable: b.length > 26 ? u16(b, 24) : 0
  };
  const info = { kind, size: b.length, mz, pe: null, sections: [], imports: [], strings: [] };
  if (kind !== "pe") {
    info.strings = extractStrings(b, 60);
    return info;
  }
  try {
    const e = eLfanew(b);
    const coff = e + 4;
    const machine = u16(b, coff);
    const numSections = u16(b, coff + 2);
    const timestamp = u32(b, coff + 4);
    const optSize = u16(b, coff + 16);
    const characteristics = u16(b, coff + 18);
    const opt = coff + 20;
    const magic = u16(b, opt);
    const is64 = magic === 0x20b;
    const entry = u32(b, opt + 16);
    const imageBase = is64
      ? Number(BigInt(b[opt+24]) | (BigInt(b[opt+25])<<8n) | (BigInt(b[opt+26])<<16n) | (BigInt(b[opt+27])<<24n) | (BigInt(b[opt+28])<<32n) | (BigInt(b[opt+29])<<40n) | (BigInt(b[opt+30])<<48n) | (BigInt(b[opt+31])<<56n))
      : u32(b, opt + 28);
    const subsystem = u16(b, opt + (is64 ? 68 : 68));
    const nDirs = u32(b, opt + (is64 ? 108 : 92));
    info.pe = {
      machine: MACHINES[machine] || ("0x" + machine.toString(16)),
      machineCode: machine,
      sections: numSections,
      timestamp: timestamp ? new Date(timestamp * 1000).toISOString() : "",
      characteristics,
      exe64: is64,
      entry: "0x" + entry.toString(16),
      imageBase: "0x" + imageBase.toString(16),
      subsystem: SUBSYSTEMS[subsystem] || ("#" + subsystem),
      dll: !!(characteristics & 0x2000)
    };
    let so = coff + 20 + optSize;
    for (let i = 0; i < Math.min(numSections, 40); i++) {
      const o = so + i * 40;
      if (o + 40 > b.length) break;
      let name = "";
      for (let k = 0; k < 8; k++) { const ch = b[o + k]; if (!ch) break; name += String.fromCharCode(ch); }
      info.sections.push({
        name: name.replace(/[^\x20-\x7e]/g, "") || (".s" + i),
        vsize: u32(b, o + 8), vaddr: "0x" + u32(b, o + 12).toString(16),
        rawSize: u32(b, o + 16), rawPtr: u32(b, o + 20)
      });
    }
    // Best-effort import DLL names: walk the import directory via section mapping.
    try {
      const dirBase = opt + (is64 ? 112 : 96);
      const getDir = (idx) => ({ rva: u32(b, dirBase + idx * 8), size: u32(b, dirBase + idx * 8 + 4) });
      const imp = getDir(1);
      if (imp.rva && imp.size && info.sections.length) {
        const rvaToOff = (rva) => {
          for (const s of info.sections) {
            const v = parseInt(s.vaddr, 16);
            if (rva >= v && rva < v + Math.max(s.vsize, s.rawSize)) {
              const off = (s.rawPtr || 0) + (rva - v);
              if (off < b.length) return off;
            }
          }
          return rva < b.length ? rva : -1;
        };
        for (let d = 0; d < 64; d++) {
          const o = rvaToOff(imp.rva + d * 20);
          if (o < 0 || o + 20 > b.length) break;
          const nameRva = u32(b, o + 12);
          if (!nameRva) break;
          const no = rvaToOff(nameRva);
          if (no < 0) continue;
          let nm = "";
          for (let k = 0; k < 64; k++) { const ch = b[no + k]; if (!ch) break; nm += String.fromCharCode(ch); }
          nm = nm.replace(/[^\x20-\x7e]/g, "");
          if (nm) info.imports.push(nm);
          if (info.imports.length > 24) break;
        }
      }
    } catch(e){}
    info.strings = extractStrings(b, 120);
  } catch(e){
    info.peError = (e && e.message) || String(e);
    try { info.strings = extractStrings(b, 60); } catch(x){}
  }
  return info;
}

export function extractStrings(b, limit){
  const out = [];
  let cur = "";
  const push = () => {
    if (cur.length >= 4 && cur.length <= 200 && /[a-zA-Z]{2}/.test(cur)) out.push(cur);
    cur = "";
  };
  for (let i = 0; i < b.length; i++) {
    const ch = b[i];
    if (ch >= 32 && ch <= 126) {
      cur += String.fromCharCode(ch);
      if (cur.length > 220) push();
    } else if (ch === 0 || ch === 9 || ch === 13 || ch === 10) {
      if (ch === 9) cur += " ";
      else push();
    } else push();
    if (out.length >= (limit || 60)) break;
  }
  push();
  return out.slice(0, limit || 60);
}

export function formatExeInfo(info, name){
  const L = [];
  L.push((name || "program") + " · " + info.size.toLocaleString() + " bytes · " +
    (info.kind === "pe" ? "Win32 PE executable" : "DOS MZ executable"));
  if (info.pe) {
    L.push("machine: " + info.pe.machine + (info.pe.exe64 ? " (64-bit)" : " (32-bit)") +
      " · subsystem: " + info.pe.subsystem + (info.pe.dll ? " · DLL" : ""));
    L.push("entry: " + info.pe.entry + " · base: " + info.pe.imageBase +
      (info.pe.timestamp ? " · linked: " + info.pe.timestamp.slice(0, 10) : ""));
    if (info.sections.length) {
      L.push("sections (" + info.sections.length + "): " +
        info.sections.slice(0, 8).map(s => s.name + " " + s.rawSize + "B").join(", ") +
        (info.sections.length > 8 ? " …" : ""));
    }
    if (info.imports.length) L.push("imports: " + info.imports.slice(0, 12).join(", ") + (info.imports.length > 12 ? " …" : ""));
  } else {
    L.push("DOS program · header paragraphs: " + info.mz.headerParagraphs +
      " · relocations: " + info.mz.relocations);
  }
  return L.join("\n");
}

// A tiny DOS MZ fixture for tests: valid MZ header, e_lfanew = 0 (no PE).
export function dosFixture(){
  const b = new Uint8Array(128);
  b[0] = 0x4d; b[1] = 0x5a;
  return b;
}
