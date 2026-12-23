/**
 * Enum value lists consumed by the validation layer.
 *
 * These mirror the enums in `prisma/schema.prisma` and are declared here, rather than read from the
 * generated Prisma client, so that validation modules stay dependency-free: `client` contract tests
 * import them from a checkout that has no server `node_modules` and has never run `prisma generate`.
 *
 * The lists are not a second source of truth. `test/enumCatalogue.test.js` imports the generated
 * client and fails if any list below disagrees with the schema, so adding an enum value without
 * adding it here — or the reverse — breaks the server suite.
 */

/**
 * `ActorType.USER`-style member access, without the generated client.
 *
 * Prisma exposes each enum as an object of its own values; validation code reads specific members
 * (`ActorType.AI_ASSISTANT`), so the same shape is derived from the lists rather than hand-written.
 */
function members(values) {
  return Object.freeze(Object.fromEntries(values.map((value) => [value, value])))
}

/** `enum ActorType` */
export const ACTOR_TYPES = Object.freeze(['USER', 'SYSTEM', 'AI_ASSISTANT', 'INTEGRATION'])

/** `ActorType.USER`, `ActorType.AI_ASSISTANT`, … */
export const ACTOR_TYPE = members(ACTOR_TYPES)

/** `enum AuditAction` */
export const AUDIT_ACTIONS = Object.freeze([
  'CREATE',
  'UPDATE',
  'DELETE',
  'APPROVE',
  'REJECT',
  'LOGIN',
  'LOGOUT',
  'EXPORT',
  'VIEW_SENSITIVE',
  'ASSIGN',
  'ESCALATE',
  'AI_ACTION_BLOCKED',
])

/** `AuditAction.APPROVE`, … */
export const AUDIT_ACTION = members(AUDIT_ACTIONS)

/** `enum ModuleCode` */
export const MODULE_CODES = Object.freeze([
  'HR',
  'ATTENDANCE',
  'LEAVE',
  'PAYROLL',
  'RECRUITMENT',
  'PERFORMANCE',
  'TRAINING',
  'SERVICES',
  'CAFETERIA',
  'IT',
  'ASSETS',
  'FACILITIES',
  'OPERATIONS',
  'AUTH',
  'AI',
  'REPORTING',
])

/** `enum BranchType` */
export const BRANCH_TYPES = Object.freeze([
  'HEAD_OFFICE',
  'REGIONAL_OFFICE',
  'PLANT',
  'WAREHOUSE',
  'CAFETERIA_SITE',
])

/** `enum DepartmentType` */
export const DEPARTMENT_TYPES = Object.freeze(['FUNCTIONAL', 'OPERATIONAL', 'SUPPORT', 'PROJECT'])

/** `enum JobFamily` */
export const JOB_FAMILIES = Object.freeze([
  'MANAGEMENT',
  'PROFESSIONAL',
  'TECHNICAL',
  'CLERICAL',
  'OPERATIONAL',
  'SUPPORT',
])

/** `enum EmployeeCategory` */
export const EMPLOYEE_CATEGORIES = Object.freeze(['OFFICE', 'OPERATIONAL', 'FIELD', 'MANAGEMENT'])

/** `enum Gender` */
export const GENDERS = Object.freeze(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'])

/** `enum MaritalStatus` */
export const MARITAL_STATUSES = Object.freeze(['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED', 'OTHER'])

/** `enum CorrectionStatus` */
export const CORRECTION_STATUSES = Object.freeze(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])

/** `enum DocumentStatus` */
export const DOCUMENT_STATUSES = Object.freeze(['PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED'])

/** `enum LeaveApplicationStatus` */
export const LEAVE_APPLICATION_STATUSES = Object.freeze([
  'DRAFT',
  'SUBMITTED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'WITHDRAWN',
])

/** `enum LocationType` */
export const LOCATION_TYPES = Object.freeze([
  'SITE',
  'BUILDING',
  'FLOOR',
  'ROOM',
  'ZONE',
  'PARKING_BAY',
  'DESK',
])

/** `enum HolidayType` */
export const HOLIDAY_TYPES = Object.freeze(['PUBLIC', 'COMPANY', 'OPTIONAL', 'RESTRICTED'])

/** `enum PermissionAction` */
export const PERMISSION_ACTIONS = Object.freeze([
  'CREATE',
  'READ',
  'UPDATE',
  'DELETE',
  'APPROVE',
  'EXPORT',
  'ASSIGN',
  'EXECUTE',
  'CONFIRM',
  'TRANSFER',
  'PROMOTE',
  'STATUS_UPDATE',
  'TERMINATE',
])
