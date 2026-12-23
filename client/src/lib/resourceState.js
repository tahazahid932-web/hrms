import { describeFailure, isSessionEnded } from './errors.js'

/**
 * The state of one read, as a value.
 *
 * A screen has five things it can show, and they are not interchangeable: it is loading, it has
 * content, it has content that happens to be empty, it is refused, or it failed. Keeping them apart
 * as a status rather than as a pile of booleans is what stops the classic pair of bugs — an empty
 * list drawn as "loading forever", and a refusal drawn as "no records", which reads as a fact about
 * the data when it is a fact about the account.
 *
 * `FORBIDDEN` is deliberately not `ERROR`: a `403` on a read is an answer ("your scope does not
 * include this"), it will not change if the user tries again, and it is not a fault to apologise
 * for. A `401` is neither: the session is gone and the guards take over, so it is reported as an
 * error that names signing in as the next step.
 */

export const RESOURCE_STATUS = Object.freeze({
  IDLE: 'idle',
  LOADING: 'loading',
  READY: 'ready',
  EMPTY: 'empty',
  FORBIDDEN: 'forbidden',
  ERROR: 'error',
})

/** The state before anything was asked. */
export function initialResourceState() {
  return { status: RESOURCE_STATUS.IDLE, data: null, pagination: null, failure: null }
}

/**
 * True when a successful answer contains nothing to show.
 *
 * The three shapes the API returns for "nothing" are all here on purpose: an empty list, a record
 * that does not exist (`data: null`, as `GET /locations/:id/parent` answers), and the same wrapped
 * in a list member. A zero count is *content* — a dashboard that says 0 employees is telling the
 * truth — so numbers are never treated as empty.
 *
 * @param {unknown} result
 */
export function isEmptyResult(result) {
  if (result === null || result === undefined) return true
  if (Array.isArray(result)) return result.length === 0
  if (typeof result !== 'object') return false
  if (Array.isArray(result.data)) return result.data.length === 0
  if (Object.hasOwn(result, 'data') && (result.data === null || result.data === undefined)) return true
  return false
}

/**
 * Classify a failed read: refused (`403`), session ended (`401`), or a fault worth retrying.
 *
 * @param {unknown} error
 * @returns {'FORBIDDEN'|'SESSION'|'FAILED'}
 */
export function failureKind(error) {
  if (isSessionEnded(error)) return 'SESSION'
  if (error?.status === 403) return 'FORBIDDEN'
  return 'FAILED'
}

/**
 * @param {{ status: string, data: unknown, pagination: unknown, failure: unknown }} state
 * @param {{ type: 'load'|'ready'|'failure'|'reset', result?: unknown, error?: unknown,
 *   keepData?: boolean }} action
 */
export function resourceReducer(state, action) {
  switch (action?.type) {
    case 'load': {
      const keep = action.keepData === true && state.status !== RESOURCE_STATUS.IDLE
      return {
        status: RESOURCE_STATUS.LOADING,
        data: keep ? state.data : null,
        pagination: keep ? state.pagination : null,
        failure: null,
      }
    }

    case 'ready': {
      const result = action.result
      const empty = isEmptyResult(result)

      return {
        status: empty ? RESOURCE_STATUS.EMPTY : RESOURCE_STATUS.READY,
        data: result === undefined ? null : result,
        pagination:
          result !== null && typeof result === 'object' && result.pagination !== undefined
            ? result.pagination
            : null,
        failure: null,
      }
    }

    case 'failure': {
      const kind = failureKind(action.error)
      return {
        status: kind === 'FORBIDDEN' ? RESOURCE_STATUS.FORBIDDEN : RESOURCE_STATUS.ERROR,
        data: null,
        pagination: null,
        failure: describeFailure(action.error),
      }
    }

    case 'reset':
      return initialResourceState()

    default:
      return state
  }
}

/**
 * Which attempt a response belongs to.
 *
 * Two requests can be in flight at once — a filter changed while the first page was still loading —
 * and the older answer must not overwrite the newer one. A ticket is handed out when an attempt
 * begins, and a settled response is only applied while its ticket is still the current one. React
 * StrictMode's double mount is the same problem with the same answer.
 *
 * Aborting the superseded request is the other half: this decides who may write the state, the
 * `AbortController` decides who may still use the network.
 */
export function createRequestTracker() {
  let current = 0

  return {
    /** Claim the right to write state for a new attempt. */
    begin() {
      current += 1
      return current
    },
    /** True while no newer attempt has begun. */
    isCurrent(ticket) {
      return ticket === current
    },
    /** Drop every attempt in flight, without starting one. */
    cancelAll() {
      current += 1
    },
  }
}
