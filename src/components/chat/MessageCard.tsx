import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  GitBranch,
  Image as ImageIcon,
  Mic,
  Pencil,
  Pin,
  RotateCcw,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChatMessage, ToolCallRecord } from '../../types/workspace';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { FDROID_TERMUX_URL, launchOrCopyTermux, TERMUX_OLLAMA_CMD } from '../../utils/termux';
import { speakWithVoiceModel, stopSpeaking } from '../../utils/voice';
import { formatBytes, formatRelativeTime } from '../../utils/workspaceLogic';
import { InlineContainerCard } from '../desktop/InlineContainerCard';
import { Button, TextArea, Tooltip } from '../ui/Primitives';
import { GenerativeWidget } from './GenerativeWidget';
import { MarkdownRenderer } from './MarkdownRenderer';

const ToolCallChip: React.FC<{ tc: ToolCallRecord }> = ({ tc }) => {
  const [open, setOpen] = useState(false);
  const statusColor =
    tc.status === 'done'
      ? 'text-emerald-500'
      : tc.status === 'error'
      ? 'text-rose-500'
      : 'text-amber-500';
  const durationMs = tc.finishedAt !== undefined ? Math.max(0, tc.finishedAt - tc.startedAt) : undefined;
  return (
    <div className="rounded-xl border border-line bg-canvas/80 overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-elevated/60 transition-colors cursor-pointer text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? <ChevronDown className="w-3.5 h-3.5 text-ink-muted shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-ink-muted shrink-0" />}
          <Terminal className="w-3.5 h-3.5 text-accent shrink-0" />
          <span className="font-mono font-medium text-ink truncate">{tc.tool}</span>
          <span className={`font-mono text-[10.5px] uppercase ${statusColor}`}>{tc.status}</span>
        </div>
        {durationMs !== undefined && (
          <span className="font-mono text-[10.5px] text-ink-muted tabular-nums shrink-0">
            {durationMs} ms
          </span>
        )}
      </button>
      {open && (
        <div className="px-3 pb-2.5 pt-1 border-t border-line/70 space-y-2 font-mono text-[11px]">
          <div>
            <div className="text-ink-muted mb-0.5">Arguments</div>
            <pre className="p-2 rounded bg-surface border border-line overflow-x-auto whitespace-pre-wrap break-all">
              {JSON.stringify(tc.args, null, 2)}
            </pre>
          </div>
          {tc.result && (
            <div>
              <div className="text-ink-muted mb-0.5">Output</div>
              <pre className="p-2 rounded bg-surface border border-line overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                {tc.result}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface MessageCardProps {
  threadId: string;
  message: ChatMessage;
  modelName?: string;
}

export const MessageCard: React.FC<MessageCardProps> = ({
  threadId,
  message,
  modelName,
}) => {
  const {
    editMessage,
    deleteMessage,
    regenerateMessage,
    branchFromMessage,
    togglePinMessage,
    downloadedVoiceModelIds,
    pushToast,
    settings,
  } = useWorkspaceStore();

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const setActivePage = useWorkspaceStore((s) => s.setActivePage);

  const isUser = message.role === 'user';
  const densityPadding =
    settings.bubbleDensity === 'compact'
      ? 'px-3.5 py-2.5'
      : settings.bubbleDensity === 'spacious'
      ? 'px-5 py-4.5'
      : 'px-4 py-3.5';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      pushToast('Clipboard unavailable', undefined, 'error');
    }
  };

  const handleSpeak = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    const res = speakWithVoiceModel(message.content, {
      activeVoiceModelId: settings.activeVoiceModelId,
      downloadedVoiceModelIds,
      rate: settings.ttsRate,
      voiceURI: settings.selectedVoiceURI,
      onEnd: () => setSpeaking(false),
    });
    if (res.ok) {
      setSpeaking(true);
    } else if (res.reason === 'no-voice-model') {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;
      pushToast(
        'Voice model required',
        online
          ? 'Download a small voice model (e.g. Piper Ryan · 60 MB) in Model Hub → Text-to-Speech to give your AI a voice.'
          : 'You are offline. Connect to data/Wi-Fi to download a small voice model (e.g. Piper Ryan · 60 MB) first.',
        'warning'
      );
    } else {
      pushToast('Speech unavailable', res.message, 'warning');
    }
  };

  const saveEdit = () => {
    if (draft.trim()) {
      editMessage(threadId, message.id, draft.trim());
    }
    setEditing(false);
  };

  return (
    <motion.article
      initial={settings.animationsEnabled ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className={`group flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
    >
      {/* Quiet unboxed metadata row */}
      <div
        className={`flex items-center gap-2 text-[11.5px] text-ink-muted mb-1.5 px-1 ${
          isUser ? 'justify-end' : 'justify-start'
        }`}
      >
        <span className="font-medium text-ink-secondary">
          {isUser ? settings.userName : modelName ?? 'Local Model'}
        </span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{formatRelativeTime(message.createdAt)}</span>
        {message.tokensEstimate ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{message.tokensEstimate} tok</span>
          </>
        ) : null}
        {message.pinned && (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-accent font-medium">
              <Pin className="w-3 h-3" />
              Pinned
            </span>
          </>
        )}
      </div>

      {/* Card Body */}
      <div
        className={`rounded-2xl border max-w-full ${
          isUser
            ? 'w-fit sm:max-w-[78%] bg-elevated border-line-strong text-ink'
            : 'w-full bg-surface border-line text-ink'
        } ${densityPadding}`}
      >
        {/* Attachments */}
        {message.attachments && message.attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2.5">
            {message.attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-line bg-canvas text-xs text-ink-secondary"
              >
                {att.kind === 'image' && att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded object-cover"
                  />
                ) : att.kind === 'image' ? (
                  <ImageIcon className="w-3.5 h-3.5 text-accent" />
                ) : att.kind === 'audio' ? (
                  <Mic className="w-3.5 h-3.5 text-accent" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-accent" />
                )}
                <span className="truncate max-w-[160px]">{att.name}</span>
                <span className="text-ink-muted font-mono tabular-nums">
                  {formatBytes(att.sizeBytes)}
                </span>
              </div>
            ))}
          </div>
        )}

        {editing ? (
          <div className="space-y-2 min-w-[260px]">
            <TextArea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={Math.max(3, Math.min(10, draft.split('\n').length + 1))}
              aria-label="Edit message content"
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft(message.content);
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={saveEdit}>
                Save
              </Button>
            </div>
          </div>
        ) : isUser ? (
          <p className="text-[14.5px] leading-relaxed whitespace-pre-wrap break-words">
            {message.content}
          </p>
        ) : showRaw ? (
          <pre className="text-xs font-mono whitespace-pre-wrap break-words bg-canvas border border-line rounded-xl p-3 text-ink-secondary">
            {message.content}
          </pre>
        ) : message.content ? (
          <MarkdownRenderer content={message.content} />
        ) : !message.errorState && !message.toolCalls?.length ? (
          <p className="text-sm text-ink-muted">Generating local tokens…</p>
        ) : null}

        {/* Autonomous Tool Calls */}
        {!isUser && message.toolCalls && message.toolCalls.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {message.toolCalls.map((tc) => (
              <ToolCallChip key={tc.id} tc={tc} />
            ))}
          </div>
        )}

        {/* Structured Termux / Local Server Troubleshooting Card */}
        {!isUser && message.errorState && (
          <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5 text-xs">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-ink">
                  Local engine unreachable ({message.errorState.engine})
                </p>
                <p className="text-ink-secondary mt-0.5">
                  {message.errorState.detail}
                </p>
                <p className="font-mono text-[11px] text-ink-muted mt-1 break-all">
                  Endpoint: {message.errorState.url}
                </p>
              </div>
            </div>
            {message.errorState.guideSteps.length > 0 && (
              <ul className="list-disc pl-5 space-y-1 text-ink-secondary leading-relaxed">
                {message.errorState.guideSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="secondary" size="sm" onClick={() => setActivePage('models')}>
                Open Model Hub Guides
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  void launchOrCopyTermux(TERMUX_OLLAMA_CMD).then((r) =>
                    pushToast(r.attemptedLaunch ? 'Opening Termux' : 'Command copied', r.message, 'info')
                  );
                }}
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>Copy / Open Termux</span>
              </Button>
              <a
                href={FDROID_TERMUX_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-line bg-surface text-ink hover:bg-elevated transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Install Termux (F-Droid)</span>
              </a>
              <Button variant="ghost" size="sm" onClick={() => setActivePage('settings')}>
                Configure Endpoint
              </Button>
            </div>
          </div>
        )}

        {/* Embedded Live XP Container Desktop Card */}
        {!isUser && message.containerId && (
          <InlineContainerCard containerId={message.containerId} />
        )}

        {/* Generative UI blocks */}
        {!isUser &&
          !editing &&
          message.generativeBlocks?.map((block) => (
            <GenerativeWidget
              key={block.id}
              threadId={threadId}
              messageId={message.id}
              block={block}
            />
          ))}
      </div>

      {/* Bidirectional Action Bar (hover / focus / always subtly reachable on touch) */}
      <div
        className={`flex items-center gap-0.5 mt-1.5 px-1 transition-opacity duration-150 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 ${
          isUser ? 'justify-end' : 'justify-start'
        }`}
      >
        <Tooltip content={copied ? 'Copied' : 'Copy'}>
          <button
            type="button"
            aria-label="Copy message"
            onClick={handleCopy}
            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </Tooltip>

        <Tooltip content="Edit">
          <button
            type="button"
            aria-label="Edit message"
            onClick={() => {
              setDraft(message.content);
              setEditing(true);
            }}
            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </Tooltip>

        {!isUser && (
          <>
            <Tooltip content={showRaw ? 'Show rendered' : 'Show raw markdown'}>
              <button
                type="button"
                aria-label="Toggle raw markdown"
                onClick={() => setShowRaw((v) => !v)}
                className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                  showRaw
                    ? 'text-accent bg-accent-soft'
                    : 'text-ink-muted hover:text-ink hover:bg-elevated'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip content="Regenerate">
              <button
                type="button"
                aria-label="Regenerate response"
                onClick={() => void regenerateMessage(threadId, message.id)}
                className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </>
        )}

        <Tooltip content="Branch conversation">
          <button
            type="button"
            aria-label="Branch conversation from here"
            onClick={() => branchFromMessage(threadId, message.id)}
            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer"
          >
            <GitBranch className="w-3.5 h-3.5" />
          </button>
        </Tooltip>

        <Tooltip content={speaking ? 'Stop reading' : 'Speak via TTS'}>
          <button
            type="button"
            aria-label={speaking ? 'Stop speech playback' : 'Speak message aloud'}
            onClick={handleSpeak}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              speaking
                ? 'text-accent bg-accent-soft'
                : 'text-ink-muted hover:text-ink hover:bg-elevated'
            }`}
          >
            {speaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </Tooltip>

        <Tooltip content={message.pinned ? 'Unpin' : 'Pin'}>
          <button
            type="button"
            aria-label={message.pinned ? 'Unpin message' : 'Pin message'}
            aria-pressed={Boolean(message.pinned)}
            onClick={() => togglePinMessage(threadId, message.id)}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              message.pinned
                ? 'text-accent bg-accent-soft'
                : 'text-ink-muted hover:text-ink hover:bg-elevated'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
        </Tooltip>

        <Tooltip content="Delete">
          <button
            type="button"
            aria-label="Delete message"
            onClick={() => deleteMessage(threadId, message.id)}
            className="p-1.5 rounded-md text-ink-muted hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      </div>
    </motion.article>
  );
};
