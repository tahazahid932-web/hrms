import { useEffect, useId, useRef } from 'react'
import { cx } from '../../lib/classNames.js'
import { describedByFor, fieldIdsFor, isInvalid } from './fieldIds.js'

/**
 * A checkbox with its label, hint and error.
 *
 * Contract
 * - props: `label` (required), `hint`, `error`, `indeterminate`, plus `<input type="checkbox">`
 *   attributes. The label sits after the box and is part of the click target.
 * - `indeterminate` is a DOM property, not an attribute, so it is applied through a ref. It is used
 *   by "select all" controls whose rows are partly selected.
 * - a checkbox is a choice, not a confirmation. A destructive confirmation is a dialog with a verb on
 *   the button, because a box you can tick by accident is not consent.
 */
function Checkbox({ label, hint = null, error = null, indeterminate = false, id, className = '', ...rest }) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const { hintId, errorId } = fieldIdsFor(fieldId)
  const invalid = isInvalid(error)
  const inputRef = useRef(null)

  useEffect(() => {
    if (inputRef.current !== null) inputRef.current.indeterminate = indeterminate === true
  }, [indeterminate])

  return (
    <div className={cx('checkbox-field', { 'is-invalid': invalid }, className)}>
      <div className="checkbox-field__row">
        <input
          ref={inputRef}
          id={fieldId}
          type="checkbox"
          className="checkbox-field__input"
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={describedByFor(fieldId, { hint, error })}
          {...rest}
        />
        <label className="checkbox-field__label" htmlFor={fieldId}>
          {label}
        </label>
      </div>

      {hint !== null ? (
        <p className="field__hint checkbox-field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}

      {invalid ? (
        <p className="field__error checkbox-field__hint" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  )
}

export default Checkbox
