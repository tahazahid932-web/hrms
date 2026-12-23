import { useId, useRef, useState } from 'react'
import { indexOfTab, tabIds, tabKeyAction, tabTabIndex } from './tabsBehavior.js'

/**
 * A tab list with its panels.
 *
 * Contract
 * - props: `tabs` (`[{ id, label, content }]`), `defaultId`, `onChange`, `label` (the tab list's
 *   accessible name), `orientation`.
 * - `role="tablist"`, `role="tab"`, `role="tabpanel"` with `aria-controls`/`aria-labelledby` wired
 *   both ways; only the selected tab is in the tab order and the arrow keys move between tabs.
 * - activation follows focus. Tabs are for switching between views that are already on the page;
 *   if each tab is a different route, use links instead so the URL follows the user.
 * - `content` is rendered for the selected tab only. A tab that must keep its state alive while
 *   hidden belongs in a screen with its own state, not here.
 */
function Tabs({ tabs = [], defaultId = null, onChange = null, label, orientation = 'horizontal', className = '' }) {
  const generatedId = useId()
  const [selectedIndex, setSelectedIndex] = useState(() => indexOfTab(tabs, defaultId))
  const tabRefs = useRef([])

  if (tabs.length === 0) return null

  const activeIndex = Math.min(Math.max(selectedIndex, 0), tabs.length - 1)
  const active = tabs[activeIndex]

  const select = (index) => {
    if (index === activeIndex) return
    setSelectedIndex(index)
    onChange?.(tabs[index]?.id ?? null)
  }

  const onKeyDown = (event) => {
    const action = tabKeyAction(event.key, { index: activeIndex, count: tabs.length, orientation })
    if (action.type !== 'activate') return
    event.preventDefault()
    select(action.index)
    tabRefs.current[action.index]?.focus()
  }

  const panels = tabIds(generatedId, activeIndex)

  return (
    <div className={`tabs tabs--${orientation} ${className}`.trim()}>
      <div className="tabs__list" role="tablist" aria-label={label} aria-orientation={orientation} onKeyDown={onKeyDown}>
        {tabs.map((tab, index) => {
          const ids = tabIds(generatedId, index)
          const isSelected = index === activeIndex

          return (
            <button
              key={tab.id}
              ref={(element) => {
                tabRefs.current[index] = element
              }}
              type="button"
              role="tab"
              id={ids.tabId}
              className={isSelected ? 'tabs__tab is-selected' : 'tabs__tab'}
              aria-selected={isSelected}
              aria-controls={ids.panelId}
              tabIndex={tabTabIndex(index, activeIndex)}
              onClick={() => select(index)}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      <div
        className="tabs__panel"
        role="tabpanel"
        id={panels.panelId}
        aria-labelledby={panels.tabId}
        tabIndex={0}
      >
        {active?.content ?? null}
      </div>
    </div>
  )
}

export default Tabs
