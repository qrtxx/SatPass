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
