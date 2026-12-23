# Leave management (Milestone LM) — requirements and decisions

Status: **LM-1 complete — requirements captured, decision package awaiting approval.**
No leave table, enum, service, route or permission has been created yet. This document is the
implementation contract for LM-2 to LM-9, and it records every decision that is still open.

The module is backend only: no payroll calculation, no frontend, no scheduler, no notification
delivery, no document storage. Its migrations are **applied**: all 15 migrations, this module's among
them, have been run against a disposable PostgreSQL 17.12 database (`systems_workforce_test`), and the
leave rules are exercised there by `behaviour`, `leaveDecision`, `leaveAccrual` and `constraintGaps`.
No production database has ever been contacted.

---

## 1. Inspection findings

### 1.1 What already exists and must be reused, not rebuilt

| Area | Existing artefact | How leave will use it |
| --- | --- | --- |
| Employees | `hr_employee` (hire, confirmation, termination, employment type/status, manager, branch, department, `isActive`, `deletedAt`) | The only employee source. Leave never stores a person; it stores `employee_id` |
| Organisation | `core_branch`, `org_department`, `org_location`, `org_employment_type`, `org_employment_status` | Policy scoping and eligibility inputs; scope resolution for approvals |
| Calendar | `org_holiday` (`holidayDate`, `holidayType`, branch scope, recurring flag) | Leave days exclude holidays; duration never counts a holiday |
| Scheduling | `att_shift`, `att_work_schedule`, `att_work_schedule_day`, `att_schedule_assignment` | Weekly-off days come from the assigned work schedule, exactly as attendance derives them |
| Attendance | `att_attendance_record` (`(employee_id, work_date)` unique, status CHECK, `leave_application_id` **deferred** by A7), `att_clock_event` | Approved leave writes or updates attendance for working days (LM-8) |
| Approval engine | `core_approval_workflow`, `core_approval_workflow_step`, `core_approval_request`, `core_approval_action`, `core_approval_delegation` (decision **D-05**) | The only approval path for leave. Schema exists; **no service code exists yet** — LM-6 builds the engine, not a second workflow |
| Attachments | `core_attachment`, `core_attachment_link` (entity type includes `LEAVE_APPLICATION`) | Supporting documents are referenced by id; content is never returned |
| Notifications | `core_notification`, `core_notification_preference` | Reserved; no delivery service in this module |
| Audit | `core_audit_log` plus `src/services/audit.service.js` (redacting, failing-closed, transaction-aware) | Every leave write is audited inside its transaction |
| Authorization | `src/services/authorization.service.js` (A3 scope, deny-by-default), `src/authorization/employeeScope.js` (`canAccessEmployee`, `buildEmployeeScopeFilter`), `requireOwnEmployee` | Administrative routes use permission + scope; self-service uses the session's employee |
| RBAC | `src/provisioning/{permissionCatalogue,roleCatalogue}.js`, `npm run provision:rbac` | Seven new codes and role mappings (LM-9) |
| Business dates | `src/attendance/businessTime.js` (`parseIsoDate`, `eachDate`, `isoWeekdayOf`, `daysBetween`), `src/utils/businessDate.js` (`businessToday`, `isoDateOf`) | Leave dates are business dates in `BUSINESS_TIMEZONE`; no new date library |

### 1.2 What does not exist

- No `leave_*` table, model, enum, service, controller, route, validation module or test.
- No `LeaveApplicationStatus`, `AccrualFrequency` or `DayPortion` enum in `schema.prisma`, although
  all three are described and approved in `docs/database/DATABASE_DATA_DICTIONARY.md`.
- No approval engine **service**: the five `core_approval_*` tables are defined and migrated but no
  code reads or writes them, and `test/support/fakeDb.js` has no model for them.
- No `ON_LEAVE` attendance status. `AttendanceStatus` has exactly seven values by approved decision
  **BD-02**, and A7 deliberately excluded `ON_LEAVE` from that milestone.
- No `leave_application_id` column on `att_attendance_record`. A7 explicitly records it as deferred.
- Two planned permission placeholders (`leave.request.create`, `leave.request.approve`) exist in
  `PLANNED_PERMISSIONS`. Both carry **two dots**, so they would be rejected by
  `catalogue.validation.js`. They are documentation only and are replaced by §9.

### 1.3 Approved decisions that bind this module

These are already approved and are not reopened. Anything that contradicts them is raised in §8.

| ID | Binding decision |
| --- | --- |
| **D-05** | One approval engine for every module: workflow → step → request → action, each subject row stores `approval_request_id`, approver types are role/user/manager-of-requester/department-head/permission |
| **D-06** | The AI may propose but never approve leave; a blocked attempt is still audited |
| **D-07** | Employment and configuration data are effective-dated: close the old row, insert the new one |
| **D-12** | `leave_accrual` is the immutable ledger of record; `leave_balance` is a rebuildable cache; available days are computed, never stored |
| **BR-18** | Submission requires enough available balance: entitled + accrued + carried forward + adjusted − used − pending |
| **BR-19** | Submission increments `pending_days`; approval moves days from pending to used; rejection releases them |
| **BR-20** | The ledger is authoritative; a balance can be rebuilt from it |
| **BR-21** | Approved leave writes `att_attendance_record` rows with status `ON_LEAVE` for every working day in range |
| **BR-22** | The applicant cannot approve; an approver must hold the configured role or permission |
| **BR-15** | `status = ON_LEAVE` requires `leave_application_id`; an approved leave day cannot also be `PRESENT` |
| **F-01** | Approval evidence is append-only: `RESTRICT` on `core_approval_action` and its relations |
| **Q-05** | Seven-year retention for payroll and attendance (and, by extension, leave); no purge job |

Business rules **BR-18…BR-22** and the data dictionary definitions of `leave_*` tables, the
`LeaveApplicationStatus` (`DRAFT`, `SUBMITTED`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`,
`CANCELLED`, `WITHDRAWN`), `AccrualFrequency` (`NONE`, `MONTHLY`, `QUARTERLY`, `HALF_YEARLY`,
`YEARLY`) and `DayPortion` (`FULL`, `HALF_AM`, `HALF_PM`) are taken as the starting design.

---

## 2. Scope

### 2.1 In scope

1. Leave type and policy configuration (effective-dated, optionally scoped by branch/department/
   employment type, with per-employee overrides).
2. Eligibility resolution and entitlement calculation.
3. Opening balances, accrual, carry-forward, expiry and authorised adjustments, all ledger-backed.
4. Balance ledger, balance cache, reconciliation and history reporting.
5. Leave request lifecycle: submit, view, update, withdraw, cancel, with server-computed duration.
6. Approval through the shared engine, including delegation, scope enforcement and self-approval
   prevention.
7. Administrative APIs: types, policies, balances, adjustments, accrual execution, queues,
   calendars, summaries, reports, cancellations.
8. Attendance integration for approved leave; payroll integration boundary.
9. RBAC, audit, security hardening.

### 2.2 Out of scope

Payroll calculation and payslips; leave encashment payment; notification delivery; document
storage or upload (only an attachment id is stored); roster optimisation; shift swapping; scheduler
or cron jobs; AI approvals; frontend work; statutory reporting formats.

---

## 3. Requirements

### 3.1 Leave types (requirement 1, 2)

- A leave type is configuration, not code: `code`, `name`, `isPaid`, `requiresDocument`,
  `requiresApproval`, `allowHalfDay`, `genderRestriction`, `maxConsecutiveDays`, `isActive`.
- Paid and unpaid is a property of the type (`isPaid`), consumed by payroll later. Leave itself
  never computes money.
- A type with `requiresApproval = false` (for example an informational category) may still be
  refused in v1 for simplicity; see **LD-16**.
- Codes are unique and immutable once used; a type is deactivated, never deleted while referenced.

### 3.2 Leave policies (requirements 3–9)

The policy row carries every rule that a company may vary: `accrualFrequency`, `accrualAmount`,
`maxBalanceDays`, `carryForwardLimitDays`, `minServiceDays`, `noticeDays`, `maxDaysPerRequest`,
scope (`branchId`, `departmentId`, `employmentTypeId`) and `effectiveFrom`/`effectiveTo`.
Resolution order is the same as attendance policy resolution (BR-17): explicit employee override →
department → branch → global, most specific, effective on the leave date. Ties are resolved by
specificity and then by newest `effectiveFrom`.

### 3.3 Entitlement and accrual (requirements 3–7)

- Entitlement for a period year is derived from the policy and the employment window: hire date,
  confirmation date, termination date, employment type, and (per **LD-07**) probation.
- Accrual is a ledger append, idempotent per `(employee, leave type, period year, period month,
  entry type)`. Re-running accrual for a closed period writes nothing.
- Carry-forward is computed at period close from what is left of the expiring entitlement, capped by
  the policy, written as its own ledger entry, with its own expiry date.
- Expiry is a ledger entry that removes the carried days that were not used by the expiry date.
- Opening balances are ledger entries with a recorded reason and operator, not balance overwrites.

### 3.4 Balances and adjustments (requirements 5, 6, 9)

- `leave_balance` holds counters; available days are computed (D-12) and never stored.
- Every counter change is explained by a ledger row: `source`, `reason`, `actor_user_id`,
  `occurred_at`. No silent write.
- Adjustments require `leave.balance.adjust`, a reason and a scope check; negative results are
  refused unless the policy allows them (**LD-09**).
- Reconciliation rebuilds a balance from the ledger and reports the difference; it never rewrites
  history.

### 3.5 Requests and duration (requirements 10–13, 16)

- Duration is computed on the server from the business calendar: working days between `start_date`
  and `end_date`, minus holidays, minus weekly offs, with half-day portions where permitted.
- A client-sent duration, balance, entitlement or status is ignored if present and refused if it
  contradicts the computed value.
- The employee is resolved from the session; no request field can name another employee.
- Requests are validated against eligibility, balance, overlap, notice period, consecutive-day cap
  and retrospective window (**LD-12**, **LD-16**).
- Updating an eligible pending request replaces its day rows and recomputes duration atomically.
- The employee-facing cancellation of an approved leave is a *request* with its own table and
  review queue (ESS-09); see `ESS_LEAVE_CANCELLATION_REQUESTS.md`. An approval there runs
  `leaveService.cancelWithin`, so this module keeps a single cancellation path.
- Withdrawal (by the employee) and cancellation (of approved leave) are separate transitions with
  separate audit reasons (**LD-13**).

### 3.6 Approval (requirements 13–15)

- One `core_approval_request` per leave application, referenced by
  `leave_application.approval_request_id` (D-05).
- Stages come from the workflow definition: number of steps, approver type, minimum approvals,
  optional steps, SLA, delegation flag.
- No self-approval, no approval by a user who is not the resolved approver, no approval outside the
  approver's organisational scope, no duplicate decision on one step, no decision on a finalised
  request, and no balance consumption before the approving transition. Self-approval is refused in
  `approvalEngine.authorization`, before the step's grant and before any delegation is considered:
  the requester's account may hold `leave.approve` at global scope (an HR administrator taking
  leave is the ordinary case) and a delegation may even point at them, and neither makes them an
  approver of themselves. The refusal is `403` with the message "A requester may not decide their
  own request", and the application stays `PENDING_APPROVAL`.
  `test/leaveLifecycle.test.js` covers both paths (grant and delegation).
- Approval, balance movement, attendance writing and audit commit or roll back together.
- Return-for-revision, where enabled, moves the application back to `DRAFT`/`SUBMITTED` and is
  recorded as a decision, not a deletion (**LD-14**).

### 3.7 Administration and reporting (requirement 7)

Protected APIs for types, policies, balances, adjustments, accrual execution, request
administration, approval queues, calendars, summaries, reports and cancellation administration.
Controllers stay thin; validation lives in `src/validation/leave.validation.js`.

### 3.8 Attendance and payroll integration (requirements 11, 20, 21)

- Approved leave writes attendance for working days only, with `status = ON_LEAVE` and
  `leave_application_id`. Pending leave writes nothing. Cancelled or withdrawn leave removes the
  leave rows it created and never erases a punch.
- An existing attendance record is updated only where it is still consistent with leave; a record
  with punches is never silently overwritten — the conflict is reported (**LD-20**).
- Payroll receives a read-only boundary: approved leave days per employee per period, with paid and
  unpaid kept apart. No salary rules, no encashment calculation.

### 3.9 Security and audit (requirement 23)

- Every write is audited through the A8 writer in the same transaction, including policy changes,
  entitlement changes, accruals, adjustments, submissions, updates, withdrawals, cancellations,
  approvals, rejections and administrative corrections.
- Supporting document **content** is never returned; only the attachment id and metadata.
- Balances are confidential: a manager sees balances only where the approved matrix allows it, and
  an employee sees only their own (**LD-24**).
- Authorization failures are generic (`403 Forbidden`), never "that employee exists but…".

---

## 4. Reuse map (no duplicate infrastructure)

| Need | Reused | Duplicate forbidden |
| --- | --- | --- |
| Approval | `core_approval_*` (D-05) | A leave-specific approval table |
| Holidays | `org_holiday` | A leave holiday calendar |
| Weekly offs | `att_work_schedule_day` via `att_schedule_assignment` | A leave working-day table |
| Employee identity | `hr_employee` | Any leave employee table |
| Audit | `core_audit_log` writer | A leave audit table |
| Documents | `core_attachment`, `core_attachment_link` | Blob columns |
| Notifications | `core_notification` (reserved) | An email sender |
| Status timeline | `leave_application_status_history` (new) **plus** `core_audit_log` | Replacing audit with the timeline |

---

## 5. Design constraints that follow from existing decisions

1. **The ledger needs `entry_type`.** D-12 defines `leave_accrual` as the ledger, but a ledger that
   only holds positive accruals cannot express expiry, carry-forward, adjustment, opening balance or
   encashment, and its uniqueness `(employee, type, year, month)` does not prevent a duplicate
   opening balance or a repeated expiry. LM-2 therefore proposes `LeaveLedgerEntryType`
   (`ACCRUAL`, `OPENING`, `CARRY_FORWARD`, `EXPIRY`, `ADJUSTMENT`, `ENCASHMENT`, `TERMINATION`) and
   uniqueness `(employee, type, year, month, entry_type, source_key)` where `source_key` is a short
   deterministic string (for example `2026-03` for a monthly accrual). **Approval item LD-05.**
2. **Overlap needs a database guard, not only service code.** The A7 migration already installs
   `btree_gist`. LM-2 proposes a partial exclusion constraint per employee over
   `daterange(start_date, end_date, '[]')` for statuses that occupy the calendar
   (`SUBMITTED`, `PENDING_APPROVAL`, `APPROVED`). **Approval item LD-12.**
3. **`ON_LEAVE` is a new attendance status.** BD-02 approved seven statuses and A7 excluded
   `ON_LEAVE`. BR-21 and BR-15 require it. Adding an enum value plus the `leave_application_id`
   column and relaxing the "status ⇔ punch count" CHECK is an amendment to BD-02 that only the
   product owner can approve. **Approval item LD-20.**
4. **The approval engine has no service.** LM-6 must implement it against D-05's tables. It is
   generic (no leave-specific logic) and will also serve transfers and offboarding later.
5. **No scheduler.** Accrual, carry-forward and expiry are explicit, idempotent service calls with
   an authorised route; a cron job needs a separate approval.

---

## 6. Milestones

| Milestone | Deliverable | Blocked by |
| --- | --- | --- |
| LM-1 | This document: requirements, reuse map, decision package | — |
| LM-2 | Prisma models, enums, indexes, constraints, prepared migration | LD-05, LD-12, LD-20 (schema-shaping) |
| LM-3 | Leave types, policies, eligibility, entitlement | LD-01…LD-04, LD-07, LD-08 |
| LM-4 | Ledger, balances, accrual, carry-forward, expiry, adjustments | LD-02, LD-05, LD-06, LD-09 |
| LM-5 | Request lifecycle, duration, overlap, withdrawals, cancellations | LD-10…LD-13, LD-16, LD-17 |
| LM-6 | Approval engine and leave approval integration | LD-14, LD-15 |
| LM-7 | Administrative APIs and reports | LD-24 |
| LM-8 | Attendance and payroll integration boundaries | LD-20, LD-21, LD-22 |
| LM-9 | RBAC, audit hardening, reconciliation, docs | LD-24, LD-25 |

Work that is **not** blocked and starts immediately (see §7): the leave day/calendar engine, the
overlap predicate, structural validation, and the decision-independent test scaffolding.

---

## 7. Work started without waiting (policy-free)

These pieces encode arithmetic and shape, not company policy, so they are safe to build now:

- `src/leave/leaveDays.js` — business-date iteration, working-day classification given a holiday set
  and weekly-off set, half-day portions, duration summation, two-decimal rounding.
- `src/leave/overlap.js` — range overlap predicates used by request validation and by the
  administrative conflict report.
- `src/validation/leave.validation.js` — structural payload rules (dates, enums, lengths, unknown
  fields) for types, policies, requests, adjustments and accrual runs.
- Tests for the three modules.

Everything that reads or writes a policy value, a balance, an entitlement or an approval decision
waits for §8.

---

## 8. Decision package (approval required)

Each item states the recommendation first. The **default** column is what will be implemented if the
package is approved as written. All numbers are seed values in configuration tables, not constants
in code, so a later change is data not a migration.

### A. Entitlement and accrual

| ID | Question | Recommended default | Why |
| --- | --- | --- | --- |
| LD-01 | Which leave types ship in v1? | `ANNUAL` (paid), `SICK` (paid, document after 2 days), `CASUAL` (paid), `UNPAID` (unpaid, unlimited), `MATERNITY` (paid, gender-restricted, document required), `BEREAVEMENT` (paid, document required) | Covers the cases the ERD, payroll boundary and attendance integration already anticipate, without inventing extras. Seeded as rows, editable by HR |
| LD-02 | Accrual frequency and timing | Monthly, credited on the 1st for the current month; first and last month pro-rated by calendar days employed | Monthly is the most common and the least surprising on a payslip; pro-rating avoids a full month for a mid-month joiner |
| LD-03 | Annual entitlement amounts | `ANNUAL` 21 working days, `SICK` 10, `CASUAL` 7, `BEREAVEMENT` 5, `MATERNITY` 90 calendar days, `UNPAID` unbounded | Statutory minimums vary by country; these are conventional defaults and are marked as seed data requiring local confirmation |
| LD-04 | Entitlement unit | Working days (the employee's scheduled week), not calendar days | Matches attendance and payroll, and makes a five-day and a six-day week comparable |
| LD-05 | Ledger shape | Extend `leave_accrual` with `entry_type` and `source_key`; uniqueness `(employee, type, year, month, entry_type, source_key)` | A ledger must express expiry, carry-forward and adjustment, and idempotency must be provable in the database (D-12) |
| LD-06 | Opening balances at go-live | One `OPENING` ledger entry per employee, type and year, with reason and operator; re-import is refused, correction is a compensating entry | Import once, never overwrite; the balance stays explainable |
| LD-07 | Probation eligibility | Accrual starts on the hire date; `ANNUAL` may be **used** only after confirmation; `SICK`, `CASUAL`, `UNPAID` usable from day one | Protects the company without denying sick leave to a new joiner |
| LD-08 | Employment-type eligibility | Contractors (`isContractor = true`) get `UNPAID` only; policy can additionally scope by `employmentTypeId` | Reflects the existing `EmploymentType` flags without new tables |
| LD-09 | Negative balance | Refused by default; a policy may set `allowNegativeDays` up to 2 days, for `SICK` only | Most companies refuse; a small, explicit, audited allowance keeps an emergency possible |

### B. Requests and calendar

| ID | Question | Recommended default | Why |
| --- | --- | --- | --- |
| LD-10 | Half-day and partial-day | `FULL`, `HALF_AM`, `HALF_PM` only, on a working day, one portion per date, only where `allowHalfDay`; no minute-level leave in v1 | Matches the approved `DayPortion` enum and avoids a payroll-grade partial-day model that no one has specified |
| LD-11 | Holidays and weekly offs | Excluded from duration and never written as leave days; a range containing only non-working days is refused | Consistent with BR-21 and with attendance derivation |
| LD-12 | Overlapping requests | Refused across all leave types for `SUBMITTED`, `PENDING_APPROVAL` and `APPROVED`; enforced by a partial exclusion constraint per employee | One source of truth for the attendance calendar; relying on service code alone invites races |
| LD-13 | Withdrawal and cancellation | Employee may withdraw `SUBMITTED`/`PENDING_APPROVAL`; may request cancellation of `APPROVED` before its end date, which an approver must review if the leave has started, otherwise it auto-releases; HR may cancel administratively with a reason | Separates a request that was never decided from leave already granted, and keeps attendance honest either way |
| LD-14 | Return for revision | Supported: `REQUEST_CHANGES` returns the application to `SUBMITTED` for editing, keeps the application number, and records the decision; the approval request is reopened on resubmission | The engine already has the decision value; leaving it unimplemented would waste it, but its semantics must be agreed |
| LD-15 | Delegation | Allowed for a configured step only, to a user who holds the same approval permission, never to the applicant, never to bypass self-approval | Reuses `core_approval_delegation` with the two safety conditions that matter |
| LD-16 | Emergency and retrospective leave | Retrospective submission allowed up to 7 calendar days before the start date, with a required reason and normal approval; same-day sick leave allowed with the same rule | A blanket ban pushes real absences into the attendance correction path, which is worse |
| LD-17 | Supporting documents | Required for `SICK` longer than 2 days and for `MATERNITY`/`BEREAVEMENT`; stored as an attachment reference, content never returned to the applicant's manager | Meets the legal need without exposing medical content |

### C. Termination and money

| ID | Question | Recommended default | Why |
| --- | --- | --- | --- |
| LD-18 | Leave encashment | **Not implemented in v1.** A ledger entry type is reserved, no API, no calculation; payroll reads unused days and applies its own rule | The task forbids inventing financial rules; the boundary is kept clean |
| LD-19 | Termination | Accrual stops at the termination date; requests beyond it are refused; final balances are reported through the payroll boundary, no payout computed; foreign keys remain `RESTRICT` | Preserves employment decisions and D-07 |

### D. Integration

| ID | Question | Recommended default | Why |
| --- | --- | --- | --- |
| LD-20 | Attendance status for leave | Add `ON_LEAVE` to `AttendanceStatus` (eight values), add `att_attendance_record.leave_application_id`, relax the status/punch CHECK to allow zero punches for `ON_LEAVE`, and amend BD-02 formally | BR-15/BR-21 already assume it; without it leave cannot be represented without lying about attendance |
| LD-21 | Existing attendance rows on approval | Write `ON_LEAVE` only where the day has no punch; if a punch exists, report a conflict to the approver and refuse the approval until it is resolved | Never silently overwrite attendance history (A7 rule) |
| LD-22 | Payroll boundary | Read-only service method returning approved leave days per employee, type and period with paid/unpaid split; no payroll table, no money | A stable seam now, no premature payroll design |
| LD-23 | Notifications | Out of scope for v1; no rows written, no delivery | No provider exists, and a half-built notifier is worse than none |

### E. RBAC

| ID | Question | Recommended default | Why |
| --- | --- | --- | --- |
| LD-24 | Permission set and role matrix | The seven codes and five mappings in §9 | One code per capability, no wildcard, no employee role |

### F. Retention

| ID | Question | Recommended default | Why |
| --- | --- | --- | --- |
| LD-25 | Retention | Seven years for applications, days and ledger entries (Q-05); ledger and status history append-only; no purge job | Matches the approved attendance retention and keeps the ledger reconstructable |

---

## 9. Proposed permissions and role matrix

Seven codes, all one dot, action in the Prisma `PermissionAction` enum, module `LEAVE`:

| Code | Capability | Sensitivity |
| --- | --- | --- |
| `leave.read` | Read leave requests, calendars, summaries and reports inside scope | Confidential (personal data) |
| `leave.approve` | Approve, reject or return a request at a step | Sensitive |
| `leave.cancel` | Cancel approved leave administratively | Sensitive |
| `leave.balance.read` | Read another employee's balance and ledger | Sensitive (financial-adjacent) |
| `leave.balance.adjust` | Write an authorised adjustment | Sensitive |
| `leave.accrual.run` | Execute accrual, carry-forward or expiry for a period | Sensitive |
| `leave.type.manage` | Create and change leave types and policies | Configuration |

There is deliberately **no** `leave.request` code: submitting for oneself is self-service and needs
no permission, and administrative submission on behalf of an employee is deferred, exactly as A7
deferred `attendance.create`.

Proposed matrix (existing five roles only; no `EMPLOYEE` role):

| Role | Codes | Rationale |
| --- | --- | --- |
| `SYSTEM_ADMIN` | all seven | System owner; already holds every configuration and approval capability |
| `HR_ADMIN` | all seven | Owns the leave catalogue, adjustments, accruals and cancellations |
| `HR_MANAGER` | `leave.read`, `leave.approve`, `leave.cancel`, `leave.balance.read` | Runs the queue and must see the balance behind a decision; does not configure or adjust |
| `OPERATIONS_MANAGER` | `leave.read` | Needs team availability for coverage, no approval authority |
| `DEPARTMENT_MANAGER` | `leave.read`, `leave.approve`, `leave.balance.read` | Approves their department; balance visibility is limited to that scope |

Scope is always A3 scope: a `DEPARTMENT_MANAGER` sees and approves only inside their department,
`OPERATIONS_MANAGER` inside their branches, and every check is `permission + scope` at the route and
`canAccessEmployee` in the service.

---

## 10. Testing strategy

| Layer | What is tested | Database |
| --- | --- | --- |
| Pure domain | Day counting with holidays and weekly offs, half-days, boundaries, overlap predicates | none |
| Validation | Payload shape, unknown fields, date sanity, enum values | none |
| Service | Eligibility, entitlement, accrual idempotency, carry-forward, expiry, adjustments, balance arithmetic, state machine, self-approval refusal | fake database |
| Route | Status codes, generic `403`, session-derived employee, no cross-employee reads | fake database + HTTP |
| RBAC | Seven codes exist, matrix counts pinned, no `EMPLOYEE` role, no wildcard | none |
| Drift | Documentation, catalogue and route table agree | none |
| PostgreSQL | Exclusion constraint, ledger uniqueness, append-only trigger, `ON_LEAVE` CHECK, concurrent reservation and concurrent approval | **requires a real database**; listed, not executed |

The fake database must model the new uniqueness, exclusion and CHECK rules, but a fake passing is
not evidence that PostgreSQL agrees. Every PostgreSQL-only guarantee is listed in the migration
notes and in `IMPLEMENTATION_STATUS.md`.

---

## 11. Approval request

Approve §8 as written, or name the items to change. Nothing in LM-2 to LM-9 that touches
entitlement, balances, payroll or employee rights will be built before that answer.

| Package | Items | Default outcome if approved |
| --- | --- | --- |
| A — entitlement and accrual | LD-01…LD-09 | Six seeded types, monthly accrual, working days, probation deferred for annual leave, no negative balance |
| B — requests and calendar | LD-10…LD-17 | Half-day enum only, holidays excluded, no overlaps, reviewed cancellation, retro window 7 days, documents for sick > 2 days |
| C — termination and money | LD-18, LD-19 | No encashment, accrual stops at termination |
| D — integration | LD-20…LD-23 | Add `ON_LEAVE`, never overwrite punches, read-only payroll seam, no notifications |
| E — RBAC | LD-24 | Seven codes, matrix in §9 |
| F — retention | LD-25 | Seven years, append-only ledger |

Two items change an approved artefact and need an explicit yes:

- **LD-20** amends BD-02 (seven attendance statuses → eight) and adds a column A7 deferred.
- **LD-05** extends the D-12 ledger with `entry_type` and `source_key` so it can express more than
  positive accruals.

---

## 12. Implementation status (LM-1 … LM-9)

This section is the current description of the code. §8 and §11 record the proposal; where the code
departs from it, the departure is stated here rather than silently edited into §8.

### 12.1 What is built

| Area | File | Notes |
| --- | --- | --- |
| Day engine | `server/src/leave/leaveDays.js` | `portionDays`, `roundDays`, `createCalendar`, `buildLeaveDays`; two-decimal rounding |
| Overlap | `server/src/leave/overlap.js` | Range predicate shared by validation and the conflict report |
| Calendar | `server/src/leave/leaveCalendar.js` | Holiday set, weekly-off set, schedule resolution, `workingDatesInMonth` for accrual |
| Statutory applicability | `server/src/leave/statutory.js` | `NO_FIGURE_STATES`, `STATUTORY_STATE`, `statutoryStateOf`, `verifiedStatutoryFloor`, `claimedStatutoryFloor`, `entitlementBasis`, `assertGrantCoversFloor` |
| Policy resolution | `server/src/leave/policyResolution.js` | Weighted specificity department (40) → employment type (20) → branch (10) → establishment (5) → global (0); establishment is an eligibility gate, not a weight; employee override first |
| Entitlement arithmetic | `server/src/leave/entitlement.js` | `accrualPeriodFor`, `monthlyAccrualDays`, `prorationFraction`, `carryForwardDays`, `employedWindowInMonth` |
| Ledger | `server/src/services/leaveLedger.service.js` | `append`, `recompute`, `deriveCounters`, `balance`, `assertAvailable`, `history` |
| Accrual | `server/src/services/leaveAccrual.service.js` | `runMonthlyAccrual`, `recordOpeningBalance`, `adjustBalance`, `runCarryForward`, `runExpiry`, `rebuild`, `reconcile` |
| Requests | `server/src/services/leave.service.js` | `preview`, `create`, `update`, `submit`, `approve`, `reject`, `requestChanges`, `cancel`, `withdraw` |
| Approval | `server/src/services/approvalEngine.service.js` | `resolveWorkflow`, `submit`, `decide`, `load`, `sweepDeadlines`, `authorization` |
| Configuration | `server/src/services/leaveConfiguration.service.js` | Types, effective-dated policies, overrides, `seedDefaults` |
| Attendance bridge | `server/src/services/leaveAttendance.service.js` | Projects `ON_LEAVE` rows, never overwrites a punch, deletes projections on release |
| Reports | `server/src/services/leaveReport.service.js` | `payrollInputs`, `absenceSummary`, `liability`, `balanceStatement`, `teamCalendar` |
| Audit | `server/src/services/leaveAudit.js` | Thin facade over `auditService.record`; one call site per state change |
| HTTP | `server/src/controllers/leave.controller.js`, `server/src/routes/leave.routes.js` | Mounted at `env.apiPrefix` + `/leave` |
| Validation | `server/src/validation/leave.validation.js` | Types, policies, requests, accrual runs, adjustments |

### 12.2 Ledger and balance model

`leave_accrual` is the record; `leave_balance` is a six-counter cache derived from it. The invariant
is `available = entitled + accrued + carried_forward + adjusted − used − pending`. Every write path
appends an entry and then recomputes the cache inside the same transaction, and
`leaveAccrual.reconcile` compares the stored counters with `deriveCounters`, which reads the ledger
and the applications without touching the cached row. Comparing a cached row with itself can never
find drift, so reconciliation deliberately uses the derivation.

`sourceKey` makes each entry idempotent: `2026-03` for an accrual, `OPENING-2026` for an opening
balance, `CARRY-2026` for carry-forward, `EXPIRY-2026` for expiry. A second run of the same period
creates nothing and says so in the report.

### 12.3 Settled decisions as implemented

| Decision | Implementation |
| --- | --- |
| LD-02 — monthly accrual in arrears | `accrualPeriodFor` shifts one month back: a run always credits the previous month, so a run executed in March credits February. A run that targets a month which has not ended is refused with a validation error rather than part-accrued |
| LD-09 — no negative balance | `allowNegativeDays` does not exist: the column was removed from the policy model and from validation. `assertAvailable` and `adjustBalance` refuse any write that would take the balance below zero, and the CHECK constraint on `leave_balance` refuses it in the database too |
| LD-05 — idempotent opening balance | `OPENING-<year>` per employee and type; an identical re-import is a no-op, a different figure is a conflict |
| LD-04 — carry-forward expiry | `runExpiry` writes one negative `EXPIRY-<year>` entry per bucket once the expiry date has passed |
| LM-R4 §7.1 — establishment eligibility | `matchesEstablishment` refuses a policy whose `establishmentType` differs from the employee's, and an employee with no recorded establishment matches only `establishmentType = null` policies. The seed ships `ANNUAL-OFFICE` / `ANNUAL-FACTORY` side by side, so the office grant can never be spent by a factory employee by accident |
| LM-R4 §7.3 — ambiguous configuration | Two candidates with identical specificity, `effectiveFrom` and `version` raise a `ConflictError` naming both codes instead of resolving on row order |
| LM-R2 §4.2 — retried adjustments | `adjustBalance` requires a client `operationKey`; the ledger `sourceKey` is derived from it, so a retried request replays the original entry instead of granting the days twice. Opening balances keep an optional key |
| LM-R4 §7.6 — policy verification | `POST /policies/:id/verify` requires both `leave_type.update` and `leave_balance.update` and a reference of at least 8 characters; a policy whose row carries no figure must also supply `statutoryMinimumDays`, because a reference alone verifies nothing. The result records who verified, when and against which document, and is written to the audit log. A second verification of the same version is a conflict, and a figure that contradicts the stored one is a `409` — a changed number is a new version, not a verification of this one |
| Statutory status vocabulary | Four states, and the difference between the last two is the point of LM-R5-A. `VERIFIED` means a figure was confirmed against a named document by a named person at a recorded time. `PENDING_VERIFICATION` means the row *claims* a figure nobody has verified yet. `NOT_APPLICABLE` means someone assessed the position and found no statutory floor. `UNDER_REVIEW` means the position is unknown. The first two carry a figure; the last two carry none, and they are not the same row: before LM-R5 an unexamined policy and an examined-and-empty policy were both `NOT_APPLICABLE`, so "we have not established an obligation" was published as "there is no obligation". Every figure-less row that states nothing now reads `UNDER_REVIEW` — the fail-closed direction, also used for any unknown value — and a row is moved to `NOT_APPLICABLE` only through the audited assessment operation, which needs both administrator permissions. The seed states its own position per row: `ANNUAL-OFFICE`, `SICK-OFFICE`, `MATERNITY-STATUTORY` and `PATERNITY-STATUTORY` claim figures and are pending, `ANNUAL-FACTORY` and `SICK-FACTORY` await counsel and are under review, and `CASUAL-OFFICE`, `CASUAL-FACTORY` and `UNPAID-DEFAULT` are recorded as assessed company benefits with no floor. `statutoryMinimumDays` is only ever a *floor* when the state is `VERIFIED`; an unverified figure is reported as `pendingStatutoryMinimumDays` (`claimedStatutoryFloor`), so no client can render a claim as a legal entitlement, and `effectiveEntitlementDays` is the larger of the company grant and a verified floor. `requires_confirmation` remains a separate probation gate and is never consulted (LM-R4 §7.6) |
| LM-R5-A — applicability is not a gate | A policy under statutory review stays usable: `preview` reports the state and the claim in `statutory`, and neither blocks eligibility nor invents entitlement. Refusing requests until counsel answers would stop the queue for a question that has no bearing on the days the employer granted |
| LM-R5-A — a floor may not exceed the grant | `assertGrantCoversFloor` refuses a verification whose figure is above `annualEntitlementDays`. A floor larger than the grant would create an entitlement that contradicts its own legal basis, and the remedy is a corrected version (which can carry a larger grant) verified afterwards |
| LM-R5-A — verification is unchanged | `POST /policies/:id/verify` still requires both `leave_type.update` and `leave_balance.update`, a reference of at least 8 characters, and a figure when the row has none. It now also accepts an `UNDER_REVIEW` row, because "not assessed" and "assessed as none" are both figure-less and both verifiable by stating what counsel confirmed |

| Endpoint | Rate/limits | Notes |
| LM-6 — attendance projection journal | `leave_attendance_projection` records, per application day, whether leave created the record or replaced one, and what it replaced. A re-sync therefore converges: `sync` reports zero creations the second time instead of duplicating a record |
| Cross-year requests | `allocateApplicationByYear` splits the working days at 31 December; the availability check and the per-year pending charge use each year's share, and a request whose receiving year has too few days names that year in the error |
| Probation gate | `requiresConfirmation` on a policy means "the employee must be confirmed from probation", checked against `hr_employee.confirmation_date` by `checkEligibility` (`PROBATION_NOT_CONFIRMED`). It is an eligibility axis and carries no claim about statutory law: a policy can gate on probation, carry a statutory figure, or do neither, independently |
| Decision scope | `decide()` proves the caller may act on the *employee* as well as on the step: step eligibility says which permission the step needs, and `assertLeaveEmployeeScope` says whether the caller's grant reaches that employee. A department manager who holds `leave.approve` therefore cannot approve a request from another department by submitting the request id |
| Queue and list scope | `pendingFor` and `list` resolve the caller's employee scope first, filter on it and re-check every row before returning it, so a departmental manager sees their own department and nothing else. The list paginates and honours its `status` filter (an absent filter returns every status the caller may read) |
| LM-R5-B — queue paging | The queue is ordered by `(submittedAt, id)` and paged by keyset, not offset. `submittedAt` alone is not a total order: two requests submitted in the same millisecond tie, and a tied pair straddling a page boundary is repeated or skipped depending on how the database breaks the tie — a case the fake database reproduced once ordering was compared by value rather than by object identity. `nextCursor` is a base64url token carrying both halves, so a client cannot pair the halves of two cursors and skip rows; a malformed token is a `400` rather than a silent restart. `limit` is capped at `QUEUE_LIMIT` (500) because every candidate costs a workflow load, and the effective value is reported. `hasMore` is proved by fetching one row beyond the page, so `truncated` (kept from LM-R4) is exact rather than inferred from counts. The page reports the counts in their two scopes (`total` for the page, `pendingTotal` for the queue). The cursor carries the column's full precision — see LM-R5.2 below and §12.3.1. A request in `PENDING_APPROVAL` with no `submittedAt` cannot be placed in the order; it is excluded from the page and counted in `anomalies.missingSubmittedAt` instead of sorting unpredictably |
| LM-R5-B — queue index | `20261224090200_leave_application_queue_index` adds `(status, submitted_at, id)`, the exact key the page reads and orders by, so the queue does not sort the table to serve a page |
| LM-R5.2 — the cursor carries microseconds | LM-R5-B built the cursor from the hydrated row's `submittedAt`, which is a JavaScript `Date` and holds milliseconds while the column holds microseconds: the token could not name a row that shared its millisecond with another, so the boundary row (and its siblings) were served twice, and at `limit = 1` the next cursor equalled the last one and a client paging until `hasMore` was false never advanced. The page is now read with one raw statement that projects `to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`, so the token carries the stored value to six digits and is bound back as `timestamptz` in `(submitted_at, id) > ($1::timestamptz, $2::uuid)`. The order is unchanged (`submitted_at ASC, id ASC`), the scope is still a predicate of that statement rather than a filter of its result, `DETAIL_SELECT` still defines a queue row (the ids are hydrated through Prisma), and the look-ahead row that proves `hasMore` is neither hydrated, counted nor returned. See §12.3.1 for the token and its validation |
| LM-R5-C — release recomputes every year | `cancel` and `withdraw` recompute the cache for *every* year the request touches, matching `submit` and `applyOutcome`. A request spanning 31 December occupies days in two years, and recomputing only the start year left the end year's cache holding days nobody occupied — the drift reconciliation then reports, and days the employee could not use for the rest of the year |
| LM-R5-C — reconciliation checks missing rows | A balance key with no cache row is now derived and classified rather than merely counted: `MISSING_CACHE_ROW` plus `NEGATIVE_AVAILABLE` when the derivation is negative, and `PENDING_WITHOUT_DAYS` when the ledger still reserves days against a balance nobody materialised. `totals.byType` reports the count per class. Nothing is repaired: the endpoint is read-only, and `checked` includes the missing keys so a page of "nothing stored" cannot read as "nothing wrong" |
| Request length | A single request may span at most `SYSTEM_MAX_REQUEST_DAYS` (366) calendar days, refused before the calendar is expanded; a range that contains no working day is refused because it would cost zero days |
| Audit identity | Every leave audit row names the row it describes. A batch operation (the configuration seed) records the workflow it created, or the first type it created, rather than generating an id, because an invented id points at nothing. A leave audit event without an entity id is a programming error and throws. The actor is whoever actually acted: a self-service action carries the session's user id, not the employee id in the body; a decision carries the administrator who made it, with their address and user agent; and the days a batch accrual writes carry `actorType = SYSTEM` because no human signed them, with the operator who triggered the batch kept in `requestedByUserId` on the same row. `actorType` is `SYSTEM` exactly when `actorUserId` is null, which is the only shape the shared audit validator accepts for it |
| LM-R5.1 — a batch failure stays with its employee | Each employee's accrual runs in its own transaction, so one failure cannot roll back another employee's credit. The report counts the failure, names the employee, and — since LM-R5.1 — carries the *reason* (`ValidationError.details`, for example the cap that refused the accrual) rather than the bare message "Validation failed", because a batch report an operator cannot act on is not a report. The report never counts a refused employee in `created` or `days` |

| LM-R5.1 — one person, one signature | `decide` refuses a second `APPROVE` by the same actor at the same step (`409`, carrying `requestId`, `step` and the `actionId` already on file). Counting was never the problem — `approvalsAt` deduplicates by actor, so a repeat never satisfied `minApprovals` — but the repeat still wrote a second `core_approval_action` row, and an approval log in which one person appears twice reads as two approvals to the auditor reading rows rather than code. `COMMENT`, `DELEGATE` and `REQUEST_CHANGES` may repeat: they are notes, not signatures, and an approver may approve after their own change request (that is a new decision on revised content, and the request is submitted afresh by the employee, so it is a new approval request anyway). The check lives inside the caller's transaction, so what makes it race-free is the request row being locked: `leave.service` takes `FOR UPDATE` on `leave_application` before deciding. That lock is a PostgreSQL guarantee the fake database cannot model (§12.8), and no unique index backs the rule — see the note below the table on why the index was not authored |
| LM-R5.1 — queue counts have two scopes | `total` is the number of rows *on this page* that survived the authorization re-check (a page-scoped number, so it can be smaller than `candidates`, the rows before that filter, and smaller than `limit`). `pendingTotal` is queue-scoped: every in-scope `PENDING_APPROVAL` row with a `submittedAt`, whether or not this approver can decide it, which is the number a reviewer wants ("how much work is waiting in my scope") and is not the sum of the page totals. Neither is a fleet-wide count. Both were in the response and undocumented until LM-R5.1 |
Why no unique index backs "one person, one signature": the invariant the engine counts is "at most one
`APPROVE` per (approval request, step, actor)", and it is the only decision that has to be unique. A
*full* unique constraint on `(approval_request_id, step_id, actor_user_id)` would be wrong — it would
forbid a second `COMMENT`, `DELEGATE` or `REQUEST_CHANGES` at the same step, all of which are
legitimate and which `approvalEngine.test.js` now asserts are still allowed. The correct form is a
*partial* unique index, which Prisma cannot declare in `schema.prisma` and which would therefore have to
be raw SQL in a migration (the same shape as the exclusion constraint and the append-only trigger that
already exist outside the datamodel). What stops it being authored now is history, not design: the index
refuses to build if duplicate `APPROVE` rows already exist, and nothing here proves they do not, because
no database may be contacted. Resolving a duplicate means either deleting a signature — which contradicts
the append-only evidence rule (F-01) — or adding a "superseded" marker, which is a schema decision of its
own. The preflight is therefore recorded instead of assumed, and the index is for the phase that can run
it against a server:

```sql
-- Preflight: must return no rows before the index can be created.
SELECT approval_request_id, step_id, actor_user_id, count(*) AS signatures
  FROM core_approval_action
 WHERE decision = 'APPROVE'
 GROUP BY 1, 2, 3
HAVING count(*) > 1;

-- The invariant, once the preflight is clean.
CREATE UNIQUE INDEX IF NOT EXISTS uq_approval_action_one_approve_per_step_actor
    ON core_approval_action (approval_request_id, step_id, actor_user_id)
 WHERE decision = 'APPROVE';
```

### 12.3.1 The queue cursor

The cursor is one opaque base64url token holding JSON:

```json
{ "at": "2026-12-21T09:00:00.100001Z", "id": "0194f3a2-7c1e-7a4b-9f2d-1b3c5d7e9f01" }
```

- `at` is the row's `submitted_at` **as PostgreSQL stores it**, printed by the page query with six
  fractional digits and an explicit `Z`. It is never derived from a JavaScript `Date`: `submitted_at`
  is `timestamptz(6)` and a `Date` holds milliseconds, so a `Date`-derived value is always truncated —
  the driver truncates on read (`postgres-date` multiplies the fraction by 1000 and `Date.UTC` takes
  the integer part) and `toISOString()` writes three digits. A truncated cursor compares as *earlier*
  than the row it names, which re-serves that row and every row in its millisecond, and produces a
  token that does not advance when a page holds one row.
- `id` is the row's primary key, the tiebreaker that makes `(submitted_at, id)` a total order. It is
  compared as a `uuid`, not as a string, so the order is the database's.
- Both halves travel in one token so a client cannot pair the timestamp of one page with the id of
  another and silently skip rows.

Validation is strict, and a rejected cursor is a `400` with `field: "cursor"` — never a silent restart
at page one, because a client that asked for page two and received page one would loop:

| Field | Accepted |
| --- | --- |
| `at` | `YYYY-MM-DDTHH:MM:SS.ffffffZ` — UTC, exactly six fractional digits, a real calendar instant (2026-02-31 and 25:00 are refused) |
| `id` | a canonical UUID; anything else, including a number or a path fragment, is refused |
| token | base64url JSON; malformed base64, malformed JSON and a missing field are all refused |

A token minted before LM-R5.2 carries three fractional digits and is **rejected**, not upgraded: the
digits it lost cannot be recovered, and re-deriving them from the `id` would be a guess. A `400` makes
the client restart at page one, which loses nothing.

### 12.4 Schema addition made during implementation

`20261222213000_leave_balance_adjusted_signed` relaxes `chk_leave_balance_counters` so
`adjusted_days` may be negative while the five grant and usage counters stay non-negative and the
derived balance stays non-negative. A downward correction is a negative ledger entry, so the bucket
that sums it has to be allowed to go below zero; LD-09 forbids a negative *balance*, not a negative
adjustment total. The constraint is still the guard that makes LD-09 true in PostgreSQL.

### 12.4.1 Remediation migration

`20261223120000_leave_remediation` adds the columns and the table the remediation work needed:

- `employees.establishment_type` (nullable `EstablishmentType`), so a policy can be resolved per
  workplace without duplicating the employee record.
- `leave_policies.establishment_type`, `legal_verified_at` and `legal_verified_by_user_id`, with
  `leave_policies` gaining a `legalVerifiedBy` relation. Verification is evidence with a name and a
  timestamp, not a boolean somebody can flip.
- `leave_policies.requires_confirmation`, the probation gate: the employee must have a
  `confirmation_date` on or before the leave date. It was added by the same migration but says
  nothing about statutory law.
- `leave_attendance_projection`, one row per application day, holding the projected `ON_LEAVE`
  record, its replacing `PROJECTED_PUNCH` pair, and whether the row was withheld because the leave
  type does not confirm attendance. The table is the journal that lets a re-sync replace exactly the
  records it wrote before rather than guessing from timestamps.

No index was added for `leave_policies.establishment_type`: the existing
`leave_policy_establishment_type_effective_from_idx` already leads with that column, so resolution
by establishment and date stays index-backed.

### 12.4.2 Statutory applicability migrations (LM-R5)

Three migrations, none of them applied to a database in this environment:

- `20261224090000_leave_statutory_applicability` adds `UNDER_REVIEW` to the
  `LegalVerificationStatus` enum. PostgreSQL adds an enum value with an `ALTER TYPE … ADD VALUE` and
  the value cannot be used in the same transaction, which is why it is its own migration and why the
  data and constraint work follows in a second one. Existing figure-less `NOT_APPLICABLE` rows are
  left as they are: the migration cannot know which of them were never examined, and inventing that
  answer would recreate the defect. `POST /config/seed` does not help here either — it only creates
  policies whose code is absent and never rewrites an existing row's status, which is what makes a
  re-run idempotent. Reclassifying an existing row is therefore a deliberate, audited act through
  `POST /policies/:id/statutory-assessment`, one row at a time, with a note saying why. The seed's own
  states apply to the policies it creates, so a fresh installation starts in the right place.
- `20261224090100_leave_statutory_applicability_constraints` changes which CHECKs exist, and nothing
  else. `chk_leave_policy_not_applicable` named one state and no longer described the model, so it is
  dropped and replaced by `chk_leave_policy_no_figure_states` (neither `NOT_APPLICABLE` nor
  `UNDER_REVIEW` may carry a figure). `chk_leave_policy_pending_has_figure` requires a positive figure
  on a claim — a zero is not a floor, it is "no floor", which the two figure-less states already
  express — and `chk_leave_policy_verified_figure` requires a positive figure **no larger than the
  company grant**. `chk_leave_policy_verification` and `chk_leave_policy_range` are **not** touched:
  the first constrains only `VERIFIED` rows and the second only the effective dates, so neither
  needed to change for a fourth status value to exist. They are described here because they still
  apply, not because the migration re-creates them.
  The migration also normalises rows an earlier version of the service could have written (a claim
  with no figure becomes `UNDER_REVIEW`; a verified floor above the grant becomes pending). When the
  verification is withdrawn the **reference stays on the row**: it is the document that was examined,
  and it is the durable record that the withdrawal happened against something real. The note receives
  an explanatory sentence only when the whole sentence fits its 300 characters, and is never
  shortened — `LEFT(…, 300)` could cut a reference in half, which is exactly the loss the nested
  note was supposed to prevent. A row whose note is full keeps its note, its reference and the status
  change, and `chk_leave_policy_verified_figure` stops the claim being re-verified above the grant.
  Each statement moves a status, never an entitlement, a ledger entry or a balance. The fake database
  mirrors every constraint (`fakeDb.js`), so a service that would violate one fails in tests rather
  than in production — but the mirror is a JavaScript model, not the PostgreSQL DDL.
  The same migration fixes the column default: `legal_verification_status` defaulted to
  `PENDING_VERIFICATION` while `chk_leave_policy_pending_has_figure` forbids that state without a
  figure, so the default named a state an insert could not occupy. It is now `UNDER_REVIEW`, the same
  value `statutoryStateOf` gives a row with no status. The service writes the column explicitly on
  every creation path, so no existing row changes.
- `20261224090200_leave_application_queue_index` adds `(status, submitted_at, id)` for the approver
  queue described in §12.3.

The enum change is additive and reversible in one direction only: PostgreSQL cannot drop an enum
value, so a rollback would have to recreate the type. That is recorded here rather than discovered
during an incident.

### 12.5 Endpoints

Self-service (`requireOwnEmployee`, employee resolved from the session, never from the body):

| Method | Path | Effect | Guard |
| --- | --- | --- | --- |
| GET | `/me/balances` | Own balances for the current year | read |
| GET | `/me/requests` | Own requests, paged | read |
| POST | `/me/requests/preview` | Duration, skipped days, balance impact before committing | read |
| POST | `/me/requests` | Create a draft | write |
| GET | `/me/requests/:id` | Own request detail | read |
| PATCH | `/me/requests/:id` | Edit a draft | write |
| POST | `/me/requests/:id/submit` | Submit for approval | write |
| POST | `/me/requests/:id/withdraw` | Withdraw before a decision | write |

The guard column is ESS-02.1 (decision D2): the write routes use `requireOwnEmployee({ write: true })`,
which refuses a terminated employment with `409` before the controller runs. The reads, and the
preview (a POST that changes nothing), keep the plain guard, so a terminated employee can still see
their own balances and requests. The administrative routes below are untouched — HR may still cancel
a terminated employee's pending request. See `ESS_CONTEXT_AND_PROFILE.md` §7.

Administration:

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/types` | `leave.read` |
| POST | `/types` | `leave_type.update` |
| PATCH | `/types/:id` | `leave_type.update` |
| GET | `/policies` | `leave.read` |
| POST | `/policies` | `leave_type.update` |
| POST | `/policies/:id/verify` | `leave_type.update` **and** `leave_balance.update` |
| POST | `/policies/:id/statutory-assessment` | `leave_type.update`, **plus** `leave_balance.update` to record `NOT_APPLICABLE` |
| POST | `/overrides` | `leave_balance.update` |
| POST | `/config/seed` | `leave_type.update` |
| GET | `/queue` | `leave.approve` — keyset paged by `limit` and `cursor` |
| GET | `/requests` | `leave.read` |
| GET | `/requests/:id` | `leave.read` |
| POST | `/requests/:id/approve` | `leave.approve` |
| POST | `/requests/:id/reject` | `leave.approve` |
| POST | `/requests/:id/request-changes` | `leave.approve` |
| POST | `/requests/:id/cancel` | `leave.update` |
| GET | `/balances/:employeeId` | `leave_balance.read` |
| POST | `/balances/adjust` | `leave_balance.update` |
| POST | `/balances/opening` | `leave_balance.update` |
| POST | `/accruals/run` | `leave_accrual.execute` |
| POST | `/accruals/carry-forward` | `leave_accrual.execute` |
| POST | `/accruals/expiry` | `leave_accrual.execute` |
| POST | `/accruals/rebuild` | `leave_accrual.execute` |
| GET | `/accruals/reconcile` | `leave_accrual.execute` |
| GET | `/reports/calendar` | `leave.read` |
| GET | `/reports/summary` | `leave.read` |
| GET | `/reports/payroll-inputs` | `leave_balance.read` |
| GET | `/reports/liability` | `leave_balance.read` |
| GET | `/requests/:id/attendance-projection` | `leave.update` |
| POST | `/requests/:id/attendance-sync` | `leave_accrual.execute` |

`leave.read` routes additionally scope every row through `canAccessEmployee` after loading it.

Three request shapes carry behaviour worth naming:

- `POST /balances/adjust` requires `operationKey` (8–64 characters) in addition to `days` and
  `reason`. `POST /balances/opening` accepts the same key optionally, because `OPENING-<year>` is
  already deterministic.
- `POST /me/requests/preview` is read-only. It returns `allocation` — the days charged to each
  period year — and never creates a `leave_balance` row, so previewing a cross-year request cannot
  dirty the cache it is describing.
- `POST /policies/:id/verify` is the only way to move a policy to `VERIFIED`. The
  `chk_leave_policy_verification` constraint makes a `VERIFIED` row without a reference, a verifier,
  a timestamp and a figure impossible in PostgreSQL, and `chk_leave_policy_no_figure_states` stops a
  policy in either figure-less state from carrying one. A row with no figure — including a
  `NOT_APPLICABLE` one such as the factory policies, whose notes ask counsel about the amount —
  must state `statutoryMinimumDays` in the request; the figure is stored with the evidence, and a
  figure that contradicts the stored one is a `409` rather than a silent overwrite. A reference
  with no figure is refused: there is nothing to verify.
- `POST /policies/:id/statutory-assessment` is how a policy says whether a statutory floor applies at
  all, and it accepts only `UNDER_REVIEW` or `NOT_APPLICABLE`. The note is mandatory (10–300
  characters) because it is the basis of the finding, and every change is audited with the previous
  and new state. Declaring `NOT_APPLICABLE` needs `leave_balance.update` as well as
  `leave_type.update` — it is a legal finding, the same weight as a verification — while moving a row
  back to `UNDER_REVIEW` withdraws a claim and needs only `leave_type.update`. A row that claims a
  figure, or one already verified, cannot be relabelled: the first is verified or superseded, the
  second is changed by publishing a new version, so neither claim disappears without evidence. A
  repeat of the identical state and note is a no-op and writes no audit row.

### 12.6 Permission codes: proposal versus provisioning

§9 proposed seven codes. Provisioning registers the leave resources that already exist in the
`PermissionAction` enum, so the shipped set is seven codes with different names:

| Proposed in §9 | Provisioned | Why |
| --- | --- | --- |
| `leave.read` | `leave.read` | Unchanged |
| `leave.approve` | `leave.approve` | Unchanged |
| `leave.cancel` | `leave.update` | Cancellation is a state change on the request; `update` already covers it |
| `leave.balance.adjust` | `leave_balance.update` | The balance is its own resource in the catalogue |
| `leave.accrual.run` | `leave_accrual.execute` | `execute` is the action the enum defines for a batch job |
| `leave.type.manage` | `leave_type.update` | Same reasoning as the balance: resource plus action, no `manage` |
| `leave.cancel` (second use) | — | Not duplicated |

The superseded names stay visible above so the change is auditable rather than invisible. There is
still no `leave.request` and no `EMPLOYEE` role: self-service is authorised by employment, not by a
permission.

Role matrix as provisioned: `SYSTEM_ADMIN` and `HR_ADMIN` hold all seven; `HR_MANAGER` holds
`leave.read`, `leave.approve`, `leave.update`, `leave_balance.read`; `OPERATIONS_MANAGER` holds
`leave.read`; `DEPARTMENT_MANAGER` holds `leave.read`, `leave.approve`, `leave_balance.read`.

### 12.7 Tests

| File | Tests | Covers |
| --- | --- | --- |
| `leaveDomain.test.js` | 17 | Day arithmetic, portions, rounding, overlap |
| `leaveValidation.test.js` | 16 | Payload shape, unknown fields, date sanity, required adjustment `operationKey`, the assessment payload (an open question or a finding, never a verification; the note is the basis), the queue's bounded `limit` and opaque cursor |
| `leaveEntitlement.test.js` | 16 | Proration, accrual amounts, carry-forward caps, establishment eligibility, ambiguous configuration |
| `leaveAccrual.test.js` | 13 | Previous-month run, idempotency, dry run, carry-forward, expiry, adjustments, opening balance, reconciliation drift, reconciliation of a balance with no cache row (derived, classified, and clean when nothing is missing) |
| `leaveLifecycle.test.js` | 19 | Preview, create, submit, approve, reject, return, withdraw, cancel, overlap refusal, insufficient balance, missing schedule, retrospective window, RBAC on decisions, audit trail, balance statement, cross-year allocation with a read-only preview, cross-year release on cancel and withdraw, projection re-sync |
| `leaveConfiguration.test.js` | 9 | Seed idempotency, verification flags, policy versioning, overrides, accrual-shape validation, verification workflow (evidence, audit, conflict, permission), confirming a figure the seed left blank |
| `leaveReports.test.js` | 5 | Month-boundary split, unpaid days, pending versus approved, quantity-only liability |
| `leaveRoutes.test.js` | 6 | Session requirement, body employee ignored, path precedence, permission per route, validation before service |
| `leaveController.test.js` | 16 | The handlers themselves: self-service statement from the session's employee, out-of-scope statement and adjustment refused, payload validation, department manager approves inside the department and is refused outside it, the queue withholds undecidable requests and reports its cap, the list applies its status filter and pages, another employee's detail and projection refused; the queue's keyset pages cover every request once, stay stable when submission timestamps tie, scope the query rather than the page (so no page is spent on a row the caller may not decide), clamp `limit`, return an empty page cleanly, refuse a malformed cursor and report an unorderable row; the preview reports the statutory position without gating on it |
| `leaveQueuePrecision.test.js` | 8 | Queue pagination at `timestamptz(6)` precision, against a fake that keeps the microseconds the driver cannot: three requests in one millisecond are distinguishable only by the exact timestamp (and a `Date` cannot build a cursor), `limit = 1` walks them without repeating or skipping one and ends with `hasMore: false` and no cursor, equal timestamps are ordered by the uuid tiebreaker, a token round-trips six fractional digits, nine malformed tokens are refused (millisecond precision, no timezone, an offset, an impossible date or time, a non-uuid id) and reach the client as `400`, the look-ahead row is neither returned nor counted while `pendingTotal` still sees it, a cursor still advances after its row leaves the queue, and the response keeps the shape clients read. Not an integration test: it proves the query and the cursor are exact given microseconds, not that PostgreSQL compares or indexes them correctly |
| `leaveRemediation.test.js` | 13 | A failed audit write rolls the ledger back, punches and administrative corrections are never overwritten, a foreign projection row is not repointed, cancellation restores what it replaced, the balance cap, the system span limit, an ended employment, equal-specificity policy precedence and retirement, a lost ledger race charging once, an application-number collision retried, a stale decision refused, probation and statutory verification independent |
| `approvalEngine.test.js` | 11 | Sequential steps, parallel `minApprovals`, optional-step skipping, delegation, expiry of delegation, terminal rejection, return for changes, deadline sweep, duplicate workflow; a duplicate approval by the same person at the same step refused with the signature already on file (the same person may still sign a *different* step, and the step still waits for a second person), and notes — comments, change requests, a comment after approving — repeating where signatures cannot |
| `leaveStatutory.test.js` | 14 | The statutory module and its operation: an unknown state reads `UNDER_REVIEW`, a claim is not a floor, a verified floor raises the basis, a floor above the grant is refused, the assessment records its basis and audits the transition with the real entity id, `NOT_APPLICABLE` needs both administrator grants while `UNDER_REVIEW` needs one, a claimed or verified row cannot be relabelled, a repeat is a no-op, verification still states the figure, creation cannot assert a settled state, and the list reports state, claim and operative entitlement separately |
| `leaveResiduals.test.js` | 8 | The LM-R5 closeout findings that had no regression test: one employee's accrual failure is reported with its reason, credited nowhere and rolls back nothing while another employee is credited once; an unconfirmed employee is refused by a `requiresConfirmation` policy and allowed once confirmed, with a confirmed employee passing the same policy; an employee override beats a scoped policy that the employee's establishment could not otherwise use, applies to nobody else, and is ignored before its `effectiveFrom`; a draft cannot be submitted after the employment ends, and the refusal leaves the draft untouched and opens no approval request; `noticeDays` counts calendar days from today with exactly the notice period accepted; `maxDaysPerRequest` refuses one day over and accepts the limit; `maxConsecutiveDays` refuses one day over; and the audit log names the employee (with their address), the administrator (with theirs) and `SYSTEM` for the days a batch accrual writes, whose ledger rows carry no actor |
| `leaveDocs.test.js` | 6 | This document against the code, and the data dictionary against the schema's leave enums |

Verification at the time of writing (LM-R5.2): 875 tests, 875 passing; `npm run check` clean;
`npx prisma validate` accepts `prisma/schema.prisma`. No migration has been applied and no database was
contacted. Every protection added in LM-R5.1 and LM-R5.2 was mutation-checked — the guard, the cast, the
gate, the limit, the attribution, the exact-timestamp projection, the keyset operator, the tiebreaker in
both the predicate and the `ORDER BY`, the scope predicate, the cursor validation and the look-ahead
slicing were each broken in turn, the guarding test failed, and the source was restored. One mutant
survived — replacing the hydration's `id IN (…)` with no predicate — and is equivalent rather than a gap:
the rows are looked up by id into a map, so extra rows are unreachable, only more work.

### 12.8 What is still not true

- No PostgreSQL instance has run the migration. The exclusion constraint on overlapping requests,
  the append-only trigger, the uniqueness of the ledger tuple and the `ON_LEAVE` attendance CHECK are
  implemented in SQL and simulated by the fake database, but not proven by the server.
- The fake database evaluates `findUnique`, `findFirst`, `create`, `update`, `updateMany`, `delete`,
  `count` and `$transaction`, with the mixin operators `not`, `contains`, `in`, `gte`, `lte`, `gt`,
  `lt` and `mode`. It has no relation joins, which is why the services fetch child rows (leave days,
  workflow steps, leave types) with an explicit second query instead of a nested `select`. That shape
  is correct for PostgreSQL as well; it is the reason the code is portable between the two.
- The statutory state is a record of what the organisation asserts, not a statement that the law
  has been checked. `UNDER_REVIEW` is honest about an open question, and the assessment note is free
  text; nothing validates that the cited memo exists. A dedicated `leave_policy.verify` permission
  would separate "may write a statutory figure" from "may move balances" — today one grant does both,
  and the pair requirement is the closest available approximation. That is a permission decision
  requiring approval, not something to slip into a refactor.
- The uuid binding mode is a choice, not a measurement. `$queryRaw` predicates bind their parameter as
  `${id}::uuid`, which is correct whether the driver sends `text` or an unspecified literal, so the
  cast costs nothing and removes the question. The fake database deliberately models the *strict*
  mode (PostgreSQL error `42883` for `uuid = text`) so a statement that drops the cast fails in tests;
  what no test can show is which mode the pg adapter actually uses at runtime, because no server has
  been contacted. If the adapter turns out to send `uuid` typed parameters, the casts are redundant
  but harmless; if it sends `text`, they are the reason the locks work at all.
- The queue's keyset paging is proven against the fake database, not PostgreSQL. The properties it
  depends on — a total order on `(submitted_at, id)`, and `uuid` comparison agreeing with the
  cursor's string comparison — hold in PostgreSQL by construction, but the index that makes the page
  cheap has never been created on a server.
- The queue cursor now carries microseconds, but the statement that reads it has only been exercised
  against the fake database. Three things about it are PostgreSQL's to prove: that `to_char(… 'US')`
  prints six digits for a `timestamptz(6)` (it should — `US` is microseconds), that
  `(submitted_at, id) > ($1::timestamptz, $2::uuid)` is a row comparison the `(status, submitted_at,
  id)` index can serve, and that binding the cursor text as `timestamptz` reproduces the stored
  instant exactly. The fake models the first two by construction and cannot model the third at all,
  since it has no parser. `test/leaveQueuePrecision.test.js` states plainly that it is not an
  integration test.
- The queue page is one raw statement plus one Prisma hydration, so it reads the table twice per page.
  That is deliberate — the projection is what makes the cursor exact and `DETAIL_SELECT` is what keeps
  a queue row defined in one place — but the second read is not free, and a phase with a real server
  should confirm the plan rather than assume it.
- The duplicate-vote guard is enforced by a check inside a transaction, so its race-freedom rests on
  the `SELECT … FOR UPDATE` that `leave.service` takes on `leave_application` before deciding. Two
  concurrent approvals of the same request are serialised by that lock in PostgreSQL; the fake
  database runs transactions one at a time and models no blocking, so a concurrency test here would
  prove nothing. The partial unique index that would enforce the same rule without depending on the
  caller is documented above the §12.4 heading and not authored, because it cannot be created before
  the duplicate preflight has been run against a real server.
- Notifications, payroll money columns, encashment and administrative submission on behalf of an
  employee remain out of scope (§2.2).
