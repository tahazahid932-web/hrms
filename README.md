# Systems Workforce

Systems Workforce is an enterprise software platform. This repository holds the
backend API, the browser client and the design documentation for the modules that have
been implemented: authentication and authorization, the employee directory and employment
lifecycle, attendance, leave management, and employee self-service. The database schema is
complete but no migration has been applied, because PostgreSQL is not available in this
environment — see [Release scope](#release-scope-ess-closure).

## Purpose

Provide a single codebase for the Systems Workforce product, split into a browser
client and a backend API server that are developed and deployed independently.

## Repository layout

```text
project/
├── client/   React single-page application (Vite)
├── server/   Node.js backend API (ES modules)
├── docs/     Project documentation
├── .gitignore
└── README.md
```

## Technology stack

| Layer      | Technology                                        |
| ---------- | ------------------------------------------------- |
| Frontend   | React 19, JavaScript (JSX), Vite 8                        |
| Backend    | Node.js, Express 5, Prisma 7 with the `pg` driver adapter |
| Database   | PostgreSQL                                                |
| Language   | JavaScript only, no TypeScript                            |
| Versioning | Git                                                       |

Not yet added: a state-management library and a UI framework (Tailwind CSS); employee contracts and
payroll (including payslips). Session authentication and role-based authorization exist (see
`docs/backend/BACKEND_FOUNDATION.md`), the
employee directory and profile are implemented (see `docs/backend/EMPLOYEE_MANAGEMENT.md`),
confirmation, transfer, promotion, status change and termination are implemented in the API (see
`docs/backend/EMPLOYMENT_LIFECYCLE.md`), and the permission catalogue, the system roles and the
first administrator are provisioned by command (see `docs/backend/RBAC_PROVISIONING.md`). Database
access exists and the services query it, but no migration has been applied to a real database yet.

## Getting started

Frontend:

```bash
cd client
npm install
npm run dev     # development server
npm run build   # production build to client/dist
npm test        # routing policy and self-service view-model tests (no DOM, no browser, no server)
```

Backend:

```bash
cd server
npm install
cp .env.example .env    # optional; DATABASE_URL may stay empty for now
npm run dev             # development server with reload
npm run check           # syntax check
npm test                # unit tests (no database required)
```

`DATABASE_URL` is optional. Without it the API still starts and serves liveness; the
readiness endpoint reports `not-configured` with HTTP 503, and resource endpoints answer
503 without leaking the connection string. See
`docs/backend/BACKEND_FOUNDATION.md` for the Prisma client lifecycle, the environment
variables, and the difference between liveness and readiness, and
`docs/backend/REFERENCE_DATA_API.md` for the reference data endpoints and
`docs/backend/EMPLOYEE_MANAGEMENT.md` for the employee endpoints.

## Status

Reference data foundation plus authentication, authorization, the employee directory and the
employment lifecycle. The backend exposes liveness and readiness endpoints, a Prisma client
lifecycle, CRUD services for organisation,
branches, locations, departments, designations and positions, session authentication under
`/api/v1/auth` (login, logout, logout-all, password change, current user, lockout, forced password
change), deny-by-default permission checks with organisational scope on every business route, the
employee directory and profile under `/api/v1/employees` (list, read, create, update), and the
employment lifecycle under `/api/v1/employees/:id` (confirmation, transfer, promotion, status
change, termination), and attendance under `/api/v1/attendance`: self-service check-in, check-out,
own records and correction requests, plus the administrative list, detail, employee history,
summary, correction review and absence finalization. Shift, work schedule, schedule assignment and
holiday configuration live under `/api/v1/shifts`, `/api/v1/work-schedules`,
`/api/v1/schedule-assignments` and `/api/v1/holidays`. The permission catalogue (44 permissions),
five system roles and their 123 mappings are provisioned idempotently by `npm run provision:rbac`,
and the first administrator by `npm run provision:admin`; an installation provisioned by an earlier
milestone gains a later milestone's new permissions and their role mappings in one run. The five
lifecycle permissions are assigned to `SYSTEM_ADMIN` and `HR_ADMIN` and to no other role, so an
employee account, or a manager outside those two roles, is refused them; the nine attendance
permissions are described in `docs/backend/ATTENDANCE_MANAGEMENT.md` §7. Role assignment and
role-permission configuration still have no HTTP route, and system roles are protected from
ordinary role management. Attendance self-service needs no permission and no role: it uses the
authenticated user's own `hr_employee` link. Employee contracts, documents and payroll are not
implemented.

A6 is complete in code — implementation, corrective hardening and the RBAC assignment — with
database deployment outstanding. No migration has been applied to any database: the A6
permission-enum migration is prepared, `npm run provision:rbac` must run after it to create the five
permissions and the ten lifecycle mappings, and a second run must confirm idempotency. The seven
PostgreSQL checks owed are listed in `docs/backend/EMPLOYMENT_LIFECYCLE.md` §11; nothing has been
verified against PostgreSQL.

A7 (attendance) is complete in code: business-time derivation, self-service punch and correction
flow, administrative reads and reporting, absence finalization, and the shift/schedule/holiday
configuration surface. Its migration `20261222190000_attendance_foundation` is prepared and
**unapplied**, so the nine attendance permissions must be provisioned after it, and the seven
PostgreSQL checks in `docs/database/IMPLEMENTATION_STATUS.md` (A7.1 deployment list) are still
owed. The module's specification, decisions and implemented surface are in
`docs/backend/ATTENDANCE_MANAGEMENT.md`.

The client signs in, stays signed in across reloads, changes an administrator-set password, and
signs out; route guards keep a signed-out user on `/login` and a flagged account on
`/change-password`, and refuse a post-login destination that points off-site or back at an
authentication screen. The browser is told who the caller is and never what the caller may do: every
request is still authorised on the server. The endpoints, the cookie, the `/me` shape, the forced
change and the guard semantics are in `docs/backend/AUTHENTICATION_SESSIONS.md` (ESS-01).

Employee self-service is implemented for its first slice (ESS-02). An authenticated employee opens
`/employee/dashboard`, which loads their own employment context from `GET /api/v1/ess/context`, and
`/employee/profile`, which reads their own record from `GET /api/v1/ess/profile`. Both routes resolve
the employee from the session through `requireOwnEmployee()` and take no identifier from the request,
so no query string or path can reach another employee; the authority is ownership of the employee
row, not an RBAC grant. The payloads carry no UUID at all and no HR-only field. There is no write
route yet, so the profile is read-only by construction. The endpoints, the two payloads, the
lifecycle behaviour and the screens are in `docs/backend/ESS_CONTEXT_AND_PROFILE.md` (ESS-02).

Employee attendance self-service is implemented on top of it (ESS-03). The same
`/employee/*` area now serves the employee's own attendance: `/employee/attendance` checks in and
out, shows today's state and lists their own history for a chosen date range; `/employee/schedule`
shows the assignment in force, its weekly pattern, the resolved days ahead, and the holidays that
apply to their branch; `/employee/corrections` files and follows correction requests. The dashboard
carries today's card with the two punch buttons. Five of the six endpoints are the attendance routes
of A7 used unchanged under `/attendance/me`; ESS-03 adds one read-only endpoint,
`GET /attendance/me/schedule`, which resolves each day with the same function the punch flow uses, so
the screen cannot show a different answer from the one the service acts on. No route takes an
employee identifier, and punches are stamped (and corrected, and approved) entirely on the server.
The endpoints, the payloads, the status interpretation, the schedule and holiday rules, the
correction workflow and the limitations are in `docs/backend/ESS_ATTENDANCE.md` (ESS-03).

An employee whose employment has ended keeps that read access and loses every self-service write
(ESS-02.1, decision D2). The rule is enforced by the self-service guard itself —
`requireOwnEmployee({ write: true })` re-reads the employment on every write and refuses a
terminated, inactive or unresolvable one with `409`, before the controller runs. It covers all eight
existing self-service write routes in attendance and leave: check-in, check-out, correction request
and cancel, and leave create, edit, submit and withdraw. Administrative routes are untouched, so HR
can still cancel a leaver's pending request. The rule, the enforcement point, the full route audit
and the failure behaviour are in `docs/backend/ESS_CONTEXT_AND_PROFILE.md` §12–17.

Three further slices extend self-service without changing it. Employees can ask Human Resources to
change an allowlisted personal detail and follow the decision (`/employee/profile/change-requests`,
ESS-06); upload a document, which is stored locally and marked as awaiting review
(`POST /ess/documents`, ESS-07); and read one inbox of decisions about their own record
(`/employee/notifications`, ESS-08). The allowlist, the byte-level type check on uploads, the
transactional notifications and the deliberate absence of a download route are in
`docs/backend/ESS_CHANGE_REQUESTS_DOCUMENTS_AND_INBOX.md`.

Leave management (LM) is implemented in code and unapplied: `docs/backend/LEAVE_MANAGEMENT.md`
records the decisions, the endpoints and the verification status, and
`docs/database/IMPLEMENTATION_STATUS.md` §20 lists the deployment steps still owed. Its
self-service write routes are covered by the ESS-02.1 guard described above.

Employees can also ask Human Resources to cancel an approved leave (ESS-09). The self-service
surface files the request and can withdraw it while it is still pending; it cannot cancel the
leave. HR decides, and an approved cancellation runs the leave module's own
`leaveService.cancelWithin`, so the balance, the attendance projection and the audit trail move
through the one path the module already had. The notice period, the eligibility rules, the two
screens and the HR queue are in `docs/backend/ESS_LEAVE_CANCELLATION_REQUESTS.md`.

## Release scope (ESS closure)

This section is the release statement. It says what is implemented, what is deliberately absent,
and what has **not** been verified, so no reader has to infer it from the milestone notes above.

### Implemented, in code

| Area | Surface |
| --- | --- |
| Foundation | Health and readiness (`/api/v1/health`), Prisma client lifecycle, environment validation, error envelope |
| Authentication | `/api/v1/auth` — login, logout, logout-all, change password, current user, lockout, forced password change; `HttpOnly` session cookie, revoked on password change |
| Authorization | Permission catalogue of 44 codes, five system roles, 123 mappings, deny-by-default guards with organisational scope on every business route |
| Reference data | Organisation, branches, locations, departments, designations, positions under `/api/v1` |
| Employees | Directory and profile under `/api/v1/employees`; lifecycle under `/api/v1/employees/:id` (confirmation, transfer, promotion, status change, termination) |
| Attendance | `/api/v1/attendance` — self-service punch, own records, corrections; administrative list, detail, history, summary, review, absence finalization |
| Configuration | `/api/v1/shifts`, `/api/v1/work-schedules`, `/api/v1/schedule-assignments`, `/api/v1/holidays` |
| Leave | `/api/v1/leave` — types, policies, balances, accrual, applications, approval, cancellation, reports |
| Self-service | `/api/v1/ess` — context, profile, own requests, documents, notifications, profile change requests, leave cancellation requests; browser routes under `/employee/*` |

### Deliberately absent

| Absent | Why |
| --- | --- |
| Payroll and payslips | No payroll slice exists: no payroll run, no payslip row, no publication, no approval workflow. `EmployeePayrollProfile` holds structural reference to pay data only. The one payroll-named route, `GET /api/v1/leave/reports/payroll-inputs`, reports **days** per employee — valuation, rates and currency belong to Payroll. `test/releaseScopeGuard.test.js` pins the route table to that single entry. |
| Employee contracts | Designed, not implemented. |
| Document download | ESS-07 stores files with a generated key and no download route; there is no document authorization model beyond "the row is yours", so serving bytes is a separate decision. |
| Administrative role assignment and role-permission configuration | No HTTP route; provisioning is a command. |
| Administrator password reset over HTTP | Service exists, route deliberately not mounted. |
| Access restrictions (BR-12) | Designed, not enforced. |
| Email, SMS and push notifications | Only `IN_APP` rows are written; nothing claims a delivery channel that is not configured. |

### Database status

PostgreSQL is **not available** in this environment. Fourteen migrations are prepared and
**none has been applied**. Consequently:

- no database integration has been verified;
- the constraints that live only in SQL — the leave exclusion constraint, the ledger uniqueness
  rules, the employment-history trigger, the append-only audit trigger, the `ON_LEAVE` CHECK — are
  unverified until a database exists;
- every service test runs against the fake database, which models those rules but cannot prove the
  server enforces them;
- `docs/database/IMPLEMENTATION_STATUS.md` §21 records the migration-readiness audit: 14
  migrations with unique, strictly increasing timestamps; 61 Prisma models, 61 mapped tables and 61
  tables created by the migrations; 57 enums and 57 `CREATE TYPE` statements.

When a database is provisioned: set `DATABASE_URL`, run `npm run db:migrate`, run
`npm run db:generate`, then `npm run provision:rbac` and `npm run provision:admin`.

### Verification performed

| Check | Command | Result |
| --- | --- | --- |
| Server unit, route and service tests | `cd server && npm test` | 1154 pass, 0 fail, 43 skipped (the 43 are the integration suite) |
| Server with a real database | `TEST_DATABASE_URL=… npm test` | **1197 pass, 0 fail, 0 skipped** |
| Migration SQL audit (static) | `node --test server/test/migrationSqlAudit.test.js` | 9 pass |
| PostgreSQL catalog checks | `node --test server/test/integration/schema.test.js` | 9 skipped without `TEST_DATABASE_URL`; **9 of 9 pass** against the local server: 61 tables, 141 foreign keys, 9 exclusion constraints, 7 triggers, 1 view |
| PostgreSQL behaviour | `node --test server/test/integration/*.test.js` | **49 tests pass** (34 behavioural + 9 catalog + 6 gate) — refusals at `23505`, `23503`, `23514`, `23P01`, `22P02`, lock waits at `55P03`, five roles resolved, `SELF` denial |
| Migration readiness | `node --test server/test/migrationReadiness.test.js` | 11 pass |
| Release scope guard | `node --test server/test/releaseScopeGuard.test.js` | 4 pass |
| Prisma schema | `npx prisma validate` | valid |
| Server syntax | `npm run check` | 148 files |
| Storage containment | `node --test server/test/storageContainment.test.js` | **6 pass** on a real temporary root: traversal, symlink escape, digest, mode, missing file, no overwrite |
| Client tests | `cd client && npm test` | 106 pass |
| Client lint | `cd client && npm run lint` | 0 findings |
| Client build | `cd client && npm run build` | built |

### Known limitations

- Nothing above is a database claim: the migration SQL, the constraints and the concurrency
  behaviour of the row locks remain unverified. `docs/production/DATABASE_READINESS.md` lists
  exactly which guarantees are SQL-only and which scenarios must pass before that changes.
- Production readiness was audited separately: `docs/production/PRODUCTION_READINESS_AUDIT.md`
  is the index, with `SECURITY_REVIEW.md`, `DATABASE_READINESS.md` and `DEPLOYMENT_READINESS.md`
  beside it. The system is not deployable yet — see the verdict in that audit.
- A local PostgreSQL 16.16 server is provisioned for testing (`127.0.0.1` only, database
  `systems_workforce_test`, role `sw_test`); its credential is outside the repository in
  `~/.config/systems-workforce/test-database.env`. There is no systemd here, so start it with
  `sudo pg_ctlcluster 16 main start`.
- The 14 migrations are applied to `systems_workforce_test` and constraints have been shown to
  refuse invalid writes. The plan's 14 behavioural scenarios are not all executed: 5 are,
  6 are partial and 3 are outstanding — `docs/production/DATABASE_READINESS.md` §7.3 lists each one.
  `docs/production/DATABASE_READINESS.md` lists the 18 guarantees, the 18 unindexed foreign-key
  columns, and the exact steps to prove them.
- Sign-in is throttled per client address (10 failures / 15 minutes, `RATE_LIMIT_LOGIN_MAX`) in
  addition to the per-account lockout. The counters live in the process, so several API instances
  multiply the limit and a restart clears it.
- Self-service notifications are in-app only.
- The document upload provider is local disk (`UPLOAD_DIR`); no cloud provider is configured.
- Payroll inputs are quantities, not money, and are not consumed by anything yet.
- The sidebar lists the unbuilt modules — Payroll, Recruitment, Performance, Training and the
  Operations group — as non-navigable "Soon" placeholders. `Sidebar.jsx` renders a `span`, not a
  link, whenever a nav item has no `to`, so none of them is a dead link; a placeholder is added by
  listing the item without a destination.
- The administrative leave reports and the schedule-assignment list accept an `employeeId` filter.
  It narrows a result the caller could already read; it never grants access. Each site proves that
  independently (`scopeIncludes`/`assertScopeIncludes`, `canAccessEmployee`) and throws `403` when
  the identifier is outside the caller's scope.
