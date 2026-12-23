import { useId } from 'react'
import Button from '../ui/Button.jsx'
import InlineNotice from '../ui/InlineNotice.jsx'
import Modal from '../ui/Modal.jsx'

/**
 * The shell every record dialog shares.
 *
 * Contract
 * - props: `open`, `title`, `description`, `submitLabel`, `pending`, `failure`, `formErrors`,
 *   `onSubmit`, `onClose`, `size`, `children` (the fields), `alert`.
 * - the footer's submit button lives outside the `<form>` element in the dialog markup, so it carries
 *   the form's id: pressing it submits the form, and Enter in a field submits it too.
 * - `failure` is shown as a notice only when the server gave no per-field messages. A validation
 *   error belongs under the fields it names; repeating "Validation failed" above them teaches people
 *   to ignore both.
 * - `pending` disables Cancel and freezes the dialog, so a save cannot be half-dismissed. The
 *   in-flight gate in `useMutation` is what makes a double submit send one request; this is the
 *   visible half of the same promise.
 * - it does not fetch and does not validate. It renders the fields it was given.
 */
function FormModal({
  open,
  title,
  description = null,
  submitLabel,
  pending = false,
  failure = null,
  fieldErrors = {},
  onSubmit,
  onClose,
  size = 'md',
  children,
}) {
  const formId = `${useId()}-form`
  const hasFieldErrors = Object.keys(fieldErrors).length > 0

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size={size}
      busy={pending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {submitLabel}
          </Button>
        </>
      }
    >
      {failure !== null && !hasFieldErrors ? (
        <InlineNotice tone="danger" title={failure.title} className="form-modal__notice">
          <p>{failure.message}</p>
        </InlineNotice>
      ) : null}

      <form
        id={formId}
        className="form-modal__form"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
        noValidate
      >
        {children}
      </form>
    </Modal>
  )
}

export default FormModal
