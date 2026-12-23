/**
 * The top of every page: what this is, and what can be done here.
 *
 * Contract
 * - props: `title` (required), `description`, `badge`, `badgeTone`, `meta`, `actions`, `backTo`.
 * - renders the page's only `<h1>`. A screen that needs a second heading uses a `Card` title (an
 *   `h2`), which keeps the document outline readable by a screen reader.
 * - `actions` is the primary action of the screen, on the right. A page with three equally weighted
 *   buttons does not have a primary action; one of them belongs in an overflow menu.
 * - `meta` is a quiet line of facts under the description (a record count, a last-updated time).
 */
function PageHeader({
  title,
  description = null,
  badge = null,
  badgeTone = 'accent',
  meta = null,
  actions = null,
  backTo = null,
  className = '',
}) {
  return (
    <div className={`page-header ${className}`.trim()}>
      <div className="page-header__text">
        {badge !== null ? <span className={`badge badge--${badgeTone}`}>{badge}</span> : null}
        {backTo !== null ? backTo : null}
        <h1 className="page-header__title">{title}</h1>
        {description !== null ? <p className="page-header__description">{description}</p> : null}
        {meta !== null ? <div className="page-header__meta">{meta}</div> : null}
      </div>
      {actions !== null ? <div className="page-header__actions">{actions}</div> : null}
    </div>
  )
}

export default PageHeader
