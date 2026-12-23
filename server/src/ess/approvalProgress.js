import { DECISION, REQUEST_STATUS } from '../services/approvalEngine.service.js'

/**
 * How far an approval request has moved, as the requester may see it.
 *
 * The approval engine keeps the evidence: `core_approval_request` carries the position and the
 * terminal status, `core_approval_workflow_step` the ordered steps, `core_approval_action` every
 * decision. This module turns those rows into one step list for the employee who raised the
 * request and nothing else — no approver name, no approver account id, no role. A step is the
 * unit of progress; who signed it is not part of the answer.
 *
 * The states are derived, never stored, and each one is a statement about the rows:
 *
 * - `approved` — the step collected `minApprovals` approvals, or the request completed.
 * - `rejected` — a `REJECT` decision was recorded against the step.
 * - `changes-requested` — the step asked for changes and the request has not moved on.
 * - `current` — the request is waiting at this step now.
 * - `pending` — a later step on a request that is still open.
 * - `not-reached` — the request ended before this step was decided.
 *
 * An optional step that the engine skipped because nobody could act on it leaves no row of its own,
 * so it appears as `approved`. The limitation is recorded in the ESS document rather than guessed
 * around here.
 */

export const STEP_STATE = Object.freeze({
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CHANGES_REQUESTED: 'changes-requested',
  CURRENT: 'current',
  PENDING: 'pending',
  NOT_REACHED: 'not-reached',
})

const TERMINAL_REQUEST_STATUSES = Object.freeze([
  REQUEST_STATUS.APPROVED,
  REQUEST_STATUS.REJECTED,
  REQUEST_STATUS.CANCELLED,
  REQUEST_STATUS.EXPIRED,
])

function requiredOf(step) {
  const min = Number(step?.minApprovals)
  return Number.isFinite(min) && min > 0 ? min : 1
}

function stateOf({
  approvals,
  required,
  rejected,
  changesRequested,
  isCurrent,
  isEarlier,
  terminal,
  completed,
}) {
  if (rejected) return STEP_STATE.REJECTED
  if (completed || approvals >= required) return STEP_STATE.APPROVED
  if (changesRequested) return STEP_STATE.CHANGES_REQUESTED
  if (isCurrent) return terminal ? STEP_STATE.NOT_REACHED : STEP_STATE.CURRENT
  if (isEarlier) return STEP_STATE.APPROVED
  return terminal ? STEP_STATE.NOT_REACHED : STEP_STATE.PENDING
}

/**
 * One entry per step, in workflow order.
 *
 * @param {{ steps?: object[], actions?: object[], request?: object|null }} input
 *   `steps` are workflow-step rows (`id`, `sequence`, `name`, `minApprovals`), `actions` are the
 *   decisions recorded against the request, and `request` carries `status` and
 *   `currentStepSequence`.
 * @returns {{ sequence: number, name: string|null, state: string, approvals: number, required: number }[]}
 */
export function describeApprovalSteps({ steps = [], actions = [], request = null } = {}) {
  if (!Array.isArray(steps) || steps.length === 0) return []

  const requestStatus = typeof request?.status === 'string' ? request.status : null
  const current = Number.isInteger(request?.currentStepSequence) ? request.currentStepSequence : null
  const terminal = TERMINAL_REQUEST_STATUSES.includes(requestStatus)
  const completed = requestStatus === REQUEST_STATUS.APPROVED
  const ordered = [...steps].sort((left, right) => left.sequence - right.sequence)

  return ordered.map((step) => {
    const decided = actions.filter((action) => action?.stepId === step.id)
    const required = requiredOf(step)
    const approvals = decided.filter((action) => action.decision === DECISION.APPROVE).length

    return {
      sequence: step.sequence,
      name: typeof step.name === 'string' && step.name !== '' ? step.name : null,
      state: stateOf({
        approvals,
        required,
        rejected: decided.some((action) => action.decision === DECISION.REJECT),
        changesRequested: decided.some((action) => action.decision === DECISION.REQUEST_CHANGES),
        isCurrent: current !== null && step.sequence === current,
        isEarlier: current !== null && step.sequence < current,
        terminal,
        completed,
      }),
      // Counts only: the names of the people who signed are not the requester's to read.
      approvals: Math.min(approvals, required),
      required,
    }
  })
}

/** The step the request is waiting at, or `null` when it is not waiting anywhere. */
export function currentApprovalStep(steps = []) {
  return steps.find((step) => step.state === STEP_STATE.CURRENT) ?? null
}

/** `{ done, total }` over the steps a request had to pass, for a one-line summary. */
export function approvalTotals(steps = []) {
  const closed = steps.filter(
    (step) => step.state === STEP_STATE.APPROVED || step.state === STEP_STATE.REJECTED,
  ).length

  return { done: closed, total: steps.length }
}
