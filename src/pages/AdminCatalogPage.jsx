import { useEffect, useState } from 'react'
import { NavLink } from 'react-router'
import { api, formatCount, formatTime, parseSatelliteRecord } from '../api.js'
import ConfirmDialog from '../ConfirmDialog.jsx'
import PageHeader from '../PageHeader.jsx'
import { useAppState } from '../useAppState.js'

// CelesTrak groups the API accepts; "active" is every working satellite (~17k).
const GROUPS = ['stations', 'visual', 'active', 'weather', 'science', 'gps-ops', 'galileo', 'starlink']
const COOLDOWN_MS = 2 * 3_600_000 // CelesTrak allows one download per group every 2 hours

// The two admin sections, as tabs at the top of each.
export function AdminTabs() {
  return (
    <nav className="segmented admin-tabs" aria-label="Admin sections">
      <NavLink to="/admin" end>
        Users
      </NavLink>
      <NavLink to="/admin/catalog">Catalog</NavLink>
    </nav>
  )
}

// /admin/catalog: everything that changes the shared satellite catalog, which only admins may do.
export function AdminCatalogPage() {
  return (
    <section className="page-medium">
      <PageHeader title="Admin" description="Users and their accounts, and the satellite catalog." actions={<AdminTabs />} />
      <div className="card">
        <OrbitData />
      </div>
      <div className="card">
        <AddSatellite />
      </div>
      <div className="card">
        <RemoveSatellite />
      </div>
    </section>
  )
}

function minutesText(ms) {
  const min = Math.ceil(ms / 60_000)
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`
}

// The download in progress, kept outside the component: it keeps going when you leave this page, so coming back
// (from the globe, say) shows it still running, then its result. shortcut: a full reload forgets it; the API then
// answers 409 import_in_progress until it's done, which is shown as the error.
let running = null // { group, promise }

function startImport(group, onSuccess) {
  const promise = api('/satellites/import', { method: 'POST', body: { group } })
  const done = () => running?.promise === promise && (running = null)
  promise.then(() => (done(), onSuccess()), done) // onSuccess once per download, however many pages watch it
  running = { group, promise }
  return running
}

// One row per CelesTrak group: its last import, and an Update button that waits out the 2-hour limit.
function OrbitData() {
  const [imports, setImports] = useState(null)
  const [busy, setBusy] = useState(() => running?.group ?? null) // the group being downloaded
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const { catalogChanged } = useAppState()

  const load = () =>
    api('/admin/stats').then(
      (s) => setImports(Object.fromEntries(s.imports.map((i) => [i.group_name, i]))),
      (e) => setError(e.message),
    )
  function update(group) {
    setError('')
    setMessage('')
    follow(startImport(group, catalogChanged)) // other pages reload the catalog once it's done
  }

  // Shows a download's progress and result on this page, whether it started here or on an earlier visit.
  async function follow({ group, promise }) {
    setBusy(group)
    try {
      const r = await promise
      setMessage(
        `Updated '${r.group}' from CelesTrak: ${formatCount(r.added)} added, ${formatCount(r.updated)} updated, ` +
          `${formatCount(r.unchanged)} unchanged, ${formatCount(r.skipped)} skipped.`,
      )
      await load()
      setNow(Date.now())
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    load()
    if (running) follow(running) // started before you left this page
    const timer = setInterval(() => setNow(Date.now()), 30_000) // keeps "available in …" current
    return () => clearInterval(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, on opening the page

  return (
    <>
      <h3>Orbit data from CelesTrak</h3>
      <p className="muted">
        Each group can be downloaded once every 2 hours. "active" is every working satellite (about 17,000) and takes about a minute.
      </p>
      {message && <p className="notice">{message}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th>Last update</th>
              <th>Added</th>
              <th>Updated</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {GROUPS.map((group) => {
              const last = imports?.[group]
              const wait = last ? new Date(last.fetched_at).getTime() + COOLDOWN_MS - now : 0
              return (
                <tr key={group}>
                  <td>{group}</td>
                  <td className="mono">{last ? formatTime(last.fetched_at) : '—'}</td>
                  <td className="mono">{last ? formatCount(last.added) : '—'}</td>
                  <td className="mono">{last ? formatCount(last.updated) : '—'}</td>
                  <td className="actions">
                    {wait > 0 ? (
                      <span className="muted small">available in {minutesText(wait)}</span>
                    ) : (
                      <button disabled={busy !== null} onClick={() => update(group)}>
                        {busy === group ? 'Downloading…' : 'Update'}
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

const EXAMPLE = `{"OBJECT_NAME": "ISS (ZARYA)", "NORAD_CAT_ID": 25544, "EPOCH": "2026-11-04T21:15:15", "MEAN_MOTION": 15.4918, ...}`

// One satellite from a pasted CelesTrak OMM record (the API accepts that format as is).
function AddSatellite() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const { catalogChanged } = useAppState()

  async function add(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    let body
    try {
      body = parseSatelliteRecord(text) // CelesTrak wraps even one record in [ … ]
    } catch (e) {
      setError(e.message)
      return
    }
    setBusy(true)
    try {
      const sat = await api('/satellites', { method: 'POST', body })
      setMessage(`Added ${sat.OBJECT_NAME} (${sat.NORAD_CAT_ID}).`)
      setText('')
      catalogChanged()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h3>Add a satellite</h3>
      <form className="stack" onSubmit={add}>
        <label>
          One record in CelesTrak's JSON (OMM) format
          <textarea className="mono" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={EXAMPLE} required />
        </label>
        <p>
          <button className="primary" disabled={busy}>
            {busy ? 'Adding…' : 'Add satellite'}
          </button>
        </p>
      </form>
      {message && <p className="notice">{message}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

// Find a satellite and delete it, with two confirmations (the second one swaps its buttons).
function RemoveSatellite() {
  const [search, setSearch] = useState('')
  const [results, setResults] = useState([])
  const [searched, setSearched] = useState('') // the search the results are for
  const [target, setTarget] = useState(null)
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const { satelliteDeleted } = useAppState()

  useEffect(() => {
    const q = search.trim()
    if (!q) return
    let current = true
    api(`/satellites?${new URLSearchParams({ search: q, limit: 10 })}`).then(
      (list) => current && (setResults(list), setSearched(q), setError('')),
      (e) => current && (setResults([]), setSearched(''), setError(e.message)),
    )
    return () => {
      current = false
    }
  }, [search])

  async function remove() {
    setBusy(true)
    setError('')
    try {
      await api(`/satellites/${target.NORAD_CAT_ID}`, { method: 'DELETE' })
      satelliteDeleted(target.NORAD_CAT_ID) // unticks it and reloads watchlists
      setMessage(`Deleted ${target.OBJECT_NAME}.`)
      setResults((list) => list.filter((s) => s.NORAD_CAT_ID !== target.NORAD_CAT_ID))
      setStep(0)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h3>Remove a satellite</h3>
      <label>
        Name or NORAD ID
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={60} />
      </label>
      {message && <p className="notice">{message}</p>}
      {error && step === 0 && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {search.trim() && search.trim() === searched && results.length === 0 && (
        <p className="muted" role="status">
          No satellite matches “{searched}”.
        </p>
      )}
      {search.trim() && results.length > 0 && (
        <ul className="plain-list">
          {results.map((s) => (
            <li key={s.NORAD_CAT_ID}>
              <span>
                {s.OBJECT_NAME} <span className="muted mono">{s.NORAD_CAT_ID}</span>
              </span>
              <button className="danger" onClick={() => (setTarget(s), setStep(1), setMessage(''), setError(''))}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {step === 1 && (
        <ConfirmDialog
          key="ask"
          title={`Delete ${target.OBJECT_NAME}?`}
          confirmLabel="Continue"
          onCancel={() => setStep(0)}
          onConfirm={() => setStep(2)}
        >
          <p>It's also removed from every location's watchlist.</p>
        </ConfirmDialog>
      )}
      {step === 2 && (
        <ConfirmDialog
          key="sure"
          title="Are you sure?"
          confirmLabel="Delete satellite"
          danger
          cancelFirst={false}
          busy={busy}
          onCancel={() => setStep(0)}
          onConfirm={remove}
        >
          <p>
            <b>{target.OBJECT_NAME}</b> will be deleted. Updating its group from CelesTrak brings it back.
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  )
}
