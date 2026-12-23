import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { env } from './config/env.js'
import {
  createAuthenticate,
  createOptionalAuthenticate,
  requirePasswordChangeSatisfied,
} from './middleware/authenticate.js'
import { createAuthorizationGuards } from './middleware/authorize.js'
import errorHandler from './middleware/errorHandler.js'
import notFound from './middleware/notFound.js'
import { createOriginGuard } from './middleware/originGuard.js'
import { createRequestContext } from './middleware/requestContext.js'
import { createAttendanceRoutes } from './routes/attendance.routes.js'
import { createLeaveController } from './controllers/leave.controller.js'
import { createLeaveRoutes } from './routes/leave.routes.js'
import { createHolidayRoutes } from './routes/holiday.routes.js'
import { createScheduleAssignmentRoutes } from './routes/scheduleAssignment.routes.js'
import { createShiftRoutes } from './routes/shift.routes.js'
import { createWorkScheduleRoutes } from './routes/workSchedule.routes.js'
import { createAuthRoutes } from './routes/auth.routes.js'
import { createBranchRoutes } from './routes/branch.routes.js'
import { createDashboardRoutes } from './routes/dashboard.routes.js'
import { createDepartmentRoutes } from './routes/department.routes.js'
import { createDesignationRoutes } from './routes/designation.routes.js'
import { createEmployeeRoutes } from './routes/employee.routes.js'
import { createEssRoutes } from './routes/ess.routes.js'
import { createProfileChangeReviewRoutes } from './routes/essProfileChange.routes.js'
import { createLeaveCancellationReviewRoutes } from './routes/essLeaveCancellation.routes.js'
import { createEmploymentRoutes } from './routes/employment.routes.js'
import { createHealthRoutes } from './routes/health.routes.js'
import { createLocationRoutes } from './routes/location.routes.js'
import { createOrganisationRoutes } from './routes/organisation.routes.js'
import { createPositionRoutes } from './routes/position.routes.js'
import { attendanceCorrectionService } from './services/attendanceCorrection.service.js'
import { attendanceService } from './services/attendance.service.js'
import { leaveAccrualService } from './services/leaveAccrual.service.js'
import { leaveAttendanceService } from './services/leaveAttendance.service.js'
import { leaveConfigurationService } from './services/leaveConfiguration.service.js'
import { leaveReportService } from './services/leaveReport.service.js'
import { leaveService } from './services/leave.service.js'
import { holidayService } from './services/holiday.service.js'
import { scheduleAssignmentService } from './services/scheduleAssignment.service.js'
import { shiftService } from './services/shift.service.js'
import { workScheduleService } from './services/workSchedule.service.js'
import { authService } from './services/auth.service.js'
import { authorizationService } from './services/authorization.service.js'
import { createCapabilityService, capabilityService } from './services/capability.service.js'
import { createDashboardService, dashboardService } from './services/dashboard.service.js'
import { branchService } from './services/branch.service.js'
import { departmentService } from './services/department.service.js'
import { designationService } from './services/designation.service.js'
import { employeeService } from './services/employee.service.js'
import { essService } from './services/ess.service.js'
import { essDocumentsService } from './services/essDocuments.service.js'
import { createEssRequestsService } from './services/essRequests.service.js'
import { essProfileChangeService } from './services/essProfileChange.service.js'
import { createEssProfileChangeController } from './controllers/essProfileChange.controller.js'
import { createEssNotificationController } from './controllers/essNotification.controller.js'
import { createEssDocumentUploadController } from './controllers/essDocumentUpload.controller.js'
import { createEssLeaveCancellationController } from './controllers/essLeaveCancellation.controller.js'
import { essDocumentUploadService } from './services/essDocumentUpload.service.js'
import { essLeaveCancellationService } from './services/essLeaveCancellation.service.js'
import { notificationService } from './services/notification.service.js'
import { employmentService } from './services/employment.service.js'
import { healthService } from './services/health.service.js'
import { locationService } from './services/location.service.js'
import { organisationService } from './services/organisation.service.js'
import { positionService } from './services/position.service.js'

/**
 * Build the Express application.
 *
 * Every service is injectable so HTTP behaviour can be tested without a database. The
 * default wiring uses the singletons, which resolve the Prisma client lazily on first use.
 *
 * `/api/v1/auth` is public except for its session routes. Every business route below requires a
 * session whose account has completed a mandatory password change, plus a permission resolved by the
 * authorization service, so a caller without a matching grant is refused. Health and readiness stay
 * public for the platform.
 */
export function createApp({
  healthService: health = healthService,
  services = {},
  guards: injectedGuards = null,
} = {}) {
  const app = express()

  const resolved = {
    auth: services.auth ?? authService,
    authorization: services.authorization ?? authorizationService,
    // Built from the resolved authorization service, so capability reporting and route guards
    // cannot resolve permissions differently inside one app instance.
    capabilities:
      services.capabilities ??
      (services.authorization === undefined
        ? capabilityService
        : createCapabilityService({ authorization: services.authorization })),
    dashboard: services.dashboard ?? dashboardService,
    organisation: services.organisation ?? organisationService,
    branch: services.branch ?? branchService,
    location: services.location ?? locationService,
    department: services.department ?? departmentService,
    designation: services.designation ?? designationService,
    position: services.position ?? positionService,
    employee: services.employee ?? employeeService,
    ess: services.ess ?? essService,
    essRequests: services.essRequests ?? null,
    essDocuments: services.essDocuments ?? essDocumentsService,
    essProfileChanges: services.essProfileChanges ?? essProfileChangeService,
    essNotifications: services.essNotifications ?? notificationService,
    essDocumentUploads: services.essDocumentUploads ?? essDocumentUploadService,
    essLeaveCancellations: services.essLeaveCancellations ?? essLeaveCancellationService,
    employment: services.employment ?? employmentService,
    attendance: services.attendance ?? attendanceService,
    attendanceCorrection: services.attendanceCorrection ?? attendanceCorrectionService,
    shift: services.shift ?? shiftService,
    workSchedule: services.workSchedule ?? workScheduleService,
    scheduleAssignment: services.scheduleAssignment ?? scheduleAssignmentService,
    holiday: services.holiday ?? holidayService,
    leave: services.leave ?? leaveService,
  }

  // The request list reads the correction module's own ownership rule for a correction detail, so
  // it is built from the resolved correction service rather than from the module singleton: a test
  // that binds the module to a fake database gets both halves on that database.
  resolved.essRequests =
    resolved.essRequests ?? createEssRequestsService({ corrections: resolved.attendanceCorrection })

  app.disable('x-powered-by')
  // Behind a load balancer, `req.ip` is the balancer unless the hop count is trusted. The default
  // is "trust nothing": a forwarded header that nothing overwrites is a header a client can set.
  if (env.trustProxy !== false) app.set('trust proxy', env.trustProxy)
  // First, so every response — including a CORS refusal or a parse failure — carries the id that
  // the log line for it will quote.
  app.use(createRequestContext())
  app.use(helmet())
  // The session travels in a cookie, so the browser must be allowed to send credentials to this
  // origin. The origin stays pinned to CLIENT_URL: credentials plus a wildcard origin is invalid.
  app.use(cors({ origin: env.clientUrl, credentials: true }))
  // A cookie-authenticated API needs more than `SameSite=Lax`: a sibling subdomain is the same site,
  // so the cookie still travels. Every unsafe method must name the configured origin; see
  // `middleware/originGuard.js` for the analysis and for what is deliberately left out.
  app.use(createOriginGuard({ allowedOrigins: [env.clientUrl] }))
  app.use(express.json({ limit: '1mb' }))
  app.use(express.urlencoded({ extended: false }))

  // The guards are injectable for the same reason the services are: a test can bind the
  // self-service resolver to a fake database instead of the real client.
  const guards = injectedGuards ?? createAuthorizationGuards({ authorization: resolved.authorization })
  const authenticate = createAuthenticate({ auth: resolved.auth })
  const optionalAuthenticate = createOptionalAuthenticate({ auth: resolved.auth })
  // Every business route below is mounted behind both guards: a session is required, and a session
  // whose account still has `must_change_password` set is refused (D-19). The guard lived only on
  // `/auth/me` before ESS-01, so a client could call business endpoints before choosing a password.
  const session = [authenticate, requirePasswordChangeSatisfied]

  app.use(env.apiPrefix, createHealthRoutes({ service: health }))
  app.use(
    `${env.apiPrefix}/auth`,
    createAuthRoutes({
      service: resolved.auth,
      authenticate,
      optionalAuthenticate,
      capabilities: resolved.capabilities,
    }),
  )
  // The dashboard composes counts from other modules' services, each behind its own permission and
  // its own scope rule, so the route itself needs only a session.
  app.use(
    `${env.apiPrefix}/dashboard`,
    ...session,
    createDashboardRoutes({ service: resolved.dashboard }),
  )
  app.use(`${env.apiPrefix}/organisation`, ...session, createOrganisationRoutes({ service: resolved.organisation, guards }))
  app.use(`${env.apiPrefix}/branches`, ...session, createBranchRoutes({ service: resolved.branch, guards }))
  app.use(`${env.apiPrefix}/locations`, ...session, createLocationRoutes({ service: resolved.location, guards }))
  app.use(`${env.apiPrefix}/departments`, ...session, createDepartmentRoutes({ service: resolved.department, guards }))
  app.use(`${env.apiPrefix}/designations`, ...session, createDesignationRoutes({ service: resolved.designation, guards }))
  app.use(`${env.apiPrefix}/positions`, ...session, createPositionRoutes({ service: resolved.position, guards }))
  app.use(`${env.apiPrefix}/employees`, ...session, createEmployeeRoutes({ service: resolved.employee, guards }))
  // Mounted under the same prefix: the lifecycle paths are `/:id/confirmation` and friends, which do
  // not overlap with the four profile routes above.
  app.use(`${env.apiPrefix}/employees`, ...session, createEmploymentRoutes({ service: resolved.employment, guards }))

  // Employee self-service (ESS-02, ESS-04/05). Ownership of the employee record is the authority,
  // so the routes resolve the employee from the session and take no identifier from the request.
  app.use(
    `${env.apiPrefix}/ess`,
    ...session,
    createEssRoutes({
      service: resolved.ess,
      requests: resolved.essRequests,
      documents: resolved.essDocuments,
      profileChangeController: createEssProfileChangeController({ service: resolved.essProfileChanges }),
      notificationController: createEssNotificationController({ service: resolved.essNotifications }),
      documentUploadController: createEssDocumentUploadController({ service: resolved.essDocumentUploads }),
      leaveCancellationController: createEssLeaveCancellationController({ service: resolved.essLeaveCancellations }),
      guards,
    }),
  )

  // ESS-06 review queue: HR decides profile change requests. `employee.update` is the grant, and
  // the service proves it again against the employee each request belongs to.
  app.use(
    `${env.apiPrefix}/profile-change-requests`,
    ...session,
    createProfileChangeReviewRoutes({
      controller: createEssProfileChangeController({ service: resolved.essProfileChanges }),
      guards,
    }),
  )

  // ESS-09(B) review queue: HR decides cancellation requests. `leave.update` is the grant — the same
  // one the direct cancellation needs — and the service proves it again against the employee.
  app.use(
    `${env.apiPrefix}/leave/cancellation-requests`,
    ...session,
    createLeaveCancellationReviewRoutes({
      controller: createEssLeaveCancellationController({ service: resolved.essLeaveCancellations }),
      guards,
    }),
  )

  app.use(
    `${env.apiPrefix}/attendance`,
    ...session,
    createAttendanceRoutes({
      service: resolved.attendance,
      correctionService: resolved.attendanceCorrection,
      guards,
    }),
  )

  app.use(
    `${env.apiPrefix}/shifts`,
    ...session,
    createShiftRoutes({ service: resolved.shift, guards }),
  )
  app.use(
    `${env.apiPrefix}/work-schedules`,
    ...session,
    createWorkScheduleRoutes({ service: resolved.workSchedule, guards }),
  )
  app.use(
    `${env.apiPrefix}/schedule-assignments`,
    ...session,
    createScheduleAssignmentRoutes({ service: resolved.scheduleAssignment, guards }),
  )
  app.use(
    `${env.apiPrefix}/holidays`,
    ...session,
    createHolidayRoutes({ service: resolved.holiday, guards }),
  )
  app.use(
    `${env.apiPrefix}/leave`,
    ...session,
    createLeaveRoutes({
      controller: createLeaveController({
        service: resolved.leave,
        configuration: services.leaveConfiguration ?? leaveConfigurationService,
        accrual: services.leaveAccrual ?? leaveAccrualService,
        reports: services.leaveReport ?? leaveReportService,
        attendance: services.leaveAttendance ?? leaveAttendanceService,
      }),
      guards,
    }),
  )

  app.use(notFound)
  app.use(errorHandler)

  return app
}

export const app = createApp()

export default app
