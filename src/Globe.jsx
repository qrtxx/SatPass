import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import GlobeGL from 'react-globe.gl'
import * as THREE from 'three'
import { Link } from 'react-router'
import { api, formatCount } from './api.js'
import { behindGlobe, cameraAltitude, nearestIndex, refitAltitude } from './globePick.js'
import { azElOf, localFrame, lookDirection, placeDots, toCartesian, zoomSpeedFor } from './globeView.js'
import { formatLat, formatLon, orbitClass } from './orbit.js'
import { compass } from './passScan.js'
import { dateInputValue, earthTurn, hoursOf, orbitRing, positionAt, subsolarPoint, sunTimeFrom, terminator, toSatrec } from './propagate.js'
import { countRows, filterRows, ORBITS, orbitKey } from './satelliteFilter.js'
import SatelliteFilter from './SatelliteFilter.jsx'
import { useAppState } from './useAppState.js'
import { useAuth } from './useAuth.js'
import SatelliteDetails from './SatelliteDetails.jsx'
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

// The globe has its own colours, the same in both site themes: it always sits on dark "space".
const GLOBE_COLORS = {
  place: '#ffcf5a',
  line: '#ffcf5ab3', // 70%
}
// Satellites are coloured by their kind of orbit (orbitKey: the filter's Low, Medium, Geostationary).
const ORBIT_COLORS = { low: '#9af2c4', medium: '#a6d0ff', geo: '#ffa34d' }
const ORBIT_LEGEND = { low: 'low orbit (up to 2,000 km)', medium: 'medium or elliptical orbit', geo: 'geostationary' }
const placeColor = () => GLOBE_COLORS.place
// Satellite size: a multiple of the usual marker and dot size, remembered per user in this browser.
const SIZE = { min: 0.5, max: 3, step: 0.1 }
const sizeKey = (user) => `satpass.satSize.${user?.id ?? 'guest'}`
function readSize(key) {
  try {
    const n = Number(localStorage.getItem(key))
    return n >= SIZE.min && n <= SIZE.max ? n : 1
  } catch {
    return 1
  }
}
// Follow (Planet view): the camera starts this far above the satellite (in Earth radii) and turns around it.
const FOLLOW_DISTANCE = 0.3
// The closest the camera gets to a satellite (globe units; the radius is 100), about 4.5 km. Any nearer and the
// marker vanishes: the HTML layer hides whatever is nearer than the camera's near plane (0.05, globe.gl's).
const SAT_CLOSEST = 0.07
// The all-satellites dots are round pictures in their orbit's colour (without a picture the layer draws squares).
let dotTextures = null
function dotTexture(set) {
  dotTextures ??= Object.fromEntries(
    Object.entries(ORBIT_COLORS).map(([key, color]) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const g = canvas.getContext('2d')
      g.fillStyle = color
      g.arc(32, 32, 31, 0, 2 * Math.PI)
      g.fill()
      const texture = new THREE.CanvasTexture(canvas)
      texture.colorSpace = THREE.SRGBColorSpace // the same colour as the named markers
      return [key, texture]
    }),
  )
  return dotTextures[set.orbit]
}

// Which edge panels are open. Remembered; on a phone they start closed and only one is open at a time.
const PANELS = ['layers', 'map', 'time', 'legend']
const isPhone = () => window.matchMedia('(max-width: 600px)').matches
function readPanels() {
  try {
    const saved = JSON.parse(localStorage.getItem('satpass.globePanels'))
    // A phone has room for one panel: a layout saved on a wider screen keeps only its first open one.
    if (saved && typeof saved === 'object')
      return isPhone() ? Object.fromEntries(PANELS.map((p) => [p, p === PANELS.find((q) => saved[q])])) : saved
  } catch {
    // nothing saved, or storage blocked
  }
  return Object.fromEntries(PANELS.map((p) => [p, !isPhone()]))
}

// Accessors live outside the component: the globe treats a new function (or a new data array) as new data and
// rebuilds that layer, which for ~17,000 satellites is real work. Everything passed to it stays stable between
// the 1-second position ticks unless its contents changed.
const altitudeOf = (d) => d.altKm / EARTH_KM
// The camera views. Planet (the default, not remembered) orbits the Earth's centre; "Over my location" orbits the
// location; "My sky" stands on it and looks around.
const VIEWS = [
  ['planet', 'Planet'],
  ['location', 'Over my location'],
  ['sky', 'My sky'],
]
const SKY_START = { az: 180, el: 45 } // facing south, halfway up: the horizon and the sky above it
const SKY_FOV = 75 // degrees: wider than the globe's own camera, more sky on screen
const SKY_HEIGHT = 0.002 // the camera above the ground, in globe radii (about 13 km: the near plane needs a little)
const OVER_DISTANCE = 0.4 // "Over my location" starts this far away (globe radii, about 2,500 km), from the south
const Y_UP = new THREE.Vector3(0, 1, 0)
const showWhenFacing = (el, visible) => (el.style.visibility = visible ? 'visible' : 'hidden')
const NO_PARTICLES = []
const NO_POINTS = []

// The Earth's surface, drawn by our own material so it can show day and night together:
//   mode 0 "Real time": the daytime map lit by the Sun's angle (low sun = darker, a warm twilight band, a glint on
//                       water), and the city-lights night map where the Sun is below the horizon;
//   mode 1 "All day" / 2 "All night": one map everywhere, with the night half darkened when `shade` is on.
// A blue haze along the edge is brighter on the day side, like the atmosphere seen from space.
// Computed per pixel on the graphics card from the direction of the Sun (world coordinates, like getCoords()).
const MODES = { realtime: 0, day: 1, night: 2 }
function makeEarthMaterial() {
  const loader = new THREE.TextureLoader()
  return new THREE.ShaderMaterial({
    uniforms: {
      dayMap: { value: loader.load('/textures/earth-day.jpg') },
      nightMap: { value: loader.load('/textures/earth-night.jpg') },
      waterMap: { value: loader.load('/textures/earth-water.png') }, // white = water
      sun: { value: new THREE.Vector3(1, 0, 0) },
      mode: { value: 0 },
      shade: { value: 1 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vNormal = normalize((modelMatrix * vec4(position, 0.0)).xyz); // world space: the globe mesh is rotated
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D dayMap;
      uniform sampler2D nightMap;
      uniform sampler2D waterMap;
      uniform vec3 sun;
      uniform int mode;
      uniform float shade;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorld;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 view = normalize(cameraPosition - vWorld);
        float facing = dot(n, sun);                                  // 1 under the Sun, 0 on the line, -1 opposite
        float lit = clamp(facing, 0.0, 1.0);
        float dark = 1.0 - smoothstep(-0.15, 0.05, facing);                // the Sun below the horizon (city lights on)
        float twilight = smoothstep(-0.12, 0.02, facing) * (1.0 - smoothstep(0.02, 0.2, facing));
        vec3 day = texture2D(dayMap, vUv).rgb;
        vec3 night = texture2D(nightMap, vUv).rgb;
        float water = texture2D(waterMap, vUv).r;
        float glint = pow(max(dot(reflect(-sun, n), view), 0.0), 30.0) * 0.35 * water * step(0.0, facing);
        vec3 sunlit = day * (0.18 + 0.82 * lit) + glint + vec3(1.0, 0.55, 0.3) * twilight * 0.18;
        vec3 color;
        if (mode == 0) color = mix(sunlit, night * 1.15, dark);
        else if (mode == 1) color = mix(day, day * (0.25 + 0.75 * smoothstep(-0.08, 0.15, facing)), shade);
        else color = night * mix(1.0 - 0.55 * shade, 1.0, smoothstep(-0.08, 0.08, facing));
        float rim = pow(1.0 - max(dot(n, view), 0.0), 3.0);
        color += vec3(0.35, 0.55, 1.0) * rim * (0.12 + 0.5 * lit);    // atmosphere haze, brighter on the day side
        gl_FragColor = vec4(color, 1.0);
      }`,
  })
}

function readMap() {
  try {
    const saved = localStorage.getItem('satpass.globeMap')
    return saved in MODES ? saved : 'realtime'
  } catch {
    return 'realtime'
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
  const [showLine, setShowLine] = useState(() => readMap() === 'realtime') // see chooseMap
  const [map, setMap] = useState(readMap)
  const [panels, setPanels] = useState(readPanels)
  const [listOpen, setListOpenState] = useState(false)
  const listButton = useRef(null)
  const setListOpen = (value) =>
    setListOpenState((was) => {
      const next = typeof value === 'function' ? value(was) : value
      if (was && !next) setTimeout(() => listButton.current?.focus()) // back where the user was, not lost on <body>
      return next
    })
  const { detailsId, closeDetails } = useDetails()
  const app = useAppState()
  const all = useAllSatellites(app.satFilter)
  const wrapRef = useRef(null)
  const globeRef = useRef(null)
  const pressedAt = useRef(null) // where the pointer went down, to tell a click from a drag of the globe
  const [view, setView] = useState('planet')
  const { user } = useAuth()
  const [size_, setSizeState] = useState(() => ({ key: sizeKey(user), value: readSize(sizeKey(user)) }))
  if (size_.key !== sizeKey(user)) setSizeState({ key: sizeKey(user), value: readSize(sizeKey(user)) }) // another user logged in
  const satSize = size_.value
  function setSatSize(value) {
    setSizeState({ key: size_.key, value })
    try {
      if (value === 1) localStorage.removeItem(size_.key)
      else localStorage.setItem(size_.key, String(value))
    } catch {
      // storage blocked: remembered until the page is reloaded
    }
  }
  const [followId, setFollowId] = useState(null) // the satellite the camera follows (off by default, per satellite)
  // The camera outside React: the view, the point the orbit turns around (null: the Earth's centre), the location's
  // directions, where My sky looks, and the globe's own settings to put back on the way out.
  const cam = useRef({ view: 'planet', target: null, frame: null, sky: { ...SKY_START }, saved: null })
  const skyLabel = useRef(null)
  const pointer = useRef(null) // the cursor's last position over the globe, for the hover highlight
  const [hovered, setHovered] = useState(null) // { id, name, x, y }: the dot under the cursor, highlighted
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
    el.className = d.selected ? 'globe-sat selected' : 'globe-sat'
    el.dataset.id = d.id // for the hover tooltip
    el.setAttribute('aria-hidden', 'true') // the table under the globe lists the same satellites and links
    el.style.setProperty('--orbit', ORBIT_COLORS[d.orbit])
    el.innerHTML = '<span class="globe-sat-dot"></span><span class="globe-sat-name"></span>'
    el.lastChild.textContent = d.watched ? `★ ${d.name}` : d.name
    el.addEventListener('click', (e) => {
      e.stopPropagation() // handled here, not by the "nearest dot" pick below
      open.current(d.id)
    })
    // The marker sits over the canvas, so a wheel turned over it would never reach the camera controls (and
    // zooming stopped dead whenever the pointer was on a satellite, as it is right after one is centred).
    // Over a satellite, a notch goes a fifth of the way to it (stopping SAT_CLOSEST short): the usual fifth of the
    // height above the Earth flew straight past a far one (MMS 1: 770 units off, notches of 450).
    el.addEventListener('wheel', (e) => {
      e.preventDefault()
      const globe = globeRef.current
      if (!globe) return
      const controls = globe.controls()
      const camera = globe.camera()
      const obj = d.__threeObjHtml
      if (obj && controls.zoomToCursor) {
        const toTarget = camera.position.distanceTo(controls.target)
        const toSat = camera.position.distanceTo(obj.getWorldPosition(new THREE.Vector3()))
        const stop = e.deltaY < 0 ? SAT_CLOSEST : 0 // zooming out from right next to it still works
        controls.zoomSpeed = zoomSpeedFor(toTarget, Math.min(Math.max(toTarget - toSat + stop, 0), toTarget))
      }
      globe.renderer().domElement.dispatchEvent(new WheelEvent('wheel', e))
    }, { passive: false })
    return el
  }, [])

  const watchlist = useMemo(() => observer?.watchlist ?? [], [observer])
  const wantedIds = useMemo(
    () => [...new Set([...selected, ...watchlist, ...(detailsId ? [detailsId] : [])])],
    [selected, watchlist, detailsId],
  )

  // Orbit data for newly ticked or watched satellites.
  useEffect(() => {
    for (const id of wantedIds) {
      if (requested.current.has(id)) continue
      requested.current.add(id)
      api(`/satellites/${id}`).then(
        (sat) => setRecords((prev) => new Map(prev).set(id, { sat, satrec: toSatrec(sat) })),
        () => requested.current.delete(id), // not drawn for now; asked again when the selection next changes
      )
    }
  }, [wantedIds])

  // Positions every second, rings and the day/night line every minute; paused while the tab is hidden, and brought
  // up to date at once when it's shown again (rings drawn hours ago would sit off their satellites).
  useEffect(() => {
    const tick = setInterval(() => document.visibilityState === 'visible' && setNow(Date.now()), 1000)
    const ring = setInterval(() => document.visibilityState === 'visible' && setRingTime(Date.now()), 60_000)
    const back = () => document.visibilityState === 'visible' && (setNow(Date.now()), setRingTime(Date.now()))
    document.addEventListener('visibilitychange', back)
    return () => (clearInterval(tick), clearInterval(ring), document.removeEventListener('visibilitychange', back))
  }, [])

  useEffect(() => {
    const observerBox = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observerBox.observe(wrapRef.current)
    return () => observerBox.disconnect()
  }, [])

  // Centred on the chosen location, the whole globe filling 80% of the frame's shorter side. On opening, without an
  // animated flight; the Recenter button flies there (unless the user prefers reduced motion).
  function recenter(ms) {
    const globe = globeRef.current
    if (!globe || !size.width) return
    if (cam.current.view !== 'planet') return applyView(cam.current.view, true)
    if (cam.current.target) return followTo(satPoint(opened, new Date()), true) // following: back above the satellite
    const altitude = cameraAltitude(size.width, size.height, 0.8, globe.camera().fov)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    globe.pointOfView({ lat: observer?.latitude ?? 0, lng: observer?.longitude ?? 0, altitude }, reduce ? 0 : ms)
  }
  // Not while centred on an opened satellite: locations that finish loading after it would pull the view away.
  const centredOn = useRef(null) // the opened satellite the view was centred on
  useEffect(() => void (centredOn.current || recenter(0)), [observer?.id, size.width > 0]) // eslint-disable-line react-hooks/exhaustive-deps -- by id: the object is new after every reload of the locations, e.g. after pressing Watch
  // An opened satellite (a link from Passes or Tonight, the list, a dot) is centred once, where it is now, keeping
  // the zoom. Its orbit data may arrive after the info box opens, so this waits for it. Arriving with one open, the
  // view jumps there: a flight would be cut short by the refit below while the page is still settling.
  const opened = detailsId ? records.get(detailsId) : null
  // Follow: the camera turns around the open satellite and moves along with it, in Planet view (ticking it in the
  // other views switches to Planet; choosing another view turns it off).
  const following = followId !== null && followId === detailsId && view === 'planet'
  useEffect(() => {
    if (!following) unfollow()
  }, [following]) // eslint-disable-line react-hooks/exhaustive-deps -- before the centring below, which needs the Earth's centre back
  const arrivedWith = useRef(detailsId) // the satellite the page opened with, until it's centred
  useEffect(() => {
    const globe = globeRef.current
    if (!detailsId) return void (centredOn.current = null)
    if (!globe || !size.width || !opened || centredOn.current === detailsId) return
    const pos = positionAt(opened.satrec, new Date())
    if (!pos) return
    centredOn.current = detailsId
    if (cam.current.view === 'sky') return lookTowards(globe.getCoords(pos.lat, pos.lng, altitudeOf(pos)))
    if (cam.current.view !== 'planet') return
    const fly = detailsId !== arrivedWith.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    arrivedWith.current = null
    // Keeping the zoom, unless the satellite is about as high as the camera or higher (a far orbit, such as MMS's
    // 28 Earth radii): then the camera goes out beyond it, so it's in front of the Earth rather than behind you.
    const current = globe.pointOfView().altitude
    const satAlt = altitudeOf(pos)
    const altitude = current > satAlt * 1.4 ? current : satAlt * 1.5 + 0.3
    globe.pointOfView({ lat: pos.lat, lng: pos.lng, altitude }, fly ? 800 : 0)
  }, [detailsId, opened, size.width])
  // When the frame changes shape (window resized, phone rotated), keep the globe fitted and the user's zoom.
  const lastSize = useRef(null)
  useEffect(() => {
    const globe = globeRef.current
    const before = lastSize.current
    lastSize.current = size
    if (!globe || !before?.width || !size.width || (before.width === size.width && before.height === size.height)) return
    if (cam.current.view !== 'planet' || cam.current.target) return // those views (and Follow) keep their own distance
    const pov = globe.pointOfView()
    globe.pointOfView({ ...pov, altitude: refitAltitude(pov.altitude, before, size, 0.8, globe.camera().fov) }, 0)
  }, [size])

  // The globe's camera control (three.js OrbitControls) turns around the Earth's centre: on every move globe.gl puts
  // its target back there. This runs after that: it puts back the location or the followed satellite, caps the drag
  // speed (globe.gl lets it grow without limit as you zoom out), and sets the zoom so that every wheel notch is the
  // same share of the way in (globe.gl's slows down as you get close).
  useEffect(() => {
    const globe = globeRef.current
    if (!globe) return
    const controls = globe.controls()
    const onChange = () => {
      const { view: v, target } = cam.current
      if (target) controls.target.copy(target)
      const alt = globe.pointOfView().altitude
      const close = v === 'location' || (v === 'planet' && target) // turning around a place or a followed satellite
      controls.rotateSpeed = close ? 0.4 : Math.min(alt * 0.3, 0.8)
      const camera = globe.camera()
      const radius = globe.getGlobeRadius()
      controls.zoomSpeed = zoomSpeedFor(camera.position.distanceTo(controls.target), close ? 0 : radius)
      // Turning around a satellite can swing the camera into the Earth: it stops at the surface instead.
      const floor = radius * 1.005
      if (v === 'planet' && target && camera.position.length() < floor) camera.position.setLength(floor)
    }
    controls.addEventListener('change', onChange)
    return () => controls.removeEventListener('change', onChange)
  }, [size.width > 0]) // eslint-disable-line react-hooks/exhaustive-deps -- once the globe exists

  // Sets the camera up for a view at the chosen location. reset: back to the view's starting position.
  function applyView(next, reset = false) {
    const globe = globeRef.current
    if (!globe || !size.width) return
    const controls = globe.controls()
    const camera = globe.camera()
    const c = cam.current
    c.saved ??= { fov: camera.fov, minDistance: controls.minDistance }
    if (next !== 'planet' && !observer) next = 'planet' // both need a location
    if (reset) c.sky = { ...SKY_START }
    c.view = next
    // "Up" for the camera and for the control's limits: the location's zenith, or the Earth's axis. The control
    // keeps its own copy, made when it was created (_quat), so that is updated too.
    const frame = next === 'planet' ? null : localFrame(globe.getCoords, observer.latitude, observer.longitude)
    const up = frame ? frame.up : Y_UP
    camera.up.copy(up)
    controls._quat.setFromUnitVectors(up, Y_UP)
    controls._quatInverse.copy(controls._quat).invert()
    c.frame = frame
    controls.enabled = next !== 'sky' // My sky is turned by dragging, below
    controls.zoomToCursor = next === 'planet'
    controls.minDistance = next === 'location' ? 2 : c.saved.minDistance // near the place, not one radius away
    controls.maxPolarAngle = next === 'location' ? 80 * (Math.PI / 180) : Math.PI // stays above the horizon
    camera.fov = next === 'sky' ? SKY_FOV : c.saved.fov
    camera.updateProjectionMatrix()
    if (next === 'planet') {
      c.target = null
      controls.target.set(0, 0, 0)
      const altitude = cameraAltitude(size.width, size.height, 0.8, camera.fov)
      globe.pointOfView({ lat: observer?.latitude ?? 0, lng: observer?.longitude ?? 0, altitude }, 0)
    } else if (next === 'location') {
      c.target = frame.p.clone()
      const from = lookDirection(frame, 180, 50).multiplyScalar(OVER_DISTANCE * globe.getGlobeRadius())
      camera.position.copy(frame.p).add(from)
      controls.target.copy(c.target)
      camera.lookAt(c.target)
      controls.dispatchEvent({ type: 'change' }) // tells the globe where the camera is, for hiding what's behind it
    } else {
      c.target = null
      camera.position.copy(frame.p).addScaledVector(frame.up, SKY_HEIGHT * globe.getGlobeRadius())
      look()
    }
  }

  // My sky: points the camera at cam.sky and says where it's looking.
  function look() {
    const globe = globeRef.current
    const { frame, sky } = cam.current
    if (!globe || !frame) return // the globe isn't there yet
    const camera = globe.camera()
    camera.lookAt(camera.position.clone().add(lookDirection(frame, sky.az, sky.el)))
    globe.controls().dispatchEvent({ type: 'change' })
    if (skyLabel.current) skyLabel.current.textContent = `Looking ${compass(sky.az)}, ${Math.round(sky.el)}° up · drag to look around`
  }

  // My sky: turns towards a point (an opened satellite) if it's above the horizon.
  function lookTowards(point) {
    const camera = globeRef.current.camera()
    const { az, el } = azElOf(cam.current.frame, new THREE.Vector3(point.x, point.y, point.z).sub(camera.position))
    if (el <= 0) return
    cam.current.sky = { az, el }
    look()
  }

  // My sky: dragging moves the sky with the pointer, so a drag across the screen turns by about the field of view.
  // (Measured from the last position: touch events may not report movementX.)
  const lastDrag = useRef(null)
  function dragSky(event) {
    const last = lastDrag.current
    lastDrag.current = event.buttons & 1 ? { x: event.clientX, y: event.clientY } : null
    if (cam.current.view !== 'sky' || !last || !lastDrag.current) return
    const perPixel = SKY_FOV / size.height
    const sky = cam.current.sky
    sky.az = (((sky.az - (event.clientX - last.x) * perPixel) % 360) + 360) % 360
    sky.el = Math.max(-10, Math.min(89.5, sky.el + (event.clientY - last.y) * perPixel))
    look()
  }
  useEffect(() => {
    if (view === 'sky') look() // the label exists only from this render on
  }, [view]) // eslint-disable-line react-hooks/exhaustive-deps

  // Where a satellite is in the globe's 3D space, or null if it can't be located.
  function satPoint(record, time) {
    const globe = globeRef.current
    const pos = record && globe ? positionAt(record.satrec, time) : null
    if (!pos) return null
    const p = globe.getCoords(pos.lat, pos.lng, altitudeOf(pos))
    return new THREE.Vector3(p.x, p.y, p.z)
  }

  // Planet view: makes the satellite at point the centre the camera turns around. Starting (or restart), the camera
  // goes just above it, looking down at it with the Earth behind; after that it moves as far as the satellite did,
  // so it keeps the angle and distance the user turned and zoomed to.
  function followTo(point, restart = false) {
    const globe = globeRef.current
    if (!globe || !point || cam.current.view !== 'planet') return
    const controls = globe.controls()
    const camera = globe.camera()
    const c = cam.current
    c.saved ??= { fov: camera.fov, minDistance: controls.minDistance }
    if (c.target && !restart) camera.position.add(point.clone().sub(c.target))
    else camera.position.copy(point).addScaledVector(point.clone().normalize(), FOLLOW_DISTANCE * globe.getGlobeRadius())
    c.target = point
    controls.minDistance = SAT_CLOSEST // right up to the satellite
    controls.zoomToCursor = false // zooms towards the satellite
    controls.target.copy(point)
    camera.lookAt(point)
    controls.dispatchEvent({ type: 'change' })
  }

  // Planet view, Follow off: the camera turns around the Earth's centre again, from where it is.
  function unfollow() {
    const globe = globeRef.current
    const c = cam.current
    if (!globe || c.view !== 'planet' || !c.target) return
    const controls = globe.controls()
    const camera = globe.camera()
    c.target = null
    controls.minDistance = c.saved.minDistance
    controls.zoomToCursor = true
    controls.target.set(0, 0, 0)
    if (camera.position.length() < controls.minDistance) camera.position.setLength(controls.minDistance)
    camera.lookAt(0, 0, 0)
    controls.dispatchEvent({ type: 'change' })
  }

  // Smooth motion. React redraws the satellites once a second (the small dots every 2 s); in between, every frame
  // moves the named markers to where their satellites are now, the small dots along their way to their next
  // positions, and the camera along with a followed satellite.
  const live = useRef({ following: false, opened: null, particlesData: NO_PARTICLES, paths: [], ringTime: Date.now() })
  useEffect(() => {
    let raf = 0
    const step = () => {
      raf = requestAnimationFrame(step)
      const globe = globeRef.current
      if (!globe) return
      const time = new Date()
      for (const d of markerData.values()) {
        const obj = d.__threeObjHtml // the marker's 3D object, which three-globe keeps on its data
        const pos = obj && positionAt(d.satrec, time)
        if (pos) Object.assign(obj.position, globe.getCoords(pos.lat, pos.lng, altitudeOf(pos)))
      }
      const { following: follow, opened: rec, particlesData: sets, paths: lines, ringTime: drawnAt } = live.current
      // The orbit rings are drawn once a minute with the Earth as it was then; turned with it since, so the
      // satellites stay on them. (The Earth's axis is the globe's y axis.)
      const turn = -earthTurn(new Date(drawnAt), time)
      for (const line of lines) if (line.ring && line.__threeObjPath) line.__threeObjPath.rotation.y = turn
      if (follow) followTo(satPoint(rec, time))
      for (const set of sets) {
        const dots = set.__threeObjParticles // likewise for each set of dots
        if (dots && dots.material.depthWrite) {
          // Far away, overlapping dots are nearly the same distance off and the depth buffer can't tell them
          // apart, so which one shows changed from frame to frame (flicker). They now just paint in order, after
          // the globe, which still hides the ones behind it.
          dots.material.depthWrite = false
          dots.renderOrder = 1
        }
        const attr = dots?.geometry.attributes.position
        if (!attr || attr.count !== set.length) continue
        placeDots(set, set.t0, set.t1, time.getTime(), attr.array)
        attr.needsUpdate = true
      }
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- one loop; it reads the current values from live

  function chooseView(next) {
    if (!globeRef.current || !size.width) return // not before the globe is drawn: it sets the camera up
    if (next !== 'planet') setFollowId(null)
    setView(next)
    applyView(next, true)
  }

  function togglePanel(name) {
    setPanels((prev) => {
      const next = isPhone() && !prev[name] ? Object.fromEntries(PANELS.map((p) => [p, false])) : { ...prev }
      next[name] = !prev[name]
      try {
        localStorage.setItem('satpass.globePanels', JSON.stringify(next))
      } catch {
        // storage blocked: remembered until the page is reloaded
      }
      return next
    })
  }

  // Escape closes the satellite's info box first (it lies on top of the list), then the list drawer.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      if (detailsId) closeDetails()
      else if (listOpen) setListOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [listOpen, detailsId, closeDetails])

  // Closing the info box puts focus back where it was opened from (a name in the list, say), not on <body>.
  // A layout effect: it must see the focus before the info box moves it to its own heading.
  const opener = useRef(null)
  useLayoutEffect(() => {
    if (detailsId) {
      opener.current ??= document.activeElement
      return
    }
    const from = opener.current
    opener.current = null
    if (from?.isConnected && from !== document.body) from.focus({ preventScroll: true })
  }, [detailsId])

  // All day and All night show one map everywhere, so the day/night shading is turned off with them (it can be
  // ticked again); Real time turns it back on.
  function chooseMap(next) {
    setMap(next)
    setShowLine(next === 'realtime')
    try {
      localStorage.setItem('satpass.globeMap', next)
    } catch {
      // storage blocked: the choice lasts until the page is reloaded
    }
  }

  // Ticked first, then watched ones that aren't ticked, then the selected one (its info box is open), each once.
  const shownIds = [...(showTicked ? selected : []), ...(showWatched ? watchlist : []), ...(detailsId ? [detailsId] : [])].filter(
    (id, i, ids) => ids.indexOf(id) === i,
  )
  const shown = shownIds.map((id) => records.get(id)).filter(Boolean)
  const positions = shown.map((r) => ({
    id: r.sat.NORAD_CAT_ID,
    name: r.sat.OBJECT_NAME,
    watched: watchlist.includes(r.sat.NORAD_CAT_ID),
    orbit: orbitKey(r.sat),
    satrec: r.satrec,
    pos: positionAt(r.satrec, new Date(now)),
  }))
  const located = positions.filter((p) => p.pos)
  const lost = positions.length - located.length

  const shownKey = shown.map((r) => r.sat.NORAD_CAT_ID).join(',')
  const rings = useMemo(
    () =>
      shown
        .map((r) => ({ ring: true, points: orbitRing(r.satrec, new Date(ringTime)), color: `${ORBIT_COLORS[orbitKey(r.sat)]}99` })) // 60%
        .filter((ring) => ring.points.length > 1),
    [shownKey, ringTime], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // The Sun's time: now, or a moment chosen in the Time panel, or one that ▶ moves an hour a second. Only day and
  // night follow it: the satellites always stay at the real time (their orbit data can't be pushed months away).
  const [fixedSun, setFixedSun] = useState(null) // a Date, or null for "now"
  const [playing, setPlaying] = useState(false)
  const sunTime = useMemo(() => fixedSun ?? new Date(ringTime), [fixedSun, ringTime])
  const reduceMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setFixedSun((t) => new Date((t ?? new Date()).getTime() + 3_600_000))
    }, 1000)
    return () => clearInterval(timer)
  }, [playing])
  const dayNight = useMemo(() => terminator(sunTime).map((p) => ({ ...p, altKm: (3 * EARTH_KM) / 1000 })), [sunTime])

  const [earth] = useState(makeEarthMaterial)
  useEffect(
    () => () => (
      earth.dispose(),
      earth.uniforms.dayMap.value.dispose(),
      earth.uniforms.nightMap.value.dispose(),
      earth.uniforms.waterMap.value.dispose()
    ),
    [earth],
  )
  useEffect(() => {
    const globe = globeRef.current
    if (!globe || !size.width) return
    const sun = subsolarPoint(sunTime)
    const { x, y, z } = globe.getCoords(sun.lat, sun.lng, 0)
    earth.uniforms.sun.value.set(x, y, z).normalize()
    earth.uniforms.mode.value = MODES[map]
    earth.uniforms.shade.value = showLine ? 1 : 0
  }, [earth, sunTime, map, showLine, size.width])

  // Satellites are HTML markers (a dot and the name) at their real height: they always face you and hide behind
  // the globe. (The points layer would draw a column from the ground up.) Keyed by watched too, so the ★ updates.
  const satellites = located.map((p) => {
    const isSelected = p.id === detailsId
    const key = `${p.id}:${p.watched}:${isSelected}` // a new marker when its ★ or selection changes
    const d = markerData.get(key) ?? { id: p.id, name: p.name, watched: p.watched, selected: isSelected, orbit: p.orbit }
    markerData.set(key, Object.assign(d, p.pos, { satrec: p.satrec })) // satrec: moved every frame, below
    return d
  })
  if (markerData.size > satellites.length) {
    // forget markers no longer shown (unticked, unwatched, a changed ★), so the map doesn't grow forever
    const keep = new Set(satellites)
    for (const [key, d] of markerData) if (!keep.has(d)) markerData.delete(key)
  }
  const { latitude, longitude, name: placeName } = observer ?? {}
  const points = useMemo(() => (placeName ? [{ lat: latitude, lng: longitude, name: placeName }] : []), [latitude, longitude, placeName])
  const paths = useMemo(
    () => [
      ...rings,
      ...(showLine ? [{ points: dayNight, color: GLOBE_COLORS.line }] : []),
    ],
    [rings, dayNight, showLine],
  )
  // One set of dots per kind of orbit, each set in its colour (the layer colours whole sets).
  const particlesData = useMemo(() => {
    if (!all.particles) return NO_PARTICLES
    const { t0, t1 } = all.particles // the time span the dots move over (see useAllSatellites)
    const sets = ORBITS.map(({ key }) => Object.assign([], { orbit: key, t0, t1 }))
    const index = Object.fromEntries(ORBITS.map(({ key }, i) => [key, i]))
    for (const p of all.particles) sets[index[p.orbit]].push(p)
    return sets
  }, [all.particles])
  useEffect(() => {
    live.current = { following, opened, particlesData, paths, ringTime } // for the frame loop above
  })

  // The all-satellites dots are a few pixels wide, so the one nearest the cursor within 16 px (24 px on touch
  // screens) counts as pointed at, skipping dots behind the Earth: it's highlighted on hover and opened on click.
  function dotAt(clientX, clientY) {
    const globe = globeRef.current
    if (!all.particles || !globe) return null
    const box = wrapRef.current.getBoundingClientRect()
    const cam = globe.camera().position
    const radius = globe.getGlobeRadius()
    const screen = all.particles.map((p) => {
      const alt = altitudeOf(p)
      if (behindGlobe(cam, globe.getCoords(p.lat, p.lng, alt), radius)) return { x: NaN, y: NaN }
      return globe.getScreenCoords(p.lat, p.lng, alt)
    })
    const coarse = window.matchMedia('(pointer: coarse)').matches
    const i = nearestIndex(screen, clientX - box.left, clientY - box.top, coarse ? 24 : 16)
    const p = all.particles[i]
    return i < 0 ? null : { id: p.id, name: p.name, pos: { lat: p.lat, lng: p.lng, altKm: p.altKm }, x: screen[i].x, y: screen[i].y }
  }

  function pickDot(event) {
    const start = pressedAt.current
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return // a drag, not a click
    const dot = dotAt(event.clientX, event.clientY)
    if (dot) openDetails(dot.id)
  }

  // Hover: at most once per animation frame, and again when the dots move (every 2 s) under a still cursor.
  const frame = useRef(0)
  function hover(event) {
    // Not while a button is held (dragging the globe): measuring 17,000 dots every frame would stutter the drag.
    pointer.current = event.pointerType === 'mouse' && event.buttons === 0 ? { x: event.clientX, y: event.clientY } : null
    if (!frame.current) frame.current = requestAnimationFrame(updateHover)
  }
  function updateHover() {
    frame.current = 0
    const at = pointer.current
    if (!at) return setHovered(null)
    // Over a ticked/watched marker: its tooltip. Otherwise the nearest of the small dots, if any.
    const marker = document.elementFromPoint(at.x, at.y)?.closest('.globe-sat')
    if (marker) {
      const box = wrapRef.current.getBoundingClientRect()
      const r = marker.getBoundingClientRect()
      const id = Number(marker.dataset.id)
      const p = located.find((l) => l.id === id)
      return setHovered(
        p ? { id, name: p.name, pos: p.pos, x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top, marker: true } : null,
      )
    }
    setHovered(dotAt(at.x, at.y))
  }
  useEffect(updateHover, [all.particles]) // eslint-disable-line react-hooks/exhaustive-deps
  // A marker's tooltip follows it as it moves each second, under a still cursor too.
  useEffect(() => {
    if (hovered?.marker) updateHover()
  }, [now]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const hint = selected.size === 0 && watchlist.length === 0 && !all.on
  return (
    <div className="globe-stage-inner">
      <div
        className="globe-wrap"
        ref={wrapRef}
        onPointerDown={(e) => (pressedAt.current = lastDrag.current = { x: e.clientX, y: e.clientY })}
        onClick={pickDot}
        onPointerMove={(e) => (dragSky(e), hover(e))}
        onPointerLeave={() => ((pointer.current = null), setHovered(null))}
        style={{ '--sat-size': satSize, cursor: hovered ? 'pointer' : undefined }}
      >
        {hovered && (
          // Drawn over the globe, not as a globe layer: changing a 17,000-point layer on every mouse move is slow.
          <span
            // flipped to the other side near the right or bottom edge, so it isn't cut off
            className={`globe-hover${hovered.x > size.width - 230 ? ' flip-x' : ''}${hovered.y > size.height - 120 ? ' flip-y' : ''}`}
            style={{ left: hovered.x, top: hovered.y }}
            aria-hidden="true"
          >
            {!hovered.marker && <span className="globe-hover-dot" />}
            <SatelliteTooltip hovered={hovered} sat={records.get(hovered.id)?.sat ?? all.lookup(hovered.id)} />
          </span>
        )}
        {size.width > 0 && (
          <GlobeGL
            ref={globeRef}
            width={size.width}
            height={size.height}
            backgroundColor="rgba(0,0,0,0)"
            animateIn={false} // no grow-in animation: the globe simply appears (also kind to reduced-motion users)
            globeMaterial={earth}
            showAtmosphere={view !== 'sky'} // from the ground you'd be inside its glow, which hides the night sky
            pointsData={view === 'sky' ? NO_POINTS : points} // in My sky you'd stand inside the location's marker
            pointLat="lat"
            pointLng="lng"
            pointAltitude={0.005}
            pointRadius={0.5}
            pointColor={placeColor}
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
            pathResolution={360} // no filling-in: it goes straight in latitude and longitude, which wobbles; our lines are dense enough
            pathColor="color"
            pathStroke={1.2}
            pathTransitionDuration={0}
            particlesData={particlesData}
            particleLat="lat"
            particleLng="lng"
            particleAltitude={altitudeOf}
            particleLabel="name"
            particlesSize={4 * satSize}
            particlesSizeAttenuation={false}
            particlesTexture={dotTexture}
          />
        )}
      </div>

      <GlobePanel title="Layers" icon="◧" place="top-left" open={panels.layers} onToggle={() => togglePanel('layers')}>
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
        {all.on && (
          <>
            <p className="muted small">{all.status}</p>
            <SatelliteFilter counts={all.counts} />
          </>
        )}
        <label className="check-label">
          <input type="checkbox" checked={showLine} onChange={(e) => setShowLine(e.target.checked)} />
          Day and night
        </label>
        <div className="size-control">
          <label>
            Satellite size
            <input
              type="range"
              min={SIZE.min}
              max={SIZE.max}
              step={SIZE.step}
              value={satSize}
              aria-valuetext={`${Math.round(satSize * 100)}%`}
              onChange={(e) => setSatSize(Number(e.target.value))}
            />
          </label>
          <button type="button" onClick={() => setSatSize(1)} disabled={satSize === 1} title="Back to the usual size">
            Reset
          </button>
        </div>
        {hint && (
          <p className="muted small">
            Tick satellites on the <Link to="/satellites">Satellites</Link> page, or watch some with ☆, to see them here.
          </p>
        )}
        {lost > 0 && <p className="warning small">{lost} can't be located (orbit data too old, or decayed).</p>}
      </GlobePanel>

      <GlobePanel title="Map" icon="◐" place="top-right" open={panels.map} onToggle={() => togglePanel('map')}>
        <span className="segmented" role="group" aria-label="Globe map">
          {[
            ['realtime', 'Real time'],
            ['day', '☀ All day'],
            ['night', '☾ All night'],
          ].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={map === value} onClick={() => chooseMap(value)}>
              {label}
            </button>
          ))}
        </span>
        {observer && (
          <span className="segmented" role="group" aria-label="Camera">
            {VIEWS.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={view === value} onClick={() => chooseView(value)}>
                {label}
              </button>
            ))}
          </span>
        )}
        <button type="button" onClick={() => recenter(800)}>
          ⌖ Recenter
        </button>
      </GlobePanel>
      {view === 'sky' && <p className="globe-sky-label" ref={skyLabel} aria-live="polite" />}

      <GlobePanel title="Time" icon="◷" place="bottom-center" open={panels.time} onToggle={() => togglePanel('time')}>
        <p className="sun-label">
          {fixedSun ? 'Sun at ' : 'Sun now: '}
          <b>
            {sunTime.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })},{' '}
            {sunTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </b>
        </p>
        <div className="sun-time">
          <label>
            <span className="sr-only">Date</span>
            <input
              type="date"
              value={dateInputValue(sunTime)}
              onChange={(e) => e.target.value && setFixedSun(sunTimeFrom(e.target.value, hoursOf(sunTime)))}
            />
          </label>
          <label className="sun-slider">
            <span className="sr-only">Time of day</span>
            <input
              type="range"
              min={0}
              max={23.75}
              step={0.25}
              value={hoursOf(sunTime)}
              aria-valuetext={sunTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              onChange={(e) => setFixedSun(sunTimeFrom(dateInputValue(sunTime), Number(e.target.value)))}
            />
          </label>
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            disabled={reduceMotion}
            aria-pressed={playing}
            title={reduceMotion ? 'Playback is off because your system asks for reduced motion' : 'Run time at an hour a second'}
          >
            {playing ? '⏸ Pause' : '▶ Play'}
          </button>
          <button type="button" onClick={() => (setFixedSun(null), setPlaying(false))} disabled={!fixedSun}>
            Now
          </button>
        </div>
        <p className="muted small">Only day and night follow this time; the satellites stay at the real time.</p>
      </GlobePanel>

      <GlobePanel title="Legend" icon="ⓘ" place="bottom-left" open={panels.legend} onToggle={() => togglePanel('legend')}>
        <ul className="globe-legend">
          {ORBITS.map(({ key }) => (
            <li key={key}>
              <span className="legend-swatch" style={{ color: ORBIT_COLORS[key] }}>
                ●
              </span>{' '}
              {ORBIT_LEGEND[key]}
            </li>
          ))}
          <li className="muted">
            Named dots: ticked and watched (★) satellites, with their orbits{all.on ? '; small dots: all the others' : ''}.
          </li>
          {placeName && (
            <li>
              <span className="legend-swatch" style={{ color: GLOBE_COLORS.place }}>
                ●
              </span>{' '}
              {placeName}
            </li>
          )}
          {showLine && (
            <li>
              <span className="legend-swatch" style={{ color: GLOBE_COLORS.place }}>
                ━
              </span>{' '}
              day/night line; the darker half is in night (in Real time, the half with city lights)
            </li>
          )}
        </ul>
      </GlobePanel>

      <button ref={listButton} type="button" className="globe-list-button" aria-expanded={listOpen} onClick={() => setListOpen((o) => !o)}>
        ☰ List ({located.length})
      </button>
      {listOpen && (
        <aside className="globe-drawer" aria-label="Where the shown satellites are now">
          <div className="globe-drawer-head">
            <h2>Shown satellites</h2>
            <button type="button" aria-label="Close the list" onClick={() => setListOpen(false)}>
              ✕
            </button>
          </div>
          {located.length === 0 ? (
            <p className="muted">No satellites shown. Tick or watch some, or turn on Layers › Ticked / Watched.</p>
          ) : (
            <div className="scroll">
              <table>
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
        </aside>
      )}

      {detailsId && (
        // The satellite's full information, floating over the globe instead of squeezing it.
        <div className="globe-info">
          <SatelliteDetails
            key={detailsId}
            noradId={detailsId}
            observer={app.observer}
            selected={app.selected}
            onToggle={app.toggleSelected}
            onClose={closeDetails}
          >
            <label className="check-label" title="Centres the camera on it in Planet view; drag to turn around it">
              <input
                type="checkbox"
                checked={following}
                onChange={(e) => {
                  if (e.target.checked && view !== 'planet') chooseView('planet')
                  setFollowId(e.target.checked ? detailsId : null)
                }}
              />
              Follow on the globe
            </label>
          </SatelliteDetails>
        </div>
      )}
    </div>
  )
}

// A control panel at one edge of the globe: its header button folds it down to an icon and a word.
function GlobePanel({ title, icon, place, open, onToggle, children }) {
  return (
    <section className={`globe-panel ${place}${open ? ' open' : ''}`} aria-label={title}>
      <button
        type="button"
        className="globe-panel-toggle"
        aria-expanded={open}
        onClick={onToggle}
        title={open ? `Fold ${title}` : `Show ${title}`}
      >
        <span aria-hidden="true">{icon}</span> {title}
      </button>
      {open && <div className="globe-panel-body">{children}</div>}
    </section>
  )
}

// "Show all satellites": downloads every satellite's elements once and propagates them in a Web Worker every 2 s
// (paused while the tab is hidden). Turning it off, or leaving the page, stops the worker. Only the satellites the
// shared filter lets through are loaded; changing it restarts the worker with the new set.
// The small dots: positions are computed this often, each time for this far ahead, and frames move the dots between.
const STEP_MS = 2000

function useAllSatellites(filter) {
  const [on, setOn] = useState(false)
  const [elements, setElements] = useState(null)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(null) // { ids, names, failed }
  const [particles, setParticles] = useState(null) // the dots, each moving from a to b over particles.t0 → t1

  useEffect(() => {
    if (!on || elements) return
    api('/satellites/elements').then(setElements, (e) => setError(e.message))
  }, [on, elements])

  const rows = useMemo(() => elements && filterRows(filter, elements.fields, elements.rows), [elements, filter])
  const counts = useMemo(() => elements && countRows(elements.fields, elements.rows), [elements])
  // Each satellite's kind of orbit, for its colour.
  const orbitOf = useMemo(() => {
    if (!elements) return new Map()
    const [id, mm, ecc] = ['NORAD_CAT_ID', 'MEAN_MOTION', 'ECCENTRICITY'].map((f) => elements.fields.indexOf(f))
    return new Map(elements.rows.map((r) => [r[id], orbitKey({ MEAN_MOTION: r[mm], ECCENTRICITY: r[ecc] })]))
  }, [elements])

  useEffect(() => {
    if (!on || !rows) return
    const worker = new Worker(new URL('./allSatellites.worker.js', import.meta.url), { type: 'module' })
    let logged = false
    let ids = null
    let names = null
    let busy = false // a tick is being computed: don't queue another one behind it (slow phones)
    let lead = 0 // the first positions are for now, the rest STEP_MS ahead, for the dots to move towards
    let last = null // { time, at: Map id → { lat, lng, altKm, b } }: the previous positions
    const tick = () => {
      if (!ids || busy || document.visibilityState !== 'visible') return
      busy = true
      worker.postMessage({ type: 'tick', time: Date.now() + lead })
      lead = STEP_MS
    }
    worker.onmessage = ({ data: msg }) => {
      if (msg.type === 'loaded') {
        ;({ ids, names } = msg)
        setLoaded(msg)
        tick()
      } else if (msg.type === 'positions') {
        busy = false
        if (!logged) console.info(`All satellites: ${msg.data.length / 3} propagated in ${Math.round(msg.ms)} ms`)
        logged = true
        // Each dot starts where the previous positions put it (unless those are old: the tab was hidden).
        const from = last && msg.time - last.time < 3 * STEP_MS ? last : null
        const at = new Map()
        const list = Object.assign([], { t0: from ? from.time : msg.time, t1: msg.time })
        const data = msg.data
        for (let i = 0; i < ids.length; i++) {
          const [lat, lng, altKm] = [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]
          if (Number.isNaN(lat)) continue
          const id = ids[i]
          const now = { lat, lng, altKm, b: toCartesian(lat, lng, altKm / EARTH_KM) }
          at.set(id, now)
          const was = from?.at.get(id) ?? now
          // lat, lng, altKm: where it is at t0 (for the layer and the hover); a → b: its way over the step
          list.push({ id, name: names[i], orbit: orbitOf.get(id), lat: was.lat, lng: was.lng, altKm: was.altKm, a: was.b, b: now.b })
        }
        last = { time: msg.time, at }
        setParticles(list)
        if (!from) tick() // right away: the positions ahead, to move towards
      }
    }
    worker.onerror = (e) => setError(e.message || "Couldn't compute the satellites' positions")
    worker.postMessage({ type: 'load', fields: elements.fields, rows })
    const timer = setInterval(tick, STEP_MS)
    return () => {
      clearInterval(timer)
      worker.terminate()
      setLoaded(null)
      setParticles(null)
    }
  }, [on, rows]) // eslint-disable-line react-hooks/exhaustive-deps -- elements.fields changes with rows

  let status = 'Loading…'
  if (error) status = error
  else if (particles) {
    const lost = loaded.ids.length - particles.length + loaded.failed
    status = `${formatCount(particles.length)} satellites${lost ? ` (${formatCount(lost)} can't be located)` : ''}`
  }
  // The elements of one satellite, by NORAD ID, as an OMM object (for the tooltip).
  const byId = useMemo(() => elements && new Map(elements.rows.map((row) => [row[0], row])), [elements])
  const lookup = useCallback(
    (id) => {
      const row = byId?.get(id)
      return row && Object.fromEntries(elements.fields.map((f, i) => [f, row[i]]))
    },
    [byId, elements],
  )
  // Turning it on is a new try: an old failure shouldn't stay on screen.
  const turn = useCallback((value) => (value && setError(''), setOn(value)), [])
  return { on, setOn: turn, particles: on ? particles : null, status, lookup, counts }
}

// The glance-at-it card next to a hovered satellite: what it is and where; the click opens everything.
function SatelliteTooltip({ hovered, sat }) {
  const { lat, lng, altKm } = hovered.pos
  return (
    <span className="globe-tooltip">
      <b>{hovered.name}</b>
      <span>
        NORAD {hovered.id}
        {sat && ` · ${orbitClass(sat)}`}
      </span>
      <span>
        {Math.round(altKm).toLocaleString()} km up · {formatLat(lat)}, {formatLon(lng)}
      </span>
      <span className="muted">Click for details</span>
    </span>
  )
}
