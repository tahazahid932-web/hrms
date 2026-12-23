# Systems Workforce — Database Decision Record

Status: **design only**. Each decision records what was chosen, what was rejected and what risk
remains. Decisions referenced as `D-nn` elsewhere in the design set are defined here; open questions
(`Q-nn`) and assumptions (`A-nn`) are listed at the end.

## 1. Decisions required by the brief

| Brief question | Decision |
| --- | --- |
| 1. Multi-tenancy or single organisation | D-01 |
| 2. Departments and reporting hierarchy | D-02 |
| 3. Employees and user accounts | D-03 |
| 4. Operational workers and service requests | D-17 |
| 5. Reusable approval workflows | D-05 |
| 6. Audit of sensitive changes | D-10 |
| 7. Historical payroll and employment data | D-07 |
| 8. Role permissions and organisational scope | D-08 |
| 9. Shared locations, buildings, floors, rooms | D-04 |
| 10. Notifications and attachments | D-10, D-16 |
| AI must never approve payroll, leave, grievances or employment actions | D-06 |
| Office services without seven duplicate tables | D-15 |

Additional decisions taken while designing: D-09 (policy resolution), D-11 (audit/attachment/approval
polymorphism), D-12 (leave ledger), D-13 (workload tracking), D-14 (asset return).

---

## D-01 Single organisation, not multi-tenant

**Context.** The platform serves Systems Limited: one company with branches, departments and sites.
No requirement mentions separate customers, data isolation between companies, or per-tenant
branding.

**Decision.** One organisation row, no `organization_id` discriminator on business tables.

**Alternatives.** (a) Tenant column on every table with row-level security; (b) schema-per-tenant;
(c) database-per-tenant. All three solve a problem the brief does not have, and all three multiply
migration, index and query complexity. Partial tenancy — adding the column "just in case" — is the
worst option because it creates the appearance of isolation without enforcement.

**Consequences.** Simplest possible schema and queries. Adding tenancy later means adding
`organization_id` to structural tables and backfilling from the single row; that is a real migration,
tracked as Q-01.

## D-02 Department and reporting hierarchy by adjacency list

**Context.** Departments nest, positions report to positions, employees report to managers, and
approvals need a management chain.

**Decision.** Adjacency lists: `org_department.parent_department_id`,
`org_position.reports_to_position_id`, `hr_employee.manager_employee_id`, `perf_goal.parent_goal_id`.
Traversal uses recursive CTEs. Maximum department depth is validated at 6.

**Alternatives.** Closure table (fast ancestor queries, extra table and triggers); materialised path
or `ltree` (fast subtree queries, rewrite cost on move); nested sets (fragile under frequent
reorganisation). Rejected because reorganisations are rare and the trees are small — a recursive CTE
over a few hundred rows is fast, and the simpler structure is far easier to keep correct.

**Consequences.** Ancestor queries need a CTE. If org charts grow deep or queries become hot, add
`ltree` later without changing the model of record.

## D-03 Employee and user account are separate entities

**Context.** Not every employee logs in (sweepers, cafeteria staff), and not every login belongs to
an employee (administrators, service accounts, integration users).

**Decision.** `auth_user` is the authentication principal; `hr_employee` is the employment record.
The link is `hr_employee.user_id`, unique and nullable. Roles attach to users, never to employees.

**Alternatives.** Single `employee` table with login columns (forces every worker to have
credentials, mixes HR and security lifecycles); `user.employee_id` instead (pushes an HR dependency
into the auth module and blocks admin accounts without an employee row).

**Consequences.** Joining HR and security data always goes through one nullable FK. Deleting or
disabling an account never deletes employment history.

## D-04 One hierarchical location tree

**Context.** Buildings, floors, rooms, pantry zones, parking bays and desks are referenced by
attendance, services, facilities, assets, visitors, bookings and cafeteria.

**Decision.** A single `core_location` table with `location_type` and `parent_location_id`. Rooms
carry `capacity` and `is_bookable`; sites carry the address and geofence centre.

**Alternatives.** Separate `building`, `floor`, `room` tables with an extra `location` join table
(duplicate concepts, four tables to join for one answer); free-text location strings on each module
(no referential integrity, no shared reporting).

**Consequences.** A few nullable, type-specific columns. Room-level amenities are not modelled in
this milestone (Q-03).

## D-05 One approval engine for every module

**Context.** Leave, payroll runs, bonuses, offers, transfers, grievances, room bookings, visitor
visits, parking and overtime all need approval, with different approvers and step counts.

**Decision.** `core_approval_workflow` (versioned definition) → `core_approval_workflow_step`
(ordered approver rules) → `core_approval_request` (one open request per subject) →
`core_approval_action` (decisions). Each subject table stores `approval_request_id`. Approver types
are role, user, manager of requester, department head or permission.

**Alternatives.** One bespoke approval table per module (ten near-identical tables, ten code paths,
inconsistent audit); a boolean `is_approved` flag (no history, no delegation, no multi-step);
embedding workflow logic in code only (no auditable record of who was asked).

**Consequences.** `core_approval_request.subject_id` has no FK — the only such reference besides
attachments and audit. Integrity is enforced by the subject's own FK back to the request and by the
partial unique index allowing one open request per subject. The engine is generic enough to reuse,
so a new approvable entity costs a row, not a table.

## D-06 The AI can propose, never approve

**Context.** The brief requires AI assistance but forbids the assistant from independently approving
payroll, leave, grievances or employment actions.

**Decision.** `ai_action_policy` is a server-side allow-list with `is_allowed` and
`requires_human_approval`. Consequential actions are seeded as blocked. `ai_workflow_execution`
records `requires_human_approval` and an `approval_request_id`; `ai_action_audit` records every
attempt with the permission checked and the outcome; `core_audit_log.ai_execution_id` attributes
human-visible changes to the AI run.

**Alternatives.** Prompt-level instructions only (unenforceable); a generic `approved_by_ai` flag
(no policy, no audit); letting the AI call the approval API with its own service account (violates
separation of duties).

**Consequences.** The assistant can prepare a payroll summary or draft a leave decision but the
state change requires a human `core_approval_action`. Blocked attempts are still recorded, which is
useful for auditing prompt behaviour.

## D-07 Payroll and employment history are preserved, not overwritten

**Context.** Payroll must be reproducible years later; employment data changes constantly.

**Decision.** Payroll is modelled as period → run → payslip → line, with snapshot columns and an
immutability trigger after approval. Corrections use `pay_payroll_adjustment` or a new run.
Employment, compensation, contract and shift data are effective-dated; a change closes the old row
and inserts a new one.

**Alternatives.** Updating salary in place (loses history, breaks old payslips); storing only
current values plus an audit log (audit is not queryable business history); soft-deleting superseded
payslips (confuses reporting and breaks uniqueness).

**Consequences.** More rows, and every query must pick the effective row (`effective_to IS NULL` or
a date filter). Payslip totals can always be reproduced from stored lines.

## D-08 Role-based permissions with organisational scope

**Context.** A department HR manager, a branch operations supervisor and a payroll officer need
different visibility over the same tables.

**Decision.** Permissions are `resource.action` rows; roles bundle them; `auth_user_role_assignment`
grants a role with one scope (GLOBAL, BRANCH, DEPARTMENT, LOCATION, SELF) and a validity window. The
API evaluates permission + scope + ownership on every request.

**Alternatives.** Role checks only (no scoping, so every HR user sees every department); hard-coded
role names in code (no configuration); a single `is_admin` flag (unusable at enterprise scale);
attribute-based access control with a policy engine (powerful but far beyond this milestone).

**Consequences.** Scope resolution is a query per request and can be cached. Roles with overlapping
scopes need a precedence rule: the highest-priority role that grants a permission decides the
effective grant, a lower-priority grant cannot broaden or override it, and within the winning role
the most specific scope wins. Equal priorities are a configuration error: roles that can grant the
same permission need distinct priorities, and a runtime conflict fails closed (Q-11, closed
2026-12-21; see the amendment below). "Most specific" is decided by organisational containment, not
by the order of `ScopeType`, and incomparable scopes are never merged (F-2, closed 2026-12-21).

## D-09 Policy resolution is most-specific-first

**Context.** Attendance, leave and assignment rules can be defined globally, per branch, per
department or per employee.

**Decision.** Resolve from the most specific scope to the least: employee override → department →
branch → global, restricted to policies effective on the date in question. Ties are broken by
`effective_from DESC`.

**Alternatives.** A single global policy (inflexible); a per-employee policy row for everyone (data
explosion, mass maintenance); ordered priority numbers on every policy (harder to reason about than
scope specificity).

**Consequences.** Resolution logic lives in one service per domain and must be identical everywhere;
a policy change affects everyone in scope on its effective date.

## D-10 Audit, business history and soft delete are three separate mechanisms

**Context.** "Audit" is often used to mean three different needs: who changed what, what the
business truth was, and whether a row is still active.

**Decision.** `core_audit_log` (append-only, JSONB diffs, actor, IP, request id) for accountability;
domain history tables (`hr_employment_history`, `*_status_history`, `asset_history`,
`cafe_stock_movement`) for business timelines; `deleted_at` on a short, explicit list of tables for
reversible deletion. Payroll, audit and clock events are never deleted.

**Alternatives.** Audit log only (cannot answer "what was the salary in March" without parsing
JSON); history tables only (no actor/IP/request context); hard delete everywhere (loses referential
context and breaks historical reports).

**Consequences.** Some duplication of intent between audit and history, accepted deliberately: audit
is for compliance, history is for the product. Sensitive values are redacted in audit diffs.

## D-11 Controlled polymorphism only in three places

**Context.** Attachments, audit records and approval requests each need to point at many entity
types. A pure relational model needs 158 link tables for audit alone.

**Decision.** Exactly three tables may store `(entity_type, entity_id)`: `core_audit_log`,
`core_attachment_link`, `core_approval_request`. Each has an enum-constrained type column, a
documented owner, and compensating controls (write-once audit, orphan sweep for attachments, the
subject's FK back to the approval).

**Alternatives.** A link table per entity (158 tables, unmaintainable); JSON arrays of ids (no
integrity at all, no reverse lookup); one `entity` super-table (worse: a single giant table with
mostly-null columns).

**Consequences.** These three references cannot be enforced by the database. This is stated in the
architecture, and every other relationship in the design is a real FK.

## D-12 Leave balances are a cache over an accrual ledger

**Context.** Leave balances are read constantly and changed by accrual jobs, approvals, cancellations
and HR adjustments. Balance counters drift.

**Decision.** `leave_accrual` is the immutable ledger; `leave_balance` holds the current counters
(`entitled`, `accrued`, `carried_forward`, `used`, `pending`, `adjusted`) and is rebuildable from
the ledger plus applications. Available days are computed, never stored.

**Alternatives.** Storing only a balance number (unreconcilable when it drifts); computing balances
on the fly from every application (correct but slow on list screens); event sourcing the whole
module (overkill).

**Consequences.** Two places hold related numbers, so a reconciliation job and a rebuild command are
required. In exchange, "why is my balance 7.5?" is always answerable.

Two consequences are easy to get wrong, so they are written down. A request that crosses 31 December
occupies days in two years, and every write that changes what a request occupies — submission,
approval, cancellation, withdrawal — must recompute **both** balances; recomputing only the start year
leaves the end year's cache holding days nobody occupies. And reconciliation reports drift instead of
repairing it: it derives the truth, compares it with the stored counters, and names the discrepancy, so
the repair stays an explicit, audited act rather than a background write that hides the defect that
produced it (LM-R5).

## D-13 Live workload is a counter; history is derived

**Context.** Automatic assignment needs to know how busy each operational staff member is, and
supervisors want workload history.

**Decision.** `svc_staff_capacity` holds limits plus a live `current_active_requests` counter updated
inside the assignment transaction with a row lock. Historical workload is derived from
`svc_assignment` timestamps (`accepted_at`/`completed_at`).

**Alternatives.** Counting open assignments on every assignment decision (correct but a repeated
aggregate over a growing table); a periodic snapshot table (extra job, stale between snapshots);
trusting the model's estimate (unacceptable for fairness and SLAs).

**Consequences.** The counter can drift if a transaction fails mid-way; a nightly reconciliation
recomputes it from assignments and reports differences.

## D-14 Asset return is recorded on the assignment row

**Context.** The brief lists "asset returns" as a concept. Returns happen exactly once per
assignment and carry the same context (asset, custodian, condition).

**Decision.** `asset_assignment` carries `returned_at`, `condition_on_return`, `received_by_user_id`
and `return_notes`. No separate `asset_return` table.

**Alternatives.** A separate return table (1:1 with assignment, duplicate keys, no additional
information); updating only `asset.status` (loses who returned what, when and in what condition).

**Consequences.** A return is an update to a row that is otherwise append-mostly; the row is not
editable after return, and `asset_history` records the event.

## D-15 Office services are service categories, not separate modules

**Context.** The brief lists tea/coffee, cleaning, bin emptying, package delivery, document
delivery, room setup and general assistance.

**Decision.** One `svc_category` catalogue and one `svc_request` lifecycle. Category-specific
attributes (package sender, tracking number, document destination) live in `svc_request.details`
(JSONB). SLA, assignment, escalation, verification and feedback are shared.

**Alternatives.** Seven request tables (seven lifecycles, seven assignment models, seven SLA
implementations, duplicated audit); one table per request type with a shared base table (inheritance
in PostgreSQL, which Prisma does not model well).

**Consequences.** The JSONB column is the price; it is constrained by a documented per-category key
schema in the data dictionary. Reporting on category-specific fields needs JSON operators, or a
promotion to real columns once a field becomes important.

## D-16 Notifications are an outbox, not a chat log

**Context.** Many modules must notify users; delivery is asynchronous and can fail.

**Decision.** `core_notification` stores one row per recipient, channel and event, with
`notification_code` as the template key, `status` as the delivery state and `payload` for template
variables. `core_notification_preference` stores per-user channel choices. In-app read state is
`read_at`.

**Alternatives.** Sending synchronously inside the business transaction (a slow mail server becomes
a payroll blocker); one table per notification type (dozens of tables); storing rendered HTML only
(no i18n, no re-render).

**Consequences.** A worker process is required; `PENDING` rows are the queue. Delivery attempts are
auditable, and a failed notification never rolls back the business change that produced it.

## D-17 Operational workers are employees with service skills and capacity

**Context.** Office boys, sweepers, café staff and facilities staff do operational work rather than
desk work, and they receive tasks rather than raise requests.

**Decision.** They are `hr_employee` rows with `employee_category = OPERATIONAL`. Their ability to
take work is modelled by `svc_staff_skill` (which categories), `svc_staff_availability_window` and
`svc_staff_unavailability` (when), `svc_staff_capacity` (how much). Work arrives through
`svc_assignment`. Supervisors are employees too, referenced as
`svc_request.assigned_supervisor_employee_id` and through `svc_escalation`.

**Alternatives.** A separate `operational_worker` table (duplicates identity, employment status,
leave and attendance); reusing `EmployeeCategory` only (no skills, no availability, no capacity);
modelling workers as "resources" outside HR (breaks leave, attendance and payroll integration).

**Consequences.** Operational staff automatically get attendance, leave, payroll and asset handling.
Skill and availability data are extra rows to maintain, owned by the operations module.

---

## D-18 Uniqueness on soft-deletable tables follows the identifier's role

**Context.** Two kinds of unique column coexist on tables that carry `deleted_at`. An employee
number appears on payslips, contracts and exports, so reusing it after a soft delete would make two
different people look like one. A work email or an account link is reusable: a rehired person
returns to the same address, and a record created against the wrong account must be correctable. A
single blanket rule cannot serve both.

**Decision.** Every unique column on a soft-deletable table is classified as *permanent* or
*live-only*. Permanent identifiers keep a global unique constraint and are never reused, including
after soft deletion. Live-only identifiers are enforced by a partial unique index on
`deleted_at IS NULL`. The classification is listed in `DATABASE_SCHEMA_DESIGN.md` section 0.

**Alternatives.** A global unique constraint everywhere (blocks correcting a mistaken record and
blocks a rehire); partial indexes everywhere (allows an employee number to be reused, corrupting
historical reporting); application-level checks only (no database guarantee).

**Consequences.** `hr_employee.user_id` and `hr_employee.work_email` are unique among live rows, so
`User` to `Employee` is one-to-many at the storage level while remaining zero-or-one among live
records. A terminated employee is not soft-deleted and keeps both. Prisma cannot express a partial
index without the `partialIndexes` preview feature, which this project does not enable, so those
indexes are raw SQL in the initial migration. Prisma therefore exposes `findFirst`, not
`findUnique`, on those columns, and every read of the account link must filter `deletedAt: null`.

### Amendment - 2026-12-21 (milestone 3.2)

Three inconsistencies between this design set and the implementation were corrected. The decisions
above stand; this record is appended rather than rewriting them.

- `hr_employee.user_id` is now implemented as the partial unique index the design specified
  (`WHERE deleted_at IS NULL`). The interim global `@unique` is gone. D-03 stands; D-18 governs the
  constraint.
- `core_organization.registration_number` is permanently unique. The earlier "raw SQL partial on
  `deleted_at IS NULL`" note was a copy-paste artifact: the table has no `deleted_at` and is not in
  the soft-delete list of `DATABASE_ARCHITECTURE.md` section 12.
- BR-02, BR-06, BR-58 and BR-59 were rewritten so the business rules, schema design, architecture,
  data dictionary and ERD state the same uniqueness rules.

### Amendment - 2026-12-21 (audit corrections P1-P3)

Three findings from the read-only Core and HR audit were approved and applied. The decisions above
stand unchanged.

- **P1 - foreign-key indexing.** Every foreign-key column now has an index whose leading column is
  that key (91 of 91). A partial index does not satisfy the rule, because PostgreSQL cannot use one
  for referential-integrity checks; `hr_employee.user_id` therefore carries both the partial unique
  index and a plain index. Policy: `DATABASE_ARCHITECTURE.md` section 18.
- **P2 - organisation tax identifier.** `core_organization.tax_identifier` is `bytea` ciphertext
  rather than `varchar(64)`, matching the payroll identifiers. Encryption, key management and the
  prohibition on logging plaintext are specified in section 19.1 and stated as BR-61.
- **P3 - referential-action policy.** `DATABASE_ARCHITECTURE.md` section 22 states when each action
  is used and prohibits employee hard deletion. The four existing edges that conflict with it are
  recorded there and were deliberately left unchanged.

### Amendment - 2026-12-21 (P4-P9, R7, R8 and vendor encryption)

Approved after the read-only review of the remaining findings. Earlier decisions stand.

- **P4 - `changed_fields`.** `core_audit_log.changed_fields` is `text[] NOT NULL DEFAULT '{}'`.
  An event with no field-level change stores an empty array, never NULL. Prisma has no optional
  list type, so the attribute is applied in the migration's hand-written section.
- **P5 - organisation currency.** The undocumented `PKR` default is removed. The currency is
  supplied explicitly when the organisation row is provisioned; no currency is assumed.
- **P6 - location-path view.** `core_location_path` is removed from the design. A view will be
  specified only when a reporting or breadcrumb requirement defines its columns and its handling
  of soft-deleted ancestors.
- **P7 - partial-index names.** The two raw partial unique indexes on `hr_employee` are
  `uq_hr_employee_user_id_live` and `uq_hr_employee_work_email_live`, matching the `uq_` convention
  and the `_live` suffix already used on `auth_user`. Predicates are unchanged.
- **P8 - defaults.** Appendix A of `DATABASE_SCHEMA_DESIGN.md` documents every default by category.
  Three business defaults changed: `org_position.is_approved` now defaults to `false`, so creating a
  position is not an approval; `hr_exit_interview.would_recommend` and `would_rehire` are nullable,
  so "no" and "not answered" stay distinguishable; `auth_role.priority` keeps `100` as the baseline
  and now has a stated direction (higher wins).
- **R7 - role-assignment overlap.** The effective window is authoritative for time validity and
  `is_active` remains the administrative switch; both must pass. Five partial exclusion constraints,
  one per scope type, prevent overlapping in-force duplicates for the same user, role and exact
  scope.
- **R8 - employment history.** A trigger rejects `DELETE` and permits only the `UPDATE` that closes
  an open period, enforcing BR-04 in the database.
- **Vendor tax identifier.** `core_vendor.tax_identifier` is `bytea` ciphertext under the same
  policy as the organisation identifier (section 19.1 of the architecture, BR-61).

### Amendment - 2026-12-21 (P8-D confirmed, R8 refined)

- **P8-D confirmed.** The highest-priority role wins when several roles grant the same permission.
  A lower-priority grant can neither broaden nor override the winning role's scope, scope precedence
  within a role is unchanged, and approval rights still require an explicit grant. Equal priorities
  have no defined winner and are recorded as Q-11 (closed 2026-12-21). D-08 now states this rule; section 13.2 of the
  architecture gives the resolution order.
- **R8 refined.** `hr_employment_history_guard_mutation()` now overwrites `updated_at` with
  `clock_timestamp()` instead of trusting the caller, so the bookkeeping timestamp can be neither
  backdated nor used to disguise an edit. Every other guard and column comparison is unchanged.

### Amendment - 2026-12-21 (hardening: F-01, F-03, F-04, F-05)

- **F-01 evidence retention.** Seven foreign keys moved from `CASCADE` to `RESTRICT`: the approval
  action, employee document, payroll profile, offboarding case, exit interview, clearance item and
  offboarding task edges. Deleting a parent now fails rather than destroying evidence. The
  operational cascades from `hr_employee` (address, emergency contact, onboarding) are unchanged,
  and employee hard deletion remains prohibited (rule 1 of the referential-action policy).
- **F-03 audit redaction.** Redaction is centralised in `server/src/utils/auditRedaction.js` and
  covered by unit tests. It is a utility, not an enforcement point: no audit-writing service is
  connected yet, and the documentation says so. The audit schema is unchanged.
- **F-04 update actions.** Every foreign key now uses `ON UPDATE CASCADE`, including
  `core_branch.address_location_id`. The single `NO ACTION` that remains is on delete and is
  documented as the branch/location resolution pair.
- **F-05 holiday uniqueness.** The nil-UUID `COALESCE` sentinel is removed. Company-wide holidays
  are unique on `holiday_date` where `branch_id IS NULL`, and branch holidays on
  `(holiday_date, branch_id)` where `branch_id IS NOT NULL`, so the two classes can share a date.

### Amendment - 2026-12-21 (Q-11 and F-2 confirmed)

- **Q-11 equal role priorities — closed.** The higher numeric `auth_role.priority` wins. Two roles
  that can grant the same permission must carry distinct priorities, and configuration that would
  create an equal-priority conflict is rejected. At runtime an equal-priority conflict is a
  configuration error and permission resolution fails closed: the permission is denied. There is no
  implicit tie-breaker, and no result may depend on database row order.
- **F-2 scope comparison — closed.** `BRANCH`, `DEPARTMENT` and `LOCATION` are not universally
  ordered. Scope containment is established from the actual organisational relationships — the
  branch of a department, the branch and department of a location, and the parent links of the
  location and department trees — never from the order of the `ScopeType` enum. When containment
  cannot be established safely, authorization denies the request. Incomparable scopes are never
  combined into a broader permission.

### Amendment - 2026-12-22 (F-1 confirmed)

- **F-1 higher priority narrows — closed.** A grant from a higher-priority role restricts access
  even when a lower-priority role grants the same permission more broadly. The winning role is
  selected before scope is evaluated (D-08, section 13.2 of the architecture), so the effective
  grant carries the winner's scope and the loser's scope is discarded rather than merged. Role A
  granting a permission at `GLOBAL` with priority 100 and role B granting the same permission at
  `DEPARTMENT` with priority 200 leave the permission restricted to that department: B wins on
  priority, and A's `GLOBAL` assignment can neither broaden nor override it. The reverse is
  impossible for the same reason, so a lower-priority scoped grant cannot narrow a higher-priority
  broad one. Q-11 and F-2 are unchanged.

## D-19 Authentication sessions, credentials and account policy

**Context.** The schema carried identity and RBAC tables but no session state, so login, logout,
revocation and the rule that locking an account revokes its sessions (BR-10) could not be
implemented. The authentication milestone also needed decisions on how a session is represented, how
passwords are stored, and what the account lifecycle does to a live session.

**Decision.**

*Sessions.* Authentication uses opaque, server-generated session identifiers. The server generates
the identifier from a cryptographically secure random source and stores only its SHA-256 hexadecimal
hash in `auth_session.token_hash`. The raw identifier never reaches the database, a log or an audit
row. A session is usable only while `revoked_at` is null and the current time is inside both
windows:

| Window | Value | Enforced by |
| --- | --- | --- |
| Absolute lifetime | 12 hours from `issued_at` | session service |
| Idle lifetime | 30 minutes from `last_seen_at` | session service |

- Logout revokes the current session immediately.
- Logout-all revokes every active session belonging to the user.
- A password change revokes every existing session.
- An administrator password reset sets `must_change_password = true` and revokes every existing
  session.

No refresh-token column exists: the approved strategy is a server-side session, not a JWT refresh
flow.

*Passwords.* Argon2id is the approved algorithm (BR-08). The proposed implementation dependency is
`@node-rs/argon2`, subject to compatibility verification in the existing Node environment; it is not
installed in this milestone.

- Minimum length 15 characters. Spaces and long passphrases are permitted.
- No arbitrary composition requirements.
- No routine password expiry.
- A compromised-password blocklist must exist before production; it does not exist yet.
- Password reuse history is deferred.

*Password reset.* The initial release is administrator-controlled:

- An administrator initiates the reset.
- The reset sets `must_change_password = true` and revokes every existing session.
- The user must change the password before any other authenticated endpoint is available.
- Every reset action is audited.
- Self-service email reset is deferred until an approved email delivery service and workflow exist.
  No reset-token table is modelled, because the approved workflow issues no token.

*Account policy.*

- MFA is deferred until encryption infrastructure exists for `auth_user.mfa_secret_encrypted`.
- `must_change_password = true` blocks every authenticated endpoint except password change and
  logout.
- `SERVICE_ACCOUNT` interactive login is prohibited until a dedicated machine-credential mechanism
  is designed.
- `SYSTEM_ADMIN` uses the normal interactive authentication system; it is not a bypass.
- AI actors never receive a user principal and are never granted a permission that can approve a
  sensitive action.

*Access restrictions.* `auth_user_access_restriction` is deferred to a security-hardening
milestone. BR-12 ("an active restriction overrides any role grant") is therefore designed but **not
enforced**: no IP, time, module or location restriction is applied to any request today. No document
may describe access restrictions as working.

**Alternatives.** JWT access tokens with a refresh cookie (stateless reads, but revocation needs a
denylist table, which is `auth_session` again); sessions keyed by a raw identifier (a database read
or dump would hand over live sessions); bcrypt or scrypt instead of Argon2id (BR-08 already chose
Argon2id); forced password rotation (contradicted by the no-expiry decision).

### Amendment - 2026-12-22 (A2: Argon2id installed, session and lockout parameters confirmed)

- **`@node-rs/argon2` is installed.** Compatibility was checked before installing: Node v24.22.3,
  linux-x64, glibc 2.41, NAPI 10, and the package ships a prebuilt binary
  (`@node-rs/argon2-linux-x64-gnu`), so no compiler or build step is required. It hashes to
  `$argon2id$v=19$...` with 19 MiB memory, two passes, one lane, a 32-byte output and a 16-byte
  salt. The "not installed in this milestone" note in D-19 is superseded.
- **Password bounds.** 15 to 128 characters. The upper bound exists only to bound hashing cost.
  Spaces and passphrases remain allowed and passwords are never trimmed.
- **Lockout.** Ten consecutive failed attempts lock the account for 15 minutes. The counter is
  capped at ten so it cannot overflow `SMALLINT`, and an elapsed lock restarts the counter at zero.
- **Session identifier.** 256 bits from `crypto.randomBytes`, base64url encoded; the SHA-256 hex
  digest is what `auth_session.token_hash CHAR(64)` holds.
- **Cookie transport.** `sw_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, 12-hour `Max-Age`, and
  `Secure` whenever `NODE_ENV=production`. No CSRF token exists yet; SameSite is the mitigation.
- **Lockout is not a `LoginFailureReason`.** A locked account's attempt is recorded as `LOCKED`, and
  the lock transition itself is an audited `UPDATE` on the account, not a login outcome.

**Consequences.** Every authenticated request costs one indexed lookup on `auth_session.token_hash`.
Revocation is immediate and total. Session rows accumulate and need a purge policy; expired rows are
authentication evidence and should be retained for a defined period rather than deleted immediately
(retention is Q-05). Self-service reset is deferred until an approved email delivery service and
workflow exist; the administrator-controlled workflow needs no delivery channel and issues no
token.

### Amendment - 2026-12-22 (A5 hardening: attachment references and reparenting)

Two decisions were confirmed while closing A5.

**Attachment references are fail-closed, and storage stays out of scope.** `core_attachment` has
`storage_provider`, `storage_key`, `mime_type` and `checksum_sha256`; none of them is ever sent to a
client. The employee photo is a reference to an attachment that no route can serve yet, so the rule
enforced now is a reference rule, not an access rule: the attachment must exist, must not be
soft-deleted, and must not be `is_confidential`, because a photo is shown to every caller who may
read the employee. A future retrieval route must authorise with the A3 resolver against the owning
employee and must refuse an inaccessible attachment exactly like a missing one. Recording this keeps
F-A5-03 honest: no document may describe attachment access as authorised while no route exists.

**Concurrent reparenting is handled with a row lock, not with a schema change.** `POST /employees`
derives `branch_id` from the position's department and then holds that department row with
`SELECT … FOR SHARE` until the transaction commits, so a concurrent reparent waits instead of
interleaving. A change observed after the lock, or at the final check before commit, is a `409`; the
service never substitutes the new branch. Isolation remains `READ COMMITTED`, and no migration was
written. A composite foreign key `(department_id, branch_id) → department (id, branch_id)` would
enforce the pair unconditionally, but it would also make reparenting a department that still has
employees impossible until every employee is moved, which is a decision for the department workflow
(R-02) rather than for employee creation. It stays on the register as the stronger option if that
workflow is ever specified to require it.

### Amendment - 2026-12-22 (A6: employment lifecycle)

Five decisions were confirmed before implementation.

**Employment status is data, and the policy is over its category.** `org_employment_status` carries
`status_category` and `is_terminal`; A6 expresses the approved matrix over those two attributes
rather than over code strings, so a new code behaves correctly without a code change. A terminal
status absorbs, and only the termination operation enters one: the generic status endpoint refuses a
terminal target with a message naming the operation. Nothing seeds a status row. Confirmation is the
one place a code string is named — `PROBATION` — because "which status means probation" is a
product fact, not a category.

**No `EmployeeTransfer` rows in A6.** `hr_employee_transfer` has an approval lifecycle
(`DRAFT` → …, `approval_request_id`, `requested_by_user_id`, `approved_by_user_id`, `completed_at`)
that has not been designed. Writing rows with fabricated states would be worse than leaving the
table unused, so a transfer is an `hr_employment_history` row with `source_transfer_id` null, and
`EmploymentHistory.sourceTransferId` stays null for every A6 transition. When the approval workflow
is designed, it can create transfer rows and point history at them.

**A period is closed before its successor is inserted.** The sequence in the A6 brief was insert
then close; the schema does not allow it. `ex_hr_employment_history_no_overlap` is an exclusion
constraint over `daterange(effective_from, effective_to, '[)')` per employee, and an open period runs
to infinity, so the insert would overlap its own predecessor and PostgreSQL rejects it with `23P01`.
Exclusion constraints cannot be deferred, so the order is close-then-insert, in one transaction.

**A transition is effective today, in one named timezone.** Backdating and scheduling are not
implemented and are refused rather than approximated, so there is no scheduler, no future-dated row
and no "effective from tomorrow" state to read. The date is resolved with `Intl.DateTimeFormat` in
`BUSINESS_TIMEZONE` (default `UTC`), never from host time. `@@unique([employeeId, effectiveFrom])`
means one transition per employee per day; the service refuses a second one before writing so the
caller gets a rule rather than a constraint error.

**Concurrency is a row lock, not a schema change.** Every transition takes
`SELECT id FROM hr_employee WHERE id = $1::uuid FOR UPDATE` inside the existing transaction, re-reads
the employee, re-resolves authorisation, and compares the row with the plan immediately before
writing. Isolation stays `READ COMMITTED`. A version column or a serializable transaction would both
be heavier than the invariant needs: the invariant is "no other lifecycle operation on this employee
interleaves", which is exactly what a row lock expresses. The blocking itself is unverified without
PostgreSQL (see the A6 record).

**The lifecycle permissions belong to `SYSTEM_ADMIN` and `HR_ADMIN`, and to no other role.** A6
adds `employee.confirm`, `employee.transfer`, `employee.promote`, `employee.status_update` and
`employee.terminate`, and the approved access-control decision assigns all five to those two system
roles. `HR_MANAGER`, `OPERATIONS_MANAGER` and `DEPARTMENT_MANAGER` hold none of them, so the mapping
total moves from 65 to 75 while every A5 mapping is preserved.

The grant is enumerated in `roleCatalogue.js` rather than taken from a group: role definitions
spread `Object.values(PERMISSION.EMPLOYEE)`, so a verb placed there would arrive through the spread
and never appear in the role's own entry, turning a decision into an accident of grouping. Listing
the five codes by name keeps the policy visible where it is written and means a sixth operation
cannot reach a role without an explicit edit; a test pins the holder set. The interim behaviour
shipped during A6 — five permissions created and mapped to nobody — left the feature unreachable, and
the approved policy replaced it. There is no wildcard permission and no inheritance between roles, so
no other path exists, least of all one an employee account could use.

The codes needed five new `PermissionAction` values (`CONFIRM`, `TRANSFER`, `PROMOTE`,
`STATUS_UPDATE`, `TERMINATE`), prepared as a migration and — since 2026-12-21 — applied to the
disposable test database; `employee.status_update` is
one dot because the A4 catalogue requires `code = resource.action` and rejects a second dot.

**Amendment — permission identifier (approved 2026-12-21): `employee.status_update` is the canonical
identifier.** The identifier originally proposed for the generic employment-status operation was
`employee.status.update`; A6 ships **`employee.status_update`**, and the product owner has approved
that string as the permanent canonical identifier. The reason is compatibility with the existing A4
naming invariant, not style: `catalogue.validation.js` admits exactly one dot
(`/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/`) *and* requires `code === resource.action.toLowerCase()`, so a
nested `status.update` cannot be represented without redesigning the `resource`/`action` split the
permission table is built on.

The decision is final. It is **no longer pending**, no rename is outstanding, and no alternative
identifier is contemplated. The implementation and every reference use `employee.status_update`: the
catalogue entry, the route guard, the `PermissionAction` label `STATUS_UPDATE`, the prepared
migration `20261222180000_employment_lifecycle_permissions`, the tests and the documentation.
Renaming later would touch all of those plus any grant an operator had already issued, which is why
the decision was recorded rather than left to implementation.

## 2. Risk register

| ID | Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- | --- |
| R-01 | Three polymorphic references drift (orphan attachment links, approval pointing at a deleted subject) | Medium | Medium | Enum-constrained types, service-level checks, nightly orphan sweep, soft delete on subjects |
| R-02 | `hr_employee.department_id` diverges from the position's department | Medium | Medium | Single transfer service, nightly consistency query, alert on mismatch |
| R-03 | Leave balance counters drift from the ledger | Medium | Medium | Ledger is authoritative, rebuild command, reconciliation report |
| R-04 | Payroll approved twice for one period | Low | High | Partial unique index on active run status, approval engine, segregation of duties check |
| R-05 | Sensitive payroll or grievance data leaks through reports or AI | Medium | High | Permission codes on report definitions, AI policy allow-list, audit on sensitive reads |
| R-06 | Room double booking under concurrency | Low | Medium | Exclusion constraint in the database, not application checks |
| R-07 | 158 tables overwhelm a small team | Medium | Medium | Deliver in vertical slices per module; core tables first; migrations per slice |
| R-08 | Attendance recomputation is expensive at scale | Medium | Medium | Recompute per day per employee, queue-based, records are derived not authoritative |
| R-09 | Audit table growth | High | Low | Monthly partitions, BRIN index, archive policy (Q-05) |
| R-10 | Scope resolution bugs grant broad access | Low | High | Permission + scope tested per endpoint, deny-by-default, audit of role changes |
| R-11 | JSONB in `svc_request.details` becomes a hidden schema | Medium | Medium | Documented key schema per category, validation at write time, promote to columns when queried |
| R-12 | Business rules live only in service code, not the database | High | Medium | Critical invariants enforced by constraints and triggers; the rest documented in BR rules |

## 3. Open questions

| ID | Question | Why it matters | Default if unanswered |
| --- | --- | --- | --- |
| Q-01 | Will the platform ever serve more than one legal entity or customer? | Decides whether tenancy columns are needed later | **Confirmed 2026-12-21: single organisation** (§3.1) |
| Q-02 | Are payroll approvals single-step or multi-step (finance → HR → CEO)? | Workflow seeding and segregation rules | **Confirmed 2026-12-21: two sequential stages — Payroll Manager, then Finance Head** (§3.1) |
| Q-03 | Do rooms need amenity data (projector, video conference, catering)? | Whether a `LocationAmenity` join table is added | Not modelled; `capacity` and `is_bookable` only |
| Q-04 | Is attendance captured by biometric devices, mobile geolocation, or both? | Device registry, geofence precision, offline sync | Both; no device registry in v1 |
| Q-05 | What are the statutory retention periods for payroll, attendance and grievances? | Partitioning, archival, purge jobs | 7 years for payroll and attendance; 5 years for grievances |
| Q-06 | Is free-text search across employees, tickets and documents required? | `pg_trgm` or external search index | No; indexed equality and prefix search only |
| Q-07 | Does the cafeteria settle orders through payroll deduction in the same run? | `cafe_order.payment_status` to payslip deduction link | Yes, via `pay_employee_deduction` |
| Q-08 | Are shifts planned weeks ahead with published rosters? | Whether a `Roster`/`RosterDay` layer is added above `ScheduleAssignment` | No; assignments are effective-dated ranges |
| Q-09 | Does the company operate 24/7 with night-shift allowances? | Payroll component rules for shift differentials | Yes, but as salary components, not new tables |
| Q-10 | Which roles may see grievances and performance reviews in practice? | Seeding of roles and permission codes | HR leadership and direct management chain only |
| Q-11 | How are two roles with the same `priority` that grant the same permission resolved? | The permission-resolution rule (section 13.2 of the architecture) has no tie-breaker at equal priority | **Confirmed 2026-12-21: highest priority wins; roles that can grant the same permission must have distinct priorities; equal-priority configuration is rejected and runtime conflicts fail closed** (amendment, D-19) |

### 3.1 Confirmed decisions

**Q-01 — single organisation (confirmed 2026-12-21).** Systems Workforce serves one company:
branches, departments and sites, not separate customers. No tenant discriminator, no row-level
security, no per-tenant schema. D-01 stands as written: `core_organization` holds exactly one
active row, enforced by a partial unique index. A second legal entity would be a separate
migration project, not a latent column.

**Q-02 — two-stage payroll approval (confirmed 2026-12-21).** A payroll run is approved in two
sequential stages:

1. **Payroll Manager** — validates the calculated run, its payslips, lines and totals.
2. **Finance Head** — authorises payment.

Consequences for the future payroll slice (deliberately not built in milestone 3):

- one `core_approval_workflow` row with `subject_type = PAYROLL_RUN`, `module = PAYROLL`,
  `version = 1`, and two `core_approval_workflow_step` rows: sequence 1 Payroll Manager,
  sequence 2 Finance Head, `min_approvals = 1` each;
- a rejection at either step closes the request as `REJECTED` and the run as `REJECTED`;
- BR-24 still applies: the approver of a run must differ from the user who calculated it, and the
  Finance Head must differ from the Payroll Manager who approved step 1 (segregation of duties);
- the run cannot become `APPROVED` until both steps carry an `APPROVE` action, and `PAID` requires
  that approval plus a pay date;
- the workflow is seeded as data, so a future third stage is a new workflow version, not a schema
  change.

## 4. Assumptions

| ID | Assumption | Impact if wrong |
| --- | --- | --- |
| A-01 | Loans are handled as deductions, without amortisation schedules | A `EmployeeLoan` + instalment tables would be added |
| A-02 | Benefits, insurance, gratuity and end-of-service are out of scope for this milestone | Additional payroll component and calculation tables |
| A-03 | One currency per payroll run | Multi-currency lines and FX rate tables |
| A-04 | Biometric devices are identified by a string, not a managed registry | `Device` table plus health monitoring |
| A-05 | Cafeteria procurement stops at vendor and stock movement | Purchase order and goods-receipt tables |
| A-06 | The AI assistant has no proprietary document corpus to index | Vector store and document tables |
| A-07 | Approval workflows are configured as data, not drawn in a UI | Workflow designer tables and versioning rules |
| A-08 | Single PostgreSQL database; no cross-database reporting replica in v1 | Read replica and ETL design |
| A-09 | Document numbering is sequential per type per year, generated server-side | Numbering service design changes |
| A-10 | File storage is S3-compatible; PostgreSQL stores metadata only | Local storage adapter and backup plan |

## 5. What would change this design

- Multi-entity operation would add tenancy to structural tables and row-level security. Q-01 is confirmed as single organisation, so this is a future migration project rather than an open question.
- A statutory payroll engine (multiple tax jurisdictions) would replace `pay_tax_regime` slabs with
  a rules engine and per-jurisdiction filing tables.
- A roster-driven workforce (Q-08) would add a planning layer above schedule assignment.
- If approvals become visually configurable (A-07), workflow steps gain a graph model with
  conditions, and the current linear sequence becomes one node type.

### Amendment - 2026-12-22 (A3 authorization implementation)

- **Permission codes for reference data.** The existing `resource.action` convention is applied to
  the entities that already have services: `organisation`, `branch`, `location`, `department`,
  `designation` and `position`, with `READ`, `CREATE`, `UPDATE` and `DELETE` from `PermissionAction`.
  No new naming scheme and no wildcard code. A code with no `auth_permission` row grants nothing.
- **Scope of a request is declared by the route.** A single-resource route is scoped to the entity
  it names (`BRANCH`, `DEPARTMENT` or `LOCATION`); a creation route is scoped to the branch or
  department named in the request body (an unknown reference fails containment and the request is
  refused); a list route is `GLOBAL` because the service returns an unfiltered collection. A `GLOBAL` request is satisfied only by a `GLOBAL` grant.
- **Designations and positions stay `GLOBAL`.** A designation has no organisational column and a
  position id is not a scope id, so no containment rule can be established safely (F-2). Denying
  everyone without a global grant is the least-privilege answer until those relationships are
  exposed to the route layer.
- **Configuration is a service boundary, not a route.** `rbac.service.js` creates, modifies and
  revokes assignments and role permissions, and refuses self-modification, delegation of a
  permission the actor does not hold, delegation of a scope the actor does not hold, delegation of a
  role that outranks the actor, and a grant that would create an equal-priority pair (Q-11). No HTTP
  route is exposed, so no administrator surface exists without a reviewed permission of its own.
- **Q-11 and F-2 are unchanged.** Priority resolution, the configuration rejection and the
  fail-closed runtime behaviour, and the containment-from-relationships rule with denial on
  incomparable scopes, are implemented exactly as recorded above.

### Amendment - 2026-12-22 (A4 RBAC bootstrap and system roles)

- **Permission catalogue is code, not seed SQL.** The initial permissions, the system roles and their
  mappings live in `server/src/provisioning/`, are validated against the enums read from the Prisma
  client, and are written by `npm run provision:rbac`. No schema change was needed: `auth_permission`,
  `auth_role`, `auth_role_permission` and `auth_user_role_assignment` already carry the columns the
  catalogue uses, so seeding did not bend the schema.
- **Codes stay `resource.action`.** `module` groups the resource for reporting; it is not part of the
  code. The A3 route guards already require `resource.action`, and a second convention would mean two
  names for one capability.
- **System roles are catalogue-owned.** Five roles (`SYSTEM_ADMIN` 900, `HR_ADMIN` 700, `HR_MANAGER`
  600, `OPERATIONS_MANAGER` 500, `DEPARTMENT_MANAGER` 400), all `is_system = true`, each with a
  distinct priority so Q-11 holds by construction. `rbac.service.js` refuses to change a system
  role's permission mapping; provisioning never updates or deletes an existing row.
- **Drift is a conflict, not a repair.** Permission, role and mapping differences stop provisioning
  before the first write. Re-adding a mapping an administrator removed, or removing one they added,
  would overwrite their change, so A4 detects and reports instead of reconciling.
- **First administrator is a CLI boundary.** No route, no startup hook, no hardcoded credential, no
  second run: an existing `SYSTEM_ADMIN` account in any state blocks the command, which is audited.
  The account is created with `must_change_password = true` and exactly one `SYSTEM_ADMIN` assignment
  at `GLOBAL` scope.
- **Q-11, F-1 and F-2 are unchanged.** The catalogue's priorities make an equal-priority pair
  impossible, and the validator rejects one; the resolver, the scope containment rules and the
  priority-before-scope ordering are exactly as recorded above.


### Amendment - 2026-12-21 (A7 planning: attendance self-service authorization)

- **Exactly five system roles.** `SYSTEM_ADMIN`, `HR_ADMIN`, `HR_MANAGER`, `OPERATIONS_MANAGER` and
  `DEPARTMENT_MANAGER` remain the whole catalogue. No `EMPLOYEE` role is created, seeded,
  provisioned or referenced. This supersedes the earlier planning decision (BD-01) to introduce one.
- **Self-service authority is the user-to-employee relationship, not a grant.** An employee reaches
  their own attendance through `hr_employee.user_id` resolved from the verified session, in the same
  way A3 `requireSelf` treats ownership as the authority for a self resource. The route carries no
  employee identifier, so no client-supplied id can be substituted, and no permission code is
  required. `src/middleware/authorize.js` gains one guard, `requireOwnEmployee`, whose resolution
  lives in `src/authorization/employeeSelf.js`; `requirePermission`, `requireSelf` and
  `requireSelfOrPermission` are unchanged.
- **A missing or ambiguous link fails closed.** The guard requires exactly one live employee row
  (`deletedAt: null`) and answers `403 Forbidden` with no reason attached, logging the cause
  server-side. `uq_hr_employee_user_id_live` (D-18) already makes a second live record impossible, so
  a duplicate is treated as drifted data, not as a choice.
- **Administrative access is unchanged.** Attendance administration uses the A3 resolver and A5
  containment through `requirePermission(..., { PERMISSION_ONLY })` and `canAccessEmployee`, with
  new one-dot codes (`attendance.read`, `attendance.approve`, and the shift/schedule codes). The
  two-dot `attendance.record.read`/`attendance.record.approve` entries in `PLANNED_PERMISSIONS` are
  invalid under the A4 invariant and are to be replaced when the milestone is implemented.
- **Self-approval is a domain refusal, not a scope question.** The correction decision refuses when
  the reviewer is the requester or the employee whose record is corrected, whatever their role.
- **Audit is unchanged.** Attendance writes go through the A8 writer inside the caller's
  transaction; refusals are logged, not audited, exactly as A3 refusals are not audited today.
- **Planning only.** No schema, migration, permission, role or code change accompanies this
  amendment; the milestone plan is `docs/backend/ATTENDANCE_MANAGEMENT.md`.

### Amendment - 2026-12-21 (A7 decision package approved)

- **Attendance rules approved.** Seven statuses with `MISSING_PUNCH` distinct from `ABSENT`;
  automatic half-day at half of the scheduled minutes after the break; overnight shifts with
  `work_date` fixed to the shift's starting business date; audited administrative corrections with a
  self-edit prohibition; a 30-day self-service correction window
  (`ATTENDANCE_CORRECTION_WINDOW_DAYS`); seven-year retention with no purge job; administrative
  check-in/out on behalf deferred; uniform `403` for ownership failures and `409` for
  employment-state refusals; one live employee per user; corrections up to the termination date;
  server-generated punch timestamps with row locking, a unique `(employee_id, work_date)` key and
  immutable clock events; absence materialised only by explicit idempotent finalization, never by a
  scheduler and never by a `GET`.
- **`correction_status` has four values.** `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`. Approval
  and application commit in one transaction, so `APPLIED` would be a state no reader could observe;
  it is not introduced. The invariant is `APPROVED` ⇔ `applied_at` is populated. This supersedes the
  five-value list in `DATABASE_DATA_DICTIONARY.md`, which is corrected in the same change.
- **Administrative direct edit is an applied correction**, not a bypass: one row created already
  `APPROVED`, requester and reviewer both the acting administrator, `reviewed_at = applied_at =`
  transaction time, a required reason, and the record marked corrected. The acting administrator may
  not be the employee whose record it is.
- **RBAC totals for A7 are approved.** Nine new one-dot codes (`attendance.read`,
  `attendance.update`, `attendance.approve`, `shift.read`, `shift.create`, `shift.update`,
  `work_schedule.create`, `work_schedule.update`, `schedule.assign`). After implementation: 37
  permissions and 101 role-permission mappings (37 / 30 / 13 / 11 / 10). Five system roles; no
  `EMPLOYEE` role; self-service carries no permission. `attendance.create` is withheld while
  on-behalf entry is deferred, so no permission exists for a route that does not exist.
- **Phase 1 shipped only the authorization foundation.** `src/authorization/employeeSelf.js`
  resolves the single live employee for an authenticated user and reports its refusal reason to the
  server log; `requireOwnEmployee` in `src/middleware/authorize.js` attaches `req.selfEmployee` and
  refuses with the same bare `403` as every other authorization failure. No table, route, permission,
  role or mapping was added by phase 1. A1–A6 decisions are unchanged.

### Amendment - 2026-12-21 (A7.1 attendance database foundation)

- **Seven tables, four enums, one prepared migration.** `att_shift`, `att_work_schedule`,
  `att_work_schedule_day`, `att_schedule_assignment`, `att_attendance_record`, `att_clock_event`,
  `att_attendance_correction`; enums `AttendanceStatus` (seven approved values),
  `AttendanceSource` (WEB, MANUAL, SYSTEM), `ClockEventType` (CLOCK_IN, CLOCK_OUT) and
  `CorrectionStatus` (four approved values). Migration `20261222190000_attendance_foundation` is
  written and reviewed and, since 2026-12-21, **applied** to `systems_workforce_test`. No production
  database has been contacted.
- **Deferred columns are genuinely absent.** `policy_id`, `overtime_minutes`, `leave_application_id`,
  `weekly_off_days`, `half_day_minutes`, and the device/geolocation columns do not exist. A column
  that references a deferred table, or that restates a rule already computed from the shift, would be
  a second source of truth. The design document describes the full target; this milestone implements
  the approved subset, and the deviations are recorded in `docs/backend/ATTENDANCE_MANAGEMENT.md` §8.
- **Weeks are defined by day rows only.** `att_work_schedule_day` carries `is_working_day` and a
  nullable `shift_id` with a CHECK that they agree (`is_working_day = (shift_id IS NOT NULL)`), so a
  pattern cannot describe a working day without a shift or an off day with one.
- **Status is constrained by the punch count.** `chk_att_record_punch_count` requires two punches for
  PRESENT, LATE and HALF_DAY, exactly one for MISSING_PUNCH, and none for ABSENT, WEEKLY_OFF and
  HOLIDAY. This is the database half of BD-02/BD-03: a forgotten punch cannot be stored as absence.
- **The correction lifecycle is constraints, not convention.** `chk_att_correction_applied` makes
  `APPROVED` equivalent to `applied_at IS NOT NULL`; `chk_att_correction_review` makes a reviewer
  required for APPROVED and REJECTED and forbidden for CANCELLED; `chk_att_correction_reason` rejects
  a blank reason; `chk_att_correction_request` requires at least one requested change.
- **Assignment overlap is an exclusion constraint.** `ex_att_schedule_assignment_no_overlap` uses
  `daterange(effective_from, effective_to, '[)')`, matching the employment-history and contract
  constraints. `btree_gist`, installed by the init migration, is reused; the attendance migration
  installs no extension.
- **Clock events are append-only in the database.** A trigger raises on UPDATE and DELETE, and a
  statement-level trigger blocks TRUNCATE, so no future statement can rewrite the evidence behind a
  record (BD-13). The table has no `updated_at` for the same reason.
- **FK actions are deliberate.** Attendance and correction rows reference `hr_employee` and
  `att_attendance_record` with `RESTRICT`; schedule days cascade with their schedule; a deleted user
  sets `recorded_by_user_id` to null rather than destroying a punch.
- **The fake database now simulates these rules, and that is all it does.** `MODEL_CONSTRAINTS`,
  `MODEL_UNIQUE_KEYS` and `IMMUTABLE_MODELS` in `test/support/fakeDb.js` cover the rules a service can
  violate by writing in the wrong order. Foreign keys, index behaviour, collation, lock semantics and
  the trigger itself remain unverified until the migration runs on PostgreSQL.
