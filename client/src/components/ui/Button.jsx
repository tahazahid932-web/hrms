import { buttonClassName } from './variants.js'
import Icon from './Icon.jsx'

/**
 * The one button.
 *
 * Contract
 * - props: `variant` (primary | secondary | ghost | danger | quiet), `size` (sm | md | lg), `block`,
 *   `loading`, `leadingIcon` / `trailingIcon` (an `Icon` name), plus anything a `<button>` takes.
 * - renders a real `<button type="button">` unless the caller says otherwise, so a button inside a
 *   form never submits by accident.
 * - `loading` disables the control, sets `aria-busy` and keeps the label in place (hidden, not
 *   removed) so the button does not change width while the request is in flight.
 * - it does not know about permissions, routes or requests. A caller decides whether to render it.
 */
function Button({
  variant = 'primary',
  size = 'md',
  block = false,
  loading = false,
  leadingIcon = null,
  trailingIcon = null,
  type = 'button',
  className = '',
  children,
  disabled = false,
  ...rest
}) {
  return (
    <button
      type={type}
      className={buttonClassName({ variant, size, block, loading, className })}
      disabled={disabled === true || loading === true}
      aria-busy={loading === true ? 'true' : undefined}
      {...rest}
    >
      {loading ? <span className="button__spinner" aria-hidden="true" /> : null}
      {leadingIcon !== null && loading !== true ? (
        <Icon name={leadingIcon} size={16} className="button__icon" />
      ) : null}
      <span className="button__label">{children}</span>
      {trailingIcon !== null && loading !== true ? (
        <Icon name={trailingIcon} size={16} className="button__icon" />
      ) : null}
    </button>
  )
}

export default Button
