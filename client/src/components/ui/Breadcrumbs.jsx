import { Link } from 'react-router-dom'

/**
 * The path to the current screen.
 *
 * Contract
 * - props: `items` (`[{ label, to? }]`), `home` (show a leading Home link, default false), `className`.
 * - the last item is the current page: it is text, never a link, and carries `aria-current="page"`.
 * - separators are drawn by CSS from `::before`, so a screen reader reads the trail as a list of
 *   places rather than a string of slashes.
 * - an `items` entry without `to` is a group label (for example "Employee self-service") and is not
 *   clickable, because a link to a page that does not exist is worse than plain text.
 */
function Breadcrumbs({ items = [], home = false, className = '' }) {
  if (!Array.isArray(items) || (items.length === 0 && home !== true)) return null

  const all = home === true ? [{ label: 'Home', to: '/' }, ...items] : items

  return (
    <nav className={`breadcrumbs ${className}`.trim()} aria-label="Breadcrumb">
      <ol className="breadcrumbs__list">
        {all.map((item, index) => {
          const isCurrent = index === all.length - 1
          const key = `${item.label}-${index}`

          return (
            <li
              key={key}
              className="breadcrumbs__item"
              aria-current={isCurrent ? 'page' : undefined}
            >
              {item.to !== undefined && item.to !== null && isCurrent !== true ? (
                <Link className="breadcrumbs__link" to={item.to}>
                  {item.label}
                </Link>
              ) : (
                <span className="breadcrumbs__text">{item.label}</span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export default Breadcrumbs
