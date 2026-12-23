# Employment lifecycle (Milestone A6)

Five controlled operations on an existing employee: confirmation, transfer, promotion, status
change and termination. Backend only. No payroll, no clearance, no asset return, no scheduling, no
offboarding approval.

The one rule that shapes everything below: **employment history is appended, never rewritten.** A
transition inserts a new effective-dated period and closes the previous one. Nothing in this
milestone updates or deletes a closed period, and nothing bypasses the append-only trigger.

A6 status: **complete in code** — implementation, corrective hardening and the RBAC assignment,
closed on 2026-12-21. Database deployment is outstanding: the enum migration has not been applied,
RBAC provisioning has not been run against a database, and the PostgreSQL checks in §11 have not
been performed.

---

## 1. Operations

| Operation | Route | Permission | Change type written |
| --- | --- | --- | --- |
| Confirmation | `POST /api/v1/employees/:id/confirmation` | `employee.confirm` | `CONFIRMATION` |
| Transfer | `POST /api/v1/employees/:id/transfer` | `employee.transfer` | `TRANSFER` |
| Promotion | `POST /api/v1/employees/:id/promotion` | `employee.promote` | `PROMOTION` |
| Status change | `POST /api/v1/employees/:id/status` | `employee.status_update` | `STATUS_CHANGE` |
| Termination | `POST /api/v1/employees/:id/termination` | `employee.terminate` | `SEPARATION` |

All five answer `200` with the transition they recorded:

```json
{
  "success": true,
  "data": {
    "employeeId": "…",
    "employeeNumber": "EMP-1000",
    "changeType": "CONFIRMATION",
    "effectiveDate": "2026-12-22",
    "employmentHistoryId": "…",
    "previous": { "branchId": "…", "departmentId": "…", "positionId": "…",
                  "employmentStatusId": "…",
                  "employmentStatus": { "id": "…", "code": "PROBATION", "statusCategory": "ACTIVE", "isTerminal": false },
                  "confirmationDate": null, "terminationDate": null },
    "current":  { "…": "the same shape, after the transition" }
  }
}
```

Request bodies:

| Operation | Body |
| --- | --- |
| Confirmation | `employmentStatusId` (uuid, required), `effectiveDate`, `reason` |
| Transfer | `positionId` (uuid, required), `departmentId` (uuid, optional and nullable; when supplied it must agree with the position, and `null` means "not declared"), `effectiveDate`, `reason` |
| Promotion | `positionId` (uuid, required), `effectiveDate`, `reason` |
| Status change | `employmentStatusId` (uuid, required), `effectiveDate`, `reason` |
| Termination | `employmentStatusId` (uuid, optional), `effectiveDate`, `reason` |

`reason` is 1–300 characters and lands in `hr_employment_history.change_reason`. Anything else in a
body is refused: `branchId`, `departmentId` on a promotion, `designationId`, `userId`, a status on a
transfer — `validatePayload` rejects unknown fields, so the shape of the request is part of the
authorisation boundary rather than a convention.

There is no `GET` for history in A6 and no delete route for any of these paths.

---

## 2. Status policy

Employment status is data (`org_employment_status`), not a Prisma enum. A status row carries a
`status_category` (`ACTIVE`, `INACTIVE`, `TERMINAL`), an `is_terminal` flag and `is_active`. The
policy is expressed over the category and the terminal flag, so it holds for codes this codebase has
never seen, and nothing seeds or invents a status row.

Approved matrix, enforced by the generic status operation:

| Source category | Target category | Allowed | Operation |
| --- | --- | --- | --- |
| ACTIVE | ACTIVE (a different status) | Yes | `status` |
| ACTIVE | INACTIVE | Yes | `status` |
| ACTIVE | TERMINAL | Yes | **termination only** |
| INACTIVE | ACTIVE | Yes — an authorised reactivation | `status` |
| INACTIVE | INACTIVE (a different status) | Yes | `status` |
| INACTIVE | TERMINAL | Yes | **termination only** |
| TERMINAL | anything | No | — |

Consequences that are tested rather than assumed:

- A terminal status is absorbing **for all five operations**, not only for a status change. The
  invariant is checked once, in the shared transition path, after the lock and the re-read and
  before any lookup or write: a terminal current status, **or** a recorded `termination_date`,
  refuses confirmation, transfer, promotion, a status change and termination alike. Two signals are
  checked because either can be missing in data that has drifted, and a transfer or promotion of a
  terminated employee would otherwise add a period to a finished employment and put an
  `effective_to` on the period that ended it.
- The generic status operation refuses a terminal target outright, with a message naming the
  termination operation. Only `employee.terminate` can produce a terminal status.
- A target status must exist, be `is_active`, and — for the generic operation — be non-terminal.
- A status row that has been deactivated cannot be a target, but an employee already on a
  deactivated status can still be confirmed, moved or terminated. Deactivating a code must not
  strand the employees recorded against it.
- Setting the current status as its own target is refused as a no-op rather than recorded as a
  change.
- Employment status is not authentication status. `hr_user.is_active` and
  `auth_session` are untouched by every operation here, and an employee whose employment ends keeps
  working credentials until a separate provisioning decision says otherwise.

---

## 3. Confirmation

Eligibility is a conjunction, and every part of it is checked against the row read after the lock:

- the current status **code** is `PROBATION`;
- its category is `ACTIVE` and `is_terminal` is false;
- `confirmationDate` is null;
- the target status exists, is active, has category `ACTIVE` and `is_terminal` false;
- the target is not the current status.

On success the employee's `employment_status_id` and `confirmation_date` are set, and a
`CONFIRMATION` history row records the target status with the effective date. Probation extension
and separation recommendation are **not** part of this operation: `hr_probation_record` and its
`ProbationOutcome` enum are unused, and A6 does not write them.

`confirmation_date` is also settable at creation (A5 create-only field). An employee created with a
confirmation date therefore cannot be confirmed again, even if their status is still `PROBATION` —
that is the "already confirmed" refusal.

---

## 4. Transfer

A transfer names a **position**, never a department or a branch. BR-03 still holds: the position
decides the department, and the department decides the branch.

1. If the body declares a `departmentId`, it must exist, be active and not soft-deleted, and it must
   equal the department of the named position. A contradiction is a `422`, and a declared department
   is never used as a source of truth. An explicit `null` is treated exactly like an omitted field —
   "not declared" — and is never passed to the database as an identifier; a lookup with a null id
   would be a Prisma client validation error, which surfaces as a `500`.
2. The position must exist, be `is_approved` and `is_active`.
3. Its department must be live and active; its branch must exist and be active. An inactive
   department or branch fails closed rather than producing an employee in a dead branch.
4. The employee must not already hold that position (a no-op is refused, not recorded).
5. History: a new `TRANSFER` row with the new branch, department and position. Employment status,
   employment type and manager are carried over unchanged.

An unapproved position is refused: `org_position.is_approved` defaults to `false` because creating a
position is not an approval (P8-B). Moving an employee into an unapproved position would silently
treat an unapproved headcount as approved, so it is a `409`.

### Authorisation covers both sides

Both the employee's **current** assignment and the **destination** are authorised with the same
A3 resolver and A5 containment rules, using the operation's permission. Authorising only the
resulting assignment would let a caller whose grant reaches department B pull an employee out of
department A, or move somebody into a department they cannot see. If either side is out of scope,
inactive or unresolvable, the request fails with `403` and nothing is written.

---

## 5. Promotion

A promotion names a position whose **designation** differs from the current one. The designation is
read from the position — a client-supplied `designationId` is not a writable field — so a
designation change can only happen through an approved position, which is exactly what "do not treat
a designation change alone as an approved headcount position change" requires.

- The target position must exist, be `is_approved` and `is_active`, in a live department and branch.
- The target designation must differ from the current designation; the same designation is a `409`
  that points at the transfer operation.
- If both designations carry a `grade_level` and the target is lower, the request is refused with a
  `422`. Demotion is not implemented in A6, and calling it a promotion would be a false record. When
  grades are missing the comparison is skipped rather than guessed.
- Both the current and the destination assignment are authorised, as for a transfer.

The previous and new position (and therefore designation) are both recoverable: the response carries
`previous.positionId` and `current.positionId`, and the history row carries the new position.

---

## 6. Termination

Termination is the only operation that can set a terminal status.

- The employee's current status must not be terminal, and `termination_date` must be null; either
  one means "already terminated" and the request is a `409`.
- The current category must be `ACTIVE` or `INACTIVE`; a category that is neither is refused.
- The target must be an existing, active, **terminal** status.
- `employmentStatusId` is optional when the database offers exactly one active terminal status. With
  none, or with several, the request is a `422` asking the caller to name one. Nothing is invented
  and nothing is seeded.
- The employee's `employment_status_id`, `termination_date` and `termination_reason` are written, and
  a `SEPARATION` history row records the terminal status.

What termination deliberately does **not** do:

- it does not soft-delete the employee: `deleted_at` stays null and the row remains in the directory;
- it does not clear `is_active` on the employee record;
- it does not create an `EmployeeTransfer`, a `hr_probation_record`, a payroll settlement, a
  clearance item or an offboarding approval.

Ending an employment and ending a login are different decisions, and A6 only makes the first.

---

## 7. Effective dates

A6 transitions are effective **today** and only today.

- The business date is resolved in `BUSINESS_TIMEZONE`, which defaults to `UTC`, through
  `src/utils/businessDate.js`. The date is formatted with `Intl.DateTimeFormat` in that zone, so the
  server's own timezone, a container's `TZ` or a DST boundary cannot change which day is "today".
  Changing the business date is a deployment decision, not a property of the host.
- A date before today is refused as backdated. A date after today is refused as scheduled. Neither
  is approximated to today, and there is no scheduler.
- The date must be `YYYY-MM-DD`; the shared validator rejects a timestamp, a localised string and a
  day that does not exist in the calendar (`2026-02-30`).
- A second transition for the same employee on the same date is refused with a `409` **before any
  write**, with a message naming the transition already recorded. The table also enforces it with
  `@@unique([employeeId, effectiveFrom])`; the pre-check exists so the caller gets a rule, not a
  constraint error.
- A transition on a later date closes the previous period at the earlier of the two dates, so
  periods never overlap and never leave a gap.

Two transitions on the same day are impossible by design. An operator who needs to correct a
same-day decision has to use a correction workflow, which A6 does not implement.

---

## 8. Employment history and the append-only trigger

`trg_hr_employment_history_append_only` rejects `DELETE` always, rejects every change to a closed
row, and permits exactly one kind of `UPDATE`: setting `effective_to` on a row whose `effective_to`
is still null, to a value later than `effective_from`. Every other historical column is compared and
frozen, and the trigger itself owns `updated_at`.

Every operation therefore does this, in one transaction:

1. **close** the previous open period by setting only `effective_to` to the new effective date;
2. **insert** the new history row (branch, department, position, employment type, status, manager,
   change type, reason, `approved_by_user_id`, `source_transfer_id = null`);
3. **update** the employee row with the new structural columns;
4. **audit** the change.

The order is close-then-insert, and it is not a style choice. The table carries
`ex_hr_employment_history_no_overlap`, an exclusion constraint over
`daterange(effective_from, effective_to, '[)')` per employee. An open period has a null `effective_to`
and therefore runs to infinity, so inserting the successor first would overlap the predecessor and
PostgreSQL would reject the statement with `23P01` — before the trigger is even consulted. An
exclusion constraint cannot be deferred, so no transaction ordering can make insert-then-close work.
Closing first shrinks the predecessor to `[old_start, new_date)`, which does not overlap
`[new_date, ∞)`. The in-memory fake now enforces the same constraint, so a wrong order fails in the
test suite rather than in PostgreSQL.

What is *not* done matters just as much: no historical column is ever written a second time, no row
is deleted, and `source_transfer_id` stays null because A6 creates no `EmployeeTransfer` — that
table has its own approval lifecycle that has not been designed, and fabricating its states would be
worse than leaving it unused.

Two guards run before the writes:

- **The record and its open period must agree.** If the employee's branch, department, position,
  employment type or status differs from the open history row, the two have drifted, and a further
  transition would record a story that never happened. That is a `409`, not a repair.
- **There must be an open period.** An employee without one cannot be transitioned; A6 does not
  invent a period to close.

---

## 9. Transactions and concurrency

Every operation runs inside one `$transaction`:

```sql
-- inside the transaction, before anything is read for a decision
SELECT id FROM hr_employee WHERE id = $1::uuid FOR UPDATE
```

1. The employee row is locked with `FOR UPDATE`, and the id is a bound parameter.
2. The employee is **re-read after the lock**. Under `READ COMMITTED` the locked read returns the
   latest committed row, so a second lifecycle operation on the same employee waits for the first
   and is then validated against the state the first produced — a double termination becomes
   "already terminated" rather than two history rows.
3. Authorisation is re-resolved against that row, and against the destination for a move.
4. As the last read before the write, the employee is compared with the row the plan was decided on;
   a difference is a `409` and rolls everything back.

The employee update, the history insert, the period closure and the audit row commit or roll back
together. An audit failure is not swallowed (A8 rethrows), so it aborts the transition.

### What the tests prove, and what they do not

The service tests prove the derivation, the policy, the order of authorisation and writing, that the
lock is issued once against the right row, that a simulated concurrent change between the lock and
the write rolls the transition back, and that a failing audit writer leaves no employee change, no
history row and no audit row.

They do **not** prove that a concurrent transaction blocks on the lock, that the trigger rejects an
edit, or that the unique index holds. The in-memory fake records the lock statement and returns the
row; it cannot model blocking or trigger behaviour, and no test here claims otherwise. The
PostgreSQL checks that are still owed are listed in §11.

---

## 10. Permissions

Five codes, one per operation, added to `PERMISSION.EMPLOYEE_LIFECYCLE`, to the implemented
catalogue, and to the permission mappings of exactly two roles:

| Code | Action | Sensitive |
| --- | --- | --- |
| `employee.confirm` | `CONFIRM` | yes |
| `employee.transfer` | `TRANSFER` | yes |
| `employee.promote` | `PROMOTE` | yes |
| `employee.status_update` | `STATUS_UPDATE` | yes |
| `employee.terminate` | `TERMINATE` | yes |

### Approved assignment: `SYSTEM_ADMIN` and `HR_ADMIN` only

The access-control decision for A6 is approved and shipped: **`SYSTEM_ADMIN` and `HR_ADMIN` hold all
five lifecycle permissions, and no other role holds any of them.** `HR_MANAGER`,
`OPERATIONS_MANAGER` and `DEPARTMENT_MANAGER` keep exactly the mappings they had before A6.

The grant is explicit. `roleCatalogue.js` lists the five codes by name in those two roles rather than
spreading `PERMISSION.EMPLOYEE_LIFECYCLE`, and the codes are not part of `PERMISSION.EMPLOYEE` at
all — role definitions spread that group, so a verb placed there would arrive through the spread
without appearing in the role's own entry. Concretely, the catalogue now carries 28 permissions and
75 role-permission mappings: the 65 from A5 plus five for each administrator role.

Nothing else grants them. There is no wildcard permission, no inheritance between roles, and
provisioning writes only the mappings the catalogue lists. An employee account is an ordinary user
with a self-service grant; it holds none of the five codes and there is no employee-facing lifecycle
route to reach (§1, §12). The mappings are idempotent: a second provisioning run creates nothing and
extends nothing.

The route guard requires the operation's own permission and `PERMISSION_ONLY` scope, because an
employee's scope is a property of the row, not of the URL. The service then decides scope. Holding
`employee.confirm` does not allow a transfer, and holding `employee.update` allows neither.

Holding the permission is necessary and not sufficient. `HR_ADMIN` is a role, not a grant: an
assignment carries a scope (GLOBAL, BRANCH, DEPARTMENT, SELF), and A3 containment still applies to
the employee being changed and to the destination of a transfer or promotion. An administrator with
all five permissions and a branch scope still cannot terminate an employee in another branch, and
`employmentRoutes.test.js` pins both halves — the permitted operation inside the scope and the
`403` outside it.

### Why the enum grew

`auth_permission.action` is the `PermissionAction` enum, and `code` must equal `resource.action`
(A4 catalogue validation, one dot only). Confirmation, transfer, promotion and termination are not
`UPDATE`, and `employee.status_update` cannot be a nested `status.update` under that rule. The enum
therefore gains `CONFIRM`, `TRANSFER`, `PROMOTE`, `STATUS_UPDATE` and `TERMINATE` in
`20261222180000_employment_lifecycle_permissions`, which is **applied** (all 15 migrations have been
run against the disposable test database). The
alternative — mapping all five operations onto `UPDATE` — would have described five different risks
with one word.

### Canonical identifier: `employee.status_update` (approved 2026-12-21)

The identifier originally proposed for the generic status operation was **`employee.status.update`**.
The approved canonical identifier is **`employee.status_update`**, confirmed by the product owner on
2026-12-21. The reason is compatibility with the existing A4 one-dot naming invariant: the catalogue
validator admits exactly one dot (`/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/`) and requires
`code === resource.action.toLowerCase()`, so a nested `status.update` satisfies neither and could
only be admitted by redesigning the `resource`/`action` split.

The decision is final and no longer pending. Nothing is renamed: the implementation and all
references already use `employee.status_update` — the catalogue entry, the route guard, the
`PermissionAction` value `STATUS_UPDATE`, the migration
`20261222180000_employment_lifecycle_permissions`, the tests and this documentation. The decision is
recorded in `docs/database/DATABASE_DECISIONS.md` §1.

---

## 11. Verification owed on PostgreSQL

1. **Apply the prepared migration** and confirm `ALTER TYPE "PermissionAction" ADD VALUE` succeeds
   in the migration transaction on the target version. PostgreSQL 12+ allows it; the new labels are
   not used in the same transaction, and provisioning inserts them in a later one. On PostgreSQL 11
   or earlier the statement must run outside a transaction, which would require splitting the file.
2. **Concurrency.** Two sessions: session 1 begins a transition and holds `FOR UPDATE`; session 2
   attempts another transition on the same employee and must wait, then see the committed state.
   The statement to run is `SELECT id FROM hr_employee WHERE id = '<id>'::uuid FOR UPDATE`.
3. **Trigger and exclusion compatibility.** Close the previous period and insert its successor in
   one transaction and confirm both the trigger and `ex_hr_employment_history_no_overlap` accept it;
   then attempt to change a closed row's `branch_id` and confirm the trigger rejects it, and attempt
   to insert an overlapping period and confirm the constraint rejects it with `23P01`.
4. **Same-day uniqueness.** Confirm `hr_employment_history_employee_id_effective_from_key` rejects a
   second row for the same employee and date even when a client bypasses the service pre-check.
5. **Enum values in practice.** Provision the catalogue and read back a permission whose action is
   `STATUS_UPDATE`, confirming the column accepts it.
6. **The raw statement.** Confirm the Prisma pg driver binds `$1` and casts it to `uuid` as written;
   no A6 test has executed it against a server.
7. **The ten lifecycle mappings.** `provisionRbac` was run against a real PostgreSQL database on
   2026-12-21 (`authorizationRbac` 3a): `auth_role_permission` holds the catalogue's mappings —
   `SYSTEM_ADMIN` 44, `HR_ADMIN` 37, `HR_MANAGER` 17, `OPERATIONS_MANAGER` 12, `DEPARTMENT_MANAGER` 13,
   123 in total, including the five lifecycle permissions for `SYSTEM_ADMIN` and `HR_ADMIN` and none for
   the other three roles. A second run reports nothing created (3a-ii).

A6 was originally reviewed against the in-memory fake only. Since M-10 was fixed the catalogue has
also been provisioned against PostgreSQL, so the catalogue, the mappings and the conflict policy each
have evidence from both layers.

---

## 12. What is not implemented

| Item | State |
| --- | --- |
| `EmployeeTransfer` | Not written. `source_transfer_id` stays null for every A6 row; the approval lifecycle is undesigned. |
| Probation records | `hr_probation_record` unused. No extension, no separation recommendation, no outcome. |
| Demotion | Refused, not implemented. A lower-grade position is a `422`. |
| Corrections to a past period | Not implemented. History is append-only and same-day corrections are impossible. |
| Scheduling and backdating | Not implemented, by decision. |
| Offboarding | No payroll settlement, no clearance, no asset return, no exit interview. |
| Reading history over HTTP | No route. History is visible in the database and in the response's before/after. |
| Notifications | None. A terminated employee's manager and credentials are not told. |

---

## 13. Tests

| File | Covers |
| --- | --- |
| `test/employmentLifecycle.test.js` | confirmation (eligibility, target validation, already-confirmed), transfer (derivation, destination scope, unapproved/inactive/deleted references, declared department, explicit null department, no-op), promotion (designation from the position, same designation, lower grade, destination scope), status matrix, termination (absorbing, already terminated, terminal target, status resolution with none/several), terminal absorption across all five operations including a drifted `termination_date`, effective dates (backdated, future, business date across midnight, ISO format), same-day refusal, record/period drift, missing open period, close-before-insert ordering, lock issuance, simulated concurrent change, audit failure rollback, full-lifecycle ordering, permission per operation |
| `test/employmentRoutes.test.js` | 401 anonymous, 403 without the operation permission, 403 for an authenticated employee with a self-service grant on all five routes, 403 for an administrator acting outside its A3 scope (and 200 inside it), one permission per operation, response shape, unknown field rejection, missing/invalid fields, explicit null department over HTTP, out-of-scope employee, 404 unknown employee, no GET/PUT/DELETE |
| `test/employmentPolicy.test.js` | the matrix itself, terminal absorption, termination sources, business-date resolution in the business timezone, the five catalogue entries, the holder set (`SYSTEM_ADMIN` and `HR_ADMIN` only; the other three roles hold none), the grant being explicit rather than a group spread, the 28 / 75 totals, unchanged employee mappings, provisioning of the ten lifecycle mappings, idempotent re-run, route-to-permission wiring |
| `test/rbacCatalogueExtension.test.js` | upgrading an A4 installation: five permissions and ten mappings created, no other role extended, one `ASSIGN` audit event per mapping, idempotent second run |
| `test/rbacProvisioning.test.js` | catalogue validity, the 28 / 75 totals and the per-role counts, mappings matching the catalogue exactly, idempotency, Q-11 priority conflicts |
| `test/support/employmentFixtures.js` | the harness, graded positions and designations, terminal/suspended/confirmed statuses, the mutable business clock |

The fake database now compares `Date` values by instant, so a `@db.Date` lookup behaves like Prisma
rather than comparing object identity, and it enforces
`ex_hr_employment_history_no_overlap` on insert and update, so a service that writes its periods in
the wrong order fails here instead of in production.
