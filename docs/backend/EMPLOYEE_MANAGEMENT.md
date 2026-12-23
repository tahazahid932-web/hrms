# Employee management (Milestone A5)

The employee directory and the employee profile, on top of the Core, HR, Auth, RBAC, Audit and
reference-data foundations.

A5 implements four endpoints and no more. Everything an employee record implies — transfers,
status changes, contracts, documents, payroll, self-service — is a later milestone, and several of
those decisions are visible in the shape of what is here.

## 1. Endpoints

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/employees` | `employee.read` | Directory: scoped, filtered, paginated |
| `GET` | `/api/v1/employees/:id` | `employee.read` | One profile |
| `POST` | `/api/v1/employees` | `employee.create` | Create an employment record |
| `PATCH` | `/api/v1/employees/:id` | `employee.update` | Change the profile |

There is no `DELETE`. A5 implements neither hard deletion (BR-59 does not allow it for an
employment record that payroll and audit depend on) nor a new soft-delete workflow, because a
deletion workflow needs a reason code, an approval and a cascade decision that the approved design
places in a later milestone.

Every route requires an authenticated session. `PATCH` is a partial update, following the existing
reference-data convention.

## 2. The record

`hr_employee` is the employment record, not an authentication account (D-03). An employee may exist
with no `user_id`, and A5 never creates an account: `user_id` is not writable, so linking an account
stays an administrative act of a later milestone.

### Structural fields are derived, never supplied

`branch_id` and `department_id` are **not** writable, at create or after it. The caller names a
`position_id`, and the service reads the position, then its department, then the branch, checking at
each step that the record exists and is usable. BR-03 makes the employee's structure a property of
its position; accepting `branch_id` from a client would let one request contradict that rule, and
the row would then disagree with the department it points at. A client that sends `branchId`,
`departmentId`, `userId`, `isActive`, `deletedAt` or `id` receives a `400` naming the field as not
writable, rather than having it silently dropped.

### Create-only fields

These are writable at creation and immutable afterwards:

| Field | Why it is not in the profile update |
| --- | --- |
| `employeeNumber` | BR-06: permanent and never reused, so it is corrected deliberately, not edited |
| `positionId`, `employmentTypeId`, `employmentStatusId`, `managerEmployeeId`, `confirmationDate` | each is an effective-dated change: BR-04 records it in `hr_employment_history`, and BR-07 applies a transfer as its own workflow. A profile edit that quietly moved someone's status or manager would leave the timeline wrong |

`PATCH` therefore covers the profile: names, date of birth, gender, marital status, nationality,
work and personal contact, photo and `employeeCategory`.

This is a deliberate restriction, and it is the one A5 decision most worth reviewing: it means an
employee cannot be confirmed, transferred, promoted or terminated through A5. Those transitions stay
where the approved design put them, in the workflows that write `hr_employment_history`.

### Uniqueness

| Rule | Behaviour |
| --- | --- |
| BR-06 `employee_number` permanently unique | checked against every row, deleted or not, and reported as `409` |
| BR-06 `work_email` unique among live rows | checked with the same predicate as the partial index (`deleted_at IS NULL`), so the address of a soft-deleted employee can be reused |
| BR-01 `user_id` unique among live rows | not writable, so the database's partial unique index is the only enforcement needed |

The service checks first so the caller gets a field-level `409` instead of a raw constraint
violation; the index remains the authority.

## 3. Response shape

Both shapes group their fields. The profile:

```json
{
  "id": "...",
  "employeeNumber": "EMP-1000",
  "personal": { "firstName": "...", "middleName": null, "lastName": "...", "preferredName": null,
                "dateOfBirth": "...", "gender": "...", "maritalStatus": null, "nationality": null },
  "contact": { "workEmail": "...", "workPhone": null, "personalEmail": null, "personalPhone": null },
  "organisationalAssignment": {
    "branch": { "id": "...", "code": "A", "name": "Branch A" },
    "department": { "id": "...", "code": "A1", "name": "A1" },
    "position": { "id": "...", "code": "POS-A1", "title": "Engineer" },
    "manager": null
  },
  "employment": {
    "employmentType": { "id": "...", "code": "PERMANENT", "name": "Permanent" },
    "employmentStatus": { "id": "...", "code": "ACTIVE", "name": "Active", "statusCategory": "ACTIVE" },
    "employeeCategory": "OFFICE",
    "hireDate": "...", "confirmationDate": null, "terminationDate": null, "terminationReason": null,
    "isActive": true, "userId": null, "photoAttachmentId": null
  },
  "deletedAt": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

Labels (`branch.code`, `position.title`, `employmentStatus.code`) are resolved for the rows on the
page with one query per reference table, so the client does not have to join six endpoints itself.

A directory entry carries `id`, `employeeNumber`, `name`, `contact.workEmail`, `contact.workPhone`,
`organisationalAssignment` and a reduced `employment` block. It deliberately omits the personal
block: a listing is not a reason to read someone's date of birth, marital status, nationality or
personal phone. Those are returned by the profile endpoint, which is reached for one record at a
time.

`personal.dateOfBirth` and the rest of the personal block are the reason `employee.read` is a
sensitive permission in the catalogue.

## 4. Authorization

Employee reads and writes use the A3 resolver. Nothing about scope is re-implemented here; the
question is only how an employee is *described* as a scope, and that description is one function:
`src/authorization/employeeScope.js`.

| Scope of the grant | Reaches an employee when |
| --- | --- |
| `GLOBAL` | always |
| `BRANCH` | the employee's `branch_id` is that branch, or the employee's department resolves to it |
| `DEPARTMENT` | the employee's `department_id` is that department or one of its descendants |
| `SELF` | the employee's `user_id` is the caller's own account |
| `LOCATION` | never — `hr_employee` has no location column |

The `LOCATION` case is a deliberate fail-closed outcome rather than an oversight. A location is not
a department, the schema does not relate the two for an employee, and inventing a rule that "a
location grant covers the departments in its branch" would grant access the design never approved.
A location-scoped principal therefore sees an empty directory, not an error.

`SELF` is only ever offered as a candidate when the record's `user_id` is the caller's, so a `SELF`
grant cannot reach a colleague. Every other containment decision is delegated to
`scopeContains`.

Because the row is what decides the scope, the route guard cannot know it before the read. The
routes therefore use `PERMISSION_ONLY`: the guard proves the caller holds `employee.read`,
`employee.create` or `employee.update`, and the service resolves the scope from the record it
loaded and refuses anything outside it. The decision still comes from A3 — same resolver, same
grants — it simply happens one layer later, where the row is available.

The consequence is unchanged behaviour for the rules that already existed: the priority conflict
(Q-11) still fails closed, a higher-priority role still beats a lower-priority one before scope is
considered (F-1), and an incomparable scope (F-2) still denies. The tests assert all three for
employees specifically, because a new resource is exactly where those rules could quietly rot.

### The directory

Filtering in the query and checking the result are both done:

1. The resolved scope becomes a Prisma filter (`OR` over branch ids, expanded department ids,
   and `user_id` for a `SELF` grant), so `total` counts only visible rows and pagination is honest.
2. Every row the query returns is re-checked with the same resolved scope before it leaves the
   service. A row outside it is dropped rather than trusted.

A grant that reaches nothing produces `{ OR: [] }`, which matches no row in Prisma and in the test
fake, so "no usable scope" can never degrade into "all rows".

### A manager is a person, not lookup data

`managerEmployeeId` needs effective `employee.read` access to the manager, not merely `employee.read`
of the record being written or read. A caller who may manage department A1 and names a manager in
branch B is refused (`403`), and the refusal is not a `404`: the difference would confirm that the
identifier belongs to a real person.

The same rule is applied when a manager is *shown*. A manager outside the caller's `employee.read`
scope is reported as `null`, so the field is indistinguishable from "this employee has no manager",
and the identifier is withheld too. That applies to the creation response, the profile and the
directory entry, because all three build `organisationalAssignment` through one function. A caller
who may read both records sees the manager as before; the rule removes a disclosure, not a feature.

The directory decides this in memory from the scope it already resolved (one resolution per page,
no query per manager); the single-record paths decide each manager with `canAccessEmployee`, the
same call that decides the profile itself.

### Reference errors do not disclose the reference

`POST /employees` resolves the position, then its department, then its branch, and only then decides
the caller's scope. The order matters: resolving first and authorising afterwards would let a
department-scoped caller distinguish "no such position", "position soft-deleted", "position
inactive" and "position in another branch", which together map out records the caller may not read.

So a reference the caller cannot reach answers exactly like one that does not exist — `403`, with no
detail. Once the caller's scope *does* contain the target, its state is reported specifically,
because the caller is authorised to know it: an inactive position in the caller's own department is
a `409`, a soft-deleted department of the position is a `404`. A `GLOBAL` grant receives the
specific outcome either way; it can read every target, so the detail reveals nothing new.

Uniqueness checks (`employee_number`, `work_email`) run after the scope decision for the same reason.
They were already after it; the position reference now is too.

The employment type and the employment status keep their specific `404`/`409` responses once the
target is authorised: they are organisation-wide dictionaries with no organisational column, so no
grant makes one of them inaccessible.

## 5. Validation

`src/validation/employee.validation.js` declares the writable surface; `validatePayload` rejects any
field that is not in it. Beyond types and lengths:

| Rule | Response |
| --- | --- |
| `dateOfBirth`, `hireDate`, `confirmationDate` are real calendar dates in `YYYY-MM-DD` | `400`, and `2026-02-30` is rejected rather than rolled forward |
| `confirmationDate` not before `hireDate` | `400` on `confirmationDate` |
| `gender`, `maritalStatus`, `employeeCategory` are enum values from the generated client | `400` |
| `workEmail` and `personalEmail` are addresses, stored lowercase | `400` |
| every reference exists and is active | `404` unknown, `409` inactive |

Dates arrive as a string and are handed to Prisma as a `Date` at UTC midnight, which is how the
`@db.Date` columns are written elsewhere in the schema. Email addresses are normalised to lowercase
on write, matching how `auth_user.email` is handled, so that two records differing only by case
cannot compete for the `work_email` index.

## 6. Audit

Both writes go through the A8 writer inside the same transaction, so a failed audit write rolls the
employee change back — the tests assert the rollback.

| Action | Entity | Payload |
| --- | --- | --- |
| `CREATE` | `hr_employee` | the created snapshot, module `HR`, actor `USER` |
| `UPDATE` | `hr_employee` | before and after snapshots, plus the list of changed field names |

The actor is `req.auth.user.id`. No request body or query field can name the user whose action is
recorded.

The snapshot carries the structural and identity fields but masks personal data — date of birth,
gender, marital status, nationality and all four contact values become `***`. The audit trail needs
to say *who* a record is and *what* changed; it does not need to become a second, permanent copy of
the personal data. `changedFields` is always field names, never values.

An update whose values all match the current row writes nothing and audits nothing, so a repeated
`PATCH` does not fill the log with empty events.

## 7. Employment history

Creating an employee also inserts the first `hr_employment_history` row, `changeType: HIRE`,
`effectiveFrom: hireDate`, with the structural fields derived from the position. The timeline would
otherwise start empty, and BR-04 makes the history the record of what the employment was at a given
date.

A5 writes no further history rows. Changing an employment status, a manager, a position or an
employment type is a transition that closes the open period and opens a new one; those transitions
belong to the transfer, status-change and confirmation workflows (BR-04, BR-07). This is also why
those fields are create-only in A5, as described in section 2: the service does not change a
structural field without recording it, and it does not record what a workflow owns.

## 8. What is deliberately absent

| Not implemented | Why |
| --- | --- |
| Employee self-service endpoints | needs A1 account linking, which is a separate decision |
| Transfers, promotions, status changes, confirmation | BR-04/BR-07 workflows; see section 7 |
| Contract, document, address, emergency-contact and payroll-profile management | their own tables and their own milestones |
| Bulk import and export | needs the export permission family and a review of what leaves the system |
| Search by national identifier or bank detail | those fields are encrypted and out of scope |
| A `DELETE` route | see section 1 |
| Ranked or fuzzy name search | the directory searches with `contains` and `mode: 'insensitive'`, the same helper the reference-data lists use; ranked matching needs an index and a collation review |

## 9. Tests

| File | Covers |
| --- | --- |
| `test/employeeService.test.js` | create, derivation, uniqueness, references, validation, profile shape, pagination, filtering, sorting, update, audit, rollback |
| `test/employeeAuthorization.test.js` | global/branch/department/descendant/self/location scope, Q-11, F-1, F-2, expiry, inactive role, directory filtering |
| `test/employeeCreationSecurity.test.js` | the creation scope matrix (global, branch, department, descendant, child, self, location, Q-11, F-1, F-2), denied creations leave no employee/history/audit row, manager visibility on create and on read, and the reference-disclosure rule at service and HTTP level |
| `test/employeeAttachmentSecurity.test.js` | no attachment route exists, storage metadata never leaves the API, deleted/unknown/confidential attachments are refused on create and on update |
| `test/employeeStructureIntegrity.test.js` | branch derivation, current-branch derivation after a reparent, the department lock, authorise-before-lock, conflict on a change between resolution and insert with nothing committed |
| `test/employeeRoutes.test.js` | anonymous, unpermitted, permitted, out-of-scope, mass assignment, `404`, no delete route, forced password change |
| `test/rbacCatalogueExtension.test.js` | A4 installation upgraded to the A5 catalogue, extension run once, administrator removals still stop the run |

The fake database now applies a `select` to every returned row, so a service that forgets a column
in its projection fails in tests instead of silently returning `undefined` in production.

## 10. Attachment references (F-A5-03)

### No retrieval mechanism exists

The repository has `core_attachment` and `hr_employee.photo_attachment_id`, and nothing else: no
upload route, no download route, no controller, no service, no storage provider configuration, no
`express.static`, no signed-URL helper. `core_attachment` rows are created outside this codebase and
are only ever *referenced* here (`organisation.logo_attachment_id` and the employee photo). A search
of `src/` for any file-serving primitive returns nothing, so there is no attachment access to
authorise — inventing a storage provider to have something to secure would expand the platform
scope, which A5 does not do.

### What is implemented

| Protection | Where |
| --- | --- |
| The photo reference must exist and must not be soft-deleted | `assertPhotoUsable`, used by create **and** update |
| A confidential attachment cannot be linked as an employee photo | `assertPhotoUsable` |
| The response carries the opaque attachment id only — never the provider, storage key, original filename, MIME type, size, checksum or uploader | `toProfile` / `toDirectoryEntry` (`employment.photoAttachmentId`) |
| The directory does not repeat the attachment id at all | `toDirectoryEntry` |
| No endpoint serves attachment bytes or a storage location | no such route exists; asserted by test |

The update path previously wrote `photo_attachment_id` without validating it, so a `PATCH` could
store a reference to a soft-deleted or invented attachment and surface a foreign-key violation as a
server error. Both paths now share one rule.

One deliberate trade-off: a confidential attachment is refused with a `409` that says so, rather
than an indistinguishable `404`. The caller already held the identifier to get that far and holds a
create or update grant, and the alternative would leave an administrator guessing. This is the same
reasoning as an inactive position in the caller's own department (§4) — a refusal for a reference the
caller is entitled to use is allowed to be specific.

### The contract a future retrieval route must satisfy

Recorded here so that the route cannot be written from scratch later and get it wrong. Any
`GET /employees/:id/photo` (or equivalent) must, in this order:

1. require authentication and the `employee.read` permission;
2. load the employee and apply `canAccessEmployee` with the caller's effective scope — the same
   resolver and the same containment as the profile, not a re-implementation;
3. confirm that the requested attachment id is the one stored on that employee, so the id alone is
   never sufficient;
4. refuse a soft-deleted or confidential attachment;
5. answer an inaccessible attachment exactly like a missing one, so the response cannot be used to
   enumerate attachments;
6. return the bytes through the storage layer without ever emitting the provider, key, bucket or
   filesystem path;
7. take the same audit approach as the profile read, including the sensitive-read rules that apply
   when the owning record is sensitive.

Until that route exists, no document may claim attachment retrieval is authorised. The tests assert
the absence: candidate paths return `404`, and no employee response body contains storage material.

## 11. Structural integrity under concurrent reparenting

A department's branch can change while an employee is being created. `POST /employees` derives
`position → department → branch`, and if the department moves between the derivation and the
insert, the employee would be stored with a branch its department no longer has.

The correction uses the existing transaction and adds two things to it, in this order:

1. **Authorise, then lock.** The scope decision is made from a plain read, so a caller who may not
   use a department never touches its row. Only after the decision does the service issue
   `SELECT … FROM org_department WHERE id = $1::uuid FOR SHARE`, which holds that row until the
   transaction ends.
2. **Compare, never substitute.** The locked row must still show the branch the decision was based
   on. If it does not, the request fails with `409` rather than quietly creating the employee in the
   new branch. The same comparison runs again as the last read before commit
   (`assertStructureUnchanged`), which also covers a client that does not take the lock.

Why `FOR SHARE` and not something heavier: the invariant is "no reparent commits between my read and
my commit". A shared lock on the department row makes a concurrent `UPDATE` of that row wait until
this transaction finishes; the update then applies to a world in which the employee already exists.
If the reparent committed first, the lock waits for it and returns the new branch, which is the
branch the employee is then derived from. Employee, employment history and audit write in the same
transaction as before, so a failed check rolls back all three.

Isolation level is unchanged (PostgreSQL default, `READ COMMITTED`), and the schema is unchanged: no
migration was needed for this correction. A composite foreign key
`(department_id, branch_id) → department (id, branch_id)` would enforce the pair at all times, but it
would also block every legitimate reparent of a department that still has employees, which is a
product decision for the department workflow, not a fix for creation. That option stays recorded in
the risk register.

### What is established without PostgreSQL, and what is not

Established by code inspection and the test suite: the derivation, the authorise-before-lock order,
that the lock statement is issued against the derived department, that a change between resolution
and insertion is detected and leaves no employee, history or audit row, and that a reparent that
settled before the request is picked up as the current branch.

Not established here, and requiring a real database:

```sql
-- Session 1                                  -- Session 2
BEGIN;                                        BEGIN;
INSERT INTO hr_employee (...) VALUES (...)     UPDATE org_department SET branch_id = '<other>'
  -- takes FOR SHARE on the department            WHERE id = '<department>';
COMMIT;                                       -- blocks until session 1 commits, then applies
```

A two-session test must confirm that session 2 waits, and that after both commit the employee's
`branch_id` equals the department's branch at the time of the employee's commit. The in-memory fake
records the lock call but cannot model blocking, and no test in this repository claims otherwise.

## 12. Known limitations

| Item | State | Required action when it is picked up |
| --- | --- | --- |
| Profile addressing (`GET`/`PATCH /employees/:id`) | A missing or soft-deleted id is `404`; an existing but out-of-scope id is `403`, so the pair distinguishes existence for a caller holding `employee.read`/`employee.update`. This is the A3 reference-data convention and is kept for consistency. | If existence must be hidden, collapse both to `403` across every A5 resource at once, not just here. |
| Denied requests are not audited | A refusal by the route guard or by the service writes no audit row, matching A2 and A3. | Add a denial event family in a security-hardening milestone; BR-56 covers mutations, not refusals. |
| Attachment storage, upload and retrieval | Outside A5. The reference is held fail-closed and the retrieval contract is written down in §10. | Build it against that contract, with its own tests, in the milestone that needs employee documents. |
