# All-satellite passes and a shared satellite filter: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an "All satellites" source on the Passes page that finds visible passes of every catalog satellite in the browser, plus one satellite filter (constellations, orbit) shared with the globe's "All satellites" layer.

**Architecture:**
- Pure functions in `src/satelliteFilter.js` (which satellites) and `src/passScan.js` (pass math, ported from `backend/app/services/orbit.py`).
- A worker `src/allPasses.worker.js` runs `passScan` on a slice of the rows. `src/Passes.jsx` splits the filtered rows across up to 8 workers.
- The filter lives in app state (`src/state.jsx`), saved in localStorage, and is edited by one component `src/SatelliteFilter.jsx` used on both pages.

**Tech Stack:** React 19, satellite.js 7 (already a dependency), Web Workers (`type: 'module'`, as `allSatellites.worker.js`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-03-all-satellite-passes-design.md`

## Global Constraints

- The pass rules match the server's:
  - 60 s scan;
  - rise and set bisected to 1 s;
  - peak = the highest 10 s sample;
  - visible = at one 10 s sample, elevation ≥ min, sunlit (cylindrical shadow, Earth radius 6371 km), and Sun elevation < −6°.
- Only minutes whose Sun elevation is < −6° are scanned in "All" mode. A pass that is partly in daylight is still found if any dark minute sees it up.
- Workers: `Math.min(navigator.hardwareConcurrency || 4, 8)`.
- Constellation prefixes:
  - `STARLINK` → Starlink
  - `ONEWEB` → OneWeb
  - `KUIPER` → Kuiper
  - `QIANFAN` → Qianfan
  - `HULIANWANG` → Guowang
- Default filter: everything shown. localStorage key `satpass.satFilter`.
- Watchlist and Selected are never filtered.
- No new dependencies.

## Review Focus

1. **An empty filter** (everything unticked): "All" says that no satellites match and starts no workers, and the globe shows 0.
2. **A window with no dark minutes** (e.g. a 2 h daytime window): the result is "0 visible passes", explained, with no error.
3. **A satellite satellite.js can't read, or one that decays mid-window:** it is skipped, never stops the scan; counted like `rowsToSatrecs` does.
4. **Leaving the Passes page or pressing Predict again mid-scan:** the old workers are terminated, and old results never overwrite new ones.
5. **A corrupt saved filter in localStorage:** fall back to the default.

---

### Task 1: The satellite filter (pure)

**Files:** Create `src/satelliteFilter.js`, `src/satelliteFilter.test.js`

**Interfaces (produces):**
- `CONSTELLATIONS: { key, label, prefix }[]`, in the order above, with keys `starlink`, `oneweb`, `kuiper`, `qianfan`, `guowang`.
- `ORBITS: { key, label }[]`: `low` "Low", `medium` "Medium", `geo` "Geostationary".
- `DEFAULT_FILTER = { hidden: [] }`: the keys of hidden constellations and orbits.
- `orbitKey(sat) -> 'low' | 'medium' | 'geo'`: from `orbitClass` in `src/orbit.js`; LEO → low, GEO → geo, MEO and HEO → medium.
- `constellationKey(name) -> key | null`: the name starts with the prefix.
- `matches(filter, sat) -> boolean`: `sat` has `OBJECT_NAME`, `MEAN_MOTION`, `ECCENTRICITY`.
- `filterRows(filter, fields, rows) -> rows`, and `countRows(fields, rows) -> { [key]: number }` for every constellation and orbit key.
- `readFilter(text) -> filter`: parses the saved JSON, or returns `DEFAULT_FILTER` for missing or bad input or unknown keys.

- [ ] Write tests:
  - `constellationKey('STARLINK-1007') === 'starlink'`, `constellationKey('HULIANWANG DIGUI-01') === 'guowang'`, `constellationKey('ISS (ZARYA)') === null`;
  - hiding `starlink` drops a Starlink row and keeps the ISS; hiding `geo` drops `MEAN_MOTION 1.0027, ECC 0.0002`;
  - `countRows` counts them;
  - `readFilter('{bad')` and `readFilter('{"hidden":["nope"]}')` return the default, with the unknown key dropped.
- [ ] Run `npm test`: it FAILS, because the module is missing.
- [ ] Implement the module, run `npm test` (PASS), and commit.

### Task 2: Pass math in JavaScript

**Files:** Create `src/passScan.js`, `src/passScan.test.js`

**Interfaces (produces):**
- `makeObserver(latDeg, lonDeg, heightKm) -> observer`: WGS84, like `observer_look`.
- `lookAngles(observer, ecf) -> { az, el }` in degrees.
- `sunEcf(date) -> {x, y, z}` in km: the same Almanac formulas and the same GMST as `sun_ecef`.
- `isSunlit(p, sun) -> boolean`.
- `findPasses(satrec, observer, startMs, endMs, minEl, { darkOnly }) -> pass[]`, where `pass = { rise, peak, set, peakEl, riseAz, peakAz, setAz, visible }` with times in ms.
  - `darkOnly`: skip a 60 s step whose Sun elevation is ≥ −6°.
  - In darkOnly mode only visible passes are returned.
- Uses satellite.js `propagate`, `gstime`, `eciToEcf`.

- [ ] Write the tests. Expected values come from the backend, computed with `.venv/Scripts/python` on the sample ISS (`src/data/sample-gp.json`, 25544), Almaty (43.2389, 76.8897, 0.8 km), start `2026-11-05T00:00:00Z`, 24 h, min 10.
  - `findPasses(..., { darkOnly: false })` gives the same number of passes, with rise, set and peak each within 2 s and peakEl within 0.2°.
  - `visible` flags are equal.
  - `sunEcf` is within 0.1° of `sun_ecef` in direction.
  - `darkOnly: true` returns only the visible ones.
- [ ] `npm test` FAILS. Implement, `npm test` PASSES, commit.

### Task 3: Shared filter state and the filter component

**Files:**
- Modify: `src/state.jsx` (adds `satFilter`, `setSatFilter`, saved to `satpass.satFilter` through `readFilter`)
- Create: `src/SatelliteFilter.jsx`
- Modify: `src/index.css` (only if the layout needs it)

**Interfaces:**
- `<SatelliteFilter counts={countRows result | null} />`: reads and writes `useAppState().satFilter`.
  - It shows a checkbox per constellation and per orbit, labeled with its count, e.g. "Starlink (11,179)". Ticked means shown.
  - Below them: "Showing N satellites", where N is the count of rows that pass.
  - Use `<fieldset>` and `<legend>` for "Constellations" and "Orbit".

- [ ] Implement; `npm run lint` is clean. Verified in the browser in Task 5. Commit.

### Task 4: Globe uses the filter

**Files:** Modify `src/Globe.jsx` (`useAllSatellites`, the Layers panel)

- [ ] `useAllSatellites(filter)`:
  - post `filterRows(filter, fields, rows)` to the worker instead of every row;
  - re-post `load` when the filter changes, without re-downloading;
  - the status counts the filtered rows.
- [ ] Under the "All satellites" checkbox, when on, render `<SatelliteFilter counts={countRows(elements)}>`.
- [ ] Lint, then check in the browser: unticking Starlink drops about 11k dots, and the setting survives a reload. Commit.

### Task 5: "All satellites" on the Passes page

**Files:**
- Create: `src/allPasses.worker.js`
- Modify: `src/Passes.jsx`
- Modify: `src/pages/MainPages.jsx` (the description text)

**Interfaces:**
- Worker in: `{ fields, rows, observer: {lat, lon, heightKm}, startMs, endMs, minEl }`.
- Worker out: `{ type: 'progress', done }` every 200 satellites, then `{ type: 'done', passes, failed }`. Each pass also carries `norad_id` and `name`.

- [ ] The segmented control gets "All satellites" (`source === 'all'`).
  - In that mode it shows `<SatelliteFilter>` and a line saying only naked-eye visible passes are listed.
  - It hides the "Visible only" checkbox.
- [ ] Predict:
  - fetch `/satellites/elements` once per Passes mount;
  - `filterRows`; split into N slices; start N workers;
  - a progress line, "Checking satellites… 40%";
  - collect, sort by rise, and terminate all workers.
  - Predicting again or unmounting terminates the running ones, and stale results are ignored through a run id.
- [ ] Results:
  - a name filter input;
  - 50 per page with Previous and Next;
  - the same table columns as now, reusing `formatPassTime`, the compass from the azimuth (port `azimuth_to_compass` into `passScan.js` as `compass(deg)` with a test), and `formatDuration`.
  - The summary: "N visible passes of M satellites between … and …".
- [ ] Browser check:
  - All at 24 h from Almaty finishes; note the time.
  - The ISS row matches the API's Selected prediction for the ISS.
  - Hiding Starlink is faster.
  - An empty filter gives a message.
- [ ] Lint, `npm test`, `npm run build`, commit.
