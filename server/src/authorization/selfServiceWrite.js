import {
  EMPLOYMENT_BARRIER,
  employmentBarrier,
  loadEmploymentState,
} from '../attendance/employmentState.js'
import { ConflictError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'

/**
 * Self-service write protection (ESS-02.1, decision D2).
 *
 * An employee whose employment has ended keeps read access and loses every self-service write. The
 * rule is about *who is acting*, not about the record: an HR administrator may still cancel a
 * terminated employee's leave request, so the restriction cannot live in the services that both
 * callers share. It lives here, and the route decides whether a caller is acting as themselves.
 *
 * Three properties make this hard to bypass by accident:
 *
 * - the employee id is the one `requireOwnEmployee` resolved from `req.auth.user.id`, never a
 *   parameter, body field or query string;
 * - the employment facts are re-read on every write, so a punch minutes after the termination date
 *   is refused even though the session and the guard's snapshot predate it;
 * - the termination rule is `employmentBarrier` — the same function the punch path uses — so the
 *   guard and the service cannot disagree about whether employment has ended.
 *
 * It fails closed. A missing employee row is a `404`; an unreadable employment status is a `409`,
 * because a write must never be authorised by the absence of data.
 */

/** A write refusal that has no employment-barrier code: the state could not be read at all. */
export const SELF_WRITE_DENIAL = Object.freeze({
  UNRESOLVED_STATUS: 'UNRESOLVED_STATUS',
})

/**
 * Why this employment cannot accept a self-service write, or `null` when it can.
 *
 * The three termination conditions are `employmentBarrier`'s; the fail-closed status check is this
 * module's, and is the only thing it adds.
 */
export function selfServiceWriteBarrier({ employee, status }, now) {
  if (status === null || status === undefined) {
    return { code: SELF_WRITE_DENIAL.UNRESOLVED_STATUS }
  }

  return employmentBarrier({ employee, status }, now)
}

function refusalMessage(barrier) {
  switch (barrier.code) {
    case EMPLOYMENT_BARRIER.INACTIVE:
      return 'Self-service writes are unavailable: this employment record is inactive'
    case EMPLOYMENT_BARRIER.TERMINAL_STATUS:
      return 'Self-service writes are unavailable: this employment status is terminal'
    case EMPLOYMENT_BARRIER.TERMINATION_DATE_REACHED:
      return `Self-service writes are unavailable: employment ended on ${barrier.endedOn}`
    case SELF_WRITE_DENIAL.UNRESOLVED_STATUS:
      return 'Self-service writes are unavailable: the employment state could not be resolved'
    default:
      // An unmapped code is still a refusal, never a pass.
      return 'Self-service writes are unavailable: the employment state could not be resolved'
  }
}

/**
 * Refuse a self-service write unless the employment behind `employeeId` still accepts one.
 *
 * @param {{ db?: object, employeeId: string, now?: Date }} options `db` defaults to the shared Prisma
 *   client; `employeeId` must be the id the self-service guard resolved from the session.
 * @throws {NotFoundError} the employee record no longer exists
 * @throws {ConflictError} the employment has ended, or its state cannot be read
 */
export async function assertSelfServiceWriteAllowed({
  db = getPrismaClient(),
  employeeId,
  now = new Date(),
} = {}) {
  const state = await loadEmploymentState(db, employeeId)
  const barrier = selfServiceWriteBarrier(state, now)

  if (barrier !== null) throw new ConflictError(refusalMessage(barrier))
}
