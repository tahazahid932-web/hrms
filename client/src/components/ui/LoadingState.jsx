import Spinner from './Spinner.jsx'

/**
 * "Something is loading, and here is what."
 *
 * Contract
 * - props: `label` (required — say what is loading, not "Loading…"), `inline`, `className`.
 * - announces itself once through `role="status"`; the spinner is decorative.
 * - it never appears for less than an eye blink on purpose: the states that own it decide when to
 *   show it, and this component does not add a delay of its own.
 */
function LoadingState({ label, inline = false, className = '' }) {
  return (
    <div
      className={`loading-state${inline ? ' loading-state--inline' : ''} ${className}`.trim()}
      role="status"
      aria-live="polite"
    >
      <Spinner size={inline ? 14 : 18} />
      <span className="loading-state__label">{label}</span>
    </div>
  )
}

export default LoadingState
