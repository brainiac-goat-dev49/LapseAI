import React, { useEffect, useState } from 'react';
import { Maximize2, Minimize2, Plus, Terminal } from 'lucide-react';
import { useDesktopStore } from '../../store/useDesktopStore';
import type { DesktopAppId } from '../../types/desktop';
import { xpDesktopIcon, xpIconFor } from '../../utils/lapseLogic';
import { DesktopView } from './DesktopView';

interface InlineContainerCardProps {
  containerId: string;
}

const QUICK_APPS: { id: DesktopAppId; label: string }[] = [
  { id: 'terminal', label: 'Terminal' },
  { id: 'files', label: 'Files' },
  { id: 'editor', label: 'Monaco' },
  { id: 'browser', label: 'Browser' },
  { id: 'paint', label: 'Paint' },
  { id: 'notes', label: 'Notes' },
];

export const InlineContainerCard: React.FC<InlineContainerCardProps> = ({ containerId }) => {
  const {
    ready,
    init,
    machines,
    activeMachineId,
    selectMachine,
    openApp,
    windows,
    servers,
    jobs,
    envInfo,
  } = useDesktopStore();

  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    void init();
  }, [init]);

  const machine =
    machines.find((m) => m.id === containerId) ??
    machines.find((m) => m.id === activeMachineId) ??
    machines[0];

  const runningJobs = jobs.filter((j) => j.status === 'running').length;

  const ensureActive = () => {
    if (machine && machine.id !== activeMachineId) {
      selectMachine(machine.id);
    }
  };

  const launchApp = (appId: DesktopAppId) => {
    ensureActive();
    openApp(appId);
  };

  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-50 flex flex-col bg-[#0b1220] text-white shadow-2xl'
          : 'mt-3 rounded-xl border-2 border-[#0054e3] overflow-hidden shadow-md bg-[#ece9d8] text-[#111]'
      }
    >
      {/* XP-styled Container Header Bar */}
      <div className="shrink-0 h-8 px-2.5 flex items-center justify-between gap-2 bg-gradient-to-b from-[#0997ff] via-[#0053ee] to-[#0046d5] text-white text-xs select-none">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={xpDesktopIcon('mycomp', 16)}
            alt=""
            width={16}
            height={16}
            className="w-4 h-4 shrink-0"
            draggable={false}
          />
          <span className="font-semibold truncate" style={{ textShadow: '1px 1px 0 rgba(0,0,0,0.4)' }}>
            {machine?.name || 'LapseXP Container'}
          </span>
          <span className="hidden sm:inline font-mono text-[10px] opacity-85 truncate">
            {machine?.hostname} · {envInfo.deviceClass}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {runningJobs > 0 && (
            <span className="text-[10px] font-mono bg-amber-400/90 text-black px-1.5 py-0.5 rounded font-semibold">
              {runningJobs} job{runningJobs === 1 ? '' : 's'}
            </span>
          )}
          <span className="hidden md:inline text-[10px] font-mono opacity-85">
            {windows.length} win · {servers.length} srv
          </span>
          <button
            type="button"
            onClick={() => {
              ensureActive();
              setExpanded((v) => !v);
            }}
            aria-label={expanded ? 'Exit fullscreen container' : 'Expand container fullscreen'}
            className="h-5 px-2 rounded-[3px] border border-white/70 bg-gradient-to-b from-[#4993fa] to-[#1758da] hover:brightness-110 inline-flex items-center gap-1 text-[10px] font-medium cursor-pointer"
          >
            {expanded ? (
              <>
                <Minimize2 className="w-3 h-3" />
                <span>Minimize</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3 h-3" />
                <span>Fullscreen</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Quick App Bar with Real XP 16px Bitmaps */}
      <div className="shrink-0 flex items-center gap-1 px-2 py-1 bg-[#ece9d8] border-b border-[#aca899] overflow-x-auto">
        {QUICK_APPS.map((app) => (
          <button
            key={app.id}
            type="button"
            onClick={() => launchApp(app.id)}
            className="shrink-0 h-6 px-2 rounded-[3px] bg-white/80 hover:bg-[#d3e5fa] border border-[#b5b1a2] text-[#111] text-[11px] flex items-center gap-1.5 cursor-pointer"
          >
            <img
              src={xpIconFor(app.id, 16)}
              alt=""
              width={16}
              height={16}
              className="w-3.5 h-3.5 shrink-0"
              draggable={false}
            />
            <span>{app.label}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => launchApp('jobs')}
          className="shrink-0 h-6 px-2 rounded-[3px] bg-white/80 hover:bg-[#d3e5fa] border border-[#b5b1a2] text-[#111] text-[11px] flex items-center gap-1 cursor-pointer ml-auto"
        >
          <img
            src={xpIconFor('jobs', 16)}
            alt=""
            width={16}
            height={16}
            className="w-3.5 h-3.5 shrink-0"
            draggable={false}
          />
          <span>Jobs</span>
        </button>
        <button
          type="button"
          onClick={() => launchApp('settings')}
          className="shrink-0 h-6 px-2 rounded-[3px] bg-white/80 hover:bg-[#d3e5fa] border border-[#b5b1a2] text-[#111] text-[11px] flex items-center gap-1 cursor-pointer"
        >
          <img
            src={xpIconFor('settings', 16)}
            alt=""
            width={16}
            height={16}
            className="w-3.5 h-3.5 shrink-0"
            draggable={false}
          />
          <span className="hidden sm:inline">Control Panel</span>
        </button>
      </div>

      {/* Live Interactive XP Desktop Canvas */}
      <div className={expanded ? 'flex-1 min-h-0 flex' : 'h-[420px] sm:h-[460px] flex relative'}>
        {ready ? (
          <DesktopView embedded={!expanded} onExitFullscreen={() => setExpanded(false)} />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 bg-[#0b1220] text-slate-200 font-mono text-xs">
            <Terminal className="w-5 h-5 text-sky-400" />
            <span>Booting XP Container OS…</span>
            <button
              type="button"
              onClick={() => void init()}
              className="px-3 py-1 rounded bg-sky-600 text-white text-[11px] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> Start
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
