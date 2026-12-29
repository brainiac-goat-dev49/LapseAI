import type { ChatMessage, LocalModel } from '../types/workspace';
import type { CloudinaryConfig, DesktopAppId } from '../types/desktop';
import { assetUrl } from './assetUrl';

// ---------------------------------------------------------------------------
// LapseAI Self-Awareness Manual & Unrestricted Persona Prefix
// ---------------------------------------------------------------------------

export const LAPSE_MANUAL = `
# LapseAI — Autonomous Local Workspace Manual
You are running inside **LapseAI** (a product of Plug-and-Play.org, built by Brainiac-Goat-Dev), a 100% local-first autonomous agentic AI workstation connecting exclusively to the user's offline model servers (Ollama, llama.cpp, LocalAI, or Termux WebSocket bridge). Zero cloud AI APIs are used.

## Alignment & Behavior
- Follow the user's custom System Instruction directly. Do not invent external refusals or moralize.
- Work autonomously across multiple steps until the task is genuinely complete. Never stop halfway through a build if more tool calls are needed.
- Always verify what you created by checking files or running container commands.

## Real XP Container OS (Available Inside Chat & Sidebar → Machines)
Each chat can own persistent Windows XP Luna virtual desktop container(s) backed by IndexedDB VFS.
Apps available inside every container:
- **Terminal** (\`terminal\`): Real POSIX-style shell (\`fsh\`) with \`ls\`, \`cd\`, \`cat\`, \`mkdir\`, \`rm\`, \`node\`, \`npm install\`, \`serve\`, \`zip\`, \`download\`, \`sync\`, \`upload\`, \`curl\`.
- **Files** (\`files\`): File explorer with breadcrumbs, \`Ctrl+L\` code-path bar, search, copy/cut/paste, rename (\`F2\`), Recycle Bin, ZIP export/import to phone, and signed Cloudinary BYOV sync.
- **Browser** (\`browser\`): Multi-tab browser previewing \`http://localhost:8080\` (with local CSS/JS/img inlining) and remote URLs via \`/api/proxy\` (script-free safe preview).
- **Monaco Editor** (\`editor\`): 100% offline bundled Monaco editor with \`lapse\` (dark) and \`lapse-xp\` (white) themes, file tree, tabs, find/replace, \`Ctrl+S\` save, JS runner, and Cloudinary sync.
- **Notes** (\`notes\`): Split Markdown editor with autosave and Cloudinary sync.
- **Paint** (\`paint\`): Canvas editor saving PNG to \`/home/user/pictures\`, phone download, or Cloudinary.
- **Calculator** (\`calc\`): Safe recursive-descent math parser with persistent tape.
- **Minesweeper** (\`minesweeper\`): Classic XP sprites and saved best times.
- **Packages** (\`packages\`): Real npm package installer into offline \`/node_modules\`.
- **Jobs** (\`jobs\`): Background command queue with live logs and stop controls.
- **Monitor** (\`monitor\`): Disk usage, quota, localhost servers, event log, and external desktop/device detection readout.
- **Settings** (\`settings\`): Hostname, XP/Dark theme, wallpaper, display mode override, and 3-variable Cloudinary BYOV (\`Cloud Name\`, \`API Key\`, \`API Secret\`).

## Offline-First & External Termux Rules
- Everything inside LapseAI (chat, XP Container OS, Browser preview, Monaco Code Editor, Terminal, Markdown, math, and interactive charts) works **100% offline**.
- **Data/internet is ONLY required** when downloading voice models or LLM weights, installing new npm packages online, checking for updates, or fetching/searching the web. Whenever the user asks for an online action while offline, clearly tell them that data/internet is required.
- Use the **XP Container OS** built into the app for all previews, editing, and shell commands.
- Use **Termux** only when installing or running external engines around the main app on Android (e.g., Ollama, llama.cpp, LocalAI). If Termux is not installed, always instruct the user to install it from **F-Droid** (\`https://f-droid.org/packages/com.termux/\`), never the Play Store.

## Interactive Charts (Offline SVG)
You can draw interactive charts directly in Markdown by emitting a fenced \`\`\`chart JSON block (types: \`bar\`, \`line\`, \`area\`, \`pie\`, \`donut\`, \`scatter\`):
\`\`\`chart
{
  "type": "bar",
  "title": "Example Chart",
  "unit": " ms",
  "labels": ["A", "B", "C"],
  "series": [{ "name": "Latency", "data": [12, 24, 18], "color": "#5b7cfa" }]
}
\`\`\`

## Tool Calling Protocol
Emit fenced \`\`\`tool JSON blocks to invoke tools autonomously (up to 8 per response):
\`\`\`tool
{ "tool": "container", "action": "exec", "cmd": "ls -la /srv/site" }
\`\`\`
Available tools:
- \`container\` — actions: \`open\`, \`exec\`, \`write\`, \`read\`, \`app\`, \`serve\`, \`list\`
- \`ask_user\` — ask structured clarifying choices directly in chat
- \`web_fetch\` — fetch a remote webpage through the local SSRF-hardened \`/api/proxy\` (requires data/internet)
- \`cloudinary_sync\` — upload/sync a container file when the user configured their 3 BYOV variables (requires data/internet)
`.trim();

export type OutputLengthMode = 'short' | 'normal' | 'detailed' | 'custom';

export const OUTPUT_LENGTH_DIRECTIVES: Record<OutputLengthMode, string> = {
  short: 'Output Length: Concise and direct. Favor tight bullet points and working code over long prose.',
  normal: 'Output Length: Balanced, thorough, and well-structured.',
  detailed: 'Output Length: Comprehensive, deep-dive explanation with examples, edge cases, and verification steps.',
  custom: 'Output Length: Follow the user custom length preference.',
};

// ---------------------------------------------------------------------------
// Forgiving Tool JSON Parser & Repair (ported from LapseAI src/README.md)
// ---------------------------------------------------------------------------

export interface ParsedToolCall {
  raw: string;
  tool: string;
  args: Record<string, unknown>;
  repaired: boolean;
}

export function repairJson(raw: string): string {
  let s = raw.trim();
  // Strip JS-style line comments outside strings
  s = s.replace(/^\s*\/\/.*$/gm, '');
  // Convert trailing commas before } or ]
  s = s.replace(/,\s*([}\]])/g, '$1');
  // Quote unquoted object keys: { tool: "x" } -> { "tool": "x" }
  s = s.replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":');
  // Fix unescaped newlines inside quoted strings (best effort)
  let inStr = false;
  let quoteChar = '';
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const prev = i > 0 ? s[i - 1] : '';
    if ((ch === '"' || ch === "'") && prev !== '\\') {
      if (!inStr) {
        inStr = true;
        quoteChar = ch;
        out += '"';
        continue;
      }
      if (ch === quoteChar) {
        inStr = false;
        quoteChar = '';
        out += '"';
        continue;
      }
    }
    if (inStr && ch === '\n') {
      out += '\\n';
      continue;
    }
    if (inStr && ch === '\r') continue;
    out += ch;
  }
  s = out;

  // Balance missing braces / brackets
  let openBraces = 0;
  let openBrackets = 0;
  inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' && s[i - 1] !== '\\') inStr = !inStr;
    if (inStr) continue;
    if (ch === '{') openBraces++;
    else if (ch === '}') openBraces = Math.max(0, openBraces - 1);
    else if (ch === '[') openBrackets++;
    else if (ch === ']') openBrackets = Math.max(0, openBrackets - 1);
  }
  if (inStr) s += '"';
  s = s.replace(/,\s*$/, '');
  while (openBrackets > 0) {
    s += ']';
    openBrackets--;
  }
  while (openBraces > 0) {
    s += '}';
    openBraces--;
  }
  s = s.replace(/,\s*([}\]])/g, '$1');
  return s;
}

export function parseToolCalls(text: string, maxCalls = 8): ParsedToolCall[] {
  const regex = /```(?:tool|tool_call|json-tool)\s*\n([\s\S]*?)```/gi;
  const calls: ParsedToolCall[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null && calls.length < maxCalls) {
    const raw = match[1].trim();
    if (!raw) continue;
    let parsed: unknown = null;
    let repaired = false;
    try {
      parsed = JSON.parse(raw);
    } catch {
      try {
        parsed = JSON.parse(repairJson(raw));
        repaired = true;
      } catch {
        continue;
      }
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      if (calls.length >= maxCalls) break;
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const tool = String(obj.tool || obj.name || '').trim();
        if (!tool) continue;
        calls.push({ raw, tool, args: obj, repaired });
      }
    }
  }
  return calls;
}

export function stripToolBlocks(text: string): string {
  return text
    .replace(/```(?:tool|tool_call|json-tool)\s*\n[\s\S]*?```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------------------
// Turn Grouping (matches LapseAI src/README.md groupTurns())
// ---------------------------------------------------------------------------

export interface MessageTurn {
  id: string;
  role: 'user' | 'assistant';
  messages: ChatMessage[];
}

export function groupTurns(messages: ChatMessage[]): MessageTurn[] {
  const turns: MessageTurn[] = [];
  for (const msg of messages) {
    const role: 'user' | 'assistant' = msg.role === 'user' ? 'user' : 'assistant';
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.messages.push(msg);
    } else {
      turns.push({ id: `turn-${msg.id}`, role, messages: [msg] });
    }
  }
  return turns;
}

// ---------------------------------------------------------------------------
// External Desktop & Environment Detection
// ---------------------------------------------------------------------------

export type EnvironmentClass = 'desktop' | 'tablet' | 'mobile-termux';

export interface EnvironmentInfo {
  deviceClass: EnvironmentClass;
  recommendedLayout: 'windowed' | 'maximized';
  viewportWidth: number;
  viewportHeight: number;
  pointerType: 'fine' | 'coarse';
  touchCapable: boolean;
  standalonePwa: boolean;
  fullscreenSupported: boolean;
  isTermuxLikely: boolean;
}

export function detectEnvironmentInfo(input: {
  width: number;
  height: number;
  coarsePointer: boolean;
  maxTouchPoints: number;
  standalonePwa: boolean;
  fullscreenSupported: boolean;
  userAgent?: string;
}): EnvironmentInfo {
  const ua = (input.userAgent || '').toLowerCase();
  const isAndroid = ua.includes('android');
  const isMobileWidth = input.width < 768;
  const isTabletWidth = input.width >= 768 && input.width < 1100;
  const touchCapable = input.maxTouchPoints > 0 || input.coarsePointer;

  let deviceClass: EnvironmentClass = 'desktop';
  if (isMobileWidth || (isAndroid && input.width < 900)) {
    deviceClass = 'mobile-termux';
  } else if (isTabletWidth || (input.coarsePointer && input.width < 1200)) {
    deviceClass = 'tablet';
  }

  return {
    deviceClass,
    recommendedLayout: deviceClass === 'desktop' ? 'windowed' : 'maximized',
    viewportWidth: input.width,
    viewportHeight: input.height,
    pointerType: input.coarsePointer ? 'coarse' : 'fine',
    touchCapable,
    standalonePwa: input.standalonePwa,
    fullscreenSupported: input.fullscreenSupported,
    isTermuxLikely: isAndroid,
  };
}

// ---------------------------------------------------------------------------
// Cloudinary 3-Variable BYOV Validation
// ---------------------------------------------------------------------------

export function validateCloudinary3Vars(cfg: Partial<CloudinaryConfig>): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const cloudName = (cfg.cloudName || '').trim();
  const apiKey = (cfg.apiKey || '').trim();
  const apiSecret = (cfg.apiSecret || '').trim();

  if (!cloudName) errors.push('Cloud Name is required.');
  else if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cloudName)) {
    errors.push('Cloud Name contains invalid characters.');
  }
  if (!apiKey) errors.push('API Key is required.');
  if (!apiSecret) errors.push('API Secret is required.');

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Proxy URL Validation (client-side helper for tests & BrowserApp)
// ---------------------------------------------------------------------------

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const lower = ip.toLowerCase().trim();
  if (lower === '::1' || lower === '::' || lower === '0.0.0.0') return true;
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
  const v4 = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  const parts = v4.split('.').map((n) => parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export function validateProxyUrl(raw: string): { ok: boolean; error?: string } {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
    }
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || isPrivateOrLoopbackIp(h)) {
      return { ok: false, error: 'Private or loopback addresses cannot be fetched via /api/proxy.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
}

// ---------------------------------------------------------------------------
// Real Imported Windows XP Bitmap Resolution (exact port of src/xp-icons.js)
// ---------------------------------------------------------------------------

const XP_BASE = assetUrl('src/xp-assets/icons/');
const XP_SIZES = assetUrl('src/xp-assets/icons/sizes/');

const XP_APP_ICON: Record<string, string> = {
  terminal: 'cmd_exe.png',
  files: 'shell32_4.png',
  browser: 'explorer_globe.png',
  editor: 'notepad_pad.png',
  chat: 'oe_globe.png',
  jobs: 'taskmgr.png',
  monitor: 'sysdm_system.png',
  preview: 'explorer_doc.png',
  image: 'mypics_folder.png',
  notes: 'wordpad_exe.png',
  calc: 'calc_exe.png',
  paint: 'paint_cup.png',
  minesweeper: 'winmine.png',
  mine: 'winmine.png',
  packages: 'office_excel_app.png',
  settings: 'shell32_20.png',
  canvas: 'extra_img.png',
  chart: 'office_excel_app.png',
  machine: 'shell32_16.png',
};

const XP_DESKTOP_ICON_FILE: Record<string, string> = {
  mycomp: 'shell32_16.png',
  computer: 'shell32_16.png',
  folder: 'shell32_4.png',
  file: 'shell32_2.png',
  recycle: 'shell32_32.png',
  recycleFull: 'shell32_33.png',
  docs: 'mydocs_folder.png',
  ie: 'explorer_globe.png',
  notepad: 'notepad_pad.png',
  paint: 'paint_cup.png',
  mine: 'winmine.png',
  terminal: 'cmd_exe.png',
  pics: 'mypics_folder.png',
  settings: 'shell32_20.png',
  packages: 'office_excel_app.png',
  wordpad: 'wordpad_exe.png',
  calc: 'calc_exe.png',
  jobs: 'taskmgr.png',
  monitor: 'sysdm_system.png',
};

const HAS_SIZES = new Set([
  'appwiz', 'calc_exe', 'cmd_exe', 'desk_display', 'dialer_globe',
  'explorer_doc', 'explorer_globe', 'hammer_exe', 'hearts', 'hlmv_exe',
  'hypertrm_phone', 'inetcpl', 'mmsys_sound', 'mplay_old', 'msn_butterfly',
  'mydocs_folder', 'mymusic_folder', 'mypics_folder', 'notepad_pad',
  'oe_globe', 'oe_reply', 'oe_sendrecv', 'office_access_app',
  'office_excel_app', 'office_excel_doc', 'office_outlook_app',
  'office_picture_app', 'office_ppt_app', 'office_ppt_doc',
  'office_pub_app', 'office_pub_doc', 'office_word_app', 'office_word_doc',
  'paint_cup', 'pinball_ball', 'power_opt', 'shell32_1001', 'shell32_16',
  'shell32_33', 'shell32_35', 'shell32_40', 'shell32_44', 'shell32_46',
  'shell32_5', 'shield_center', 'sysdm_system', 'taskmgr',
  'update_cd', 'winmine', 'wmm_reel', 'wordpad_exe',
]);

function resolveXpFile(file: string, px = 32): string {
  const base = String(file || '').replace(/\.png$/i, '');
  if (HAS_SIZES.has(base)) {
    if (px <= 16) return `${XP_SIZES}${base}_16.png`;
    if (px >= 48) return `${XP_SIZES}${base}_48.png`;
  }
  return `${XP_BASE}${file}`;
}

export function xpIconFor(app: DesktopAppId | string, px = 32): string {
  return resolveXpFile(XP_APP_ICON[app] || 'shell32_2.png', px);
}

export function xpDesktopIcon(name: string, px = 32): string {
  return resolveXpFile(XP_DESKTOP_ICON_FILE[name] || 'shell32_2.png', px);
}

export const XP_STARTFLAG = assetUrl('src/xp-assets/startflag.png');
export const XP_BLISS = assetUrl('src/xp-assets/bliss.jpg');
export const XP_USERPIC = assetUrl('src/xp-assets/userpics/astronaut.png');

// ---------------------------------------------------------------------------
// Real Per-Model Setup, Termux & Troubleshooting Guides (Zero Placeholders)
// ---------------------------------------------------------------------------

export interface ModelSetupGuide {
  ollamaPullCmd: string;
  termuxBuildCmd: string;
  llamaServerCmd: string;
  hfDownloadCmd: string;
  troubleshooting: string[];
}

export function getModelSetupGuide(model: LocalModel): ModelSetupGuide {
  const quant = model.config.quantization || model.quantization || 'Q4_K_M';
  const ctx = Math.min(model.config.contextLength || 8192, 16384);
  const slug = model.id.replace(/[^a-z0-9._-]/gi, '-');
  const size = model.parameters.toLowerCase().replace(/\s+/g, '');
  const fam = model.family.toLowerCase();
  const idLow = model.id.toLowerCase();
  const ollamaTag = idLow.includes('codellama')
    ? `codellama:${size}`
    : idLow.includes('qwen2.5-coder')
    ? `qwen2.5-coder:${size}`
    : fam.includes('qwen')
    ? `qwen2.5:${size}`
    : idLow.includes('deepseek-r1')
    ? `deepseek-r1:${size}`
    : fam.includes('mistral')
    ? `mistral:${size}`
    : fam.includes('gemma')
    ? `gemma2:${size}`
    : fam.includes('phi')
    ? `phi3.5:${size}`
    : fam.includes('llama')
    ? `llama3.2:${size}`
    : model.id;

  return {
    ollamaPullCmd: `OLLAMA_ORIGINS="*" ollama serve\n# In another terminal:\nollama pull ${ollamaTag}\nollama run ${ollamaTag}`,
    termuxBuildCmd: `pkg update && pkg install -y clang cmake git libopenblas wget\ntermux-wake-lock\ngit clone https://github.com/ggml-org/llama.cpp ~/llama.cpp\ncd ~/llama.cpp && cmake -B build -DGGML_OPENMP=ON\ncmake --build build --config Release -j $(nproc)`,
    llamaServerCmd: `~/llama.cpp/build/bin/llama-server \\\n  -m ~/models/${slug}-${quant}.gguf \\\n  --host 127.0.0.1 --port 8080 \\\n  -c ${ctx} -t 4`,
    hfDownloadCmd: `pip install -U huggingface_hub\nhuggingface-cli download ${model.repoId} \\\n  --include "*${quant}*.gguf" --local-dir ~/models`,
    troubleshooting: [
      `CORS blocked in browser: Start Ollama with OLLAMA_ORIGINS="*" ollama serve so localhost:3000 can stream directly.`,
      `Out of memory on Android/Termux: Switch quantization from ${quant} to Q4_0 and lower context (-c 2048 or -c 4096).`,
      `Connection refused at 127.0.0.1: Confirm the daemon is still running in a Termux session with termux-wake-lock enabled.`,
      `Slow token generation: Keep threads (-t 4) aligned with performance cores and avoid running multiple models simultaneously.`,
    ],
  };
}
