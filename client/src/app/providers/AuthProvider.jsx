import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, setAuthErrorHandlers } from '../../api/client.js'
import { authApi as defaultApi } from '../../api/auth.js'
import AuthContext from '../../context/AuthContext.js'
import { AUTH_STATUS } from '../../auth/session.js'

/**
 * Session state for the whole application.
 *
 * On mount it asks `/auth/me` once and holds the answer; the guards read that answer and the
 * screens call `login`, `logout` and `changePassword` through it. The session cookie is the only
 * credential involved — nothing is written to `localStorage`, `sessionStorage` or a readable
 * cookie, and the token never reaches JavaScript.
 *
 * Two details matter:
 *
 * - **One bootstrap request.** The promise is shared, so React StrictMode's double effect and any
 *   concurrent mount still produce a single `/auth/me`.
 * - **The server can end the session at any time.** A `401` from any call marks the client
 *   anonymous, and a `403` triggers one fresh `/auth/me` so an administrator-forced password change
 *   is discovered rather than hidden behind a generic refusal.
 */
export function AuthProvider({ children, api = defaultApi }) {
  const [state, setState] = useState({
    status: AUTH_STATUS.LOADING,
    user: null,
    error: null,
    flash: null,
  })
  const mountedRef = useRef(true)
  const inFlightRef = useRef(null)

  const applyUser = useCallback((user) => {
    if (!mountedRef.current) return
    setState({ status: AUTH_STATUS.AUTHENTICATED, user, error: null, flash: null })
  }, [])

  const applyAnonymous = useCallback((error = null, flash = null) => {
    if (!mountedRef.current) return
    setState({ status: AUTH_STATUS.ANONYMOUS, user: null, error, flash })
  }, [])

  const loadSession = useCallback(() => {
    if (inFlightRef.current !== null) return inFlightRef.current

    const pending = api
      .fetchMe()
      .then((user) => {
        applyUser(user)
        return user
      })
      .catch((error) => {
        if (error instanceof ApiError && error.isUnavailable) {
          // The API could not be reached: the user is not signed in as far as this client knows,
          // and the sign-in screen shows why rather than blaming the credentials.
          applyAnonymous(error)
        } else {
          applyAnonymous(null)
        }
        return null
      })
      .finally(() => {
        inFlightRef.current = null
      })

    inFlightRef.current = pending
    return pending
  }, [api, applyAnonymous, applyUser])

  useEffect(() => {
    mountedRef.current = true
    loadSession()

    return () => {
      mountedRef.current = false
    }
  }, [loadSession])

  useEffect(() => {
    setAuthErrorHandlers({
      unauthenticated: () => applyAnonymous(null),
      forbidden: () => {
        // Only re-check a session that still exists; an anonymous client has nothing to refresh.
        if (inFlightRef.current !== null) return
        loadSession()
      },
    })

    return () => setAuthErrorHandlers()
  }, [applyAnonymous, loadSession])

  const login = useCallback(
    async ({ email, password }) => {
      const result = await api.login({ email, password })
      applyUser(result.user)
      return result.user
    },
    [api, applyUser],
  )

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // Signing out is best effort on the wire: the cookie is cleared by the response, and the
      // client drops its state either way, so a network failure cannot leave a usable screen.
    } finally {
      applyAnonymous(null)
    }
  }, [api, applyAnonymous])

  /**
   * End every session of this account, not only this one.
   *
   * Same contract as `logout`: the client drops its state whatever the network did, because a user
   * who asked to be signed out everywhere must not be left looking at a signed-in screen.
   */
  const logoutAll = useCallback(async () => {
    try {
      return await api.logoutAll()
    } catch {
      return null
    } finally {
      applyAnonymous(null)
    }
  }, [api, applyAnonymous])

  /**
   * Change the password of the signed-in account.
   *
   * Success means the server revoked every session, including this one, so the client is signed out
   * by design. The guard sends the user to the sign-in screen; the flash message and the email are
   * carried in this state so that screen can explain what happened and prefill the address.
   */
  const changePassword = useCallback(
    async ({ currentPassword, newPassword }) => {
      const email = state.user?.email ?? null
      const result = await api.changePassword({ currentPassword, newPassword })
      applyAnonymous(null, { kind: 'password-changed', email })
      return result
    },
    [api, applyAnonymous, state.user],
  )

  const refresh = useCallback(() => loadSession(), [loadSession])

  const value = useMemo(
    () => ({
      status: state.status,
      user: state.user,
      error: state.error,
      flash: state.flash,
      mustChangePassword: state.user?.mustChangePassword === true,
      login,
      logout,
      logoutAll,
      changePassword,
      refresh,
    }),
    [state, login, logout, logoutAll, changePassword, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export default AuthProvider
