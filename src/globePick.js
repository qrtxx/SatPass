// Picking a satellite on the globe by clicking near it: the all-satellites dots are a few pixels wide, too small
// to hit exactly, so a click takes the nearest dot within a radius, skipping the ones hidden behind the Earth.

// Index of the point closest to (x, y) within maxPx, or -1. Points are { x, y } in screen pixels.
export function nearestIndex(points, x, y, maxPx) {
  let best = -1
  let bestDist = maxPx * maxPx
  points.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2 // NaN for unplaceable points, which never compares as smaller
    if (d <= bestDist) {
      best = i
      bestDist = d
    }
  })
  return best
}

// True when the globe (a sphere of `radius` at the origin) is between the camera and the point: the line from the
// camera to the point enters the sphere before reaching the point. All three in the same 3D coordinates.
export function behindGlobe(camera, point, radius) {
  const d = { x: point.x - camera.x, y: point.y - camera.y, z: point.z - camera.z }
  const a = d.x * d.x + d.y * d.y + d.z * d.z
  const b = 2 * (camera.x * d.x + camera.y * d.y + camera.z * d.z)
  const c = camera.x * camera.x + camera.y * camera.y + camera.z * camera.z - radius * radius
  const disc = b * b - 4 * a * c
  if (disc < 0) return false // the line misses the globe
  const t = (-b - Math.sqrt(disc)) / (2 * a) // where it first touches the globe, as a fraction of the way to the point
  return t > 0 && t < 1
}

// How far the camera sits (in globe radii above the surface, globe.gl's "altitude") so the globe's diameter fills
// `fill` of the frame's shorter side: centred, whole, and as big as it comfortably gets in any window shape.
export function cameraAltitude(width, height, fill = 0.8, fovDeg = 50) {
  const t = ((fill * Math.min(width, height)) / height) * Math.tan(((fovDeg / 2) * Math.PI) / 180)
  return Math.sqrt(1 + t * t) / t - 1 // the distance where the sphere's edge is seen at that angle
}

// When the frame changes shape (a resized window, a rotated phone), keep the globe fitted: scale the camera's
// distance by how much the fitted distance changed, so a user's own zoom is kept in proportion.
export function refitAltitude(altitude, before, after, fill = 0.8, fovDeg = 50) {
  const fitBefore = 1 + cameraAltitude(before.width, before.height, fill, fovDeg)
  const fitAfter = 1 + cameraAltitude(after.width, after.height, fill, fovDeg)
  return (1 + altitude) * (fitAfter / fitBefore) - 1
}
