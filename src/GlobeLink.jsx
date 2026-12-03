import { Link } from 'react-router'

// Opens the globe centred on this satellite with its info box (the globe reads ?sat=), ticked or not.
export default function GlobeLink({ id, name }) {
  return (
    <Link className="globe-link" to={`/globe?sat=${id}`} title="Show on the globe" aria-label={`Show ${name} on the globe`}>
      <span aria-hidden="true">🌐</span>
    </Link>
  )
}
