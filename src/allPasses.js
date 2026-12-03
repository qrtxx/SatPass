import { compass } from './passScan.js'

// Visible passes of many satellites: splits the rows across one worker per core (at most 8) and merges their results.
// Returns { promise, cancel }. The promise gives { passes, failed, old } with passes in the API's shape, sorted by
// rise. onProgress(fraction) reports how far it got. cancel() stops the workers; the promise then never settles.
export function scanAll({ fields, rows, observer, startMs, endMs, minEl }, onProgress) {
  const count = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 8, rows.length))
  const workers = []
  const done = new Array(count).fill(0)
  const cancel = () => workers.forEach((w) => w.terminate())
  const parts = Array.from(
    { length: count },
    (_, k) =>
      new Promise((resolve, reject) => {
        const slice = rows.filter((_, i) => i % count === k) // interleaved, so every worker gets a similar mix
        const worker = new Worker(new URL('./allPasses.worker.js', import.meta.url), { type: 'module' })
        workers.push(worker)
        worker.onmessage = ({ data: msg }) => {
          done[k] = msg.type === 'done' ? slice.length : msg.done
          onProgress(done.reduce((a, b) => a + b, 0) / rows.length)
          if (msg.type === 'done') resolve(msg)
        }
        worker.onerror = (e) => reject(new Error(e.message || "Couldn't compute the passes"))
        worker.postMessage({ fields, rows: slice, observer, startMs, endMs, minEl })
      }),
  )
  const promise = Promise.all(parts)
    .then((results) => ({
      passes: results.flatMap((r) => r.passes.map(toApiPass)).sort((a, b) => a.riseMs - b.riseMs),
      failed: results.reduce((n, r) => n + r.failed, 0),
      old: results.reduce((n, r) => n + r.old, 0),
    }))
    .finally(cancel)
  return { promise, cancel }
}

const point = (ms, azimuth) => ({ time: new Date(Math.round(ms / 1000) * 1000).toISOString(), compass: compass(azimuth) })

// The shape GET /observers/{id}/passes returns, so one table shows both.
const toApiPass = (p) => ({
  norad_id: p.norad_id,
  name: p.name,
  riseMs: p.rise,
  rise: point(p.rise, p.riseAz),
  peak: { ...point(p.peak, p.peakAz), elevation_deg: Math.round(p.peakEl * 10) / 10 },
  set: point(p.set, p.setAz),
  duration_seconds: Math.round((p.set - p.rise) / 1000),
  visible: p.visible,
})
