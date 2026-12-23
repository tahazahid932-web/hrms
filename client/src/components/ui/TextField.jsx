import { useId } from 'react'
import { fieldClassName, controlClassName } from './variants.js'
import { describedByFor, fieldIdsFor, isInvalid } from './fieldIds.js'
import Icon from './Icon.jsx'

/**
 * A single-line text input with its label, hint and error.
 *
 * Contract
 * - props: `label` (required), `hint`, `error`, `required`, `size`, `leadingIcon`, plus every
 *   `<input>` attribute. `type` defaults to `text`.
 * - the label is always rendered; pass `labelHidden` for a control whose purpose is stated by its
 *   surroundings (a search box inside a toolbar), and it stays available to a screen reader.
 * - `error` is the server's message for this field (`details[]` mapped by `lib/errors.js`). It is
 *   rendered under the input, bound with `aria-describedby`, and marks the input `aria-invalid`.
 *   The product never shows a validation message in a toast.
 * - the component does not validate. The server does, and affordances such as `required` or
 *   `maxLength` are passed through by the caller.
 */
function TextField({
  label,
  hint = null,
  error = null,
  required = false,
  labelHidden = false,
  size = 'md',
  leadingIcon = null,
  id,
  className = '',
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
        {leadingIcon !== null ? <Icon name={leadingIcon} size={16} className="field__icon" /> : null}
        <input
          id={fieldId}
          className={controlClassName({ size, invalid, className: leadingIcon === null ? '' : 'control--with-icon' })}
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={describedByFor(fieldId, { hint, error })}
          aria-required={required === true ? 'true' : undefined}
          {...rest}
        />
      </div>

      {hint !== null ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}

      {invalid ? (
        <p className="field__error" id={errorId}>
          <Icon name="alertCircle" size={14} />
          {error}
        </p>
      ) : null}
    </div>
  )
}

export default TextField
