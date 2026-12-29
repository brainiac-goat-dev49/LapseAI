# LapseAI

**A local-first, offline-capable AI workspace and installable Progressive Web App (PWA) with an embedded Windows XP Container OS, offline Monaco code editor, interactive charts, and local runtime support.**

Everything inside LapseAI runs locally on your device — chats, Markdown, KaTeX math, interactive offline charts, persistent files, Monaco code editing, terminal commands, and your encrypted data vault. **Zero cloud AI APIs are required.** Mobile data or Wi-Fi is only needed when downloading a voice model, installing an online npm package, checking for model updates, or fetching a remote webpage.

---

## Table of Contents

- [Key Features](#key-features)
- [Offline-First Philosophy](#offline-first-philosophy)
- [Built-in XP Container OS Apps](#built-in-xp-container-os-apps)
- [Local AI Runtime Setup](#local-ai-runtime-setup)
  - [Desktop (Ollama / llama.cpp / LocalAI)](#desktop-ollama--llamacpp--localai)
  - [Android (Termux from F-Droid)](#android-termux-from-f-droid)
- [Running Locally](#running-locally)
- [Deploying to GitHub Pages (Offline PWA)](#deploying-to-github-pages-offline-pwa)
  - [Automatic Workflow](#automatic-workflow)
  - [First-Time Repository Setup](#first-time-repository-setup)
  - [Static GitHub Pages vs. Full-Stack Local Server](#static-github-pages-vs-full-stack-local-server)
- [Optional Server Routes (`server.ts`)](#optional-server-routes-serverts)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Project Structure](#project-structure)
- [Testing & Verification](#testing--verification)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)

---

## Key Features

- **Local-First Chat Workspace**
  - Connects directly to local inference backends on `127.0.0.1` (**Ollama**, **llama.cpp**, **LocalAI**, or **Termux WebSocket**).
  - Rich **GFM Markdown**, tables, task lists, collapsible `<details>`, **KaTeX math**, and syntax-highlighted code blocks.
  - **One-click code actions**: send HTML snippets directly to **Preview in Browser** (`/srv/site/preview.html`) or open any snippet in the built-in **Monaco Code Editor** (`/home/user/snippets/`).
  - **Interactive Offline Charts**: renders fenced `chart` / `lapse-chart` JSON blocks as responsive, hoverable SVG charts (`bar`, `line`, `area`, `pie`, `donut`, `scatter`) with zero external charting CDNs.
  - **Message Actions**: copy, edit, toggle raw Markdown, regenerate, branch conversation, read aloud (voice-model gated), **Pin / Unpin** messages locally, and delete.
  - **Welcome Chat Setup Guide**: pinned interactive onboarding chat that cannot be deleted—only hidden from the sidebar or toggled via **Settings → Show Welcome Chat**.
  - **Thread & App PIN Locking**: lock sensitive threads or the entire workspace with a local PIN (plus optional device biometric shortcut).
  - **Multimodal Composer**: dynamic attachment indicator that enables image uploads when a vision-capable model (e.g., Qwen 2.5 VL) is active.

- **Voice Model Gating (Offline TTS)**
  - No voice model is pre-installed by default to keep initial storage light.
  - AI speech playback requires downloading and activating a small voice pack (such as **Piper Ryan Medium · 60 MB**) from the **Welcome Chat**, **Settings**, or **Model Hub → Text-to-Speech**.
  - Once downloaded, speech works offline with adjustable playback speed.

- **Embedded XP Container OS**
  - Persistent virtual filesystem (`IndexedDB`) with per-chat and shared container machines.
  - Switch between classic **Windows XP Luna** theme (with authentic icons and Bliss wallpaper) and **Dark OS** mode.
  - Embeds live container cards inside chat threads or opens fullscreen from the **Machines** sidebar.

- **Model Hub (60+ Curated Local Models)**
  - Browse offline text, coding, vision, TTS, STT, and image-generation profiles with quantization, RAM estimates, Termux compatibility badges, and copyable setup guides.
  - Dedicated voice model download, activation, and removal controls.

- **Quick Tools, Docs & Data Vault**
  - Offline utilities (document summarizer, regex tester, voice dictation interface, and local image-gen endpoint integration).
  - Built-in documentation covering offline rules, runtime adapters, XP Container OS, and Termux setup.
  - Local **Data Vault** for inspecting storage stats, exporting JSON backups, and managing workspace data.

- **Installable Offline PWA**
  - Generated Web App Manifest (`manifest.webmanifest`), standard & maskable PNG icons (`192x192`, `512x512`), iOS `apple-touch-icon.png` (`180x180`), and auto-updating **Workbox** service worker (`registerType: 'autoUpdate'`).
  - Precaches the app shell, assets, and offline **Monaco Editor** workers so LapseAI launches standalone and works offline after the first visit.
  - Includes an in-app **Install App / Install Guide** button (header + Settings) with Chromium install prompt handling and iOS Safari instructions, plus an automatic **Offline Mode** status indicator.

---

## Offline-First Philosophy

| Action | Requires Internet / Data? |
| :--- | :---: |
| Chat UI, history, PIN locking, Welcome Chat | No |
| Markdown, KaTeX math, interactive SVG charts | No |
| XP Container OS (Files, Terminal, Monaco, Browser for local sites, Notes, Paint, Calc, Minesweeper, Jobs, Monitor) | No |
| Local AI inference (`127.0.0.1` Ollama / llama.cpp / LocalAI / Termux) | No |
| AI speech playback (after voice model is downloaded) | No |
| Downloading a voice model or pulling a new model | **Yes** |
| Installing online npm packages inside Container Packages | **Yes** |
| Checking for model updates (strictly opt-in in Settings) | **Yes** |
| Fetching remote web pages (`/api/proxy`) or Cloudinary BYOV sync | **Yes** |

Whenever an online action is triggered while offline, LapseAI informs you clearly instead of failing silently.

---

## Built-in XP Container OS Apps

| App | Description |
| :--- | :--- |
| **My Documents (`files`)** | Persistent virtual file explorer with folders, search, import, Recycle Bin (`/.trash`), ZIP export, and optional Cloudinary sync. |
| **Command Prompt (`terminal`)** | POSIX-style shell over the virtual filesystem (`ls`, `cd`, `cat`, `node`, `curl`, `serve`, `npm`, pipes, redirects). |
| **Internet Explorer (`browser`)** | Previews local container sites served from `/srv/site` (`localhost:8080`) with asset inlining, and remote URLs via `/api/proxy` when the local Express server is running. |
| **Monaco Editor (`editor`)** | Bundled offline Monaco editor with static language workers, syntax highlighting, `lapse` dark & `lapse-xp` light themes, find/replace, and JS runner. |
| **WordPad Notes (`notes`)** | Markdown & plain-text notes persisted inside `/home/user`. |
| **Package Manager (`packages`)** | Installs npm packages into the container's offline `/node_modules` directory. |
| **Jobs Queue (`jobs`)** | Tracks background shell commands, live logs, filters, and stop controls. |
| **Paint (`paint`)** | Canvas bitmap editor with PNG export to container disk, device, or optional Cloudinary sync. |
| **Calculator (`calc`)** | Safe recursive-descent math calculator with persistent history tape. |
| **Minesweeper (`minesweeper`)** | Classic XP Minesweeper with best times saved to `/home/user/.minesweeper.json`. |
| **System Monitor (`monitor`)** | Inspects virtual disk usage, active localhost servers, event logs, and device class. |
| **Control Panel (`settings`)** | Switches XP Luna / Dark OS themes, wallpaper, hostname, and optional 3-variable Cloudinary BYOV sync. |

---

## Local AI Runtime Setup

LapseAI connects to local servers directly from your browser via **Settings → Local Runtime Endpoints**.

### Desktop (Ollama / llama.cpp / LocalAI)

Default endpoint addresses:

| Adapter | Default URL |
| :--- | :--- |
| **Ollama** | `http://127.0.0.1:11434` |
| **llama.cpp** | `http://127.0.0.1:8080` |
| **LocalAI** | `http://127.0.0.1:8081` |
| **Termux WebSocket** | `ws://127.0.0.1:8765` |

Example for starting **Ollama** with CORS enabled for local development or GitHub Pages:

```bash
# macOS / Linux
export OLLAMA_HOST="127.0.0.1:11434"
export OLLAMA_ORIGINS="http://localhost:3000,http://127.0.0.1:3000,https://<your-username>.github.io"
ollama serve
```

> Replace `<your-username>` with your GitHub username if you run the hosted PWA on `github.io`.

### Android (Termux from F-Droid)

In-app coding, previews, and container commands all run directly inside the built-in **XP Container OS**—you only need **Termux** when installing external inference servers (like Ollama or `llama.cpp`) alongside LapseAI on Android.

1. Install **Termux from [F-Droid](https://f-droid.org/packages/com.termux/)** *(avoid the outdated Play Store build)*.
2. Prevent Android from suspending your local model while chatting:
   ```bash
   termux-wake-lock
   ```
3. Start your local engine:
   ```bash
   export OLLAMA_ORIGINS="http://localhost:3000,http://127.0.0.1:3000"
   export OLLAMA_HOST="127.0.0.1:11434"
   ollama serve
   ```
4. Return to LapseAI and click **Probe Local Endpoint** in the Welcome Chat or **Test Link** in **Settings**.

---

## Running Locally

### Prerequisites

- **Node.js 22+** (or Node.js 20+)
- `npm` (or `bun`, as `bun.lock` is included)

### Development Server (Full-Stack Express + Vite)

```bash
npm install
npm run dev
```

The server starts on `http://localhost:3000` with Vite middleware and the local Express API routes active.

### Available Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Express + Vite dev server on port `3000` (`tsx server.ts`) |
| `npm run build` | Build the static production PWA bundle into `dist/` |
| `npm run start` | Start the production Express server (`tsx server.ts`) |
| `npm run preview` | Preview the built `dist/` bundle via Vite |
| `npm run lint` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run clean` | Remove `dist/` and `server.js` |

### Environment Variables (Optional)

Copy `.env.example` if configuring the optional Express server environment:

```env
PORT=3000
NODE_ENV=production
VITE_BASE_PATH=/
```

> **Note:** `VITE_BASE_PATH` controls the asset and PWA manifest base path (e.g., `/LapseAI/` for GitHub Pages project sites, or `/` for root/local hosting). It is automatically injected during GitHub Actions builds.

---

## Deploying to GitHub Pages (Offline PWA)

### Automatic Workflow

This repository includes `.github/workflows/deploy-pages.yml`, which automatically builds and deploys LapseAI to GitHub Pages on every push to `main` or `master` (and can also be triggered manually via **workflow_dispatch**).

It handles:
- Automatic base path resolution via `actions/configure-pages@v5` (`enablement: true`).
- Passing `VITE_BASE_PATH: "${{ steps.pages.outputs.base_path }}/"` into `npm run build` so all icons, wallpapers, Monaco workers, and PWA manifest scopes resolve correctly on both `https://<user>.github.io/` and `https://<user>.github.io/<repo>/`.
- Uploading `dist/` (including `sw.js`, `manifest.webmanifest`, PNG icons, and `.nojekyll`) and deploying with `actions/deploy-pages@v4`.

### First-Time Repository Setup

1. Push the project to GitHub.
2. In your GitHub repository, open **Settings → Pages**.
3. Ensure **Build and deployment → Source** is set to **GitHub Actions**.
   *(If you use a private repository on GitHub Free, GitHub Pages requires making the repository public or upgrading the plan.)*
4. Once deployed, open your `github.io` URL once while online so the service worker caches the app.
5. Click **Install App** (or use **Settings → Install as Offline App (PWA)** / browser **Add to Home Screen**) to run LapseAI offline as a standalone app.

### Static GitHub Pages vs. Full-Stack Local Server

| Feature | GitHub Pages (Static PWA) | Local Server (`npm run dev` / `start`) |
| :--- | :---: | :---: |
| Offline UI, Chat, Markdown, KaTeX, Charts | Yes | Yes |
| XP Container OS (all 12 built-in apps) | Yes | Yes |
| Offline Monaco Editor & language workers | Yes | Yes |
| Local `127.0.0.1` AI runtimes (with CORS enabled) | Yes | Yes |
| Voice models & offline TTS | Yes | Yes |
| Remote webpage proxy (`/api/proxy`) | No *(static host)* | Yes |
| Server-signed Cloudinary BYOV sync (`/api/cloudinary/*`) | No *(static host)* | Yes |

---

## Optional Server Routes (`server.ts`)

When running locally with Express (`npm run dev` or `npm run start`), `server.ts` provides:

- `GET /api/proxy?url=...` — SSRF-hardened proxy that blocks loopback, link-local, and RFC1918 private IP ranges, and strips remote `<script>` tags and inline event handlers for safe previewing inside the XP Container Browser.
- `POST /api/cloudinary/test` — Verifies user-supplied Cloudinary credentials (`cloudName`, `apiKey`, `apiSecret`).
- `POST /api/cloudinary/upload` — Signs and uploads container files to Cloudinary without storing secrets on the server.
- `POST /api/cloudinary/list` — Lists assets in the user's configured Cloudinary folder.
- `POST /api/cloudinary/delete` — Deletes an asset from the user's Cloudinary account.

Cloudinary credentials are stored strictly in browser `localStorage` and are never hardcoded or logged.

---

## Keyboard Shortcuts

### Workspace
| Shortcut | Action |
| :--- | :--- |
| `Ctrl / Cmd + K` | Focus chat history search |
| `Ctrl / Cmd + N` | Create new chat |
| `Ctrl / Cmd + B` | Toggle sidebar |
| `Ctrl / Cmd + Shift + L` | Lock app (when PIN lock is enabled) |

### XP Container OS (Fullscreen)
| Shortcut | Action |
| :--- | :--- |
| `Ctrl / Cmd + Shift + P` | Open quick app launcher |
| `` Ctrl / Cmd + ` `` | Open Container Terminal |
| `Alt + Tab` | Cycle open windows |
| `Alt + 1…9` | Focus window by index |
| `Escape` | Close Start menu, launcher, or Run dialog |

---

## Project Structure

```text
.
├── .github/workflows/
│   └── deploy-pages.yml          # Auto-build & deploy PWA to GitHub Pages
├── public/
│   ├── .nojekyll                 # Disable Jekyll processing on GitHub Pages
│   ├── icon.svg                  # Brand SVG icon
│   ├── icon-maskable.svg         # Full-bleed maskable SVG icon
│   ├── apple-touch-icon.png      # 180×180 iOS Safari touch icon
│   ├── pwa-192x192.png           # 192×192 PWA icon
│   ├── pwa-512x512.png           # 512×512 PWA icon
│   └── pwa-maskable-512x512.png  # 512×512 maskable Android icon
├── src/
│   ├── components/
│   │   ├── chat/                 # ChatView, MessageCard, MarkdownRenderer, ChartBlock, GenerativeWidget
│   │   ├── desktop/              # DesktopView, DesktopWindow, InlineContainerCard, apps/ (12 XP apps + monacoSetup.ts)
│   │   ├── layout/               # Sidebar, LockScreen
│   │   ├── pages/                # ModelHubView, QuickToolsView, DocsView, SettingsView, VaultView
│   │   └── ui/                   # Primitives, Modal, ContextMenu, Toast, PWAInstallButton, OfflineIndicator
│   ├── data/                     # modelCatalog.ts, seedData.ts, docsContent.ts
│   ├── hooks/                    # usePWAInstall.ts (install prompt + online/offline status)
│   ├── services/                 # localEngine, containerVfs, containerShell, containerRuntime, packageManager, cloudinary, persistence
│   ├── store/                    # useWorkspaceStore.ts, useDesktopStore.ts (Zustand)
│   ├── types/                    # workspace.ts, desktop.ts, monaco-subpaths.d.ts
│   ├── utils/                    # assetUrl, lapseLogic, workspaceLogic, desktopLogic, voice, termux (+ *.test.ts)
│   ├── assets/                   # Sample workspace images
│   ├── xp-assets/                # Classic XP icons, cursors, Bliss wallpaper, Minesweeper sprites
│   ├── xp-fonts/                 # Local XP desktop fonts
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx                  # Registers auto-updating PWA service worker
├── index.html                    # Meta tags, %BASE_URL% icons, iOS PWA tags
├── metadata.json
├── package.json
├── server.ts                     # Optional local Express backend (/api/proxy, /api/cloudinary/*)
├── tsconfig.json
└── vite.config.ts                # Vite 8 + VitePWA + dynamic VITE_BASE_PATH + static asset copy
```

---

## Testing & Verification

Run the deterministic unit test suite (`node:test` via `tsx`):

```bash
npx --yes tsx --test src/utils/workspaceLogic.test.ts src/utils/lapseLogic.test.ts src/utils/desktopLogic.test.ts
```

Run type-checking and a production build:

```bash
npm run lint
npm run build
```

Test a GitHub Pages subpath build locally:

```bash
VITE_BASE_PATH=/LapseAI/ npm run build
```

---

## Troubleshooting

- **GitHub Pages workflow fails with `Get Pages site failed / Not Found`**
  - Verify `.github/workflows/deploy-pages.yml` includes `enablement: true` under `actions/configure-pages@v5`.
  - Open **Settings → Pages** in your GitHub repository and set **Source** to **GitHub Actions**.
  - On GitHub Free, Pages requires the repository to be **public**.
- **Cannot connect to local Ollama from browser or `github.io`**
  - Ensure `OLLAMA_ORIGINS` includes your app origin (e.g., `http://localhost:3000` or `https://<your-username>.github.io`) and restart `ollama serve`.
- **No sound when clicking Speak**
  - Download and activate a small voice pack first (e.g., **Piper Ryan Medium · 60 MB**) in **Welcome Chat**, **Settings → Active AI Voice Model**, or **Model Hub → Text-to-Speech**.
- **Android kills the local model server in the background**
  - Run `termux-wake-lock` inside Termux (installed from **F-Droid**) before starting Ollama or `llama-server`.
- **Install button does not appear**
  - PWAs require HTTPS (such as `github.io`) or `localhost`. On iOS Safari, open **Share → Add to Home Screen** (also documented inside **Settings → Install as Offline App (PWA)**).

---

## Credits

- **A product of Plug-and-Play.org**
- **Built by Brainiac-Goat-Dev**
