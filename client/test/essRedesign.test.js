import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import test from 'node:test'
import { statusTone } from '../src/modules/ess/statusTone.js'
import { ATTENDANCE_STATUS_LABELS, TODAY_STATE } from '../src/ess/attendanceViewModel.js'
import { CANCELLATION_STATUS_LABELS } from '../src/ess/cancellationViewModel.js'
import { PROFILE_CHANGE_STATUS_LABELS } from '../src/ess/profileChangeViewModel.js'
import { CORRECTION_STATUS_LABELS } from '../src/ess/attendanceViewModel.js'
import { DOCUMENT_STATUS_LABELS, LEAVE_STATUS_LABELS } from '../src/ess/requestsViewModel.js'

/**
 * The self-service redesign (Phase 10), checked where a screen can be checked without a DOM.
 *
 * The screens render from the same view models they always did, so what is pinned here is the part
 * that changed: the status→tone mapping the design system needs, and the fact that all eleven
 * screens are built from the shared components rather than from their own stylesheet. The
 * screenshot-level result is a manual walkthrough; these tests are what stops the old markup and
 * the old stylesheet from coming back.
 */

const ESS_MODULE = new URL('../src/modules/ess/', import.meta.url)
const DASHBOARD = new URL('../src/modules/dashboard/EmployeeDashboard.jsx', import.meta.url)

const SCREENS = Object.freeze([
  ['EmployeeAttendancePage.jsx', 'my attendance'],
  ['EmployeeCorrectionsPage.jsx', 'attendance corrections'],
  ['EmployeeProfilePage.jsx', 'my profile'],
  ['EmployeeSchedulePage.jsx', 'my schedule'],
  ['LeaveCancellationPage.jsx', 'leave cancellation requests'],
  ['MyDocumentsPage.jsx', 'my documents'],
  ['MyRequestDetailPage.jsx', 'one request'],
  ['MyRequestsPage.jsx', 'my requests'],
  ['NotificationsPage.jsx', 'my notifications'],
  ['ProfileChangeRequestsPage.jsx', 'profile change requests'],
])

const ALLOWED_TONES = Object.freeze(['success', 'warning', 'danger', 'info', 'neutral'])

async function readScreen(name) {
  return readFile(new URL(name, ESS_MODULE), 'utf8')
}

// ------------------------------------------------------------------ status tones

test('every status a self-service screen prints maps onto a design-system tone', () => {
  const statuses = [
    ...Object.keys(ATTENDANCE_STATUS_LABELS),
    ...Object.keys(CORRECTION_STATUS_LABELS),
    ...Object.keys(LEAVE_STATUS_LABELS),
    ...Object.keys(DOCUMENT_STATUS_LABELS),
    ...Object.keys(CANCELLATION_STATUS_LABELS),
    ...Object.keys(PROFILE_CHANGE_STATUS_LABELS),
    ...Object.values(TODAY_STATE),
    'SCHEDULED',
    'UNSCHEDULED',
  ]

  for (const status of statuses) {
    assert.ok(
      ALLOWED_TONES.includes(statusTone(status)),
      `${status} maps onto a tone the badge component knows`,
    )
  }
})

test('the tone vocabulary is semantic, not decorative', () => {
  assert.equal(statusTone('APPROVED'), 'success', 'approved and completed are green')
  assert.equal(statusTone('VERIFIED'), 'success')
  assert.equal(statusTone('PRESENT'), 'success')
  assert.equal(statusTone('PENDING'), 'warning', 'pending and attention are amber')
  assert.equal(statusTone('PENDING_APPROVAL'), 'warning')
  assert.equal(statusTone('MISSING_PUNCH'), 'warning')
  assert.equal(statusTone('REJECTED'), 'danger', 'rejected and failed are red')
  assert.equal(statusTone('ABSENT'), 'danger')
  assert.equal(statusTone('EXPIRED'), 'danger')
  assert.equal(statusTone('CANCELLED'), 'neutral', 'closed is slate')
  assert.equal(statusTone('WITHDRAWN'), 'neutral')
  assert.equal(statusTone('WEEKLY_OFF'), 'neutral')
})

test('a status the mapping does not know is neutral rather than a guess', () => {
  assert.equal(statusTone('SOMETHING_NEW'), 'neutral')
  assert.equal(statusTone(''), 'neutral')
  assert.equal(statusTone(null), 'neutral')
  assert.equal(statusTone(undefined), 'neutral')
  assert.equal(statusTone(42), 'neutral')
})

test('the mapping does not care about case or the separator a caller passes', () => {
  assert.equal(statusTone('pending'), statusTone('PENDING'))
  assert.equal(statusTone('Pending'), statusTone('PENDING'))
  assert.equal(statusTone('pending-approval'), 'warning')
  assert.equal(statusTone('weekly-off'), 'neutral')
  assert.equal(statusTone('checked-out'), 'success')
})

// ------------------------------------------------------------------ page skeletons

test('every screen is a stack of cards, not a stack of its own panels', async () => {
  for (const [name, label] of SCREENS) {
    const source = await readScreen(name)

    assert.match(source, /components\/ui\/Card\.jsx/, `${label} uses the shared card`)
    assert.match(source, /className="org-page"/, `${label} uses the shared page skeleton`)
    assert.equal(source.includes('className="panel'), false, `${label} has no legacy panel`)
    assert.equal(source.includes('className="ess-section'), false, `${label} has no legacy section`)
  }

  const dashboard = await readFile(DASHBOARD, 'utf8')
  assert.match(dashboard, /components\/ui\/Card\.jsx/)
  assert.match(dashboard, /className="org-page"/)
})

test('every screen draws its states, badges, buttons and fields from the design system', async () => {
  const sources = await Promise.all(SCREENS.map(([name]) => readScreen(name)))
  sources.push(await readFile(DASHBOARD, 'utf8'))

  for (const source of sources) {
    assert.equal(/className="ess-action/.test(source), false, 'no legacy action button')
    assert.equal(/className="status-pill/.test(source), false, 'no legacy status pill')
    assert.equal(/\batt-[a-z]/.test(source), false, 'no legacy attendance class')
    assert.equal(/className="ess-pagination/.test(source), false, 'no hand-rolled pager')
    assert.equal(/className="att-table/.test(source), false, 'no hand-rolled table')
  }
})

test('a status is never carried by colour alone', async () => {
  const pill = await readFile(new URL('AttendanceUi.jsx', ESS_MODULE), 'utf8')

  assert.match(pill, /statusTone\(status\)/, 'the pill reads its tone from the mapping')
  assert.match(pill, /<Badge tone=\{statusTone\(status\)\} dot>/, 'the pill adds a dot beside the colour')
})

test('the loading, failure and empty states are the product’s own components', async () => {
  const states = await readFile(new URL('EssStates.jsx', ESS_MODULE), 'utf8')

  assert.match(states, /components\/ui\/ErrorState\.jsx/)
  assert.match(states, /components\/ui\/EmptyState\.jsx/)
  assert.match(states, /components\/ui\/Skeleton\.jsx/)
  assert.equal(states.includes('className="ess-state ess-state--error"'), false, 'no second failure panel')
})

// ------------------------------------------------------------------ stylesheet

test('the module owns its own sheet and the shared one it replaced is gone', async () => {
  await assert.rejects(stat(new URL('../src/styles/ess.css', import.meta.url)), 'the old sheet is deleted')
  await stat(new URL('../src/styles/modules/ess.css', import.meta.url))

  const entry = await readFile(new URL('../src/index.css', import.meta.url), 'utf8')
  assert.match(entry, /@import '\.\/styles\/modules\/ess\.css';/)
  assert.equal(entry.includes("../styles/ess.css"), false)
})

test('nothing outside self-service still asks for a self-service class', async () => {
  const sheet = await readFile(new URL('../src/styles/modules/ess.css', import.meta.url), 'utf8')

  for (const legacy of ['.ess-action', '.status-pill', '.att-table', '.ess-detail', '.ess-hero']) {
    assert.equal(sheet.includes(legacy), false, `${legacy} is not reintroduced by the new sheet`)
  }

  assert.match(sheet, /var\(--sw-space-/, 'the sheet spaces with tokens')
  assert.equal(/#[0-9a-fA-F]{3,6}/.test(sheet), false, 'the sheet holds no literal colour')
})

// ------------------------------------------------------------------ behaviour kept

test('the screens still read through the API layer, never around it', async () => {
  for (const [name, label] of SCREENS) {
    const source = await readScreen(name)

    assert.equal(/\bfetch\(/.test(source), false, `${label} does not call fetch itself`)
    assert.match(source, /from '\.\.\/\.\.\/api\//, `${label} reads through src/api`)
  }
})

test('the view models are still the one place a screen gets its rows from', async () => {
  for (const [name, label] of SCREENS) {
    const source = await readScreen(name)

    assert.match(source, /from '\.\.\/\.\.\/ess\//, `${label} imports its view model`)
  }
})
