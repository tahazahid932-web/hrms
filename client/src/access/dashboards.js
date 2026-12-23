/**
 * Which dashboard an account belongs on.
 *
 * Every signed-in account has exactly one home dashboard, and this module is the only place that
 * decides it. The answer comes from what the **server** resolved about the account — the effective
 * roles in `GET /auth/me`, highest priority first — plus the one ownership fact the server answers
 * separately: whether this account is the `userId` of a live `hr_employee` record (`GET /ess/context`).
 * Nothing here reads a route, a query string, an account type or anything else a browser could
 * choose, so a crafted URL cannot move the decision.
 *
 * Three ideas hold the model together:
 *
 * 1. **Role priority is the server's, not this module's.** `capabilities.roles` arrives ordered
 *    highest priority first, because that is how `authorizationService.loadEffectiveRoles` orders
 *    them. Taking the first role is taking the server's own winner — this module does not rank roles
 *    itself, which is what keeps it from disagreeing with the permission resolver.
 * 2. **Employee is not a role.** An account with no system role but with an employee record belongs
 *    in self-service. That is not a grant: `GET /ess/context` answers `200` only for the account that
 *    owns the record, and every self-service screen is refused to anybody else by the API.
 * 3. **Ambiguity fails closed.** Two roles at the same priority leave no defensible choice — the
 *    server refuses permissions granted at an equal priority for exactly this reason — so no
 *    dashboard is picked and the account is sent to the neutral page, which explains the situation
 *    instead of guessing at it.
 *
 * This is routing, never authorisation. A user who reached a dashboard anyway would still collect
 * `403`s from every endpoint behind the panels that are not theirs.
 */

import { CAPABILITY_STATUS } from './capabilities.js'
import { DASHBOARD_ROUTES } from '../modules/dashboard/paths.js'

/** The audience of a dashboard screen, and the key a role maps to. */
export const DASHBOARD_AUDIENCE = Object.freeze({
  SYSTEM_ADMIN: 'SYSTEM_ADMIN',
  HR_ADMIN: 'HR_ADMIN',
  HR_MANAGER: 'HR_MANAGER',
  OPERATIONS_MANAGER: 'OPERATIONS_MANAGER',
  DEPARTMENT_MANAGER: 'DEPARTMENT_MANAGER',
  /** Employee self-service. Deliberately *not* a role: it is the account's own employee record. */
  SELF_SERVICE: 'SELF_SERVICE',
  /** No dashboard belongs to this account. */
  NONE: 'NONE',
})

/** Role code to dashboard. A role absent from this table has no dashboard in this build. */
export const DASHBOARD_FOR_ROLE = Object.freeze({
  [DASHBOARD_AUDIENCE.SYSTEM_ADMIN]: Object.freeze({
    path: DASHBOARD_ROUTES.SYSTEM_ADMIN,
    label: 'Administrator dashboard',
  }),
  [DASHBOARD_AUDIENCE.HR_ADMIN]: Object.freeze({
    path: DASHBOARD_ROUTES.HR_ADMIN,
    label: 'HR administration dashboard',
  }),
  [DASHBOARD_AUDIENCE.HR_MANAGER]: Object.freeze({
    path: DASHBOARD_ROUTES.HR_MANAGER,
    label: 'HR manager dashboard',
  }),
  [DASHBOARD_AUDIENCE.OPERATIONS_MANAGER]: Object.freeze({
    path: DASHBOARD_ROUTES.OPERATIONS_MANAGER,
    label: 'Operations dashboard',
  }),
  [DASHBOARD_AUDIENCE.DEPARTMENT_MANAGER]: Object.freeze({
    path: DASHBOARD_ROUTES.DEPARTMENT_MANAGER,
    label: 'Department dashboard',
  }),
})

/** Where a resolution is in its life. */
export const RESOLUTION_STATUS = Object.freeze({
  /** The session is still being read; nothing may be drawn or redirected yet. */
  PENDING: 'pending',
  /** One dashboard owns this account. */
  RESOLVED: 'resolved',
  /** No dashboard can be chosen. The account belongs on the neutral page. */
  UNRESOLVED: 'unresolved',
})

/** Why a resolution came out the way it did. Shown to the reader, never used as an authority signal. */
export const RESOLUTION_REASON = Object.freeze({
  ROLE: 'ROLE',
  SELF_SERVICE: 'SELF_SERVICE',
  NO_SESSION: 'NO_SESSION',
  CAPABILITIES_UNKNOWN: 'CAPABILITIES_UNKNOWN',
  NO_ROLE: 'NO_ROLE',
  UNKNOWN_ROLE: 'UNKNOWN_ROLE',
  AMBIGUOUS_ROLES: 'AMBIGUOUS_ROLES',
  CHECKING_EMPLOYEE_RECORD: 'CHECKING_EMPLOYEE_RECORD',
})

/** One sentence per reason. The neutral page prints the one that applies. */
export const RESOLUTION_EXPLANATION = Object.freeze({
  [RESOLUTION_REASON.NO_SESSION]: 'Nobody is signed in, so there is no dashboard to resolve.',
  [RESOLUTION_REASON.CAPABILITIES_UNKNOWN]:
    'The server did not describe what this account may do, so no role dashboard can be chosen for it.',
  [RESOLUTION_REASON.NO_ROLE]:
    'This account holds no system role and is not linked to an employee record, so no dashboard belongs to it.',
  [RESOLUTION_REASON.UNKNOWN_ROLE]:
    'This account holds a role this build has no dashboard for.',
  [RESOLUTION_REASON.AMBIGUOUS_ROLES]:
    'Your roles are assigned at the same priority, so the server cannot say which of them should decide your dashboard. An administrator can resolve the conflict.',
  [RESOLUTION_REASON.CHECKING_EMPLOYEE_RECORD]:
    'Checking whether this account is linked to an employee record…',
})

function pending(reason) {
  return {
    status: RESOLUTION_STATUS.PENDING,
    audience: DASHBOARD_AUDIENCE.NONE,
    role: null,
    path: null,
    reason,
    roles: [],
  }
}

function unresolved(reason, roles = []) {
  return {
    status: RESOLUTION_STATUS.UNRESOLVED,
    audience: DASHBOARD_AUDIENCE.NONE,
    role: null,
    path: DASHBOARD_ROUTES.NEUTRAL,
    reason,
    roles,
  }
}

function resolvedSelfService(roles = []) {
  return {
    status: RESOLUTION_STATUS.RESOLVED,
    audience: DASHBOARD_AUDIENCE.SELF_SERVICE,
    role: null,
    path: DASHBOARD_ROUTES.EMPLOYEE_SELF_SERVICE,
    reason: RESOLUTION_REASON.SELF_SERVICE,
    roles,
  }
}

/**
 * The employee-record half of the decision, once roles have failed to decide it.
 *
 * `reason` is why the roles did not decide — no payload, no role, or a role with no dashboard — and it
 * is the one reported when there is also no record, because that is the part the reader can act on.
 */
function withoutRole({ hasEmployeeRecord, roles, reason }) {
  if (hasEmployeeRecord === true) return resolvedSelfService(roles)
  if (hasEmployeeRecord === false) return unresolved(reason, roles)
  return pending(RESOLUTION_REASON.CHECKING_EMPLOYEE_RECORD)
}

/**
 * The dashboard that belongs to this session.
 *
 * @param {object} input
 * @param {{ status: string, roles: Array<{ code: string, priority: number|null }> }} input.capabilities
 *   from `capabilitiesFromSession`, whose `roles` are already ordered highest priority first
 * @param {boolean|undefined} input.hasEmployeeRecord `true` owns a record, `false` owns none,
 *   `undefined` not answered yet
 * @returns {{ status: string, audience: string, role: string|null, path: string|null,
 *   reason: string, roles: string[] }}
 */
export function resolveDashboard({ capabilities, hasEmployeeRecord } = {}) {
  if (capabilities?.status === CAPABILITY_STATUS.ANONYMOUS) {
    return unresolved(RESOLUTION_REASON.NO_SESSION)
  }

  const roles = Array.isArray(capabilities?.roles) ? capabilities.roles : []
  const codes = roles.map((role) => role?.code).filter((code) => typeof code === 'string' && code !== '')

  if (capabilities?.status !== CAPABILITY_STATUS.KNOWN) {
    // No description of authority arrived. The employee record is still an answer the server can
    // give, and it is the only one that needs no permission, so it is used when it is known.
    return withoutRole({ hasEmployeeRecord, roles: codes, reason: RESOLUTION_REASON.CAPABILITIES_UNKNOWN })
  }

  if (roles.length > 1 && (roles[0]?.priority ?? null) === (roles[1]?.priority ?? null)) {
    // The server orders by priority then code, so a tie at the top is two roles the resolver cannot
    // rank. Choosing either would be this module inventing a rule the backend does not have.
    return unresolved(RESOLUTION_REASON.AMBIGUOUS_ROLES, codes)
  }

  const primary = roles[0]
  const dashboard = primary === undefined ? undefined : DASHBOARD_FOR_ROLE[primary.code]

  if (dashboard !== undefined) {
    return {
      status: RESOLUTION_STATUS.RESOLVED,
      audience: primary.code,
      role: primary.code,
      path: dashboard.path,
      reason: RESOLUTION_REASON.ROLE,
      roles: codes,
    }
  }

  return withoutRole({
    hasEmployeeRecord,
    roles: codes,
    reason: roles.length === 0 ? RESOLUTION_REASON.NO_ROLE : RESOLUTION_REASON.UNKNOWN_ROLE,
  })
}

/**
 * What a dashboard route should do with this session.
 *
 * The route declares the audience it serves; the session resolves to one dashboard. Anything other
 * than a match is decided before the screen renders, so a wrong URL never shows another role's
 * panels for a moment first.
 *
 * @param {{ audience: string, resolution: object }} input
 * @returns {{ action: 'wait' } | { action: 'render' } | { action: 'redirect', to: string }}
 */
export function dashboardAccess({ audience, resolution }) {
  if (resolution?.status === RESOLUTION_STATUS.PENDING) return { action: 'wait' }

  if (resolution?.status === RESOLUTION_STATUS.RESOLVED) {
    if (resolution.audience === audience) return { action: 'render' }
    return { action: 'redirect', to: resolution.path }
  }

  // Unresolved, or a resolution this function does not recognise: both mean "not yours", and the
  // neutral page is the only destination that cannot be wrong.
  return {
    action: 'redirect',
    to: typeof resolution?.path === 'string' ? resolution.path : DASHBOARD_ROUTES.NEUTRAL,
  }
}

/**
 * A sentence naming what the resolution is waiting for, for a screen that must say something while
 * it waits. `null` when the resolution needs no explanation.
 */
export function resolutionExplanation(resolution) {
  if (resolution?.status === RESOLUTION_STATUS.RESOLVED) return null
  return RESOLUTION_EXPLANATION[resolution?.reason] ?? RESOLUTION_EXPLANATION[RESOLUTION_REASON.NO_ROLE]
}

export default {
  DASHBOARD_AUDIENCE,
  DASHBOARD_FOR_ROLE,
  RESOLUTION_REASON,
  RESOLUTION_STATUS,
  dashboardAccess,
  resolutionExplanation,
  resolveDashboard,
}
