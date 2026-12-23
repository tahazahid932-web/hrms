import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  COMPACT_MIN_WIDTH,
  DESKTOP_MIN_WIDTH,
  SHELL_ACTION,
  VIEWPORT,
  initialShellState,
  navToggleLabel,
  shellClassName,
  shellReducer,
  viewportFor,
} from '../src/components/layout/shellState.js'
import {
  activeHandle,
  breadcrumbItems,
  pageBadge,
  pageDescription,
  pageTitle,
} from '../src/components/layout/layoutModel.js'
import { resolveNavigation } from '../src/access/navigation.js'
import { capabilitiesFromSession } from '../src/access/capabilities.js'

/**
 * The application shell.
 *
 * Two things are tested here: the navigation state machine (which is where a sidebar gets broken at
 * one breakpoint but not the other), and the source of the shell itself — the landmarks, the skip
 * link, and the absence of controls that lead nowhere.
 */

// ----------------------------------------------------------------- breakpoints

test('the breakpoint boundaries are the ones the stylesheet uses', () => {
  assert.equal(viewportFor(DESKTOP_MIN_WIDTH), VIEWPORT.DESKTOP)
  assert.equal(viewportFor(DESKTOP_MIN_WIDTH - 1), VIEWPORT.COMPACT)
  assert.equal(viewportFor(COMPACT_MIN_WIDTH), VIEWPORT.COMPACT)
  assert.equal(viewportFor(COMPACT_MIN_WIDTH - 1), VIEWPORT.MOBILE)
  assert.equal(viewportFor(375), VIEWPORT.MOBILE)
  assert.equal(viewportFor(1440), VIEWPORT.DESKTOP)
  assert.equal(viewportFor(undefined), VIEWPORT.DESKTOP)
  assert.equal(viewportFor(Number.NaN), VIEWPORT.DESKTOP)
})

test('a desktop starts with the navigation open and expanded, a phone starts with it closed', () => {
  assert.deepEqual(initialShellState({ viewport: VIEWPORT.DESKTOP }), {
    viewport: VIEWPORT.DESKTOP,
    navOpen: true,
    railCollapsed: false,
  })

  assert.deepEqual(initialShellState({ viewport: VIEWPORT.MOBILE }), {
    viewport: VIEWPORT.MOBILE,
    navOpen: false,
    railCollapsed: false,
  })
})

// ------------------------------------------------------------------- the rail

test('on a desktop the toggle collapses the sidebar to a rail, and never hides it', () => {
  const start = initialShellState({ viewport: VIEWPORT.DESKTOP })
  const collapsed = shellReducer(start, { type: SHELL_ACTION.TOGGLE_NAV })

  assert.equal(collapsed.railCollapsed, true)
  assert.equal(collapsed.navOpen, true)
  assert.match(shellClassName(collapsed), /is-rail-collapsed/)
  assert.match(shellClassName(collapsed), /is-sidebar-open/)

  const expanded = shellReducer(collapsed, { type: SHELL_ACTION.TOGGLE_NAV })
  assert.equal(expanded.railCollapsed, false)
  assert.doesNotMatch(shellClassName(expanded), /is-rail-collapsed/)
})

test('the toggle label describes what the press will do at this breakpoint', () => {
  const desktop = initialShellState({ viewport: VIEWPORT.DESKTOP })
  assert.equal(navToggleLabel(desktop), 'Collapse navigation')
  assert.equal(navToggleLabel(shellReducer(desktop, { type: SHELL_ACTION.TOGGLE_NAV })), 'Expand navigation')

  const mobile = initialShellState({ viewport: VIEWPORT.MOBILE })
  assert.equal(navToggleLabel(mobile), 'Open navigation')
  assert.equal(navToggleLabel(shellReducer(mobile, { type: SHELL_ACTION.OPEN_NAV })), 'Close navigation')
})

// ----------------------------------------------------------------- the drawer

test('below the desktop breakpoint the toggle opens and closes a drawer', () => {
  const start = initialShellState({ viewport: VIEWPORT.COMPACT })

  assert.equal(start.navOpen, false)
  assert.match(shellClassName(start), /is-sidebar-collapsed/)

  const open = shellReducer(start, { type: SHELL_ACTION.TOGGLE_NAV })
  assert.equal(open.navOpen, true)
  assert.equal(open.railCollapsed, false)
  assert.match(shellClassName(open), /is-sidebar-open/)

  assert.equal(shellReducer(open, { type: SHELL_ACTION.CLOSE_NAV }).navOpen, false)
  assert.equal(shellReducer(open, { type: SHELL_ACTION.TOGGLE_NAV }).navOpen, false)
})

test('choosing a destination closes the drawer, and does nothing to a desktop rail', () => {
  const drawer = shellReducer(initialShellState({ viewport: VIEWPORT.MOBILE }), {
    type: SHELL_ACTION.OPEN_NAV,
  })

  assert.equal(shellReducer(drawer, { type: SHELL_ACTION.ROUTE_CHANGED }).navOpen, false)

  const desktop = shellReducer(initialShellState({ viewport: VIEWPORT.DESKTOP }), {
    type: SHELL_ACTION.TOGGLE_NAV,
  })
  assert.deepEqual(shellReducer(desktop, { type: SHELL_ACTION.ROUTE_CHANGED }), desktop)
})

test('crossing a breakpoint resets the navigation to what that layout can show', () => {
  const openDrawer = shellReducer(initialShellState({ viewport: VIEWPORT.MOBILE }), {
    type: SHELL_ACTION.OPEN_NAV,
  })

  const desktop = shellReducer(openDrawer, { type: SHELL_ACTION.SET_VIEWPORT, viewport: VIEWPORT.DESKTOP })
  assert.equal(desktop.navOpen, true)

  const backToMobile = shellReducer(desktop, { type: SHELL_ACTION.SET_VIEWPORT, viewport: VIEWPORT.MOBILE })
  assert.equal(backToMobile.navOpen, false)

  // The rail preference survives a resize: it is a desktop-only detail, not a navigation state.
  const railed = shellReducer(desktop, { type: SHELL_ACTION.TOGGLE_RAIL })
  assert.equal(shellReducer(railed, { type: SHELL_ACTION.SET_VIEWPORT, viewport: VIEWPORT.COMPACT }).railCollapsed, true)
})

test('setting the viewport that is already current does not create a new state', () => {
  const state = initialShellState({ viewport: VIEWPORT.DESKTOP })
  assert.equal(shellReducer(state, { type: SHELL_ACTION.SET_VIEWPORT, viewport: VIEWPORT.DESKTOP }), state)
  assert.equal(shellReducer(state, { type: 'unknown-action' }), state)
})

// ------------------------------------------------------------- route metadata

test('the deepest handle wins, so a child route titles the page', () => {
  const matches = [
    { handle: { title: 'Root' } },
    { handle: undefined },
    { handle: { title: 'My requests' } },
  ]

  assert.equal(pageTitle(activeHandle(matches)), 'My requests')
  assert.deepEqual(activeHandle([]), {})
  assert.deepEqual(activeHandle(null), {})
})

test('breadcrumbs accept strings and objects, and drop anything that is not a label', () => {
  const items = breadcrumbItems({
    breadcrumbs: ['Employee self-service', { label: 'Requests', to: '/employee/requests' }, null, { nope: true }, ''],
  })

  assert.deepEqual(items, [
    { label: 'Employee self-service' },
    { label: 'Requests', to: '/employee/requests' },
  ])
  assert.deepEqual(breadcrumbItems({}), [])
  assert.deepEqual(breadcrumbItems({ breadcrumbs: 'nope' }), [])
})

test('a page without a title, badge or description renders none of them, rather than an empty string', () => {
  assert.equal(pageTitle({}), 'Dashboard')
  assert.equal(pageTitle({ title: '' }), 'Dashboard')
  assert.equal(pageBadge({}), null)
  assert.equal(pageDescription({}), null)
  assert.equal(pageDescription({ description: 'A page' }), 'A page')
})

// ------------------------------------------------------------------ the shell

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('the layout keeps one main landmark, a skip link and a navigation landmark', () => {
  const layout = read('../src/components/layout/AppLayout.jsx')
  const sidebar = read('../src/components/layout/Sidebar.jsx')

  assert.match(layout, /href="#main-content"/)
  assert.match(layout, /<main className="app-content" id="main-content">/)
  assert.equal(
    layout.match(/<main className=/g)?.length,
    1,
    'a page must have exactly one main landmark',
  )
  assert.match(sidebar, /<aside[^>]*id="app-sidebar"/)
  assert.match(sidebar, /aria-label="Main navigation"/)
})

test('the active destination is marked with aria-current, not with a class alone', () => {
  const nav = read('../src/components/layout/SidebarNav.jsx')

  assert.match(nav, /aria-current=\{active \? 'page' : undefined\}/)
  assert.match(nav, /isItemActive\(pathname, item\)/)
})

test('the header carries no control that cannot do anything', () => {
  const topbar = read('../src/components/layout/Topbar.jsx')

  assert.doesNotMatch(topbar, /type="search"/, 'there is no search endpoint, so there must be no search box')
  assert.doesNotMatch(topbar, /not available yet/i)
  assert.match(topbar, /NotificationsMenu/)
  assert.match(topbar, /UserMenu/)
})

test('a screen that throws is caught without taking the shell down with it', () => {
  const layout = read('../src/components/layout/AppLayout.jsx')

  assert.match(layout, /<ErrorBoundary>\s*<Outlet \/>\s*<\/ErrorBoundary>/)
})

test('the sidebar renders only resolved items, and never a disabled placeholder', () => {
  const nav = read('../src/components/layout/SidebarNav.jsx')

  assert.doesNotMatch(nav, /is-placeholder/)
  assert.doesNotMatch(nav, /Soon/)
  assert.match(nav, /groups\.map/)
})

test('the account menu offers exactly the destinations that exist', () => {
  const menu = read('../src/components/layout/UserMenu.jsx')

  assert.match(menu, /\/change-password/)
  assert.match(menu, /Sign out everywhere/)
  assert.doesNotMatch(menu, />\s*Settings\s*</, 'the menu must not offer a Settings entry')
  assert.match(menu, /hasEmployeeRecord === true/)
})

test('the notification bell is absent for an account without an employee record', () => {
  const topbar = read('../src/components/layout/Topbar.jsx')

  assert.match(topbar, /<NotificationsMenu enabled=\{hasEmployeeRecord === true\} \/>/)
})

test('nothing in the shell decides authority itself', () => {
  const layout = read('../src/components/layout/AppLayout.jsx')
  const nav = read('../src/components/layout/SidebarNav.jsx')

  // Permissions arrive through the capability model, never from an account type in the shell.
  assert.doesNotMatch(layout, /accountType ===/)
  assert.doesNotMatch(nav, /accountType/)
  assert.match(layout, /resolveNavigation\(\{ capabilities, hasEmployeeRecord \}\)/)
})

test('an unknown capability produces a short, honest navigation and an explanatory note', () => {
  const groups = resolveNavigation({ capabilities: capabilitiesFromSession({}), hasEmployeeRecord: false })

  assert.deepEqual(groups.map((group) => group.label), ['Overview'])
  assert.equal(groups[0].items.length, 1)
})
