import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'
import { createAuditService } from './audit.service.js'
import { createLeaveAudit } from './leaveAudit.js'

/**
 * Approval engine (LM-6).
 *
 * The module is deliberately generic: a leave request is one `ApprovalSubjectType`, and everything
 * that decides *who* approves comes from `core_approval_workflow` and its steps. Three facts shape
 * the implementation:
 *
 * 1. **There is no `core_approver_route_rule` table in this schema.** Routing is therefore
 *    resolved as "the single active workflow for this subject type", and a second active version is
 *    a configuration defect that fails closed rather than picking one arbitrarily. The document
 *    that described a route-rule table is ahead of the schema; this module is where that gap is
 *    visible, and it is called out in the leave documentation.
 * 2. **Steps are sequential and approvals inside a step are parallel.** A step completes when
 *    `minApprovals` distinct users have approved. A step with no eligible approver is skipped when
 *    it is `isOptional`, and blocks otherwise — an approval nobody can give must not look approved.
 * 3. **Nothing is deleted.** A decision is an `ApprovalAction` row; the request row only carries
 *    the current position and the terminal status.
 */

export const REQUEST_STATUS = Object.freeze({
  PENDING: 'PENDING',
  IN_PROGRESS: 'IN_PROGRESS',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
})

export const DECISION = Object.freeze({
  APPROVE: 'APPROVE',
  REJECT: 'REJECT',
  REQUEST_CHANGES: 'REQUEST_CHANGES',
  DELEGATE: 'DELEGATE',
  COMMENT: 'COMMENT',
})

const OPEN_STATUSES = Object.freeze([REQUEST_STATUS.PENDING, REQUEST_STATUS.IN_PROGRESS])

const WORKFLOW_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  module: true,
  subjectType: true,
  version: true,
  isActive: true,
})

const STEP_SELECT = Object.freeze({
  id: true,
  workflowId: true,
  sequence: true,
  name: true,
  approverType: true,
  roleId: true,
  userId: true,
  permissionCode: true,
  minApprovals: true,
  isOptional: true,
  slaHours: true,
  canDelegate: true,
})

/** Steps are fetched separately: a step is its own table, and an ordered list is easier to trust. */
async function stepsOf(db, workflowIds) {
  if (workflowIds.length === 0) return []

  return db.approvalWorkflowStep.findMany({
    where: { workflowId: { in: workflowIds } },
    orderBy: { sequence: 'asc' },
    select: STEP_SELECT,
  })
}

const REQUEST_SELECT = Object.freeze({
  id: true,
  workflowId: true,
  subjectType: true,
  subjectId: true,
  requestedByUserId: true,
  status: true,
  currentStepSequence: true,
  submittedAt: true,
  dueAt: true,
  completedAt: true,
  summary: true,
})

export function createApprovalEngine({
  getDb = getPrismaClient,
  auditService = createAuditService(),
  now = () => new Date(),
} = {}) {
  const audit = createLeaveAudit(auditService)
  /**
   * Resolve the workflow a subject type uses.
   *
   * An explicit `workflowCode` wins (a test or a migration tool may need it); otherwise exactly one
   * active workflow must exist for `(module, subjectType)`.
   */
  async function resolveWorkflow(db, { module, subjectType, workflowCode = null }) {
    const workflows = await db.approvalWorkflow.findMany({
      where: {
        subjectType,
        isActive: true,
        ...(workflowCode === null ? { module } : { code: workflowCode }),
      },
      select: WORKFLOW_SELECT,
    })

    const steps = await stepsOf(db, workflows.map((workflow) => workflow.id))
    const active = workflows
      .filter((workflow) => workflow.isActive !== false)
      .map((workflow) => ({
        ...workflow,
        steps: steps.filter((step) => step.workflowId === workflow.id),
      }))

    if (active.length === 0) {
      throw new ConflictError(
        `No active approval workflow is configured for ${subjectType}`,
        { subjectType },
      )
    }

    if (active.length > 1) {
      throw new ConflictError(
        `More than one active approval workflow exists for ${subjectType}`,
        { subjectType, codes: active.map((workflow) => `${workflow.code}@${workflow.version}`) },
      )
    }

    const workflow = active[0]

    if (workflow.steps.length === 0) {
      throw new ConflictError(`Approval workflow ${workflow.code} has no steps`, { workflowId: workflow.id })
    }

    return workflow
  }

  /** Every user who currently holds a role, for a role-based step. */
  async function usersWithRole(db, roleId) {
    const assignments = await db.userRoleAssignment.findMany({
      where: { roleId, isActive: true },
      select: { userId: true },
    })

    return [...new Set(assignments.map((row) => row.userId))]
  }

  async function usersWithPermission(db, permissionCode) {
    const permissions = await db.permission.findMany({
      where: { code: permissionCode },
      select: { id: true },
    })

    if (permissions.length === 0) return []

    const rolePermissions = await db.rolePermission.findMany({
      where: { permissionId: { in: permissions.map((permission) => permission.id) } },
      select: { roleId: true },
    })

    const roleIds = [...new Set(rolePermissions.map((row) => row.roleId))]
    if (roleIds.length === 0) return []

    const assignments = await db.userRoleAssignment.findMany({
      where: { roleId: { in: roleIds }, isActive: true },
      select: { userId: true },
    })

    return [...new Set(assignments.map((row) => row.userId))]
  }

  async function userIdOfEmployee(db, employeeId) {
    if (employeeId === null || employeeId === undefined) return null

    const employee = await db.employee.findFirst({ where: { id: employeeId }, select: { userId: true } })

    return employee?.userId ?? null
  }

  /**
   * Who may act on a step.
   *
   * The list is the union of the step's own rule and any active delegation *to* that person, which
   * is how a delegate inherits the approver's authority without the request changing shape.
   */
  async function eligibleApprovers(db, { step, requesterEmployeeId = null }) {
    const ids = new Set()

    switch (step.approverType) {
      case 'USER':
        if (step.userId) ids.add(step.userId)
        break
      case 'ROLE':
        if (step.roleId) for (const id of await usersWithRole(db, step.roleId)) ids.add(id)
        break
      case 'PERMISSION':
        if (step.permissionCode) for (const id of await usersWithPermission(db, step.permissionCode)) ids.add(id)
        break
      case 'DEPARTMENT_HEAD': {
        if (requesterEmployeeId !== null) {
          const employee = await db.employee.findFirst({
            where: { id: requesterEmployeeId },
            select: { department: { select: { headEmployeeId: true } } },
          })
          const headUser = await userIdOfEmployee(db, employee?.department?.headEmployeeId ?? null)
          if (headUser !== null) ids.add(headUser)
        }
        break
      }
      case 'MANAGER_OF_REQUESTER': {
        if (requesterEmployeeId !== null) {
          const employee = await db.employee.findFirst({
            where: { id: requesterEmployeeId },
            select: { managerEmployeeId: true },
          })
          const managerUser = await userIdOfEmployee(db, employee?.managerEmployeeId ?? null)
          if (managerUser !== null) ids.add(managerUser)
        }
        break
      }
      default:
        throw new Error(`Unknown approver type ${step.approverType}`)
    }

    return [...ids]
  }

  /** Whether `actorUserId` can act on the request's current step. */
  async function authorization(db, { request, step, actorUserId, module = null }) {
    if (step === null || step === undefined) {
      throw new ConflictError('The approval request has no open step', { requestId: request.id })
    }

    // Nobody decides their own request. The requester's account may hold the permission a step
    // names — an HR administrator taking leave is the ordinary case — and a delegation may point at
    // them too. Neither makes them an approver of themselves, so this check precedes both, because
    // a grant cannot express it and a delegation must not be able to introduce it.
    const requesterUserId = await userIdOfEmployee(db, request.requesterEmployeeId ?? null)

    if (requesterUserId !== null && requesterUserId === actorUserId) {
      return { allowed: false, delegatedFromUserId: null, selfApproval: true }
    }

    const approvers = await eligibleApprovers(db, {
      step,
      requesterEmployeeId: request.requesterEmployeeId ?? null,
    })

    // Acting for someone: an active delegation makes the delegate an approver for this step.
    const delegations = await db.approvalDelegation.findMany({
      where: {
        toUserId: actorUserId,
        startsAt: { lte: now() },
        endsAt: { gte: now() },
        ...(module === null ? {} : { OR: [{ module: null }, { module }] }),
      },
      select: { fromUserId: true },
    })

    const delegatedFrom = delegations.map((row) => row.fromUserId).filter((userId) => approvers.includes(userId))

    if (approvers.includes(actorUserId)) {
      return { allowed: true, delegatedFromUserId: null }
    }

    if (delegatedFrom.length > 0) {
      return { allowed: true, delegatedFromUserId: delegatedFrom[0] }
    }

    return { allowed: false, delegatedFromUserId: null }
  }

  /**
   * Create the request for a submitted subject.
   *
   * The first step is current. `dueAt` is computed from the step's SLA so the escalation sweep has
   * something to compare against.
   */
  async function submit(db, { workflow, subjectType, subjectId, requestedByUserId, summary = null, requesterEmployeeId = null }) {
    // The first step may be optional and unstaffed (a department head nobody has recorded). Opening
    // the request would then park it at a step no one can act on, so the first *actionable* step is
    // resolved before the row is written.
    const initial = await nextStep(db, {
      steps: workflow.steps,
      fromSequence: workflow.steps[0].sequence,
      requesterEmployeeId,
      requestId: subjectId,
    })

    if (initial.step === null) {
      throw new ConflictError(
        `Approval workflow ${workflow.code} has no step with an eligible approver`,
        { workflowId: workflow.id },
      )
    }

    const dueAt = initial.step.slaHours ? new Date(now().getTime() + initial.step.slaHours * 3_600_000) : null

    const request = await db.approvalRequest.create({
      data: {
        workflowId: workflow.id,
        subjectType,
        subjectId,
        requestedByUserId,
        status: REQUEST_STATUS.PENDING,
        currentStepSequence: initial.sequence,
        dueAt,
        summary,
      },
      select: REQUEST_SELECT,
    })

    await audit.record(
      {
        actorUserId: requestedByUserId,
        module: workflow.module,
        action: 'approval.request.submitted',
        entityType: 'core_approval_request',
        entityId: request.id,
        summary,
        metadata: { subjectType, subjectId, workflow: `${workflow.code}@${workflow.version}` },
      },
      { db },
    )

    return { request, firstStepId: initial.step.id, requesterEmployeeId }
  }

  /** Load a request with its workflow steps and the requester's employee record. */
  async function load(db, { requestId }) {
    const request = await db.approvalRequest.findFirst({
      where: { id: requestId },
      select: {
        ...REQUEST_SELECT,
        actions: {
          select: {
            id: true,
            stepId: true,
            actorUserId: true,
            decision: true,
            comment: true,
            delegatedToUserId: true,
            actedAt: true,
          },
          orderBy: { actedAt: 'asc' },
        },
      },
    })

    if (request === null || request === undefined) throw new NotFoundError('Approval request not found')

    const [workflow] = await db.approvalWorkflow.findMany({
      where: { id: request.workflowId },
      select: WORKFLOW_SELECT,
    })

    const steps = await stepsOf(db, [request.workflowId])

    if (workflow === undefined) throw new NotFoundError('Approval workflow not found')

    const requesterEmployee = await db.employee.findFirst({
      where: { userId: request.requestedByUserId },
      select: { id: true },
    })

    return {
      request: { ...request, workflow: { ...workflow, steps } },
      steps,
      requesterEmployeeId: requesterEmployee?.id ?? null,
    }
  }

  function stepAt(steps, sequence) {
    return steps.find((step) => step.sequence === sequence) ?? null
  }

  /**
   * Advance past steps nobody has to act on.
   *
   * A step is skipped only when it is optional *and* has no eligible approver. A mandatory step
   * with no approver is a configuration defect and stops the request with a conflict, which is
   * safer than an approval granted by silence.
   */
  async function nextStep(db, { steps, fromSequence, requesterEmployeeId, requestId }) {
    let sequence = fromSequence

    while (sequence !== null) {
      const step = stepAt(steps, sequence)

      if (step === null || step === undefined) return { step: null, sequence: null }

      const approvers = await eligibleApprovers(db, { step, requesterEmployeeId })

      if (approvers.length === 0) {
        if (step.isOptional) {
          const later = steps.find((candidate) => candidate.sequence > step.sequence)
          sequence = later === undefined ? null : later.sequence
          continue
        }

        throw new ConflictError(
          `Approval step ${step.sequence} has no eligible approver; the request cannot proceed`,
          { requestId, stepId: step.id },
        )
      }

      return { step, sequence: step.sequence }
    }

    return { step: null, sequence: null }
  }

  function approvalsAt(actions, stepId) {
    return new Set(
      actions
        .filter((action) => action.stepId === stepId && action.decision === DECISION.APPROVE)
        .map((action) => action.actorUserId),
    )
  }

  /**
   * Record one decision.
   *
   * `REQUEST_CHANGES` keeps the request open at the same step: the subject is expected to be edited
   * and resubmitted, and the action stays as evidence of why. `DELEGATE` is a comment for the
   * audit trail; the actual authority comes from `approval_delegation`.
   *
   * A second `APPROVE` at the same step by the same person is refused. `approvalsAt` already counts
   * distinct actors, so a repeat never moved the count — but it still wrote a second signature row,
   * and an approval log in which one person appears twice reads as two approvals to anyone auditing
   * it. Comments, change requests and delegations may repeat: they are notes, not signatures. This
   * check is inside the caller's transaction, so the lost-update it closes depends on the request
   * row being locked (`FOR UPDATE`) by the caller; the partial unique index that would also enforce
   * it in PostgreSQL is described in the leave documentation §12.3, not created here.
   */
  async function decide(db, { request, steps, requesterEmployeeId, actorUserId, decision, comment = null, module }) {
    if (!OPEN_STATUSES.includes(request.status)) {
      throw new ConflictError(`The approval request is already ${request.status}`, { requestId: request.id })
    }

    const step = stepAt(steps, request.currentStepSequence)

    let delegatedFromUserId = null

    if (decision !== DECISION.COMMENT && decision !== DECISION.DELEGATE) {
      const allowed = await authorization(db, {
        request: { ...request, requesterEmployeeId },
        step,
        actorUserId,
        module,
      })

      if (!allowed.allowed) {
        throw new ForbiddenError(
          allowed.selfApproval === true
            ? 'A requester may not decide their own request'
            : 'Not an approver for the current step',
        )
      }
      delegatedFromUserId = allowed.delegatedFromUserId
    }

    if (decision === DECISION.APPROVE) {
      const prior = await db.approvalAction.findFirst({
        where: {
          approvalRequestId: request.id,
          stepId: step.id,
          actorUserId,
          decision: DECISION.APPROVE,
        },
        select: { id: true, actedAt: true },
      })

      if (prior !== null && prior !== undefined) {
        throw new ConflictError('You have already approved this step', {
          requestId: request.id,
          step: step.sequence,
          actionId: prior.id,
          actedAt: prior.actedAt,
        })
      }
    }

    const action = await db.approvalAction.create({
      data: {
        approvalRequestId: request.id,
        stepId: step.id,
        actorUserId,
        decision,
        comment,
        // Recorded when the actor is standing in for an approver, so the signature is auditable.
        delegatedToUserId: delegatedFromUserId === null ? null : actorUserId,
      },
      select: { id: true, decision: true, actedAt: true },
    })

    const actions = await db.approvalAction.findMany({
      where: { approvalRequestId: request.id },
      select: { stepId: true, actorUserId: true, decision: true },
    })

    if (decision === DECISION.REJECT) {
      const rejected = await db.approvalRequest.update({
        where: { id: request.id },
        data: { status: REQUEST_STATUS.REJECTED, completedAt: now(), currentStepSequence: null },
        select: REQUEST_SELECT,
      })

      await audit.record(
        {
          actorUserId,
          module,
          action: 'approval.request.rejected',
          entityType: 'core_approval_request',
          entityId: request.id,
          summary: comment ?? 'Rejected',
          metadata: { step: step.sequence },
        },
        { db },
      )

      return { request: rejected, outcome: 'REJECTED', actionId: action.id, stepSequence: step.sequence }
    }

    if (decision === DECISION.REQUEST_CHANGES) {
      const updated = await db.approvalRequest.update({
        where: { id: request.id },
        data: { status: REQUEST_STATUS.IN_PROGRESS },
        select: REQUEST_SELECT,
      })

      await audit.record(
        {
          actorUserId,
          module,
          action: 'approval.request.changes_requested',
          entityType: 'core_approval_request',
          entityId: request.id,
          summary: comment ?? 'Changes requested',
          metadata: { step: step.sequence },
        },
        { db },
      )

      return { request: updated, outcome: 'CHANGES_REQUESTED', actionId: action.id, stepSequence: step.sequence }
    }

    if (decision !== DECISION.APPROVE) {
      return { request, outcome: 'RECORDED', actionId: action.id, stepSequence: step.sequence }
    }

    const approvals = approvalsAt(actions, step.id)

    if (approvals.size < Number(step.minApprovals)) {
      const updated = await db.approvalRequest.update({
        where: { id: request.id },
        data: { status: REQUEST_STATUS.IN_PROGRESS },
        select: REQUEST_SELECT,
      })

      await audit.record(
        {
          actorUserId,
          module,
          action: 'approval.step.approved',
          entityType: 'core_approval_request',
          entityId: request.id,
          summary: `Step ${step.sequence} approved (${approvals.size}/${step.minApprovals})`,
          metadata: { step: step.sequence },
        },
        { db },
      )

      return {
        request: updated,
        outcome: 'STEP_PENDING',
        actionId: action.id,
        stepSequence: step.sequence,
        approvals: approvals.size,
        required: Number(step.minApprovals),
      }
    }

    const next = await nextStep(db, {
      steps,
      fromSequence: steps.find((candidate) => candidate.sequence > step.sequence)?.sequence ?? null,
      requesterEmployeeId,
      requestId: request.id,
    })

    const dueAt = next.step?.slaHours ? new Date(now().getTime() + next.step.slaHours * 3_600_000) : null

    const updated = await db.approvalRequest.update({
      where: { id: request.id },
      data: {
        status: next.step === null ? REQUEST_STATUS.APPROVED : REQUEST_STATUS.IN_PROGRESS,
        currentStepSequence: next.sequence,
        completedAt: next.step === null ? now() : null,
        dueAt,
      },
      select: REQUEST_SELECT,
    })

    await audit.record(
      {
        actorUserId,
        module,
        action: next.step === null ? 'approval.request.approved' : 'approval.step.advanced',
        entityType: 'core_approval_request',
        entityId: request.id,
        summary: next.step === null ? 'Request approved' : `Advanced to step ${next.sequence}`,
        metadata: { step: step.sequence, next: next.sequence },
      },
      { db },
    )

    return {
      request: updated,
      outcome: next.step === null ? 'APPROVED' : 'ADVANCED',
      actionId: action.id,
      stepSequence: step.sequence,
      nextStepSequence: next.sequence,
    }
  }

  /** Withdraw: the requester (or an administrator) closes an open request. */
  async function cancel(db, { requestId, actorUserId, module, reason }) {
    const request = await db.approvalRequest.findFirst({ where: { id: requestId }, select: REQUEST_SELECT })

    if (request === null || request === undefined) throw new NotFoundError('Approval request not found')
    if (!OPEN_STATUSES.includes(request.status)) {
      throw new ConflictError(`The approval request is already ${request.status}`, { requestId })
    }

    const updated = await db.approvalRequest.update({
      where: { id: requestId },
      data: { status: REQUEST_STATUS.CANCELLED, completedAt: now(), currentStepSequence: null },
      select: REQUEST_SELECT,
    })

    await audit.record(
      {
        actorUserId,
        module,
        action: 'approval.request.cancelled',
        entityType: 'core_approval_request',
        entityId: requestId,
        summary: reason ?? 'Request withdrawn',
      },
      { db },
    )

    return updated
  }

  /**
   * Escalation sweep (LD-19).
   *
   * A request past `due_at` is escalated by *logging and flagging*, not by silently reassigning:
   * an automatic reassignment would grant authority nobody configured. Each sweep writes one audit
   * row per overdue request, so a daily job produces a readable trail.
   */
  async function sweepDeadlines({ actor = null, module = null } = {}) {
    const db = getDb()
    const overdue = await db.approvalRequest.findMany({
      where: {
        status: { in: OPEN_STATUSES },
        dueAt: { lt: now() },
      },
      select: { id: true, subjectType: true, subjectId: true, dueAt: true, currentStepSequence: true },
    })

    for (const request of overdue) {
      await audit.record(
        {
          actorUserId: actor?.userId ?? null,
          module: module ?? 'LEAVE',
          action: 'approval.request.escalated',
          entityType: 'core_approval_request',
          entityId: request.id,
          summary: `Approval overdue since ${request.dueAt.toISOString()}`,
          metadata: { subjectType: request.subjectType, subjectId: request.subjectId, step: request.currentStepSequence },
        },
        { db },
      )
    }

    return { swept: overdue.length, requestIds: overdue.map((request) => request.id) }
  }

  return {
    resolveWorkflow,
    eligibleApprovers,
    authorization,
    submit,
    load,
    decide,
    cancel,
    sweepDeadlines,
    stepAt,
  }
}

export const approvalEngine = createApprovalEngine()
export default approvalEngine
