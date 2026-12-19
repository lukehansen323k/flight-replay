// The 3D replay panel: viewer, HUD, camera/layers toolbar, its own transport, fullscreen.
import { el, fmt, store } from './util.js';
import { Transport } from './transport.js';
import { Hud } from './hud.js';
import { Globe, IMAGERY, TERRAIN, BUILDINGS, TRAIL, CAMERAS } from './globe.js';

const ICON_FS = '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z"/></svg>';
const ICON_FS_EXIT = '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M8 4h2v6H4V8h4zm6 0h2v4h4v2h-6zM4 14h6v6H8v-4H4zm10 0h6v2h-4v4h-2z"/></svg>';

export class Replay {
  constructor(app, parent) {
    this.app = app;
    this.viewerEl = el('div', { class: 'viewer' });
    this.msg = el('div', { class: 'replay-msg' }, 'Loading 3D globe…');
    this.toast = el('div', { class: 'replay-toast' });
    this.camBtns = CAMERAS.map((c) => el('button', { class: 'seg', 'data-cam': c.id, title: c.title, onclick: () => this.setCam(c.id) }, c.label));
    this.fsBtn = el('button', { class: 'tbtn fs', title: 'Fullscreen (F)', html: ICON_FS, onclick: () => this.toggleFullscreen() });
    this.hudBtn = el('button', { class: 'ghost sm on', title: 'Show/hide instrument overlays (H)', onclick: () => this.toggleHud() }, 'HUD');
    this.layersBtn = el('button', { class: 'ghost sm', title: 'Map layers, path and aircraft options', onclick: () => this.layers.classList.toggle('open') }, 'Layers');
    this.legend = el('div', { class: 'path-legend' });
    this.layers = el('div', { class: 'layers-panel' });
    this.toolbar = el('div', { class: 'replay-toolbar' },
      el('div', { class: 'segs' }, ...this.camBtns),
      el('button', { class: 'ghost sm', title: 'Show the whole flight', onclick: () => this.globe && this.globe.flyToFlight() }, 'Whole flight'),
      this.layersBtn, this.hudBtn, this.fsBtn);
    this.bottom = el('div', { class: 'replay-bottom' });
    this.root = el('div', { class: 'replay', tabindex: '-1' }, this.viewerEl, this.toolbar, this.layers, this.legend, this.msg, this.toast, this.bottom);
    parent.append(this.root);
    this.transport = new Transport(app, this.bottom, { compact: true });
    this.hud = new Hud(app, this.root);
    if (store.get('hud', true) === false) this.toggleHud();
    new ResizeObserver(() => {
      const h = this.root.clientHeight;
      this.root.classList.toggle('compact', h < 720);
      this.root.classList.toggle('tiny', h < 600);
    }).observe(this.root);
    document.addEventListener('fullscreenchange', () => this.onFs());
    document.addEventListener('webkitfullscreenchange', () => this.onFs());
    this.started = false;
  }

  start() {
    if (this.started) return;
    this.started = true;
    const app = this.app;
    if (!app.A.roles.lat || !app.A.roles.lon) { this.msg.textContent = 'This log has no latitude/longitude columns, so there is nothing to place on the globe.'; return; }
    this.globe = new Globe(app, this.root);
    this.globe.on((m, kind) => this.showToast(m, kind));
    this.globe.init(this.viewerEl).then(() => {
      this.msg.remove();
      this.buildLayers();
      this.markCam();
      this.updateLegend();
    }).catch((e) => {
      console.error(e);
      this.msg.innerHTML = `The 3D view could not start: ${e.message || e}.<br><small>It needs WebGL and access to cdn.jsdelivr.net. The charts still work.</small>`;
    });
  }

  setCam(id) {
    if (!this.globe || !this.globe.viewer) return;
    this.globe.setCamera(id);
    this.markCam();
  }
  markCam() {
    const id = this.globe ? this.globe.settings.camera : 'chase';
    this.camBtns.forEach((b) => b.classList.toggle('on', b.dataset.cam === id));
  }

  showToast(m, kind) {
    if (kind === 'calib') { this.calibText = m; if (this.calibEl) this.calibEl.textContent = m; return; }
    this.toast.textContent = m;
    this.toast.className = 'replay-toast show ' + kind;
    clearTimeout(this._tt);
    this._tt = setTimeout(() => this.toast.classList.remove('show'), 6000);
  }

  toggleHud() {
    const off = this.root.classList.toggle('hud-off');
    this.hudBtn.classList.toggle('on', !off);
    store.set('hud', !off);
  }

  toggleFullscreen() {
    const r = this.root;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl === r || r.classList.contains('maxed')) {
      if (fsEl) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      r.classList.remove('maxed');
      this.onFs();
      return;
    }
    const req = r.requestFullscreen || r.webkitRequestFullscreen;
    if (req) {
      Promise.resolve(req.call(r)).catch(() => { r.classList.add('maxed'); this.onFs(); });
    } else { r.classList.add('maxed'); this.onFs(); }
  }

  onFs() {
    const fs = (document.fullscreenElement || document.webkitFullscreenElement) === this.root || this.root.classList.contains('maxed');
    this.root.classList.toggle('is-fs', fs);
    this.fsBtn.innerHTML = fs ? ICON_FS_EXIT : ICON_FS;
    this.fsBtn.title = fs ? 'Exit fullscreen (F or Esc)' : 'Fullscreen (F)';
    if (fs) this.root.focus();
    if (this.globe && this.globe.viewer) { this.globe.viewer.resize(); this.globe.viewer.scene.requestRender(); }
  }

  updateLegend() {
    const g = this.globe;
    const L = g && g.pathLegend;
    if (!L) { this.legend.innerHTML = ''; return; }
    const names = { altitude: ['Altitude', 'ft'], speed: ['Groundspeed', 'kt'], vs: ['Climb / descent', 'fpm'], cht: ['Hottest CHT', '°F'] };
    const [nm, u] = names[L.mode] || ['', ''];
    if (L.mode === 'vs') {
      this.legend.innerHTML = `<span>${nm}</span><span>−1,500</span><span class="ramp" style="background:linear-gradient(90deg,#338ced,#383838,#eb6263)"></span><span>+1,500 ${u}</span>`;
    } else {
      const lo = L.mode === 'altitude' ? L.lo / 1 : L.lo;
      this.legend.innerHTML = `<span>${nm}</span><span>${fmt(lo)}</span><span class="ramp" style="background:linear-gradient(90deg,#0f4a96,#338ced,#9dc8f7,#cce3fd)"></span><span>${fmt(L.hi)} ${u}</span>`;
    }
  }

  buildLayers() {
    const g = this.globe, s = g.settings;
    const hasIon = () => !!g.tokens.ion, hasGoogle = () => !!(g.tokens.ion || g.tokens.google);
    const select = (key, list, label) => {
      const sel = el('select', { onchange: async (e) => { sel.disabled = true; await g.set(key, e.target.value); sel.disabled = false; sel.value = g.settings[key]; this.updateLegend(); } },
        ...list.map((o) => el('option', { value: o.id, disabled: (o.ion && !hasIon()) || (o.google && !hasGoogle()) ? true : null }, o.label)));
      sel.value = s[key];
      return el('label', { class: 'field' }, el('span', {}, label), sel);
    };
    const toggle = (key, label) => {
      const cb = el('input', { type: 'checkbox', onchange: (e) => g.set(key, e.target.checked) });
      cb.checked = !!s[key];
      return el('label', { class: 'check' }, cb, el('span', {}, label));
    };
    const scaleVal = el('b', {}, `${s.modelScale}×`);
    const scale = el('input', { type: 'range', min: 1, max: 40, step: 1, value: s.modelScale, oninput: (e) => { scaleVal.textContent = `${e.target.value}×`; g.set('modelScale', +e.target.value); } });
    const trimVal = el('b', {}, `${s.altTrim >= 0 ? '+' : ''}${s.altTrim} ft`);
    let trimT;
    const trim = el('input', { type: 'range', min: -300, max: 300, step: 5, value: s.altTrim, oninput: (e) => {
      trimVal.textContent = `${+e.target.value >= 0 ? '+' : ''}${e.target.value} ft`;
      clearTimeout(trimT); trimT = setTimeout(() => g.set('altTrim', +e.target.value), 120);
    } });
    this.calibEl = el('p', { class: 'hint' }, this.calibText || 'Aligning altitude to the ground…');
    const ion = el('input', { type: 'password', placeholder: 'Cesium ion access token', value: g.tokens.ion, autocomplete: 'off', spellcheck: 'false' });
    const goog = el('input', { type: 'password', placeholder: 'Google Map Tiles API key (optional)', value: g.tokens.google, autocomplete: 'off', spellcheck: 'false' });
    const saveTok = el('button', { class: 'primary sm', onclick: () => {
      g.setTokens(ion.value, goog.value);
      this.showToast(ion.value.trim() || goog.value.trim() ? 'Saved in this browser. Premium layers are now selectable.' : 'Tokens cleared.', 'info');
      this.layers.innerHTML = ''; this.buildLayers(); this.layers.classList.add('open');
    } }, 'Save');
    this.layers.append(
      el('div', { class: 'lp-head' }, el('h4', {}, 'Map & replay options'), el('button', { class: 'ghost sm', onclick: () => this.layers.classList.remove('open') }, 'Close')),
      select('imagery', IMAGERY, 'Imagery'),
      select('terrain', TERRAIN, 'Terrain'),
      select('buildings', BUILDINGS, '3D buildings'),
      select('trail', TRAIL, 'Flight path'),
      el('div', { class: 'checks' }, toggle('curtain', 'Altitude curtain'), toggle('tail', 'Glowing recent track'), toggle('groundTrack', 'Ground track'), toggle('labels', 'Event labels')),
      el('label', { class: 'field' }, el('span', {}, 'Aircraft size ', scaleVal), scale),
      select('altSource', [{ id: 'fused', label: 'Blend: GPS level + baro detail (best)' }, { id: 'gps', label: 'GPS altitude' }, { id: 'baro', label: 'Baro (indicated) altitude' }], 'Altitude source'),
      el('label', { class: 'field' }, el('span', {}, 'Altitude trim ', trimVal), trim),
      this.calibEl,
      select('lighting', [{ id: 'sun', label: 'Sun at the real flight time' }, { id: 'studio', label: 'Studio (lit from camera)' }], 'Lighting'),
      el('details', { class: 'tokens', open: !g.tokens.ion && !g.tokens.google ? null : true },
        el('summary', {}, 'Unlock 3D buildings, Bing imagery & world terrain'),
        el('p', { class: 'hint' }, 'Free terrain and satellite imagery work without any key. For 3D buildings, make a free account at ',
          el('a', { href: 'https://ion.cesium.com/signup', target: '_blank', rel: 'noopener' }, 'ion.cesium.com'),
          ', copy your default access token from ', el('a', { href: 'https://ion.cesium.com/tokens', target: '_blank', rel: 'noopener' }, 'Access Tokens'),
          ' and paste it here. It is stored only in this browser (localStorage), never in the site code.'),
        ion, goog, el('div', { class: 'row' }, saveTok)),
    );
  }
}
