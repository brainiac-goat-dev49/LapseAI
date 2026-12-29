import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Lock,
  Mic,
  MicOff,
  Monitor,
  PanelLeft,
  Paperclip,
  Send,
  Square,
  X,
} from 'lucide-react';
import { useDesktopStore } from '../../store/useDesktopStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { MessageAttachment, OutputLengthSetting } from '../../types/workspace';
import { groupTurns, xpDesktopIcon } from '../../utils/lapseLogic';
import { startSpeechCapture, type SpeechSession } from '../../utils/voice';
import { LockScreen } from '../layout/LockScreen';
import { Button, CustomSelect, Tooltip } from '../ui/Primitives';
import { PWAInstallButton } from '../ui/PWAInstallButton';
import { MessageCard } from './MessageCard';

const STARTER_PROMPTS = [
  {
    title: 'Draw an Offline Chart',
    prompt: 'Draw an interactive bar chart comparing Q4_K_M RAM usage for 1.5B, 3B, 7B, and 14B local models.',
  },
  {
    title: 'Build in Container Browser',
    prompt: 'Create a clean offline HTML focus timer and save it to /srv/site/timer.html inside my XP Container.',
  },
  {
    title: 'Compare Local Runtimes',
    prompt: 'Compare Ollama, llama.cpp, and LocalAI in a table with memory tradeoffs and offline setup steps.',
  },
];

export const ChatView: React.FC = () => {
  const {
    threads,
    activeThreadId,
    models,
    activeModelId,
    setActiveModel,
    sendMessage,
    stopGeneration,
    isGenerating,
    sidebarOpen,
    setSidebarOpen,
    setActivePage,
    unlockedThreadIds,
    unlockThread,
    settings,
    updateSettings,
    pushToast,
  } = useWorkspaceStore();
  const machines = useDesktopStore((s) => s.machines);
  const selectMachine = useDesktopStore((s) => s.selectMachine);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [listening, setListening] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const speechRef = useRef<SpeechSession | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const thread = threads.find((t) => t.id === activeThreadId) ?? null;
  const activeModel = models.find((m) => m.id === activeModelId) ?? models[0];
  const installedModels = useMemo(
    () => models.filter((m) => m.installed),
    [models]
  );

  const modelOptions = installedModels.map((m) => ({
    value: m.id,
    label: m.name,
    description: `${m.config.quantization} · ${m.sizeGB} GB${m.supportsVision ? ' · Vision' : ''}`,
  }));

  const prevThreadRef = useRef<string | null>(null);
  const prevCountRef = useRef<number>(0);

  useEffect(() => {
    const count = thread?.messages.length ?? 0;
    const isSameThread = prevThreadRef.current === activeThreadId;
    if (isSameThread && count > prevCountRef.current) {
      bottomRef.current?.scrollIntoView({
        behavior: settings.animationsEnabled ? 'smooth' : 'auto',
      });
    }
    prevThreadRef.current = activeThreadId;
    prevCountRef.current = count;
  }, [activeThreadId, thread?.messages.length, settings.animationsEnabled]);

  useEffect(() => {
    return () => {
      speechRef.current?.stop();
    };
  }, []);

  const canAttachImages = activeModel.supportsVision;
  const canAttachAudio = activeModel.supportsAudio || true; // STT available via whisper adapter

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    const mapped: MessageAttachment[] = [];
    for (const file of files) {
      const isImg = file.type.startsWith('image/');
      const isAud = file.type.startsWith('audio/');
      if (isImg && !canAttachImages) {
        pushToast(
          'Vision model required',
          `Switch to a Vision model (like Qwen 2.5 VL 7B) to attach images.`,
          'warning'
        );
        continue;
      }
      const kind: MessageAttachment['kind'] = isImg ? 'image' : isAud ? 'audio' : 'file';
      mapped.push({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        kind,
        sizeBytes: file.size,
        mimeType: file.type || 'application/octet-stream',
        previewUrl: isImg ? URL.createObjectURL(file) : undefined,
      });
    }
    setAttachments((prev) => [...prev, ...mapped]);
    e.target.value = '';
  };

  const handleSend = () => {
    if ((!input.trim() && attachments.length === 0) || isGenerating) return;
    const text = input;
    const atts = attachments;
    setInput('');
    setAttachments([]);
    void sendMessage(text, atts.length > 0 ? atts : undefined);
  };

  const toggleVoice = () => {
    if (listening) {
      speechRef.current?.stop();
      setListening(false);
      return;
    }
    const session = startSpeechCapture({
      onTranscript: (text) => setInput(text),
      onError: (msg) => {
        pushToast('Voice capture notice', msg, 'warning');
        setListening(false);
      },
      onEnd: () => setListening(false),
    });
    if (!session) {
      pushToast(
        'Voice input unavailable',
        'Your browser does not expose SpeechRecognition. Type your prompt or use a browser with offline speech input.',
        'warning'
      );
      return;
    }
    speechRef.current = session;
    setListening(true);
  };

  const threadIsLocked =
    Boolean(thread?.locked) && !unlockedThreadIds.includes(thread?.id ?? '');

  return (
    <div className="flex-1 flex min-w-0 min-h-0 h-full overflow-hidden">
      {/* Main Chat Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
        {/* Top Bar (Fixed 3-zone header) */}
        <header className="sticky top-0 z-20 h-[calc(3.5rem+env(safe-area-inset-top))] px-3 sm:px-4 border-b border-line bg-surface/95 backdrop-blur-md flex items-center justify-between gap-2 sm:gap-4 shrink-0 pt-[env(safe-area-inset-top)]">
          <div className="flex items-center gap-2.5 min-w-0">
            {!sidebarOpen && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Open sidebar"
                onClick={() => setSidebarOpen(true)}
                className="h-8 w-8 shrink-0"
              >
                <PanelLeft className="w-4 h-4" />
              </Button>
            )}
            <div className="min-w-0 hidden sm:block">
              <h1 className="text-sm font-semibold text-ink truncate">
                {thread ? thread.title : 'LapseAI Workspace'}
              </h1>
            </div>
            {thread?.locked && (
              <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-label="PIN locked" />
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <CustomSelect
              value={activeModelId}
              options={modelOptions}
              onChange={setActiveModel}
              ariaLabel="Switch active local model"
              align="right"
              className="w-44 sm:w-56"
            />
            {(() => {
              const ownedMachine = thread ? machines.find((m) => m.convId === thread.id) : null;
              if (ownedMachine) {
                return (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      selectMachine(ownedMachine.id);
                      setActivePage('desktop');
                    }}
                    aria-label={`Open ${ownedMachine.name}`}
                    title={`Open chat machine: ${ownedMachine.name}`}
                  >
                    <img src={xpDesktopIcon('computer', 16)} alt="" width={16} height={16} className="w-4 h-4 shrink-0" />
                    <span className="hidden md:inline truncate max-w-[110px]">{ownedMachine.name}</span>
                  </Button>
                );
              }
              return (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setActivePage('desktop')}
                  aria-label="Open XP Container Desktop"
                  title="Open XP Container OS (Browser, Monaco Editor & Terminal)"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Container</span>
                </Button>
              );
            })()}
          </div>
        </header>

        {/* Thread Content or Thread Lock Screen */}
        {threadIsLocked && thread ? (
          <LockScreen
            inline
            title="Locked Conversation"
            subtitle="Enter your local thread PIN to decrypt and view these messages (demo default: 1234)."
            expectedPinHash={thread.pinHash || settings.appPinHash || 'h_1234'}
            biometricEnabled={settings.biometricPromptEnabled}
            onUnlock={() => unlockThread(thread.id)}
          />
        ) : (
          <>
            {/* Message Stream (Only this middle section scrolls) */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-6">
              <div className="max-w-3xl mx-auto space-y-6">
                {!thread || thread.messages.length === 0 ? (
                  <div className="py-12 sm:py-20 text-center space-y-6">
                    <div className="space-y-2 max-w-lg mx-auto">
                      <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink text-balance">
                        Private local inference, ready on device
                      </h2>
                      <p className="text-sm text-ink-muted leading-relaxed">
                        Active engine: {activeModel.name} · {activeModel.config.quantization} ·{' '}
                        Rolling context ≥ {Math.max(20, activeModel.config.rollingMessages)} messages.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left pt-2">
                      {STARTER_PROMPTS.map((item) => (
                        <button
                          key={item.title}
                          type="button"
                          onClick={() => void sendMessage(item.prompt)}
                          className="p-4 rounded-xl border border-line bg-surface hover:border-line-strong hover:bg-elevated/60 transition-colors text-left cursor-pointer"
                        >
                          <p className="text-sm font-medium text-ink">{item.title}</p>
                          <p className="text-xs text-ink-muted mt-1 leading-relaxed">
                            {item.prompt}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  groupTurns(thread.messages).map((turn) =>
                    turn.messages.map((msg) => {
                      const msgModel = models.find((m) => m.id === msg.modelId);
                      return (
                        <MessageCard
                          key={msg.id}
                          threadId={thread.id}
                          message={msg}
                          modelName={msgModel?.name ?? activeModel.name}
                        />
                      );
                    })
                  )
                )}
                <div ref={bottomRef} />
              </div>
            </div>

            {/* Fixed Bottom Composer */}
            <div className="sticky bottom-0 z-20 px-3 sm:px-6 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 bg-canvas/95 backdrop-blur-md border-t border-line/60">
              <div className="max-w-3xl mx-auto">
                {/* Pending attachments */}
                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {attachments.map((att) => (
                      <span
                        key={att.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-line bg-surface text-xs text-ink-secondary"
                      >
                        {att.kind === 'image' ? (
                          <ImageIcon className="w-3.5 h-3.5 text-accent" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-accent" />
                        )}
                        <span className="truncate max-w-[140px]">{att.name}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${att.name}`}
                          onClick={() =>
                            setAttachments((prev) => prev.filter((a) => a.id !== att.id))
                          }
                          className="text-ink-muted hover:text-ink cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="rounded-2xl border border-line-strong bg-surface shadow-sm focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/15 transition-all p-2.5">
                  <textarea
                    rows={2}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    placeholder={`Message ${activeModel.name} locally… (Enter or Ctrl+Enter)`}
                    aria-label="Chat message composer"
                    className="w-full px-1.5 py-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none resize-none leading-relaxed max-h-40"
                  />

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-line/60 mt-1">
                    <div className="flex items-center gap-1.5">
                      {/* Dynamic Multimodal Attachment Ring */}
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept={
                          canAttachImages
                            ? 'image/*,audio/*,.txt,.md,.json,.csv,.js,.ts,.py'
                            : 'audio/*,.txt,.md,.json,.csv,.js,.ts,.py'
                        }
                        onChange={handleFilePick}
                        className="hidden"
                      />
                      <Tooltip
                        content={
                          canAttachImages
                            ? 'Attach images, audio, or files (Vision active)'
                            : 'Text/Audio files only — switch to a Vision model for images'
                        }
                      >
                        <button
                          type="button"
                          aria-label={
                            canAttachImages
                              ? 'Attach multimodal file or image'
                              : 'Attach text or audio file'
                          }
                          onClick={() => fileInputRef.current?.click()}
                          className={`relative h-8 w-8 rounded-full flex items-center justify-center transition-all cursor-pointer border ${
                            canAttachImages
                              ? 'border-accent/70 text-accent bg-accent-soft/60 ring-2 ring-accent/20'
                              : 'border-line text-ink-muted hover:text-ink hover:bg-elevated'
                          }`}
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                        </button>
                      </Tooltip>

                      {canAttachAudio && (
                        <Tooltip content={listening ? 'Stop dictation' : 'Local voice input (STT)'}>
                          <button
                            type="button"
                            aria-label={listening ? 'Stop voice recording' : 'Start voice input'}
                            onClick={toggleVoice}
                            className={`h-8 w-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                              listening
                                ? 'bg-rose-500/20 text-rose-500 border border-rose-500/40'
                                : 'text-ink-muted hover:text-ink hover:bg-elevated'
                            }`}
                          >
                            {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                          </button>
                        </Tooltip>
                      )}

                      <span className="hidden sm:inline text-[11px] text-ink-muted pl-1.5 font-mono">
                        {canAttachImages ? 'Vision + Text' : 'Text only'} · ctx{' '}
                        {Math.round(activeModel.config.contextLength / 1024)}k
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <CustomSelect
                        value={settings.outputLength}
                        ariaLabel="Output length"
                        align="right"
                        className="w-28 hidden sm:block"
                        options={[
                          { value: 'short', label: 'Short' },
                          { value: 'normal', label: 'Normal' },
                          { value: 'detailed', label: 'Detailed' },
                          { value: 'custom', label: 'Custom' },
                        ]}
                        onChange={(v) => updateSettings({ outputLength: v as OutputLengthSetting })}
                      />
                      {isGenerating ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={stopGeneration}
                          aria-label="Stop generation"
                          className="border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          <span>Stop</span>
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={!input.trim() && attachments.length === 0}
                          onClick={handleSend}
                          aria-label="Send message"
                        >
                          <span>Send</span>
                          <Send className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
