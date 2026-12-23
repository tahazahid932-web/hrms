import { useContext } from 'react'
import ToastContext from '../context/ToastContext.js'

/** The toast queue. Must be used inside `<ToastProvider>`. */
export function useToast() {
  const value = useContext(ToastContext)

  if (value === null) {
    throw new Error('useToast must be used inside <ToastProvider>')
  }

  return value
}

export default useToast
