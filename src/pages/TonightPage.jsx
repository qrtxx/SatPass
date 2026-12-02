import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api, formatCountdown, formatDuration, formatPassTime } from '../api.js'
import { useAppState } from '../useAppState.js'
import { useAuth } from '../useAuth.js'
import { useDetails } from '../useDetails.js'

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

// /: the next naked-eye visible passes of the chosen location's watchlist, with a countdown to the first one.
export function TonightPage() {
  const { status } = useAuth()
  const { observer, observersLoaded } = useAppState()

  if (status === 'loading') return <p className="card muted">Checking your login…</p> // not the logged-out prompt for a moment
  if (status !== 'user')
    return (
      <section className="card">
        <h2>Tonight</h2>
        <p>
          Log in to see tonight's visible passes from your location: the satellites you can see with the naked eye, when and where to look.
        </p>
        <p className="actions">
          <Link className="button primary" to="/login">
            Log in
          </Link>
          <Link className="button" to="/register">
            Sign up
          </Link>
        </p>
      </section>
    )
  if (!observer)
    return (
      <section className="card">
        <h2>Tonight</h2>
        <p>
          {observersLoaded ? (
            <>
              Add your location in <Link to="/locations">My locations</Link> to see what's overhead.
            </>
          ) : (
            'Loading your locations…'
          )}
        </p>
      </section>
    )
  if (observer.watchlist.length === 0)
    return (
      <section className="card">
        <h2>Tonight from {observer.name}</h2>
        <p>
          Watch satellites at {observer.name} to see them here: open one on the <Link to="/satellites">Satellites</Link> page and press
          Watch.
        </p>
      </section>
    )
  return <VisiblePasses key={observer.id} observer={observer} />
}

function VisiblePasses({ observer }) {
  const { openDetails } = useDetails()
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let current = true
    api(`/observers/${observer.id}/passes?hours=24&visible_only=true`).then(
      (r) => current && (setReport(r), setError('')),
      (e) => current && setError(e.message),
    )
    return () => {
      current = false
    }
  }, [observer.id, observer.watchlist.length, reload])

  const next = report?.passes[0]
  const nextEnd = useRef(Infinity)
  useEffect(() => {
    if (next) nextEnd.current = new Date(next.set.time).getTime()
    else if (report || error)
      nextEnd.current = Date.now() + 15 * 60_000 // no passes, or it failed: look again in 15 min
    else nextEnd.current = Infinity // still loading
  }, [next, report, error])

  // Every 30 s: move the countdown on, and once the first pass is over, ask again for the next ones.
  useEffect(() => {
    const timer = setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t > nextEnd.current) {
        nextEnd.current = Infinity // one request, not one per tick while it loads
        setReload((r) => r + 1)
      }
    }, 30_000)
    return () => clearInterval(timer)
  }, [])

  return (
    <section className="card">
      <h2>Tonight from {observer.name}</h2>
      {error && <p className="error">{error}</p>}
      {!report && !error && <p className="muted">Calculating…</p>}
      {report && (
        <>
          {next ? (
            <p className="next-pass">
              Next visible pass: <b>{next.name}</b>, <b>{formatCountdown(new Date(next.rise.time).getTime() - now)}</b>
            </p>
          ) : (
            <p>No visible passes from {observer.name} in the next 24 hours.</p>
          )}
          {report.warnings.map((w) => (
            <p key={w} className="warning">
              {w}
            </p>
          ))}
          {report.passes.length > 0 && (
            <>
              <p className="muted">
                Visible passes in the next 24 hours, for the satellites watched from {observer.name}. Times are in your time zone (
                {TIME_ZONE}).
              </p>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Satellite</th>
                      <th>Rises</th>
                      <th>Highest point</th>
                      <th>Sets</th>
                      <th>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.passes.map((p) => (
                      <tr key={`${p.norad_id}-${p.rise.time}`}>
                        <td>
                          <button className="link" onClick={() => openDetails(p.norad_id)}>
                            {p.name}
                          </button>
                        </td>
                        <td>
                          <span className="mono">{formatPassTime(p.rise.time)}</span> {p.rise.compass}
                        </td>
                        <td>
                          <b>{p.peak.elevation_deg}°</b> {p.peak.compass}
                        </td>
                        <td>{p.set.compass}</td>
                        <td className="mono">{formatDuration(p.duration_seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
