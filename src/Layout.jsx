import { useState } from 'react'
import Logo from './Logo.jsx'
import { getTheme, setTheme } from './theme.js'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useAuth } from './useAuth.js'
import SatelliteDetails from './SatelliteDetails.jsx'
import { useAppState } from './useAppState.js'
import { useDetails } from './useDetails.js'

const LINKS = [
  ['/', 'Tonight'],
  ['/satellites', 'Satellites'],
  ['/passes', 'Passes'],
  ['/globe', 'Globe'],
  ['/locations', 'My locations'],
]

export default function Layout() {
  const app = useAppState()
  const { user, logout } = useAuth()
  const location = useLocation()
  const { detailsId, closeDetails } = useDetails()
  const sideDetails = detailsId && location.pathname !== '/globe' // the globe shows them floating over itself
  const [menuOpen, setMenuOpen] = useState(false)
  const [theme, setThemeState] = useState(getTheme)
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    setThemeState(next)
  }
  // Keep an open details panel open when moving between pages.
  const keepDetails = (to) => (detailsId ? `${to}${to.includes('?') ? '&' : '?'}sat=${detailsId}` : to)

  return (
    <>
      <header className="topbar">
        <h1>
          <Link to="/" className="brand">
            <Logo /> SatPass
          </Link>
        </h1>
        <button className="menu-button" aria-expanded={menuOpen} aria-controls="main-nav" onClick={() => setMenuOpen((o) => !o)}>
          Menu
        </button>
        <nav id="main-nav" className={menuOpen ? 'nav open' : 'nav'} aria-label="Main">
          {[...LINKS, ...(user?.role === 'admin' ? [['/admin', 'Admin']] : [])].map(([to, label]) => (
            <NavLink
              key={to}
              to={keepDetails(to === '/satellites' ? to + app.catalogSearch : to)}
              end={to === '/'}
              className="tab"
              onClick={() => setMenuOpen(false)}
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="topbar-right">
          <button
            className="theme-button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? '☾' : '☀'}
          </button>
          {user && (
            <label
              className="location"
              title={`${app.observer ? `${app.observer.name}: ` : ''}your location for predictions and the globe`}
            >
              <span className="sr-only">Location</span>
              <span aria-hidden="true">⌖</span>
              <select value={app.observerId ?? ''} onChange={(e) => app.setObserverId(Number(e.target.value))}>
                {app.observers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {user ? (
            // Keyed by the page, so the menu closes whenever you navigate.
            <details className="user-menu" key={location.pathname}>
              <summary>
                <span className="avatar" aria-hidden="true">
                  {user.username[0].toUpperCase()}
                </span>
                <span className="user-name">{user.username}</span>
                {user.role === 'admin' && <span className="coming-soon">admin</span>}
                <span aria-hidden="true">▾</span>
              </summary>
              <div className="user-menu-items">
                <Link to="/account">Account</Link>
                {/* You stay on this page: public pages keep working, pages that need a login show the login form. */}
                <button onClick={logout}>Log out</button>
              </div>
            </details>
          ) : (
            <>
              <Link className="button" to="/login">
                Log in
              </Link>
              <Link className="button primary" to="/register">
                Sign up
              </Link>
            </>
          )}
        </div>
      </header>
      {app.error && <p className="error">{app.error}</p>}
      <div className={sideDetails ? 'layout with-details' : 'layout'}>
        <main>
          <Outlet />
        </main>
        {sideDetails && (
          <SatelliteDetails
            key={detailsId}
            noradId={detailsId}
            observer={app.observer}
            selected={app.selected}
            onToggle={app.toggleSelected}
            onClose={closeDetails}
          />
        )}
      </div>
    </>
  )
}
