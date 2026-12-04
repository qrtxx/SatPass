// Directions at a place on the globe, for the camera views "Over my location" and "My sky": the place's own up
// (zenith), north and east in the globe's 3D space, and compass directions (azimuth from north towards east,
// elevation above the horizon) turned into 3D directions and back. Degrees throughout.
import * as THREE from 'three'

const RAD = Math.PI / 180

// getCoords: the globe's (lat, lng, altitude) → { x, y, z }, so this follows its axes whatever they are.
export function localFrame(getCoords, lat, lng) {
  const vec = (c) => new THREE.Vector3(c.x, c.y, c.z)
  const p = vec(getCoords(lat, lng, 0))
  const up = p.clone().normalize()
  // A step north, or south and turned round within a step of the pole, flattened onto the horizon.
  const step = lat < 89.9 ? 0.01 : -0.01
  const north = vec(getCoords(lat + step, lng, 0)).sub(p).multiplyScalar(Math.sign(step))
  north.addScaledVector(up, -north.dot(up)).normalize()
  const east = new THREE.Vector3().crossVectors(north, up)
  return { p, up, north, east }
}

export function lookDirection({ up, north, east }, azDeg, elDeg) {
  const [az, el] = [azDeg * RAD, elDeg * RAD]
  return north
    .clone()
    .multiplyScalar(Math.cos(el) * Math.cos(az))
    .addScaledVector(east, Math.cos(el) * Math.sin(az))
    .addScaledVector(up, Math.sin(el))
}

export function azElOf({ up, north, east }, direction) {
  const d = direction.clone().normalize()
  return {
    az: ((Math.atan2(d.dot(east), d.dot(north)) / RAD) % 360 + 360) % 360,
    el: Math.asin(Math.max(-1, Math.min(1, d.dot(up)))) / RAD,
  }
}

// three-globe's own (lat, lng, altitude) → x, y, z, for a globe of radius 100 (its fixed size).
export function toCartesian(lat, lng, alt) {
  const phi = (90 - lat) * RAD
  const theta = (90 - lng) * RAD
  const r = 100 * (1 + alt)
  return [r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta)]
}

// The small dots between two computed positions: each dot's a (where it was at t0) towards b (where it is at t1), by
// where `now` falls between them, written into out as x, y, z per dot. If the next positions are late, the dots go
// on up to half a step past b rather than stopping.
export function placeDots(dots, t0, t1, now, out) {
  const f = t1 > t0 ? Math.min(Math.max((now - t0) / (t1 - t0), 0), 1.5) : 0
  for (let i = 0; i < dots.length; i++) {
    const { a, b } = dots[i]
    out[i * 3] = a[0] + (b[0] - a[0]) * f
    out[i * 3 + 1] = a[1] + (b[1] - a[1]) * f
    out[i * 3 + 2] = a[2] + (b[2] - a[2]) * f
  }
}

// Zoom: each wheel notch (OrbitControls scales the distance to its target by 0.95^zoomSpeed) brings you a fifth of
// the way closer to what you're looking at, however near or far: the Earth's surface when the control turns around
// the Earth's centre (radius > 0), or the target itself (a followed satellite, a location: radius 0).
export const ZOOM_STEP = 0.8
export function zoomSpeedFor(distance, radius) {
  const above = Math.max(distance - radius, 1e-6)
  return Math.log((radius + ZOOM_STEP * above) / distance) / Math.log(0.95)
}
