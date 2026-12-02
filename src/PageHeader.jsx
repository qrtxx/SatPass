// The top of every page: its title, a short line saying what it's for, and the page's main actions on the right.
export default function PageHeader({ title, description, actions, children }) {
  return (
    <header className="page-header">
      <div>
        <h2>{title}</h2>
        {description && <p className="muted page-description">{description}</p>}
        {children}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  )
}
