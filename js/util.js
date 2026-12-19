// Shared theme tokens (dark), formatting and DOM helpers.

export const C = {
  page: '#0b0b0b',
  surface: '#191919',
  raised: '#212122',
  text: '#efefef',
  text2: '#9c9c9c',
  grid: '#303030',
  axis: '#474747',
  border: 'rgba(255,255,255,0.10)',
  // categorical slots, dark-mode steps, fixed order (validated)
  series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
  // sequential blue ramp, dark surface: low = deep, high = light
  seq: ['#0f4a96', '#1757ac', '#1b64be', '#2370cd', '#257de0', '#338ced', '#519ced', '#6aabf1', '#84b9f3', '#9dc8f7', '#b6d5f8', '#cce3fd'],
  divNeg: '#338ced', divMid: '#383838', divPos: '#eb6263',
  status: { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d' },
};

function hexToRgb(h) {
  const v = parseInt(h.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
function mix(a, b, f) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return A.map((x, i) => Math.round(x + (B[i] - x) * f));
}
export function seqRGB(f) {
  f = Math.min(1, Math.max(0, Number.isFinite(f) ? f : 0));
  const s = C.seq, p = f * (s.length - 1), i = Math.min(s.length - 2, Math.floor(p));
  return mix(s[i], s[i + 1], p - i);
}
export function divRGB(f) {
  // f in [-1, 1]
  f = Math.min(1, Math.max(-1, Number.isFinite(f) ? f : 0));
  return f < 0 ? mix(C.divMid, C.divNeg, -f) : mix(C.divMid, C.divPos, f);
}
export const rgbStr = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export function decimalsFor(data) {
  let allInt = true, lo = Infinity, hi = -Infinity, cnt = 0;
  for (let i = 0; i < data.length; i += Math.max(1, Math.floor(data.length / 400))) {
    const v = data[i];
    if (!Number.isFinite(v)) continue;
    cnt++;
    if (v !== Math.round(v)) allInt = false;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!cnt || allInt) return 0;
  const span = Math.max(Math.abs(hi), Math.abs(lo));
  return span < 3 ? 3 : span < 30 ? 2 : span < 300 ? 1 : 0;
}

export function fmt(v, d = 0) {
  if (v == null || !Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

const pad = (x) => String(x).padStart(2, '0');
export function fmtClock(x) {
  // x = seconds; formatted as UTC wall time (log-local epoch trick), HH:MM:SS
  const s = Math.floor(((x % 86400) + 86400) % 86400);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
export function fmtDur(sec, forceHours = false) {
  if (!Number.isFinite(sec)) return '—';
  const neg = sec < 0;
  let s = Math.floor(Math.abs(sec));
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const body = h || forceHours ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return (neg ? '−' : '') + body;
}
export function fmtHuman(sec) {
  if (!Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h} h ${m} min` : `${m} min ${r} s`;
}
export function fmtHM(sec) {
  if (!Number.isFinite(sec)) return '—';
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}:${pad(m % 60)}`;
}

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export function lowerBound(arr, x) {
  let lo = 0, hi = arr.length - 1;
  if (x <= arr[0]) return 0;
  if (x >= arr[hi]) return hi;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (arr[m] <= x) lo = m; else hi = m;
  }
  return lo;
}

export function throttleRAF(fn) {
  let pending = false, lastArgs;
  return (...args) => {
    lastArgs = args;
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; fn(...lastArgs); });
  };
}

export function niceTicks(lo, hi, count = 5) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (lo === hi) { lo -= 1; hi += 1; }
  const span = hi - lo;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

export const store = {
  get(k, d) { try { const v = localStorage.getItem('flightreplay.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('flightreplay.' + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

// Single floating tooltip shared by canvas components
let tipEl = null;
export function showTip(x, y, html) {
  if (!tipEl) { tipEl = el('div', { class: 'tip' }); document.body.append(tipEl); }
  tipEl.innerHTML = html;
  tipEl.style.display = 'block';
  const r = tipEl.getBoundingClientRect();
  let px = x + 14, py = y + 14;
  if (px + r.width > window.innerWidth - 8) px = x - r.width - 14;
  if (py + r.height > window.innerHeight - 8) py = y - r.height - 14;
  tipEl.style.left = px + 'px';
  tipEl.style.top = py + 'px';
}
export function hideTip() { if (tipEl) tipEl.style.display = 'none'; }
