const EARTH_MU = 398600.4418 // km³/s², Earth's gravitational parameter
const EARTH_RADIUS_KM = 6378.137

// Lowest and highest height above Earth, from mean motion (revolutions/day) and eccentricity.
export function orbitShape(sat) {
  const n = (sat.MEAN_MOTION * 2 * Math.PI) / 86400 // rad/s
  const a = Math.cbrt(EARTH_MU / (n * n)) // semi-major axis, km
  return {
    perigeeKm: a * (1 - sat.ECCENTRICITY) - EARTH_RADIUS_KM,
    apogeeKm: a * (1 + sat.ECCENTRICITY) - EARTH_RADIUS_KM,
  }
}

export const formatLat = (deg) => `${Math.abs(deg).toFixed(2)}° ${deg >= 0 ? 'N' : 'S'}`
export const formatLon = (deg) => `${Math.abs(deg).toFixed(2)}° ${deg >= 0 ? 'E' : 'W'}`

// The kind of orbit, from the elements: LEO (low, up to 2,000 km), GEO (geostationary: one turn a day, round),
// HEO (highly elliptical, e.g. Molniya), otherwise MEO (medium, e.g. GPS).
export function orbitClass(sat) {
  const { apogeeKm } = orbitShape(sat)
  const periodMin = 1440 / sat.MEAN_MOTION
  if (sat.ECCENTRICITY >= 0.25) return 'HEO'
  if (apogeeKm < 2000) return 'LEO'
  if (Math.abs(periodMin - 1436) <= 30 && sat.ECCENTRICITY < 0.01) return 'GEO'
  return 'MEO'
}
