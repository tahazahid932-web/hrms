import assert from 'node:assert/strict'
import test from 'node:test'
import { createFakeDb } from './support/fakeDb.js'
import { APPROVER, LEAVE_EMPLOYEE, USER, leaveEmployeeRow } from './support/leaveFixtures.js'
import { uuidFor } from './support/authorizationFixtures.js'
import { createApprovalEngine } from '../src/services/approvalEngine.service.js'
import { createAuditService } from '../src/services/audit.service.js'

/**
 * Approval engine (LM-6).
 *
 * Steps are sequential, approvals inside a step are parallel (`minApprovals`), an optional step with
 * nobody to act on it is skipped, a delegate inherits the approver's authority for the period of the
 * delegation, and an overdue request is escalated by evidence rather than by silent reassignment.
 */

const WORKFLOW_ID = uuidFor('workflow:engine')
const SUBJECT_ID = uuidFor('leave-application:engine')
const REQUESTER = uuidFor('user:engine-requester')
const SECOND_APPROVER = uuidFor('user:engine-second')

function workflowSeed() {
  const firstStep = {
    id: uuidFor('step:engine-1'),
    workflowId: WORKFLOW_ID,
    sequence: 1,
    name: 'Supervisor',
    approverType: 'USER',
    userId: APPROVER.head,
    roleId: null,
    permissionCode: null,
    minApprovals: 1,
    isOptional: false,
    slaHours: 24,
    canDelegate: true,
  }

  const secondStep = {
    id: uuidFor('step:engine-2'),
    workflowId: WORKFLOW_ID,
    sequence: 2,
    name: 'Two HR confirmations',
    approverType: 'ROLE',
    userId: null,
    roleId: APPROVER.roleId ?? uuidFor('role:engine-hr'),
    permissionCode: null,
    minApprovals: 2,
    isOptional: false,
    slaHours: 48,
    canDelegate: true,
  }

  return {
    steps: [firstStep, secondStep],
    seed: {
      employee: [leaveEmployeeRow()],
      approvalWorkflow: [
        {
          id: WORKFLOW_ID,
          code: 'LEAVE_APPLICATION_DEFAULT',
          name: 'Engine test workflow',
          module: 'LEAVE',
          subjectType: 'LEAVE_APPLICATION',
          version: 1,
          isActive: true,
        },
      ],
      approvalWorkflowStep: [firstStep, secondStep],
      userRoleAssignment: [
        { id: uuidFor('ura:engine-b'), userId: APPROVER.hr, roleId: secondStep.roleId, isActive: true },
        { id: uuidFor('ura:engine-c'), userId: SECOND_APPROVER, roleId: secondStep.roleId, isActive: true },
      ],
    },
  }
}

function harness({ seed = {}, now = '2026-12-21T09:00:00.000Z' } = {}) {
  const { seed: base, steps } = workflowSeed()
  const db = createFakeDb({ seed: { ...base, ...seed } })
  const engine = createApprovalEngine({
    getDb: () => db,
    auditService: createAuditService({ getDb: () => db }),
    now: () => new Date(now),
  })

  return { db, engine, steps }
}

async function openRequest(engine, db, { requesterEmployeeId = LEAVE_EMPLOYEE.standard } = {}) {
  const workflow = await engine.resolveWorkflow(db, { module: 'LEAVE', subjectType: 'LEAVE_APPLICATION' })
  return engine.submit(db, {
    workflow,
    subjectType: 'LEAVE_APPLICATION',
    subjectId: SUBJECT_ID,
    requestedByUserId: REQUESTER,
    summary: 'engine test',
    requesterEmployeeId,
  })
}

test('a step needs the configured number of distinct approvers before the request advances', async () => {
  const { db, engine } = harness()
  const { request } = await openRequest(engine, db)

  assert.equal(request.currentStepSequence, 1)

  const first = await engine.decide(db, {
    request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.head,
    decision: 'APPROVE',
    module: 'LEAVE',
  })

  assert.equal(first.outcome, 'ADVANCED')
  assert.equal(first.nextStepSequence, 2)

  const second = await engine.decide(db, {
    request: first.request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.hr,
    decision: 'APPROVE',
    module: 'LEAVE',
  })

  assert.equal(second.outcome, 'STEP_PENDING')
  assert.equal(second.approvals, 1)
  assert.equal(second.required, 2)

  // The same approver signing twice is refused, not recorded: one person is one signature.
  const stepTwoSteps = (await engine.load(db, { requestId: request.id })).steps
  await assert.rejects(
    () =>
      engine.decide(db, {
        request: second.request,
        steps: stepTwoSteps,
        requesterEmployeeId: LEAVE_EMPLOYEE.standard,
        actorUserId: APPROVER.hr,
        decision: 'APPROVE',
        module: 'LEAVE',
      }),
    (error) => {
      assert.equal(error.code, 'CONFLICT')
      assert.equal(error.details.step, 2)
      return true
    },
  )

  const stepTwoActions = (await db.approvalAction.findMany({ where: { approvalRequestId: request.id } })).filter(
    (action) => action.decision === 'APPROVE' && action.actorUserId === APPROVER.hr,
  )
  assert.equal(stepTwoActions.length, 1, 'the refused repeat wrote no second signature')

  const final = await engine.decide(db, {
    request: second.request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: SECOND_APPROVER,
    decision: 'APPROVE',
    module: 'LEAVE',
  })

  assert.equal(final.outcome, 'APPROVED')
  assert.equal(final.request.status, 'APPROVED')
  assert.ok(final.request.completedAt instanceof Date)
})

test('an optional step nobody can staff is skipped instead of blocking the request', async () => {
  const { db, engine, steps } = harness()
  const [first, second] = steps

  // The first step is optional and has no user recorded; the second is staffed.
  await db.approvalWorkflowStep.update({ where: { id: first.id }, data: { isOptional: true, userId: null } })

  const { request } = await openRequest(engine, db)

  assert.equal(request.currentStepSequence, second.sequence)
})

test('a mandatory step with no approver fails the submission rather than parking it', async () => {
  const { db, engine, steps } = harness()
  await db.approvalWorkflowStep.update({ where: { id: steps[1].id }, data: { isActive: false } })
  await db.userRoleAssignment.deleteMany({ where: {} })
  await db.approvalWorkflowStep.update({ where: { id: steps[0].id }, data: { userId: null, isOptional: false } })

  await assert.rejects(() => openRequest(engine, db), (error) => error.code === 'CONFLICT')
})

test('a delegate may act for an approver while the delegation is active, and the action says so', async () => {
  const { db, engine } = harness()
  const { request } = await openRequest(engine, db)

  await db.approvalDelegation.create({
    data: {
      fromUserId: APPROVER.head,
      toUserId: APPROVER.delegate,
      module: 'LEAVE',
      startsAt: new Date('2026-12-20T00:00:00.000Z'),
      endsAt: new Date('2026-12-27T00:00:00.000Z'),
      reason: 'annual leave for the supervisor',
      createdByUserId: USER.admin,
    },
  })

  const result = await engine.decide(db, {
    request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.delegate,
    decision: 'APPROVE',
    module: 'LEAVE',
  })

  assert.equal(result.outcome, 'ADVANCED')

  const action = await db.approvalAction.findFirst({ where: { approvalRequestId: request.id } })
  assert.equal(action.actorUserId, APPROVER.delegate)
  assert.equal(action.delegatedToUserId, APPROVER.delegate)
})

test('a delegate loses the authority once the delegation window closes', async () => {
  const { db, engine } = harness()
  const { request } = await openRequest(engine, db)

  await db.approvalDelegation.create({
    data: {
      fromUserId: APPROVER.head,
      toUserId: APPROVER.delegate,
      module: 'LEAVE',
      startsAt: new Date('2026-12-01T00:00:00.000Z'),
      endsAt: new Date('2026-12-10T00:00:00.000Z'),
      reason: 'expired delegation',
      createdByUserId: USER.admin,
    },
  })

  const loaded = await engine.load(db, { requestId: request.id })

  await assert.rejects(
    () =>
      engine.decide(db, {
        request,
        steps: loaded.steps,
        requesterEmployeeId: LEAVE_EMPLOYEE.standard,
        actorUserId: APPROVER.delegate,
        decision: 'APPROVE',
        module: 'LEAVE',
      }),
    (error) => error.code === 'FORBIDDEN',
  )
})

test('a rejection is terminal even when other approvers have not acted', async () => {
  const { db, engine } = harness()
  const { request } = await openRequest(engine, db)

  const rejected = await engine.decide(db, {
    request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.head,
    decision: 'REJECT',
    comment: 'coverage is not available',
    module: 'LEAVE',
  })

  assert.equal(rejected.outcome, 'REJECTED')
  assert.equal(rejected.request.status, 'REJECTED')

  const again = await engine.decide(db, {
    request: rejected.request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.head,
    decision: 'APPROVE',
    module: 'LEAVE',
  }).catch((error) => error)

  assert.equal(again.code, 'CONFLICT')
})

test('a return for changes keeps the request open at the same step', async () => {
  const { db, engine } = harness()
  const { request } = await openRequest(engine, db)

  const changes = await engine.decide(db, {
    request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.head,
    decision: 'REQUEST_CHANGES',
    comment: 'dates clash with the audit',
    module: 'LEAVE',
  })

  assert.equal(changes.outcome, 'CHANGES_REQUESTED')
  assert.equal(changes.request.status, 'IN_PROGRESS')
  assert.equal(changes.request.currentStepSequence, 1)
})

test('the deadline sweep records an escalation for each overdue request', async () => {
  const { db, engine } = harness()
  const { request } = await openRequest(engine, db)

  await db.approvalRequest.update({
    where: { id: request.id },
    data: { dueAt: new Date('2026-12-19T09:00:00.000Z') },
  })

  const swept = await engine.sweepDeadlines({ actor: { userId: USER.admin } })
  assert.equal(swept.swept, 1)
  assert.deepEqual(swept.requestIds, [request.id])

  const auditRows = await db.auditLog.findMany({ where: { action: 'ESCALATE' } })
  assert.equal(auditRows.length, 1)
  assert.equal(auditRows[0].module, 'LEAVE')

  // Idempotent in effect: the request is still open and unswept-again only if it is still overdue.
  const second = await engine.sweepDeadlines({})
  assert.equal(second.swept, 1)
})

test('two active workflows for one subject type are a configuration defect, not a coin flip', async () => {
  const { db, engine } = harness()
  await db.approvalWorkflow.create({
    data: {
      id: uuidFor('workflow:engine-second'),
      code: 'LEAVE_APPLICATION_ALT',
      name: 'Second active workflow',
      module: 'LEAVE',
      subjectType: 'LEAVE_APPLICATION',
      version: 1,
      isActive: true,
    },
  })

  await assert.rejects(
    () => engine.resolveWorkflow(db, { module: 'LEAVE', subjectType: 'LEAVE_APPLICATION' }),
    (error) => error.code === 'CONFLICT',
  )
})

test('a duplicate approval is refused with the signature already on file, and the step still waits', async () => {
  const { db, engine, steps: workflowSteps } = harness()
  // The step-one approver also holds the step-two role, so the same person is eligible at both steps.
  await db.userRoleAssignment.create({
    data: { id: uuidFor('ura:engine-head-hr'), userId: APPROVER.head, roleId: workflowSteps[1].roleId, isActive: true },
  })

  const { request } = await openRequest(engine, db)

  const first = await engine.decide(db, {
    request,
    steps: (await engine.load(db, { requestId: request.id })).steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.head,
    decision: 'APPROVE',
    module: 'LEAVE',
  })
  assert.equal(first.outcome, 'ADVANCED')

  const steps = (await engine.load(db, { requestId: request.id })).steps

  // The same person approving the *next* step is a different signature, not a duplicate.
  const second = await engine.decide(db, {
    request: first.request,
    steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.head,
    decision: 'APPROVE',
    module: 'LEAVE',
  })
  assert.equal(second.outcome, 'STEP_PENDING')
  assert.equal(second.approvals, 1)

  // A retried click, a stale tab, a double POST: same person, same step, same decision.
  for (const attempt of [1, 2]) {
    await assert.rejects(
      () =>
        engine.decide(db, {
          request: second.request,
          steps,
          requesterEmployeeId: LEAVE_EMPLOYEE.standard,
          actorUserId: APPROVER.head,
          decision: 'APPROVE',
          module: 'LEAVE',
        }),
      (error) => {
        assert.equal(error.code, 'CONFLICT', `attempt ${attempt}`)
        assert.equal(error.details.step, 2)
        assert.equal(error.details.actionId, second.actionId, 'the error names the signature already on file')
        return true
      },
    )
  }

  const signatures = await db.approvalAction.findMany({
    where: { approvalRequestId: request.id, actorUserId: APPROVER.head, decision: 'APPROVE' },
  })
  assert.equal(signatures.length, 2, 'one signature per step, and no second signature at step two')
  assert.deepEqual(
    signatures.map((action) => action.stepId).sort(),
    workflowSteps.map((step) => step.id).sort(),
  )

  // The step still needs a second, different person — a refusal must not move the count either way.
  const final = await engine.decide(db, {
    request: second.request,
    steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: SECOND_APPROVER,
    decision: 'APPROVE',
    module: 'LEAVE',
  })
  assert.equal(final.outcome, 'APPROVED')
})

test('notes may repeat where signatures may not: comments and change requests are not approvals', async () => {
  const { db, engine, steps: workflowSteps } = harness()
  // A two-person step keeps the request on the step while the same person writes several notes.
  await db.approvalWorkflowStep.update({ where: { id: workflowSteps[0].id }, data: { minApprovals: 2 } })

  const { request } = await openRequest(engine, db)
  const steps = (await engine.load(db, { requestId: request.id })).steps

  const note = (decision, comment) =>
    engine.decide(db, {
      request,
      steps,
      requesterEmployeeId: LEAVE_EMPLOYEE.standard,
      actorUserId: APPROVER.head,
      decision,
      comment,
      module: 'LEAVE',
    })

  await note('COMMENT', 'Checked the shift rota')
  await note('COMMENT', 'Second note: cover confirmed')

  // A change request leaves the request open at the same step; the approver may then approve.
  const changes = await note('REQUEST_CHANGES', 'Dates overlap a public holiday')
  assert.equal(changes.outcome, 'CHANGES_REQUESTED')

  const approved = await engine.decide(db, {
    request: changes.request,
    steps,
    requesterEmployeeId: LEAVE_EMPLOYEE.standard,
    actorUserId: APPROVER.head,
    decision: 'APPROVE',
    module: 'LEAVE',
  })
  assert.equal(approved.outcome, 'STEP_PENDING', 'the same person may approve after their own change request')
  assert.equal(approved.approvals, 1)

  // A note after approving is still a note: the guard covers signatures, not speech.
  const afterApproval = await note('COMMENT', 'Approved; payroll informed')
  assert.equal(afterApproval.outcome, 'RECORDED')

  const actions = await db.approvalAction.findMany({ where: { approvalRequestId: request.id } })
  assert.equal(actions.filter((action) => action.decision === 'COMMENT').length, 3, 'comments may repeat')
  assert.equal(actions.filter((action) => action.decision === 'REQUEST_CHANGES').length, 1)
  assert.equal(actions.filter((action) => action.decision === 'APPROVE').length, 1, 'exactly one signature')
})
