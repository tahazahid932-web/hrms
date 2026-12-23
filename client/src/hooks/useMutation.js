import { useCallback, useEffect, useRef, useState } from 'react'
import { resourceInvalidation } from '../lib/invalidation.js'
import { createInFlightGate, initialMutationState, mutationReducer } from '../lib/mutation.js'

/**
 * Run one write, once.
 *
 * The write itself is the caller's `action`; this hook owns the three obligations a screen would
 * otherwise repeat, and get subtly wrong:
 *
 * - **Duplicate submission is prevented, not discouraged.** The gate is claimed synchronously before
 *   the request, so two clicks in the same tick send one request. `pending` disables the button;
 *   the gate is what makes the guarantee true.
 * - **A failure is state.** `failure` is the wording to show and `fieldErrors` is what a form spreads
 *   onto its inputs. Neither is thrown, so a refused decision does not unmount the screen.
 * - **A success refreshes what it changed.** Every key in `invalidates` is bumped in the registry
 *   after the write succeeds, which reloads exactly the lists showing that data — not everything.
 *
 * `run` resolves to `{ started, result }`. `started: false` means the call was a duplicate and
 * nothing was sent; a screen uses that to avoid claiming success twice. `run` is the same function
 * for the life of the screen — `action`, `invalidates` and `onSuccess` are read at call time — so it
 * is safe to pass to a memoised child.
 *
 * @param {(...args: unknown[]) => Promise<unknown>} action
 * @param {{ invalidates?: string[], onSuccess?: (result: unknown, ...args: unknown[]) => void }} [options]
 */
export function useMutation(action, { invalidates = [], onSuccess = null } = {}) {
  const [state, setState] = useState(initialMutationState)
  const [gate] = useState(createInFlightGate)
  const mountedRef = useRef(true)
  const actionRef = useRef(action)
  const optionsRef = useRef({ invalidates, onSuccess })

  useEffect(() => {
    actionRef.current = action
    optionsRef.current = { invalidates, onSuccess }
  }, [action, invalidates, onSuccess])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const run = useCallback(
    async (...args) => {
      if (!gate.begin()) return { started: false, result: null }

      setState((current) => mutationReducer(current, { type: 'start' }))

      try {
        const result = await actionRef.current(...args)
        const { invalidates: keys, onSuccess: notify } = optionsRef.current

        if (mountedRef.current) setState((current) => mutationReducer(current, { type: 'success', result }))
        if (keys.length > 0) resourceInvalidation.bump(...keys)
        if (notify !== null) notify(result, ...args)

        return { started: true, result }
      } catch (error) {
        if (mountedRef.current) setState((current) => mutationReducer(current, { type: 'failure', error }))
        return { started: true, result: null }
      } finally {
        gate.end()
      }
    },
    [gate],
  )

  const reset = useCallback(() => setState(initialMutationState()), [])

  return { ...state, run, reset, pending: state.status === 'pending' }
}

export default useMutation
