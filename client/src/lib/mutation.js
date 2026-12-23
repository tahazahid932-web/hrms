import { describeFailure, fieldErrorsFrom } from './errors.js'

/**
 * A write, as a value.
 *
 * Three obligations a screen must not each solve: one request at a time, a failure that is state
 * rather than an exception, and per-field messages that a form can spread onto its inputs. Each is a
 * pure function here so all three can be tested without a renderer, and so the fourth module that
 * needs them behaves the same as the first.
 */

export const MUTATION_STATUS = Object.freeze({
  IDLE: 'idle',
  PENDING: 'pending',
  SUCCESS: 'success',
  ERROR: 'error',
})

export function initialMutationState() {
  return { status: MUTATION_STATUS.IDLE, result: null, failure: null, fieldErrors: {} }
}

/**
 * A one-at-a-time gate, set synchronously.
 *
 * React state is asynchronous, so a `pending` flag alone cannot stop a second click in the same
 * tick: both handlers would read `pending === false` and both would send. This closes that window,
 * and it is a plain object so the behaviour can be tested without a renderer.
 *
 * It is claimed before the request and released in `finally`, so an exception cannot leave the
 * button disabled forever.
 */
export function createInFlightGate() {
  let busy = false

  return {
    begin() {
      if (busy) return false
      busy = true
      return true
    },
    end() {
      busy = false
    },
    get busy() {
      return busy
    },
  }
}

/**
 * @param {{ status: string, result: unknown, failure: unknown, fieldErrors: Record<string, string> }} state
 * @param {{ type: 'start'|'success'|'failure'|'reset', result?: unknown, error?: unknown }} action
 */
export function mutationReducer(state, action) {
  switch (action?.type) {
    case 'start':
      return { status: MUTATION_STATUS.PENDING, result: null, failure: null, fieldErrors: {} }

    case 'success':
      return {
        status: MUTATION_STATUS.SUCCESS,
        result: action.result === undefined ? null : action.result,
        failure: null,
        fieldErrors: {},
      }

    case 'failure':
      return {
        status: MUTATION_STATUS.ERROR,
        result: null,
        failure: describeFailure(action.error),
        fieldErrors: fieldErrorsFrom(action.error),
      }

    case 'reset':
      return initialMutationState()

    default:
      return state
  }
}
