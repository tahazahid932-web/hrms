import { Link } from 'react-router-dom'
import EmptyState from '../../components/ui/EmptyState.jsx'
import { defaultDestination } from '../../access/navigation.js'

/**
 * The screen for a path that is not a route in this build.
 *
 * It names the address that failed, which is the one piece of information that helps someone who
 * followed a stale link, and it offers the way back rather than a dead end.
 */
function NotFoundPage() {
  return (
    <EmptyState
      icon="inbox"
      title="This page does not exist"
      description="The address you followed is not part of Systems Workforce. It may have belonged to an earlier version of the product, or the link may be mistyped."
      action={
        <Link className="state-panel__link" to={defaultDestination()}>
          Go to the dashboard
        </Link>
      }
    />
  )
}

export default NotFoundPage
