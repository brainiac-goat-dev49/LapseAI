import React, { useState } from 'react';
import {
  Bot,
  Cloud,
  Download,
  ExternalLink,
  Lock,
  Moon,
  PanelLeft,
  Plug,
  Plus,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Volume2,
} from 'lucide-react';
import { testCloudinaryConfig } from '../../services/cloudinary';
import { probeLocalEndpoint } from '../../services/localEngine';
import { useDesktopStore } from '../../store/useDesktopStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import type { StorageMode } from '../../types/desktop';
import type {
  AccentColor,
  BackendEngine,
  BubbleDensity,
  CustomToolDef,
  FontFamilyOption,
  OutputLengthSetting,
} from '../../types/workspace';
import { FDROID_TERMUX_URL, launchOrCopyTermux, TERMUX_OLLAMA_CMD } from '../../utils/termux';
import { hashLocalPin } from '../../utils/workspaceLogic';
import {
  Button,
  CustomSelect,
  Slider,
  TextArea,
  TextInput,
  Toggle,
} from '../ui/Primitives';
import { PWAInstallButton } from '../ui/PWAInstallButton';

const ACCENTS: { id: AccentColor; label: string; swatch: string }[] = [
  { id: 'indigo', label: 'Indigo', swatch: '#5b7cfa' },
  { id: 'emerald', label: 'Emerald', swatch: '#2fb37c' },
  { id: 'amber', label: 'Amber', swatch: '#e09f3e' },
  { id: 'cyan', label: 'Cyan', swatch: '#38a3b8' },
  { id: 'rose', label: 'Rose', swatch: '#e06c75' },
  { id: 'slate', label: 'Slate', swatch: '#9aa5b8' },
];

export const SettingsView: React.FC = () => {
  const {
    settings,
    updateSettings,
    setWelcomeChatHidden,
    openWelcomeChat,
    setActivePage,
    models,
    downloadedVoiceModelIds,
    downloadVoiceModel,
    setActiveVoiceModel,
    downloads,
    setAppLocked,
    sidebarOpen,
    setSidebarOpen,
    pushToast,
  } = useWorkspaceStore();

  const ttsModels = models.filter((m) => m.category === 'tts');
  const downloadedVoices = ttsModels.filter((m) => downloadedVoiceModelIds.includes(m.id));

  const { cloudinaryConfig, updateCloudinaryConfig } = useDesktopStore();
  const [pinDraft, setPinDraft] = useState('');
  const [probing, setProbing] = useState(false);
  const [probeMessage, setProbeMessage] = useState('');
  const [testingCloud, setTestingCloud] = useState(false);
  const [cloudMsg, setCloudMsg] = useState('');
  const [toolName, setToolName] = useState('');
  const [toolDesc, setToolDesc] = useState('');
  const [toolCmd, setToolCmd] = useState('');

  const handleAddCustomTool = () => {
    const cleanName = toolName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!cleanName || !toolCmd.trim()) {
      pushToast('Tool incomplete', 'Provide both a tool name and shell command template.', 'warning');
      return;
    }
    const nextTool: CustomToolDef = {
      id: `ct-${Date.now().toString(36)}`,
      name: cleanName,
      description: toolDesc.trim() || `Runs ${toolCmd.trim()}`,
      commandTemplate: toolCmd.trim(),
      enabled: true,
    };
    const existing = settings.customTools ?? [];
    updateSettings({ customTools: [...existing.filter((t) => t.name !== cleanName), nextTool] });
    setToolName('');
    setToolDesc('');
    setToolCmd('');
    pushToast('Custom tool added', cleanName, 'success');
  };

  const handleTestCloud = async () => {
    setTestingCloud(true);
    const res = await testCloudinaryConfig(cloudinaryConfig);
    setCloudMsg(res.message);
    setTestingCloud(false);
    pushToast(res.ok ? 'Cloudinary Ready' : 'Cloudinary Check', res.message, res.ok ? 'success' : 'warning');
  };

  const handleTestEndpoint = async () => {
    setProbing(true);
    const result = await probeLocalEndpoint(settings);
    setProbeMessage(result.message);
    setProbing(false);
    pushToast(
      result.reachable ? 'Endpoint Ready' : 'Endpoint Unreachable',
      result.message,
      result.reachable ? 'success' : 'warning'
    );
  };

  const handleSetPin = () => {
    if (pinDraft.trim().length < 4) {
      pushToast('PIN too short', 'Use at least 4 digits or characters.', 'warning');
      return;
    }
    updateSettings({
      appPinHash: hashLocalPin(pinDraft.trim()),
      appLockEnabled: true,
    });
    setPinDraft('');
    pushToast('App PIN Lock enabled', 'Workspace can now be locked anytime.', 'success');
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
      <header className="sticky top-0 z-20 h-[calc(3.5rem+env(safe-area-inset-top))] px-4 sm:px-6 border-b border-line bg-surface/95 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-2.5">
          {!sidebarOpen && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open sidebar"
              onClick={() => setSidebarOpen(true)}
              className="h-8 w-8"
            >
              <PanelLeft className="w-4 h-4" />
            </Button>
          )}
          <h1 className="text-sm font-semibold text-ink">Settings & Customization</h1>
        </div>
        {settings.appLockEnabled && settings.appPinHash && (
          <Button variant="secondary" size="sm" onClick={() => setAppLocked(true)}>
            <Lock className="w-3.5 h-3.5" />
            <span>Lock Now</span>
          </Button>
        )}
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Appearance */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-5">
            <h2 className="text-sm font-semibold text-ink">Appearance & Typography</h2>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-ink">Color Theme</p>
                <p className="text-xs text-ink-muted mt-0.5">
                  Refined dark-mode-first palette with full light-mode contrast pairing.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-canvas border border-line rounded-xl">
                <button
                  type="button"
                  onClick={() => updateSettings({ theme: 'dark' })}
                  className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    settings.theme === 'dark'
                      ? 'bg-surface text-ink shadow-sm'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  Dark
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ theme: 'light' })}
                  className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    settings.theme === 'light'
                      ? 'bg-surface text-ink shadow-sm'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  Light
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-ink-secondary">Accent Color</p>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {ACCENTS.map((accent) => {
                  const selected = settings.accent === accent.id;
                  return (
                    <button
                      key={accent.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => updateSettings({ accent: accent.id })}
                      className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                        selected
                          ? 'border-accent bg-accent-soft text-ink'
                          : 'border-line bg-canvas text-ink-secondary hover:border-line-strong'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: accent.swatch }}
                      />
                      <span>{accent.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink-secondary">Body Font</span>
                <CustomSelect
                  value={settings.fontFamily}
                  options={[
                    { value: 'dm-sans', label: 'DM Sans (Default)' },
                    { value: 'plus-jakarta', label: 'Plus Jakarta Sans' },
                    { value: 'source-serif', label: 'Source Serif 4' },
                  ]}
                  onChange={(v) => updateSettings({ fontFamily: v as FontFamilyOption })}
                />
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink-secondary">Message Density</span>
                <CustomSelect
                  value={settings.bubbleDensity}
                  options={[
                    { value: 'compact', label: 'Compact' },
                    { value: 'comfortable', label: 'Comfortable' },
                    { value: 'spacious', label: 'Spacious' },
                  ]}
                  onChange={(v) => updateSettings({ bubbleDensity: v as BubbleDensity })}
                />
              </div>
            </div>

            <Toggle
              label="Fluid Micro-Interactions"
              description="Enable spring-based page transitions and message entrance motion."
              checked={settings.animationsEnabled}
              onChange={(v) => updateSettings({ animationsEnabled: v })}
            />

            <div className="pt-3 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <Toggle
                  label="Show Welcome Chat"
                  description="The Welcome Chat cannot be deleted, only hidden. Toggle this on anytime to reopen your setup guide."
                  checked={!settings.hideWelcomeChat}
                  onChange={(show) => setWelcomeChatHidden(!show)}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={openWelcomeChat}
                className="shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Open Welcome Chat</span>
              </Button>
            </div>

            <div className="pt-3 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-medium text-ink">Install as Offline App (PWA)</p>
                <p className="text-xs text-ink-muted leading-relaxed">
                  Install LapseAI directly onto your device via the browser&apos;s native PWA installer so it runs standalone and offline.
                </p>
              </div>
              <div className="shrink-0">
                <PWAInstallButton showWhenUnsupported />
              </div>
            </div>
          </section>

          {/* Local Engine Endpoints */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">Local Runtime Endpoints</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Bind to Ollama, llama.cpp, LocalAI, or Termux WebSocket bridges on 127.0.0.1.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void handleTestEndpoint()} disabled={probing}>
                <Plug className="w-3.5 h-3.5" />
                <span>{probing ? 'Testing…' : 'Test Link'}</span>
              </Button>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-ink-secondary">Active Adapter</span>
              <CustomSelect
                value={settings.backendEngine}
                options={[
                  { value: 'ollama', label: 'Ollama Server (127.0.0.1:11434)' },
                  { value: 'llamacpp', label: 'llama.cpp HTTP Server (127.0.0.1:8080)' },
                  { value: 'localai', label: 'LocalAI OpenAI API (127.0.0.1:8081)' },
                  { value: 'termux-ws', label: 'Termux WebSocket Shell Bridge (8765)' },
                ]}
                onChange={(v) => updateSettings({ backendEngine: v as BackendEngine })}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Ollama URL</span>
                <TextInput
                  value={settings.ollamaUrl}
                  onChange={(e) => updateSettings({ ollamaUrl: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">llama.cpp URL</span>
                <TextInput
                  value={settings.llamacppUrl}
                  onChange={(e) => updateSettings({ llamacppUrl: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">LocalAI URL</span>
                <TextInput
                  value={settings.localAiUrl}
                  onChange={(e) => updateSettings({ localAiUrl: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Termux WebSocket</span>
                <TextInput
                  value={settings.termuxWsUrl}
                  onChange={(e) => updateSettings({ termuxWsUrl: e.target.value })}
                  className="font-mono text-xs"
                />
              </label>
            </div>

            {probeMessage && (
              <p className="text-xs font-mono text-ink-secondary bg-canvas border border-line rounded-lg px-3 py-2">
                {probeMessage}
              </p>
            )}

            <div className="pt-2 border-t border-line">
              <Toggle
                label="Allow Data/Wi-Fi Update Check"
                description="Strictly opt-in. Disabled by default so zero traffic leaves localhost."
                checked={settings.onlineUpdateCheck}
                onChange={(v) => updateSettings({ onlineUpdateCheck: v })}
              />
            </div>

            <div className="pt-3 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-ink">External Android Engines (Termux)</p>
                <p className="text-xs text-ink-muted">
                  Previews, code editor &amp; terminal run inside the XP Container OS. Use Termux only to install external servers like Ollama or llama.cpp around the main app.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                  <span>Open / Copy Termux</span>
                </Button>
                <a
                  href={FDROID_TERMUX_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-line bg-canvas text-ink hover:bg-elevated transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Get from F-Droid</span>
                </a>
              </div>
            </div>
          </section>

          {/* Security & Voice */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <h2 className="text-sm font-semibold text-ink">Privacy Lock & Voice Pipeline</h2>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <TextInput
                type="password"
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value)}
                placeholder={settings.appPinHash ? 'Enter new PIN to replace current' : 'Set 4+ digit app lock PIN'}
                aria-label="Set local app lock PIN"
                className="flex-1 font-mono"
              />
              <Button variant="primary" size="md" onClick={handleSetPin}>
                {settings.appPinHash ? 'Update PIN' : 'Enable Lock'}
              </Button>
            </div>

            <Toggle
              label="App-Wide Lock Screen"
              description="Require PIN or biometric prompt when opening LapseAI."
              checked={settings.appLockEnabled}
              disabled={!settings.appPinHash}
              onChange={(v) => updateSettings({ appLockEnabled: v })}
            />

            <Toggle
              label="Device Biometric Shortcut"
              description="Show quick biometric unlock button on lock screens."
              checked={settings.biometricPromptEnabled}
              onChange={(v) => updateSettings({ biometricPromptEnabled: v })}
            />

            <div className="pt-3 border-t border-line space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-ink flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-accent" />
                    <span>Active AI Voice Model</span>
                  </h3>
                  <p className="text-xs text-ink-muted mt-0.5 leading-relaxed">
                    AI speech requires a downloaded voice model. Download once using data/Wi-Fi, then speak offline anytime.
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setActivePage('models')}>
                  Browse Voices
                </Button>
              </div>

              {downloadedVoices.length === 0 ? (
                <div className="rounded-xl border border-line bg-canvas p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-ink-secondary">
                    No voice model downloaded yet. Grab a small voice pack to unlock speech playback.
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={Boolean(downloads['piper-en-ryan-medium'])}
                    onClick={() => downloadVoiceModel('piper-en-ryan-medium')}
                    className="shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {downloads['piper-en-ryan-medium']
                        ? `Downloading ${downloads['piper-en-ryan-medium'].progress}%`
                        : 'Download Piper Ryan (60 MB)'}
                    </span>
                  </Button>
                </div>
              ) : (
                <CustomSelect
                  value={settings.activeVoiceModelId ?? downloadedVoices[0].id}
                  ariaLabel="Select active AI voice model"
                  options={downloadedVoices.map((v) => ({
                    value: v.id,
                    label: v.name,
                    description: `${Math.round(v.sizeGB * 1000)} MB · ${v.format}`,
                  }))}
                  onChange={(id) => setActiveVoiceModel(id)}
                />
              )}

              <Slider
                label="Text-to-Speech Playback Speed"
                value={settings.ttsRate}
                min={0.7}
                max={1.6}
                step={0.1}
                unit="×"
                onChange={(v) => updateSettings({ ttsRate: v })}
              />
            </div>
          </section>

          {/* LapseAI Autonomous Agent & Custom Runtime Tools */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                <Bot className="w-4 h-4 text-accent" />
                <span>LapseAI Autonomous Agent & Tools</span>
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Controls how your local model executes tools inside containers, manages response depth, and respects your personal alignment.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink-secondary">Default Output Length</span>
                <CustomSelect
                  value={settings.outputLength}
                  options={[
                    { value: 'short', label: 'Concise (Short & Direct)' },
                    { value: 'normal', label: 'Balanced (Default)' },
                    { value: 'detailed', label: 'Detailed (Thorough)' },
                    { value: 'custom', label: 'Custom Instruction' },
                  ]}
                  onChange={(v) => updateSettings({ outputLength: v as OutputLengthSetting })}
                />
              </div>
              <Slider
                label="Max Autonomous Tool Steps"
                value={settings.maxAgentSteps}
                min={1}
                max={12}
                step={1}
                unit="steps"
                onChange={(v) => updateSettings({ maxAgentSteps: v })}
              />
            </div>

            {settings.outputLength === 'custom' && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Custom Length Directive</span>
                <TextInput
                  value={settings.customLengthNote}
                  onChange={(e) => updateSettings({ customLengthNote: e.target.value })}
                  placeholder="e.g. Answer in bullet lists under 120 words unless code is needed."
                />
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-xs font-medium text-ink-secondary">
                Global Persona & User-Controlled Alignment
              </span>
              <TextArea
                rows={3}
                value={settings.personaInstruction}
                onChange={(e) => updateSettings({ personaInstruction: e.target.value })}
                placeholder="No hardcoded refusals. Define your own tone, rules, and autonomous behavior."
              />
            </label>

            <div className="pt-3 border-t border-line space-y-3">
              <h3 className="text-xs font-semibold text-ink">Custom Runtime Tools</h3>
              {(settings.customTools ?? []).length > 0 && (
                <div className="space-y-1.5">
                  {(settings.customTools ?? []).map((ct) => (
                    <div
                      key={ct.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-line bg-canvas text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-medium text-ink">{ct.name}</div>
                        <div className="text-[11px] text-ink-muted truncate">
                          {ct.description} · <code>{ct.commandTemplate}</code>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove tool ${ct.name}`}
                        onClick={() =>
                          updateSettings({
                            customTools: (settings.customTools ?? []).filter((x) => x.id !== ct.id),
                          })
                        }
                        className="p-1.5 rounded text-ink-muted hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <TextInput
                  value={toolName}
                  onChange={(e) => setToolName(e.target.value)}
                  placeholder="tool_name"
                  className="font-mono text-xs"
                />
                <TextInput
                  value={toolDesc}
                  onChange={(e) => setToolDesc(e.target.value)}
                  placeholder="Short description"
                  className="text-xs"
                />
                <div className="flex gap-2">
                  <TextInput
                    value={toolCmd}
                    onChange={(e) => setToolCmd(e.target.value)}
                    placeholder="echo {{input}}"
                    className="font-mono text-xs flex-1"
                  />
                  <Button variant="secondary" size="sm" onClick={handleAddCustomTool} aria-label="Add custom tool">
                    <Plus className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {/* BYOV Cloudinary Storage (3 Variables Only) */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-accent" />
                  <span>BYOV Cloud Storage (Cloudinary — 3 Variables)</span>
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Enter your Cloud Name, API Key, and API Secret. Requests are signed server-side by your local Express server so Explorer, Paint, Notes, Monaco, and Terminal sync automatically.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void handleTestCloud()} disabled={testingCloud}>
                <Plug className="w-3.5 h-3.5" />
                <span>{testingCloud ? 'Testing…' : 'Test Cloud'}</span>
              </Button>
            </div>

            <Toggle
              label="Enable Signed Cloudinary Sync"
              description="Credentials stay in this browser's localStorage and are never hardcoded or logged."
              checked={cloudinaryConfig.enabled}
              onChange={(enabled) => updateCloudinaryConfig({ enabled })}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Cloud Name</span>
                <TextInput
                  value={cloudinaryConfig.cloudName}
                  onChange={(e) => updateCloudinaryConfig({ cloudName: e.target.value })}
                  placeholder="your-cloud-name"
                  className="font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">API Key</span>
                <TextInput
                  value={cloudinaryConfig.apiKey}
                  onChange={(e) => updateCloudinaryConfig({ apiKey: e.target.value })}
                  placeholder="123456789012345"
                  className="font-mono text-xs"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-xs font-medium text-ink-secondary">API Secret</span>
                <TextInput
                  type="password"
                  value={cloudinaryConfig.apiSecret}
                  onChange={(e) => updateCloudinaryConfig({ apiSecret: e.target.value })}
                  placeholder="••••••••••••••••••••••••"
                  className="font-mono text-xs"
                />
              </label>
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink-secondary">Storage Mode</span>
                <CustomSelect
                  value={cloudinaryConfig.storageMode}
                  options={[
                    { value: 'offline', label: 'Offline Only (Device IndexedDB)' },
                    { value: 'both', label: 'Both (Offline + Cloudinary Copy)' },
                    { value: 'cloudinary', label: 'Prefer Cloudinary Cloud' },
                  ]}
                  onChange={(v) => updateCloudinaryConfig({ storageMode: v as StorageMode })}
                />
              </div>
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Default Folder</span>
                <TextInput
                  value={cloudinaryConfig.folder}
                  onChange={(e) => updateCloudinaryConfig({ folder: e.target.value })}
                  placeholder="lapse-ai"
                  className="font-mono text-xs"
                />
              </label>
            </div>

            {cloudMsg && (
              <p className="text-xs font-mono text-ink-secondary bg-canvas border border-line rounded-lg px-3 py-2">
                {cloudMsg}
              </p>
            )}
          </section>

          {/* Attribution Footer */}
          <footer className="pt-4 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-ink-muted">
            <span>A product of Plug-and-Play.org</span>
            <span>Built by Brainiac-Goat-Dev</span>
          </footer>
        </div>
      </div>
    </div>
  );
};
