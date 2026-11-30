// The SatPass mark: a planet, a tilted orbit and a satellite on it. Decorative: the text "SatPass" sits next to it.
export default function Logo({ size = 28 }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <circle cx="16" cy="16" r="8" fill="var(--accent)" />
      <ellipse cx="16" cy="16" rx="14" ry="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" transform="rotate(-28 16 16)" />
      <circle cx="27.3" cy="8.4" r="2.6" fill="currentColor" />
    </svg>
  )
}
