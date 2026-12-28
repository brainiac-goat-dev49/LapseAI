import { create } from 'zustand';
import type {
  CloudinaryAsset,
  CloudinaryConfig,
  ContainerDisplayMode,
  ContainerEventEntry,
  ContainerMachine,
  CustomDesktopShortcut,
  DesktopAppId,
  DesktopJob,
  DesktopServer,
  DesktopShellLine,
  DesktopTheme,
  DesktopWallpaper,
  DesktopWindow,
  InstalledPackageInfo,
} from '../types/desktop';
import {
  DEFAULT_CLOUDINARY_CONFIG,
  loadCloudinaryAssets,
  loadCloudinaryConfig,
  saveCloudinaryAssets,
  saveCloudinaryConfig,
} from '../services/cloudinary';
import { desktopVfs } from '../services/containerVfs';
import { ContainerPackageManager } from '../services/packageManager';
import { APP_META } from '../components/desktop/desktopAppsMeta';
import { detectEnvironmentInfo, type EnvironmentInfo } from '../utils/lapseLogic';

const PREFS_KEY = 'lapse_desktop_prefs_v2';
const MACHINES_KEY = 'lapse_container_machines_v2';

interface DesktopPrefs {
  theme: DesktopTheme;
  wallpaper: DesktopWallpaper;
  displayMode: ContainerDisplayMode;
}

function loadPrefs(): DesktopPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { theme: 'xp', wallpaper: 'bliss', displayMode: 'auto' };
    const parsed = JSON.parse(raw) as Partial<DesktopPrefs>;
    return {
      theme: parsed.theme === 'forge' ? 'forge' : 'xp',
      wallpaper:
        parsed.wallpaper === 'midnight' || parsed.wallpaper === 'slate-grid'
          ? parsed.wallpaper
          : 'bliss',
      displayMode:
        parsed.displayMode === 'windowed' || parsed.displayMode === 'maximized'
          ? parsed.displayMode
          : 'auto',
    };
  } catch {
    return { theme: 'xp', wallpaper: 'bliss', displayMode: 'auto' };
  }
}

function savePrefs(prefs: DesktopPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

const DEFAULT_MACHINES: ContainerMachine[] = [
  {
    id: 'machine-main',
    name: 'LapseXP Primary',
    hostname: 'lapse-xp-01',
    convId: 'thread-welcome',
    env: { USER: 'user', HOME: '/home/user', SHELL: '/bin/fsh' },
    createdAt: Date.now() - 3600_000,
    lastActiveAt: Date.now(),
    theme: 'xp',
    wallpaper: 'bliss',
    displayMode: 'auto',
    pinnedShortcuts: [],
  },
  {
    id: 'machine-shared',
    name: 'Shared Sandbox',
    hostname: 'lapse-shared',
    convId: null,
    env: { USER: 'user', HOME: '/home/user', SHELL: '/bin/fsh' },
    createdAt: Date.now() - 7200_000,
    lastActiveAt: Date.now() - 600_000,
    theme: 'xp',
    wallpaper: 'bliss',
    displayMode: 'auto',
    pinnedShortcuts: [],
  },
];

function loadMachines(): ContainerMachine[] {
  try {
    const raw = localStorage.getItem(MACHINES_KEY);
    if (!raw) return DEFAULT_MACHINES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0
      ? (parsed as ContainerMachine[])
      : DEFAULT_MACHINES;
  } catch {
    return DEFAULT_MACHINES;
  }
}

function saveMachines(machines: ContainerMachine[]) {
  try {
    localStorage.setItem(MACHINES_KEY, JSON.stringify(machines));
  } catch {
    // ignore
  }
}

function getLiveEnvInfo(): EnvironmentInfo {
  if (typeof window === 'undefined') {
    return detectEnvironmentInfo({
      width: 1440,
      height: 900,
      coarsePointer: false,
      maxTouchPoints: 0,
      standalonePwa: false,
      fullscreenSupported: false,
    });
  }
  const coarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  const standalonePwa =
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    Boolean((navigator as { standalone?: boolean }).standalone);
  return detectEnvironmentInfo({
    width: window.innerWidth,
    height: window.innerHeight,
    coarsePointer,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    standalonePwa,
    fullscreenSupported: Boolean(document.fullscreenEnabled),
    userAgent: navigator.userAgent,
  });
}

interface DesktopState {
  ready: boolean;
  vfsVersion: number;
  theme: DesktopTheme;
  wallpaper: DesktopWallpaper;
  displayMode: ContainerDisplayMode;
  envInfo: EnvironmentInfo;

  // Container Machines (conversation-owned or shared)
  machines: ContainerMachine[];
  activeMachineId: string;
  fullscreenOverlayOpen: boolean;

  windows: DesktopWindow[];
  activeWindowId: string | null;
  topZ: number;
  startMenuOpen: boolean;
  launcherOpen: boolean;
  runDialogOpen: boolean;
  isOnline: boolean;
  servers: DesktopServer[];
  packages: InstalledPackageInfo[];
  trashCount: number;

  // Jobs Queue & Monitor Events
  jobs: DesktopJob[];
  events: ContainerEventEntry[];

  // Shell state
  shellCwd: string;
  shellEnv: Record<string, string>;
  shellHistory: string[];
  shellLines: DesktopShellLine[];

  // 3-Variable BYOV Cloudinary state
  cloudinaryConfig: CloudinaryConfig;
  cloudinaryAssets: CloudinaryAsset[];

  init: () => Promise<void>;
  bumpVfs: () => void;
  setTheme: (theme: DesktopTheme) => void;
  setWallpaper: (wp: DesktopWallpaper) => void;
  setDisplayMode: (mode: ContainerDisplayMode) => void;
  refreshEnvInfo: () => void;
  setOnline: (online: boolean) => void;

  // Machines
  createMachine: (name: string, convId: string | null) => ContainerMachine;
  selectMachine: (id: string, openFullscreen?: boolean) => void;
  updateActiveMachine: (patch: Partial<Pick<ContainerMachine, 'name' | 'hostname' | 'theme' | 'wallpaper' | 'displayMode'>>) => void;
  detachMachinesForConv: (convId: string) => void;
  addPinnedShortcut: (shortcut: Omit<CustomDesktopShortcut, 'id'>) => void;
  removePinnedShortcut: (id: string) => void;
  setFullscreenOverlayOpen: (open: boolean) => void;

  setStartMenuOpen: (open: boolean) => void;
  setLauncherOpen: (open: boolean) => void;
  setRunDialogOpen: (open: boolean) => void;

  openApp: (appId: DesktopAppId, payload?: Record<string, string>) => void;
  focusWindow: (id: string) => void;
  closeWindow: (id: string) => void;
  minimizeWindow: (id: string) => void;
  toggleMaximizeWindow: (id: string) => void;
  moveWindow: (id: string, x: number, y: number) => void;
  resizeWindow: (id: string, w: number, h: number) => void;
  cycleWindow: () => void;
  focusWindowByIndex: (index: number) => void;
  setWindowDirty: (id: string, dirty: boolean) => void;
  setWindowTitle: (id: string, title: string) => void;

  startServer: (root: string, port: number) => void;
  stopServer: (port: number) => void;
  refreshPackages: () => void;

  // Jobs & Events
  startJob: (name: string, command: string) => string;
  appendJobLog: (id: string, line: string) => void;
  finishJob: (id: string, status: 'done' | 'error' | 'stopped', detail: string) => void;
  stopJob: (id: string) => void;
  clearFinishedJobs: () => void;
  logEvent: (level: ContainerEventEntry['level'], source: string, message: string) => void;

  setShellCwd: (cwd: string) => void;
  setShellEnv: (k: string, v: string) => void;
  addShellHistory: (cmd: string) => void;
  appendShellLine: (line: Omit<DesktopShellLine, 'id' | 'timestamp'>) => void;
  clearShell: () => void;

  updateCloudinaryConfig: (patch: Partial<CloudinaryConfig>) => void;
  addCloudinaryAsset: (asset: CloudinaryAsset) => void;
  removeCloudinaryAsset: (id: string) => void;
}

const initialPrefs = loadPrefs();
const initialMachines = loadMachines();
const pm = new ContainerPackageManager(desktopVfs);

export const useDesktopStore = create<DesktopState>((set, get) => ({
  ready: false,
  vfsVersion: 0,
  theme: initialPrefs.theme,
  wallpaper: initialPrefs.wallpaper,
  displayMode: initialPrefs.displayMode,
  envInfo: getLiveEnvInfo(),

  machines: initialMachines,
  activeMachineId: initialMachines[0]?.id || 'machine-main',
  fullscreenOverlayOpen: false,

  windows: [],
  activeWindowId: null,
  topZ: 10,
  startMenuOpen: false,
  launcherOpen: false,
  runDialogOpen: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  servers: [
    { port: 8080, root: '/srv/site', label: 'Local Demo Site', startedAt: Date.now() },
  ],
  packages: [],
  trashCount: 0,

  jobs: [],
  events: [
    {
      id: 'ev-boot',
      level: 'info',
      source: 'kernel',
      message: 'LapseAI XP Container OS initialized with IndexedDB VFS.',
      timestamp: Date.now(),
    },
  ],

  shellCwd: '/home/user',
  shellEnv: {
    USER: 'user',
    HOME: '/home/user',
    PWD: '/home/user',
    SHELL: '/bin/fsh',
    HOST: initialMachines[0]?.hostname || 'lapse-xp-01',
  },
  shellHistory: [],
  shellLines: [
    {
      id: 'boot-1',
      kind: 'system',
      text: 'LapseAI Container Shell (fsh) — IndexedDB VFS mounted at /',
      timestamp: Date.now(),
    },
    {
      id: 'boot-2',
      kind: 'system',
      text: 'Type "help" for commands, "npm install is-even" to save packages offline, or "upload <file>" to sync with Cloudinary BYOV.',
      timestamp: Date.now(),
    },
  ],

  cloudinaryConfig: loadCloudinaryConfig() || DEFAULT_CLOUDINARY_CONFIG,
  cloudinaryAssets: loadCloudinaryAssets(),

  init: async () => {
    if (get().ready) return;
    await desktopVfs.init();
    desktopVfs.subscribe(() => {
      get().bumpVfs();
    });

    const env = getLiveEnvInfo();
    const shouldMax =
      get().displayMode === 'maximized' ||
      (get().displayMode === 'auto' && env.recommendedLayout === 'maximized');

    const starterWindows: DesktopWindow[] = [
      {
        id: 'win-starter-files',
        appId: 'files',
        title: 'My Documents',
        x: shouldMax ? 0 : 180,
        y: shouldMax ? 0 : 42,
        w: shouldMax ? env.viewportWidth : 640,
        h: shouldMax ? Math.max(380, env.viewportHeight - 90) : 410,
        minW: 320,
        minH: 240,
        z: 11,
        minimized: false,
        maximized: shouldMax,
        payload: { path: '/home/user' },
      },
    ];

    set({
      ready: true,
      envInfo: env,
      windows: starterWindows,
      activeWindowId: starterWindows[0].id,
      topZ: 12,
      packages: pm.list(),
      trashCount: desktopVfs.getTrashMeta().length,
      vfsVersion: 1,
    });
  },

  bumpVfs: () => {
    set((s) => ({
      vfsVersion: s.vfsVersion + 1,
      packages: pm.list(),
      trashCount: desktopVfs.getTrashMeta().length,
    }));
  },

  setTheme: (theme) => {
    const wp = theme === 'xp' ? 'bliss' : get().wallpaper === 'bliss' ? 'midnight' : get().wallpaper;
    savePrefs({ theme, wallpaper: wp, displayMode: get().displayMode });
    set({ theme, wallpaper: wp });
    get().updateActiveMachine({ theme, wallpaper: wp });
  },

  setWallpaper: (wallpaper) => {
    savePrefs({ theme: get().theme, wallpaper, displayMode: get().displayMode });
    set({ wallpaper });
    get().updateActiveMachine({ wallpaper });
  },

  setDisplayMode: (displayMode) => {
    savePrefs({ theme: get().theme, wallpaper: get().wallpaper, displayMode });
    set({ displayMode });
    get().updateActiveMachine({ displayMode });
    get().logEvent('info', 'display', `Display mode set to ${displayMode}`);
  },

  refreshEnvInfo: () => {
    set({ envInfo: getLiveEnvInfo() });
  },

  setOnline: (isOnline) => {
    set({ isOnline });
    get().logEvent('info', 'network', isOnline ? 'Connection online' : 'Switched to offline mode');
  },

  createMachine: (name, convId) => {
    const id = `machine-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 18) || 'xp-node';
    const machine: ContainerMachine = {
      id,
      name: name.trim() || 'LapseXP Machine',
      hostname: `lapse-${slug}`,
      convId,
      env: { USER: 'user', HOME: '/home/user', SHELL: '/bin/fsh' },
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      theme: get().theme,
      wallpaper: get().wallpaper,
      displayMode: get().displayMode,
      pinnedShortcuts: [],
    };
    const next = [machine, ...get().machines];
    saveMachines(next);
    set({ machines: next, activeMachineId: id });
    get().logEvent('action', 'machines', `Created container "${machine.name}" (${machine.hostname})`);
    return machine;
  },

  selectMachine: (id, openFullscreen = false) => {
    const target = get().machines.find((m) => m.id === id);
    if (!target) return;
    const next = get().machines.map((m) =>
      m.id === id ? { ...m, lastActiveAt: Date.now() } : m
    );
    saveMachines(next);
    set({
      machines: next,
      activeMachineId: id,
      theme: target.theme,
      wallpaper: target.wallpaper,
      displayMode: target.displayMode,
      shellEnv: { ...get().shellEnv, HOST: target.hostname },
      fullscreenOverlayOpen: openFullscreen ? true : get().fullscreenOverlayOpen,
    });
  },

  updateActiveMachine: (patch) => {
    const id = get().activeMachineId;
    const next = get().machines.map((m) => (m.id === id ? { ...m, ...patch } : m));
    saveMachines(next);
    set({ machines: next });
    if (patch.hostname) {
      set((s) => ({ shellEnv: { ...s.shellEnv, HOST: patch.hostname! } }));
    }
  },

  detachMachinesForConv: (convId) => {
    const next = get().machines.map((m) => (m.convId === convId ? { ...m, convId: null } : m));
    saveMachines(next);
    set({ machines: next });
  },

  addPinnedShortcut: (shortcut) => {
    const id = `pin-${Date.now().toString(36)}`;
    const activeId = get().activeMachineId;
    const next = get().machines.map((m) =>
      m.id === activeId
        ? { ...m, pinnedShortcuts: [...m.pinnedShortcuts, { ...shortcut, id }] }
        : m
    );
    saveMachines(next);
    set({ machines: next });
    get().logEvent('action', 'desktop', `Pinned shortcut "${shortcut.label}"`);
  },

  removePinnedShortcut: (id) => {
    const activeId = get().activeMachineId;
    const next = get().machines.map((m) =>
      m.id === activeId
        ? { ...m, pinnedShortcuts: m.pinnedShortcuts.filter((sc) => sc.id !== id) }
        : m
    );
    saveMachines(next);
    set({ machines: next });
  },

  setFullscreenOverlayOpen: (open) => set({ fullscreenOverlayOpen: open }),

  setStartMenuOpen: (open) => set({ startMenuOpen: open }),
  setLauncherOpen: (open) => set({ launcherOpen: open }),
  setRunDialogOpen: (open) => set({ runDialogOpen: open }),

  openApp: (appId, payload) => {
    const state = get();
    const meta = APP_META[appId];
    if (!meta) return;

    const existing = state.windows.find((w) => w.appId === appId);
    const nextZ = state.topZ + 1;
    if (existing && !payload?.forceNew) {
      set({
        topZ: nextZ,
        activeWindowId: existing.id,
        startMenuOpen: false,
        launcherOpen: false,
        windows: state.windows.map((w) =>
          w.id === existing.id
            ? {
                ...w,
                minimized: false,
                z: nextZ,
                payload: payload ? { ...(w.payload || {}), ...payload } : w.payload,
                title: payload?.title || w.title,
              }
            : w
        ),
      });
      get().logEvent('action', 'wm', `Focused ${meta.shortLabel}`);
      return;
    }

    const env = state.envInfo;
    const shouldMax =
      state.displayMode === 'maximized' ||
      (state.displayMode === 'auto' && env.recommendedLayout === 'maximized');

    const vw = Math.max(360, env.viewportWidth - 260);
    const vh = Math.max(420, env.viewportHeight - 96);
    const count = state.windows.length;
    const w = Math.min(meta.defaultW, Math.max(340, vw - 40));
    const h = Math.min(meta.defaultH, Math.max(280, vh - 40));
    const x = shouldMax ? 0 : Math.max(24, Math.min(vw - w - 24, 96 + (count % 6) * 28));
    const y = shouldMax ? 0 : Math.max(18, Math.min(vh - h - 24, 34 + (count % 5) * 26));

    const id = `win-${appId}-${Date.now().toString(36)}`;
    const newWin: DesktopWindow = {
      id,
      appId,
      title: payload?.title || meta.title,
      x,
      y,
      w,
      h,
      minW: meta.minW,
      minH: meta.minH,
      z: nextZ,
      minimized: false,
      maximized: shouldMax,
      payload,
    };

    set({
      windows: [...state.windows, newWin],
      activeWindowId: id,
      topZ: nextZ,
      startMenuOpen: false,
      launcherOpen: false,
    });
    get().logEvent('action', 'wm', `Opened ${newWin.title}`);
  },

  focusWindow: (id) => {
    const nextZ = get().topZ + 1;
    set((s) => ({
      topZ: nextZ,
      activeWindowId: id,
      startMenuOpen: false,
      windows: s.windows.map((w) => (w.id === id ? { ...w, z: nextZ, minimized: false } : w)),
    }));
  },

  closeWindow: (id) => {
    set((s) => {
      const remaining = s.windows.filter((w) => w.id !== id);
      const nextActive =
        remaining.length > 0
          ? remaining.reduce((a, b) => (a.z >= b.z ? a : b)).id
          : null;
      return {
        windows: remaining,
        activeWindowId: nextActive,
      };
    });
  },

  minimizeWindow: (id) => {
    set((s) => ({
      windows: s.windows.map((w) => (w.id === id ? { ...w, minimized: true } : w)),
      activeWindowId: s.activeWindowId === id ? null : s.activeWindowId,
    }));
  },

  toggleMaximizeWindow: (id) => {
    set((s) => ({
      windows: s.windows.map((w) =>
        w.id === id ? { ...w, maximized: !w.maximized, minimized: false } : w
      ),
      activeWindowId: id,
    }));
  },

  moveWindow: (id, x, y) => {
    set((s) => ({
      windows: s.windows.map((w) => (w.id === id ? { ...w, x, y } : w)),
    }));
  },

  resizeWindow: (id, w, h) => {
    set((s) => ({
      windows: s.windows.map((win) =>
        win.id === id
          ? { ...win, w: Math.max(win.minW, w), h: Math.max(win.minH, h) }
          : win
      ),
    }));
  },

  cycleWindow: () => {
    const wins = get().windows;
    if (wins.length === 0) return;
    const idx = wins.findIndex((w) => w.id === get().activeWindowId);
    const next = wins[(idx + 1) % wins.length];
    if (next) get().focusWindow(next.id);
  },

  focusWindowByIndex: (index) => {
    const target = get().windows[index];
    if (target) get().focusWindow(target.id);
  },

  setWindowDirty: (id, dirty) => {
    set((s) => ({
      windows: s.windows.map((w) => (w.id === id ? { ...w, dirty } : w)),
    }));
  },

  setWindowTitle: (id, title) => {
    set((s) => ({
      windows: s.windows.map((w) => (w.id === id ? { ...w, title } : w)),
    }));
  },

  startServer: (root, port) => {
    set((s) => {
      const rest = s.servers.filter((srv) => srv.port !== port);
      return {
        servers: [
          ...rest,
          { port, root, label: `Static (${root})`, startedAt: Date.now() },
        ],
      };
    });
    get().logEvent('action', 'http', `Started server :${port} → ${root}`);
  },

  stopServer: (port) => {
    set((s) => ({ servers: s.servers.filter((srv) => srv.port !== port) }));
    get().logEvent('info', 'http', `Stopped server :${port}`);
  },

  refreshPackages: () => {
    set({ packages: pm.list() });
  },

  startJob: (name, command) => {
    const id = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const job: DesktopJob = {
      id,
      name,
      command,
      status: 'running',
      detail: 'Executing…',
      logs: [`$ ${command}`],
      startedAt: Date.now(),
    };
    set((s) => ({ jobs: [job, ...s.jobs].slice(0, 80) }));
    get().logEvent('action', 'jobs', `Started job: ${command}`);
    return id;
  },

  appendJobLog: (id, line) => {
    set((s) => ({
      jobs: s.jobs.map((j) =>
        j.id === id ? { ...j, logs: [...j.logs.slice(-200), line] } : j
      ),
    }));
  },

  finishJob: (id, status, detail) => {
    set((s) => ({
      jobs: s.jobs.map((j) =>
        j.id === id ? { ...j, status, detail, finishedAt: Date.now() } : j
      ),
    }));
  },

  stopJob: (id) => {
    set((s) => ({
      jobs: s.jobs.map((j) =>
        j.id === id && j.status === 'running'
          ? { ...j, status: 'stopped', detail: 'Stopped by user', finishedAt: Date.now() }
          : j
      ),
    }));
    get().logEvent('warn', 'jobs', `Stopped job ${id}`);
  },

  clearFinishedJobs: () => {
    set((s) => ({ jobs: s.jobs.filter((j) => j.status === 'running') }));
  },

  logEvent: (level, source, message) => {
    set((s) => ({
      events: [
        {
          id: `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          level,
          source,
          message,
          timestamp: Date.now(),
        },
        ...s.events,
      ].slice(0, 120),
    }));
  },

  setShellCwd: (shellCwd) => set({ shellCwd }),
  setShellEnv: (k, v) => set((s) => ({ shellEnv: { ...s.shellEnv, [k]: v } })),
  addShellHistory: (cmd) =>
    set((s) => ({
      shellHistory:
        cmd && s.shellHistory[s.shellHistory.length - 1] !== cmd
          ? [...s.shellHistory.slice(-99), cmd]
          : s.shellHistory,
    })),
  appendShellLine: (line) =>
    set((s) => ({
      shellLines: [
        ...s.shellLines.slice(-400),
        {
          ...line,
          id: `sh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
        },
      ],
    })),
  clearShell: () => set({ shellLines: [] }),

  updateCloudinaryConfig: (patch) => {
    const next = { ...get().cloudinaryConfig, ...patch };
    saveCloudinaryConfig(next);
    set({ cloudinaryConfig: next });
  },

  addCloudinaryAsset: (asset) => {
    const next = [asset, ...get().cloudinaryAssets].slice(0, 200);
    saveCloudinaryAssets(next);
    set({ cloudinaryAssets: next });
  },

  removeCloudinaryAsset: (id) => {
    const next = get().cloudinaryAssets.filter((a) => a.id !== id);
    saveCloudinaryAssets(next);
    set({ cloudinaryAssets: next });
  },
}));
