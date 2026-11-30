// Propagates every satellite off the main thread, so dragging the globe stays smooth.
// in:  { type: 'load', fields, rows }        → out: { type: 'loaded', ids, names, failed }
// in:  { type: 'tick', time }                → out: { type: 'positions', time, data, ms }  (data: lat, lng, altKm × n)
import { propagateAll, rowsToSatrecs } from './propagate.js'

let satrecs = []

self.onmessage = ({ data: msg }) => {
  if (msg.type === 'load') {
    const loaded = rowsToSatrecs(msg.fields, msg.rows)
    satrecs = loaded.satrecs
    self.postMessage({ type: 'loaded', ids: Int32Array.from(loaded.ids), names: loaded.names, failed: loaded.failed })
  } else if (msg.type === 'tick') {
    const start = performance.now()
    const data = propagateAll(satrecs, new Date(msg.time))
    // Transfer the buffer instead of copying 17,000 × 3 numbers.
    self.postMessage({ type: 'positions', time: msg.time, data, ms: performance.now() - start }, [data.buffer])
  }
}
