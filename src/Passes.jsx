import { useEffect, useMemo, useRef, useState } from 'react'
import GlobeLink from './GlobeLink.jsx'
import { Link } from 'react-router'
import { scanAll } from './allPasses.js'
import { api, formatCount, formatDuration, formatPassTime, formatTime, mergeWarnings } from './api.js'
import { darkWindow, makeObserver } from './passScan.js'
import { countRows, filterRows } from './satelliteFilter.js'
import SatelliteFilter from './SatelliteFilter.jsx'
import { useAppState } from './useAppState.js'

const PAGE_SIZE = 50
const RIGHT_NOW_HOURS = 2
// A time as the datetime-local input wants it: local "2026-12-03T17:45".
const localInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

// What the page last showed, kept while the app is open: going to the globe to look at a satellite and coming back
// shows the same passes, without loading the catalog and predicting again. Per location and source; lost on reload.
let kept = null
let keptElements = null // { version: the app's catalogVersion when loaded, data }

export default function Passes({ observer, observersLoaded, source, onSourceChange, selected, onOpen, autoPredict, onAutoPredicted }) {
  const [restored] = useState(() => (kept?.observerId === observer?.id && kept?.source === source ? kept : null))
  const [start, setStart] = useState(restored?.start ?? '') // empty means "now"
  const [hours, setHours] = useState(restored?.hours ?? '24')
  const [minElevation, setMinElevation] = useState(restored?.minElevation ?? '')
  const [visibleOnly, setVisibleOnly] = useState(restored?.visibleOnly ?? false)
  const [watchlist, setWatchlist] = useState([])
  const [report, setReport] = useState(restored?.report ?? null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(Boolean(autoPredict && observer))
  // "All satellites" runs in this browser: the catalog's elements, the share of satellites checked so far, and the
  // running scan (stopped when a new one starts or the page closes).
  const { satFilter, catalogVersion } = useAppState()
  const [elements, setElements] = useState(() => (keptElements?.version === catalogVersion ? keptElements.data : null))
  const [progress, setProgress] = useState(null)
  const scan = useRef(null)
  const [nameFilter, setNameFilter] = useState(restored?.nameFilter ?? '')
  const [page, setPage] = useState(restored?.page ?? 0)

  useEffect(() => () => scan.current?.cancel(), [])
  useEffect(() => {
    if (source !== 'all' || elements) return
    api('/satellites/elements').then(
      (data) => ((keptElements = { version: catalogVersion, data }), setElements(data)),
      (e) => setError(e.message),
    )
  }, [source, elements, catalogVersion])
  useEffect(() => {
    kept = { observerId: observer?.id, source, start, hours, minElevation, visibleOnly, report, nameFilter, page }
  }, [observer?.id, source, start, hours, minElevation, visibleOnly, report, nameFilter, page])
  const rows = useMemo(() => elements && filterRows(satFilter, elements.fields, elements.rows), [elements, satFilter])
  const counts = useMemo(() => elements && countRows(elements.fields, elements.rows), [elements])

  useEffect(() => {
    if (!observer) return
    api(`/observers/${observer.id}/watchlist`).then(setWatchlist, (e) => setError(e.message))
  }, [observer])

  const noneSelected = (source === 'selected' && selected.size === 0) || (source === 'all' && rows?.length === 0)

  function switchSource(next) {
    scan.current?.cancel()
    setProgress(null)
    setLoading(false)
    onSourceChange(next)
    setReport(null)
    setError('')
  }

  // Every satellite the filter lets through, in this browser: only naked-eye visible passes.
  function scanAllSatellites({ start, hours }) {
    scan.current?.cancel()
    const startMs = start ? new Date(start).getTime() : Date.now()
    const minEl = minElevation === '' ? observer.min_elevation_deg : Number(minElevation)
    const params = {
      fields: elements.fields,
      rows,
      observer: { lat: observer.latitude, lon: observer.longitude, heightKm: observer.elevation_m / 1000 },
      startMs,
      endMs: startMs + Number(hours) * 3_600_000,
      minEl,
    }
    setProgress(0)
    const current = scanAll(params, setProgress)
    scan.current = current
    const t0 = performance.now()
    current.promise
      .then(
        (r) => {
          const skipped = r.failed + r.old
          setReport({
            passes: r.passes,
            start: new Date(startMs).toISOString(),
            end: new Date(params.endMs).toISOString(),
            min_elevation_deg: minEl,
            warnings: skipped ? [`${formatCount(skipped)} satellites skipped: orbit data over 30 days old, or unreadable.`] : [],
            satellites: rows.length,
            seconds: (performance.now() - t0) / 1000,
          })
          setError('')
          setNameFilter('')
          setPage(0)
        },
        (e) => (setError(e.message), setReport(null)),
      )
      .finally(() => scan.current === current && (setProgress(null), setLoading(false)))
  }

  // Sends the request; the state changes happen when it answers.
  function requestPasses({ start, hours } = { start: '', hours: '24' }) {
    const params = new URLSearchParams({ hours })
    if (start) params.set('start', new Date(start).toISOString())
    if (minElevation !== '') params.set('min_elevation', minElevation)
    if (visibleOnly) params.set('visible_only', 'true')
    if (source === 'selected') selected.forEach((id) => params.append('norad_id', id))
    return api(`/observers/${observer.id}/passes?${params}`)
      .then(
        (r) => (setReport(r), setError('')),
        (e) => (setError(e.message), setReport(null)),
      )
      .finally(() => setLoading(false))
  }

  // win: { start: datetime-local text, '' for now; hours: text }, passed on rather than read back from state.
  function run(win) {
    setLoading(true)
    setError('')
    if (source === 'all') scanAllSatellites(win)
    else requestPasses(win)
  }

  function predict(event) {
    event.preventDefault()
    run({ start, hours })
  }

  // The quick windows fill in the fields too, so you can see what was asked and adjust it.
  function quick(win) {
    setStart(win.start)
    setHours(win.hours)
    run(win)
  }

  function tonight() {
    const now = Date.now()
    const dark = darkWindow(makeObserver(observer.latitude, observer.longitude, observer.elevation_m / 1000), now)
    if (!dark) return setError(`The sky at ${observer.name} doesn't get dark in the next 2 days.`)
    const hours = Math.min(72, Math.max(1, Math.ceil((dark.endMs - dark.startMs) / 3_600_000)))
    quick({ start: dark.startMs <= now ? '' : localInput(dark.startMs), hours: String(hours) })
  }

  // Arriving from the Satellites page's "Predict passes": run it once with the default window.
  useEffect(() => {
    if (!autoPredict || !observer) return
    onAutoPredicted()
    requestPasses()
  }, [autoPredict, observer]) // eslint-disable-line react-hooks/exhaustive-deps

  // "All satellites" finds thousands: a name filter and pages of 50.
  const query = nameFilter.trim().toLowerCase()
  const matching = report && source === 'all' && query ? report.passes.filter((p) => p.name.toLowerCase().includes(query)) : report?.passes
  const shown = source === 'all' ? matching?.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) : matching

  const busy = loading || noneSelected || (source === 'all' && !elements)

  if (!observer)
    return (
      <p className="empty card">
        {observersLoaded ? (
          <>
            Add a location in <Link to="/locations">My locations</Link> first.
          </>
        ) : (
          'Loading your locations…'
        )}
      </p>
    )

  return (
    <section className="card">
      <div className="segmented" role="group" aria-label="Which satellites">
        <button aria-pressed={source === 'watchlist'} onClick={() => switchSource('watchlist')}>
          Watchlist ({watchlist.length})
        </button>
        <button aria-pressed={source === 'selected'} onClick={() => switchSource('selected')}>
          Selected ({selected.size})
        </button>
        <button aria-pressed={source === 'all'} onClick={() => switchSource('all')}>
          All satellites
        </button>
      </div>

      {source === 'all' && (
        <>
          <p className="muted">
            Every satellite the filter lets through, from {observer.name}. Only naked-eye visible passes are listed, and they're
            calculated in your browser.
          </p>
          <SatelliteFilter counts={counts} shown={rows?.length} />
        </>
      )}
      <p className="muted" hidden={source === 'all'}>
        {source === 'watchlist'
          ? watchlist.length
            ? `Watched from ${observer.name}: ${watchlist.map((s) => s.OBJECT_NAME).join(', ')}`
            : `${observer.name} isn't watching any satellites yet. Open a satellite and press Watch, or use Selected.`
          : noneSelected
            ? 'No satellites selected: tick some on the Satellites page.'
            : `${selected.size} satellite${selected.size === 1 ? '' : 's'} ticked on the Satellites page, from ${observer.name}.`}
      </p>

      <div className="quick-windows" role="group" aria-label="Quick time windows">
        <button type="button" disabled={busy} onClick={() => quick({ start: '', hours: String(RIGHT_NOW_HOURS) })}>
          Right now <span className="muted">(next {RIGHT_NOW_HOURS} h)</span>
        </button>
        <button type="button" disabled={busy} onClick={tonight}>
          ☾ Tonight <span className="muted">(dusk to dawn)</span>
        </button>
      </div>
      <form onSubmit={predict} className="row">
        <label>
          Start (empty = now)
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Hours ahead (1–72)
          <input type="number" min="1" max="72" value={hours} onChange={(e) => setHours(e.target.value)} required />
        </label>
        <label>
          Min. peak height °
          <input
            type="number"
            step="any"
            value={minElevation}
            placeholder={String(observer.min_elevation_deg)}
            onChange={(e) => setMinElevation(e.target.value)}
          />
        </label>
        {source !== 'all' && (
          <label className="check-label">
            <input type="checkbox" checked={visibleOnly} onChange={(e) => setVisibleOnly(e.target.checked)} />
            Visible only
          </label>
        )}
        <button className="primary" disabled={busy}>
          {loading ? 'Calculating…' : 'Predict passes'}
        </button>
      </form>

      {source === 'all' && rows?.length === 0 && <p className="muted">No satellites match the filter: tick some above.</p>}
      {progress !== null && (
        <p className="muted" role="status">
          Checking {formatCount(rows.length)} satellites… {Math.floor(progress * 100)}%
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {report && (
        <>
          <p>
            <b>{formatCount(report.passes.length)}</b>{' '}
            {report.satellites != null ? `visible passes of ${formatCount(report.satellites)} satellites` : 'passes'} between {formatTime(report.start)} and {formatTime(report.end)}, peaking at least {report.min_elevation_deg}° high. Times are local. Visible means you can see it with the naked eye: it's in sunlight while your
            sky is dark, and within 3,000 km (further away, it's too faint).
          </p>
          {mergeWarnings(report.warnings).map((w) => (
            <p key={w} className="warning">
              {w}
            </p>
          ))}
          {source === 'all' && report.passes.length > 0 && (
            <div className="row">
              <label>
                Satellite name
                <input
                  type="search"
                  value={nameFilter}
                  onChange={(e) => (setNameFilter(e.target.value), setPage(0))}
                  maxLength={60}
                />
              </label>
            </div>
          )}
          {source === 'all' && query && matching.length === 0 && <p className="muted">No pass of a satellite named like “{nameFilter.trim()}”.</p>}
          {shown.length > 0 && (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Satellite</th>
                    <th>Rises</th>
                    <th>Highest point</th>
                    <th>Visible</th>
                    <th>Sets</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={`${p.norad_id}-${p.rise.time}`}>
                      <td>
                        <button className="link" onClick={() => onOpen(p.norad_id)}>
                          {p.name}
                        </button>
                        <GlobeLink id={p.norad_id} name={p.name} />
                      </td>
                      <td>
                        <span className="mono">{formatPassTime(p.rise.time)}</span> {p.rise.compass}
                      </td>
                      <td>
                        <span className="mono">{formatPassTime(p.peak.time)}</span> <b>{p.peak.elevation_deg}°</b> {p.peak.compass}
                      </td>
                      {/* An icon and a word, never colour alone. */}
                      <td>
                        {p.visible ? (
                          <span className="visible-yes">
                            <span aria-hidden="true">👁</span> Visible
                          </span>
                        ) : (
                          <>
                            <span className="muted" aria-hidden="true">
                              —
                            </span>
                            <span className="sr-only">Not visible</span>
                          </>
                        )}
                      </td>
                      <td>
                        <span className="mono">{formatPassTime(p.set.time)}</span> {p.set.compass}
                      </td>
                      <td className="mono">{formatDuration(p.duration_seconds)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {source === 'all' && matching.length > PAGE_SIZE && (
            <div className="pager">
              <button disabled={page === 0} onClick={() => setPage(page - 1)}>
                ‹ Previous
              </button>
              <span className="mono">
                {formatCount(page * PAGE_SIZE + 1)}–{formatCount(Math.min((page + 1) * PAGE_SIZE, matching.length))} of{' '}
                {formatCount(matching.length)}
              </span>
              <button disabled={(page + 1) * PAGE_SIZE >= matching.length} onClick={() => setPage(page + 1)}>
                Next ›
              </button>
            </div>
          )}
          {report.seconds != null && <p className="muted small">Calculated in your browser in {report.seconds.toFixed(1)} s.</p>}
        </>
      )}
    </section>
  )
}
