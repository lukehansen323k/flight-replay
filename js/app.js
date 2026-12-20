// Flight Replay — app shell: file loading, shared clock, section layout and wiring.
import { parseLog } from './parser.js';
import { analyze } from './analysis.js';
import { C, el, fmt, fmtClock, fmtDur, fmtHM, fmtHuman, lowerBound, store, throttleRAF, decimalsFor } from './util.js';
import { Charts, compareChart } from './charts.js';
import { Transport, SPEEDS } from './transport.js';
import { Scatter } from './scatter.js';
import { Lanes } from './lanes.js';
import { Replay } from './replay.js';
import { CustomCharts } from './custom.js';

// ------------------------------------------------------------------ shared clock + event bus
class App {
  constructor(log, A) {
    this.log = log;
    this.A = A;
    this.duration = log.t[log.n - 1];
    this.cur = 0;
    this.playing = false;
    this.speed = store.get('speed', 1);
    if (!SPEEDS.includes(this.speed)) this.speed = 1;
    this.clockMode = store.get('clock', 'local');
    if (!log.hasClock) this.clockMode = 'elapsed';
    this.view = null;
    this.highlight = null;
    this.listeners = {};
    this.computeX();
    this.dead = false;
    let last = performance.now();
    const tick = (now) => {
      if (this.dead) return;
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      if (this.playing) {
        this.cur = Math.min(this.duration, this.cur + dt * this.speed);
        if (this.cur >= this.duration) this.pause();
        this.followView();
        this.emit('time', this.cur);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  on(evt, fn) { (this.listeners[evt] = this.listeners[evt] || []).push(fn); return () => { this.listeners[evt] = this.listeners[evt].filter((f) => f !== fn); }; }
  emit(evt, ...args) { (this.listeners[evt] || []).forEach((f) => f(...args)); }
  get xBase() { return this.clockMode === 'local' ? this.log.t0 : this.clockMode === 'utc' ? this.log.t0 - this.log.utcOffset : 0; }
  computeX() { const b = this.xBase; this.xs = Array.from(this.log.t, (t) => t + b); }
  setClockMode(m) { this.clockMode = m; store.set('clock', m); this.computeX(); this.emit('clock'); this.emit('time', this.cur); }
  fmtT(t) {
    if (this.clockMode === 'elapsed') return '+' + fmtDur(t);
    return fmtClock(t + this.xBase) + (this.clockMode === 'utc' ? 'Z' : '');
  }
  idx(t) {
    const tt = this.log.t;
    const i = lowerBound(tt, t);
    return i + 1 < tt.length && t - tt[i] > tt[i + 1] - t ? i + 1 : i;
  }
  seek(t, { center = false } = {}) {
    this.cur = Math.min(this.duration, Math.max(0, t));
    if (center && this.view && (this.cur < this.view[0] || this.cur > this.view[1])) {
      const w = this.view[1] - this.view[0];
      let a = this.cur - w / 2;
      a = Math.max(0, Math.min(this.duration - w, a));
      this.setView([a, a + w]);
    }
    this.emit('time', this.cur);
  }
  followView() {
    // keep the playhead inside a zoomed window while playing
    if (!this.view) return;
    const [a, b] = this.view, w = b - a;
    if (this.cur > b - w * 0.02) { const na = Math.min(this.duration - w, this.cur - w * 0.1); this.setView([na, na + w]); }
  }
  setView(v, src) {
    if (v && (v[1] - v[0] >= this.duration - 0.5 || (v[0] <= 0.5 && v[1] >= this.duration - 0.5))) v = null;
    if (v) v = [Math.max(0, v[0]), Math.min(this.duration, v[1])];
    const same = (!v && !this.view) || (v && this.view && Math.abs(v[0] - this.view[0]) < 0.05 && Math.abs(v[1] - this.view[1]) < 0.05);
    if (same) return;
    this.view = v;
    if (!v) this.setHighlight(null);
    this.emit('view', v, src);
  }
  setHighlight(h) { this.highlight = h; this.emit('highlight'); }
  play() { if (this.cur >= this.duration - 0.05) this.cur = 0; this.playing = true; this.emit('play'); }
  pause() { this.playing = false; this.emit('play'); }
  toggle() { this.playing ? this.pause() : this.play(); }
  setSpeed(s) { this.speed = s; store.set('speed', s); this.emit('speed'); }
  parseTime(input) {
    let s = input.trim();
    let mode = this.clockMode;
    if (/^(t\s*)?\+/i.test(s)) { mode = 'elapsed'; s = s.replace(/^(t\s*)?\+/i, ''); }
    if (/\s*(z|utc)$/i.test(s)) { mode = 'utc'; s = s.replace(/\s*(z|utc)$/i, ''); }
    else if (/\s*(l|lcl|local)$/i.test(s)) { mode = 'local'; s = s.replace(/\s*(l|lcl|local)$/i, ''); }
    const parts = s.split(':').map((p) => p.trim());
    if (!parts.length || parts.length > 3 || parts.some((p) => p === '' || isNaN(+p))) return null;
    const nums = parts.map(Number);
    let t;
    if (mode === 'elapsed') {
      t = nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums.length === 2 ? nums[0] * 60 + nums[1] : nums[0];
    } else {
      if (nums.length < 2) return null;
      const tod = nums[0] * 3600 + nums[1] * 60 + (nums[2] || 0);
      const base = mode === 'local' ? this.log.t0 : this.log.t0 - this.log.utcOffset;
      const day0 = Math.floor(base / 86400) * 86400;
      const cands = [day0 - 86400, day0, day0 + 86400].map((d) => d + tod - base);
      t = cands.reduce((best, c) => (dist(c, this.duration) < dist(best, this.duration) ? c : best), cands[1]);
    }
    if (!Number.isFinite(t) || t < -2 || t > this.duration + 2) return null;
    return Math.min(this.duration, Math.max(0, t));
  }
  destroy() { this.dead = true; this.listeners = {}; }
}
const dist = (t, D) => (t < 0 ? -t : t > D ? t - D : 0);

// ------------------------------------------------------------------ page
const $ = (s) => document.querySelector(s);
let current = null; // { app, replay }

function boot() {
  const input = $('#fileInput');
  input.addEventListener('change', () => { if (input.files[0]) loadFile(input.files[0]); input.value = ''; });
  document.querySelectorAll('[data-open-file]').forEach((b) => b.addEventListener('click', () => input.click()));
  let depth = 0;
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; document.body.classList.add('dragging'); e.preventDefault(); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', (e) => {
    depth = 0; document.body.classList.remove('dragging');
    if (!hasFiles(e)) return;
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) loadFile(f);
  });
  document.addEventListener('keydown', onKey);
}
const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

async function loadFile(file) {
  const status = $('#loadStatus');
  status.textContent = `Reading ${file.name}…`;
  status.className = 'load-status';
  try {
    const text = await file.text();
    const log = parseLog(text, file.name);
    const A = analyze(log);
    if (current) teardown();
    build(log, A);
    status.textContent = '';
  } catch (e) {
    console.error(e);
    status.textContent = `Couldn't read that file: ${e.message}`;
    status.className = 'load-status error';
    if (current) alert(`Couldn't read that file: ${e.message}`);
  }
}

function teardown() {
  const { app, replay } = current;
  app.destroy();
  try { if (replay.globe && replay.globe.viewer) replay.globe.viewer.destroy(); } catch { /* ignore */ }
  if (document.fullscreenElement) document.exitFullscreen();
  $('#main').innerHTML = '';
  $('#rail').innerHTML = '';
  $('#globalTransport').innerHTML = '';
  $('#readout').innerHTML = '';
  current = null;
}

function build(log, A) {
  const app = new App(log, A);
  window.__app = app;
  $('#landing').hidden = true;
  $('#appView').hidden = false;
  document.title = `${log.meta.aircraft_ident || 'Flight'} · ${log.fileName} — Flight Replay`;
  buildHeader(app);
  new Transport(app, $('#globalTransport'));
  const charts = new Charts(app);
  const main = $('#main');
  const sections = [];
  const section = (id, title, blurb) => {
    const body = el('div', { class: 'section-body' });
    const s = el('section', { class: 'page-section', id: 'sec-' + id },
      el('div', { class: 'section-head' }, el('h2', {}, title), blurb ? el('p', {}, blurb) : null), body);
    main.append(s);
    sections.push({ id, title, el: s });
    return body;
  };

  // Overview
  buildOverview(app, section('overview', 'Overview', null));

  // 3D replay
  const rb = section('replay', '3D flight replay', 'Scrub or play the flight on a 3D globe. Charts, HUD and this view stay in sync.');
  const replay = new Replay(app, rb);
  const io = new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) { replay.start(); io.disconnect(); } }, { rootMargin: '200px' });
  io.observe(replay.root);
  setTimeout(() => replay.start(), 1500);

  // Chart sections from the catalog
  const order = ['engine', 'flight'];
  const byId = Object.fromEntries(A.sections.map((s) => [s.id, s]));
  for (const id of order) if (byId[id]) chartSection(app, charts, section(id, byId[id].title, byId[id].blurb), byId[id]);
  buildPerformance(app, section('performance', 'Climb & performance', 'Auto-detected climbs, descents and level segments, compared side by side.'));
  for (const s of A.sections) if (!order.includes(s.id)) chartSection(app, charts, section(s.id, s.title, s.blurb), s);
  if (A.stateCols.length) new Lanes(app, section('modes', 'Modes & alerts', 'Text channels — CAS alerts, GPS fix, radios (RX/TX), nav source and more.'), A.stateCols);
  new CustomCharts(app, charts, section('custom', 'Custom charts', 'Build your own: pick any channels for a time chart (one panel per unit), or plot one channel against another.'));
  buildData(app, section('data', 'Data', 'Every value in the log at the selected time, and the raw rows around it.'));

  buildRail(sections);
  buildReadout(app);
  current = { app, replay, charts };
  window.__cur = current;
  app.emit('time', 0);
}

function buildHeader(app) {
  const { log, A } = app;
  const firstVal = (c) => (c ? c.data.find((v) => v) : null);
  const lastVal = (c) => { if (!c) return null; for (let i = log.n - 1; i >= 0; i--) if (c.data[i]) return c.data[i]; return null; };
  const textCol = (re) => log.cols.find((c) => c.kind === 'text' && re.test(c.label));
  const glide = textCol(/^best glide airport$/i);
  // departure: Garmin G3X file names end in the nearest airport at log start; the flight-log
  // export has a best-glide airport channel, which is the field you're sitting on before takeoff
  const dep = (log.fileName.match(/_([A-Z0-9]{3,4})\.csv$/i) || [])[1] || firstVal(glide);
  const dest = lastVal(textCol(/^nav identifier$/i)) || lastVal(glide);
  const date = new Date(log.t0 * 1000);
  const dateStr = log.hasClock ? date.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }) : '';
  const route = dep || dest ? `${dep || '—'} → ${dest || '—'}` : '';
  const m = log.meta;
  const ident = m.aircraft_ident || m.aircraftIdent || lastVal(textCol(/^aircraft ident$/i));
  const product = m.product || (log.format === 'garmin-flight' ? 'Garmin flight log' : '');
  const hobbs = m.hobbsOut && m.hobbsIn ? `Hobbs ${m.hobbsOut} → ${m.hobbsIn}` : '';
  const tach = m.tach1Out && m.tach1In ? `Tach ${m.tach1Out} → ${m.tach1In}` : '';
  const cyl = A.roles.cht.length ? `${A.roles.cht.length} cyl` : '';
  $('#flightInfo').replaceChildren(...[
    el('span', { class: 'ident' }, ident || 'Flight log'),
    product ? el('span', { class: 'meta' }, product) : null,
    cyl ? el('span', { class: 'meta' }, cyl) : null,
    dateStr ? el('span', { class: 'meta' }, dateStr) : null,
    log.hasClock ? el('span', { class: 'meta' }, `${fmtClock(log.t0)}–${fmtClock(log.t0 + app.duration)} local`) : null,
    route ? el('span', { class: 'meta route', title: 'Departure: airport in the file name, or the best-glide airport before takeoff → last active nav waypoint / best-glide airport' }, route) : null,
    hobbs || tach ? el('span', { class: 'meta' }, [hobbs, tach].filter(Boolean).join(' · ')) : null,
    el('span', { class: 'meta file', title: log.fileName }, log.fileName),
  ].filter(Boolean));
}

function tile(app, label, value, sub, ev) {
  const t = el(ev ? 'button' : 'div', { class: 'tile' + (ev ? ' link' : ''), title: ev ? `Jump to ${app.fmtT(ev.t)}` : null, onclick: ev ? () => app.seek(ev.t, { center: true }) : null },
    el('span', { class: 'tile-label' }, label), el('span', { class: 'tile-value' }, value), sub ? el('span', { class: 'tile-sub' }, sub) : null);
  return t;
}

function buildOverview(app, body) {
  const { A, log } = app; const R = A.roles; const S = A.stats;
  const E = (name) => A.events.find((e) => e.label === name);
  const tiles = [];
  tiles.push(tile(app, 'Flight time', fmtHuman(S.flightTime), `log ${fmtDur(S.duration)} · engine ${fmtDur(S.engineTime)}`, E('Takeoff')));
  if (Number.isFinite(S.distance)) tiles.push(tile(app, 'Distance flown', `${fmt(S.distance, 1)} nm`, 'takeoff to landing'));
  const maxAlt = E('Max altitude');
  if (maxAlt) tiles.push(tile(app, 'Max altitude', maxAlt.detail, `at ${app.fmtT(maxAlt.t)}`, maxAlt));
  const mi = E('Max IAS'), mg = E('Max groundspeed');
  if (mi) tiles.push(tile(app, 'Max airspeed', `${mi.detail} IAS`, mg ? `${mg.detail} max groundspeed` : '', mi));
  const bestClimb = A.climbs.slice().sort((a, b) => b.avgVs - a.avgVs)[0];
  const pk = E('Max climb rate');
  if (bestClimb) tiles.push(tile(app, 'Best sustained climb', `${fmt(bestClimb.avgVs)} fpm`, `climb ${bestClimb.n}, ${fmt(bestClimb.gain)} ft gained${pk ? ` · peak ${pk.detail}` : ''}`, { t: bestClimb.t0 }));
  const gx = E('Max G'), gn = E('Min G');
  if (gx) tiles.push(tile(app, 'Load factor', `${gx.detail.replace(' G', '')} / ${gn ? gn.detail.replace(' G', '') : '—'} G`, 'max / min', gx));
  const mb = E('Max bank'), pu = E('Max pitch up'), pd = E('Max pitch down');
  if (mb) tiles.push(tile(app, 'Max bank', mb.detail, pu && pd ? `pitch ${pu.detail} / ${pd.detail}` : '', mb));
  const mc = E('Max CHT');
  if (mc) tiles.push(tile(app, 'Max CHT', mc.detail, (() => { const sp = A.derived.find((d) => d.key === 'cht_spread'); if (!sp) return ''; let m = 0; sp.data.forEach((v) => { if (v > m) m = v; }); return `widest spread ${fmt(m)} °F`; })(), mc));
  const me = E('Max EGT');
  if (me) tiles.push(tile(app, 'Max EGT', me.detail, '', me));
  if (Number.isFinite(S.fuelUsed)) {
    const ffAvg = S.flightTime > 0 && R.ff ? (() => { let s = 0, c = 0; for (let i = 0; i < log.n; i++) if (A.airborne[i] && Number.isFinite(R.ff.data[i])) { s += R.ff.data[i]; c++; } return c ? s / c : NaN; })() : NaN;
    tiles.push(tile(app, 'Fuel burned', `${fmt(S.fuelUsed, 1)} gal`, `${Number.isFinite(ffAvg) ? `avg ${fmt(ffAvg, 1)} gph airborne · ` : ''}gauges ${fmt(S.fuelQtyStart)} → ${fmt(S.fuelQtyEnd)} gal`));
  }
  const mo = E('Max oil temp');
  if (mo) tiles.push(tile(app, 'Max oil temp', mo.detail, '', mo));
  body.append(el('div', { class: 'tiles' }, ...tiles));

  // events list
  const list = A.events.filter((e) => e.kind !== 'alert' || /terrain/i.test(e.label));
  body.append(el('details', { class: 'card events-card' },
    el('summary', {}, `Events (${list.length}) — click to jump`),
    el('div', { class: 'events' }, ...list.map((e) => el('button', { class: 'event ' + e.kind, onclick: () => app.seek(e.t, { center: true }) },
      el('span', { class: 'ev-time' }, fmtClock(app.log.t0 + e.t)), el('span', { class: 'ev-label' }, e.label), e.detail ? el('span', { class: 'ev-detail' }, e.detail) : null)))));
}

function chartSection(app, charts, body, sec) {
  if (sec.id === 'engine' && app.A.cylinders.length) body.append(cylinderTable(app));
  const grid = el('div', { class: 'chart-grid' });
  body.append(grid);
  for (const ch of sec.charts) {
    const sub = ch.id === 'cht' ? 'All cylinders overlaid. Drag across any chart to zoom (all charts follow), double-click to reset, click to move the playhead. Click a legend entry to hide a cylinder.'
      : ch.id === 'alt' ? (Number.isFinite(app.A.geoid)
        ? `GPS altitude in this file is height above the WGS84 ellipsoid. The blend shifts it to sea level by ${fmt(app.A.geoid)} ft (measured on the ground) and uses baro altitude for shape, so it shows true altitude — below indicated in cold air, above it in warm air.`
        : 'The blend uses baro altitude for shape (immune to GPS dropouts in manoeuvres) aligned to GPS for level.') : null;
    charts.card(grid, { ...ch, sub, anchor: 'chart-' + ch.id });
  }
}

function cylinderTable(app) {
  const cyl = app.A.cylinders;
  const hot = cyl.reduce((a, b) => (b.chtMax > a.chtMax ? b : a), cyl[0]);
  const rows = cyl.map((c) => el('tr', { class: c === hot ? 'hot' : '' },
    el('td', {}, el('span', { class: 'swatch', style: { background: C.series[c.cyl - 1] } }), `Cyl ${c.cyl}`),
    el('td', {}, el('button', { class: 'linkish', onclick: () => app.seek(app.log.t[c.chtMaxI], { center: true }) }, `${fmt(c.chtMax)} °F`), el('span', { class: 'muted' }, ` at ${fmtClock(app.log.t0 + c.chtMaxT)}`)),
    el('td', {}, Number.isFinite(c.chtClimb) ? `${fmt(c.chtClimb)} °F` : '—'),
    el('td', {}, Number.isFinite(c.chtLevel) ? `${fmt(c.chtLevel)} °F` : '—'),
    el('td', {}, Number.isFinite(c.egtMax) ? el('button', { class: 'linkish', onclick: () => app.seek(app.log.t[c.egtMaxI], { center: true }) }, `${fmt(c.egtMax)} °F`) : '—'),
    el('td', {}, Number.isFinite(c.egtLevel) ? `${fmt(c.egtLevel)} °F` : '—')));
  return el('section', { class: 'card table-card' },
    el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, 'Cylinder summary'), el('p', { class: 'sub' }, 'Averages use the auto-detected climb and level segments (see Climb & performance).'))),
    el('div', { class: 'table-wrap' }, el('table', { class: 'data' },
      el('thead', {}, el('tr', {}, ...['Cylinder', 'Max CHT', 'Avg CHT in climbs', 'Avg CHT level', 'Max EGT', 'Avg EGT level'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...rows))));
}

function segTable(app, title, sub, segs, cols) {
  if (!segs.length) return el('section', { class: 'card table-card' }, el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, title), el('p', { class: 'sub' }, 'None detected in this log.'))));
  const tbody = el('tbody', {});
  segs.forEach((s, k) => {
    const tr = el('tr', { class: 'clickable', title: 'Zoom all charts to this segment', onclick: () => {
      const pad = Math.max(10, s.dur * 0.15);
      app.setHighlight([s.t0, s.t1]);
      app.setView([s.t0 - pad, s.t1 + pad]);
      app.seek(s.t0);
    } }, ...cols.map((c) => el('td', {}, c.f(s, k))));
    tbody.append(tr);
  });
  return el('section', { class: 'card table-card' },
    el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, title), el('p', { class: 'sub' }, sub))),
    el('div', { class: 'table-wrap' }, el('table', { class: 'data' }, el('thead', {}, el('tr', {}, ...cols.map((c) => el('th', {}, c.h)))), tbody)));
}

function buildPerformance(app, body) {
  const { A } = app;
  const sw = (k) => el('span', { class: 'swatch', style: { background: C.series[k % 8] } });
  const common = [
    { h: 'Avg IAS', f: (s) => `${fmt(s.avgIas)} kt` },
    { h: 'Avg TAS', f: (s) => `${fmt(s.avgTas)} kt` },
    { h: 'Avg GS', f: (s) => `${fmt(s.avgGs)} kt` },
    { h: 'RPM', f: (s) => fmt(s.avgRpm) },
    { h: 'MAP', f: (s) => `${fmt(s.avgMap, 1)}"` },
    { h: 'Fuel flow', f: (s) => `${fmt(s.avgFf, 1)} gph` },
    { h: 'Power', f: (s) => `${fmt(s.avgPwr)}%` },
    { h: 'Hottest CHT', f: (s) => (Number.isFinite(s.maxCht) ? `${fmt(s.maxCht)} °F (cyl ${s.maxChtCyl})` : '—') },
    { h: 'OAT', f: (s) => `${fmt(s.avgOat, 1)} °C` },
  ];
  const head = [
    { h: '#', f: (s, k) => el('span', {}, sw(k), s.n) },
    { h: 'Start', f: (s) => fmtClock(app.log.t0 + s.t0) },
    { h: 'Duration', f: (s) => fmtDur(s.dur) },
  ];
  body.append(segTable(app, 'Climbs', 'Sustained climbs above 300 fpm (at least 25 s and 250 ft). Click a row to zoom every chart to it.', A.climbs, [
    ...head,
    { h: 'Altitude', f: (s) => `${fmt(s.alt0)} → ${fmt(s.alt1)} ft` },
    { h: 'Gained', f: (s) => `${fmt(s.gain)} ft` },
    { h: 'Avg climb', f: (s) => `${fmt(s.avgVs)} fpm` },
    { h: 'Avg pitch', f: (s) => `${fmt(s.avgPitch, 1)}°` },
    ...common,
  ]));
  body.append(segTable(app, 'Level / cruise segments', 'Airborne, within ±250 fpm and under 20° bank for at least 45 s.', A.cruises, [
    ...head,
    { h: 'Avg altitude', f: (s) => `${fmt(s.avgAlt)} ft` },
    ...common,
    { h: 'CHT spread', f: (s) => `${fmt(s.avgSpread)} °F` },
  ]));
  body.append(segTable(app, 'Descents', 'Sustained descents below −300 fpm.', A.descents, [
    ...head,
    { h: 'Altitude', f: (s) => `${fmt(s.alt0)} → ${fmt(s.alt1)} ft` },
    { h: 'Lost', f: (s) => `${fmt(-s.gain)} ft` },
    { h: 'Avg descent', f: (s) => `${fmt(s.avgVs)} fpm` },
    ...common,
  ]));

  if (A.climbs.length) {
    const grid = el('div', { class: 'chart-grid' });
    body.append(el('h3', { class: 'sub-head' }, 'Climbs compared'), grid);
    const segs = A.climbs.slice(0, 8).map((c, k) => ({ ...c, label: `Climb ${c.n} (${fmtClock(app.log.t0 + c.t0)})`, len: Math.ceil(c.dur) + 1 }));
    const at = (s, k) => { const i = app.idx(s.t0 + k); return i <= s.i1 ? i : -1; };
    const val = (arr, rel) => (s, k) => { const i = at(s, k); if (i < 0 || !arr) return null; const v = arr[i] - (rel ? arr[s.i0] : 0); return Number.isFinite(v) ? v : null; };
    compareChart(grid, { title: 'Altitude gained', sub: 'Each climb aligned at its start.', segments: segs, valueOf: val(A.alts.fused, true), unit: 'ft' });
    compareChart(grid, { title: 'Climb rate', segments: segs, valueOf: val(A.vsSmooth), unit: 'fpm' });
    if (A.roles.ias) compareChart(grid, { title: 'Indicated airspeed', segments: segs, valueOf: val(A.roles.ias.data), unit: 'kt' });
    const hc = A.derived.find((d) => d.key === 'cht_max');
    if (hc) compareChart(grid, { title: 'Hottest CHT', segments: segs, valueOf: val(hc.data), unit: '°F' });
  }

  const R = A.roles;
  const byKey = (k) => A.derived.find((d) => d.key === k);
  const sg = el('div', { class: 'chart-grid' });
  body.append(el('h3', { class: 'sub-head' }, 'Speed & climb relationships (airborne samples)'), sg);
  const vsCol = byKey('vs_smooth');
  if (vsCol && R.ias) new Scatter(app, sg, { title: 'Climb rate vs indicated airspeed', sub: 'Coloured by altitude.', x: R.ias, y: vsCol, color: A.fusedCol });
  if (R.tas && R.gs) new Scatter(app, sg, { title: 'Groundspeed vs true airspeed', sub: 'Points above the 1:1 line had a tailwind, below it a headwind. Coloured by altitude.', x: R.tas, y: R.gs, color: A.fusedCol });
  const hc = byKey('cht_max');
  if (hc && R.ias) new Scatter(app, sg, { title: 'Hottest CHT vs indicated airspeed', sub: 'Coloured by engine power.', x: R.ias, y: hc, color: R.pwr || R.ff });
  if (R.pwr && R.ff) new Scatter(app, sg, { title: 'Fuel flow vs engine power', sub: 'Coloured by RPM.', x: R.pwr, y: R.ff, color: R.rpm });
}

function buildData(app, body) {
  const { log, A } = app;
  const cols = [...log.cols.filter((c) => c.filled > 0), ...A.derived];
  // raw rows around the playhead
  const tableWrap = el('div', { class: 'table-wrap raw' });
  const card = el('section', { class: 'card table-card' },
    el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, 'Raw rows around the playhead'), el('p', { class: 'sub' }, 'The highlighted row is the current sample. Click a row to jump to it. Derived channels are at the right.'))),
    tableWrap);
  body.append(card);
  const head = el('tr', {}, el('th', { class: 'sticky' }, 'Sample time'), ...cols.map((c) => el('th', {}, c.label, c.unit ? el('span', { class: 'muted' }, ` ${c.unit}`) : null)));
  const tbody = el('tbody', {});
  tableWrap.append(el('table', { class: 'data raw' }, el('thead', {}, head), tbody));
  const decs = cols.map((c) => (c.kind === 'num' ? (c.decimals != null ? c.decimals : decimalsFor(c.data)) : 0));
  let visible = false, lastI = -1;
  const render = throttleRAF(() => {
    if (!visible) return;
    const i = app.idx(app.cur);
    if (i === lastI) return;
    lastI = i;
    const a = Math.max(0, i - 15), b = Math.min(log.n - 1, i + 15);
    const rows = [];
    for (let r = a; r <= b; r++) {
      rows.push(el('tr', { class: r === i ? 'cur' : 'clickable', onclick: () => app.seek(log.t[r]) },
        el('td', { class: 'sticky' }, app.fmtT(log.t[r])),
        ...cols.map((c, k) => el('td', {}, c.kind === 'num' ? fmt(c.data[r], decs[k]) : c.data[r] || ''))));
    }
    tbody.replaceChildren(...rows);
  });
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; if (visible) { lastI = -1; render(); } }).observe(card);
  app.on('time', render);
  app.on('clock', () => { lastI = -1; render(); });

  // constant / empty channels
  const cst = A.constants.map((k) => `${k.col.label}: ${typeof k.value === 'number' ? fmt(k.value, decimalsFor([k.value])) : k.value}${k.col.unit ? ' ' + k.col.unit : ''}`);
  body.append(el('section', { class: 'card' },
    el('header', { class: 'card-head' }, el('div', {}, el('h3', {}, 'Channels that never changed'), el('p', { class: 'sub' }, 'Not charted, listed here for completeness.'))),
    el('p', { class: 'chips' }, ...cst.map((s) => el('span', { class: 'chip' }, s))),
    A.empties.length ? el('p', { class: 'sub pad' }, `Empty in this log: ${A.empties.map((c) => c.label).join(', ')}.`) : null));
}

function buildRail(sections) {
  const rail = $('#rail');
  const links = sections.map((s) => {
    const a = el('a', { href: '#sec-' + s.id, onclick: (e) => { e.preventDefault(); s.el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, s.title);
    a.__sec = s;
    return a;
  });
  rail.append(...links, el('div', { class: 'rail-foot' },
    el('p', {}, el('kbd', {}, 'Space'), ' play/pause'), el('p', {}, el('kbd', {}, '←'), el('kbd', {}, '→'), ' ±1 s (Shift ±10 s)'),
    el('p', {}, el('kbd', {}, 'F'), ' 3D fullscreen'), el('p', {}, el('kbd', {}, '['), el('kbd', {}, ']'), ' speed'), el('p', {}, el('kbd', {}, 'R'), ' readout panel')));
  const io = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.__sec.el === e.target));
  }, { rootMargin: '-45% 0px -50% 0px' });
  sections.forEach((s) => io.observe(s.el));
}

function buildReadout(app) {
  const { log, A } = app;
  const box = $('#readout');
  const filter = el('input', { type: 'search', placeholder: 'Filter channels…', class: 'ro-filter' });
  const list = el('div', { class: 'ro-list' });
  const time = el('div', { class: 'ro-time' });
  box.append(el('div', { class: 'ro-head' }, el('h3', {}, 'Values at playhead'), el('button', { class: 'ghost sm', onclick: () => toggleReadout(false) }, 'Close')), time, filter, list);
  const cols = [...A.derived, ...log.cols.filter((c) => c.filled > 0 && !/^(lcl )?date|^time$|utc time|utc off/i.test(c.label))];
  const rows = cols.map((c) => {
    const v = el('span', { class: 'ro-v' });
    const r = el('div', { class: 'ro-row' + (c.derived ? ' derived' : '') }, el('span', { class: 'ro-k', title: c.derived ? 'Derived by Flight Replay' : c.short || '' }, c.label), v, el('span', { class: 'ro-u' }, c.unit || ''));
    return { c, r, v, d: c.kind === 'num' ? (c.decimals != null ? c.decimals : decimalsFor(c.data)) : 0 };
  });
  list.append(...rows.map((x) => x.r));
  filter.addEventListener('input', () => {
    const q = filter.value.toLowerCase();
    rows.forEach((x) => { x.r.hidden = q && !(x.c.label.toLowerCase().includes(q) || (x.c.short || '').toLowerCase().includes(q)); });
  });
  let last = 0;
  const update = () => {
    if (!document.body.classList.contains('readout-open')) return;
    const now = performance.now();
    if (now - last < 120) return;
    last = now;
    const i = app.idx(app.cur);
    time.textContent = `${app.fmtT(app.cur)} · sample ${i + 1} of ${log.n}`;
    rows.forEach((x) => { x.v.textContent = x.c.kind === 'num' ? fmt(x.c.data[i], x.d) : x.c.data[i] || '—'; });
  };
  app.on('time', update);
  app.on('readout', () => { last = 0; update(); });
  $('#readoutBtn').onclick = () => toggleReadout();
}
function toggleReadout(force) {
  const on = document.body.classList.toggle('readout-open', force);
  if (current) current.app.emit('readout');
  return on;
}

function onKey(e) {
  if (!current) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (['input', 'select', 'textarea'].includes(tag) && e.target.type !== 'range') return;
  const { app, replay } = current;
  const k = e.key;
  if (k === ' ') { e.preventDefault(); app.toggle(); }
  else if (k === 'ArrowLeft') { e.preventDefault(); app.seek(app.cur - (e.shiftKey ? 10 : 1)); }
  else if (k === 'ArrowRight') { e.preventDefault(); app.seek(app.cur + (e.shiftKey ? 10 : 1)); }
  else if (k === 'Home') { e.preventDefault(); app.seek(0); }
  else if (k === 'End') { e.preventDefault(); app.seek(app.duration); }
  else if (k === 'f' || k === 'F') { replay.start(); replay.toggleFullscreen(); }
  else if (k === 'h' || k === 'H') replay.toggleHud();
  else if (k === 'r' || k === 'R') toggleReadout();
  else if (k === '[' || k === ']') {
    const i = SPEEDS.indexOf(app.speed);
    const j = Math.max(0, Math.min(SPEEDS.length - 1, i + (k === ']' ? 1 : -1)));
    app.setSpeed(SPEEDS[j]);
  } else if (k === 'Escape') replay.root.classList.contains('maxed') && replay.toggleFullscreen();
}

boot();
