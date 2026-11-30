import { lazy, Suspense } from 'react'

// three.js is big, so the globe is downloaded only when this page opens.
const Globe = lazy(() => import('../Globe.jsx'))

export function GlobePage() {
  return (
    <section className="card">
      <h2>Globe</h2>
      <Suspense fallback={<p className="muted">Loading globe…</p>}>
        <Globe />
      </Suspense>
    </section>
  )
}
