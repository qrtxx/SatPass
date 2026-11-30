import { Link } from 'react-router'

export function NotFoundPage() {
  return (
    <section className="card placeholder">
      <h2>Page not found</h2>
      <p>This page doesn't exist.</p>
      <p>
        <Link className="button" to="/satellites">
          Go to Satellites
        </Link>
      </p>
    </section>
  )
}
