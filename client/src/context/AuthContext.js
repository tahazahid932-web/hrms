import { createContext } from 'react'

/**
 * The authentication context.
 *
 * `null` means "no provider above this component", which `useAuth` reports as a programming error
 * rather than silently pretending the user is signed out.
 */
const AuthContext = createContext(null)

export default AuthContext
