import { useId } from 'react'
import { fieldClassName, controlClassName } from './variants.js'
import { describedByFor, fieldIdsFor, isInvalid } from './fieldIds.js'

/**
 * A multi-line text input with its label, hint, error and character budget.
 *
 * Contract
 * - props: `label`, `hint`, `error`, `required`, `rows`, `maxLength`, plus `<textarea>` attributes.
 * - when `maxLength` and `value` are both supplied, a remaining-characters counter is shown. It is a
 *   counter, not a rule: the server's own limit is the rule, and a rejected length comes back as a
 *   field error like any other.
 * - `resize` defaults to vertical: a horizontal resize inside a grid breaks the layout of every
 *   screen that uses one.
 */
function Textarea({
  label,
  hint = null,
  error = null,
  required = false,
  labelHidden = false,
  size = 'md',
  rows = 4,
  maxLength = undefined,
  value = undefined,
  id,
  className = '',
  ...rest
}) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const { hintId, errorId } = fieldIdsFor(fieldId)
  const invalid = isInvalid(error)

  const remaining =
    typeof maxLength === 'number' && typeof value === 'string' ? maxLength - value.length : null

  return (
    <div className={fieldClassName({ invalid, className })}>
      <label className={labelHidden ? 'field__label sr-only' : 'field__label'} htmlFor={fieldId}>
        {label}
        {required === true ? (
          <span className="field__required" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>

      <textarea
        id={fieldId}
        rows={rows}
        className={controlClassName({ size, invalid, className: 'control--textarea' })}
        aria-invalid={invalid ? 'true' : undefined}
        aria-describedby={describedByFor(fieldId, { hint, error })}
        aria-required={required === true ? 'true' : undefined}
        maxLength={maxLength}
        value={value}
        {...rest}
      />

      <div className="field__meta">
        {hint !== null ? (
          <p className="field__hint" id={hintId}>
            {hint}
          </p>
        ) : null}
        {remaining === null ? null : (
          <p className={remaining < 0 ? 'field__counter is-over' : 'field__counter'} aria-live="polite">
            {remaining} left
          </p>
        )}
      </div>

      {invalid ? <p className="field__error" id={errorId}>{error}</p> : null}
    </div>
  )
}

export default Textarea
