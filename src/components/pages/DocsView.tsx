import React, { useMemo, useState } from 'react';
import { Check, Copy, PanelLeft, Search } from 'lucide-react';
import { DOCS_SECTIONS } from '../../data/docsContent';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { Button, TextInput } from '../ui/Primitives';

export const DocsView: React.FC = () => {
  const { sidebarOpen, setSidebarOpen, pushToast } = useWorkspaceStore();
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DOCS_SECTIONS;
    return DOCS_SECTIONS.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q) ||
        doc.summary.toLowerCase().includes(q) ||
        doc.body.toLowerCase().includes(q) ||
        doc.keywords.some((k) => k.toLowerCase().includes(q))
    );
  }, [query]);

  const copySnippet = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      pushToast('Copied command snippet', undefined, 'success');
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      pushToast('Copy failed', undefined, 'error');
    }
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
          <h1 className="text-sm font-semibold text-ink">Documentation</h1>
        </div>
        <span className="text-xs text-ink-muted hidden sm:inline">
          Offline Reference Manual
        </span>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="max-w-4xl mx-auto space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight text-ink">
              LapseAI Field Manual
            </h2>
            <p className="text-sm text-ink-secondary max-w-2xl leading-relaxed">
              Guides for Android Termux deployment, localhost binding (127.0.0.1), GGUF quantization
              sizing, voice pipelines, encrypted vaults, and keyboard shortcuts.
            </p>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <TextInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Termux, 127.0.0.1, quantization, shortcuts..."
              aria-label="Search documentation"
              className="h-10 pl-10"
            />
          </div>

          {filtered.length === 0 ? (
            <div className="py-16 text-center rounded-2xl border border-line bg-surface">
              <p className="text-sm font-medium text-ink">No manual entries matched "{query}"</p>
            </div>
          ) : (
            <div className="space-y-4">
              {filtered.map((doc) => (
                <article
                  key={doc.id}
                  className="rounded-2xl border border-line bg-surface p-5 space-y-3"
                >
                  <div>
                    <p className="text-xs text-ink-muted font-medium">{doc.category}</p>
                    <h3 className="text-base font-semibold text-ink mt-0.5">{doc.title}</h3>
                    <p className="text-sm text-ink-secondary mt-1 leading-relaxed">
                      {doc.summary}
                    </p>
                  </div>

                  <p className="text-[13.5px] text-ink/90 leading-relaxed">{doc.body}</p>

                  {doc.codeExample && (
                    <div className="rounded-xl border border-line bg-canvas overflow-hidden">
                      <div className="px-3 py-2 border-b border-line bg-elevated/50 flex items-center justify-between text-[11px] font-mono text-ink-muted">
                        <span>{doc.codeExample.label}</span>
                        <button
                          type="button"
                          onClick={() => void copySnippet(doc.id, doc.codeExample!.code)}
                          className="inline-flex items-center gap-1 hover:text-ink cursor-pointer"
                        >
                          {copiedId === doc.id ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === doc.id ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                      <pre className="p-3.5 overflow-x-auto text-xs font-mono text-ink leading-relaxed">
                        <code>{doc.codeExample.code}</code>
                      </pre>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}

          {/* Attribution Footer */}
          <footer className="pt-6 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-ink-muted">
            <span>A product of Plug-and-Play.org</span>
            <span>Built by Brainiac-Goat-Dev</span>
          </footer>
        </div>
      </div>
    </div>
  );
};
