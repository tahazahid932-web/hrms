import { randomUUID } from 'node:crypto'
import { BRANCH, DEPARTMENT, USER, uuidFor } from './authorizationFixtures.js'
import { EMPLOYMENT_TYPE, EMPLOYEE, employeeRow } from './employeeFixtures.js'

/**
 * Fixtures for the leave module (LM).
 *
 * The calendar is deliberately simple and explicit: a Monday-to-Friday schedule with Saturday and
 * Sunday off, and one public holiday. A test that asserts "five calendar days cost four leave days"
 * is then asserting the calendar, not the fixture.
 */

export const LEAVE_TYPE = Object.freeze({
  annual: uuidFor('leave-type:annual'),
  sick: uuidFor('leave-type:sick'),
  unpaid: uuidFor('leave-type:unpaid'),
  maternity: uuidFor('leave-type:maternity'),
})

export const LEAVE_POLICY = Object.freeze({
  annual: uuidFor('leave-policy:annual'),
  sick: uuidFor('leave-policy:sick'),
  maternity: uuidFor('leave-policy:maternity'),
  unpaid: uuidFor('leave-policy:unpaid'),
})

export const WORK_SCHEDULE_ID = uuidFor('schedule:leave')
export const SHIFT_ID = uuidFor('shift:leave')
export const HOLIDAY_ID = uuidFor('holiday:leave')

export const LEAVE_EMPLOYEE = Object.freeze({
  standard: uuidFor('employee:leave-standard'),
  noSchedule: uuidFor('employee:leave-no-schedule'),
  newHire: uuidFor('employee:leave-new-hire'),
})

export const APPROVER = Object.freeze({
  hr: uuidFor('user:leave-hr'),
  head: uuidFor('user:leave-head'),
  delegate: uuidFor('user:leave-delegate'),
})

export const LEAVE_ROLE = Object.freeze({
  hrAdmin: uuidFor('role:leave-hr-admin'),
})

export const APPROVER_EMPLOYMENT_TYPE = EMPLOYMENT_TYPE.permanent

/** ISO date strings are convenient in tests; the fake database compares `Date` columns by instant. */
export function dateValue(iso) {
  return new Date(`${iso}T00:00:00.000Z`)
}

/**
 * A leave employee with a work history. `hireDate` and `terminationDate` are the two dates the
 * accrual proration reads.
 */
export function leaveEmployeeRow(overrides = {}) {
  const { id = LEAVE_EMPLOYEE.standard, ...rest } = overrides

  return {
    ...employeeRow({
      id,
      employeeNumber: `EMP-${id.slice(-4)}`,
      userId: USER.subject,
      gender: 'FEMALE',
      branchId: BRANCH.a,
      departmentId: DEPARTMENT.a1,
      employmentTypeId: APPROVER_EMPLOYMENT_TYPE,
      managerEmployeeId: null,
      hireDate: dateValue('2024-01-01'),
      confirmationDate: dateValue('2024-04-01'),
      establishmentType: 'OFFICE',
      terminationDate: null,
      isActive: true,
      ...rest,
    }),
  }
}

export function leaveTypeRow(overrides = {}) {
  return {
    id: LEAVE_TYPE.annual,
    code: 'ANNUAL',
    name: 'Annual leave',
    isPaid: true,
    requiresDocument: false,
    requiresApproval: true,
    allowHalfDay: true,
    genderRestriction: null,
    maxConsecutiveDays: 21,
    isActive: true,
    ...overrides,
  }
}

export function leavePolicyRow(overrides = {}) {
  return {
    id: LEAVE_POLICY.annual,
    code: 'ANNUAL-OFFICE',
    name: 'Annual leave — office',
    version: 1,
    leaveTypeId: LEAVE_TYPE.annual,
    // Global by default: establishment-specific matching is exercised by explicit overrides.
    establishmentType: null,
    branchId: null,
    departmentId: null,
    employmentTypeId: null,
    entitlementUnit: 'WORKING_DAY',
    annualEntitlementDays: 21,
    statutoryMinimumDays: 14,
    legalVerificationStatus: 'PENDING_VERIFICATION',
    statutoryNote: 'Awaiting counsel confirmation',
    accrualFrequency: 'MONTHLY',
    accrualAmount: 1.75,
    maxBalanceDays: 30,
    carryForwardLimitDays: 5,
    carryForwardExpiryMonths: 6,
    minServiceDays: 0,
    requiresConfirmation: false,
    noticeDays: 0,
    maxDaysPerRequest: 21,
    allowHalfDay: true,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    effectiveFrom: dateValue('2024-01-01'),
    effectiveTo: null,
    isActive: true,
    ...overrides,
  }
}

/** Monday to Friday working days, Saturday and Sunday off. */
export function weeklyScheduleRows({ workScheduleId = WORK_SCHEDULE_ID, shiftId = SHIFT_ID } = {}) {
  return [1, 2, 3, 4, 5, 6, 7].map((dayOfWeek) =>
    ({
      id: randomUUID(),
      workScheduleId,
      dayOfWeek,
      shiftId: dayOfWeek <= 5 ? shiftId : null,
      isWorkingDay: dayOfWeek <= 5,
    }),
  )
}

export function leaveShiftRow() {
  return {
    id: SHIFT_ID,
    code: 'LEAVE-DAY',
    name: 'Leave fixture day shift',
    startTime: new Date('1970-01-01T09:00:00.000Z'),
    endTime: new Date('1970-01-01T17:00:00.000Z'),
    crossesMidnight: false,
    breakMinutes: 60,
    graceMinutes: 10,
    isActive: true,
  }
}

export function leaveScheduleRow() {
  return { id: WORK_SCHEDULE_ID, code: 'LEAVE-WEEK', name: 'Leave fixture week', branchId: null, isActive: true }
}

export function leaveAssignmentRow(overrides = {}) {
  return {
    id: randomUUID(),
    employeeId: LEAVE_EMPLOYEE.standard,
    workScheduleId: WORK_SCHEDULE_ID,
    effectiveFrom: dateValue('2024-01-01'),
    effectiveTo: null,
    assignedByUserId: USER.admin,
    ...overrides,
  }
}

export function leaveHolidayRow({ isoDate = '2026-12-25', branchId = null, isActive = true } = {}) {
  return {
    id: HOLIDAY_ID,
    branchId,
    holidayDate: dateValue(isoDate),
    name: 'Fixture public holiday',
    isRecurring: false,
    isActive,
  }
}

/** The permission catalogue rows an approval step needs to find `leave.approve` holders. */
export function approvalRbacRows({ roleId = LEAVE_ROLE.hrAdmin, userId = APPROVER.hr } = {}) {
  const permissionId = uuidFor('permission:leave.approve')
  const rolePermissionId = uuidFor('role-permission:leave.approve')
  const assignmentId = uuidFor('user-role-assignment:leave-hr')

  return {
    permission: { id: permissionId, code: 'leave.approve', module: 'LEAVE', resource: 'leave', action: 'APPROVE' },
    rolePermission: { id: rolePermissionId, roleId, permissionId },
    assignment: { id: assignmentId, userId, roleId, isActive: true },
  }
}

export function approvalWorkflowRows({ permissionCode = 'leave.approve' } = {}) {
  const workflowId = uuidFor('approval-workflow:leave')
  const headStepId = uuidFor('approval-step:leave-head')
  const hrStepId = uuidFor('approval-step:leave-hr')

  return {
    workflow: {
      id: workflowId,
      code: 'LEAVE_APPLICATION_DEFAULT',
      name: 'Leave application',
      module: 'LEAVE',
      subjectType: 'LEAVE_APPLICATION',
      version: 1,
      description: null,
      isActive: true,
    },
    steps: [
      {
        id: headStepId,
        workflowId,
        sequence: 1,
        name: 'Department head review',
        approverType: 'DEPARTMENT_HEAD',
        roleId: null,
        userId: null,
        permissionCode: null,
        minApprovals: 1,
        isOptional: true,
        slaHours: 24,
        canDelegate: true,
      },
      {
        id: hrStepId,
        workflowId,
        sequence: 2,
        name: 'HR confirmation',
        approverType: 'PERMISSION',
        roleId: null,
        userId: null,
        permissionCode,
        minApprovals: 1,
        isOptional: false,
        slaHours: 48,
        canDelegate: true,
      },
    ],
  }
}

/** A database with one employee, the standard calendar, one leave type and its policy. */
/** The seven canonical leave codes, in catalogue order. */
export const LEAVE_PERMISSION_CODES = Object.freeze([
  'leave.read',
  'leave.approve',
  'leave.update',
  'leave_balance.read',
  'leave_balance.update',
  'leave_accrual.execute',
  'leave_type.update',
])

/**
 * RBAC rows for a leave administrator: the seven codes on one role at GLOBAL scope.
 *
 * `uuidFor` is deterministic per code, so `leave.approve` here and in `approvalRbacRows` is the same
 * permission row. Only one of the two seeds may be used in a single fixture set, or the same
 * (role, permission) pair would be granted twice.
 */
export function leaveRbacRows({
  roleId = LEAVE_ROLE.hrAdmin,
  userId = APPROVER.hr,
  codes = LEAVE_PERMISSION_CODES,
} = {}) {
  const permissions = codes.map((code) => ({
    id: uuidFor(`permission:${code}`),
    code,
    module: 'LEAVE',
    resource: code.split('.')[0],
    action: code.split('.')[1].toUpperCase(),
  }))

  return {
    permissions,
    rolePermissions: permissions.map((permission) => ({
      id: uuidFor(`role-permission:${permission.code}`),
      roleId,
      permissionId: permission.id,
    })),
    assignment: {
      id: uuidFor('user-role-assignment:leave-admin'),
      userId,
      roleId,
      scopeType: 'GLOBAL',
      effectiveFrom: dateValue('2024-01-01'),
      isActive: true,
    },
  }
}

export function leaveSeed(overrides = {}) {
  const rbac = leaveRbacRows()
  const workflow = approvalWorkflowRows()

  return {
    employee: [leaveEmployeeRow()],
    leaveType: [leaveTypeRow()],
    leavePolicy: [leavePolicyRow()],
    workSchedule: [leaveScheduleRow()],
    workScheduleDay: weeklyScheduleRows(),
    shift: [leaveShiftRow()],
    scheduleAssignment: [leaveAssignmentRow()],
    holiday: [],
    permission: [...rbac.permissions],
    role: [{ id: LEAVE_ROLE.hrAdmin, code: 'HR_ADMIN', name: 'HR Administrator', priority: 700, isActive: true }],
    rolePermission: [...rbac.rolePermissions],
    userRoleAssignment: [rbac.assignment],
    approvalWorkflow: [workflow.workflow],
    approvalWorkflowStep: workflow.steps,
    ...overrides,
  }
}

export { BRANCH, DEPARTMENT, EMPLOYEE, USER, EMPLOYMENT_TYPE }
