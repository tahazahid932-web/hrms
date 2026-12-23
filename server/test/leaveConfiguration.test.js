import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import {
  APPROVER,
  LEAVE_POLICY,
  LEAVE_ROLE,
  LEAVE_TYPE,
  USER,
  leavePolicyRow,
  leaveRbacRows,
  leaveTypeRow,
} from './support/leaveFixtures.js'
import { createLeaveConfigurationService } from '../src/services/leaveConfiguration.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * Leave configuration (LM-3): seeded defaults, effective-dated policy versions, overrides.
 *
 * The seed is the approved set from the client's establishment table. What is tested here is that it
 * is complete, idempotent, and honest about verification status — not that the figures are legally
 * confirmed, which no code can assert.
 */

const ACTOR = { userId: USER.admin, ipAddress: null, userAgent: null }

function harness() {
  const db = createFakeDb()
  const configuration = createLeaveConfigurationService({
    getDb: () => db,
    auditService: createAuditService({ getDb: () => db }),
    today: () => '2026-01-01',
  })

  return { db, configuration }
}

test('the seed creates every approved type, policy and the default workflow once', async () => {
  const { db, configuration } = harness()

  const first = await configuration.seedDefaults({ actor: ACTOR })

  assert.equal(first.types.created, 6)
  // Office and factory establishments each get their own policy, and statutory-only types get one.
  assert.equal(first.policies.created, 9)
  assert.equal(first.workflow.created, true)

  assert.equal((await db.leaveType.findMany({})).length, 6)
  assert.equal((await db.leavePolicy.findMany({})).length, 9)
  assert.equal((await db.approvalWorkflow.findMany({})).length, 1)
  assert.equal((await db.approvalWorkflowStep.findMany({})).length, 2)

  const codes = (await db.leaveType.findMany({})).map((row) => row.code).sort()
  assert.deepEqual(codes, ['ANNUAL', 'CASUAL', 'MATERNITY', 'PATERNITY', 'SICK', 'UNPAID'])

  const second = await configuration.seedDefaults({ actor: ACTOR })
  assert.equal(second.types.created, 0)
  assert.equal(second.types.existing, 6)
  assert.equal(second.policies.created, 0)
  assert.equal(second.workflow.created, false)
})

test('a seeded document threshold always names a document requirement', async () => {
  const { db, configuration } = harness()
  await configuration.seedDefaults({ actor: ACTOR })

  const policies = await db.leavePolicy.findMany({})
  const withThreshold = policies.filter((policy) => policy.documentRequiredAfterDays !== null)

  // `chk_leave_policy_document` refuses a threshold on a row that does not require a document, and a
  // fake database cannot see that constraint: the sick rows shipped with the contradiction and the
  // seed failed the first time it met PostgreSQL.
  assert.ok(withThreshold.length > 0)
  for (const policy of withThreshold) {
    assert.equal(policy.requiresDocument, true, `${policy.code} sets a threshold and must require a document`)
  }
})

test('every seeded policy records what is actually known about its statutory position', async () => {
  const { db, configuration } = harness()
  await configuration.seedDefaults({ actor: ACTOR })

  const policies = await db.leavePolicy.findMany({})

  for (const policy of policies) {
    // Three different situations, three different rows (LM-R5-A): a claimed figure is pending
    // verification, a company benefit nobody has examined is under review, and one assessed as having
    // no floor is not applicable. A row without a figure used to say NOT_APPLICABLE for all three,
    // which read "not assessed" as "nothing applies".
    const claimed = Number(policy.statutoryMinimumDays) > 0
    if (claimed) {
      assert.equal(policy.legalVerificationStatus, 'PENDING_VERIFICATION')
    } else {
      assert.ok(
        ['UNDER_REVIEW', 'NOT_APPLICABLE'].includes(policy.legalVerificationStatus),
        `${policy.code} must state whether the question was assessed`,
      )
    }
    assert.ok(policy.statutoryNote.length > 0)
  }

  // The factory rows await counsel, so their statutory position is unknown — not "no floor applies".
  const factory = policies.find((policy) => policy.code === 'ANNUAL-FACTORY')
  assert.equal(factory.statutoryMinimumDays, null)
  assert.equal(factory.legalVerificationStatus, 'UNDER_REVIEW')
  assert.equal(factory.requiresConfirmation, true)

  // A company benefit the client's brief describes as having no statutory floor is a finding, not a
  // default, and it is recorded as such.
  const casual = policies.find((policy) => policy.code === 'CASUAL-OFFICE')
  assert.equal(casual.legalVerificationStatus, 'NOT_APPLICABLE')

  const factorySick = policies.find((policy) => policy.code === 'SICK-FACTORY')
  assert.equal(factorySick.legalVerificationStatus, 'UNDER_REVIEW')

  // The statutory floor and the company grant are separate numbers, never one overwritten column.
  const annual = policies.find((policy) => policy.code === 'ANNUAL-OFFICE')
  assert.equal(annual.annualEntitlementDays, 21)
  assert.equal(annual.statutoryMinimumDays, 14)
})

test('a new policy version closes the previous one the day before it starts', async () => {
  const { db, configuration } = harness()
  await db.leaveType.create({ data: leaveTypeRow() })

  const v1 = await configuration.createPolicy({
    actor: ACTOR,
    input: {
      ...leavePolicyRow({ effectiveFrom: undefined }),
      leaveTypeId: LEAVE_TYPE.annual,
      effectiveFrom: '2026-01-01',
      establishmentType: 'OFFICE',
      entitlementUnit: 'WORKING_DAY',
      annualEntitlementDays: 21,
      statutoryMinimumDays: 14,
      accrualFrequency: 'MONTHLY',
      accrualAmount: 1.75,
      allowHalfDay: true,
      requiresDocument: false,
      isActive: true,
      code: 'ANNUAL-OFFICE',
      name: 'Annual leave',
    },
  })

  assert.equal(v1.leavePolicy.version, 1)

  const v2 = await configuration.createPolicy({
    actor: ACTOR,
    input: {
      code: 'ANNUAL-OFFICE',
      name: 'Annual leave',
      leaveTypeId: LEAVE_TYPE.annual,
      establishmentType: 'OFFICE',
      entitlementUnit: 'WORKING_DAY',
      annualEntitlementDays: 25,
      statutoryMinimumDays: 14,
      accrualFrequency: 'MONTHLY',
      accrualAmount: 2.08,
      allowHalfDay: true,
      requiresDocument: false,
      effectiveFrom: '2026-07-01',
      isActive: true,
    },
  })

  assert.equal(v2.leavePolicy.version, 2)

  const versions = await db.leavePolicy.findMany({ where: { code: 'ANNUAL-OFFICE' }, orderBy: { version: 'asc' } })
  assert.equal(versions.length, 2)
  assert.equal(versions[0].effectiveTo.toISOString().slice(0, 10), '2026-06-30')
  assert.equal(versions[1].effectiveTo, null)
})

test('an override is recorded with its reason and refuses an exact duplicate', async () => {
  const { db, configuration } = harness()

  await db.employee.create({
    data: {
      id: '11111111-1111-4111-8111-111111111111',
      employeeNumber: 'EMP-9001',
      userId: USER.subject,
      gender: 'FEMALE',
      isActive: true,
    },
  })
  await db.leavePolicy.create({ data: leavePolicyRow() })

  const input = {
    employeeId: '11111111-1111-4111-8111-111111111111',
    leavePolicyId: LEAVE_POLICY.annual,
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    overrideReason: 'negotiated in the offer letter',
  }

  const created = await configuration.assignOverride({ actor: ACTOR, input })
  assert.equal(created.override.employeeId, input.employeeId)

  const stored = await db.employeeLeavePolicy.findFirst({ where: { id: created.override.id } })
  assert.equal(stored.overrideReason, 'negotiated in the offer letter')

  await assert.rejects(
    () => configuration.assignOverride({ actor: ACTOR, input }),
    (error) => error.code === 'CONFLICT',
  )
})

test('a policy with an accrual frequency of NONE cannot carry a monthly amount', () => {
  const { configuration } = harness()

  assert.throws(
    () =>
      configuration.assertAccrualShape({
        accrualFrequency: 'NONE',
        accrualAmount: 1,
        annualEntitlementDays: 0,
      }),
    (error) => error.code === 'VALIDATION_ERROR',
  )

  assert.throws(
    () => configuration.assertAccrualShape({ accrualFrequency: 'MONTHLY', accrualAmount: 0 }),
    (error) => error.code === 'VALIDATION_ERROR',
  )

  assert.doesNotThrow(() => configuration.assertAccrualShape({ accrualFrequency: 'NONE', accrualAmount: 0 }))
  assert.doesNotThrow(() => configuration.assertAccrualShape({ accrualFrequency: 'MONTHLY', accrualAmount: 1.75 }))
})

test('a leave type code cannot be created twice', async () => {
  const { db, configuration } = harness()
  await db.leaveType.create({ data: leaveTypeRow({ code: 'ANNUAL' }) })

  await assert.rejects(
    () =>
      configuration.createType({
        actor: ACTOR,
        input: {
          code: 'ANNUAL',
          name: 'Annual leave, duplicate',
          isPaid: true,
          requiresDocument: false,
          requiresApproval: true,
          allowHalfDay: true,
          genderRestriction: null,
          maxConsecutiveDays: 21,
          isActive: true,
        },
      }),
    (error) => error.code === 'CONFLICT',
  )
})

test('the approval seed routes a leave request through the department head then leave.approve', async () => {
  const { db, configuration } = harness()
  await configuration.seedDefaults({ actor: ACTOR })

  const steps = await db.approvalWorkflowStep.findMany({ orderBy: { sequence: 'asc' } })

  assert.equal(steps.length, 2)
  assert.equal(steps[0].approverType, 'DEPARTMENT_HEAD')
  assert.equal(steps[0].isOptional, true)
  assert.equal(steps[1].approverType, 'PERMISSION')
  assert.equal(steps[1].permissionCode, 'leave.approve')
  assert.equal(steps[1].isOptional, false)
})

test('a statutory minimum is verified with a reference, by a user holding both codes', async () => {
  const rbac = leaveRbacRows()
  const db = createFakeDb({
    seed: {
      permission: [...rbac.permissions],
      role: [{ id: LEAVE_ROLE.hrAdmin, code: 'HR_ADMIN', name: 'HR Administrator', priority: 700, isActive: true }],
      rolePermission: [...rbac.rolePermissions],
      userRoleAssignment: [rbac.assignment],
    },
  })
  const configuration = createLeaveConfigurationService({
    getDb: () => db,
    auditService: createAuditService({ getDb: () => db }),
    today: () => '2026-01-01',
  })

  await configuration.seedDefaults({ actor: ACTOR })
  const policy = await db.leavePolicy.findFirst({ where: { code: 'ANNUAL-OFFICE' } })

  assert.equal(policy.legalVerificationStatus, 'PENDING_VERIFICATION')

  const user = { userId: APPROVER.hr }
  const verified = await configuration.verifyPolicy({
    actor: ACTOR,
    user,
    policyId: policy.id,
    reference: 'Legal opinion 2026/014, employment law counsel',
  })

  assert.equal(verified.leavePolicy.legalVerificationStatus, 'VERIFIED')
  assert.equal(verified.leavePolicy.legalVerifiedByUserId, user.userId)
  assert.ok(verified.leavePolicy.legalVerifiedAt instanceof Date)

  // Verification is a state change, so it is audited like one.
  const audit = await db.auditLog.findMany({ where: { module: 'LEAVE', entityId: policy.id } })
  assert.equal(audit.length, 1)
  assert.equal(audit[0].entityType, 'leave_policy')

  // The same version cannot be verified twice: the evidence would be overwritten.
  await assert.rejects(
    () => configuration.verifyPolicy({ actor: ACTOR, user, policyId: policy.id, reference: 'Second opinion 2026/015' }),
    (error) => error.code === 'CONFLICT',
  )

  // Evidence is mandatory, and a caller without both permission codes cannot verify at all.
  await assert.rejects(
    () => configuration.verifyPolicy({ actor: ACTOR, user, policyId: policy.id, reference: 'short' }),
    (error) => error.code === 'VALIDATION_ERROR' || error.code === 'CONFLICT',
  )
  await assert.rejects(
    () =>
      configuration.verifyPolicy({
        actor: ACTOR,
        user: { userId: USER.subject },
        policyId: policy.id,
        reference: 'Legal opinion 2026/016',
      }),
    (error) => error.code === 'FORBIDDEN',
  )
})

test('a policy seeded without a statutory figure is verified by stating the figure with the evidence', async () => {
  const rbac = leaveRbacRows()
  const db = createFakeDb({
    seed: {
      permission: [...rbac.permissions],
      role: [{ id: LEAVE_ROLE.hrAdmin, code: 'HR_ADMIN', name: 'HR Administrator', priority: 700, isActive: true }],
      rolePermission: [...rbac.rolePermissions],
      userRoleAssignment: [rbac.assignment],
    },
  })
  const configuration = createLeaveConfigurationService({
    getDb: () => db,
    auditService: createAuditService({ getDb: () => db }),
    today: () => '2026-02-01',
  })

  await configuration.seedDefaults({ actor: ACTOR })
  const factory = await db.leavePolicy.findFirst({ where: { code: 'ANNUAL-FACTORY' } })
  assert.equal(factory.statutoryMinimumDays, null)

  const user = { userId: APPROVER.hr }

  // A reference alone cannot verify a row whose figure nobody has stated.
  await assert.rejects(
    () => configuration.verifyPolicy({ actor: ACTOR, user, policyId: factory.id, reference: 'Factory award 2026 cl.4' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.details[0].field === 'policyId',
  )

  const verified = await configuration.verifyPolicy({
    actor: ACTOR,
    user,
    policyId: factory.id,
    reference: 'Factory award 2026 cl.4',
    statutoryMinimumDays: 14,
  })

  assert.equal(verified.leavePolicy.legalVerificationStatus, 'VERIFIED')
  assert.equal(verified.leavePolicy.statutoryMinimumDays, 14)

  // A figure that contradicts the stored one is a new version, not a verification of this row.
  const office = await db.leavePolicy.findFirst({ where: { code: 'ANNUAL-OFFICE' } })
  await assert.rejects(
    () =>
      configuration.verifyPolicy({
        actor: ACTOR,
        user,
        policyId: office.id,
        reference: 'Office award 2026 cl.4',
        statutoryMinimumDays: 18,
      }),
    (error) => error.code === 'CONFLICT',
  )

  // A company benefit that claims no floor has nothing to verify at all.
  const casual = await db.leavePolicy.findFirst({ where: { code: 'CASUAL-OFFICE' } })
  assert.equal(casual.legalVerificationStatus, 'NOT_APPLICABLE')
  await assert.rejects(
    () => configuration.verifyPolicy({ actor: ACTOR, user, policyId: casual.id, reference: 'Casual award cl.4' }),
    (error) => error.code === 'VALIDATION_ERROR' && error.details[0].field === 'policyId',
  )
})
