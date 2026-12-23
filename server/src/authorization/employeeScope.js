import { SCOPE_TYPE } from '../services/authorization.service.js'
import { MAX_DEPARTMENT_DEPTH } from '../validation/department.validation.js'

/**
 * Employee scope resolution (Milestone A5).
 *
 * An employee carries three things a grant can reach it through, and nothing else:
 *
 * - `branchId` — contained by a `GLOBAL` grant or a `BRANCH` grant on that branch.
 * - `departmentId` — contained by a `GLOBAL` grant, a `BRANCH` grant on the branch that
 *   department resolves to, or a `DEPARTMENT` grant on that department or one of its ancestors.
 * - `userId` — contained by a `SELF` grant, and only when it is the caller's own account.
 *
 * `hr_employee` has no location, so a `LOCATION` grant reaches no employee. That is a
 * deliberate fail-closed outcome, not an oversight: a location is not a department and the
 * schema does not relate an employee to one.
 *
 * Containment is decided by the A3 resolver (`scopeContains`), never re-implemented here. The
 * directory filter below is the same rule expressed as a query so pagination stays correct; a
 * record that the query returns is re-checked against the resolved scope before it leaves the
 * service.
 */

/** The scopes a request about one employee may be described by, most specific last. */
export function employeeScopeCandidates(employee, callerUserId) {
  const candidates = []

  if (typeof employee?.branchId === 'string' && employee.branchId !== '') {
    candidates.push({ type: SCOPE_TYPE.BRANCH, branchId: employee.branchId })
  }

  if (typeof employee?.departmentId === 'string' && employee.departmentId !== '') {
    candidates.push({ type: SCOPE_TYPE.DEPARTMENT, departmentId: employee.departmentId })
  }

  if (
    typeof employee?.userId === 'string' &&
    employee.userId !== '' &&
    typeof callerUserId === 'string' &&
    employee.userId === callerUserId
  ) {
    candidates.push({ type: SCOPE_TYPE.SELF })
  }

  return candidates
}

/**
 * May this principal act on this employee at this permission?
 *
 * Uses `permissionScopes`, which applies the A3 winner selection first (Q-11 conflict, then
 * priority, then scope), so a lower-priority broader grant cannot widen a higher-priority
 * narrower one (F-1).
 *
 * @returns {Promise<boolean>}
 */
export async function canAccessEmployee(
  authorization,
  { userId, permission, employee, db },
) {
  const grant = await authorization.permissionScopes(userId, permission, { db })
  if (grant.granted !== true) return false

  const candidates = employeeScopeCandidates(employee, userId)

  for (const candidate of candidates) {
    for (const scope of grant.scopes ?? []) {
      if (await authorization.scopeContains(scope, candidate, { db })) return true
    }
  }

  return false
}

async function collectDepartmentSubtree(client, rootIds) {
  const seen = new Set(rootIds)
  let frontier = [...rootIds]
  let depth = 0

  while (frontier.length > 0 && depth < MAX_DEPARTMENT_DEPTH) {
    const rows =
      (await client.department.findMany({
        where: { parentDepartmentId: { in: frontier }, deletedAt: null },
        select: { id: true },
      })) ?? []

    frontier = rows.map((row) => row.id).filter((id) => !seen.has(id))
    for (const id of frontier) seen.add(id)
    depth += 1
  }

  return seen
}

/**
 * Turn the principal's employee permission into a query filter.
 *
 * Returns `where: null` when the grant is global (no restriction) and `{ OR: [] }` when the
 * grant reaches no employee at all, which matches nothing in Prisma and in the test fake.
 * The caller must treat `granted: false` as a refusal, not as an empty result.
 *
 * @returns {Promise<{ granted: boolean, where: object|null, global: boolean, scope: object }>}
 */
export async function buildEmployeeScopeFilter(
  authorization,
  { userId, permission, db },
) {
  const grant = await authorization.permissionScopes(userId, permission, { db })
  if (grant.granted !== true) {
    return { granted: false, where: { OR: [] }, global: false, scope: { branches: [], departments: [], self: false } }
  }

  const scopes = grant.scopes ?? []

  if (scopes.some((scope) => scope?.type === SCOPE_TYPE.GLOBAL)) {
    return { granted: true, where: null, global: true, scope: { branches: [], departments: [], self: false } }
  }

  const branches = new Set()
  const departmentRoots = new Set()
  let self = false

  for (const scope of scopes) {
    if (scope?.type === SCOPE_TYPE.BRANCH && typeof scope.branchId === 'string') {
      branches.add(scope.branchId)
    } else if (scope?.type === SCOPE_TYPE.DEPARTMENT && typeof scope.departmentId === 'string') {
      departmentRoots.add(scope.departmentId)
    } else if (scope?.type === SCOPE_TYPE.SELF) {
      self = true
    }
  }

  const departments = await collectDepartmentSubtree(db, departmentRoots)

  // A branch grant contains every department that resolves to that branch, so an employee
  // reached through the department candidate must be included even if its own branch column
  // disagrees.
  if (branches.size > 0) {
    const rows =
      (await db.department.findMany({
        where: { branchId: { in: [...branches] }, deletedAt: null },
        select: { id: true },
      })) ?? []
    for (const row of rows) departments.add(row.id)
  }

  const or = []
  if (branches.size > 0) or.push({ branchId: { in: [...branches] } })
  if (departments.size > 0) or.push({ departmentId: { in: [...departments] } })
  if (self) or.push({ userId })

  return {
    granted: true,
    where: { OR: or },
    global: false,
    scope: { branches: [...branches], departments: [...departments], self },
  }
}

/** Is a row inside the resolved scope? Used to re-check what the query returned. */
export function isRowWithinScope(row, { global, scope, userId }) {
  if (global === true) return true
  if (scope.branches.includes(row.branchId)) return true
  if (scope.departments.includes(row.departmentId)) return true
  return scope.self === true && typeof row.userId === 'string' && row.userId === userId
}
