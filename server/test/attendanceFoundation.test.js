import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  AttendanceSource,
  AttendanceStatus,
  ClockEventType,
  CorrectionStatus,
} from '@prisma/client'
import { SYSTEM_ROLES } from '../src/provisioning/roleCatalogue.js'
import { IMPLEMENTED_PERMISSIONS } from '../src/provisioning/permissionCatalogue.js'
import { createFakeDb } from './support/fakeDb.js'
import { EMPLOYEE } from './support/employeeFixtures.js'
import {
  NEXT_DAY,
  PREVIOUS_DAY,
  RECORD,
  SCHEDULE_ASSIGNMENT,
  SHIFT,
  WORK_SCHEDULE,
  attendanceRecordRow,
  clockEventRow,
  correctionRow,
  nightShiftRow,
  scheduleAssignmentRow,
  shiftRow,
  workScheduleDayRow,
  workScheduleRow,
} from './support/attendanceFixtures.js'

/**
 * Attendance foundation (A7.1).
 *
 * Three layers are checked, and they are not interchangeable:
 *
 * 1. the generated Prisma enums, which prove the schema and the client agree;
 * 2. the fake database's simulated rules, which prove the rules are stated where a service test
 *    can reach them — but **not** that PostgreSQL enforces them;
 * 3. the migration SQL text, which is the only evidence that the real database will carry the
 *    constraints, index, exclusion constraint and trigger.
 *
 * PostgreSQL integration remains outstanding; nothing here connects to a database.
 */

const SCHEMA_PATH = new URL('../prisma/schema.prisma', import.meta.url)
const MIGRATION_PATH = new URL(
  '../prisma/migrations/20261222190000_attendance_foundation/migration.sql',
  import.meta.url,
)

const schemaText = readFileSync(SCHEMA_PATH, 'utf8')
const migrationSql = readFileSync(MIGRATION_PATH, 'utf8')

function db() {
  return createFakeDb()
}

async function expectViolation(run, code, constraint) {
  await assert.rejects(run, (error) => {
    assert.equal(error.code, code, `expected SQLSTATE-ish code ${code}, got ${error.code}: ${error.message}`)
    if (constraint !== undefined) {
      assert.equal(error.constraint, constraint, `expected constraint ${constraint}`)
    }
    return true
  })
}

// --- 1. enums ------------------------------------------------------------------------------

test('the attendance status enum carries the eight approved values after the LD-20 amendment', () => {
  // BD-02 approved seven values in A7; LD-20 (leave module) added ON_LEAVE, as the data
  // dictionary had already reserved. The remaining dictionary statuses stay deferred.
  assert.deepEqual(Object.values(AttendanceStatus).sort(), [
    'ABSENT',
    'HALF_DAY',
    'HOLIDAY',
    'LATE',
    'MISSING_PUNCH',
    'ON_LEAVE',
    'PRESENT',
    'WEEKLY_OFF',
  ])

  for (const deferred of ['REMOTE', 'SUSPENDED', 'BUSINESS_TRIP']) {
    assert.equal(Object.hasOwn(AttendanceStatus, deferred), false, `${deferred} is not yet a value`)
  }
})

test('the correction status enum has four values and no APPLIED', () => {
  assert.deepEqual(Object.values(CorrectionStatus).sort(), ['APPROVED', 'CANCELLED', 'PENDING', 'REJECTED'])
  assert.equal(Object.hasOwn(CorrectionStatus, 'APPLIED'), false)
})

test('the source and event-type enums carry only what A7 can produce', () => {
  assert.deepEqual(Object.values(AttendanceSource).sort(), ['MANUAL', 'SYSTEM', 'WEB'])
  assert.deepEqual(Object.values(ClockEventType).sort(), ['CLOCK_IN', 'CLOCK_OUT'])
})

// --- 2. schema shape -----------------------------------------------------------------------

test('the schema maps exactly the seven attendance tables', () => {
  const mapped = [...schemaText.matchAll(/@@map\("(att_[a-z_]+)"\)/g)].map((match) => match[1]).sort()

  assert.deepEqual(mapped, [
    'att_attendance_correction',
    'att_attendance_record',
    'att_clock_event',
    'att_schedule_assignment',
    'att_shift',
    'att_work_schedule',
    'att_work_schedule_day',
  ])
})

test('the schema declares the shift/schedule/record constraints the design requires', () => {
  assert.match(schemaText, /@@unique\(\[employeeId, workDate\]\)/)
  assert.match(schemaText, /@@unique\(\[workScheduleId, dayOfWeek\]\)/)
  assert.match(schemaText, /@@unique\(\[employeeId, eventType, occurredAt\]\)/)
  assert.match(schemaText, /@@index\(\[employeeId, effectiveFrom\(sort: Desc\)\]\)/)
  assert.match(schemaText, /@@index\(\[status, createdAt\]\)/)
  assert.match(schemaText, /@@index\(\[workDate, status\]\)/)
})

test('deferred tables are genuinely absent from the schema', () => {
  for (const deferred of ['att_attendance_policy', 'att_overtime_record', 'att_absence_record']) {
    assert.equal(schemaText.includes(deferred), false, `${deferred} must not exist in A7.1`)
  }
})

// --- 3. attendance records ----------------------------------------------------------------

test('a record is accepted for every approved status, with the punch count that status implies', async () => {
  const store = db()
  const punched = {
    firstClockInAt: new Date('2026-12-21T08:58:00.000Z'),
    lastClockOutAt: new Date('2026-12-21T17:32:00.000Z'),
  }

  const cases = [
    ['PRESENT', punched],
    ['LATE', punched],
    ['HALF_DAY', punched],
    ['MISSING_PUNCH', { firstClockInAt: punched.firstClockInAt, lastClockOutAt: null }],
    ['ABSENT', { firstClockInAt: null, lastClockOutAt: null }],
    ['WEEKLY_OFF', { firstClockInAt: null, lastClockOutAt: null }],
    ['HOLIDAY', { firstClockInAt: null, lastClockOutAt: null }],
  ]

  let day = 1
  for (const [status, punches] of cases) {
    const created = await store.attendanceRecord.create({
      data: attendanceRecordRow({ status, workDate: new Date(`2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`), ...punches }),
    })
    assert.equal(created.status, status)
    day += 1
  }
})

test('a missing punch is refused when the status implies both punches', async () => {
  await expectViolation(
    () => db().attendanceRecord.create({ data: attendanceRecordRow({ status: 'PRESENT', lastClockOutAt: null }) }),
    '23514',
    'chk_att_record_punch_count',
  )
})

test('absence is refused when punches are present — a punch can never be stored as absence', async () => {
  await expectViolation(
    () => db().attendanceRecord.create({ data: attendanceRecordRow({ status: 'ABSENT' }) }),
    '23514',
    'chk_att_record_punch_count',
  )
})

test('MISSING_PUNCH is refused without exactly one punch', async () => {
  await expectViolation(
    () =>
      db().attendanceRecord.create({
        data: attendanceRecordRow({ status: 'MISSING_PUNCH', firstClockInAt: null, lastClockOutAt: null }),
      }),
    '23514',
    'chk_att_record_punch_count',
  )

  await expectViolation(
    () => db().attendanceRecord.create({ data: attendanceRecordRow({ status: 'MISSING_PUNCH' }) }),
    '23514',
    'chk_att_record_punch_count',
  )
})

test('negative minutes, an inverted window and a backwards punch are refused', async () => {
  await expectViolation(
    () => db().attendanceRecord.create({ data: attendanceRecordRow({ workedMinutes: -1 }) }),
    '23514',
    'chk_att_record_minutes',
  )

  await expectViolation(
    () =>
      db().attendanceRecord.create({
        data: attendanceRecordRow({
          scheduledStart: new Date('2026-12-21T17:30:00.000Z'),
          scheduledEnd: new Date('2026-12-21T09:00:00.000Z'),
        }),
      }),
    '23514',
    'chk_att_record_scheduled_window',
  )

  await expectViolation(
    () =>
      db().attendanceRecord.create({
        data: attendanceRecordRow({
          firstClockInAt: new Date('2026-12-21T17:00:00.000Z'),
          lastClockOutAt: new Date('2026-12-21T09:00:00.000Z'),
        }),
      }),
    '23514',
    'chk_att_record_punch_order',
  )
})

test('an employee can have only one record per work date', async () => {
  const store = db()
  await store.attendanceRecord.create({ data: attendanceRecordRow() })

  await expectViolation(
    () => store.attendanceRecord.create({ data: attendanceRecordRow({ id: RECORD.yesterday }) }),
    'P2002',
  )

  await store.attendanceRecord.create({
    data: attendanceRecordRow({ id: RECORD.yesterday, workDate: PREVIOUS_DAY }),
  })

  await store.attendanceRecord.create({
    data: attendanceRecordRow({ id: RECORD.yesterday, employeeId: EMPLOYEE.b1 }),
  })

  assert.equal(store.$store.attendanceRecord.length, 3)
})

// --- 4. clock events ----------------------------------------------------------------------

test('a clock event is written once and can never be updated or deleted', async () => {
  const store = db()
  const event = await store.clockEvent.create({ data: clockEventRow() })

  await expectViolation(
    () => store.clockEvent.update({ where: { id: event.id }, data: { occurredAt: new Date() } }),
    '23514',
    'trg_att_clock_event_immutable',
  )

  await expectViolation(
    () => store.clockEvent.updateMany({ where: { id: event.id }, data: { isManual: true } }),
    '23514',
    'trg_att_clock_event_immutable',
  )

  await expectViolation(
    () => store.clockEvent.delete({ where: { id: event.id } }),
    '23514',
    'trg_att_clock_event_immutable',
  )

  assert.equal(store.$store.clockEvent.length, 1)
})

test('the same punch cannot be recorded twice', async () => {
  const store = db()
  await store.clockEvent.create({ data: clockEventRow() })

  await expectViolation(() => store.clockEvent.create({ data: clockEventRow() }), 'P2002')

  await store.clockEvent.create({
    data: clockEventRow({ eventType: 'CLOCK_OUT', occurredAt: new Date('2026-12-21T17:32:00.000Z') }),
  })
})

// --- 5. schedule assignment ---------------------------------------------------------------

test('overlapping schedule assignments for one employee are refused', async () => {
  const store = db()
  await store.scheduleAssignment.create({
    data: scheduleAssignmentRow({ effectiveFrom: PREVIOUS_DAY, effectiveTo: null }),
  })

  await expectViolation(
    () =>
      store.scheduleAssignment.create({
        data: scheduleAssignmentRow({ effectiveFrom: NEXT_DAY, effectiveTo: null }),
      }),
    '23P01',
    'ex_att_schedule_assignment_no_overlap',
  )
})

test('adjacent assignments are legal because the range is half-open', async () => {
  const store = db()
  await store.scheduleAssignment.create({
    data: scheduleAssignmentRow({ effectiveFrom: PREVIOUS_DAY, effectiveTo: NEXT_DAY }),
  })

  await store.scheduleAssignment.create({
    data: scheduleAssignmentRow({ id: SCHEDULE_ASSIGNMENT.current, effectiveFrom: NEXT_DAY }),
  })

  assert.equal(store.$store.scheduleAssignment.length, 2)
})

test('different employees may hold overlapping assignments', async () => {
  const store = db()
  await store.scheduleAssignment.create({ data: scheduleAssignmentRow() })
  await store.scheduleAssignment.create({
    data: scheduleAssignmentRow({ employeeId: EMPLOYEE.b1 }),
  })
})

test('an inverted assignment range is refused', async () => {
  await expectViolation(
    () =>
      db().scheduleAssignment.create({
        data: scheduleAssignmentRow({ effectiveFrom: NEXT_DAY, effectiveTo: PREVIOUS_DAY }),
      }),
    '23514',
    'chk_att_schedule_assignment_range',
  )
})

// --- 6. shift, schedule and day rules -----------------------------------------------------

test('a shift window must agree with crosses_midnight', async () => {
  await expectViolation(
    () =>
      db().shift.create({
        data: shiftRow({
          startTime: new Date(Date.UTC(1970, 0, 1, 17)),
          endTime: new Date(Date.UTC(1970, 0, 1, 9)),
        }),
      }),
    '23514',
    'chk_att_shift_window',
  )

  await expectViolation(
    () =>
      db().shift.create({
        data: nightShiftRow({
          startTime: new Date(Date.UTC(1970, 0, 1, 9)),
          endTime: new Date(Date.UTC(1970, 0, 1, 17)),
        }),
      }),
    '23514',
    'chk_att_shift_window',
  )

  const store = db()
  await store.shift.create({ data: shiftRow() })
  await store.shift.create({ data: nightShiftRow() })
})

test('shift minutes are bounded and the code is unique', async () => {
  await expectViolation(
    () => db().shift.create({ data: shiftRow({ breakMinutes: -1 }) }),
    '23514',
    'chk_att_shift_minutes',
  )

  const store = db()
  await store.shift.create({ data: shiftRow() })
  await expectViolation(() => store.shift.create({ data: shiftRow({ id: SHIFT.night }) }), 'P2002')
})

test('a working day must name a shift and an off day must not', async () => {
  const store = db()
  await store.shift.create({ data: shiftRow() })
  await store.workSchedule.create({ data: workScheduleRow() })
  await store.workScheduleDay.create({ data: workScheduleDayRow({ dayOfWeek: 1 }) })

  await expectViolation(
    () => store.workScheduleDay.create({ data: workScheduleDayRow({ dayOfWeek: 2, shiftId: null, isWorkingDay: true }) }),
    '23514',
    'chk_att_schedule_day_shift',
  )

  await expectViolation(
    () =>
      store.workScheduleDay.create({
        data: workScheduleDayRow({ dayOfWeek: 3, shiftId: SHIFT.day, isWorkingDay: false }),
      }),
    '23514',
    'chk_att_schedule_day_shift',
  )

  await store.workScheduleDay.create({
    data: workScheduleDayRow({ dayOfWeek: 4, shiftId: null, isWorkingDay: false }),
  })
})

test('a weekday outside 1..7 and a duplicate weekday are refused', async () => {
  const store = db()
  await store.shift.create({ data: shiftRow() })
  await store.workSchedule.create({ data: workScheduleRow() })
  await store.workScheduleDay.create({ data: workScheduleDayRow({ dayOfWeek: 1 }) })

  await expectViolation(
    () => store.workScheduleDay.create({ data: workScheduleDayRow({ dayOfWeek: 8 }) }),
    '23514',
    'chk_att_schedule_day_of_week',
  )

  await expectViolation(
    () => store.workScheduleDay.create({ data: workScheduleDayRow({ dayOfWeek: 1 }) }),
    'P2002',
  )
})

// --- 7. corrections -----------------------------------------------------------------------

test('a pending correction is accepted', async () => {
  const correction = await db().attendanceCorrection.create({ data: correctionRow() })
  assert.equal(correction.status, 'PENDING')
  assert.equal(correction.appliedAt, null)
})

test('APPROVED always means applied_at is set', async () => {
  await expectViolation(
    () =>
      db().attendanceCorrection.create({
        data: correctionRow({
          status: 'APPROVED',
          reviewedByUserId: '00000000-0000-4000-8000-0000000000aa',
          reviewedAt: new Date(),
        }),
      }),
    '23514',
    'chk_att_correction_applied',
  )

  await expectViolation(
    () => db().attendanceCorrection.create({ data: correctionRow({ appliedAt: new Date() }) }),
    '23514',
    'chk_att_correction_applied',
  )

  const approved = await db().attendanceCorrection.create({
    data: correctionRow({
      status: 'APPROVED',
      reviewedByUserId: '00000000-0000-4000-8000-0000000000aa',
      reviewedAt: new Date(),
      appliedAt: new Date(),
    }),
  })
  assert.equal(approved.status, 'APPROVED')
})

test('only a decision carries a reviewer', async () => {
  await expectViolation(
    () =>
      db().attendanceCorrection.create({
        data: correctionRow({ status: 'APPROVED', appliedAt: new Date() }),
      }),
    '23514',
    'chk_att_correction_review',
  )

  await expectViolation(
    () =>
      db().attendanceCorrection.create({
        data: correctionRow({
          status: 'CANCELLED',
          reviewedByUserId: '00000000-0000-4000-8000-0000000000aa',
          reviewedAt: new Date(),
        }),
      }),
    '23514',
    'chk_att_correction_review',
  )

  await db()
    .attendanceCorrection.create({
      data: correctionRow({
        status: 'REJECTED',
        reviewedByUserId: '00000000-0000-4000-8000-0000000000aa',
        reviewedAt: new Date(),
        reviewComment: 'Punch confirmed by the supervisor',
      }),
    })
})

test('a correction needs a reason and something to change', async () => {
  await expectViolation(
    () => db().attendanceCorrection.create({ data: correctionRow({ reason: '   ' }) }),
    '23514',
    'chk_att_correction_reason',
  )

  await expectViolation(
    () =>
      db().attendanceCorrection.create({
        data: correctionRow({ requestedClockIn: null, requestedClockOut: null, requestedStatus: null }),
      }),
    '23514',
    'chk_att_correction_request',
  )
})

// --- 8. referential assumptions -----------------------------------------------------------

test('the fake database does not enforce foreign keys — PostgreSQL must (known gap)', async () => {
  // This test documents a limitation rather than a feature. It passes only because the fake
  // stores whatever it is given; the migration's FK constraints are what make this impossible on
  // a real database, and that has not been exercised yet.
  const created = await db().attendanceRecord.create({
    data: attendanceRecordRow({ employeeId: '00000000-0000-4000-8000-00000000dead' }),
  })

  assert.equal(created.employeeId, '00000000-0000-4000-8000-00000000dead')
})

// --- 9. migration SQL ---------------------------------------------------------------------

test('the migration creates the seven tables and the four enums', () => {
  for (const table of [
    'att_shift',
    'att_work_schedule',
    'att_work_schedule_day',
    'att_schedule_assignment',
    'att_attendance_record',
    'att_clock_event',
    'att_attendance_correction',
  ]) {
    assert.ok(migrationSql.includes(`CREATE TABLE "${table}"`), `${table} must be created`)
  }

  assert.ok(
    migrationSql.includes(
      `CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'LATE', 'ABSENT', 'HALF_DAY', 'WEEKLY_OFF', 'HOLIDAY', 'MISSING_PUNCH');`,
    ),
  )
  assert.ok(
    migrationSql.includes(
      `CREATE TYPE "CorrectionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');`,
    ),
  )
  assert.equal(migrationSql.includes('ON_LEAVE'), false)
  assert.equal(migrationSql.includes("'APPLIED'"), false)
})

test('the migration carries the unique keys, indexes and foreign keys', () => {
  assert.match(migrationSql, /CREATE UNIQUE INDEX "att_attendance_record_employee_id_work_date_key"/)
  assert.match(migrationSql, /CREATE UNIQUE INDEX "att_work_schedule_day_work_schedule_id_day_of_week_key"/)
  assert.match(migrationSql, /CREATE UNIQUE INDEX "att_clock_event_employee_id_event_type_occurred_at_key"/)
  assert.match(migrationSql, /CREATE INDEX "att_clock_event_employee_id_occurred_at_idx"/)
  assert.match(migrationSql, /CREATE INDEX "att_attendance_correction_status_created_at_idx"/)

  assert.match(
    migrationSql,
    /ALTER TABLE "att_attendance_record" ADD CONSTRAINT "att_attendance_record_employee_id_fkey" FOREIGN KEY \("employee_id"\) REFERENCES "hr_employee"\("id"\) ON DELETE RESTRICT/,
  )
  assert.match(
    migrationSql,
    /"att_clock_event_recorded_by_user_id_fkey" FOREIGN KEY \("recorded_by_user_id"\) REFERENCES "auth_user"\("id"\) ON DELETE SET NULL/,
  )
  assert.match(
    migrationSql,
    /"att_work_schedule_day_work_schedule_id_fkey" FOREIGN KEY \("work_schedule_id"\) REFERENCES "att_work_schedule"\("id"\) ON DELETE CASCADE/,
  )
  assert.match(
    migrationSql,
    /"att_work_schedule_branch_id_fkey" FOREIGN KEY \("branch_id"\) REFERENCES "core_branch"\("id"\) ON DELETE RESTRICT/,
  )
})

test('the migration carries the exclusion constraint on half-open ranges', () => {
  assert.match(migrationSql, /ADD CONSTRAINT "ex_att_schedule_assignment_no_overlap"/)
  assert.match(migrationSql, /EXCLUDE USING gist \(\s*"employee_id" WITH =,\s*daterange\("effective_from", "effective_to", '\[\)'\) WITH &&/)
})

test('the migration carries every CHECK constraint the fake database simulates', () => {
  for (const constraint of [
    'chk_att_shift_window',
    'chk_att_shift_minutes',
    'chk_att_schedule_day_of_week',
    'chk_att_schedule_day_shift',
    'chk_att_schedule_assignment_range',
    'chk_att_record_minutes',
    'chk_att_record_scheduled_window',
    'chk_att_record_punch_order',
    'chk_att_record_punch_count',
    'chk_att_correction_reason',
    'chk_att_correction_applied',
    'chk_att_correction_review',
    'chk_att_correction_request',
  ]) {
    assert.ok(migrationSql.includes(`ADD CONSTRAINT "${constraint}"`), `${constraint} must be added`)
  }
})

test('the migration makes clock events append-only at the database level', () => {
  assert.match(migrationSql, /CREATE FUNCTION "att_clock_event_reject_mutation"\(\) RETURNS trigger/)
  assert.match(migrationSql, /RAISE EXCEPTION 'att_clock_event is append-only: % is not permitted', TG_OP/)

  assert.match(
    migrationSql,
    /CREATE TRIGGER "trg_att_clock_event_immutable"\s*BEFORE UPDATE OR DELETE ON "att_clock_event"\s*FOR EACH ROW/,
  )
  assert.match(
    migrationSql,
    /CREATE TRIGGER "trg_att_clock_event_no_truncate"\s*BEFORE TRUNCATE ON "att_clock_event"\s*FOR EACH STATEMENT/,
  )
})

test('the partial absence index is created, and no extension is introduced', () => {
  assert.match(
    migrationSql,
    /CREATE INDEX "ix_att_record_absence"\s*ON "att_attendance_record" \("work_date"\)\s*WHERE "status" IN \('ABSENT', 'LATE'\)/,
  )

  // `btree_gist` is installed by the init migration; this one must not assume anything else.
  assert.equal(migrationSql.includes('CREATE EXTENSION'), false)
})

// --- 10. baseline preserved ---------------------------------------------------------------

test('A7 keeps the five system roles and provisions only its nine permissions', () => {
  assert.equal(SYSTEM_ROLES.length, 5)
  assert.deepEqual(
    SYSTEM_ROLES.map((role) => role.code).sort(),
    ['DEPARTMENT_MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'OPERATIONS_MANAGER', 'SYSTEM_ADMIN'],
  )

  // A7.1 itself touched no permission; A7.6 adds the approved nine, so the totals moved by nine and
  // twenty-six. Leave (LM) later adds seven and twenty-two; the foundation is still intact: no
  // employee role and no attendance.create.
  const attendanceCodes = IMPLEMENTED_PERMISSIONS.filter((permission) =>
    ['attendance', 'shift', 'work_schedule', 'schedule'].includes(permission.resource),
  ).map((permission) => permission.code)

  assert.equal(attendanceCodes.length, 9)
  assert.ok(!attendanceCodes.includes('attendance.create'))
  assert.equal(IMPLEMENTED_PERMISSIONS.length, 44)
  assert.equal(
    SYSTEM_ROLES.reduce((total, role) => total + role.permissions.length, 0),
    123,
  )
})
