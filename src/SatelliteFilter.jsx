import { formatCount } from './api.js'
import { CONSTELLATIONS, ORBITS, OTHERS } from './satelliteFilter.js'
import { useAppState } from './useAppState.js'

// Which satellites "All satellites" uses, on the globe and the Passes page (one shared, saved setting).
// counts: countRows() of the catalog, or null while it loads; shown: how many satellites the filter lets through.
export default function SatelliteFilter({ counts, shown }) {
  const { satFilter, setSatFilter } = useAppState()
  const toggle = (key, on) =>
    setSatFilter({ hidden: on ? satFilter.hidden.filter((k) => k !== key) : [...satFilter.hidden, key] })
  const box = ({ key, label }) => (
    <label key={key} className="check-label">
      <input type="checkbox" checked={!satFilter.hidden.includes(key)} onChange={(e) => toggle(key, e.target.checked)} />
      {label}
      {counts && <span className="muted">({formatCount(counts[key])})</span>}
    </label>
  )
  return (
    <div className="sat-filter">
      <fieldset>
        <legend>Constellations</legend>
        {[...CONSTELLATIONS, OTHERS].map(box)}
      </fieldset>
      <fieldset>
        <legend>Orbit</legend>
        {ORBITS.map(box)}
      </fieldset>
      {shown != null && <p className="muted small">Showing {formatCount(shown)} satellites</p>}
    </div>
  )
}
