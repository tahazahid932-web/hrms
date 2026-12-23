import Button from '../ui/Button.jsx'
import Modal from '../ui/Modal.jsx'

/**
 * A confirmation for one consequential change.
 *
 * Contract
 * - props: `open`, `title`, `body`, `confirmLabel`, `tone` (`primary` | `danger`), `busy`,
 *   `onConfirm`, `onClose`, `children` (extra detail under the sentence).
 * - the button carries the verb ("Deactivate", "Delete branch"), never "Yes" or "OK": somebody who
 *   reads one button should know what it does without reading the sentence above it.
 * - `busy` freezes dismissal while the request is in flight, which is the case `Modal` already
 *   handles; this component exists so every screen writes the same dialog instead of a variant.
 * - a checkbox would not do. A destructive confirmation is a dialog with a verb on it, because a box
 *   that can be ticked by accident is not consent.
 */
function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  tone = 'danger',
  busy = false,
  onConfirm,
  onClose,
  children = null,
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      busy={busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={tone} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="dialog-sentence">{body}</p>
      {children}
    </Modal>
  )
}

export default ConfirmDialog
