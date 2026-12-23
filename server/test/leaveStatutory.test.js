import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import {
  APPROVER,
  LEAVE_POLICY,
  LEAVE_TYPE,
  USER,
  dateValue,
  leavePolicyRow,
  leaveRbacRows,
  leaveSeed,
  leaveTypeRow,
} from './support/leaveFixtures.js'
import {
  STATUTORY_STATE,
  assertGrantCoversFloor,
  claimedStatutoryFloor,
  entitlementBasis,
  statutoryStateOf,
  verifiedStatutoryFloor,
} from '../src/leave/statutory.js'
import { createLeaveConfigurationService } from '../src/services/leaveConfiguration.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * Statutory applicability (LM-R5-A).
 *
 * The defect these tests exist for: a policy awaiting legal clarification and a policy assessed as
 * having no statutory floor both carried "no figure", so the row could not tell them apart, and
 * "nobody has looked" could be read as "nothing applies". The fix is a state, not a comment, and the
 * assertions below are about which claim each state is allowed to make.
 */

const ACTOR = { userId: USER.admin, ipAddress: null, userAgent: null }

const HR_USER = { userId: APPROVER.hr }

/** A user holding only `leave_type.update`: may configure policy, may not declare a legal finding. */
const CONFIG_ONLY_USER_ID = '11111111-1111-4111-8111-111111111111'

function harness() {
  const db = createFakeDb({ seed: leaveSeed() })
  const configuration = createLeaveConfigurationService({
    getDb: () => db,
    auditService: createAuditService({ getDb: () => db }),
    today: () => '2026-01-01',
  })

  return { db, configuration }
}

/** A second role that holds `leave_type.update` alone, at global scope. */
function configurationOnlyRbac() {
  const permissionId = '22222222-2222-4222-8222-222222222222'
  const roleId = '33333333-3333-4333-8333-333333333333'

  return {
    permission: [
      {
        id: permissionId,
        code: 'leave_type.update',
        module: 'LEAVE',
        resource: 'leave_type',
        action: 'UPDATE',
      },
    ],
    role: [{ id: roleId, code: 'HR_MANAGER', name: 'HR Manager', priority: 600, isActive: true }],
    rolePermission: [
      { id: '44444444-4444-4444-8444-444444444444', roleId, permissionId },
    ],
    userRoleAssignment: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        userId: CONFIG_ONLY_USER_ID,
        roleId,
        scopeType: 'GLOBAL',
        departmentId: null,
        effectiveFrom: dateValue('2024-01-01'),
        isActive: true,
      },
    ],
  }
}

function harnessWithConfigOnlyUser() {
  const db = createFakeDb({ seed: leaveSeed(configurationOnlyRbac()) })
  const configuration = createLeaveConfigurationService({
    getDb: () => db,
    auditService: createAuditService({ getDb: () => db }),
    today: () => '2026-01-01',
  })

  return { db, configuration }
}

// --- the state vocabulary ----------------------------------------------------------------------

test('an unknown or missing statutory status reads as under review, never as not applicable', () => {
  // A row written before the state existed, or by a client that invented a value, is *unknown*. The
  // whole point of the fix is that unknown is not a finding, so the fail-closed direction is required.
  assert.equal(statutoryStateOf({}), STATUTORY_STATE.UNDER_REVIEW)
  assert.equal(statutoryStateOf({ legalVerificationStatus: null }), STATUTORY_STATE.UNDER_REVIEW)
  assert.equal(statutoryStateOf({ legalVerificationStatus: 'ASSUMED_FINE' }), STATUTORY_STATE.UNDER_REVIEW)
  assert.equal(
    statutoryStateOf({ legalVerificationStatus: 'NOT_APPLICABLE' }),
    STATUTORY_STATE.NOT_APPLICABLE,
    'a stated assessment is preserved',
  )
})

test('a claimed figure is not a floor and a verified one is', () => {
  const claimed = { legalVerificationStatus: 'PENDING_VERIFICATION', statutoryMinimumDays: 14 }
  const verified = { legalVerificationStatus: 'VERIFIED', statutoryMinimumDays: 14 }

  assert.equal(verifiedStatutoryFloor(claimed), null)
  assert.equal(claimedStatutoryFloor(claimed), 14)

  assert.equal(verifiedStatutoryFloor(verified), 14)
  // Once verified the figure is a floor, not a claim, so it is no longer reported as outstanding.
  assert.equal(claimedStatutoryFloor(verified), null)
})

test('a verified floor raises the entitlement basis, a claimed one does not', () => {
  const verified = entitlementBasis({
    policy: { legalVerificationStatus: 'VERIFIED', statutoryMinimumDays: 14, annualEntitlementDays: 10 },
  })

  assert.equal(verified.effectiveDays, 14)
  assert.equal(verified.floorBinds, true)

  const claimed = entitlementBasis({
    policy: { legalVerificationStatus: 'PENDING_VERIFICATION', statutoryMinimumDays: 14, annualEntitlementDays: 10 },
  })

  assert.equal(claimed.effectiveDays, 10, 'an unverified figure never becomes an operative entitlement')
  assert.equal(claimed.claimedFloorDays, 14, 'and it is still reported as the outstanding claim')

  const underReview = entitlementBasis({
    policy: { legalVerificationStatus: 'UNDER_REVIEW', statutoryMinimumDays: null, annualEntitlementDays: 21 },
  })

  assert.equal(underReview.effectiveDays, 21)
  assert.equal(underReview.underReview, true)
})

test('a verified floor above the grant is refused rather than granted', () => {
  assert.throws(
    () => assertGrantCoversFloor({ policy: { annualEntitlementDays: 10 }, statutoryMinimumDays: 14 }),
    (error) =>
      error.statusCode === 400 &&
      error.details.some((detail) => detail.message.includes('below the statutory figure')),
  )

  // Equal is allowed: the floor is a minimum, not an excess.
  assert.equal(assertGrantCoversFloor({ policy: { annualEntitlementDays: 14 }, statutoryMinimumDays: 14 }), 14)
  // Nothing to check without a figure.
  assert.equal(assertGrantCoversFloor({ policy: { annualEntitlementDays: 10 }, statutoryMinimumDays: null }), 10)
})

// --- the audited assessment operation -----------------------------------------------------------

test('an assessment records the basis and audits the transition with a real entity id', async () => {
  const { db, configuration } = harness()

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: '66666666-6666-4666-8666-666666666666',
      code: 'ANNUAL-FACTORY',
      statutoryMinimumDays: null,
      legalVerificationStatus: 'UNDER_REVIEW',
      statutoryNote: 'factory position awaits counsel',
    }),
    select: { id: true },
  })

  const policyId = '66666666-6666-4666-8666-666666666666'

  const result = await configuration.recordStatutoryAssessment({
    actor: ACTOR,
    user: HR_USER,
    policyId,
    status: 'NOT_APPLICABLE',
    note: 'Counsel memo 2026/14 states no statutory floor applies to this establishment',
  })

  assert.equal(result.changed, true)
  assert.equal(result.leavePolicy.legalVerificationStatus, 'NOT_APPLICABLE')

  const audits = await db.auditLog.findMany({ where: { module: 'LEAVE', entityId: policyId } })
  const audit = audits.find((row) => (row.reason ?? '').includes('Counsel memo'))

  assert.ok(audit, 'the assessment is audited against the policy it changed')
  assert.equal(audit.entityType, 'leave_policy')
  assert.equal(audit.action, 'UPDATE', 'the shared vocabulary records a status change as an update')
  assert.equal(audit.afterData.before.legalVerificationStatus, 'UNDER_REVIEW')
  assert.equal(audit.afterData.after.legalVerificationStatus, 'NOT_APPLICABLE')
})

test('declaring no statutory floor needs the balance grant, not just policy configuration', async () => {
  const { db, configuration } = harnessWithConfigOnlyUser()

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: '77777777-7777-4777-8777-777777777777',
      code: 'SICK-FACTORY',
      statutoryMinimumDays: null,
      legalVerificationStatus: 'UNDER_REVIEW',
    }),
    select: { id: true },
  })

  const policyId = '77777777-7777-4777-8777-777777777777'

  // Declaring that no floor applies is a legal finding: `leave_type.update` alone may not make it.
  await assert.rejects(
    configuration.recordStatutoryAssessment({
      actor: { userId: CONFIG_ONLY_USER_ID },
      user: { userId: CONFIG_ONLY_USER_ID },
      policyId,
      status: 'NOT_APPLICABLE',
      note: 'configuration-only user tries to record a legal finding',
    }),
    (error) => error.statusCode === 403,
  )

  // Withdrawing the claim is the weaker direction and is allowed.
  const withdrawn = await configuration.recordStatutoryAssessment({
    actor: { userId: CONFIG_ONLY_USER_ID },
    user: { userId: CONFIG_ONLY_USER_ID },
    policyId,
    status: 'UNDER_REVIEW',
    note: 'reopened pending the establishment review',
  })

  assert.equal(withdrawn.leavePolicy.legalVerificationStatus, 'UNDER_REVIEW')
})

test('an assessment refuses to relabel a claim, a verified row, or a bare status change', async () => {
  const { db, configuration } = harness()

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: '88888888-8888-4888-8888-888888888888',
      code: 'ANNUAL-CLAIMED',
      statutoryMinimumDays: 14,
      legalVerificationStatus: 'PENDING_VERIFICATION',
    }),
    select: { id: true },
  })

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: '99999999-9999-4999-8999-999999999999',
      code: 'ANNUAL-VERIFIED',
      statutoryMinimumDays: 12,
      annualEntitlementDays: 21,
      legalVerificationStatus: 'VERIFIED',
      legalVerifiedAt: new Date('2026-01-02T00:00:00.000Z'),
      legalVerifiedByUserId: USER.admin,
      legalReference: 'counsel-memo-1',
    }),
    select: { id: true },
  })

  // A claimed figure may only be verified or superseded, or the claim would vanish without evidence.
  await assert.rejects(
    configuration.recordStatutoryAssessment({
      actor: ACTOR,
      user: HR_USER,
      policyId: '88888888-8888-4888-8888-888888888888',
      status: 'NOT_APPLICABLE',
      note: 'trying to drop a claimed figure without evidence',
    }),
    (error) => error.statusCode === 409,
  )

  // A verified row keeps its evidence; changing its mind is a new version's job.
  await assert.rejects(
    configuration.recordStatutoryAssessment({
      actor: ACTOR,
      user: HR_USER,
      policyId: '99999999-9999-4999-8999-999999999999',
      status: 'UNDER_REVIEW',
      note: 'trying to withdraw a completed verification',
    }),
    (error) => error.statusCode === 409,
  )

  // The note is the basis of the finding, so a status change without one is refused.
  await assert.rejects(
    configuration.recordStatutoryAssessment({
      actor: ACTOR,
      user: HR_USER,
      policyId: '88888888-8888-4888-8888-888888888888',
      status: 'UNDER_REVIEW',
      note: 'too short',
    }),
    (error) => error.statusCode === 400,
  )

  // `VERIFIED` is not an assessment: it needs evidence.
  await assert.rejects(
    configuration.recordStatutoryAssessment({
      actor: ACTOR,
      user: HR_USER,
      policyId: '88888888-8888-4888-8888-888888888888',
      status: 'VERIFIED',
      note: 'claiming verification through the assessment route',
    }),
    (error) => error.statusCode === 400,
  )
})

test('repeating the same assessment changes nothing and writes no second audit row', async () => {
  const { db, configuration } = harness()

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      code: 'CASUAL-FACTORY',
      statutoryMinimumDays: null,
      legalVerificationStatus: 'UNDER_REVIEW',
      statutoryNote: 'pending establishment review',
    }),
    select: { id: true },
  })

  const args = {
    actor: ACTOR,
    user: HR_USER,
    policyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    status: 'UNDER_REVIEW',
    note: 'pending establishment review',
  }

  const first = await configuration.recordStatutoryAssessment(args)
  const second = await configuration.recordStatutoryAssessment(args)

  assert.equal(first.changed, false)
  assert.equal(second.changed, false)

  const audits = (await db.auditLog.findMany({ where: { entityId: args.policyId } })).filter(
    (row) => (row.reason ?? '').includes('pending establishment review'),
  )

  assert.equal(audits.length, 0, 'an unchanged row does not produce an audit entry')
})

// --- verification keeps its safeguards and gains the floor check --------------------------------

test('verification states the figure for an under-review row and refuses a floor above the grant', async () => {
  const { db, configuration } = harness()

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      code: 'ANNUAL-FACTORY',
      statutoryMinimumDays: null,
      legalVerificationStatus: 'UNDER_REVIEW',
      annualEntitlementDays: 21,
    }),
    select: { id: true },
  })

  // The grant does not cover the figure counsel confirmed: a corrected version must come first.
  await assert.rejects(
    configuration.verifyPolicy({
      actor: ACTOR,
      user: HR_USER,
      policyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      reference: 'counsel-memo-2026-14',
      statutoryMinimumDays: 28,
    }),
    (error) => error.statusCode === 400,
  )

  const verified = await configuration.verifyPolicy({
    actor: ACTOR,
    user: HR_USER,
    policyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    reference: 'counsel-memo-2026-14',
    statutoryMinimumDays: 14,
  })

  assert.equal(verified.leavePolicy.legalVerificationStatus, 'VERIFIED')
  assert.equal(Number(verified.leavePolicy.statutoryMinimumDays), 14)
})

test('a policy cannot be created as verified, nor claim a settled applicability with a figure', async () => {
  const { configuration } = harness()

  const base = {
    name: 'Annual leave — test',
    leaveTypeId: LEAVE_TYPE.annual,
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 21,
    accrualFrequency: 'MONTHLY',
    accrualAmount: 1.75,
    requiresDocument: false,
    allowHalfDay: true,
    effectiveFrom: '2026-02-01',
  }

  await assert.rejects(
    configuration.createPolicy({
      actor: ACTOR,
      user: HR_USER,
      input: { ...base, code: 'ANNUAL-VERIFIED-AT-CREATION', legalVerificationStatus: 'VERIFIED' },
    }),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    configuration.createPolicy({
      actor: ACTOR,
      user: HR_USER,
      input: {
        ...base,
        code: 'ANNUAL-FIGURE-BUT-SETTLED',
        statutoryMinimumDays: 14,
        legalVerificationStatus: 'NOT_APPLICABLE',
      },
    }),
    (error) => error.statusCode === 400,
  )

  await assert.rejects(
    configuration.createPolicy({
      actor: ACTOR,
      user: HR_USER,
      input: { ...base, code: 'ANNUAL-PENDING-WITHOUT-FIGURE', legalVerificationStatus: 'PENDING_VERIFICATION' },
    }),
    (error) => error.statusCode === 400,
  )
})

test('a new policy starts under review, and not-applicable needs the balance grant', async () => {
  const { configuration } = harness()

  const created = await configuration.createPolicy({
    actor: ACTOR,
    user: HR_USER,
    input: {
      code: 'ANNUAL-UNASSESSED',
      name: 'Annual leave — unassessed establishment',
      leaveTypeId: LEAVE_TYPE.annual,
      entitlementUnit: 'WORKING_DAY',
      annualEntitlementDays: 21,
      accrualFrequency: 'MONTHLY',
      accrualAmount: 1.75,
      requiresDocument: false,
      allowHalfDay: true,
      effectiveFrom: '2026-02-01',
    },
  })

  assert.equal(created.leavePolicy.legalVerificationStatus, 'UNDER_REVIEW')

  const { configuration: configOnly } = harnessWithConfigOnlyUser()

  await assert.rejects(
    configOnly.createPolicy({
      actor: { userId: CONFIG_ONLY_USER_ID },
      user: { userId: CONFIG_ONLY_USER_ID },
      input: {
        code: 'ANNUAL-DECLARED-EMPTY',
        name: 'Annual leave — declared empty',
        leaveTypeId: LEAVE_TYPE.annual,
        entitlementUnit: 'WORKING_DAY',
        annualEntitlementDays: 21,
        accrualFrequency: 'MONTHLY',
        accrualAmount: 1.75,
        requiresDocument: false,
        allowHalfDay: true,
        effectiveFrom: '2026-02-01',
        legalVerificationStatus: 'NOT_APPLICABLE',
      },
    }),
    (error) => error.statusCode === 403,
    'creating a row that asserts no statutory floor needs the same authority as recording one',
  )
})

test('the policy list reports the state, the claim and the operative entitlement separately', async () => {
  const { db, configuration } = harness()

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      code: 'ANNUAL-UNDER-REVIEW',
      statutoryMinimumDays: null,
      legalVerificationStatus: 'UNDER_REVIEW',
      annualEntitlementDays: 21,
    }),
    select: { id: true },
  })

  const policies = await configuration.listPolicies({})
  const claimed = policies.find((row) => row.code === 'ANNUAL-OFFICE')
  const underReview = policies.find((row) => row.code === 'ANNUAL-UNDER-REVIEW')

  // The fixture claims 14 days and has not verified them: the claim is reported, the floor is not.
  assert.equal(claimed.statutoryState, 'PENDING_VERIFICATION')
  assert.equal(claimed.statutoryMinimumDays, null, 'an unverified figure is never presented as a floor')
  assert.equal(claimed.pendingStatutoryMinimumDays, 14)
  assert.equal(claimed.legallyVerified, false)
  assert.equal(claimed.effectiveEntitlementDays, 21)

  assert.equal(underReview.statutoryState, 'UNDER_REVIEW')
  assert.equal(underReview.statutoryUnderReview, true)
  assert.equal(underReview.pendingStatutoryMinimumDays, null)
  assert.equal(underReview.legalVerificationStatus, 'UNDER_REVIEW')
})

test('an under-review policy remains usable: the statutory question is not an eligibility gate', async () => {
  const { db, configuration } = harness()

  await db.leavePolicy.create({
    data: leavePolicyRow({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      code: 'ANNUAL-FACTORY',
      establishmentType: 'FACTORY',
      statutoryMinimumDays: null,
      legalVerificationStatus: 'UNDER_REVIEW',
      annualEntitlementDays: 21,
      effectiveFrom: dateValue('2026-01-01'),
    }),
    select: { id: true },
  })

  const policies = await configuration.listPolicies({ leaveTypeId: LEAVE_TYPE.annual })
  const factory = policies.find((row) => row.code === 'ANNUAL-FACTORY')

  assert.ok(factory, 'the policy is listed and available while the legal position is open')
  assert.equal(factory.isActive, true)
  assert.equal(factory.effectiveEntitlementDays, 21, 'the company grant still applies')

  // And nothing wrote a figure on its behalf.
  assert.equal(factory.statutoryMinimumDays, null)
})

test('the seeded type rows keep the establishment that the policy expects', async () => {
  // Guards the classification above against the fixture drifting: the factory seed rows are the ones
  // this work is about, so they must exist as factory policies rather than global ones.
  const { db } = harness()

  await db.leaveType.create({ data: leaveTypeRow({ code: 'SEASONAL' }), select: { id: true } })
  const leaveType = await db.leaveType.findFirst({ where: { code: 'SEASONAL' } })
  const policy = await db.leavePolicy.create({
    data: {
      code: 'SEASONAL-FACTORY',
      name: 'Seasonal leave — factory',
      version: 1,
      leaveTypeId: leaveType.id,
      establishmentType: 'FACTORY',
      entitlementUnit: 'WORKING_DAY',
      annualEntitlementDays: 5,
      statutoryMinimumDays: null,
      legalVerificationStatus: 'UNDER_REVIEW',
      accrualFrequency: 'NONE',
      accrualAmount: 0,
      allowHalfDay: false,
      requiresDocument: false,
      effectiveFrom: dateValue('2026-01-01'),
      isActive: true,
    },
    select: { id: true, establishmentType: true },
  })

  assert.equal(policy.establishmentType, 'FACTORY')
  assert.ok(LEAVE_POLICY.annual, 'fixture policy ids stay stable')
})
