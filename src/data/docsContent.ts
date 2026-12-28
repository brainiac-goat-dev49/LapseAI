export interface DocSection {
  id: string;
  category: string;
  title: string;
  summary: string;
  keywords: string[];
  body: string;
  codeExample?: { label: string; language: string; code: string };
}

export const DOCS_SECTIONS: DocSection[] = [
  {
    id: 'termux-setup',
    category: 'Android & Termux',
    title: 'Running Local Models on Android with Termux',
    summary: 'Install Ollama or llama.cpp directly inside Termux with zero root access and bind LapseAI to 127.0.0.1.',
    keywords: ['termux', 'android', 'arm64', 'llama.cpp', 'ollama', 'mobile', 'phone', 'wakelock'],
    body: `LapseAI is optimized for small mobile viewports and low-RAM ARM64 devices. Install Termux from F-Droid (avoid the outdated Play Store build), keep the CPU awake with termux-wake-lock, and compile llama.cpp with NEON/FP16 flags for brisk token generation on Snapdragon and Dimensity processors.`,
    codeExample: {
      label: 'Termux Setup Script',
      language: 'bash',
      code: `pkg update && pkg upgrade -y
pkg install git cmake clang libopenblas -y
termux-wake-lock

git clone https://github.com/ggerganov/llama.cpp
cd llama.cpp && cmake -B build -DGGML_OPENMP=ON
cmake --build build --config Release -j $(nproc)

# Start local OpenAI-compatible server on localhost
./build/bin/llama-server \\
  -m ~/models/Llama-3.2-3B-Instruct-Q4_K_M.gguf \\
  --host 127.0.0.1 --port 8080 -c 8192`,
    },
  },
  {
    id: 'localhost-endpoints',
    category: 'Networking',
    title: 'Configuring Localhost Endpoints (127.0.0.1)',
    summary: 'Connect LapseAI to Ollama, llama.cpp server, LocalAI, or a custom Termux WebSocket bridge.',
    keywords: ['localhost', '127.0.0.1', '11434', 'ollama', 'cors', 'endpoint', 'localai', 'websocket', '8080'],
    body: `By default, LapseAI runs in self-contained Local Adapter mode so every workflow—streaming chat, model pulls, terminal commands, and live preview—works immediately offline. When connecting to a live daemon on the same device, enable CORS for your local origin and configure the endpoint URL in Settings.`,
    codeExample: {
      label: 'Ollama CORS & Serve Command',
      language: 'bash',
      code: `# Allow LapseAI running on localhost:3000 to reach Ollama
export OLLAMA_ORIGINS="http://localhost:3000,http://127.0.0.1:3000"
export OLLAMA_HOST="127.0.0.1:11434"
ollama serve

# Pull a fast model without leaving the CLI (or use Model Hub)
ollama pull qwen2.5:7b-instruct-q4_K_M`,
    },
  },
  {
    id: 'quantization-guide',
    category: 'Model Optimization',
    title: 'Choosing GGUF Quantization & Context Windows',
    summary: 'Balance RAM footprint, token throughput, and reasoning fidelity across Q4_K_M, Q5_K_M, Q8_0, and IQ4_XS.',
    keywords: ['quantization', 'gguf', 'q4_k_m', 'q8_0', 'q5_k_m', 'ram', 'vram', 'context', 'kv cache'],
    body: `Quantization compresses model weights so larger parameter counts fit comfortably inside laptop RAM or mobile memory. As a rule of thumb: Q4_K_M preserves ~99% of baseline quality at roughly 0.6 GB per billion parameters. Reserve Q8_0 for compact 1B–3B models or vision projectors where precision matters most. For rolling conversation memory of 20+ messages, keep KV cache context at 8,192–32,768 tokens depending on free memory.`,
    codeExample: {
      label: 'Quick Memory Estimation Formula',
      language: 'text',
      code: `Model RAM ≈ (Params_B × Bits_Per_Weight / 8) + KV_Cache_Overhead
Example: Qwen 2.5 7B @ Q4_K_M (~4.8 bpw) + 16k ctx
  Weights: 7.6 × 0.60 ≈ 4.6 GB
  KV Cache (fp16):      ~1.4 GB
  Total Required:       ~6.0 GB free RAM/VRAM`,
    },
  },
  {
    id: 'multimodal-ring',
    category: 'Workspace Features',
    title: 'Dynamic Multimodal Ring & Voice Pipeline',
    summary: 'How attachment capabilities and offline STT/TTS adapt automatically to the active local model.',
    keywords: ['multimodal', 'vision', 'attachment', 'upload', 'voice', 'stt', 'tts', 'whisper', 'kokoro', 'piper'],
    body: `The smart attachment ring in the chat composer monitors the active model's capability flags. Switching to a Vision-Language checkpoint such as Qwen 2.5 VL 7B unlocks image drag-and-drop and visual analysis. Audio recording binds to your browser's local speech recognition or a paired whisper.cpp endpoint, while message playback uses local speech synthesis compatible with Piper and Kokoro voice servers.`,
  },
  {
    id: 'sandbox-terminal',
    category: 'XP Container OS',
    title: 'In-App Browser, Code Editor, Terminal & Permissions',
    summary: 'Preview apps, edit code with Monaco, and run shell commands directly inside the XP Container OS.',
    keywords: ['terminal', 'container', 'browser', 'editor', 'monaco', 'permissions', 'shell', 'charts'],
    body: `Each model in the Model Hub carries its own permission profile: Shell Execution, File Read/Write, Package Install, Dev Server Control, and Online Update Check. Instead of separate preview drawers, LapseAI runs a built-in XP Container OS with a Browser for live HTML previews, a full Monaco Code Editor, and a Terminal. For installing external LLM servers around the main app on Android, use Termux from F-Droid.`,
  },
  {
    id: 'privacy-vault',
    category: 'Privacy & Security',
    title: 'Zero-Cloud Guarantee & Encrypted Local Vault',
    summary: 'Protect sensitive threads with local PIN locks and export AES-256-GCM encrypted backups.',
    keywords: ['privacy', 'offline', 'vault', 'encrypt', 'aes', 'backup', 'export', 'import', 'pin', 'lock'],
    body: `All chats, container files, downloaded voice profiles, and model settings remain inside your browser's local IndexedDB storage. Data/internet is only needed when downloading a voice model or package, checking updates, or searching/fetching online. Use the Local Data Vault to download plaintext JSON archives or passphrase-encrypted backups protected via the Web Crypto API (PBKDF2 + AES-256-GCM).`,
  },
  {
    id: 'keyboard-shortcuts',
    category: 'Productivity',
    title: 'Keyboard Shortcuts Reference',
    summary: 'Navigate chats, toggle the split-screen IDE, and lock the workspace without touching the mouse.',
    keywords: ['keyboard', 'shortcuts', 'hotkeys', 'cmd', 'ctrl', 'navigation'],
    body: `Master LapseAI with fast single-chord shortcuts. All chords work across desktop browsers and Bluetooth keyboards attached to tablets or Android devices.`,
    codeExample: {
      label: 'Global & Composer Shortcuts',
      language: 'text',
      code: `Ctrl/Cmd + K       Focus quick chat search
Ctrl/Cmd + N       Create new chat thread
Ctrl/Cmd + B       Toggle navigation sidebar
Ctrl/Cmd + Shift+L Lock application immediately
Enter              Send message (Shift + Enter for newline)
Esc                Close open modal, dropdown, or context menu`,
    },
  },
  {
    id: 'base-awareness',
    category: 'Architecture',
    title: 'Built-In App Awareness & Custom System Prompts',
    summary: 'How LapseAI blends your custom alignment instructions with invisible workspace runtime context.',
    keywords: ['system prompt', 'awareness', 'uncensored', 'alignment', 'instructions', 'rolling memory'],
    body: `Every model call automatically prepends a compact, hidden architectural context describing LapseAI's pages, sandbox preview, terminal permissions, and generative UI capabilities. Your own custom System Instructions always govern tone, boundaries, and behavior—there are zero hardcoded external cloud safety filters or opinionated overrides.`,
  },
];
