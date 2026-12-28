import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  Check,
  Code2,
  Download,
  ExternalLink,
  Globe,
  Monitor,
  Settings,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { GenerativeActionItem, GenerativeBlock } from '../../types/workspace';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useDesktopStore } from '../../store/useDesktopStore';
import { probeLocalEndpoint } from '../../services/localEngine';
import { launchOrCopyTermux } from '../../utils/termux';
import { Button, CustomSelect, Slider, TextInput, Toggle } from '../ui/Primitives';

interface GenerativeWidgetProps {
  threadId: string;
  messageId: string;
  block: GenerativeBlock;
}

export const GenerativeWidget: React.FC<GenerativeWidgetProps> = ({
  threadId,
  messageId,
  block,
}) => {
  const {
    sendMessage,
    votePoll,
    submitInlineForm,
    setActivePage,
    downloadVoiceModel,
    downloadedVoiceModelIds,
    settings,
    pushToast,
  } = useWorkspaceStore();

  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const [formValues, setFormValues] = useState<Record<string, string | number | boolean>>(() => {
    const initial: Record<string, string | number | boolean> = {};
    if (block.submittedValues) return block.submittedValues;
    for (const f of block.fields ?? []) {
      initial[f.id] = f.defaultValue;
    }
    return initial;
  });

  const handleActionClick = async (action: GenerativeActionItem) => {
    if (action.openContainer) {
      await useDesktopStore.getState().init();
      setActivePage('desktop');
      return;
    }
    if (action.openApp) {
      const ds = useDesktopStore.getState();
      await ds.init();
      ds.openApp(action.openApp);
      setActivePage('desktop');
      return;
    }
    if (action.navigatePage) {
      setActivePage(action.navigatePage);
      return;
    }
    if (action.downloadVoiceModelId) {
      downloadVoiceModel(action.downloadVoiceModelId);
      return;
    }
    if (action.probeEndpoint) {
      setBusyActionId(action.id);
      const res = await probeLocalEndpoint(settings);
      setBusyActionId(null);
      pushToast(
        res.reachable ? `Endpoint reachable (${res.latencyMs} ms)` : 'Local endpoint not reachable',
        res.message,
        res.reachable ? 'success' : 'warning'
      );
      return;
    }
    if (action.checkConnectivity) {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;
      pushToast(
        online ? 'Online — Data / Wi-Fi connected' : 'Offline Mode Active',
        online
          ? 'Core tools work locally. You can download voice models, packages, or search online right now.'
          : 'All local tools work offline. Data/internet is only needed to download models, packages, or search online.',
        online ? 'success' : 'info'
      );
      return;
    }
    if (action.termuxCmd) {
      const res = await launchOrCopyTermux(action.termuxCmd);
      pushToast(
        res.attemptedLaunch ? 'Termux command copied & launching' : 'Termux command copied',
        res.message,
        'info'
      );
      return;
    }
    if (action.command) {
      const ds = useDesktopStore.getState();
      await ds.init();
      ds.openApp('terminal');
      setActivePage('desktop');
      pushToast('Opened Container Terminal', `Run: ${action.command}`, 'info');
      return;
    }
    if (action.prompt) {
      void sendMessage(action.prompt);
    }
  };

  if (block.type === 'actions' && block.actions) {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    return (
      <div className="mt-3 pt-3 border-t border-line">
        {block.title && (
          <p className="text-xs font-medium text-ink-muted mb-1">{block.title}</p>
        )}
        {block.description && (
          <p className="text-xs text-ink-secondary mb-2.5 leading-relaxed">{block.description}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {block.actions.map((action) => {
            if (action.openExternalUrl) {
              return (
                <a
                  key={action.id}
                  href={action.openExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-line bg-surface text-ink hover:bg-elevated transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{action.label}</span>
                </a>
              );
            }

            const voiceReady =
              action.downloadVoiceModelId &&
              downloadedVoiceModelIds.includes(action.downloadVoiceModelId);
            const label = voiceReady ? 'Voice Installed (Activate)' : action.label;

            return (
              <Button
                key={action.id}
                variant={action.variant === 'primary' ? 'primary' : 'secondary'}
                size="sm"
                disabled={busyActionId === action.id}
                onClick={() => void handleActionClick(action)}
              >
                {action.openContainer && <Monitor className="w-3.5 h-3.5" />}
                {action.openApp === 'browser' && <Globe className="w-3.5 h-3.5" />}
                {action.openApp === 'editor' && <Code2 className="w-3.5 h-3.5" />}
                {action.openApp === 'terminal' && <Terminal className="w-3.5 h-3.5" />}
                {action.termuxCmd && <Terminal className="w-3.5 h-3.5" />}
                {action.command && <Terminal className="w-3.5 h-3.5" />}
                {action.downloadVoiceModelId && (
                  voiceReady ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Download className="w-3.5 h-3.5" />
                )}
                {action.probeEndpoint && <Activity className="w-3.5 h-3.5" />}
                {action.checkConnectivity && (
                  online ? <Wifi className="w-3.5 h-3.5 text-emerald-500" /> : <WifiOff className="w-3.5 h-3.5 text-amber-500" />
                )}
                {action.navigatePage === 'settings' && <Settings className="w-3.5 h-3.5" />}
                <span>{busyActionId === action.id ? 'Checking…' : label}</span>
              </Button>
            );
          })}
        </div>
      </div>
    );
  }

  if (block.type === 'form' && block.fields) {
    const submitted = Boolean(block.submittedValues);
    return (
      <div className="mt-3 rounded-xl border border-line bg-canvas/70 p-4 space-y-3.5">
        <div>
          {block.title && <h4 className="text-sm font-semibold text-ink">{block.title}</h4>}
          {block.description && (
            <p className="text-xs text-ink-muted mt-0.5 leading-relaxed">{block.description}</p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {block.fields.map((field) => {
            const val = formValues[field.id] ?? field.defaultValue;
            if (field.kind === 'slider') {
              return (
                <Slider
                  key={field.id}
                  label={field.label}
                  value={Number(val)}
                  min={field.min ?? 0}
                  max={field.max ?? 100}
                  step={field.step ?? 1}
                  unit={field.unit}
                  onChange={(next) =>
                    setFormValues((prev) => ({ ...prev, [field.id]: next }))
                  }
                />
              );
            }
            if (field.kind === 'select') {
              return (
                <div key={field.id} className="space-y-1.5">
                  <span className="block text-xs font-medium text-ink-secondary">
                    {field.label}
                  </span>
                  <CustomSelect
                    value={String(val)}
                    ariaLabel={field.label}
                    options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
                    onChange={(next) =>
                      setFormValues((prev) => ({ ...prev, [field.id]: next }))
                    }
                  />
                </div>
              );
            }
            if (field.kind === 'toggle') {
              return (
                <Toggle
                  key={field.id}
                  label={field.label}
                  checked={Boolean(val)}
                  onChange={(next) =>
                    setFormValues((prev) => ({ ...prev, [field.id]: next }))
                  }
                />
              );
            }
            return (
              <label key={field.id} className="block space-y-1.5">
                <span className="block text-xs font-medium text-ink-secondary">{field.label}</span>
                <TextInput
                  value={String(val)}
                  onChange={(e) =>
                    setFormValues((prev) => ({ ...prev, [field.id]: e.target.value }))
                  }
                />
              </label>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-xs text-ink-muted">
            {submitted ? 'Parameters applied to local session.' : 'Adjust inline values and apply.'}
          </span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => submitInlineForm(threadId, messageId, block.id, formValues)}
          >
            {submitted && <Check className="w-3.5 h-3.5" />}
            <span>{submitted ? 'Update Values' : block.submitLabel ?? 'Apply'}</span>
          </Button>
        </div>
      </div>
    );
  }

  if (block.type === 'poll' && block.options) {
    const totalVotes = block.options.reduce((sum, o) => sum + o.votes, 0);
    return (
      <div className="mt-3 rounded-xl border border-line bg-canvas/70 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            {block.title && <h4 className="text-sm font-semibold text-ink">{block.title}</h4>}
            {block.description && (
              <p className="text-xs text-ink-muted mt-0.5">{block.description}</p>
            )}
          </div>
          <span className="text-xs font-mono tabular-nums text-ink-muted shrink-0">
            {totalVotes} votes
          </span>
        </div>

        <div className="space-y-2">
          {block.options.map((opt) => {
            const selected = block.selectedOptionId === opt.id;
            const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={selected}
                onClick={() => votePoll(threadId, messageId, block.id, opt.id)}
                className={`relative w-full overflow-hidden rounded-lg border text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                  selected
                    ? 'border-accent bg-accent-soft/50'
                    : 'border-line bg-surface hover:border-line-strong'
                }`}
              >
                <motion.span
                  aria-hidden="true"
                  initial={false}
                  animate={{ scaleX: pct / 100 }}
                  transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                  style={{ transformOrigin: 'left center' }}
                  className={`absolute inset-0 ${selected ? 'bg-accent/15' : 'bg-elevated/80'}`}
                />
                <div className="relative flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-ink">{opt.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </div>
                    <p className="text-xs text-ink-muted mt-0.5">{opt.detail}</p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-ink-secondary shrink-0">
                    {pct}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return null;
};
