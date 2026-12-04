import { useEffect, useState } from 'react'
import { api } from './api.js'

const WAIT_MS = 250 // search once typing pauses, not on every key

// "Find a town or village": suggestions from our GeoNames copy; picking one hands the place to onPick.
export default function PlaceSearch({ onPick }) {
  const [text, setText] = useState('')
  const [results, setResults] = useState({ word: '', places: [] })
  const [error, setError] = useState('')
  // The suggestion highlighted with ↑/↓, kept with the word it belongs to, so new suggestions start unhighlighted.
  const [active, setActive] = useState({ word: '', index: -1 })
  const word = text.trim()

  useEffect(() => {
    if (word.length < 2) return
    // Results are stored with the word they answer and only shown while that word is still typed,
    // so a slow answer to an older word can't replace newer suggestions.
    const timer = setTimeout(() => {
      api(`/places?${new URLSearchParams({ search: word, limit: 8 })}`).then(
        (places) => (setResults({ word, places }), setError('')),
        (e) => setError(e.message),
      )
    }, WAIT_MS)
    return () => clearTimeout(timer)
  }, [word])

  const shown = word.length >= 2 && results.word === word ? results.places : []
  const noMatch = word.length >= 2 && results.word === word && shown.length === 0
  // Read out by screen readers when it changes (the list itself appears silently).
  const status = shown.length ? `${shown.length} place${shown.length === 1 ? '' : 's'} found` : noMatch ? 'No places found' : ''

  const activeIndex = active.word === word ? active.index : -1

  function pick(place) {
    onPick(place)
    setText('')
  }

  // The cursor stays in the box (a combobox): ↓/↑ move the highlight round the list, Enter picks it, Escape clears.
  function onKeyDown(e) {
    if (e.key === 'Escape') return setText('')
    if (!shown.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault() // not the cursor to the start or end of the text
      const step = e.key === 'ArrowDown' ? 1 : -1
      const from = activeIndex === -1 && step === -1 ? shown.length : activeIndex
      setActive({ word, index: (from + step + shown.length) % shown.length })
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault() // not a form submit
      pick(shown[activeIndex])
    }
  }

  return (
    <div className="place-search">
      <label>
        Find a town or village
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Almaty, Talgar, Astana"
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown.length > 0}
          aria-controls={shown.length ? 'place-results' : undefined}
          aria-activedescendant={activeIndex >= 0 ? `place-${shown[activeIndex].id}` : undefined}
          aria-describedby="place-status"
          onKeyDown={onKeyDown}
        />
      </label>
      <p id="place-status" className="visually-hidden" aria-live="polite">
        {status}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {shown.length > 0 && (
        <ul id="place-results" className="place-results" role="listbox" aria-label="Places">
          {shown.map((p, i) => (
            <li
              key={p.id}
              id={`place-${p.id}`}
              role="option"
              aria-selected={i === activeIndex}
              className={i === activeIndex ? 'active' : undefined}
              onMouseDown={(e) => e.preventDefault()} // keep the focus in the box
              onClick={() => pick(p)}
            >
              <span className="place-name">
                <b>{p.name}</b>
                {p.ascii_name !== p.name && ` (${p.ascii_name})`}
              </span>
              <span className="muted">
                {' '}
                · {[p.region, p.country_code].filter(Boolean).join(', ')}
                {p.elevation_m != null && ` · ${p.elevation_m} m`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {noMatch && (
        <p className="muted">No places start with “{word}”. You can still enter the coordinates below.</p>
      )}
    </div>
  )
}
