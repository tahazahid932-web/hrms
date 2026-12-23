/**
 * Enum codes as words.
 *
 * The server sends enum codes (`HEAD_OFFICE`, `PARKING_BAY`); the interface says "Head office" and
 * "Parking bay". Every module keeps its own list of codes and its own label map, because the codes
 * belong to the schema; these three functions are the shared way of turning one into the other, so
 * two modules cannot spell the same fallback differently.
 */

/** A code as words, for a value the label maps do not know. */
export function humaniseCode(code) {
  if (typeof code !== 'string' || code === '') return '—'
  const words = code.toLowerCase().replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The label for an enum code, falling back to the code itself. */
export function labelFor(labels, code) {
  if (typeof code !== 'string' || code === '') return '—'
  return labels[code] ?? humaniseCode(code)
}

/** `[{ value, label }]` for a `<Select>`, in the order the enum declares. */
export function selectOptions(codes, labels) {
  return codes.map((code) => ({ value: code, label: labelFor(labels, code) }))
}

export default { humaniseCode, labelFor, selectOptions }
