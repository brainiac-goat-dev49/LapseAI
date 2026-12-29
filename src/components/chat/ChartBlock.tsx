import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';

export type ChartType = 'bar' | 'line' | 'area' | 'pie' | 'donut' | 'scatter';

export interface ChartSeries {
  name: string;
  data: number[];
  color?: string;
}

export interface ChartPoint {
  x: number;
  y: number;
  label?: string;
}

export interface ChartSpec {
  type: ChartType;
  title?: string;
  subtitle?: string;
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  labels?: string[];
  values?: number[];
  series?: ChartSeries[];
  points?: ChartPoint[];
}

const DEFAULT_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#ef4444',
  '#84cc16',
];

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function parseChartSpec(raw: string): { ok: true; spec: ChartSpec } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid chart JSON syntax.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Chart spec must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  const rawType = typeof obj.type === 'string' ? obj.type.toLowerCase() : 'bar';
  const allowed: ChartType[] = ['bar', 'line', 'area', 'pie', 'donut', 'scatter'];
  const type: ChartType = allowed.includes(rawType as ChartType) ? (rawType as ChartType) : 'bar';

  const title = typeof obj.title === 'string' ? obj.title : undefined;
  const subtitle = typeof obj.subtitle === 'string' ? obj.subtitle : undefined;
  const unit = typeof obj.unit === 'string' ? obj.unit : '';
  const xLabel = typeof obj.xLabel === 'string' ? obj.xLabel : undefined;
  const yLabel = typeof obj.yLabel === 'string' ? obj.yLabel : undefined;
  const labels = Array.isArray(obj.labels)
    ? obj.labels.map((item) => String(item))
    : undefined;

  let series: ChartSeries[] | undefined;
  if (Array.isArray(obj.series)) {
    const validSeries: ChartSeries[] = [];
    for (const s of obj.series) {
      if (!s || typeof s !== 'object') continue;
      const rec = s as Record<string, unknown>;
      if (!Array.isArray(rec.data)) continue;
      const data = rec.data.map((n) => (isFiniteNumber(n) ? n : Number(n))).filter((n) => Number.isFinite(n));
      if (data.length === 0) continue;
      validSeries.push({
        name: typeof rec.name === 'string' ? rec.name : `Series ${validSeries.length + 1}`,
        data,
        color: typeof rec.color === 'string' ? rec.color : undefined,
      });
    }
    if (validSeries.length > 0) series = validSeries;
  }

  let values: number[] | undefined;
  if (Array.isArray(obj.values)) {
    const nums = obj.values.map((n) => (isFiniteNumber(n) ? n : Number(n))).filter((n) => Number.isFinite(n));
    if (nums.length > 0) values = nums;
  }

  let points: ChartPoint[] | undefined;
  if (Array.isArray(obj.points)) {
    const validPts: ChartPoint[] = [];
    for (const p of obj.points) {
      if (!p || typeof p !== 'object') continue;
      const rec = p as Record<string, unknown>;
      const x = isFiniteNumber(rec.x) ? rec.x : Number(rec.x);
      const y = isFiniteNumber(rec.y) ? rec.y : Number(rec.y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        validPts.push({ x, y, label: typeof rec.label === 'string' ? rec.label : undefined });
      }
    }
    if (validPts.length > 0) points = validPts;
  }

  if (type === 'scatter') {
    if (!points || points.length === 0) {
      return { ok: false, error: 'Scatter charts require a non-empty "points" array of { x, y } objects.' };
    }
  } else if (!series && !values) {
    return { ok: false, error: 'Chart requires either "values" or "series" numeric data.' };
  }

  return {
    ok: true,
    spec: { type, title, subtitle, unit, xLabel, yLabel, labels, values, series, points },
  };
}

function fmtNum(value: number, unit = ''): string {
  const rounded = Math.abs(value) >= 100 ? value.toFixed(0) : Number(value.toFixed(2)).toString();
  return unit ? `${rounded}${unit}` : rounded;
}

interface HoverInfo {
  label: string;
  entries: Array<{ name: string; value: string; color: string }>;
  x: number;
  y: number;
}

export const ChartBlock: React.FC<{ raw: string }> = ({ raw }) => {
  const parsed = useMemo(() => parseChartSpec(raw), [raw]);
  const [hover, setHover] = useState<HoverInfo | null>(null);

  if (!parsed.ok) {
    return (
      <div className="my-4 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5 text-xs text-rose-500">
        <p className="font-medium mb-1">Could not render chart: {parsed.error}</p>
        <pre className="text-[11px] font-mono text-ink-muted overflow-x-auto whitespace-pre-wrap">{raw}</pre>
      </div>
    );
  }

  const { spec } = parsed;
  const series: ChartSeries[] = spec.series ?? [
    { name: spec.title ?? 'Value', data: spec.values ?? [] },
  ];
  const categoryCount = Math.max(
    spec.labels?.length ?? 0,
    ...series.map((s) => s.data.length),
    1
  );
  const labels =
    spec.labels && spec.labels.length > 0
      ? spec.labels
      : Array.from({ length: categoryCount }, (_, i) => `${i + 1}`);

  return (
    <figure className="my-4 rounded-xl border border-line bg-canvas p-4 overflow-hidden">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          {spec.title && (
            <figcaption className="text-sm font-semibold text-ink leading-snug">
              {spec.title}
            </figcaption>
          )}
          {spec.subtitle && (
            <p className="text-xs text-ink-muted mt-0.5 leading-snug">{spec.subtitle}</p>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-ink-muted shrink-0">
          <BarChart3 className="w-3 h-3" />
          {spec.type}
        </span>
      </div>

      <div className="relative w-full">
        {(spec.type === 'pie' || spec.type === 'donut') && (
          <PieChartSvg
            labels={labels}
            values={series[0]?.data ?? []}
            unit={spec.unit}
            donut={spec.type === 'donut'}
            setHover={setHover}
          />
        )}
        {(spec.type === 'bar' || spec.type === 'line' || spec.type === 'area') && (
          <CartesianChartSvg
            type={spec.type}
            labels={labels}
            series={series}
            unit={spec.unit}
            xLabel={spec.xLabel}
            yLabel={spec.yLabel}
            setHover={setHover}
          />
        )}
        {spec.type === 'scatter' && spec.points && (
          <ScatterChartSvg
            points={spec.points}
            unit={spec.unit}
            xLabel={spec.xLabel}
            yLabel={spec.yLabel}
            setHover={setHover}
          />
        )}

        {hover && (
          <div
            className="pointer-events-none absolute z-20 rounded-lg border border-line bg-elevated px-2.5 py-1.5 shadow-lg text-[11px] min-w-[110px]"
            style={{
              left: `${Math.min(Math.max(hover.x, 8), 72)}%`,
              top: `${Math.min(Math.max(hover.y, 4), 76)}%`,
            }}
          >
            <p className="font-medium text-ink mb-0.5">{hover.label}</p>
            {hover.entries.map((entry, idx) => (
              <div key={idx} className="flex items-center justify-between gap-3 font-mono tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: entry.color }}
                  />
                  {entry.name}
                </span>
                <span className="text-ink font-medium">{entry.value}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {spec.type !== 'pie' && spec.type !== 'donut' && spec.type !== 'scatter' && series.length > 1 && (
        <div className="mt-3 pt-2.5 border-t border-line flex flex-wrap gap-x-4 gap-y-1.5">
          {series.map((s, idx) => (
            <div key={s.name + idx} className="inline-flex items-center gap-1.5 text-[11px] text-ink-secondary">
              <span
                className="w-2.5 h-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length] }}
              />
              <span>{s.name}</span>
            </div>
          ))}
        </div>
      )}
    </figure>
  );
};

interface CartesianProps {
  type: 'bar' | 'line' | 'area';
  labels: string[];
  series: ChartSeries[];
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  setHover: (info: HoverInfo | null) => void;
}

const CartesianChartSvg: React.FC<CartesianProps> = ({
  type,
  labels,
  series,
  unit = '',
  xLabel,
  yLabel,
  setHover,
}) => {
  const width = 620;
  const height = 240;
  const pad = { top: 18, right: 20, bottom: xLabel ? 42 : 30, left: yLabel ? 74 : 60 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allValues = series.flatMap((s) => s.data);
  const rawMax = Math.max(...allValues, 1);
  const rawMin = Math.min(...allValues, 0);
  const yMin = rawMin < 0 ? rawMin * 1.1 : 0;
  const yMax = rawMax > 0 ? rawMax * 1.12 : 1;
  const yRange = yMax - yMin || 1;
  const yToPx = (v: number) => pad.top + plotH - ((v - yMin) / yRange) * plotH;
  const zeroY = yToPx(0);

  const ticks = 4;
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => yMin + (yRange * i) / ticks);
  const count = labels.length;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-auto select-none"
      role="img"
      onMouseLeave={() => setHover(null)}
    >
      {/* Grid lines */}
      {yTicks.map((t, i) => {
        const y = yToPx(t);
        return (
          <g key={i}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y}
              y2={y}
              stroke="currentColor"
              className="text-line"
              strokeWidth={t === 0 ? 1.2 : 0.8}
              strokeDasharray={t === 0 ? undefined : '3 3'}
            />
            <text
              x={pad.left - 8}
              y={y + 3.5}
              textAnchor="end"
              fontSize="10"
              className="fill-ink-muted font-mono tabular-nums"
            >
              {fmtNum(t, unit)}
            </text>
          </g>
        );
      })}

      {/* Bars */}
      {type === 'bar' &&
        labels.map((label, ci) => {
          const groupW = plotW / Math.max(count, 1);
          const barPad = Math.max(4, groupW * 0.18);
          const innerW = Math.max(6, groupW - barPad * 2);
          const barW = Math.max(4, innerW / series.length - (series.length > 1 ? 2 : 0));
          const groupX = pad.left + ci * groupW;

          return (
            <g
              key={label + ci}
              onMouseEnter={() =>
                setHover({
                  label,
                  x: ((groupX + groupW / 2) / width) * 100,
                  y: 12,
                  entries: series.map((s, si) => ({
                    name: s.name,
                    value: fmtNum(s.data[ci] ?? 0, unit),
                    color: s.color ?? DEFAULT_PALETTE[si % DEFAULT_PALETTE.length],
                  })),
                })
              }
            >
              <rect
                x={groupX}
                y={pad.top}
                width={groupW}
                height={plotH}
                fill="transparent"
                className="cursor-crosshair"
              />
              {series.map((s, si) => {
                const v = s.data[ci] ?? 0;
                const y = yToPx(Math.max(v, 0));
                const h = Math.max(1.5, Math.abs(yToPx(v) - zeroY));
                const x = groupX + barPad + si * (barW + 2);
                const color = s.color ?? DEFAULT_PALETTE[si % DEFAULT_PALETTE.length];
                return (
                  <rect
                    key={si}
                    x={x}
                    y={y}
                    width={barW}
                    height={h}
                    rx={3}
                    fill={color}
                    opacity={0.9}
                  />
                );
              })}
              <text
                x={groupX + groupW / 2}
                y={height - (xLabel ? 22 : 10)}
                textAnchor="middle"
                fontSize="10"
                className="fill-ink-muted"
              >
                {label.length > 16 ? `${label.slice(0, 15)}…` : label}
              </text>
            </g>
          );
        })}

      {/* Line / Area */}
      {(type === 'line' || type === 'area') && (
        <>
          {series.map((s, si) => {
            const color = s.color ?? DEFAULT_PALETTE[si % DEFAULT_PALETTE.length];
            const pts = s.data.map((v, idx) => {
              const x =
                count <= 1
                  ? pad.left + plotW / 2
                  : pad.left + (idx / (count - 1)) * plotW;
              return { x, y: yToPx(v), v };
            });
            const d = pts
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
              .join(' ');
            const areaD =
              pts.length > 0
                ? `${d} L ${pts[pts.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z`
                : '';

            return (
              <g key={s.name + si}>
                {type === 'area' && areaD && (
                  <path d={areaD} fill={color} opacity={0.14} />
                )}
                <path
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth={2.2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {pts.map((p, idx) => (
                  <circle key={idx} cx={p.x} cy={p.y} r={3.5} fill={color} stroke="var(--color-canvas)" strokeWidth={1.5} />
                ))}
              </g>
            );
          })}

          {labels.map((label, ci) => {
            const x =
              count <= 1
                ? pad.left + plotW / 2
                : pad.left + (ci / (count - 1)) * plotW;
            const hitW = plotW / Math.max(count, 1);
            return (
              <g key={label + ci}>
                <rect
                  x={x - hitW / 2}
                  y={pad.top}
                  width={hitW}
                  height={plotH}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() =>
                    setHover({
                      label,
                      x: (x / width) * 100,
                      y: 12,
                      entries: series.map((s, si) => ({
                        name: s.name,
                        value: fmtNum(s.data[ci] ?? 0, unit),
                        color: s.color ?? DEFAULT_PALETTE[si % DEFAULT_PALETTE.length],
                      })),
                    })
                  }
                />
                <text
                  x={x}
                  y={height - (xLabel ? 22 : 10)}
                  textAnchor="middle"
                  fontSize="10"
                  className="fill-ink-muted"
                >
                  {label.length > 16 ? `${label.slice(0, 15)}…` : label}
                </text>
              </g>
            );
          })}
        </>
      )}

      {xLabel && (
        <text
          x={pad.left + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          fontSize="10"
          className="fill-ink-secondary font-medium"
        >
          {xLabel}
        </text>
      )}
      {yLabel && (
        <text
          x={14}
          y={pad.top + plotH / 2}
          textAnchor="middle"
          fontSize="10"
          transform={`rotate(-90 14 ${pad.top + plotH / 2})`}
          className="fill-ink-secondary font-medium"
        >
          {yLabel}
        </text>
      )}
    </svg>
  );
};

interface PieProps {
  labels: string[];
  values: number[];
  unit?: string;
  donut: boolean;
  setHover: (info: HoverInfo | null) => void;
}

const PieChartSvg: React.FC<PieProps> = ({ labels, values, unit = '', donut, setHover }) => {
  const total = Math.max(
    values.reduce((acc, v) => acc + Math.max(v, 0), 0),
    1
  );
  const cx = 110;
  const cy = 105;
  const r = 82;
  const innerR = donut ? 46 : 0;

  let startAngle = -Math.PI / 2;
  const slices = values.map((v, i) => {
    const val = Math.max(v, 0);
    const angle = (val / total) * Math.PI * 2;
    const endAngle = startAngle + angle;
    const largeArc = angle > Math.PI ? 1 : 0;

    const x1 = cx + r * Math.cos(startAngle);
    const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);

    let d: string;
    if (donut) {
      const ix1 = cx + innerR * Math.cos(endAngle);
      const iy1 = cy + innerR * Math.sin(endAngle);
      const ix2 = cx + innerR * Math.cos(startAngle);
      const iy2 = cy + innerR * Math.sin(startAngle);
      d = `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2} ${iy2} Z`;
    } else {
      d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
    }

    startAngle = endAngle;
    return {
      d,
      label: labels[i] ?? `Slice ${i + 1}`,
      value: val,
      pct: Math.round((val / total) * 100),
      color: DEFAULT_PALETTE[i % DEFAULT_PALETTE.length],
    };
  });

  return (
    <div className="flex flex-col sm:flex-row items-center justify-center gap-6">
      <svg
        viewBox="0 0 220 210"
        className="w-48 h-48 shrink-0 select-none"
        role="img"
        onMouseLeave={() => setHover(null)}
      >
        {slices.map((slice, idx) => (
          <path
            key={slice.label + idx}
            d={slice.d}
            fill={slice.color}
            stroke="var(--color-canvas)"
            strokeWidth={2}
            className="transition-opacity hover:opacity-85 cursor-pointer"
            onMouseEnter={() =>
              setHover({
                label: slice.label,
                x: 45,
                y: 12,
                entries: [
                  {
                    name: `${slice.pct}%`,
                    value: fmtNum(slice.value, unit),
                    color: slice.color,
                  },
                ],
              })
            }
          />
        ))}
        {donut && (
          <text
            x={cx}
            y={cy + 4}
            textAnchor="middle"
            fontSize="14"
            className="fill-ink font-mono font-semibold tabular-nums"
          >
            {fmtNum(total, unit)}
          </text>
        )}
      </svg>

      <div className="space-y-1.5 min-w-[160px]">
        {slices.map((slice, idx) => (
          <div key={slice.label + idx} className="flex items-center justify-between gap-4 text-xs">
            <span className="inline-flex items-center gap-2 text-ink-secondary">
              <span
                className="w-2.5 h-2.5 rounded-sm shrink-0"
                style={{ backgroundColor: slice.color }}
              />
              <span className="truncate max-w-[130px]">{slice.label}</span>
            </span>
            <span className="font-mono tabular-nums text-ink">
              {fmtNum(slice.value, unit)} <span className="text-ink-muted">({slice.pct}%)</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

interface ScatterProps {
  points: ChartPoint[];
  unit?: string;
  xLabel?: string;
  yLabel?: string;
  setHover: (info: HoverInfo | null) => void;
}

const ScatterChartSvg: React.FC<ScatterProps> = ({
  points,
  unit = '',
  xLabel,
  yLabel,
  setHover,
}) => {
  const width = 620;
  const height = 240;
  const pad = { top: 18, right: 20, bottom: xLabel ? 42 : 30, left: yLabel ? 74 : 60 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const xRange = xMax - xMin || 1;
  const yRange = yMax - yMin || 1;

  const xToPx = (x: number) => pad.left + ((x - xMin) / xRange) * plotW;
  const yToPx = (y: number) => pad.top + plotH - ((y - yMin) / yRange) * plotH;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-auto select-none"
      role="img"
      onMouseLeave={() => setHover(null)}
    >
      {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
        const y = pad.top + plotH * (1 - t);
        const val = yMin + yRange * t;
        return (
          <g key={i}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y}
              y2={y}
              stroke="currentColor"
              className="text-line"
              strokeWidth={0.8}
              strokeDasharray="3 3"
            />
            <text
              x={pad.left - 8}
              y={y + 3.5}
              textAnchor="end"
              fontSize="10"
              className="fill-ink-muted font-mono tabular-nums"
            >
              {fmtNum(val, unit)}
            </text>
          </g>
        );
      })}
      {points.map((p, idx) => {
        const cx = xToPx(p.x);
        const cy = yToPx(p.y);
        return (
          <circle
            key={idx}
            cx={cx}
            cy={cy}
            r={5}
            fill={DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length]}
            fillOpacity={0.88}
            stroke="var(--color-canvas)"
            strokeWidth={1.5}
            className="cursor-pointer"
            onMouseEnter={() =>
              setHover({
                label: p.label ?? `Point ${idx + 1}`,
                x: (cx / width) * 100,
                y: (cy / height) * 100,
                entries: [
                  { name: xLabel ?? 'x', value: fmtNum(p.x), color: DEFAULT_PALETTE[0] },
                  { name: yLabel ?? 'y', value: fmtNum(p.y, unit), color: DEFAULT_PALETTE[1] },
                ],
              })
            }
          />
        );
      })}
      {xLabel && (
        <text
          x={pad.left + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          fontSize="10"
          className="fill-ink-secondary font-medium"
        >
          {xLabel}
        </text>
      )}
      {yLabel && (
        <text
          x={14}
          y={pad.top + plotH / 2}
          textAnchor="middle"
          fontSize="10"
          transform={`rotate(-90 14 ${pad.top + plotH / 2})`}
          className="fill-ink-secondary font-medium"
        >
          {yLabel}
        </text>
      )}
    </svg>
  );
};
