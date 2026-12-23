import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DENY_REASON,
  isAssignmentInForce,
  selectWinningRole,
} from '../src/services/authorization.service.js'
import {
  BRANCH,
  DEPARTMENT,
  LOCATION,
  PERMISSION,
  START,
  USER,
  assignmentRow,
  createAuthzHarness,
  roleRow,
} from './support/authorizationFixtures.js'

const DAY = 24 * 60 * 60 * 1000

function grant({ roleCode = 'READER', priority = 100, permission = PERMISSION.branchRead } = {}) {
  return { roles: [roleRow({ code: roleCode, priority })], grants: [[roleCode, permission]] }
}

function harness({ roles, grants, assignments, now = START }) {
  return createAuthzHarness({ roles, grants, assignments, now })
}

test('grants a permission held through a global assignment', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
  })

  const decision = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.branchRead,
    scope: { type: 'GLOBAL' },
  })

  assert.deepEqual(decision, { allowed: true, roleCode: 'READER' })
})

test('denies a permission when the user holds no assignment', async () => {
  const base = grant()
  const { authz } = harness({ ...base, assignments: [] })

  const decision = await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })

  assert.equal(decision.allowed, false)
  assert.equal(decision.reason, DENY_REASON.NO_PERMISSION)
})

test('denies a permission the role does not grant', async () => {
  const base = grant({ permission: PERMISSION.branchRead })
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
  })

  const decision = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.branchUpdate,
  })

  assert.equal(decision.allowed, false)
})

test('denies an inactive assignment even inside its window', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', isActive: false })],
  })

  assert.equal((await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })).allowed, false)
})

test('denies an assignment that has not started', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [
      assignmentRow({ roleCode: 'READER', effectiveFrom: new Date(START.getTime() + DAY) }),
    ],
  })

  const decision = await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })

  assert.equal(decision.allowed, false)
})

test('denies an assignment after its half-open window ends', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [
      assignmentRow({
        roleCode: 'READER',
        effectiveFrom: new Date(START.getTime() - 2 * DAY),
        effectiveTo: START,
      }),
    ],
  })

  const decision = await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })

  assert.equal(decision.allowed, false, 'effectiveTo is exclusive')
})

test('allows an assignment one millisecond before its window ends', async () => {
  const base = grant()
  const { authz, setClock } = harness({
    ...base,
    assignments: [
      assignmentRow({
        roleCode: 'READER',
        effectiveFrom: new Date(START.getTime() - 2 * DAY),
        effectiveTo: new Date(START.getTime() + 1),
      }),
    ],
  })

  assert.equal((await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })).allowed, true)
  setClock(new Date(START.getTime() + 1))
  assert.equal((await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })).allowed, false)
})

test('denies every permission of an inactive role', async () => {
  const { authz } = harness({
    roles: [roleRow({ code: 'READER', priority: 100, isActive: false })],
    grants: [['READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'READER' })],
  })

  const decision = await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })

  assert.equal(decision.allowed, false)
})

test('the higher-priority role wins and the lower-priority grant does not widen it', async () => {
  const { authz } = harness({
    roles: [
      roleRow({ code: 'WIDE', priority: 100 }),
      roleRow({ code: 'NARROW', priority: 200 }),
    ],
    grants: [
      ['WIDE', PERMISSION.departmentRead],
      ['NARROW', PERMISSION.departmentRead],
    ],
    assignments: [
      assignmentRow({ roleCode: 'WIDE', scopeType: 'GLOBAL' }),
      assignmentRow({ roleCode: 'NARROW', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    ],
  })

  const inside = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.departmentRead,
    scope: { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 },
  })
  const outside = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.departmentRead,
    scope: { type: 'DEPARTMENT', departmentId: DEPARTMENT.b1 },
  })

  assert.equal(inside.allowed, true)
  assert.equal(inside.roleCode, 'NARROW')
  assert.equal(outside.allowed, false, 'the global grant of the lower-priority role is ignored')
  assert.equal(outside.reason, DENY_REASON.SCOPE_MISMATCH)
})

test('a lower-priority grant cannot narrow a higher-priority global grant', async () => {
  const { authz } = harness({
    roles: [
      roleRow({ code: 'WIDE', priority: 300 }),
      roleRow({ code: 'NARROW', priority: 100 }),
    ],
    grants: [
      ['WIDE', PERMISSION.departmentRead],
      ['NARROW', PERMISSION.departmentRead],
    ],
    assignments: [
      assignmentRow({ roleCode: 'WIDE', scopeType: 'GLOBAL' }),
      assignmentRow({ roleCode: 'NARROW', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    ],
  })

  const other = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.departmentRead,
    scope: { type: 'DEPARTMENT', departmentId: DEPARTMENT.b1 },
  })

  assert.equal(other.allowed, true)
  assert.equal(other.roleCode, 'WIDE')
})

test('an equal-priority conflict between two roles fails closed', async () => {
  const { authz } = harness({
    roles: [roleRow({ code: 'ALPHA', priority: 150 }), roleRow({ code: 'BETA', priority: 150 })],
    grants: [
      ['ALPHA', PERMISSION.branchRead],
      ['BETA', PERMISSION.branchRead],
    ],
    assignments: [
      assignmentRow({ roleCode: 'ALPHA', scopeType: 'GLOBAL' }),
      assignmentRow({ roleCode: 'BETA', scopeType: 'GLOBAL' }),
    ],
  })

  const decision = await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })

  assert.equal(decision.allowed, false)
  assert.equal(decision.reason, DENY_REASON.PRIORITY_CONFLICT)
})

test('the same role at two scopes is not a conflict and covers both', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [
      assignmentRow({ roleCode: 'READER', scopeType: 'BRANCH', branchId: BRANCH.a }),
      assignmentRow({ roleCode: 'READER', scopeType: 'BRANCH', branchId: BRANCH.b }),
    ],
  })

  for (const branchId of [BRANCH.a, BRANCH.b]) {
    const decision = await authz.authorize({
      userId: USER.subject,
      permission: PERMISSION.branchRead,
      scope: { type: 'BRANCH', branchId },
    })
    assert.equal(decision.allowed, true)
  }

  const other = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.branchRead,
    scope: { type: 'BRANCH', branchId: '00000000-0000-4000-8000-000000000000' },
  })
  assert.equal(other.allowed, false)
})

test('a branch grant reaches its departments and locations', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'BRANCH', branchId: BRANCH.a })],
  })

  const requests = [
    { type: 'BRANCH', branchId: BRANCH.a },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1child },
    { type: 'LOCATION', locationId: LOCATION.a1 },
    { type: 'LOCATION', locationId: LOCATION.a1child },
  ]

  for (const scope of requests) {
    const decision = await authz.authorize({
      userId: USER.subject,
      permission: PERMISSION.branchRead,
      scope,
    })
    assert.equal(decision.allowed, true, `expected ${scope.type} to be inside the branch grant`)
  }
})

test('a branch grant does not reach another branch or a detached location', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'BRANCH', branchId: BRANCH.a })],
  })

  const requests = [
    { type: 'BRANCH', branchId: BRANCH.b },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.b1 },
    { type: 'LOCATION', locationId: LOCATION.b1 },
    { type: 'LOCATION', locationId: LOCATION.detached },
    { type: 'GLOBAL' },
  ]

  for (const scope of requests) {
    const decision = await authz.authorize({
      userId: USER.subject,
      permission: PERMISSION.branchRead,
      scope,
    })
    assert.equal(decision.allowed, false, `expected ${scope.type} to be outside the branch grant`)
  }
})

test('a department grant reaches its descendants but no location, branch or sibling', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [
      assignmentRow({ roleCode: 'READER', scopeType: 'DEPARTMENT', departmentId: DEPARTMENT.a1 }),
    ],
  })

  const allowed = [
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1child },
  ]
  const denied = [
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.b1 },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1child === DEPARTMENT.a1 ? DEPARTMENT.b1 : DEPARTMENT.orphan },
    { type: 'BRANCH', branchId: BRANCH.a },
    { type: 'LOCATION', locationId: LOCATION.a1 },
  ]

  for (const scope of allowed) {
    assert.equal(
      (await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead, scope })).allowed,
      true,
    )
  }
  for (const scope of denied) {
    assert.equal(
      (await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead, scope })).allowed,
      false,
    )
  }
})

test('a location grant reaches its descendants only', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'LOCATION', locationId: LOCATION.a1 })],
  })

  assert.equal(
    (
      await authz.authorize({
        userId: USER.subject,
        permission: PERMISSION.branchRead,
        scope: { type: 'LOCATION', locationId: LOCATION.a1child },
      })
    ).allowed,
    true,
  )

  for (const scope of [
    { type: 'LOCATION', locationId: LOCATION.b1 },
    { type: 'DEPARTMENT', departmentId: DEPARTMENT.a1 },
    { type: 'BRANCH', branchId: BRANCH.a },
  ]) {
    assert.equal(
      (await authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead, scope })).allowed,
      false,
      `incomparable ${scope.type} must be denied`,
    )
  }
})

test('a global request needs a global grant', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'BRANCH', branchId: BRANCH.a })],
  })

  const decision = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.branchRead,
    scope: { type: 'GLOBAL' },
  })

  assert.equal(decision.allowed, false)
})

test('self scope reaches only the principal own records', async () => {
  const { authz } = harness({
    roles: [roleRow({ code: 'SELF_READER', priority: 100 })],
    grants: [['SELF_READER', PERMISSION.branchRead]],
    assignments: [assignmentRow({ roleCode: 'SELF_READER', scopeType: 'SELF' })],
  })

  const own = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.branchRead,
    scope: { type: 'SELF' },
    subjectUserId: USER.subject,
  })
  const other = await authz.authorize({
    userId: USER.subject,
    permission: PERMISSION.branchRead,
    scope: { type: 'SELF' },
    subjectUserId: USER.other,
  })

  assert.equal(own.allowed, true)
  assert.equal(other.allowed, false)
  assert.equal(other.reason, DENY_REASON.SUBJECT_MISMATCH)
})

test('a broken parent chain neither loops nor invents containment', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'BRANCH', branchId: BRANCH.a })],
  })

  // The orphan department names a missing parent but still carries its own branch, so the branch
  // grant reaches it: containment is established from the department row itself.
  assert.equal(
    (
      await authz.authorize({
        userId: USER.subject,
        permission: PERMISSION.branchRead,
        scope: { type: 'DEPARTMENT', departmentId: DEPARTMENT.orphan },
      })
    ).allowed,
    true,
  )

  // A location with no branch and no parent has no relationship to any branch, so containment
  // cannot be established and the request is denied.
  assert.equal(
    (
      await authz.authorize({
        userId: USER.subject,
        permission: PERMISSION.branchRead,
        scope: { type: 'LOCATION', locationId: LOCATION.detached },
      })
    ).allowed,
    false,
  )
})

test('an unknown permission code and an unknown user are denied', async () => {
  const base = grant()
  const { authz } = harness({
    ...base,
    assignments: [assignmentRow({ roleCode: 'READER', scopeType: 'GLOBAL' })],
  })

  assert.equal(
    (await authz.authorize({ userId: USER.subject, permission: 'nothing.like.this' })).allowed,
    false,
  )
  assert.equal(
    (await authz.authorize({ userId: USER.other, permission: PERMISSION.branchRead })).allowed,
    false,
  )
})

test('resolution does not depend on the order rows are stored in', async () => {
  const roles = [roleRow({ code: 'ALPHA', priority: 150 }), roleRow({ code: 'BETA', priority: 150 })]
  const grants = [
    ['ALPHA', PERMISSION.branchRead],
    ['BETA', PERMISSION.branchRead],
  ]
  const assignments = [
    assignmentRow({ roleCode: 'ALPHA' }),
    assignmentRow({ roleCode: 'BETA' }),
  ]

  const forward = harness({ roles, grants, assignments })
  const backward = createAuthzHarness({
    roles: [...roles].reverse(),
    grants: [...grants].reverse(),
    assignments: [...assignments].reverse(),
  })

  const first = await forward.authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })
  const second = await backward.authz.authorize({ userId: USER.subject, permission: PERMISSION.branchRead })

  assert.equal(first.allowed, false)
  assert.deepEqual(first, second)
})

test('selectWinningRole reports the conflict rather than picking a winner', () => {
  const outcome = selectWinningRole([
    { roleId: 'r2', roleCode: 'BETA', priority: 200, scope: { type: 'GLOBAL' } },
    { roleId: 'r1', roleCode: 'ALPHA', priority: 200, scope: { type: 'GLOBAL' } },
  ])

  assert.equal(outcome.conflict, true)
  assert.deepEqual(outcome.roleCodes, ['ALPHA', 'BETA'])
})

test('isAssignmentInForce treats effectiveTo as exclusive', () => {
  const at = new Date('2026-12-22T10:00:00.000Z')
  const base = { isActive: true, effectiveFrom: new Date('2026-12-21T10:00:00.000Z'), effectiveTo: null }

  assert.equal(isAssignmentInForce(base, at), true)
  assert.equal(isAssignmentInForce({ ...base, isActive: false }, at), false)
  assert.equal(isAssignmentInForce({ ...base, effectiveFrom: at }, at), true)
  assert.equal(isAssignmentInForce({ ...base, effectiveTo: at }, at), false)
  assert.equal(isAssignmentInForce({ ...base, effectiveFrom: undefined }, at), false)
})
