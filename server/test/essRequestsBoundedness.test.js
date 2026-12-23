import assert from 'node:assert/strict'
import test from 'node:test'
import { CANCELLABLE_STATUSES } from '../src/services/attendanceCorrection.service.js'
import { createEssRequestsService } from '../src/services/essRequests.service.js'
import { MAX_PAGE_SIZE } from '../src/validation/common.js'
import { EMPLOYEE, USER, attendanceApp, createAttendanceHarness } from './support/attendanceHarness.js'
import { uuidFor } from './support/authorizationFixtures.js'
import { leaveTypeRow } from './support/leaveFixtures.js'
import { TEST_SESSION_COOKIE, withServer } from './support/http.js'

/**
 * ESS-04/05.1: what the unified request list is allowed to read.
 *
 * The list used to resolve the employee's corrections by first reading every attendance record
 * they had ever had and passing the resulting ids into an `IN` list. That is fine for a test with
 * three rows and wrong for an employee with three years of attendance, so the correction half now
 * filters through its record in the database.
 *
 * These tests assert the shape of what a call reads, not the text of the query it issues: the fake
 * database journals every read with the number of rows it returned and the `where` it was given, so
 * a bound can be stated as a fact. The first test fails if the scan comes back — the old code read
 * one attendance record per row of history, and this one reads one per correction on the page.
 *
 * Still not a PostgreSQL integration test: no index, no plan, no lock.
 */

const API = '/api/v1'
const OTHER = EMPLOYEE.b1
const LEAVE_TYPE = uuidFor('leave-type:ess-04-1')
const SAME_INSTANT = new Date('2026-12-15T09:00:00.000Z')

const dateColumn = (isoDate) => new Date(`${isoDate}T00:00:00.000Z`)

/** `count` consecutive business-neutral dates from `start`, so 300 records is cheap to build. */
function datesFrom(startIso, count) {
  const start = dateColumn(startIso).getTime()
  return Array.from({ length: count }, (_, index) =>
    new Date(start + index * 86_400_000).toISOString().slice(0, 10),
  )
}

function recordRow({ id, employeeId, workDate }) {
  return {
    id,
    employeeId,
    workDate: dateColumn(workDate),
    shiftId: null,
    scheduledStart: null,
    scheduledEnd: null,
    firstClockInAt: new Date(`${workDate}T08:55:00.000Z`),
    lastClockOutAt: new Date(`${workDate}T17:05:00.000Z`),
    workedMinutes: 490,
    breakMinutes: 60,
    lateMinutes: 0,
    earlyDepartureMinutes: 0,
    status: 'PRESENT',
    source: 'SYSTEM',
    isCorrected: false,
    remarks: null,
  }
}

function correctionRow({ id, attendanceRecordId, createdAt, status = 'PENDING' }) {
  return {
    id,
    attendanceRecordId,
    requestedByUserId: USER.subject,
    requestedClockIn: new Date('2026-12-16T09:30:00.000Z'),
    requestedClockOut: null,
    requestedStatus: null,
    reason: 'The punch was missed',
    status,
    reviewedByUserId: null,
    reviewedAt: null,
    reviewComment: null,
    appliedAt: null,
    createdAt,
    ...(status === 'REJECTED'
      ? {
          reviewedByUserId: USER.other,
          reviewedAt: new Date('2026-12-18T10:00:00.000Z'),
          reviewComment: 'The recorded time is correct',
        }
      : {}),
  }
}

function applicationRow({ id, number, startDate, endDate, createdAt, status = 'DRAFT' }) {
  return {
    id,
    applicationNumber: number,
    employeeId: EMPLOYEE.a1,
    leaveTypeId: LEAVE_TYPE,
    leavePolicyId: null,
    startDate: dateColumn(startDate),
    endDate: dateColumn(endDate),
    totalDays: 1,
    entitlementUnit: 'DAYS',
    isRetrospective: false,
    reason: 'Family visit',
    contactDuringLeave: null,
    handoverToEmployeeId: null,
    status,
    approvalRequestId: null,
    documentAttachmentId: null,
    submittedAt: createdAt,
    decidedAt: null,
    decidedByUserId: null,
    decisionComment: null,
    withdrawnAt: null,
    cancelledAt: null,
    cancellationReason: null,
    createdAt,
    ...(status === 'REJECTED'
      ? { decidedAt: new Date('2026-12-16T10:00:00.000Z'), decidedByUserId: USER.other }
      : {}),
  }
}

/**
 * An employee with a long attendance history and a handful of corrections.
 *
 * `records` dates are seeded for employee A and again for employee B, so a query that forgets the
 * employee filter has somebody else's rows to pick up.
 */
function historySeed({ records = 300, correctionsOn = [0, 1] } = {}) {
  const dates = datesFrom('2026-01-01', records)
  const otherDates = datesFrom('2026-01-01', records)

  const ownRecords = dates.map((workDate, index) =>
    recordRow({
      id: uuidFor(`attendance-record:ess-04-1:a:${index}`),
      employeeId: EMPLOYEE.a1,
      workDate,
    }),
  )
  const otherRecords = otherDates.map((workDate, index) =>
    recordRow({
      id: uuidFor(`attendance-record:ess-04-1:b:${index}`),
      employeeId: OTHER,
      workDate,
    }),
  )

  const corrections = correctionsOn.map((index, position) =>
    correctionRow({
      id: uuidFor(`correction:ess-04-1:${position}`),
      attendanceRecordId: ownRecords[index].id,
      createdAt: new Date(`2026-12-1${position}T10:00:00.000Z`),
    }),
  )

  return {
    leaveType: [leaveTypeRow({ id: LEAVE_TYPE, code: 'ANNUAL', name: 'Annual leave' })],
    attendanceRecord: [...ownRecords, ...otherRecords],
    attendanceCorrection: [
      ...corrections,
      correctionRow({
        id: uuidFor('correction:ess-04-1:other'),
        attendanceRecordId: otherRecords[5].id,
        createdAt: new Date('2026-12-19T10:00:00.000Z'),
      }),
    ],
  }
}

function createHarness({ extra = {} } = {}) {
  const harness = createAttendanceHarness({ extra })

  return {
    ...harness,
    requests: createEssRequestsService({ db: harness.db, corrections: harness.attendanceCorrection }),
  }
}

/** Forget the reads of the setup, so an assertion sees only the call it is about. */
function resetJournal(harness) {
  harness.db.queries.length = 0
  return harness.db.queries
}

const readsOf = (journal, model) => journal.filter((entry) => entry.model === model)
const readRows = (journal) => journal.reduce((total, entry) => total + entry.read, 0)

async function getJson(baseUrl, path) {
  const response = await fetch(`${baseUrl}${API}${path}`, { headers: { cookie: TEST_SESSION_COOKIE } })
  return { status: response.status, body: await response.json() }
}

const keyOf = (request) => `${request.type}:${request.requestId}`

// ------------------------------------------------------------------ the scan this replaces

test('a page reads one attendance record per correction, not the whole history', async () => {
  const harness = createHarness({ extra: historySeed({ records: 300, correctionsOn: [0, 1] }) })
  const employee = await harness.selfEmployee()
  const journal = resetJournal(harness)

  const result = await harness.requests.list({ employee, query: {} })
  const corrections = result.requests.filter((request) => request.type === 'correction')

  assert.equal(corrections.length, 2)
  assert.equal(result.pagination.total, 2)

  const recordReads = readsOf(journal, 'attendanceRecord')

  // One statement for the page's records; a query per correction would be N+1.
  assert.equal(recordReads.length, 1)
  // Two corrections on two days: two rows read, out of six hundred seeded records.
  assert.equal(readRows(recordReads), 2)
  assert.deepEqual(recordReads[0].where.id.in.length, 2)
})

test('regression: nothing reads attendance records by employee', async () => {
  const harness = createHarness({ extra: historySeed({ records: 300, correctionsOn: [0, 1] }) })
  const employee = await harness.selfEmployee()
  const journal = resetJournal(harness)

  await harness.requests.list({ employee, query: {} })

  const unpaged = readsOf(journal, 'attendanceRecord').filter(
    (entry) => entry.where === null || entry.where.id === undefined,
  )

  // The old strategy issued `attendanceRecord.findMany({ where: { employeeId } })` and passed the
  // ids it got back into an `IN` list. Any such read is failing here, and the count makes the size
  // of the regression visible rather than leaving it to a reviewer to notice.
  assert.equal(
    unpaged.length,
    0,
    `an attendance read is not addressed by id: ${JSON.stringify(unpaged)}`,
  )

  for (const entry of readsOf(journal, 'attendanceRecord')) {
    assert.ok(entry.where.id.in.length <= MAX_PAGE_SIZE, 'a record read is bounded by the page size')
    assert.ok(entry.read <= MAX_PAGE_SIZE, 'a record read returns at most one page')
  }
})

test('the whole call reads a bounded number of rows, whatever the history holds', async () => {
  const small = createHarness({ extra: historySeed({ records: 10, correctionsOn: [0] }) })
  const large = createHarness({ extra: historySeed({ records: 600, correctionsOn: [0] }) })

  const smallJournal = resetJournal(small)
  const largeJournal = resetJournal(large)

  await small.requests.list({ employee: await small.selfEmployee(), query: {} })
  await large.requests.list({ employee: await large.selfEmployee(), query: {} })

  // The same request against ten records and against six hundred: the work does not grow with the
  // history, which is the property the scan could not offer.
  assert.equal(readRows(largeJournal), readRows(smallJournal))
  assert.equal(readsOf(largeJournal, 'attendanceRecord').length, 1)
})

test('a leave-only read never touches the attendance side at all', async () => {
  const harness = createHarness({ extra: historySeed({ records: 300, correctionsOn: [0, 1] }) })
  const employee = await harness.selfEmployee()
  const journal = resetJournal(harness)

  const result = await harness.requests.list({ employee, query: { type: 'leave' } })

  assert.deepEqual(result.requests, [])
  assert.equal(readsOf(journal, 'attendanceRecord').length, 0)
  assert.equal(readsOf(journal, 'attendanceCorrection').length, 0)
})

// ------------------------------------------------------------------ database-side filtering

test('ownership and the work-date range are filters on the correction query', async () => {
  const harness = createHarness({ extra: historySeed({ records: 60, correctionsOn: [0, 10] }) })
  const employee = await harness.selfEmployee()
  const journal = resetJournal(harness)

  await harness.requests.list({ employee, query: { from: '2026-01-05', to: '2026-01-20' } })

  const queries = readsOf(journal, 'attendanceCorrection')
  const page = queries.find((entry) => entry.operation === 'findMany')
  const count = queries.find((entry) => entry.operation === 'count')

  assert.ok(page !== undefined && count !== undefined)

  for (const entry of [page, count]) {
    // The employee is named on the relation, so the row set is decided by the database.
    assert.equal(entry.where.attendanceRecord.employeeId, employee.id)
    assert.equal(entry.where.attendanceRecord.workDate.gte.toISOString(), '2026-01-05T00:00:00.000Z')
    assert.equal(entry.where.attendanceRecord.workDate.lte.toISOString(), '2026-01-20T00:00:00.000Z')
    // No list of record ids is built in JavaScript, and nothing is filtered after the fact.
    assert.equal(entry.where.attendanceRecordId, undefined)
  }

  assert.equal(page.take, 20, 'the page query is limited, not read whole and sliced')
})

test('a status filter is part of the same correction query', async () => {
  const harness = createHarness({ extra: historySeed({ records: 30, correctionsOn: [0, 5] }) })
  const employee = await harness.selfEmployee()
  const journal = resetJournal(harness)

  await harness.requests.list({ employee, query: { status: 'PENDING' } })

  const page = readsOf(journal, 'attendanceCorrection').find((entry) => entry.operation === 'findMany')

  assert.equal(page.where.status, 'PENDING')
  assert.equal(page.where.attendanceRecord.employeeId, employee.id)
})

test('one employee never reaches another employee’s corrections', async () => {
  const harness = createHarness({ extra: historySeed({ records: 20, correctionsOn: [0] }) })

  const result = await harness.requests.list({ employee: await harness.selfEmployee(), query: {} })

  assert.equal(result.pagination.total, 1)
  assert.equal(result.requests[0].type, 'correction')
  assert.equal(result.requests[0].requestId, uuidFor('correction:ess-04-1:0'))
})

test('an employee identifier in the query string changes nothing', async () => {
  const harness = createHarness({ extra: historySeed({ records: 20, correctionsOn: [0] }) })

  // The query string is not a place to name an employee: unknown parameters are ignored, so this
  // reads the caller's own requests and never the ones it asked for.
  await withServer(attendanceApp(harness, {
    userId: USER.subject,
    services: {
      essRequests: createEssRequestsService({ db: harness.db, corrections: harness.attendanceCorrection }),
    },
  }), async (baseUrl) => {
    const { status, body } = await getJson(baseUrl, `/ess/requests?employeeId=${OTHER}`)

    assert.equal(status, 200)
    assert.equal(body.data.pagination.total, 1)
    assert.deepEqual(body.data.requests.map(keyOf), [`correction:${uuidFor('correction:ess-04-1:0')}`])
  })
})

test('a status from the other module still matches nothing rather than failing', async () => {
  const harness = createHarness({ extra: historySeed({ records: 20, correctionsOn: [0] }) })

  const result = await harness.requests.list({
    employee: await harness.selfEmployee(),
    query: { type: 'correction', status: 'PENDING_APPROVAL' },
  })

  assert.deepEqual(result.requests, [])
  assert.equal(result.pagination.total, 0)
})

// ------------------------------------------------------------------ pagination and ordering

/** Twelve requests written in the same millisecond, six of each kind. */
function sameInstantSeed(count = 12) {
  const records = datesFrom('2026-03-01', count).map((workDate, index) =>
    recordRow({
      id: uuidFor(`attendance-record:ess-04-1:tie:${index}`),
      employeeId: EMPLOYEE.a1,
      workDate,
    }),
  )

  const corrections = records
    .filter((_, index) => index % 2 === 0)
    .map((record, position) =>
      correctionRow({
        id: uuidFor(`correction:ess-04-1:tie:${position}`),
        attendanceRecordId: record.id,
        createdAt: SAME_INSTANT,
      }),
    )

  const applications = datesFrom('2026-05-01', count)
    .filter((_, index) => index % 2 === 0)
    .map((startDate, position) =>
      applicationRow({
        id: uuidFor(`leave-application:ess-04-1:tie:${position}`),
        number: `LV-2026-90000${position}`,
        startDate,
        endDate: startDate,
        createdAt: SAME_INSTANT,
      }),
    )

  return {
    leaveType: [leaveTypeRow({ id: LEAVE_TYPE, code: 'ANNUAL', name: 'Annual leave' })],
    attendanceRecord: records,
    attendanceCorrection: corrections,
    leaveApplication: applications,
  }
}

test('equal timestamps are ordered deterministically, and pages neither repeat nor skip', async () => {
  const harness = createHarness({ extra: sameInstantSeed(12) })

  await withServer(attendanceApp(harness, {
    userId: USER.subject,
    services: {
      essRequests: createEssRequestsService({ db: harness.db, corrections: harness.attendanceCorrection }),
    },
  }), async (baseUrl) => {
    const whole = await getJson(baseUrl, '/ess/requests?pageSize=100')
    const expected = whole.body.data.requests.map(keyOf)

    assert.equal(expected.length, 12)

    const walked = []
    for (let page = 1; page <= 4; page += 1) {
      const { body } = await getJson(baseUrl, `/ess/requests?pageSize=3&page=${page}`)
      walked.push(...body.data.requests.map(keyOf))
    }

    assert.deepEqual(walked, expected, 'the walk reproduces the full list')
    assert.equal(new Set(walked).size, 12, 'no request appears twice')

    // Reading the same page again gives the same rows: the tie is broken by something stored.
    const again = await getJson(baseUrl, '/ess/requests?pageSize=3&page=2')
    assert.deepEqual(again.body.data.requests.map(keyOf), expected.slice(3, 6))
  })
})

test('the merge keeps both sources and their own status vocabularies', async () => {
  const harness = createHarness({ extra: sameInstantSeed(12) })
  const employee = await harness.selfEmployee()

  const result = await harness.requests.list({ employee, query: {} })

  assert.deepEqual(
    [...new Set(result.requests.map((request) => request.type))].sort(),
    ['correction', 'leave'],
  )
  assert.deepEqual(
    result.requests.filter((request) => request.type === 'correction').map((request) => request.status),
    Array(6).fill('PENDING'),
  )
  assert.deepEqual(
    result.requests.filter((request) => request.type === 'leave').map((request) => request.status),
    Array(6).fill('DRAFT'),
  )
})

test('a page past the end is empty, and says where it is', async () => {
  const harness = createHarness({ extra: sameInstantSeed(12) })

  const result = await harness.requests.list({
    employee: await harness.selfEmployee(),
    query: { page: '5', pageSize: '3' },
  })

  assert.deepEqual(result.requests, [])
  assert.equal(result.pagination.total, 12)
  assert.equal(result.pagination.page, 5)
  assert.equal(result.pagination.hasPreviousPage, true)
  assert.equal(result.pagination.hasNextPage, false)
})

// ------------------------------------------------------------------ date filtering

test('the range still matches leave by overlap and a correction by its work date', async () => {
  const records = [
    recordRow({
      id: uuidFor('attendance-record:ess-04-1:range:1'),
      employeeId: EMPLOYEE.a1,
      workDate: '2026-12-16',
    }),
    recordRow({
      id: uuidFor('attendance-record:ess-04-1:range:2'),
      employeeId: EMPLOYEE.a1,
      workDate: '2026-12-29',
    }),
  ]

  const harness = createHarness({
    extra: {
      leaveType: [leaveTypeRow({ id: LEAVE_TYPE, code: 'ANNUAL', name: 'Annual leave' })],
      attendanceRecord: records,
      attendanceCorrection: [
        correctionRow({
          id: uuidFor('correction:ess-04-1:range:1'),
          attendanceRecordId: records[0].id,
          createdAt: new Date('2026-12-17T10:00:00.000Z'),
        }),
        correctionRow({
          id: uuidFor('correction:ess-04-1:range:2'),
          attendanceRecordId: records[1].id,
          createdAt: new Date('2026-12-30T10:00:00.000Z'),
        }),
      ],
      leaveApplication: [
        // Starts before the range and ends inside it: still a request in the range.
        applicationRow({
          id: uuidFor('leave-application:ess-04-1:range:1'),
          number: 'LV-2026-91001',
          startDate: '2026-12-24',
          endDate: '2026-12-31',
          createdAt: new Date('2026-12-20T10:00:00.000Z'),
        }),
        // Entirely outside it.
        applicationRow({
          id: uuidFor('leave-application:ess-04-1:range:2'),
          number: 'LV-2026-91002',
          startDate: '2027-02-01',
          endDate: '2027-02-02',
          createdAt: new Date('2026-12-21T10:00:00.000Z'),
        }),
      ],
    },
  })

  const employee = await harness.selfEmployee()
  const result = await harness.requests.list({
    employee,
    query: { from: '2026-12-28', to: '2026-12-30' },
  })

  assert.deepEqual(result.requests.map(keyOf), [
    `correction:${uuidFor('correction:ess-04-1:range:2')}`,
    `leave:${uuidFor('leave-application:ess-04-1:range:1')}`,
  ])
  assert.equal(result.pagination.total, 2)

  // The correction on the 16th is outside the range, even though its row was created before it.
  const outside = await harness.requests.list({
    employee,
    query: { type: 'correction', from: '2026-12-20', to: '2026-12-31' },
  })
  assert.deepEqual(outside.requests.map(keyOf), [`correction:${uuidFor('correction:ess-04-1:range:2')}`])
})

// ------------------------------------------------------------------ unchanged behaviours

test('the list item keeps exactly the fields it had, for both kinds', async () => {
  const harness = createHarness({ extra: historySeed({ records: 20, correctionsOn: [0] }) })
  const employee = await harness.selfEmployee()

  const result = await harness.requests.list({ employee, query: {} })

  const [correction] = result.requests.filter((request) => request.type === 'correction')

  assert.deepEqual(Object.keys(correction).sort(), [
    'approval',
    'canWithdraw',
    'decidedAt',
    'reason',
    'reference',
    'requestId',
    'requestedClockIn',
    'requestedClockOut',
    'requestedStatus',
    'status',
    'submittedAt',
    'type',
    'workDate',
  ])
  assert.equal(correction.workDate, '2026-01-01', 'the work date is read from the record')
})

test('canWithdraw still quotes the rule the cancel path enforces', async () => {
  const harness = createHarness({ extra: historySeed({ records: 20, correctionsOn: [0, 1] }) })
  const employee = await harness.selfEmployee()

  // One pending request, and one that was decided and therefore cannot be cancelled.
  harness.db.$store.attendanceCorrection[1].status = 'REJECTED'
  harness.db.$store.attendanceCorrection[1].reviewedByUserId = USER.other
  harness.db.$store.attendanceCorrection[1].reviewedAt = new Date('2026-12-18T10:00:00.000Z')

  const result = await harness.requests.list({ employee, query: {} })
  const corrections = result.requests.filter((request) => request.type === 'correction')

  for (const request of corrections) {
    assert.equal(request.canWithdraw, CANCELLABLE_STATUSES.includes(request.status))
  }

  // Newest first: the rejected request was written a day after the pending one.
  assert.deepEqual(
    corrections.map((request) => request.canWithdraw),
    [false, true],
  )
})

test('the detail read is unchanged: ownership, work date and the module’s own status', async () => {
  const harness = createHarness({ extra: historySeed({ records: 20, correctionsOn: [0, 1] }) })
  const employee = await harness.selfEmployee()

  const detail = await harness.requests.get({
    employee,
    type: 'correction',
    id: uuidFor('correction:ess-04-1:1'),
  })

  assert.equal(detail.type, 'correction')
  assert.equal(detail.workDate, '2026-01-02')
  assert.equal(detail.status, 'PENDING')
  assert.equal(detail.canWithdraw, true)
  assert.equal(detail.reviewComment, null)

  const refusal = await harness.requests
    .get({ employee, type: 'correction', id: uuidFor('correction:ess-04-1:other') })
    .then(() => null)
    .catch((error) => error)

  assert.equal(refusal?.code, 'NOT_FOUND', 'another employee’s request is reported as missing')
})
