import { leaveService } from '../services/leave.service.js'
import { leaveConfigurationService } from '../services/leaveConfiguration.service.js'
import { leaveAccrualService } from '../services/leaveAccrual.service.js'
import { leaveReportService } from '../services/leaveReport.service.js'
import { leaveAttendanceService } from '../services/leaveAttendance.service.js'
import {
  validateLeaveAccrualRunPayload,
  validateLeaveAdjustmentPayload,
  validateLeaveCancellationPayload,
  validateLeaveDecisionPayload,
  validateLeaveListQuery,
  validateLeaveOverridePayload,
  validateLeaveOpeningBalancePayload,
  validateLeavePolicyPayload,
  validateLeavePolicyVerificationPayload,
  validateLeavePreviewPayload,
  validateLeaveQueueQuery,
  validateLeaveRequestPayload,
  validateLeaveStatutoryAssessmentPayload,
  validateLeaveTypePayload,
} from '../validation/leave.validation.js'
import { handle } from './handle.js'

/**
 * Leave controller.
 *
 * The actor always comes from `req.auth`; the employee always comes from `req.selfEmployee` for
 * self-service routes and from a validated body/query field for administrative routes, where the
 * service proves scope with `canAccessEmployee`. No handler accepts an actor from the request body.
 */
export function createLeaveController({
  service = leaveService,
  configuration = leaveConfigurationService,
  accrual = leaveAccrualService,
  reports = leaveReportService,
  attendance = leaveAttendanceService,
} = {}) {
  function actorOf(req) {
    return {
      userId: req.auth.user.id,
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    }
  }

  /** The authenticated principal. Scope is proved in the service against this user id. */
  function userOf(req) {
    return { userId: req.auth.user.id }
  }

  function listOptions(query) {
    const parsed = validateLeaveListQuery(query)

    // `parseListQuery` nests the validated filters; reading them off the root silently dropped
    // every filter the client sent, so they are spread from `filters` explicitly.
    //
    // The range members are `null` when the client bounded only one end, or neither. They are
    // omitted rather than passed on, so nothing downstream has to decide what a null date means.
    return {
      ...parsed.filters,
      ...(parsed.range.from === null ? {} : { from: parsed.range.from }),
      ...(parsed.range.to === null ? {} : { to: parsed.range.to }),
      page: parsed.page,
      pageSize: parsed.pageSize,
    }
  }

  return {
    // --- self-service ------------------------------------------------------------------

    myBalances: handle(async (req, res) => {
      const statement = await reports.balanceStatement({
        user: userOf(req),
        selfEmployeeId: req.selfEmployee.id,
        employeeId: req.selfEmployee.id,
        periodYear: req.query.periodYear ?? new Date().getUTCFullYear(),
        page: req.query.page,
        pageSize: req.query.pageSize,
      })
      res.status(200).json({ success: true, data: statement })
    }),

    myRequests: handle(async (req, res) => {
      const result = await service.listMine({ employeeId: req.selfEmployee.id, query: listOptions(req.query) })
      res.status(200).json({ success: true, ...result })
    }),

    myRequest: handle(async (req, res) => {
      const result = await service.get({
        user: { userId: req.auth.user.id, employeeId: req.selfEmployee.id },
        applicationId: req.params.id,
      })
      res.status(200).json({ success: true, data: result.application })
    }),

    preview: handle(async (req, res) => {
      const { values, portions } = validateLeavePreviewPayload(req.body)

      const result = await service.preview({
        employeeId: req.selfEmployee.id,
        input: {
          leaveTypeId: values.leaveTypeId,
          startDate: values.startDate.toISOString().slice(0, 10),
          endDate: values.endDate.toISOString().slice(0, 10),
          portions,
        },
      })

      res.status(200).json({ success: true, data: result })
    }),

    createRequest: handle(async (req, res) => {
      const { values, dates, portions } = validateLeaveRequestPayload(req.body)

      const result = await service.create({
        employeeId: req.selfEmployee.id,
        actor: actorOf(req),
        input: {
          leaveTypeId: values.leaveTypeId,
          startDate: dates.startDate,
          endDate: dates.endDate,
          reason: values.reason,
          contactDuringLeave: values.contactDuringLeave,
          handoverToEmployeeId: values.handoverToEmployeeId,
          documentAttachmentId: values.documentAttachmentId,
          portions,
        },
      })

      res.status(201).json({ success: true, data: result })
    }),

    updateRequest: handle(async (req, res) => {
      const { values, dates, portions } = validateLeaveRequestPayload(req.body, { partial: true })

      const result = await service.update({
        employeeId: req.selfEmployee.id,
        actor: actorOf(req),
        applicationId: req.params.id,
        input: {
          ...(values.leaveTypeId === undefined ? {} : { leaveTypeId: values.leaveTypeId }),
          ...(dates.startDate === undefined ? {} : { startDate: dates.startDate }),
          ...(dates.endDate === undefined ? {} : { endDate: dates.endDate }),
          ...(values.reason === undefined ? {} : { reason: values.reason }),
          ...(values.contactDuringLeave === undefined ? {} : { contactDuringLeave: values.contactDuringLeave }),
          ...(values.handoverToEmployeeId === undefined ? {} : { handoverToEmployeeId: values.handoverToEmployeeId }),
          ...(values.documentAttachmentId === undefined ? {} : { documentAttachmentId: values.documentAttachmentId }),
          ...(req.body.days === undefined ? {} : { portions }),
        },
      })

      res.status(200).json({ success: true, data: result })
    }),

    submit: handle(async (req, res) => {
      const result = await service.submit({
        employeeId: req.selfEmployee.id,
        actor: actorOf(req),
        applicationId: req.params.id,
      })
      res.status(200).json({ success: true, data: result })
    }),

    withdraw: handle(async (req, res) => {
      const { reason } = req.body ?? {}
      const result = await service.withdraw({
        employeeId: req.selfEmployee.id,
        actor: actorOf(req),
        applicationId: req.params.id,
        reason: reason ?? null,
      })
      res.status(200).json({ success: true, data: result.application })
    }),

    // --- administration ----------------------------------------------------------------

    listTypes: handle(async (req, res) => {
      const types = await configuration.listTypes({ activeOnly: req.query.activeOnly === 'true' })
      res.status(200).json({ success: true, data: types })
    }),

    createType: handle(async (req, res) => {
      const result = await configuration.createType({ actor: actorOf(req), input: validateLeaveTypePayload(req.body) })
      res.status(201).json({ success: true, data: result.leaveType })
    }),

    updateType: handle(async (req, res) => {
      const result = await configuration.updateType({
        actor: actorOf(req),
        leaveTypeId: req.params.id,
        input: validateLeaveTypePayload(req.body, { partial: true }),
      })
      res.status(200).json({ success: true, data: result.leaveType })
    }),

    listPolicies: handle(async (req, res) => {
      const policies = await configuration.listPolicies({ leaveTypeId: req.query.leaveTypeId ?? null })
      res.status(200).json({ success: true, data: policies })
    }),

    createPolicy: handle(async (req, res) => {
      const values = validateLeavePolicyPayload(req.body)
      configuration.assertAccrualShape(values)
      // `user` is only consulted when the request asks to record the policy as NOT_APPLICABLE, which is
      // a legal finding and needs both administrator permissions (checked in the service).
      const result = await configuration.createPolicy({ actor: actorOf(req), user: userOf(req), input: values })
      res.status(201).json({ success: true, data: result.leavePolicy })
    }),

    recordStatutoryAssessment: handle(async (req, res) => {
      const values = validateLeaveStatutoryAssessmentPayload(req.body)
      const result = await configuration.recordStatutoryAssessment({
        actor: actorOf(req),
        user: userOf(req),
        policyId: req.params.id,
        status: values.status,
        note: values.note,
      })
      res.status(200).json({ success: true, data: result.leavePolicy, meta: { changed: result.changed } })
    }),

    verifyPolicy: handle(async (req, res) => {
      const values = validateLeavePolicyVerificationPayload(req.body)
      const result = await configuration.verifyPolicy({
        actor: actorOf(req),
        user: userOf(req),
        policyId: req.params.id,
        reference: values.reference,
        note: values.note ?? null,
        statutoryMinimumDays: values.statutoryMinimumDays ?? null,
      })
      res.status(200).json({ success: true, data: result.leavePolicy })
    }),

    assignOverride: handle(async (req, res) => {
      const result = await configuration.assignOverride({
        actor: actorOf(req),
        input: validateLeaveOverridePayload(req.body),
      })
      res.status(201).json({ success: true, data: result.override })
    }),

    seed: handle(async (req, res) => {
      const result = await configuration.seedDefaults({ actor: actorOf(req) })
      res.status(200).json({ success: true, data: result })
    }),

    list: handle(async (req, res) => {
      const result = await service.list({
        user: { userId: req.auth.user.id },
        query: listOptions(req.query),
      })
      res.status(200).json({ success: true, ...result })
    }),

    queue: handle(async (req, res) => {
      const query = validateLeaveQueueQuery(req.query)
      const result = await service.pendingFor({
        user: userOf(req),
        limit: query.limit ?? null,
        cursor: query.cursor ?? null,
      })
      res.status(200).json({ success: true, ...result })
    }),

    detail: handle(async (req, res) => {
      const result = await service.get({ user: { userId: req.auth.user.id }, applicationId: req.params.id })
      res.status(200).json({ success: true, data: result.application })
    }),

    approve: handle(async (req, res) => {
      const { comment = null } = validateLeaveDecisionPayload({ decision: 'APPROVE', ...req.body })
      const result = await service.approve({
        applicationId: req.params.id,
        user: userOf(req),
        actor: actorOf(req),
        comment,
      })
      res.status(200).json({ success: true, data: result })
    }),

    reject: handle(async (req, res) => {
      const { comment } = validateLeaveDecisionPayload({ decision: 'REJECT', ...req.body })
      const result = await service.reject({
        applicationId: req.params.id,
        user: userOf(req),
        actor: actorOf(req),
        comment,
      })
      res.status(200).json({ success: true, data: result })
    }),

    requestChanges: handle(async (req, res) => {
      const { comment } = validateLeaveDecisionPayload({ decision: 'REQUEST_CHANGES', ...req.body })
      const result = await service.requestChanges({
        applicationId: req.params.id,
        user: userOf(req),
        actor: actorOf(req),
        comment,
      })
      res.status(200).json({ success: true, data: result })
    }),

    cancel: handle(async (req, res) => {
      const { reason } = validateLeaveCancellationPayload(req.body)
      const result = await service.cancel({
        user: userOf(req),
        actor: actorOf(req),
        applicationId: req.params.id,
        reason,
      })
      res.status(200).json({ success: true, data: result.application })
    }),

    balance: handle(async (req, res) => {
      const statement = await reports.balanceStatement({
        user: userOf(req),
        employeeId: req.params.employeeId,
        periodYear: req.query.periodYear ?? new Date().getUTCFullYear(),
        page: req.query.page,
        pageSize: req.query.pageSize,
      })
      res.status(200).json({ success: true, data: statement })
    }),

    adjust: handle(async (req, res) => {
      const values = validateLeaveAdjustmentPayload(req.body)
      const result = await accrual.adjustBalance({ user: userOf(req), actor: actorOf(req), ...values })
      res.status(200).json({ success: true, data: result })
    }),

    openingBalance: handle(async (req, res) => {
      const values = validateLeaveOpeningBalancePayload(req.body)
      const result = await accrual.recordOpeningBalance({ user: userOf(req), actor: actorOf(req), ...values })
      res.status(201).json({ success: true, data: result })
    }),

    runAccrual: handle(async (req, res) => {
      const values = validateLeaveAccrualRunPayload(req.body)
      const result = await accrual.runMonthlyAccrual({ user: userOf(req), actor: actorOf(req), ...values })
      res.status(200).json({ success: true, data: result })
    }),

    runCarryForward: handle(async (req, res) => {
      const fromYear = Number(req.body?.fromYear ?? new Date().getUTCFullYear() - 1)
      const result = await accrual.runCarryForward({
        user: userOf(req),
        actor: actorOf(req),
        fromYear,
        dryRun: req.body?.dryRun === true,
      })
      res.status(200).json({ success: true, data: result })
    }),

    runExpiry: handle(async (req, res) => {
      const result = await accrual.runExpiry({ user: userOf(req), actor: actorOf(req), dryRun: req.body?.dryRun === true })
      res.status(200).json({ success: true, data: result })
    }),

    rebuild: handle(async (req, res) => {
      const result = await accrual.rebuild({
        user: userOf(req),
        actor: actorOf(req),
        employeeId: req.body?.employeeId ?? null,
        leaveTypeId: req.body?.leaveTypeId ?? null,
        periodYear: req.body?.periodYear ?? null,
        dryRun: req.body?.dryRun === true,
      })
      res.status(200).json({ success: true, data: result })
    }),

    reconcile: handle(async (req, res) => {
      const result = await accrual.reconcile({
        user: userOf(req),
        employeeId: req.query.employeeId ?? null,
        leaveTypeId: req.query.leaveTypeId ?? null,
        periodYear: req.query.periodYear === undefined ? null : Number(req.query.periodYear),
        page: req.query.page,
        pageSize: req.query.pageSize,
      })
      res.status(200).json({ success: true, data: result })
    }),

    // --- reports and attendance projection ----------------------------------------------

    calendar: handle(async (req, res) => {
      const result = await reports.teamCalendar({
        user: { userId: req.auth.user.id },
        from: req.query.from,
        to: req.query.to,
      })
      res.status(200).json({ success: true, ...result })
    }),

    summary: handle(async (req, res) => {
      const result = await reports.absenceSummary({ user: userOf(req), from: req.query.from, to: req.query.to })
      res.status(200).json({ success: true, ...result })
    }),

    payrollInputs: handle(async (req, res) => {
      const result = await reports.payrollInputs({
        user: userOf(req),
        from: req.query.from,
        to: req.query.to,
        employeeId: req.query.employeeId ?? null,
      })
      res.status(200).json({ success: true, ...result })
    }),

    liability: handle(async (req, res) => {
      const result = await reports.liability({
        user: userOf(req),
        periodYear: req.query.periodYear ?? new Date().getUTCFullYear(),
      })
      res.status(200).json({ success: true, ...result })
    }),

    syncAttendance: handle(async (req, res) => {
      const result = await attendance.sync({ user: userOf(req), applicationId: req.params.id, actor: actorOf(req) })
      res.status(200).json({ success: true, data: result })
    }),

    projection: handle(async (req, res) => {
      const result = await attendance.projectionFor({ user: userOf(req), applicationId: req.params.id })
      res.status(200).json({ success: true, data: result })
    }),
  }
}

export const leaveController = createLeaveController()
export default leaveController
