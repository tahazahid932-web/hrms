import { cx } from '../../lib/classNames.js'
import Icon from './Icon.jsx'

/**
 * An icon-only button.
 *
 * Contract
 * - `label` is required: an icon button without an accessible name is unusable with a screen reader
 *   and ambiguous with a pointer. The label becomes both `aria-label` and the tooltip.
 * - `variant` is secondary (default), ghost or danger; `size` is sm or md.
 * - `pressed` marks a toggle (for example the navigation switch) through `aria-pressed`.
 */
function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  pressed = undefined,
  className = '',
  type = 'button',
  ...rest
}) {
  if (typeof label !== 'string' || label.trim() === '') {
    throw new Error('IconButton requires a non-empty `label` so the control has an accessible name')
  }

  return (
    <button
      type={type}
      className={cx('icon-button', `icon-button--${variant}`, `icon-button--${size}`, className)}
      aria-label={label}
      title={rest.title ?? label}
      aria-pressed={pressed === undefined ? undefined : pressed === true}
      {...rest}
    >
      <Icon name={icon} size={size === 'sm' ? 16 : 18} />
    </button>
  )
}

export default IconButton
