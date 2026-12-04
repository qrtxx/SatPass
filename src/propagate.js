// Orbit math in the browser, for the globe: the same SGP4 model as the API, through satellite.js.
// Kept apart from orbit.js so satellite.js is only downloaded with the globe.
import { degreesLat, degreesLong, eciToGeodetic, gstime, jday, json2satrec, propagate, sunPos } from 'satellite.js'

const DEG = 180 / Math.PI
const EARTH_KM = 6371 // the globe's sphere
const wrap = (lng) => ((((lng + 180) % 360) + 360) % 360) - 180 // into -180…180

// A satellite as the API returns it (OMM fields) → satellite.js's SGP4 record.
export const toSatrec = (sat) => json2satrec(sat)

function geodetic(satrec, date, gmst) {
  const pv = propagate(satrec, date)
  const p = pv?.position
  if (!p || !Number.isFinite(p.x)) return null // decayed, or elements too old for SGP4
  const g = eciToGeodetic(p, gmst)
  return { lat: degreesLat(g.latitude), lng: degreesLong(g.longitude), altKm: g.height }
}

// Where the satellite is at `date`: { lat, lng, altKm }, or null when SGP4 fails.
export const positionAt = (satrec, date) => geodetic(satrec, date, gstime(date))

// One orbit as a closed ring, starting at the satellite. Every point uses the Earth's rotation at `date`, which draws
// the orbit itself; using each point's own time would draw the ground track, a spiral that doesn't close. (The globe
// turns the ring with the Earth after that.) Points are at most half a degree apart as seen from the Earth's centre,
// so the straight lines between them look like a curve close up: equal time steps, with more of them where the
// satellite sweeps faster (near the Earth on an elliptical orbit).
export function orbitRing(satrec, date, steps = 720) {
  const periodMs = ((2 * Math.PI) / satrec.no) * 60_000 // satrec.no: mean motion in rad/min
  const gmst = gstime(date)
  const at = (ms) => geodetic(satrec, new Date(date.getTime() + ms), gmst)
  const ring = []
  let prev = null // [ms, point]
  for (let i = 0; i <= steps; i++) {
    const ms = (i * periodMs) / steps
    const p = at(ms)
    if (!p) continue
    if (prev) {
      const extra = Math.ceil(angleDeg(prev[1], p) / MAX_STEP_DEG) - 1
      for (let k = 1; k <= extra; k++) {
        const q = at(prev[0] + ((ms - prev[0]) * k) / (extra + 1))
        if (q) ring.push(q)
      }
    }
    ring.push(p)
    prev = [ms, p]
  }
  return closeRing(ring)
}
const MAX_STEP_DEG = 0.5

const unit = ({ lat, lng }) => [Math.cos(lat / DEG) * Math.cos(lng / DEG), Math.cos(lat / DEG) * Math.sin(lng / DEG), Math.sin(lat / DEG)]
function angleDeg(a, b) {
  const [u, v] = [unit(a), unit(b)]
  return Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])) * DEG
}

// SGP4's orbit shifts a little every revolution (the Earth's bulge turns it, drag lowers it), so one revolution ends
// a few km from where it began. The gap is spread along the ring, growing from nothing at the start (the satellite)
// to all of it at the end, so the ring closes and stays exact where the satellite is.
function closeRing(ring) {
  const n = ring.length - 1
  if (n < 2) return ring
  const xyz = ({ lat, lng, altKm }) => {
    const [la, lo, r] = [lat / DEG, lng / DEG, EARTH_KM + altKm]
    return [r * Math.cos(la) * Math.cos(lo), r * Math.cos(la) * Math.sin(lo), r * Math.sin(la)]
  }
  const first = xyz(ring[0])
  const last = xyz(ring[n])
  return ring.map((p, i) => {
    const f = i / n
    const [x, y, z] = xyz(p).map((v, k) => v - (last[k] - first[k]) * f)
    const r = Math.hypot(x, y, z)
    return { lat: Math.asin(z / r) * DEG, lng: Math.atan2(y, x) * DEG, altKm: r - EARTH_KM }
  })
}

// How far the Earth has turned from one time to another, in radians (to keep a ring drawn at `from` on its orbit).
export const earthTurn = (from, to) => gstime(to) - gstime(from)

// The point on Earth with the Sun straight overhead.
export function subsolarPoint(date) {
  const { rtasc, decl } = sunPos(jday(date))
  return { lat: decl * DEG, lng: wrap((rtasc - gstime(date)) * DEG) }
}

// The day/night line: the circle of points 90° from the subsolar point, steps+1 points (closed).
export function terminator(date, steps = 720) {
  const sun = subsolarPoint(date)
  const lat0 = sun.lat / DEG
  const line = []
  for (let i = 0; i <= steps; i++) {
    const bearing = (2 * Math.PI * i) / steps
    // Destination 90° away along `bearing` (spherical trigonometry with distance = 90°).
    const lat = Math.asin(Math.cos(lat0) * Math.cos(bearing))
    const lng = sun.lng + Math.atan2(Math.sin(bearing) * Math.cos(lat0), -Math.sin(lat0) * Math.sin(lat)) * DEG
    line.push({ lat: lat * DEG, lng: wrap(lng) })
  }
  return line
}

// The bulk elements from GET /satellites/elements ({ fields, rows }) → SGP4 records. Rows satellite.js can't read
// are skipped and counted.
export function rowsToSatrecs(fields, rows) {
  const ids = []
  const names = []
  const satrecs = []
  let failed = 0
  for (const row of rows) {
    const sat = Object.fromEntries(fields.map((f, i) => [f, row[i]]))
    let satrec = null
    try {
      satrec = toSatrec(sat)
    } catch {
      // unreadable: counted below
    }
    if (!satrec || satrec.error || !Number.isFinite(satrec.no)) {
      failed++
      continue
    }
    ids.push(sat.NORAD_CAT_ID)
    names.push(sat.OBJECT_NAME)
    satrecs.push(satrec)
  }
  return { ids, names, satrecs, failed }
}

// Every satellite's position at `date` in one flat array: lat, lng, altKm for each, in order. NaN where SGP4 fails.
export function propagateAll(satrecs, date) {
  const gmst = gstime(date)
  const out = new Float32Array(satrecs.length * 3)
  satrecs.forEach((satrec, i) => {
    const p = geodetic(satrec, date, gmst)
    out[i * 3] = p ? p.lat : NaN
    out[i * 3 + 1] = p ? p.lng : NaN
    out[i * 3 + 2] = p ? p.altKm : NaN
  })
  return out
}

// The Time panel works in the viewer's local date and time: a date input ('YYYY-MM-DD') plus hours (14.5 = 14:30).
export function sunTimeFrom(dateValue, hours) {
  const [y, m, d] = dateValue.split('-').map(Number)
  return new Date(y, m - 1, d, Math.floor(hours), Math.round((hours % 1) * 60))
}
export const dateInputValue = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
export const hoursOf = (date) => date.getHours() + date.getMinutes() / 60
