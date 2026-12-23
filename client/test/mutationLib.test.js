import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/api/client.js'
import {
  MUTATION_STATUS,
  createInFlightGate,
  initialMutationState,
  mutationReducer,
} from '../src/lib/mutation.js'

/**
 * A write, as a value.
 *
 * The gate is the part that must hold under a double click: two handlers in the same tick both see
 * `pending === false`, so only a synchronous lock can stop the second request. The reducer is the
 * part that decides what a screen shows afterwards.
 */

test('the gate admits one caller and refuses the next until it is released', () => {
  const gate = createInFlightGate()

  assert.equal(gate.begin(), true)
  assert.equal(gate.busy, true)
  assert.equal(gate.begin(), false, 'a second click in the same tick is refused')

  gate.end()
  assert.equal(gate.busy, false)
  assert.equal(gate.begin(), true, 'and the button works again afterwards')
})

test('a gate released after a throw admits the next attempt', () => {
  const gate = createInFlightGate()

  try {
    if (gate.begin()) throw new Error('the request failed')
  } catch {
    gate.end()
  }

  assert.equal(gate.begin(), true)
})

test('a write is pending with no previous verdict, then successful', () => {
  let state = initialMutationState()
  assert.equal(state.status, MUTATION_STATUS.IDLE)

  state = mutationReducer(state, { type: 'start' })
  assert.equal(state.status, MUTATION_STATUS.PENDING)
  assert.deepEqual(state.fieldErrors, {})

  state = mutationReducer(state, { type: 'success', result: { data: { id: 'x' } } })
  assert.equal(state.status, MUTATION_STATUS.SUCCESS)
  assert.deepEqual(state.result, { data: { id: 'x' } })
})

test('a validation failure carries per-field messages a form can spread', () => {
  const error = new ApiError('Validation failed', {
    status: 400,
    details: [
      { field: 'effectiveDate', message: 'must be a date' },
      { field: 'reason', message: 'must be at most 300 characters' },
    ],
  })

  const state = mutationReducer(mutationReducer(initialMutationState(), { type: 'start' }), {
    type: 'failure',
    error,
  })

  assert.equal(state.status, MUTATION_STATUS.ERROR)
  assert.deepEqual(state.fieldErrors, {
    effectiveDate: 'must be a date',
    reason: 'must be at most 300 characters',
  })
  assert.equal(state.failure.title, 'Check the details')
})

test('a conflict says the record changed, and it is not retryable as-is', () => {
  const state = mutationReducer(initialMutationState(), {
    type: 'failure',
    error: new ApiError('Cannot continue', { status: 409 }),
  })

  assert.equal(state.failure.title, 'Cannot continue')
  assert.equal(state.failure.retryable, false)
})

test('a business-rule refusal is shown as the rule, not as a crash', () => {
  const state = mutationReducer(initialMutationState(), {
    type: 'failure',
    error: new ApiError('A run always credits the previous month', { status: 422 }),
  })

  assert.equal(state.failure.title, 'Rule not satisfied')
  assert.equal(state.failure.message, 'A run always credits the previous month')
})

test('a second attempt starts from a clean slate: no stale field errors', () => {
  const failed = mutationReducer(initialMutationState(), {
    type: 'failure',
    error: new ApiError('Validation failed', { status: 400, details: [{ field: 'reason', message: 'too short' }] }),
  })

  const restarted = mutationReducer(failed, { type: 'start' })

  assert.deepEqual(restarted.fieldErrors, {})
  assert.equal(restarted.failure, null)
})

test('reset returns the write to idle', () => {
  const done = mutationReducer(initialMutationState(), { type: 'success', result: { data: 1 } })

  assert.equal(mutationReducer(done, { type: 'reset' }).status, MUTATION_STATUS.IDLE)
})
