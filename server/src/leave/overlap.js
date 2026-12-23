/**
 * Date-range overlap predicates for leave (LM-1 groundwork).
 *
 * Pure functions over business dates. Which statuses count as "occupying the calendar" is policy
 * (LD-12, waiting for approval), so the caller passes the existing ranges it considers active; this
 * module only answers whether two inclusive ranges touch.
 */

/** Two inclusive `YYYY-MM-DD` ranges overlap when each starts before the other ends. */
export function rangesOverlap(left, right) {
  return left.from <= right.to && right.from <= left.to
}

/** The overlapping span of two ranges, or `null`. */
export function overlapOf(left, right) {
  if (!rangesOverlap(left, right)) return null

  return {
    from: left.from > right.from ? left.from : right.from,
    to: left.to < right.to ? left.to : right.to,
  }
}

/**
 * Every existing range that touches the candidate, with the shared span.
 *
 * `existing` rows need `from` and `to`; any other fields are passed through untouched so a caller
 * can report which request conflicts without a second query.
 */
export function findOverlaps(candidate, existing = []) {
  return existing
    .filter((range) => rangesOverlap(candidate, range))
    .map((range) => ({ range, overlap: overlapOf(candidate, range) }))
}

/** Convenience predicate for the common "is this request free" question. */
export function hasOverlap(candidate, existing = []) {
  return existing.some((range) => rangesOverlap(candidate, range))
}
