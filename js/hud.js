// Heads-up overlays for the 3D panel: attitude indicator, flight data and an engine monitor.
import { C, el, fmt, throttleRAF } from './util.js';

export class Hud {
  constructor(app, root) {
    this.app = app;
    const A = app.A;
    const R = A.roles;
    this.adi = el('canvas', { class: 'adi', width: 280, height: 280 });
    const box = (label, unit) => {
      const v = el('b', {}, '—');
      const e = el('div', { class: 'hbox' }, el('span', {}, label), v, el('i', {}, unit));
      e.__v = v;
      return e;
    };
    this.f = {
      ias: R.ias && box('IAS', 'kt'), gs: R.gs && box('GS', 'kt'), alt: A.alts.fused && box('ALT', 'ft'), vs: (R.vs || A.vsSmooth) && box('VS', 'fpm'),
      hdg: box('HDG', '°T'), g: R.normG && box('G', ''), aoa: null,
    };
    this.left = el('div', { class: 'hud hud-left' }, this.adi, el('div', { class: 'hgrid' }, ...Object.values(this.f).filter(Boolean)));

    // engine monitor
    const cht = R.cht, egt = R.egt;
    const bars = (cols, lo, hi, cls) => cols.map((c, k) => {
      const fill = el('div', { class: 'bfill' });
      const val = el('span', { class: 'bval' }, '—');
      const b = el('div', { class: 'bar ' + cls }, val, el('div', { class: 'btrack' }, fill), el('span', { class: 'blab' }, String(k + 1)));
      b.__f = fill; b.__v = val; b.__c = c; b.__lo = lo; b.__hi = hi;
      return b;
    });
    const rng = (cols) => {
      let lo = Infinity, hi = -Infinity;
      cols.forEach((c) => c.data.forEach((v) => { if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }));
      return [lo, hi];
    };
    const [cl, ch] = rng(cht), [el_, eh] = rng(egt);
    this.chtBars = bars(cht, Math.min(cl, 100), ch, 'cht');
    this.egtBars = bars(egt, Math.min(el_, 300), eh, 'egt');
    const eb = (label, col, unit, d = 0) => col ? Object.assign(box(label, unit), { __col: col, __d: d }) : null;
    this.engBoxes = [eb('RPM', R.rpm, ''), eb('MAP', R.map, 'inHg', 1), eb('FF', R.ff, 'gph', 1), eb('PWR', R.pwr, '%'),
      eb('OIL', R.oilT, '°F'), eb('OIL', R.oilP, 'psi'), eb(R.fuelL && /1$/.test(R.fuelL.label) ? 'FUEL 1' : 'FUEL L', R.fuelL, 'gal'), eb(R.fuelR && /2$/.test(R.fuelR.label) ? 'FUEL 2' : 'FUEL R', R.fuelR, 'gal')].filter(Boolean);
    this.right = el('div', { class: 'hud hud-right' },
      this.chtBars.length ? el('div', { class: 'bargroup cht' }, el('div', { class: 'bg-title' }, 'CHT °F'), el('div', { class: 'bars' }, ...this.chtBars)) : null,
      this.egtBars.length ? el('div', { class: 'bargroup egt' }, el('div', { class: 'bg-title' }, 'EGT °F'), el('div', { class: 'bars' }, ...this.egtBars)) : null,
      el('div', { class: 'hgrid eng' }, ...this.engBoxes));
    this.status = el('div', { class: 'hud hud-top' });
    root.append(this.left, this.right, this.status);
    this.update = throttleRAF(() => this.draw());
    app.on('time', this.update);
    this.draw();
  }

  draw() {
    const app = this.app, A = app.A, R = A.roles;
    const i = app.idx(app.cur);
    const t = app.log.t, n = app.log.n;
    const j = Math.min(n - 1, i + 1);
    const f = j > i ? Math.min(1, Math.max(0, (app.cur - t[i]) / (t[j] - t[i]))) : 0;
    const lerpAng = (a, b) => a + ((((b - a) % 360) + 540) % 360 - 180) * f;
    const pitch = A.att.pitch[i] * (1 - f) + A.att.pitch[j] * f;
    const roll = lerpAng(A.att.roll[i], A.att.roll[j]);
    const hdg = ((lerpAng(A.att.hdg[i], A.att.hdg[j]) % 360) + 360) % 360;
    const set = (b, v, d = 0) => { if (b) b.__v.textContent = fmt(v, d); };
    set(this.f.ias, R.ias && R.ias.data[i]);
    set(this.f.gs, R.gs && R.gs.data[i]);
    set(this.f.alt, A.alts.fused[i]);
    set(this.f.vs, R.vs && Number.isFinite(R.vs.data[i]) ? Math.round(R.vs.data[i] / 10) * 10 : A.vsSmooth ? Math.round(A.vsSmooth[i] / 10) * 10 : NaN);
    this.f.hdg.__v.textContent = String(Math.round(hdg) % 360 || 360).padStart(3, '0');
    set(this.f.g, R.normG && R.normG.data[i], 2);
    for (const b of this.engBoxes) set(b, b.__col.data[i], b.__d);
    for (const b of [...this.chtBars, ...this.egtBars]) {
      const v = b.__c.data[i];
      b.__v.textContent = fmt(v);
      b.__f.style.height = (Number.isFinite(v) ? Math.max(2, Math.min(100, ((v - b.__lo) / (b.__hi - b.__lo || 1)) * 100)) : 0) + '%';
    }
    // hottest CHT marker
    if (this.chtBars.length) {
      let hk = -1, hv = -Infinity;
      this.chtBars.forEach((b, k) => { const v = b.__c.data[i]; if (v > hv) { hv = v; hk = k; } });
      this.chtBars.forEach((b, k) => b.classList.toggle('hot', k === hk));
    }
    const phase = A.takeoff >= 0 ? (A.airborne[i] ? 'Airborne' : app.cur < t[A.takeoff] ? 'Before takeoff' : 'After landing') : '';
    this.status.textContent = `${app.fmtT(app.cur)}${phase ? '  ·  ' + phase : ''}`;
    this.drawAdi(pitch, roll);
  }

  drawAdi(pitch, roll) {
    const cv = this.adi, ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, r = W / 2 - 6;
    const ppd = r / 30; // pixels per degree of pitch
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-roll * Math.PI / 180);
    const off = pitch * ppd;
    ctx.fillStyle = '#2f6db3'; ctx.fillRect(-W, -H * 3 + off, W * 2, H * 3);
    ctx.fillStyle = '#7a5230'; ctx.fillRect(-W, off, W * 2, H * 3);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-W, off); ctx.lineTo(W, off); ctx.stroke();
    ctx.lineWidth = 1.5; ctx.fillStyle = '#ffffff'; ctx.font = '600 15px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let p = -90; p <= 90; p += 5) {
      if (!p) continue;
      const y = off - p * ppd;
      if (Math.abs(y) > r * 1.2) continue;
      const len = p % 10 ? 18 : 40;
      ctx.beginPath(); ctx.moveTo(-len, y); ctx.lineTo(len, y); ctx.stroke();
      if (!(p % 10)) { ctx.fillText(Math.abs(p), -len - 18, y); ctx.fillText(Math.abs(p), len + 18, y); }
    }
    ctx.restore();
    // bank scale (fixed) and pointer (rotates with horizon)
    ctx.save(); ctx.translate(cx, cy);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const rad = (a - 90) * Math.PI / 180, l = a % 30 ? 9 : 16;
      ctx.beginPath(); ctx.moveTo(Math.cos(rad) * r, Math.sin(rad) * r); ctx.lineTo(Math.cos(rad) * (r - l), Math.sin(rad) * (r - l)); ctx.stroke();
    }
    ctx.rotate(-roll * Math.PI / 180);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(0, -r + 18); ctx.lineTo(-9, -r + 32); ctx.lineTo(9, -r + 32); ctx.closePath(); ctx.fill();
    ctx.restore();
    // aircraft symbol
    ctx.strokeStyle = '#ffcc33'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx - 70, cy); ctx.lineTo(cx - 24, cy); ctx.lineTo(cx - 12, cy + 12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 70, cy); ctx.lineTo(cx + 24, cy); ctx.lineTo(cx + 12, cy + 12); ctx.stroke();
    ctx.fillStyle = '#ffcc33'; ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  }
}
