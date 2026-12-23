import { useId } from 'react'
import { fieldClassName, controlClassName } from './variants.js'
import { describedByFor, fieldIdsFor, isInvalid } from './fieldIds.js'

/**
 * A native select with its label, hint and error.
 *
 * Contract
 * - props: `label`, `options` (`[{ value, label }]`), `placeholder` (a disabled first entry for "no
 *   choice yet"), `hint`, `error`, `required`, `size`, `labelHidden`, plus `<select>` attributes.
 * - native on purpose: the platform picker is faster, works offline and is already accessible. A
 *   custom listbox would be a large amount of code to reimplement type-ahead and screen-reader
 *   support worse than the browser already does.
 * - options come from the caller. This component never fetches a reference list.
 */
function Select({
  label,
  options = [],
  placeholder = null,
  hint = null,
  error = null,
  required = false,
  labelHidden = false,
  size = 'md',
  id,
  className = '',
  children,
  ...rest
}) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const { hintId, errorId } = fieldIdsFor(fieldId)
  const invalid = isInvalid(error)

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

      <div className="field__control">
        <select
          id={fieldId}
          className={controlClassName({ size, invalid, className: 'control--select' })}
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={describedByFor(fieldId, { hint, error })}
          aria-required={required === true ? 'true' : undefined}
          {...rest}
        >
          {placeholder !== null ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          {children}
        </select>
      </div>

      {hint !== null ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}

      {invalid ? <p className="field__error" id={errorId}>{error}</p> : null}
    </div>
  )
}

export default Select
