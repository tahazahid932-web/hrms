/**
 * An indeterminate progress indicator.
 *
 * Contract: it is decorative unless `label` is given, in which case the label is announced once
 * through a visually hidden span. A spinner never replaces the text that says what is happening —
 * `LoadingState` pairs the two.
 */
function Spinner({ size = 16, label = null, className = '' }) {
  return (
    <span className={`spinner ${className}`.trim()} style={{ width: size, height: size }}>
      <span className="spinner__ring" aria-hidden="true" />
      {label !== null ? <span className="sr-only">{label}</span> : null}
    </span>
  )
}

export default Spinner
