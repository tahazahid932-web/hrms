import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_TOASTS,
  TOAST_DURATIONS,
  createToast,
  dismissToast,
  dismissTone,
  pushToast,
  resetToastSequence,
} from '../src/components/ui/toastQueue.js'
import { describeFailure, fieldErrorsFrom, isSessionEnded } from '../src/lib/errors.js'
import {
  DASH,
  formatBusinessDate,
  formatCount,
  formatDays,
  formatDuration,
  formatPercent,
  formatTimeOfDay,
} from '../src/lib/format.js'

/**
 * The feedback vocabulary and the formatting rules.
 *
 * A failure's wording, a toast's lifetime and a date's timezone are all things users notice only
 * when they are wrong, so the decisions are functions and these tests assert them directly.
 */

// ------------------------------------------------------------------ the queue

test('a toast takes its lifetime from its tone, and an error stays until dismissed', () => {
  resetToastSequence()

  assert.equal(createToast({ tone: 'success', message: 'Saved' }).duration, TOAST_DURATIONS.success)
  assert.equal(createToast({ tone: 'danger', message: 'Failed' }).duration, null)
  assert.equal(createToast({ tone: 'warning', message: 'Careful' }).duration, TOAST_DURATIONS.warning)
  assert.equal(createToast({ tone: 'invented', message: 'Odd' }).tone, 'info')
})

test('toasts get distinct ids, and a caller may supply one', () => {
  resetToastSequence()

  const first = createToast({ tone: 'info', message: 'One' })
  const second = createToast({ tone: 'info', message: 'Two' })
  const supplied = createToast({ tone: 'info', message: 'Three', id: 'fixed' })

  assert.notEqual(first.id, second.id)
  assert.equal(supplied.id, 'fixed')
})

test('the same message in the same tone replaces itself instead of stacking', () => {
  resetToastSequence()

  let queue = pushToast([], createToast({ tone: 'success', message: 'Saved' }))
  queue = pushToast(queue, createToast({ tone: 'success', message: 'Saved' }))

  assert.equal(queue.length, 1)
})

test('the queue keeps at most four toasts, dropping the oldest', () => {
  resetToastSequence()

  let queue = []
  for (let index = 0; index < 6; index += 1) {
    queue = pushToast(queue, createToast({ tone: 'info', message: `Message ${index}` }))
  }

  assert.equal(queue.length, MAX_TOASTS)
  assert.equal(queue[queue.length - 1].message, 'Message 5')
  assert.equal(queue.some((entry) => entry.message === 'Message 0'), false)
})

test('dismissing removes one toast, or every toast of a tone', () => {
  resetToastSequence()

  const first = createToast({ tone: 'success', message: 'Saved' })
  const second = createToast({ tone: 'danger', message: 'Failed' })
  let queue = pushToast(pushToast([], first), second)

  assert.equal(dismissToast(queue, first.id).length, 1)
  assert.equal(dismissToast(queue, 'unknown').length, 2)
  assert.equal(dismissTone(queue, 'danger').length, 1)
})

// ------------------------------------------------------------------- failures

test('a 401 asks the user to sign in and never offers a retry', () => {
  const failure = describeFailure({ status: 401, message: 'Unauthenticated' })

  assert.equal(failure.signInRequired, true)
  assert.equal(failure.retryable, false)
  assert.equal(failure.tone, 'warning')
  assert.equal(isSessionEnded({ status: 401 }), true)
  assert.equal(isSessionEnded({ status: 403 }), false)
})

test('a 403 is never retryable, because trying again cannot change an authorisation decision', () => {
  const failure = describeFailure({ status: 403 })

  assert.equal(failure.retryable, false)
  assert.equal(failure.title, 'Not permitted')
  assert.match(failure.message, /administrator/i)
})

test('an unreachable service and a 503 are the two retryable failures', () => {
  assert.equal(describeFailure({ status: 0 }).retryable, true)
  assert.equal(describeFailure({ status: 503 }).retryable, true)
  assert.equal(describeFailure({ status: 500 }).retryable, true)
  assert.equal(describeFailure({ status: 400 }).retryable, false)
  assert.equal(describeFailure({ status: 404 }).retryable, false)
})

test('the server message wins when it sent one', () => {
  const failure = describeFailure({ status: 409, message: 'This leave was already approved.' })

  assert.equal(failure.message, 'This leave was already approved.')
  assert.equal(describeFailure({ status: 409 }).message.includes('changed'), true)
})

test('an unknown error still produces a sentence a user can act on', () => {
  const failure = describeFailure(undefined)

  assert.ok(failure.title.length > 0)
  assert.ok(failure.message.length > 0)
  assert.equal(failure.retryable, true)
})

test('field errors are keyed by the body field name, first message wins', () => {
  const errors = fieldErrorsFrom({
    details: [
      { field: 'email', message: 'Already in use' },
      { field: 'email', message: 'Second message' },
      { field: 'startDate', message: 'Must be in the past' },
      { message: 'A detail without a field' },
      { field: '', message: 'A detail without a name' },
    ],
  })

  assert.deepEqual(errors, { email: 'Already in use', startDate: 'Must be in the past' })
  assert.deepEqual(fieldErrorsFrom({}), {})
  assert.deepEqual(fieldErrorsFrom(null), {})
})

// ----------------------------------------------------------------- formatting

test('a business date is rendered from its own parts, never through a timezone', () => {
  assert.equal(formatBusinessDate('2026-12-23'), '23 Dec 2026')
  assert.equal(formatBusinessDate('2026-01-01'), '1 Jan 2026')
  assert.equal(formatBusinessDate('2026-13-01'), DASH)
  assert.equal(formatBusinessDate('23/12/2026'), DASH)
  assert.equal(formatBusinessDate(null), DASH)
})

test('a wall-clock time is shown as stored, and a duration as hours and minutes', () => {
  assert.equal(formatTimeOfDay('09:00'), '09:00')
  assert.equal(formatTimeOfDay('09:00:00'), '09:00')
  assert.equal(formatTimeOfDay('nine'), DASH)
  assert.equal(formatDuration(45), '45m')
  assert.equal(formatDuration(480), '8h')
  assert.equal(formatDuration(495), '8h 15m')
  assert.equal(formatDuration(-1), DASH)
})

test('counts and day counts never invent precision or a zero', () => {
  assert.equal(formatCount(0), '0')
  assert.equal(formatCount(1234), '1,234')
  assert.equal(formatCount(null), DASH)
  assert.equal(formatDays(1), '1 day')
  assert.equal(formatDays(2), '2 days')
  assert.equal(formatDays(1.5), '1.50 days')
  assert.equal(formatDays(undefined), DASH)
  assert.equal(formatPercent(87.5), '87.5%')
  assert.equal(formatPercent(null), DASH)
})
