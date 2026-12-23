import { request } from './client.js'

/**
 * The dashboard endpoints.
 *
 * One call, and it takes no parameters: the server decides which sections this account may see from
 * its own role assignments, so there is nothing here for a screen to ask for and nothing for a user
 * to widen. A section the account may not see comes back `included: false` with a reason; it is
 * never silently replaced by a zero.
 */

/**
 * @returns {Promise<{ generatedAt: string, sections: Array<{
 *   key: string, permission: string, included: boolean, reason?: string,
 *   data?: Record<string, number> }> }>}
 */
export async function fetchSummary() {
  const body = await request('/dashboard/summary')
  return body.data
}

export const dashboardApi = { fetchSummary }

export default dashboardApi
