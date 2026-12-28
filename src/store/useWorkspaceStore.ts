import { create } from 'zustand';
import { MODEL_CATALOG } from '../data/modelCatalog';
import {
  INITIAL_GENERATED_ASSETS,
  INITIAL_PROJECTS,
  INITIAL_SETTINGS,
  INITIAL_TERMINAL_LOG,
  INITIAL_THREADS,
  INITIAL_TRANSCRIPTS,
} from '../data/seedData';
import type {
  ChatMessage,
  ChatThread,
  DownloadTask,
  GeneratedAsset,
  LocalModel,
  MessageAttachment,
  ModelConfig,
  NavPage,
  PreviewConsoleLog,
  ProjectFile,
  TerminalEntry,
  ToastMessage,
  TranscriptItem,
  VaultExportPayload,
  WorkspaceProject,
  WorkspaceSettings,
} from '../types/workspace';
import {
  decryptVaultJson,
  encryptVaultJson,
  idbClearAll,
  idbGet,
  idbSet,
} from '../services/persistence';
import {
  generateLocalReply,
} from '../services/localEngine';
import {
  estimateTokens,
  sanitizeImportedModelConfig,
} from '../utils/workspaceLogic';
import {
  parseToolCalls,
  stripToolBlocks,
} from '../utils/lapseLogic';
import { useDesktopStore } from './useDesktopStore';
import { desktopVfs } from '../services/containerVfs';
import { runShellCommand } from '../services/containerShell';
import { uploadBlobToCloudinary } from '../services/cloudinary';
import type { DesktopAppId } from '../types/desktop';

let activeAbortController: AbortController | null = null;

const PERSIST_KEY = 'state_snapshot_v1';

interface PersistedSlice {
  threads: ChatThread[];
  activeThreadId: string | null;
  activeModelId: string;
  projects: WorkspaceProject[];
  activeProjectId: string | null;
  settings: WorkspaceSettings;
  installedModelIds: string[];
  downloadedVoiceModelIds: string[];
  modelConfigs: Record<string, ModelConfig>;
  generatedAssets: GeneratedAsset[];
  transcripts: TranscriptItem[];
}

interface WorkspaceState extends PersistedSlice {
  hydrated: boolean;
  activePage: NavPage;
  sidebarOpen: boolean;
  activeFileId: string | null;
  models: LocalModel[];
  downloads: Record<string, DownloadTask>;
  isGenerating: boolean;
  terminalLogs: TerminalEntry[];
  previewLogs: PreviewConsoleLog[];
  toasts: ToastMessage[];
  appLocked: boolean;
  unlockedThreadIds: string[];
  searchFocusTrigger: number;

  // Actions
  hydrate: () => Promise<void>;
  persist: () => void;
  setActivePage: (page: NavPage) => void;
  setSidebarOpen: (open: boolean) => void;
  triggerSearchFocus: () => void;

  // Toast
  pushToast: (title: string, description?: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;

  // Lock
  setAppLocked: (locked: boolean) => void;
  unlockThread: (threadId: string) => void;
  toggleThreadLock: (threadId: string, pinHash?: string) => void;

  // Models & Voice Models
  setActiveModel: (modelId: string) => void;
  pullModel: (modelId: string) => void;
  removeModel: (modelId: string) => void;
  updateModelConfig: (modelId: string, partial: Partial<ModelConfig>) => void;
  checkModelUpdates: () => void;
  downloadVoiceModel: (modelId: string) => void;
  setActiveVoiceModel: (modelId: string | null) => void;
  removeVoiceModel: (modelId: string) => void;

  // Threads & Chat
  createThread: (projectId?: string | null) => string;
  selectThread: (threadId: string) => void;
  renameThread: (threadId: string, title: string) => void;
  deleteThread: (threadId: string) => void;
  setWelcomeChatHidden: (hidden: boolean) => void;
  openWelcomeChat: () => void;
  sendMessage: (content: string, attachments?: MessageAttachment[]) => Promise<void>;
  stopGeneration: () => void;
  editMessage: (threadId: string, messageId: string, content: string) => void;
  deleteMessage: (threadId: string, messageId: string) => void;
  regenerateMessage: (threadId: string, messageId: string) => Promise<void>;
  branchFromMessage: (threadId: string, messageId: string) => void;
  togglePinMessage: (threadId: string, messageId: string) => void;
  votePoll: (threadId: string, messageId: string, blockId: string, optionId: string) => void;
  submitInlineForm: (
    threadId: string,
    messageId: string,
    blockId: string,
    values: Record<string, string | number | boolean>
  ) => void;

  // Projects & Files
  createProject: (name: string, framework: WorkspaceProject['framework'], description: string) => void;
  selectProject: (projectId: string) => void;
  selectFile: (fileId: string) => void;
  updateFileContent: (fileId: string, content: string) => void;
  createFile: (path: string, language: string) => void;
  deleteFile: (fileId: string) => void;

  // Preview Console
  clearTerminal: () => void;
  pushPreviewLog: (level: PreviewConsoleLog['level'], message: string) => void;
  clearPreviewLogs: () => void;

  // Tools
  generateOfflineImage: (params: {
    prompt: string;
    negativePrompt: string;
    modelId: string;
    width: number;
    height: number;
    steps: number;
    cfg: number;
  }) => Promise<void>;
  deleteGeneratedAsset: (id: string) => void;
  addTranscript: (text: string, durationSec: number, modelId: string) => void;
  deleteTranscript: (id: string) => void;

  // Settings & Vault
  updateSettings: (partial: Partial<WorkspaceSettings>) => void;
  exportVault: (passphrase?: string) => Promise<VaultExportPayload>;
  importVault: (rawJson: string, passphrase?: string) => Promise<{ ok: boolean; message: string }>;
  resetWorkspace: () => Promise<void>;
}

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function buildModelsWithState(
  installedIds: string[],
  configs: Record<string, ModelConfig>
): LocalModel[] {
  const installedSet = new Set(installedIds);
  return MODEL_CATALOG.map((m) => ({
    ...m,
    installed: installedSet.has(m.id),
    config: configs[m.id] ? sanitizeImportedModelConfig(configs[m.id], m.config) : m.config,
  }));
}

const defaultInstalledIds = MODEL_CATALOG.filter((m) => m.installed).map((m) => m.id);
const defaultConfigs: Record<string, ModelConfig> = {};
for (const m of MODEL_CATALOG) {
  defaultConfigs[m.id] = m.config;
}

function ensureWelcomeThread(threads: ChatThread[]): ChatThread[] {
  const welcomeSeed = INITIAL_THREADS[0];
  const existingIdx = threads.findIndex((t) => t.isWelcome || t.id === 'thread-welcome');
  if (existingIdx >= 0) {
    return threads.map((t, idx) => (idx === existingIdx ? { ...t, isWelcome: true } : t));
  }
  return [welcomeSeed, ...threads];
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  hydrated: false,
  activePage: 'chat',
  sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  activeFileId: INITIAL_PROJECTS[0].files[0].id,
  searchFocusTrigger: 0,

  threads: INITIAL_THREADS,
  activeThreadId: INITIAL_THREADS[0].id,
  activeModelId: 'qwen2.5-7b-instruct',
  projects: INITIAL_PROJECTS,
  activeProjectId: INITIAL_PROJECTS[0].id,
  settings: INITIAL_SETTINGS,
  installedModelIds: defaultInstalledIds,
  downloadedVoiceModelIds: [],
  modelConfigs: defaultConfigs,
  generatedAssets: INITIAL_GENERATED_ASSETS,
  transcripts: INITIAL_TRANSCRIPTS,

  models: buildModelsWithState(defaultInstalledIds, defaultConfigs),
  downloads: {},
  isGenerating: false,
  terminalLogs: INITIAL_TERMINAL_LOG,
  previewLogs: [],
  toasts: [],
  appLocked: false,
  unlockedThreadIds: [],

  hydrate: async () => {
    const saved = await idbGet<Partial<PersistedSlice>>(PERSIST_KEY);
    if (saved) {
      const installedIds = saved.installedModelIds?.length
        ? saved.installedModelIds
        : defaultInstalledIds;
      const configs = { ...defaultConfigs, ...(saved.modelConfigs ?? {}) };
      const rawSettings = { ...INITIAL_SETTINGS, ...(saved.settings ?? {}) };
      const settings =
        (rawSettings.backendEngine as string) === 'mock'
          ? { ...rawSettings, backendEngine: 'ollama' as const }
          : rawSettings;
      const projects = saved.projects?.length ? saved.projects : INITIAL_PROJECTS;
      const activeProject =
        projects.find((p) => p.id === saved.activeProjectId) ?? projects[0];
      const normalizedThreads = ensureWelcomeThread(
        saved.threads?.length ? saved.threads : INITIAL_THREADS
      );
      const voiceIds = Array.isArray(saved.downloadedVoiceModelIds)
        ? saved.downloadedVoiceModelIds
        : [];
      const activeVoiceModelId =
        settings.activeVoiceModelId && voiceIds.includes(settings.activeVoiceModelId)
          ? settings.activeVoiceModelId
          : null;
      const nextActiveThread =
        settings.hideWelcomeChat &&
        normalizedThreads.find((t) => t.id === saved.activeThreadId)?.isWelcome
          ? normalizedThreads.find((t) => !t.isWelcome)?.id ?? null
          : saved.activeThreadId ?? normalizedThreads[0]?.id ?? null;

      set({
        threads: normalizedThreads,
        activeThreadId: nextActiveThread,
        activeModelId: saved.activeModelId ?? 'qwen2.5-7b-instruct',
        projects,
        activeProjectId: activeProject?.id ?? null,
        activeFileId: activeProject?.files[0]?.id ?? null,
        settings: { ...settings, activeVoiceModelId },
        installedModelIds: installedIds,
        downloadedVoiceModelIds: voiceIds,
        modelConfigs: configs,
        models: buildModelsWithState(installedIds, configs),
        generatedAssets: saved.generatedAssets?.length
          ? saved.generatedAssets
          : INITIAL_GENERATED_ASSETS,
        transcripts: saved.transcripts ?? INITIAL_TRANSCRIPTS,
        appLocked: Boolean(settings.appLockEnabled && settings.appPinHash),
        hydrated: true,
      });
    } else {
      set({ hydrated: true });
    }
  },

  persist: () => {
    const s = get();
    const payload: PersistedSlice = {
      threads: s.threads,
      activeThreadId: s.activeThreadId,
      activeModelId: s.activeModelId,
      projects: s.projects,
      activeProjectId: s.activeProjectId,
      settings: s.settings,
      installedModelIds: s.installedModelIds,
      downloadedVoiceModelIds: s.downloadedVoiceModelIds,
      modelConfigs: s.modelConfigs,
      generatedAssets: s.generatedAssets,
      transcripts: s.transcripts,
    };
    void idbSet(PERSIST_KEY, payload);
  },

  setActivePage: (page) => set({ activePage: page }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  triggerSearchFocus: () => set((s) => ({ searchFocusTrigger: s.searchFocusTrigger + 1, sidebarOpen: true })),

  pushToast: (title, description, tone = 'info') => {
    const id = uid('toast');
    set((s) => ({
      toasts: [...s.toasts.slice(-3), { id, title, description, tone }],
    }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 3600);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setAppLocked: (locked) => set({ appLocked: locked }),
  unlockThread: (threadId) =>
    set((s) => ({
      unlockedThreadIds: s.unlockedThreadIds.includes(threadId)
        ? s.unlockedThreadIds
        : [...s.unlockedThreadIds, threadId],
    })),
  toggleThreadLock: (threadId, pinHash) => {
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              locked: !t.locked,
              pinHash: !t.locked ? pinHash ?? t.pinHash ?? 'h_1234' : t.pinHash,
            }
          : t
      ),
      unlockedThreadIds: s.unlockedThreadIds.filter((id) => id !== threadId),
    }));
    get().persist();
  },

  setActiveModel: (modelId) => {
    const model = get().models.find((m) => m.id === modelId);
    if (!model) return;
    set((s) => ({
      activeModelId: modelId,
      threads: s.threads.map((t) =>
        t.id === s.activeThreadId ? { ...t, modelId } : t
      ),
    }));
    get().persist();
    get().pushToast(
      `Switched to ${model.name}`,
      model.supportsVision
        ? 'Multimodal image uploads enabled automatically.'
        : `${model.config.quantization} · ${model.config.contextLength.toLocaleString()} tok context`,
      'success'
    );
  },

  pullModel: (modelId) => {
    const existing = get().downloads[modelId];
    if (existing && existing.status === 'downloading') return;
    const model = get().models.find((m) => m.id === modelId);
    if (!model) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      get().pushToast(
        'Data / Internet required',
        `You are offline. Connect to Wi-Fi or mobile data to download ${model.name}.`,
        'warning'
      );
      return;
    }

    if (model.category === 'tts') {
      get().downloadVoiceModel(modelId);
      return;
    }

    set((s) => ({
      downloads: {
        ...s.downloads,
        [modelId]: {
          modelId,
          progress: 4,
          speedMBps: 42,
          status: 'downloading',
          message: `Caching ${model.format} manifest for ${model.repoId}`,
        },
      },
    }));

    const interval = window.setInterval(() => {
      const current = get().downloads[modelId];
      if (!current) {
        window.clearInterval(interval);
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        window.clearInterval(interval);
        set((s) => {
          const nextDownloads = { ...s.downloads };
          delete nextDownloads[modelId];
          return { downloads: nextDownloads };
        });
        get().pushToast(
          'Download paused — offline',
          `Connection lost while downloading ${model.name}. Reconnect and try again.`,
          'error'
        );
        return;
      }
      const nextProgress = Math.min(100, current.progress + 18);
      if (nextProgress >= 100) {
        window.clearInterval(interval);
        set((s) => {
          const nextInstalled = s.installedModelIds.includes(modelId)
            ? s.installedModelIds
            : [...s.installedModelIds, modelId];
          const nextDownloads = { ...s.downloads };
          delete nextDownloads[modelId];
          return {
            installedModelIds: nextInstalled,
            models: buildModelsWithState(nextInstalled, s.modelConfigs),
            downloads: nextDownloads,
          };
        });
        get().persist();
        get().pushToast(`${model.name} added`, 'Pull weights in Termux/Ollama to run locally offline.', 'success');
      } else {
        set((s) => ({
          downloads: {
            ...s.downloads,
            [modelId]: {
              ...current,
              progress: Math.round(nextProgress),
              status: nextProgress > 82 ? 'verifying' : 'downloading',
            },
          },
        }));
      }
    }, 220);
  },

  removeModel: (modelId) => {
    const s = get();
    const model = s.models.find((m) => m.id === modelId);
    if (!model) return;
    const nextInstalled = s.installedModelIds.filter((id) => id !== modelId);
    const nextVoices = s.downloadedVoiceModelIds.filter((id) => id !== modelId);
    const nextActive =
      s.activeModelId === modelId
        ? nextInstalled[0] ?? 'qwen2.5-7b-instruct'
        : s.activeModelId;
    const nextVoiceActive =
      s.settings.activeVoiceModelId === modelId ? nextVoices[0] ?? null : s.settings.activeVoiceModelId;
    set({
      installedModelIds: nextInstalled,
      downloadedVoiceModelIds: nextVoices,
      activeModelId: nextActive,
      settings: { ...s.settings, activeVoiceModelId: nextVoiceActive },
      models: buildModelsWithState(nextInstalled, s.modelConfigs),
    });
    get().persist();
    get().pushToast(`Removed ${model.name}`, 'Local weights cleared from disk index.', 'info');
  },

  updateModelConfig: (modelId, partial) => {
    const s = get();
    const target = s.models.find((m) => m.id === modelId);
    if (!target) return;
    const updated: ModelConfig = {
      ...target.config,
      ...partial,
      rollingMessages: Math.max(20, partial.rollingMessages ?? target.config.rollingMessages),
      permissions: {
        ...target.config.permissions,
        ...(partial.permissions ?? {}),
      },
    };
    const nextConfigs = { ...s.modelConfigs, [modelId]: updated };
    set({
      modelConfigs: nextConfigs,
      models: buildModelsWithState(s.installedModelIds, nextConfigs),
    });
    get().persist();
    get().pushToast(`Saved ${target.name} config`, 'System prompt & permissions updated.', 'success');
  },

  checkModelUpdates: () => {
    const { settings } = get();
    if (!settings.onlineUpdateCheck) {
      get().pushToast(
        'Offline Mode Enforced',
        'Enable "Allow Data/Wi-Fi Update Check" to inspect online revisions.',
        'warning'
      );
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      get().pushToast(
        'Data / Internet required',
        'No network connection detected. Checking model updates requires Wi-Fi or mobile data.',
        'warning'
      );
      return;
    }
    const updatesCount = get().models.filter((m) => m.updateAvailable).length;
    get().pushToast(
      'Update Check Complete',
      `${updatesCount} curated model checkpoint(s) have newer GGUF revisions.`,
      'info'
    );
  },

  downloadVoiceModel: (modelId) => {
    const model = get().models.find((m) => m.id === modelId && m.category === 'tts');
    if (!model) return;
    if (get().downloadedVoiceModelIds.includes(modelId)) {
      get().setActiveVoiceModel(modelId);
      return;
    }
    if (get().downloads[modelId]?.status === 'downloading') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      get().pushToast(
        'Data / Internet required',
        `You are offline. Connect to Wi-Fi or mobile data to download ${model.name} (${Math.round(model.sizeGB * 1000)} MB).`,
        'warning'
      );
      return;
    }

    set((s) => ({
      downloads: {
        ...s.downloads,
        [modelId]: {
          modelId,
          progress: 10,
          speedMBps: 18,
          status: 'downloading',
          message: `Downloading ${model.name} voice pack (${Math.round(model.sizeGB * 1000)} MB)…`,
        },
      },
    }));

    const interval = window.setInterval(() => {
      const current = get().downloads[modelId];
      if (!current) {
        window.clearInterval(interval);
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        window.clearInterval(interval);
        set((s) => {
          const nextDownloads = { ...s.downloads };
          delete nextDownloads[modelId];
          return { downloads: nextDownloads };
        });
        get().pushToast(
          'Voice download failed — offline',
          'Reconnect to data/Wi-Fi and try downloading the voice model again.',
          'error'
        );
        return;
      }
      const nextProgress = Math.min(100, current.progress + 22);
      if (nextProgress >= 100) {
        window.clearInterval(interval);
        set((s) => {
          const nextVoices = s.downloadedVoiceModelIds.includes(modelId)
            ? s.downloadedVoiceModelIds
            : [...s.downloadedVoiceModelIds, modelId];
          const nextInstalled = s.installedModelIds.includes(modelId)
            ? s.installedModelIds
            : [...s.installedModelIds, modelId];
          const nextDownloads = { ...s.downloads };
          delete nextDownloads[modelId];
          return {
            downloadedVoiceModelIds: nextVoices,
            installedModelIds: nextInstalled,
            models: buildModelsWithState(nextInstalled, s.modelConfigs),
            downloads: nextDownloads,
            settings: { ...s.settings, activeVoiceModelId: modelId },
          };
        });
        void idbSet(`voice_pack_${modelId}`, {
          id: modelId,
          name: model.name,
          repoId: model.repoId,
          downloadedAt: Date.now(),
        });
        get().persist();
        get().pushToast(
          `${model.name} ready`,
          'Active AI voice downloaded and saved locally for offline speech.',
          'success'
        );
      } else {
        set((s) => ({
          downloads: {
            ...s.downloads,
            [modelId]: {
              ...current,
              progress: nextProgress,
              status: nextProgress > 80 ? 'verifying' : 'downloading',
            },
          },
        }));
      }
    }, 240);
  },

  setActiveVoiceModel: (modelId) => {
    if (modelId && !get().downloadedVoiceModelIds.includes(modelId)) {
      get().pushToast(
        'Voice model not downloaded',
        'Download this voice model first while online to activate it.',
        'warning'
      );
      return;
    }
    set((s) => ({ settings: { ...s.settings, activeVoiceModelId: modelId } }));
    get().persist();
    if (modelId) {
      const m = get().models.find((x) => x.id === modelId);
      get().pushToast('Active voice updated', m ? m.name : modelId, 'success');
    } else {
      get().pushToast('AI voice cleared', 'Download or select a voice model to speak aloud.', 'info');
    }
  },

  removeVoiceModel: (modelId) => {
    const model = get().models.find((m) => m.id === modelId);
    set((s) => {
      const nextVoices = s.downloadedVoiceModelIds.filter((id) => id !== modelId);
      const nextInstalled = s.installedModelIds.filter((id) => id !== modelId);
      const nextActiveVoice =
        s.settings.activeVoiceModelId === modelId
          ? nextVoices[0] ?? null
          : s.settings.activeVoiceModelId;
      return {
        downloadedVoiceModelIds: nextVoices,
        installedModelIds: nextInstalled,
        models: buildModelsWithState(nextInstalled, s.modelConfigs),
        settings: { ...s.settings, activeVoiceModelId: nextActiveVoice },
      };
    });
    get().persist();
    get().pushToast('Voice model removed', model ? model.name : modelId, 'info');
  },

  createThread: (projectId = null) => {
    const id = uid('thread');
    const thread: ChatThread = {
      id,
      title: 'New Local Session',
      projectId: projectId ?? null,
      modelId: get().activeModelId,
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    set((s) => ({
      threads: [thread, ...s.threads],
      activeThreadId: id,
      activePage: 'chat',
    }));
    get().persist();
    return id;
  },

  selectThread: (threadId) => {
    const target = get().threads.find((t) => t.id === threadId);
    if (!target) return;
    set({
      activeThreadId: threadId,
      activeModelId: target.modelId,
      activePage: 'chat',
    });
    get().persist();
  },

  renameThread: (threadId, title) => {
    const clean = title.trim();
    if (!clean) return;
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId ? { ...t, title: clean, updatedAt: Date.now() } : t
      ),
    }));
    get().persist();
  },

  deleteThread: (threadId) => {
    const target = get().threads.find((t) => t.id === threadId);
    if (target?.isWelcome) {
      get().pushToast(
        'Welcome Chat cannot be deleted',
        'You can hide it from the sidebar or toggle it off in Settings.',
        'info'
      );
      return;
    }
    useDesktopStore.getState().detachMachinesForConv(threadId);
    set((s) => {
      const remaining = s.threads.filter((t) => t.id !== threadId);
      const visibleRemaining = s.settings.hideWelcomeChat
        ? remaining.filter((t) => !t.isWelcome)
        : remaining;
      const nextActive =
        s.activeThreadId === threadId ? visibleRemaining[0]?.id ?? null : s.activeThreadId;
      return { threads: remaining, activeThreadId: nextActive };
    });
    get().persist();
    get().pushToast('Chat deleted', 'Owned container machines moved to Shared.', 'info');
  },

  setWelcomeChatHidden: (hidden) => {
    set((s) => {
      const welcome = s.threads.find((t) => t.isWelcome);
      const nextActive =
        hidden && welcome && s.activeThreadId === welcome.id
          ? s.threads.find((t) => !t.isWelcome)?.id ?? null
          : s.activeThreadId;
      return {
        settings: { ...s.settings, hideWelcomeChat: hidden },
        activeThreadId: nextActive,
      };
    });
    get().persist();
    get().pushToast(
      hidden ? 'Welcome Chat hidden' : 'Welcome Chat visible',
      hidden ? 'Unhide anytime in Settings → Welcome Chat.' : 'Setup guide restored in your sidebar.',
      'info'
    );
  },

  openWelcomeChat: () => {
    set((s) => {
      const threads = ensureWelcomeThread(s.threads);
      const welcome = threads.find((t) => t.isWelcome)!;
      return {
        threads,
        activeThreadId: welcome.id,
        activePage: 'chat',
        settings: { ...s.settings, hideWelcomeChat: false },
      };
    });
    get().persist();
  },

  stopGeneration: () => {
    activeAbortController?.abort();
    activeAbortController = null;
    set({ isGenerating: false });
  },

  sendMessage: async (content, attachments) => {
    const trimmed = content.trim();
    if (!trimmed && (!attachments || attachments.length === 0)) return;

    let threadId = get().activeThreadId;
    if (!threadId) {
      threadId = get().createThread();
    }

    const userMsg: ChatMessage = {
      id: uid('msg'),
      role: 'user',
      content: trimmed || 'Inspect attached file(s).',
      createdAt: Date.now(),
      attachments,
      tokensEstimate: estimateTokens(trimmed),
    };

    const assistantId = uid('msg');
    const placeholderMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: Date.now() + 1,
      modelId: get().activeModelId,
    };

    set((s) => ({
      isGenerating: true,
      threads: s.threads.map((t) => {
        if (t.id !== threadId) return t;
        const shouldRename = t.messages.length === 0 && trimmed.length > 0;
        return {
          ...t,
          title: shouldRename
            ? trimmed.slice(0, 44) + (trimmed.length > 44 ? '…' : '')
            : t.title,
          messages: [...t.messages, userMsg, placeholderMsg],
          updatedAt: Date.now(),
        };
      }),
    }));

    const state = get();
    const thread = state.threads.find((t) => t.id === threadId);
    const model =
      state.models.find((m) => m.id === state.activeModelId) ?? state.models[0];
    const project =
      state.projects.find((p) => p.id === (thread?.projectId ?? state.activeProjectId)) ??
      null;

    const historyBefore = (thread?.messages ?? []).filter(
      (m) => m.id !== placeholderMsg.id && m.id !== userMsg.id
    );

    activeAbortController?.abort();
    const controller = new AbortController();
    activeAbortController = controller;

    const maxSteps = Math.max(1, Math.min(20, state.settings.maxAgentSteps || 8));
    let runningPrompt = userMsg.content;
    let combinedContent = '';
    const collectedTools: NonNullable<ChatMessage['toolCalls']> = [];
    let attachedContainerId: string | undefined;
    let lastErrorState: ChatMessage['errorState'];

    const patchAssistant = (patch: Partial<ChatMessage>) => {
      set((s) => ({
        threads: s.threads.map((t) =>
          t.id === threadId
            ? {
                ...t,
                updatedAt: Date.now(),
                messages: t.messages.map((m) =>
                  m.id === assistantId ? { ...m, ...patch } : m
                ),
              }
            : t
        ),
      }));
    };

    for (let step = 0; step < maxSteps; step++) {
      if (controller.signal.aborted) break;

      const reply = await generateLocalReply({
        userPrompt: runningPrompt,
        history: historyBefore,
        model,
        activeProject: project,
        settings: get().settings,
        attachments: step === 0 ? attachments : undefined,
        signal: controller.signal,
        onChunk: (partial) => {
          const clean = stripToolBlocks(partial);
          patchAssistant({
            content: combinedContent
              ? `${combinedContent}\n\n${clean}`.trim()
              : clean,
            toolCalls: collectedTools.length ? [...collectedTools] : undefined,
            containerId: attachedContainerId,
          });
        },
      });

      if (reply.errorState) {
        lastErrorState = reply.errorState;
        break;
      }

      const calls = parseToolCalls(reply.content, 8);
      const cleanProse = stripToolBlocks(reply.content);
      if (cleanProse) {
        combinedContent = combinedContent
          ? `${combinedContent}\n\n${cleanProse}`.trim()
          : cleanProse;
      }

      if (calls.length === 0) {
        patchAssistant({
          content: combinedContent,
          toolCalls: collectedTools.length ? [...collectedTools] : undefined,
          containerId: attachedContainerId,
          tokensEstimate: estimateTokens(combinedContent),
        });
        break;
      }

      const toolResultsText: string[] = [];
      for (const call of calls) {
        const recId = uid('tc');
        const rec = {
          id: recId,
          tool: call.tool,
          args: call.args,
          status: 'running' as 'running' | 'done' | 'error',
          repaired: call.repaired,
          startedAt: Date.now(),
          result: undefined as string | undefined,
          finishedAt: undefined as number | undefined,
        };
        collectedTools.push(rec);
        patchAssistant({
          content: combinedContent,
          toolCalls: [...collectedTools],
          containerId: attachedContainerId,
        });

        try {
          let resultStr = '';
          const ds = useDesktopStore.getState();

          if (call.tool === 'container') {
            await ds.init();
            const action = String(call.args.action || 'open');
            let targetMachine =
              ds.machines.find((m) => m.convId === threadId) ||
              ds.machines.find((m) => m.id === ds.activeMachineId);
            if (!targetMachine) {
              targetMachine = ds.createMachine(
                `${thread?.title?.slice(0, 18) || 'LapseXP'} Machine`,
                threadId
              );
            }
            attachedContainerId = targetMachine.id;

            if (action === 'open') {
              resultStr = `Opened XP container "${targetMachine.name}" inline in chat.`;
            } else if (action === 'app') {
              const appId = String(call.args.app || 'terminal') as DesktopAppId;
              ds.openApp(appId, call.args.path ? { path: String(call.args.path) } : undefined);
              resultStr = `Launched ${appId} inside XP container.`;
            } else if (action === 'serve') {
              const dir = String(call.args.dir || '/srv/site');
              const port = Number(call.args.port || 8080);
              ds.startServer(dir, port);
              ds.openApp('browser', { url: `http://localhost:${port}` });
              resultStr = `Serving ${dir} on http://localhost:${port}`;
            } else if (action === 'write') {
              const p = String(call.args.path || '/home/user/output.txt');
              const data = String(call.args.content ?? '');
              await desktopVfs.write(p, data);
              resultStr = `Wrote ${data.length} bytes to ${p}`;
            } else if (action === 'read') {
              const p = String(call.args.path || '/home/user/notes.md');
              resultStr = desktopVfs.isFile(p)
                ? desktopVfs.readText(p).slice(0, 4000)
                : `File not found: ${p}`;
            } else if (action === 'list') {
              const p = String(call.args.path || '/home/user');
              resultStr = desktopVfs
                .list(p)
                .map((e) => `${e.type === 'dir' ? 'd' : '-'} ${e.name}`)
                .join('\n');
            } else if (action === 'exec') {
              const cmd = String(call.args.cmd || 'ls -la');
              const sh = await runShellCommand(cmd, {
                vfs: desktopVfs,
                cwd: ds.shellCwd,
                setCwd: ds.setShellCwd,
                env: ds.shellEnv,
                setEnv: ds.setShellEnv,
                history: [...ds.shellHistory, cmd],
                clearScreen: ds.clearShell,
                servers: ds.servers,
                startServer: ds.startServer,
                stopServer: ds.stopServer,
                openApp: (id, payload) => ds.openApp(id as DesktopAppId, payload),
                cloudinaryConfig: ds.cloudinaryConfig,
                onCloudinaryUploaded: (a) => ds.addCloudinaryAsset(a),
              });
              resultStr = sh.output || sh.error || '(ok)';
            } else {
              resultStr = `Unknown container action: ${action}`;
            }
          } else if (call.tool === 'web_fetch') {
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
              resultStr = 'Offline: data or Wi-Fi is required to fetch webpages online.';
            } else {
              const url = String(call.args.url || '');
              const res = await fetch(`/api/proxy?url=${encodeURIComponent(url)}`);
              const json = (await res.json().catch(() => null)) as { ok?: boolean; title?: string; error?: string; html?: string } | null;
              resultStr = json?.ok
                ? `Fetched "${json.title}" (${(json.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 1800)})`
                : `Fetch failed: ${json?.error || `HTTP ${res.status}`}`;
            }
          } else if (call.tool === 'cloudinary_sync') {
            if (typeof navigator !== 'undefined' && !navigator.onLine) {
              resultStr = 'Offline: data or Wi-Fi is required to sync files to Cloudinary.';
            } else {
              const p = String(call.args.path || '');
              if (!desktopVfs.isFile(p)) throw new Error(`File not found: ${p}`);
              const bytes = desktopVfs.readBytes(p);
              const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
              const asset = await uploadBlobToCloudinary(
                blob,
                p.split('/').pop() || 'file',
                ds.cloudinaryConfig,
                p
              );
              ds.addCloudinaryAsset(asset);
              resultStr = `Synced to Cloudinary: ${asset.secureUrl}`;
            }
          } else if (call.tool === 'ask_user') {
            resultStr = `Prompted user: ${String(call.args.question || '')}`;
          } else {
            const custom = get().settings.customTools.find(
              (ct) => ct.enabled && ct.name === call.tool
            );
            if (!custom) throw new Error(`Unknown tool "${call.tool}"`);
            const cmd = custom.commandTemplate.replace(/\{\{(\w+)\}\}/g, (_, k) =>
              String(call.args[k] ?? '')
            );
            const sh = await runShellCommand(cmd, {
              vfs: desktopVfs,
              cwd: ds.shellCwd,
              setCwd: ds.setShellCwd,
              env: ds.shellEnv,
              setEnv: ds.setShellEnv,
              history: [...ds.shellHistory, cmd],
              clearScreen: ds.clearShell,
              servers: ds.servers,
              startServer: ds.startServer,
              stopServer: ds.stopServer,
              openApp: (id, payload) => ds.openApp(id as DesktopAppId, payload),
              cloudinaryConfig: ds.cloudinaryConfig,
              onCloudinaryUploaded: (a) => ds.addCloudinaryAsset(a),
            });
            resultStr = sh.output || sh.error || '(ok)';
          }

          rec.status = 'done';
          rec.result = resultStr;
          rec.finishedAt = Date.now();
          toolResultsText.push(`[${call.tool} ok]: ${resultStr}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          rec.status = 'error';
          rec.result = msg;
          rec.finishedAt = Date.now();
          toolResultsText.push(`[${call.tool} error]: ${msg}`);
        }

        patchAssistant({
          content: combinedContent,
          toolCalls: [...collectedTools],
          containerId: attachedContainerId,
        });
      }

      runningPrompt = `Tool execution results:\n${toolResultsText.join('\n')}\n\nContinue autonomously until the user request is complete. Summarize results cleanly when done.`;
    }

    if (activeAbortController === controller) {
      activeAbortController = null;
    }

    set({ isGenerating: false });
    patchAssistant({
      content: combinedContent,
      toolCalls: collectedTools.length ? [...collectedTools] : undefined,
      containerId: attachedContainerId,
      errorState: lastErrorState,
      tokensEstimate: estimateTokens(combinedContent),
    });
    get().persist();
  },

  editMessage: (threadId, messageId, content) => {
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              updatedAt: Date.now(),
              messages: t.messages.map((m) =>
                m.id === messageId
                  ? { ...m, content, tokensEstimate: estimateTokens(content) }
                  : m
              ),
            }
          : t
      ),
    }));
    get().persist();
    get().pushToast('Message updated', undefined, 'success');
  },

  deleteMessage: (threadId, messageId) => {
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              updatedAt: Date.now(),
              messages: t.messages.filter((m) => m.id !== messageId),
            }
          : t
      ),
    }));
    get().persist();
  },

  regenerateMessage: async (threadId, messageId) => {
    const thread = get().threads.find((t) => t.id === threadId);
    if (!thread) return;
    const idx = thread.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;

    const priorUser = [...thread.messages.slice(0, idx)]
      .reverse()
      .find((m) => m.role === 'user');
    if (!priorUser) return;

    const model =
      get().models.find((m) => m.id === get().activeModelId) ?? get().models[0];
    const project =
      get().projects.find((p) => p.id === (thread.projectId ?? get().activeProjectId)) ??
      null;

    set((s) => ({
      isGenerating: true,
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              messages: t.messages.map((m) =>
                m.id === messageId ? { ...m, content: '', modelId: model.id } : m
              ),
            }
          : t
      ),
    }));

    const reply = await generateLocalReply({
      userPrompt: priorUser.content,
      history: thread.messages.slice(0, idx),
      model,
      activeProject: project,
      settings: get().settings,
      onChunk: (partial) => {
        set((s) => ({
          threads: s.threads.map((t) =>
            t.id === threadId
              ? {
                  ...t,
                  messages: t.messages.map((m) =>
                    m.id === messageId ? { ...m, content: stripToolBlocks(partial) } : m
                  ),
                }
              : t
          ),
        }));
      },
    });

    set((s) => ({
      isGenerating: false,
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              updatedAt: Date.now(),
              messages: t.messages.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      content: stripToolBlocks(reply.content),
                      errorState: reply.errorState,
                      tokensEstimate: estimateTokens(reply.content),
                    }
                  : m
              ),
            }
          : t
      ),
    }));
    get().persist();
  },

  branchFromMessage: (threadId, messageId) => {
    const source = get().threads.find((t) => t.id === threadId);
    if (!source) return;
    const idx = source.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;

    const newId = uid('thread');
    const branched: ChatThread = {
      id: newId,
      title: `${source.title} (Branch)`,
      projectId: source.projectId,
      modelId: source.modelId,
      messages: source.messages.slice(0, idx + 1).map((m) => ({ ...m })),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      parentThreadId: source.id,
    };

    set((s) => ({
      threads: [branched, ...s.threads],
      activeThreadId: newId,
    }));
    get().persist();
    get().pushToast('Conversation branched', 'Created a new independent thread.', 'success');
  },

  togglePinMessage: (threadId, messageId) => {
    const thread = get().threads.find((t) => t.id === threadId);
    const msg = thread?.messages.find((m) => m.id === messageId);
    if (!msg) return;
    const nextPinned = !msg.pinned;
    set((s) => ({
      threads: s.threads.map((t) =>
        t.id === threadId
          ? {
              ...t,
              messages: t.messages.map((m) =>
                m.id === messageId ? { ...m, pinned: nextPinned } : m
              ),
            }
          : t
      ),
    }));
    get().persist();
    get().pushToast(
      nextPinned ? 'Message pinned' : 'Message unpinned',
      nextPinned ? 'Marked as pinned inside this chat.' : 'Removed pin from this message.',
      'info'
    );
  },

  votePoll: (threadId, messageId, blockId, optionId) => {
    set((s) => ({
      threads: s.threads.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          messages: t.messages.map((m) => {
            if (m.id !== messageId) return m;
            return {
              ...m,
              generativeBlocks: m.generativeBlocks?.map((gb) => {
                if (gb.id !== blockId || !gb.options) return gb;
                const prev = gb.selectedOptionId;
                return {
                  ...gb,
                  selectedOptionId: optionId,
                  options: gb.options.map((opt) => {
                    let votes = opt.votes;
                    if (opt.id === prev) votes = Math.max(0, votes - 1);
                    if (opt.id === optionId && prev !== optionId) votes += 1;
                    return { ...opt, votes };
                  }),
                };
              }),
            };
          }),
        };
      }),
    }));
    get().persist();
  },

  submitInlineForm: (threadId, messageId, blockId, values) => {
    set((s) => ({
      threads: s.threads.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          messages: t.messages.map((m) => {
            if (m.id !== messageId) return m;
            return {
              ...m,
              generativeBlocks: m.generativeBlocks?.map((gb) =>
                gb.id === blockId ? { ...gb, submittedValues: values } : gb
              ),
            };
          }),
        };
      }),
    }));
    get().persist();
    get().pushToast(
      'Inline parameters applied',
      Object.entries(values)
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · '),
      'success'
    );
  },

  createProject: (name, framework, description) => {
    const id = uid('proj');
    const starterFile: ProjectFile =
      framework === 'Python'
        ? {
            id: uid('file'),
            path: 'main.py',
            language: 'python',
            content: `# ${name}\nprint("Running locally in LapseAI")\n`,
            updatedAt: Date.now(),
          }
        : framework === 'Node'
        ? {
            id: uid('file'),
            path: 'index.mjs',
            language: 'javascript',
            content: `// ${name}\nconsole.log("Local Node script ready");\n`,
            updatedAt: Date.now(),
          }
        : {
            id: uid('file'),
            path: 'index.html',
            language: 'html',
            content: `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="UTF-8" /><title>${name}</title></head>\n<body style="font-family:system-ui;background:#0d0f14;color:#f1f5f9;padding:24px">\n  <h1>${name}</h1>\n  <p>${description || 'Local sandbox project ready.'}</p>\n</body>\n</html>`,
            updatedAt: Date.now(),
          };

    const project: WorkspaceProject = {
      id,
      name: name.trim() || 'Untitled Project',
      framework,
      description: description.trim(),
      files: [starterFile],
      createdAt: Date.now(),
    };
    set((s) => ({
      projects: [project, ...s.projects],
      activeProjectId: id,
      activeFileId: starterFile.id,
    }));
    get().persist();
    get().pushToast(`Created project ${project.name}`, framework, 'success');
  },

  selectProject: (projectId) => {
    const project = get().projects.find((p) => p.id === projectId);
    if (!project) return;
    set({
      activeProjectId: projectId,
      activeFileId: project.files[0]?.id ?? null,
    });
    get().persist();
  },

  selectFile: (fileId) => set({ activeFileId: fileId }),

  updateFileContent: (fileId, content) => {
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === s.activeProjectId
          ? {
              ...p,
              files: p.files.map((f) =>
                f.id === fileId ? { ...f, content, updatedAt: Date.now() } : f
              ),
            }
          : p
      ),
    }));
    get().persist();
  },

  createFile: (path, language) => {
    const clean = path.trim();
    if (!clean) return;
    const file: ProjectFile = {
      id: uid('file'),
      path: clean,
      language,
      content: `// ${clean}\n`,
      updatedAt: Date.now(),
    };
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === s.activeProjectId ? { ...p, files: [...p.files, file] } : p
      ),
      activeFileId: file.id,
    }));
    get().persist();
    get().pushToast(`Created ${clean}`, undefined, 'success');
  },

  deleteFile: (fileId) => {
    set((s) => ({
      projects: s.projects.map((p) => {
        if (p.id !== s.activeProjectId) return p;
        const remaining = p.files.filter((f) => f.id !== fileId);
        return { ...p, files: remaining };
      }),
      activeFileId:
        s.activeFileId === fileId
          ? s.projects
              .find((p) => p.id === s.activeProjectId)
              ?.files.find((f) => f.id !== fileId)?.id ?? null
          : s.activeFileId,
    }));
    get().persist();
  },

  clearTerminal: () => set({ terminalLogs: [] }),

  pushPreviewLog: (level, message) =>
    set((s) => ({
      previewLogs: [
        ...s.previewLogs.slice(-49),
        { id: uid('plog'), level, message, timestamp: Date.now() },
      ],
    })),

  clearPreviewLogs: () => set({ previewLogs: [] }),

  generateOfflineImage: async ({
    prompt,
    negativePrompt,
    modelId,
    width,
    height,
    steps,
    cfg,
  }) => {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 3000);
      const res = await fetch('http://127.0.0.1:7860/sdapi/v1/txt2img', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt,
          negative_prompt: negativePrompt,
          width,
          height,
          steps,
          cfg_scale: cfg,
        }),
      });
      window.clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as { images?: string[] };
      const b64 = data.images?.[0];
      if (!b64) throw new Error('No image returned');
      const asset: GeneratedAsset = {
        id: uid('asset'),
        prompt,
        negativePrompt,
        modelId,
        width,
        height,
        steps,
        cfg,
        seed: Math.floor(Math.random() * 9_999_999),
        imageUrl: `data:image/png;base64,${b64}`,
        createdAt: Date.now(),
      };
      set((s) => ({ generatedAssets: [asset, ...s.generatedAssets] }));
      get().persist();
      get().pushToast('Image generated locally', `${width}×${height} · ${steps} steps`, 'success');
    } catch {
      get().pushToast(
        'No local image server detected',
        'Start Stable Diffusion WebUI (--api) on http://127.0.0.1:7860 to generate images offline.',
        'warning'
      );
    }
  },

  deleteGeneratedAsset: (id) => {
    set((s) => ({ generatedAssets: s.generatedAssets.filter((a) => a.id !== id) }));
    get().persist();
  },

  addTranscript: (text, durationSec, modelId) => {
    const clean = text.trim();
    if (!clean) return;
    const item: TranscriptItem = {
      id: uid('tr'),
      text: clean,
      durationSec,
      modelId,
      createdAt: Date.now(),
    };
    set((s) => ({ transcripts: [item, ...s.transcripts] }));
    get().persist();
    get().pushToast('Transcription saved', `${durationSec.toFixed(1)}s audio`, 'success');
  },

  deleteTranscript: (id) => {
    set((s) => ({ transcripts: s.transcripts.filter((t) => t.id !== id) }));
    get().persist();
  },

  updateSettings: (partial) => {
    set((s) => ({ settings: { ...s.settings, ...partial } }));
    get().persist();
  },

  exportVault: async (passphrase) => {
    const s = get();
    const { appPinHash: _omitted, ...safeSettings } = s.settings;
    const data = {
      threads: s.threads,
      projects: s.projects,
      settings: safeSettings,
      modelConfigs: s.modelConfigs,
      installedModelIds: s.installedModelIds,
      downloadedVoiceModelIds: s.downloadedVoiceModelIds,
    };

    if (passphrase && passphrase.trim().length > 0) {
      const { salt, ciphertext } = await encryptVaultJson(
        JSON.stringify(data),
        passphrase.trim()
      );
      return {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        encrypted: true,
        salt,
        ciphertext,
      };
    }

    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      encrypted: false,
      data,
    };
  },

  importVault: async (rawJson, passphrase) => {
    try {
      const parsed = JSON.parse(rawJson) as VaultExportPayload;
      let data = parsed.data;
      if (parsed.encrypted) {
        if (!passphrase?.trim()) {
          return { ok: false, message: 'Passphrase required to decrypt this backup.' };
        }
        if (!parsed.salt || !parsed.ciphertext) {
          return { ok: false, message: 'Encrypted backup file is missing salt or payload.' };
        }
        const plaintext = await decryptVaultJson(parsed.salt, parsed.ciphertext, passphrase.trim());
        data = JSON.parse(plaintext);
      }
      if (!data || !Array.isArray(data.threads)) {
        return { ok: false, message: 'Invalid LapseAI backup schema.' };
      }

      const installed = data.installedModelIds?.length
        ? data.installedModelIds
        : get().installedModelIds;
      const configs = { ...defaultConfigs, ...(data.modelConfigs ?? {}) };
      const normalizedThreads = ensureWelcomeThread(data.threads);
      set((s) => ({
        threads: normalizedThreads,
        activeThreadId: normalizedThreads[0]?.id ?? null,
        projects: data!.projects?.length ? data!.projects : s.projects,
        settings: { ...s.settings, ...(data!.settings ?? {}) },
        installedModelIds: installed,
        downloadedVoiceModelIds: data!.downloadedVoiceModelIds ?? s.downloadedVoiceModelIds,
        modelConfigs: configs,
        models: buildModelsWithState(installed, configs),
      }));
      get().persist();
      return { ok: true, message: `Imported ${data.threads.length} chat(s).` };
    } catch {
      return { ok: false, message: 'Failed to parse or decrypt backup. Check passphrase and file.' };
    }
  },

  resetWorkspace: async () => {
    await idbClearAll();
    set({
      threads: INITIAL_THREADS,
      activeThreadId: INITIAL_THREADS[0].id,
      activeModelId: 'qwen2.5-7b-instruct',
      projects: INITIAL_PROJECTS,
      activeProjectId: INITIAL_PROJECTS[0].id,
      activeFileId: INITIAL_PROJECTS[0].files[0].id,
      settings: INITIAL_SETTINGS,
      installedModelIds: defaultInstalledIds,
      downloadedVoiceModelIds: [],
      modelConfigs: defaultConfigs,
      models: buildModelsWithState(defaultInstalledIds, defaultConfigs),
      generatedAssets: INITIAL_GENERATED_ASSETS,
      transcripts: INITIAL_TRANSCRIPTS,
      terminalLogs: INITIAL_TERMINAL_LOG,
      appLocked: false,
      unlockedThreadIds: [],
    });
    get().pushToast('Workspace reset', 'Restored clean local defaults.', 'info');
  },
}));
