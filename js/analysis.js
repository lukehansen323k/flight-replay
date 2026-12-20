// Turns a parsed log into roles, derived series, phases, events, segments, stats and a chart catalog.

const FPM_PER_MPS = 196.850394;
const FT_PER_M = 3.28084;

const ROLE_PATTERNS = {
  lat: /^latitude$/i,
  lon: /^longitude$/i,
  gpsAlt: /^(gps altitude|altgps)$/i,
  baroAlt: /^(baro altitude|altind|altmsl|indicated altitude)$/i,
  pressAlt: /^(pressure altitude|altp|altb)$/i,
  densAlt: /^(density altitude|altd)$/i,
  agl: /^(height above ground|agl)$/i,
  gs: /^(gps ground speed|gndspd)$/i,
  trk: /^(gps ground track|trk)$/i,
  hdg: /^(magnetic heading|hdg)$/i,
  magVar: /^(magnetic variation|magvar)$/i,
  pitch: /^pitch$/i,
  roll: /^roll$/i,
  ias: /^(indicated airspeed|ias)$/i,
  tas: /^(true airspeed|tas)$/i,
  vs: /^(vertical speed|vspd)$/i,
  velE: /^(gps velocity e|gpsvele)$/i,
  velN: /^(gps velocity n|gpsveln)$/i,
  velU: /^(gps velocity u|gpsvelu)$/i,
  normG: /^(normal acceleration|normac)$/i,
  latG: /^(lateral acceleration|latac)$/i,
  aoa: /^aoa$/i,
  aoaCp: /^aoa cp$/i,
  rpm: /^(rpm|e1 rpm)$/i,
  map: /^(manifold press|e1 map)$/i,
  ff: /^(fuel flow|e1 fflow)$/i,
  fp: /^(fuel press|e1 fpres)$/i,
  oilT: /^(oil temp|e1 oilt)$/i,
  oilP: /^(oil press|e1 oilp)$/i,
  fuelL: /^(fuel l qty|fqty1|fqtyl)$/i,
  fuelR: /^(fuel r qty|fqty2|fqtyr)$/i,
  pwr: /^(engine power|e1 %pwr)$/i,
  oat: /^(outside air temp|oat)$/i,
  windSpd: /^(wind speed|wndspd)$/i,
  windDir: /^(wind direction|wnddr)$/i,
  volts: /^(volts|volts ?1|bus volts)$/i,
  volts2: /^(volts ?2)$/i,
  altAmps: /^(alt amps|amps ?1)$/i,
  battAmps: /^(batt amps|amps ?2)$/i,
  trueHdgCol: /^true heading$/i,
  flaps: /^flaps$/i,
  elevTrim: /^(elevator trim|ptrim)$/i,
  ailTrim: /^(aileron trim|rtrim)$/i,
  sats: /^gps sats$/i,
  pdop: /^(gps pdop|pdop)$/i,
  tow: /^gps time of week$/i,
  baroSet: /^(baro setting|baro)$/i,
};

export const fmtNum = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');

function movingMean(src, half) {
  const n = src.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k++) if (Number.isFinite(src[k])) { s += src[k]; c++; }
    out[i] = c ? s / c : NaN;
  }
  return out;
}

function rollingMedian(src, half, mask) {
  const n = src.length, out = new Float64Array(n).fill(NaN);
  const buf = [];
  for (let i = 0; i < n; i++) {
    buf.length = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k++) if (Number.isFinite(src[k]) && (!mask || mask[k])) buf.push(src[k]);
    if (buf.length) { buf.sort((a, b) => a - b); out[i] = buf[buf.length >> 1]; }
  }
  return out;
}

function fillNaN(a) {
  // forward then backward fill
  const out = Float64Array.from(a);
  let last = NaN;
  for (let i = 0; i < out.length; i++) { if (Number.isFinite(out[i])) last = out[i]; else out[i] = last; }
  last = NaN;
  for (let i = out.length - 1; i >= 0; i--) { if (Number.isFinite(out[i])) last = out[i]; else out[i] = last; }
  return out;
}

function argExt(a, from = 0, to = a.length, sign = 1, mask) {
  let bi = -1, bv = -Infinity;
  for (let i = from; i < to; i++) {
    if (mask && !mask[i]) continue;
    const v = a[i] * sign;
    if (Number.isFinite(v) && v > bv) { bv = v; bi = i; }
  }
  return bi;
}

function haversineNm(lat1, lon1, lat2, lon2) {
  const R = 3440.065, toR = Math.PI / 180;
  const dLat = (lat2 - lat1) * toR, dLon = (lon2 - lon1) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

const wrap360 = (a) => ((a % 360) + 360) % 360;

export function analyze(log) {
  const { cols, n, t } = log;
  const numCols = cols.filter((c) => c.kind === 'num');
  const roles = {};
  for (const [role, re] of Object.entries(ROLE_PATTERNS)) {
    roles[role] = numCols.find((c) => c.role === role) || numCols.find((c) => !c.role && (re.test(c.label) || re.test(c.short))) || null;
  }
  const byNum = (re) => numCols.filter((c) => re.test(c.label) || re.test(c.short))
    .sort((a, b) => (+(a.label.match(/\d+/) || [0])[0]) - (+(b.label.match(/\d+/) || [0])[0]));
  const cht = byNum(/^(e1 )?cht\s*\d/i).filter((c, i, arr) => arr.findIndex((d) => d.label === c.label) === i);
  const egt = byNum(/^(e1 )?egt\s*\d/i).filter((c, i, arr) => arr.findIndex((d) => d.label === c.label) === i);
  roles.cht = cht;
  roles.egt = egt;
  const R = (k) => (roles[k] ? roles[k].data : null);

  const derived = [];
  const addDerived = (key, label, unit, data, extra = {}) => {
    const col = { key, label, short: '', unit, kind: 'num', data, derived: true, filled: data.filter(Number.isFinite).length, ...extra };
    derived.push(col);
    return col;
  };

  // ---- Altitude fusion: baro altitude (smooth, robust in manoeuvres) shifted onto GPS altitude
  let gpsAlt = R('gpsAlt');
  const baroAlt = R('baroAlt');
  const onGroundCol = cols.find((c) => c.kind === 'text' && (c.role === 'onGround' || /^on ground$/i.test(c.label)));
  const gsRaw = R('gs');
  const onGroundAt = (i) => (onGroundCol ? /^(true|1|yes)$/i.test(onGroundCol.data[i]) : gsRaw ? gsRaw[i] < 3 : false);
  let geoid = NaN;
  if (gpsAlt && baroAlt && roles.gpsAlt.ellipsoidal) {
    // GPS height is above the WGS84 ellipsoid, not sea level. Estimate the geoid offset where
    // the altimeter is most trustworthy (on the ground, set to field), else over the whole log.
    const d = [];
    for (let i = 0; i < n; i++) if (onGroundAt(i) && Number.isFinite(gpsAlt[i]) && Number.isFinite(baroAlt[i])) d.push(gpsAlt[i] - baroAlt[i]);
    if (d.length < 10) for (let i = 0; i < n; i++) if (Number.isFinite(gpsAlt[i]) && Number.isFinite(baroAlt[i])) d.push(gpsAlt[i] - baroAlt[i]);
    d.sort((a, b) => a - b);
    geoid = d.length ? d[d.length >> 1] : NaN;
    if (Number.isFinite(geoid) && Math.abs(geoid) < 400) gpsAlt = gpsAlt.map((v) => v - geoid);
    else geoid = NaN;
  }
  let fused = null, gpsGlitch = new Uint8Array(n);
  if (gpsAlt && baroAlt) {
    const diff = new Float64Array(n);
    for (let i = 0; i < n; i++) diff[i] = gpsAlt[i] - baroAlt[i];
    const m1 = rollingMedian(diff, 60);
    const good = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      good[i] = Number.isFinite(diff[i]) && Math.abs(diff[i] - m1[i]) < 250 ? 1 : 0;
      if (Number.isFinite(diff[i]) && !good[i]) gpsGlitch[i] = 1;
    }
    const off = fillNaN(rollingMedian(diff, 90, good));
    fused = new Float64Array(n);
    for (let i = 0; i < n; i++) fused[i] = Number.isFinite(baroAlt[i]) && Number.isFinite(off[i]) ? baroAlt[i] + off[i] : gpsAlt[i];
    // blend the hand-off where baro first becomes available
    fused = movingMean(fused, 1);
  } else if (gpsAlt) fused = Float64Array.from(gpsAlt);
  else if (baroAlt) fused = Float64Array.from(baroAlt);
  const fusedCol = fused ? addDerived('fused_alt', 'Altitude (GPS + baro blend)', 'ft', fused) : null;

  // Smoothed climb rate from fused altitude
  let vsSmooth = null;
  if (fused) {
    vsSmooth = new Float64Array(n).fill(NaN);
    const h = 4;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - h), b = Math.min(n - 1, i + h);
      const dt = t[b] - t[a];
      if (dt > 0 && Number.isFinite(fused[a]) && Number.isFinite(fused[b])) vsSmooth[i] = ((fused[b] - fused[a]) / dt) * 60;
    }
    vsSmooth = movingMean(vsSmooth, 3);
    addDerived('vs_smooth', 'Climb rate (smoothed, from altitude)', 'fpm', vsSmooth);
  }
  const velU = R('velU');
  if (velU) addDerived('gps_vs', 'GPS vertical speed', 'fpm', velU.map((v) => v * FPM_PER_MPS));

  // True heading
  const hdg = R('hdg'), mv = R('magVar'), trk = R('trk'), gs = R('gs');
  const velE = R('velE'), velN = R('velN');
  let trueHdg = null;
  if (roles.trueHdgCol) trueHdg = roles.trueHdgCol.data;
  else if (hdg) {
    // G3X CSV logs West variation as positive (true = mag − var); the Garmin flight-log export
    // uses West negative (true = mag + var). The column carries its sign hint.
    const sign = roles.magVar && roles.magVar.varSign ? roles.magVar.varSign : -1;
    trueHdg = new Float64Array(n);
    for (let i = 0; i < n; i++) trueHdg[i] = Number.isFinite(hdg[i]) ? wrap360(hdg[i] + sign * (mv && Number.isFinite(mv[i]) ? mv[i] : 0)) : NaN;
    addDerived('true_hdg', 'True heading', '°', trueHdg);
  }

  // Engine-derived
  if (cht.length > 1) {
    const sp = new Float64Array(n), mx = new Float64Array(n), hot = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let lo = Infinity, hi = -Infinity, hc = NaN;
      cht.forEach((c, k) => { const v = c.data[i]; if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) { hi = v; hc = k + 1; } } });
      sp[i] = hi > -Infinity ? hi - lo : NaN; mx[i] = hi > -Infinity ? hi : NaN; hot[i] = hc;
    }
    addDerived('cht_spread', 'CHT spread (hottest − coolest)', '°F', sp);
    addDerived('cht_max', 'Hottest CHT', '°F', mx);
    addDerived('cht_hot_cyl', 'Hottest cylinder #', '', hot);
  }
  if (egt.length > 1) {
    const sp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let lo = Infinity, hi = -Infinity;
      egt.forEach((c) => { const v = c.data[i]; if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
      sp[i] = hi > -Infinity ? hi - lo : NaN;
    }
    addDerived('egt_spread', 'EGT spread (hottest − coolest)', '°F', sp);
  }
  const fl = R('fuelL'), fr = R('fuelR');
  if (fl && fr) addDerived('fuel_total', 'Fuel total (both tanks)', 'gal', fl.map((v, i) => v + fr[i]));
  const ff = R('ff');
  let fuelUsed = null;
  if (ff) {
    fuelUsed = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const a = Number.isFinite(ff[i - 1]) ? ff[i - 1] : 0, b = Number.isFinite(ff[i]) ? ff[i] : 0;
      fuelUsed[i] = fuelUsed[i - 1] + ((a + b) / 2) * ((t[i] - t[i - 1]) / 3600);
    }
    addDerived('fuel_used', 'Fuel used (integrated fuel flow)', 'gal', fuelUsed);
  }
  const tas = R('tas');
  if (gs && tas) addDerived('tailwind', 'Wind component (GS − TAS, + tailwind)', 'kt', gs.map((v, i) => (Number.isFinite(v) && Number.isFinite(tas[i]) && tas[i] > 30 ? v - tas[i] : NaN)));

  // Distance
  const lat = R('lat'), lon = R('lon');
  let dist = null;
  if (lat && lon) {
    dist = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const moving = !gs || gs[i] > 3;
      const d = Number.isFinite(lat[i]) && Number.isFinite(lat[i - 1]) && moving ? haversineNm(lat[i - 1], lon[i - 1], lat[i], lon[i]) : 0;
      dist[i] = dist[i - 1] + (d < 2 ? d : 0);
    }
    addDerived('dist_nm', 'Distance travelled', 'nm', dist);
  }

  // ---- Phases ---------------------------------------------------------------------------
  const ias = R('ias');
  const spd = gs ? movingMean(gs, 2) : ias ? movingMean(ias, 2) : null;
  const airborne = new Uint8Array(n);
  if (onGroundCol || spd) {
    for (let i = 0; i < n; i++) {
      const g = onGroundCol ? onGroundCol.data[i] : '';
      airborne[i] = /^(false|0|no)$/i.test(g) ? 1 : /^(true|1|yes)$/i.test(g) ? 0 : spd && spd[i] >= 45 ? 1 : 0;
    }
    // close small gaps, drop short blips
    const runs = (val) => { const r = []; let s = -1; for (let i = 0; i <= n; i++) { const v = i < n && airborne[i] === val; if (v && s < 0) s = i; if (!v && s >= 0) { r.push([s, i]); s = -1; } } return r; };
    for (const [a, b] of runs(0)) if (a > 0 && b < n && t[b - 1] - t[a] < 10) for (let i = a; i < b; i++) airborne[i] = 1;
    for (const [a, b] of runs(1)) if (t[b - 1] - t[a] < 20) for (let i = a; i < b; i++) airborne[i] = 0;
  }
  let takeoff = -1, landing = -1;
  for (let i = 0; i < n; i++) if (airborne[i]) { takeoff = i; break; }
  for (let i = n - 1; i >= 0; i--) if (airborne[i]) { landing = i; break; }
  const rpm = R('rpm');
  let engStart = -1, engStop = -1;
  if (rpm) {
    for (let i = 0; i < n; i++) if (rpm[i] > 400) { engStart = i; break; }
    for (let i = n - 1; i > 0; i--) if (rpm[i] > 400) { engStop = i + 1 < n && rpm[i + 1] < 100 ? i + 1 : -1; break; }
  }

  // ---- Events ---------------------------------------------------------------------------
  const events = [];
  const ev = (i, label, kind = 'max', detail = '') => { if (i >= 0 && i < n) events.push({ i, t: t[i], label, kind, detail }); };
  ev(engStart, 'Engine start', 'phase');
  if (takeoff > 6) ev(takeoff, 'Takeoff', 'phase');
  if (landing >= 0 && landing < n - 6) ev(landing, 'Landing', 'phase');
  ev(engStop, 'Engine stop', 'phase');
  const air = takeoff >= 0 ? airborne : null;
  if (fused) { const i = argExt(fused); ev(i, 'Max altitude', 'max', `${fmtNum(fused[i])} ft`); }
  if (ias) { const i = argExt(ias); ev(i, 'Max IAS', 'max', `${fmtNum(ias[i])} kt`); }
  if (gs) { const i = argExt(gs); ev(i, 'Max groundspeed', 'max', `${fmtNum(gs[i])} kt`); }
  if (vsSmooth) {
    const i = argExt(vsSmooth, 0, n, 1, air); ev(i, 'Max climb rate', 'max', `${fmtNum(vsSmooth[i])} fpm`);
    const j = argExt(vsSmooth, 0, n, -1, air); ev(j, 'Max descent rate', 'max', `${fmtNum(vsSmooth[j])} fpm`);
  }
  const ng = R('normG');
  if (ng) { const i = argExt(ng); ev(i, 'Max G', 'max', `${fmtNum(ng[i], 2)} G`); const j = argExt(ng, 0, n, -1); ev(j, 'Min G', 'max', `${fmtNum(ng[j], 2)} G`); }
  const roll = R('roll'), pitch = R('pitch');
  if (roll) { const absRoll = roll.map(Math.abs); const i = argExt(absRoll); ev(i, 'Max bank', 'max', `${fmtNum(roll[i], 0)}°`); }
  if (pitch) { const i = argExt(pitch); ev(i, 'Max pitch up', 'max', `${fmtNum(pitch[i], 0)}°`); const j = argExt(pitch, 0, n, -1); ev(j, 'Max pitch down', 'max', `${fmtNum(pitch[j], 0)}°`); }
  if (cht.length) {
    let bi = -1, bv = -Infinity, bc = 0;
    cht.forEach((c, k) => { const i = argExt(c.data); if (i >= 0 && c.data[i] > bv) { bv = c.data[i]; bi = i; bc = k + 1; } });
    ev(bi, 'Max CHT', 'max', `${fmtNum(bv)} °F (cyl ${bc})`);
  }
  if (egt.length) {
    let bi = -1, bv = -Infinity, bc = 0;
    egt.forEach((c, k) => { const i = argExt(c.data); if (i >= 0 && c.data[i] > bv) { bv = c.data[i]; bi = i; bc = k + 1; } });
    ev(bi, 'Max EGT', 'max', `${fmtNum(bv)} °F (cyl ${bc})`);
  }
  const oilT = R('oilT');
  if (oilT) { const i = argExt(oilT); ev(i, 'Max oil temp', 'max', `${fmtNum(oilT[i])} °F`); }
  const flaps = R('flaps');
  if (flaps) {
    let state = flaps[0] > 5;
    for (let i = 3; i < n; i++) {
      const down = flaps[i] > 5 && flaps[i - 1] > 5 && flaps[i - 2] > 5;
      const up = flaps[i] <= 5 && flaps[i - 1] <= 5 && flaps[i - 2] <= 5;
      if (!state && down) { state = true; ev(i - 2, 'Flaps extended', 'config'); }
      else if (state && up) { state = false; ev(i - 2, 'Flaps retracted', 'config'); }
    }
  }
  const textCols = cols.filter((c) => c.kind === 'text' && !/date|time|utc/i.test(c.label));
  for (const c of textCols) {
    if (!/cas alert|terrain alert/i.test(c.label)) continue;
    let prev = '';
    for (let i = 0; i < n; i++) {
      const v = c.data[i];
      if (v && v !== prev) ev(i, `${/terrain/i.test(c.label) ? 'Terrain' : 'CAS'}: ${v}`, 'alert');
      prev = v;
    }
  }
  const apCol = textCols.find((c) => /^autopilot state$/i.test(c.label));
  if (apCol) {
    const why = textCols.find((c) => /disengage reason/i.test(c.label));
    let on = false;
    for (let i = 0; i < n; i++) {
      const v = apCol.data[i];
      const now = /^AP\b/.test(v);
      if (now && !on) ev(i, 'Autopilot engaged', 'config');
      if (!now && on) ev(i, 'Autopilot disengaged', 'config', why && why.data[i] ? why.data[i] : '');
      on = now;
    }
  }
  events.sort((a, b) => a.t - b.t);

  // ---- Segments (climbs / descents) -----------------------------------------------------
  const segs = (sign) => {
    const out = [];
    if (!vsSmooth) return out;
    let s = -1;
    const on = (i) => airborne[i] && vsSmooth[i] * sign > 300;
    for (let i = 0; i <= n; i++) {
      const v = i < n && on(i);
      if (v && s < 0) s = i;
      if (!v && s >= 0) {
        // allow short dips
        let j = i;
        while (j < n && j - i < 8 && !on(j)) j++;
        if (j < n && on(j) && j - i < 8) { i = j; continue; }
        out.push([s, i - 1]); s = -1;
      }
    }
    return out.filter(([a, b]) => t[b] - t[a] >= 25 && fused && Math.abs(fused[b] - fused[a]) >= 250);
  };
  const avg = (a, i0, i1) => { if (!a) return NaN; let s = 0, c = 0; for (let i = i0; i <= i1; i++) if (Number.isFinite(a[i])) { s += a[i]; c++; } return c ? s / c : NaN; };
  const mx = (a, i0, i1) => { if (!a) return NaN; let m = -Infinity; for (let i = i0; i <= i1; i++) if (a[i] > m) m = a[i]; return m === -Infinity ? NaN : m; };
  const chtMax = derived.find((d) => d.key === 'cht_max');
  const chtHot = derived.find((d) => d.key === 'cht_hot_cyl');
  const describe = (kind) => ([a, b], k) => {
    const hotIdx = chtMax ? argExt(chtMax.data, a, b + 1) : -1;
    return {
      kind, n: k + 1, i0: a, i1: b, t0: t[a], t1: t[b], dur: t[b] - t[a],
      alt0: fused[a], alt1: fused[b], gain: fused[b] - fused[a],
      avgVs: avg(vsSmooth, a, b), peakVs: kind === 'climb' ? mx(vsSmooth, a, b) : -mx(vsSmooth.map((v) => -v), a, b),
      avgIas: avg(ias, a, b), avgTas: avg(tas, a, b), avgGs: avg(gs, a, b), avgRpm: avg(rpm, a, b), avgMap: avg(R('map'), a, b),
      avgFf: avg(ff, a, b), avgPwr: avg(R('pwr'), a, b), avgOat: avg(R('oat'), a, b), avgPitch: avg(pitch, a, b),
      maxCht: hotIdx >= 0 ? chtMax.data[hotIdx] : NaN, maxChtCyl: hotIdx >= 0 && chtHot ? chtHot.data[hotIdx] : NaN,
      fuel: fuelUsed ? fuelUsed[b] - fuelUsed[a] : NaN,
    };
  };
  const climbs = segs(1).map(describe('climb'));
  const descents = segs(-1).map(describe('descent'));
  // level / cruise segments: airborne, |VS| < 250 fpm for at least 45 s
  const cruises = [];
  if (vsSmooth) {
    let s0 = -1;
    for (let i = 0; i <= n; i++) {
      const on = i < n && airborne[i] && Math.abs(vsSmooth[i]) < 250 && (!roll || Math.abs(roll[i] || 0) < 20);
      if (on && s0 < 0) s0 = i;
      if (!on && s0 >= 0) { if (t[i - 1] - t[s0] >= 45) cruises.push([s0, i - 1]); s0 = -1; }
    }
  }
  const chtSpread = derived.find((d) => d.key === 'cht_spread');
  const cruiseSegs = cruises.map(([a, b], k) => ({ ...describe('cruise')([a, b], k), avgAlt: avg(fused, a, b), avgSpread: chtSpread ? avg(chtSpread.data, a, b) : NaN, avgEgtCruise: NaN }));

  // ---- Stats ----------------------------------------------------------------------------
  const ft = takeoff >= 0 && landing > takeoff ? t[landing] - t[takeoff] : NaN;
  const stats = {
    duration: t[n - 1] - t[0],
    flightTime: ft,
    engineTime: engStart >= 0 ? t[engStop >= 0 ? engStop : n - 1] - t[engStart] : NaN,
    distance: dist && takeoff >= 0 ? dist[landing] - dist[takeoff] : dist ? dist[n - 1] : NaN,
    fuelUsed: fuelUsed ? fuelUsed[n - 1] : NaN,
    fuelQtyStart: fl && fr ? fl[0] + fr[0] : NaN,
    fuelQtyEnd: fl && fr ? fl[n - 1] + fr[n - 1] : NaN,
  };

  // Per-cylinder summary
  const level = new Uint8Array(n);
  if (vsSmooth) for (let i = 0; i < n; i++) level[i] = airborne[i] && Math.abs(vsSmooth[i]) < 200 ? 1 : 0;
  const climbMask = new Uint8Array(n);
  climbs.forEach((c) => { for (let i = c.i0; i <= c.i1; i++) climbMask[i] = 1; });
  const maskAvg = (a, m) => { let s = 0, c = 0; for (let i = 0; i < n; i++) if (m[i] && Number.isFinite(a[i])) { s += a[i]; c++; } return c ? s / c : NaN; };
  const cylinders = cht.map((c, k) => {
    const i = argExt(c.data);
    const e = egt[k];
    const j = e ? argExt(e.data) : -1;
    return {
      cyl: k + 1, chtMax: c.data[i], chtMaxT: t[i], chtMaxI: i,
      chtClimb: maskAvg(c.data, climbMask), chtLevel: maskAvg(c.data, level), chtAir: maskAvg(c.data, airborne),
      egtMax: e ? e.data[j] : NaN, egtMaxI: j, egtLevel: e ? maskAvg(e.data, level) : NaN,
    };
  });

  // ---- Attitude & position series for the 3D replay -------------------------------------
  const att = {
    hdg: null, pitch: null, roll: null,
  };
  {
    const h = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (trueHdg && Number.isFinite(trueHdg[i])) h[i] = trueHdg[i];
      else if (gs && gs[i] > 15) {
        if (velE && velN && (velE[i] || velN[i])) h[i] = wrap360((Math.atan2(velE[i], velN[i]) * 180) / Math.PI);
        else if (trk && Number.isFinite(trk[i])) h[i] = trk[i];
      }
    }
    // fill gaps without wrapping artefacts
    let last = NaN;
    for (let i = 0; i < n; i++) { if (Number.isFinite(h[i])) last = h[i]; else h[i] = last; }
    last = NaN;
    for (let i = n - 1; i >= 0; i--) { if (Number.isFinite(h[i])) last = h[i]; else h[i] = last; }
    for (let i = 0; i < n; i++) if (!Number.isFinite(h[i])) h[i] = 0;
    att.hdg = h;
    att.pitch = pitch ? pitch.map((v) => (Number.isFinite(v) ? v : 0)) : new Float64Array(n);
    att.roll = roll ? roll.map((v) => (Number.isFinite(v) ? v : 0)) : new Float64Array(n);
  }
  const alts = {
    fused: fused ? fillNaN(fused) : null,
    gps: gpsAlt ? fillNaN(gpsAlt) : null,
    baro: baroAlt ? fillNaN(baroAlt) : null,
  };

  // ---- Chart catalog ---------------------------------------------------------------------
  const allNum = [...numCols, ...derived];
  const isConstant = (c) => {
    let first = NaN;
    for (const v of c.data) { if (!Number.isFinite(v)) continue; if (!Number.isFinite(first)) first = v; else if (v !== first) return false; }
    return true;
  };
  const constants = [], empties = [];
  for (const c of numCols) {
    if (!c.filled) empties.push(c);
    else if (isConstant(c)) constants.push({ col: c, value: c.data.find(Number.isFinite) });
  }
  for (const c of textCols) {
    if (!c.filled) empties.push(c);
    else if (new Set(c.data.filter(Boolean)).size === 1 && c.filled === n) constants.push({ col: c, value: c.data[0] });
  }
  const usable = (c) => c && c.filled > 0 && !isConstant(c);
  const used = new Set();
  const D = (key) => derived.find((d) => d.key === key);
  const sections = [];
  const sec = (id, title, blurb) => { const s = { id, title, blurb, charts: [] }; sections.push(s); return s; };
  const chart = (s, id, title, series, opts = {}) => {
    const list = series.filter(usable);
    if (!list.length) return;
    list.forEach((c) => used.add(c));
    // split by unit so no chart ever has two y-scales
    const units = [...new Set(list.map((c) => c.unit))];
    units.forEach((u, k) => {
      const part = list.filter((c) => c.unit === u);
      s.charts.push({ id: units.length > 1 ? `${id}_${k}` : id, title: units.length > 1 ? `${title} — ${u || 'value'}` : title, unit: u, series: part, ...opts });
    });
  };

  const eng = sec('engine', 'Engine', 'Cylinder temperatures, power and fluids.');
  chart(eng, 'cht', 'Cylinder head temperatures', cht, { height: 360, wide: true, featured: true });
  chart(eng, 'cht_spread', 'CHT spread & hottest cylinder', [D('cht_spread'), D('cht_max')].filter(Boolean));
  chart(eng, 'egt', 'Exhaust gas temperatures', egt, { height: 300, wide: true });
  chart(eng, 'egt_spread', 'EGT spread', [D('egt_spread')].filter(Boolean));
  chart(eng, 'rpm', 'RPM', [roles.rpm]);
  chart(eng, 'map', 'Manifold pressure', [roles.map]);
  chart(eng, 'pwr', 'Engine power', [roles.pwr]);
  chart(eng, 'ff', 'Fuel flow', [roles.ff]);
  chart(eng, 'oilt', 'Oil temperature', [roles.oilT]);
  chart(eng, 'oilp', 'Oil pressure', [roles.oilP]);
  chart(eng, 'fp', 'Fuel pressure', [roles.fp]);

  const fltS = sec('flight', 'Flight', 'Altitude, speeds, climb, attitude and loads.');
  chart(fltS, 'alt', 'Altitude', [fusedCol, roles.gpsAlt, roles.baroAlt, roles.pressAlt, roles.densAlt].filter(Boolean), { height: 320, wide: true });
  chart(fltS, 'spd', 'Airspeed vs groundspeed', [roles.ias, roles.tas, roles.gs].filter(Boolean), { height: 300, wide: true });
  chart(fltS, 'vs', 'Vertical speed', [roles.vs, D('gps_vs'), D('vs_smooth')].filter(Boolean), { height: 280, wide: true });
  chart(fltS, 'pitch', 'Pitch', [roles.pitch]);
  chart(fltS, 'roll', 'Roll (bank)', [roles.roll]);
  chart(fltS, 'g', 'Load factor', [roles.normG]);
  chart(fltS, 'latg', 'Lateral acceleration (slip)', [roles.latG]);
  chart(fltS, 'aoa', 'Angle of attack', [roles.aoa, roles.aoaCp].filter(Boolean));
  chart(fltS, 'hdg', 'True heading vs ground track', [roles.trueHdgCol || D('true_hdg'), roles.trk].filter(Boolean));
  chart(fltS, 'tailwind', 'Wind component along track', [D('tailwind')].filter(Boolean));
  chart(fltS, 'wind', 'Wind speed', [roles.windSpd]);
  chart(fltS, 'winddir', 'Wind direction (true, from)', [roles.windDir]);
  chart(fltS, 'oat', 'Outside air temperature', [roles.oat]);
  chart(fltS, 'agl', 'Height above ground', [roles.agl]);
  chart(fltS, 'flaps', 'Flaps', [roles.flaps]);
  chart(fltS, 'trim', 'Trim', [roles.elevTrim, roles.ailTrim].filter(Boolean));

  const L = (re) => numCols.find((c) => re.test(c.label)) || null;
  const ap = sec('autopilot', 'Autopilot', 'What the autopilot / flight director asked for versus what the aircraft did.');
  chart(ap, 'ap_roll', 'Roll: actual vs AP & FD command', [roles.roll, L(/^AP Roll Command$/i), L(/^FD Roll Command$/i)].filter(Boolean), { wide: true, height: 260 });
  chart(ap, 'ap_pitch', 'Pitch: actual vs AP & FD command', [roles.pitch, L(/^AP Pitch Command$/i), L(/^FD Pitch Command$/i)].filter(Boolean));
  chart(ap, 'ap_vs', 'Vertical speed vs commanded', [roles.vs, L(/^AP Vertical Speed Command$/i), L(/^Selected Vertical Speed$/i)].filter(Boolean));
  chart(ap, 'ap_alt', 'Altitude vs selected / target altitude', [fusedCol, L(/^Selected Altitude$/i), L(/^AP Altitude Command$/i), L(/^FD Target Altitude$/i)].filter(Boolean), { wide: true });
  chart(ap, 'ap_hdg', 'Heading vs selected heading', [hdg ? roles.hdg : null, L(/^Selected Heading$/i)].filter(Boolean));
  chart(ap, 'ap_torque', 'Servo torque', numCols.filter((c) => /servo torque$/i.test(c.label)));
  if (ap.charts.length && ap.charts.every((c) => c.series.length < 2)) ap.charts.length = 0; // nothing autopilot-specific

  const sen = sec('sensors', 'Sensor cross-check', 'Displayed values against the individual AHRS / ADC units, and their deviation monitors.');
  chart(sen, 'sen_pitch', 'Pitch: displayed vs AHRS 1', [roles.pitch, L(/^AHRS1 Pitch$/i)].filter(Boolean));
  chart(sen, 'sen_roll', 'Roll: displayed vs AHRS 1', [roles.roll, L(/^AHRS1 Roll$/i)].filter(Boolean));
  chart(sen, 'sen_hdg', 'Magnetic heading: displayed vs AHRS 1', [hdg ? roles.hdg : null, L(/^AHRS1 Magnetic Heading$/i)].filter(Boolean));
  chart(sen, 'sen_acc', 'AHRS 1 accelerations', numCols.filter((c) => /^AHRS1 [XYZ] Acceleration$/i.test(c.label)));
  chart(sen, 'sen_alt', 'Baro altitude: displayed vs ADC 1', [roles.baroAlt, L(/^ADC1 Baro Altitude$/i), roles.pressAlt, L(/^ADC1 Pressure Altitude$/i)].filter(Boolean));
  chart(sen, 'sen_ias', 'Airspeed: displayed vs ADC 1', [roles.ias, L(/^ADC1 Indicated Airspeed$/i), roles.tas, L(/^ADC1 True Airspeed$/i)].filter(Boolean));
  chart(sen, 'sen_vs', 'Vertical speed: displayed vs ADC 1', [roles.vs, L(/^ADC1 Vertical Speed$/i)].filter(Boolean));
  chart(sen, 'sen_dev', 'AHRS deviation monitors', numCols.filter((c) => /AHRS Deviation$|^AHRS1 Deviation$/i.test(c.label)));
  if (!numCols.some((c) => /^(AHRS|ADC|SFD)\d/i.test(c.label))) sen.charts.length = 0;

  const sys = sec('systems', 'Fuel & electrical', 'Fuel state and the electrical system.');
  chart(sys, 'fuelq', 'Fuel quantity', [roles.fuelL, roles.fuelR, D('fuel_total')].filter(Boolean));
  chart(sys, 'fuelused', 'Fuel used', [D('fuel_used')].filter(Boolean));
  chart(sys, 'volts', 'Bus voltage', [roles.volts, roles.volts2].filter(Boolean));
  chart(sys, 'amps', 'Current', [roles.altAmps, roles.battAmps].filter(Boolean));

  const nav = sec('nav', 'Navigation & GPS', 'Course guidance and GPS quality.');
  const navCols = numCols.filter((c) => /^nav (distance|bearing|course|cross track)|cdi|^gps (sats|pdop)|distance travelled/i.test(c.label));
  chart(nav, 'dist', 'Distance travelled', [D('dist_nm')].filter(Boolean));
  navCols.forEach((c) => chart(nav, c.key, c.label, [c]));

  // Everything else that varies
  const other = sec('other', 'Other recorded data', 'Remaining channels in the file that change over time.');
  const skip = new Set([roles.lat, roles.lon, roles.tow, roles.velE, roles.velN, roles.velU, roles.hdg, roles.magVar, D('cht_hot_cyl')].filter(Boolean));
  for (const c of numCols) if (!used.has(c) && !skip.has(c) && !c.counter && c.role !== 'sysTime' && usable(c)) chart(other, c.key, c.label, [c]);
  for (let k = sections.length - 1; k >= 0; k--) if (!sections[k].charts.length) sections.splice(k, 1);

  const stateCols = textCols.filter((c) => {
    const vals = new Set(c.data.filter(Boolean));
    return vals.size >= 1 && vals.size <= 40 && !constants.some((k) => k.col === c);
  });

  return {
    roles, derived, allNum, fusedCol, vsSmooth, airborne, takeoff, landing, engStart, engStop,
    events, climbs, descents, cruises: cruiseSegs, stats, geoid, cylinders, att, alts, gpsGlitch, sections, constants, empties, stateCols,
  };
}
