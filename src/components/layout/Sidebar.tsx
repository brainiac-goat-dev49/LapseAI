import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  Cpu,
  EyeOff,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import { useDesktopStore } from '../../store/useDesktopStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { NavPage } from '../../types/workspace';
import { xpDesktopIcon } from '../../utils/lapseLogic';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { Button, TextInput } from '../ui/Primitives';

// Bare top-level "Desktop OS" nav link removed per LapseAI spec:
// containers live in their own Machines section and inside chats.
const NAV_ITEMS: { id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'models', label: 'Model Hub', icon: Cpu },
  { id: 'tools', label: 'Quick Tools', icon: Wrench },
  { id: 'docs', label: 'Docs', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'vault', label: 'Data Vault', icon: Shield },
];

export const Sidebar: React.FC = () => {
  const {
    activePage,
    setActivePage,
    sidebarOpen,
    setSidebarOpen,
    threads,
    activeThreadId,
    selectThread,
    createThread,
    renameThread,
    deleteThread,
    setWelcomeChatHidden,
    toggleThreadLock,
    models,
    activeModelId,
    settings,
    searchFocusTrigger,
  } = useWorkspaceStore();

  const {
    machines,
    activeMachineId,
    selectMachine,
    createMachine,
    init: initDesktop,
  } = useDesktopStore();

  const [query, setQuery] = useState('');
  const [machinesExpanded, setMachinesExpanded] = useState(true);
  const [menuState, setMenuState] = useState<{ open: boolean; x: number; y: number; threadId: string }>({
    open: false,
    x: 0,
    y: 0,
    threadId: '',
  });
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void initDesktop();
  }, [initDesktop]);

  useEffect(() => {
    if (searchFocusTrigger > 0) {
      searchRef.current?.focus();
    }
  }, [searchFocusTrigger]);

  const activeModel = models.find((m) => m.id === activeModelId) ?? models[0];

  const filteredThreads = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = settings.hideWelcomeChat
      ? threads.filter((t) => !t.isWelcome)
      : threads;
    const sorted = [...visible].sort((a, b) => {
      if (a.isWelcome && !b.isWelcome) return -1;
      if (!a.isWelcome && b.isWelcome) return 1;
      return b.updatedAt - a.updatedAt;
    });
    if (!q) return sorted;
    return sorted.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [threads, query, settings.hideWelcomeChat]);

  const machineCountByConv = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of machines) {
      if (m.convId) {
        map.set(m.convId, (map.get(m.convId) ?? 0) + 1);
      }
    }
    return map;
  }, [machines]);

  const activeChatMachines = useMemo(
    () => machines.filter((m) => m.convId === activeThreadId),
    [machines, activeThreadId]
  );
  const otherMachines = useMemo(
    () => machines.filter((m) => m.convId !== activeThreadId),
    [machines, activeThreadId]
  );

  const targetThread = threads.find((t) => t.id === menuState.threadId);
  const contextItems: ContextMenuItem[] = targetThread
    ? targetThread.isWelcome
      ? [
          {
            id: 'hide-welcome',
            label: 'Hide welcome chat',
            icon: <EyeOff className="w-3.5 h-3.5" />,
            onSelect: () => setWelcomeChatHidden(true),
          },
        ]
      : [
          {
            id: 'rename',
            label: 'Rename chat',
            icon: <Pencil className="w-3.5 h-3.5" />,
            onSelect: () => {
              setRenamingId(targetThread.id);
              setRenameValue(targetThread.title);
            },
          },
          {
            id: 'lock',
            label: targetThread.locked ? 'Unlock thread' : 'Lock with PIN',
            icon: targetThread.locked ? (
              <Unlock className="w-3.5 h-3.5" />
            ) : (
              <Lock className="w-3.5 h-3.5" />
            ),
            onSelect: () => toggleThreadLock(targetThread.id, settings.appPinHash || 'h_1234'),
          },
          {
            id: 'delete',
            label: 'Delete chat',
            icon: <Trash2 className="w-3.5 h-3.5" />,
            danger: true,
            onSelect: () => setDeleteId(targetThread.id),
          },
        ]
    : [];

  const handleNav = (page: NavPage) => {
    setActivePage(page);
    if (window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  const handleOpenMachine = (machineId: string) => {
    selectMachine(machineId);
    setActivePage('desktop');
    if (window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  return (
    <>
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="LapseAI navigation"
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[272px] shrink-0 flex flex-col border-r border-line bg-surface transition-transform duration-200 ease-out ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
        }`}
      >
        {/* Brand Row */}
        <div className="h-14 px-4 flex items-center justify-between border-b border-line shrink-0">
          <button
            type="button"
            onClick={() => handleNav('chat')}
            className="flex items-center gap-2.5 text-left cursor-pointer"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              className="text-accent shrink-0"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="1.8" />
              <path d="M8.5 7.5V16.5H15.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="15" cy="9" r="1.6" fill="currentColor" />
            </svg>
            <span className="font-display text-[15px] font-semibold tracking-tight text-ink whitespace-nowrap">
              LapseAI
            </span>
          </button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden h-8 w-8"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* New Chat + Search */}
        <div className="p-3 space-y-2.5 shrink-0">
          <Button
            variant="primary"
            className="w-full justify-center"
            onClick={() => {
              createThread();
              if (window.innerWidth < 1024) setSidebarOpen(false);
            }}
          >
            <Plus className="w-4 h-4" />
            New Chat
          </Button>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats..."
              aria-label="Search chat history"
              className="w-full h-8 pl-8 pr-7 rounded-lg border border-line bg-canvas text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Primary Navigation (main app uses crisp Lucide vectors) */}
        <nav className="px-2 pb-2 space-y-0.5 shrink-0 border-b border-line" aria-label="Main sections">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activePage === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleNav(id)}
                className={`w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-sm transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-ink-secondary hover:bg-elevated hover:text-ink'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Scrollable Machines, Projects & Chat History */}
        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
          {/* Dedicated Machines / Containers Section (real XP icons!) */}
          <div data-testid="sidebar-machines-section">
            <div className="w-full px-2 py-1 flex items-center justify-between text-xs font-medium text-ink-muted">
              <button
                type="button"
                onClick={() => setMachinesExpanded((v) => !v)}
                className="flex items-center gap-1.5 hover:text-ink transition-colors cursor-pointer"
              >
                <ChevronRight
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    machinesExpanded ? 'rotate-90' : ''
                  }`}
                />
                <span>Machines</span>
                <span className="tabular-nums font-mono text-[10px] opacity-75">
                  {machines.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const m = createMachine(`LapseXP-${machines.length + 1}`, activeThreadId);
                  handleOpenMachine(m.id);
                }}
                title="Create new XP container machine"
                aria-label="Create new container machine"
                className="p-0.5 rounded hover:bg-elevated hover:text-ink cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {machinesExpanded && (
              <div className="mt-1 space-y-1">
                {activeChatMachines.length > 0 && (
                  <div className="px-2 pt-0.5 text-[10px] uppercase tracking-wider text-ink-muted">
                    This Chat
                  </div>
                )}
                {activeChatMachines.map((m) => {
                  const selected = activePage === 'desktop' && activeMachineId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleOpenMachine(m.id)}
                      className={`w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-left text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-accent-soft text-accent font-medium'
                          : 'text-ink-secondary hover:bg-elevated/60 hover:text-ink'
                      }`}
                    >
                      <img
                        src={xpDesktopIcon('mycomp', 16)}
                        alt=""
                        width={16}
                        height={16}
                        className="w-4 h-4 shrink-0"
                        draggable={false}
                      />
                      <span className="truncate flex-1">{m.name}</span>
                      <span className="text-[10px] font-mono text-ink-muted shrink-0">XP</span>
                    </button>
                  );
                })}

                {otherMachines.length > 0 && (
                  <div className="px-2 pt-1.5 text-[10px] uppercase tracking-wider text-ink-muted">
                    Shared &amp; Other
                  </div>
                )}
                {otherMachines.map((m) => {
                  const selected = activePage === 'desktop' && activeMachineId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleOpenMachine(m.id)}
                      className={`w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-left text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-accent-soft text-accent font-medium'
                          : 'text-ink-secondary hover:bg-elevated/60 hover:text-ink'
                      }`}
                    >
                      <img
                        src={xpDesktopIcon('mycomp', 16)}
                        alt=""
                        width={16}
                        height={16}
                        className="w-4 h-4 shrink-0"
                        draggable={false}
                      />
                      <span className="truncate flex-1">{m.name}</span>
                      <span className="text-[10px] font-mono text-ink-muted shrink-0">
                        {m.convId ? 'chat' : 'shared'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Chat History with Machine Count Badge */}
          <div>
            <div className="px-2 py-1 flex items-center justify-between text-xs font-medium text-ink-muted">
              <span>History</span>
              <span className="tabular-nums font-mono">{filteredThreads.length}</span>
            </div>
            <div className="mt-1 space-y-0.5">
              {filteredThreads.length === 0 ? (
                <p className="px-2 py-3 text-xs text-ink-muted">No matching chats.</p>
              ) : (
                filteredThreads.map((thread) => {
                  const active = activePage === 'chat' && activeThreadId === thread.id;
                  const mc = machineCountByConv.get(thread.id) ?? 0;
                  return (
                    <div
                      key={thread.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setMenuState({
                          open: true,
                          x: e.clientX,
                          y: e.clientY,
                          threadId: thread.id,
                        });
                      }}
                      className={`group flex items-center rounded-lg transition-colors ${
                        active ? 'bg-elevated text-ink' : 'text-ink-secondary hover:bg-elevated/60 hover:text-ink'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          selectThread(thread.id);
                          if (window.innerWidth < 1024) setSidebarOpen(false);
                        }}
                        className="flex-1 min-w-0 px-2 py-1.5 flex items-center gap-2 text-left text-xs cursor-pointer"
                      >
                        {thread.isWelcome && (
                          <Sparkles className="w-3 h-3 shrink-0 text-accent" aria-label="Welcome chat" />
                        )}
                        {thread.locked && (
                          <Lock className="w-3 h-3 shrink-0 text-amber-500" aria-label="Locked thread" />
                        )}
                        <span className="truncate font-medium flex-1">{thread.title}</span>
                        {mc > 0 && (
                          <span
                            title={`${mc} container machine(s)`}
                            className="inline-flex items-center gap-0.5 shrink-0 font-mono text-[10px] text-sky-400"
                          >
                            <img
                              src={xpDesktopIcon('mycomp', 16)}
                              alt=""
                              width={12}
                              height={12}
                              className="w-3 h-3"
                              draggable={false}
                            />
                            {mc}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Actions for ${thread.title}`}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setMenuState({
                            open: true,
                            x: rect.right,
                            y: rect.bottom,
                            threadId: thread.id,
                          });
                        }}
                        className="p-1.5 mr-0.5 opacity-60 group-hover:opacity-100 hover:text-ink cursor-pointer"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Active Model Summary & Attribution Footer */}
        <div className="p-3 border-t border-line space-y-2.5 shrink-0 bg-surface">
          <button
            type="button"
            onClick={() => handleNav('models')}
            className="w-full px-2.5 py-2 rounded-lg border border-line hover:border-line-strong bg-canvas/70 text-left transition-colors cursor-pointer"
          >
            <div className="text-xs font-medium text-ink truncate">{activeModel.name}</div>
            <div className="text-[11px] text-ink-muted font-mono mt-0.5 truncate">
              {settings.backendEngine} · {activeModel.config.quantization} ·{' '}
              {settings.onlineUpdateCheck ? 'Online Check' : 'Offline'}
            </div>
          </button>
          <div className="px-1 text-[11px] leading-relaxed text-ink-muted">
            <p className="font-medium text-ink-secondary">A product of Plug-and-Play.org</p>
            <p>Built by Brainiac-Goat-Dev</p>
          </div>
        </div>
      </aside>

      <ContextMenu
        open={menuState.open}
        x={menuState.x}
        y={menuState.y}
        items={contextItems}
        onClose={() => setMenuState((s) => ({ ...s, open: false }))}
      />

      <Modal
        open={Boolean(renamingId)}
        onClose={() => setRenamingId(null)}
        title="Rename Chat"
        maxWidth="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRenamingId(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (renamingId) renameThread(renamingId, renameValue);
                setRenamingId(null);
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <TextInput
          autoFocus
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          placeholder="Enter thread title"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && renamingId) {
              renameThread(renamingId, renameValue);
              setRenamingId(null);
            }
          }}
        />
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) deleteThread(deleteId);
        }}
        title="Delete Chat Thread"
        description="This conversation will be removed from local IndexedDB storage. Any XP container machines it owns will stay preserved under Shared."
        confirmLabel="Delete"
        destructive
      />
    </>
  );
};
