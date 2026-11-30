import { useState } from 'react'
import { api } from './api.js'
import { useAppState } from './useAppState.js'

// ☆/★: add or remove a satellite from the chosen location's watchlist, in one click. Nothing when logged out or
// with no location. `label` shows the word as well (the details panel); without it, it's just the star.
export default function WatchButton({ noradId, name, label = false }) {
  const { observer, reloadObservers } = useAppState()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!observer) return null

  const watched = observer.watchlist.includes(noradId)
  async function toggle() {
    setBusy(true)
    setError('')
    const url = `/observers/${observer.id}/watchlist`
    try {
      if (watched) await api(`${url}/${noradId}`, { method: 'DELETE' })
      else await api(url, { method: 'POST', body: { norad_id: noradId } })
      await reloadObservers()
    } catch (e) {
      setError(e.message) // e.g. the watchlist is full (10)
    } finally {
      setBusy(false)
    }
  }

  const action = watched ? `Stop watching ${name} from ${observer.name}` : `Watch ${name} from ${observer.name}`
  return (
    <>
      <button
        type="button"
        className={label ? undefined : 'watch-star'}
        aria-pressed={watched}
        aria-label={label ? undefined : action}
        title={action}
        disabled={busy}
        onClick={toggle}
      >
        <span aria-hidden={!label || undefined}>{watched ? '★' : '☆'}</span>
        {label && (watched ? ' Watched' : ' Watch')}
      </button>
      {error && (
        <span className="error small" role="alert">
          {error}
        </span>
      )}
    </>
  )
}
