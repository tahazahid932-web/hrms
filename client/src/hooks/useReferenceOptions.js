import { useResource } from './useResource.js'

/**
 * The rows behind a `<Select>` in a form: branches, departments, designations, positions, locations.
 *
 * A picker is a read of somebody else's catalogue, and that read has the same five outcomes as any
 * other: loading, rows, nothing yet, refused, failed. Collapsing them into "no options" would tell a
 * user with no `department.read` that there are no departments, which is a different — and wrong —
 * statement. So the status travels with the rows and a form says what it found.
 *
 * `key` is the invalidation key, and it belongs under the resource's own subtree (`branches:ref`);
 * a write that bumps `branches` refreshes the picker without a second mechanism.
 *
 * @param {{ key: string, load: (options: { signal: AbortSignal }) => Promise<unknown> }} options
 */
export function useReferenceOptions({ key, load }) {
  const resource = useResource(key, load)
  const rows = resource.status === 'ready' ? resource.data.data : []

  return {
    status: resource.status,
    rows,
    failure: resource.failure,
    reload: resource.reload,
  }
}

/** `[{ value, label }]` from rows, skipping a row that has no id. */
export function optionsFrom(rows, labelOf) {
  return rows
    .filter((row) => typeof row?.id === 'string' && row.id !== '')
    .map((row) => ({ value: row.id, label: labelOf(row) }))
}

/** A sentence for a picker whose read failed, so a form can explain instead of showing nothing. */
export function describePickerFailure(status, noun, failure) {
  if (status === 'forbidden') {
    return `Your account cannot read the ${noun} list, so this cannot be filled in. Ask an administrator for read access to ${noun}.`
  }
  if (status === 'error') {
    return failure?.message ?? `The ${noun} list could not be loaded.`
  }
  if (status === 'empty') return `No ${noun} exists yet. Create one first, then come back.`
  return null
}

export default useReferenceOptions
