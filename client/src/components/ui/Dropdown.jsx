import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import { menuKeyAction, menuOpenKeyAction } from './menuBehavior.js'

/**
 * A trigger with a popup menu.
 *
 * Contract
 * - props: `renderTrigger` (a function called with the props the trigger must carry), `label` (the
 *   accessible name of the menu), `align` ('start' | 'end'), `children` (the `role="menuitem"`
 *   entries), `disabled`.
 * - the menu is `role="menu"`; only entries that render `role="menuitem"` are focusable, disabled
 *   ones are skipped by the arrow keys, and focus returns to the trigger on `Escape`.
 * - a click outside, `Escape`, or choosing an entry closes it. `Tab` closes it and lets the browser
 *   continue to the next control, so a keyboard user is never stuck.
 * - items are the caller's business: this component renders whatever `children` it is given, which
 *   is why a link and a button can sit in the same menu.
 */
function Dropdown({
  renderTrigger,
  label,
  align = 'end',
  children,
  disabled = false,
  className = '',
  menuClassName = '',
}) {
  const [open, setOpen] = useState(false)
  const wrapperRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const generatedId = useId()
  const menuId = `${generatedId}-menu`

  const items = useCallback(
    () => (menuRef.current === null ? [] : Array.from(menuRef.current.querySelectorAll('[role="menuitem"]'))),
    [],
  )

  const close = useCallback(({ focusTrigger = false } = {}) => {
    setOpen(false)
    if (focusTrigger === true) triggerRef.current?.focus()
  }, [])

  const focusItem = useCallback(
    (index) => {
      const entries = items()
      if (index >= 0 && index < entries.length) entries[index].focus()
    },
    [items],
  )

  useEffect(() => {
    if (open !== true) return undefined

    const onPointerDown = (event) => {
      if (wrapperRef.current !== null && wrapperRef.current.contains(event.target) !== true) close()
    }

    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [close, open])

  const onMenuKeyDown = (event) => {
    const entries = items()
    const descriptions = entries.map((entry) => ({ disabled: entry.getAttribute('aria-disabled') === 'true' }))
    const index = entries.indexOf(document.activeElement)

    const action = menuKeyAction(event.key, { items: descriptions, index })

    if (action.type === 'move') {
      event.preventDefault()
      focusItem(action.index)
      return
    }

    if (action.type === 'close') {
      close({ focusTrigger: action.focusTrigger })
      return
    }

    if (action.type === 'activate') {
      event.preventDefault()
      entries[action.index]?.click()
    }
  }

  const onTriggerKeyDown = (event) => {
    if (open === true) {
      if (event.key === 'Escape') {
        event.preventDefault()
        close({ focusTrigger: true })
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const action = menuKeyAction(event.key, { items: [], index: -1 })
        if (action.type === 'move') focusItem(action.index)
      }
      return
    }

    const action = menuOpenKeyAction(event.key)
    if (action.type !== 'open') return
    event.preventDefault()
    setOpen(true)
    // The menu is mounted after this tick; focus the first or last entry then.
    requestAnimationFrame(() => {
      const entries = items()
      if (entries.length === 0) return
      const target = action.index === 'last' ? entries.length - 1 : 0
      entries[target]?.focus()
    })
  }

  const triggerProps = {
    ref: triggerRef,
    id: `${menuId}-trigger`,
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open === true ? menuId : undefined,
    disabled,
    onClick: () => {
      if (disabled === true) return
      setOpen((current) => current !== true)
    },
    onKeyDown: onTriggerKeyDown,
  }

  return (
    <div className={`dropdown ${className}`.trim()} ref={wrapperRef}>
      {renderTrigger(triggerProps)}

      {open === true ? (
        <div
          ref={menuRef}
          id={menuId}
          className={`dropdown__menu dropdown__menu--${align} ${menuClassName}`.trim()}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
        >
          {children}
        </div>
      ) : null}
    </div>
  )
}

/**
 * One entry in a dropdown.
 *
 * Renders a `<button>` by default and an `<a>` when `href` is given, always with `role="menuitem"`.
 * `onSelect` runs after the menu has closed, so a screen can navigate or start a request without
 * fighting the popup's focus handling.
 */
export function MenuItem({ icon = null, tone = 'default', disabled = false, href = undefined, onSelect, children, ...rest }) {
  const className = `dropdown__item${tone === 'danger' ? ' dropdown__item--danger' : ''}`.trim()
  const shared = {
    role: 'menuitem',
    className,
    'aria-disabled': disabled === true ? 'true' : undefined,
    tabIndex: -1,
    ...rest,
  }

  const content = (
    <>
      {icon === null ? null : <Icon name={icon} size={15} className="dropdown__item-icon" />}
      {children}
    </>
  )

  if (href !== undefined && disabled !== true) {
    return (
      <a href={href} {...shared} onClick={(event) => onSelect?.(event)}>
        {content}
      </a>
    )
  }

  return (
    <button type="button" {...shared} disabled={disabled} onClick={() => onSelect?.()}>
      {content}
    </button>
  )
}

export default Dropdown
