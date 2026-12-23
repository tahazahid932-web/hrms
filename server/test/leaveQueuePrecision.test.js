import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import { APPROVER, LEAVE_EMPLOYEE, LEAVE_TYPE, leaveSeed } from './support/leaveFixtures.js'
import { createLeaveController } from '../src/controllers/leave.controller.js'
import { createLeaveService, decodeQueueCursor, encodeQueueCursor } from '../src/services/leave.service.js'
import { createLeaveLedgerService } from '../src/services/leaveLedger.service.js'
import { createLeaveAccrualService } from '../src/services/leaveAccrual.service.js'
import { createLeaveAttendanceService } from '../src/services/leaveAttendance.service.js'
import { createLeaveReportService } from '../src/services/leaveReport.service.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * Queue pagination at `timestamptz(6)` precision (LM-R5.2).
 *
 * These tests are not PostgreSQL integration tests: no server is reachable here. What they do prove is
 * that the page query and the cursor are exact **given** a store that keeps microseconds — the fake
 * database now holds `submittedAtExact` (what the server would print) beside `submittedAt` (the `Date`
 * the driver returns, truncated to milliseconds), so a cursor or predicate that goes through a `Date`
 * loses the digits here exactly as it would in production. Whether PostgreSQL's own comparison and
 * index behaviour are correct remains unverified until the migration runs on a server.
 */

const TODAY = '2026-12-21'
const HR_USER = { userId: APPROVER.hr }
const HR_ACTOR = { userId: APPROVER.hr, ipAddress: null, userAgent: null }

function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code
        return this
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload })
      },
    }

    handler(req, res, (error) => {
      if (error === undefined || error === null) {
        resolve({ status: this.statusCode, body: null })
        return
      }

      reject(error)
    })
  })
}

function request({ userId = APPROVER.hr, selfEmployeeId = null, query = {} } = {}) {
  return {
    auth: { user: { id: userId } },
    selfEmployee: selfEmployeeId === null ? undefined : { id: selfEmployeeId },
    params: {},
    query,
    body: {},
    ip: null,
    get: () => null,
  }
}

function harness({ seed = {} } = {}) {
  const db = createFakeDb({ seed: leaveSeed(seed) })
  const ledger = createLeaveLedgerService({ getDb: () => db })
  const auditService = createAuditService({ getDb: () => db })
  const approvals = createApprovalEngine({ getDb: () => db, auditService })
  const attendance = createLeaveAttendanceService({ getDb: () => db, auditService })
  const accrual = createLeaveAccrualService({ getDb: () => db, ledger, auditService, today: () => TODAY })
  const reports = createLeaveReportService({ getDb: () => db, ledger, todayIso: () => TODAY })
  const service = createLeaveService({
    getDb: () => db,
    ledger,
    accrual,
    approvals,
    attendance,
    auditService,
    now: () => new Date(`${TODAY}T09:00:00.000Z`),
    today: () => TODAY,
    fallbackWeeklyOffDays: [],
    retrospectiveWindowDays: 7,
  })
  const controller = createLeaveController({ service, accrual, attendance, reports })

  return { db, service, controller, accrual }
}

/** Single working days in the week before the harness "today", so requests never overlap. */
const QUEUE_DATES = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']

async function submitOn(workspace, employeeId, isoDate) {
  const { service, accrual } = workspace

  await accrual.recordOpeningBalance({
    user: HR_USER,
    actor: HR_ACTOR,
    employeeId,
    leaveTypeId: LEAVE_TYPE.annual,
    periodYear: 2026,
    days: 20,
    note: 'opening balance for the precision test',
  })

  const created = await service.create({
    employeeId,
    actor: { userId: null, ipAddress: null, userAgent: null },
    input: { leaveTypeId: LEAVE_TYPE.annual, startDate: isoDate, endDate: isoDate, reason: 'precision test', portions: {} },
  })

  await service.submit({
    employeeId,
    actor: { userId: null, ipAddress: null, userAgent: null },
    applicationId: created.application.id,
  })

  return created.application.id
}

/**
 * Give a submitted request a timestamp with microseconds. Written through the fake's `update`, which
 * keeps the exact text and hands the service a `Date` truncated to milliseconds — the split the real
 * driver produces.
 */
async function stamp(db, applicationId, exact) {
  await db.leaveApplication.update({ where: { id: applicationId }, data: { submittedAt: exact } })
}

async function walk(controller, { limit }) {
  const pages = []
  let cursor = null

  for (let guard = 0; guard < 20; guard += 1) {
    const response = await invoke(
      controller.queue,
      request({ query: cursor === null ? { limit: String(limit) } : { limit: String(limit), cursor } }),
    )

    pages.push(response.body)
    cursor = response.body.nextCursor

    if (cursor === null) break
  }

  return pages
}

test('the fixture keeps microseconds the driver cannot: three requests in one millisecond', async () => {
  const workspace = harness()
  const { db, controller } = workspace

  const ids = []

  for (const [index, isoDate] of QUEUE_DATES.slice(0, 3).entries()) {
    const id = await submitOn(workspace, LEAVE_EMPLOYEE.standard, isoDate)
    await stamp(db, id, `2026-12-21 09:00:00.10000${index + 1}+00`)
    ids.push(id)
  }

  const rows = db.$store.leaveApplication.filter((row) => ids.includes(row.id))

  // This is the defect in one assertion: one millisecond, three instants.
  assert.equal(new Set(rows.map((row) => row.submittedAt.getTime())).size, 1, 'a Date cannot separate them')
  assert.equal(new Set(rows.map((row) => row.submittedAtExact)).size, 3, 'the server can')

  // A cursor built from the hydrated row is refused loudly rather than silently truncated: a page
  // that said `hasMore` and handed back no cursor would strand the rows after it.
  assert.throws(
    () => encodeQueueCursor({ id: rows[0].id, submittedAt: rows[0].submittedAt }),
    /six-digit UTC timestamp/,
  )

  const page = await invoke(controller.queue, request({ query: { limit: '10' } }))
  assert.deepEqual(page.body.applications.map((row) => row.id), ids, 'ordered by the exact timestamp')
})

test('limit=1 walks three requests that share a millisecond without repeating or skipping one', async () => {
  const workspace = harness()
  const { db, controller } = workspace
  const employeeId = LEAVE_EMPLOYEE.standard

  const ids = []

  for (const [index, isoDate] of QUEUE_DATES.slice(0, 3).entries()) {
    const id = await submitOn(workspace, employeeId, isoDate)
    await stamp(db, id, `2026-12-21 09:00:00.10000${index + 1}+00`)
    ids.push(id)
  }

  const pages = await walk(controller, { limit: 1 })

  assert.equal(pages.length, 3, 'a cursor that truncates the timestamp would never advance past the first')
  assert.deepEqual(pages.map((page) => page.applications.length), [1, 1, 1])
  assert.deepEqual(pages.map((page) => page.hasMore), [true, true, false])
  assert.equal(pages[2].nextCursor, null)

  const seen = pages.flatMap((page) => page.applications.map((row) => row.id))

  assert.deepEqual(seen, ids, 'every request exactly once, in submission order')
  assert.equal(new Set(seen).size, seen.length, 'no request is repeated')
  assert.equal(pages[0].pendingTotal, 3, 'the queue total is queue-scoped, not page-scoped')
  assert.deepEqual(pages.map((page) => page.total), [1, 1, 1], 'the page total counts this page')
})

test('requests with an identical timestamp are ordered by the id tiebreaker', async () => {
  const workspace = harness()
  const { db, controller } = workspace
  const employeeId = LEAVE_EMPLOYEE.standard

  const created = []

  for (const isoDate of QUEUE_DATES.slice(0, 3)) {
    const id = await submitOn(workspace, employeeId, isoDate)
    await stamp(db, id, '2026-12-21 09:00:00.500000+00')
    created.push(id)
  }

  // The tiebreaker is only observable when insertion order disagrees with uuid order, so the rows are
  // rekeyed to a known sequence and inserted in reverse. The approval request names its subject, so it
  // is rekeyed with them.
  const ascending = [
    '0194f3a2-0000-7000-8000-000000000001',
    '0194f3a2-0000-7000-8000-000000000002',
    '0194f3a2-0000-7000-8000-000000000003',
  ]

  for (const [index, id] of created.entries()) {
    const rekeyed = ascending[ascending.length - 1 - index]
    // Rewritten in place: an `update` would make the row look like a second row to the exclusion
    // constraint while the store still holds the old one.
    db.$store.leaveApplication.find((row) => row.id === id).id = rekeyed
    db.$store.approvalRequest.find((row) => row.subjectId === id).subjectId = rekeyed
  }

  const pages = await walk(controller, { limit: 1 })
  const seen = pages.flatMap((page) => page.applications.map((row) => row.id))

  assert.deepEqual(seen, ascending, 'equal timestamps fall through to the uuid, which is a total order')
  assert.equal(pages.length, 3)
})

test('a cursor round-trips all six fractional digits', () => {
  const id = '0194f3a2-7c1e-7a4b-9f2d-1b3c5d7e9f01'
  const token = encodeQueueCursor({ id, submittedAtExact: '2026-12-21T09:00:00.100001Z' })

  assert.deepEqual(decodeQueueCursor(token), { at: '2026-12-21T09:00:00.100001Z', id })

  const payload = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
  assert.equal(payload.at, '2026-12-21T09:00:00.100001Z')
  assert.equal(payload.id, id)
  assert.match(payload.at, /\.\d{6}Z$/, 'six digits, not three')
})

test('malformed cursors are refused instead of silently restarting or skipping', async () => {
  const { controller } = harness()
  const id = '0194f3a2-7c1e-7a4b-9f2d-1b3c5d7e9f01'
  const token = (payload) => Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')

  const rejected = {
    'not base64 json': 'not-a-cursor',
    'empty object': token({}),
    'millisecond timestamp': token({ at: '2026-12-21T09:00:00.100Z', id }),
    'no timezone': token({ at: '2026-12-21T09:00:00.100001', id }),
    'offset instead of utc': token({ at: '2026-12-21T09:00:00.100001+02:00', id }),
    'impossible date': token({ at: '2026-02-31T09:00:00.100001Z', id }),
    'impossible time': token({ at: '2026-12-21T25:00:00.100001Z', id }),
    'id is not a uuid': token({ at: '2026-12-21T09:00:00.100001Z', id: '../../etc/passwd' }),
    'id is a number': token({ at: '2026-12-21T09:00:00.100001Z', id: 7 }),
  }

  for (const [name, cursor] of Object.entries(rejected)) {
    assert.throws(
      () => decodeQueueCursor(cursor),
      (error) => {
        assert.equal(error.name, 'ValidationError', name)
        assert.equal(error.details[0].field, 'cursor', name)
        return true
      },
      name,
    )

    await assert.rejects(
      () => invoke(controller.queue, request({ query: { cursor } })),
      (error) => error.statusCode === 400 || error.status === 400,
      `${name} reaches the client as a 400`,
    )
  }
})

test('the extra row that proves hasMore is neither returned nor counted', async () => {
  const workspace = harness()
  const { db, controller } = workspace
  const employeeId = LEAVE_EMPLOYEE.standard

  for (const [index, isoDate] of QUEUE_DATES.slice(0, 2).entries()) {
    const id = await submitOn(workspace, employeeId, isoDate)
    await stamp(db, id, `2026-12-21 09:00:00.20000${index + 1}+00`)
  }

  const response = await invoke(controller.queue, request({ query: { limit: '1' } }))

  assert.equal(response.body.applications.length, 1, 'the look-ahead row is not returned')
  assert.equal(response.body.candidates, 1, 'nor counted as a candidate')
  assert.equal(response.body.total, 1, 'nor counted in the page total')
  assert.equal(response.body.pendingTotal, 2, 'but the queue total still sees it')
  assert.equal(response.body.hasMore, true)
  assert.equal(response.body.truncated, true)
})

test('a cursor still advances after the row it names leaves the queue', async () => {
  const workspace = harness()
  const { db, controller } = workspace
  const employeeId = LEAVE_EMPLOYEE.standard

  const ids = []

  for (const [index, isoDate] of QUEUE_DATES.slice(0, 2).entries()) {
    const id = await submitOn(workspace, employeeId, isoDate)
    await stamp(db, id, `2026-12-21 09:00:00.30000${index + 1}+00`)
    ids.push(id)
  }

  const first = await invoke(controller.queue, request({ query: { limit: '1' } }))
  assert.equal(first.body.applications[0].id, ids[0])

  // The boundary row leaves the queue; the keyset compares values, so the cursor still points after it.
  await db.leaveApplication.delete({ where: { id: ids[0] } })

  const second = await invoke(controller.queue, request({ query: { limit: '1', cursor: first.body.nextCursor } }))

  assert.deepEqual(second.body.applications.map((row) => row.id), [ids[1]])
  assert.equal(second.body.hasMore, false)
})

test('the queue response keeps the shape its clients already read', async () => {
  const workspace = harness()
  const { db, controller } = workspace
  const id = await submitOn(workspace, LEAVE_EMPLOYEE.standard, QUEUE_DATES[0])
  await stamp(db, id, '2026-12-21 09:00:00.400001+00')

  const response = await invoke(controller.queue, request({ query: { limit: '1' } }))

  assert.deepEqual(Object.keys(response.body).sort(), [
    'anomalies',
    'applications',
    'candidates',
    'hasMore',
    'limit',
    'nextCursor',
    'pendingTotal',
    'success',
    'total',
    'truncated',
  ])
  assert.deepEqual(Object.keys(response.body.anomalies), ['missingSubmittedAt'])
})
