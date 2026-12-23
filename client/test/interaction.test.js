import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canDismiss,
  focusReturnTarget,
  initialFocusIndex,
  nextFocusIndex,
  shouldCloseOnKey,
  wrapIndex,
} from '../src/components/ui/dialogBehavior.js'
import {
  menuItemTabIndex,
  menuKeyAction,
  menuOpenKeyAction,
  nextEnabledIndex,
} from '../src/components/ui/menuBehavior.js'
import { indexOfTab, tabIds, tabKeyAction, tabTabIndex } from '../src/components/ui/tabsBehavior.js'

/**
 * Keyboard behaviour of the overlays, tested as functions.
 *
 * These are the rules a keyboard user depends on and a pointer user never sees: where focus goes,
 * what Escape does while a save is running, which entry the arrow keys skip. All of it is decided in
 * small pure modules, so it can be verified without a browser.
 */

// ------------------------------------------------------------------- dialogs

test('Tab wraps forward from the last element and Shift+Tab wraps back from the first', () => {
  assert.equal(nextFocusIndex({ count: 3, current: 0 }), 1)
  assert.equal(nextFocusIndex({ count: 3, current: 2 }), 0)
  assert.equal(nextFocusIndex({ count: 3, current: 0, shift: true }), 2)
  assert.equal(nextFocusIndex({ count: 3, current: 1, shift: true }), 0)
})

test('Tab from outside the dialog enters at the first or last element', () => {
  assert.equal(wrapIndex(-1, 4, 1), 0)
  assert.equal(wrapIndex(-1, 4, -1), 3)
})

test('a dialog with nothing focusable reports no target instead of throwing', () => {
  assert.equal(nextFocusIndex({ count: 0, current: -1 }), -1)
  assert.equal(initialFocusIndex({ count: 0 }), -1)
})

test('focus lands on the element marked for it, otherwise on the first', () => {
  assert.equal(initialFocusIndex({ count: 4, autofocusIndex: 2 }), 2)
  assert.equal(initialFocusIndex({ count: 4, autofocusIndex: -1 }), 0)
  assert.equal(initialFocusIndex({ count: 4, autofocusIndex: 9 }), 0)
})

test('Escape closes a dialog unless a request is in flight or it is not dismissible', () => {
  assert.equal(shouldCloseOnKey('Escape', {}), true)
  assert.equal(shouldCloseOnKey('Escape', { busy: true }), false)
  assert.equal(shouldCloseOnKey('Escape', { dismissible: false }), false)
  assert.equal(shouldCloseOnKey('Enter', {}), false)
  assert.equal(canDismiss({ busy: true }), false)
  assert.equal(canDismiss({ dismissible: false }), false)
  assert.equal(canDismiss({}), true)
})

test('focus returns to the element that opened the dialog, when it still exists', () => {
  const trigger = { isConnected: true, focus() {} }

  assert.equal(focusReturnTarget(trigger, {}), trigger)
  assert.equal(focusReturnTarget({ isConnected: false, focus() {} }, {}), null)
  assert.equal(focusReturnTarget(null, {}), null)
  assert.equal(focusReturnTarget({}, {}), null)
})

// --------------------------------------------------------------------- menus

test('arrow keys skip disabled entries and wrap at the ends', () => {
  const items = [{}, { disabled: true }, {}, { disabled: true }]

  assert.equal(nextEnabledIndex(items, 0, 1), 2)
  assert.equal(nextEnabledIndex(items, 2, 1), 0)
  assert.equal(nextEnabledIndex(items, 0, -1), 2)
  assert.equal(nextEnabledIndex(items, -1, 1), 0)
  assert.equal(nextEnabledIndex(items, -1, -1), 2)
})

test('a menu where everything is disabled has no focus target', () => {
  assert.equal(nextEnabledIndex([{ disabled: true }, { disabled: true }], -1, 1), -1)
})

test('menu keys map to move, close and activate', () => {
  const items = [{}, {}, { disabled: true }]

  assert.deepEqual(menuKeyAction('ArrowDown', { items, index: 0 }), { type: 'move', index: 1 })
  assert.deepEqual(menuKeyAction('Home', { items, index: 1 }), { type: 'move', index: 0 })
  assert.deepEqual(menuKeyAction('End', { items, index: 0 }), { type: 'move', index: 1 })
  assert.deepEqual(menuKeyAction('Escape', { items, index: 1 }), { type: 'close', focusTrigger: true })
  assert.deepEqual(menuKeyAction('Tab', { items, index: 1 }), { type: 'close', focusTrigger: false })
  assert.deepEqual(menuKeyAction('Enter', { items, index: 1 }), { type: 'activate', index: 1 })
  assert.deepEqual(menuKeyAction('Enter', { items, index: 2 }), { type: 'none' })
})

test('a menu opens on the keys a keyboard user expects', () => {
  assert.deepEqual(menuOpenKeyAction('ArrowDown'), { type: 'open', index: 'first' })
  assert.deepEqual(menuOpenKeyAction('ArrowUp'), { type: 'open', index: 'last' })
  assert.deepEqual(menuOpenKeyAction('Enter'), { type: 'open', index: 'first' })
  assert.deepEqual(menuOpenKeyAction('a'), { type: 'none' })
})

test('only the active menu entry is in the tab order, and a disabled entry never is', () => {
  assert.equal(menuItemTabIndex({}, 0, 0), 0)
  assert.equal(menuItemTabIndex({}, 1, 0), -1)
  assert.equal(menuItemTabIndex({ disabled: true }, 0, 0), -1)
})

// ---------------------------------------------------------------------- tabs

test('tab keys move with the arrow that matches the orientation', () => {
  assert.deepEqual(tabKeyAction('ArrowRight', { index: 0, count: 3 }), { type: 'activate', index: 1 })
  assert.deepEqual(tabKeyAction('ArrowLeft', { index: 0, count: 3 }), { type: 'activate', index: 2 })
  assert.deepEqual(tabKeyAction('Home', { index: 2, count: 3 }), { type: 'activate', index: 0 })
  assert.deepEqual(tabKeyAction('End', { index: 0, count: 3 }), { type: 'activate', index: 2 })
  assert.deepEqual(tabKeyAction('ArrowDown', { index: 0, count: 3 }), { type: 'none' })
  assert.deepEqual(
    tabKeyAction('ArrowDown', { index: 0, count: 3, orientation: 'vertical' }),
    { type: 'activate', index: 1 },
  )
  assert.deepEqual(tabKeyAction('Escape', { index: 0, count: 3 }), { type: 'none' })
})

test('an empty tab list has nothing to activate', () => {
  assert.deepEqual(tabKeyAction('ArrowRight', { index: 0, count: 0 }), { type: 'none' })
})

test('tab ids stay paired and only the selected tab is tabbable', () => {
  assert.deepEqual(tabIds('x', 1), { tabId: 'x-tab-1', panelId: 'x-panel-1' })
  assert.equal(tabTabIndex(0, 1), -1)
  assert.equal(tabTabIndex(1, 1), 0)
})

test('a tab id that no longer exists falls back to the first tab', () => {
  const tabs = [{ id: 'a' }, { id: 'b' }]

  assert.equal(indexOfTab(tabs, 'b'), 1)
  assert.equal(indexOfTab(tabs, 'gone'), 0)
  assert.equal(indexOfTab([], 'a'), -1)
})
