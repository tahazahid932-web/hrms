/**
 * Keyboard behaviour for a tab list.
 *
 * Activation follows focus: in a panel that is already loaded, an extra Enter press is a step the
 * user did not ask for. Arrow keys move and wrap, Home and End jump to the ends, and a vertical
 * tab list responds to Up and Down instead.
 */

export const TAB_KEYS = Object.freeze(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'])

/**
 * @param {string} key
 * @param {{ index: number, count: number, orientation?: 'horizontal'|'vertical' }} input
 * @returns {{type:'focus',index:number}|{type:'none'}|{type:'activate',index:number}}
 */
export function tabKeyAction(key, { index, count, orientation = 'horizontal' }) {
  const activate = (next) => {
    if (count <= 0) return { type: 'none' }
    const wrapped = (next + count) % count
    return { type: 'activate', index: wrapped }
  }

  if (count <= 0) return { type: 'none' }

  if (key === 'Home') return activate(0)
  if (key === 'End') return activate(count - 1)

  const forward = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight'
  const backward = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft'

  if (key === forward) return activate(index + 1)
  if (key === backward) return activate(index - 1)

  return { type: 'none' }
}

/** Only the selected tab is in the tab order; the arrow keys do the rest. */
export function tabTabIndex(tabIndex, selectedIndex) {
  return tabIndex === selectedIndex ? 0 : -1
}

/** Stable ids that keep `aria-controls` and `aria-labelledby` pointing at each other. */
export function tabIds(baseId, index) {
  return { tabId: `${baseId}-tab-${index}`, panelId: `${baseId}-panel-${index}` }
}

/** The index of a tab by id, falling back to the first tab. */
export function indexOfTab(tabs, id) {
  if (!Array.isArray(tabs) || tabs.length === 0) return -1
  const found = tabs.findIndex((tab) => tab?.id === id)
  return found === -1 ? 0 : found
}
