# Systems Workforce — Database Architecture

Status: **implemented for the core, organisation and HRMS slice**; the remaining modules are
design only. `server/prisma/schema.prisma` and `server/prisma/migrations/20261221120000_init` hold
the first slice. Companion documents:
`DATABASE_SCHEMA_DESIGN.md` (tables and fields), `DATABASE_ERD.md` (diagrams),
`DATABASE_DATA_DICTIONARY.md` (models, enums, business rules), `DATABASE_DECISIONS.md`
(decision records and open questions).

## 1. Scope

The design covers every domain named in the platform brief: organisation and HRMS, authentication
and access control, attendance and scheduling, leave, payroll, recruitment, performance, training,
the operational workforce and office services, cafeteria, IT helpdesk, assets, facilities, visitor
and workplace operations, AI assistance and reporting. It is a **schema design**, not an
implementation plan for application code.

## 2. Platform coverage

| Brief | Domain | Namespace | Tables |
| --- | --- | --- | --- |
| A | Organisation and HRMS | `org_`, `hr_` | 22 |
| B | Authentication and access control | `auth_` | 9 |
| C | Attendance and workforce scheduling | `att_` | 10 |
| D | Leave management | `leave_` | 8 |
| E | Payroll | `pay_` | 15 |
| F | Recruitment | `rec_` | 10 |
| G | Performance management | `perf_` | 6 |
| H | Training and development | `train_` | 8 |
| I | Operational workforce | `svc_` | 11 |
| J | Office services | `svc_` (shared with I) | — |
| K | Cafeteria | `cafe_` | 8 |
| L | IT helpdesk | `it_` | 7 |
| M | Asset management | `asset_` | 6 |
| N | Facilities management | `fac_`, `core_location` | 4 |
| O | Other office operations | `ops_` | 11 |
| P | AI and reporting | `ai_`, `rep_` | 9 |
| — | Shared core | `core_` | 14 |
| | **Total** | | **158** |

Office services (J) are modelled as categories of the operational service-request engine rather
than as seven parallel tables: tea and coffee, cleaning, bin emptying, package delivery, document
delivery, meeting-room setup and general assistance all share one lifecycle, one assignment model
and one SLA mechanism. This is the largest de-duplication in the design (D-15).

## 3. Architecture overview

One PostgreSQL database, one Prisma schema, a modular monolith on top of it.

```text
Express API (JavaScript, ES modules)
   │
   ├── modules/ (future)  hr · attendance · leave · payroll · recruitment · performance
   │                      training · services · cafeteria · it · assets · facilities
   │                      operations · ai · reporting
   │
   ├── core services      authorization · approval engine · audit · notifications
   │                      attachments · numbering · scheduling
   │
   └── Prisma Client (single instance, pg driver adapter)
            │
        PostgreSQL
```

Rules that keep the monolith modular:

1. A module owns its namespace and is the only writer of its tables.
2. Modules never write into another module's tables. Cross-module effects happen through an
   explicit service call inside one transaction, or through a notification/outbox row.
3. Shared concepts live in `core_*` and `org_*` and are referenced, never duplicated.
4. Every table has a single owning module, recorded in the data dictionary.

## 4. Design principles

1. **Referential integrity first.** Real foreign keys for every important relationship. No
   "soft" references stored in JSON.
2. **Explicit polymorphism is rare and registered.** Only three places accept a type/id pair:
   audit log, attachment links and approval subjects (section 11).
3. **History is data, not logs.** Employment, compensation, payroll and attendance keep
   effective-dated or append-only history rows; operational history is never overwritten.
4. **Transactional data is mutable while open, immutable once approved.** Payroll runs, payslips,
   approved leave and completed service requests follow a state machine with guarded transitions.
5. **Soft delete only where a user can undo or where law requires retention.** Financial and
   audit records are never deleted (section 12).
6. **Consistent naming.** `snake_case` tables with a domain prefix, `camelCase` Prisma models,
   `id` primary keys, `<model>_id` foreign keys, `*_at` for instants, `*_date` for business dates.
7. **Every query path that matters is indexed**, including partial indexes for hot subsets
   (`status = 'PENDING'`, `is_active`).
8. **Time is unambiguous.** Instants are `timestamptz` in UTC; business dates are `date`; the
   organisation timezone lives in `core_organization`.
9. **Money is exact.** `numeric`, never floating point, with an explicit currency.
10. **Authorization is data, not code comments.** Roles, permissions and scopes are rows; the
    API enforces them on every read and write (section 13).
11. **Sensitive data is marked at the column level**, encrypted where the value is a secret and
    audited where reading it is itself an event.
12. **The AI is a client, never an approver.** No AI table grants authority over payroll, leave,
    grievances or employment actions (section 14).

## 5. Naming conventions

| Item | Convention | Example |
| --- | --- | --- |
| Prisma model | `PascalCase`, singular | `EmployeeDocument` |
| Table | `snake_case`, domain prefix, `@@map` | `hr_employee_document` |
| Primary key | `id` (uuid v7) | |
| Foreign key | `<model>_id` | `department_id` |
| Instant | `*_at` `timestamptz` | `submitted_at` |
| Business date | `*_date` `date` | `work_date` |
| Boolean | `is_*`, `has_*`, `requires_*`, `allow_*` | `is_active` |
| Enum type | `PascalCase`, values `UPPER_SNAKE` | `LeaveApplicationStatus.APPROVED` |
| Index | `ix_<table>_<cols>` | `ix_it_ticket_status_sla_due_at` |
| Unique | `uq_<table>_<cols>` | `uq_pay_payslip_run_employee` |
| Check | `ck_<table>_<rule>` | `ck_pay_payroll_run_approver_not_calculator` |
| Exclusion | `ex_<table>_<rule>` | `ex_hr_employment_history_no_overlap` |
| Foreign key | `fk_<table>_<column>` | `fk_hr_employee_department_id` |

Table names repeat the domain once and drop the redundant domain word from the model name, so
`AttendanceClockEvent` maps to `att_clock_event` and `CafeteriaMenuItem` maps to `cafe_menu_item`.
Prisma generates constraint names for declared indexes; the raw-SQL objects above will use these
explicit names so migrations stay reviewable.

## 6. Type conventions

| Concept | Type | Reason |
| --- | --- | --- |
| Primary key | `uuid` v7 | Time-ordered, safe to expose, no sequence contention |
| Human document number | `varchar` + unique index | `EMP-000123`, `TKT-2026-0001`; generated by a numbering service |
| Instant | `timestamptz(6)` | Cross-timezone correctness |
| Business date | `date` | Leave days, pay periods, work dates must not shift with time zones |
| Money | `numeric(14,2)` (totals `numeric(16,2)`) | Exact arithmetic |
| Currency | `char(3)` ISO 4217 | |
| Percentage | `numeric(5,2)` or `numeric(6,3)` | Rates and weights |
| Short enum-like lookup | PostgreSQL enum | Statuses that the code switches on |
| Org-configurable lookup | Table (`org_employment_type`, `leave_type`, …) | HR edits without a deploy |
| Long text | `text` | Descriptions, findings, feedback |
| Structured attributes | `jsonb`, restricted | See section 10 |
| Secret | `bytea` ciphertext | Application-level AES-256-GCM; never plaintext |

## 7. Identity model

Seven concepts stay separate, as required.

| Concept | Table | Answers | Example |
| --- | --- | --- | --- |
| User account | `auth_user` | Who can log in | `a.hassan@systems.example` |
| Employee | `hr_employee` | Who is employed | Employee `EMP-0412` |
| Designation | `org_designation` | What the job is | `Senior Software Engineer`, grade 4 |
| Position | `org_position` | Which approved slot | `ENG-SE-07` in Engineering |
| Employment type | `org_employment_type` | On what terms | `PERMANENT` |
| Employment status | `org_employment_status` | In what state | `CONFIRMED` |
| Role / permission | `auth_role`, `auth_permission` | What may be done | `PAYROLL_OFFICER`, `payroll.run.approve` |

Operational staff — office boys, sweepers, café and facilities staff — are ordinary employees with
`employee_category = OPERATIONAL` who receive work through `svc_assignment` rather than raising
requests (D-17).

Relationships: an employee optionally has one user account (`hr_employee.user_id`, unique,
nullable). A user without an employee row is a system administrator or service account. An
employee without a user row is a worker who never logs in — common for operational staff. Roles
are granted to users, never to employees, and carry an organisational scope.

### 7.1 Session and credential policy

Authentication is server-side and stateful (decision D-19). Sessions live in `auth_session`; only
the hash of the identifier is stored, so a database read never yields a usable credential.

| Property | Value |
| --- | --- |
| Session identifier | Opaque, generated by the server from a cryptographically secure random source |
| Stored form | SHA-256 hexadecimal hash only (`auth_session.token_hash`, `CHAR(64)`, unique) |
| Absolute lifetime | 12 hours from `issued_at` |
| Idle lifetime | 30 minutes from `last_seen_at` |
| Revocation | `revoked_at` plus `revoke_reason`; a revoked row is never deleted |
| Concurrent sessions | Allowed; a user may hold several rows |

Logout revokes the current session immediately. Logout-all revokes every active session belonging
to the user. A password change revokes every existing session. Both lifetimes are service-level
checks: no column and no constraint can express "12 hours from issue and 30 minutes since last
seen", so the session service owns them.

Password reset is administrator-controlled in the initial release. An administrator initiates the
reset; it sets `must_change_password = true`, revokes every existing session, and is audited. Both
session lifetimes and the reset rule are implemented in `server/src/services/session.service.js` and
`server/src/services/auth.service.js` (A2). The
user must change the password before any other authenticated endpoint is available. Self-service
email reset is deferred until an approved email delivery service and workflow exist, so no
reset-token table is modelled: the approved workflow issues no token.

Passwords are Argon2id (BR-08) with a minimum length of 15 characters. Spaces and long passphrases
are permitted, composition rules are not imposed, and passwords do not expire routinely. A
compromised-password blocklist is required before production and does not exist yet; reuse history
is deferred.

`must_change_password = true` blocks every authenticated endpoint except password change and logout.
`SERVICE_ACCOUNT` may not log in interactively until a dedicated machine-credential mechanism
exists. `SYSTEM_ADMIN` authenticates through the normal interactive system. AI actors never hold a
user principal and never receive a permission that can approve a sensitive action.

`auth_user_access_restriction` is deferred to a security-hardening milestone, so BR-12 is designed
but **not enforced**: no IP, time, module or location restriction is applied to any request today.

## 8. Organisation structure

- `core_organization` is a single row. `core_branch` sits below it.
- `org_department` is a tree by adjacency list (`parent_department_id`) with a validated maximum
  depth of 6. Recursive CTEs serve hierarchy queries; a closure table was rejected as premature
  (decision D-02).
- `org_position.reports_to_position_id` describes the structural reporting line; a position also
  belongs to a department and points at a designation.
- `hr_employee.manager_employee_id` describes the person-to-person reporting line and is the one
  used for approvals. The two can differ (an acting manager, a vacant position).
- `hr_employee.department_id` and `hr_employee.branch_id` are denormalised mirrors of the current
  position for fast scoping, maintained by the transfer service (decision D-08).

## 9. Multi-tenancy

**Decision: single organisation, not multi-tenant (D-01).** `core_organization` holds one row for Systems
Limited. No table carries a tenant discriminator.

Reasoning: the brief describes one company's HRMS and office operations, with branches, not
separate customers. Adding `organization_id` to 158 tables would cost every index, every unique
constraint and every query for a requirement nobody stated, and it invites the worst outcome — a
half-scoped schema where one forgotten `WHERE` leaks another tenant's payroll.

What keeps the door open: `core_organization` and `core_branch` exist as real rows, so a future
multi-tenant version can add `organization_id` to structural tables and backfill from the single
row. That migration is mechanical but non-trivial; it is listed as open question Q-01.

## 10. JSONB policy

JSONB is used in exactly six places, each for genuinely unstructured data:

| Table | Column | Content | Why not relational |
| --- | --- | --- | --- |
| `core_audit_log` | `before_data`, `after_data` | Changed column values | Arbitrary per entity |
| `core_notification` | `payload` | Template variables | Presentation data, no relationships |
| `svc_request` | `details` | Category-specific attributes (package sender, tracking number) | Would otherwise need 7 sparse tables |
| `ai_message`, `ai_workflow_execution`, `ai_action_audit` | tool payloads, input/output, redacted args | Model traffic | External, unstable shape |
| `rep_report_definition` | `query_definition`, `parameter_schema` | Declarative report definition | Interpreted by the reporting service |
| `rep_report_execution` | `parameters` | Values used for one run | Snapshot of user input |

Never stored in JSONB: relationships, statuses, money, dates that are queried, permissions,
approval decisions. `svc_request.details` is the only business-facing case and is documented per
category in the data dictionary.

## 11. Controlled polymorphism register

Three tables accept `(entity_type, entity_id)`. They are the only ones allowed to.

| Table | Why | Integrity control |
| --- | --- | --- |
| `core_audit_log` | Must record changes to any table without 158 FKs | Enum-constrained type; no FK; audit is write-once |
| `core_attachment_link` | Files attach to a dozen entities | Enum-constrained type; owning service verifies existence; orphan sweep job |
| `core_approval_request` | One workflow engine for every module | Enum-constrained `subject_type`; subject row holds `approval_request_id` FK back |

Every other relationship is an explicit foreign key. Approval subjects are the important case: the
subject table (e.g. `leave_application`) carries `approval_request_id`, so the FK exists in the
direction the application actually queries.

## 12. Audit, history and deletion

Three distinct mechanisms, deliberately not merged (D-10):

| Mechanism | Tables | Purpose | Mutability |
| --- | --- | --- | --- |
| Audit trail | `core_audit_log`, `ai_action_audit` | Who did what, when, from where | Append-only |
| Business history | `hr_employment_history`, `pay_employee_compensation`, `pay_payslip`, `att_clock_event`, `leave_accrual`, `asset_history`, `cafe_stock_movement` | The business truth over time | Append-only / effective-dated |
| Status history | `*_status_history`, `rec_application_stage_history` | Timeline of a workflow | Append-only |

Append-only enforcement lives in the database, not only in the service layer: `core_audit_log`
carries a trigger that rejects every `UPDATE` and `DELETE`, and `hr_employment_history` carries a
trigger that rejects `DELETE` and permits only the one `UPDATE` that closes an open period (BR-04).

Audit payloads are redacted before they are written. `core_audit_log.before_data` and `after_data`
are immutable, so a secret that reaches them can never be removed: every writer passes its payload
through `server/src/utils/auditRedaction.js`, which returns a deep copy with credentials and
sensitive identifiers replaced by `***` (BR-56). The rule set is centralised so the whole
application redacts the same keys, and it is covered by unit tests.

**Enforcement status:** `server/src/services/audit.service.js` is the single writer for
`core_audit_log`, and it calls `redactForAudit` unconditionally on both payloads, so every event
written through it is redacted. Nothing calls the service yet: authentication, RBAC and the business
workflows do not exist. Redaction is therefore guaranteed for the service, not yet for the running
system, and no module other than the service may insert into `core_audit_log`.

Audited events: authentication, permission and role changes, employee and contract changes, salary
and bank changes, payroll calculation and approval, leave decisions, transfers, terminations,
grievance actions, asset assignment, AI actions and every read of a sensitive field.

Soft delete (`deleted_at`) is allowed only on: `core_location`, `org_department`, `hr_employee`,
`hr_employee_document`, `auth_user`, `rec_candidate`, `cafe_food_item`, `asset`, `ops_visitor`,
`ops_announcement`, `ops_grievance`, `it_ticket_comment`, `ops_grievance_comment`,
`ai_conversation`, `core_attachment`. Unique constraints on those tables follow the identifier's
role (D-18): identifiers that appear in historical records stay permanently unique after soft
deletion, while reusable contact and account identifiers become partial indexes
(`WHERE deleted_at IS NULL`) so a corrected or rehired record can reuse them.
`DATABASE_SCHEMA_DESIGN.md` section 0 lists the classification.

Never deleted: payroll runs, payslips, payslip lines, audit rows, approval actions, clock events,
stock movements, asset history. Retention and archival are open question Q-05.

## 13. Authorization and organisational scope

Authorization is data:

```text
auth_user ──< auth_user_role_assignment >── auth_role ──< auth_role_permission >── auth_permission
                     │
                     └── scope: GLOBAL | BRANCH | DEPARTMENT | LOCATION | SELF
```

- A permission code is `resource.action` (`payroll.run.approve`, `ticket.assign`).
- A role is a named bundle. When several roles grant the same permission, the role with the
  highest `auth_role.priority` wins: a higher value takes precedence over a lower value, and `100`
  is the baseline. A role that must outrank the baseline takes a higher number; a role that must
  yield takes a lower one. The winning role determines the effective grant and its scope, and a
  lower-priority grant can neither broaden nor override it. When the winning role is assigned at
  several scopes, the narrowest applies. Approval rights require an explicit grant regardless of
  priority.
- A role assignment carries one scope. A department-scoped `HR_MANAGER` sees only that department;
  a `GLOBAL` grant sees everything.
- The API evaluates **permission + scope + record ownership** on every request. Scope columns are
  real FKs, so "which departments may this user see" is a query, not a string match.

### 13.1 Role-assignment validity and duplicate grants

An assignment is in force only when all three conditions hold:

- `is_active = true` — administrative enablement;
- `now() >= effective_from`;
- `effective_to IS NULL OR now() < effective_to`.

Effective periods are half-open `[effective_from, effective_to)`, so one assignment may end on the
day its successor begins. The window is authoritative for time validity and `is_active` is the
administrative switch; both must pass. Disabling an assignment does not shorten its window, and an
elapsed window does not clear `is_active`. Neither column is derived from the other.

Duplicate grants are prevented in the database. Five partial exclusion constraints, one per scope
type, reject a second in-force assignment with the same user, role and exact scope whose time range
overlaps. One constraint per scope type is deliberate: a single constraint would have to fold three
nullable scope columns into a sentinel value, and no sentinel UUID can be proven collision-free.
Inside each predicate the scope columns are pinned by the one-scope CHECK, so plain equality is
sound, and `GLOBAL` and `SELF` grants — which carry no scope column — are compared on user, role
and time alone.

### 13.2 Permission resolution

For a permission code on a request, resolution is:

1. Collect every in-force assignment (section 13.1) whose role grants the permission.
2. If none exists, the permission is not held. Approval permissions are never implied by another
   permission or by seniority.
3. Otherwise the highest-priority role among them wins. Lower-priority grants do not widen, narrow
   or otherwise modify the winning grant.
4. The effective scope is the narrowest scope at which the winning role is assigned.
5. Scope is then applied to the record: `GLOBAL` reaches everything, `BRANCH`, `DEPARTMENT` and
   `LOCATION` reach their subtree, and `SELF` reaches only the user's own records.

**Equal priorities are a configuration error.** Confirmed 2026-12-21 (Q-11). The higher numeric
`auth_role.priority` wins. Two roles that can grant the same permission must carry distinct
priorities, and configuration that would create an equal-priority conflict is rejected before it is
stored. If an equal-priority conflict is nevertheless encountered at runtime, resolution fails
closed: the permission is denied. No implicit tie-breaker exists, and no result may depend on
database row order.

**Higher priority narrows, it does not widen (F-1, confirmed 2026-12-22).** Priority is resolved
before scope, so the winning role's scope is the effective one and every lower-priority grant is
discarded rather than merged with it. Role A granting a permission at `GLOBAL` with priority 100 and
role B granting the same permission at `DEPARTMENT` with priority 200 leave the permission
restricted to that department: B wins on priority, and A's `GLOBAL` assignment can neither broaden
nor override it. The reverse is impossible for the same reason — a lower-priority scoped grant
cannot narrow a higher-priority broad one. This is the ordering steps 3 to 5 already imply.

### 13.3 Scope comparison

`BRANCH`, `DEPARTMENT` and `LOCATION` are not universally ordered (F-2, confirmed 2026-12-21). A
location need not sit inside the assigned branch, and a department can span locations, so the order
of the `ScopeType` enum cannot stand in for containment.

- Containment is established from the actual organisational relationships: the branch of a
  department, the branch and department of a location, and the parent links of the location and
  department trees.
- `GLOBAL` reaches everything. `SELF` reaches only the user's own records.
- When containment between two scopes cannot be established safely, authorization denies the
  request rather than assuming one scope contains the other.
- Incomparable scopes are never combined into a broader permission. Two unrelated grants stay two
  separate grants.

Relationships that require strict authorization regardless of role:

| Relationship | Rule |
| --- | --- |
| `pay_payslip`, `pay_payslip_line`, `pay_employee_compensation`, `hr_employee_payroll_profile` | `payroll.*` permission plus scope; employee sees only own payslips |
| `ops_grievance`, `ops_grievance_comment` | Explicit case membership; never visible to the subject of the complaint |
| `perf_review`, `perf_feedback` | Reviewee, reviewer, management chain, HR |
| `rec_candidate`, `rec_interview_evaluation`, `rec_job_offer` | Recruitment roles only |
| `hr_employee_document` where `is_confidential` | HR roles only; signed URL, audited download |
| `core_audit_log` | Read-only, `audit.read`, never exposed to AI |
| `auth_user`, `auth_session`, `auth_password_reset_token` | Security administrators only |

### 13.4 Implementation (Milestone A3)

The rules above are implemented in `server/src/services/authorization.service.js` (resolution and
scope containment), `server/src/middleware/authorize.js` (route guards) and
`server/src/services/rbac.service.js` (configuration changes, which reject an equal-priority grant
before it is stored). The permission table for the reference-data routes and the list of known
limitations are in `docs/backend/BACKEND_FOUNDATION.md`. This section records no new decision; it
points at where the existing ones live.

## 14. AI guardrails in the schema

- `ai_action_policy` is the server-side allow-list. Approval actions are seeded `is_allowed =
  false`, so a model that decides to approve a leave request produces a blocked audit row, not a
  state change.
- `ai_workflow_execution.requires_human_approval` plus `approval_request_id` model the only legal
  path for a consequential action: the AI prepares it, a human decides.
- `ai_action_audit` records every attempt with the permission that was checked and the outcome.
- `core_audit_log.ai_execution_id` links a human-visible audit row back to the AI run that caused
  it.
- No AI table can write payroll, leave, grievance or employment state directly: those tables have
  no AI-owned columns, and their transitions are guarded by human-approval FKs.

## 15. Shared location model

One `core_location` tree replaces separate building/floor/room tables:

```text
SITE (address, geofence centre)
└── BUILDING
    ├── FLOOR
    │   ├── ROOM (capacity, bookable)
    │   └── ZONE (open area, pantry, washroom cluster)
    ├── PARKING_BAY
    └── DESK
```

Consumers: attendance geofencing (`att_clock_event.location_id`), service requests
(`svc_request.location_id`), facilities (`fac_maintenance_request.location_id`), assets
(`asset.current_location_id`), visitors (`ops_visitor_visit.location_id`), room bookings
(`ops_meeting_room_booking.location_id`), parking (`ops_parking_allocation.parking_bay_location_id`),
cafeteria delivery (`cafe_order.location_id`), interviews and training sessions.

Benefits: one tree to maintain, one permission scope (`LOCATION`), one way to answer "what happens
in this room". Cost: room-specific columns (`capacity`, `is_bookable`) are nullable on the table
that holds every location type. That is a deliberate, small trade (decision D-04).

## 16. Attachments and notifications

- Files: `core_attachment` stores metadata and a storage key; bytes live in object storage.
  `core_attachment_link` attaches a file to one or many entities. `is_confidential` drives signed
  URLs and download auditing.
- Notifications (D-16): `core_notification` is both outbox and delivery log, keyed by
  `notification_code` so templates are code, not data. `core_notification_preference` lets a user
  mute a channel. Delivery is asynchronous; `status = 'PENDING'` is the worker's queue.

## 17. Transactions and integrity

| Concern | Mechanism |
| --- | --- |
| Multi-row state change (approve leave → update balance → write history → notify) | One Prisma `$transaction` |
| Double booking a room | PostgreSQL exclusion constraint on `(location_id, tstzrange)` |
| Overlapping salary or employment periods | Exclusion constraint per employee on `daterange` |
| Duplicate in-force role grants | Five partial exclusion constraints, one per scope type, on `(user_id, role_id, scope, tstzrange)` |
| Editing closed employment history | Trigger rejecting `DELETE` and every `UPDATE` except closing `effective_to` (BR-04) |
| Two active asset assignments | Partial unique index `WHERE status = 'ACTIVE'` |
| One open approval per subject | Partial unique index on `(subject_type, subject_id)` |
| Payroll approver equal to calculator | CHECK constraint |
| Immutable approved payroll | Trigger blocking UPDATE/DELETE on approved payslips and lines |
| Immutable clock events | Trigger blocking UPDATE/DELETE |
| Stock level drift | Trigger maintaining `current_stock` from movements; nightly reconciliation job |
| Human-readable numbers | Numbering service inside the same transaction; unique index as backstop |

## 18. Indexing strategy

- Every foreign-key column carries an index whose leading column is that foreign key. Prisma does
  not create these automatically on PostgreSQL, so they are declared explicitly; the Core and HR
  slice covers 91 of 91.
- A composite index satisfies the rule when the foreign key leads it. A partial index never does:
  PostgreSQL cannot use a partial index for the referential-integrity check it runs when a parent
  row is deleted or updated, so `hr_employee.user_id` keeps both the partial unique index
  (live-only uniqueness) and a plain index (foreign-key coverage).
- Composite indexes follow query shape: `(status, sla_due_at)` for SLA sweeps,
  `(employee_id, work_date DESC)` for history screens, `(recipient_user_id, status, created_at DESC)`
  for inboxes.
- Partial indexes for hot subsets: pending approvals, active assignments, open tickets, escalated
  requests, unexpired certificates.
- `core_audit_log.occurred_at` gets a BRIN index; the table is partitioned monthly.
- Trigram (`pg_trgm`) indexes on `hr_employee` name fields and `core_vendor.name` for search, if
  search becomes a real requirement (Q-06).
- No index on low-cardinality booleans alone, except as part of a partial predicate.

## 19. Sensitive data, retention and classification

| Class | Examples | Controls |
| --- | --- | --- |
| Secret | password hashes, MFA secrets, reset and session tokens | Hashed or encrypted; never logged; never in audit diffs |
| Financial-personal | bank account, IBAN, tax identifiers, salary, payslips | `bytea` encryption for identifiers; `payroll.*` permissions; read audited |
| Identity-personal | national ID, date of birth, personal contact, visitor ID | Masked in lists; audited read; restricted export |
| Case-confidential | grievances, investigations, exit interviews | Case membership only; excluded from AI and reports |
| Operational | tickets, service requests, bookings | Standard authenticated access with scope |
| Public-internal | announcements, recognition | Authenticated read |

Retention: payroll and audit rows are kept for the statutory period defined by Finance
(Q-05); candidate records are purged or anonymised on request; attachment binaries are purged when
the metadata row is soft-deleted and the grace period passes.

### 19.1 Encrypted columns and key management

Sensitive identifiers are never stored in plaintext. They live in `bytea` columns and are encrypted
with AES-256-GCM by the application before the value reaches the database:

| Table | Column | Content |
| --- | --- | --- |
| `core_organization` | `tax_identifier` | Company tax identifier |
| `core_vendor` | `tax_identifier` | Third-party tax identifier |
| `hr_employee_payroll_profile` | `account_number_encrypted`, `iban_encrypted`, `tax_identifier_encrypted`, `social_security_number_encrypted` | Bank and tax identifiers |
| `auth_user` | `mfa_secret_encrypted` | TOTP secret |

Rules:

- Encryption and decryption happen in the service that owns the field. The database holds no key,
  and no key material appears in a table, a migration, a seed or the repository.
- The key is supplied by the environment or a secret manager, one key per environment. It is never
  logged, echoed in a shell, or committed.
- Ciphertext is bound to its row where the algorithm allows it (additional authenticated data =
  table and column), so a value cannot be moved between rows unnoticed.
- Key rotation re-encrypts on read: the ciphertext envelope records the key version, and a
  background pass rewrites rows under the new key.
- Plaintext never reaches logs, audit rows, exports or error messages. An audit diff records the
  field name and `***`, never the value (BR-61).
- Reads of these columns are audited as `VIEW_SENSITIVE` (section 13).
- A lost key means lost data, so the key is backed up separately from the database backup.

This design specifies the contract; it implements no encryption itself.

## 20. Known circular dependencies and integrity risks

Circular references, all resolved with nullable columns and a documented write order:

| Cycle | Resolution |
| --- | --- |
| `hr_employee.department_id` ↔ `org_department.head_employee_id` | Both nullable; hire first, then set the head |
| `hr_employee.user_id` ↔ `auth_user` | Only one direction (`hr_employee.user_id`) |
| `svc_request.meeting_room_booking_id` ↔ `ops_meeting_room_booking.setup_service_request_id` | Both nullable; booking created first, request linked after |
| `leave_application.approval_request_id` ↔ `core_approval_request.subject_id` | Subject saved as DRAFT, approval created, subject updated in the same transaction |
| `asset_assignment.reassigned_from_assignment_id` (self) | Nullable self-FK |
| `perf_goal.parent_goal_id`, `org_department.parent_department_id`, `org_position.reports_to_position_id` | Nullable self-FK with cycle checks in the service |

Integrity risks that the schema alone cannot prevent:

1. `hr_employee.department_id` drifting from `org_position.department_id` — mitigated by a single
   transfer service plus a nightly consistency query.
2. `leave_balance` counters drifting from the accrual ledger — the ledger is authoritative; the
   balance is recomputable (D-12).
3. `svc_staff_capacity.current_active_requests` drifting under concurrency — updated inside the
   assignment transaction with row locks.
4. `asset.current_custodian_employee_id` drifting from the active assignment — updated only by the
   assignment service; reconciliation query included in the design.
5. `pay_payslip` snapshot columns going stale — they are snapshots by design, never refreshed.
6. Orphaned `core_attachment_link` rows after a hard delete — prevented by soft delete plus a sweep.

## 21. Deliberate exclusions and assumptions

Not modelled in this milestone, because the brief does not require them:

- Loans and advances as a first-class product (only `pay_employee_deduction` with type
  `LOAN_INSTALLMENT`), no amortisation schedule. Assumption A-01.
- Benefits, insurance, gratuity and end-of-service calculation tables. Assumption A-02.
- Multi-currency payroll runs per employee; one currency per run is assumed (A-03).
- Biometric device registry (only `att_clock_event.device_identifier`). Assumption A-04.
- Supplier purchase orders and cafeteria procurement (vendors exist; POs do not). Assumption A-05.
- Full-text knowledge base for the AI assistant. Assumption A-06.
- Workflow designer UI; workflows are seeded rows. Assumption A-07.

## 22. Referential-action policy

Every foreign key declares one of four actions. The choice follows the meaning of the
relationship, never convenience.

| Action | Use when | Example |
| --- | --- | --- |
| `CASCADE` | The child has no life of its own: it exists only as part of the parent. | `auth_role_permission` when a role is deleted; `hr_employee_address` when an employee row is purged |
| `RESTRICT` | The child is historical, financial, legal or independently meaningful. Deleting the parent must fail rather than destroy evidence. | `hr_contract.employee_id`, `hr_employee.department_id` |
| `SET NULL` | The relationship is optional and the child must survive the parent's disappearance. | `hr_employee.user_id` when an account is removed; `core_audit_log.actor_user_id` |
| `NO ACTION` | The pair must be resolved together, because the two rows reference each other or the service controls the deletion order. | `core_branch.address_location_id` against `core_location.branch_id` |

Rules:

1. **Employee hard deletion is prohibited as a normal business operation.** An employee leaves
   through termination (`termination_date`, a terminal `EmploymentStatus`) and offboarding, never
   through `DELETE`. Contracts, documents, payroll rows and employment history are legal evidence
   (BR-05, D-07). The `CASCADE` edges that start at `hr_employee` exist as a safety net for a
   controlled purge, not as a supported path; such a purge would be a reviewed, audited migration
   with its own approval.
2. A parent row referenced by a `RESTRICT` edge cannot be deleted while the child exists. Services
   delete in dependency order inside one transaction.
3. `SET NULL` may only be used where "no reference" is a real business state, so the child stays
   valid after the parent disappears.
4. Append-only tables (section 12) are never deleted by their parent. An edge into
   `core_audit_log`, `hr_employment_history`, `core_approval_action` or a payroll table must be
   `RESTRICT`.
5. Actions are declared in the Prisma schema, so every change appears in the migration and can be
   reviewed.

Current distribution in the Core and HR slice: 46 `RESTRICT`, 28 `SET NULL`, 16 `CASCADE`,
1 `NO ACTION`, across 91 foreign keys.

### 22.1 Evidence-bearing edges are `RESTRICT` (F-01)

The conflicts recorded in the first review are resolved. Seven edges moved from `CASCADE` to
`RESTRICT`, so deleting the parent now fails instead of destroying evidence:

| Edge | Why it is evidence |
| --- | --- |
| `core_approval_action.approval_request_id` | The approval decision trail is append-only (rule 4) |
| `hr_employee_document.employee_id` | Legal documents held against the employment record |
| `hr_employee_payroll_profile.employee_id` | Bank and tax identifiers for paid work |
| `hr_offboarding_case.employee_id` | The exit record itself |
| `hr_exit_interview.offboarding_case_id` | Confidential interview content |
| `hr_exit_clearance_item.offboarding_case_id` | Proof that assets and access were returned |
| `hr_offboarding_task.offboarding_case_id` | The completed exit checklist |

The `CASCADE` edges that remain from `hr_employee` are operational only — address, emergency
contact, onboarding case and onboarding task — and carry no evidentiary value.

Rule 1 is unchanged and is now enforced by the schema rather than by convention: an employee is
never deleted as a business operation. Departure is termination plus offboarding, and the evidence
rows stay. A controlled purge, if one is ever authorised, must first clear these children in
dependency order inside one reviewed, audited transaction.

### 22.2 Update actions (F-04)

Every foreign key in the slice uses `ON UPDATE CASCADE`, including
`core_branch.address_location_id`, which previously declared `NO ACTION`. Primary keys are UUIDv7
and never change, so the action is inert in practice; it is standardised so a future key change
cannot silently fail on one edge and cascade on the others.

The single `NO ACTION` that remains is on **delete**, where it is deliberate:
`core_branch.address_location_id` and `core_location.branch_id` are a pair the service resolves
together, so the branch reference must be cleared explicitly before its address location is
deleted.
