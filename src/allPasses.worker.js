// Finds the visible passes of a share of the catalog, off the main thread (Passes → All satellites runs one per core).
// in:  { fields, rows, observer: { lat, lon, heightKm }, startMs, endMs, minEl }
// out: { type: 'progress', done } every 200 satellites, then { type: 'done', passes, failed, old }
import { findPasses, makeObserver, scanSegments } from './passScan.js'
import { rowsToSatrecs } from './propagate.js'

const MAX_ORBIT_AGE_DAYS = 30 // as the API: older elements give positions too far off to be worth showing

self.onmessage = ({ data: { fields, rows, observer, startMs, endMs, minEl } }) => {
  const epoch = fields.indexOf('EPOCH')
  const fresh = rows.filter((row) => (startMs - Date.parse(row[epoch])) / 86_400_000 <= MAX_ORBIT_AGE_DAYS)
  const { ids, names, satrecs, failed } = rowsToSatrecs(fields, fresh)
  const o = makeObserver(observer.lat, observer.lon, observer.heightKm)
  const segments = scanSegments(o, startMs, endMs, true) // the same dark stretches for every satellite
  const passes = []
  let broken = 0
  satrecs.forEach((satrec, i) => {
    try {
      for (const p of findPasses(satrec, o, startMs, endMs, minEl, { darkOnly: true, segments }))
        passes.push({ ...p, norad_id: ids[i], name: names[i] })
    } catch {
      broken++ // one bad satellite never stops the rest
    }
    if ((i + 1) % 200 === 0) self.postMessage({ type: 'progress', done: rows.length - fresh.length + failed + i + 1 })
  })
  self.postMessage({ type: 'done', passes, failed: failed + broken, old: rows.length - fresh.length })
}
