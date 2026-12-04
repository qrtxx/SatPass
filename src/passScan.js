// Pass prediction in the browser, for "All satellites" (thousands of satellites at once, which the free hosted API
// can't do in time). A port of backend/app/services/orbit.py with the same rules: a 60 s scan, rise and set bisected
// to 1 s, the peak at the highest 10 s sample, and "visible" when at one 10 s sample the satellite is high enough,
// in sunlight, within MAX_VISIBLE_KM, and the observer's sky is dark. passScan.test.js checks it against the backend's numbers.
// Times are milliseconds since 1970, angles degrees, positions km in the Earth-fixed frame.
import { sgp4 } from 'satellite.js'

const RAD = Math.PI / 180
const WGS84_A = 6378.137
const WGS84_E2 = (1 / 298.257223563) * (2 - 1 / 298.257223563)
const EARTH_RADIUS_KM = 6371 // mean radius, for the shadow cylinder
const AU_KM = 149_597_870.7
const STEP_MS = 60_000
const PEAK_STEP_MS = 10_000
const SUN_LIMIT_DEG = -6 // civil twilight: the sky is dark enough below this
const MAX_VISIBLE_KM = 3000 // further away, too faint to see however sunlit (as in orbit.py)
// The dark stretches of the window are widened by this, so a pass that starts or ends in twilight is found whole.
const MARGIN_MS = 30 * 60_000
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']

const julian = (ms) => 2440587.5 + ms / 86_400_000

// Greenwich mean sidereal time in radians (IAU 1982), as the backend's gmst().
function gmst(jd) {
  const t = (jd - 2451545.0) / 36525.0
  const sec = -6.2e-6 * t ** 3 + 0.093104 * t ** 2 + (876600 * 3600 + 8640184.812866) * t + 67310.54841
  return ((((sec / 240) * RAD) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
}

const toEarthFixed = (r, theta) => {
  const c = Math.cos(theta)
  const s = Math.sin(theta)
  return { x: c * r.x + s * r.y, y: -s * r.x + c * r.y, z: r.z }
}

// The satellite's Earth-fixed position, or null when SGP4 fails (decayed, or elements far too old).
function satelliteAt(satrec, ms) {
  const jd = julian(ms)
  const r = sgp4(satrec, (jd - satrec.jdsatepoch) * 1440)?.position
  return r && Number.isFinite(r.x) ? toEarthFixed(r, gmst(jd)) : null
}

// The Sun's Earth-fixed position: low-precision Astronomical Almanac formulas (about 0.01°), as the backend's sun_ecef().
export function sunEcf(date) {
  const jd = julian(+date)
  const n = jd - 2451545.0
  const g = (357.528 + 0.9856003 * n) * RAD
  const lam = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD
  const eps = (23.439 - 0.0000004 * n) * RAD
  const r = (1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g)) * AU_KM
  const eci = { x: r * Math.cos(lam), y: r * Math.cos(eps) * Math.sin(lam), z: r * Math.sin(eps) * Math.sin(lam) }
  return toEarthFixed(eci, gmst(jd))
}

export function makeObserver(latDeg, lonDeg, heightKm) {
  const sinLa = Math.sin(latDeg * RAD)
  const cosLa = Math.cos(latDeg * RAD)
  const sinLo = Math.sin(lonDeg * RAD)
  const cosLo = Math.cos(lonDeg * RAD)
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLa * sinLa)
  return {
    sinLa,
    cosLa,
    sinLo,
    cosLo,
    x: (n + heightKm) * cosLa * cosLo,
    y: (n + heightKm) * cosLa * sinLo,
    z: (n * (1 - WGS84_E2) + heightKm) * sinLa,
  }
}

// Azimuth, elevation and distance (km) of an Earth-fixed point (a satellite, the Sun) seen from the observer.
export function lookAngles(o, p) {
  const rx = p.x - o.x
  const ry = p.y - o.y
  const rz = p.z - o.z
  const south = o.sinLa * o.cosLo * rx + o.sinLa * o.sinLo * ry - o.cosLa * rz
  const east = -o.sinLo * rx + o.cosLo * ry
  const up = o.cosLa * o.cosLo * rx + o.cosLa * o.sinLo * ry + o.sinLa * rz
  const range = Math.hypot(rx, ry, rz)
  const el = Math.asin(up / range) / RAD
  const az = ((Math.atan2(-east, south) + Math.PI) / RAD) % 360
  return { az, el, range }
}

// Cylindrical shadow model: in shadow only behind Earth and within Earth's radius of the Earth–Sun line.
export function isSunlit(p, sun) {
  const len = Math.hypot(sun.x, sun.y, sun.z)
  const ux = sun.x / len
  const uy = sun.y / len
  const uz = sun.z / len
  const along = p.x * ux + p.y * uy + p.z * uz
  return along > 0 || Math.hypot(p.x - along * ux, p.y - along * uy, p.z - along * uz) > EARTH_RADIUS_KM
}

// Rounds halves up, like the backend.
export const compass = (deg) => COMPASS[Math.floor((((deg % 360) + 360) % 360) / 22.5 + 0.5) % 16]

// The parts of [startMs, endMs] to scan: all of it, or (darkOnly) the minutes with a dark sky, widened by MARGIN_MS
// and merged. The same for every satellite, so a caller scanning many computes it once and passes it in.
export function scanSegments(observer, startMs, endMs, darkOnly) {
  if (!darkOnly) return [[startMs, endMs]]
  const segments = []
  for (let t = startMs; t <= endMs; t += STEP_MS) {
    if (lookAngles(observer, sunEcf(t)).el >= SUN_LIMIT_DEG) continue
    const a = Math.max(startMs, t - MARGIN_MS)
    const b = Math.min(endMs, t + MARGIN_MS)
    const last = segments.at(-1)
    if (last && a <= last[1]) last[1] = b
    else segments.push([a, b])
  }
  return segments
}

// Bisects [a, b], where one end is above the horizon and the other is not, down to 1 s.
function refine(elevationAt, a, b) {
  const upAtA = elevationAt(a) > 0
  while (b - a > 1000) {
    const mid = (a + b) / 2
    if (elevationAt(mid) > 0 === upAtA) a = mid
    else b = mid
  }
  return (a + b) / 2
}

// Passes peaking at least minEl high, sorted by time: { rise, peak, set, peakEl, riseAz, peakAz, setAz, visible }.
// darkOnly: scan only around dark-sky minutes and return only visible passes (much faster for thousands of
// satellites). As on the server, a pass still in progress at endMs is dropped.
export function findPasses(satrec, observer, startMs, endMs, minEl, { darkOnly = false, segments } = {}) {
  segments ??= scanSegments(observer, startMs, endMs, darkOnly)
  const elevationAt = (ms) => {
    const p = satelliteAt(satrec, ms)
    return p ? lookAngles(observer, p).el : -90
  }
  const azimuthAt = (ms) => {
    const p = satelliteAt(satrec, ms)
    return p ? lookAngles(observer, p).az : 0
  }
  const passes = []

  const addPass = (rise, set) => {
    if (rise <= (passes.at(-1)?.rise ?? -Infinity)) return // already found while finishing the previous stretch
    // One walk in 10 s steps finds the peak and whether it's visible (the Sun only when it's high enough).
    let peak = rise
    let peakEl = -90
    let visible = false
    for (let t = rise; t <= set; t += PEAK_STEP_MS) {
      const p = satelliteAt(satrec, t)
      if (!p) continue
      const { el, range } = lookAngles(observer, p)
      if (el > peakEl) [peak, peakEl] = [t, el]
      if (!visible && el >= minEl && range <= MAX_VISIBLE_KM) {
        const sun = sunEcf(t)
        visible = isSunlit(p, sun) && lookAngles(observer, sun).el < SUN_LIMIT_DEG
      }
    }
    if (peakEl < minEl || (darkOnly && !visible)) return
    passes.push({ rise, peak, set, peakEl, riseAz: azimuthAt(rise), peakAz: azimuthAt(peak), setAz: azimuthAt(set), visible })
  }

  for (const [a, b] of segments) {
    let rise = null
    if (elevationAt(a) > 0) {
      if (a <= startMs) rise = startMs // the window starts mid-pass, as on the server
      else {
        // A widened stretch starts mid-pass: walk back to the real rise (long passes, e.g. medium orbits).
        let u = a
        while (u - STEP_MS >= startMs && elevationAt(u - STEP_MS) > 0) u -= STEP_MS
        rise = u - STEP_MS >= startMs ? refine(elevationAt, u - STEP_MS, u) : startMs
      }
    }
    for (let t = a + STEP_MS; t <= b || (rise !== null && t <= endMs); t += STEP_MS) {
      const up = elevationAt(t) > 0
      if (up && rise === null) rise = refine(elevationAt, t - STEP_MS, t)
      else if (!up && rise !== null) {
        addPass(rise, refine(elevationAt, t - STEP_MS, t))
        rise = null
      }
    }
  }
  return passes
}

// "Tonight": from the next dusk (the Sun 6° below the horizon) to the following dawn, to the minute; from now if it's
// already dark. null when there's no dark sky in the next 2 days (summer near the poles); a polar night ends at 2 days.
export function darkWindow(observer, fromMs) {
  const dark = (t) => lookAngles(observer, sunEcf(new Date(t))).el < SUN_LIMIT_DEG
  const limit = fromMs + 2 * 86_400_000
  let t = fromMs
  while (t < limit && !dark(t)) t += STEP_MS
  if (t >= limit) return null
  const startMs = t
  while (t < limit && dark(t)) t += STEP_MS
  return { startMs, endMs: t }
}
