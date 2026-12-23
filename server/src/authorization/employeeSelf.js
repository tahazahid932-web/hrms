import { getPrismaClient } from '../utils/prisma.js'

/**
 * Employee self-service resolution (Milestone A7).
 *
 * Self-service authority is the authenticated user's own relationship to `hr_employee`, not a
 * role grant and not a permission code. This module is the only place that decides which
 * employee a caller *is*, so nothing a client sends can contribute to the answer: no route
 * parameter, body field or query string is read here.
 *
 * `uq_hr_employee_user_id_live` (D-18) allows one live employee per user, so "more than one" is
 * drifted data rather than a choice to make. It is refused instead of tie-broken: picking a row
 * would attach writes to a record the operator never selected.
 *
 * A soft-deleted record releases the link, so it is reported separately from "never linked" for
 * the server log. Neither reason is ever returned to a client.
 */

/** Why a user has no usable employee record. For server logs only. */
export const SELF_EMPLOYEE_DENIAL = Object.freeze({
  INVALID_PRINCIPAL: 'INVALID_PRINCIPAL',
  NOT_LINKED: 'NOT_LINKED',
  DELETED: 'DELETED',
  AMBIGUOUS: 'AMBIGUOUS',
})

/**
 * Identity, scope coordinates and employment state — everything a downstream attendance service
 * needs, and no personal data.
 */
const SELF_EMPLOYEE_SELECT = Object.freeze({
  id: true,
  userId: true,
  branchId: true,
  departmentId: true,
  employmentStatusId: true,
  terminationDate: true,
  isActive: true,
})

function toSelfEmployee(row) {
  return {
    id: row.id,
    userId: row.userId,
    branchId: row.branchId,
    departmentId: row.departmentId,
    employmentStatusId: row.employmentStatusId,
    terminationDate: row.terminationDate ?? null,
    isActive: row.isActive === true,
  }
}

/**
 * Resolve the single live employee record owned by an authenticated user.
 *
 * @param {{ db?: object, userId?: string }} options `db` defaults to the shared Prisma client;
 *   `userId` must come from the verified session.
 * @returns {Promise<{employee: object|null, reason: string|null}>} `employee` is null on refusal.
 */
export async function resolveSelfEmployee({ db = getPrismaClient(), userId } = {}) {
  if (typeof userId !== 'string' || userId === '') {
    return { employee: null, reason: SELF_EMPLOYEE_DENIAL.INVALID_PRINCIPAL }
  }

  const rows = await db.employee.findMany({
    where: { userId },
    select: { ...SELF_EMPLOYEE_SELECT, deletedAt: true },
  })

  const live = rows.filter((row) => row.deletedAt === null || row.deletedAt === undefined)

  if (live.length === 1) {
    return { employee: toSelfEmployee(live[0]), reason: null }
  }

  if (live.length > 1) {
    return { employee: null, reason: SELF_EMPLOYEE_DENIAL.AMBIGUOUS }
  }

  const reason = rows.length > 0 ? SELF_EMPLOYEE_DENIAL.DELETED : SELF_EMPLOYEE_DENIAL.NOT_LINKED

  return { employee: null, reason }
}
