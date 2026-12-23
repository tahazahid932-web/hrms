/**
 * The shell's navigation state.
 *
 * Two different behaviours share one piece of state, and conflating them is how sidebars end up
 * broken at one breakpoint:
 *
 * - on a **desktop** the navigation is always present, and the toggle collapses it to a rail;
 * - below the desktop breakpoint it is a drawer: hidden by default, opened by the toggle, and closed
 *   again by `Escape`, by the scrim, or by choosing a destination.
 *
 * Keeping the rules in a reducer means they can be tested without a browser, and the layout only
 * renders what the state says.
 */

export const VIEWPORT = Object.freeze({
  DESKTOP: 'desktop',
  COMPACT: 'compact',
  MOBILE: 'mobile',
})

/** The width at which the sidebar stops being a drawer. Matches the media queries in `layout.css`. */
export const DESKTOP_MIN_WIDTH = 1024
export const COMPACT_MIN_WIDTH = 768

/** @returns {'desktop'|'compact'|'mobile'} */
export function viewportFor(width) {
  if (typeof width !== 'number' || Number.isNaN(width)) return VIEWPORT.DESKTOP
  if (width >= DESKTOP_MIN_WIDTH) return VIEWPORT.DESKTOP
  if (width >= COMPACT_MIN_WIDTH) return VIEWPORT.COMPACT
  return VIEWPORT.MOBILE
}

export const SHELL_ACTION = Object.freeze({
  TOGGLE_NAV: 'toggle-nav',
  OPEN_NAV: 'open-nav',
  CLOSE_NAV: 'close-nav',
  TOGGLE_RAIL: 'toggle-rail',
  SET_VIEWPORT: 'set-viewport',
  ROUTE_CHANGED: 'route-changed',
})

/** @returns {{ viewport: string, navOpen: boolean, railCollapsed: boolean }} */
export function initialShellState({ viewport = VIEWPORT.DESKTOP } = {}) {
  return {
    viewport,
    navOpen: viewport === VIEWPORT.DESKTOP,
    railCollapsed: false,
  }
}

export function shellReducer(state, action) {
  switch (action?.type) {
    case SHELL_ACTION.TOGGLE_NAV:
      if (state.viewport === VIEWPORT.DESKTOP) {
        return { ...state, railCollapsed: state.railCollapsed !== true }
      }
      return { ...state, navOpen: state.navOpen !== true }

    case SHELL_ACTION.OPEN_NAV:
      return { ...state, navOpen: true }

    case SHELL_ACTION.CLOSE_NAV:
      return { ...state, navOpen: false }

    case SHELL_ACTION.TOGGLE_RAIL:
      return { ...state, railCollapsed: state.railCollapsed !== true }

    case SHELL_ACTION.SET_VIEWPORT: {
      const viewport = action.viewport
      if (viewport === state.viewport) return state
      return { ...state, viewport, navOpen: viewport === VIEWPORT.DESKTOP }
    }

    case SHELL_ACTION.ROUTE_CHANGED:
      if (state.viewport === VIEWPORT.DESKTOP) return state
      return state.navOpen === true ? { ...state, navOpen: false } : state

    default:
      return state
  }
}

/** The class names the shell's CSS keys on. */
export function shellClassName(state) {
  const classes = ['app-shell']
  classes.push(state.navOpen === true ? 'is-sidebar-open' : 'is-sidebar-collapsed')
  if (state.railCollapsed === true) classes.push('is-rail-collapsed')
  return classes.join(' ')
}

/**
 * The toggle's accessible name has to describe what pressing it does, which depends on the
 * breakpoint and on the current state. Getting this wrong is a classic mismatch between the label and
 * the behaviour, so it is decided here and tested.
 */
export function navToggleLabel(state) {
  if (state.viewport === VIEWPORT.DESKTOP) {
    return state.railCollapsed === true ? 'Expand navigation' : 'Collapse navigation'
  }
  return state.navOpen === true ? 'Close navigation' : 'Open navigation'
}
