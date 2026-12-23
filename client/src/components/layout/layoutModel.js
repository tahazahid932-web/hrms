/**
 * What the shell derives from the route it is showing.
 *
 * A screen describes itself once, in the router's `handle`, and the shell turns that into a page
 * title and a breadcrumb trail. The derivation is here rather than inside the layout so it can be
 * tested: getting it wrong shows the previous page's title for a moment, or a crumb that claims a
 * level that does not exist.
 */

/** The deepest route that declared a `handle`; that is the screen being shown. */
export function activeHandle(matches) {
  if (!Array.isArray(matches)) return {}

  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const handle = matches[index]?.handle
    if (handle !== undefined && handle !== null) return handle
  }

  return {}
}

/**
 * Breadcrumb items as `{ label, to? }`.
 *
 * A route may declare plain strings (`['Employee self-service', 'My requests']`) or objects with a
 * destination. Strings are the common case; the object form exists for a crumb that is also a link.
 * Anything else is dropped rather than rendered as "[object Object]".
 */
export function breadcrumbItems(handle) {
  const declared = Array.isArray(handle?.breadcrumbs) ? handle.breadcrumbs : []
  const items = []

  for (const entry of declared) {
    if (typeof entry === 'string' && entry !== '') {
      items.push({ label: entry })
      continue
    }
    if (entry !== null && typeof entry === 'object' && typeof entry.label === 'string' && entry.label !== '') {
      items.push(entry.to === undefined ? { label: entry.label } : { label: entry.label, to: entry.to })
    }
  }

  return items
}

/** The page title. A route that forgot one is a bug in the route table, not a reason to render nothing. */
export function pageTitle(handle, fallback = 'Dashboard') {
  const title = handle?.title
  return typeof title === 'string' && title !== '' ? title : fallback
}

/** The badge a page shows next to its title, or `null`. */
export function pageBadge(handle) {
  const badge = handle?.badge
  return typeof badge === 'string' && badge !== '' ? badge : null
}

/** The one-line description under the title, or `null`. */
export function pageDescription(handle) {
  const description = handle?.description
  return typeof description === 'string' && description !== '' ? description : null
}
