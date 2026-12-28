import React, { useEffect, useRef, useState } from 'react';
import {
  Circle,
  CloudUpload,
  Download,
  Eraser,
  Minus,
  Pencil,
  Save,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react';
import { uploadBlobToCloudinary } from '../../../services/cloudinary';
import { desktopVfs } from '../../../services/containerVfs';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';

type Tool = 'brush' | 'eraser' | 'line' | 'rect' | 'circle';

const COLORS = [
  '#111827', '#ffffff', '#ef4444', '#f97316', '#eab308',
  '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899',
];

export const PaintApp: React.FC = () => {
  const { cloudinaryConfig, addCloudinaryAsset } = useDesktopStore();
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>('brush');
  const [color, setColor] = useState('#3b82f6');
  const [size, setSize] = useState(5);
  const [history, setHistory] = useState<ImageData[]>([]);
  const drawing = useRef<{ active: boolean; startX: number; startY: number; snap: ImageData | null }>({
    active: false,
    startX: 0,
    startY: 0,
    snap: null,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }, []);

  const getPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    setHistory((h) => [...h.slice(-15), snap]);
    const pt = getPt(e);
    drawing.current = { active: true, startX: pt.x, startY: pt.y, snap };
    if (tool === 'brush' || tool === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.strokeStyle = tool === 'eraser' ? '#ffffff' : color;
      ctx.lineWidth = tool === 'eraser' ? size * 2.5 : size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
      ctx.stroke();
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current.active) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getPt(e);
    if (tool === 'brush' || tool === 'eraser') {
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      return;
    }
    if (drawing.current.snap) ctx.putImageData(drawing.current.snap, 0, 0);
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (tool === 'line') {
      ctx.moveTo(drawing.current.startX, drawing.current.startY);
      ctx.lineTo(pt.x, pt.y);
    } else if (tool === 'rect') {
      ctx.rect(
        drawing.current.startX,
        drawing.current.startY,
        pt.x - drawing.current.startX,
        pt.y - drawing.current.startY
      );
    } else if (tool === 'circle') {
      const rx = Math.abs(pt.x - drawing.current.startX) / 2;
      const ry = Math.abs(pt.y - drawing.current.startY) / 2;
      const cx = (pt.x + drawing.current.startX) / 2;
      const cy = (pt.y + drawing.current.startY) / 2;
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
  };

  const onPointerUp = () => {
    drawing.current.active = false;
    drawing.current.snap = null;
  };

  const undo = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || history.length === 0) return;
    const prev = history[history.length - 1];
    ctx.putImageData(prev, 0, 0);
    setHistory((h) => h.slice(0, -1));
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    setHistory((h) => [...h.slice(-15), ctx.getImageData(0, 0, canvas.width, canvas.height)]);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  const getPngBlob = (): Promise<Blob> =>
    new Promise((resolve, reject) => {
      canvasRef.current?.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Canvas export failed'))),
        'image/png'
      );
    });

  const saveToVfs = async () => {
    const blob = await getPngBlob();
    const u8 = new Uint8Array(await blob.arrayBuffer());
    const name = `/home/user/pictures/sketch-${Date.now().toString(36)}.png`;
    await desktopVfs.write(name, u8, { mime: 'image/png' });
    pushToast('Saved to Pictures', name, 'success');
  };

  const downloadPng = async () => {
    const blob = await getPngBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paint-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast('Saved to phone/device', 'PNG image downloaded.', 'success');
  };

  const uploadToCloud = async () => {
    try {
      const blob = await getPngBlob();
      const asset = await uploadBlobToCloudinary(
        blob,
        `paint-${Date.now()}.png`,
        cloudinaryConfig
      );
      addCloudinaryAsset(asset);
      pushToast('Uploaded to Cloudinary', asset.secureUrl, 'success');
    } catch (err) {
      pushToast('Cloud upload failed', err instanceof Error ? err.message : String(err), 'warning');
    }
  };

  const tools: { id: Tool; icon: React.ComponentType<{ className?: string }>; label: string }[] = [
    { id: 'brush', icon: Pencil, label: 'Brush' },
    { id: 'eraser', icon: Eraser, label: 'Eraser' },
    { id: 'line', icon: Minus, label: 'Line' },
    { id: 'rect', icon: Square, label: 'Rectangle' },
    { id: 'circle', icon: Circle, label: 'Circle' },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas text-ink text-xs">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 border-b border-line bg-surface">
        <div className="flex items-center gap-1">
          {tools.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              title={label}
              aria-label={label}
              className={`p-1.5 rounded cursor-pointer ${
                tool === id ? 'bg-accent text-white' : 'hover:bg-elevated text-ink-secondary'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
          <button
            type="button"
            onClick={undo}
            disabled={history.length === 0}
            title="Undo"
            aria-label="Undo"
            className="p-1.5 rounded hover:bg-elevated disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={clear}
            title="Clear canvas"
            aria-label="Clear canvas"
            className="p-1.5 rounded hover:bg-rose-500/15 text-rose-500 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void saveToVfs()}
            className="px-2 py-1 rounded bg-accent text-white hover:bg-accent-hover flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3 h-3" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={() => void downloadPng()}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
            title="Save PNG to phone/device"
          >
            <Download className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => void uploadToCloud()}
            className="px-2 py-1 rounded border border-line hover:bg-elevated flex items-center gap-1 cursor-pointer"
            title="Upload PNG to Cloudinary BYOV"
          >
            <CloudUpload className="w-3 h-3 text-sky-500" />
          </button>
        </div>
      </div>

      {/* Color & Size Strip */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-line bg-elevated/40">
        <div className="flex items-center gap-1">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                setColor(c);
                if (tool === 'eraser') setTool('brush');
              }}
              aria-label={`Color ${c}`}
              className={`w-5 h-5 rounded border cursor-pointer ${
                color === c ? 'border-accent ring-2 ring-accent/40' : 'border-black/25'
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-[11px] font-mono text-ink-muted">
          <span>Size {size}px</span>
          <input
            type="range"
            min={1}
            max={24}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            className="forge-slider w-24"
          />
        </label>
      </div>

      {/* Canvas Workspace */}
      <div className="flex-1 overflow-auto p-3 flex items-center justify-center bg-[#cbd5e1] dark:bg-[#1a1d26]">
        <canvas
          ref={canvasRef}
          width={680}
          height={420}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
          className="bg-white shadow-lg border border-black/20 max-w-full max-h-full touch-none cursor-crosshair"
        />
      </div>
    </div>
  );
};
