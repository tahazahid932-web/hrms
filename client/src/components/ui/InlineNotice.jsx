import Icon from './Icon.jsx'
import { noticeClassName } from './variants.js'

/**
 * A short message attached to a piece of the page.
 *
 * Contract
 * - props: `tone` (info | success | warning | danger | neutral), `title`, `children`, `action`,
 *   `onDismiss`.
 * - use it for context a screen needs while working — "your role limits this list to your
 *   department", "capability data is unavailable in this build" — not for a failure that should
 *   stop the screen (`ErrorState`) and not for a confirmation of a completed action (`toast`).
 * - `role="status"` by default; pass `attention` for something the user must not miss, which
 *   switches it to `role="alert"`.
 */
function InlineNotice({ tone = 'info', title = null, attention = false, action = null, onDismiss = null, className = '', children }) {
  const iconName =
    tone === 'success' ? 'check' : tone === 'danger' || tone === 'warning' ? 'alertCircle' : 'infoCircle'

  return (
    <div className={noticeClassName({ tone, className })} role={attention ? 'alert' : 'status'}>
      <Icon name={iconName} size={18} className="notice__icon" />
      <div className="notice__body">
        {title !== null ? <p className="notice__title">{title}</p> : null}
        <div className="notice__text">{children}</div>
        {action !== null ? <div className="notice__action">{action}</div> : null}
      </div>
      {onDismiss !== null ? (
        <button type="button" className="notice__dismiss" onClick={onDismiss} aria-label="Dismiss message">
          <Icon name="close" size={16} />
        </button>
      ) : null}
    </div>
  )
}

export default InlineNotice
