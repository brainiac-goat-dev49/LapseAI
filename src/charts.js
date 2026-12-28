// Modern SVG chart renderer (bar / line / area / scatter / pie / donut / histogram).
// Dependency-free. Returns an SVG string sized via viewBox so it fills its container.
// v2: gradients, rounded bars, smooth paths, hover states, animated draw-in,
// modern palette + typography, dark/light aware via spec.theme.

const PALETTE_DARK = ["#8b5cf6", "#22d3ee", "#f472b6", "#facc15", "#4ade80", "#fb923c", "#a78bfa", "#38bdf8", "#f87171", "#2dd4bf"];
const PALETTE_LIGHT = ["#6d28d9", "#0284c7", "#db2777", "#b45309", "#15803d", "#c2410c", "#7c3aed", "#0369a1", "#dc2626", "#0f766e"];
const PALETTE = PALETTE_DARK;

function themeOf(spec) {
  const t = String(spec.theme || spec.mode || "dark").toLowerCase();
  const light = t === "light" || t === "paper";
  return light ? {
    ink: "#0f172a", dim: "#64748b", grid: "#e2e8f0", axis: "#94a3b8",
    bg: "#ffffff", bg2: "#f8fafc", card: "#ffffff", dotBg: "#ffffff"
  } : {
    ink: "#eef2ff", dim: "#94a3b8", grid: "rgba(148,163,184,.14)", axis: "#334155",
    bg: "#0b0e17", bg2: "#111524", card: "#0b0e17", dotBg: "#0b0e17"
  };
}

function esc(s){
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function fmtNum(n){
  if (typeof n !== "number" || !isFinite(n)) return String(n);
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "k";
  if (a === 0) return "0";
  if (a < 1) return String(Math.round(n * 1000) / 1000);
  return String(Math.round(n * 100) / 100);
}
function niceTicks(min, max, count){
  count = count || 5;
  if (min === max) { if (min === 0) return [0, 1]; min = Math.min(0, min); max = Math.max(1, max); }
  const span = max - min;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const out = [];
  for (let v = start; v <= end + step * 1e-6; v += step) out.push(Math.round(v / step) * step);
  return out;
}
function truncate(s, n){
  s = String(s);
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
function smoothPath(pts){
  // Catmull-Rom -> bezier for smooth lines
  if (pts.length < 3) return pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  let d = "M" + pts[0][0].toFixed(1) + " " + pts[0][1].toFixed(1);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += " C" + c1x.toFixed(1) + " " + c1y.toFixed(1) + "," + c2x.toFixed(1) + " " + c2y.toFixed(1) + "," + p2[0].toFixed(1) + " " + p2[1].toFixed(1);
  }
  return d;
}

export function normalizeSpec(input){
  let spec = input;
  if (typeof spec === "string") { try { spec = JSON.parse(spec); } catch(e){ throw new Error("chart: spec is not valid JSON"); } }
  if (!spec || typeof spec !== "object") throw new Error("chart: missing spec");
  const type = String(spec.type || "bar").toLowerCase();
  let labels = spec.labels || spec.categories || null;
  let series = spec.series || null;

  if (!series) {
    if (Array.isArray(spec.data)) {
      if (spec.data.length && typeof spec.data[0] === "object" && spec.data[0] && ("value" in spec.data[0] || "y" in spec.data[0])) {
        labels = spec.data.map(d => d.label != null ? d.label : (d.x != null ? d.x : ""));
        series = [{ name: spec.name || "value", values: spec.data.map(d => Number(d.value != null ? d.value : d.y)) }];
      } else if (spec.data.length && typeof spec.data[0] === "object" && Array.isArray(spec.data[0])) {
        labels = spec.data.map(d => d[0]);
        series = [{ name: spec.name || "value", values: spec.data.map(d => Number(d[1])) }];
      } else {
        labels = spec.data.map((_, i) => String(i + 1));
        series = [{ name: spec.name || "value", values: spec.data.map(Number) }];
      }
    } else if (spec.data && typeof spec.data === "object") {
      labels = Object.keys(spec.data);
      series = [{ name: spec.name || "value", values: Object.values(spec.data).map(Number) }];
    }
  }
  if (!series) {
    if (spec.values) series = [{ name: spec.name || "value", values: spec.values.map(Number) }];
    else throw new Error("chart: need `series` or `data`");
  }
  if (!Array.isArray(series)) series = [series];
  series = series.map((s, i) => {
    if (Array.isArray(s)) return { name: spec.seriesNames ? spec.seriesNames[i] : "series " + (i + 1), values: s.map(Number) };
    return { name: s.name || "series " + (i + 1), values: (s.values || s.data || []).map(v => (v == null ? null : Number(v))) };
  });
  const n = Math.max(...series.map(s => s.values.length), 0);
  if (!labels) labels = Array.from({ length: n }, (_, i) => String(i + 1));
  while (labels.length < n) labels.push(String(labels.length + 1));
  return {
    type, labels, series,
    title: spec.title || "", subtitle: spec.subtitle || "",
    xLabel: spec.xLabel || spec.x_label || "", yLabel: spec.yLabel || spec.y_label || "",
    stacked: !!spec.stacked, height: Math.max(120, Math.min(2000, Number(spec.height) || 400)),
    width: Math.max(160, Math.min(3000, Number(spec.width) || 760)),
    showLegend: spec.legend !== false, showValues: !!spec.showValues,
    theme: spec.theme || "dark", smooth: spec.smooth !== false,
    showGrid: spec.showGrid !== false, animate: spec.animate !== false
  };
}

const FONT = "Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

export function renderChart(input){
  const s = normalizeSpec(input);
  const T = themeOf(s);
  const pal = (String(s.theme).toLowerCase() === "light") ? PALETTE_LIGHT : PALETTE_DARK;
  const W = s.width, H = s.height;
  const hasLegend = s.showLegend && s.series.length > 1;
  const M = { top: (s.title ? 60 : 32) + (hasLegend ? 22 : 0), right: 26, bottom: s.xLabel ? 64 : 50, left: 64 };
  const iw = W - M.left - M.right, ih = H - M.top - M.bottom;
  const parts = [];
  const defs = [];
  const uid = "c" + Math.random().toString(36).slice(2, 8);

  // background: subtle gradient card
  defs.push(`<linearGradient id="${uid}bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${T.bg2}"/><stop offset="100%" stop-color="${T.bg}"/></linearGradient>`);
  pal.forEach((c, i) => {
    defs.push(`<linearGradient id="${uid}b${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${c}"/><stop offset="100%" stop-color="${c}" stop-opacity=".72"/></linearGradient>`);
  });

  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="url(#${uid}bg)" stroke="${T.grid}" stroke-width="1"/>`);
  if (s.title) {
    parts.push(`<text x="${M.left - 20}" y="30" fill="${T.ink}" font-size="16" font-weight="700" letter-spacing="-.01em" font-family="${FONT}">${esc(s.title)}</text>`);
    if (s.subtitle) parts.push(`<text x="${M.left - 20}" y="48" fill="${T.dim}" font-size="12" font-family="${FONT}">${esc(s.subtitle)}</text>`);
  }

  const isPie = s.type === "pie" || s.type === "donut";
  if (isPie) {
    const vals = s.series[0].values.map(v => Math.max(0, v || 0));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = W * 0.36, cy = M.top + ih / 2, R = Math.min(iw * 0.44, ih * 0.48);
    const inner = s.type === "donut" ? R * 0.60 : 0;
    let ang = -Math.PI / 2;
    // soft shadow
    defs.push(`<filter id="${uid}sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="5" flood-opacity=".28"/></filter>`);
    vals.forEach((v, i) => {
      const a2 = ang + (v / total) * Math.PI * 2;
      const large = (a2 - ang) > Math.PI ? 1 : 0;
      const x1 = cx + R * Math.cos(ang), y1 = cy + R * Math.sin(ang);
      const x2 = cx + R * Math.cos(a2), y2 = cy + R * Math.sin(a2);
      const color = pal[i % pal.length];
      let d;
      if (inner > 0) {
        const ix1 = cx + inner * Math.cos(a2), iy1 = cy + inner * Math.sin(a2);
        const ix2 = cx + inner * Math.cos(ang), iy2 = cy + inner * Math.sin(ang);
        d = `M${x1.toFixed(1)} ${y1.toFixed(1)} A${R.toFixed(1)} ${R.toFixed(1)} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L${ix1.toFixed(1)} ${iy1.toFixed(1)} A${inner.toFixed(1)} ${inner.toFixed(1)} 0 ${large} 0 ${ix2.toFixed(1)} ${iy2.toFixed(1)} Z`;
      } else {
        d = `M${cx.toFixed(1)} ${cy.toFixed(1)} L${x1.toFixed(1)} ${y1.toFixed(1)} A${R.toFixed(1)} ${R.toFixed(1)} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
      }
      const pct = ((v / total) * 100).toFixed(1);
      parts.push(`<path class="slice" d="${d}" fill="${color}" stroke="${T.bg}" stroke-width="2" filter="url(#${uid}sh)" opacity="0"><title>${esc(s.labels[i] || "")}: ${fmtNum(v)} (${pct}%)</title><animate attributeName="opacity" from="0" to="1" dur=".5s" begin="${(i * 0.06).toFixed(2)}s" fill="freeze"/></path>`);
      if (v / total > 0.045) {
        const mid = (ang + a2) / 2, lr = inner > 0 ? (R + inner) / 2 : R * 0.66;
        const light = i % 3 === 1;
        parts.push(`<text x="${(cx + lr * Math.cos(mid)).toFixed(1)}" y="${(cy + lr * Math.sin(mid)).toFixed(1)}" fill="${light ? T.bg : "#fff"}" font-size="11" font-weight="800" text-anchor="middle" dominant-baseline="middle" font-family="${FONT}">${pct}%</text>`);
      }
      ang = a2;
    });
    if (inner > 0){
      parts.push(`<text x="${cx.toFixed(1)}" y="${(cy - 4).toFixed(1)}" fill="${T.ink}" font-size="22" font-weight="800" text-anchor="middle" font-family="${FONT}">${fmtNum(total)}</text>`);
      parts.push(`<text x="${cx.toFixed(1)}" y="${(cy + 16).toFixed(1)}" fill="${T.dim}" font-size="11" text-anchor="middle" font-family="${FONT}">total</text>`);
    }
    const lx = W * 0.68, ly = M.top + 14;
    s.labels.slice(0, vals.length).forEach((l, i) => {
      const y = ly + i * 23;
      if (y > H - 22) return;
      parts.push(`<g class="leg" opacity="0"><animate attributeName="opacity" from="0" to="1" dur=".4s" begin="${(0.2 + i * 0.04).toFixed(2)}s" fill="freeze"/><rect x="${lx.toFixed(1)}" y="${(y - 9).toFixed(1)}" width="11" height="11" rx="3.5" fill="${pal[i % pal.length]}"/><text x="${(lx + 18).toFixed(1)}" y="${y.toFixed(1)}" fill="${T.ink}" font-size="12.5" font-family="${FONT}">${esc(truncate(l, 24))}</text><text x="${(W - M.right).toFixed(1)}" y="${y.toFixed(1)}" fill="${T.dim}" font-size="12" text-anchor="end" font-family="${MONO}">${fmtNum(vals[i])}</text></g>`);
    });
    return wrap(parts, W, H, defs, T, s);
  }

  // ------- cartesian -------
  const flat = [];
  for (const ser of s.series) for (const v of ser.values) if (v != null && isFinite(v)) flat.push(v);
  if (!flat.length) throw new Error("chart: no numeric values");
  const isHist = s.type === "histogram";
  let xMin = 0, xMax = Math.max(1, s.labels.length - 1);

  let yVals;
  if (isHist) {
    const bins = Math.max(4, Math.min(30, Math.round(Math.sqrt(flat.length) * 1.7)));
    const lo = Math.min(...flat), hi = Math.max(...flat);
    const bw = (hi - lo) / bins || 1;
    const counts = new Array(bins).fill(0);
    flat.forEach(v => { const i = Math.min(bins - 1, Math.floor((v - lo) / bw)); counts[i]++; });
    s.labels = Array.from({ length: bins }, (_, i) => fmtNum(lo + i * bw) + "–" + fmtNum(lo + (i + 1) * bw));
    s.series = [{ name: "count", values: counts }];
    xMax = bins - 1;
    yVals = counts;
  } else {
    yVals = flat;
  }

  let yMin = Math.min(0, ...yVals);
  let yMax = Math.max(...yVals);
  if (s.stacked && s.type === "bar") {
    const totals = s.labels.map((_, i) => s.series.reduce((a, ser) => a + (ser.values[i] || 0), 0));
    yMax = Math.max(...totals, 1);
    yMin = Math.min(0, ...totals);
  }
  if (yMax === yMin) yMax = yMin + 1;
  const ticks = niceTicks(yMin, yMax, 5);
  const t0 = ticks[0], t1 = ticks[ticks.length - 1];

  const X = i => M.left + (xMax === xMin ? iw / 2 : ((i - xMin) / (xMax - xMin)) * iw);
  const Y = v => M.top + ih - ((v - t0) / (t1 - t0)) * ih;

  if (s.showGrid) {
    ticks.forEach(t => {
      const y = Y(t);
      parts.push(`<line x1="${M.left}" y1="${y.toFixed(1)}" x2="${M.left + iw}" y2="${y.toFixed(1)}" stroke="${t === 0 ? T.axis : T.grid}" stroke-width="1" ${t === 0 ? "" : 'stroke-dasharray="3 4"'}/>`);
      parts.push(`<text x="${M.left - 10}" y="${(y + 4).toFixed(1)}" fill="${T.dim}" font-size="11" text-anchor="end" font-family="${MONO}">${esc(fmtNum(t))}</text>`);
    });
  } else {
    ticks.forEach(t => {
      const y = Y(t);
      parts.push(`<text x="${M.left - 10}" y="${(y + 4).toFixed(1)}" fill="${T.dim}" font-size="11" text-anchor="end" font-family="${MONO}">${esc(fmtNum(t))}</text>`);
    });
  }
  parts.push(`<line x1="${M.left}" y1="${M.top}" x2="${M.left}" y2="${M.top + ih}" stroke="${T.axis}" stroke-width="1.2"/>`);
  parts.push(`<line x1="${M.left}" y1="${(M.top + ih).toFixed(1)}" x2="${M.left + iw}" y2="${(M.top + ih).toFixed(1)}" stroke="${T.axis}" stroke-width="1.2"/>`);

  const step = Math.ceil(s.labels.length / Math.max(2, Math.floor(iw / 72)));
  s.labels.forEach((l, i) => {
    if (i % step !== 0) return;
    const x = X(i);
    parts.push(`<text x="${x.toFixed(1)}" y="${M.top + ih + 20}" fill="${T.dim}" font-size="11.5" text-anchor="middle" font-family="${FONT}">${esc(truncate(l, 14))}</text>`);
  });

  if (s.type === "bar") {
    const groups = s.stacked ? 1 : s.series.length;
    const slot = iw / Math.max(1, s.labels.length);
    const bw = Math.max(4, Math.min(46, (slot * 0.68) / groups));
    s.labels.forEach((_, i) => {
      let stackTop = 0;
      s.series.forEach((ser, si) => {
        const v = ser.values[i];
        if (v == null || !isFinite(v)) return;
        const col = pal[si % pal.length];
        const x = s.stacked ? X(i) - bw / 2 : X(i) - (groups * bw) / 2 + si * bw + (slot - groups * bw) / 2 + (groups * bw - groups * bw) / 2;
        // center grouped bars on the tick:
        const gx = s.stacked ? X(i) - bw / 2 : X(i) - (groups * bw + (groups - 1) * 4) / 2 + si * (bw + 4);
        const y0 = s.stacked ? Y(stackTop) : Y(0);
        const y1 = s.stacked ? Y(stackTop + v) : Y(v);
        const h = Math.max(2, Math.abs(y0 - y1));
        const y = Math.min(y0, y1);
        const rx = Math.min(6, bw / 2.4);
        parts.push(`<rect class="bar" x="${gx.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(1)}" fill="url(#${uid}b${si % pal.length})" stroke="${col}" stroke-opacity=".35" stroke-width="1"><title>${esc(s.labels[i])} — ${esc(ser.name)}: ${fmtNum(v)}</title></rect>`);
        if (s.stacked) stackTop += v;
        if (s.showValues && !s.stacked) parts.push(`<text x="${(gx + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" fill="${T.dim}" font-size="10.5" font-weight="700" text-anchor="middle" font-family="${MONO}">${esc(fmtNum(v))}</text>`);
      });
    });
  } else if (s.type === "line" || s.type === "area") {
    s.series.forEach((ser, si) => {
      const color = pal[si % pal.length];
      const pts = [];
      ser.values.forEach((v, i) => { if (v != null && isFinite(v)) pts.push([X(i), Y(v), v, i]); });
      if (!pts.length) return;
      const dpath = s.smooth ? smoothPath(pts) : pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
      const gid = uid + "g" + si;
      defs.push(`<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".42"/><stop offset="100%" stop-color="${color}" stop-opacity=".03"/></linearGradient>`);
      if (s.type === "area") {
        parts.push(`<path d="${dpath} L${pts[pts.length - 1][0].toFixed(1)} ${Y(0).toFixed(1)} L${pts[0][0].toFixed(1)} ${Y(0).toFixed(1)} Z" fill="url(#${gid})"/>`);
      }
      // glow under stroke
      parts.push(`<path class="lineglow" d="${dpath}" fill="none" stroke="${color}" stroke-opacity=".28" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>`);
      parts.push(`<path class="line" d="${dpath}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`);
      const dotEvery = Math.ceil(pts.length / 36);
      pts.forEach((p, i) => {
        if (i % dotEvery && i !== pts.length - 1) return;
        parts.push(`<circle class="dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.4" fill="${T.dotBg}" stroke="${color}" stroke-width="2.2"><title>${esc(s.labels[p[3]])} — ${esc(ser.name)}: ${fmtNum(p[2])}</title></circle>`);
      });
      // end value badge
      const last = pts[pts.length - 1];
      if (pts.length > 1) parts.push(`<g><rect x="${(last[0] + 8).toFixed(1)}" y="${(last[1] - 12).toFixed(1)}" width="${Math.min(72, String(fmtNum(last[2])).length * 8 + 16).toFixed(0)}" height="22" rx="11" fill="${color}"/><text x="${(last[0] + 8 + Math.min(72, String(fmtNum(last[2])).length * 8 + 16) / 2).toFixed(1)}" y="${(last[1] + 3.5).toFixed(1)}" fill="#fff" font-size="11" font-weight="800" text-anchor="middle" font-family="${FONT}">${esc(fmtNum(last[2]))}</text></g>`);
    });
  } else if (s.type === "scatter") {
    s.series.forEach((ser, si) => {
      const color = pal[si % pal.length];
      ser.values.forEach((v, i) => {
        if (v == null || !isFinite(v)) return;
        parts.push(`<circle class="dot" cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="4.4" fill="${color}" fill-opacity=".85" stroke="#fff" stroke-opacity=".5" stroke-width="1"><title>${esc(s.labels[i])} — ${esc(ser.name)}: ${fmtNum(v)}</title></circle>`);
      });
    });
  } else if (s.type === "histogram") {
    const bw = Math.max(3, iw / s.labels.length - 3);
    s.labels.forEach((l, i) => {
      const v = s.series[0].values[i];
      const x = X(i) - bw / 2, y = Y(v);
      parts.push(`<rect class="bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(2, Y(0) - y).toFixed(1)}" rx="3" fill="url(#${uid}b0)"><title>${esc(l)}: ${fmtNum(v)}</title></rect>`);
    });
  } else {
    throw new Error("chart: unknown type '" + s.type + "'");
  }

  if (s.yLabel) parts.push(`<text x="16" y="${M.top + ih / 2}" fill="${T.dim}" font-size="12" font-weight="600" text-anchor="middle" transform="rotate(-90 16 ${M.top + ih / 2})" font-family="${FONT}">${esc(s.yLabel)}</text>`);
  if (s.xLabel) parts.push(`<text x="${M.left + iw / 2}" y="${H - 12}" fill="${T.dim}" font-size="12" font-weight="600" text-anchor="middle" font-family="${FONT}">${esc(s.xLabel)}</text>`);

  if (hasLegend) {
    let lx = M.left;
    s.series.forEach((ser, i) => {
      parts.push(`<g class="leg"><rect x="${lx}" y="${M.top - 22}" width="10" height="10" rx="3" fill="${pal[i % pal.length]}"/><text x="${lx + 15}" y="${M.top - 13}" fill="${T.dim}" font-size="12" font-weight="600" font-family="${FONT}">${esc(truncate(ser.name, 24))}</text></g>`);
      lx += 30 + Math.min(190, ser.name.length * 7);
    });
  }

  return wrap(parts, W, H, defs, T, s);
}

function wrap(parts, W, H, defs, T, s){
  const anim = s && s.animate === false ? "" : `<style>
.chart-anim .bar{transition:opacity .15s,filter .15s;cursor:pointer}
.chart-anim .bar:hover{filter:brightness(1.25)}
.chart-anim .dot{transition:r .15s;cursor:pointer}
.chart-anim .dot:hover{stroke-width:3}
.chart-anim .line{stroke-dasharray:2400;stroke-dashoffset:2400;animation:draw 1.1s ease forwards}
.chart-anim .lineglow{opacity:.35}
.chart-anim .leg{cursor:default}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes fadeUp{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
</style>`;
  return `<svg class="chart-anim" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" font-family="${FONT}">` +
    (defs.length ? "<defs>" + defs.join("") + "</defs>" : "") + anim +
    parts.join("") + "</svg>";
}
