// Playback controls: play/pause, stepping, speed, a profile scrubber (native range input
// over an altitude-profile canvas), timestamp entry and event jumps. Several instances
// (page bar, 3D panel) all drive the same app clock.
import { C, el, fmt, fmtClock, fmtDur, throttleRAF, showTip, hideTip } from './util.js';

export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16, 32, 64];

const ICON = {
  play: '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M11 6v12l-8.5-6zM21 6v12l-8.5-6z"/></svg>',
  fwd: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M13 6v12l8.5-6zM3 6v12l8.5-6z"/></svg>',
  stepB: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>',
  stepF: '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M16 6h2v12h-2zm-10 12 8.5-6L6 6z"/></svg>',
};

export class Transport {
  constructor(app, container, { compact = false } = {}) {
    this.app = app;
    this.compact = compact;
    const btn = (html, title, fn, cls = '') => el('button', { class: 'tbtn ' + cls, title, 'aria-label': title, html, onclick: fn });
    this.playBtn = btn(ICON.play, 'Play / pause (Space)', () => app.toggle(), 'play');
    this.speedSel = el('select', { class: 'speed', title: 'Playback speed', onchange: (e) => app.setSpeed(+e.target.value) },
      ...SPEEDS.map((s) => el('option', { value: s }, `${s}×`)));
    this.canvas = el('canvas', { class: 'scrub-canvas' });
    this.range = el('input', { type: 'range', class: 'scrub-range', min: 0, max: app.duration, step: 0.1, value: 0, 'aria-label': 'Flight time' });
    this.range.addEventListener('input', () => app.seek(+this.range.value));
    this.range.addEventListener('mousemove', (e) => this.hover(e));
    this.range.addEventListener('mouseleave', hideTip);
    this.clock = el('span', { class: 'ro-clock' });
    this.elapsed = el('span', { class: 'ro-elapsed' });
    this.timeInput = el('input', { class: 'time-input', type: 'text', spellcheck: 'false', placeholder: 'hh:mm:ss', title: 'Type a time and press Enter. Local or UTC clock time (per the clock setting), or +mm:ss for time since log start.' });
    const form = el('form', { class: 'time-form', onsubmit: (e) => { e.preventDefault(); this.goto(); } },
      this.timeInput, el('button', { class: 'ghost sm', type: 'submit' }, 'Go'));

    const parts = [
      el('div', { class: 'tgroup' },
        btn(ICON.back, 'Back 10 s (Shift+←)', () => app.seek(app.cur - 10)),
        btn(ICON.stepB, 'Back 1 s (←)', () => app.seek(app.cur - 1)),
        this.playBtn,
        btn(ICON.stepF, 'Forward 1 s (→)', () => app.seek(app.cur + 1)),
        btn(ICON.fwd, 'Forward 10 s (Shift+→)', () => app.seek(app.cur + 10)),
        this.speedSel),
      el('div', { class: 'readout' }, this.clock, this.elapsed),
      el('div', { class: 'scrub' }, this.canvas, this.range),
      form,
    ];
    if (!compact) {
      this.clockSel = el('select', { class: 'clock-mode', title: 'Clock shown on charts and used for typed times', onchange: (e) => app.setClockMode(e.target.value) },
        el('option', { value: 'local' }, `Local (UTC${offsetStr(app.log.utcOffset)})`), el('option', { value: 'utc' }, 'UTC'), el('option', { value: 'elapsed' }, 'Elapsed'));
      this.eventSel = el('select', { class: 'event-jump', title: 'Jump to an event', onchange: (e) => { const t = +e.target.value; if (Number.isFinite(t)) app.seek(t, { center: true }); e.target.selectedIndex = 0; } },
        el('option', { value: '' }, 'Jump to event…'),
        ...app.A.events.filter((e) => e.kind !== 'alert' || /terrain/i.test(e.label)).map((e) => el('option', { value: e.t }, `${fmtClock(app.log.t0 + e.t)}  ${e.label}${e.detail ? ' — ' + e.detail : ''}`)));
      parts.push(el('div', { class: 'tgroup' }, this.clockSel, this.eventSel));
    }
    this.root = el('div', { class: 'transport' + (compact ? ' compact' : '') }, ...parts);
    container.append(this.root);

    this.redraw = throttleRAF(() => this.draw());
    app.on('time', () => this.sync());
    app.on('play', () => this.sync());
    app.on('speed', () => this.sync());
    app.on('clock', () => { this.sync(); if (this.clockSel) this.clockSel.value = app.clockMode; });
    app.on('view', () => this.redraw());
    new ResizeObserver(() => this.redraw()).observe(this.canvas);
    this.sync();
  }

  hover(e) {
    const r = this.range.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const t = f * this.app.duration;
    const alt = this.app.A.alts.fused ? this.app.A.alts.fused[this.app.idx(t)] : NaN;
    showTip(e.clientX, e.clientY - 40, `<b>${this.app.fmtT(t)}</b> · +${fmtDur(t)}${Number.isFinite(alt) ? `<br>${fmt(alt)} ft` : ''}`);
  }

  goto() {
    const v = this.timeInput.value.trim();
    if (!v) return;
    const t = this.app.parseTime(v);
    if (t == null) {
      this.timeInput.classList.add('bad');
      this.timeInput.title = 'Not a time inside this log';
      setTimeout(() => this.timeInput.classList.remove('bad'), 1400);
      return;
    }
    this.app.seek(t, { center: true });
    this.timeInput.blur();
  }

  sync() {
    const { app } = this;
    this.playBtn.innerHTML = app.playing ? ICON.pause : ICON.play;
    this.playBtn.classList.toggle('on', app.playing);
    if (+this.speedSel.value !== app.speed) this.speedSel.value = app.speed;
    if (document.activeElement !== this.range) this.range.value = app.cur;
    else this.range.value = app.cur;
    this.clock.textContent = app.fmtT(app.cur);
    this.elapsed.textContent = `+${fmtDur(app.cur)} / ${fmtDur(app.duration)}`;
    if (document.activeElement !== this.timeInput) this.timeInput.placeholder = app.clockMode === 'elapsed' ? '+mm:ss' : 'hh:mm:ss';
    this.redraw();
  }

  draw() {
    const cv = this.canvas, app = this.app, A = app.A;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const T = app.duration, t = app.log.t, n = app.log.n;
    const X = (s) => (s / T) * w;
    // ground shading
    if (A.takeoff >= 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(0, 0, X(t[A.takeoff]), h);
      ctx.fillRect(X(t[A.landing]), 0, w - X(t[A.landing]), h);
    }
    // zoom window
    if (app.view) {
      ctx.fillStyle = 'rgba(51,140,237,0.14)';
      ctx.fillRect(X(app.view[0]), 0, X(app.view[1]) - X(app.view[0]), h);
    }
    const alt = A.alts.fused;
    if (alt) {
      let lo = Infinity, hi = -Infinity;
      for (const v of alt) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const Y = (v) => h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 8);
      const path = (to) => {
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let i = 0; i < n && t[i] <= to; i++) ctx.lineTo(X(t[i]), Y(alt[i]));
        ctx.lineTo(X(Math.min(to, T)), h);
        ctx.closePath();
      };
      path(T);
      ctx.fillStyle = 'rgba(51,140,237,0.16)';
      ctx.fill();
      path(app.cur);
      ctx.fillStyle = 'rgba(51,140,237,0.42)';
      ctx.fill();
    }
    // events
    for (const e of A.events) {
      const x = Math.round(X(e.t)) + 0.5;
      if (e.kind === 'phase') { ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillRect(x - 0.5, 0, 1, h); }
      else if (e.kind === 'alert' && /terrain/i.test(e.label)) { ctx.fillStyle = C.status.warning; ctx.fillRect(x - 1, h - 6, 2, 6); }
    }
    // playhead
    const px = X(app.cur);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.round(px) - 1, 0, 2, h);
  }
}

function offsetStr(sec) {
  const s = sec < 0 ? '−' : '+';
  const a = Math.abs(sec);
  const h = Math.floor(a / 3600), m = Math.round((a % 3600) / 60);
  return `${s}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`;
}
