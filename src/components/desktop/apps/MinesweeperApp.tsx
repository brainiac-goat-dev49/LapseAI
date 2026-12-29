import React, { useEffect, useState } from 'react';
import { Bomb, Flag, RotateCcw } from 'lucide-react';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import type { MinesweeperBestTimes } from '../../../types/desktop';
import { assetUrl } from '../../../utils/assetUrl';

type Level = 'beginner' | 'intermediate' | 'expert';

const CONFIGS: Record<Level, { rows: number; cols: number; mines: number }> = {
  beginner: { rows: 9, cols: 9, mines: 10 },
  intermediate: { rows: 12, cols: 12, mines: 22 },
  expert: { rows: 12, cols: 16, mines: 38 },
};

const SCORES_PATH = '/home/user/.minesweeper.json';

interface Cell {
  mine: boolean;
  open: boolean;
  flagged: boolean;
  count: number;
}

function makeEmpty(rows: number, cols: number): Cell[][] {
  return Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => ({ mine: false, open: false, flagged: false, count: 0 }))
  );
}

function populate(board: Cell[][], mines: number, safeR: number, safeC: number): Cell[][] {
  const rows = board.length;
  const cols = board[0].length;
  const next = board.map((r) => r.map((c) => ({ ...c })));
  let placed = 0;
  while (placed < mines) {
    const r = Math.floor(Math.random() * rows);
    const c = Math.floor(Math.random() * cols);
    if (next[r][c].mine) continue;
    if (Math.abs(r - safeR) <= 1 && Math.abs(c - safeC) <= 1) continue;
    next[r][c].mine = true;
    placed++;
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (next[r][c].mine) continue;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (next[r + dr]?.[c + dc]?.mine) count++;
        }
      }
      next[r][c].count = count;
    }
  }
  return next;
}

export const MinesweeperApp: React.FC = () => {
  const theme = useDesktopStore((s) => s.theme);
  const [level, setLevel] = useState<Level>('beginner');
  const [board, setBoard] = useState<Cell[][]>(() => makeEmpty(9, 9));
  const [started, setStarted] = useState(false);
  const [status, setStatus] = useState<'playing' | 'won' | 'lost'>('playing');
  const [seconds, setSeconds] = useState(0);
  const [flagMode, setFlagMode] = useState(false);
  const [best, setBest] = useState<MinesweeperBestTimes>(() => {
    try {
      return JSON.parse(desktopVfs.readText(SCORES_PATH));
    } catch {
      return { beginner: null, intermediate: null, expert: null };
    }
  });

  const cfg = CONFIGS[level];

  useEffect(() => {
    if (!started || status !== 'playing') return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [started, status]);

  const reset = (lv: Level = level) => {
    const c = CONFIGS[lv];
    setLevel(lv);
    setBoard(makeEmpty(c.rows, c.cols));
    setStarted(false);
    setStatus('playing');
    setSeconds(0);
  };

  const reveal = (r: number, c: number) => {
    if (status !== 'playing') return;
    if (flagMode) {
      toggleFlag(r, c);
      return;
    }
    let current = board;
    if (!started) {
      current = populate(board, cfg.mines, r, c);
      setStarted(true);
    }
    const cell = current[r][c];
    if (cell.open || cell.flagged) return;

    const next = current.map((row) => row.map((item) => ({ ...item })));
    if (next[r][c].mine) {
      for (let rr = 0; rr < cfg.rows; rr++) {
        for (let cc = 0; cc < cfg.cols; cc++) {
          if (next[rr][cc].mine) next[rr][cc].open = true;
        }
      }
      setBoard(next);
      setStatus('lost');
      return;
    }

    const stack: [number, number][] = [[r, c]];
    while (stack.length) {
      const [rr, cc] = stack.pop()!;
      const cur = next[rr]?.[cc];
      if (!cur || cur.open || cur.flagged) continue;
      cur.open = true;
      if (cur.count === 0) {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr !== 0 || dc !== 0) stack.push([rr + dr, cc + dc]);
          }
        }
      }
    }

    const unopenedSafe = next.flat().filter((x) => !x.mine && !x.open).length;
    setBoard(next);
    if (unopenedSafe === 0) {
      setStatus('won');
      const prevBest = best[level];
      if (prevBest === null || seconds < prevBest) {
        const updated = { ...best, [level]: seconds };
        setBest(updated);
        void desktopVfs.write(SCORES_PATH, JSON.stringify(updated, null, 2), {
          mime: 'application/json',
        });
      }
    }
  };

  const toggleFlag = (r: number, c: number) => {
    if (status !== 'playing' || board[r][c].open) return;
    setBoard((prev) =>
      prev.map((row, rr) =>
        row.map((cell, cc) => (rr === r && cc === c ? { ...cell, flagged: !cell.flagged } : cell))
      )
    );
  };

  const flaggedCount = board.flat().filter((c) => c.flagged).length;
  const minesLeft = cfg.mines - flaggedCount;
  const numColors = ['', 'text-blue-600', 'text-emerald-600', 'text-rose-600', 'text-indigo-700', 'text-amber-700', 'text-cyan-600', 'text-black', 'text-slate-600'];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#c0c0c0] dark:bg-canvas p-3 gap-2.5 text-xs select-none">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(['beginner', 'intermediate', 'expert'] as const).map((lv) => (
            <button
              key={lv}
              type="button"
              onClick={() => reset(lv)}
              className={`px-2 py-1 rounded text-[11px] capitalize cursor-pointer ${
                level === lv ? 'bg-accent text-white font-medium' : 'bg-white/70 dark:bg-surface text-ink'
              }`}
            >
              {lv}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setFlagMode((v) => !v)}
          className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 cursor-pointer ${
            flagMode ? 'bg-rose-600 text-white' : 'bg-white/70 dark:bg-surface text-ink'
          }`}
          title="Toggle flag mode for touch screens"
        >
          <Flag className="w-3 h-3" />
          <span>{flagMode ? 'Flagging' : 'Dig'}</span>
        </button>
      </div>

      {/* Counters & Reset */}
      <div className="flex items-center justify-between px-3 py-1.5 rounded border border-line bg-surface font-mono">
        <span className="text-rose-600 font-bold text-sm tabular-nums">
          {String(Math.max(-99, minesLeft)).padStart(3, '0')}
        </span>
        <button
          type="button"
          onClick={() => reset()}
          className="px-2.5 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 text-[11px] cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{status === 'won' ? 'Won!' : status === 'lost' ? 'Boom' : 'Reset'}</span>
        </button>
        <span className="text-emerald-600 font-bold text-sm tabular-nums">
          {String(Math.min(999, seconds)).padStart(3, '0')}
        </span>
      </div>

      {/* Grid */}
      <div className="flex-1 overflow-auto flex items-center justify-center">
        <div
          className="inline-grid border-2 border-[#7b7b7b] bg-[#bdbdbd]"
          style={{ gridTemplateColumns: `repeat(${cfg.cols}, 24px)` }}
        >
          {board.map((row, r) =>
            row.map((cell, c) => (
              <button
                key={`${r}-${c}`}
                type="button"
                onClick={() => reveal(r, c)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  toggleFlag(r, c);
                }}
                className={`w-6 h-6 flex items-center justify-center text-[12px] font-bold leading-none cursor-pointer ${
                  cell.open
                    ? 'bg-[#d6d6d6] border border-[#9e9e9e]'
                    : 'bg-[#c0c0c0] border-t-2 border-l-2 border-white border-r-2 border-b-2 border-r-[#7b7b7b] border-b-[#7b7b7b] hover:bg-[#cccccc]'
                }`}
              >
                {cell.flagged && !cell.open ? (
                  theme === 'xp' ? (
                    <img src={assetUrl('src/xp-assets/winmine/flag.png')} alt="F" className="w-4 h-4" />
                  ) : (
                    <Flag className="w-3.5 h-3.5 text-rose-600" />
                  )
                ) : !cell.open ? null : cell.mine ? (
                  <Bomb className="w-3.5 h-3.5 text-black" />
                ) : cell.count > 0 ? (
                  theme === 'xp' ? (
                    <img
                      src={assetUrl(`src/xp-assets/winmine/n${cell.count}.png`)}
                      alt={String(cell.count)}
                      className="w-5 h-5"
                    />
                  ) : (
                    <span className={numColors[cell.count]}>{cell.count}</span>
                  )
                ) : null}
              </button>
            ))
          )}
        </div>
      </div>

      <div className="text-[11px] font-mono text-center text-ink-secondary">
        Best ({level}): {best[level] === null ? '—' : `${best[level]}s`} · saved in .minesweeper.json
      </div>
    </div>
  );
};
