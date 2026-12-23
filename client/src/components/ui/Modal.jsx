import { useCallback, useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  FOCUSABLE_SELECTOR,
  canDismiss,
  focusReturnTarget,
  initialFocusIndex,
  shouldCloseOnKey,
} from './dialogBehavior.js'
import IconButton from './IconButton.jsx'

/**
 * A modal dialog.
 *
 * Contract
 * - props: `open`, `onClose`, `title` (required), `description`, `children`, `footer`,
 *   `size` (sm | md | lg), `dismissible` (default true), `busy`.
 * - renders in a portal on `document.body` with `role="dialog"`, `aria-modal="true"` and the title
 *   as its accessible name, so the page behind is inert to a screen reader.
 * - focus moves into the dialog when it opens, Tab and Shift+Tab wrap inside it, `Escape` closes it
 *   and focus returns to whatever opened it. `busy` freezes dismissal while a request is in flight,
 *   because closing a dialog mid-save leaves the user unsure whether the save happened.
 * - it does not fetch, validate or decide anything. A screen owns the content and the consequences.
 */
function Modal({
  open,
  onClose,
  title,
  description = null,
  children,
  footer = null,
  size = 'md',
  dismissible = true,
  busy = false,
  className = '',
}) {
  const generatedId = useId()
  const titleId = `${generatedId}-title`
  const descriptionId = `${generatedId}-description`

  const panelRef = useRef(null)
  const previouslyFocusedRef = useRef(null)

  const requestClose = useCallback(() => {
    if (canDismiss({ dismissible, busy }) !== true) return
    onClose()
  }, [busy, dismissible, onClose])

  const focusables = useCallback(() => {
    const panel = panelRef.current
    if (panel === null) return []
    return Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR))
  }, [])

  // Focus in on open, back out on close.
  useEffect(() => {
    if (open !== true) return undefined

    previouslyFocusedRef.current = document.activeElement

    const elements = focusables()
    const autofocusIndex = elements.findIndex((element) => element.hasAttribute('data-autofocus'))
    const target = initialFocusIndex({ count: elements.length, autofocusIndex })

    if (target >= 0) elements[target].focus()

    return () => {
      const returnTo = focusReturnTarget(previouslyFocusedRef.current, document)
      if (returnTo !== null) returnTo.focus()
    }
  }, [focusables, open])

  // Escape closes, Tab is trapped, and the page behind does not scroll while the dialog is open.
  useEffect(() => {
    if (open !== true) return undefined

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKeyDown = (event) => {
      if (shouldCloseOnKey(event.key, { dismissible, busy }) === true) {
        event.preventDefault()
        requestClose()
        return
      }

      if (event.key !== 'Tab') return

      const elements = focusables()
      if (elements.length === 0) return

      const currentIndex = elements.indexOf(document.activeElement)

      if (event.shiftKey === true && currentIndex <= 0) {
        event.preventDefault()
        elements[elements.length - 1].focus()
        return
      }

      if (event.shiftKey !== true && currentIndex === elements.length - 1) {
        event.preventDefault()
        elements[0].focus()
        return
      }

      if (currentIndex === -1) {
        event.preventDefault()
        elements[0].focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [busy, dismissible, focusables, open, requestClose])

  if (open !== true) return null

  return createPortal(
    <div className="modal" data-size={size}>
      <div
        className="modal__scrim"
        onClick={requestClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        className={`modal__panel ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description === null ? undefined : descriptionId}
        aria-busy={busy === true ? 'true' : undefined}
      >
        <header className="modal__header">
          <div className="modal__heading">
            <h2 className="modal__title" id={titleId}>
              {title}
            </h2>
            {description !== null ? (
              <p className="modal__description" id={descriptionId}>
                {description}
              </p>
            ) : null}
          </div>
          {dismissible === true ? (
            <IconButton label="Close dialog" icon="close" size="sm" onClick={requestClose} />
          ) : null}
        </header>

        <div className="modal__body">{children}</div>

        {footer !== null ? <footer className="modal__footer">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  )
}

export default Modal
