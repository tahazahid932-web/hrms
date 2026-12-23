import { ForbiddenError } from '../utils/AppError.js'
import { AuthenticationError, PasswordChangeRequiredError } from '../services/auth.service.js'
import { authorizationService as defaultAuthorization } from '../services/authorization.service.js'
import { selfScope } from '../authorization/scopes.js'
import { resolveSelfEmployee } from '../authorization/employeeSelf.js'
import { assertSelfServiceWriteAllowed } from '../authorization/selfServiceWrite.js'

/**
 * Authorization middleware (Milestone A3).
 *
 * Three guards, all deny-by-default:
 *
 * - `requirePermission(code, { scope })` — the principal must hold `code` and the request scope
 *   must be contained in one of the scopes at which it holds it.
 * - `requireSelf()` — the request must be about the principal's own record.
 * - `requireSelfOrPermission(code, { scope })` — self-service first, then the permission.
 *
 * The principal comes from `req.auth`, which only the A2 session middleware writes. A permission
 * code comes from the route definition. A scope comes from a server-side description of the
 * resource. No header, body field or query string can name a user, a role or a permission.
 *
 * A refusal is always `403 Forbidden` with no reason attached: the caller learns that it may not
 * act, not why.
 *
 * `PERMISSION_ONLY` is the exception that proves the rule: it checks that the principal holds the
 * permission and leaves the scope to the service, which is only correct when the scope of the
 * resource is not known before the row is loaded (an employee's branch and department). The
 * service then applies the same resolver to the row it read and refuses anything outside the
 * grant, so the decision still comes from A3.
 *
 * `requireOwnEmployee()` is the fourth, added for A7 self-service. It is not a permission check:
 * the caller's authority over the resource *is* their own employee record, resolved from the
 * session. See its own comment for why `requireSelf` cannot do that job. Its `write` mode adds the
 * employment-state check of ESS-02.1 (decision D2).
 */

/** Marker for `requirePermission`: the permission is checked, the scope is resolved by the service. */
export const PERMISSION_ONLY = 'PERMISSION_ONLY'

export function createAuthorizationGuards({
  authorization = defaultAuthorization,
  resolveSelf = resolveSelfEmployee,
  assertSelfWrite = assertSelfServiceWriteAllowed,
  logger = console,
} = {}) {
  function assertAuthenticated(req) {
    if (typeof req.auth?.user?.id !== 'string' || req.auth.user.id === '') {
      throw new AuthenticationError('Authentication required')
    }
    if (req.auth.user.mustChangePassword === true) {
      throw new PasswordChangeRequiredError()
    }
  }

  function requirePermission(permission, { scope = null, subject = null } = {}) {
    return async function permissionGuard(req, res, next) {
      try {
        assertAuthenticated(req)

        const requestScope = typeof scope === 'function' ? scope(req) : scope
        const subjectUserId = typeof subject === 'function' ? subject(req) : subject

        if (requestScope === PERMISSION_ONLY) {
          const granted = await authorization.hasPermission(req.auth.user.id, permission)
          if (granted !== true) {
            next(new ForbiddenError())
            return
          }

          req.authz = { permission, scope: null, roleCode: null }
          next()
          return
        }

        const decision = await authorization.authorize({
          userId: req.auth.user.id,
          permission,
          scope: requestScope,
          subjectUserId,
        })

        if (decision.allowed !== true) {
          next(new ForbiddenError())
          return
        }

        req.authz = { permission, scope: requestScope, roleCode: decision.roleCode ?? null }
        next()
      } catch (error) {
        next(error)
      }
    }
  }

  function requireSelf({ param = 'userId' } = {}) {
    return function selfGuard(req, res, next) {
      try {
        assertAuthenticated(req)

        const target = req.params?.[param]
        if (typeof target !== 'string' || target === '' || target !== req.auth.user.id) {
          next(new ForbiddenError())
          return
        }

        req.authz = { permission: null, scope: selfScope(), roleCode: null }
        next()
      } catch (error) {
        next(error)
      }
    }
  }

  function requireSelfOrPermission(permission, { param = 'userId', scope = null } = {}) {
    const permissionGuard = requirePermission(permission, { scope })

    return function selfOrPermissionGuard(req, res, next) {
      try {
        assertAuthenticated(req)
      } catch (error) {
        next(error)
        return
      }

      if (req.params?.[param] === req.auth.user.id) {
        req.authz = { permission: null, scope: selfScope(), roleCode: null }
        next()
        return
      }

      permissionGuard(req, res, next)
    }
  }

  /**
   * Self-service guard: the caller acts on their own employee record, and on nothing else.
   *
   * The employee is resolved from `req.auth.user.id` — the verified session — and attached as
   * `req.selfEmployee`. Downstream services read the id from there, never from a path parameter,
   * body field or query string, so there is no identifier a client can substitute.
   *
   * `requireSelf` cannot serve this purpose: it compares a *user* id route parameter against the
   * session, performs no lookup, and so can neither confirm that a live employee record exists nor
   * expose the employee id a write belongs to. Attendance rows are keyed by employee id, which is
   * a different identifier space.
   *
   * `req.authz` is populated exactly as `requireSelf` does — no permission, a `SELF` scope — so a
   * downstream service sees one shape for "acting as self".
   *
   * `{ write: true }` is the ESS-02.1 hardening (decision D2): the employment is re-read and a
   * terminated one is refused before the controller runs. Reads keep the plain guard, because D2
   * keeps read access after termination. The distinction is the route's, not the service's: an
   * administrator may still cancel a terminated employee's request through the administrative
   * routes, which never reach this guard.
   *
   * An identity refusal is the same `403` as any other authorization refusal: whether an account
   * is linked to an employee is not disclosed. The cause is written to the log, without an
   * identifier, so operations can still tell a missing link from drifted data. A write refused
   * because the employment has ended is a `409` that says so — the caller can already read their
   * own employment dates, so the message discloses nothing they do not own.
   */
  function requireOwnEmployee({ write = false } = {}) {
    return async function ownEmployeeGuard(req, res, next) {
      try {
        assertAuthenticated(req)

        const { employee, reason } = await resolveSelf({ userId: req.auth.user.id })

        if (employee === null || employee === undefined) {
          logger.warn(`Self-service authorization refused: ${reason}`)
          next(new ForbiddenError())
          return
        }

        if (write === true) {
          await assertSelfWrite({ employeeId: employee.id })
        }

        req.selfEmployee = employee
        req.authz = { permission: null, scope: selfScope(), roleCode: null }
        next()
      } catch (error) {
        next(error)
      }
    }
  }

  return { requirePermission, requireSelf, requireSelfOrPermission, requireOwnEmployee }
}

const guards = createAuthorizationGuards()

export const requirePermission = guards.requirePermission
export const requireSelf = guards.requireSelf
export const requireSelfOrPermission = guards.requireSelfOrPermission
export const requireOwnEmployee = guards.requireOwnEmployee

export default guards
