import React, { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { desktopVfs } from '../../../services/containerVfs';
import { runShellCommand } from '../../../services/containerShell';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';

const QUICK_CMDS = ['help', 'ls -la', 'tree /srv/site', 'npm list', 'df', 'online'];

export const TerminalApp: React.FC = () => {
  const {
    shellCwd,
    shellEnv,
    shellHistory,
    shellLines,
    setShellCwd,
    setShellEnv,
    addShellHistory,
    appendShellLine,
    clearShell,
    servers,
    startServer,
    stopServer,
    openApp,
    cloudinaryConfig,
    addCloudinaryAsset,
    refreshPackages,
  } = useDesktopStore();
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [histIdx, setHistIdx] = useState<number>(-1);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [shellLines.length]);

  const execute = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd || running) return;
    setInput('');
    setHistIdx(-1);
    addShellHistory(cmd);
    appendShellLine({ kind: 'input', text: cmd, cwd: shellCwd });
    setRunning(true);
    try {
      const res = await runShellCommand(cmd, {
        vfs: desktopVfs,
        cwd: shellCwd,
        setCwd: setShellCwd,
        env: shellEnv,
        setEnv: setShellEnv,
        history: [...shellHistory, cmd],
        clearScreen: clearShell,
        servers,
        startServer,
        stopServer,
        openApp: (id, payload) => openApp(id as Parameters<typeof openApp>[0], payload),
        cloudinaryConfig,
        onCloudinaryUploaded: (asset) => {
          addCloudinaryAsset(asset);
          pushToast('Uploaded to Cloudinary', asset.originalFilename, 'success');
        },
        onLog: (msg) => appendShellLine({ kind: 'system', text: msg }),
      });
      if (res.output) appendShellLine({ kind: 'output', text: res.output });
      if (res.error) appendShellLine({ kind: 'error', text: res.error });
      refreshPackages();
    } catch (err) {
      appendShellLine({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRunning(false);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void execute(input);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shellHistory.length) return;
      const nextIdx = histIdx === -1 ? shellHistory.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(nextIdx);
      setInput(shellHistory[nextIdx] || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === -1) return;
      const nextIdx = histIdx + 1;
      if (nextIdx >= shellHistory.length) {
        setHistIdx(-1);
        setInput('');
      } else {
        setHistIdx(nextIdx);
        setInput(shellHistory[nextIdx] || '');
      }
    } else if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      clearShell();
    }
  };

  return (
    <div
      onClick={() => inputRef.current?.focus()}
      className="flex-1 flex flex-col min-h-0 bg-[#0c0d10] text-[#e2e8f0] font-mono text-[12px] leading-relaxed"
    >
      {/* Quick touch/shortcut bar */}
      <div className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 border-b border-white/10 bg-[#14161c] overflow-x-auto">
        {QUICK_CMDS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void execute(q);
            }}
            className="shrink-0 px-2 py-0.5 rounded text-[11px] bg-white/5 hover:bg-white/15 text-slate-300 border border-white/10 cursor-pointer whitespace-nowrap"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Output area */}
      <div className="flex-1 overflow-y-auto p-3 space-y-1.5 select-text">
        {shellLines.map((line) => (
          <div key={line.id} className="whitespace-pre-wrap break-words">
            {line.kind === 'input' && (
              <div>
                <span className="text-emerald-400">user@forge</span>
                <span className="text-slate-500">:</span>
                <span className="text-sky-400">{line.cwd || shellCwd}</span>
                <span className="text-slate-400">$ </span>
                <span className="text-white">{line.text}</span>
              </div>
            )}
            {line.kind === 'output' && <div className="text-slate-200">{line.text}</div>}
            {line.kind === 'error' && <div className="text-rose-400">{line.text}</div>}
            {line.kind === 'system' && <div className="text-amber-300/90 text-[11px]">{line.text}</div>}
          </div>
        ))}
        {running && <div className="text-sky-400 text-[11px]">Running…</div>}
        <div ref={bottomRef} />
      </div>

      {/* Prompt Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void execute(input);
        }}
        className="shrink-0 flex items-center gap-2 px-3 py-2 border-t border-white/10 bg-[#121419]"
      >
        <span className="text-emerald-400 shrink-0 hidden sm:inline">user@forge</span>
        <span className="text-sky-400 shrink-0 max-w-[140px] truncate">{shellCwd}</span>
        <span className="text-slate-400 shrink-0">$</span>
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={running}
          autoFocus
          spellCheck={false}
          aria-label="Terminal command input"
          placeholder="Type command (e.g. help, npm install is-even, serve /srv/site 8080)"
          className="flex-1 min-w-0 bg-transparent text-white placeholder:text-slate-500 focus:outline-none text-[12px]"
        />
        <button
          type="submit"
          disabled={running || !input.trim()}
          aria-label="Run command"
          className="p-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white cursor-pointer"
        >
          <Play className="w-3 h-3" />
        </button>
      </form>
    </div>
  );
};
