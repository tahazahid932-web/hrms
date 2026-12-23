/**
 * Join class names.
 *
 * Accepts strings, arrays, and `{ className: condition }` objects so a component can express its
 * states next to each other without building a string by hand:
 *
 *     cx('button', `button--${variant}`, { 'is-loading': loading }, className)
 *
 * Falsy entries are dropped, so `undefined`, `false`, `''` and `null` are safe to pass.
 */
export function cx(...parts) {
  const out = []

  const push = (value) => {
    if (value === null || value === undefined || value === false || value === '') return
    if (typeof value === 'string' || typeof value === 'number') {
      out.push(String(value))
      return
    }
    if (Array.isArray(value)) {
      for (const entry of value) push(entry)
      return
    }
    if (typeof value === 'object') {
      for (const [name, condition] of Object.entries(value)) {
        if (condition) out.push(name)
      }
    }
  }

  for (const part of parts) push(part)

  return out.join(' ')
}

export default cx
