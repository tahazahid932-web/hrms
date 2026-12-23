/**
 * Keyboard behaviour for a popup menu (the `Dropdown` and the user menu).
 *
 * The rules are the WAI-ARIA menu pattern, reduced to what this product needs: arrows move, Home
 * and End jump, Enter and Space activate, Escape closes, Tab closes and lets the browser continue.
 * Disabled entries are skipped rather than focused, because a menu you can tab onto but not use is
 * a trap.
 */

/** Keys that open a closed menu. */
export function menuOpenKeyAction(key) {
  if (key === 'ArrowDown' || key === 'Enter' || key === ' ') return { type: 'open', index: 'first' }
  if (key === 'ArrowUp') return { type: 'open', index: 'last' }
  return { type: 'none' }
}

function enabledIndexes(items) {
  const out = []
  items.forEach((item, index) => {
    if (item?.disabled !== true) out.push(index)
  })
  return out
}

/**
 * The next enabled entry in a direction, wrapping at the ends.
 *
 * @param {Array<{ disabled?: boolean }>} items
 * @param {number} from current index, or -1 when the menu just opened
 * @param {1|-1} direction
 * @returns {number} the index to focus, or -1 when every entry is disabled
 */
export function nextEnabledIndex(items, from, direction) {
  const enabled = enabledIndexes(items)
  if (enabled.length === 0) return -1

  if (from < 0) return direction === 1 ? enabled[0] : enabled[enabled.length - 1]

  const position = enabled.indexOf(from)
  if (position === -1) return direction === 1 ? enabled[0] : enabled[enabled.length - 1]

  return enabled[(position + direction + enabled.length) % enabled.length]
}

/**
 * What a key does inside an open menu.
 *
 * @param {string} key
 * @param {{ items: Array<{ disabled?: boolean, href?: string|null }>, index: number }} input
 * @returns {{type:'none'}|{type:'move',index:number}|{type:'close',focusTrigger:boolean}|
 *   {type:'activate',index:number}}
 */
export function menuKeyAction(key, { items = [], index = -1 } = {}) {
  if (key === 'Escape') return { type: 'close', focusTrigger: true }
  if (key === 'Tab') return { type: 'close', focusTrigger: false }
  if (key === 'ArrowDown') return { type: 'move', index: nextEnabledIndex(items, index, 1) }
  if (key === 'ArrowUp') return { type: 'move', index: nextEnabledIndex(items, index, -1) }
  if (key === 'Home') return { type: 'move', index: nextEnabledIndex(items, -1, 1) }
  if (key === 'End') return { type: 'move', index: nextEnabledIndex(items, -1, -1) }
  if (key === 'Enter' || key === ' ') {
    if (index < 0 || items[index]?.disabled === true) return { type: 'none' }
    return { type: 'activate', index }
  }
  return { type: 'none' }
}

/** The roving `tabIndex` of an entry: only the active one is reachable by Tab. */
export function menuItemTabIndex(item, index, activeIndex) {
  if (item?.disabled === true) return -1
  return index === activeIndex ? 0 : -1
}
