import { createContext } from 'react'

/**
 * What the session is allowed to do, and whether it owns an employee record.
 *
 * Both answers are provisional in different ways, so the context carries their state explicitly:
 * capabilities are `unknown` until the backend publishes a permission list, and the employee record
 * is `undefined` until `GET /ess/context` has answered.
 */
const CapabilityContext = createContext(null)

export default CapabilityContext
