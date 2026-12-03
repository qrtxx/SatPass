// Calls the FastAPI backend at /api: Vite forwards it in development, Vercel online (vercel.json).

// Same limit as the API's passes endpoint (?norad_id= repeated at most 20 times).
export const MAX_SELECTED = 20

// --- Login token -----------------------------------------------------------------
// Kept in localStorage so a reload stays logged in. shortcut: readable by any script on the page (an XSS
// risk); an httpOnly cookie would avoid that but needs CSRF protection and a backend change.
const TOKEN_KEY = 'satpass.token'
let token = readToken()
let unauthorizedHandler = null

function readToken() {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null // storage blocked (e.g. private mode): log in again after a reload
  }
}

export function setToken(value) {
  token = value
  try {
    if (value) localStorage.setItem(TOKEN_KEY, value)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // storage blocked: the token still works until the page is reloaded
  }
}

export const hasToken = () => Boolean(token)

// Called when a request that carried a token gets 401 (expired, or the user was deleted): log out.
export function onUnauthorized(handler) {
  unauthorizedHandler = handler
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  let res
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
  } catch {
    // fetch only throws when no answer came at all (offline, DNS, a dropped connection): its "Failed to fetch" says nothing
    throw new Error("Can't reach the server. Check your internet connection and try again.")
  }
  if (res.status === 204) return { res, data: null }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 && token) unauthorizedHandler?.()
    const error = new Error(errorText(data, res.status))
    error.status = res.status
    error.code = data?.code
    throw error
  }
  return { res, data }
}

export async function api(path, options) {
  return (await request(path, options)).data
}

// A page of a list plus the total number of matches (the API's X-Total-Count header).
export async function apiPage(path) {
  const { res, data } = await request(path)
  return { items: data, total: Number(res.headers.get('X-Total-Count') ?? data.length) }
}

function errorText(data, status) {
  const detail = data?.detail
  // Business rules: {"detail": "...", "code": "..."}
  if (typeof detail === 'string') return detail
  // Pydantic validation: {"detail": [{"loc": ["body", "latitude"], "msg": "..."}]}
  if (Array.isArray(detail)) return detail.map((e) => `${e.loc.at(-1)}: ${e.msg}`).join('; ')
  // No JSON from our API: the host answered for it (502/503/504 while the free server wakes up, or it's down).
  return `The server didn't answer properly (error ${status}). It may be waking up, which takes up to a minute: try again.`
}

export const formatTime = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' })
// Short form for pass tables: "Nov 23, 13:06:53" (no year, 24-hour).
export const formatPassTime = (iso) =>
  new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
export const formatDuration = (s) => `${Math.floor(s / 60)} min ${s % 60} s`
// Time until something starts: "in 2 h 14 min", "in 4 min", or "now". Rounds up, so it never says "in 0 min".
export function formatCountdown(ms) {
  if (ms <= 0) return 'now'
  const minutes = Math.ceil(ms / 60_000)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `in ${m} min`
  return m ? `in ${h} h ${m} min` : `in ${h} h`
}
export const daysSince = (iso) => (Date.now() - new Date(iso).getTime()) / 86_400_000
export const formatCount = (n) => n.toLocaleString()

// The passes API warns once per satellite when its orbit data is a bit old; with several satellites that's a wall
// of near-identical lines, so they become one. Other warnings (e.g. "skipped") stay as they are.
const STALE = /^(.*): orbit data is (\d+) days old, times may be off by a minute or more$/
export function mergeWarnings(warnings) {
  const stale = warnings.map((w) => w.match(STALE)).filter(Boolean)
  if (stale.length < 2) return warnings
  const days = stale.map((m) => Number(m[2]))
  const [lo, hi] = [Math.min(...days), Math.max(...days)]
  const merged =
    `Orbit data is ${lo === hi ? lo : `${lo}–${hi}`} days old for ${stale.length} satellites (${stale.map((m) => m[1]).join(', ')}); ` +
    'times may be off by a minute or more.'
  return [merged, ...warnings.filter((w) => !STALE.test(w))]
}

// The admin's "Add a satellite" box: one OMM record, as an object or as CelesTrak's JSON format gives it, a
// one-element array.
export function parseSatelliteRecord(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error("That isn't valid JSON. Paste one record from CelesTrak's JSON (OMM) format.")
  }
  if (Array.isArray(data)) {
    if (data.length !== 1) throw new Error('Paste one satellite at a time (the list has ' + data.length + ').')
    return data[0]
  }
  return data
}

// One CelesTrak group, downloaded by the browser: CelesTrak allows that (CORS), while the hosted API's server can't reach
// it (its firewall drops the shared cloud address). It answers problems, e.g. too many downloads, as text, not data.
export async function fetchCelestrakGroup(group) {
  let res
  try {
    res = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=json`)
  } catch {
    // Its refusals (e.g. after too many downloads) carry no CORS header, so the browser sees them as this too.
    throw new Error("CelesTrak didn't answer. It may be down, or refusing downloads for a while after too many: try again later.")
  }
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    // not JSON: reported below
  }
  if (res.ok && Array.isArray(data)) return data
  throw new Error(`CelesTrak sent no orbital data (${res.status}): ${text.replace(/<[^>]*>/g, ' ').trim().slice(0, 200)}`)
}
