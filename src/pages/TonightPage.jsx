import { useEffect, useRef, useState } from 'react'
import GlobeLink from '../GlobeLink.jsx'
import { Link } from 'react-router'
import { api, formatCountdown, formatDuration, formatPassTime, mergeWarnings } from '../api.js'
import PageHeader from '../PageHeader.jsx'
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
      <section className="page-medium">
        <PageHeader
          title="Tonight"
          description="The satellites you can see with the naked eye from your location: when to go outside and where to look."
        />
        <div className="card hero">
          <p>Log in to see tonight's visible passes from your location.</p>
          <p className="actions">
            <Link className="button primary" to="/login">
              Log in
            </Link>
            <Link className="button" to="/register">
              Sign up
            </Link>
          </p>
        </div>
      </section>
    )
  if (!observer)
    return (
      <section className="page-medium">
        <PageHeader title="Tonight" />
        <p className="card">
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
      <section className="page-medium">
        <PageHeader title={`Tonight from ${observer.name}`} />
        <p className="card">
          Watch satellites at {observer.name} to see them here: on the <Link to="/satellites">Satellites</Link> page, press the ☆ next to
          a satellite.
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
  const nextEnd = useRef(Infinity) // when to ask again: the first pass's end, or a retry time
  // Set when each answer arrives, so every failure (not just the first) schedules another try.
  function askAgainAfter(passes) {
    // no passes, or it failed: look again in 15 min
    nextEnd.current = passes.length ? new Date(passes[0].set.time).getTime() : Date.now() + 15 * 60_000
  }

  useEffect(() => {
    let current = true
    api(`/observers/${observer.id}/passes?hours=24&visible_only=true`).then(
      (r) => current && (setReport(r), setError(''), askAgainAfter(r.passes)),
      (e) => current && (setError(e.message), askAgainAfter([])),
    )
    return () => {
      // eslint-disable-next-line react/immutability -- false positive: a cleanup flag, not render state
      current = false
    }
  }, [observer.id, observer.watchlist.length, reload])

  const next = report?.passes[0]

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

  const later = report?.passes.slice(1) ?? []
  return (
    <section className="page-medium">
      <PageHeader
        title={`Tonight from ${observer.name}`}
        description={`Naked-eye visible passes in the next 24 hours, for the satellites watched from ${observer.name}. Times are in your time zone (${TIME_ZONE}).`}
      />
      {error && <p className="error">{error}</p>}
      {!report && !error && <p className="card muted">Calculating…</p>}
      {report &&
        mergeWarnings(report.warnings).map((w) => (
          <p key={w} className="warning">
            {w}
          </p>
        ))}
      {report && !next && <p className="card">No visible passes from {observer.name} in the next 24 hours.</p>}
      {next && (
        // The one thing to know: when to go out, and where to look.
        <div className="card hero">
          <p className="eyebrow">Next visible pass</p>
          <h3 className="hero-title">
            <button className="link" onClick={() => openDetails(next.norad_id)}>
              {next.name}
            </button>
            <GlobeLink id={next.norad_id} name={next.name} />
          </h3>
          <p className="countdown">{formatCountdown(new Date(next.rise.time).getTime() - now)}</p>
          <dl className="hero-facts">
            <div>
              <dt>Rises</dt>
              <dd>
                <span className="mono">{formatPassTime(next.rise.time)}</span> in the {next.rise.compass}
              </dd>
            </div>
            <div>
              <dt>Highest</dt>
              <dd>
                <b>{next.peak.elevation_deg}°</b> in the {next.peak.compass}
              </dd>
            </div>
            <div>
              <dt>Sets</dt>
              <dd>in the {next.set.compass}</dd>
            </div>
            <div>
              <dt>Lasts</dt>
              <dd className="mono">{formatDuration(next.duration_seconds)}</dd>
            </div>
          </dl>
        </div>
      )}
      {later.length > 0 && (
        <div className="card">
          <h3>Later</h3>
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
                {later.map((p) => (
                  <tr key={`${p.norad_id}-${p.rise.time}`}>
                    <td>
                      <button className="link" onClick={() => openDetails(p.norad_id)}>
                        {p.name}
                      </button>
                      <GlobeLink id={p.norad_id} name={p.name} />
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
        </div>
      )}
    </section>
  )
}
