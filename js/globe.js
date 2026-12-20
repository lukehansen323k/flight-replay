// 3D replay on a CesiumJS globe: aircraft model with full attitude, coloured flight path,
// altitude curtain, camera modes, terrain/buildings/imagery layers and terrain alignment.
import { C, el, store, fmt, lowerBound, seqRGB, divRGB } from './util.js';

const CESIUM_VER = '1.148.1';
export const CESIUM_BASE = `https://cdn.jsdelivr.net/npm/cesium@${CESIUM_VER}/Build/Cesium/`;
const GEAR_H = 1.05; // model origin height above wheel contact (m)
const FT = 0.3048;
const D2R = Math.PI / 180;

export function loadCesium() {
  if (window.Cesium) return Promise.resolve(window.Cesium);
  if (loadCesium.p) return loadCesium.p;
  window.CESIUM_BASE_URL = CESIUM_BASE;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = CESIUM_BASE + 'Widgets/widgets.css';
  document.head.append(css);
  loadCesium.p = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = CESIUM_BASE + 'Cesium.js';
    s.onload = () => res(window.Cesium);
    s.onerror = () => { loadCesium.p = null; rej(new Error('Could not load CesiumJS from cdn.jsdelivr.net')); };
    document.head.append(s);
  });
  return loadCesium.p;
}

export const IMAGERY = [
  { id: 'esri', label: 'Satellite (Esri World Imagery)' },
  { id: 'sectional', label: 'FAA VFR sectional over satellite' },
  { id: 'topo', label: 'Topographic (Esri)' },
  { id: 'osm', label: 'Streets (OpenStreetMap)' },
  { id: 'dark', label: 'Dark map (CARTO)' },
  { id: 'bing', label: 'Bing aerial — needs Cesium ion token', ion: true },
  { id: 'bing_labels', label: 'Bing aerial + labels — needs ion token', ion: true },
];
export const TERRAIN = [
  { id: 'aws', label: 'Terrain (free elevation tiles)' },
  { id: 'ion', label: 'Cesium World Terrain — needs ion token', ion: true },
  { id: 'none', label: 'Flat (no terrain)' },
];
export const BUILDINGS = [
  { id: 'none', label: 'Off' },
  { id: 'osm', label: 'OSM 3D buildings — needs ion token', ion: true },
  { id: 'google', label: 'Google photorealistic 3D — ion token or Google key', google: true },
];
export const TRAIL = [
  { id: 'altitude', label: 'Path colour: altitude' },
  { id: 'speed', label: 'Path colour: groundspeed' },
  { id: 'vs', label: 'Path colour: climb / descent' },
  { id: 'cht', label: 'Path colour: hottest CHT' },
  { id: 'solid', label: 'Path colour: solid' },
];
export const CAMERAS = [
  { id: 'chase', label: 'Chase', title: 'Behind the aircraft, follows its heading. Drag to swing around, scroll to zoom.' },
  { id: 'orbit', label: 'Orbit', title: 'Follows the aircraft; orbit freely with the mouse (left-drag rotate, right-drag/scroll zoom).' },
  { id: 'cockpit', label: 'Cockpit', title: 'Pilot\'s-eye view with real pitch and bank. Drag to look around, double-click to re-center.' },
  { id: 'top', label: 'Top', title: 'Straight down, north up, follows the aircraft. Scroll to zoom.' },
  { id: 'free', label: 'Free', title: 'Camera stays put; navigate anywhere.' },
];

function terrariumProvider(Cesium) {
  const W = 65;
  const cache = new Map();
  const load = (z, x, y) => {
    const k = `${z}/${x}/${y}`;
    if (cache.has(k)) return cache.get(k);
    const p = fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${k}.png`, { mode: 'cors' })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); })
      .then((b) => createImageBitmap(b))
      .then((bmp) => {
        const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        const d = ctx.getImageData(0, 0, 256, 256).data;
        const h = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
        return h;
      });
    cache.set(k, p);
    if (cache.size > 600) cache.delete(cache.keys().next().value);
    p.catch(() => cache.delete(k));
    return p;
  };
  const sample = (z, x, y, level, tx, ty) => {
    const d = level - z, scale = 1 << d;
    const ox = tx - (x << d), oy = ty - (y << d);
    return load(z, x, y).then((h) => {
      const out = new Float32Array(W * W);
      for (let j = 0; j < W; j++) {
        const v = ((oy + j / (W - 1)) / scale) * 255;
        const y0 = Math.min(254, Math.floor(v)), fy = v - y0;
        for (let i = 0; i < W; i++) {
          const u = ((ox + i / (W - 1)) / scale) * 255;
          const x0 = Math.min(254, Math.floor(u)), fx = u - x0;
          const a = h[y0 * 256 + x0], b = h[y0 * 256 + x0 + 1], c = h[(y0 + 1) * 256 + x0], e = h[(y0 + 1) * 256 + x0 + 1];
          out[j * W + i] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
        }
      }
      return out;
    });
  };
  return new Cesium.CustomHeightmapTerrainProvider({
    width: W,
    height: W,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    credit: 'Terrain: Mapzen Terrain Tiles (AWS Open Data)',
    callback: (x, y, level) => {
      const try_ = (z) => {
        const d = level - z;
        return sample(z, x >> d, y >> d, level, x, y).catch(() => (z > 0 ? try_(Math.max(0, z - 3)) : new Float32Array(W * W)));
      };
      return try_(Math.min(level, 14));
    },
  });
}

export class Globe {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.settings = Object.assign({
      imagery: 'esri', terrain: 'aws', buildings: 'none', camera: 'chase', trail: 'altitude',
      curtain: true, groundTrack: false, labels: true, tail: true, modelScale: 1,
      altSource: 'fused', altTrim: 0, lighting: 'sun',
    }, store.get('globe', {}));
    this.tokens = { ion: store.get('ionToken', ''), google: store.get('googleKey', '') };
    this.chase = { az: 0, el: 12, range: 38 };
    this.top = { range: 2500 };
    this.look = { az: 0, el: 0 };
    this.calib = null;
    this.listeners = [];
  }

  on(fn) { this.listeners.push(fn); }
  notify(msg, kind = 'info') { this.listeners.forEach((f) => f(msg, kind)); }

  async init(container) {
    const Cesium = await loadCesium();
    this.Cesium = Cesium;
    Cesium.Ion.defaultAccessToken = this.tokens.ion || '';
    if (this.tokens.google) Cesium.GoogleMaps.defaultApiKey = this.tokens.google;
    if (this.settings.terrain === 'ion' && !this.tokens.ion) this.settings.terrain = 'aws';
    if (['bing', 'bing_labels'].includes(this.settings.imagery) && !this.tokens.ion) this.settings.imagery = 'esri';
    if (this.settings.buildings === 'osm' && !this.tokens.ion) this.settings.buildings = 'none';
    if (this.settings.buildings === 'google' && !this.tokens.ion && !this.tokens.google) this.settings.buildings = 'none';

    const v = new Cesium.Viewer(container, {
      baseLayer: false,
      baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
      animation: false, timeline: false, fullscreenButton: false, infoBox: false, selectionIndicator: false,
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      scene3DOnly: true,
      requestRenderMode: false,
      maximumRenderTimeChange: Infinity,
      msaaSamples: 4,
    });
    this.viewer = v;
    const scene = v.scene;
    scene.globe.depthTestAgainstTerrain = true;
    scene.globe.baseColor = Cesium.Color.fromCssColorString('#1c2530');
    scene.globe.maximumScreenSpaceError = 1.6;
    scene.postProcessStages.fxaa.enabled = true;
    scene.screenSpaceCameraController.minimumZoomDistance = 3;
    v.clock.shouldAnimate = false;
    v.cesiumWidget.creditContainer.classList.add('credits');
    this.studioLight = new Cesium.DirectionalLight({ direction: new Cesium.Cartesian3(1, 0, 0) });
    this.sunLight = scene.light;

    this.stage = 'loading';
    const modelP = Cesium.Model.fromGltfAsync({ url: 'assets/aircraft.glb', minimumPixelSize: 54, maximumScale: 2000, scale: this.settings.modelScale });
    this.tailLines = scene.primitives.add(new Cesium.PolylineCollection());
    this.tailLine = this.tailLines.add({
      positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.UNIT_X],
      width: 7,
      material: Cesium.Material.fromType('PolylineGlow', { color: Cesium.Color.WHITE.withAlpha(0.95), glowPower: 0.22, taperPower: 0.6 }),
      show: false,
    });
    this.prepareStatic();
    this.buildSamples();
    this.buildPath();
    this.setupInput();
    scene.preRender.addEventListener(() => this.frame());
    this.app.on('time', () => scene.requestRender());
    this.setCamera(this.settings.camera, true);
    await Promise.all([this.applyImagery(), this.applyTerrain(false), this.applyBuildings(false)]);
    this.model = await modelP;
    scene.primitives.add(this.model);
    this.stage = 'calibrate';
    await this.calibrate();
    this.stage = 'ready';
    this.setCamera(this.settings.camera, true);
    // render on demand from here on (time changes, camera moves and tile loads request frames)
    scene.requestRenderMode = true;
    scene.requestRender();
  }

  save() { store.set('globe', this.settings); }

  // ---------------------------------------------------------------- data
  prepareStatic() {
    const { app } = this; const A = app.A; const n = app.log.n;
    const latC = A.roles.lat, lonC = A.roles.lon;
    const lat = new Float64Array(n), lon = new Float64Array(n);
    let la = NaN, lo = NaN;
    for (let i = 0; i < n; i++) {
      const a = latC ? latC.data[i] : NaN, b = lonC ? lonC.data[i] : NaN;
      if (Number.isFinite(a) && Number.isFinite(b) && !(Math.abs(a) < 0.01 && Math.abs(b) < 0.01)) { la = a; lo = b; }
      lat[i] = la; lon[i] = lo;
    }
    const first = lat.findIndex(Number.isFinite);
    for (let i = 0; i < first; i++) { lat[i] = lat[first]; lon[i] = lon[first]; }
    this.lat = lat; this.lon = lon;
    this.hasPos = first >= 0;
    // ground-clamp weight: 1 on the ground, ramping to 0 over ~8 s after takeoff / before landing
    const w = new Float64Array(n);
    for (let i = 0; i < n; i++) w[i] = A.takeoff >= 0 && A.airborne[i] ? 0 : 1;
    const ramp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - 8); k <= Math.min(n - 1, i + 8); k++) { s += w[k]; c++; }
      ramp[i] = w[i] ? 1 : s / c;
    }
    this.groundW = ramp;
    // local attitude quaternions
    const C = this.Cesium;
    this.quat = new Array(n);
    for (let i = 0; i < n; i++) {
      const hpr = new C.HeadingPitchRoll((A.att.hdg[i] - 90) * D2R, A.att.pitch[i] * D2R, A.att.roll[i] * D2R);
      this.quat[i] = C.Quaternion.fromHeadingPitchRoll(hpr);
    }
  }

  altSeries() {
    const A = this.app.A.alts;
    return A[this.settings.altSource] || A.fused || A.gps || A.baro;
  }

  offsetAt(i) {
    const c = this.calib;
    let o = 0;
    if (c) {
      const t = this.app.log.t[i];
      const f = c.tB > c.tA ? Math.min(1, Math.max(0, (t - c.tA) / (c.tB - c.tA))) : 0;
      o = c.offA + (c.offB - c.offA) * f;
    }
    return o + this.settings.altTrim * FT;
  }

  buildSamples() {
    const C = this.Cesium; const n = this.app.log.n;
    const alt = this.altSeries();
    this.altM = new Float64Array(n);
    this.pos = new Array(n);
    for (let i = 0; i < n; i++) {
      const h = (alt && Number.isFinite(alt[i]) ? alt[i] * FT : 0) + this.offsetAt(i);
      this.altM[i] = h;
      this.pos[i] = C.Cartesian3.fromDegrees(this.lon[i], this.lat[i], h);
    }
  }

  async calibrate() {
    const C = this.Cesium; const A = this.app.A; const n = this.app.log.n; const t = this.app.log.t;
    const alt = this.altSeries();
    if (!this.hasPos || !alt) return;
    // align only where the aircraft is really on the ground: before a takeoff the log
    // contains, and after a landing it contains (a log may start or end in flight)
    const startedOnGround = A.takeoff > 6;
    const landed = A.landing >= 0 && A.landing < n - 6;
    const iA = startedOnGround ? Math.max(0, A.takeoff - 12) : -1;
    const iB = landed ? Math.min(n - 1, A.landing + 12) : -1;
    const idx = [iA, iB].filter((i) => i >= 0);
    if (!idx.length) { this.calib = null; this.buildSamples(); this.buildPath(); this.notify('Log has no ground segment, so altitude is shown as recorded (use Altitude trim if needed).', 'calib'); return; }
    const cartos = idx.map((i) => C.Cartographic.fromDegrees(this.lon[i], this.lat[i]));
    let hs = idx.map(() => NaN);
    const token = (this.calibToken = {});
    try {
      if (this.tileset && this.settings.buildings === 'google') {
        const r = await this.viewer.scene.sampleHeightMostDetailed(cartos, [this.model].filter(Boolean));
        hs = r.map((c) => (c && Number.isFinite(c.height) ? c.height : NaN));
      } else if (this.settings.terrain === 'none') hs = idx.map(() => 0);
      else if (this.settings.terrain === 'ion') hs = (await C.sampleTerrainMostDetailed(this.viewer.terrainProvider, cartos)).map((c) => c.height);
      else hs = (await C.sampleTerrain(this.viewer.terrainProvider, 13, cartos)).map((c) => c.height);
    } catch (e) { console.warn('terrain sample failed', e); }
    if (token !== this.calibToken) return;
    const raw = (i) => alt[i] * FT;
    const offs = idx.map((i, k) => (Number.isFinite(hs[k]) ? hs[k] + GEAR_H - raw(i) : NaN));
    let offA = iA >= 0 ? offs[0] : NaN;
    let offB = iB >= 0 ? offs[offs.length - 1] : NaN;
    if (!Number.isFinite(offA)) offA = Number.isFinite(offB) ? offB : 0;
    if (!Number.isFinite(offB)) offB = offA;
    this.calib = { iA: idx[0], iB: idx[idx.length - 1], tA: t[idx[0]], tB: t[idx[idx.length - 1]], offA, offB, ok: offs.some(Number.isFinite) };
    this.buildSamples();
    this.buildPath();
    const sg = (v) => `${v >= 0 ? '+' : ''}${fmt(v / FT)} ft`;
    this.notify(idx.length > 1 ? `Altitude aligned to the ground: ${sg(offA)} at departure, ${sg(offB)} at arrival.`
      : `Altitude aligned to the ground at ${iA >= 0 ? 'departure' : 'arrival'}: ${sg(offA)}.`, 'calib');
    this.viewer.scene.requestRender();
  }

  // ---------------------------------------------------------------- scene objects
  buildPath() {
    const C = this.Cesium; const v = this.viewer; const scene = v.scene; const A = this.app.A; const n = this.app.log.n;
    for (const p of [this.pathPrim, this.curtainPrim]) if (p) scene.primitives.remove(p);
    this.pathPrim = this.curtainPrim = null;
    if (this.groundEnt) v.entities.remove(this.groundEnt);
    if (this.labelEnts) this.labelEnts.forEach((e) => v.entities.remove(e));
    this.groundEnt = null; this.labelEnts = [];
    if (!this.hasPos) return;

    // decimate identical consecutive positions (parked) to keep geometry valid
    const keep = [];
    for (let i = 0; i < n; i++) {
      if (keep.length && C.Cartesian3.distanceSquared(this.pos[keep[keep.length - 1]], this.pos[i]) < 0.25) continue;
      keep.push(i);
    }
    if (keep.length < 2) return;
    const positions = keep.map((i) => this.pos[i]);
    const mode = this.settings.trail;
    const val = (() => {
      if (mode === 'altitude') return this.altSeries();
      if (mode === 'speed') return A.roles.gs ? A.roles.gs.data : null;
      if (mode === 'vs') return A.vsSmooth;
      if (mode === 'cht') { const d = A.derived.find((x) => x.key === 'cht_max'); return d ? d.data : null; }
      return null;
    })();
    let lo = Infinity, hi = -Infinity;
    if (val) for (const i of keep) { const x = val[i]; if (Number.isFinite(x)) { if (x < lo) lo = x; if (x > hi) hi = x; } }
    const colors = keep.map((i) => {
      let c;
      if (!val || !Number.isFinite(val[i])) c = [140, 205, 255];
      else if (mode === 'vs') c = divRGB(val[i] / 1500);
      else c = seqRGB((val[i] - lo) / (hi - lo || 1));
      if (mode === 'vs' && Math.abs(val[i]) < 150) c = [170, 170, 170];
      return new C.Color(c[0] / 255, c[1] / 255, c[2] / 255, 1);
    });
    this.pathLegend = val ? { mode, lo, hi } : null;
    this.pathPrim = scene.primitives.add(new C.Primitive({
      geometryInstances: new C.GeometryInstance({
        geometry: new C.PolylineGeometry({ positions, width: 3.0, colors, colorsPerVertex: true, arcType: C.ArcType.NONE }),
      }),
      appearance: new C.PolylineColorAppearance({ translucent: false }),
      asynchronous: false,
    }));
    if (this.settings.curtain) {
      const wk = keep.filter((_, k) => k % 2 === 0 || k === keep.length - 1);
      try {
        this.curtainPrim = scene.primitives.add(new C.Primitive({
          geometryInstances: new C.GeometryInstance({
            geometry: new C.WallGeometry({ positions: wk.map((i) => this.pos[i]), minimumHeights: wk.map((i) => this.groundGuess(i)) }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromCssColorString('#338ced').withAlpha(0.16)) },
          }),
          appearance: new C.PerInstanceColorAppearance({ translucent: true, flat: true }),
          asynchronous: false,
        }));
      } catch (e) { console.warn('curtain failed', e); }
    }
    if (this.settings.groundTrack) {
      const flat = [];
      keep.forEach((i) => flat.push(this.lon[i], this.lat[i]));
      this.groundEnt = v.entities.add({ polyline: { positions: C.Cartesian3.fromDegreesArray(flat), clampToGround: true, width: 2, material: C.Color.WHITE.withAlpha(0.55), classificationType: C.ClassificationType.BOTH } });
    }
    if (this.settings.labels) {
      const pick = A.events.filter((e) => e.kind === 'phase' && /takeoff|landing/i.test(e.label) || /^(max altitude|max ias|max g|min g|max bank|max cht)$/i.test(e.label));
      for (const e of pick) {
        const i = e.i;
        this.labelEnts.push(v.entities.add({
          position: this.pos[i],
          point: { pixelSize: 7, color: C.Color.WHITE, outlineColor: C.Color.fromCssColorString('#191919'), outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY },
          label: {
            text: e.detail ? `${e.label} · ${e.detail}` : e.label, font: '600 13px system-ui, sans-serif', fillColor: C.Color.WHITE,
            showBackground: true, backgroundColor: C.Color.fromCssColorString('#191919').withAlpha(0.78), backgroundPadding: new C.Cartesian2(7, 4),
            pixelOffset: new C.Cartesian2(0, -16), verticalOrigin: C.VerticalOrigin.BOTTOM, disableDepthTestDistance: Number.POSITIVE_INFINITY,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, 60000), scaleByDistance: new C.NearFarScalar(2000, 1, 40000, 0.75),
          },
        }));
      }
    }
    scene.requestRender();
  }

  groundGuess(i) {
    // floor for the curtain: departure/arrival ground level interpolated, else 0
    const c = this.calib; const alt = this.altSeries();
    if (!c || !alt) return 0;
    const gA = alt[c.iA] * FT + c.offA - GEAR_H, gB = alt[c.iB] * FT + c.offB - GEAR_H;
    const t = this.app.log.t[i];
    const f = c.tB > c.tA ? Math.min(1, Math.max(0, (t - c.tA) / (c.tB - c.tA))) : 0;
    return Math.min(this.altM[i] - 2, gA + (gB - gA) * f - 150);
  }

  async applyImagery() {
    const C = this.Cesium; const L = this.viewer.imageryLayers;
    L.removeAll();
    const esri = () => new C.UrlTemplateImageryProvider({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maximumLevel: 19,
      credit: 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    });
    const add = (p, opts = {}) => { const layer = new C.ImageryLayer(p, opts); L.add(layer); p.errorEvent && p.errorEvent.addEventListener(() => this.imageryError()); return layer; };
    try {
      switch (this.settings.imagery) {
        case 'sectional':
          add(esri());
          add(new C.UrlTemplateImageryProvider({
            url: 'https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services/VFR_Sectional/MapServer/tile/{z}/{y}/{x}',
            maximumLevel: 12, credit: 'VFR Sectional: FAA Aeronautical Information Services — not for navigation',
          }), { alpha: 0.92 });
          break;
        case 'topo':
          add(new C.UrlTemplateImageryProvider({ url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', maximumLevel: 19, credit: 'Map © Esri and contributors' }));
          break;
        case 'osm':
          add(new C.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/', credit: '© OpenStreetMap contributors' }));
          break;
        case 'dark':
          add(new C.UrlTemplateImageryProvider({ url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png', subdomains: 'abcd', maximumLevel: 19, credit: '© OpenStreetMap contributors © CARTO' }));
          break;
        case 'bing':
        case 'bing_labels':
          L.add(C.ImageryLayer.fromProviderAsync(C.IonImageryProvider.fromAssetId(this.settings.imagery === 'bing' ? 2 : 3)));
          break;
        default:
          add(esri());
      }
    } catch (e) { this.notify('Imagery failed: ' + e.message, 'error'); }
    this.viewer.scene.requestRender();
  }

  imageryError() {
    if (this._imgErr) return;
    this._imgErr = true;
    this.notify('Some map tiles failed to load — try another imagery layer.', 'error');
    setTimeout(() => { this._imgErr = false; }, 15000);
  }

  async applyTerrain(recal = true) {
    const C = this.Cesium; const v = this.viewer;
    try {
      if (this.settings.terrain === 'aws') v.terrainProvider = terrariumProvider(C);
      else if (this.settings.terrain === 'ion') v.terrainProvider = await C.CesiumTerrainProvider.fromIonAssetId(1, { requestVertexNormals: true });
      else v.terrainProvider = new C.EllipsoidTerrainProvider();
    } catch (e) {
      this.notify('Terrain failed to load (' + e.message + '). Using flat globe.', 'error');
      v.terrainProvider = new C.EllipsoidTerrainProvider();
    }
    if (recal) await this.calibrate();
    v.scene.requestRender();
  }

  async applyBuildings(recal = true) {
    const C = this.Cesium; const v = this.viewer;
    if (this.tileset) { v.scene.primitives.remove(this.tileset); this.tileset = null; }
    v.scene.globe.show = true;
    try {
      if (this.settings.buildings === 'osm') {
        this.tileset = await C.createOsmBuildingsAsync();
        v.scene.primitives.add(this.tileset);
      } else if (this.settings.buildings === 'google') {
        const api = { onlyUsingWithGoogleGeocoder: true };
        if (this.tokens.google) api.key = this.tokens.google;
        this.tileset = await C.createGooglePhotorealistic3DTileset(api);
        v.scene.primitives.add(this.tileset);
        v.scene.globe.show = false;
      }
    } catch (e) {
      this.notify('3D buildings failed to load: ' + (e.message || e), 'error');
      this.settings.buildings = 'none';
      v.scene.globe.show = true;
    }
    if (recal) await this.calibrate();
    v.scene.requestRender();
  }

  setTokens(ion, google) {
    this.tokens = { ion: ion.trim(), google: google.trim() };
    store.set('ionToken', this.tokens.ion);
    store.set('googleKey', this.tokens.google);
    this.Cesium.Ion.defaultAccessToken = this.tokens.ion;
    this.Cesium.GoogleMaps.defaultApiKey = this.tokens.google || undefined;
  }

  async set(key, value) {
    this.settings[key] = value;
    this.save();
    const s = this.viewer.scene;
    switch (key) {
      case 'imagery': await this.applyImagery(); break;
      case 'terrain': await this.applyTerrain(); break;
      case 'buildings': await this.applyBuildings(); break;
      case 'trail': case 'curtain': case 'groundTrack': case 'labels': this.buildPath(); break;
      case 'altSource': await this.calibrate(); break;
      case 'altTrim': this.buildSamples(); this.buildPath(); break;
      case 'modelScale': if (this.model) this.model.scale = value; break;
      case 'lighting': s.light = value === 'studio' ? this.studioLight : this.sunLight; break;
      case 'tail': this.tailLine.show = !!value; break;
      default: break;
    }
    s.requestRender();
  }

  // ---------------------------------------------------------------- per-frame
  stateAt(tc) {
    const C = this.Cesium; const t = this.app.log.t; const n = this.app.log.n; const A = this.app.A;
    const i = lowerBound(t, tc);
    const j = Math.min(n - 1, i + 1);
    const f = j > i ? Math.min(1, Math.max(0, (tc - t[i]) / (t[j] - t[i]))) : 0;
    const P = this.pos;
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[j], p3 = P[Math.min(n - 1, j + 1)];
    const out = this._pos || (this._pos = new C.Cartesian3());
    // Catmull-Rom
    const f2 = f * f, f3 = f2 * f;
    for (const k of ['x', 'y', 'z']) {
      out[k] = 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * f + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * f3);
    }
    // ground clamp while taxiing
    const gw = this.groundW[i] * (1 - f) + this.groundW[j] * f;
    if (gw > 0.001) {
      const carto = C.Cartographic.fromCartesian(out, undefined, this._carto || (this._carto = new C.Cartographic()));
      let gh;
      if (this.settings.buildings === 'google' && this.tileset) {
        const now = performance.now();
        if (!this._ghT || now - this._ghT > 250) { this._ghT = now; this._gh = this.viewer.scene.sampleHeight(carto, [this.model, this.pathPrim, this.curtainPrim].filter(Boolean)); }
        gh = this._gh;
      } else if (this.settings.terrain === 'none') gh = 0;
      else gh = this.viewer.scene.globe.getHeight(carto);
      if (Number.isFinite(gh)) {
        carto.height = carto.height * (1 - gw) + (gh + GEAR_H) * gw;
        C.Cartographic.toCartesian(carto, undefined, out);
      }
    }
    const q = C.Quaternion.slerp(this.quat[i], this.quat[j], f, this._q || (this._q = new C.Quaternion()));
    const lerpAng = (a, b) => a + ((((b - a) % 360) + 540) % 360 - 180) * f;
    const hdg = lerpAng(A.att.hdg[i], A.att.hdg[j]);
    const pitch = A.att.pitch[i] * (1 - f) + A.att.pitch[j] * f;
    const roll = lerpAng(A.att.roll[i], A.att.roll[j]);
    return { pos: out, q, hdg, pitch, roll, i };
  }

  frame() {
    const C = this.Cesium; const v = this.viewer; const cam = v.camera; const app = this.app;
    if (!this.pos || !this.hasPos) return;
    const s = this.stateAt(app.cur);
    this.state = s;
    // sun position follows the flight's real time
    C.JulianDate.fromDate(new Date((app.log.t0 - app.log.utcOffset + app.cur) * 1000), v.clock.currentTime);
    const enu = C.Transforms.eastNorthUpToFixedFrame(s.pos, undefined, this._enu || (this._enu = new C.Matrix4()));
    const rot = C.Matrix3.fromQuaternion(s.q, this._rot || (this._rot = new C.Matrix3()));
    if (this.model) {
      C.Matrix4.multiplyByMatrix3(enu, rot, this.model.modelMatrix);
      this.model.show = this.settings.camera !== 'cockpit';
    }

    // comet tail: last ~25 s
    this.tailLine.show = false;
    if (this.settings.tail && this.groundW[s.i] < 0.5) {
      const t = app.log.t; const i = s.i;
      const pts = [];
      for (let k = Math.max(0, i - 25); k <= i; k++) if (t[k] <= app.cur) pts.push(this.pos[k]);
      pts.push(C.Cartesian3.clone(s.pos));
      if (pts.length >= 2) { this.tailLine.positions = pts; this.tailLine.show = true; }
    }

    const mode = this.settings.camera;
    if (mode === 'chase') {
      const hpr = new C.HeadingPitchRange((s.hdg + this.chase.az) * D2R, -this.chase.el * D2R, this.chase.range * Math.max(1, this.settings.modelScale * 0.6));
      cam.lookAt(s.pos, hpr);
    } else if (mode === 'orbit') {
      let off;
      if (this.orbitActive && C.Matrix4.equals(cam.transform, this._lastEnu)) off = C.Cartesian3.clone(cam.position);
      else {
        const h = s.hdg * D2R;
        off = new C.Cartesian3(-Math.sin(h) * 220 + Math.cos(h) * 120, -Math.cos(h) * 220 - Math.sin(h) * 120, 90);
      }
      cam.lookAtTransform(enu, off);
      this._lastEnu = C.Matrix4.clone(enu, this._lastEnu);
      this.orbitActive = true;
    } else if (mode === 'top') {
      cam.lookAt(s.pos, new C.HeadingPitchRange(0, -Math.PI / 2 + 0.0001, this.top.range));
    } else if (mode === 'cockpit') {
      cam.lookAtTransform(C.Matrix4.IDENTITY);
      const m = C.Matrix4.multiplyByMatrix3(enu, rot, this._m || (this._m = new C.Matrix4()));
      // eye: slightly forward of the CG, left seat, at canopy height (Cesium body axes: x fwd, y left, z up)
      const eye = C.Matrix4.multiplyByPoint(m, new C.Cartesian3(0.35, 0.27, 0.68), this._eye || (this._eye = new C.Cartesian3()));
      const q2 = this.cockpitOrientation(s);
      cam.setView({ destination: eye, orientation: q2 });
    }
    if (mode !== 'orbit') this.orbitActive = false;
    if (this.settings.lighting === 'studio') {
      C.Cartesian3.clone(cam.directionWC, this.studioLight.direction);
    }
  }

  cockpitOrientation(s) {
    // Look direction = aircraft body attitude plus a free-look offset (az/el, degrees)
    const C = this.Cesium;
    const hdg = (s.hdg + this.look.az) * D2R;
    if (!this.look.az && !this.look.el) return { heading: s.hdg * D2R, pitch: s.pitch * D2R, roll: s.roll * D2R };
    return { heading: hdg, pitch: (s.pitch + this.look.el) * D2R, roll: s.roll * D2R * Math.cos(this.look.az * D2R) };
  }

  setCamera(mode, initial = false) {
    const C = this.Cesium; const v = this.viewer;
    this.settings.camera = mode;
    this.save();
    const ctrl = v.scene.screenSpaceCameraController;
    const custom = mode === 'chase' || mode === 'top' || mode === 'cockpit';
    ctrl.enableInputs = !custom;
    v.camera.lookAtTransform(C.Matrix4.IDENTITY);
    this.orbitActive = false;
    if (mode === 'free' && this.state) {
      const s = this.state;
      v.camera.lookAt(s.pos, new C.HeadingPitchRange(s.hdg * D2R + 0.6, -0.45, 900));
      v.camera.lookAtTransform(C.Matrix4.IDENTITY);
    }
    this.look = { az: 0, el: 0 };
    v.scene.requestRender();
  }

  setupInput() {
    const C = this.Cesium; const v = this.viewer;
    const h = new C.ScreenSpaceEventHandler(v.canvas);
    let drag = null;
    h.setInputAction((e) => { drag = { x: e.position.x, y: e.position.y }; }, C.ScreenSpaceEventType.LEFT_DOWN);
    h.setInputAction(() => { drag = null; }, C.ScreenSpaceEventType.LEFT_UP);
    h.setInputAction((e) => {
      if (!drag) return;
      const dx = e.endPosition.x - drag.x, dy = e.endPosition.y - drag.y;
      drag = { x: e.endPosition.x, y: e.endPosition.y };
      const m = this.settings.camera;
      if (m === 'chase') {
        this.chase.az = (this.chase.az + dx * 0.35) % 360; // drag right → view swings right (same as Orbit)
        this.chase.el = Math.max(-15, Math.min(88, this.chase.el + dy * 0.3));
      } else if (m === 'cockpit') {
        this.look.az = Math.max(-170, Math.min(170, this.look.az + dx * 0.25)); // drag right → look right
        this.look.el = Math.max(-60, Math.min(60, this.look.el + dy * 0.2));
      }
      v.scene.requestRender();
    }, C.ScreenSpaceEventType.MOUSE_MOVE);
    h.setInputAction((delta) => {
      const m = this.settings.camera;
      const k = delta > 0 ? 0.88 : 1.14;
      if (m === 'chase') this.chase.range = Math.max(9, Math.min(30000, this.chase.range * k));
      else if (m === 'top') this.top.range = Math.max(60, Math.min(200000, this.top.range * k));
      v.scene.requestRender();
    }, C.ScreenSpaceEventType.WHEEL);
    h.setInputAction(() => {
      if (this.settings.camera === 'cockpit') this.look = { az: 0, el: 0 };
      if (this.settings.camera === 'chase') this.chase = { az: 0, el: 12, range: 38 };
      v.scene.requestRender();
    }, C.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
  }

  flyToFlight() {
    const C = this.Cesium;
    if (!this.hasPos) return;
    const rect = C.Rectangle.fromCartographicArray(this.pos.map((p) => C.Cartographic.fromCartesian(p)));
    this.setCamera('free');
    this.viewer.camera.flyTo({ destination: rect, orientation: { heading: 0, pitch: -Math.PI / 3, roll: 0 }, duration: 1.2 });
  }
}
