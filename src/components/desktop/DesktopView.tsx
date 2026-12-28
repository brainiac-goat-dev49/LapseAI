import React, { useEffect, useState } from 'react';
import {
  Cloud,
  Folder,
  Globe,
  LogOut,
  Menu,
  Package,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Terminal,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { desktopVfs } from '../../services/containerVfs';
import { useDesktopStore } from '../../store/useDesktopStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { DesktopAppId } from '../../types/desktop';
import { XP_STARTFLAG, XP_USERPIC, xpDesktopIcon, xpIconFor } from '../../utils/lapseLogic';
import { Modal } from '../ui/Modal';
import { Button, TextInput } from '../ui/Primitives';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { DesktopWindow } from './DesktopWindow';
import { APP_META, DESKTOP_SHORTCUTS } from './desktopAppsMeta';
import { BrowserApp } from './apps/BrowserApp';
import { CalculatorApp } from './apps/CalculatorApp';
import { DesktopSettingsApp } from './apps/DesktopSettingsApp';
import { EditorApp } from './apps/EditorApp';
import { FilesApp } from './apps/FilesApp';
import { JobsApp } from './apps/JobsApp';
import { MinesweeperApp } from './apps/MinesweeperApp';
import { MonitorApp } from './apps/MonitorApp';
import { NotesApp } from './apps/NotesApp';
import { PackagesApp } from './apps/PackagesApp';
import { PaintApp } from './apps/PaintApp';
import { TerminalApp } from './apps/TerminalApp';

interface DesktopViewProps {
  embedded?: boolean;
  onExitFullscreen?: () => void;
}

export const DesktopView: React.FC<DesktopViewProps> = ({ embedded = false, onExitFullscreen }) => {
  const {
    ready,
    init,
    theme,
    wallpaper,
    setTheme,
    machines,
    activeMachineId,
    envInfo,
    refreshEnvInfo,
    windows,
    activeWindowId,
    startMenuOpen,
    setStartMenuOpen,
    launcherOpen,
    setLauncherOpen,
    runDialogOpen,
    setRunDialogOpen,
    isOnline,
    setOnline,
    trashCount,
    cloudinaryConfig,
    openApp,
    focusWindow,
    closeWindow,
    minimizeWindow,
    toggleMaximizeWindow,
    moveWindow,
    resizeWindow,
    cycleWindow,
    focusWindowByIndex,
    addPinnedShortcut,
    removePinnedShortcut,
  } = useDesktopStore();

  const { setActivePage, sidebarOpen, setSidebarOpen, pushToast } = useWorkspaceStore();
  const boundsRef = React.useRef<HTMLDivElement>(null);

  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  );
  const [selectedIcon, setSelectedIcon] = useState<string | null>(null);
  const [launcherQuery, setLauncherQuery] = useState('');
  const [runInput, setRunInput] = useState('terminal');
  const [pinOpen, setPinOpen] = useState(false);
  const [pinLabel, setPinLabel] = useState('');
  const [pinKind, setPinKind] = useState<'folder' | 'file' | 'url' | 'app'>('folder');
  const [pinTarget, setPinTarget] = useState('/srv/site');
  const [ctxMenu, setCtxMenu] = useState<{ open: boolean; x: number; y: number }>({
    open: false,
    x: 0,
    y: 0,
  });

  const activeMachine = machines.find((m) => m.id === activeMachineId) ?? machines[0];

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const tick = setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    }, 15000);
    const goOn = () => setOnline(true);
    const goOff = () => setOnline(false);
    const onResize = () => refreshEnvInfo();
    window.addEventListener('online', goOn);
    window.addEventListener('offline', goOff);
    window.addEventListener('resize', onResize);
    return () => {
      clearInterval(tick);
      window.removeEventListener('online', goOn);
      window.removeEventListener('offline', goOff);
      window.removeEventListener('resize', onResize);
    };
  }, [refreshEnvInfo, setOnline]);

  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'p' && e.shiftKey) {
        e.preventDefault();
        setLauncherOpen(true);
      } else if (mod && e.key === '`') {
        e.preventDefault();
        openApp('terminal');
      } else if (e.altKey && e.key === 'Tab') {
        e.preventDefault();
        cycleWindow();
      } else if (e.altKey && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        focusWindowByIndex(parseInt(e.key, 10) - 1);
      } else if (e.key === 'Escape') {
        setStartMenuOpen(false);
        setLauncherOpen(false);
        setRunDialogOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cycleWindow, embedded, focusWindowByIndex, openApp, setLauncherOpen, setRunDialogOpen, setStartMenuOpen]);

  const isXp = theme === 'xp';

  const wallpaperStyle: React.CSSProperties =
    wallpaper === 'bliss'
      ? {
          backgroundImage: 'url(/src/xp-assets/bliss.jpg)',
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }
      : wallpaper === 'midnight'
      ? {
          backgroundImage:
            'radial-gradient(circle at 20% 20%, rgba(91,124,250,0.32), transparent 45%), radial-gradient(circle at 80% 80%, rgba(16,185,129,0.22), transparent 45%), linear-gradient(135deg, #0b0d14 0%, #141926 100%)',
        }
      : {
          backgroundColor: '#0e1117',
          backgroundImage:
            'linear-gradient(rgba(148,163,184,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.08) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        };

  const renderAppBody = (win: (typeof windows)[number]) => {
    switch (win.appId) {
      case 'files':
        return <FilesApp initialPath={win.payload?.path} />;
      case 'terminal':
        return <TerminalApp />;
      case 'browser':
        return <BrowserApp initialUrl={win.payload?.url} />;
      case 'editor':
        return <EditorApp winId={win.id} initialPath={win.payload?.path} />;
      case 'notes':
        return <NotesApp initialPath={win.payload?.path} />;
      case 'calc':
        return <CalculatorApp />;
      case 'paint':
        return <PaintApp />;
      case 'minesweeper':
        return <MinesweeperApp />;
      case 'packages':
        return <PackagesApp />;
      case 'jobs':
        return <JobsApp />;
      case 'monitor':
        return <MonitorApp />;
      case 'settings':
        return <DesktopSettingsApp />;
      default:
        return null;
    }
  };

  const contextItems: ContextMenuItem[] = [
    {
      id: 'new-term',
      label: 'Open Terminal',
      icon: <Terminal className="w-3.5 h-3.5" />,
      onSelect: () => openApp('terminal'),
    },
    {
      id: 'new-file',
      label: 'Open Files',
      icon: <Folder className="w-3.5 h-3.5" />,
      onSelect: () => openApp('files', { path: '/home/user' }),
    },
    {
      id: 'pin-shortcut',
      label: 'Pin Custom Shortcut…',
      icon: <Plus className="w-3.5 h-3.5" />,
      onSelect: () => setPinOpen(true),
    },
    {
      id: 'packages',
      label: 'Package Manager (npm)',
      icon: <Package className="w-3.5 h-3.5" />,
      onSelect: () => openApp('packages'),
    },
    {
      id: 'theme',
      label: isXp ? 'Switch to Dark OS' : 'Switch to Classic XP Luna',
      icon: <RefreshCw className="w-3.5 h-3.5" />,
      onSelect: () => setTheme(isXp ? 'forge' : 'xp'),
    },
    {
      id: 'zip',
      label: 'Export All Files (ZIP to Phone)',
      icon: <Cloud className="w-3.5 h-3.5" />,
      onSelect: () => {
        void desktopVfs.downloadZipToDevice('/').then((n) => {
          pushToast('ZIP Saved to Device', `${n} container files exported.`, 'success');
        });
      },
    },
    {
      id: 'settings',
      label: 'Control Panel & Cloudinary BYOV',
      icon: <Settings className="w-3.5 h-3.5" />,
      onSelect: () => openApp('settings'),
    },
  ];

  const handleRunSubmit = () => {
    const val = runInput.trim().toLowerCase();
    const match = (Object.keys(APP_META) as DesktopAppId[]).find(
      (id) => id === val || APP_META[id].shortLabel.toLowerCase() === val || APP_META[id].title.toLowerCase() === val
    );
    if (match) {
      openApp(match);
    } else if (/^https?:\/\//i.test(runInput.trim())) {
      openApp('browser', { url: runInput.trim() });
    } else if (desktopVfs.isDir(runInput.trim())) {
      openApp('files', { path: runInput.trim() });
    } else if (desktopVfs.isFile(runInput.trim())) {
      openApp('editor', { path: runInput.trim() });
    } else {
      openApp('terminal');
    }
    setRunDialogOpen(false);
  };

  const filteredLauncherApps = Object.values(APP_META).filter(
    (m) =>
      m.title.toLowerCase().includes(launcherQuery.toLowerCase()) ||
      m.shortLabel.toLowerCase().includes(launcherQuery.toLowerCase()) ||
      m.description.toLowerCase().includes(launcherQuery.toLowerCase())
  );

  if (!ready) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#0f172a] text-slate-200 font-mono text-xs">
        Booting LapseAI XP Container OS…
      </div>
    );
  }

  const visibleShortcuts = embedded ? DESKTOP_SHORTCUTS.slice(0, 8) : DESKTOP_SHORTCUTS;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden select-none relative">
      {/* Desktop Canvas */}
      <div
        ref={boundsRef}
        style={wallpaperStyle}
        onClick={() => {
          setSelectedIcon(null);
          setStartMenuOpen(false);
        }}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('[role="dialog"]')) return;
          e.preventDefault();
          setCtxMenu({ open: true, x: e.clientX, y: e.clientY });
        }}
        className="flex-1 relative min-h-0 overflow-hidden"
      >
        {/* Desktop Icons Grid (always real imported XP bitmaps!) */}
        <div className="absolute inset-0 p-2.5 flex flex-col flex-wrap content-start gap-1.5 pointer-events-none">
          {visibleShortcuts.map((sc) => {
            const selected = selectedIcon === sc.id;
            const iconSrc =
              sc.id === 'sc-trash' && trashCount > 0
                ? xpDesktopIcon('recycleFull', 32)
                : sc.xpIcon;

            return (
              <button
                key={sc.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIcon(sc.id);
                  setStartMenuOpen(false);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  openApp(sc.appId, sc.payload);
                }}
                className={`pointer-events-auto w-[76px] py-1.5 px-1 rounded flex flex-col items-center gap-1 text-center cursor-pointer transition-colors ${
                  selected
                    ? 'bg-[#0b61ff]/45 ring-1 ring-white/50'
                    : 'hover:bg-white/10'
                }`}
              >
                <img
                  src={iconSrc}
                  alt=""
                  width={32}
                  height={32}
                  draggable={false}
                  className="w-8 h-8 drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)]"
                />
                <span
                  className="text-[11px] leading-tight text-white font-medium line-clamp-2"
                  style={{ textShadow: '0 1px 3px rgba(0,0,0,0.9), 0 0 2px rgba(0,0,0,0.85)' }}
                >
                  {sc.label}
                </span>
              </button>
            );
          })}

          {/* User-Pinned Custom Shortcuts */}
          {activeMachine?.pinnedShortcuts.map((pin) => {
            const iconSrc =
              pin.kind === 'url'
                ? xpDesktopIcon('ie', 32)
                : pin.kind === 'file'
                ? xpDesktopIcon('notepad', 32)
                : xpDesktopIcon('docs', 32);
            return (
              <div
                key={pin.id}
                className="pointer-events-auto group relative w-[76px] py-1.5 px-1 rounded flex flex-col items-center gap-1 text-center hover:bg-white/10 cursor-pointer"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (pin.kind === 'url') openApp('browser', { url: pin.target });
                  else if (pin.kind === 'file') openApp('editor', { path: pin.target });
                  else if (pin.kind === 'app') openApp(pin.target as DesktopAppId);
                  else openApp('files', { path: pin.target });
                }}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removePinnedShortcut(pin.id);
                  }}
                  aria-label={`Remove shortcut ${pin.label}`}
                  className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white hidden group-hover:flex items-center justify-center cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
                <img src={iconSrc} alt="" width={32} height={32} className="w-8 h-8" draggable={false} />
                <span
                  className="text-[11px] leading-tight text-white font-medium line-clamp-2"
                  style={{ textShadow: '0 1px 3px rgba(0,0,0,0.9)' }}
                >
                  {pin.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Open Windows */}
        {windows.map((win) => (
          <DesktopWindow
            key={win.id}
            win={win}
            active={win.id === activeWindowId}
            theme={theme}
            boundsRef={boundsRef}
            onFocus={() => focusWindow(win.id)}
            onClose={() => closeWindow(win.id)}
            onMinimize={() => minimizeWindow(win.id)}
            onToggleMaximize={() => toggleMaximizeWindow(win.id)}
            onMove={(x, y) => moveWindow(win.id, x, y)}
            onResize={(w, h) => resizeWindow(win.id, w, h)}
          >
            {renderAppBody(win)}
          </DesktopWindow>
        ))}

        {/* Start Menu (always real XP bitmaps!) */}
        {startMenuOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`absolute left-0 bottom-0 z-[999] w-[320px] max-w-[94vw] overflow-hidden shadow-2xl ${
              isXp
                ? 'rounded-tr-lg border-2 border-[#0054e3] bg-white text-[#111]'
                : 'rounded-tr-2xl border border-line-strong bg-surface/95 backdrop-blur-xl text-ink'
            }`}
          >
            <div
              className={`px-3 py-2.5 flex items-center gap-2.5 ${
                isXp
                  ? 'bg-gradient-to-b from-[#2c82f7] to-[#125ad4] text-white'
                  : 'bg-elevated border-b border-line text-ink'
              }`}
            >
              <img
                src={XP_USERPIC}
                alt="User"
                className="w-10 h-10 rounded-md border-2 border-white/80 object-cover"
              />
              <div className="min-w-0">
                <div className="font-semibold text-sm leading-tight truncate">
                  {activeMachine?.name || 'LapseXP User'}
                </div>
                <div className="text-[11px] opacity-85 truncate">
                  {envInfo.deviceClass} · {isOnline ? 'Online' : 'Offline'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 min-h-[280px]">
              <div className="p-1.5 space-y-0.5 bg-white dark:bg-surface">
                {(['browser', 'terminal', 'editor', 'notes', 'files', 'packages', 'jobs', 'paint', 'calc', 'minesweeper'] as DesktopAppId[]).map(
                  (id) => {
                    const meta = APP_META[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => openApp(id)}
                        className="w-full px-2 py-1.5 rounded flex items-center gap-2 text-left text-xs hover:bg-accent hover:text-white cursor-pointer"
                      >
                        <img src={meta.xpIcon16} alt="" width={16} height={16} className="w-4 h-4 shrink-0" />
                        <span className="truncate">{meta.shortLabel}</span>
                      </button>
                    );
                  }
                )}
              </div>

              <div
                className={`p-1.5 space-y-0.5 text-xs ${
                  isXp ? 'bg-[#d3e5fa] border-l border-[#95bdee]' : 'bg-canvas border-l border-line'
                }`}
              >
                <button
                  type="button"
                  onClick={() => openApp('files', { path: '/home/user' })}
                  className="w-full px-2 py-1.5 rounded flex items-center gap-2 text-left hover:bg-accent hover:text-white cursor-pointer"
                >
                  <img src={xpDesktopIcon('docs', 16)} alt="" width={16} height={16} className="w-4 h-4" />
                  <span>My Documents</span>
                </button>
                <button
                  type="button"
                  onClick={() => openApp('files', { path: '/srv/site' })}
                  className="w-full px-2 py-1.5 rounded flex items-center gap-2 text-left hover:bg-accent hover:text-white cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Web Site (/srv)</span>
                </button>
                <button
                  type="button"
                  onClick={() => openApp('monitor')}
                  className="w-full px-2 py-1.5 rounded flex items-center gap-2 text-left hover:bg-accent hover:text-white cursor-pointer"
                >
                  <img src={xpIconFor('monitor', 16)} alt="" width={16} height={16} className="w-4 h-4" />
                  <span>System Monitor</span>
                </button>
                <button
                  type="button"
                  onClick={() => openApp('settings')}
                  className="w-full px-2 py-1.5 rounded flex items-center gap-2 text-left hover:bg-accent hover:text-white cursor-pointer"
                >
                  <img src={xpIconFor('settings', 16)} alt="" width={16} height={16} className="w-4 h-4" />
                  <span>Control Panel</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartMenuOpen(false);
                    setLauncherOpen(true);
                  }}
                  className="w-full px-2 py-1.5 rounded flex items-center gap-2 text-left hover:bg-accent hover:text-white cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Search Apps</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStartMenuOpen(false);
                    setRunDialogOpen(true);
                  }}
                  className="w-full px-2 py-1.5 rounded flex items-center gap-2 text-left hover:bg-accent hover:text-white cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run…</span>
                </button>
              </div>
            </div>

            <div
              className={`px-2.5 py-2 flex items-center justify-between text-xs ${
                isXp
                  ? 'bg-gradient-to-b from-[#3989f7] to-[#1a5fd0] text-white'
                  : 'bg-elevated border-t border-line'
              }`}
            >
              <button
                type="button"
                onClick={() => setTheme(isXp ? 'forge' : 'xp')}
                className="px-2 py-1 rounded hover:bg-white/20 cursor-pointer text-[11px]"
              >
                {isXp ? 'Dark OS' : 'XP Luna'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onExitFullscreen) onExitFullscreen();
                  else setActivePage('chat');
                }}
                className="px-2 py-1 rounded hover:bg-white/20 flex items-center gap-1 cursor-pointer text-[11px]"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Back to Chat</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Taskbar */}
      <div
        className={`shrink-0 h-[38px] flex items-center justify-between gap-2 z-[990] ${
          isXp
            ? 'bg-gradient-to-b from-[#245ddb] via-[#3168d5] to-[#1941a5] text-white border-t border-[#4b85f4]'
            : 'bg-surface border-t border-line text-ink'
        }`}
      >
        <button
          type="button"
          onClick={() => setStartMenuOpen(!startMenuOpen)}
          className={`shrink-0 h-full px-3.5 flex items-center gap-1.5 font-semibold text-sm cursor-pointer ${
            isXp
              ? 'rounded-r-[12px] italic bg-gradient-to-b from-[#54b848] via-[#379b2c] to-[#287e21] hover:brightness-110 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] text-white pr-4'
              : 'hover:bg-elevated text-ink'
          }`}
        >
          <img src={XP_STARTFLAG} alt="" width={16} height={16} className="w-4 h-4" />
          <span>start</span>
        </button>

        {!embedded && !sidebarOpen && (
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open LapseAI sidebar"
            title="Open LapseAI menu"
            className="shrink-0 h-[26px] px-2 rounded flex items-center gap-1 text-[11px] font-medium bg-[#1f56c5] hover:bg-[#2a65db] border border-white/25 text-white cursor-pointer"
          >
            <Menu className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Active Window Chips */}
        <div className="flex-1 flex items-center gap-1 overflow-x-auto px-1 min-w-0">
          {windows.map((w) => {
            const meta = APP_META[w.appId];
            const isActive = w.id === activeWindowId && !w.minimized;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  if (isActive) minimizeWindow(w.id);
                  else focusWindow(w.id);
                }}
                className={`h-[26px] px-2.5 rounded text-[11px] flex items-center gap-1.5 max-w-[155px] shrink-0 cursor-pointer transition-colors ${
                  isXp
                    ? isActive
                      ? 'bg-[#1a4bb7] border border-[#0f2f7d] text-white font-semibold shadow-inner'
                      : 'bg-[#3c81f3] hover:bg-[#4e8ff7] border border-[#6ca0f8]/50 text-white'
                    : isActive
                    ? 'bg-accent-soft text-accent border border-accent/40 font-medium'
                    : 'bg-elevated/70 hover:bg-elevated text-ink-secondary border border-line'
                }`}
              >
                <img src={meta.xpIcon16} alt="" width={16} height={16} className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{w.title}</span>
              </button>
            );
          })}
        </div>

        {/* System Tray */}
        <div
          className={`shrink-0 h-full px-3 flex items-center gap-2.5 text-[11px] font-mono ${
            isXp
              ? 'bg-gradient-to-b from-[#118ee9] to-[#0c68c9] border-l border-[#0e4fa3] text-white'
              : 'border-l border-line text-ink-secondary'
          }`}
        >
          <button
            type="button"
            onClick={() => openApp('settings')}
            title={
              cloudinaryConfig.enabled && cloudinaryConfig.cloudName
                ? `Cloudinary BYOV: ${cloudinaryConfig.cloudName}`
                : 'Offline Storage (click to set 3 Cloudinary BYOV variables)'
            }
            className="cursor-pointer opacity-90 hover:opacity-100"
          >
            <Cloud
              className={`w-3.5 h-3.5 ${
                cloudinaryConfig.enabled && cloudinaryConfig.cloudName && cloudinaryConfig.apiKey
                  ? 'text-emerald-300'
                  : 'opacity-70'
              }`}
            />
          </button>
          <span title={isOnline ? 'Online' : 'Offline'}>
            {isOnline ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-300" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-300" />
            )}
          </span>
          <span className="tabular-nums whitespace-nowrap">{clock}</span>
        </div>
      </div>

      <ContextMenu
        open={ctxMenu.open}
        x={ctxMenu.x}
        y={ctxMenu.y}
        items={contextItems}
        onClose={() => setCtxMenu((c) => ({ ...c, open: false }))}
      />

      {/* Pin Custom Shortcut Modal */}
      <Modal
        open={pinOpen}
        onClose={() => setPinOpen(false)}
        title="Pin Desktop Shortcut"
        maxWidth="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPinOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (!pinLabel.trim() || !pinTarget.trim()) return;
                addPinnedShortcut({ label: pinLabel.trim(), kind: pinKind, target: pinTarget.trim() });
                setPinLabel('');
                setPinOpen(false);
              }}
            >
              Pin to Desktop
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <TextInput
            value={pinLabel}
            onChange={(e) => setPinLabel(e.target.value)}
            placeholder="Label (e.g. Site Folder)"
          />
          <div className="flex gap-1.5">
            {(['folder', 'file', 'url', 'app'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setPinKind(k)}
                className={`px-2.5 py-1 rounded border capitalize cursor-pointer ${
                  pinKind === k ? 'bg-accent text-white border-accent' : 'border-line bg-canvas'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
          <TextInput
            value={pinTarget}
            onChange={(e) => setPinTarget(e.target.value)}
            placeholder="/srv/site or https://example.com"
            className="font-mono"
          />
        </div>
      </Modal>

      {/* Run Dialog */}
      <Modal
        open={runDialogOpen}
        onClose={() => setRunDialogOpen(false)}
        title="Run"
        maxWidth="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRunDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleRunSubmit}>
              OK
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <p className="text-ink-muted">
            Type an app name (<span className="font-mono">terminal</span>, <span className="font-mono">jobs</span>, <span className="font-mono">editor</span>), folder path, or URL.
          </p>
          <TextInput
            autoFocus
            value={runInput}
            onChange={(e) => setRunInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleRunSubmit();
            }}
            className="font-mono"
          />
        </div>
      </Modal>

      {/* Quick App Launcher */}
      <Modal
        open={launcherOpen}
        onClose={() => setLauncherOpen(false)}
        title="Launch Container App"
        maxWidth="sm"
      >
        <div className="space-y-2.5">
          <TextInput
            autoFocus
            value={launcherQuery}
            onChange={(e) => setLauncherQuery(e.target.value)}
            placeholder="Search container apps…"
          />
          <div className="max-h-64 overflow-y-auto space-y-1">
            {filteredLauncherApps.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => openApp(m.id)}
                className="w-full px-3 py-2 rounded-lg hover:bg-elevated flex items-center gap-3 text-left cursor-pointer"
              >
                <img src={m.xpIcon16} alt="" width={16} height={16} className="w-4 h-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink">{m.title}</div>
                  <div className="text-[11px] text-ink-muted truncate">{m.description}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
};
