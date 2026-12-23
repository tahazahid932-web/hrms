import { useContext } from 'react'
import AuthContext from '../context/AuthContext.js'

/**
 * Read the authentication state.
 *
 * The returned object is state, not authority: `status === 'authenticated'` says the browser holds
 * a session cookie the server accepted a moment ago. Whether a request is allowed is decided by the
 * API on every call.
 */
export function useAuth() {
  const value = useContext(AuthContext)

  if (value === null) {
    throw new Error('useAuth must be used inside <AuthProvider>')
  }

  return value
}

export default useAuth
