import React, { useState } from 'react';
import { Delete, History } from 'lucide-react';
import { desktopVfs } from '../../../services/containerVfs';
import type { CalcHistoryItem } from '../../../types/desktop';
import { evaluateMathExpression } from '../../../utils/desktopLogic';

const CALC_FILE = '/home/user/.calc.json';

function loadTape(): CalcHistoryItem[] {
  try {
    const parsed = JSON.parse(desktopVfs.readText(CALC_FILE));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const CalculatorApp: React.FC = () => {
  const [expr, setExpr] = useState('');
  const [display, setDisplay] = useState('0');
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'std' | 'sci'>('std');
  const [showTape, setShowTape] = useState(false);
  const [tape, setTape] = useState<CalcHistoryItem[]>(() => loadTape());

  const saveTape = (next: CalcHistoryItem[]) => {
    setTape(next);
    void desktopVfs.write(CALC_FILE, JSON.stringify(next.slice(0, 50), null, 2), {
      mime: 'application/json',
    });
  };

  const evaluate = () => {
    const source = expr.trim() || display;
    if (!source) return;
    try {
      const num = evaluateMathExpression(source);
      const formatted = Number.isInteger(num) ? String(num) : String(Number(num.toPrecision(12)));
      setDisplay(formatted);
      setExpr(formatted);
      setError('');
      saveTape([{ expr: source, result: formatted, ts: Date.now() }, ...tape]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid expression');
    }
  };

  const append = (tok: string) => {
    setError('');
    setExpr((prev) => `${prev}${tok}`);
  };

  const stdKeys = [
    'C', '(', ')', '÷',
    '7', '8', '9', '×',
    '4', '5', '6', '−',
    '1', '2', '3', '+',
    '0', '.', '^', '=',
  ];

  const sciKeys = ['sin(', 'cos(', 'tan(', 'sqrt(', 'ln(', 'log(', 'pi', 'e', '!', 'abs('];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas text-ink p-3 gap-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1 bg-surface border border-line rounded-lg p-0.5">
          {(['std', 'sci'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                mode === m ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {m === 'std' ? 'Standard' : 'Scientific'}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowTape((v) => !v)}
          className="px-2 py-1 rounded border border-line bg-surface hover:bg-elevated flex items-center gap-1 text-[11px] cursor-pointer"
        >
          <History className="w-3.5 h-3.5" />
          <span>Tape ({tape.length})</span>
        </button>
      </div>

      {/* Display */}
      <div className="rounded-xl border border-line bg-surface px-3 py-2.5 text-right space-y-1">
        <input
          type="text"
          value={expr}
          onChange={(e) => {
            setExpr(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') evaluate();
          }}
          placeholder="0"
          aria-label="Calculator expression"
          className="w-full bg-transparent text-right font-mono text-xs text-ink-muted focus:outline-none"
        />
        <div className="font-mono text-2xl font-semibold tabular-nums text-ink truncate">
          {error ? <span className="text-rose-500 text-sm">{error}</span> : display}
        </div>
      </div>

      {showTape ? (
        <div className="flex-1 overflow-y-auto rounded-xl border border-line bg-surface p-2 space-y-1.5 text-xs font-mono">
          {tape.length === 0 ? (
            <p className="text-ink-muted text-center py-6">No calculation history yet.</p>
          ) : (
            tape.map((item, idx) => (
              <button
                key={`${item.ts}-${idx}`}
                type="button"
                onClick={() => {
                  setExpr(item.expr);
                  setDisplay(item.result);
                  setShowTape(false);
                }}
                className="w-full text-right px-2 py-1.5 rounded hover:bg-elevated cursor-pointer"
              >
                <div className="text-[11px] text-ink-muted">{item.expr} =</div>
                <div className="font-semibold text-ink tabular-nums">{item.result}</div>
              </button>
            ))
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col gap-2 min-h-0">
          {mode === 'sci' && (
            <div className="grid grid-cols-5 gap-1.5">
              {sciKeys.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => append(k)}
                  className="h-8 rounded-lg border border-line bg-surface hover:bg-elevated font-mono text-[11px] cursor-pointer"
                >
                  {k}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 grid grid-cols-4 gap-1.5">
            {stdKeys.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  if (k === 'C') {
                    setExpr('');
                    setDisplay('0');
                    setError('');
                  } else if (k === '=') {
                    evaluate();
                  } else {
                    append(k);
                  }
                }}
                className={`rounded-lg font-mono text-sm font-medium transition-colors cursor-pointer ${
                  k === '='
                    ? 'bg-accent text-white hover:bg-accent-hover'
                    : k === 'C'
                    ? 'bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 border border-rose-500/20'
                    : ['÷', '×', '−', '+', '^'].includes(k)
                    ? 'bg-elevated text-ink hover:bg-line-strong border border-line'
                    : 'bg-surface text-ink hover:bg-elevated border border-line'
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setExpr((p) => p.slice(0, -1))}
            className="h-8 rounded-lg border border-line bg-surface hover:bg-elevated flex items-center justify-center gap-1.5 text-xs text-ink-secondary cursor-pointer"
          >
            <Delete className="w-3.5 h-3.5" />
            <span>Backspace</span>
          </button>
        </div>
      )}
    </div>
  );
};
