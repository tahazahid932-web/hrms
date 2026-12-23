import { describeContext } from '../../ess/viewModel.js'
import { formatInstant } from '../../lib/format.js'
import { accountTypeLabel } from '../../auth/session.js'
import { ROLE_LABELS } from '../../auth/permissions.js'
import { plannedItems } from '../../access/navigation.js'

/** The human label for a role code, falling back to the code itself. */
export function roleLabel(code) {
  if (typeof code !== 'string' || code === '') return 'Unknown role'
  return ROLE_LABELS[code] ?? code
}

/**
 * Scope, said without inventing names.
 *
 * A global grant is one sentence. A scoped grant names its type and how many identifiers it covers,
 * because the identifiers are opaque to this client and the branch or department names live on
 * screens that already fetch them.
 */
export function describeScopes(scopes = []) {
  if (!Array.isArray(scopes) || scopes.length === 0) return 'No scope recorded'

  return scopes
    .map((scope) => {
      if (scope?.type === 'GLOBAL') return 'everywhere'
      if (scope?.type === 'BRANCH') return 'branch'
      if (scope?.type === 'DEPARTMENT') return 'department'
      if (scope?.type === 'LOCATION') return 'location'
      if (scope?.type === 'SELF') return 'own records'
      return 'unknown scope'
    })
    .join(', ')
}

/**
 * The dashboard, described rather than drawn.
 *
 * A dashboard is the easiest place in a product to invent numbers, so this module makes a rule out
 * of it: **every value carries the endpoint it came from, or it is not shown.** The output below is
 * a plan of panels and links, and each entry names its `source`. The page renders the plan; a test
 * asserts that no panel holds a value without one.
 *
 * The three inputs are all real session facts:
 * - `user` — the `GET /auth/me` payload (identity and account flags only);
 * - `employee` — the `GET /ess/context` result, which is ownership-based;
 * - `capabilities` — what the client can prove about authority (usually `unknown` today).
 */

/** Where a fact on this page came from. Shown to the reader, not just to the developer. */
export const SOURCE = Object.freeze({
  SESSION: 'GET /auth/me',
  CONTEXT: 'GET /ess/context',
  SUMMARY: 'GET /dashboard/summary',
  NAVIGATION: 'Navigation registry (this build)',
  NONE: null,
})

/**
 * The dashboard sections this client knows how to draw.
 *
 * A section is shown only if the server included it *and* this client knows what its numbers mean.
 * An unknown key is dropped rather than rendered as a raw object: a newer server adding a section
 * is a reason to ship a newer client, not a reason to print `[object Object]`.
 *
 * `navItemId` links a section to the screen that can act on it, and the link appears only when that
 * screen is ready. A count with nowhere to go is still worth showing — it is real — but it must not
 * pretend to be clickable.
 */
export const SUMMARY_SECTIONS = Object.freeze({
  workforce: Object.freeze({
    label: 'Employees you can reach',
    navItemId: 'employees',
    read: (data) => data?.employees,
  }),
  leave: Object.freeze({
    label: 'Leave requests awaiting a decision',
    navItemId: 'leave-queue',
    read: (data) => data?.pendingApprovals,
  }),
})

/** Why a section is not on the page, in the reader's words. */
export const SUMMARY_OMISSION = Object.freeze({
  PERMISSION_NOT_HELD: "Your account does not hold the permission that section needs.",
  FORBIDDEN: 'Your account holds the permission, but the records it covers are outside your scope.',
  UNAVAILABLE: 'That section could not be read just now.',
})

function countOf(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * The summary response, described for the page.
 *
 * Contract
 * - `rows` are the sections the server included **and** this client understands, each with the
 *   endpoint it came from;
 * - `omitted` are the sections it did not include, each with the reason the server gave;
 * - a section whose value is missing or not a number is dropped, not shown as "0" — the one number
 *   this page will not invent is zero.
 *
 * @param {{ generatedAt?: string, sections?: object[] }|null} summary
 * @param {{ groups?: Array<{ items: object[] }> }} [options] resolved navigation, used for links
 */
export function describeSummary(summary = null, { groups = [] } = {}) {
  const sections = Array.isArray(summary?.sections) ? summary.sections : []
  const readyItems = groups.flatMap((group) => group.items ?? [])

  const rows = []
  const omitted = []

  for (const section of sections) {
    const known = SUMMARY_SECTIONS[section?.key]
    if (known === undefined) continue

    if (section.included !== true) {
      omitted.push({
        key: section.key,
        label: known.label,
        reason: section.reason ?? null,
        explanation: SUMMARY_OMISSION[section.reason] ?? 'That section is not available to this account.',
      })
      continue
    }

    const value = countOf(known.read(section.data))
    if (value === null) continue

    const item = readyItems.find((candidate) => candidate.id === known.navItemId)

    rows.push({
      key: section.key,
      label: known.label,
      value,
      permission: section.permission ?? null,
      href: item?.path ?? null,
      source: SOURCE.SUMMARY,
    })
  }

  return {
    generatedAt: typeof summary?.generatedAt === 'string' ? summary.generatedAt : null,
    rows,
    omitted,
    source: SOURCE.SUMMARY,
  }
}

const EMPLOYEE_STATE = Object.freeze({
  OWNED: 'owned',
  NONE: 'none',
  UNKNOWN: 'unknown',
  LOADING: 'loading',
  IDLE: 'idle',
})

/**
 * A one-line, honest statement about the capability the page is working from.
 *
 * Only a *known* capability set removes the notice. Missing, anonymous or malformed all mean "this
 * build cannot tell", and the page says so rather than looking complete.
 */
function capabilityNotice(capabilities) {
  if (capabilities?.status === 'known') return null

  return {
    tone: 'info',
    title: 'Areas that need a permission are hidden',
    message:
      'The server did not describe what your account may do, so the dashboard shows only what needs no permission. Rather than guess, it hides the rest and explains that it did.',
    source: SOURCE.NONE,
    reason: 'No usable capability description arrived with the session.',
  }
}

/**
 * @param {object} input
 * @param {object|null} input.user the `/auth/me` payload
 * @param {{ status: string, record: object|null, failure: object|null }} input.employee
 * @param {{ status: string }} input.capabilities
 * @param {Array<{ id: string, label: string, items: object[] }>} input.groups resolved navigation
 * @param {boolean} [input.includePlanned] include the modules still waiting on a backend
 */
export function describeDashboard({ user = null, employee = null, capabilities = null, groups = [], includePlanned = true } = {}) {
  const employeeStatus = employee?.status ?? EMPLOYEE_STATE.IDLE
  const workspace = describeContext(employee?.record ?? null)

  const roles = capabilities?.status === 'known' ? (capabilities.roles ?? []) : []
  const permissions = capabilities?.status === 'known' ? (capabilities.permissions ?? []) : []

  const identity = {
    name: user?.username ?? user?.email ?? 'Signed-in user',
    email: user?.email ?? null,
    accountType: accountTypeLabel(user?.accountType),
    lastLoginAt: user?.lastLoginAt === undefined || user?.lastLoginAt === null ? null : formatInstant(user.lastLoginAt),
    // Role labels come from the server's own codes; a code this client has no label for is shown
    // as-is rather than hidden, because it is still a true statement about the account.
    roles: roles.map((role) => roleLabel(role.code)),
    permissionsHeld: capabilities?.status === 'known' ? permissions.length : null,
    // Scope is described by type and count only: the client has no names for the identifiers, and
    // inventing them is exactly what this page refuses to do.
    scopeSummary: roles.map((role) => ({ role: roleLabel(role.code), scopes: describeScopes(role.scopes) })),
    source: SOURCE.SESSION,
  }

  const links = groups.flatMap((group) =>
    group.items.map((item) => ({
      id: item.id,
      label: item.label,
      description: item.description ?? null,
      path: item.path,
      groupLabel: group.label,
      source: SOURCE.NAVIGATION,
    })),
  )

  const planned = includePlanned
    ? plannedItems().map((item) => ({
        id: item.id,
        label: item.label,
        description: item.description ?? null,
        permission: item.permission,
        source: SOURCE.NONE,
      }))
    : []

  const workspaceFacts =
    employeeStatus === EMPLOYEE_STATE.OWNED && workspace.isEmpty !== true
      ? workspace.rows.map((row) => ({
          label: row.label,
          value: row.value,
          source: SOURCE.CONTEXT,
        }))
      : []

  return {
    identity,
    employeeStatus,
    employeeFailure: employee?.failure ?? null,
    workspace: {
      name: workspace.displayName,
      number: workspace.employeeNumber,
      statusLabel: workspace.statusLabel,
      facts: workspaceFacts,
      source: SOURCE.CONTEXT,
    },
    notice: capabilityNotice(capabilities),
    links,
    planned,
  }
}

/**
 * The sentence that explains an empty workspace area, per ownership state. A `403` is not an error:
 * it is the server saying this account is not linked to an employee record.
 */
export function workspaceMessage(employeeStatus) {
  switch (employeeStatus) {
    case EMPLOYEE_STATE.OWNED:
      return null
    case EMPLOYEE_STATE.NONE:
      return 'This account is not linked to an employee record, so there is no self-service workspace. An administrator can link one.'
    case EMPLOYEE_STATE.LOADING:
      return 'Checking whether this account owns an employee record…'
    case EMPLOYEE_STATE.UNKNOWN:
      return 'The employee record for this account could not be checked. Self-service stays hidden until it can be.'
    default:
      return 'Employee self-service is not part of this session.'
  }
}

/** True when the dashboard has something real to show beyond identity and links. */
export function hasWorkspaceData(model) {
  return model?.employeeStatus === EMPLOYEE_STATE.OWNED && model.workspace.facts.length > 0
}
