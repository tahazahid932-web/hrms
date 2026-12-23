import { useContext } from 'react'
import CapabilityContext from '../context/CapabilityContext.js'

/**
 * The session's capabilities and employee-record ownership.
 *
 * The returned `capabilities` is a description of the interface this session can be shown, never an
 * authorisation decision: the API refuses what it refuses regardless of what is rendered.
 */
export function useCapabilities() {
  const value = useContext(CapabilityContext)

  if (value === null) {
    throw new Error('useCapabilities must be used inside <CapabilityProvider>')
  }

  return value
}

export default useCapabilities
