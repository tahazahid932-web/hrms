import { useId } from 'react'

/**
 * A short explanation attached to a control.
 *
 * Contract
 * - props: `label` (the text), `placement` ('top' | 'bottom'), `children` (the one element it
 *   describes), `className`.
 * - the tooltip is text, not a place for a paragraph or a link: it is only reachable by pointer and
 *   by focus, so anything essential has to exist in the page as well.
 * - it opens on hover and on keyboard focus (`:focus-within`), never on click, and it is bound with
 *   `aria-describedby` so a screen reader announces it with the control.
 */
function Tooltip({ label, placement = 'top', className = '', children }) {
  const generatedId = useId()
  const tooltipId = `${generatedId}-tooltip`

  return (
    <span className={`tooltip tooltip--${placement} ${className}`.trim()} aria-describedby={tooltipId}>
      {children}
      <span className="tooltip__bubble" role="tooltip" id={tooltipId}>
        {label}
      </span>
    </span>
  )
}

export default Tooltip
