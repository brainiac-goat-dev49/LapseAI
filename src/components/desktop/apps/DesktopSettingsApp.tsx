import React, { useState } from 'react';
import { Cloud, Monitor, Plug, RotateCcw, ShieldCheck } from 'lucide-react';
import { testCloudinaryConfig } from '../../../services/cloudinary';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import type {
  ContainerDisplayMode,
  DesktopTheme,
  DesktopWallpaper,
  StorageMode,
} from '../../../types/desktop';
import { Button, CustomSelect, TextInput, Toggle } from '../../ui/Primitives';

export const DesktopSettingsApp: React.FC = () => {
  const {
    theme,
    wallpaper,
    displayMode,
    envInfo,
    machines,
    activeMachineId,
    updateActiveMachine,
    setTheme,
    setWallpaper,
    setDisplayMode,
    cloudinaryConfig,
    updateCloudinaryConfig,
    bumpVfs,
  } = useDesktopStore();
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const activeMachine = machines.find((m) => m.id === activeMachineId);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState('');

  const handleTest = async () => {
    setTesting(true);
    const res = await testCloudinaryConfig(cloudinaryConfig);
    setTestMsg(res.message);
    setTesting(false);
    pushToast(res.ok ? 'Cloudinary Authenticated' : 'Check 3 Variables', res.message, res.ok ? 'success' : 'warning');
  };

  return (
    <div className="flex-1 overflow-y-auto bg-canvas text-ink text-xs p-4 space-y-5">
      {/* Appearance & Machine Identity */}
      <section className="rounded-xl border border-line bg-surface p-4 space-y-3.5">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <Monitor className="w-4 h-4 text-accent" />
          <span>XP Container Machine &amp; Display</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[11px] text-ink-secondary">Machine Name</span>
            <TextInput
              value={activeMachine?.name || ''}
              onChange={(e) => updateActiveMachine({ name: e.target.value })}
              placeholder="LapseXP Primary"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-ink-secondary">Hostname</span>
            <TextInput
              value={activeMachine?.hostname || ''}
              onChange={(e) => updateActiveMachine({ hostname: e.target.value })}
              placeholder="lapse-xp-01"
              className="font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {([
            { id: 'xp', label: 'Classic XP Luna', desc: 'Imported Bliss & XP bitmaps' },
            { id: 'forge', label: 'Dark OS Chrome', desc: 'Dark frame + XP app bitmaps' },
          ] as { id: DesktopTheme; label: string; desc: string }[]).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTheme(t.id)}
              className={`p-3 rounded-xl border text-left cursor-pointer ${
                theme === t.id
                  ? 'border-accent bg-accent-soft'
                  : 'border-line bg-canvas hover:border-line-strong'
              }`}
            >
              <div className="font-semibold text-xs">{t.label}</div>
              <div className="text-[11px] text-ink-muted mt-0.5">{t.desc}</div>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-ink-secondary">Wallpaper</span>
            <CustomSelect
              value={wallpaper}
              options={[
                { value: 'bliss', label: 'XP Bliss Meadow (Imported)' },
                { value: 'midnight', label: 'Midnight Horizon' },
                { value: 'slate-grid', label: 'Technical Slate Grid' },
              ]}
              onChange={(v) => setWallpaper(v as DesktopWallpaper)}
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-ink-secondary">
              External Desktop Layout ({envInfo.deviceClass})
            </span>
            <CustomSelect
              value={displayMode}
              options={[
                { value: 'auto', label: `Auto-Detect (${envInfo.recommendedLayout})` },
                { value: 'windowed', label: 'Force Windowed Desktop' },
                { value: 'maximized', label: 'Force Maximized (Phone/Termux)' },
              ]}
              onChange={(v) => setDisplayMode(v as ContainerDisplayMode)}
            />
          </div>
        </div>
      </section>

      {/* 3-Variable Signed Cloudinary BYOV */}
      <section className="rounded-xl border border-line bg-surface p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Cloud className="w-4 h-4 text-sky-500" />
            <span>Cloudinary BYOV (3 Variables)</span>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void handleTest()} disabled={testing}>
            <Plug className="w-3.5 h-3.5" />
            <span>{testing ? 'Testing…' : 'Test Sync'}</span>
          </Button>
        </div>

        <p className="text-[11px] text-ink-muted flex items-start gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
          <span>
            Enter just your Cloud Name, API Key, and API Secret. Values stay in localStorage and are signed server-side per request by the local Express backend — never hardcoded or logged.
          </span>
        </p>

        <Toggle
          label="Enable Signed Cloudinary Sync"
          description="Sync Files, Browser screenshots, Paint PNGs, Notes, Monaco Editor & Terminal uploads."
          checked={cloudinaryConfig.enabled}
          onChange={(enabled) => updateCloudinaryConfig({ enabled })}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-ink-secondary">Storage Mode</span>
            <CustomSelect
              value={cloudinaryConfig.storageMode}
              options={[
                { value: 'offline', label: 'Offline Only (Device IndexedDB)' },
                { value: 'both', label: 'Both (Offline + Cloudinary Sync)' },
                { value: 'cloudinary', label: 'Prefer Cloudinary Cloud' },
              ]}
              onChange={(v) => updateCloudinaryConfig({ storageMode: v as StorageMode })}
            />
          </div>
          <label className="space-y-1">
            <span className="text-[11px] text-ink-secondary">Default Folder</span>
            <TextInput
              value={cloudinaryConfig.folder}
              onChange={(e) => updateCloudinaryConfig({ folder: e.target.value })}
              placeholder="lapse-ai"
              className="font-mono text-xs"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="text-[11px] text-ink-secondary">1. Cloud Name</span>
            <TextInput
              value={cloudinaryConfig.cloudName}
              onChange={(e) => updateCloudinaryConfig({ cloudName: e.target.value })}
              placeholder="dxyz123abc"
              className="font-mono text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-ink-secondary">2. API Key</span>
            <TextInput
              value={cloudinaryConfig.apiKey}
              onChange={(e) => updateCloudinaryConfig({ apiKey: e.target.value })}
              placeholder="123456789012345"
              className="font-mono text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-ink-secondary">3. API Secret</span>
            <TextInput
              type="password"
              value={cloudinaryConfig.apiSecret}
              onChange={(e) => updateCloudinaryConfig({ apiSecret: e.target.value })}
              placeholder="••••••••••••"
              className="font-mono text-xs"
            />
          </label>
        </div>

        {testMsg && (
          <p className="text-[11px] font-mono bg-canvas border border-line rounded-lg px-3 py-2 text-ink-secondary">
            {testMsg}
          </p>
        )}
      </section>

      {/* Reset Container */}
      <section className="rounded-xl border border-rose-500/25 bg-surface p-4 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-xs">Reset Container Disk</h3>
          <p className="text-[11px] text-ink-muted">Restore starter files under /home/user and /srv/site.</p>
        </div>
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            void desktopVfs.resetAll().then(() => {
              bumpVfs();
              pushToast('Container reset', 'Starter desktop files restored.', 'info');
            });
          }}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset</span>
        </Button>
      </section>
    </div>
  );
};
