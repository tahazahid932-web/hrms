import ConfirmDialog from '../../../components/records/ConfirmDialog.jsx'

/**
 * The confirmation for switching a schedule record off.
 *
 * Contract
 * - props: `dialog` (the object `useScheduleStatus` returns) and `onClose`.
 * - the consequence is a paragraph of its own rather than a sentence in the body: it differs per
 *   record type, and it is the reason the dialog exists. "Are you sure?" is not a question anybody
 *   can answer without it.
 */
function StatusConfirm({ dialog, onClose }) {
  return (
    <ConfirmDialog
      open={dialog.open}
      title={dialog.title}
      body={dialog.body}
      confirmLabel={dialog.confirmLabel}
      busy={dialog.pending}
      onConfirm={dialog.onConfirm}
      onClose={onClose ?? dialog.onCancel}
    >
      <p className="sch-confirm__consequence">{dialog.consequence}</p>
    </ConfirmDialog>
  )
}

export default StatusConfirm
