import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  PanelLeft,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Volume2,
} from 'lucide-react';
import { MODEL_CATEGORIES } from '../../data/modelCatalog';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { LocalModel, ModelCategory } from '../../types/workspace';
import { getModelSetupGuide } from '../../utils/lapseLogic';
import { FDROID_TERMUX_URL, launchOrCopyTermux } from '../../utils/termux';
import { BASE_APP_AWARENESS_CONTEXT, filterModels } from '../../utils/workspaceLogic';
import { ConfirmDialog, Modal } from '../ui/Modal';
import {
  Button,
  CustomSelect,
  Slider,
  TextArea,
  TextInput,
  Toggle,
} from '../ui/Primitives';

const QUANT_OPTIONS = ['Q4_0', 'Q4_K_M', 'Q5_K_M', 'Q8_0', 'FP16', 'ONNX'];

export const ModelHubView: React.FC = () => {
  const {
    models,
    activeModelId,
    setActiveModel,
    downloads,
    pullModel,
    removeModel,
    downloadedVoiceModelIds,
    downloadVoiceModel,
    setActiveVoiceModel,
    removeVoiceModel,
    updateModelConfig,
    settings,
    updateSettings,
    checkModelUpdates,
    sidebarOpen,
    setSidebarOpen,
  } = useWorkspaceStore();

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ModelCategory | 'all' | 'installed'>('all');
  const [termuxOnly, setTermuxOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'ram'>('name');

  const [configModelId, setConfigModelId] = useState<string | null>(null);
  const [guideModelId, setGuideModelId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LocalModel | null>(null);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const filtered = useMemo(
    () => filterModels(models, { query, category, termuxOnly, sortBy }),
    [models, query, category, termuxOnly, sortBy]
  );

  const installedCount = models.filter((m) => m.installed).length;
  const configModel = models.find((m) => m.id === configModelId) ?? null;
  const guideModel = models.find((m) => m.id === guideModelId) ?? null;

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
      {/* Header */}
      <header className="sticky top-0 z-20 h-[calc(3.5rem+env(safe-area-inset-top))] px-4 sm:px-6 border-b border-line bg-surface/95 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 pt-[env(safe-area-inset-top)]">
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
          <h1 className="text-sm font-semibold text-ink whitespace-nowrap">Model Hub</h1>
          <span className="hidden sm:inline text-xs text-ink-muted font-mono tabular-nums">
            {models.length} catalog · {installedCount} installed
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-2 pr-2 border-r border-line">
            <Toggle
              checked={settings.onlineUpdateCheck}
              onChange={(val) => updateSettings({ onlineUpdateCheck: val })}
              ariaLabel="Allow Data/Wi-Fi Update Check"
            />
            <span className="text-xs text-ink-secondary whitespace-nowrap">
              Allow Update Check
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={checkModelUpdates}>
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Check Updates</span>
          </Button>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="max-w-6xl mx-auto space-y-5">
          {/* Controls Row */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-surface border border-line rounded-xl overflow-x-auto">
              {MODEL_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    category === cat.id
                      ? 'bg-accent text-white'
                      : 'text-ink-secondary hover:text-ink hover:bg-elevated'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <TextInput
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search models or repos..."
                  aria-label="Search model catalog"
                  className="pl-8"
                />
              </div>
              <CustomSelect
                value={sortBy}
                ariaLabel="Sort models"
                align="right"
                className="w-32"
                options={[
                  { value: 'name', label: 'Name' },
                  { value: 'size', label: 'Smallest' },
                  { value: 'ram', label: 'Lowest RAM' },
                ]}
                onChange={(v) => setSortBy(v as 'name' | 'size' | 'ram')}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted pb-2 border-b border-line">
            <p className="tabular-nums">
              Showing {filtered.length} open-weights checkpoint{filtered.length === 1 ? '' : 's'}
            </p>
            <div className="flex items-center gap-4">
              <Toggle
                checked={termuxOnly}
                onChange={setTermuxOnly}
                ariaLabel="Filter Android Termux friendly models"
              />
              <span>Termux ARM64 friendly only</span>
            </div>
          </div>

          {/* Model Grid */}
          {filtered.length === 0 ? (
            <div className="py-16 text-center space-y-2 border border-line rounded-2xl bg-surface">
              <p className="text-sm font-medium text-ink">No models match this filter</p>
              <p className="text-xs text-ink-muted">Try clearing your search or disabling Termux-only mode.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filtered.map((model) => {
                const task = downloads[model.id];
                const isActive = activeModelId === model.id;
                return (
                  <article
                    key={model.id}
                    className={`flex flex-col rounded-2xl border p-4 bg-surface transition-colors ${
                      isActive ? 'border-accent/60' : 'border-line hover:border-line-strong'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-[15px] font-semibold text-ink truncate">
                          {model.name}
                        </h2>
                        <p className="text-xs text-ink-muted mt-0.5 truncate">
                          {model.family} · {model.parameters} · {model.config.quantization}
                        </p>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          aria-label={`Setup guide for ${model.name}`}
                          title="Termux & desktop install guide"
                          onClick={() => setGuideModelId(model.id)}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-accent hover:bg-elevated transition-colors cursor-pointer"
                        >
                          <BookOpen className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Configure ${model.name}`}
                          onClick={() => setConfigModelId(model.id)}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer"
                        >
                          <SlidersHorizontal className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-ink-secondary leading-relaxed mt-3 flex-1">
                      {model.description}
                    </p>

                    <div className="mt-3 pt-3 border-t border-line space-y-1 text-[11.5px] font-mono text-ink-muted tabular-nums">
                      <div className="flex items-center justify-between gap-2">
                        <span>{model.format} · {model.sizeGB} GB</span>
                        <span>{model.ramRequiredGB} GB RAM</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>
                          {model.supportsVision ? 'Vision + Text' : model.category.toUpperCase()}
                          {model.termuxFriendly ? ' · Termux' : ''}
                        </span>
                        <span>{model.speedHint}</span>
                      </div>
                      <div className="truncate text-[11px] opacity-80">{model.repoId}</div>
                    </div>

                    {/* Download Progress Bar */}
                    {task && (
                      <div className="mt-3 space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-mono text-ink-secondary tabular-nums">
                          <span>{task.status === 'verifying' ? 'Verifying SHA…' : 'Pulling weights…'}</span>
                          <span>{task.progress}% · {task.speedMBps} MB/s</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-elevated overflow-hidden">
                          <div
                            className="h-full bg-accent transition-all duration-200"
                            style={{ width: `${task.progress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="mt-4 flex items-center gap-2">
                      {model.category === 'tts' ? (
                        downloadedVoiceModelIds.includes(model.id) ? (
                          <>
                            <Button
                              variant={settings.activeVoiceModelId === model.id ? 'secondary' : 'primary'}
                              size="sm"
                              className="flex-1"
                              disabled={settings.activeVoiceModelId === model.id}
                              onClick={() => setActiveVoiceModel(model.id)}
                            >
                              {settings.activeVoiceModelId === model.id ? (
                                <>
                                  <Volume2 className="w-3.5 h-3.5 text-emerald-500" />
                                  <span>Active Voice</span>
                                </>
                              ) : (
                                <span>Set Active Voice</span>
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove voice ${model.name}`}
                              onClick={() => removeVoiceModel(model.id)}
                              className="h-8 w-8 text-ink-muted hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="primary"
                            size="sm"
                            className="flex-1"
                            disabled={Boolean(task)}
                            onClick={() => downloadVoiceModel(model.id)}
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>
                              {task
                                ? `Downloading ${task.progress}%`
                                : `Download Voice (${Math.round(model.sizeGB * 1000)} MB)`}
                            </span>
                          </Button>
                        )
                      ) : model.installed ? (
                        <>
                          <Button
                            variant={isActive ? 'secondary' : 'primary'}
                            size="sm"
                            className="flex-1"
                            disabled={isActive}
                            onClick={() => setActiveModel(model.id)}
                          >
                            {isActive ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                <span>Active</span>
                              </>
                            ) : (
                              <span>Set Active</span>
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove ${model.name}`}
                            onClick={() => setDeleteTarget(model)}
                            className="h-8 w-8 text-ink-muted hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex-1"
                          disabled={Boolean(task)}
                          onClick={() => pullModel(model.id)}
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{task ? `Downloading ${task.progress}%` : 'Pull Model'}</span>
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Model Config Modal */}
      {configModel && (
        <ModelConfigModal
          model={configModel}
          onClose={() => setConfigModelId(null)}
          onSave={(partial) => {
            updateModelConfig(configModel.id, partial);
            setConfigModelId(null);
          }}
        />
      )}

      {/* Model Termux & Desktop Setup Guide Modal */}
      {guideModel && (
        <ModelGuideModal
          model={guideModel}
          onClose={() => setGuideModelId(null)}
          onCopy={(text) => {
            void navigator.clipboard.writeText(text);
            pushToast('Copied command', text.slice(0, 48), 'success');
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) removeModel(deleteTarget.id);
        }}
        title={`Remove ${deleteTarget?.name ?? 'Model'}`}
        description="Deletes local checkpoint registration. You can pull it again anytime from Hugging Face."
        confirmLabel="Remove"
        destructive
      />
    </div>
  );
};

interface ModelConfigModalProps {
  model: LocalModel;
  onClose: () => void;
  onSave: (partial: Partial<LocalModel['config']>) => void;
}

const ModelConfigModal: React.FC<ModelConfigModalProps> = ({
  model,
  onClose,
  onSave,
}) => {
  const [systemInstruction, setSystemInstruction] = useState(model.config.systemInstruction);
  const [temperature, setTemperature] = useState(model.config.temperature);
  const [contextLength, setContextLength] = useState(model.config.contextLength);
  const [rollingMessages, setRollingMessages] = useState(
    Math.max(20, model.config.rollingMessages)
  );
  const [quantization, setQuantization] = useState(model.config.quantization);
  const [permissions, setPermissions] = useState(model.config.permissions);
  const [showAwareness, setShowAwareness] = useState(false);

  return (
    <Modal
      open
      onClose={onClose}
      title={`Configure ${model.name}`}
      description={`${model.repoId} · ${model.format} · ${model.sizeGB} GB`}
      maxWidth="lg"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() =>
              onSave({
                systemInstruction,
                temperature,
                contextLength,
                rollingMessages,
                quantization,
                permissions,
              })
            }
          >
            Save Configuration
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-ink-secondary">
              Custom System Instructions (User-Controlled Alignment)
            </label>
            <button
              type="button"
              onClick={() => setShowAwareness((v) => !v)}
              className="text-xs text-accent hover:underline cursor-pointer"
            >
              {showAwareness ? 'Hide base awareness' : 'Inspect base awareness'}
            </button>
          </div>
          <TextArea
            rows={4}
            value={systemInstruction}
            onChange={(e) => setSystemInstruction(e.target.value)}
            placeholder="Define persona, tone, and boundaries strictly on device."
          />
          {showAwareness && (
            <pre className="p-3 rounded-lg bg-canvas border border-line text-[11px] font-mono text-ink-muted whitespace-pre-wrap leading-relaxed">
              {BASE_APP_AWARENESS_CONTEXT}
            </pre>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Slider
            label="Temperature"
            value={temperature}
            min={0}
            max={2}
            step={0.05}
            onChange={setTemperature}
          />
          <Slider
            label="Rolling Memory Floor"
            value={rollingMessages}
            min={20}
            max={120}
            step={4}
            unit="msgs"
            onChange={setRollingMessages}
          />
          <Slider
            label="Context Window"
            value={contextLength}
            min={2048}
            max={Math.max(32768, model.contextWindow)}
            step={2048}
            unit="tok"
            onChange={setContextLength}
          />
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-secondary">Quantization Target</span>
            <CustomSelect
              value={quantization}
              options={QUANT_OPTIONS.map((q) => ({ value: q, label: q }))}
              onChange={setQuantization}
            />
          </div>
        </div>

        <div className="pt-3 border-t border-line space-y-2.5">
          <h3 className="text-xs font-semibold text-ink">Granular Tool Permissions</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
            <Toggle
              label="Shell Execution"
              description="Run commands in integrated terminal"
              checked={permissions.shellExecution}
              onChange={(v) => setPermissions((p) => ({ ...p, shellExecution: v }))}
            />
            <Toggle
              label="File Read / Write"
              description="Edit files inside active projects"
              checked={permissions.fileReadWrite}
              onChange={(v) => setPermissions((p) => ({ ...p, fileReadWrite: v }))}
            />
            <Toggle
              label="Package Install"
              description="Allow npm/pip installs"
              checked={permissions.packageInstall}
              onChange={(v) => setPermissions((p) => ({ ...p, packageInstall: v }))}
            />
            <Toggle
              label="Dev Server Control"
              description="Start container preview servers"
              checked={permissions.devServer}
              onChange={(v) => setPermissions((p) => ({ ...p, devServer: v }))}
            />
            <Toggle
              label="Online Update Check"
              description="Opt-in online revision check"
              checked={permissions.webUpdateCheck}
              onChange={(v) => setPermissions((p) => ({ ...p, webUpdateCheck: v }))}
            />
          </div>
        </div>
      </div>
    </Modal>
  );
};

interface ModelGuideModalProps {
  model: LocalModel;
  onClose: () => void;
  onCopy: (text: string) => void;
}

const ModelGuideModal: React.FC<ModelGuideModalProps> = ({ model, onClose, onCopy }) => {
  const guide = useMemo(() => getModelSetupGuide(model), [model]);
  const cmdBlock = (label: string, cmd: string) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-ink-secondary">
        <span className="font-medium">{label}</span>
        <button
          type="button"
          onClick={() => onCopy(cmd)}
          className="inline-flex items-center gap-1 text-accent hover:underline cursor-pointer"
        >
          <Copy className="w-3 h-3" /> Copy
        </button>
      </div>
      <pre className="p-2.5 rounded-lg bg-canvas border border-line font-mono text-[11px] text-ink overflow-x-auto whitespace-pre-wrap break-all">
        {cmd}
      </pre>
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`${model.name} — Setup & Termux Guide`}
      description={`${model.repoId} · ${model.format} · ${model.sizeGB} GB · ${model.ramRequiredGB} GB RAM`}
      maxWidth="lg"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <a
            href={FDROID_TERMUX_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Install Termux from F-Droid</span>
          </a>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void launchOrCopyTermux(guide.ollamaPullCmd).then((r) => onCopy(r.message));
              }}
            >
              Open in Termux
            </Button>
            <Button variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        <p className="text-ink-secondary leading-relaxed rounded-lg border border-line bg-canvas p-3">
          Run external engines (Ollama, llama.cpp) in <strong>Termux</strong> around the main app on Android. If Termux is not installed, install it from{' '}
          <a href={FDROID_TERMUX_URL} target="_blank" rel="noopener noreferrer" className="text-accent underline">
            F-Droid
          </a>{' '}
          (not the outdated Play Store version).
        </p>
        {cmdBlock('Desktop / Ollama Quick Run', guide.ollamaPullCmd)}
        {cmdBlock('Android Termux Setup & Build (llama.cpp)', guide.termuxBuildCmd)}
        {cmdBlock('Run Local HTTP Server (llama-server)', guide.llamaServerCmd)}
        {cmdBlock('Direct Hugging Face Weight Download', guide.hfDownloadCmd)}
        <div className="pt-2 border-t border-line space-y-1.5">
          <h3 className="text-xs font-semibold text-ink">Troubleshooting & Notes</h3>
          <ul className="list-disc pl-5 space-y-1 text-ink-secondary leading-relaxed">
            {guide.troubleshooting.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  );
};

