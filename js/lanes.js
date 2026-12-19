// State timeline for text channels (CAS alerts, GPS fix, nav source, COM TX/RX...).
import { C, el, showTip, hideTip, fmtDur, throttleRAF } from './util.js';

export class Lanes {
  constructor(app, parent, cols) {
    this.app = app;
    this.cols = cols;
    this.laneH = 26;
    this.labelW = 170;
    this.canvas = el('canvas', { class: 'lanes-canvas', style: { height: (cols.length * this.laneH + 26) + 'px' } });
    this.card = el('section', { class: 'card chart-card wide' },
      el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, 'Modes, annunciations & alerts'),
        el('p', { class: 'sub' }, 'Each lane is a text channel from the log; a new block starts whenever its value changes. Follows the chart zoom.'))),
      el('div', { class: 'lanes-wrap' }, this.canvas));
    parent.append(this.card);
    // segments per lane, colour per distinct value (first-appearance order, 8 slots then grey)
    const t = app.log.t, n = app.log.n;
    this.segs = cols.map((c) => {
      const vals = [];
      const out = [];
      let s = 0;
      for (let i = 1; i <= n; i++) {
        if (i === n || c.data[i] !== c.data[s]) {
          const v = c.data[s];
          if (v) {
            let k = vals.indexOf(v);
            if (k < 0) { vals.push(v); k = vals.length - 1; }
            out.push({ v, k, t0: t[s], t1: i < n ? t[i] : t[n - 1], i0: s });
          }
          s = i;
        }
      }
      return out;
    });
    this.canvas.addEventListener('mousemove', (e) => this.move(e));
    this.canvas.addEventListener('mouseleave', hideTip);
    this.canvas.addEventListener('click', (e) => { const p = this.pick(e); if (p) app.seek(p.tClick); });
    new ResizeObserver(() => this.draw()).observe(this.canvas);
    app.on('view', () => this.draw());
    const redraw = throttleRAF(() => this.draw());
    app.on('time', redraw);
  }

  range() { return this.app.view || [0, this.app.duration]; }

  draw() {
    const cv = this.canvas, dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const [a, b] = this.range();
    const L = this.labelW, W = w - L - 8;
    const X = (s) => L + ((s - a) / (b - a)) * W;
    ctx.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    this.cols.forEach((c, li) => {
      const y = li * this.laneH;
      ctx.fillStyle = C.text2; ctx.textAlign = 'right';
      ctx.fillText(trunc(ctx, c.label, L - 14), L - 10, y + this.laneH / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(L, y + 3, W, this.laneH - 6);
      for (const s of this.segs[li]) {
        if (s.t1 < a || s.t0 > b) continue;
        const x0 = Math.max(L, X(s.t0)), x1 = Math.min(L + W, X(s.t1));
        const col = s.k < 8 ? C.series[s.k] : '#5a5a5a';
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x0, y + 4, Math.max(1, x1 - x0 - 2), this.laneH - 8);
        ctx.globalAlpha = 1;
        if (x1 - x0 > 40) {
          ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left';
          ctx.fillText(trunc(ctx, s.v, x1 - x0 - 10), x0 + 5, y + this.laneH / 2 + 0.5);
        }
      }
    });
    // time axis
    const yAxis = this.cols.length * this.laneH + 4;
    ctx.fillStyle = C.text2; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.font = '11px system-ui';
    const step = niceStep((b - a) / Math.max(2, Math.floor(W / 110)));
    for (let s = Math.ceil(a / step) * step; s <= b; s += step) ctx.fillText(this.app.fmtT(s), X(s), yAxis + 4);
    this.X = X;
    this.drawHead(true);
  }

  drawHead(fromDraw) {
    if (!fromDraw) { this.draw(); return; }
    const ctx = this.canvas.getContext('2d');
    const [a, b] = this.range();
    const t = this.app.cur;
    if (t < a || t > b) return;
    const x = Math.round(this.X(t));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 1, 0, 2, this.cols.length * this.laneH);
  }

  pick(e) {
    const r = this.canvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const li = Math.floor(my / this.laneH);
    const [a, b] = this.range();
    const L = this.labelW, W = r.width - L - 8;
    if (mx < L) return null;
    const tc = a + ((mx - L) / W) * (b - a);
    const lane = this.segs[li];
    const seg = lane ? lane.find((s) => tc >= s.t0 && tc <= s.t1) : null;
    return { li, seg, tClick: tc };
  }

  move(e) {
    const p = this.pick(e);
    if (!p || !p.seg) { hideTip(); return; }
    const s = p.seg;
    showTip(e.clientX, e.clientY, `<b>${this.cols[p.li].label}</b><br>${escapeHtml(s.v)}<br>${this.app.fmtT(s.t0)} → ${this.app.fmtT(s.t1)} (${fmtDur(s.t1 - s.t0)})`);
  }
}

function trunc(ctx, s, max) {
  if (ctx.measureText(s).width <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(s.slice(0, m) + '…').width <= max) lo = m; else hi = m - 1; }
  return lo ? s.slice(0, lo) + '…' : '';
}
function niceStep(s) {
  const opts = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
  return opts.find((o) => o >= s) || 7200;
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
