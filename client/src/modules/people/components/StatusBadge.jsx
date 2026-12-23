import Badge from '../../../components/ui/Badge.jsx'
import { statusLabelOf, statusToneOf } from '../viewModel.js'

/**
 * The request status, as a word first and a colour second.
 *
 * The label is the server's own enum word; a status this build does not know is drawn as nothing
 * rather than as a guessed label, and the row's state cell then reads "—".
 */
function ProfileChangeStatusBadge({ status }) {
  const label = statusLabelOf(status)
  if (label === null) return null

  return (
    <Badge tone={statusToneOf(status)} dot>
      {label}
    </Badge>
  )
}

export default ProfileChangeStatusBadge
