import Badge from '../../../components/ui/Badge.jsx'
import {
  applicationStatusLabel,
  applicationStatusTone,
  cancellationStatusLabel,
  cancellationStatusTone,
  legalVerificationLabel,
  legalVerificationTone,
} from '../viewModel.js'

/**
 * Status badges for the three enums the leave screens print.
 *
 * A badge carries a dot as well as a colour, because colour alone is not a signal a colour-blind
 * reader receives, and the label is always the server's own word.
 */
export function ApplicationStatusBadge({ status }) {
  const label = applicationStatusLabel(status)
  if (label === null) return null

  return (
    <Badge tone={applicationStatusTone(status)} dot>
      {label}
    </Badge>
  )
}

export function CancellationStatusBadge({ status }) {
  const label = cancellationStatusLabel(status)
  if (label === null) return null

  return (
    <Badge tone={cancellationStatusTone(status)} dot>
      {label}
    </Badge>
  )
}

/** The statutory state of a policy. `null` means nobody assessed it, which is its own statement. */
export function VerificationBadge({ status }) {
  const label = legalVerificationLabel(status)
  if (label === null) return <span className="org-cell__meta">No statutory figure</span>

  return <Badge tone={legalVerificationTone(status)}>{label}</Badge>
}

export default ApplicationStatusBadge
