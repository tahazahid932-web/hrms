import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon.jsx'

/**
 * A toast: confirmation of something the server did, or a failure with no field to sit beside.
 *
 * Contract
 * - props: `toast` (`{ id, tone, title, message, duration }`), `onDismiss`.
 * - `role="status"` for confirmations and `role="alert"` for failures, so a screen reader announces
 *   the right amount of urgency; a failure is never announced as politely as a success.
 * - it dismisses itself after its tone's duration (`null` means it stays), and it always offers a
 *   close button, because an ephemeral message a user cannot re-read is a message they will miss.
 * - it is rendered in a portal at the end of `document.body`, so a toast is never clipped by a
 *   scroll container or hidden behind a modal.
 */
function Toast({ toast, onDismiss }) {
  useEffect(() => {
    if (toast.duration === null || typeof toast.duration !== 'number') return undefined
    const timer = setTimeout(() => onDismiss(toast.id), toast.duration)
    return () => clearTimeout(timer)
  }, [onDismiss, toast.duration, toast.id])

  const iconName =
    toast.tone === 'success' ? 'check' : toast.tone === 'danger' || toast.tone === 'warning' ? 'alertCircle' : 'infoCircle'

  return (
    <div className={`toast toast--${toast.tone}`} role={toast.tone === 'danger' ? 'alert' : 'status'}>
      <Icon name={iconName} size={18} className="toast__icon" />
      <div className="toast__body">
        {toast.title !== '' ? <p className="toast__title">{toast.title}</p> : null}
        <p className="toast__message">{toast.message}</p>
      </div>
      <button type="button" className="toast__close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}

/** The live region that holds the queue. Rendered once, by the provider. */
export function ToastHost({ toasts = [], onDismiss }) {
  if (toasts.length === 0) return null

  return createPortal(
    <div className="toast-region" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>,
    document.body,
  )
}

export default Toast
