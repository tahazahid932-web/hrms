# RBAC provisioning (Milestone A4)

Bootstrap data for the authorization layer: the permission catalogue, the system roles and their
mappings, and the first system administrator. Provisioning is a command an operator runs against a
database. The API server never provisions anything at startup, and there is no HTTP route that can
create an administrator.

Status: implemented in code and covered by tests against an in-memory fake of the Prisma query
surface. The A6 lifecycle assignment — five permissions and ten mappings, to `SYSTEM_ADMIN` and
`HR_ADMIN` only — is complete in the catalogue and closed on 2026-12-21, but it has not been written
to any database: provisioning must run after the A6 enum migration. **Nothing in this document has
been executed against PostgreSQL.**

```
src/provisioning/permissionCatalogue.js     permission catalogue (code, module, description)
src/provisioning/roleCatalogue.js           system role catalogue and priorities
src/provisioning/catalogue.validation.js    catalogue checks, enums read from the Prisma client
src/provisioning/rbacProvisioning.service.js plan + apply, idempotent
src/provisioning/adminBootstrap.service.js  first administrator, no HTTP surface
scripts/provision-rbac.js                   npm run provision:rbac [-- --dry-run]
scripts/provision-admin.js                  npm run provision:admin
```

Employee accounts are provisioned by a fourth command, `npm run provision:employee`, documented
separately in `EMPLOYEE_ACCOUNTS.md`. It creates an `auth_user` for an existing employee and links
it through `hr_employee.user_id`; it grants no role, so it changes nothing in this document.

## 1. Permission catalogue

A permission is a single capability: `resource.action`. The `module` column groups the resource into
a product module, but the code itself stays `resource.action`, because that is the convention the
architecture already uses and the exact string the A3 route guards require.

Only resources that exist in code are provisioned. Seven resources exist: six are
organisation-structure reference data and one is the employee record, and all seven belong to the
`HR` module; `OPERATIONS`, `FACILITIES` and the other modules stay empty until their resources exist.
The employee profile permissions were added by Milestone A5, the five employment lifecycle
permissions by Milestone A6.

| Code | Module | Action | Description |
| --- | --- | --- | --- |
| `organisation.read` | HR | READ | View the organisation record |
| `organisation.create` | HR | CREATE | Create the organisation record during initial setup |
| `organisation.update` | HR | UPDATE | Change the organisation record and its legal details |
| `branch.read` | HR | READ | View branches |
| `branch.create` | HR | CREATE | Create a branch |
| `branch.update` | HR | UPDATE | Change a branch, including activating or deactivating it |
| `location.read` | HR | READ | View locations and the location hierarchy |
| `location.create` | HR | CREATE | Create a location inside a branch |
| `location.update` | HR | UPDATE | Change a location |
| `location.delete` | HR | DELETE | Soft-delete a location |
| `department.read` | HR | READ | View departments and the department hierarchy |
| `department.create` | HR | CREATE | Create a department inside a branch |
| `department.update` | HR | UPDATE | Change a department |
| `department.delete` | HR | DELETE | Soft-delete a department |
| `designation.read` | HR | READ | View designations |
| `designation.create` | HR | CREATE | Create a designation |
| `designation.update` | HR | UPDATE | Change a designation |
| `position.read` | HR | READ | View positions and their reporting lines |
| `position.create` | HR | CREATE | Create a position inside a department |
| `position.update` | HR | UPDATE | Change a position |
| `employee.read` | HR | READ | View the employee directory and employee profiles |
| `employee.create` | HR | CREATE | Create an employee record |
| `employee.update` | HR | UPDATE | Change an employee profile |
| `employee.confirm` | HR | CONFIRM | Confirm an employee out of probation |
| `employee.transfer` | HR | TRANSFER | Move an employee to a position in another department or branch |
| `employee.promote` | HR | PROMOTE | Move an employee to a position with a different designation |
| `employee.status_update` | HR | STATUS_UPDATE | Change an employment status that is not terminal |
| `employee.terminate` | HR | TERMINATE | End an employment and set its terminal status |

Twenty-eight permissions, one per enforced route action. There is no wildcard, no `*.all` code, and
no duplicate. `is_sensitive` is `false` for the six reference-data resources: none of those reads or
writes exposes personal data. The eight employee permissions are marked sensitive, because an
employee profile carries date of birth, contact details and employment terms, and the five lifecycle
operations change the employment itself. The flag is metadata today — A3 resolves a grant the same
way whether or not the permission is sensitive — and exists so a later policy layer can treat these
capabilities differently without a schema change.

The five lifecycle permissions are implemented, enforced by the A6 routes, and assigned to exactly
two roles: **`SYSTEM_ADMIN` and `HR_ADMIN` hold all five; no other role holds any of them.** That is
the approved access-control policy for A6, and it is the only place these permissions are granted.

They still live in their own `PERMISSION.EMPLOYEE_LIFECYCLE` group rather than on
`PERMISSION.EMPLOYEE`, and the two roles list them **by name** instead of spreading the group. Role
definitions spread `Object.values(PERMISSION.EMPLOYEE)`, so a verb added there would be granted by
the spread and would never appear in the role's own entry — the assignment would be an emergent
effect rather than a decision. Naming the five codes in the two role entries keeps the approved
policy visible where it is written, and means a sixth lifecycle operation cannot reach a role
without an explicit edit. `employmentPolicy.test.js` pins the holder set to these two codes.

No employee can obtain these capabilities. An employee account is an ordinary user with a
self-service grant, not a system role; the five codes are absent from every other role in the
catalogue, no group expansion produces them, and provisioning writes only the mappings listed in
`roleCatalogue.js`.

`employee.delete` does not exist: A5 implements neither hard deletion nor a new deletion workflow.

Actions follow `PermissionAction`: `CREATE`, `READ`, `UPDATE`, `DELETE`, `APPROVE`, `EXPORT`,
`ASSIGN`, `EXECUTE`, `CONFIRM`, `TRANSFER`, `PROMOTE`, `STATUS_UPDATE`, `TERMINATE`. Nine of the
thirteen are used: the four profile actions and the five lifecycle verbs added by A6. `APPROVE`,
`EXPORT`, `ASSIGN` and `EXECUTE` stay unused, because no resource here has an approval, an export, an
assignment or an execution step. `organisation`, `branch`, `designation`, `position` and `employee`
have no `DELETE` permission because no delete route exists for them.

The five new enum labels are added by
`prisma/migrations/20261222180000_employment_lifecycle_permissions`, which is prepared and **not
applied**. Provisioning cannot insert a permission row whose action the database enum does not
accept, so that migration must be applied before `npm run provision:rbac` runs against a database
that predates A6.

### Planned permissions (documented, never provisioned)

`PLANNED_PERMISSIONS` in `permissionCatalogue.js` records the shape of the next modules so the
naming stays consistent. Provisioning never reads that list, and a test asserts that none of those
codes reaches the database:

| Code | Module | Planned for |
| --- | --- | --- |
| `attendance.record.read`, `attendance.record.approve` | ATTENDANCE | Attendance |
| `leave.request.create`, `leave.request.approve` | LEAVE | Leave |
| `payroll.run.approve` | PAYROLL | Payroll |
| `role_assignment.assign` | AUTH | Administrative RBAC surface |

A planned code moves into the implemented catalogue in the milestone that implements the resource,
never before. `employee.read`, `employee.create` and `employee.update` made that move in Milestone A5.

## 2. System role catalogue

Five system roles. Every one is `is_system = true`: the catalogue owns its definition and its
permission mapping, and ordinary role management cannot change them (section 4).

| Code | Name | Priority | Purpose |
| --- | --- | --- | --- |
| `SYSTEM_ADMIN` | System Administrator | 900 | Platform administration. Holds every implemented permission, including the five employment lifecycle operations. Granted to the first administrator by the bootstrap command and to nobody else by default. |
| `HR_ADMIN` | HR Administrator | 700 | Owns the HR side of the organisation: creates and maintains departments, designations, positions and employee records, and performs employment lifecycle operations (confirm, transfer, promote, change status, terminate). Reads the structure above them but cannot change it. |
| `HR_MANAGER` | HR Manager | 600 | HR manager for part of the organisation: reads the whole structure and maintains departments and positions in the part assigned to them. Expected at `DEPARTMENT` scope. |
| `OPERATIONS_MANAGER` | Operations Manager | 500 | Owns physical locations: creates, changes and retires them. Reads the rest of the structure. Expected at `BRANCH` scope. |
| `DEPARTMENT_MANAGER` | Department Manager | 400 | Reads the structure for the department they run. No write permission: employee records belong to HR, location changes to operations. |

Priorities are distinct on purpose. Q-11 requires two roles able to grant the same permission to
carry different priorities; giving every system role its own number satisfies that by construction
and makes the ranking explicit. `catalogue.validation.js` re-checks it, so a catalogue edit cannot
ship an equal-priority conflict.

Priority is not seniority. It decides which role wins when two roles grant the same permission
(F-1) and it is the ceiling an administrator may delegate at (A3).

### Roles deliberately not created

| Candidate | Why not yet |
| --- | --- |
| Employee | No self-service endpoint exists, so the role would grant nothing. It arrives with the employee self-service milestone. |
| Payroll Manager, Finance Manager | Their permissions belong to the payroll module, which does not exist. |
| Operations Staff | Without the facilities, ticket and cafeteria modules it would duplicate `DEPARTMENT_MANAGER`'s reads. |
| HR Recruiter, Trainer, Auditor | Their modules do not exist. |

Creating an empty role would reserve a code at the cost of implying a capability that is not there.
The catalogue gains each role in the milestone that gives it permissions.

## 3. Role-permission matrix

`yes` means the system role grants the permission. Scope is not part of the mapping: a role grants a
capability, and the assignment decides where it applies.

| Permission | SYSTEM_ADMIN | HR_ADMIN | HR_MANAGER | OPERATIONS_MANAGER | DEPARTMENT_MANAGER |
| --- | --- | --- | --- | --- | --- |
| `organisation.read` | yes | yes | yes | yes | yes |
| `organisation.create` | yes | — | — | — | — |
| `organisation.update` | yes | — | — | — | — |
| `branch.read` | yes | yes | yes | yes | yes |
| `branch.create` | yes | — | — | — | — |
| `branch.update` | yes | — | — | — | — |
| `location.read` | yes | yes | yes | yes | yes |
| `location.create` | yes | — | — | yes | — |
| `location.update` | yes | — | — | yes | — |
| `location.delete` | yes | — | — | yes | — |
| `department.read` | yes | yes | yes | yes | yes |
| `department.create` | yes | yes | — | — | — |
| `department.update` | yes | yes | yes | — | — |
| `department.delete` | yes | yes | — | — | — |
| `designation.read` | yes | yes | yes | yes | yes |
| `designation.create` | yes | yes | — | — | — |
| `designation.update` | yes | yes | — | — | — |
| `position.read` | yes | yes | yes | yes | yes |
| `position.create` | yes | yes | — | — | — |
| `position.update` | yes | yes | yes | — | — |
| `employee.read` | yes | yes | yes | — | yes |
| `employee.create` | yes | yes | — | — | — |
| `employee.update` | yes | yes | yes | — | — |
| `employee.confirm` | yes | yes | — | — | — |
| `employee.transfer` | yes | yes | — | — | — |
| `employee.promote` | yes | yes | — | — | — |
| `employee.status_update` | yes | yes | — | — | — |
| `employee.terminate` | yes | yes | — | — | — |

Totals after A6: 28 permissions and 75 role-permission mappings — 65 preserved from A5 plus ten
added by A6 (five each for `SYSTEM_ADMIN` and `HR_ADMIN`).

Attendance (A7.6) adds nine more permissions and twenty-six mappings, and the leave module (LM) adds
seven permissions and twenty-two mappings, so the catalogue now stands at **44 permissions and 123
mappings**. Per role: `SYSTEM_ADMIN` 44, `HR_ADMIN` 37, `HR_MANAGER` 17, `OPERATIONS_MANAGER` 12,
`DEPARTMENT_MANAGER` 13. The seven leave codes are `leave.read`, `leave.approve`, `leave.update`,
`leave_balance.read`, `leave_balance.update`, `leave_accrual.execute` and `leave_type.update`. The nine codes are `attendance.read`,
`attendance.update`, `attendance.approve`, `shift.read`, `shift.create`, `shift.update`,
`work_schedule.create`, `work_schedule.update` and `schedule.assign`; the two administrators hold
all nine, `HR_MANAGER` and `DEPARTMENT_MANAGER` hold read + approve + `shift.read`, and
`OPERATIONS_MANAGER` holds read + `shift.read`. There is no `attendance.create` (BD-19) and no
holiday-specific code (the calendar reuses the shift codes). Tests pin those numbers to the
catalogue (`employmentPolicy.test.js`, `rbacProvisioning.test.js`), so this table cannot drift
silently.

The employee rows follow the same reading as the rest of the matrix. HR administration owns the
employee record: `HR_ADMIN` creates it, `HR_MANAGER` maintains the profiles inside the part of the
organisation they are assigned to, and `DEPARTMENT_MANAGER` reads the directory for their department
but cannot write. `OPERATIONS_MANAGER` has no employee capability, because managing a location is not
managing the people who work there.

## 4. System role protection

| Rule | Where | Behaviour |
| --- | --- | --- |
| A system role's permission mapping cannot be granted | `rbac.service.js` `grantPermissionToRole` | `409 Conflict`, `ESCALATE` audit event, nothing written |
| A system role's permission mapping cannot be revoked | `rbac.service.js` `revokePermissionFromRole` | `409 Conflict`, `ESCALATE` audit event, nothing written |
| A system role cannot be deleted | no operation exists | `rbac.service.js` exposes only `assignRole`, `updateAssignment`, `revokeAssignment`, `grantPermissionToRole`, `revokePermissionFromRole`; a test asserts that surface |
| A system role definition cannot be edited | no operation exists | same: there is no `createRole`, `updateRole` or `deleteRole` |
| A system role cannot be deactivated | no operation exists | same |
| A user cannot grant themselves a privileged assignment | `rbac.service.js` | A3 rule: self-modification refused and audited |
| A user cannot delegate a role that outranks them | `rbac.service.js` | A3 rule: the actor must hold every permission of the role, at a containing scope, and not be outranked |

Protection applies to ordinary role management. Provisioning writes the catalogue and is the only
path that defines a system role, which is why it must be run deliberately by an operator with
database access rather than through the API.

**Documented gap.** The schema has `auth_role.is_system`, but nothing prevents a direct SQL `DELETE`
or `UPDATE` on `auth_role`. A database-level trigger or a revoked grant would be needed for that,
which is a schema and deployment decision, not an A4 change. The application layer is protected; the
database layer is not. See section 8.

## 5. Provisioning

```
npm run provision:rbac              # apply the catalogue
npm run provision:rbac -- --dry-run # report what would change, write nothing
```

Both need `DATABASE_URL`. Without it the command prints one line and exits 1 without touching a
connection.

### Two phases

1. **Plan.** Read every permission, role and role-permission row and compare it with the catalogue.
   Nothing is written.
2. **Apply.** Only if the plan is free of conflicts, create the missing rows in a single
   transaction, writing one audit event per created row through the A8 writer with a `SYSTEM`
   actor.

The plan never updates and never deletes.

### What is created

| Input | Created when | Never touched |
| --- | --- | --- |
| Permission | the code does not exist | an existing row, including its description |
| System role | the code does not exist | an existing row |
| Role-permission mapping | the role is new in this run | mappings of an existing role |

### Idempotency guarantees

- Running the command twice creates nothing the second time and writes no audit event. A test
  asserts both the row counts and the audit count.
- An existing permission or role that matches the catalogue is left exactly as it is, so an
  administrator's edited description survives. The run reports it as a warning.
- A mapping is created only for a role created in the same run. An existing system role must already
  match the catalogue exactly.

### Conflict policy

The run stops before the first write when any of these is found, and exits 2:

| Conflict | Meaning |
| --- | --- |
| `PERMISSION_DRIFT` | a permission code exists with a different module, resource, action or sensitivity |
| `ROLE_NOT_SYSTEM` | a role with a system role code exists but `is_system` is false |
| `ROLE_PRIORITY_DRIFT` | a system role's priority differs from the catalogue |
| `ROLE_INACTIVE` | a system role is deactivated |
| `MAPPING_MISSING` | an existing system role lacks a mapping the catalogue requires |
| `MAPPING_UNEXPECTED` | an existing system role grants a permission the catalogue does not |
| `MAPPING_PERMISSION_MISSING` | a system role grants a code that does not exist |

Drift is a conflict rather than a silent repair because both directions are administrative
decisions: re-adding a mapping an administrator removed, or removing one they added, would overwrite
their change. A4 detects drift; it does not reconcile it. Applying a catalogue change to an existing
installation is a reviewed operation — inspect the reported conflicts, decide, and perform the
change deliberately. A future milestone may add an explicit reconciliation command; A4 does not have
one, and adding a `--force` flag would defeat the protection.

### Catalogue extension across milestones

A later milestone adds capabilities to the catalogue. That would otherwise make the conflict policy
unusable: the first new permission would produce a `MAPPING_MISSING` conflict on every existing
installation, and the operator would have no way to accept it.

One case is therefore not a conflict. A mapping to a permission **that this run is creating** cannot
overwrite an administrative decision, because the permission did not exist when the decision was
made. Such a mapping is created and reported as an *extension*:

```
mappings: { created: [...], existing: [...], extended: [...] }
```

Milestone A5 is the first test of the rule: an A4 installation gains three permissions and nine
mappings (three each for `SYSTEM_ADMIN` and `HR_ADMIN`, two for `HR_MANAGER`, one for
`DEPARTMENT_MANAGER`) without a conflict, and the extension runs once — a second run changes nothing.

A6 is the second: an A4 installation gains eight permissions and 19 mappings (three employee
permissions and five lifecycle permissions for `SYSTEM_ADMIN` and for `HR_ADMIN`, two employee
permissions for `HR_MANAGER`, one for `DEPARTMENT_MANAGER`), audited as one `ASSIGN` event per
mapping.

Everything else keeps the strict behaviour. A mapping that is missing for a permission that already
exists stays `MAPPING_MISSING`, including a mapping an administrator removed after an extension, and
an unexpected extra mapping stays `MAPPING_UNEXPECTED`. The distinction is not a relaxation of the
policy: it is the same question — could an administrator have decided this? — asked precisely.

### Catalogue validation

Before any database access, the catalogue is checked against the enums read from the generated
Prisma client (`$Enums.ModuleCode`, `$Enums.PermissionAction`): code format, module, action, that
the code matches its own resource and action, that descriptions are present and bounded — permissions
**and** roles, both `VARCHAR(300)` — that no code or role repeats, that every role permission exists,
and that no two roles sharing a permission share a priority (Q-11). A catalogue defect fails with
`CatalogueError` and nothing is written.

The role-description bound was added on 2026-12-21 after M-10: the validator checked permission
descriptions but not role descriptions, so a 306-character `HR_ADMIN` description passed validation
and only failed when provisioning reached `auth_role.description`. The description is now 272
characters and an over-long one is refused before the first query
(`server/test/roleCatalogueLimits.test.js` reads the 300 from `prisma/schema.prisma`, so a schema
change cannot silently outgrow the test).

## 6. First administrator

```
npm run provision:admin
```

The command has no HTTP counterpart. There is no route, no endpoint and no server-startup path that
can create an administrator; a test asserts that the plausible bootstrap paths answer `404`.

### Input

| Value | Source |
| --- | --- |
| Email | `BOOTSTRAP_ADMIN_EMAIL`, or an interactive prompt |
| Username | `BOOTSTRAP_ADMIN_USERNAME`, or derived from the email's local part |
| Password | `BOOTSTRAP_ADMIN_PASSWORD` (automation only) or a hidden interactive prompt, asked twice |

The password is never a command-line argument, because arguments are visible to every process on
the host. When it comes from the environment it is read once and deleted from `process.env` so a
child process cannot inherit it. Nothing is printed except the email, the user id and the role.

### What it does

1. Validate the email, the username and the password against the A2 policy (15–128 characters).
2. Refuse if any `SYSTEM_ADMIN` account exists, in any state, and audit the refusal.
3. Refuse if the email or the username is already taken, rather than taking over the account.
4. Refuse if the `SYSTEM_ADMIN` role is not provisioned or is not a system role.
5. Hash the password with the A2 Argon2id helper.
6. In one transaction: create the user with `account_type = SYSTEM_ADMIN`,
   `must_change_password = true`, `is_active = true`; assign `SYSTEM_ADMIN` at `GLOBAL` scope with
   `assigned_by_user_id = null`; write the two audit events.

### Security properties

- The account must change its password at first login: `must_change_password` is set and
  `password_changed_at` stays null, so the A2 guard answers `403` on every other route until the
  change happens.
- The account receives exactly one role, at `GLOBAL` scope. Nothing else is granted.
- Running the command again cannot reset the password: the existing administrator blocks the run
  before the hash is computed.
- A disabled or soft-deleted administrator still blocks. Reviving administrator access is a human
  decision, not something a bootstrap script infers.
- The password, its hash, the token and the email never reach the audit log; a test scans every
  audit row for them.
- The plaintext password exists only in the CLI's memory: it is hashed before any write, and the
  only stored form is the Argon2id hash.

### Order of operations

1. `npm run provision:rbac` — creates permissions and system roles.
2. `npm run provision:admin` — creates the first administrator and grants `SYSTEM_ADMIN`.
3. Sign in, change the password immediately, then create ordinary roles and assignments through a
   reviewed administrative surface (which does not exist yet; see section 8).

The bootstrap fails if step 1 was skipped, because there is no role to grant.

Employee accounts come later, one per employee, with `npm run provision:employee`
(`EMPLOYEE_ACCOUNTS.md`). That command grants no role: an employee account holds no permission
until an administrator assigns one.

## 7. Audit behaviour

Every provisioning write is audited through the A8 writer, in the caller's transaction, so a failed
audit write rolls the provisioning back.

| Event | Actor | Action | Entity |
| --- | --- | --- | --- |
| Permission created | `SYSTEM`, no user id | `CREATE` | `auth_permission` |
| System role created | `SYSTEM`, no user id | `CREATE` | `auth_role` |
| Role-permission mapping created | `SYSTEM`, no user id | `ASSIGN` | `auth_role_permission` |
| First administrator created | `SYSTEM`, no user id | `CREATE` | `auth_user` |
| First administrator role assigned | `SYSTEM`, no user id | `ASSIGN` | `auth_user_role_assignment` |
| Second bootstrap refused | `SYSTEM`, no user id | `ESCALATE` | `auth_user` (the existing administrator) |
| System role mapping change refused | `USER`, the real actor | `ESCALATE` | `auth_role` |

`SYSTEM` is the correct actor because no human principal exists at bootstrap time. No user id is
fabricated: the audit validator rejects a user id on a non-`USER` actor, so a bootstrap event cannot
claim a human. Refusals are committed in their own transaction before the error is thrown, because
there is no state change to roll back. Payloads carry codes, scope types and priorities only.

## 8. Security limitations

1. **The system administrator can do everything that exists.** `SYSTEM_ADMIN` holds all 28
   permissions, including creating branches, editing the organisation record and every employment
   lifecycle operation. Least privilege is applied between roles, not inside the top role. A future
   separation (platform administrator versus organisation administrator) is a catalogue decision,
   not an A4 change.
2. **No administrative HTTP surface.** Roles, assignments and mappings can only be changed by
   calling `rbacService`. There is no route, so no permission exists for it and no audit trail from
   HTTP exists either.
3. **System role protection is application-level only.** A direct SQL `DELETE` or `UPDATE` on
   `auth_role` is not blocked. A trigger or a restricted database grant would be needed, which is a
   schema and deployment decision.
4. **Drift is detected, not reconciled.** Applying a catalogue change to an existing installation
   needs a deliberate, reviewed operation. No `--force` exists.
5. **The lifecycle holder set is a catalogue rule, not a database constraint.** `SYSTEM_ADMIN` and
   `HR_ADMIN` are the only roles the catalogue maps, and provisioning writes only those rows. A
   direct `INSERT` into `auth_role_permission` could still grant a lifecycle permission to another
   role, and would bypass the audit trail the service writes. Enforcing "two roles only" in the
   database would need a constraint that names specific permission codes, which the schema avoids;
   the rule is therefore pinned by tests over the catalogue and by the provisioning run.
5. **No permission cache.** Provisioning does not cache anything, so a new grant applies on the next
   request.
6. **The bootstrap trusts the operator.** Anyone with `DATABASE_URL` and shell access can run
   `provision:admin` on an empty database. That is the deployment boundary: protect the host, the
   environment and the credentials.
7. **One administrator only.** The command deliberately cannot create a second one; a second
   administrator is created by the first through `rbacService`, which does not yet have a route.
8. **No password strength beyond length.** The A2 policy is 15–128 characters with no composition
   rules and no compromised-password blocklist.
9. **Nothing is verified against PostgreSQL.** Enum membership, unique indexes, the partial
   exclusion constraints on assignments and the real transaction semantics are all unexercised.
10. **The Argon2 cost is per-run.** Hashing one password at bootstrap is cheap; the parameters are
    the A2 ones and have not been benchmarked on the production host.

## 9. Production prerequisites

1. Run the migrations first. Provisioning assumes the schema exists and does not create it.
2. Run `npm run provision:rbac -- --dry-run`, read the report, then run it for real.
3. Run `npm run provision:admin` on a host where the operator is the only one who can see the
   terminal or the environment. Prefer the hidden prompt over `BOOTSTRAP_ADMIN_PASSWORD`.
4. Change the initial password at first login; confirm `must_change_password` cleared and
   `password_changed_at` set.
5. Do not commit `DATABASE_URL`, the administrator email or any credential. The bootstrap reads them
   at run time and writes nothing to the repository.
6. Keep `provision:admin` out of deployment automation that runs on every release. It is a
   one-time command; a rerun is refused, but it should never be scheduled in the first place.
7. Restrict database credentials so that the application role cannot alter `auth_role`,
   `auth_permission` or `auth_role_permission`; only the provisioning path should.
8. Add a database-level guard on `auth_role.is_system` before claiming system roles are immutable at
   rest.
