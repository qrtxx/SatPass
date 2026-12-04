import { useEffect, useState } from 'react'
import { api, apiPage, daysSince, formatCount, MAX_SELECTED } from './api.js'
import { matchesSearch } from './satelliteFilter.js'
import WatchButton from './WatchButton.jsx'

const PAGE = 50

// query, page (0-based), watched, onSearch, onPage and onWatched come from the page, which keeps them in the URL.
// observer: the chosen location, whose watchlist "Watched" shows (none when logged out or without locations).
export default function Catalog({ selected, onToggle, onClear, onPredict, onOpen, version, query, page, watched, observer, onSearch, onPage, onWatched }) {
  const [result, setResult] = useState(null) // { items, total }
  const [error, setError] = useState('')
  const watchedFrom = watched && observer ? observer.id : null
  const watchKey = observer?.watchlist.join() // a ☆ clicked here changes the watched list

  useEffect(() => {
    let current = true
    const show = (r) => current && (setResult(r), setError(''))
    const fail = (e) => current && setError(e.message)
    if (watchedFrom) {
      // At most 10, so one request and the search done here, without pages.
      api(`/observers/${watchedFrom}/watchlist`).then((sats) => {
        const items = sats.filter((s) => matchesSearch(s, query)).sort((a, b) => a.OBJECT_NAME.localeCompare(b.OBJECT_NAME))
        show({ items, total: items.length })
      }, fail)
    } else {
      const params = new URLSearchParams({ limit: PAGE, offset: page * PAGE })
      if (query) params.set('search', query)
      apiPage(`/satellites?${params}`).then(show, fail)
    }
    return () => {
      current = false // ignore answers to an older search or page
    }
  }, [query, page, version, watchedFrom, watchKey])

  const full = selected.size >= MAX_SELECTED
  const from = page * PAGE + 1
  const to = result ? Math.min((page + 1) * PAGE, result.total) : 0

  return (
    <section className="card">
      <div className="toolbar">
        {/* Keyed by the search, so Back/Forward refill the box with the search in the URL. */}
        <form
          key={query}
          className="row"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            onSearch(new FormData(e.currentTarget).get('q').trim())
          }}
        >
          <label>
            Name or NORAD ID
            <input name="q" defaultValue={query} maxLength={60} placeholder="e.g. iss, starlink, 25544" />
          </label>
          <button>Search</button>
        </form>
        {observer && (
          <label className="check-label">
            <input type="checkbox" checked={watched} onChange={(e) => onWatched(e.target.checked)} />
            Watched from {observer.name} ({observer.watchlist.length})
          </label>
        )}
      </div>

      <div className="selection-bar" aria-live="polite">
        <span>
          <b>{selected.size}</b> selected
          {full && <span className="muted"> · up to {MAX_SELECTED} satellites at a time</span>}
        </span>
        <button className="primary" disabled={selected.size === 0} onClick={onPredict}>
          Predict passes
        </button>
        <button disabled={selected.size === 0} onClick={onClear}>
          Clear
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {result && result.total === 0 ? (
        <p className="empty">
          {watchedFrom
            ? query
              ? `No watched satellites match “${query}”.`
              : `Nothing is watched from ${observer.name} yet: ☆ a satellite to watch it.`
            : query
              ? `No satellites match “${query}”.`
              : 'The catalog is empty. An administrator can load satellites on the Admin › Catalog page.'}
        </p>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th className="check">
                  <span className="visually-hidden">Selected</span>
                </th>
                <th>Name</th>
                <th>NORAD ID</th>
                <th>Orbit data</th>
                <th>Period</th>
              </tr>
            </thead>
            <tbody>
              {result?.items.map((s) => {
                const id = s.NORAD_CAT_ID
                const isSelected = selected.has(id)
                return (
                  <tr key={id} className={isSelected ? 'selected' : undefined}>
                    <td className="check">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={!isSelected && full}
                        onChange={() => onToggle(id)}
                        aria-label={`Select ${s.OBJECT_NAME}`}
                      />
                    </td>
                    <td className="name-cell">
                      <button className="link" onClick={() => onOpen(id)}>
                        {s.OBJECT_NAME}
                      </button>
                      <WatchButton noradId={id} name={s.OBJECT_NAME} />
                    </td>
                    <td className="mono">{id}</td>
                    <td className="mono">{daysSince(s.EPOCH).toFixed(1)} days old</td>
                    <td className="mono">{s.period_minutes.toFixed(1)} min</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {result && result.total > 0 && !watchedFrom && (
        <div className="pager">
          <button disabled={page === 0} onClick={() => onPage(page - 1)}>
            ‹ Previous
          </button>
          <span className="mono">
            {formatCount(from)}–{formatCount(to)} of {formatCount(result.total)}
          </span>
          <button disabled={to >= result.total} onClick={() => onPage(page + 1)}>
            Next ›
          </button>
        </div>
      )}
    </section>
  )
}
