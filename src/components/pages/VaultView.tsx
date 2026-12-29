import React, { useRef, useState } from 'react';
import {
  Cloud,
  Download,
  ExternalLink,
  FileArchive,
  KeyRound,
  PanelLeft,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { desktopVfs } from '../../services/containerVfs';
import { useDesktopStore } from '../../store/useDesktopStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { fmtBytes } from '../../utils/desktopLogic';
import { ConfirmDialog } from '../ui/Modal';
import { Button, TextInput } from '../ui/Primitives';

export const VaultView: React.FC = () => {
  const {
    settings,
    updateSettings,
    threads,
    projects,
    installedModelIds,
    downloadedVoiceModelIds,
    exportVault,
    importVault,
    resetWorkspace,
    sidebarOpen,
    setSidebarOpen,
    pushToast,
  } = useWorkspaceStore();

  const {
    packages,
    cloudinaryAssets,
    cloudinaryConfig,
    removeCloudinaryAsset,
  } = useDesktopStore();
  const [encryptPassphrase, setEncryptPassphrase] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleExportContainerZip = async () => {
    await desktopVfs.init();
    const count = await desktopVfs.downloadZipToDevice('/');
    pushToast('Container Saved to Phone', `Exported ${count} files & installed packages as ZIP.`, 'success');
  };

  const triggerDownload = (json: string, fileName: string) => {
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPlain = async () => {
    const payload = await exportVault();
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `lapse-ai-backup-${new Date().toISOString().slice(0, 10)}.json`
    );
    pushToast('Exported Local Vault', 'Plaintext JSON archive saved.', 'success');
  };

  const handleExportEncrypted = async () => {
    if (encryptPassphrase.trim().length < 4) {
      pushToast('Passphrase required', 'Enter at least 4 characters to encrypt.', 'warning');
      return;
    }
    const payload = await exportVault(encryptPassphrase.trim());
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `lapse-ai-encrypted-${new Date().toISOString().slice(0, 10)}.json`
    );
    setEncryptPassphrase('');
    pushToast('Encrypted Backup Created', 'Protected with PBKDF2 + AES-256-GCM.', 'success');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    const res = await importVault(raw, importPassphrase);
    pushToast(res.ok ? 'Vault Restored' : 'Import Failed', res.message, res.ok ? 'success' : 'error');
    setImportPassphrase('');
    e.target.value = '';
  };

  const totalMessages = threads.reduce((sum, t) => sum + t.messages.length, 0);
  const totalFiles = projects.reduce((sum, p) => sum + p.files.length, 0);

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
          <h1 className="text-sm font-semibold text-ink">Account & Local Data Vault</h1>
        </div>
        <span className="text-xs text-ink-muted">100% Offline Profile</span>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Local Profile Card */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-5">
            <div className="flex items-center gap-4">
              <img
                src={settings.userAvatar}
                alt={settings.userName}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-2xl object-cover border border-line shrink-0"
              />
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-ink truncate">{settings.userName}</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  {settings.userRole} · {settings.deviceProfile}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-line">
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Display Name</span>
                <TextInput
                  value={settings.userName}
                  onChange={(e) => updateSettings({ userName: e.target.value })}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-ink-secondary">Device Profile</span>
                <TextInput
                  value={settings.deviceProfile}
                  onChange={(e) => updateSettings({ deviceProfile: e.target.value })}
                />
              </label>
            </div>
          </section>

          {/* Local Storage Summary */}
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Chats', value: threads.length },
              { label: 'Messages', value: totalMessages },
              { label: 'Voice Models', value: downloadedVoiceModelIds.length },
              { label: 'Project Files', value: totalFiles },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-line bg-surface px-4 py-3.5"
              >
                <p className="text-xs text-ink-muted">{stat.label}</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-ink mt-1">
                  {stat.value}
                </p>
              </div>
            ))}
          </section>

          {/* Export / Encrypted Backup */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-accent shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-ink">Export & Encrypted Backup</h2>
                <p className="text-xs text-ink-muted mt-0.5 leading-relaxed">
                  Includes {threads.length} thread(s), {downloadedVoiceModelIds.length} downloaded voice model(s),{' '}
                  {installedModelIds.length} installed model registration(s), custom prompts, and project files.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <Button variant="secondary" size="md" onClick={() => void handleExportPlain()}>
                <Download className="w-4 h-4" />
                <span>Export JSON Archive</span>
              </Button>
              <Button variant="secondary" size="md" onClick={() => void handleExportContainerZip()}>
                <FileArchive className="w-4 h-4" />
                <span>Save Desktop &amp; Packages (ZIP to Phone)</span>
              </Button>
            </div>

            <div className="pt-3 border-t border-line space-y-2.5">
              <p className="text-xs font-medium text-ink-secondary">
                Create AES-256-GCM Encrypted Backup
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <TextInput
                  type="password"
                  value={encryptPassphrase}
                  onChange={(e) => setEncryptPassphrase(e.target.value)}
                  placeholder="Enter encryption passphrase"
                  aria-label="Backup encryption passphrase"
                  className="flex-1"
                />
                <Button variant="primary" size="md" onClick={() => void handleExportEncrypted()}>
                  <KeyRound className="w-4 h-4" />
                  <span>Encrypted Backup</span>
                </Button>
              </div>
            </div>
          </section>

          {/* Import */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink">Restore from Local Backup</h2>
            <p className="text-xs text-ink-muted">
              Select a LapseAI JSON file. If encrypted, enter its passphrase first.
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <TextInput
                type="password"
                value={importPassphrase}
                onChange={(e) => setImportPassphrase(e.target.value)}
                placeholder="Passphrase (only for encrypted files)"
                aria-label="Import decryption passphrase"
                className="flex-1"
              />
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
              <Button variant="secondary" size="md" onClick={() => fileRef.current?.click()}>
                <Upload className="w-4 h-4" />
                <span>Import File</span>
              </Button>
            </div>
          </section>

          {/* Cloudinary BYOV Asset Index */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                <Cloud className="w-4 h-4 text-sky-500" />
                <span>Cloudinary BYOV Saved Assets</span>
              </h2>
              <span className="text-xs font-mono text-ink-muted">
                {cloudinaryConfig.enabled && cloudinaryConfig.cloudName
                  ? cloudinaryConfig.cloudName
                  : 'Offline Mode'}
              </span>
            </div>
            <p className="text-xs text-ink-muted">
              Files uploaded from Desktop Files, Terminal (<span className="font-mono">upload</span>), Editor, or Paint appear here. Installed npm packages cached offline: <span className="font-mono">{packages.length}</span>.
            </p>
            {cloudinaryAssets.length === 0 ? (
              <p className="text-xs text-ink-muted py-2">No cloud assets uploaded yet.</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {cloudinaryAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-line bg-canvas text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{asset.originalFilename}</div>
                      <div className="text-[11px] font-mono text-ink-muted truncate">
                        {asset.publicId} · {fmtBytes(asset.bytes)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={asset.secureUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded hover:bg-elevated text-accent"
                        aria-label={`Open ${asset.originalFilename}`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => removeCloudinaryAsset(asset.id)}
                        className="p-1.5 rounded hover:bg-rose-500/15 text-rose-500 cursor-pointer"
                        aria-label={`Remove ${asset.originalFilename} from local list`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Reset */}
          <section className="rounded-2xl border border-rose-500/25 bg-surface p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-ink">Reset Local Storage</h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Clear IndexedDB records and restore default workspace examples.
              </p>
            </div>
            <Button variant="danger" size="sm" onClick={() => setResetOpen(true)}>
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Workspace</span>
            </Button>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={() => void resetWorkspace()}
        title="Reset Entire Local Workspace?"
        description="This permanently clears your local IndexedDB history, downloaded voice models, and edited files unless you exported a backup first."
        confirmLabel="Reset Everything"
        destructive
      />
    </div>
  );
};
