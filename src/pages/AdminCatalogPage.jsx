import { useEffect, useRef, useState } from 'react'
import { NavLink } from 'react-router'
import { api, fetchCelestrakGroup, formatCount, formatTime, parseSatelliteRecord } from '../api.js'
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
        <Problems />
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

// An update has two parts. First this browser downloads the group from CelesTrak (the hosted API's server can't reach
// it) and hands it to the API; that part is kept outside the component, so leaving this page doesn't lose it, and a
// reload asks first. Then the server imports it in the background and remembers the result (see OrbitData).
let handing = null // { group, promise }

const askBeforeLeaving = (event) => event.preventDefault() // the browser's own "Leave site?" question

function startUpdate(group) {
  const promise = fetchCelestrakGroup(group).then((records) => api('/satellites/import', { method: 'POST', body: { group, records } }))
  const done = () => {
    if (handing?.promise !== promise) return
    handing = null
    window.removeEventListener('beforeunload', askBeforeLeaving)
  }
  promise.then(done, done)
  window.addEventListener('beforeunload', askBeforeLeaving)
  handing = { group, promise }
  return handing
}

// One row per CelesTrak group: its last import, and an Update button that waits out the 2-hour limit.
// The server remembers the latest import, so leaving or reloading this page during the import loses nothing: the page
// asks for the status when it opens, then every few seconds while it runs.
function OrbitData() {
  const [imports, setImports] = useState(null)
  const [job, setJob] = useState(null) // the latest import: { group, state: running | done | failed, result, error }
  const [starting, setStarting] = useState(() => handing?.group ?? null) // the group this browser is downloading
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const sawRunning = useRef(false)
  const { catalogChanged } = useAppState()

  const load = () =>
    api('/admin/stats').then(
      (s) => setImports(Object.fromEntries(s.imports.map((i) => [i.group_name, i]))),
      (e) => setError(e.message),
    )
  const loadJob = () => api('/satellites/import').then(setJob, (e) => setError(e.message))

  function update(group) {
    setError('')
    setJob(null)
    follow(startUpdate(group))
  }

  // Waits for this browser's part (started now or on an earlier visit), then the server's status takes over.
  async function follow({ group, promise }) {
    setStarting(group)
    try {
      setJob(await promise)
    } catch (e) {
      setError(e.message) // CelesTrak refused or unreachable, or the API's 409/429
    } finally {
      setStarting(null)
    }
  }

  useEffect(() => {
    load()
    loadJob()
    if (handing) follow(handing)
    const timer = setInterval(() => setNow(Date.now()), 30_000) // keeps "available in …" current
    return () => clearInterval(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, on opening the page

  useEffect(() => {
    if (job?.state === 'running') {
      sawRunning.current = true
      const timer = setTimeout(loadJob, 3000)
      return () => clearTimeout(timer)
    }
    if (job && sawRunning.current) {
      // Finished while this page watched: refresh the table, and the catalog on the other pages.
      // shortcut: one that finishes while no admin page is open only reaches the other pages after a reload.
      sawRunning.current = false
      load()
      setNow(Date.now())
      if (job.state === 'done') catalogChanged()
    }
  }, [job]) // eslint-disable-line react-hooks/exhaustive-deps -- runs when the status changes

  const busy = starting ?? (job?.state === 'running' ? job.group : null) // the group being downloaded
  const r = job?.state === 'done' && job.result
  const message =
    r &&
    `Updated '${r.group}' from CelesTrak: ${formatCount(r.added)} added, ${formatCount(r.updated)} updated, ` +
      `${formatCount(r.unchanged)} unchanged, ${formatCount(r.skipped)} skipped.`

  return (
    <>
      <h3>Orbit data from CelesTrak</h3>
      <p className="muted">
        Each group can be downloaded once every 2 hours. "active" is every working satellite (about 17,000) and takes about a minute.
      </p>
      {message && <p className="notice">{message}</p>}
      {job?.state === 'failed' && (
        <p className="error" role="alert">
          Updating '{job.group}' failed: {job.error.detail}
        </p>
      )}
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

// Satellites users can't see on the globe or in pass predictions, and why. The server checks the whole catalog;
// asked again after the catalog changes (an update, an added or deleted satellite).
function Problems() {
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const { catalogVersion } = useAppState()

  useEffect(() => {
    let current = true
    api('/satellites/problems').then(
      (problems) => current && (setList(problems), setError('')),
      (e) => current && setError(e.message),
    )
    return () => {
      current = false
    }
  }, [catalogVersion])

  return (
    <>
      <h3>Satellites with problems{list && ` (${formatCount(list.length)})`}</h3>
      <p className="muted">
        Pass predictions skip all of these, and the globe leaves out those that can't be located. Updating a satellite's
        group above brings newer orbit data; one that has decayed can be removed below.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!list && !error && <p className="muted">Checking the catalog…</p>}
      {list?.length === 0 && <p className="notice">Every satellite can be located.</p>}
      {list?.length > 0 && (
        <div className="scroll problems">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>NORAD ID</th>
                <th>Orbit data</th>
                <th>Problem</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.NORAD_CAT_ID}>
                  <td>{p.OBJECT_NAME}</td>
                  <td className="mono">{p.NORAD_CAT_ID}</td>
                  <td className="mono" title={formatTime(p.EPOCH)}>
                    {p.orbit_age_days} days old
                  </td>
                  <td>{p.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
