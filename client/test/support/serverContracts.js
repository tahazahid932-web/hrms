/**
 * The server's own validation objects, imported for the client's contract tests.
 *
 * Reading the server's rules instead of restating them is the point: a test that says "the client
 * sends what the validator accepts" is only worth anything if the validator is the one that runs.
 * These are pure rule objects — importing them starts no server, opens no socket and needs no
 * database.
 */

export {
  EMPLOYEE_CATEGORIES,
  EMPLOYEE_CREATE_RULES,
  EMPLOYEE_LIST_FILTERS,
  EMPLOYEE_SORT_FIELDS as SERVER_EMPLOYEE_SORT_FIELDS,
  EMPLOYEE_UPDATE_RULES,
  GENDERS,
  MARITAL_STATUSES,
} from '../../../server/src/validation/employee.validation.js'

export {
  CONFIRMATION_RULES,
  PROMOTION_RULES,
  STATUS_CHANGE_RULES,
  TERMINATION_RULES,
  TRANSFER_RULES,
} from '../../../server/src/validation/employment.validation.js'
