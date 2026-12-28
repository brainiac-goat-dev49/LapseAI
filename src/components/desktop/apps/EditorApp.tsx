import React, { useEffect, useMemo, useRef, useState } from 'react';
import { monaco, ensureMonacoReady } from './monacoSetup';
import {
  CloudUpload,
  Download,
  FileCode2,
  Play,
  Save,
  Search,
  Sun,
  Moon,
  X,
} from 'lucide-react';
import { uploadBlobToCloudinary } from '../../../services/cloudinary';
import { executeContainerJs } from '../../../services/containerRuntime';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { isTextPath } from '../../../utils/desktopLogic';

function monacoLangFor(path: string): string {
  const ext = (path.split('.').pop() || '').toLowerCase();
  const map: Record<string, string> = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    json: 'json',
    html: 'html',
    htm: 'html',
    css: 'css',
    scss: 'scss',
    less: 'less',
    md: 'markdown',
    markdown: 'markdown',
    py: 'python',
    sh: 'shell',
    bash: 'shell',
    yml: 'yaml',
    yaml: 'yaml',
    xml: 'xml',
    svg: 'xml',
    sql: 'sql',
  };
  return map[ext] || 'plaintext';
}

interface Props {
  winId: string;
  initialPath?: string;
}

export const EditorApp: React.FC<Props> = ({ winId, initialPath = '/srv/site/index.html' }) => {
  const { vfsVersion, setWindowDirty, theme: desktopTheme, cloudinaryConfig, addCloudinaryAsset } =
    useDesktopStore();
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const starterPath = desktopVfs.isFile(initialPath) ? initialPath : '/srv/site/index.html';
  const [openTabs, setOpenTabs] = useState<string[]>([starterPath]);
  const [activePath, setActivePath] = useState<string>(starterPath);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({});
  const [editorTheme, setEditorTheme] = useState<'lapse' | 'lapse-xp'>(
    desktopTheme === 'xp' ? 'lapse-xp' : 'lapse'
  );
  const [runOutput, setRunOutput] = useState<string>('');
  const [cursorInfo, setCursorInfo] = useState('Ln 1, Col 1');

  const mountRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;

  const treeFiles = useMemo(() => {
    void vfsVersion;
    return desktopVfs
      .listDeep('/', { filesOnly: true, limit: 180 })
      .filter(
        (f) =>
          !f.path.startsWith('/node_modules/') &&
          !f.path.startsWith('/.trash/') &&
          isTextPath(f.path)
      );
  }, [vfsVersion]);

  const currentContent =
    drafts[activePath] !== undefined
      ? drafts[activePath]
      : desktopVfs.isFile(activePath)
      ? desktopVfs.readText(activePath)
      : '';

  const savePath = async (p: string, text?: string) => {
    const val = text ?? editorRef.current?.getValue() ?? drafts[p] ?? '';
    await desktopVfs.write(p, val);
    setDirtyMap((m) => ({ ...m, [p]: false }));
    setDrafts((d) => ({ ...d, [p]: val }));
    pushToast('Saved', p, 'success');
  };

  // Mount offline Monaco instance once
  useEffect(() => {
    ensureMonacoReady();
    if (!mountRef.current || editorRef.current) return;

    const instance = monaco.editor.create(mountRef.current, {
      value: currentContent,
      language: monacoLangFor(activePath),
      theme: editorTheme,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 12.5,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
      lineNumbers: 'on',
      wordWrap: 'off',
      scrollBeyondLastLine: false,
      tabSize: 2,
      renderWhitespace: 'selection',
    });

    instance.onDidChangeModelContent(() => {
      const val = instance.getValue();
      const p = activePathRef.current;
      setDrafts((d) => ({ ...d, [p]: val }));
      setDirtyMap((m) => ({ ...m, [p]: true }));
    });

    instance.onDidChangeCursorPosition((e) => {
      setCursorInfo(`Ln ${e.position.lineNumber}, Col ${e.position.column}`);
    });

    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void savePath(activePathRef.current, instance.getValue());
    });

    editorRef.current = instance;
    return () => {
      instance.dispose();
      editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync theme switch
  useEffect(() => {
    if (editorRef.current) {
      monaco.editor.setTheme(editorTheme);
    }
  }, [editorTheme]);

  // Sync active file content & language when switching tabs
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    const model = ed.getModel();
    const nextVal =
      drafts[activePath] !== undefined
        ? drafts[activePath]
        : desktopVfs.isFile(activePath)
        ? desktopVfs.readText(activePath)
        : '';
    if (model) {
      monaco.editor.setModelLanguage(model, monacoLangFor(activePath));
      if (ed.getValue() !== nextVal) {
        ed.setValue(nextVal);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath]);

  const isAnyDirty = Object.values(dirtyMap).some(Boolean);
  useEffect(() => {
    setWindowDirty(winId, isAnyDirty);
  }, [isAnyDirty, setWindowDirty, winId]);

  const openFile = (path: string) => {
    if (!openTabs.includes(path)) setOpenTabs((p) => [...p, path]);
    setActivePath(path);
    setRunOutput('');
  };

  const closeTab = (path: string) => {
    const next = openTabs.filter((p) => p !== path);
    setOpenTabs(next);
    setDirtyMap((m) => {
      const copy = { ...m };
      delete copy[path];
      return copy;
    });
    if (activePath === path && next.length > 0) {
      setActivePath(next[0]);
    }
  };

  const handleRun = () => {
    const code = editorRef.current?.getValue() ?? currentContent;
    if (!activePath.endsWith('.js') && !activePath.endsWith('.mjs')) {
      pushToast('JS files only', 'Open a .js file (like /projects/hello/index.js) to execute.', 'info');
      return;
    }
    const res = executeContainerJs(code, desktopVfs, activePath);
    const lines = [...res.stdout, ...res.stderr];
    if (res.error) lines.push(`Error: ${res.error}`);
    setRunOutput(lines.join('\n') || `(Completed in ${res.durationMs}ms with no output)`);
  };

  const handleFind = () => {
    editorRef.current?.focus();
    editorRef.current?.getAction('actions.find')?.run();
  };

  const handleCloudUpload = async () => {
    try {
      const code = editorRef.current?.getValue() ?? currentContent;
      await savePath(activePath, code);
      const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
      const asset = await uploadBlobToCloudinary(
        blob,
        activePath.split('/').pop() || 'file.txt',
        cloudinaryConfig,
        activePath
      );
      addCloudinaryAsset(asset);
      pushToast('Synced to Cloudinary', asset.secureUrl, 'success');
    } catch (err) {
      pushToast('Sync unavailable', err instanceof Error ? err.message : String(err), 'warning');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas text-ink text-xs">
      {/* Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 border-b border-line bg-surface">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void savePath(activePath)}
            className="px-2 py-1 rounded bg-accent text-white hover:bg-accent-hover flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={handleRun}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 text-emerald-500" />
            <span>Run JS</span>
          </button>
          <button
            type="button"
            onClick={handleFind}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
            title="Find & Replace (Ctrl+F)"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Find</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditorTheme((t) => (t === 'lapse' ? 'lapse-xp' : 'lapse'))}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
            title="Toggle Monaco theme (lapse dark / lapse-xp Notepad white)"
          >
            {editorTheme === 'lapse' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{editorTheme === 'lapse' ? 'XP Light' : 'Lapse Dark'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              desktopVfs.downloadFileToDevice(activePath);
              pushToast('Downloaded', activePath.split('/').pop() || activePath, 'success');
            }}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
            title="Save file to phone/device"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleCloudUpload()}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
            title="Sync to Cloudinary BYOV"
          >
            <CloudUpload className="w-3.5 h-3.5 text-sky-500" />
          </button>
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* File Tree */}
        <aside className="w-44 shrink-0 border-r border-line bg-surface/70 overflow-y-auto p-1.5 hidden sm:block">
          <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-ink-muted">
            Container Files
          </p>
          {treeFiles.map((f) => (
            <button
              key={f.path}
              type="button"
              onClick={() => openFile(f.path)}
              className={`w-full px-2 py-1 rounded text-left flex items-center gap-1.5 truncate cursor-pointer ${
                activePath === f.path
                  ? 'bg-accent-soft text-accent font-medium'
                  : 'text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
            >
              <FileCode2 className="w-3 h-3 shrink-0" />
              <span className="truncate font-mono text-[11px]">{f.path}</span>
            </button>
          ))}
        </aside>

        {/* Monaco Area */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Open Tabs */}
          <div className="shrink-0 flex items-center gap-0.5 px-1.5 pt-1 border-b border-line bg-surface overflow-x-auto">
            {openTabs.map((p) => {
              const name = p.split('/').pop() || p;
              const active = p === activePath;
              const dirty = Boolean(dirtyMap[p]);
              return (
                <div
                  key={p}
                  onClick={() => setActivePath(p)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-t border border-b-0 cursor-pointer ${
                    active
                      ? 'bg-canvas border-line text-ink font-medium'
                      : 'border-transparent text-ink-muted hover:text-ink'
                  }`}
                >
                  <span className="font-mono text-[11px] whitespace-nowrap">
                    {name}
                    {dirty ? ' •' : ''}
                  </span>
                  {openTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(p);
                      }}
                      className="opacity-60 hover:opacity-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div ref={mountRef} className="flex-1 min-h-0 w-full" data-testid="monaco-editor-host" />

          {/* Status Strip */}
          <div className="shrink-0 flex items-center justify-between px-3 py-1 border-t border-line bg-surface font-mono text-[10px] text-ink-muted">
            <span>{activePath} · {monacoLangFor(activePath)} · Offline Monaco</span>
            <span>{cursorInfo} · {editorTheme}</span>
          </div>

          {runOutput && (
            <div className="shrink-0 max-h-32 overflow-y-auto px-3 py-2 bg-[#090a0e] border-t border-white/10 font-mono text-[11px] text-emerald-300 whitespace-pre-wrap">
              <div className="flex items-center justify-between mb-1 text-slate-400">
                <span>Runtime Output</span>
                <button type="button" onClick={() => setRunOutput('')} className="cursor-pointer">
                  <X className="w-3 h-3" />
                </button>
              </div>
              {runOutput}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
