import { useCallback, useMemo, useState } from 'react'
import ToastContext from '../../context/ToastContext.js'
import { ToastHost } from '../../components/ui/Toast.jsx'
import { createToast, dismissToast, pushToast } from '../../components/ui/toastQueue.js'

/**
 * One queue of confirmations for the whole application.
 *
 * Contract
 * - `useToast()` returns `{ toast, dismiss, toasts }`; `toast({ tone, message, title })` adds one.
 * - the queue's rules (four at a time, duplicates collapsed, errors stay) live in `toastQueue.js`
 *   and are tested there.
 * - a toast is only ever raised for something the server confirmed. A screen that has not received
 *   a response has nothing to announce.
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const toast = useCallback((input) => {
    let created = null
    setToasts((current) => {
      created = createToast(input)
      return pushToast(current, created)
    })
    return created
  }, [])

  const dismiss = useCallback((id) => {
    setToasts((current) => dismissToast(current, id))
  }, [])

  const value = useMemo(() => ({ toast, dismiss, toasts }), [dismiss, toast, toasts])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastHost toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  )
}

export default ToastProvider
