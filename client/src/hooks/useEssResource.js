import { useCallback, useEffect, useState } from 'react'
import { ESS_STATUS, describeFailure } from '../ess/viewModel.js'

/**
 * Load one self-service resource and expose loading, ready and failed states.
 *
 * `loader` must be a stable reference — the API functions in `api/ess.js` are module-level, so
 * passing one directly is correct. A render that hands in a new closure would reload on every
 * render.
 *
 * A retry is a new attempt counter, not a second code path: the effect owns the request, so a
 * response that belongs to a superseded attempt is dropped. That also keeps React StrictMode's
 * double mount to one visible result.
 *
 * A failure is state, not an exception. A `401` ends the session and the guards take over, a
 * `403` means the account owns no employee record; both are reported to the screen rather than
 * thrown, so nothing crashes the tree.
 *
 * @param {() => Promise<object>} loader
 */
export function useEssResource(loader) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState({
    status: ESS_STATUS.LOADING,
    data: null,
    failure: null,
  })

  const reload = useCallback(() => {
    setState({ status: ESS_STATUS.LOADING, data: null, failure: null })
    setAttempt((current) => current + 1)
  }, [])

  useEffect(() => {
    let active = true

    loader()
      .then((data) => {
        if (!active) return
        setState({ status: ESS_STATUS.READY, data, failure: null })
      })
      .catch((error) => {
        if (!active) return
        setState({ status: ESS_STATUS.ERROR, data: null, failure: describeFailure(error) })
      })

    return () => {
      active = false
    }
  }, [loader, attempt])

  return { ...state, reload }
}

export default useEssResource
