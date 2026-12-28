import React, { useState } from 'react';
import { CheckCircle2, Clock, Play, Square, Trash2, XCircle } from 'lucide-react';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { desktopVfs } from '../../../services/containerVfs';
import { runShellCommand } from '../../../services/containerShell';
import type { DesktopJob } from '../../../types/desktop';

type JobFilter = 'all' | 'running' | 'done' | 'error' | 'stopped';

export const JobsApp: React.FC = () => {
  const {
    jobs,
    startJob,
    appendJobLog,
    finishJob,
    stopJob,
    clearFinishedJobs,
    shellCwd,
    setShellCwd,
    shellEnv,
    setShellEnv,
    shellHistory,
    clearShell,
    servers,
    startServer,
    stopServer,
    openApp,
    cloudinaryConfig,
    addCloudinaryAsset,
  } = useDesktopStore();

  const [filter, setFilter] = useState<JobFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(jobs[0]?.id ?? null);
  const [cmdDraft, setCmdDraft] = useState('');

  const filtered = jobs.filter((j) => filter === 'all' || j.status === filter);
  const selected = jobs.find((j) => j.id === selectedId) ?? filtered[0] ?? null;

  const runBackgroundJob = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    setCmdDraft('');
    const jobId = startJob(cmd.slice(0, 32), cmd);
    setSelectedId(jobId);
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
        onCloudinaryUploaded: (asset) => addCloudinaryAsset(asset),
        onLog: (msg) => appendJobLog(jobId, msg),
      });
      if (res.output) appendJobLog(jobId, res.output);
      if (res.error) appendJobLog(jobId, `ERROR: ${res.error}`);
      finishJob(jobId, res.exitCode === 0 ? 'done' : 'error', res.error || 'Completed');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendJobLog(jobId, `ERROR: ${msg}`);
      finishJob(jobId, 'error', msg);
    }
  };

  const statusIcon = (st: DesktopJob['status']) => {
    if (st === 'running') return <Clock className="w-3.5 h-3.5 text-sky-500 animate-pulse" />;
    if (st === 'done') return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />;
    if (st === 'stopped') return <Square className="w-3.5 h-3.5 text-amber-500" />;
    return <XCircle className="w-3.5 h-3.5 text-rose-500" />;
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas text-ink text-xs">
      {/* Launcher Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runBackgroundJob(cmdDraft);
        }}
        className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-line bg-surface"
      >
        <input
          type="text"
          value={cmdDraft}
          onChange={(e) => setCmdDraft(e.target.value)}
          placeholder="Dispatch background shell job (e.g. ls -la /srv/site, df, tree)…"
          className="flex-1 min-w-0 h-7 px-2.5 rounded border border-line bg-canvas font-mono text-[11px] focus:outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={!cmdDraft.trim()}
          className="h-7 px-2.5 rounded bg-accent text-white hover:bg-accent-hover disabled:opacity-40 flex items-center gap-1 cursor-pointer"
        >
          <Play className="w-3 h-3" />
          <span>Run Job</span>
        </button>
      </form>

      {/* Filters */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-line bg-elevated/40">
        <div className="flex items-center gap-1 overflow-x-auto">
          {(['all', 'running', 'done', 'error', 'stopped'] as JobFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-2 py-0.5 rounded capitalize text-[11px] cursor-pointer ${
                filter === f
                  ? 'bg-accent text-white font-medium'
                  : 'text-ink-secondary hover:bg-elevated'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={clearFinishedJobs}
          className="px-2 py-0.5 rounded text-[11px] text-ink-muted hover:text-ink hover:bg-elevated flex items-center gap-1 cursor-pointer"
        >
          <Trash2 className="w-3 h-3" />
          <span>Clear Done</span>
        </button>
      </div>

      {/* Split View */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="w-56 shrink-0 border-r border-line bg-surface/60 overflow-y-auto p-1.5 space-y-1">
          {filtered.length === 0 ? (
            <p className="p-3 text-[11px] text-ink-muted">No jobs match filter.</p>
          ) : (
            filtered.map((job) => (
              <button
                key={job.id}
                type="button"
                onClick={() => setSelectedId(job.id)}
                className={`w-full p-2 rounded-lg text-left border cursor-pointer transition-colors ${
                  selected?.id === job.id
                    ? 'bg-accent-soft border-accent/40'
                    : 'bg-canvas/70 border-line hover:bg-elevated'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-medium truncate">{job.name}</span>
                  {statusIcon(job.status)}
                </div>
                <div className="text-[10px] font-mono text-ink-muted truncate mt-0.5">
                  {job.command}
                </div>
              </button>
            ))
          )}
        </div>

        <div className="flex-1 flex flex-col min-w-0 bg-[#0d1017] text-slate-200 font-mono text-[11px]">
          {selected ? (
            <>
              <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-white/10 bg-[#141923]">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{selected.command}</div>
                  <div className="text-[10px] text-slate-400">
                    {selected.status.toUpperCase()} · {selected.detail}
                  </div>
                </div>
                {selected.status === 'running' && (
                  <button
                    type="button"
                    onClick={() => stopJob(selected.id)}
                    className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Square className="w-3 h-3" />
                    <span>Stop</span>
                  </button>
                )}
              </div>
              <pre className="flex-1 overflow-auto p-3 whitespace-pre-wrap leading-relaxed">
                {selected.logs.length > 0 ? selected.logs.join('\n') : '(no output yet)'}
              </pre>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-slate-500 p-4 text-center">
              Select a job or run a command above to monitor background logs.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
