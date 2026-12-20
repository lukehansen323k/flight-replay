# Flight Replay

A browser app for exploring engine-monitor / EFIS flight-data logs. Open a log and get:

- **Synced charts of every recorded channel.** Drag across any chart to zoom them all, double-click to reset, click to move the playhead. Channels with different units are never forced onto one axis.
- **Engine:** every CHT and EGT overlaid (4- or 6-cylinder engines, or any count the log has), CHT/EGT spread, hottest cylinder, and a per-cylinder summary (max, average in climbs, average level).
- **Climb & performance:** auto-detected climbs, level segments and descents with averages (IAS/TAS/GS, RPM, MAP, fuel flow, power, CHT, OAT). Climbs are overlaid from their start so you can compare them, plus X–Y plots (climb rate vs IAS, GS vs TAS, CHT vs IAS, fuel flow vs power).
- **Custom charts:** pick any channels for a time chart (one panel per unit) or plot any channel against another, coloured by a third. Saved in your browser.
- **Time control:** play at 0.25×–64×, step by 1 s or 10 s, scrub on the altitude-profile slider, type a timestamp (local, UTC with `Z`, or `+mm:ss` from log start), or jump to events such as takeoff, max G or max CHT.
- **3D replay:** the flight on a CesiumJS globe with terrain and satellite (or FAA sectional) imagery. The aircraft model shows real heading, pitch and bank, and the path is coloured by altitude, speed, climb rate or CHT. Camera modes: chase, orbit, cockpit, top-down and free. A fullscreen mode keeps every playback control.
- **Autopilot** (when logged): actual roll, pitch, vertical speed, altitude and heading against the AP / flight-director commands and selected values, plus servo torques. Engage/disengage events (with the reason) are listed.
- **Sensor cross-check** (when logged): displayed attitude, air data and heading against the individual AHRS / ADC units and their deviation monitors.
- **Modes & alerts:** CAS alerts, GPS fix, radio TX/RX, nav source and other text channels on a timeline.
- **Readout & raw data:** every value at the playhead, and the raw rows around it.

Your log is read and processed locally in the browser. It is never uploaded anywhere.

## Use it

Open the GitHub Pages site and drop a `.csv` log onto the page.

### Supported formats

| Format | How to recognise it | Where it comes from |
|---|---|---|
| **G3X / G1000 data log** | `#airframe_info,…` first line, then `Label (unit)` and short-name header rows | SD card, `data_log/` folder |
| **Garmin flight log export** | `#hobbsOut=…` line, a `#unit,unit,…` row, then camelCase headers (`engine1CylinderHead1Temperature`, `gpsWgs84Altitude`, …) | flyGarmin / Garmin Pilot flight-log download |
| **Plain CSV** | one header row | anything else with a time column (and lat/lon for the 3D view) |

For the Garmin flight log export:

- Column names are mapped to the same channel names as G3X logs, so charts and saved custom charts carry over.
- The millisecond `systemTime` column drives the time base.
- `onGroundState` gives exact liftoff and touchdown.
- `trueHeading` is used directly.
- The signed wind direction is converted to 0–360°.
- `gpsWgs84Altitude` is height above the WGS84 ellipsoid, not sea level. The altitude blend shifts it to sea level using the GPS−baro offset measured on the ground (about −110 to −150 ft in Indiana).

Keyboard: `Space` play/pause · `←`/`→` ±1 s (`Shift` ±10 s) · `[`/`]` speed · `F` 3D fullscreen · `H` HUD · `R` readout.

### 3D layers

Terrain (Mapzen/Tilezen elevation tiles on AWS Open Data) and imagery (Esri World Imagery, FAA VFR sectional, OpenStreetMap, CARTO) work with no key.
For **3D buildings**, **Bing imagery**, **Cesium World Terrain** or **Google Photorealistic 3D Tiles**, create a free [Cesium ion](https://ion.cesium.com/signup) account, copy your default token from *Access Tokens*, and paste it under **Layers → Unlock…** in the 3D panel. Tokens are kept in your browser's localStorage only.

Altitude is aligned to the ground automatically. The app samples the terrain at the takeoff and landing positions and corrects the log's altitude (GPS/baro, including the geoid offset) so the wheels touch down on the runway. **Altitude trim** in the Layers panel lets you nudge it further.

## How the data is handled

- **Time base:** the panel clock column jitters (duplicate or skipped seconds). Timestamps are rebuilt from GPS time-of-week where it agrees with the clock, then re-anchored to the clock.
- **Altitude blend:** baro altitude gives the shape (it doesn't drop out in aerobatics the way GPS altitude can) and is aligned to GPS altitude for level with a rolling median.
- **True heading:** taken from the log when it has one. Otherwise it's magnetic heading corrected by magnetic variation, and the sign depends on the format: the G3X data log records West variation as positive, while the Garmin flight log records it as negative.
- **Derived channels** (shown in blue in the readout): smoothed climb rate, GPS vertical speed, true heading, CHT/EGT spread, hottest cylinder, fuel total, fuel used (integrated fuel flow), wind component (GS − TAS), distance travelled.

## Project layout

```
index.html          app shell
css/app.css         styles (dark, desktop-first)
js/parser.js        CSV → columns, units, metadata, clean time base
js/formats.js       column dictionaries for non-G3X formats (Garmin flight-log export)
js/analysis.js      roles, derived channels, phases, events, segments, chart catalog
js/charts.js        synced uPlot time charts + segment comparison charts
js/transport.js     playback bar (profile scrubber, timestamp entry, events)
js/globe.js         CesiumJS replay: model, path, curtain, cameras, layers, terrain alignment
js/replay.js        3D panel UI, layers menu, fullscreen
js/hud.js           attitude indicator, flight & engine overlays
js/scatter.js       X–Y plots      js/lanes.js  text-channel timeline
js/custom.js        custom chart builder
assets/aircraft.glb low-poly low-wing aircraft (generated by tools/make_model.py)
vendor/             uPlot (MIT)
```

No build step: it's static files. CesiumJS is loaded from jsDelivr the first time the 3D panel is shown. To run locally: `python3 -m http.server` in this folder, then open http://localhost:8000.

Not for navigation or maintenance decisions — it's an analysis aid.
