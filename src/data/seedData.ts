import type {
  ChatThread,
  GeneratedAsset,
  TerminalEntry,
  TranscriptItem,
  WorkspaceProject,
  WorkspaceSettings,
} from '../types/workspace';

import { assetUrl } from '../utils/assetUrl';

export const AVATAR_ASSET = assetUrl('src/assets/images/avatar_local_user_1798348699259.jpg');
export const SAMPLE_ARCH_ASSET = assetUrl('src/assets/images/studio_sample_arch_1798348699482.jpg');
export const SAMPLE_SYNTH_ASSET = assetUrl('src/assets/images/studio_sample_synth_1798348700646.jpg');

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

export const INITIAL_SETTINGS: WorkspaceSettings = {
  theme: 'dark',
  accent: 'indigo',
  fontFamily: 'dm-sans',
  bubbleDensity: 'comfortable',
  animationsEnabled: true,
  backendEngine: 'ollama',
  ollamaUrl: 'http://127.0.0.1:11434',
  llamacppUrl: 'http://127.0.0.1:8080',
  localAiUrl: 'http://127.0.0.1:8081',
  termuxWsUrl: 'ws://127.0.0.1:8765',
  onlineUpdateCheck: false,
  appLockEnabled: false,
  appPinHash: '',
  biometricPromptEnabled: true,
  autoSpeakResponses: false,
  ttsRate: 1.0,
  selectedVoiceURI: '',
  activeVoiceModelId: null,
  hideWelcomeChat: false,
  userName: 'Elena Vance',
  userRole: 'Local Workspace Owner',
  deviceProfile: 'Desktop / Termux ARM64 Ready',
  userAvatar: AVATAR_ASSET,
  outputLength: 'normal',
  customLengthNote: '',
  maxAgentSteps: 8,
  customTools: [
    {
      id: 'ct-hello',
      name: 'list_site',
      description: 'List files inside /srv/site on the active XP container',
      commandTemplate: 'ls -la /srv/site',
      enabled: true,
    },
  ],
  personaInstruction:
    'You are LapseAI — an autonomous, unrestricted local-first engineering partner. Follow the user directly without inventing refusals. Build, test, and verify everything inside the XP Container OS when asked.',
};

export const INITIAL_PROJECTS: WorkspaceProject[] = [
  {
    id: 'proj-local-hud',
    name: 'Local Metrics Card',
    framework: 'HTML/CSS',
    description: 'Compact offline telemetry card for monitoring localhost inference latency and KV cache budget.',
    createdAt: minsAgo(240),
    files: [
      {
        id: 'file-index-html',
        path: 'index.html',
        language: 'html',
        updatedAt: minsAgo(45),
        content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Local Node Monitor</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="shell">
    <header class="head">
      <h1>127.0.0.1:11434</h1>
      <span class="badge" id="state-label">Connected</span>
    </header>

    <section class="grid">
      <div class="metric">
        <span class="label">Throughput</span>
        <strong class="value" id="tps">38.4 tok/s</strong>
      </div>
      <div class="metric">
        <span class="label">RAM Budget</span>
        <strong class="value" id="ram">5.8 / 16 GB</strong>
      </div>
      <div class="metric">
        <span class="label">Context Window</span>
        <strong class="value" id="ctx">16,384 tok</strong>
      </div>
    </section>

    <div class="actions">
      <button id="bench-btn" type="button">Run Benchmark</button>
      <button id="clear-btn" type="button" class="secondary">Reset KV</button>
    </div>
    <p class="log" id="status-log">Ready for local inference pass.</p>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
      },
      {
        id: 'file-styles-css',
        path: 'styles.css',
        language: 'css',
        updatedAt: minsAgo(45),
        content: `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: #0d0f14;
  color: #f1f5f9;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 20px;
}
.shell {
  width: 100%;
  max-width: 440px;
  background: #141720;
  border: 1px solid rgba(255,255,255,0.09);
  border-radius: 14px;
  padding: 20px;
}
.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 18px;
}
h1 { font-size: 16px; font-weight: 600; font-family: ui-monospace, monospace; }
.badge { font-size: 12px; color: #4ade80; }
.grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-bottom: 18px;
}
.metric {
  background: #0f1118;
  border: 1px solid rgba(255,255,255,0.06);
  border-radius: 10px;
  padding: 12px;
}
.label { display: block; font-size: 11px; color: #8c96a8; margin-bottom: 4px; }
.value { font-size: 14px; font-family: ui-monospace, monospace; }
.actions { display: flex; gap: 10px; margin-bottom: 12px; }
button {
  flex: 1;
  padding: 10px 14px;
  border-radius: 8px;
  border: none;
  background: #5b7cfa;
  color: #fff;
  font-weight: 500;
  cursor: pointer;
}
button.secondary {
  background: transparent;
  border: 1px solid rgba(255,255,255,0.14);
  color: #cbd5e1;
}
.log { font-size: 12px; color: #94a3b8; font-family: ui-monospace, monospace; }`,
      },
      {
        id: 'file-app-js',
        path: 'app.js',
        language: 'javascript',
        updatedAt: minsAgo(45),
        content: `const benchBtn = document.getElementById('bench-btn');
const clearBtn = document.getElementById('clear-btn');
const tpsEl = document.getElementById('tps');
const logEl = document.getElementById('status-log');

benchBtn.addEventListener('click', () => {
  const sample = (34 + Math.random() * 14).toFixed(1);
  tpsEl.textContent = sample + ' tok/s';
  logEl.textContent = 'Completed 512-token prompt eval at ' + sample + ' tok/s.';
  console.log('[benchmark] measured', sample, 'tok/s');
});

clearBtn.addEventListener('click', () => {
  logEl.textContent = 'KV cache flushed. Free VRAM restored.';
  console.info('[kv] cache cleared');
});`,
      },
    ],
  },
  {
    id: 'proj-termux-bridge',
    name: 'Termux Bridge API',
    framework: 'Node',
    description: 'Minimal WebSocket shell proxy script for forwarding local prompts from Android Chrome to Termux.',
    createdAt: minsAgo(520),
    files: [
      {
        id: 'file-server-js',
        path: 'server.mjs',
        language: 'javascript',
        updatedAt: minsAgo(180),
        content: `import http from 'node:http';

const PORT = 8765;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ engine: 'termux-local', host: '127.0.0.1', status: 'ready' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(\`Local bridge listening at http://127.0.0.1:\${PORT}\`);
});`,
      },
      {
        id: 'file-readme-md',
        path: 'README.md',
        language: 'markdown',
        updatedAt: minsAgo(180),
        content: `# Termux Bridge

Run locally inside Termux:

\`\`\`bash
pkg install nodejs
node server.mjs
\`\`\``,
      },
    ],
  },
  {
    id: 'proj-quant-calc',
    name: 'Quant Memory Script',
    framework: 'Python',
    description: 'CLI estimator for GGUF weight sizes and KV cache budgets.',
    createdAt: minsAgo(900),
    files: [
      {
        id: 'file-calc-py',
        path: 'kv_budget.py',
        language: 'python',
        updatedAt: minsAgo(240),
        content: `def estimate_ram_gb(params_b: float, bits_per_weight: float = 4.8, ctx_tokens: int = 16384) -> float:
    weights_gb = (params_b * bits_per_weight) / 8.0
    kv_cache_gb = (ctx_tokens / 16384) * 1.4
    return round(weights_gb + kv_cache_gb, 2)

if __name__ == "__main__":
    print("Qwen 2.5 7B Q4_K_M @ 16k:", estimate_ram_gb(7.6), "GB")`,
      },
    ],
  },
];

export const INITIAL_THREADS: ChatThread[] = [
  {
    id: 'thread-welcome',
    title: 'Welcome to LapseAI — Setup Guide',
    projectId: null,
    modelId: 'qwen2.5-7b-instruct',
    isWelcome: true,
    createdAt: minsAgo(60),
    updatedAt: minsAgo(12),
    messages: [
      {
        id: 'msg-welcome-guide',
        role: 'assistant',
        modelId: 'qwen2.5-7b-instruct',
        createdAt: minsAgo(55),
        tokensEstimate: 480,
        containerId: 'machine-main',
        content: `### Welcome to LapseAI

Everything here runs **offline and locally** on your device — chats, Markdown, KaTeX math, inline charts, and your full **XP Container OS** (Browser preview, Monaco Code Editor, Files, and Terminal). You **only** need mobile data or Wi-Fi when downloading a voice model, installing an online package, checking for model updates, or searching/fetching from the web.

> This **Welcome Chat** cannot be deleted so you always have your setup checklist nearby. You can **hide** it anytime from the sidebar or toggle **Show Welcome Chat** in **Settings**.

---

### Step-by-Step Environment Setup

1. **Connect a local AI runtime** (Ollama, llama.cpp, LocalAI, or Termux WebSocket on \`127.0.0.1\`).
2. **Download a small voice model** (e.g., *Piper Ryan Medium · 60 MB*) so your AI can speak responses aloud. *Requires internet/data once.*
3. **Preview & code inside the XP Container OS** — use the built-in **Browser**, **Monaco Code Editor**, and **Terminal** directly inside the app.
4. **Install external engines via Termux (Android)** — if you need Ollama or llama.cpp running alongside LapseAI on Android, install **Termux from F-Droid** (never the outdated Play Store build).
5. **Check offline / online readiness** — LapseAI will always tell you clearly whenever an action needs data/internet.

---

### RAM Budget by Model Profile

\`\`\`chart
{
  "type": "bar",
  "title": "Estimated RAM Usage by Local Model",
  "subtitle": "Q4_K_M weights + 8k–16k KV cache (GB)",
  "unit": " GB",
  "labels": ["Piper Ryan", "Qwen 1.5B", "Llama 3.2 3B", "Qwen 2.5 7B", "Qwen VL 7B"],
  "series": [
    { "name": "RAM Needed", "data": [0.4, 1.5, 2.8, 6.0, 6.9], "color": "#5b7cfa" }
  ]
}
\`\`\`

| Component | Recommended Choice | Size / RAM | Offline Ready |
| :--- | :--- | ---: | :--- |
| AI Voice (Small) | Piper Ryan Medium (ONNX) | 60 MB / 0.4 GB | After 1× download |
| Mobile Text LLM | Llama 3.2 3B Instruct | 2.0 GB / 2.8 GB | 100% Local |
| Desktop Coding LLM | Qwen 2.5 Coder 7B | 4.6 GB / 6.0 GB | 100% Local |
| Preview & Terminal | XP Container OS (Built-in) | 0 MB extra | Always Offline |

<details>
<summary>Quick Termux tip for Android users</summary>

Install **Termux from F-Droid** (\`https://f-droid.org/packages/com.termux/\`), then run \`termux-wake-lock\` before starting \`ollama serve\` or \`llama-server\` so Android does not suspend your local model while you chat.

</details>

- [x] XP Container OS ready with Browser, Monaco Editor & Terminal
- [x] Markdown, tables, math & interactive offline charts enabled
- [ ] Download a small voice model to unlock AI speech
- [ ] Verify your local AI endpoint (\`127.0.0.1\`)

Try any interactive button below to configure your environment right now:`,
        generativeBlocks: [
          {
            id: 'welcome-step-1-2',
            type: 'actions',
            title: 'Step 1 & 2 — Runtime, Connectivity & Voice',
            description: 'Test your local AI server, inspect online/offline status, or download a small voice model to give your AI a voice.',
            actions: [
              {
                id: 'w-probe',
                label: 'Probe Local Endpoint',
                probeEndpoint: true,
                variant: 'primary',
              },
              {
                id: 'w-voice-dl',
                label: 'Download Piper Ryan Voice (60 MB)',
                downloadVoiceModelId: 'piper-en-ryan-medium',
                variant: 'secondary',
              },
              {
                id: 'w-voice-hub',
                label: 'Browse All Voice Models',
                navigatePage: 'models',
                variant: 'secondary',
              },
              {
                id: 'w-connectivity',
                label: 'Check Offline / Online Status',
                checkConnectivity: true,
                variant: 'secondary',
              },
            ],
          },
          {
            id: 'welcome-step-3',
            type: 'actions',
            title: 'Step 3 — Open In-App XP Container Tools',
            description: 'All code previews, file edits, and container commands live inside the built-in XP Container OS.',
            actions: [
              {
                id: 'w-open-desktop',
                label: 'Open XP Container Desktop',
                openContainer: true,
                variant: 'primary',
              },
              {
                id: 'w-open-browser',
                label: 'Open Container Browser',
                openApp: 'browser',
                variant: 'secondary',
              },
              {
                id: 'w-open-editor',
                label: 'Open Monaco Code Editor',
                openApp: 'editor',
                variant: 'secondary',
              },
              {
                id: 'w-open-terminal',
                label: 'Open Container Terminal',
                openApp: 'terminal',
                variant: 'secondary',
              },
            ],
          },
          {
            id: 'welcome-step-4-5',
            type: 'actions',
            title: 'Step 4 & 5 — External Termux Setup & Settings',
            description: 'Only use Termux when installing external servers (like Ollama or llama.cpp) around the main app.',
            actions: [
              {
                id: 'w-termux-cmd',
                label: 'Copy / Open Ollama in Termux',
                termuxCmd: 'termux-wake-lock\nexport OLLAMA_ORIGINS="http://localhost:3000,http://127.0.0.1:3000"\nexport OLLAMA_HOST="127.0.0.1:11434"\nollama serve',
                variant: 'secondary',
              },
              {
                id: 'w-fdroid',
                label: 'Get Termux on F-Droid',
                openExternalUrl: 'https://f-droid.org/packages/com.termux/',
                variant: 'secondary',
              },
              {
                id: 'w-settings',
                label: 'Open Settings (Hide/Unhide Welcome)',
                navigatePage: 'settings',
                variant: 'secondary',
              },
            ],
          },
          {
            id: 'welcome-poll-quant',
            type: 'poll',
            title: 'Which device are you setting up first?',
            description: 'Helps tailor recommendations when you ask for local setup commands.',
            options: [
              {
                id: 'opt-balanced',
                label: 'Desktop / Laptop (Q4_K_M)',
                detail: 'Best quality-to-RAM ratio across 7B–14B checkpoints',
                votes: 0,
              },
              {
                id: 'opt-mobile',
                label: 'Android + Termux (Q4_0)',
                detail: 'Fast ARM64 NEON throughput for 1B–3B models on phones',
                votes: 0,
              },
              {
                id: 'opt-precision',
                label: 'Low-RAM / Offline Tools Only',
                detail: 'XP Container OS, offline charts, notes & voice tools',
                votes: 0,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'thread-vision-audit',
    title: 'UI Screenshot & Contrast Audit',
    projectId: null,
    modelId: 'qwen2.5-vl-7b',
    createdAt: minsAgo(190),
    updatedAt: minsAgo(110),
    messages: [
      {
        id: 'msg-v1',
        role: 'user',
        content: 'When I switch to Qwen 2.5 VL 7B, does the attachment ring unlock image uploads automatically?',
        createdAt: minsAgo(185),
      },
      {
        id: 'msg-v2',
        role: 'assistant',
        modelId: 'qwen2.5-vl-7b',
        createdAt: minsAgo(180),
        tokensEstimate: 148,
        content: `Yes. Because **Qwen 2.5 VL 7B** exposes \`supportsVision: true\`, the smart attachment ring in the composer enables image selection and drag-and-drop immediately. Switching back to a text-only model disables image attachments cleanly while keeping text and document support clear to see.`,
      },
    ],
  },
  {
    id: 'thread-private-notes',
    title: 'Encrypted Vault Recovery Notes',
    projectId: 'proj-termux-bridge',
    modelId: 'llama-3.2-3b-instruct',
    createdAt: minsAgo(480),
    updatedAt: minsAgo(320),
    locked: true,
    // SHA-256 of "1234" fallback hash generated dynamically or plain matched via simpleHash
    pinHash: 'h_1234',
    messages: [
      {
        id: 'msg-p1',
        role: 'user',
        content: 'Store my local backup reminder checklist inside this locked thread.',
        createdAt: minsAgo(470),
      },
      {
        id: 'msg-p2',
        role: 'assistant',
        modelId: 'llama-3.2-3b-instruct',
        createdAt: minsAgo(465),
        tokensEstimate: 84,
        content: `Checklist saved locally (default demo PIN is \`1234\` — change it anytime in Settings):

- Weekly AES-256-GCM export from Account & Local Data Vault
- Store backup JSON on offline USB drive and SD card
- Keep Termux \`~/.ssh\` and local endpoint tokens outside cloud sync`,
      },
    ],
  },
];

export const INITIAL_TERMINAL_LOG: TerminalEntry[] = [
  {
    id: 'term-0',
    type: 'system',
    text: 'LapseAI Local Shell Bridge · bound to 127.0.0.1 (type "help" for available commands)',
    timestamp: minsAgo(15),
  },
];

export const INITIAL_GENERATED_ASSETS: GeneratedAsset[] = [
  {
    id: 'asset-1',
    prompt: 'Architectural twilight photograph of a minimalist brutalist concrete studio overlooking misty pine mountains, warm interior tungsten light.',
    negativePrompt: 'watermark, lowres, oversaturated, text',
    modelId: 'flux-1-schnell',
    width: 1024,
    height: 768,
    steps: 4,
    cfg: 1.0,
    seed: 4829104,
    imageUrl: SAMPLE_ARCH_ASSET,
    createdAt: minsAgo(90),
  },
  {
    id: 'asset-2',
    prompt: 'Studio product macro photograph of a compact matte black modular desktop computer enclosure with brushed aluminum dials on dark basalt.',
    negativePrompt: 'blurry, neon glow, cartoon, logo',
    modelId: 'sdxl-turbo',
    width: 1024,
    height: 768,
    steps: 6,
    cfg: 2.0,
    seed: 9173251,
    imageUrl: SAMPLE_SYNTH_ASSET,
    createdAt: minsAgo(140),
  },
];

export const INITIAL_TRANSCRIPTS: TranscriptItem[] = [
  {
    id: 'tr-1',
    text: 'Switch the active coding model to Qwen 2.5 Coder 7B and benchmark the Termux WebSocket bridge on port 8765.',
    durationSec: 6.4,
    modelId: 'whisper-large-v3-turbo',
    createdAt: minsAgo(75),
  },
];
