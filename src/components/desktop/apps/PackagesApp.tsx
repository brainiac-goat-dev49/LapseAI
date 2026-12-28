import React, { useState } from 'react';
import { Download, Package, Plus, Trash2 } from 'lucide-react';
import { desktopVfs } from '../../../services/containerVfs';
import { ContainerPackageManager } from '../../../services/packageManager';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { fmtBytes } from '../../../utils/desktopLogic';

const SUGGESTED = ['is-even', 'is-odd', 'ms', 'tiny-invariant', 'lodash-es'];
const pm = new ContainerPackageManager(desktopVfs);

export const PackagesApp: React.FC = () => {
  const { packages, refreshPackages, isOnline } = useDesktopStore();
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);

  const handleInstall = async (spec: string) => {
    const clean = spec.trim();
    if (!clean || busy) return;
    setBusy(true);
    setLogs([`Installing ${clean}…`]);
    try {
      await pm.install([clean], (m) => setLogs((prev) => [...prev, m]));
      refreshPackages();
      setQuery('');
      pushToast('Package installed offline', `${clean} persisted in /node_modules`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLogs((prev) => [...prev, `Error: ${msg}`]);
      pushToast('Install failed', msg, 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (name: string) => {
    await pm.remove([name]);
    refreshPackages();
    pushToast('Removed package', name, 'info');
  };

  const handleExportModules = async () => {
    if (packages.length === 0) {
      pushToast('No packages yet', 'Install a package first to export.', 'info');
      return;
    }
    const count = await desktopVfs.downloadZipToDevice('/node_modules', 'forge-node-modules.zip');
    pushToast('Saved to phone/device', `Exported ${count} package files as ZIP.`, 'success');
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas text-ink text-xs p-3 gap-3 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink flex items-center gap-1.5">
            <Package className="w-4 h-4 text-accent" />
            <span>Offline Package Manager (npm)</span>
          </h2>
          <p className="text-[11px] text-ink-muted mt-0.5">
            Installs real npm packages into IndexedDB <span className="font-mono">/node_modules</span> — stays saved on your phone &amp; works offline.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleExportModules()}
          className="px-2.5 py-1.5 rounded-lg border border-line bg-surface hover:bg-elevated flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export ZIP to Phone</span>
        </button>
      </div>

      {/* Install Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleInstall(query);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          disabled={busy}
          placeholder="Package name (e.g. lodash, ms, is-even, chalk@4)"
          className="flex-1 h-9 px-3 rounded-lg border border-line bg-surface font-mono text-xs focus:outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={busy || !query.trim()}
          className="h-9 px-3.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 text-white font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{busy ? 'Installing…' : 'Install'}</span>
        </button>
      </form>

      {/* Suggestions */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-ink-muted">Quick install:</span>
        {SUGGESTED.map((pkg) => (
          <button
            key={pkg}
            type="button"
            disabled={busy || !isOnline}
            onClick={() => void handleInstall(pkg)}
            className="px-2 py-0.5 rounded border border-line bg-surface hover:bg-elevated disabled:opacity-40 font-mono text-[11px] cursor-pointer"
          >
            {pkg}
          </button>
        ))}
        {!isOnline && (
          <span className="text-[11px] text-amber-500 ml-auto">Offline — showing cached packages</span>
        )}
      </div>

      {/* Log output */}
      {logs.length > 0 && (
        <div className="rounded-lg bg-[#0d1016] text-emerald-300 font-mono text-[11px] p-2.5 max-h-28 overflow-y-auto whitespace-pre-wrap">
          {logs.join('\n')}
        </div>
      )}

      {/* Installed Packages Table */}
      <div className="flex-1 rounded-xl border border-line bg-surface overflow-y-auto min-h-[140px]">
        {packages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center text-ink-muted gap-1">
            <p className="font-medium text-ink-secondary">No npm packages installed yet</p>
            <p className="text-[11px]">
              Install one above or run <span className="font-mono">npm install is-even</span> in Terminal.
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line text-[11px] text-ink-muted">
                <th className="py-2 px-3 font-medium">Package</th>
                <th className="py-2 px-3 font-medium">Version</th>
                <th className="py-2 px-3 font-medium text-right">Size</th>
                <th className="py-2 px-3 font-medium w-16 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {packages.map((pkg) => (
                <tr key={pkg.name} className="border-b border-line/60 hover:bg-elevated/40">
                  <td className="py-2 px-3 font-mono font-medium">{pkg.name}</td>
                  <td className="py-2 px-3 font-mono text-ink-muted tabular-nums">{pkg.version}</td>
                  <td className="py-2 px-3 font-mono text-right text-ink-muted tabular-nums">
                    {fmtBytes(pkg.bytes || 0)}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => void handleRemove(pkg.name)}
                      aria-label={`Remove ${pkg.name}`}
                      className="p-1 rounded hover:bg-rose-500/15 text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
