# AGENTS.md — Systems Workforce

Repository memory for agents working in this codebase. Keep it current; it is loaded for every
session.

## Layout

```
server/            Node backend, ES modules (no build step)
  src/             application code
    attendance/    pure domain helpers (business time, plan resolution, derivation)
    services/      Prisma-backed services; one per resource, created by a factory
    controllers/   HTTP adapters; one factory per resource, default export a singleton
    routes/        Express routers; guards applied per route
    validation/    payload and query rules, all errors are ValidationError(400)
    authorization/ permission + scope resolution (A3/A5)
    provisioning/  permission and role catalogue, RBAC provisioning
  test/            node:test files and test/support helpers (fake Prisma, HTTP server)
  prisma/          schema.prisma and prepared migrations
client/            React + Vite; design system, shell, dashboards and the ESS screens
docs/              backend and database documentation (kept in sync with code)
```

## Commands (run inside `client/`)

- `npm run lint` — `oxlint`; **a warning is a defect**, the gate is "no output"
- `npm test` — `node --test`; **615 tests**, no DOM and no browser. A bare `node --test` also
  executes `test/support/*.js` (shared helpers) as an empty file, which reports one extra "test";
  `node --test test/*.test.js` is the exact count
- `npm run build` — production build; the dev-only `/__ui` gallery must be **absent** from
  `dist/assets/*.js` (`grep __ui dist/assets/*.js` returns nothing)
- `npm run dev` — Vite; `/__ui` is the design-system gallery

## Commands (run inside `server/`)

- `npm test` — full suite with `node --test` (no database required; uses `test/support/fakeDb.js`).
  The files that are *not* unit tests — the audit-log guards, RBAC provisioning, the concurrency
  cases — reach for Prisma, so without `TEST_DATABASE_URL` they **fail rather than skip** (87 of them
  at the time of writing). That is not a regression: `npm run test:db` is the gate that counts
- `npm run test:db` — the same suite with `TEST_DATABASE_URL` set, behind a gate that fails if any
  database test skipped or fewer than 1284 tests passed. This is the CI gate; `npm test` is not
- `node --test test/<file>.test.js` — one file; `--test-name-pattern="..."` to narrow
- `npm run check` — syntax check over every source file
- `npm run check:drift` — compares the live database with `prisma/expected-schema-drift.json`; needs
  `DATABASE_URL`. Exits 2, not 0, when it cannot run
- `npm run db:migrate:deploy` — `prisma migrate deploy`, the only migration path (see below)
- `npx prisma validate` / `npx prisma generate` — schema checks (no database connection needed)

## Hard constraints

- JavaScript/JSX only. No TypeScript, no `.ts`/`.tsx` files, no type annotations.
- Server is ES modules; imports need the `.js` extension.
- No Docker: the repository ships no `Dockerfile` or compose file and nothing in the build produces a
  container. The PostgreSQL instance in CI is a disposable test service, not a deployment artifact.
- The `origin` remote is `github.com/tahazahid932-web/hrms`. Commits go to a feature branch and reach
  `main` through a reviewed pull request, never by pushing to `main` directly; CI runs on every push
  and pull request.
- Database access is confined to disposable databases. The integration suite refuses any target whose
  database name does not end in `_test` (`test/integration/support.js`), so no test, script or routine
  may be pointed at a shared or production database.
- Migrations are committed in `prisma/migrations` and applied, not left prepared: CI applies the full
  history to an empty database and then runs `npm run check:drift`. The deploy-only rule is under
  *Production readiness*.
- Exactly five system roles: `SYSTEM_ADMIN`, `HR_ADMIN`, `HR_MANAGER`, `OPERATIONS_MANAGER`,
  `DEPARTMENT_MANAGER`. There is no `EMPLOYEE` role; self-service is ownership-based.
- Permission codes are `resource.action` with exactly one dot, and the action must exist in the
  Prisma `PermissionAction` enum.
- No new dependencies without a stated compatibility reason. Error classes come from
  `src/utils/AppError.js`; the audit writer is `src/services/audit.service.js`.
- Documentation must stay current. `test/attendanceDocs.test.js` and `test/leaveDocs.test.js`
  fail when their module's document, the permission catalogue or the route table drift apart.

## Conventions that matter in review

- Services take `{ db, audit, authorization }` via a factory and default to the real singletons, so
  tests inject the fake database without mocks of business logic.
- Every write is audited inside the same `db.$transaction` as the write; a failed audit aborts it.
- Authorization is two-step: `requirePermission(code, { scope: PERMISSION_ONLY })` at the route,
  then `canAccessEmployee` in the service against the loaded row. Scope is never trusted from the
  request.
- Business dates are `YYYY-MM-DD` in `BUSINESS_TIMEZONE`; shifts store local wall-clock times
  without a zone. Timestamps in payloads must carry an explicit zone.
- Literal route segments (`/me`, `/summary`, `/corrections`, `/finalization`) are registered before
  `/:id`.

## The client/server test boundary

The client's contract tests import server source — five validation modules (`employee`, `employment`,
`attendance`, `schedule`, `profileChange`) and two provisioning catalogues (`permissionCatalogue.js`,
`roleCatalogue.js`) — so the two cannot drift silently. That only works while those modules are
dependency-free: nothing in the validation or catalogue layer may import
`@prisma/client`, `dotenv` or the database client. Enum lists live in `server/src/domain/enums.js`,
pinned value-for-value to the generated client by `server/test/enumCatalogue.test.js`; pure date
formatting is `server/src/utils/isoDate.js`, while anything needing `BUSINESS_TIMEZONE` stays in
`utils/businessDate.js` and `attendance/zonedTime.js`.

The `client` CI job installs `client/` dependencies only. If it fails with `ERR_MODULE_NOT_FOUND`,
a new server import has crossed that boundary: fix the layering, not the workflow.

## Accrual runs serialise per employee

`runMonthlyAccrual` takes `lockEmployeeRow` before planning, like every other ledger writer. Without
the lock two concurrent runs both read "no entry for this period", the unique key rejects the loser,
PostgreSQL aborts its transaction (so the ledger's `P2002` recovery cannot re-read) and the employee
is reported as failed while the ledger still looks correct.

## Attendance module (A7) quick facts

- `attendance.read` / `attendance.update` / `attendance.approve`; `shift.read|create|update`;
  `work_schedule.create|update`; `schedule.assign`. Nine codes. The catalogue total is now 44
  permissions and 123 mappings over the five roles (37/101 was the A7 close; leave added seven codes
  and twenty-two mappings).
- `ABSENT` is written only by `POST /api/v1/attendance/finalization` (idempotent, max 7 days,
  past-only). A missing punch is `MISSING_PUNCH`, never `ABSENT`.
- Correction statuses: `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`. No `APPLIED`. Approval and
  application are atomic; self-approval and editing one's own record are refused.
- The fake database simulates uniqueness, CHECK-style constraints and clock-event immutability.
  PostgreSQL-only behaviour (FKs, exclusion constraint, triggers, locks) is unverified until the
  migration is applied.

## Leave module (LM) — implemented through LM-9

- Specification *and* current record: `docs/backend/LEAVE_MANAGEMENT.md` §1–§11 (requirements,
  decisions) and **§12 (implementation status)**. §12 is the part to update when the code moves;
  §8/§11 stay as the approved proposal.
- Settled and implemented: **LD-02** (a run always credits the *previous* month; a month that has
  not ended is refused), **LD-09** (`allowNegativeDays` removed; no negative balance anywhere),
  **LD-05** (idempotent opening balance), **LD-04** (carry-forward expiry).
- Binding and unchanged: **D-05** (one approval engine, `core_approval_*`), **D-06** (AI never
  approves), **D-12** (ledger of record + rebuildable cache), **BR-15** (`ON_LEAVE` requires
  `leave_application_id`), **Q-05** (seven-year retention).
- Files: `src/leave/{leaveDays,overlap,leaveCalendar,policyResolution,entitlement}.js`,
  `src/services/{leave,leaveLedger,leaveAccrual,leaveConfiguration,leaveAttendance,leaveReport,leaveAudit,approvalEngine}.service.js`
  (plus `leaveAudit.js`), `src/controllers/leave.controller.js`, `src/routes/leave.routes.js`,
  mounted at `/api/v1/leave` in `src/app.js`.
- Permissions (7): `leave.read`, `leave.approve`, `leave.update`, `leave_balance.read`,
  `leave_balance.update`, `leave_accrual.execute`, `leave_type.update`. Catalogue total 44. The
  §9 proposal used dotted names (`leave.cancel`, `leave.balance.adjust`, `leave.accrual.run`,
  `leave.type.manage`); §12.6 records the mapping — do not reintroduce the old names.
- Balance invariant: `available = entitled + accrued + carried_forward + adjusted − used − pending`.
  `leave_balance` is a cache; `leave_accrual` is the record. `reconcile` must use
  `ledger.deriveCounters`, never `recompute(create:false)` (which returns the stored row and can
  therefore never find drift).
- Attendance: approval writes `ON_LEAVE` projections through `leaveAttendance.service.js`;
  cancellation, rejection and release *restore* what a projection replaced (or remove the row it
  created) and mark the journal entry released. A punch, an administratively corrected row or a row
  owned by another application is never overwritten: it is reported as a conflict. The
  `leave_attendance_projection` journal is what makes that reversible.
- Payroll: reports are `boundary: 'QUANTITY_ONLY'` — days, never money.
- Policy eligibility: establishment is a gate, not a weight. An office policy never matches a
  factory employee; an employee with no recorded `establishmentType` matches only global
  (`establishmentType = null`) policies. Two equally ranked candidates raise a conflict.
- Statutory status records what the row claims, in four states: `VERIFIED` (figure + evidence),
  `PENDING_VERIFICATION` (figure claimed, evidence outstanding), `NOT_APPLICABLE` (assessed, no
  floor), `UNDER_REVIEW` (not assessed). Only `VERIFIED` makes a figure operative; a claim is
  reported as a claim. `UNDER_REVIEW` is the column default and the fail-closed read for an unknown
  value — never treat a figure-less row as "no obligation". `requires_confirmation` is a *probation*
  eligibility gate, a separate axis the constraints do not consult. `POST /policies/:id/verify`
  needs `leave_type.update` **and** `leave_balance.update`, a reference, and the confirmed
  `statutoryMinimumDays` when the row has no figure — including a `NOT_APPLICABLE` or
  `UNDER_REVIEW` one, which is how counsel closes the factory question.
- Idempotency: `adjustBalance` requires a client `operationKey` (8–64 chars); opening balances take
  one optionally because `OPENING-<year>` is already deterministic.
- Cross-year requests split at 31 December; the preview reports `allocation` and writes nothing.
- Access: a decision proves the caller reaches the *employee*, not only the step's permission
  (`assertLeaveEmployeeScope` inside `decide`); the queue and the administrative list resolve the
  caller's employee scope, re-check every row and never trust a scope from the request. The list
  paginates and honours its `status` filter; the queue is capped at 500 candidates and reports
  `truncated`.
- Approval signatures: one `APPROVE` per person per step per request. `decide` refuses a repeat with a
  `409` naming the signature already on file; `COMMENT`, `DELEGATE` and `REQUEST_CHANGES` may repeat.
  The rule is enforced in the transaction, not by an index — the partial unique index that would also
  enforce it is documented in `docs/backend/LEAVE_MANAGEMENT.md` above §12.4, with the duplicate
  preflight that must pass first (deleting a signature would break F-01).
- Queue cursors carry the database's timestamp, not a `Date`. `submitted_at` is `timestamptz(6)` and a
  JavaScript `Date` holds milliseconds, so the approver queue projects
  `to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` and binds the cursor back
  as `timestamptz` in `(submitted_at, id) > ($1, $2)`. Never rebuild that token from a hydrated row or
  from `toISOString()` — a truncated cursor re-serves its row and, at `limit = 1`, never advances.
  `test/leaveQueuePrecision.test.js` is the guard; it is not a PostgreSQL integration test.
- Durability rules worth not breaking: the audit write happens inside the same transaction, so a
  failed audit rolls the ledger back; a lost `P2002` race on the ledger converges on the winning
  entry; a colliding application number is retried once; a decision whose `updateMany` matches
  nothing is a `409` and writes no history or attendance.
- Tests: `leaveDomain`, `leaveValidation`, `leaveEntitlement`, `leaveAccrual`, `leaveLifecycle`,
  `leaveConfiguration`, `leaveReports`, `leaveRoutes`, `leaveController` (handlers, scope, filters,
  queue paging), `leaveRemediation` (rollback, projection barriers, request limits, races),
  `leaveStatutory`, `leaveResiduals` (batch isolation, probation, override precedence, termination,
  the three request limits, audit identity), `approvalEngine`, `leaveDocs` (drift guard over this
  module's document, permissions and routes). The exact counts live in
  `docs/backend/LEAVE_MANAGEMENT.md` §12.7 rather than here, which is what drifted. `leaveRoutes`
  only proves the router is wired — it never invokes a handler, so handler-level bugs need
  `leaveController`.
- Raw SQL: PostgreSQL refuses `uuid = text`, so every `$queryRaw` predicate on a uuid column binds
  its parameter as `${id}::uuid`. `test/support/fakeDb.js` now models that strictness (error 42883)
  so a lock statement that drops the cast fails in tests instead of only in production.
- The fake database has **no relation joins**. Services fetch child rows (leave days, workflow
  steps, leave types, employees) with an explicit second query rather than a nested `select`; this
  is also valid Prisma and is what keeps the services testable without a server. When adding code
  here, follow the same shape.
- Migrations authored during LM: `20261222213000_leave_balance_adjusted_signed` (allows
  `adjusted_days` to go negative while the derived balance may not) and
  `20261223120000_leave_remediation` (`hr_employee.establishment_type`, policy verification
  evidence with its CHECK constraints, `leave_attendance_projection`).
- Batch accrual: each employee runs in its own transaction, so one failure is reported (with the
  `ValidationError` reason, not the bare message) and rolls back only that employee. The run is
  audited to the operator; the days it writes are audited as `actorType: SYSTEM` with the operator
  in `requestedByUserId`, because `actorUserId: null` is the only way to produce `SYSTEM`.
- Still unverified until a database is contacted: exclusion constraint on overlapping requests,
  append-only trigger, `ON_LEAVE` CHECK, ledger uniqueness under concurrency, and the SQL of the
  prepared migrations (`20261224090100` included) — none of it has been executed.

## Authentication and sessions (ESS-01)

- Specification *and* record: `docs/backend/AUTHENTICATION_SESSIONS.md`. Server:
  `src/routes/auth.routes.js`, `src/controllers/auth.controller.js`,
  `src/middleware/authenticate.js`; client: `client/src/auth/`, `client/src/api/`,
  `client/src/app/providers/AuthProvider.jsx`, `client/src/modules/auth/`.
- `GET /me` returns identity and `mustChangePassword` only — no permissions, no hash, no token. The
  client picks a landing dashboard from `accountType` and never treats `/me` as proof a request will
  be allowed.
- `GET /me` is outside the password-change guard on purpose; the client cannot choose between "sign
  in" and "change your password" without it. Every business router has the guard mounted in `app.js`.
- `POST /logout` uses the *optional* session middleware: it revokes when a session exists and clears
  the cookie either way, so a stale tab signs out cleanly instead of erroring.
- `changePassword` refuses a new password identical to the current one — without that check a forced
  change can be satisfied without changing anything. It then revokes every session including the
  caller's, so the client is signed out by design.
- The client's guard decisions are plain functions in `client/src/auth/session.js`
  (`resolveGuard` → `wait`/`render`/`navigate`), tested with `node --test` in `client/test/`. The
  guards in `guards.jsx` only carry the answer out.
- `safeRedirect` refuses off-site targets **and** `/login` and `/change-password`: a signed-in user
  sent back to an authentication screen bounces out of it again, which is an endless redirect. This
  was a real defect found by driving the UI, not by a test.
- The post-password-change confirmation travels in provider state (`flash`), not router state: the
  guard performs that redirect, so state written by the page is replaced before it is read.

## Employee accounts (ESS-00)

- Specification *and* record: `docs/backend/EMPLOYEE_ACCOUNTS.md`. Command:
  `npm run provision:employee -- --employee <uuid> --actor-email <admin email>`.
- Files: `src/provisioning/employeeAccountProvisioning.service.js`,
  `scripts/provision-employee-account.js`, `scripts/support/hiddenPrompt.js`,
  `test/employeeAccountProvisioning.test.js`.
- There is **no** self-registration: no route, no invitation, no link-your-own-record path. The
  service is the only writer of `hr_employee.user_id` outside employee create/update.
- Authority is `employee.create` plus `canAccessEmployee` on the target row — no new permission
  code, no sixth role, no `EMPLOYEE` role. The account gets **no role assignment** at all:
  self-service authority is ownership (`requireSelf`), not a grant.
- `account_type = EMPLOYEE`, `must_change_password = true`, `password_changed_at` stays null. The
  initial password is operator-supplied and hashed before the write (same contract as the
  administrator reset); it is never printed, returned or audited.
- Eligibility reuses the attendance facts (`loadEmploymentState`): soft-deleted → 404; inactive,
  terminal status, termination date reached, unresolvable status → 409. Re-checked inside the
  transaction under `lockEmployee`.
- The link is a compare-and-set (`updateMany` where `userId IS NULL`) and must match exactly one
  row; a loser rolls its new account back. `uq_hr_employee_user_id_live` is the backstop. Neither
  is verified against PostgreSQL.
- Audit: `CREATE auth_user` (module `AUTH`) + `UPDATE hr_employee` / `changedFields: ['userId']`
  (module `HR`), actor is the real administrator. Refusals are `ESCALATE` in their own
  transaction; a refusal by a principal with no grant is not audited.
- An existing account is never reused or taken over, including a soft-deleted one — same choice as
  the bootstrap, and it means an address is not recycled automatically.

## Employee self-service (ESS-02)

- Specification *and* record: `docs/backend/ESS_CONTEXT_AND_PROFILE.md`. Server:
  `src/services/ess.service.js`, `src/controllers/ess.controller.js`, `src/routes/ess.routes.js`,
  mounted at `/api/v1/ess` in `app.js`. Client: `src/api/ess.js`, `src/ess/{paths,viewModel}.js`,
  `src/hooks/useEssResource.js`, `src/modules/dashboard/EmployeeDashboard.jsx`,
  `src/modules/ess/`.
- Two read routes only: `GET /ess/context` (identity, employment summary, account facts) and
  `GET /ess/profile` (own record, addresses, emergency contacts). No `/:id`, no write route — a
  path-based attempt or any write method is a `404`.
- Both use the A7 guard `requireOwnEmployee()` unchanged: the employee comes from `req.selfEmployee`,
  which is resolved from `req.auth.user.id`. Ownership is the authority; `employee.read` would refuse
  every provisioned employee, who holds no role.
- The employee select omits `userId`, `managerEmployeeId`, `terminationReason`, `photoAttachmentId`,
  `establishmentType`, `deletedAt` and timestamps, so an HR-only column is never loaded. Reference
  data is projected to `{code,name}`/`{code,title}`: **the payloads contain no UUID at all**, so
  there is nothing a client could send back as an input. The server test asserts that with a regex.
- `designation.title` = position `titleOverride` ?? designation title ?? `null`. An unresolvable
  reference is `null`, never a bare id.
- Terminated employee with a live row → `200`. Soft-deleted row, duplicate live row or no row → the
  same `403 Forbidden`; the reason (`NOT_LINKED`, `AMBIGUOUS`, `DELETED`) is logged only. Account
  deactivation is what ends access (`401`, session revoked); there is still no automatic
  deactivation on termination. Termination never restricts a read (ESS-02.1).
- Client screens derive every value from the response through pure view models
  (`client/src/ess/viewModel.js`); a `null` field produces no row and a section with no rows shows an
  explicit empty state. Nothing is hardcoded and no placeholder figures are shown for the modules
  that do not exist yet.
- The ESS screens live under `/employee` and link only to each other; a client test reads both files
  and fails if `/admin` or `/employees` appears. `client/src/ess/paths.js` is the only place those
  paths are written.
- Test support: `fakeDb.js` gained `employeeAddress` and `employeeEmergencyContact`, and
  `compareValues` now orders booleans (`ORDER BY is_primary DESC` needs it).
- Reads write no audit row — same as every other read in the application.

## Employee attendance self-service (ESS-03)

- Specification *and* record: `docs/backend/ESS_ATTENDANCE.md`. Server: `GET /attendance/me/schedule`
  in `src/routes/attendance.routes.js` → `attendance.controller.js#mySchedule` →
  `attendance.service.js#schedule`; the other five endpoints are A7's, unchanged.
- **One new route, read-only.** Check-in, check-out and corrections are A7 code; ESS-03 adds only the
  schedule read. It resolves each date with `resolveDayPlan`, the same function the punch flow uses,
  so the screen cannot disagree with the service.
- `findAssignment` and `holidayApplicability` were extracted into `src/attendance/schedulePlan.js` so
  the schedule read and `resolveDayPlan` share one definition of "which assignment" and "is this a
  holiday for me". Both are fake-db friendly: the previous inline `OR: [{branchId: null},
  {branchId}]` did not match in `fakeDb.js`.
- Windows: history defaults to 30 days and is capped at 366 (`MAX_REPORT_RANGE_DAYS`); the schedule
  defaults to the business date plus 14 and is capped at 31 (`MAX_SCHEDULE_DAYS`). The history has no
  server-side pagination — the range *is* the bound.
- Payload changes are additive only: `GET /me` records now carry `shift: {name}` and
  `today.plan.shift` carries `HH:MM` wall clocks; `GET /me/corrections` no longer returns
  `reviewedByUserId` (an approver's account id is not the requester's to read).
- The client never decides validity: buttons come from the shape of today's record, and a refusal is
  rendered as the server worded it. `useEssAction` holds a synchronous one-at-a-time gate
  (`createInFlightGate`) so a double click sends one punch.
- Read-only for leavers: `useSelfEmployment` reads `GET /ess/context` for
  `employmentStatus.isTerminal` and the three attendance screens disable punches, hide the correction
  form and hide withdraw. The server refuses the same writes regardless (ESS-02.1).
- Leave is **not** integrated with attendance: there is no leave status in the attendance enum and no
  leave read in the attendance services, so a leave day is not shown as "on leave" anywhere.
- Test support: `test/support/attendanceHarness.js` appends to `seed`/`extra` rather than replacing —
  remove rows from `harness.db.$store.<model>` in place to model an employee with no assignment or an
  inactive shift.

## Employee requests and documents (ESS-04/05)

- Specification *and* record: `docs/backend/ESS_REQUESTS_AND_DOCUMENTS.md`. Server:
  `GET /ess/requests`, `/ess/requests/:type/:id`, `/ess/documents` in `src/routes/ess.routes.js` →
  `ess.controller.js` → `src/services/essRequests.service.js` / `essDocuments.service.js`.
- **Read-only.** Withdrawing stays with the module that owns the request
  (`POST /leave/me/requests/:id/withdraw`, `POST /attendance/me/corrections/:id/cancel`); the client
  calls those directly. `canWithdraw` in the list is computed from `WITHDRAWABLE_STATUSES` /
  `CANCELLABLE_STATUSES`, imported from the services that enforce them — do not add a third list.
- **Two vocabularies, never merged.** A leave application reports `LeaveApplicationStatus`, a
  correction reports `CorrectionStatus`; `type` (`leave` / `correction`) says which applies. A
  `status` filter is validated against the union, so `status=DRAFT&type=correction` is a valid
  filter that matches nothing rather than an error.
- The merge reads `skip + pageSize` rows from each source and cuts the page in memory:
  `MAX_MERGE_WINDOW` (1000) bounds `page * pageSize`, `MAX_REQUEST_RANGE_DAYS` (1095) bounds the
  range. A deep page costs more than a shallow one; that bound is the whole of the optimisation.
- **The correction half filters through its record (ESS-04/05.1).**
  `correctionFilterOf` builds `where: { attendanceRecord: { employeeId, workDate: { gte, lte } },
  status }`, which Prisma compiles into a join — ownership and the date range are decided by the
  database and no attendance row comes back for it. Do not reintroduce the shape that read
  `attendanceRecord.findMany({ where: { employeeId } })` to build an `IN` list: that cost grew with
  the employee's history on every call, and `test/essRequestsBoundedness.test.js` fails if it
  returns (seven of its sixteen tests).
- **The page is cut before it is enriched.** Records (for `workDate`), approvals and leave types are
  read afterwards for the page's rows only, so every follow-up query is bounded by the page size.
  Keep new enrichment behind that cut, not behind the merge window.
- `fakeDb.js` resolves a declared to-one relation filter (`RELATIONS`) by looking the row up by id,
  and journals every read in `db.queries` (`{ model, operation, where, take, read }`). That journal
  is how a test states a bound on what a call reads; use it instead of asserting on query text. A
  relation *select* is still unsupported.
- Open item, not applied: `@@index([attendanceRecordId, createdAt])` on `AttendanceCorrection` would
  remove the sort the current plan performs. Proposed in `ESS_REQUESTS_AND_DOCUMENTS.md` §9.1, no
  migration written — do not add one without being asked.
- `src/ess/approvalProgress.js` derives step states (`approved`, `rejected`, `changes-requested`,
  `current`, `pending`, `not-reached`) from `core_approval_request` / `_workflow_step` /
  `_action`. It never emits an approver id, account or role, and a test asserts that.
- Documents: the payload is an allowlist — `documentType {code,name,isMandatory}`, `reference`,
  dates, `status`, `verifiedAt`, `rejectionReason`, `file {name,mimeType,sizeBytes}` (or `null` for
  a soft-deleted attachment). No `storageKey`/`storageProvider`/checksum/attachment id, no
  `verifiedByUserId`, and no download URL — no storage provider is configured anywhere.
- Client: `src/ess/requestsViewModel.js`, screens `MyRequestsPage` / `MyRequestDetailPage` /
  `MyDocumentsPage`, `api/ess.js#fetchRequests|fetchRequest|fetchDocuments`,
  `api/leave.js#withdrawRequest`. Reached from the dashboard cards, not the sidebar.
- `src/app.js` builds `essRequests` from the **resolved** `attendanceCorrection` service (it calls
  `corrections.getMine`), so a test that injects a fake db gets both halves on that db.

## Change requests, uploads and inbox (ESS-06/07/08)

- Specification *and* record: `docs/backend/ESS_CHANGE_REQUESTS_DOCUMENTS_AND_INBOX.md`. ESS-09 has
  its own document (`ESS_LEAVE_CANCELLATION_REQUESTS.md`) because it owns a table and a different
  grant; do not add a milestone to this set without a written requirement.
- **ESS-06 is an allowlist, not a permission check.** `src/validation/profileChange.validation.js`
  holds the eleven eligible field keys; a request names a key, never a column or a path. Adding a
  field is a change to that table, to the migration's vocabulary note and to a test — nothing else.
  Routes: `/ess/profile/change-requests` (employee) and `/profile-change-requests` (HR,
  `employee.update`).
- Decision invariants live in two places on purpose: the service (`updateMany` on `status:
  'PENDING'` inside a `FOR UPDATE` transaction, stale `currentValue` → `409`) and the migration
  (`ess_profile_change_request_decision_complete` CHECK + the partial unique index on
  `(employee_id, field_key) WHERE status = 'PENDING'`). A decided request must satisfy
  `APPROVED ⇒ applied_at`, which is why "approve without applying" cannot be written.
- **ESS-07 reads the file's bytes, never its declared type.** `src/uploads/fileSignature.js`
  recognises PDF/PNG/JPEG/WEBP; a mismatch between the part's `Content-Type` and the bytes is `400`.
  `src/uploads/multipart.js` parses one file and ≤ 8 parts — it is not a general uploader, and the
  narrowness is the security property. Storage keys are generated (`employee-documents/YYYY/MM/
  <uuid>.<ext>`); the client filename is display only.
- The file is written before the rows and removed again when the transaction fails
  (`src/services/essDocumentUpload.service.js`). Keep that ordering: a row without a file is a lie in
  the other direction, and a file without a row is an orphan.
- **Download exists since Phase 4** — `GET /ess/documents/:documentId/download` (owner, employee taken
  from the session) and `GET /employees/:id/documents/:documentId/download` (`employee.read` **plus** a
  scope re-check against the employee the document belongs to). `src/services/documentDownload.service.js`
  + `src/controllers/documentDownload.controller.js`; the rules are in `docs/api/API_SPECIFICATION.md` §7.
  Still no signed URL and no `storageKey`/checksum/provider in any metadata response — the checksum goes
  out as an `X-Checksum-Sha256` response header, which is the one deliberate exception.
- A document that is missing, foreign, deleted, detached or whose file has gone answers the **same**
  `404`. Do not "improve" that into `403` or a distinct message: the difference is an existence oracle.
  `test/integration/documentDownload.test.js` asserts the sameness, and also that no path leaks.
- `storage.read()` resolves `realpath` on the **file**, not only on its directory, and refuses a
  non-regular file. The directory check alone cannot see a symlink whose parent is legitimate.
- **ESS-08 emits inside the caller's transaction** via `notificationService.safeRecord`, which
  swallows failures: an inbox problem must not fail a decision that was already recorded. Duplicate
  deliveries collapse on `(recipient_user_id, notification_code, entity_id)`.
- The inbox is the one ESS write that stays available after termination (plain `requireOwnEmployee`).
  `test/selfServiceWriteProtection.test.js` states that, and also scans the ESS sub-routers, so a new
  write route there cannot skip the guard.
- Client: `ess/profileChangeViewModel.js`, `ess/notificationViewModel.js`,
  screens `ProfileChangeRequestsPage` / `NotificationsPage` / `MyDocumentsPage`, and
  `api/ess.js#fetchProfileChangeOptions|submitProfileChangeRequest|uploadDocument|fetchNotifications`.
  `safeTarget()` refuses a notification link outside `/employee/` — including `..` segments, because
  `/employee/../admin` starts with the prefix and still lands in the admin area.

## Transport, CSRF and socket limits

- **Every unsafe method carries an origin check** (`src/middleware/originGuard.js`, mounted right after
  CORS and before the body parser). `Origin` first, `Referer` as a fallback, and a request with neither
  is allowed on purpose — that is a script, not a browser form. A new mutating route needs nothing;
  the guard is application-wide. A new *origin* needs `CLIENT_URL`.
- There is no CSRF token. The reasoning and the residual risk are in `docs/production/SECURITY_REVIEW.md`
  §3.1 — read it before proposing a token, and do not describe the API as "CSRF-protected by tokens".
- **Socket limits** live in `src/server.js` (`HTTP_LIMITS`, `applyHttpLimits`) and are applied in
  `src/index.js`, which builds the server with `http.createServer(app)` rather than `app.listen`.
  Keep it that way: `app.listen` hides the object the timeouts live on.
- `npm ci` **deletes the generated Prisma client**. Any clean install must be followed by
  `npx prisma generate` before the suites run, or 88 files fail with
  `does not provide an export named 'PrismaClient'`. This is why `.github/workflows/ci.yml` has that
  step, and why it must stay between `npm ci` and `npm test`.

## Leave cancellation requests (ESS-09)

- Record: `docs/backend/ESS_LEAVE_CANCELLATION_REQUESTS.md`. The employee **asks**, HR decides; the
  leave stays `APPROVED` until an approval runs the real cancellation.
- The approval calls `leaveService.cancelWithin(tx, …)` — the extracted body of `leave.cancel` — not
  a copy. One cancellation path means the ledger, the attendance release and the audit row cannot
  drift between the administrative route and the approved request.
- Routes: `/ess/leave/cancellations` (employee, write guard on `POST` and `/:id/withdraw`) and
  `/leave/cancellation-requests` (HR, `leave.update`, mounted **before** `/leave` in `app.js`).
- Idempotency is two-layered on purpose: the request row is locked and must still be `PENDING`, and
  the cancellation is a conditional `updateMany` on the application's observed status. A direct
  cancellation that lands first makes the pending approval a `409` — it must not restore a balance
  twice.
- Nobody decides their own request, even with `leave.update`; that check precedes the scope check
  because no grant can express it.
- Client: `ess/cancellationViewModel.js`, `LeaveCancellationPage`, `ESS_ROUTES.LEAVE_CANCELLATIONS`,
  `api/ess.js#fetchCancellationEligibleLeaves|submitLeaveCancellationRequest|withdrawLeaveCancellationRequest`.

## Self-service write protection (ESS-02.1, decision D2)

- Rule: an employee whose employment has ended keeps read access and loses **every** self-service
  write. Record: `docs/backend/ESS_CONTEXT_AND_PROFILE.md` §12–17.
- Enforced at the route, not in the services: `requireOwnEmployee({ write: true })`
  (`src/middleware/authorize.js`) → `assertSelfServiceWriteAllowed`
  (`src/authorization/selfServiceWrite.js`) → `employmentBarrier`
  (`src/attendance/employmentState.js`). The services are shared with the administrative callers who
  must still be able to act on a leaver's record, so "who is acting" decides, and only the route
  knows that.
- `employmentBarrier` is the **only** definition of "employment has ended": `assertPunchAllowed`
  now calls it, so a punch and a self-service write cannot disagree. Do not add a third copy of the
  three conditions.
- Refusals: inactive record, terminal status, termination date reached, unreadable status → `409`
  with a message naming the state (the caller can already read their own dates); missing employee
  row → `404`; no single live employee → `403` unchanged. Fail closed on an unreadable status — a
  write is never authorised by missing data.
- Eight routes are protected, and a test enforces the inventory: attendance `POST /me/check-in`,
  `/me/check-out`, `/me/corrections`, `/me/corrections/:id/cancel`; leave `POST /me/requests`,
  `PATCH /me/requests/:id`, `POST /me/requests/:id/submit`, `/withdraw`. Every other `/me` route is a
  read and keeps the plain guard. `POST /leave/me/requests/preview` is a POST that changes nothing,
  so it is a read.
- When adding a self-service write route: use `selfWrite`, and add the path to
  `SELF_SERVICE_WRITE_ROUTES` in `test/selfServiceWriteProtection.test.js`. That test reads the route
  files, so forgetting either half fails the suite.
- Out of scope on purpose: `POST /auth/change-password` and the logout routes (account operations,
  not employee ones) and every administrative route.
- `createAuthorizationGuards` takes an injectable `assertSelfWrite`; the HTTP harnesses bind it to
  their fake database and clock. A harness that forgets it fails loudly with `503`, not silently.

## Approval self-approval refusal (applies to every module, not only ESS)

- The refusal lives in the shared engine: `approvalEngine.authorization`
  (`server/src/services/approvalEngine.service.js`) returns
  `{ allowed: false, selfApproval: true }` when the acting user is the requester's linked account, and
  `decide` turns that into `403 "A requester may not decide their own request"`. It runs **before**
  `eligibleApprovers` and before the delegation lookup, because a grant cannot express "not
  yourself" and a delegation must not be able to introduce it.
- Do not re-implement this in a caller. ESS-06 and ESS-09 also refuse self-decision, but that is
  defence in depth: a module that routes a decision through `approvals.decide` inherits the rule.
- Found and fixed at ESS closure: leave approval previously relied on the requester not holding the
  step's permission. An HR administrator linked to an employee could approve **their own** leave,
  which contradicted `docs/backend/LEAVE_MANAGEMENT.md` §3.6. Regression tests live in
  `server/test/leaveLifecycle.test.js` (grant path and delegation path).

## Release scope guard (ESS closure)

- `server/test/releaseScopeGuard.test.js` walks the real route table from `createApp()` and asserts
  three things: the only payroll-named route is `GET /api/v1/leave/reports/payroll-inputs`, every
  non-`GET` `/api/v1/ess` route starts with the own-employee guard, and the ESS cancellation surface
  is exactly the five file/read/withdraw routes. A new route that breaks any of those fails the
  suite — that is the point, so update the expected lists deliberately rather than loosening the
  assertions.
- The Express 5 route walk reads `layer.rawPath` for the mount path and `layer.route.methods` for the
  verb. Express 4's `layer.regexp` is not present, so a framework upgrade means adapting that helper.
- Migration readiness is executable too: `server/test/migrationReadiness.test.js` (14 migrations,
  61 models ↔ 61 tables, 57 enums ↔ 57 `CREATE TYPE`, strictly increasing timestamps). The audit is
  recorded in `docs/database/IMPLEMENTATION_STATUS.md` §21 and the release statement in
  `README.md#release-scope-ess-closure`.

## Production readiness (mandatory rules from the production audit)

- The audit lives in `docs/production/`: `PRODUCTION_READINESS_AUDIT.md` (index, findings, verdict),
  `SECURITY_REVIEW.md`, `DATABASE_READINESS.md`, `DEPLOYMENT_READINESS.md`. When security,
  configuration, logging or deployment behaviour changes, update the relevant file in the same
  change — a stale readiness document is worse than none.
- **Never claim database integration passed.** No PostgreSQL instance exists in this environment.
  The fake database in `test/support/fakeDb.js` does not hold locks, roll back on constraint
  violations or evaluate SQL constraints. Statements about FKs, exclusion constraints, partial
  unique indexes, triggers or concurrency are unverified until the scenarios in
  `DATABASE_READINESS.md` §7 run against a real server. *(Phase 9: a disposable PostgreSQL 17.12
  server does now exist in the sandbox and CI runs the database suite; the rule stands — a claim
  needs a run with a database, and "the suite passed" without one is not that run. Check with
  `pg_isready -h 127.0.0.1 -p 5432` before believing either state.)*
- **Configuration goes through `server/src/config/env.js`.** No `process.env` reads anywhere else;
  add a reader with bounds and a test in `test/env.test.js`. `NODE_ENV=production` asserts that
  `DATABASE_URL` is present and `CLIENT_URL` is `https` (loopback excepted) — keep those checks, and
  add one, rather than relaxing them, when a new production-critical variable appears.
- **Never log request content.** No bodies, cookies, `authorization` headers, document bytes or
  query strings. The error handler logs `requestId`, `method`, `path`, `statusCode`, `errorName`,
  `message` and (for `5xx`) `stack` — nothing else. Every new log line that describes a request must
  carry `req.id`, and every request already returns it as `X-Request-Id`.
- **A `5xx` is always logged; a `4xx` is logged only outside production.** Do not reintroduce a
  development-only branch around the `5xx` path: a production process that hides its own faults
  cannot be operated. `test/errorHandler.test.js` pins both halves.
- **Authentication endpoints need a throttle.** `POST /auth/login` carries
  `createFailureRateLimiter` (per client address, failed attempts only, fixed window, `Retry-After`).
  Per-account lockout alone does not stop spraying, and each attempt costs an Argon2id verification.
  The store is per process: if a shared store is ever added, keep `test/loginRateLimit.test.js`
  green and update `SECURITY_REVIEW.md` §1.
- **`TRUST_PROXY` defaults to "trust nothing".** Set it only to the real hop count. Trusting a
  forwarded header that nothing overwrites is trusting a header the client controls.
- **Migrations are applied with `prisma migrate deploy`,** never `npm run db:migrate`
  (`migrate dev`, which can reset a database). Nothing in this repository is allowed to apply a
  migration on its own initiative. This is measured, not stylistic: `migrate dev` would drop
  `ix_core_audit_log_occurred_at_brin`, drop the `'{}'` default on `core_audit_log.changed_fields` and
  rename four unique indexes (`docs/production/DATABASE_READINESS.md` §8.2).
- **`schema.prisma` does not describe the whole database, and that is recorded.**
  `prisma/expected-schema-drift.json` lists the six differences `migrate diff` always reports, each
  with the migration line that creates it and the consequence of losing it. If `npm run check:drift`
  reports an unexpected difference, fix the database or add a migration — do not append it to the
  baseline to make the check green. If it reports a stale entry, remove the entry and say why. A new
  SQL-only object belongs in the baseline in the same change that creates it.
- **Limits are part of the contract:** 1 MiB JSON body, `MAX_PAGE_SIZE = 100`, 10 MiB upload,
  bounded throttle map. Raising one is a decision to record in the audit document, not a local edit.
- The client build has exactly one environment variable, `VITE_API_BASE_URL`. Never give a secret a
  `VITE_` prefix: those values are compiled into a public bundle.

## PostgreSQL integration (Phase 2 — read before touching the database)

- **A PostgreSQL server may or may not exist in your sandbox. Check before believing any document.**
  An earlier session found a PostgreSQL 16.16 cluster installed from PGDG (`pg_ctlcluster 16 main
  start`, run by the unprivileged `postgres` account). In the next session that cluster was gone, there
  was no root, no Docker and no server of any version — `/usr/lib/postgresql` did not exist. Do not
  assume; run `ls /usr/lib/postgresql /tmp/pgroot 2>/dev/null; pg_isready -h 127.0.0.1 -p 5432`.
- **Recipe that works without root** (used to unblock Phase 2): download the Debian packages, unpack
  them outside the repository, run `initdb` as the current user, and start the server on loopback.
  ```bash
  mkdir -p /tmp/pgroot && cd /tmp/pgroot
  apt-get download postgresql-17 postgresql-client-17 libpq5 libpq-dev   # any recent major will do
  for deb in *.deb; do dpkg -x "$deb" /tmp/pgroot; done
  export PATH=/tmp/pgroot/usr/lib/postgresql/17/bin:$PATH
  export LD_LIBRARY_PATH=/tmp/pgroot/usr/lib/x86_64-linux-gnu   # without it every binary fails to load libssl
  initdb -D /tmp/pgdata -U postgres --auth=trust
  pg_ctl -D /tmp/pgdata -o "-c listen_addresses=127.0.0.1 -c port=5432" -l /tmp/pgdata/server.log start
  createuser -h 127.0.0.1 -U postgres sw_test
  createdb -h 127.0.0.1 -U postgres -O sw_test systems_workforce_test
  ```
  The data directory is disposable and lives in `/tmp`, so it does not survive a restart. Rebuilding it
  costs about two minutes; that is cheaper than debugging a missing database mid-suite.
- **Test database:** role `sw_test` (login only), database `systems_workforce_test` (owned by it),
  `PUBLIC` connect revoked on it, `postgres` and `template1` also revoked from `PUBLIC`. The
  credential lives in `~/.config/systems-workforce/test-database.env` (mode `0600`, outside the
  repository) and is loaded per shell: `set -a; . ~/.config/systems-workforce/test-database.env; set +a`.
  Never print it, never commit it, never paste it into a document or a command that echoes.
- **All 15 migrations are applied to `systems_workforce_test`**, including
  `20261225090000_audit_log_truncate_guard` (M-9, applied with approval on 2026-12-21 after a preflight;
  `prisma migrate status` reports `Database schema is up to date!`). `PENDING_MIGRATIONS` in
  `schema.test.js` is now empty — the mechanism stays for the next prepared migration, and an entry
  there means "written and audited, deliberately not applied", never "skipped". The integration folder
  is green: 90 tests. `prisma migrate deploy` reads `DATABASE_URL`, not `TEST_DATABASE_URL`: pass the
  verified value through (`DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy`) and never
  write a `.env`.
- **Status of the evidence, as of the last full run (1265 tests: 1263 pass, 0 fail, 2 skipped with a
  database; 1181 pass, 0 fail, 84 skipped without):** every documented behavioural scenario (14 of 14)
  is executed and all 18 guarantees are verified. The two skips with a database are the tests that
  assert the `503` path when `DATABASE_URL` is *absent* — they cannot run while one is configured, and
  they are not gaps. Still genuinely unproven, and not to be claimed: performance under a real
  workload, anything about a deployment environment, and audit durability against a database owner or
  superuser (the M-9 trigger binds writers, not authority). `DATABASE_READINESS.md` §3 and §7,
  `PRODUCTION_READINESS_PROGRESS.md` §6, §16 and §18 are the authorities.
- **`hr_employee` has `employee_number`, not `employee_code`.** The leave services select
  `employeeNumber`; a fake row will happily accept `employeeCode`, so unit tests cannot catch a
  regression here — `leaveAccrual.test.js` does.
- **`npm run check` gates Prisma field names, not just syntax.** `scripts/check-prisma-fields.js`
  reads `prisma/schema.prisma` and fails if a `select`/`include`/`orderBy`/`data`/`where` block names a
  field no model has — including fields inside shared `*_SELECT` constants, which is where M-11 hid. It
  takes the model from the innermost enclosing `db.<model>.<op>(...)` call, skips spreads, and ignores
  Prisma operators (`in`, `contains`, `increment`, `connect`, …). 2060 references today. CI order:
  `npx prisma generate`, then `npm run check`, then `npm test`.
- **Run `npx prisma generate` after any schema change.** A stale client rejects fields that exist in
  `schema.prisma` with "Unknown field", which looks like a code bug and is not.
- **Storage keys are generated, never supplied.** `localStorage.service.js` validates the key shape,
  proves lexical containment, then proves *filesystem* containment with `realpath` before `mkdir` and
  again after — a symlinked directory inside the root must not redirect a write. Do not remove the
  pre-`mkdir` check: creating the directories first already follows the symlink.
- **Audit log is append-only against `UPDATE`, `DELETE` and `TRUNCATE` (M-9, fixed 2026-12-21).**
  `core_audit_log` uses a row trigger for `UPDATE`/`DELETE` — row triggers never fire for `TRUNCATE`,
  which is why the statement-level `trg_core_audit_log_no_truncate` exists. Never delete
  `auditTruncate.test.js`, never re-open the truncate path, and never make the suite green by
  truncating the audit log: the old "pinned gap" test is gone and `behaviour` 12b now asserts the
  refusal. A trigger does not bind an owner or superuser, so do not claim the trail cannot be erased.
- **RBAC provisioning works against the real schema (M-10, fixed 2026-12-21).**
  `provisionRbac` seeds five system roles with the catalogue's descriptions and permission sets;
  `authorizationRbac` 3a proves it against PostgreSQL and 3a-ii proves a rerun writes nothing.
  `auth_role.description` is `VARCHAR(300)` and `catalogue.validation.js` now refuses an over-long
  *role* description before any query — it previously checked only permission descriptions, which is
  how a 306-character `HR_ADMIN` description reached a database. `HR_ADMIN` is 272 characters now; any
  edit to it must stay under the limit that `test/roleCatalogueLimits.test.js` reads from
  `prisma/schema.prisma`, and that test also pins the five role codes, priorities and permission
  counts (44/37/17/12/13) so prose edits cannot quietly change authorisation.
- **The harness is gated, and the gate must stay strict.** `server/test/integration/support.js` runs
  the suite only when `TEST_DATABASE_URL` is set, and refuses a target whose database name does not
  end in `_test`, a non-loopback host unless `TEST_DATABASE_ALLOW_REMOTE=1`, a malformed URL, or
  `NODE_ENV=production`. Refusals never print the password. `gate.test.js` pins those rules — a
  relaxation there is a safety regression, not a convenience.
- **A skipped test is not a passing test.** Without `TEST_DATABASE_URL` the run reports 1181 passed and
  **84 skipped**; with it, 1263 passed and 2 skipped (the two "no `DATABASE_URL`" cases). Quote both
  numbers, or the sentence is untrue.
- **Scenario and guarantee files, so a new one has a home:** `leaveDecision.test.js` (scenario 5),
  `essProfileChange.test.js` (scenario 9), `constraintGaps.test.js` (guarantees 3, 5, 13, 16 at the SQL
  layer, asserting SQLSTATE), `securityTransport.test.js` (cookie flags, CORS, helmet — no database
  needed). `behaviour.test.js` holds the constraint probes that came first.
- **The static audit is the migration lint.** `server/test/migrationSqlAudit.test.js` pins 15
  migrations, 61 tables, 141 foreign keys, 173 indexes, 9 exclusion constraints, 8 triggers, 5
  functions, 1 view
  and the single `btree_gist` extension, and fails on a dangling reference, an unkeyed table, an
  enum used before creation, a trigger without a function, `CREATE INDEX CONCURRENTLY`, or any
  destructive statement. Changing a migration means changing those numbers deliberately.
- **Applying migrations is `prisma migrate deploy`.** For a disposable test database, the recipe is
  in `docs/production/DATABASE_READINESS.md` §1; the behavioral scenarios that still need writing
  are §7. Never point the suite at anything whose name does not end in `_test`.
- **Schema facts worth remembering.** The leave-overlap exclusion covers `SUBMITTED`,
  `PENDING_APPROVAL` and `APPROVED` (not only approved). Role grants are protected by five
  exclusion constraints, one per scope type. There is **no** "one open employment" index and no
  constraint stopping two `hr_employee` rows for one person. `chk_leave_balance_counters` enforces
  non-negativity, not ledger equality — equality is the service's `deriveCounters` job.
  `v_leave_balance_available` exists in SQL and is read by nothing.
- **18 foreign-key columns have no index with that column first** (PostgreSQL does not add one).
  If `leave_accrual.balance_id`, `leave_application_status_history.actor_user_id` or
  `att_clock_event.attendance_record_id` ever grows hot, that is why.

## Client frontend (roadmap phases 0–5)

Built, tested and documented in `docs/frontend/DESIGN_SYSTEM.md`. The rules that are easy to break:

- **Route a screen through `handle`.** `{ title, badge, description, breadcrumbs }` on the route; the
  shell draws the breadcrumbs and the `PageHeader`. A page that renders its own title duplicates it.
- **Primitives fetch nothing.** `components/ui/*` take props and return markup; no component reads
  the API, the auth context or the router.
- **Decisions live in pure modules**, so they can be tested without a DOM: `variants.js`,
  `dialogBehavior.js`, `menuBehavior.js`, `tabsBehavior.js`, `toastQueue.js`, `fieldIds.js`,
  `data/tableSort.js`, `layout/shellState.js`, `layout/layoutModel.js`.
- **The capability model has three states**, and the difference matters: `known` (permissions in the
  payload), `unknown` (`capabilities: null` — the server could not resolve authority) and
  `anonymous`. `can()` returns `undefined` for unknown, never `false`. An unknown answer hides
  permission-gated navigation and states why; it never renders a zero. **D1 is resolved**: `/auth/me`
  and `/auth/login` carry `{ status, permissions, permissionScopes, roles, conflicts, resolvedAt }`,
  resolved server-side by `capability.service.js` — the client reads `permissions` and never expands a
  role into permissions (`docs/backend/CAPABILITY_AND_DASHBOARD.md`).
- **Dashboard numbers come from `GET /dashboard/summary`** and nowhere else. A section is either
  `included: true` with real counts or `included: false` with a reason (`PERMISSION_NOT_HELD`,
  `FORBIDDEN`, `UNAVAILABLE`); a real zero is `included: true`. Never turn an omission into `0`, and
  never add a panel the endpoint does not serve.
- **The client permission list is a copy** of `server/src/provisioning/permissionCatalogue.js`.
  `client/test/access.test.js` imports the server catalogue and fails on drift — change both or
  neither.
- **No invented data and no invented controls.** No fixture dashboards, no counters the API did not
  return, no disabled search box, no menu entry for a screen without an endpoint.
- **`client/test/apiSurface.test.js`** parses `server/src/app.js` mounts, follows nested
  `router.use(...)` sub-routers and checks every `request()` in `client/src/api/*.js` against them.
  Renaming a server route breaks the client's tests before it breaks a screen.
- **The data layer is four pure modules and three thin hooks.** `lib/query.js` (query strings and the
  per-endpoint sort allowlist), `lib/resourceState.js` (five statuses + the superseded-request
  ticket), `lib/mutation.js` (single-flight gate, field errors), `lib/invalidation.js` (hierarchical
  keys). `hooks/{useResource,useList,useMutation}.js` hold no policy: if a rule can be tested without
  React, it belongs in the module, not the hook.
- **The client sends `sort`, never `orderBy`** — `parseSortQuery` reads `sort` and ignores anything
  else, and `parseListQuery` *ignores unknown query parameters* rather than refusing them, so a
  misspelt filter returns an unfiltered list instead of an error. That is why every API module
  whitelists its filters and `lib/query.js` whitelists the sort columns.
- **Three response envelopes, three readers** in `api/client.js`: `itemOf` (`{ success, data }`),
  `collectionOf` (`{ success, data, pagination }`), `membersOf` (`{ success, ...members }` — the
  reports and the approval queue). Do not reshape a response: read the member the server sent.
- **Two of these contracts bite.** `/organisation` is a *singular* mount; the attendance corrections
  queue is guarded by `attendance.read`, not `attendance.approve`.
- **Shell breakpoint** is `(min-width: 1024px)` for the desktop rail; below it the sidebar is a
  drawer. The number is duplicated in `layout/shellState.js` and `styles/layout.css`, and a test
  asserts the two agree.
- **Tokens, not colours.** Below `styles/theme.css` every colour is `var(--sw-…)`; two commented
  exceptions (the sidebar's active indicator tint and the danger hover).
- **Status is a word first.** Every tone has a label; colour reinforces and never carries meaning.
- **The organisation module is five list screens and five detail screens over six resources**
  (`organisation`, `branches`, `locations`, `departments`, `designations`, `positions`). Every
  org list is sorted `code asc` server-side and offers no sort control; filters are whitelisted per
  resource and mirrored in the URL, so `?branchId=` and `?organizationId=` links from a detail screen
  arrive as a pre-set filter with "Clear filters". `client/src/modules/organisation/viewModel.js`
  holds the row mapping, the badge choices and every sentence a confirm dialog says.
- **Positions cannot be approved from this build.** `isApproved` is server-owned; the detail screen
  shows "Awaiting approval" and explains why there is no control for it. The organisation profile is
  singular and has no create or delete: a 404 there is an empty state, not a failure.
- **`?q=` is debounced (300 ms, `components/data/SearchField.jsx`) and any filter change resets the
  page to 1**; empty filters are dropped from the query string rather than sent as `q=`.
- **`FilterBar`'s action slot wraps under the filters when the row is full.** `.toolbar__actions` has
  `margin-left: auto` for that case — without it, `space-between` parks Refresh against the left edge
  on the second line, under the search box.

## Employee management module (Phase 5)

`client/src/modules/employees/` — a directory, a profile, one create/edit form and the five lifecycle
operations. Verified against a live API, not only against fixtures; the rules worth keeping:

- **The directory sorts on the server.** `EmployeesPage` passes `sortable: EMPLOYEE_SORT_FIELDS` to
  `useList`, which puts the allowlist in the URL and sends `sort`/`order`; `ListScreen` grew optional
  sort props for it (`sort`, `onSort`). A column outside the allowlist is not clickable, because the
  server ignores a `sort` it does not know and the header would lie.
- **`isActive` is not "employed".** Ending an employment does not clear the flag, so the directory
  filters on `employmentStatusId` and shows the status, never a green/red dot derived from the flag.
- **Employment status and type have no list endpoint.** `org_employment_status` and
  `org_employment_type` cannot be fetched, so the option lists are folded out of the rows the caller
  can read (`observedReferences`) and the form offers a by-hand identifier when a vocabulary is empty.
  A picker built this way can only offer an id the server accepts — but it cannot offer a status
  nobody holds yet, and the form says so instead of pretending the list is complete.
- **`keepSelectedOption`** keeps a filter whose chosen id is no longer in the observed options. A
  native select whose value has no matching option renders blank, which reads as "no filter" while the
  list stays filtered.
- **The five operations each send only what their route accepts.** Transfer and promotion name a
  `positionId` and never a `departmentId` (the server derives it, BR-03); promotion carries no status;
  termination sends no structural field and leaves `employmentStatusId` out by default, because the
  server then uses the single active terminal status and refuses when there are none or several. Every
  operation sends an effective date that must be today — backdating and scheduling are refused (AR-04).
- **`PATCH` is personal, contact and category only.** `positionId`, `employmentTypeId`,
  `employmentStatusId`, `managerEmployeeId` and `confirmationDate` are create-only; the edit form
  reads them from the profile and leaves them out of the body. Lifecycle operations are the only way
  they change.
- **The action policy is a pure function.** `lifecycleActions({ record, permitted })` answers
  permitted-and-available, permitted-but-refused-with-a-reason, or not-permitted-and-not-drawn.
  Confirmation needs the current status to be `PROBATION` in the `ACTIVE` category and no recorded
  confirmation date; the status-change matrix is `ACTIVE ↔ INACTIVE`, with `TERMINAL` absorbing.
- **A reference outside the caller's scope arrives as `{ id }`.** `referenceLabel` returns `null` for
  it, so the fact row is omitted rather than printing a UUID; `managerLabel` does the same.
- **Facts are read, forms are edited.** `describe*` prints dates in the written form
  (`formatBusinessDate`: `2 Jan 2024`), while `employeeValuesFrom` hands the ISO form to
  `<input type="date">`. A status phrase prints its category only when the two differ — `Probation
  (Active)` teaches the confirmation rule; `Active` does not need `(Active)` invented next to it.
- **The route title is generic.** `/employees/:id` carries the title `Employee`; the record card's
  heading names the person and their number. Two titles would say the same thing twice.

## Attendance administration frontend (Phase 6)

`client/src/modules/attendance/` — five screens over `api/attendanceAdmin.js`: the record list, one
record, the corrections queue, the report, and one employee's history. Verified against the live API.

- **The employee's history reads `GET /attendance/employees/:employeeId`.** There is no
  `/history`, `/records` or `/summary` beneath it; those 404. The endpoint publishes no pagination and
  no summary block, so `describeEmployeeHistory` counts the rows it returned and the card says the
  count covers the window it returned. `attendanceModule.test.js` fails if the screen builds that URL
  itself instead of calling `fetchEmployeeAttendance`.
- **Three envelopes on this one module.** The record list and the corrections queue page
  (`collectionOf`); a single record, the summary and every mutation are `itemOf`; the employee history
  is `membersOf` and spreads its members. A mutation returns `{ correction, record }` — the record as
  it stands after the decision, so no screen re-reads it.
- **The report requires `from`/`to`; the record list does not.** A cleared date on `/attendance/summary`
  falls back to the default week ending today, and the page prints that window rather than sending an
  empty range the server would refuse. `MAX_REPORT_RANGE_DAYS` (7) is the server's cap, shared through
  the validation module so the date pickers and the server cannot disagree.
- **The absence run is a two-step dialog that names the range and says it writes.** It is the only call
  that produces `ABSENT`, it is past-only and idempotent, and the server's answer is reported verbatim
  — "wrote no absence: every working day it covered already had a record" is a real outcome, not a
  failure to hide behind a green tick.
- **A direct correction is stored as an approved correction.** `POST /attendance/:id/corrections`
  needs at least one change plus a reason, and `null` is refused rather than read as "erase this punch".
  Leaving the status at "leave it as it is" clears the override, so the server re-derives the status
  from the punches — correcting only a check-out can turn a `HALF_DAY` into `PRESENT`, and the screen
  shows what came back rather than what was typed.
- **Sorting is server-side and allowlisted.** `ATTENDANCE_SORT_FIELDS` is `workDate | status | createdAt`;
  the corrections queue offers `createdAt | status` only. A column outside the allowlist is not
  clickable, because the server ignores a `sort` it does not know and the header would then lie.
- **The queue is guarded by `attendance.read`, the decision by `attendance.approve`.** A reader without
  the second sees the queue and no Approve/Reject control, which is the reason the two guards are not
  collapsed on the screen either.

## Schedule configuration frontend (Phase 7)

`client/src/modules/schedule/` — five screens over `api/schedule.js`: the configuration overview,
shifts, work schedules (list plus the seven-day grid), the per-employee assignments panel and the
holiday calendar. Verified against the live API as the bootstrapped administrator.

- **Four resources, three envelopes.** `/shifts`, `/work-schedules` and `/holidays` page
  (`{ data, pagination }`); `GET /work-schedules/:id` returns the pattern with its day rows and each
  row's embedded shift; `/schedule-assignments?employeeId` is **not paginated** and returns a bare
  array — `fetchScheduleAssignments` unwraps it to `rows`, so `resource.data` there *is* the list and
  `rowsOf` must not be used on it.
- **Holidays are written with the shift permissions.** The catalogue has no `holiday.*`, so the server
  guards `/holidays` with `shift.read`/`shift.create`/`shift.update`; the screens are offered on the
  same three. `scheduleModule.test.js` reads `server/src/routes/*.routes.js` and fails if a screen is
  gated on a permission its endpoint does not demand. Reading work schedules and assignments also
  needs only `shift.read`; writing a pattern needs `work_schedule.create|update`, and both assignment
  writes need `schedule.assign`.
- **Times are wall clocks stored at the 1970 epoch.** The API answers `startTime` as
  `1970-01-01T09:00:00.000Z`; the client prints the stored digits and never converts a zone, because
  `22:00` must read `22:00` in every office. `crossesMidnight` is derived from the two times, never a
  form field: the server refuses a body whose flag disagrees, and the dialog shows the derived "ends
  the next day" sentence instead of offering a third control that could contradict the other two.
- **Expected minutes are the window minus the unpaid break** — the same formula attendance uses for a
  day's expectation (`expectedWorkMinutes`). An embedded shift inside a day row carries no
  `breakMinutes` or `isActive`, so a pattern's expected total is only known once the shift reference
  list is loaded; where it is not, the cell says `—` rather than guessing.
- **The seven-day grid sends all seven rows**, each `{ dayOfWeek, isWorkingDay, shiftId }` with
  `shiftId: null` on a day off, and the server's field errors arrive as `days[i].shiftId` — mapped back
  to the weekday the reader sees, not to the array index under a different sort order. Switching a day
  off keeps its shift in the form so switching it back does not lose the choice.
- **An assignment is never extended and never bulk-written.** `POST /schedule-assignments` creates one
  (only an active pattern is offered, and the server checks again); closing sets `effectiveTo` with
  `PATCH /:id` and a new row is created for what follows. Ordering is newest-first and the panel shows
  the row in force today, the next change, and the standing of every row.
- **The people picker needs the nested `name` object.** Directory rows carry
  `name: { firstName, lastName, preferredName }`; the panel uses the employees module's
  `displayName(row.name, row.employeeNumber)` — reading `row.firstName` produced "— SW-0002" until the
  acceptance pass caught it.
- **A day off names no shift.** The pattern table prints `Off` in the shift column for a non-working
  day and reserves "No shift" for a working day whose shift is missing or deactivated, which the
  resolver treats as not scheduled.
- **Navigation:** `SCHEDULE_ROUTES` feeds `src/access/navigation.js`, adding a "Schedule setup" group
  of five items under "Time and attendance"; `access.test.js` checks every ready destination is a
  route the build declares.

### Live verification (Phase 7)

Against the dev API on port 12000 with the administrator's session: created `DAY` (09:00–17:00, 1h
break) and `NIGHT` (22:00–06:00) from the dialog, saw the duplicate-code refusal in the form notice,
built `STD5` as a five-day pattern in the grid editor, created a public holiday, assigned `STD5` to
SW-0002 from 1 Dec 2026, and read the same assignment back on the employee's Schedule card. Three
defects were found this way and fixed: the day view squeezed a shift code to "D.", the pattern table's
week cells clipped "MON" to "MO", and the assignments panel printed an empty employee name.

### Local dev database (scaffolding, not part of the build)

The container keeps a PostgreSQL 17 cluster at `/tmp/pgdata` (socket `/tmp/pgsock`, binaries in
`/tmp/pgroot/usr/lib/postgresql/17/bin`). It was started by hand for UI verification; `pg_ctl -D
/tmp/pgdata -o "-k /tmp/pgsock -h 127.0.0.1 -p 5432" -l /tmp/pg-start.log start` brings it back. The
databases are `systems_workforce_dev` and `systems_workforce_test`, owned by role `sw_test`; the local
socket trusts and TCP asks for a password, so set one with `ALTER ROLE sw_test PASSWORD '...'` before
starting the API with a `DATABASE_URL` that uses `127.0.0.1`. `core_organization`,
`org_employment_status` and `org_employment_type` have no create route, so a fresh database needs
those rows inserted by SQL before any employee can be created. Nothing here is part of `npm test`.

Only one cluster exists in this container now: the hand-started PostgreSQL 17 above, holding both
`systems_workforce_dev` (the seeded demo rows — the three attendance employees and their records) and
`systems_workforce_test`. `README.md` and `docs/production/` still describe a PostgreSQL 16 cluster
started with `sudo pg_ctlcluster 16 main start`; there is no `/etc/postgresql` and no `pg_lsclusters`
here, so that instruction is stale and the 17 cluster is the one to query. A test run that reports
every database test "skipped" is usually missing `TEST_DATABASE_URL`, not pointed at a missing server.

Reach both databases over the **socket**, not TCP: `sw_test` has no working password, so a
`postgresql://sw_test:<password>@127.0.0.1:5432/...` URL fails the gate with `28P01 password
authentication failed` on every database test, which reads like 88 broken suites rather than one stale
credential. The URLs that work:

```
DATABASE_URL=postgresql://sw_test@localhost:5432/systems_workforce_dev?host=/tmp/pgsock
TEST_DATABASE_URL=postgresql://sw_test@localhost:5432/systems_workforce_test?host=/tmp/pgsock&schema=public
```

Both live in `~/.config/systems-workforce/` (`test-database.env`, `600`) and are sourced, not exported
by hand. With them, `npm run test:db` reports `1323 tests, 1321 pass, 2 skip, 0 fail` — the two skips
are the suite's own "a DATABASE_URL is present, so the skip path does not apply" checks.

### Viewing the app from the preview URL

The API is started by hand on port 12000 (`PORT=12000 npm start` in `server/`), the client dev server
on 12001 (`VITE_API_PROXY_TARGET=http://localhost:12000 npm run dev -- --port 12001` in `client/`), and
the runtime exposes them as work-1 and work-2 through `work-*.prod-runtime.all-hands.dev`. The proxy
forwards `/api` with `changeOrigin: false`, so the API sees the preview origin and not `localhost`:
`CLIENT_URL` and the origin allowlist must name the preview origin, or every write is refused while
every `GET` still works. A `POST /auth/login` refused that way looks exactly like a wrong password — the
form stays on `/login` with a generic message. When a browser session cannot sign in but curl can,
compare the `Origin` header before suspecting the credential: an origin refusal is `403` with an origin
error in the log, a bad credential is `401 AuthenticationError`. Opening the client on
`http://localhost:12001` reads fine and then fails the first write with "Not permitted — Request origin
is not allowed", because `CLIENT_URL` names the preview origin; drive writes through the preview host.

### Acceptance pass (manual, against the running API)

Walked all five screens in a browser signed in as the bootstrapped administrator, through the preview
host: the record list (filters, sorting, paging, status badges, a `Corrected` note under a corrected
status), a record detail (server values plus a remarks line), the corrections queue, one employee's
history, and the report with totals, "needs attention", the by-status bars and the daily series.

- The approve dialog was used for real: it showed the diff (`Late → Present`, check-out `17:00`), the
  optional comment with its character counter, and on submit the queue refreshed, the toast named the
  outcome and the day became `Present` with a `Corrected` note. The employee's history then showed the
  same day as `Present`/`Corrected`, so the applied change, the queue and the history agree.
- One defect found and fixed: a malformed identifier answered `500` on `GET /attendance/:id`,
  `GET /attendance/employees/:employeeId`, `POST /attendance/:id/corrections` and
  `POST /attendance/corrections/:id/(approve|reject)`, while employees and branches answer `400`. The
  drivers raised on the query before any handler could refuse the value. `parseIdParam` now runs at
  those four service boundaries. A side effect is that `GET /attendance/finalization` — a method
  mismatch that used to fall through to `404` — now answers `400`, because the path reaches
  `GET /:id`; the test that covers it still asserts that a `GET` writes no absence.
- The dev administrator's stored password had been changed by an earlier session and no longer matched
  `~/.config/systems-workforce/demo-admin.env`. It was realigned to that file (same Argon2id parameters
  as `hashPassword`, `mustChangePassword` left as it was) so the documented credential works again.
  Nothing about it is committed; the value stays in that file.


## Leave administration frontend (Phase 8)

`client/src/modules/leave/` — nine routes over `api/leaveAdmin.js`, with the employee's own
cancellation screen (`modules/ess/LeaveCancellationPage.jsx`) as the tenth reader of the same data.
Verified against the live API as the bootstrapped administrator.

- **Two pagings and one bare list.** `/leave/requests` pages (`{ applications, pagination }`) and
  honours `status`, `leaveTypeId`, `employeeId`, `from`, `to` and `sort`; `/leave/queue` is
  **cursor-based** (`{ applications, total, hasMore, nextCursor, truncated, pendingTotal }`) and takes
  no page number; the cancellation queue pages under the key **`requests`**, not `data`, which is why
  `LeaveCancellationsPage` builds its own `data` from `page.requests`. `/leave/types` is not paginated
  (`?activeOnly`), and `/leave/policies?leaveTypeId` is not paginated either.
- **The queue's `total` is the page size and `pendingTotal` the queue size.** Reading them the other
  way round reports "1 waiting" as "1 of 1 page" and hides a backlog. A decision removes the row, so
  the page is refetched rather than patched locally, and `nextCursor` is passed back untouched — it
  carries microseconds the browser would round away (see the server section above).
- **Permissions per screen, none inherited from the group.** Requests and the detail need
  `leave.read`; the queue needs `leave.approve`; balances need `leave_balance.read` and its two dialogs
  `leave_balance.update`; types and policies are *readable* on `leave.read` and their writes need
  `leave_type.update`; the cancellation queue needs `leave.update`; accrual needs
  `leave_accrual.execute`; reports mix `leave.read` (calendar, summary) with `leave_balance.read`
  (payroll inputs, liability, which disclose what an employee still holds). A tab or a button the
  account cannot use is not drawn, not drawn-and-refused.
- **The cancellation queue is `leave.update`, not `leave.approve`.** Deciding a cancellation cancels
  the leave, which is exactly what the administrative `POST /leave/requests/:id/cancel` already needs,
  so a `DEPARTMENT_MANAGER` approves leave and sees nothing here. `CancellationDecisionDialog` sends
  `{ comment }` or `{}` — never `comment: null` — and re-reads the page after a decision.
- **A row never prints a decision it does not have.** `formatInstant` answers an em dash for a missing
  instant, so a draft request printed "Decided —" under its badge until `decisionMoment()` started
  answering `null`; both row models share it. The cancellation payload nests the leave but not its
  `entitlementUnit`, so those rows print a bare day count rather than calling calendar days working
  ones.
- **A balance is a cache and says so.** Every row prints `available` beside the ledger's derivation and
  a verdict (`cacheConsistent`); a mismatch is a visible warning with both numbers, never a silent
  "corrected" figure. `reconcile` on the accrual screen is the same check in table form, and it reports
  rows that disagree rather than fixing them.
- **An adjustment's `operationKey` is an idempotency key.** `BalanceDialogs` generates one per dialog
  opening with `crypto.randomUUID()` and reuses it across retries inside that dialog: a regenerated key
  turns a network retry into a second adjustment. Opening balances may omit it because the server
  derives `OPENING-<year>`.
- **The four accrual actions are confirms with a dry run first.** Run, carry-forward, expiry and
  rebuild each offer a preview that calls the same endpoint with `dryRun: true`; rebuild is styled as
  the destructive action it is. A month that has not ended is refused by the server, and the screen
  starts at the last complete month.
- **Statutory verification is its own dialog, never a field.** `POST /policies/:id/verify` needs
  `leave_type.update` **and** `leave_balance.update` plus a reference; a form that offered `VERIFIED`
  in a status select would let an officer claim a verification the catalogue cannot record.
- **Reports stop at days.** Payroll inputs and liability print `boundary` and `note` verbatim so nobody
  reads them as a payroll run; the window lives in the URL (`?from&to`, `?periodYear`) because a report
  is quoted at other people.
- **Navigation:** `LEAVE_ROUTES` feeds `src/access/navigation.js`, adding a "Leave administration"
  group of seven items (the policies route is reached from the types screen, not the menu);
  `access.test.js` checks every ready destination is a route the build declares, and
  `capabilities.test.js` pins the exact ids each role sees — which now differ between
  `SYSTEM_ADMIN` and `DEPARTMENT_MANAGER`, because leave screens name five different permissions.

### Live verification (Phase 8)

Walked all nine routes plus a request detail as the administrator: the requests list (five filters, a
sortable header, the decision badges), the cursor queue with its one waiting application, the
cancellation queue with a real `PENDING` request, the balances statement for SW-0002 (annual leave
21 entitled + 1.75 accrued = 22.75 available, "agrees with the ledger"), the accrual screen with three
reconciled rows, the types and policies screens, the four reports, and the detail page with its day
rows. The cancel decision dialog was opened and dismissed, not submitted: the seeded pending request is
the only one in the dev database and any decision would consume it.

Two defects were found this way and fixed: the duplicate `CANCELLATION_STATUS_LABELS` export in
`viewModel.js` that broke `oxlint`, and "Decided —" under draft rows on both the requests list and the
cancellation queue. Phase 7's schedule screens are untouched by this phase; `git status` shows no file
under `modules/schedule/`, `app/routes/scheduleRoutes.jsx` or `api/schedule.js` modified.

## Employee self-service redesign frontend (Phase 10)

`client/src/modules/ess/` — the 11 self-service screens rebuilt on the design system. The URLs
(`src/ess/paths.js`), the view models (`src/ess/viewModel.js`), the API modules and the ownership
guards are all unchanged: this phase is rendering only, so a regression is a regression in a screen.

- **A screen is a stack of `Card`s in the shared page skeleton.** The title and description are the
  route's, drawn by the shell; the page itself renders `org-page` (the same stack organisation and
  leave use) and one `Card` per concern — a form, a table, a set of facts. The module no longer ships
  its own panel, table, badge or button styling: `styles/ess.css` is deleted and
  `styles/modules/ess.css` holds only what is genuinely self-service (the punch panel, the weekly
  pattern, the notification rule, the module's own page hints). `test/essRedesign.test.js` fails if a
  screen reintroduces its own primitive markup, if a status is carried by colour alone, or if the
  retired sheet comes back.
- **Statuses map onto a tone, they do not pick a colour.** `modules/ess/statusTone.js` answers
  `success`/`warning`/`danger`/`info`/`neutral` for every code the server sends — attendance states,
  request and document lifecycles, cancellation states — and answers `neutral` for one it does not
  know. The label always comes with it, so a badge is never colour-only. Labels stay in the view
  models; the tone file holds the mapping and nothing else.
- **The states are the design system's, chosen in one place.** `EssStates.jsx` keeps `EssLoading`,
  `EssFailure` and `EssEmpty` as the only three, built on `Skeleton`, `ErrorState` and `EmptyState`, so
  a self-service read that fails looks like every other failed read. `403` still maps to "this account
  is not linked to an employee record" (§ESS-02) and that wording stays inside ESS.
- **Feedback survives the refetch it triggers, and there is only one of it.** A write re-reads the
  page, which unmounts the table that hosted the confirmation, so the notice lives on the page, not
  on the row component. `/employee/corrections` goes further and holds a single notice tagged with
  the card that should print it, because it has two writers: without that, a successful withdraw
  left the earlier "sent for approval" confirmation sitting in the form while the list printed its
  own. Both defects were found by walking the screen.
- **A column header names what the column holds.** The `/employee/requests` list mixes leave and
  corrections; the day column is empty for every leave row, so it is headed "Day", not "Working day".
- **Lists keep the paging and filtering the endpoints have.** Requests, documents, change requests,
  cancellations and the inbox use `DataTable` with `FilterBar`, `PaginationBar` and the filters the
  endpoints already take; no screen sorts or filters in the browser what the server can filter. A
  table that has no rows still shows its paging bar, as the administrative tables do.
- **The shell is not this module's to change.** ESS adds no navigation of its own: `ENTITY_ROUTES`
  in `access/navigation.js` already lists the `/employee/**` destinations, and `capabilities.test.js`
  pins the ids an employee sees. A new self-service screen is added to `src/app/router.jsx` and
  `src/ess/paths.js` in that order.

### Live verification (Phase 10)

Walked all 11 screens in a browser as `grace.hopper` (a linked employee with no role): the dashboard
hero and the day's facts, attendance with a real check-in recorded ("Checked in", the history row
arriving as a missing punch), the schedule with its weekly pattern and 14 resolved days, a correction
sent and then withdrawn, the requests list (8 rows, both types) and a leave detail with its approval
steps, documents, the profile, the change-request form's field errors, a cancellation request
withdrawn, and the inbox with one notification marked read. The write paths were exercised against
the running server, so the demo database now carries one withdrawn draft leave, one withdrawn
correction, one withdrawn cancellation and today's attendance record.

Two defects were found this way and fixed: the corrections table dropped its withdraw confirmation
when the page refetched around it, and the requests table headed a leave row's empty day column
"Working day". Phase 7's schedule screens and phase 8's leave screens are untouched by this phase.

## People module — profile change review queue (post Phase 10)

`client/src/modules/people/` — the reviewer's side of ESS-06, moved out of `modules/ess`. The
employee's own screen stays where it was (`/employee/profile/change-requests`,
`modules/ess/ProfileChangeRequestsPage.jsx`, no permission, own record only); what moved is the queue
that reads *other people's* requests and needs `employee.update`. Two audiences with different
authority do not belong in one module, and the roadmap had already reserved `/people/profile-changes`
for it (Phase 6 table). Phase 7's schedule screens and Phase 8's leave screens are untouched.

- **Three prefixes, no overlap.** `/employee/**` is self-service, `/employees` is the directory (the
  employee module's read), `/people` is the review surface. `modules/people/paths.js` owns the last
  one and `app/routes/peopleRoutes.jsx` is spread into `src/app/router.jsx` beside the other area
  tables; the navigation entry (`profile-changes`, group *People*, permission `employee.update`)
  points at the same constant, so `access.test.js` can prove the destination is a declared route.
- **The queue is a page, not a cursor.** `GET /profile-change-requests` returns
  `{ requests, pagination }` — the array key is `requests`, the same quirk as the leave cancellation
  queue — and takes `status` and `fieldKey` only. It orders by submission, oldest first, and accepts
  **no `sort`**, so no header is a button: a sortable column that changes nothing reads as a broken
  table. `useList` keeps the filters in the URL, and a blank filter is omitted rather than sent empty.
- **No employee identifier is in the payload.** `toReview` sends `employee.employeeNumber` and
  `employee.name`, no id (the reviewer may not be allowed to read the record), so the employee cell
  is text and not a link. A screen that made it a link would be performing a second read it cannot
  justify.
- **The client's field list is the server's list.** `modules/people/constants.js` mirrors
  `PROFILE_CHANGE_FIELD_KEYS` and `PROFILE_CHANGE_FIELDS[key].label`, and
  `test/peopleProfileChanges.test.js` imports the server module and compares, so a field added on one
  side fails the client suite instead of printing a raw enum. A field the client has not been taught
  still prints the label the server sent.
- **The state filter offers only what the endpoint accepts**: `PENDING`, `APPROVED`, `REJECTED`.
  `CANCELLED` belongs to the employee's list and never reaches this queue; offering it would be a
  filter that always answers with an empty table.
- **A filter list carries no blank entry.** `FilterBar` renders the "everything" option from the
  filter's `placeholder`, so an `{ value: '', label: … }` in `PROFILE_CHANGE_STATUS_OPTIONS` or
  `PROFILE_CHANGE_FIELD_OPTIONS` puts two of them in the same select. The test asserts neither list
  has one.
- **A closed row shows its decision, not an empty cell.** Open rows get *Apply the change* / *Reject
  the change*; a decided row prints the `decisionComment` (or "No comment given") and either
  "Applied <when>" or "Record unchanged". Before, both actions were hidden on a decided row and the
  column rendered nothing, which left the reviewer's own comment unreadable anywhere in the product.
- **A stale approval is refused, and the dialog says so.** The server re-checks the field rule and the
  value on record at the moment of the decision; a request whose current value no longer matches
  answers `409` and `DecisionDialog` prints it under *Cannot continue* with the instruction to review
  and resubmit. Do not retry or patch the row locally.
- **The dashboard's planned panel is gone, because nothing is planned.** Every area with an endpoint
  now has a screen, so `plannedItems()` is empty and `DashboardPage` draws no "Waiting on the
  backend" panel; `dashboard.test.js` still pins `model.planned.length === plannedItems().length`, so
  the panel returns the moment a planned entry does.

### Live verification (post Phase 10)

Walked `/people/profile-changes` in a browser against the running API as an administrator, with three
requests seeded for the demo employees (one approved, two pending). Verified: the *People* group and
its *Profile changes* entry, the breadcrumb, the two filters through the URL
(`?status=PENDING&fieldKey=ADDRESS_CITY` narrowed three rows to one and showed *Clear filters*), the
paging bar ("1–1 of 1"), and the approve dialog — who and which field, the consequence sentence, the
diff (`Manchester → Leeds`), the reason, the optional comment with its counter.

The approval was submitted for real: the queue refetched, the row left the pending view, and under
`?status=APPROVED` it printed `Approved` / `Decided 23 Dec 2026` / the comment / `Applied 23 Dec
2026`; Grace's `hr_employee_address.city` is now `Leeds`. The stale guard was also seen for real: the
seeded request claimed `Manchester` while the record had no address at all, and the dialog answered
*Cannot continue — the value on record changed after this request was submitted*.

Two defects were found this way and fixed: the state and detail filters each carried a second blank
entry (FilterBar supplies one), and the Decision column was empty on every decided row.

The verification session used a throwaway `SYSTEM_ADMIN` user created by SQL and soft-deleted
afterwards (the audit log is append-only, so the row stays as history); the documented demo
administrator credential was not typed anywhere. The demo database keeps the three requests and
Grace's address row.

## Role-aware landing dashboards (Phase 4 closure)

Every role gets its own landing screen, and the screen is chosen from a single table rather than from
whatever component happened to render first:

| Route | Screen | Audience |
| --- | --- | --- |
| `/admin/dashboard` | `AdminDashboard` | `SYSTEM_ADMIN` |
| `/hr/dashboard` | `HrAdminDashboard` | `HR_ADMIN` |
| `/hr-manager/dashboard` | `HrManagerDashboard` | `HR_MANAGER` |
| `/operations/dashboard` | `OperationsDashboard` | `OPERATIONS_MANAGER` |
| `/department/dashboard` | `DepartmentDashboard` | `DEPARTMENT_MANAGER` |
| `/employee/dashboard` | `EmployeeDashboard` | any account that owns an employee record |
| `/dashboard` | `DashboardAccessPage` | everything else |

- **One resolution, three consumers.** `client/src/access/dashboards.js#resolveDashboard` answers
  "which landing screen belongs to this account", and the router guard, the sidebar's `Dashboard`
  link and the `LandingPage` all read that answer. Two roles at the same priority resolve to nothing
  rather than to a guess: a conflict is reported, not ranked. Paths live in
  `modules/dashboard/paths.js` (`DASHBOARD_ROUTES`) so a rename is one edit.
- **Self-service is ownership-based, not role-based.** `hasEmployeeRecord === true` puts an account on
  `/employee/dashboard`, `false` on the role dashboard, and `undefined` (the session has not said yet)
  on neither — the guard waits. A role holder without a record must not be shown an ESS workspace, and
  an employee who also holds a role keeps the workspace.
- **Each dashboard is behind its own guard.** `RequireDashboard` takes the audience it belongs to, and
  opening another audience's URL redirects to your own dashboard (verified: `ops.manager` on
  `/admin/dashboard` lands on `/operations/dashboard`). Deep links survive sign-in through
  `location.state.from`, except `/login` and the dashboard routes themselves, which are never a
  destination — otherwise signing in would bounce the reader a second time.
- **`/dashboard` is a real answer, not a placeholder.** No role and no record, an unknown role, or an
  unresolvable conflict all land there, with what the account is and every destination it can reach.
  `LandingPage`, `NotFound` and `AccessDenied` all point at it, so "go home" is safe for any session.
  It does not link to itself.
- **Navigation is one registry.** `access/navigation.js` lists the groups and the permission each
  screen asks for; the sidebar, the dashboard quick links and the neutral page all render from it, so
  a screen can never be reachable from one surface and hidden from another. Group order follows the
  role's emphasis (People first for HR, Time first for operations) and the `Dashboard` item always
  points at the resolved dashboard.
- **A scope sentence is written once.** `viewModel.js#describeScopes` turns a scope list into
  "everywhere" / "3 departments"; `scopeSummary` already stores that sentence. Calling the describer
  over `entry.scopes` printed "No scope recorded" on two dashboards, so
  `test/dashboardRoles.test.js` now pins both the value and the absence of the second call.

`client/test/dashboardRoles.test.js` covers the resolution table, the guards per audience, the
unreadable-capability payload, the conflict rule, and `describeSummary`'s selection handling.

### Repeating the manual acceptance pass

The dev database now holds one throwaway account per role plus a role-less one; the credentials are in
`~/.config/systems-workforce/demo-roles.env` (outside the repo, `600`). Sign in through the preview
host — writes must go through the preview origin, not `localhost:12001`, or CSRF and `Origin` fail.
What each screen showed when the pass last ran:

- `admin@systems-workforce.test` → `/admin/dashboard`, 7 of 7 sections, 44 permissions, the
  platform-administration areas: the organisation default for a `SYSTEM_ADMIN` account.
- `hr.admin` → `/hr/dashboard`, 7 of 7 sections, four review queues, the HR-only areas
  (types and policies, balances, accrual runs).
- `hr.manager` → `/hr-manager/dashboard`, 7 of 7, the four queues it decides, reads only elsewhere.
- `dept.manager` → `/department/dashboard`, 5 of 5, scope sentence "Department manager: everywhere"
  (this account's assignment is `GLOBAL`, so it reads the whole workforce).
- `ops.manager` → `/operations/dashboard`, **1 of 1** sections: today's attendance only, with no
  cascade of permission notices, because the page asks for that one section.
- `no.role` → `/dashboard`, "No role dashboard for this account" and no destinations.
- `grace.hopper` → `/employee/dashboard` unchanged, so the Phase 10 ESS screens did not regress.

## Role-aware dashboard — the summary section model (Phase 4)

`server/src/services/dashboard.service.js` composes `GET /dashboard/summary` from seven sections, in a
fixed order, each read through the service that owns the screen behind the count and each gated by
that screen's permission: `workforce` (`employee.read`), `attendanceToday` (`attendance.read`),
`leave` (`leave.approve`), `leaveCancellations` (`leave.update`), `attendanceCorrections`
(`attendance.approve`), `profileChanges` (`employee.update`), `leaveBalances`
(`leave_balance.read`). The client (`modules/dashboard/SummaryPanel.jsx` over `describeSummary`)
renders in the order it receives and never sorts, so a new section is a server change plus one label.

- **The role matrix is the permission list, not a role list.** No section asks "is this an HR
  manager"; each asks for a permission. Adding a role therefore needs no dashboard change, and a role
  removed from the resolver closes its sections automatically.
- **`attendanceCorrections` is the deliberate exception.** Its queue is readable with
  `attendance.read`, but the section counts work waiting for a *decision*, so it is offered only with
  `attendance.approve`. The corollary is visible in the browser: an operations manager reaches the
  corrections screen from navigation while the dashboard does not count it, and gets today's
  attendance instead. Do not "fix" the mismatch by downgrading the gate — a count nobody can act on is
  the thing the section is for.
- **A refusal is never a zero.** Three distinct reasons (`PERMISSION_NOT_HELD`, `FORBIDDEN`,
  `UNAVAILABLE`) each print their own sentence, a real `0` prints `0`, and the omitted sections are
  named under one explanation rather than one card each. `client/test/dashboardSummary.test.js` pins
  both halves.
- **Today's attendance is the server's day.** The section calls the attendance report with
  `{ from: businessDate, to: businessDate, groupBy: 'status' }` using the server-resolved business
  date and returns it as `date`, so the panel prints the day it counted. Never take the date from the
  browser.
- **Queue sections read one row and a total.** They keep LM-R4's shape (`truncated`, `hasMore`,
  `limit`, `candidates`, `pendingTotal`, `nextCursor`), and the cursor comes from the raw projection,
  not the hydrated row.
- **No employee identifier leaves the endpoint.** Names, numbers and proposed values stay on the
  screens that are allowed to read the record; `server/test/integration/dashboardSummary.test.js`
  asserts the payload carries none.

### Restarting the API after a server edit

The dev API is started by hand (`node src/index.js`) and does **not** watch files. A browser
verification that disagrees with a passing test usually means the process is serving the previous
build: restart it and re-check before believing either. Keep its environment when restarting —
`/proc/<pid>/environ` holds `PORT`, `DATABASE_URL` and the rest.

### Provisioning the five system roles for verification

The demo seed has one administrator and one linked employee, so verifying the role matrix needs
throwaway accounts. Four of them already exist for the dashboard pass — see
`~/.config/systems-workforce/demo-roles.env` and "Repeating the manual acceptance pass" below —
so this section is for a clean rebuild of them: Insert the user with a real Argon2id hash, then assign the role with an explicit
enum cast — `scope_type` is `ScopeType` and a bare string literal fails:

```sql
INSERT INTO auth_user_role_assignment
  (user_id, role_id, scope_type, department_id, branch_id, effective_from)
VALUES ($1, (SELECT id FROM auth_role WHERE code = 'DEPARTMENT_MANAGER'),
        'DEPARTMENT'::"ScopeType", $2, NULL, now());
```

`ck_auth_user_role_assignment_scope` decides which scope columns a type may set. Revoke and
soft-delete the accounts when the run ends (`deleted_at`, `is_active = false`, a dead
`password_hash`, sessions and assignments deleted), and check that sign-in now answers `401`.

Two departments in `server/test/integration/dashboardSummary.test.js` cover the scope-filtered case the
demo data cannot show: every seeded employee sits in `Engineering`, so a department-scoped manager
reaches the whole workforce and looks identical to a global one.
