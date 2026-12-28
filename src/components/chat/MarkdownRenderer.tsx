import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import { Check, ChevronDown, Code2, Copy, Download, Globe } from 'lucide-react';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useDesktopStore } from '../../store/useDesktopStore';
import { desktopVfs } from '../../services/containerVfs';
import { ChartBlock } from './ChartBlock';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('js', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('ts', typescript);
hljs.registerLanguage('python', python);
hljs.registerLanguage('py', python);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sh', bash);
hljs.registerLanguage('html', xml);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('json', json);

interface CodeBlockProps {
  language: string;
  code: string;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<'code' | 'preview' | 'edit'>('code');
  const [draft, setDraft] = useState(code);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const setActivePage = useWorkspaceStore((s) => s.setActivePage);

  const langLower = (language || '').toLowerCase();
  const canPreview = ['html', 'xml', 'svg', 'css', 'javascript', 'js'].includes(langLower);
  const isHtmlPreviewable = ['html', 'svg'].includes(langLower);

  const highlighted = useMemo(() => {
    try {
      if (language && hljs.getLanguage(language)) {
        return hljs.highlight(draft, { language }).value;
      }
      return hljs.highlightAuto(draft).value;
    } catch {
      return draft.replace(/</g, '&lt;');
    }
  }, [draft, language]);

  const previewSrcDoc = useMemo(() => {
    if (langLower === 'html' || langLower === 'xml' || langLower === 'svg') return draft;
    if (langLower === 'css') {
      return `<!doctype html><html><head><style>${draft}</style></head><body style="font-family:system-ui;padding:24px"><div class="card"><h3>CSS Preview</h3><p>Edit the stylesheet in the Edit tab.</p><button>Button</button></div></body></html>`;
    }
    return `<!doctype html><html><body style="font-family:ui-monospace,monospace;padding:16px;background:#0f172a;color:#e2e8f0"><pre id="out"></pre><script>const out=document.getElementById('out');const log=(...a)=>{out.textContent+=a.map(x=>typeof x==='object'?JSON.stringify(x,null,2):String(x)).join(' ')+'\\n'};console.log=log;try{${draft}}catch(e){log('Error:',e.message)}</script></body></html>`;
  }, [draft, langLower]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      pushToast('Copied code snippet', language || 'text', 'success');
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      pushToast('Copy failed', 'Clipboard unavailable.', 'error');
    }
  };

  const handleDownload = () => {
    const extMap: Record<string, string> = {
      javascript: 'js',
      typescript: 'ts',
      python: 'py',
      bash: 'sh',
      html: 'html',
      css: 'css',
      json: 'json',
      svg: 'svg',
    };
    const ext = extMap[langLower] ?? 'txt';
    const blob = new Blob([draft], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lapse-snippet.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Downloaded file', `lapse-snippet.${ext}`, 'success');
  };

  const openInContainerEditor = async () => {
    const extMap: Record<string, string> = {
      javascript: 'js',
      typescript: 'ts',
      python: 'py',
      bash: 'sh',
      html: 'html',
      css: 'css',
      json: 'json',
      svg: 'svg',
      markdown: 'md',
    };
    const ext = extMap[langLower] ?? 'txt';
    const path = `/home/user/snippets/snippet.${ext}`;
    const ds = useDesktopStore.getState();
    await ds.init();
    await desktopVfs.write(path, draft);
    ds.openApp('editor', { path });
    setActivePage('desktop');
    pushToast('Opened in Container Editor', path, 'success');
  };

  const openInContainerBrowser = async () => {
    const path = '/srv/site/preview.html';
    const ds = useDesktopStore.getState();
    await ds.init();
    const htmlContent =
      langLower === 'svg'
        ? `<!doctype html><html><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0d0f14">${draft}</body></html>`
        : draft;
    await desktopVfs.write(path, htmlContent);
    if (!ds.servers.some((srv) => srv.port === 8080)) {
      ds.startServer('/srv/site', 8080);
    }
    ds.openApp('browser', { url: 'http://localhost:8080/preview.html' });
    setActivePage('desktop');
    pushToast('Opened in Container Browser', 'http://localhost:8080/preview.html', 'success');
  };

  return (
    <div className="my-3 rounded-xl border border-line bg-canvas overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-line bg-elevated/60">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-ink-muted uppercase tracking-wider">
            {language || 'code'}
          </span>
          <div className="flex items-center gap-0.5 bg-canvas border border-line rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setTab('code')}
              className={`px-2 py-0.5 rounded text-[10.5px] font-medium cursor-pointer ${
                tab === 'code' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              code
            </button>
            {canPreview && (
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`px-2 py-0.5 rounded text-[10.5px] font-medium cursor-pointer ${
                  tab === 'preview' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
                }`}
              >
                preview
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('edit')}
              className={`px-2 py-0.5 rounded text-[10.5px] font-medium cursor-pointer ${
                tab === 'edit' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              edit
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            className="h-6 px-2 rounded-md text-[11px] text-ink-secondary hover:text-ink hover:bg-surface inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="h-6 px-2 rounded-md text-[11px] text-ink-secondary hover:text-ink hover:bg-surface inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Download className="w-3 h-3" />
            <span>Download</span>
          </button>
          {isHtmlPreviewable && (
            <button
              type="button"
              onClick={() => void openInContainerBrowser()}
              className="h-6 px-2 rounded-md text-[11px] font-medium text-accent hover:bg-accent-soft inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Globe className="w-3 h-3" />
              <span>Preview in Browser</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void openInContainerEditor()}
            className="h-6 px-2 rounded-md text-[11px] text-ink-secondary hover:text-ink hover:bg-surface inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Code2 className="w-3 h-3" />
            <span>Open in Editor</span>
          </button>
        </div>
      </div>
      {tab === 'code' && (
        <pre className="p-3.5 overflow-x-auto text-[12.5px] leading-relaxed font-mono">
          <code dangerouslySetInnerHTML={{ __html: highlighted }} />
        </pre>
      )}
      {tab === 'edit' && (
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={Math.max(5, Math.min(20, draft.split('\n').length + 1))}
          aria-label="Edit code block"
          className="w-full p-3.5 bg-canvas text-ink font-mono text-[12.5px] leading-relaxed focus:outline-none resize-y"
        />
      )}
      {tab === 'preview' && canPreview && (
        <iframe
          title={`Preview ${language}`}
          sandbox="allow-scripts"
          srcDoc={previewSrcDoc}
          className="w-full h-56 border-0 bg-white"
        />
      )}
    </div>
  );
};

interface AccordionSectionProps {
  title: string;
  body: string;
}

const AccordionSection: React.FC<AccordionSectionProps> = ({ title, body }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="my-3 rounded-xl border border-line bg-canvas/60 overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left text-xs font-medium text-ink hover:bg-elevated/60 transition-colors cursor-pointer"
      >
        <span>{title}</span>
        <ChevronDown
          className={`w-4 h-4 text-ink-muted shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      {open && (
        <div className="px-3.5 pb-3 pt-1 text-[13px] text-ink-secondary border-t border-line leading-relaxed">
          <MarkdownRenderer content={body} />
        </div>
      )}
    </div>
  );
};

interface MarkdownRendererProps {
  content: string;
}

/**
 * Splits out <details><summary>...</summary>...</details> blocks cleanly
 * so accordions render as accessible React components without raw HTML injection.
 */
function parseDetailsBlocks(
  raw: string
): Array<{ kind: 'md'; text: string } | { kind: 'accordion'; title: string; body: string }> {
  const parts: Array<
    { kind: 'md'; text: string } | { kind: 'accordion'; title: string; body: string }
  > = [];
  const regex = /<details>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ kind: 'md', text: raw.slice(lastIndex, match.index) });
    }
    parts.push({
      kind: 'accordion',
      title: match[1].trim(),
      body: match[2].trim(),
    });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < raw.length) {
    parts.push({ kind: 'md', text: raw.slice(lastIndex) });
  }
  return parts;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  const sections = useMemo(() => parseDetailsBlocks(content), [content]);

  return (
    <div className="space-y-2 text-[14.5px] leading-[1.65] text-ink">
      {sections.map((section, idx) =>
        section.kind === 'accordion' ? (
          <AccordionSection key={idx} title={section.title} body={section.body} />
        ) : (
          <ReactMarkdown
            key={idx}
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={{
              h1: ({ children }) => (
                <h1 className="text-xl font-semibold text-ink mt-4 mb-2">{children}</h1>
              ),
              h2: ({ children }) => (
                <h2 className="text-lg font-semibold text-ink mt-4 mb-1.5">{children}</h2>
              ),
              h3: ({ children }) => (
                <h3 className="text-[15px] font-semibold text-ink mt-3 mb-1">{children}</h3>
              ),
              p: ({ children }) => (
                <p className="text-ink/95 leading-[1.68] my-1.5">{children}</p>
              ),
              ul: ({ children }) => (
                <ul className="list-disc pl-5 space-y-1 my-2 text-ink/95">{children}</ul>
              ),
              ol: ({ children }) => (
                <ol className="list-decimal pl-5 space-y-1 my-2 text-ink/95">{children}</ol>
              ),
              li: ({ children }) => <li className="leading-relaxed">{children}</li>,
              strong: ({ children }) => (
                <strong className="font-semibold text-ink">{children}</strong>
              ),
              a: ({ href, children }) => (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent underline underline-offset-2 hover:text-accent-hover"
                >
                  {children}
                </a>
              ),
              blockquote: ({ children }) => (
                <blockquote className="my-2 px-4 py-2 rounded-lg bg-elevated/60 border border-line text-ink-secondary italic">
                  {children}
                </blockquote>
              ),
              table: ({ children }) => (
                <div className="my-3 overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left border-collapse text-xs">{children}</table>
                </div>
              ),
              thead: ({ children }) => (
                <thead className="bg-elevated/70 text-ink-secondary border-b border-line">
                  {children}
                </thead>
              ),
              th: ({ children }) => (
                <th className="px-3 py-2 font-medium whitespace-nowrap">{children}</th>
              ),
              td: ({ children }) => (
                <td className="px-3 py-2 border-t border-line tabular-nums text-ink">
                  {children}
                </td>
              ),
              hr: () => <hr className="my-4 border-line" />,
              input: ({ type, checked }) =>
                type === 'checkbox' ? (
                  <input
                    type="checkbox"
                    checked={Boolean(checked)}
                    readOnly
                    className="mr-2 align-middle accent-[var(--color-accent)] rounded"
                  />
                ) : null,
              code: ({ className, children }) => {
                const match = /language-([\w-]+)/.exec(className || '');
                const lang = (match?.[1] ?? '').toLowerCase();
                const rawCode = String(children).replace(/\n$/, '');
                if (lang === 'chart' || lang === 'lapse-chart') {
                  return <ChartBlock raw={rawCode} />;
                }
                const isBlock = Boolean(match) || rawCode.includes('\n');
                if (isBlock) {
                  return <CodeBlock language={match?.[1] ?? 'text'} code={rawCode} />;
                }
                return (
                  <code className="px-1.5 py-0.5 rounded bg-elevated text-[12.5px] font-mono text-ink">
                    {children}
                  </code>
                );
              },
            }}
          >
            {section.text}
          </ReactMarkdown>
        )
      )}
    </div>
  );
};
