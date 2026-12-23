import { NotFoundError } from '../utils/AppError.js'
import { getPrismaClient } from '../utils/prisma.js'

/**
 * Employee self-service context and profile (ESS-02).
 *
 * Ownership is not decided here. Both reads are reached through `requireOwnEmployee()`, which
 * resolves the caller's single live `hr_employee` row from `req.auth.user.id` and refuses
 * anything else, so this service only ever receives the id it was given in `req.selfEmployee`.
 * There is no parameter, body field or query string that can name an employee: the routes expose
 * no employee identifier at all.
 *
 * Two rules shape the payloads:
 *
 * - **A read only selects what it returns.** The select below deliberately omits `userId`,
 *   `managerEmployeeId`, `terminationReason`, `photoAttachmentId`, `establishmentType` and the
 *   timestamps, so an HR-only or internal column is never loaded for a self-service response and
 *   cannot be returned by accident later.
 * - **No identifier leaves the response.** Reference data is projected to `{ code, name }` (or
 *   `{ code, title }`) and addresses and emergency contacts are projected to their own fields, so
 *   the payload contains no UUID a client could try to reuse as an input.
 *
 * A reference row that cannot be resolved is reported as `null` rather than as a bare id, and a
 * missing value is never replaced with a placeholder: the screen shows what the database holds.
 */

const EMPLOYEE_SELF_SELECT = Object.freeze({
  id: true,
  employeeNumber: true,
  firstName: true,
  middleName: true,
  lastName: true,
  preferredName: true,
  dateOfBirth: true,
  gender: true,
  maritalStatus: true,
  nationality: true,
  personalEmail: true,
  workEmail: true,
  personalPhone: true,
  workPhone: true,
  branchId: true,
  departmentId: true,
  positionId: true,
  employmentTypeId: true,
  employmentStatusId: true,
  hireDate: true,
  confirmationDate: true,
  terminationDate: true,
  employeeCategory: true,
  isActive: true,
})

const BRANCH_SELECT = Object.freeze({ id: true, code: true, name: true })
const DEPARTMENT_SELECT = Object.freeze({ id: true, code: true, name: true })
const POSITION_SELECT = Object.freeze({ id: true, designationId: true, titleOverride: true })
const DESIGNATION_SELECT = Object.freeze({ id: true, code: true, title: true })
const STATUS_SELECT = Object.freeze({
  id: true,
  code: true,
  name: true,
  statusCategory: true,
  isTerminal: true,
})
const TYPE_SELECT = Object.freeze({ id: true, code: true, name: true })

const ADDRESS_SELECT = Object.freeze({
  addressType: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
  isPrimary: true,
})

const EMERGENCY_CONTACT_SELECT = Object.freeze({
  fullName: true,
  relationship: true,
  phone: true,
  alternatePhone: true,
  email: true,
  isPrimary: true,
})

/** The name a screen greets the employee with: preferred name first, then the legal name. */
function displayNameOf(row) {
  const first = (row.preferredName ?? '').trim() || row.firstName
  const full = [first, row.lastName].filter((part) => typeof part === 'string' && part !== '').join(' ')

  return full === '' ? row.employeeNumber : full
}

function codeAndName(row) {
  return row === null || row === undefined ? null : { code: row.code, name: row.name }
}

function statusOf(row) {
  if (row === null || row === undefined) return null

  return {
    code: row.code,
    name: row.name,
    statusCategory: row.statusCategory,
    isTerminal: row.isTerminal === true,
  }
}

/**
 * The job title as the employee knows it: the position's own title when it has one, otherwise the
 * title of the designation the position was created from. Neither is invented — with both absent
 * the field is `null`.
 */
function designationOf(position, designation) {
  if (position === null || position === undefined) {
    return designation === null || designation === undefined
      ? null
      : { code: designation.code, title: designation.title }
  }

  const title = position.titleOverride ?? designation?.title ?? null
  if (title === null) return null

  return { code: designation?.code ?? null, title }
}

function addressOf(row) {
  return {
    addressType: row.addressType,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2 ?? null,
    city: row.city,
    state: row.state ?? null,
    postalCode: row.postalCode ?? null,
    country: row.country,
    isPrimary: row.isPrimary === true,
  }
}

function emergencyContactOf(row) {
  return {
    fullName: row.fullName,
    relationship: row.relationship,
    phone: row.phone,
    alternatePhone: row.alternatePhone ?? null,
    email: row.email ?? null,
    isPrimary: row.isPrimary === true,
  }
}

export function createEssService({ getDb = getPrismaClient } = {}) {
  /**
   * Read the caller's own employee row.
   *
   * `deletedAt: null` is part of the query, not a later filter: a record soft-deleted between the
   * guard and this read is reported as missing rather than served.
   */
  async function loadSelfEmployee(client, employeeId) {
    const row = await client.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: EMPLOYEE_SELF_SELECT,
    })

    if (row === null || row === undefined) throw new NotFoundError('Employee record not found')
    return row
  }

  /** Branch, department, designation, employment status and type, resolved once per request. */
  async function loadReferences(client, row) {
    const [branch, department, position, employmentStatus, employmentType] = await Promise.all([
      client.branch.findUnique({ where: { id: row.branchId }, select: BRANCH_SELECT }),
      client.department.findUnique({ where: { id: row.departmentId }, select: DEPARTMENT_SELECT }),
      client.position.findUnique({ where: { id: row.positionId }, select: POSITION_SELECT }),
      client.employmentStatus.findUnique({
        where: { id: row.employmentStatusId },
        select: STATUS_SELECT,
      }),
      client.employmentType.findUnique({ where: { id: row.employmentTypeId }, select: TYPE_SELECT }),
    ])

    const designation =
      position === null || position === undefined
        ? null
        : await client.designation.findUnique({
            where: { id: position.designationId },
            select: DESIGNATION_SELECT,
          })

    return {
      branch: codeAndName(branch),
      department: codeAndName(department),
      designation: designationOf(position, designation),
      employmentStatus: statusOf(employmentStatus),
      employmentType: codeAndName(employmentType),
    }
  }

  return {
    /**
     * The context a self-service screen needs to render a greeting and an employment summary.
     *
     * `user` is `req.auth.user` — the verified session — and is used only for the two account
     * facts the client already receives from `/auth/me`. It grants nothing and is not read from
     * the request.
     *
     * @param {{ employee: { id: string }, user?: object|null }} input
     */
    async getContext({ employee, user = null } = {}) {
      const db = getDb()
      const row = await loadSelfEmployee(db, employee.id)
      const references = await loadReferences(db, row)

      return {
        employee: {
          employeeNumber: row.employeeNumber,
          displayName: displayNameOf(row),
          firstName: row.firstName,
          lastName: row.lastName,
          preferredName: row.preferredName ?? null,
          employmentStatus: references.employmentStatus,
          branch: references.branch,
          department: references.department,
          designation: references.designation,
          employmentStartDate: row.hireDate,
          terminationDate: row.terminationDate ?? null,
          isActive: row.isActive === true,
        },
        account: {
          accountType: user?.accountType ?? null,
          mustChangePassword: user?.mustChangePassword === true,
        },
      }
    },

    /**
     * The employee's own profile, for reading only. Every field is the subject's own data, and
     * employment fields are owned by the lifecycle workflows: this phase has no write route, so
     * nothing here can be edited.
     *
     * @param {{ employee: { id: string } }} input
     */
    async getProfile({ employee } = {}) {
      const db = getDb()
      const row = await loadSelfEmployee(db, employee.id)

      const [references, addresses, emergencyContacts] = await Promise.all([
        loadReferences(db, row),
        db.employeeAddress.findMany({
          where: { employeeId: row.id },
          orderBy: [{ isPrimary: 'desc' }, { addressType: 'asc' }],
          select: ADDRESS_SELECT,
        }),
        db.employeeEmergencyContact.findMany({
          where: { employeeId: row.id },
          orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }],
          select: EMERGENCY_CONTACT_SELECT,
        }),
      ])

      return {
        identity: {
          employeeNumber: row.employeeNumber,
          displayName: displayNameOf(row),
          name: {
            firstName: row.firstName,
            middleName: row.middleName ?? null,
            lastName: row.lastName,
            preferredName: row.preferredName ?? null,
          },
          dateOfBirth: row.dateOfBirth,
          gender: row.gender,
          maritalStatus: row.maritalStatus ?? null,
          nationality: row.nationality ?? null,
        },
        contact: {
          workEmail: row.workEmail ?? null,
          workPhone: row.workPhone ?? null,
          personalEmail: row.personalEmail ?? null,
          personalPhone: row.personalPhone ?? null,
        },
        employment: {
          branch: references.branch,
          department: references.department,
          designation: references.designation,
          employmentType: references.employmentType,
          employmentStatus: references.employmentStatus,
          employeeCategory: row.employeeCategory,
          hireDate: row.hireDate,
          confirmationDate: row.confirmationDate ?? null,
          terminationDate: row.terminationDate ?? null,
          isActive: row.isActive === true,
        },
        addresses: (addresses ?? []).map(addressOf),
        emergencyContacts: (emergencyContacts ?? []).map(emergencyContactOf),
      }
    },
  }
}

export const essService = createEssService()

export default essService
