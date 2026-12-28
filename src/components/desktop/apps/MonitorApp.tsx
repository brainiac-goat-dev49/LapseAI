import React, { useEffect, useState } from 'react';
import { Globe, Play, Square, Wifi, WifiOff } from 'lucide-react';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { fmtBytes } from '../../../utils/desktopLogic';

export const MonitorApp: React.FC = () => {
  const {
    windows,
    servers,
    startServer,
    stopServer,
    packages,
    isOnline,
    cloudinaryConfig,
    cloudinaryAssets,
    openApp,
    vfsVersion,
    envInfo,
    displayMode,
    events,
  } = useDesktopStore();
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);

  useEffect(() => {
    void navigator.storage?.estimate?.().then((est) => {
      if (est) {
        setQuota({ usage: est.usage || 0, quota: est.quota || 0 });
      }
    });
  }, [vfsVersion]);

  return (
    <div className="flex-1 overflow-y-auto bg-canvas text-ink text-xs p-4 space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="text-[11px] text-ink-muted">VFS Files</div>
          <div className="text-lg font-mono font-semibold tabular-nums mt-0.5">
            {desktopVfs.usage.files}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="text-[11px] text-ink-muted">VFS Disk Used</div>
          <div className="text-lg font-mono font-semibold tabular-nums mt-0.5">
            {fmtBytes(desktopVfs.usage.bytes)}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="text-[11px] text-ink-muted">npm Packages</div>
          <div className="text-lg font-mono font-semibold tabular-nums mt-0.5">
            {packages.length}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="text-[11px] text-ink-muted">Network</div>
          <div className="text-sm font-semibold mt-1 flex items-center gap-1.5">
            {isOnline ? (
              <>
                <Wifi className="w-4 h-4 text-emerald-500" />
                <span>Online</span>
              </>
            ) : (
              <>
                <WifiOff className="w-4 h-4 text-amber-500" />
                <span>Offline</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Browser Storage Quota */}
      <section className="rounded-xl border border-line bg-surface p-3.5 space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-ink">Device Storage (IndexedDB)</h3>
          <span className="font-mono text-[11px] text-ink-muted tabular-nums">
            {quota ? `${fmtBytes(quota.usage)} / ${fmtBytes(quota.quota)}` : 'Estimating…'}
          </span>
        </div>
        <div className="h-2 rounded-full bg-canvas overflow-hidden">
          <div
            className="h-full bg-accent rounded-full transition-all"
            style={{
              width: quota?.quota ? `${Math.min(100, Math.max(2, (quota.usage / quota.quota) * 100))}%` : '4%',
            }}
          />
        </div>
      </section>

      {/* Active Servers */}
      <section className="rounded-xl border border-line bg-surface p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-ink">Container Web Servers</h3>
          <button
            type="button"
            onClick={() => startServer('/srv/site', 8080)}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 text-[11px] cursor-pointer"
          >
            <Play className="w-3 h-3 text-emerald-500" />
            <span>Start :8080</span>
          </button>
        </div>
        {servers.length === 0 ? (
          <p className="text-ink-muted text-[11px]">No active servers.</p>
        ) : (
          <div className="space-y-1.5">
            {servers.map((srv) => (
              <div
                key={srv.port}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-line bg-canvas"
              >
                <div className="font-mono text-[11px]">
                  <span className="text-emerald-500 font-semibold">:{srv.port}</span> → {srv.root}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openApp('browser', { url: `http://localhost:${srv.port}` })}
                    className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
                  >
                    <Globe className="w-3 h-3" />
                    <span>Open</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => stopServer(srv.port)}
                    className="p-1 rounded hover:bg-rose-500/15 text-rose-500 cursor-pointer"
                    aria-label={`Stop port ${srv.port}`}
                  >
                    <Square className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Open Windows & BYOV */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl border border-line bg-surface p-3.5 space-y-2">
          <h3 className="font-semibold text-ink">Running Desktop Apps ({windows.length})</h3>
          <div className="space-y-1">
            {windows.map((w) => (
              <div key={w.id} className="flex items-center justify-between text-[11px] font-mono">
                <span className="truncate">{w.title}</span>
                <span className="text-ink-muted">{w.minimized ? 'minimized' : 'active'}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3.5 space-y-1.5">
          <h3 className="font-semibold text-ink">Cloudinary BYOV Status</h3>
          <p className="text-[11px] text-ink-muted">
            Mode: <span className="font-mono text-ink">{cloudinaryConfig.storageMode}</span>
          </p>
          <p className="text-[11px] text-ink-muted">
            Cloud: <span className="font-mono text-ink">{cloudinaryConfig.cloudName || 'Not set'}</span>
          </p>
          <p className="text-[11px] text-ink-muted">
            Signed Keys: <span className="font-mono text-ink">{cloudinaryConfig.apiKey && cloudinaryConfig.apiSecret ? 'Configured (3/3)' : 'Incomplete'}</span>
          </p>
          <p className="text-[11px] text-ink-muted">
            Synced Assets: <span className="font-mono text-ink">{cloudinaryAssets.length}</span>
          </p>
        </div>
      </section>

      {/* External Desktop / Environment Detection */}
      <section className="rounded-xl border border-line bg-surface p-3.5 space-y-2">
        <h3 className="font-semibold text-ink">External Desktop &amp; Device Detection</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
          <div className="p-2 rounded bg-canvas border border-line">
            <div className="text-ink-muted">Class</div>
            <div className="text-ink font-semibold">{envInfo.deviceClass}</div>
          </div>
          <div className="p-2 rounded bg-canvas border border-line">
            <div className="text-ink-muted">Viewport</div>
            <div className="text-ink font-semibold">{envInfo.viewportWidth}×{envInfo.viewportHeight}</div>
          </div>
          <div className="p-2 rounded bg-canvas border border-line">
            <div className="text-ink-muted">Pointer</div>
            <div className="text-ink font-semibold">{envInfo.pointerType} ({envInfo.touchCapable ? 'touch' : 'mouse'})</div>
          </div>
          <div className="p-2 rounded bg-canvas border border-line">
            <div className="text-ink-muted">Layout Mode</div>
            <div className="text-ink font-semibold">{displayMode} → {envInfo.recommendedLayout}</div>
          </div>
        </div>
        <p className="text-[10px] font-mono text-ink-muted">
          PWA Standalone: {String(envInfo.standalonePwa)} · Fullscreen API: {String(envInfo.fullscreenSupported)} · Android/Termux: {String(envInfo.isTermuxLikely)}
        </p>
      </section>

      {/* Event Log */}
      <section className="rounded-xl border border-line bg-surface p-3.5 space-y-2">
        <h3 className="font-semibold text-ink">Container Event Log ({events.length})</h3>
        <div className="max-h-36 overflow-y-auto space-y-1 font-mono text-[10.5px]">
          {events.slice(0, 20).map((ev) => (
            <div key={ev.id} className="flex items-start gap-2 border-b border-line/50 pb-1">
              <span className="text-ink-muted shrink-0">[{ev.source}]</span>
              <span className={ev.level === 'error' ? 'text-rose-500' : ev.level === 'warn' ? 'text-amber-500' : 'text-ink-secondary'}>
                {ev.message}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
