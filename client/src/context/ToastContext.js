import { createContext } from 'react'

/**
 * The toast queue.
 *
 * `null` means no provider above, which `useToast` reports as a programming error rather than
 * silently dropping a confirmation the user was promised.
 */
const ToastContext = createContext(null)

export default ToastContext
