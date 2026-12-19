// X–Y scatter on canvas: points coloured by a third channel (sequential ramp), the
// current playback sample ringed, nearest-point hover and click-to-seek.
import { C, el, fmt, niceTicks, seqRGB, rgbStr, showTip, hideTip, decimalsFor } from './util.js';

export class Scatter {
  constructor(app, parent, { title, sub, x, y, color, filter = 'airborne', height = 340, onRemove, onEdit }) {
    this.app = app;
    this.cfg = { x, y, color, filter };
    this.canvas = el('canvas', { class: 'scatter-canvas', style: { height: height + 'px' } });
    this.legend = el('div', { class: 'scatter-legend' });
    this.card = el('section', { class: 'card chart-card' },
      el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, title), sub ? el('p', { class: 'sub' }, sub) : null),
        el('div', { class: 'card-actions' },
          onEdit ? el('button', { class: 'ghost sm', onclick: onEdit }, 'Edit') : null,
          onRemove ? el('button', { class: 'ghost sm', onclick: onRemove }, 'Remove') : null)),
      el('div', { class: 'scatter-wrap' }, this.canvas), this.legend);
    parent.append(this.card);
    const dd = (c) => (c.decimals != null ? Math.min(c.decimals, 3) : decimalsFor(c.data));
    this.dx = dd(x); this.dy = dd(y); this.dc = color ? dd(color) : 0;
    this.canvas.addEventListener('mousemove', (e) => this.onMove(e));
    this.canvas.addEventListener('mouseleave', () => { hideTip(); this.hoverI = -1; this.draw(); });
    this.canvas.addEventListener('click', (e) => { const i = this.nearest(e); if (i >= 0) app.seek(app.log.t[i]); });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.canvas);
    this.offTime = app.on('time', () => { const i = app.idx(app.cur); if (i !== this.curI) { this.curI = i; this.draw(); } });
    this.offView = app.on('view', () => { if (this.cfg.filter === 'view') this.draw(); });
    this.hoverI = -1;
  }

  indices() {
    const { app } = this; const A = app.A; const n = app.log.n; const t = app.log.t;
    const { x, y, filter } = this.cfg;
    const out = [];
    const [v0, v1] = app.view || [0, app.duration];
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(x.data[i]) || !Number.isFinite(y.data[i])) continue;
      if (filter === 'airborne' && A.takeoff >= 0 && !A.airborne[i]) continue;
      if (filter === 'view' && (t[i] < v0 || t[i] > v1)) continue;
      out.push(i);
    }
    return out;
  }

  layout() {
    const cv = this.canvas, dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    return { w, h, dpr, L: 62, R: 14, T: 12, B: 40 };
  }

  draw() {
    const { x, y, color } = this.cfg;
    const idx = this.indices();
    this.idxs = idx;
    const g = this.layout();
    const { w, h, dpr, L, R, T, B } = g;
    if (!w) return;
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!idx.length) { ctx.fillStyle = C.text2; ctx.font = '12px system-ui'; ctx.fillText('No samples in range', L, T + 20); return; }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, c0 = Infinity, c1 = -Infinity;
    for (const i of idx) {
      const a = x.data[i], b = y.data[i];
      if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < y0) y0 = b; if (b > y1) y1 = b;
      if (color) { const c = color.data[i]; if (Number.isFinite(c)) { if (c < c0) c0 = c; if (c > c1) c1 = c; } }
    }
    const px = (x1 - x0) * 0.04 || 1, py = (y1 - y0) * 0.06 || 1;
    x0 -= px; x1 += px; y0 -= py; y1 += py;
    const X = (v) => L + ((v - x0) / (x1 - x0)) * (w - L - R);
    const Y = (v) => h - B - ((v - y0) / (y1 - y0)) * (h - T - B);
    this.map = { X, Y };
    // grid + axes
    ctx.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.lineWidth = 1;
    const xt = niceTicks(x0, x1, Math.max(3, Math.floor((w - L - R) / 90)));
    const yt = niceTicks(y0, y1, Math.max(3, Math.floor((h - T - B) / 50)));
    ctx.strokeStyle = C.grid; ctx.fillStyle = C.text2;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const v of xt) { const xx = Math.round(X(v)) + 0.5; ctx.beginPath(); ctx.moveTo(xx, T); ctx.lineTo(xx, h - B); ctx.stroke(); ctx.fillText(fmt(v, stepDec(xt)), xx, h - B + 6); }
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const v of yt) { const yy = Math.round(Y(v)) + 0.5; ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(w - R, yy); ctx.stroke(); ctx.fillText(fmt(v, stepDec(yt)), L - 8, yy); }
    ctx.strokeStyle = C.axis;
    ctx.beginPath(); ctx.moveTo(L + 0.5, T); ctx.lineTo(L + 0.5, h - B + 0.5); ctx.lineTo(w - R, h - B + 0.5); ctx.stroke();
    ctx.fillStyle = C.text2; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${x.label}${x.unit ? ` (${x.unit})` : ''}`, L + (w - L - R) / 2, h - 2);
    ctx.save(); ctx.translate(12, T + (h - T - B) / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'middle';
    ctx.fillText(`${y.label}${y.unit ? ` (${y.unit})` : ''}`, 0, 0); ctx.restore();
    // points
    const span = c1 - c0 || 1;
    for (const i of idx) {
      const c = color && Number.isFinite(color.data[i]) ? seqRGB((color.data[i] - c0) / span) : [51, 140, 237];
      ctx.fillStyle = rgbStr(c, 0.85);
      ctx.beginPath(); ctx.arc(X(x.data[i]), Y(y.data[i]), 2.6, 0, Math.PI * 2); ctx.fill();
    }
    const ring = (i, col) => {
      if (i < 0 || !Number.isFinite(x.data[i]) || !Number.isFinite(y.data[i])) return;
      ctx.lineWidth = 2; ctx.strokeStyle = C.surface;
      ctx.beginPath(); ctx.arc(X(x.data[i]), Y(y.data[i]), 7, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(X(x.data[i]), Y(y.data[i]), 5.5, 0, Math.PI * 2); ctx.stroke();
    };
    ring(this.app.idx(this.app.cur), '#ffffff');
    if (this.hoverI >= 0) ring(this.hoverI, C.series[1]);
    // legend
    if (color) {
      const stops = Array.from({ length: 12 }, (_, k) => rgbStr(seqRGB(k / 11))).join(',');
      this.legend.innerHTML = `<span>${color.label}</span><span class="ramp-lo">${fmt(c0, this.dc)}</span><span class="ramp" style="background:linear-gradient(90deg,${stops})"></span><span>${fmt(c1, this.dc)} ${color.unit || ''}</span><span class="legend-note">○ white ring = current time · click a point to jump there</span>`;
    } else this.legend.innerHTML = '<span class="legend-note">○ white ring = current time · click a point to jump there</span>';
  }

  nearest(e) {
    if (!this.map || !this.idxs) return -1;
    const r = this.canvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = -1, bd = 14 * 14;
    const { X, Y } = this.map; const { x, y } = this.cfg;
    for (const i of this.idxs) {
      const d = (X(x.data[i]) - mx) ** 2 + (Y(y.data[i]) - my) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  onMove(e) {
    const i = this.nearest(e);
    if (i !== this.hoverI) { this.hoverI = i; this.draw(); }
    if (i < 0) { hideTip(); return; }
    const { x, y, color } = this.cfg;
    showTip(e.clientX, e.clientY, `<b>${this.app.fmtT(this.app.log.t[i])}</b><br>${x.label}: ${fmt(x.data[i], this.dx)} ${x.unit}<br>${y.label}: ${fmt(y.data[i], this.dy)} ${y.unit}${color ? `<br>${color.label}: ${fmt(color.data[i], this.dc)} ${color.unit}` : ''}`);
  }

  destroy() { this.ro.disconnect(); this.offTime(); this.offView(); this.card.remove(); hideTip(); }
}

function stepDec(ticks) {
  if (ticks.length < 2) return 0;
  const s = Math.abs(ticks[1] - ticks[0]);
  return s >= 1 ? 0 : s >= 0.1 ? 1 : s >= 0.01 ? 2 : 3;
}
