/**
 * The identifiers that bind a control to its label, its hint and its error.
 *
 * A screen reader announces a field as "Email, invalid, Please enter a work email" only when
 * `aria-describedby` lists the hint and the error, and `aria-invalid` is set. Getting that wiring
 * right per screen is how it gets forgotten, so these two functions build it once and the form
 * primitives use nothing else.
 */

/** @returns {{ hintId: string, errorId: string }} */
export function fieldIdsFor(id) {
  const base = typeof id === 'string' && id !== '' ? id : 'field'
  return { hintId: `${base}-hint`, errorId: `${base}-error` }
}

/**
 * The value of `aria-describedby`: the hint, the error, or both, in that order. `undefined` when the
 * field has neither, so the attribute is omitted rather than rendered empty.
 */
export function describedByFor(id, { hint = null, error = null } = {}) {
  const { hintId, errorId } = fieldIdsFor(id)
  const parts = []

  if (hint !== null && hint !== undefined && hint !== '') parts.push(hintId)
  if (error !== null && error !== undefined && error !== '') parts.push(errorId)

  return parts.length === 0 ? undefined : parts.join(' ')
}

/** True when a field must be marked as invalid. */
export function isInvalid(error) {
  return error !== null && error !== undefined && error !== ''
}
