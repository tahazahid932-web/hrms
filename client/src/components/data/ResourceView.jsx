import AccessDeniedPage from '../../modules/system/AccessDeniedPage.jsx'
import EmptyState from '../ui/EmptyState.jsx'
import ErrorState from '../ui/ErrorState.jsx'
import LoadingState from '../ui/LoadingState.jsx'

/**
 * The five states of a read, rendered in one place.
 *
 * `useResource` and `useList` answer with a status rather than a pile of booleans; this component is
 * the only thing that turns that status into markup, so every screen in the product shows the same
 * loading, the same refusal and the same failure. A screen supplies what is specific to it — the
 * skeleton shape, the words for its own empty list — and nothing else.
 *
 * Contract
 * - props: `resource` (the object the hooks return), `children` (`(data) => node`, called only when
 *   there is something to show), `loading`, `empty`, `area`, `permission`, `onRetry`.
 * - `empty` is a node. A list screen passes the `EmptyState` it wants, because only it knows whether
 *   the emptiness was caused by a filter (`variant="filtered"`) and what the reset control is.
 * - `forbidden` renders the same panel as the access-denied page, naming the permission: a `403` is
 *   an answer about the account, not an apology, and it never offers a retry that cannot help.
 * - `error` renders `ErrorState` with the retry offered only when retrying can plausibly work;
 *   `ErrorState` already reads that from the failure, so the retry is wired but not forced.
 * - it does not fetch. `resource.reload` is called by the retry button, which is the hook's own
 *   attempt counter, not a second request path.
 *
 * @param {{
 *   resource: { status: string, data: unknown, failure: unknown, reload?: () => void },
 *   children: (data: unknown) => unknown,
 *   loading?: unknown, empty?: unknown, area?: string, permission?: string|null,
 *   onRetry?: (() => void)|null,
 * }} props
 */
function ResourceView({
  resource,
  children,
  loading = null,
  empty = null,
  area = 'this page',
  permission = null,
  onRetry = null,
}) {
  const status = resource?.status

  if (status === 'ready') return children(resource.data)

  if (status === 'forbidden') {
    return <AccessDeniedPage area={area} permission={permission} />
  }

  if (status === 'empty') {
    return empty ?? (
      <EmptyState
        title="Nothing to show"
        description="The server answered with an empty result."
        variant="empty"
      />
    )
  }

  if (status === 'error') {
    const retry = onRetry ?? resource?.reload ?? null
    return <ErrorState failure={resource?.failure ?? null} onRetry={retry} />
  }

  if (loading !== null) return loading

  return <LoadingState label="Loading" />
}

export default ResourceView
