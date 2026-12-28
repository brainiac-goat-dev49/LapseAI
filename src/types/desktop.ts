export type DesktopTheme = 'xp' | 'forge';

export type DesktopAppId =
  | 'files'
  | 'terminal'
  | 'browser'
  | 'editor'
  | 'notes'
  | 'calc'
  | 'paint'
  | 'minesweeper'
  | 'packages'
  | 'jobs'
  | 'monitor'
  | 'settings';

export type DesktopWallpaper = 'bliss' | 'midnight' | 'slate-grid';

export type ContainerDisplayMode = 'auto' | 'windowed' | 'maximized';

export interface CustomDesktopShortcut {
  id: string;
  label: string;
  kind: 'app' | 'folder' | 'file' | 'url';
  target: string;
  iconKey?: string;
}

export interface ContainerMachine {
  id: string;
  name: string;
  hostname: string;
  convId: string | null; // null = shared machine (survives chat deletion)
  env: Record<string, string>;
  createdAt: number;
  lastActiveAt: number;
  theme: DesktopTheme;
  wallpaper: DesktopWallpaper;
  displayMode: ContainerDisplayMode;
  pinnedShortcuts: CustomDesktopShortcut[];
}

export interface ContainerEventEntry {
  id: string;
  level: 'info' | 'warn' | 'error' | 'action';
  source: string;
  message: string;
  timestamp: number;
}

export interface DesktopWindow {
  id: string;
  appId: DesktopAppId;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW: number;
  minH: number;
  z: number;
  minimized: boolean;
  maximized: boolean;
  dirty?: boolean;
  payload?: Record<string, string>;
}

export interface DesktopServer {
  port: number;
  root: string;
  label: string;
  startedAt: number;
}

export interface DesktopJob {
  id: string;
  name: string;
  command: string;
  status: 'running' | 'done' | 'error' | 'stopped';
  detail: string;
  logs: string[];
  startedAt: number;
  finishedAt?: number;
}

export interface VfsNode {
  type: 'file' | 'dir';
  mime?: string;
  content?: string | Uint8Array;
  mtime: number;
  size?: number;
  remoteUrl?: string;
  publicId?: string;
  lastSyncedAt?: number;
}

export interface VfsStat {
  path: string;
  name: string;
  type: 'file' | 'dir';
  mime: string;
  size: number;
  mtime: number;
}

export interface TrashMetaItem {
  id: string;
  originalPath: string;
  trashPath: string;
  name: string;
  type: 'file' | 'dir';
  size: number;
  deletedAt: number;
}

export interface InstalledPackageInfo {
  name: string;
  version: string;
  tarball: string;
  deps: Record<string, string>;
  files?: number;
  bytes?: number;
  installedAt?: string;
}

export type StorageMode = 'offline' | 'cloudinary' | 'both';

export interface CloudinaryConfig {
  enabled: boolean;
  storageMode: StorageMode;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  uploadPreset?: string; // legacy optional field
  folder: string;
  apiKeyNote?: string;
}

export interface CloudinaryAsset {
  id: string;
  publicId: string;
  secureUrl: string;
  resourceType: string;
  originalFilename: string;
  bytes: number;
  format: string;
  vfsPath?: string;
  createdAt: number;
}

export interface DesktopShellLine {
  id: string;
  kind: 'input' | 'output' | 'error' | 'system';
  text: string;
  cwd?: string;
  timestamp: number;
}

export interface CalcHistoryItem {
  expr: string;
  result: string;
  ts: number;
}

export interface MinesweeperBestTimes {
  beginner: number | null;
  intermediate: number | null;
  expert: number | null;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  history: string[];
  historyIndex: number;
  zoom: number;
}

export interface BrowserBookmark {
  title: string;
  url: string;
}
