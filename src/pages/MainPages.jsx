import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import Catalog from '../Catalog.jsx'
import Locations from '../Locations.jsx'
import PageHeader from '../PageHeader.jsx'
import Passes from '../Passes.jsx'
import { useAppState } from '../useAppState.js'
import { useDetails } from '../useDetails.js'

export function SatellitesPage() {
  const app = useAppState()
  const { openDetails } = useDetails()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()

  // The search, page and Watched live in the URL (?q=starlink&page=3, ?watched=1), so they survive leaving the page
  // and can be shared.
  const query = params.get('q') ?? ''
  const watched = params.get('watched') === '1'
  const pageNumber = Number(params.get('page') ?? 1)
  const page = Number.isInteger(pageNumber) && pageNumber >= 1 ? pageNumber - 1 : 0

  // Remember the search and page for the navbar's Satellites link.
  const remembered = new URLSearchParams({ ...(query && { q: query }), ...(page > 0 && { page: page + 1 }), ...(watched && { watched: 1 }) }).toString()
  const { setCatalogSearch } = app
  useEffect(() => {
    setCatalogSearch(remembered ? `?${remembered}` : '')
  }, [remembered, setCatalogSearch])
  const update = (changes) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      return next
    })

  function predictSelected() {
    app.setPassesSource('selected')
    app.setAutoPredict(true) // the Passes page runs the prediction as soon as it opens
    navigate({ pathname: '/passes', search: params.has('sat') ? `?sat=${params.get('sat')}` : '' }) // keep open details
  }

  return (
    <>
      <PageHeader
        title="Satellites"
        description="Every satellite in the catalog. Tick up to 20 to predict their passes or show them on the globe; ☆ watches one from your location."
      />
      <Catalog
        selected={app.selected}
        onToggle={app.toggleSelected}
        onClear={app.clearSelected}
        onPredict={predictSelected}
        onOpen={openDetails}
        version={app.catalogVersion}
        query={query}
        page={page}
        watched={watched}
        observer={app.observer}
        onSearch={(q) => update({ q, page: null })}
        onPage={(index) => update({ page: index > 0 ? index + 1 : null })}
        onWatched={(on) => update({ watched: on ? '1' : null, page: null })}
      />
    </>
  )
}

export function PassesPage() {
  const app = useAppState()
  const { openDetails } = useDetails()
  return (
    <>
      <PageHeader
        title="Passes"
        description="When satellites fly over your location: for its watchlist, the ones you ticked, or every satellite. Visible means you can see it with the naked eye."
      />
      <Passes
        key={app.observerId}
        observer={app.observer}
        observersLoaded={app.observersLoaded}
        source={app.passesSource}
        onSourceChange={app.setPassesSource}
        selected={app.selected}
        onOpen={openDetails}
        autoPredict={app.autoPredict}
        onAutoPredicted={() => app.setAutoPredict(false)}
      />
    </>
  )
}

export function LocationsPage() {
  const app = useAppState()
  return <Locations observers={app.observers} onChange={app.reloadObservers} />
}
