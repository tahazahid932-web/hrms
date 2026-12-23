import { useCallback, useEffect, useRef, useState } from 'react'
import { describeFailure } from '../ess/viewModel.js'
import { createInFlightGate } from '../lib/mutation.js'

// Re-exported: the gate moved to `lib/mutation.js` when the generic write hook arrived, and the
// self-service screens and their tests still import it from here.
export { createInFlightGate }

/**
 * Run one self-service write and expose whether it is in flight and how it failed.
 *
 * Three things this hook owns, so no screen has to:
 *
 * - **One request at a time.** The gate is claimed before the request and released in `finally`,
 *   so a double click sends one check-in and the second click is ignored. The `pending` state
 *   drives the disabled button; the gate is what actually stops the second call.
 * - **A failure is state, not an exception.** The screen renders `failure.message`, which is the
 *   server's own business-rule message when it sent one.
 * - **No update after unmount.** A response that arrives after the screen is gone is dropped.
 *
 * `action` must be a stable reference — the functions in `api/attendance.js` are module-level.
 *
 * @param {(...args: unknown[]) => Promise<unknown>} action
 */
export function useEssAction(action) {
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState(null)
  const gateRef = useRef(null)
  const mountedRef = useRef(true)

  if (gateRef.current === null) gateRef.current = createInFlightGate()

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const run = useCallback(
    async (...args) => {
      const gate = gateRef.current
      if (!gate.begin()) return null

      setPending(true)
      setFailure(null)

      try {
        return await action(...args)
      } catch (error) {
        if (mountedRef.current) setFailure(describeFailure(error))
        return null
      } finally {
        gate.end()
        if (mountedRef.current) setPending(false)
      }
    },
    [action],
  )

  const clearFailure = useCallback(() => setFailure(null), [])

  return { run, pending, failure, clearFailure }
}

export default useEssAction
