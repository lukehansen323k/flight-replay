// Time-series charts (uPlot) that share one cursor, one zoom window and the global playhead.
import { C, el, fmt, fmtClock, fmtDur, decimalsFor } from './util.js';

const AXIS_FONT = '11px system-ui, -apple-system, "Segoe UI", sans-serif';

function toArr(data) {
  const a = new Array(data.length);
  for (let i = 0; i < data.length; i++) a[i] = Number.isFinite(data[i]) ? data[i] : null;
  return a;
}

export class Charts {
  constructor(app) {
    this.app = app;
    this.handles = [];
    this.syncKey = 'flight';
    this.sync = uPlot.sync(this.syncKey);
    this.guard = false;
    this.lastLegendUpdate = 0;
    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const h = e.target.__handle;
        if (!h) continue;
        h.visible = e.isIntersecting;
        if (h.visible && !h.u) h.build();
        if (h.visible) h.setTime(app.cur, true);
      }
    }, { rootMargin: '500px 0px' });
    app.on('time', (t) => this.onTime(t));
    app.on('clock', () => this.handles.forEach((h) => h.refreshData()));
    app.on('view', (v, src) => this.applyView(v, src));
    app.on('highlight', () => this.handles.forEach((h) => h.u && h.u.redraw(false)));
  }

  onTime(t) {
    const now = performance.now();
    const legend = now - this.lastLegendUpdate > 90;
    if (legend) this.lastLegendUpdate = now;
    for (const h of this.handles) if (h.visible && h.u) h.setTime(t, legend);
  }

  applyView(v, src) {
    const { app } = this;
    for (const h of this.handles) {
      if (!h.u || h.u === src) continue;
      this.guard = true;
      const [a, b] = v || [0, app.duration];
      h.u.setScale('x', { min: a + app.xBase, max: b + app.xBase });
      this.guard = false;
    }
  }

  // spec: { title, sub, series:[col], height, wide, featured, unit }
  card(parent, spec) {
    const body = el('div', { class: 'chart-body' });
    const card = el('section', { class: 'card chart-card' + (spec.wide ? ' wide' : '') + (spec.featured ? ' featured' : ''), id: spec.anchor || null },
      el('header', { class: 'card-head' },
        el('div', {}, el('h3', {}, spec.title), spec.sub ? el('p', { class: 'sub' }, spec.sub) : null),
        el('div', { class: 'card-actions' },
          spec.unit ? el('span', { class: 'unit-chip' }, spec.unit) : null,
          el('button', { class: 'ghost sm', title: 'Reset zoom (or double-click the chart)', onclick: () => this.app.setView(null) }, 'Reset zoom'),
          spec.onRemove ? el('button', { class: 'ghost sm', title: 'Remove chart', onclick: spec.onRemove }, 'Remove') : null,
          spec.onEdit ? el('button', { class: 'ghost sm', onclick: spec.onEdit }, 'Edit') : null,
        )),
      body);
    parent.append(card);
    const h = this.attach(body, spec);
    h.card = card;
    return h;
  }

  // Several stacked panels (one per unit) in one card
  group(parent, spec) {
    const card = el('section', { class: 'card chart-card wide', id: spec.anchor || null },
      el('header', { class: 'card-head' },
        el('div', {}, el('h3', {}, spec.title), spec.sub ? el('p', { class: 'sub' }, spec.sub) : null),
        el('div', { class: 'card-actions' },
          el('button', { class: 'ghost sm', onclick: () => this.app.setView(null) }, 'Reset zoom'),
          spec.onEdit ? el('button', { class: 'ghost sm', onclick: spec.onEdit }, 'Edit') : null,
          spec.onRemove ? el('button', { class: 'ghost sm', onclick: spec.onRemove }, 'Remove') : null)));
    parent.append(card);
    const hs = spec.panels.map((p, k) => {
      const body = el('div', { class: 'chart-body stacked' }, el('div', { class: 'panel-label' }, p.title));
      card.append(body);
      return this.attach(body, { ...p, height: p.height || 190, hideX: k < spec.panels.length - 1 });
    });
    return { card, handles: hs, destroy: () => { hs.forEach((h) => h.destroy()); card.remove(); } };
  }

  attach(body, spec) {
    const app = this.app;
    const mgr = this;
    const series = spec.series;
    const decs = series.map((c) => (c.decimals != null ? c.decimals : decimalsFor(c.data)));
    const colors = spec.colors || series.map((_, i) => C.series[i % C.series.length]);
    const h = {
      spec, body, u: null, visible: false, line: null,
      build() {
        const width = Math.max(320, body.clientWidth - 2);
        const height = spec.height || 220;
        const opts = {
          width, height,
          padding: [10, 30, 0, 0],
          tzDate: (ts) => uPlot.tzDate(new Date(ts * 1e3), 'Etc/UTC'),
          scales: { x: { time: true }, y: { auto: true, range: spec.yRange || ((u, lo, hi) => {
            if (lo === hi) return [lo - 1, hi + 1];
            const pad = (hi - lo) * 0.06; return [lo - pad, hi + pad];
          }) } },
          axes: [
            { show: !spec.hideX, stroke: C.text2, font: AXIS_FONT, grid: { stroke: C.grid, width: 1 }, ticks: { stroke: C.axis, width: 1, size: 4 },
              values: (u, vals) => vals.map((v) => (app.clockMode === 'elapsed' ? fmtDur(v) : fmtClock(v))), space: 70 },
            { stroke: C.text2, font: AXIS_FONT, grid: { stroke: C.grid, width: 1 }, ticks: { stroke: C.axis, width: 1, size: 4 }, size: 58,
              values: (u, vals) => vals.map((v) => fmt(v, Math.abs(vals[1] - vals[0]) < 1 ? 2 : Math.abs(vals[1] - vals[0]) < 10 ? 1 : 0)) },
          ],
          series: [
            { value: (u, v) => (v == null ? '—' : app.clockMode === 'elapsed' ? '+' + fmtDur(v) : fmtClock(v)) },
            ...series.map((c, i) => ({
              label: c.label,
              stroke: colors[i],
              width: 2,
              points: { show: false },
              spanGaps: false,
              value: (u, v) => (v == null ? '—' : `${fmt(v, decs[i])}${c.unit ? ' ' + c.unit : ''}`),
            })),
          ],
          cursor: {
            sync: { key: mgr.syncKey, setSeries: false },
            drag: { x: true, y: false, setScale: true },
            points: { size: 7, width: 2, fill: C.surface },
            focus: { prox: 30 },
          },
          focus: { alpha: 0.35 },
          legend: { live: true, show: !spec.hideLegend },
          hooks: {
            setScale: [(u, key) => {
              if (key !== 'x') return;
              h.setTime(app.cur, false);
              if (mgr.guard || h.building) return;
              const { min, max } = u.scales.x;
              app.setView([min - app.xBase, max - app.xBase], u);
            }],
            setCursor: [(u) => { if (u.cursor.idx == null && h.lastIdx != null) u.setLegend({ idx: h.lastIdx }); }],
            draw: [(u) => drawMarks(u, app)],
            ready: [(u) => {
              h.line = el('div', { class: 'playhead' });
              u.over.append(h.line);
              let downX = null;
              u.over.addEventListener('mousedown', (e) => { downX = e.clientX; });
              u.over.addEventListener('mouseup', (e) => {
                if (downX != null && Math.abs(e.clientX - downX) < 4) {
                  const x = u.posToVal(u.cursor.left, 'x');
                  if (Number.isFinite(x)) app.seek(x - app.xBase);
                }
                downX = null;
              });
            }],
          },
        };
        h.building = true;
        h.u = new uPlot(opts, h.data(), body);
        mgr.sync.sub(h.u);
        if (app.view) h.u.setScale('x', { min: app.view[0] + app.xBase, max: app.view[1] + app.xBase });
        requestAnimationFrame(() => { h.building = false; });
        h.ro = new ResizeObserver(() => {
          const w = Math.max(320, body.clientWidth - 2);
          if (h.u && Math.abs(w - h.u.width) > 2) h.u.setSize({ width: w, height: spec.height || 220 });
        });
        h.ro.observe(body);
        h.setTime(app.cur, true);
      },
      data() {
        return [app.xs, ...series.map((c) => (c._arr || (c._arr = toArr(c.data))))];
      },
      refreshData() {
        if (!h.u) return;
        h.u.setData(h.data(), false);
        const [a, b] = app.view || [0, app.duration];
        mgr.guard = true;
        h.u.setScale('x', { min: a + app.xBase, max: b + app.xBase });
        mgr.guard = false;
      },
      setTime(t, legend) {
        const u = h.u;
        if (!u) return;
        const x = t + app.xBase;
        const { min, max } = u.scales.x;
        if (h.line) {
          if (x < min || x > max) h.line.style.display = 'none';
          else { h.line.style.display = 'block'; h.line.style.transform = `translateX(${u.valToPos(x, 'x')}px)`; }
        }
        if (legend) {
          const idx = app.idx(t);
          h.lastIdx = idx;
          if (u.cursor.idx == null) u.setLegend({ idx });
        }
      },
      destroy() {
        mgr.io.unobserve(body);
        if (h.ro) h.ro.disconnect();
        if (h.u) { mgr.sync.unsub(h.u); h.u.destroy(); }
        mgr.handles = mgr.handles.filter((x) => x !== h);
      },
    };
    body.__handle = h;
    this.handles.push(h);
    this.io.observe(body);
    return h;
  }
}

// Ground phases shaded, takeoff/landing rules, highlighted segment
function drawMarks(u, app) {
  const ctx = u.ctx;
  const { top, height, left, width } = u.bbox;
  const A = app.A;
  const X = (t) => u.valToPos(t + app.xBase, 'x', true);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  if (A.takeoff >= 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    const t0 = app.log.t[A.takeoff], t1 = app.log.t[A.landing];
    const xa = X(0), xb = X(t0);
    ctx.fillRect(xa, top, xb - xa, height);
    const xc = X(t1), xd = X(app.duration);
    ctx.fillRect(xc, top, xd - xc, height);
  }
  const hl = app.highlight;
  if (hl) {
    ctx.fillStyle = 'rgba(51,140,237,0.12)';
    const xa = X(hl[0]), xb = X(hl[1]);
    ctx.fillRect(xa, top, xb - xa, height);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  for (const e of A.events) {
    if (e.kind !== 'phase') continue;
    const x = Math.round(X(e.t)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + height); ctx.stroke();
  }
  ctx.restore();
}

// Overlay of several segments aligned at their start (non-time x axis)
export function compareChart(parent, { title, sub, segments, valueOf, unit, decimals = 0, height = 240 }) {
  const maxLen = Math.max(...segments.map((s) => s.len));
  const xs = Array.from({ length: maxLen }, (_, i) => i);
  const data = [xs, ...segments.map((s) => xs.map((i) => (i < s.len ? valueOf(s, i) : null)))];
  const body = el('div', { class: 'chart-body' });
  const card = el('section', { class: 'card chart-card' },
    el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, title), sub ? el('p', { class: 'sub' }, sub) : null),
      el('div', { class: 'card-actions' }, unit ? el('span', { class: 'unit-chip' }, unit) : null)), body);
  parent.append(card);
  const build = () => {
    const u = new uPlot({
      width: Math.max(300, body.clientWidth - 2), height,
      scales: { x: { time: false } },
      axes: [
        { stroke: C.text2, font: AXIS_FONT, grid: { stroke: C.grid }, ticks: { stroke: C.axis }, values: (u, v) => v.map((s) => fmtDur(s)), space: 60 },
        { stroke: C.text2, font: AXIS_FONT, grid: { stroke: C.grid }, ticks: { stroke: C.axis }, size: 56, values: (u, v) => v.map((x) => fmt(x)) },
      ],
      series: [{ label: 'Since start', value: (u, v) => (v == null ? '—' : '+' + fmtDur(v)) },
        ...segments.map((s, i) => ({ label: s.label, stroke: C.series[i % 8], width: 2, points: { show: false }, value: (u, v) => (v == null ? '—' : `${fmt(v, decimals)} ${unit}`) }))],
      cursor: { sync: { key: 'compare' }, drag: { x: true, y: false } },
      legend: { live: true },
    }, data, body);
    new ResizeObserver(() => u.setSize({ width: Math.max(300, body.clientWidth - 2), height })).observe(body);
  };
  requestAnimationFrame(build);
  return card;
}
