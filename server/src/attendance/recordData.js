import { ConflictError } from '../utils/AppError.js'
import { deriveAttendance, punchCountOf, statusAcceptsPunches } from './calculation.js'

/**
 * The record columns a plan plus a set of punches imply.
 *
 * Shared by the punch path (A7.3) and the correction path (A7.4) so a manually corrected record and
 * a self-recorded one cannot drift apart. The database CHECK ties status to punch count; refusing a
 * mismatch here produces a clear 409 instead of a driver-level 500.
 */
export function buildRecordData({
  plan,
  firstClockInAt,
  lastClockOutAt,
  source,
  statusOverride = null,
  isCorrected,
}) {
  const derived = deriveAttendance({
    shift: plan.shift,
    scheduledStart: plan.scheduledStart,
    scheduledEnd: plan.scheduledEnd,
    firstClockInAt,
    lastClockOutAt,
    isHoliday: plan.isHoliday,
    isWeeklyOff: plan.isWeeklyOff,
  })

  const punches = punchCountOf({ firstClockInAt, lastClockOutAt })
  const status = statusOverride ?? derived.status

  if (status === null || status === undefined) {
    throw new ConflictError('Attendance cannot be derived without a punch or a working-day fact')
  }

  if (statusAcceptsPunches(status, punches) !== true) {
    throw new ConflictError(`Status ${status} cannot be stored with ${punches} punch(es)`)
  }

  return {
    shiftId: plan.shiftId,
    scheduledStart: plan.scheduledStart,
    scheduledEnd: plan.scheduledEnd,
    firstClockInAt,
    lastClockOutAt,
    workedMinutes: derived.workedMinutes,
    breakMinutes: derived.breakMinutes,
    lateMinutes: derived.lateMinutes,
    earlyDepartureMinutes: derived.earlyDepartureMinutes,
    status,
    source,
    ...(isCorrected === undefined ? {} : { isCorrected }),
  }
}
