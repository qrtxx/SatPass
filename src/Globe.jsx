import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import GlobeGL from 'react-globe.gl'
import { Link } from 'react-router'
import { api, formatCount } from './api.js'
import { behindGlobe, nearestIndex } from './globePick.js'
import { formatLat, formatLon } from './orbit.js'
import { orbitRing, positionAt, terminator, toSatrec } from './propagate.js'
import { useAppState } from './useAppState.js'
import { useDetails } from './useDetails.js'
import WatchButton from './WatchButton.jsx'

// The 3D globe, loaded only when the Globe page opens (it brings three.js, about 1 MB).
const EARTH_KM = 6371 // the globe's radius is 1; altitudes are given as a fraction of it

function hasWebGL() {
  const canvas = document.createElement('canvas')
  return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
}

export default function Globe() {
  const [webgl] = useState(hasWebGL)
  if (!webgl)
    return (
      <p>
        Your browser can't draw the 3D globe (WebGL is off or not supported). The <Link to="/satellites">Satellites</Link> page and the
        satellite details show the same positions as text.
      </p>
    )
  return <GlobeView />
}

const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

// Accessors live outside the component: the globe treats a new function (or a new data array) as new data and
// rebuilds that layer, which for ~17,000 satellites is real work. Everything passed to it stays stable between
// the 1-second position ticks unless its contents changed.
const altitudeOf = (d) => d.altKm / EARTH_KM
const showWhenFacing = (el, visible) => (el.style.visibility = visible ? 'visible' : 'hidden')
const NO_PARTICLES = []

function readMap() {
  try {
    return localStorage.getItem('satpass.globeMap') === 'day' ? 'day' : 'night'
  } catch {
    return 'night'
  }
}

function GlobeView() {
  const { selected, observer } = useAppState()
  const { openDetails } = useDetails()
  const [records, setRecords] = useState(() => new Map()) // NORAD ID → { sat, satrec }, fetched once each
  const [now, setNow] = useState(() => Date.now())
  const [ringTime, setRingTime] = useState(() => Date.now())
  const [size, setSize] = useState({ width: 0, height: 0 })
  // What's drawn. The globe's own day/night map is separate from the site's light/dark theme.
  const [showTicked, setShowTicked] = useState(true)
  const [showWatched, setShowWatched] = useState(true)
  const [showLine, setShowLine] = useState(true)
  const [map, setMap] = useState(readMap)
  const all = useAllSatellites()
  const wrapRef = useRef(null)
  const globeRef = useRef(null)
  const pressedAt = useRef(null) // where the pointer went down, to tell a click from a drag of the globe
  const requested = useRef(new Set()) // so a fetch still on its way isn't sent twice
  // The globe's HTML layer matches markers by object and recreates them all when its element function changes, so
  // both stay the same from tick to tick: one object per satellite, moved in place, and one stable function.
  // (Recreated markers would flicker, and a click spanning a recreation would get lost.)
  const [markerData] = useState(() => new Map())
  const open = useRef(openDetails)
  useEffect(() => {
    open.current = openDetails
  }, [openDetails])
  // The element is centred on the satellite's position, so it's a fixed-size circle with the dot in its middle
  // (and a generous invisible area around it to click); the name hangs off to the side.
  const satelliteMarker = useCallback((d) => {
    const el = document.createElement('div')
    el.className = 'globe-sat'
    el.setAttribute('aria-hidden', 'true') // the table under the globe lists the same satellites and links
    el.innerHTML = '<span class="globe-sat-dot"></span><span class="globe-sat-name"></span>'
    el.lastChild.textContent = d.watched ? `★ ${d.name}` : d.name
    el.addEventListener('click', (e) => {
      e.stopPropagation() // handled here, not by the "nearest dot" pick below
      open.current(d.id)
    })
    return el
  }, [])

  const watchlist = useMemo(() => observer?.watchlist ?? [], [observer])
  const wantedIds = useMemo(() => [...new Set([...selected, ...watchlist])], [selected, watchlist])

  // Orbit data for newly ticked or watched satellites.
  useEffect(() => {
    for (const id of wantedIds) {
      if (requested.current.has(id)) continue
      requested.current.add(id)
      api(`/satellites/${id}`).then(
        (sat) => setRecords((prev) => new Map(prev).set(id, { sat, satrec: toSatrec(sat) })),
        () => {}, // a deleted satellite: it just isn't drawn
      )
    }
  }, [wantedIds])

  // Positions every second, rings and the day/night line every minute; paused while the tab is hidden.
  useEffect(() => {
    const tick = setInterval(() => document.visibilityState === 'visible' && setNow(Date.now()), 1000)
    const ring = setInterval(() => document.visibilityState === 'visible' && setRingTime(Date.now()), 60_000)
    return () => (clearInterval(tick), clearInterval(ring))
  }, [])

  useEffect(() => {
    const observerBox = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observerBox.observe(wrapRef.current)
    return () => observerBox.disconnect()
  }, [])

  // Start over the chosen location, without an animated flight.
  useEffect(() => {
    // Further back in a tall, narrow frame (a phone), so the whole globe fits across.
    const altitude = Math.max(2.5, (1.9 * size.height) / (size.width || 1))
    if (size.width) globeRef.current?.pointOfView({ lat: observer?.latitude ?? 0, lng: observer?.longitude ?? 0, altitude }, 0)
  }, [observer?.id, size.width > 0]) // eslint-disable-line react-hooks/exhaustive-deps -- by id: the object is new after every reload of the locations, e.g. after pressing Watch

  function chooseMap(next) {
    setMap(next)
    try {
      localStorage.setItem('satpass.globeMap', next)
    } catch {
      // storage blocked: the choice lasts until the page is reloaded
    }
  }

  // Ticked first, then watched ones that aren't ticked, each drawn once.
  const shownIds = [...(showTicked ? selected : []), ...(showWatched ? watchlist : [])].filter((id, i, ids) => ids.indexOf(id) === i)
  const shown = shownIds.map((id) => records.get(id)).filter(Boolean)
  const positions = shown.map((r) => ({
    id: r.sat.NORAD_CAT_ID,
    name: r.sat.OBJECT_NAME,
    watched: watchlist.includes(r.sat.NORAD_CAT_ID),
    pos: positionAt(r.satrec, new Date(now)),
  }))
  const located = positions.filter((p) => p.pos)
  const lost = positions.length - located.length

  const shownKey = shown.map((r) => r.sat.NORAD_CAT_ID).join(',')
  const rings = useMemo(
    () => shown.map((r) => orbitRing(r.satrec, new Date(ringTime))).filter((ring) => ring.length > 1),
    [shownKey, ringTime], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // Just above the surface (0.001 of Earth's radius), so the line isn't hidden inside the globe.
  const dayNight = useMemo(() => terminator(new Date(ringTime)).map((p) => ({ ...p, altKm: EARTH_KM / 1000 })), [ringTime])

  const accent = color('--accent')
  const warn = color('--warn')
  // Satellites are HTML markers (a dot and the name) at their real height: they always face you and hide behind
  // the globe. (The points layer would draw a column from the ground up.) Keyed by watched too, so the ★ updates.
  const satellites = located.map((p) => {
    const key = `${p.id}:${p.watched}`
    const d = markerData.get(key) ?? { id: p.id, name: p.name, watched: p.watched }
    markerData.set(key, Object.assign(d, p.pos))
    return d
  })
  const muted = color('--muted')
  const { latitude, longitude, name: placeName } = observer ?? {}
  const points = useMemo(() => (placeName ? [{ lat: latitude, lng: longitude, name: placeName }] : []), [latitude, longitude, placeName])
  const paths = useMemo(
    () => [...rings.map((points) => ({ points, color: `${accent}99` })), ...(showLine ? [{ points: dayNight, color: warn }] : [])],
    [rings, dayNight, accent, warn, showLine],
  )
  const pointColor = useCallback(() => warn, [warn])
  const particlesColor = useCallback(() => muted, [muted])
  const particlesData = useMemo(() => (all.particles ? [all.particles] : NO_PARTICLES), [all.particles])

  // Clicking near one of the all-satellites dots opens it: they're a few pixels wide, so the nearest one within
  // 16 px (24 px on touch screens) wins, skipping dots behind the Earth. A drag that rotates the globe isn't a click.
  function pickDot(event) {
    const start = pressedAt.current
    if (!all.particles || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return
    const globe = globeRef.current
    const box = wrapRef.current.getBoundingClientRect()
    const cam = globe.camera().position
    const radius = globe.getGlobeRadius()
    const screen = all.particles.map((p) => {
      const alt = altitudeOf(p)
      if (behindGlobe(cam, globe.getCoords(p.lat, p.lng, alt), radius)) return { x: NaN, y: NaN }
      return globe.getScreenCoords(p.lat, p.lng, alt)
    })
    const coarse = window.matchMedia('(pointer: coarse)').matches
    const i = nearestIndex(screen, event.clientX - box.left, event.clientY - box.top, coarse ? 24 : 16)
    if (i >= 0) openDetails(all.particles[i].id)
  }

  return (
    <>
      <fieldset className="globe-controls">
        <legend className="sr-only">What the globe shows</legend>
        <label className="check-label">
          <input type="checkbox" checked={showTicked} onChange={(e) => setShowTicked(e.target.checked)} />
          Ticked ({selected.size})
        </label>
        {observer && (
          <label className="check-label">
            <input type="checkbox" checked={showWatched} onChange={(e) => setShowWatched(e.target.checked)} />
            Watched from {observer.name} ({watchlist.length})
          </label>
        )}
        <label className="check-label">
          <input type="checkbox" checked={all.on} onChange={(e) => all.setOn(e.target.checked)} />
          All satellites
        </label>
        <label className="check-label">
          <input type="checkbox" checked={showLine} onChange={(e) => setShowLine(e.target.checked)} />
          Day/night line
        </label>
        <span className="segmented" role="group" aria-label="Globe map">
          <button type="button" aria-pressed={map === 'day'} onClick={() => chooseMap('day')}>
            ☀ Day map
          </button>
          <button type="button" aria-pressed={map === 'night'} onClick={() => chooseMap('night')}>
            ☾ Night map
          </button>
        </span>
      </fieldset>
      {all.on && <p className="muted small">{all.status}</p>}
      {selected.size === 0 && watchlist.length === 0 && !all.on && (
        <p className="muted">
          Tick satellites on the <Link to="/satellites">Satellites</Link> page, or watch some with ☆, to see them here.
        </p>
      )}
      {lost > 0 && <p className="warning">{lost} can't be located (orbit data too old, or the satellite has decayed).</p>}
      <div
        className="globe-wrap"
        ref={wrapRef}
        onPointerDown={(e) => (pressedAt.current = { x: e.clientX, y: e.clientY })}
        onClick={pickDot}
      >
        {size.width > 0 && (
          <GlobeGL
            ref={globeRef}
            width={size.width}
            height={size.height}
            backgroundColor="rgba(0,0,0,0)"
            animateIn={false} // no grow-in animation: the globe simply appears (also kind to reduced-motion users)
            globeImageUrl={map === 'day' ? '/textures/earth-day.jpg' : '/textures/earth-night.jpg'}
            pointsData={points}
            pointLat="lat"
            pointLng="lng"
            pointAltitude={0.005}
            pointRadius={0.5}
            pointColor={pointColor}
            pointLabel="name"
            htmlElementsData={satellites}
            htmlLat="lat"
            htmlLng="lng"
            htmlAltitude={altitudeOf}
            htmlElement={satelliteMarker}
            htmlElementVisibilityModifier={showWhenFacing}
            htmlTransitionDuration={0}
            pathsData={paths}
            pathPoints="points"
            pathPointLat="lat"
            pathPointLng="lng"
            pathPointAlt={altitudeOf}
            pathColor="color"
            pathStroke={1.2}
            pathTransitionDuration={0}
            particlesData={particlesData}
            particleLat="lat"
            particleLng="lng"
            particleAltitude={altitudeOf}
            particleLabel="name"
            particlesSize={3}
            particlesSizeAttenuation={false}
            particlesColor={particlesColor}
          />
        )}
      </div>
      <p className="globe-legend muted">
        <span style={{ color: accent }}>●</span> ticked and watched (★) satellites, with their orbits
        {all.on && (
          <>
            {' · '}
            <span style={{ color: muted }}>●</span> every other satellite
          </>
        )}
        {placeName && (
          <>
            {' · '}
            <span style={{ color: warn }}>●</span> {placeName}
          </>
        )}
        {showLine && (
          <>
            {' · '}
            <span style={{ color: warn }}>━</span> day/night line: the edge between the half of Earth in daylight and the half in night
          </>
        )}
      </p>
      {located.length > 0 && (
        <div className="scroll">
          <table>
            <caption className="sr-only">Where the shown satellites are now</caption>
            <thead>
              <tr>
                <th>Satellite</th>
                <th>Latitude</th>
                <th>Longitude</th>
                <th>Altitude</th>
              </tr>
            </thead>
            <tbody>
              {located.map((p) => (
                <tr key={p.id}>
                  <td>
                    <button className="link" onClick={() => openDetails(p.id)}>
                      {p.name}
                    </button>
                    <WatchButton noradId={p.id} name={p.name} />
                  </td>
                  <td className="mono">{formatLat(p.pos.lat)}</td>
                  <td className="mono">{formatLon(p.pos.lng)}</td>
                  <td className="mono">{Math.round(p.pos.altKm)} km</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

// "Show all satellites": downloads every satellite's elements once and propagates them in a Web Worker every 2 s
// (paused while the tab is hidden). Turning it off, or leaving the page, stops the worker.
function useAllSatellites() {
  const [on, setOn] = useState(false)
  const [elements, setElements] = useState(null)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(null) // { ids, names, failed }
  const [positions, setPositions] = useState(null)

  useEffect(() => {
    if (!on || elements) return
    api('/satellites/elements').then(setElements, (e) => setError(e.message))
  }, [on, elements])

  useEffect(() => {
    if (!on || !elements) return
    const worker = new Worker(new URL('./allSatellites.worker.js', import.meta.url), { type: 'module' })
    let logged = false
    let ready = false
    let busy = false // a tick is being computed: don't queue another one behind it (slow phones)
    const tick = () => {
      if (!ready || busy || document.visibilityState !== 'visible') return
      busy = true
      worker.postMessage({ type: 'tick', time: Date.now() })
    }
    worker.onmessage = ({ data: msg }) => {
      if (msg.type === 'loaded') {
        setLoaded(msg)
        ready = true
        tick()
      } else if (msg.type === 'positions') {
        busy = false
        if (!logged) console.info(`All satellites: ${msg.data.length / 3} propagated in ${Math.round(msg.ms)} ms`)
        logged = true
        setPositions(msg.data)
      }
    }
    worker.postMessage({ type: 'load', fields: elements.fields, rows: elements.rows })
    const timer = setInterval(tick, 2000)
    return () => {
      clearInterval(timer)
      worker.terminate()
      setLoaded(null)
      setPositions(null)
    }
  }, [on, elements])

  const particles = useMemo(() => {
    if (!loaded || !positions) return null
    const list = []
    for (let i = 0; i < loaded.ids.length; i++) {
      const lat = positions[i * 3]
      if (Number.isNaN(lat)) continue
      list.push({ id: loaded.ids[i], name: loaded.names[i], lat, lng: positions[i * 3 + 1], altKm: positions[i * 3 + 2] })
    }
    return list
  }, [loaded, positions])

  let status = 'Loading…'
  if (error) status = error
  else if (particles) {
    const lost = loaded.ids.length - particles.length + loaded.failed
    status = `${formatCount(particles.length)} satellites${lost ? ` (${formatCount(lost)} can't be located)` : ''}`
  }
  return { on, setOn, particles: on ? particles : null, status }
}
