import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'

// three.js is big, so the globe is downloaded only when this page opens.
const Globe = lazy(() => import('../Globe.jsx'))

// The globe is the page: a dark stage from edge to edge, filling the window below the navbar (no card, no scroll).
export function GlobePage() {
  const ref = useRef(null)
  const [top, setTop] = useState(0)
  useLayoutEffect(() => {
    const measure = () => setTop(ref.current.getBoundingClientRect().top + window.scrollY)
    measure()
    // Again whenever what's above changes height: the navbar wraps with the window and grows once the user's
    // locations load, and an error can appear under it (that grows the page, which this sees).
    const header = new ResizeObserver(measure)
    const topbar = document.querySelector('.topbar')
    header.observe(topbar)
    header.observe(topbar.parentElement)
    window.addEventListener('resize', measure)
    return () => (header.disconnect(), window.removeEventListener('resize', measure))
  }, [])
  return (
    <section ref={ref} className="globe-stage" style={{ height: `calc(100dvh - ${top}px)` }} aria-labelledby="globe-title">
      <h2 id="globe-title" className="sr-only">
        Globe
      </h2>
      <Suspense fallback={<p className="globe-loading">Loading globe…</p>}>
        <Globe />
      </Suspense>
    </section>
  )
}
