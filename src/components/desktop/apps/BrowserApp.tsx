import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Plus,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
  Save,
} from 'lucide-react';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import type { BrowserTab } from '../../../types/desktop';
import { resolveRef } from '../../../utils/desktopLogic';

interface Props {
  initialUrl?: string;
}

function buildLocalSrcDoc(filePath: string, rootHint?: string): { html: string; title: string } {
  if (!desktopVfs.isFile(filePath)) {
    return {
      title: 'Not found',
      html: `<!doctype html><html><body style="font-family:system-ui;padding:32px;background:#0f172a;color:#e2e8f0"><h2>404 — File not found</h2><p>Could not find <code>${filePath}</code> in the container filesystem.</p></body></html>`,
    };
  }
  let raw = desktopVfs.readText(filePath);
  const titleMatch = raw.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : filePath.split('/').pop() || 'Page';

  // Inline local <link rel="stylesheet" href="...">
  raw = raw.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (full, href) => {
      const target = resolveRef(desktopVfs, filePath, href, rootHint);
      if (target && desktopVfs.isFile(target)) {
        return `<style>\n${desktopVfs.readText(target)}\n</style>`;
      }
      return full;
    }
  );

  // Inline local <script src="..."></script>
  raw = raw.replace(
    /<script\b([^>]*)src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (full, _attrs, src) => {
      const target = resolveRef(desktopVfs, filePath, src, rootHint);
      if (target && desktopVfs.isFile(target)) {
        return `<script>\n${desktopVfs.readText(target)}\n</script>`;
      }
      return full;
    }
  );

  // Inline local <img src="..."> as data URLs
  raw = raw.replace(
    /(<img\b[^>]*src=["'])([^"']+)(["'])/gi,
    (full, pre, src, post) => {
      const target = resolveRef(desktopVfs, filePath, src, rootHint);
      if (target && desktopVfs.isFile(target)) {
        const dataUrl = desktopVfs.readDataUrl(target);
        if (dataUrl) return `${pre}${dataUrl}${post}`;
      }
      return full;
    }
  );

  return { html: raw, title };
}

export const BrowserApp: React.FC<Props> = ({ initialUrl = 'http://localhost:8080' }) => {
  const { servers, vfsVersion, isOnline } = useDesktopStore();
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [tabs, setTabs] = useState<BrowserTab[]>([
    {
      id: 'tab-1',
      title: 'Local Container Site',
      url: initialUrl,
      history: [initialUrl],
      historyIndex: 0,
      zoom: 1,
    },
  ]);
  const [activeId, setActiveId] = useState('tab-1');
  const [addr, setAddr] = useState(initialUrl);
  const [reloadKey, setReloadKey] = useState(0);
  const [proxyState, setProxyState] = useState<{
    loading: boolean;
    url: string;
    html?: string;
    title?: string;
    error?: string;
  }>({ loading: false, url: '' });

  const activeTab = tabs.find((t) => t.id === activeId) || tabs[0];

  const navigate = (rawUrl: string) => {
    const url = rawUrl.trim();
    if (!url) return;
    setAddr(url);
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeTab.id) return t;
        const sliced = t.history.slice(0, t.historyIndex + 1);
        sliced.push(url);
        return { ...t, url, history: sliced, historyIndex: sliced.length - 1 };
      })
    );
    setReloadKey((k) => k + 1);
  };

  const resolvedView = useMemo(() => {
    void vfsVersion;
    void reloadKey;
    const u = activeTab.url;
    if (u.startsWith('vfs://')) {
      const path = u.slice('vfs://'.length);
      return { kind: 'srcdoc' as const, ...buildLocalSrcDoc(path) };
    }
    const localMatch = /^https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)(\/.*)?$/i.exec(u);
    if (localMatch) {
      const port = parseInt(localMatch[1], 10);
      const sub = localMatch[2] || '/index.html';
      const srv = servers.find((s) => s.port === port);
      if (srv) {
        const cleaned = sub === '/' ? '/index.html' : sub;
        const full = `${srv.root.replace(/\/$/, '')}${cleaned.startsWith('/') ? '' : '/'}${cleaned}`;
        return { kind: 'srcdoc' as const, ...buildLocalSrcDoc(full, srv.root) };
      }
      return {
        kind: 'srcdoc' as const,
        title: `No server on :${port}`,
        html: `<!doctype html><html><body style="font-family:system-ui;padding:32px;background:#0f172a;color:#e2e8f0"><h2>No server listening on port ${port}</h2><p>Run <code>serve /srv/site ${port}</code> in Terminal to start it.</p></body></html>`,
      };
    }
    return { kind: 'external' as const, url: /^https?:\/\//i.test(u) ? u : `https://${u}` };
  }, [activeTab.url, reloadKey, servers, vfsVersion]);

  useEffect(() => {
    if (resolvedView.kind !== 'external' || !isOnline) {
      setProxyState({ loading: false, url: '' });
      return;
    }
    const targetUrl = resolvedView.url;
    let cancelled = false;
    setProxyState({ loading: true, url: targetUrl });

    fetch(`/api/proxy?url=${encodeURIComponent(targetUrl)}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          html?: string;
          title?: string;
          error?: string;
          finalUrl?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.html) {
          setProxyState({
            loading: false,
            url: targetUrl,
            error: data.error || `Proxy returned HTTP ${res.status}`,
          });
          return;
        }
        setProxyState({
          loading: false,
          url: targetUrl,
          html: data.html,
          title: data.title || targetUrl,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setProxyState({
          loading: false,
          url: targetUrl,
          error: err instanceof Error ? err.message : 'Unable to reach local proxy',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedView, isOnline, reloadKey]);

  const addTab = () => {
    const id = `tab-${Date.now().toString(36)}`;
    const url = 'http://localhost:8080';
    setTabs((prev) => [
      ...prev,
      { id, title: 'New Tab', url, history: [url], historyIndex: 0, zoom: 1 },
    ]);
    setActiveId(id);
    setAddr(url);
  };

  const closeTab = (id: string) => {
    if (tabs.length === 1) return;
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeId === id) {
      setActiveId(next[0].id);
      setAddr(next[0].url);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas text-ink text-xs">
      {/* Tab Strip */}
      <div className="shrink-0 flex items-center gap-1 px-2 pt-1.5 bg-surface border-b border-line overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeTab.id;
          return (
            <div
              key={tab.id}
              onClick={() => {
                setActiveId(tab.id);
                setAddr(tab.url);
              }}
              className={`group flex items-center gap-2 px-2.5 py-1.5 rounded-t-lg border border-b-0 max-w-[180px] cursor-pointer ${
                active
                  ? 'bg-canvas border-line text-ink font-medium'
                  : 'bg-elevated/40 border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <span className="truncate text-[11px]">{tab.url.replace(/^https?:\/\//, '')}</span>
              {tabs.length > 1 && (
                <button
                  type="button"
                  aria-label="Close tab"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={addTab}
          aria-label="New tab"
          className="p-1.5 mb-0.5 rounded hover:bg-elevated text-ink-muted cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Address Bar */}
      <div className="shrink-0 flex items-center gap-1.5 px-2 py-1.5 border-b border-line bg-surface">
        <button
          type="button"
          disabled={activeTab.historyIndex <= 0}
          onClick={() => {
            const idx = activeTab.historyIndex - 1;
            const url = activeTab.history[idx];
            setAddr(url);
            setTabs((p) => p.map((t) => (t.id === activeTab.id ? { ...t, url, historyIndex: idx } : t)));
          }}
          className="p-1 rounded hover:bg-elevated disabled:opacity-35 cursor-pointer"
          aria-label="Back"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={activeTab.historyIndex >= activeTab.history.length - 1}
          onClick={() => {
            const idx = activeTab.historyIndex + 1;
            const url = activeTab.history[idx];
            setAddr(url);
            setTabs((p) => p.map((t) => (t.id === activeTab.id ? { ...t, url, historyIndex: idx } : t)));
          }}
          className="p-1 rounded hover:bg-elevated disabled:opacity-35 cursor-pointer"
          aria-label="Forward"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="p-1 rounded hover:bg-elevated cursor-pointer"
          aria-label="Reload"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(addr);
          }}
          className="flex-1 min-w-0"
        >
          <input
            type="text"
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            placeholder="http://localhost:8080 or vfs:///srv/site/index.html"
            aria-label="Browser URL"
            className="w-full h-7 px-2.5 rounded border border-line bg-canvas font-mono text-[11px] focus:outline-none focus:border-accent"
          />
        </form>

        <button
          type="button"
          onClick={() =>
            setTabs((p) =>
              p.map((t) => (t.id === activeTab.id ? { ...t, zoom: Math.max(0.6, +(t.zoom - 0.1).toFixed(1)) } : t))
            )
          }
          className="p-1 rounded hover:bg-elevated cursor-pointer"
          aria-label="Zoom out"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            setTabs((p) =>
              p.map((t) => (t.id === activeTab.id ? { ...t, zoom: Math.min(1.6, +(t.zoom + 0.1).toFixed(1)) } : t))
            )
          }
          className="p-1 rounded hover:bg-elevated cursor-pointer"
          aria-label="Zoom in"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Bookmarks Bar */}
      <div className="shrink-0 flex items-center gap-2 px-2.5 py-1 border-b border-line bg-elevated/30 text-[11px] overflow-x-auto">
        {servers.map((s) => (
          <button
            key={s.port}
            type="button"
            onClick={() => navigate(`http://localhost:${s.port}`)}
            className="shrink-0 px-2 py-0.5 rounded hover:bg-elevated text-accent font-mono cursor-pointer"
          >
            localhost:{s.port}
          </button>
        ))}
        <button
          type="button"
          onClick={() => navigate('vfs:///srv/site/index.html')}
          className="shrink-0 px-2 py-0.5 rounded hover:bg-elevated text-ink-secondary cursor-pointer"
        >
          /srv/site
        </button>
        <span className="ml-auto text-[10px] font-mono text-ink-muted shrink-0">
          {isOnline ? 'Online' : 'Offline'} · {Math.round(activeTab.zoom * 100)}%
        </span>
      </div>

      {/* Viewport */}
      <div className="flex-1 min-h-0 bg-white overflow-hidden">
        {resolvedView.kind === 'srcdoc' ? (
          <iframe
            key={`${activeTab.id}-${reloadKey}`}
            title={resolvedView.title}
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={resolvedView.html}
            style={{
              width: `${100 / activeTab.zoom}%`,
              height: `${100 / activeTab.zoom}%`,
              transform: `scale(${activeTab.zoom})`,
              transformOrigin: 'top left',
            }}
            className="border-0 bg-white"
          />
        ) : !isOnline ? (
          <div className="h-full flex items-center justify-center p-6 bg-canvas text-ink">
            <div className="max-w-sm text-center space-y-2">
              <p className="font-semibold text-sm">You are offline</p>
              <p className="text-xs text-ink-muted">
                Local container sites like <span className="font-mono">http://localhost:8080</span> still work offline.
              </p>
            </div>
          </div>
        ) : (
          <div className="h-full flex flex-col">
            <div className="px-3 py-1.5 bg-surface border-b border-line text-[11px] text-ink-muted flex items-center justify-between gap-2">
              <span className="truncate">
                {proxyState.loading
                  ? `Fetching ${resolvedView.url} via local proxy…`
                  : proxyState.error
                  ? `Proxy error: ${proxyState.error}`
                  : `Proxied read-only view (scripts stripped for safety)`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {proxyState.html && (
                  <button
                    type="button"
                    onClick={() => {
                      const slug = resolvedView.url
                        .replace(/^https?:\/\//i, '')
                        .replace(/[^a-z0-9]+/gi, '-')
                        .slice(0, 32);
                      const dest = `/home/user/documents/${slug || 'page'}.html`;
                      void desktopVfs.write(dest, proxyState.html || '').then(() => {
                        pushToast('Saved page offline', dest, 'success');
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-line hover:bg-elevated text-ink cursor-pointer"
                  >
                    <Save className="w-3 h-3" /> Save
                  </button>
                )}
                <a
                  href={resolvedView.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 underline text-accent shrink-0"
                >
                  Open externally <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
            {proxyState.loading ? (
              <div className="flex-1 flex items-center justify-center bg-canvas text-ink-muted text-xs">
                Loading proxied snapshot…
              </div>
            ) : proxyState.error ? (
              <div className="flex-1 flex items-center justify-center p-6 bg-canvas text-ink">
                <div className="max-w-sm text-center space-y-2">
                  <p className="font-semibold text-sm">Could not load page via proxy</p>
                  <p className="text-xs text-ink-muted">{proxyState.error}</p>
                  <a
                    href={resolvedView.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-accent underline text-xs"
                  >
                    Open in new tab <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            ) : (
              <iframe
                key={`${activeTab.id}-${reloadKey}-proxy`}
                title={proxyState.title || resolvedView.url}
                srcDoc={proxyState.html || ''}
                sandbox=""
                style={{
                  width: `${100 / activeTab.zoom}%`,
                  height: `${100 / activeTab.zoom}%`,
                  transform: `scale(${activeTab.zoom})`,
                  transformOrigin: 'top left',
                }}
                className="flex-1 border-0 bg-white"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
};
