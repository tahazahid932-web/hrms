import { useCallback, useEffect, useMemo, useReducer } from 'react'
import { fetchContext } from '../../api/ess.js'
import { capabilitiesFromSession } from '../../access/capabilities.js'
import { AUTH_STATUS } from '../../auth/session.js'
import CapabilityContext from '../../context/CapabilityContext.js'
import { useAuth } from '../../hooks/useAuth.js'

/**
 * What this session may do, derived once and shared.
 *
 * Two answers are combined here because the shell needs both before it can draw navigation:
 *
 * 1. **Permissions.** They arrive with the session (`GET /auth/me` and the login response), resolved
 *    by the server from the account's own role assignments. Because this value is derived from
 *    `user`, it is recomputed on sign-in, on refresh and on sign-out with no extra request: the
 *    navigation can never lag behind the session it belongs to.
 * 2. **Employee record ownership.** `GET /ess/context` is ownership-based and needs no permission.
 *    A `200` means the account owns an employee record and may use employee self-service; a `403`
 *    means it does not. Any other failure leaves the answer unknown, which hides self-service rather
 *    than claiming the user has no record.
 */

const EMPLOYEE_STATE = Object.freeze({
  IDLE: 'idle',
  LOADING: 'loading',
  OWNED: 'owned',
  NONE: 'none',
  UNKNOWN: 'unknown',
})

const INITIAL = { status: EMPLOYEE_STATE.IDLE, record: null, failure: null }

function employeeReducer(state, action) {
  switch (action.type) {
    case 'loading':
      return { ...state, status: EMPLOYEE_STATE.LOADING, failure: null }
    case 'owned':
      return { status: EMPLOYEE_STATE.OWNED, record: action.record, failure: null }
    case 'none':
      return { status: EMPLOYEE_STATE.NONE, record: null, failure: null }
    case 'unknown':
      return { status: EMPLOYEE_STATE.UNKNOWN, record: null, failure: action.failure }
    case 'reset':
      return INITIAL
    default:
      return state
  }
}

export function CapabilityProvider({ children, loader = fetchContext }) {
  const { status, user } = useAuth()

  const capabilities = useMemo(
    () => capabilitiesFromSession(status === AUTH_STATUS.AUTHENTICATED ? user : null),
    [status, user],
  )
  const anonymous = status !== AUTH_STATUS.AUTHENTICATED

  const [attempt, setAttempt] = useReducer((current) => current + 1, 0)
  const [employee, dispatch] = useReducer(employeeReducer, INITIAL)

  // One request per attempt, per session. The loader is a module-level API function, so the effect
  // depends on the attempt counter rather than on a closure that changes every render.
  useEffect(() => {
    if (anonymous) return undefined

    let active = true
    dispatch({ type: 'loading' })

    loader()
      .then((record) => {
        if (active) dispatch({ type: 'owned', record })
      })
      .catch((error) => {
        if (!active) return
        if (error?.status === 403) {
          // The server's ownership rule, stated plainly: this account has no employee record.
          dispatch({ type: 'none' })
          return
        }
        if (error?.status === 401) return
        dispatch({ type: 'unknown', failure: error })
      })

    return () => {
      active = false
    }
  }, [anonymous, attempt, loader])

  const refreshEmployeeRecord = useCallback(() => setAttempt(), [])

  const value = useMemo(
    () => ({
      capabilities,
      capabilityStatus: capabilities.status,
      /** The roles the server reported, highest priority first; empty when unknown. */
      roles: capabilities.roles,
      // A signed-out visitor is described as idle, not as an account without a record.
      employee: anonymous ? INITIAL : employee,
      /** `true` owns a record, `false` owns none, `undefined` not yet known. */
      hasEmployeeRecord: anonymous
        ? undefined
        : employee.status === EMPLOYEE_STATE.OWNED
          ? true
          : employee.status === EMPLOYEE_STATE.NONE
            ? false
            : undefined,
      refreshEmployeeRecord,
    }),
    [anonymous, capabilities, employee, refreshEmployeeRecord],
  )

  return <CapabilityContext.Provider value={value}>{children}</CapabilityContext.Provider>
}

export default CapabilityProvider
