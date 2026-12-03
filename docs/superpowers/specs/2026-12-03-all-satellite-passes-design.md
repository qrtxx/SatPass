# All-satellite passes in the browser, and a shared satellite filter

Approved 2026-12-03.

## Intent

Predict passes for every satellite in the catalog, not only the watchlist or up to 20 ticked ones. Also choose which satellites take part, on the globe and in those passes, especially to hide Starlink.

## Measured (17,054 satellites, Almaty, next 24 h, satellite.js, one Node thread)

- Scanning every minute takes 12.8 s; only the dark minutes (Sun below −6°, 827 of 1,441), 7.1 s.
- About 15,000 visible passes a day, two-thirds of them Starlink. Over 75,000 passes counting invisible ones.
- Render's free server (0.1 CPU) and Vercel's 120 s proxy limit rule out the server.

## Approaches

1. **The browser, in Web Workers (chosen).** The globe already loads every satellite (`GET /satellites/elements`) and runs satellite.js in a worker. A PC is far faster than Render's free server, and no proxy limit applies. Cost: the pass math exists in Python and JavaScript.
2. **Server with batch SGP4 (`SatrecArray`).** Keeps one implementation, but 0.1 CPU and the 120 s limit make it minutes long or a background job.
3. **Precomputed passes table (background job).** Per location, stale as soon as elements change; heavy for a free database.

## Design

**Passes page:** a third source, **Watchlist · Selected · All satellites**.
- "All" shows visible passes only, with the same Start, Hours (1–72) and Min. peak height fields.
- It is computed in the browser over the filtered satellites, split across `navigator.hardwareConcurrency` workers (at most 8), with a progress line.
- Only minutes where the observer's sky is dark are scanned.
- The rules match the server (`backend/app/services/orbit.py`):
  - 60 s scan;
  - rise and set refined to 1 s;
  - peak at the highest 10 s sample;
  - visible = at one 10 s sample, elevation ≥ min, satellite sunlit (cylindrical shadow), Sun < −6°.
- The result is sorted by rise time, 50 per page, with a name filter, in the same table as the server's passes.
- Checked against the API's prediction for the ISS.

**Shared satellite filter** (app state, saved in localStorage):
- Constellations by name prefix, each a checkbox with its count: Starlink (`STARLINK`), OneWeb (`ONEWEB`), Kuiper (`KUIPER`), Qianfan (`QIANFAN`), Guowang (`HULIANWANG`).
- Orbit by mean motion: Low (> 11.25 rev/day), Geostationary (0.9–1.1), Medium (the rest).
- Default: everything shown.
- Shown in the globe's Layers panel under "All satellites" and in the Passes "All satellites" mode, as one shared setting.
- It filters before propagation, so hiding Starlink also makes the prediction about 3× faster.
- Watchlist and Selected are not filtered.

## Non-goals

- Brightness (magnitudes are not in OMM data).
- Server-side all-satellite passes.
- Filtering the Satellites page list.
