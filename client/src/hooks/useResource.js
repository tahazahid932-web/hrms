import { useCallback, useEffect, useRef, useState } from 'react'
import { resourceInvalidation } from '../lib/invalidation.js'
import { createRequestTracker, initialResourceState, resourceReducer } from '../lib/resourceState.js'

/**
 * Load one resource and expose loading, ready, empty, refused and failed states.
 *
 * `key` is the identity of the request — the same conventions as the invalidation registry:
 * `employees`, `employees:detail:<id>`, `leave:balances:<employeeId>`. Two renders with the same key
 * ask the server for the same thing, so the key alone decides when to reload. That is what makes it
 * safe to pass a fresh closure on every render: `load` is read through a ref, never compared.
 *
 * `load({ signal })` must use the signal. Three things follow from that pair:
 *
 * - **A superseded request cannot write state.** The tracker hands each attempt a ticket, and only
 *   the newest ticket may settle. `AbortController` cancels the request itself, so a filter change
 *   that happens mid-flight stops the old response at the network rather than after it.
 * - **A bump reloads what became stale.** The hook subscribes to `key` in the invalidation registry,
 *   so a successful write that bumps `employees` refreshes a list showing `employees`.
 * - **A failure is state, not an exception.** A `403` becomes `FORBIDDEN`, a `401` becomes `ERROR`
 *   with signing in as the next step, and the tree is never unmounted by a rejected promise.
 *
 * "Loading" is derived rather than dispatched: a request identity that has not settled yet *is* a
 * load in progress. That keeps the effect one-way — it settles a request, it never schedules a
 * second render to restate what is already true.
 *
 * @param {string} key the request identity, and the invalidation key to listen on
 * @param {(options: { signal: AbortSignal }) => Promise<unknown>} load
 */
export function useResource(key, load) {
  const [tracker] = useState(createRequestTracker)
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState(0)
  const [settled, setSettled] = useState(null)
  const [state, setState] = useState(initialResourceState)
  const loadRef = useRef(load)

  const identity = `${key}#${attempt}#${notice}`

  const settle = useCallback(
    (action) => {
      setState((current) => resourceReducer(current, action))
      setSettled(identity)
    },
    [identity],
  )

  useEffect(() => {
    loadRef.current = load
  }, [load])

  useEffect(
    () => resourceInvalidation.subscribe(key, () => setNotice((current) => current + 1)),
    [key],
  )

  useEffect(() => {
    const ticket = tracker.begin()
    const controller = new AbortController()

    loadRef.current({ signal: controller.signal }).then(
      (result) => {
        if (tracker.isCurrent(ticket)) settle({ type: 'ready', result })
      },
      (error) => {
        if (error?.name === 'AbortError') return
        if (tracker.isCurrent(ticket)) settle({ type: 'failure', error })
      },
    )

    return () => {
      controller.abort()
      tracker.cancelAll()
    }
  }, [identity, tracker, settle])

  const reload = useCallback(() => setAttempt((current) => current + 1), [])

  const current = settled === identity ? state : resourceReducer(state, { type: 'load' })

  return { ...current, reload }
}

export default useResource
