import Badge from '../../../components/ui/Badge.jsx'
import { statusLabel, statusTone } from '../viewModel.js'

/**
 * An attendance status, as a badge.
 *
 * The label always carries the meaning and the tone only reinforces it, so a reader who cannot tell
 * the colours apart reads the same thing. A status this build does not recognise is printed as it
 * arrived rather than folded into one it knows.
 */
function StatusBadge({ status, dot = true, size = 'md' }) {
  const label = statusLabel(status)
  if (label === null) return null

  return (
    <Badge tone={statusTone(status)} dot={dot} size={size}>
      {label}
    </Badge>
  )
}

export default StatusBadge
