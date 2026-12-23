import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/api/client.js'
import {
  RESOURCE_STATUS,
  createRequestTracker,
  failureKind,
  initialResourceState,
  isEmptyResult,
  resourceReducer,
} from '../src/lib/resourceState.js'

/**
 * The five states a read can be in, and the machinery that keeps a stale answer from landing.
 *
 * The distinction these tests defend: "no rows" is content, and "you may not see this" is not the
 * same thing as "it is empty" or "it broke". Collapsing them is how a screen tells a user a lie.
 */

// ------------------------------------------------------------------- emptiness

test('an empty list is empty, and a list with rows is not', () => {
  assert.equal(isEmptyResult({ data: [] }), true)
  assert.equal(isEmptyResult({ data: [{ id: 'e-1' }] }), false)
  assert.equal(isEmptyResult([]), true)
  assert.equal(isEmptyResult([{ id: 'e-1' }]), false)
})

test('a record that does not exist is empty, not missing', () => {
  assert.equal(isEmptyResult({ data: null }), true)
  assert.equal(isEmptyResult(null), true)
  assert.equal(isEmptyResult(undefined), true)
})

test('a zero is content: a count of nobody is an answer', () => {
  assert.equal(isEmptyResult({ data: { records: 0, workedMinutes: 0 } }), false)
  assert.equal(isEmptyResult({ data: { byStatus: [], groups: [], daily: [] } }), false)
})

test('a summary of members with no rows is still a response', () => {
  assert.equal(isEmptyResult({ data: { from: '2026-01-01', to: '2026-01-31' } }), false)
})

// ------------------------------------------------------------------- transitions

test('a read starts idle, then loads, then has content', () => {
  let state = initialResourceState()
  assert.equal(state.status, RESOURCE_STATUS.IDLE)

  state = resourceReducer(state, { type: 'load' })
  assert.equal(state.status, RESOURCE_STATUS.LOADING)

  state = resourceReducer(state, { type: 'ready', result: { data: [{ id: 'e-1' }], pagination: { page: 1 } } })
  assert.equal(state.status, RESOURCE_STATUS.READY)
  assert.deepEqual(state.pagination, { page: 1 })
})

test('an empty answer is its own state, with the pagination the server sent', () => {
  const state = resourceReducer(initialResourceState(), {
    type: 'ready',
    result: { data: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } },
  })

  assert.equal(state.status, RESOURCE_STATUS.EMPTY)
  assert.equal(state.pagination.total, 0)
})

test('a reload clears the previous content so no screen shows a stale row as current', () => {
  const loaded = resourceReducer(initialResourceState(), { type: 'ready', result: { data: [{ id: 'e-1' }] } })
  const reloading = resourceReducer(loaded, { type: 'load' })

  assert.equal(reloading.status, RESOURCE_STATUS.LOADING)
  assert.equal(reloading.data, null)
})

test('a reload that keeps its content says so explicitly', () => {
  const loaded = resourceReducer(initialResourceState(), { type: 'ready', result: { data: [{ id: 'e-1' }] } })
  const reloading = resourceReducer(loaded, { type: 'load', keepData: true })

  assert.equal(reloading.status, RESOURCE_STATUS.LOADING)
  assert.deepEqual(reloading.data, { data: [{ id: 'e-1' }] })
})

test('a refusal is its own state, and it is not an error to retry', () => {
  const error = new ApiError('You are not allowed to do that.', { status: 403 })
  const state = resourceReducer(initialResourceState(), { type: 'failure', error })

  assert.equal(state.status, RESOURCE_STATUS.FORBIDDEN)
  assert.equal(state.failure.retryable, false)
  assert.equal(state.data, null)
})

test('an ended session is an error that names signing in', () => {
  const error = new ApiError('Your session has ended.', { status: 401 })
  const state = resourceReducer(initialResourceState(), { type: 'failure', error })

  assert.equal(state.status, RESOURCE_STATUS.ERROR)
  assert.equal(state.failure.signInRequired, true)
})

test('a fault and an unreachable service are errors worth retrying', () => {
  for (const status of [0, 500, 503]) {
    const state = resourceReducer(initialResourceState(), {
      type: 'failure',
      error: new ApiError('failed', { status }),
    })

    assert.equal(state.status, RESOURCE_STATUS.ERROR, String(status))
    assert.equal(state.failure.retryable, true, String(status))
  }
})

test('a 404 is a failure, not a refusal: the record is missing, the account is not barred', () => {
  const state = resourceReducer(initialResourceState(), {
    type: 'failure',
    error: new ApiError('Not found.', { status: 404 }),
  })

  assert.equal(state.status, RESOURCE_STATUS.ERROR)
  assert.equal(state.failure.tone, 'info')
})

test('reset returns to idle, so a new request never inherits an old verdict', () => {
  const failed = resourceReducer(initialResourceState(), {
    type: 'failure',
    error: new ApiError('failed', { status: 500 }),
  })

  assert.equal(resourceReducer(failed, { type: 'reset' }).status, RESOURCE_STATUS.IDLE)
})

test('the failure kinds separate a refusal, an ended session and a fault', () => {
  assert.equal(failureKind(new ApiError('x', { status: 403 })), 'FORBIDDEN')
  assert.equal(failureKind(new ApiError('x', { status: 401 })), 'SESSION')
  assert.equal(failureKind(new ApiError('x', { status: 500 })), 'FAILED')
  assert.equal(failureKind(new Error('boom')), 'FAILED')
})

// ------------------------------------------------------------------- stale answers

test('a superseded attempt may not settle state', () => {
  const tracker = createRequestTracker()

  const first = tracker.begin()
  const second = tracker.begin()

  assert.equal(tracker.isCurrent(first), false)
  assert.equal(tracker.isCurrent(second), true)
})

test('cancelling every attempt drops the one in flight without starting another', () => {
  const tracker = createRequestTracker()
  const ticket = tracker.begin()

  tracker.cancelAll()

  assert.equal(tracker.isCurrent(ticket), false)
})

test('an unmounted screen cannot apply its answer', () => {
  const tracker = createRequestTracker()
  const ticket = tracker.begin()

  tracker.cancelAll()
  tracker.begin()

  assert.equal(tracker.isCurrent(ticket), false)
})
