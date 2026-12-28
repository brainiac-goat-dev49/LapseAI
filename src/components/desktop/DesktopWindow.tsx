import React, { useEffect, useRef, useState } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';
import type { DesktopTheme, DesktopWindow as DesktopWindowType } from '../../types/desktop';
import { APP_META } from './desktopAppsMeta';
import { ConfirmDialog } from '../ui/Modal';

interface Props {
  win: DesktopWindowType;
  active: boolean;
  theme: DesktopTheme;
  boundsRef: React.RefObject<HTMLDivElement | null>;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onMove: (x: number, y: number) => void;
  onResize: (w: number, h: number) => void;
  children: React.ReactNode;
}

export const DesktopWindow: React.FC<Props> = ({
  win,
  active,
  theme,
  boundsRef,
  onFocus,
  onClose,
  onMinimize,
  onToggleMaximize,
  onMove,
  onResize,
  children,
}) => {
  const meta = APP_META[win.appId];
  const [confirmClose, setConfirmClose] = useState(false);
  const [bounds, setBounds] = useState<{ w: number; h: number } | null>(null);
  const dragState = useRef<{
    kind: 'move' | 'resize';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  useEffect(() => {
    const el = boundsRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setBounds({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [boundsRef]);

  if (win.minimized) return null;

  const isXp = theme === 'xp';

  const startDrag = (e: React.PointerEvent, kind: 'move' | 'resize') => {
    if (win.maximized) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.stopPropagation();
    onFocus();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragState.current = {
      kind,
      startX: e.clientX,
      startY: e.clientY,
      origX: win.x,
      origY: win.y,
      origW: win.w,
      origH: win.h,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const st = dragState.current;
    if (!st) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const rect = boundsRef.current?.getBoundingClientRect();
    const maxW = rect?.width ?? window.innerWidth;
    const maxH = rect?.height ?? window.innerHeight - 40;

    if (st.kind === 'move') {
      const nx = Math.max(-win.w + 120, Math.min(maxW - 80, st.origX + dx));
      const ny = Math.max(0, Math.min(maxH - 36, st.origY + dy));
      onMove(nx, ny);
    } else {
      onResize(
        Math.max(win.minW, Math.min(maxW - st.origX, st.origW + dx)),
        Math.max(win.minH, Math.min(maxH - st.origY, st.origH + dy))
      );
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragState.current) return;
    dragState.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const requestClose = () => {
    if (win.dirty) {
      setConfirmClose(true);
    } else {
      onClose();
    }
  };

  const pad = 8;
  const maxW = bounds ? Math.max(260, bounds.w - pad * 2) : win.w;
  const maxH = bounds ? Math.max(200, bounds.h - pad * 2) : win.h;
  const clampedW = Math.min(win.w, maxW);
  const clampedH = Math.min(win.h, maxH);
  const clampedX = bounds ? Math.max(pad, Math.min(win.x, bounds.w - clampedW - pad)) : win.x;
  const clampedY = bounds ? Math.max(pad, Math.min(win.y, bounds.h - clampedH - pad)) : win.y;

  const frameStyle: React.CSSProperties = win.maximized
    ? { left: 0, top: 0, width: '100%', height: '100%', zIndex: win.z }
    : {
        left: `${clampedX}px`,
        top: `${clampedY}px`,
        width: `${clampedW}px`,
        height: `${clampedH}px`,
        zIndex: win.z,
      };

  return (
    <>
      <div
        role="dialog"
        aria-label={win.title}
        style={frameStyle}
        onMouseDown={onFocus}
        className={`absolute flex flex-col overflow-hidden select-none ${
          isXp
            ? `bg-[#ece9d8] text-[#111] border-[3px] ${
                win.maximized ? 'rounded-none border-0' : 'rounded-t-[8px]'
              } ${active ? 'border-[#0054e3] shadow-[0_14px_38px_rgba(0,0,0,0.45)]' : 'border-[#7a96df] shadow-[0_8px_22px_rgba(0,0,0,0.3)]'}`
            : `bg-surface text-ink border ${
                win.maximized ? 'rounded-none' : 'rounded-xl'
              } ${active ? 'border-accent/60 shadow-[0_20px_50px_rgba(0,0,0,0.55)]' : 'border-line-strong shadow-[0_10px_28px_rgba(0,0,0,0.35)]'}`
        }`}
      >
        {/* Titlebar */}
        <div
          onPointerDown={(e) => startDrag(e, 'move')}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={onToggleMaximize}
          className={`shrink-0 flex items-center justify-between gap-2 px-2 cursor-default ${
            isXp
              ? `h-[28px] text-white font-semibold text-[12px] tracking-[0.01em] ${
                  active
                    ? 'bg-gradient-to-b from-[#0997ff] via-[#0053ee] to-[#0046d5]'
                    : 'bg-gradient-to-b from-[#9db9eb] via-[#7a96df] to-[#6d8bd7]'
                }`
              : `h-9 border-b border-line text-xs font-medium ${
                  active ? 'bg-elevated text-ink' : 'bg-surface text-ink-muted'
                }`
          }`}
          style={isXp ? { textShadow: active ? '1px 1px 0 rgba(0,0,0,0.45)' : 'none' } : undefined}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <img
              src={meta.xpIcon16}
              alt=""
              width={16}
              height={16}
              className="w-4 h-4 shrink-0 pointer-events-none"
              draggable={false}
            />
            <span className="truncate">
              {win.title}
              {win.dirty ? ' *' : ''}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label={`Minimize ${win.title}`}
              onClick={onMinimize}
              className={
                isXp
                  ? 'w-[21px] h-[21px] rounded-[3px] border border-white/75 bg-gradient-to-b from-[#4993fa] to-[#1758da] hover:brightness-110 flex items-center justify-center text-white cursor-pointer'
                  : 'w-6 h-6 rounded-md hover:bg-canvas flex items-center justify-center text-ink-secondary cursor-pointer'
              }
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label={win.maximized ? `Restore ${win.title}` : `Maximize ${win.title}`}
              onClick={onToggleMaximize}
              className={
                isXp
                  ? 'w-[21px] h-[21px] rounded-[3px] border border-white/75 bg-gradient-to-b from-[#4993fa] to-[#1758da] hover:brightness-110 flex items-center justify-center text-white cursor-pointer'
                  : 'w-6 h-6 rounded-md hover:bg-canvas flex items-center justify-center text-ink-secondary cursor-pointer'
              }
            >
              {win.maximized ? <Copy className="w-2.5 h-2.5" /> : <Square className="w-2.5 h-2.5" />}
            </button>
            <button
              type="button"
              aria-label={`Close ${win.title}`}
              onClick={requestClose}
              className={
                isXp
                  ? 'w-[21px] h-[21px] rounded-[3px] border border-white/75 bg-gradient-to-b from-[#f0765b] to-[#c42f1c] hover:brightness-110 flex items-center justify-center text-white cursor-pointer'
                  : 'w-6 h-6 rounded-md hover:bg-rose-500/20 hover:text-rose-400 flex items-center justify-center text-ink-secondary cursor-pointer'
              }
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Window Body */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-text bg-white dark:bg-canvas">
          {children}
        </div>

        {/* Resize Handle */}
        {!win.maximized && (
          <div
            onPointerDown={(e) => startDrag(e, 'resize')}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            aria-label="Resize window"
            className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize z-20"
            style={{
              backgroundImage:
                'linear-gradient(135deg, transparent 50%, rgba(128,128,128,0.45) 50%, rgba(128,128,128,0.45) 60%, transparent 60%, transparent 75%, rgba(128,128,128,0.45) 75%)',
            }}
          />
        )}
      </div>

      <ConfirmDialog
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        onConfirm={onClose}
        title="Unsaved Changes"
        description={`"${win.title}" has unsaved edits. Close anyway?`}
        confirmLabel="Discard & Close"
        destructive
      />
    </>
  );
};
