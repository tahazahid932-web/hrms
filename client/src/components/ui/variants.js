import { cx } from '../../lib/classNames.js'

/**
 * The design system's class contract.
 *
 * Every primitive builds its class list here rather than inline, which gives three things:
 * a variant that does not exist falls back to the default instead of producing a dead class, the
 * mapping can be tested without a DOM, and a new variant is added in one place with its stylesheet.
 */

export const BUTTON_VARIANTS = Object.freeze(['primary', 'secondary', 'ghost', 'danger', 'quiet'])
export const BUTTON_SIZES = Object.freeze(['md', 'sm', 'lg'])
export const BADGE_TONES = Object.freeze(['neutral', 'accent', 'success', 'warning', 'danger', 'info'])
export const BADGE_SIZES = Object.freeze(['sm', 'md'])
export const CARD_PADDINGS = Object.freeze(['md', 'none', 'sm', 'lg'])
export const CONTROL_SIZES = Object.freeze(['md', 'sm', 'lg'])
export const AVATAR_SIZES = Object.freeze(['md', 'sm', 'lg'])
export const NOTICE_TONES = Object.freeze(['info', 'success', 'warning', 'danger', 'neutral'])

/** The first member of a list is its default, so an unknown value cannot produce a broken class. */
function oneOf(value, allowed) {
  return allowed.includes(value) ? value : allowed[0]
}

export function buttonClassName({
  variant = 'primary',
  size = 'md',
  block = false,
  loading = false,
  iconOnly = false,
  className = '',
} = {}) {
  return cx(
    'button',
    `button--${oneOf(variant, BUTTON_VARIANTS)}`,
    `button--${oneOf(size, BUTTON_SIZES)}`,
    {
      'button--block': block === true,
      'button--icon': iconOnly === true,
      'is-loading': loading === true,
    },
    className,
  )
}

export function badgeClassName({ tone = 'neutral', size = 'md', className = '' } = {}) {
  return cx('badge', `badge--${oneOf(tone, BADGE_TONES)}`, `badge--${oneOf(size, BADGE_SIZES)}`, className)
}

export function cardClassName({ padding = 'md', interactive = false, className = '' } = {}) {
  return cx(
    'card',
    `card--pad-${oneOf(padding, CARD_PADDINGS)}`,
    { 'card--interactive': interactive === true },
    className,
  )
}

export function controlClassName({ size = 'md', invalid = false, className = '' } = {}) {
  return cx(
    'control',
    `control--${oneOf(size, CONTROL_SIZES)}`,
    { 'is-invalid': invalid === true },
    className,
  )
}

export function fieldClassName({ invalid = false, disabled = false, className = '' } = {}) {
  return cx('field', { 'is-invalid': invalid === true, 'is-disabled': disabled === true }, className)
}

export function avatarClassName({ size = 'md', tone = 'accent', className = '' } = {}) {
  return cx('avatar', `avatar--${oneOf(size, AVATAR_SIZES)}`, `avatar--${oneOf(tone, ['accent', 'neutral'])}`, className)
}

export function noticeClassName({ tone = 'info', className = '' } = {}) {
  return cx('notice', `notice--${oneOf(tone, NOTICE_TONES)}`, className)
}

export function tableClassName({ dense = false, stickyHeader = true, className = '' } = {}) {
  return cx(
    'table',
    { 'table--dense': dense === true, 'table--sticky': stickyHeader === true },
    className,
  )
}

export function skeletonClassName({ variant = 'text', className = '' } = {}) {
  return cx('skeleton', `skeleton--${oneOf(variant, ['text', 'title', 'circle', 'block'])}`, className)
}

/** The four tones a state panel can take. `ErrorState` and `EmptyState` share this vocabulary. */
export function statePanelClassName({ tone = 'neutral', className = '' } = {}) {
  return cx('state-panel', `state-panel--${oneOf(tone, NOTICE_TONES)}`, className)
}
