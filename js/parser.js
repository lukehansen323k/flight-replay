// Flight-log CSV parser. Handles Garmin G3X / G1000-style exports (metadata line(s)
// beginning with '#', one or two header rows), the Garmin "flight log" export
// ('#key=value' metadata, '#unit' row, camelCase headers) and plain single-header CSVs.
import { isCamelHeader, mapGarminFlight, WORD_UNITS } from './formats.js';

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function splitCSVLine(line) {
  if (line.indexOf('"') === -1) return line.split(',');
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function looksLikeData(fields) {
  let filled = 0, numeric = 0;
  for (const f of fields) {
    const s = f.trim();
    if (!s) continue;
    filled++;
    if (/^[+-]?\d/.test(s)) numeric++;
  }
  return filled > 0 && numeric / filled >= 0.4;
}

function splitLabelUnit(raw) {
  const s = (raw || '').trim();
  const m = s.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  if (m && m[1]) return { label: m[1].trim(), unit: normUnit(m[2].trim()) };
  return { label: s, unit: '' };
}

function normUnit(u) {
  const map = {
    'deg F': '°F', 'deg C': '°C', 'deg': '°', 'inch Hg': 'inHg', 'ft/min': 'fpm', 'gal/hour': 'gph',
    'm/sec': 'm/s', 'hh:mm:ss': '', 'yyyy-mm-dd': '', 'hh:mm': '', 'discrete': '', '%': '%', 'G': 'G',
  };
  if (Object.prototype.hasOwnProperty.call(map, u)) return map[u];
  if (Object.prototype.hasOwnProperty.call(WORD_UNITS, u)) return WORD_UNITS[u];
  return u;
}

function isMetaLine(line) {
  if (/=\s*"/.test(line)) return true;
  const f = line.replace(/^#/, '').split(',').map((x) => x.trim()).filter(Boolean);
  return f.length > 0 && f.filter((x) => /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(x)).length / f.length > 0.6;
}

function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'col';
}

function parseMeta(lines) {
  const meta = {};
  for (const l of lines) {
    const re = /([A-Za-z0-9_]+)\s*=\s*(?:"([^"]*)"|([^,"]*))/g;
    let m;
    while ((m = re.exec(l))) meta[m[1]] = (m[2] != null ? m[2] : m[3] || '').trim();
  }
  return meta;
}

function parseClock(s) {
  // returns seconds of day (float) or NaN
  if (!s) return NaN;
  const m = s.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/);
  if (!m) return NaN;
  return (+m[1]) * 3600 + (+m[2]) * 60 + (m[3] ? +m[3] : 0);
}

function parseDate(s) {
  if (!s) return NaN;
  const m = s.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) || s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return NaN;
  if (m[1].length === 4) return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000;
  return Date.UTC(+m[3], +m[1] - 1, +m[2]) / 1000;
}

function parseOffset(s) {
  if (!s) return NaN;
  const m = s.trim().match(/^([+-])?(\d{1,2}):?(\d{2})$/);
  if (!m) return NaN;
  const v = (+m[2]) * 3600 + (+m[3]) * 60;
  return m[1] === '-' ? -v : v;
}

function median(arr) {
  const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}

export function parseLog(text, fileName = 'log.csv') {
  const rawLines = text.split(/\r?\n/);
  const metaLines = [];
  const hashHeader = []; // '#' lines after metadata that look like unit rows (G1000)
  const headers = [];
  let dataStart = -1;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line.trim()) continue;
    if (line.startsWith('#')) {
      if (isMetaLine(line)) metaLines.push(line);
      else hashHeader.push(splitCSVLine(line.replace(/^#/, '')));
      continue;
    }
    const f = splitCSVLine(line);
    if (looksLikeData(f) && headers.length) { dataStart = i; break; }
    headers.push(f);
    if (headers.length > 3) { dataStart = i + 1; break; }
  }
  if (!headers.length || dataStart < 0) throw new Error('Could not find a header row followed by data in this file.');

  const meta = parseMeta(metaLines);
  const H1 = headers[0];
  const H2 = headers[1] || [];
  const unitRow = hashHeader.length ? hashHeader[hashHeader.length - 1] : null;
  const ncol = Math.max(H1.length, H2.length);
  const camel = isCamelHeader(H1);

  // Read data rows
  const rows = [];
  for (let i = dataStart; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line.trim() || line.startsWith('#')) continue;
    const f = splitCSVLine(line);
    if (f.length < ncol * 0.5) continue;
    rows.push(f);
  }
  const n = rows.length;
  if (n < 2) throw new Error('The file has fewer than two data rows.');

  const used = new Set();
  const cols = [];
  for (let c = 0; c < ncol; c++) {
    let label, unit, short, hint = {};
    if (camel) {
      short = (H1[c] || '').trim();
      hint = short ? mapGarminFlight(short) : {};
      label = hint.label || `Column ${c + 1}`;
      unit = hint.unit != null ? hint.unit : unitRow && unitRow[c] ? normUnit(unitRow[c].trim()) : '';
    } else {
      ({ label, unit } = splitLabelUnit(H1[c]));
      short = (H2[c] || '').trim();
      if (!label) label = short || `Column ${c + 1}`;
      if (!unit && unitRow && unitRow[c]) unit = normUnit(unitRow[c].trim());
    }
    let key = slug(label);
    while (used.has(key)) key += '_';
    used.add(key);

    let numCount = 0, filled = 0;
    for (let r = 0; r < n; r++) {
      const s = (rows[r][c] || '').trim();
      if (!s) continue;
      filled++;
      if (NUM_RE.test(s)) numCount++;
    }
    const col = { key, label, short, unit, index: c, filled };
    if (hint.role) col.role = hint.role;
    if (hint.ellipsoidal) col.ellipsoidal = true;
    if (hint.varSign) col.varSign = hint.varSign;
    if (hint.counter) col.counter = true;
    const isTimeLike = /date|time \(hh|^time$|lcl time|utc time|utc ?off|timestamp/i.test(label + ' ' + short) && !/time of week|system time/i.test(label);
    if (filled && numCount / filled >= 0.8 && !isTimeLike) {
      const d = new Float64Array(n);
      for (let r = 0; r < n; r++) {
        const s = (rows[r][c] || '').trim();
        d[r] = s && NUM_RE.test(s) ? parseFloat(s) : NaN;
      }
      if (hint.transform) for (let r = 0; r < n; r++) d[r] = hint.transform(d[r]);
      col.kind = 'num';
      col.data = d;
      // keep the file's own precision for display
      let dec = 0;
      for (let r = 0, seen = 0; r < n && seen < 1500; r += 1 + (n > 3000 ? 2 : 0)) {
        const s = (rows[r][c] || '').trim();
        if (!s) continue;
        seen++;
        const k = s.indexOf('.');
        // count meaningful decimals only ("77.00" → 0, "39.6321182" → 7)
        if (k >= 0) dec = Math.max(dec, s.replace(/0+$/, '').length - k - 1);
      }
      col.decimals = Math.min(7, dec);
    } else {
      const d = new Array(n);
      for (let r = 0; r < n; r++) d[r] = (rows[r][c] || '').trim();
      col.kind = 'text';
      col.data = d;
    }
    cols.push(col);
  }

  const find = (re) => cols.find((c) => re.test(c.label) || re.test(c.short));
  const dateCol = find(/^(lcl )?date/i);
  const timeCol = cols.find((c) => /^(lcl )?time$/i.test(c.label) || /^lcl time$/i.test(c.short) || /^time$/i.test(c.label));
  const utcCol = find(/^utc time/i);
  const offCol = find(/^utc ?(offset|ofst)/i);
  const towCol = find(/time of week/i);
  const sysCol = cols.find((c) => c.role === 'sysTime' && c.kind === 'num');

  // Wall-clock (log-local) seconds, expressed as a UTC epoch so formatting with UTC shows local time.
  const clk = new Float64Array(n).fill(NaN);
  let dayBase = NaN;
  for (let r = 0; r < n; r++) {
    const d = dateCol ? parseDate(dateCol.data[r]) : NaN;
    const s = timeCol ? parseClock(timeCol.data[r]) : (utcCol ? parseClock(utcCol.data[r]) : NaN);
    if (Number.isFinite(d)) dayBase = d;
    const base = Number.isFinite(dayBase) ? dayBase : 0;
    clk[r] = base + s;
  }
  // Handle missing dates rolling past midnight
  if (!dateCol) for (let r = 1; r < n; r++) if (clk[r] < clk[r - 1] - 43200) for (let k = r; k < n; k++) clk[k] += 86400;

  let utcOffset = 0;
  if (offCol) {
    const o = parseOffset(offCol.data.find((v) => v));
    if (Number.isFinite(o)) utcOffset = o;
  } else if (timeCol && utcCol) {
    const a = parseClock(timeCol.data[0]), b = parseClock(utcCol.data[0]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      let d = a - b;
      if (d > 43200) d -= 86400;
      if (d < -43200) d += 86400;
      utcOffset = Math.round(d / 900) * 900;
    }
  }

  // ---- Build a clean, monotonic elapsed-time base ----------------------------
  // The logger's clock column jitters (duplicate / skipped seconds); GPS time-of-week
  // is smooth but jumps when the GPS source changes. Use TOW steps where they agree
  // with the clock, otherwise the nominal interval, and keep real gaps.
  const haveClock = clk.some(Number.isFinite);
  // a millisecond system clock (Garmin flight-log export) is the cleanest step source
  const tow = sysCol ? sysCol.data.map((v) => v / 1000) : towCol && towCol.kind === 'num' ? towCol.data : null;
  const dcs = [];
  for (let r = 1; r < n; r++) dcs.push(clk[r] - clk[r - 1]);
  let nominal = median(dcs.filter((d) => d > 0 && d < 10));
  if (tow) {
    const dws = [];
    for (let r = 1; r < n; r++) dws.push(tow[r] - tow[r - 1]);
    const mw = median(dws.filter((d) => d > 0 && d < 10));
    if (Number.isFinite(mw)) nominal = mw;
  }
  if (!Number.isFinite(nominal) || nominal <= 0) nominal = 1;

  const t = new Float64Array(n);
  for (let r = 1; r < n; r++) {
    const dc = clk[r] - clk[r - 1];
    const dw = tow ? tow[r] - tow[r - 1] : NaN;
    let step;
    if (Number.isFinite(dw) && dw > nominal * 0.2 && dw < nominal * 5 && (!Number.isFinite(dc) || Math.abs(dw - dc) <= 1.6)) step = dw;
    else if (Number.isFinite(dc) && dc >= nominal * 3 && dc < 6 * 3600) step = dc;
    else step = nominal;
    t[r] = t[r - 1] + step;
  }
  // Re-anchor to the wall clock: add the slowly-varying part of (clock - t) so displayed
  // times match what the panel showed, while keeping the smooth 1-step spacing.
  let t0 = haveClock && Number.isFinite(clk[0]) ? clk[0] : 0;
  if (haveClock) {
    const res = new Float64Array(n);
    for (let r = 0; r < n; r++) res[r] = clk[r] - clk[0] - t[r];
    const half = 30, buf = [];
    const corr = new Float64Array(n);
    for (let r = 0; r < n; r++) {
      buf.length = 0;
      for (let k = Math.max(0, r - half); k <= Math.min(n - 1, r + half); k++) if (Number.isFinite(res[k])) buf.push(res[k]);
      buf.sort((a, b) => a - b);
      corr[r] = buf.length ? buf[buf.length >> 1] : 0;
    }
    for (let r = 0; r < n; r++) t[r] += corr[r];
    for (let r = 1; r < n; r++) if (t[r] < t[r - 1] + nominal * 0.2) t[r] = t[r - 1] + nominal * 0.2;
    const shift = t[0];
    for (let r = 0; r < n; r++) t[r] -= shift;
    t0 += shift;
  }

  return {
    fileName,
    meta,
    n,
    cols,
    t, // elapsed seconds
    t0, // log-local wall clock at t=0, as epoch seconds (format in UTC to display local time)
    utcOffset, // seconds; UTC = local - utcOffset
    nominal,
    hasClock: haveClock,
    format: camel ? 'garmin-flight' : 'csv',
  };
}
