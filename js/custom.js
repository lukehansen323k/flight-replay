// Custom charts: pick any channels for a synced time chart (auto-split into one panel per
// unit, never two y-scales on one panel) or an X–Y scatter. Saved in this browser.
import { el, store } from './util.js';
import { Scatter } from './scatter.js';

const DEFAULTS = [
  { type: 'time', title: 'Power settings', keys: ['RPM', 'Manifold Press', 'Fuel Flow'] },
  { type: 'xy', title: 'Climb rate vs altitude', x: 'Altitude (GPS + baro blend)', y: 'Climb rate (smoothed, from altitude)', c: 'Indicated Airspeed', filter: 'airborne' },
];

export class CustomCharts {
  constructor(app, charts, body) {
    this.app = app;
    this.charts = charts;
    this.cols = [...app.A.derived, ...app.log.cols.filter((c) => c.kind === 'num' && c.filled > 0)];
    this.secOf = new Map();
    for (const s of app.A.sections) for (const ch of s.charts) for (const c of ch.series) if (!this.secOf.has(c)) this.secOf.set(c, s.title);
    this.defs = store.get('custom', null) || DEFAULTS;
    this.items = [];
    this.bar = el('div', { class: 'custom-bar' },
      el('button', { class: 'primary', onclick: () => this.openBuilder() }, '+ New custom chart'),
      el('button', { class: 'ghost sm', onclick: () => { if (confirm('Reset custom charts to the examples?')) { this.defs = DEFAULTS.slice(); this.save(); this.render(); } } }, 'Reset to examples'),
      el('span', { class: 'muted' }, 'Saved in this browser and re-applied to any log with the same channel names.'));
    this.grid = el('div', { class: 'chart-grid' });
    body.append(this.bar, this.grid);
    this.render();
  }

  col(label) { return this.cols.find((c) => c.label === label); }
  save() { store.set('custom', this.defs); }

  render() {
    this.items.forEach((it) => it.destroy());
    this.items = [];
    this.grid.innerHTML = '';
    this.defs.forEach((d, k) => {
      const onRemove = () => { this.defs.splice(k, 1); this.save(); this.render(); };
      const onEdit = () => this.openBuilder(k);
      if (d.type === 'xy') {
        const x = this.col(d.x), y = this.col(d.y), c = d.c ? this.col(d.c) : null;
        if (!x || !y) return;
        const sc = new Scatter(this.app, this.grid, { title: d.title || `${y.label} vs ${x.label}`, sub: filterText(d.filter), x, y, color: c, filter: d.filter, onRemove, onEdit });
        this.items.push(sc);
      } else {
        const series = (d.keys || []).map((l) => this.col(l)).filter(Boolean);
        if (!series.length) return;
        const units = [...new Set(series.map((c) => c.unit))];
        const panels = units.map((u) => ({ title: u ? `${series.filter((c) => c.unit === u).map((c) => c.label).join(' · ')} (${u})` : series.filter((c) => !c.unit).map((c) => c.label).join(' · '), series: series.filter((c) => c.unit === u), unit: u, height: units.length > 1 ? 170 : 260, hideLegend: false }));
        const g = this.charts.group(this.grid, { title: d.title || series.map((c) => c.label).join(', '), sub: units.length > 1 ? 'One panel per unit, sharing the time axis and cursor.' : null, panels, onRemove, onEdit });
        this.items.push(g);
      }
    });
    if (!this.defs.length) this.grid.append(el('p', { class: 'muted pad' }, 'No custom charts yet — click “New custom chart”.'));
  }

  openBuilder(editIndex = null) {
    const d0 = editIndex != null ? this.defs[editIndex] : { type: 'time', title: '', keys: [], filter: 'airborne' };
    const dlg = el('dialog', { class: 'builder' });
    let type = d0.type;
    const title = el('input', { type: 'text', placeholder: 'Chart title (optional)', value: d0.title || '' });
    const tabT = el('button', { type: 'button', class: 'seg' }, 'Time chart');
    const tabX = el('button', { type: 'button', class: 'seg' }, 'X–Y scatter');
    const search = el('input', { type: 'search', placeholder: 'Search channels…' });
    const picked = new Set(d0.keys || []);
    const list = el('div', { class: 'pick-list' });
    const count = el('span', { class: 'muted' });
    const groups = new Map();
    for (const c of this.cols) {
      const g = c.derived ? 'Derived' : this.secOf.get(c) || 'Other';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(c);
    }
    const order = ['Engine', 'Flight', 'Derived', 'Fuel & electrical', 'Navigation & GPS', 'Other recorded data', 'Other'];
    const boxes = [];
    for (const g of [...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b))) {
      list.append(el('div', { class: 'pick-group' }, g));
      for (const c of groups.get(g)) {
        const cb = el('input', { type: 'checkbox', onchange: (e) => { e.target.checked ? picked.add(c.label) : picked.delete(c.label); updCount(); } });
        cb.checked = picked.has(c.label);
        const row = el('label', { class: 'pick' }, cb, el('span', {}, c.label), el('i', {}, c.unit));
        row.__c = c;
        boxes.push(row);
        list.append(row);
      }
    }
    const updCount = () => {
      const units = new Set([...picked].map((l) => (this.col(l) || {}).unit));
      count.textContent = picked.size ? `${picked.size} selected · ${units.size} panel${units.size > 1 ? 's' : ''}` : 'Pick one or more channels';
    };
    search.addEventListener('input', () => {
      const q = search.value.toLowerCase();
      boxes.forEach((b) => { b.hidden = q && !b.__c.label.toLowerCase().includes(q); });
    });
    const opt = (c) => el('option', { value: c.label }, `${c.label}${c.unit ? ` (${c.unit})` : ''}`);
    const mk = (val, blank) => { const s = el('select', {}, blank ? el('option', { value: '' }, blank) : null, ...this.cols.map(opt)); if (val) s.value = val; return s; };
    const selX = mk(d0.x), selY = mk(d0.y), selC = mk(d0.c, 'No colour');
    const selF = el('select', {}, el('option', { value: 'airborne' }, 'Airborne samples only'), el('option', { value: 'all' }, 'Whole log'), el('option', { value: 'view' }, 'Current zoom window (follows chart zoom)'));
    selF.value = d0.filter || 'airborne';
    const timePane = el('div', { class: 'pane' }, search, list, count);
    const xyPane = el('div', { class: 'pane' },
      el('label', { class: 'field' }, el('span', {}, 'X axis'), selX),
      el('label', { class: 'field' }, el('span', {}, 'Y axis'), selY),
      el('label', { class: 'field' }, el('span', {}, 'Colour points by'), selC),
      el('label', { class: 'field' }, el('span', {}, 'Samples'), selF));
    const setType = (t) => { type = t; tabT.classList.toggle('on', t === 'time'); tabX.classList.toggle('on', t === 'xy'); timePane.hidden = t !== 'time'; xyPane.hidden = t !== 'xy'; };
    tabT.onclick = () => setType('time');
    tabX.onclick = () => setType('xy');
    const err = el('p', { class: 'err' });
    const ok = el('button', { type: 'submit', class: 'primary' }, editIndex != null ? 'Save chart' : 'Add chart');
    const form = el('form', { method: 'dialog', onsubmit: (e) => {
      e.preventDefault();
      let def;
      if (type === 'time') {
        if (!picked.size) { err.textContent = 'Pick at least one channel.'; return; }
        def = { type, title: title.value.trim(), keys: [...picked] };
      } else {
        if (!selX.value || !selY.value) { err.textContent = 'Choose both axes.'; return; }
        def = { type, title: title.value.trim(), x: selX.value, y: selY.value, c: selC.value || null, filter: selF.value };
      }
      if (editIndex != null) this.defs[editIndex] = def; else this.defs.push(def);
      this.save();
      this.render();
      dlg.close();
      dlg.remove();
      const last = this.grid.children[editIndex != null ? editIndex : this.grid.children.length - 1];
      if (last) last.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } },
    el('div', { class: 'dlg-head' }, el('h3', {}, editIndex != null ? 'Edit custom chart' : 'New custom chart'), el('div', { class: 'segs' }, tabT, tabX)),
    title, timePane, xyPane, err,
    el('div', { class: 'dlg-foot' }, el('button', { type: 'button', class: 'ghost', onclick: () => { dlg.close(); dlg.remove(); } }, 'Cancel'), ok));
    dlg.append(form);
    document.body.append(dlg);
    setType(type);
    updCount();
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }
}

function filterText(f) {
  return f === 'all' ? 'Whole log.' : f === 'view' ? 'Samples in the current zoom window.' : 'Airborne samples.';
}
