import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  IMPLEMENTED_PERMISSION_CODES,
  PLANNED_PERMISSIONS,
} from '../src/provisioning/permissionCatalogue.js'
import { SYSTEM_ROLES } from '../src/provisioning/roleCatalogue.js'

/**
 * Documentation drift guard (A7.7).
 *
 * The attendance document is the approved specification *and* the current description of what was
 * built, so it has to agree with the code: the nine permission codes, the role matrix and its
 * counts, the routes that exist, and the test files it cites. Each assertion fails with the exact
 * string that drifted, so the fix is mechanical.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const repositoryRoot = path.resolve(here, '../..')

const read = (relative) => readFile(path.join(repositoryRoot, relative), 'utf8')

const DOC = 'docs/backend/ATTENDANCE_MANAGEMENT.md'

const ATTENDANCE_CODES = IMPLEMENTED_PERMISSION_CODES.filter((code) =>
  ['attendance', 'shift', 'work_schedule', 'schedule'].some((resource) => code.startsWith(`${resource}.`)),
)

test('the document names every implemented attendance permission', async () => {
  const doc = await read(DOC)

  assert.deepEqual(
    ATTENDANCE_CODES.sort(),
    [
      'attendance.approve',
      'attendance.read',
      'attendance.update',
      'schedule.assign',
      'shift.create',
      'shift.read',
      'shift.update',
      'work_schedule.create',
      'work_schedule.update',
    ],
  )

  for (const code of ATTENDANCE_CODES) {
    assert.ok(doc.includes(`\`${code}\``), `${DOC} does not mention ${code}`)
  }

  assert.ok(doc.includes('`attendance.create` is deliberately absent'), 'BD-19 must stay recorded')
})

test('no two-dot attendance placeholder survives in code or documentation', async () => {
  const doc = await read(DOC)
  const planned = PLANNED_PERMISSIONS.map((permission) => permission.code)

  assert.ok(!planned.includes('attendance.record.read'))
  assert.ok(!planned.includes('attendance.record.approve'))
  assert.ok(!doc.includes('`attendance.record.read` is implemented'))
})

test('the documented role counts match the catalogue', async () => {
  const doc = await read(DOC)
  const counts = Object.fromEntries(SYSTEM_ROLES.map((role) => [role.code, role.permissions.length]))

  assert.deepEqual(counts, {
    SYSTEM_ADMIN: 44,
    HR_ADMIN: 37,
    HR_MANAGER: 17,
    OPERATIONS_MANAGER: 12,
    DEPARTMENT_MANAGER: 13,
  })

  assert.ok(doc.includes('**44 permissions**'), 'the total permission count drifted')
  assert.ok(doc.includes('**123 role-permission mappings**'), 'the mapping count drifted')

  const matrix = doc.slice(doc.indexOf('| `SYSTEM_ADMIN` |'), doc.indexOf('Totals after A7'))
  for (const role of SYSTEM_ROLES) {
    assert.ok(matrix.includes(`\`${role.code}\``), `the matrix omits ${role.code}`)
  }
})

test('the system roles stay at five and never include an employee role', async () => {
  const doc = await read(DOC)

  assert.equal(SYSTEM_ROLES.length, 5)
  assert.ok(!SYSTEM_ROLES.some((role) => role.code === 'EMPLOYEE'))
  assert.ok(doc.includes('Exactly five system roles'))
  assert.ok(doc.includes('No `EMPLOYEE` role'))
})

test('every attendance route the document lists is registered', async () => {
  const doc = await read(DOC)
  const routeFiles = [
    'server/src/routes/attendance.routes.js',
    'server/src/routes/shift.routes.js',
    'server/src/routes/workSchedule.routes.js',
    'server/src/routes/scheduleAssignment.routes.js',
    'server/src/routes/holiday.routes.js',
  ]

  const routes = (await Promise.all(routeFiles.map((file) => read(file)))).join('\n')

  const documentedPaths = [
    '/api/v1/attendance/me',
    '/api/v1/attendance/me/check-in',
    '/api/v1/attendance/me/check-out',
    '/api/v1/attendance/me/corrections',
    '/api/v1/attendance/summary',
    '/api/v1/attendance/finalization',
    '/api/v1/shifts',
    '/api/v1/work-schedules',
    '/api/v1/schedule-assignments',
    '/api/v1/holidays',
  ]

  for (const documented of documentedPaths) {
    assert.ok(doc.includes(documented), `${DOC} lost ${documented}`)
  }

  // The routers mount under the prefix, so each one is asserted by its mount in app.js plus the
  // literal segment it registers. `shift.routes.js` is the one file whose segments are bare.
  const app = await read('server/src/app.js')
  for (const mount of ['/shifts', '/work-schedules', '/schedule-assignments', '/holidays', '/attendance']) {
    assert.ok(app.includes(`}${mount}`), `app.js no longer mounts ${mount}`)
  }

  for (const literal of ["'/me'", "'/me/check-in'", "'/me/check-out'", "'/me/corrections'", "'/summary'", "'/finalization'"]) {
    assert.ok(routes.includes(literal), `no route registers ${literal}`)
  }
})

test('the test inventory in the document matches the test files', async () => {
  const doc = await read(DOC)
  const table = doc.slice(doc.indexOf('### 16.6 Tests'), doc.indexOf('The fake database is an honest'))

  const rows = [...table.matchAll(/\| `(test\/[a-zA-Z]+\.test\.js)` \| (\d+) \|/g)]
  assert.ok(rows.length >= 6, 'the test table lost its rows')

  let total = 0
  for (const [, file, claimed] of rows) {
    const source = await read(`server/${file}`)
    const actual = source.match(/^test\(/gm)?.length ?? 0
    assert.equal(actual, Number(claimed), `${file} claims ${claimed} tests but declares ${actual}`)
    total += actual
  }

  assert.ok(doc.includes(`attendance contributes ${total} tests`), `the stated total is not ${total}`)
})
