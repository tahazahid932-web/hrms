# Attendance management (Milestone A7) — planning

Status: **decisions approved 2026-12-21; A7.1–A7.7 implemented and its migration applied to a
disposable PostgreSQL database.**
`src/authorization/employeeSelf.js`, `requireOwnEmployee`, the seven `att_*` models, the attendance
services, controllers, routes, the nine permissions and their role mappings exist and are tested
(see §16). The migration `20261222190000_attendance_foundation` has **not** been applied and no
database has been touched, so every database-level guarantee in §8 is verified against the fake
database only, not against PostgreSQL. The decision table in §12 remains the approved baseline.

Backend only. No payroll, no leave workflow, no overtime, no device integration, no frontend.

---

## 1. Scope

1. Reference data: shifts, work schedules and their weekday rows, effective-dated schedule
   assignment to an employee, and read access to the existing `org_holiday` calendar.
2. Attendance capture: employee check-in and check-out, and the daily attendance record derived
   from them.
3. Derivation: scheduled window from the assigned shift in the business timezone, late and
   early-departure minutes against a shift grace window, worked and break minutes, and the
   attendance status for the date.
4. Corrections: an employee or an authorised administrator requests a correction, an authorised
   reviewer decides it, an approval applies it atomically.
5. Scoped reads for administrators, self-service reads for employees.
6. Permissions, role mappings and audit for every administrative action.

## 2. Excluded

Payroll calculation; overtime records and pay; leave application and approval; the attendance
policy-resolution table (D-09 governs it when it arrives); flexible-hours and rotation-pattern
shifts; shift swaps; biometric devices, device registry, GPS and geofencing; mobile offline sync;
notifications; roster optimisation; exports and reports beyond scoped reads; AI approvals or
anomaly scoring; any frontend work.

---

## 3. Authorization: two paths, one identity model

Attendance is reached through **two separate authorization paths** that never merge.

### 3.1 Employee self-service — no permission, no role

Self-service authority comes from the authenticated user's own relationship to `hr_employee`, not
from a role and not from a permission code. This is the A3 self-service model that `requireSelf`
already uses: ownership replaces a grant, and nothing is granted through a role mapping.

The flow, executed on every self-service request:

1. The session middleware (`src/middleware/authenticate.js`) has already attached
   `req.auth.user.id` from the verified session cookie. No request field can name a user.
2. The guard resolves `hr_employee` by `userId = req.auth.user.id` **and `deletedAt: null`**.
3. Exactly one live record must result. Zero means "not linked"; more than one means drifted data.
   Both are refused.
4. The resolved employee's identifiers are attached to the request as server-owned state
   (`req.selfEmployee`). The service reads the employee id from there and **never** from the URL,
   body or query string.
5. The service checks employment eligibility for the specific operation (see 3.3) inside its
   transaction, under the same row lock the write will use.
6. Every state change is audited through the A8 writer inside that transaction.

The live-uniqueness rule is already enforced by the database: the init migration creates the
partial unique index `uq_hr_employee_user_id_live` on `hr_employee (user_id) WHERE deleted_at IS
NULL` (D-18). A user therefore has at most one live employee record; soft-deleted records release
the link. The guard still tolerates the drifted case and fails closed.

### 3.2 Administrative access — unchanged RBAC and A3 scopes

Administrators and authorised HR staff use the existing path exactly as every other module does:
`requirePermission(code, { scope: PERMISSION_ONLY })` at the route, then `canAccessEmployee` in the
service against the row as loaded, with `attendance.read` / `attendance.approve` (and the shift and
schedule codes) granted through the ordinary role catalogue and user-role assignments at
`GLOBAL`, `BRANCH` or `DEPARTMENT` scope.

Self-service carries no permission, so an administrator using `/attendance/me` is treated as an
employee and reaches only their own record. Their administrative authority exists only on the
administrative routes, where A3 resolves it.

### 3.3 Operation matrix

| Operation | Self-service | Administrative |
| --- | --- | --- |
| View own attendance | Allowed, own records only | — |
| Check in | Allowed while employment is live | — |
| Check out | Allowed while employment is live | — |
| Request or cancel a correction for own attendance | Allowed while employment is live (ESS-02.1) | — |
| View another employee's attendance | **Denied** (no route accepts another employee) | `attendance.read` + A3 scope |
| Approve or reject a correction | **Denied** | `attendance.approve` + A3 scope, never on own request or own record |
| Manage shifts | **Denied** | `shift.create` / `shift.update` |
| Manage schedules and assignments | **Denied** | `schedule.assign` and the schedule codes |
| HR administration | **Denied** | existing HR permissions |
| Payroll | **Denied** | not implemented in A7 |

### 3.4 Employment eligibility per operation

| State | Read own | Check in / out | Request or cancel a correction |
| --- | --- | --- | --- |
| Live employee, ACTIVE employment status, no termination date | Yes | Yes | Yes |
| Live employee, INACTIVE employment status (suspended category) | Yes | No (`409`) | No (`409`) |
| Live employee with a termination date reached, or terminal status | Yes | No (`409`) | No (`409`) |
| Live employee whose employment status cannot be read | Yes | No (`409`) | No (`409`) |
| Soft-deleted employee | No (`403`) | No (`403`) | No (`403`) |

Eligibility is a business-state refusal (`409 Conflict`), distinct from an authorization refusal
(`403 Forbidden`), which mirrors A6: a terminated employee learns that their employment ended, not
that a permission is missing.

The correction column changed in ESS-02.1. Until then a correction was allowed for dates on or
before the termination date, because the correction service only checked the *work date* against the
employment window. Decision D2 makes a terminated employee read-only, so the write is refused
regardless of the date it refers to, and the refusal now happens in the route guard (see
`ESS_CONTEXT_AND_PROFILE.md` §7). A correction requested before the termination and cancelled after
it is refused too: cancelling is a write.

---

## 4. Reuse, and the one extension

| Existing mechanism | Reused? | Note |
| --- | --- | --- |
| `authenticate` (`src/middleware/authenticate.js`) | Yes, unchanged | Only the session writes `req.auth`; rejection is a uniform `401` |
| `assertAuthenticated` (`src/middleware/authorize.js`) | Yes | Also refuses a pending password change |
| `requirePermission` + `PERMISSION_ONLY` | Yes, for administrative routes | Scope resolved by the service from the loaded row |
| `canAccessEmployee` (`src/authorization/employeeScope.js`) | Yes, for administrative routes | SELF/BRANCH/DEPARTMENT/GLOBAL containment, unchanged |
| `requireSelf` | **No** | See the limitation below |
| `requireSelfOrPermission` | **No** | Same limitation, plus it would let a grant widen a self call |
| `auditService.record(event, { db: tx })` | Yes | A8 contract, unconditional redaction, failures abort the transaction |
| `businessDate` utilities | Yes | `BUSINESS_TIMEZONE`, `businessToday`, `isoDateOf` |
| `scopes.js` / `SCOPE_TYPE.SELF` | Yes, for permission grants | A SELF-scoped grant still reaches only the employee whose `userId` matches the caller |

### Why `requireSelf` cannot be used as-is

`requireSelf({ param })` compares `req.params[param]` against `req.auth.user.id` and, on a match,
sets `req.authz = { permission: null, scope: selfScope() }`. That is correct for a resource keyed by
**user** id. It is insufficient here for three reasons:

1. **Wrong key.** Attendance rows are keyed by **employee** id. Comparing an employee id to a user
   id would compare two different identifier spaces. Making the route accept a user id instead
   would push the user-to-employee mapping into the client.
2. **No employee resolution.** It performs no lookup, so it cannot enforce that a live, non-deleted
   employee record exists, cannot check employment eligibility, and cannot supply the service with
   the employee the write belongs to.
3. **No eligibility hook.** Employment state (terminated, inactive) is a business rule that belongs
   to the domain, and `requireSelf` has no place to apply it.

### The smallest secure extension

Add one guard, `requireOwnEmployee`, to `src/middleware/authorize.js`, with the resolution itself in
`src/authorization/employeeSelf.js` so it is testable without HTTP:

- `resolveSelfEmployee({ db, userId })` → the single live `hr_employee` row for that user, or a
  refusal describing *why* for the log (`NOT_LINKED`, `AMBIGUOUS`, `DELETED`).
- `requireOwnEmployee()` → uses `assertAuthenticated`, calls the resolver, refuses with
  `ForbiddenError` on any non-singleton result, and attaches `req.selfEmployee`.
- The denial reason is logged server-side and never returned: the client receives the same
  `403 Forbidden` that A3 returns for every other refusal, so an attacker cannot use it to probe
  whether an account has an employee record.

This is additive: `requirePermission`, `requireSelf` and `requireSelfOrPermission` are untouched,
and the administrative path keeps using `requirePermission`.

---

## 5. Self-service routes (no employee identifier in the URL)

| Method | Path | Meaning |
| --- | --- | --- |
| `GET` | `/api/v1/attendance/me?from=&to=` | Own records in a date range |
| `POST` | `/api/v1/attendance/me/check-in` | Clock in now |
| `POST` | `/api/v1/attendance/me/check-out` | Clock out now |
| `GET` | `/api/v1/attendance/me/corrections` | Own correction requests |
| `POST` | `/api/v1/attendance/me/corrections` | Request a correction for an own record |
| `GET` | `/api/v1/attendance/me/schedule?from=&to=` | Own assignment, weekly pattern, resolved days and applicable holidays (added by ESS-03, read-only) |

Because the path carries no employee identifier, identifier substitution has no surface to act on:
there is no field to change and no id to guess. What happens to an identifier sent anyway differs by
route, and none of it changes the answer:

- the punch routes read no body at all — `{ employee: req.selfEmployee, actor: actorOf(req) }` is the
  whole input — so a body is ignored and the punch lands on the caller;
- the correction `POST` is validated against its rule set, so an unknown field is
  `400 is not a writable field`;
- the reads take only `from` / `to` / `status` from the query string, so an `employeeId` there is
  never read.

`test/attendanceSelfService.test.js` asserts the first and the third.

## 6. Administrative routes

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/api/v1/attendance` (`employeeId`, `from`, `to`, `status`) | `attendance.read` |
| `GET` | `/api/v1/attendance/:id` | `attendance.read` |
| `GET` | `/api/v1/attendance/corrections` (`status`, `employeeId`) | `attendance.read` |
| `POST` | `/api/v1/attendance/corrections/:id/approve` | `attendance.approve` |
| `POST` | `/api/v1/attendance/corrections/:id/reject` | `attendance.approve` |
| `POST`/`PATCH` | `/api/v1/shifts`, `/api/v1/shifts/:id` | `shift.create`, `shift.update` |
| `GET` | `/api/v1/shifts` | `shift.read` |
| `POST`/`PATCH` | `/api/v1/work-schedules`, `/api/v1/work-schedules/:id` | `work_schedule.create`, `work_schedule.update` |
| `GET` | `/api/v1/work-schedules` (`code`, `branchId`, `isActive`) | `shift.read` |
| `GET` | `/api/v1/work-schedules/:id` | `shift.read` |
| `GET` | `/api/v1/shifts/:id` | `shift.read` |
| `GET` | `/api/v1/schedule-assignments?employeeId=` | `shift.read` + A3 scope |
| `PATCH` | `/api/v1/schedule-assignments/:id` (close: `effectiveTo`) | `schedule.assign` + A3 scope |
| `GET` | `/api/v1/attendance/employees/:employeeId` (`from`, `to`) | `attendance.read` + A3 scope |
| `GET` | `/api/v1/attendance/summary` (`from`, `to`, `groupBy`) | `attendance.read` + A3 scope |
| `POST` | `/api/v1/attendance/finalization` (`from`, `to`, max 7 days) | `attendance.update` |
| `POST` | `/api/v1/attendance/:id/corrections` (direct administrative correction) | `attendance.update` + A3 scope |
| `POST` | `/api/v1/attendance/me/corrections/:id/cancel` | none (own request only) |
| `POST` | `/api/v1/holidays`, `PATCH /api/v1/holidays/:id` | `shift.create`, `shift.update` |
| `POST` | `/api/v1/schedule-assignments` | `schedule.assign` |
| `GET` | `/api/v1/holidays` | `shift.read` |

Every administrative route uses `PERMISSION_ONLY` and lets the service apply `canAccessEmployee`
(or the branch/department equivalent) to the row it loaded.

## 7. Permissions and role matrix

New codes, all one dot, all using an existing `PermissionAction` value:

Approved: **nine** codes. `attendance.create` is deliberately absent — administrative entry on
behalf is deferred (BD-19), and a permission is not provisioned for a route that does not exist.

| Code | Action | Sensitive |
| --- | --- | --- |
| `attendance.read` | READ | yes |
| `attendance.update` | UPDATE | yes (direct administrative correction, BD-11; also absence finalization, BD-24) |
| `attendance.approve` | APPROVE | yes |
| `shift.read` | READ | no (also covers work-schedule and holiday reads) |
| `shift.create` | CREATE | no |
| `shift.update` | UPDATE | no |
| `work_schedule.create` | CREATE | no |
| `work_schedule.update` | UPDATE | no |
| `schedule.assign` | ASSIGN | yes (touches an employee) |

All nine codes are **implemented** (A7.6): they are entries in `IMPLEMENTED_PERMISSIONS`, so
`provisionRbac` creates them and the mappings below on a fresh install and extends an A6
installation in place. The two planned placeholders `attendance.record.read` and
`attendance.record.approve` carried two dots, were rejected by `catalogue.validation.js` and were
removed from `PLANNED_PERMISSIONS` rather than corrected, because `attendance.read` and
`attendance.approve` are the implemented spellings. The holiday calendar has no code of its own:
its reads reuse `shift.read` and its writes reuse `shift.create` / `shift.update`, which keeps the
approved set at nine.

Approved mapping (BD-23), with the resulting mapping counts:

| Role | Attendance | Shift / schedule | Mappings |
| --- | --- | --- | --- |
| `SYSTEM_ADMIN` | `attendance.read`, `attendance.update`, `attendance.approve` | all six shift/schedule codes | 44 |
| `HR_ADMIN` | `attendance.read`, `attendance.update`, `attendance.approve` | all six | 37 |
| `HR_MANAGER` | `attendance.read`, `attendance.approve` | `shift.read` | 17 |
| `OPERATIONS_MANAGER` | `attendance.read` | `shift.read` | 12 |
| `DEPARTMENT_MANAGER` | `attendance.read`, `attendance.approve` | `shift.read` | 13 |
| Employees | none — self-service only | none | — |

Totals after A7 RBAC implementation: **44 permissions**, **123 role-permission mappings**
(101 + 7 + 7 + 4 + 1 + 3). The seven leave codes and the twenty-two mappings arrived with the
leave module (LM); the attendance codes themselves are unchanged.

Exactly five system roles remain. **No `EMPLOYEE` role is created, seeded, provisioned or
referenced.**

---

## 8. Data model (implemented in A7.1 and applied — `20261222190000_attendance_foundation` and its follow-ups)

Seven tables and four enums, as required by the approved scope. `prisma/schema.prisma` is the
authority; the summary below is for review.

| Table | Purpose | Key integrity |
| --- | --- | --- |
| `att_shift` | Named working window, local wall-clock times | `code` unique; window agrees with `crosses_midnight`; minutes bounded |
| `att_work_schedule` | Weekly pattern, optional branch | `code` unique |
| `att_work_schedule_day` | One weekday of a pattern | `(schedule, day)` unique; `is_working_day` ⇔ `shift_id` present; day 1–7 |
| `att_schedule_assignment` | Employee on a schedule over a date range | per-employee exclusion constraint (`daterange`, `[)`); no inverted range |
| `att_attendance_record` | One row per employee per business date | `(employee, work_date)` unique; status ⇔ punch count; non-negative minutes |
| `att_clock_event` | Raw punch, append-only | `(employee, type, occurred_at)` unique; trigger rejects UPDATE, DELETE, TRUNCATE |
| `att_attendance_correction` | Request and its decision | `APPROVED` ⇔ `applied_at`; decision ⇔ reviewer; reason; at least one requested field |

**Deviations from `DATABASE_SCHEMA_DESIGN.md` Part 5, and why.** The design document describes the
full target domain; A7.1 implements the approved foundation subset.

- `policy_id`, `overtime_minutes`, `leave_application_id` are omitted: the policy table (BD-16),
  overtime (§2 exclusion) and the leave module (BD-15) are deferred, and a column referencing a
  table that does not exist would be dead weight.
- `weekly_off_days` is omitted from `att_work_schedule`. The day rows are the only statement of
  which weekdays a pattern covers, so the pattern cannot disagree with itself; `is_working_day` is
  kept and CHECKed against `shift_id`.
- `half_day_minutes` is omitted from `att_shift`; BD-05 computes the threshold as half of the
  scheduled minutes after the break, so a stored override would be a second, unapproved rule.
- Clock events drop `device_identifier`, `location_id`, `latitude` and `longitude`: there is no
  device integration and no geofencing in A7. `ip_address` is kept as `inet`. `recorded_by_user_id`
  is added, so a manual punch names its actor.
- `attendance.create` is not provisioned (BD-19 deferred administrative punches).

**Migration constraints.** Prisma emits tables, enums, unique keys, indexes and foreign keys. CHECK
constraints, the exclusion constraint, the partial index and the append-only trigger are raw SQL in
the same migration, because Prisma has no syntax for them. `btree_gist` is reused from the init
migration; this migration installs no extension.

### Original design summary (for reference)

Following `DATABASE_SCHEMA_DESIGN.md` Part 5 and the ERD §4, with the deltas noted:

- `att_shift` — code (unique), name, `startTime`, `endTime`, `crossesMidnight`, `breakMinutes`,
  `graceMinutes`, `isActive`.
- `att_work_schedule` — code (unique), name, optional `branchId`, `isActive`.
- `att_work_schedule_day` — schedule, `dayOfWeek` (1 = Monday), `shiftId`, `isWorkingDay`;
  unique `(workScheduleId, dayOfWeek)`.
- `att_schedule_assignment` — employee, schedule, `effectiveFrom`, `effectiveTo?`,
  `assignedByUserId`; index `(employeeId, effectiveFrom DESC)`; per-employee exclusion constraint in
  raw SQL, the same shape A6 uses for employment history.
- `att_attendance_record` — employee, `workDate`, shift and scheduled window, first clock-in, last
  clock-out, worked/break/late/early minutes, status, source, `isCorrected`, `remarks`;
  unique `(employeeId, workDate)`.
- `att_clock_event` — employee, event type, `occurredAt`, source, record id, `isManual`,
  `recordedByUserId`; append-only by trigger, immutable.
- `att_attendance_correction` — record, requester, requested clock-in/out and status, reason,
  status, reviewer, decided/comment timestamps, `appliedAt`; index `(status, createdAt)`.

Deferred: `att_attendance_policy`, `att_overtime_record`, `att_absence_record`, and the
`leave_application_id` column.

New enums: `AttendanceStatus` (foundation subset PRESENT, LATE, ABSENT, HALF_DAY, WEEKLY_OFF,
HOLIDAY, MISSING_PUNCH), `AttendanceSource` (WEB, MANUAL, SYSTEM), `ClockEventType` (CLOCK_IN,
CLOCK_OUT), `CorrectionStatus` (PENDING, APPROVED, REJECTED, CANCELLED) — four values; `APPLIED` is
not a status, because approval and application commit in one transaction (BD-11 clarification).

## 9. Lifecycle and correction flow

Check-in and check-out write an immutable clock event and recompute the record for the business date:
create when absent, update the derived aggregates when present, mark `MISSING_PUNCH` when a shift has
started and no clock-out exists at evaluation time. All of it inside one transaction, under
`SELECT … FOR UPDATE` on the employee row, matching A6.

A correction request moves `PENDING → APPROVED` or `PENDING → REJECTED`; there is no `APPLIED` step,
because approval and application happen in one transaction. `APPROVED` means `applied_at` is
populated — the invariant that makes the state provable. On approval the requested values are written
into the record, `isCorrected` is set, the reviewer and timestamps are recorded, and the decision is
audited inside the same transaction; a failed write rolls the approval back to `PENDING`. Rejection
writes no attendance change. Cancellation by the requester is allowed while `PENDING`.

An administrative direct edit (BD-11) creates a row that is already `APPROVED`:
`requested_by_user_id = reviewed_by_user_id = actor`, `reviewed_at = applied_at = transaction time`,
a required `reason`, and `is_corrected` on the record. It is a completed audit record, not a pending
request, and it is refused when the actor is the employee whose record it is (self-edit prohibition).

Separation of duties: the approving service refuses when the reviewer is the requester **or** the
employee whose record is being corrected.

## 10. Security and audit

- Ownership comes from the session; no client-supplied employee identifier is accepted anywhere.
- Ambiguous or missing linkage fails closed with a uniform `403`; the reason is logged, not returned.
- Administrative access is A3-only; attendance does not add a second scope rule.
- Self-approval is refused in the service, not in the route.
- Every write is audited: `module = ATTENDANCE`, `entityType` = the table, `action` =
  CREATE/UPDATE/APPROVE/REJECT, `actorType = USER`, `actorUserId` from the session, reason required
  for corrections. The audit row commits or rolls back with the change.
- Refusals are not written to `core_audit_log` — A8 audits state changes, and A3 does not audit a
  denial either. They are logged for operations.
- Attendance payloads carry clock times, not personal data, but they stay inside the redaction
  contract: `beforeData`/`afterData` describe the changed attendance fields only.
- Retention follows Q-05 (7 years); no purge job in A7.

## 11. Edge cases

Missing employee link; more than one live employee (drifted); soft-deleted employee; terminated or
inactive employment; check-out without check-in; second check-in after check-out; duplicate clock
event within seconds; correction requested while another is pending; correction on a date with no
record; correction for a date before employment started or after it ended; approver viewing then
losing scope; a user who is both an employee and an HR administrator approving their own record;
schedule assignment overlapping an existing period; shift deleted while assigned (must be blocked by
`RESTRICT`); overnight shift crossing midnight and the DST transitions; holiday on a working day;
clock skew between the request host and the business timezone.

## 12. Decisions (approved)

Approved by the product owner on 2026-12-21. These are the implementation baseline; changing one
requires a new amendment, not an edit in place.

| # | Approved resolution |
| --- | --- |
| BD-01 | **Superseded and withdrawn.** Five system roles remain; no `EMPLOYEE` role. Self-service uses the authenticated user's relationship to `hr_employee`. |
| BD-02 | Seven statuses: `PRESENT`, `LATE`, `ABSENT`, `HALF_DAY`, `WEEKLY_OFF`, `HOLIDAY`, `MISSING_PUNCH`. |
| BD-03 | `MISSING_PUNCH` is distinct from `ABSENT`. A missing punch never silently becomes absence; only a correction resolves it. |
| BD-05 | Automatic half-day: threshold is half of the scheduled working minutes after the break is deducted. Manual changes require an approved correction; no manual declaration path. |
| BD-07 | Overnight shifts supported. `work_date` is the shift's **starting** date in `BUSINESS_TIMEZONE`. DST: a non-existent local time moves forward to the first valid instant; an ambiguous local time takes the earlier offset. |
| BD-11 | Audited administrative corrections are allowed; an administrator may not directly edit their own attendance. Correction row is created already `APPROVED` with `requested_by = reviewed_by = actor`, `reviewed_at = applied_at`, a required reason, and `is_corrected` on the record. |
| BD-11 (clarification) | `CorrectionStatus` has exactly four values: `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`. Approval and application are atomic in one transaction. Invariant: `APPROVED` means `applied_at` is populated. `APPLIED` is never introduced. Employee self-approval remains prohibited. |
| BD-12 | Self-service correction window of 30 calendar days, configurable through `ATTENDANCE_CORRECTION_WINDOW_DAYS`. Administrators are not window-limited. |
| BD-13 | Server-generated punch timestamps (no client time), employee row locking, unique `(employee_id, work_date)` constraint, immutable clock events. |
| BD-17 | Seven-year attendance retention. Documentation only; no purge job in A7. |
| BD-19 | Administrative check-in/check-out on behalf of employees is deferred. No `attendance.create` permission is provisioned for it. |
| BD-20 | Uniform `403` for employee ownership/linkage failures; `409` for employment-state restrictions. |
| BD-21 | Resolve exactly one live employee record per authenticated user. Fail closed otherwise. |
| BD-22 | Check-in/out prohibited from the termination date onwards. Historical reads remain available. Corrections are permitted for eligible employment dates up to and including the termination date. |
| BD-23 | Nine administrative permissions; totals at A7 close were **37 permissions** and **101 role-permission mappings** (37/30/13/11/10). The leave module (LM) later added seven codes and twenty-two mappings, so the catalogue now stands at 44/123 (44/37/17/12/13). Five system roles; no `EMPLOYEE` role; self-service receives no permission. |
| BD-24 | Absence is materialised only through explicit, idempotent administrative finalization. No scheduler, and no mutation on `GET`. |

## 13. Testing strategy

- **Resolution unit tests**: no employee, one employee, drifted duplicates, soft-deleted employee.
- **Guard tests**: `requireOwnEmployee` refuses 401 without a session, 403 without a live employee,
  and attaches the resolved id; a route never reads an employee id from the request.
- **Route tests**: the whole operation matrix in §3.3, including an attempt to pass another
  employee's id in the body and the query string, and a list call that must be forced to the
  caller's own id.
- **Service tests**: derivation matrix (late, early, absent, half-day, holiday, weekly-off,
  overnight), duplicate check-in, check-out without check-in, correction lifecycle, self-approval
  refusal, terminated/inactive refusals, audit rollback on failure.
- **Concurrency**: two check-ins racing on the same employee and date; two approvers on one
  correction.
- **Catalogue tests**: new codes are valid one-dot entries, the five roles are unchanged in number,
  no `EMPLOYEE` role exists, provisioning upgrade from an A6 installation creates exactly the new
  rows.

## 14. Implementation phases

1. **Done (2026-12-21).** Authorization slice: `authorization/employeeSelf.js`, `requireOwnEmployee`
   in `middleware/authorize.js`, and `test/employeeSelf.test.js` (15 tests). No attendance table is
   needed; the decision is proven before any attendance code depends on it.
2. **Done (2026-12-21).** A7.1: seven `att_*` models and four enums, the migration
   `20261222190000_attendance_foundation` (applied to `systems_workforce_test`), the simulated rules in
   `test/support/fakeDb.js`, and `test/attendanceFoundation.test.js` (34 tests). No service, route or
   permission was added.
3. **Done (2026-12-21).** A7.2 derivation: `businessTime.js`, `calculation.js`, `schedulePlan.js`,
   `test/attendanceCalculation.test.js` (25 tests).
4. **Done (2026-12-21).** A7.3 capture and self-service: employment state guards, punch service,
   `requireOwnEmployee` wiring, `test/attendancePunch.test.js` (16 tests).
5. **Done (2026-12-21).** A7.4 corrections and approval, including cancellation and the
   self-approval refusal, `test/attendanceCorrections.test.js` (21 tests).
6. **Done (2026-12-21).** A7.5 administrative reads, reporting and absence finalization,
   `test/attendanceAdmin.test.js` (18 tests).
7. **Done (2026-12-21).** A7.6 configuration surface: shifts, work schedules, assignments and
   holidays, `test/attendanceSchedule.test.js` (22 tests).
8. **Done (2026-12-21).** A7.7 validation, configuration and documentation,
   `test/attendanceValidation.test.js` (14 tests) and `test/attendanceDocs.test.js`.
9. Deployment runbook and PostgreSQL check list (§15) — still outstanding.

## 15. PostgreSQL deployment and integration tests

Migration applied and verified against PostgreSQL 17.12 (`systems_workforce_test`); the checks below
are covered by `behaviour` 4, 10, 13, 16, 18, `constraintGaps` and `attendanceCorrection`. The list is
kept because it is the deployment check for any new environment, not because it is unexecuted:

1. apply the attendance migration and confirm enum creation and the partial indexes;
2. confirm the per-employee schedule-assignment exclusion constraint rejects an overlap;
3. confirm the append-only trigger rejects `UPDATE` and `DELETE` on `att_clock_event`;
4. confirm `(employee_id, work_date)` rejects a second record;
5. two sessions: concurrent check-in on the same employee and date — one commits, one conflicts;
6. two sessions: concurrent approval of one correction — one wins;
7. overnight shift across a DST transition resolves the scheduled window correctly;
8. the nine attendance permissions and the twenty-six new mappings appear after `provisionRbac`,
   and a second run creates nothing.

---

## 16. Implemented surface (A7.2–A7.7)

Verified by `npm test`: attendance contributes 116 tests across six files, and the whole suite is
green (see the verification line in `docs/database/IMPLEMENTATION_STATUS.md`). Nothing in this
section has been exercised against PostgreSQL.

### 16.1 Modules

| File | Responsibility |
| --- | --- |
| `src/attendance/businessTime.js` | Business-date arithmetic: parse, compare, iterate days, add days. All dates are `YYYY-MM-DD` in `BUSINESS_TIMEZONE` |
| `src/attendance/schedulePlan.js` | Resolve one business date for one employee: assignment → weekday row → shift → scheduled window; then holiday, weekly off, unassigned and inactive-shift outcomes |
| `src/attendance/calculation.js` | Derive minutes and status from punches and the plan: late beyond grace, early departure, break deduction, half-day threshold, missing-punch pairing |
| `src/attendance/employmentState.js` | Load and lock the employee inside the transaction; business refusals (`409`) for terminated, inactive and pre-hire dates |
| `src/attendance/recordData.js` | Build the record columns from plan, punches and calculation, so the service and the correction path agree |
| `src/services/attendance.service.js` | Self-service punch flow, own-read, administrative list/detail/employee history/summary, absence finalization |
| `src/services/attendanceCorrection.service.js` | Employee request, administrative direct correction, review (approve/reject), cancel, and the atomic application of an approved correction |
| `src/services/{shift,workSchedule,scheduleAssignment,holiday}.service.js` | Configuration surface: create, update, list, close; every write audited in its transaction |
| `src/validation/attendance.validation.js`, `src/validation/schedule.validation.js` | Query and payload rules, date ranges, the correction "must change something" rule, the shift window rule, weekly-pattern rules |
| `src/routes/{attendance,shift,workSchedule,scheduleAssignment,holiday}.routes.js` | Route guards; literal paths are registered before `/:id` so `summary`, `me` and `corrections` are never captured as identifiers |

### 16.2 Derivation rules as implemented

- Scheduled window comes from the assignment effective on the business date, its weekday row and
  that row's shift. A day with no assignment, no row, or an inactive shift is **not scheduled** and
  produces no `ABSENT`.
- `lateMinutes` is time after `scheduledStart + graceMinutes`; `earlyDepartureMinutes` is time
  before `scheduledEnd − graceMinutes`. Grace never shortens the window used for worked minutes.
- `workedMinutes` is punch time minus the shift's break, floored at zero; `breakMinutes` is capped
  at the worked span so a short day cannot report a negative net.
- A full day with both punches derives `PRESENT`, `LATE` (late beyond grace) or `HALF_DAY` (worked
  below half the scheduled net). One punch is `MISSING_PUNCH`, never `ABSENT` (BD-03).
- Overnight shifts end on the following calendar date; `work_date` stays the starting date (BD-07).

### 16.3 Absence finalization (BD-24)

`POST /api/v1/attendance/finalization` writes `ABSENT` only, through the same record builder, for
the cartesian product of in-scope live employees and the business dates of the requested range.
It refuses a range longer than seven days, a range that ends in the future, a backwards range, and
a body that carries any field other than `from` and `to`. It skips:

- a date already recorded, whatever the status (a punch always outranks an inferred absence);
- a date that is not scheduled: no assignment, no weekday row, an inactive shift;
- a weekly off or a holiday, including an organisation-wide or branch holiday;
- an employee hired after the date, terminated before it, inactive, or soft-deleted.

Each created row is `source = SYSTEM`, carries the shift and window it would have worked, has zero
worked minutes and no punches, and is audited with the reason `Absence finalization`. The second
identical call is a no-op: `created` is zero and `skipped` counts the existing rows.

### 16.4 Correction lifecycle as implemented

| Step | Actor | Effect |
| --- | --- | --- |
| Request | Employee, own record, within `ATTENDANCE_CORRECTION_WINDOW_DAYS` | `PENDING` row; the record is untouched until approval |
| Direct correction | `attendance.update` + A3 scope | Row created already `APPROVED`, requester = reviewer = actor, `applied_at` set, record updated and flagged `is_corrected`; refused on the actor's own record (BD-11) |
| Approve | `attendance.approve` + A3 scope, never the requester and never on the reviewer's own record | Punches and/or status applied atomically; `applied_at` set; audit |
| Reject | same as approve | `REJECTED` with a review comment; record untouched |
| Cancel | The requesting employee, while still `PENDING` | `CANCELLED`; record untouched |

Statuses are exactly `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`; there is no `APPLIED`. An
approved correction cannot be approved again, and the record's own audit trail keeps the punch
`CREATE`/`UPDATE` entries distinct from the correction's.

### 16.5 Validation decisions

- Timestamps must carry an explicit zone (`Z` or `±HH:MM`); a naive timestamp is a `400`, because
  the server timezone is not the business timezone.
- Dates must exist (`2026-02-30` is refused, `2028-02-29` is accepted) and use `YYYY-MM-DD`.
- List queries narrow to the fields they read, so `page`, `sort` and unrelated parameters survive a
  shared query string; bodies are strict, so an unknown field in a correction or a finalization is
  a `400` rather than a silently ignored typo.
- Shifts are validated as a window: `crosses_midnight` must agree with the two wall-clock times,
  and an update validates the merged values, not only the patched fields.
- Weekly patterns carry at most one row per weekday; a working day must name a shift, an off day
  must not, and the shift must exist and be active.
- An identifier in the path must be a UUID. `parseIdParam` runs before the first query on
  `GET /attendance/:id`, `GET /attendance/employees/:employeeId` and the two correction writes, so a
  malformed id is the `400` the rest of the application answers instead of a driver error surfaced as
  `500`.

### 16.6 Tests

| File | Tests | Focus |
| --- | --- | --- |
| `test/attendanceCalculation.test.js` | 25 | Business time, plan resolution, derivation matrix, overnight, break cap |
| `test/attendancePunch.test.js` | 16 | Self-service route, anonymous `401`, bare `403`, duplicate punch, own-record isolation |
| `test/attendanceCorrections.test.js` | 21 | Request, approval, rejection, cancel, self-approval refusal, direct correction, window |
| `test/attendanceAdmin.test.js` | 18 | List/detail/history/summary, scope refusal, finalization matrix, route ordering, malformed identifier |
| `test/attendanceSchedule.test.js` | 22 | Shift window, weekly pattern, assignment overlap/scope, holidays, planner integration |
| `test/attendanceValidation.test.js` | 14 | Timestamps, dates, ranges, pagination, correction change rule, config window |
| `test/attendanceDocs.test.js` | drift | This document against the catalogue and the route table |

The fake database is an honest test double for the rules a service can violate by writing in the
wrong order. It is not PostgreSQL: foreign keys, the exclusion constraint, the CHECK constraints as
PostgreSQL evaluates them, the append-only trigger, collation and row-lock semantics remain
unverified until the migration is applied (§15).
