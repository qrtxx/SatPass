// Which satellites the globe's "All satellites" layer and the Passes page's "All satellites" use. The internet
// constellations are most of the catalog (Starlink alone about two thirds), so each can be hidden, and so can a
// kind of orbit. The setting is shared by both pages and saved in the browser.
import { orbitClass } from './orbit.js'

export const CONSTELLATIONS = [
  { key: 'starlink', label: 'Starlink', prefix: 'STARLINK' },
  { key: 'oneweb', label: 'OneWeb', prefix: 'ONEWEB' },
  { key: 'kuiper', label: 'Kuiper', prefix: 'KUIPER' },
  { key: 'qianfan', label: 'Qianfan', prefix: 'QIANFAN' },
  { key: 'guowang', label: 'Guowang', prefix: 'HULIANWANG' }, // China's Guowang satellites are named HULIANWANG
]
export const OTHERS = { key: 'other', label: 'Everything else' } // every satellite outside those constellations
export const ORBITS = [
  { key: 'low', label: 'Low' },
  { key: 'medium', label: 'Medium' },
  { key: 'geo', label: 'Geostationary' },
]
const KEYS = new Set([...CONSTELLATIONS, OTHERS, ...ORBITS].map((x) => x.key))

export const DEFAULT_FILTER = { hidden: [] } // the keys of hidden constellations and orbits

export const constellationKey = (name) => CONSTELLATIONS.find((c) => name.startsWith(c.prefix))?.key ?? null
const groupKey = (name) => constellationKey(name) ?? OTHERS.key

// Highly elliptical orbits (e.g. Molniya) count as medium: they spend most of their time far out.
export function orbitKey(sat) {
  const kind = orbitClass(sat)
  return kind === 'LEO' ? 'low' : kind === 'GEO' ? 'geo' : 'medium'
}

export const matches = (filter, sat) =>
  !filter.hidden.includes(orbitKey(sat)) && !filter.hidden.includes(groupKey(sat.OBJECT_NAME))

// The bulk elements' rows ({ fields, rows } from GET /satellites/elements) that the filter lets through.
export function filterRows(filter, fields, rows) {
  if (!filter.hidden.length) return rows
  const toSat = rowReader(fields)
  return rows.filter((row) => matches(filter, toSat(row)))
}

// How many rows are in each constellation and each kind of orbit, for the filter's labels.
export function countRows(fields, rows) {
  const counts = Object.fromEntries([...KEYS].map((k) => [k, 0]))
  const toSat = rowReader(fields)
  for (const row of rows) {
    const sat = toSat(row)
    counts[orbitKey(sat)]++
    counts[groupKey(sat.OBJECT_NAME)]++
  }
  return counts
}

function rowReader(fields) {
  const [name, motion, ecc] = ['OBJECT_NAME', 'MEAN_MOTION', 'ECCENTRICITY'].map((f) => fields.indexOf(f))
  return (row) => ({ OBJECT_NAME: row[name], MEAN_MOTION: row[motion], ECCENTRICITY: row[ecc] })
}

// The saved setting (localStorage text); anything missing, broken or unknown falls back to the default.
export function readFilter(text) {
  try {
    const hidden = JSON.parse(text)?.hidden
    if (Array.isArray(hidden)) return { hidden: hidden.filter((k) => KEYS.has(k)) }
  } catch {
    // broken JSON: the default
  }
  return DEFAULT_FILTER
}

// The catalog search, as the API does it (services/satellites.py): part of the name, any case, or the exact NORAD ID.
// For lists searched in the browser, such as the watched satellites.
export function matchesSearch(sat, query) {
  const q = query.trim()
  if (!q) return true
  return sat.OBJECT_NAME.toLowerCase().includes(q.toLowerCase()) || (/^\d{1,9}$/.test(q) && sat.NORAD_CAT_ID === Number(q))
}
