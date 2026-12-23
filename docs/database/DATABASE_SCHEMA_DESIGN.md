# Systems Workforce — Database Schema Design

Status: **implemented for the core, organisation and HRMS slice**. Parts 1-3 and the five identity
tables they reference exist in `server/prisma/schema.prisma` with the matching initial migration
`server/prisma/migrations/20261221120000_init`. Parts 4-17 remain design only.

Companion documents: `DATABASE_ARCHITECTURE.md`, `DATABASE_ERD.md`,
`DATABASE_DATA_DICTIONARY.md`, `DATABASE_DECISIONS.md`.

## 0. Reading conventions

Every table is a Prisma model with a mapped `snake_case` table name. These columns are present
on every table and are not repeated below:

| Column | Type | Rule |
| --- | --- | --- |
| `id` | `uuid` | Primary key, UUIDv7 (`@default(uuid(7))`) |
| `created_at` | `timestamptz(6)` | `@default(now())` |
| `updated_at` | `timestamptz(6)` | `@updatedAt` |

Field-list conventions: `?` means nullable; `FK → x` is a foreign key to `x.id`; `UQ` unique;
`IX` indexed; `enum` values are in the data dictionary; money is `numeric(14,2)` plus a
`currency char(3)` column where several currencies are possible; `date` is a business date,
`timestamptz` an instant in UTC. PostgreSQL objects Prisma cannot express (partial unique
indexes, CHECK constraints, exclusion constraints, triggers) are marked **raw SQL**.

Every foreign-key column carries an index whose leading column is that foreign key (architecture
section 18). Composite indexes are added where the query shape justifies them; a partial index
never substitutes for foreign-key coverage, because PostgreSQL cannot use it for referential
integrity checks.

### Uniqueness classes

A unique column on a table that carries `deleted_at` is either **permanent** or **live-only**
(D-18). Permanent identifiers stay unique even after the row is soft-deleted, because they appear
in historical records, exports and integrations. Live-only identifiers are enforced with a partial
unique index on `deleted_at IS NULL`, so a corrected or rehired record can reuse them.

| Column | Class |
| --- | --- |
| `hr_employee.employee_number` | permanent |
| `hr_employee.work_email` | live-only |
| `hr_employee.user_id` | live-only |
| `core_location.code` | permanent |
| `org_department.code` | permanent |
| `core_attachment.storage_key` | permanent |
| `core_organization.registration_number` | permanent (the table has no `deleted_at`) |

`auth_user.email` and `auth_user.username` were already live-only.

---

# Part 1 — Core (`core_`)

Cross-cutting entities shared by every module. No module may duplicate these.

### `core_organization`
Single row describing Systems Limited; root of company structure.
Fields: `legal_name varchar(200)`, `display_name varchar(120)`, `registration_number? varchar(64)`,
`tax_identifier? bytea` (ciphertext, architecture section 19.1), `default_currency char(3)` (no default; supplied at provisioning),
`timezone varchar(64)`,
`fiscal_year_start_month smallint`, `logo_attachment_id? FK → core_attachment`, `is_active bool`.
Keys: UQ(`registration_number`) permanent - a legal identifier that is never reused, and the
table has no `deleted_at`. Rule: exactly one active row, enforced by a raw SQL partial unique index
on `is_active`.

### `core_branch`
Company unit above departments: head office, plant, regional office.
Fields: `organization_id FK → core_organization`, `code varchar(24)` UQ, `name varchar(120)`,
`branch_type enum BranchType`, `address_location_id? FK → core_location`, `timezone? varchar(64)`,
`cost_center_code? varchar(32)`, `is_active bool`.
Keys: UQ(`code`); IX(`organization_id`).

### `core_location`
Single hierarchical location tree shared by attendance, services, facilities, assets, visitors,
bookings and parking.
Fields: `code varchar(32)` UQ (permanent), `name varchar(120)`, `location_type enum LocationType`
(SITE, BUILDING, FLOOR, ROOM, ZONE, PARKING_BAY, DESK), `parent_location_id? FK → core_location`,
`branch_id? FK → core_branch`, `floor_number? smallint`, `capacity? integer`, `is_bookable bool`,
address fields for SITE rows (`address_line1?`, `address_line2?`, `city?`, `state?`,
`postal_code?`, `country?`), `latitude? numeric(9,6)`, `longitude? numeric(9,6)`, `is_active bool`,
`deleted_at? timestamptz`.
Keys: IX(`parent_location_id`), IX(`branch_id, location_type`), IX(`location_type`) where active.
Raw SQL: CHECK `parent_location_id <> id`. Hierarchy reads use recursive CTEs. A
`core_location_path` view is not part of this milestone: it will be specified only when a
reporting or breadcrumb requirement defines its columns and its treatment of soft-deleted
ancestors.

### `core_vendor`
External suppliers and contractors, reused by assets, facilities and cafeteria.
Fields: `code varchar(24)` UQ, `name varchar(160)`, `vendor_category enum VendorCategory`,
`contact_name? varchar(120)`, `contact_phone? varchar(32)`, `contact_email? varchar(160)`,
`tax_identifier? bytea` (ciphertext, architecture section 19.1), `address? varchar(300)`, `contract_expiry_date? date`,
`is_active bool`.
Keys: IX(`vendor_category`) where active.

### `core_attachment`
File metadata; bytes live in object storage, never in PostgreSQL.
Fields: `storage_provider enum StorageProvider`, `storage_key varchar(512)` UQ (permanent),
`original_filename varchar(255)`, `mime_type varchar(127)`, `size_bytes bigint`,
`checksum_sha256 char(64)`, `uploaded_by_user_id? FK → auth_user`, `is_confidential bool`,
`deleted_at? timestamptz`.
Keys: UQ(`storage_key`); IX(`checksum_sha256`); IX(`uploaded_by_user_id`). Raw SQL: CHECK `size_bytes > 0`.

### `core_attachment_link`
Attaches a file to any entity. Controlled polymorphism (decision D-11).
Fields: `attachment_id FK → core_attachment`, `entity_type enum AttachmentEntityType`,
`entity_id uuid`, `linked_by_user_id? FK → auth_user`.
Keys: UQ(`attachment_id, entity_type, entity_id`); IX(`entity_type, entity_id`). No FK on
`entity_id` by design; the owning service enforces existence.

### `core_notification`
Outbox and delivery record.
Fields: `recipient_user_id FK → auth_user`, `channel enum NotificationChannel`
(IN_APP, EMAIL, SMS, PUSH), `notification_code varchar(64)`, `title varchar(160)`, `body text`,
`payload? jsonb` (template variables only), `entity_type? enum NotificationEntityType`,
`entity_id? uuid`, `status enum NotificationStatus`, `sent_at? timestamptz`,
`read_at? timestamptz`, `failure_reason? varchar(300)`.
Keys: IX(`recipient_user_id, status, created_at DESC`); IX(`status`) where `status = 'PENDING'`.

### `core_notification_preference`
Fields: `user_id FK → auth_user`, `notification_code varchar(64)`,
`channel enum NotificationChannel`, `is_enabled bool`.
Keys: UQ(`user_id, notification_code, channel`).

### `core_audit_log`
Append-only record of sensitive and state-changing operations. No updates, no deletes.
Fields: `occurred_at timestamptz`, `actor_user_id? FK → auth_user`, `actor_type enum ActorType`,
`action enum AuditAction`, `entity_type varchar(64)` (Prisma model name), `entity_id uuid`,
`module enum ModuleCode`, `before_data? jsonb`, `after_data? jsonb`, `changed_fields text[]`,
`reason? varchar(500)`, `ip_address? inet`, `user_agent? varchar(300)`, `request_id? uuid`,
`ai_execution_id? FK → ai_workflow_execution`.
Keys: IX(`entity_type, entity_id, occurred_at DESC`); IX(`actor_user_id, occurred_at DESC`);
IX(`module, occurred_at DESC`); BRIN(`occurred_at`). Partitioned monthly (raw SQL, from year 2).
Rule: secrets, tokens, bank numbers and full national IDs are redacted to `***` before storage.
`changed_fields` is required and defaults to an empty array: an event with no field-level change
stores `{}`, never NULL.

### `core_approval_workflow`
Reusable, versioned approval definition.
Fields: `code varchar(64)`, `name varchar(160)`, `module enum ModuleCode`,
`subject_type enum ApprovalSubjectType`, `version integer`, `description? varchar(500)`,
`is_active bool`.
Keys: UQ(`code, version`); IX(`module, subject_type`) where active.

### `core_approval_workflow_step`
Fields: `workflow_id FK → core_approval_workflow`, `sequence smallint`, `name varchar(120)`,
`approver_type enum ApproverType` (ROLE, USER, MANAGER_OF_REQUESTER, DEPARTMENT_HEAD, PERMISSION),
`role_id? FK → auth_role`, `user_id? FK → auth_user`, `permission_code? varchar(96)`,
`min_approvals smallint`, `is_optional bool`, `sla_hours? integer`, `can_delegate bool`.
Keys: UQ(`workflow_id, sequence`). Raw SQL: CHECK that only the column matching `approver_type` is set.

### `core_approval_request`
One in-flight approval for one subject record.
Fields: `workflow_id FK → core_approval_workflow`, `subject_type enum ApprovalSubjectType`,
`subject_id uuid`, `requested_by_user_id FK → auth_user`, `status enum ApprovalStatus`,
`current_step_sequence? smallint`, `submitted_at timestamptz`, `due_at? timestamptz`,
`completed_at? timestamptz`, `summary? varchar(500)`.
Keys: IX(`status, due_at`); IX(`subject_type, subject_id`); raw SQL partial UQ
(`subject_type, subject_id`) where status is open. `subject_id` carries no FK; the subject row
stores `approval_request_id` (decision D-05).

### `core_approval_action`
Fields: `approval_request_id FK → core_approval_request`, `step_id FK → core_approval_workflow_step`,
`actor_user_id FK → auth_user`, `decision enum ApprovalDecision`
(APPROVE, REJECT, REQUEST_CHANGES, DELEGATE, COMMENT), `comment? text`,
`delegated_to_user_id? FK → auth_user`, `acted_at timestamptz`.
Keys: IX(`approval_request_id, acted_at`); IX(`actor_user_id, acted_at DESC`). Raw SQL: CHECK
`comment` is present for REJECT and REQUEST_CHANGES.
Referential: `approval_request_id` is `RESTRICT`, so a request with recorded
decisions cannot be deleted (F-01).

### `core_approval_delegation`
Fields: `from_user_id FK → auth_user`, `to_user_id FK → auth_user`, `module? enum ModuleCode`,
`starts_at timestamptz`, `ends_at timestamptz`, `reason varchar(300)`, `created_by_user_id FK → auth_user`.
Keys: IX(`from_user_id, starts_at, ends_at`). Raw SQL: CHECK `from_user_id <> to_user_id`.

---

# Part 2 — Organization (`org_`)

### `org_department`
Organisational unit; hierarchy by adjacency list.
Fields: `branch_id FK → core_branch`, `parent_department_id? FK → org_department`,
`code varchar(32)` UQ (permanent), `name varchar(120)`, `department_type enum DepartmentType`,
`head_employee_id? FK → hr_employee`, `cost_center_code? varchar(32)`, `description? varchar(500)`,
`is_active bool`, `deleted_at? timestamptz`.
Keys: UQ(`code`); IX(`parent_department_id`); IX(`branch_id`); IX(`head_employee_id`).
Raw SQL: CHECK `parent_department_id <> id`; max depth 6 enforced in service.

### `org_designation`
Job title catalogue — what a job is, independent of who holds it.
Fields: `code varchar(32)` UQ, `title varchar(120)`, `grade_level smallint`,
`job_family enum JobFamily`, `is_managerial bool`, `description? varchar(500)`, `is_active bool`.
Keys: IX(`grade_level`); IX(`job_family`).

### `org_position`
An approved headcount slot: one designation in one department with a reporting line.
Fields: `department_id FK → org_department`, `designation_id FK → org_designation`,
`reports_to_position_id? FK → org_position`, `code varchar(32)` UQ, `title_override? varchar(120)`,
`headcount smallint`, `is_approved bool` (default `false`: creating a position is not an
approval), `is_active bool`.
Keys: UQ(`code`); IX(`department_id`); IX(`designation_id`); IX(`reports_to_position_id`).
Raw SQL: CHECK `reports_to_position_id <> id`.

### `org_employment_type`
Configurable lookup rather than an enum, because HR changes these without a deploy.
Fields: `code varchar(24)` UQ (PERMANENT, CONTRACT, INTERN, CONSULTANT, DAILY_WAGE, …),
`name varchar(80)`, `is_contractor bool`, `is_payroll_eligible bool`, `requires_end_date bool`,
`is_active bool`.

Keys: UQ(`code`); IX(`is_active`).
### `org_employment_status`
Fields: `code varchar(24)` UQ (PROBATION, CONFIRMED, ON_LEAVE, SUSPENDED, RESIGNED, TERMINATED, RETIRED),
`name varchar(80)`, `status_category enum EmploymentStatusCategory` (ACTIVE, INACTIVE, TERMINAL),
`is_terminal bool`, `is_active bool`.

Keys: UQ(`code`); IX(`status_category`).
### `org_holiday`
Fields: `name varchar(120)`, `holiday_date date`, `holiday_type enum HolidayType`,
`branch_id? FK → core_branch` (null = all branches), `is_recurring_annually bool`, `is_active bool`.
Keys: raw SQL partial UQ(`holiday_date`) WHERE `branch_id IS NULL`; raw SQL partial
UQ(`holiday_date, branch_id`) WHERE `branch_id IS NOT NULL`; IX(`holiday_date`).
A company-wide row and branch rows may share a date. Two partial indexes keep each class unique
without the nil-UUID sentinel the earlier design used (F-05).

---

# Part 3 — HR (`hr_`)

### `hr_employee`
The employment record. Deliberately not an authentication account (decision D-03).
Fields: `employee_number varchar(32)` UQ (permanent), `first_name varchar(80)`, `middle_name? varchar(80)`,
`last_name varchar(80)`, `preferred_name? varchar(80)`, `date_of_birth date`,
`gender enum Gender`, `marital_status? enum MaritalStatus`, `nationality? varchar(80)`,
`personal_email? varchar(160)`, `work_email? varchar(160)` UQ (live-only), `personal_phone? varchar(32)`,
`work_phone? varchar(32)`, `photo_attachment_id? FK → core_attachment`,
`branch_id FK → core_branch`, `department_id FK → org_department`,
`position_id FK → org_position`, `employment_type_id FK → org_employment_type`,
`employment_status_id FK → org_employment_status`, `manager_employee_id? FK → hr_employee`,
`user_id? FK → auth_user` UQ (live-only), `hire_date date`, `confirmation_date? date`,
`termination_date? date`, `termination_reason? varchar(300)`,
`employee_category enum EmployeeCategory` (OFFICE, OPERATIONAL, FIELD, MANAGEMENT),
`is_active bool`, `deleted_at? timestamptz`.
Keys: UQ(`employee_number`) permanent; raw SQL partial UQ(`work_email`) on `deleted_at IS NULL`;
raw SQL partial UQ(`user_id`) on `deleted_at IS NULL`;
IX(`department_id`); IX(`position_id`); IX(`manager_employee_id`); IX(`employment_status_id`);
IX(`branch_id`); IX(`last_name, first_name`); IX(`employee_category`) where active.
Raw SQL: CHECK `manager_employee_id <> id`; CHECK termination date not before hire date.

### `hr_employee_address`
Fields: `employee_id FK → hr_employee`, `address_type enum AddressType`, `address_line1 varchar(200)`,
`address_line2? varchar(200)`, `city varchar(80)`, `state? varchar(80)`, `postal_code? varchar(20)`,
`country varchar(80)`, `is_primary bool`.
Keys: UQ(`employee_id, address_type`).

### `hr_employee_emergency_contact`
Fields: `employee_id FK → hr_employee`, `full_name varchar(120)`, `relationship varchar(60)`,
`phone varchar(32)`, `alternate_phone? varchar(32)`, `email? varchar(160)`, `is_primary bool`.
Keys: UQ(`employee_id, phone`).

### `hr_employee_payroll_profile`
One row per employee; the most sensitive table in the HR namespace.
Fields: `employee_id FK → hr_employee` UQ, `payment_method enum PaymentMethod`,
`bank_name? varchar(120)`, `bank_branch? varchar(120)`, `account_title? varchar(120)`,
`account_number_encrypted? bytea`, `iban_encrypted? bytea`, `tax_identifier_encrypted? bytea`,
`social_security_number_encrypted? bytea`, `tax_regime_id? FK → pay_tax_regime`, `is_active bool`.
Keys: UQ(`employee_id`). Access: `payroll.profile.read`; every read audited as VIEW_SENSITIVE.
Referential: `employee_id` is `RESTRICT`; bank and tax identifiers are financial
evidence (F-01).

### `hr_document_type`
Fields: `code varchar(32)` UQ, `name varchar(120)`, `requires_expiry bool`, `is_mandatory bool`,
`is_confidential bool`, `is_active bool`.

Keys: UQ(`code`).
### `hr_employee_document`
Fields: `employee_id FK → hr_employee`, `document_type_id FK → hr_document_type`,
`attachment_id FK → core_attachment`, `document_number? varchar(64)`, `issue_date? date`,
`expiry_date? date`, `status enum DocumentStatus`, `verified_by_user_id? FK → auth_user`,
`verified_at? timestamptz`, `rejection_reason? varchar(300)`, `is_confidential bool`,
`deleted_at? timestamptz`.
Keys: IX(`employee_id, document_type_id`); IX(`expiry_date`) where verified.
Referential: `employee_id` is `RESTRICT`; documents are legal evidence (F-01).

### `hr_employment_history`
Effective-dated, append-only timeline of structural and status changes.
Fields: `employee_id FK → hr_employee`, `effective_from date`, `effective_to? date`,
`branch_id FK → core_branch`, `department_id FK → org_department`, `position_id FK → org_position`,
`employment_type_id FK → org_employment_type`, `employment_status_id FK → org_employment_status`,
`manager_employee_id? FK → hr_employee`, `change_type enum EmploymentChangeType`,
`change_reason? varchar(300)`, `approved_by_user_id? FK → auth_user`,
`source_transfer_id? FK → hr_employee_transfer`.
Keys: UQ(`employee_id, effective_from`); IX(`employee_id, effective_from DESC`).
Raw SQL: exclusion constraint so date ranges never overlap per employee; trigger
`trg_hr_employment_history_append_only` rejects `DELETE` and permits only the `UPDATE` that
closes an open period (BR-04). A6 lifecycle transitions write exactly that shape: one `INSERT` for
the new period, one `UPDATE` that sets only `effective_to` on the previous one. See
`docs/backend/EMPLOYMENT_LIFECYCLE.md` section 8.

### `hr_contract`
Fields: `employee_id FK → hr_employee`, `contract_number varchar(32)` UQ,
`contract_type enum ContractType`, `start_date date`, `end_date? date`,
`probation_end_date? date`, `notice_period_days? smallint`, `status enum ContractStatus`,
`signed_at? timestamptz`, `terminated_at? timestamptz`, `termination_reason? varchar(300)`,
`document_attachment_id? FK → core_attachment`.
Keys: IX(`employee_id, start_date DESC`); IX(`status, end_date`). Raw SQL: exclusion constraint
per employee; CHECK end date required for FIXED_TERM.

### `hr_probation_record`
Fields: `employee_id FK → hr_employee`, `contract_id FK → hr_contract`, `start_date date`,
`scheduled_end_date date`, `extended_end_date? date`, `outcome enum ProbationOutcome`,
`evaluated_by_employee_id? FK → hr_employee`, `evaluated_at? timestamptz`, `notes? varchar(500)`.
Keys: UQ(`employee_id, start_date`); IX(`outcome, scheduled_end_date`).

### `hr_onboarding_case`
Fields: `employee_id FK → hr_employee` UQ, `owner_user_id? FK → auth_user`,
`status enum OnboardingStatus`, `started_at? timestamptz`, `completed_at? timestamptz`,
`notes? varchar(500)`.

Keys: UQ(`employee_id`); IX(`status`).
### `hr_onboarding_task`
Fields: `onboarding_case_id FK → hr_onboarding_case`, `title varchar(160)`,
`category enum OnboardingTaskCategory`, `assignee_user_id? FK → auth_user`,
`assignee_department_id? FK → org_department`, `due_date? date`, `status enum TaskStatus`,
`completed_at? timestamptz`.
Keys: IX(`onboarding_case_id, status`); IX(`assignee_user_id, status`).

### `hr_offboarding_case`
Fields: `employee_id FK → hr_employee` UQ, `exit_type enum ExitType`,
`resignation_date? date`, `last_working_day date`, `status enum OffboardingStatus`,
`approval_request_id? FK → core_approval_request`, `reason? varchar(500)`,
`completed_at? timestamptz`, `notes? varchar(500)`.
Keys: IX(`status, last_working_day`).
Referential: `employee_id` is `RESTRICT`; deleting a case also fails while an interview,
clearance item or task exists (F-01).

### `hr_offboarding_task`
Fields: `offboarding_case_id FK → hr_offboarding_case`, `title varchar(160)`,
`category enum OffboardingTaskCategory`, `assignee_user_id? FK → auth_user`, `due_date? date`,
`status enum TaskStatus`, `completed_at? timestamptz`.
Keys: IX(`offboarding_case_id, status`).
Referential: `offboarding_case_id` is `RESTRICT`; the completed checklist is part of the
exit record (F-01).

### `hr_exit_interview`
Fields: `offboarding_case_id FK → hr_offboarding_case` UQ,
`conducted_by_employee_id? FK → hr_employee`, `conducted_at? timestamptz`,
`primary_reason enum ExitReasonCategory`, `feedback? text`, `would_recommend? bool`, `would_rehire? bool` (true = yes, false = no,
NULL = unanswered or not applicable).

Keys: UQ(`offboarding_case_id`).
Referential: `offboarding_case_id` is `RESTRICT` (F-01).

### `hr_exit_clearance_item`
Fields: `offboarding_case_id FK → hr_offboarding_case`, `clearance_area enum ClearanceArea`,
`owner_user_id? FK → auth_user`, `status enum ClearanceStatus`, `cleared_at? timestamptz`,
`notes? varchar(300)`.
Keys: UQ(`offboarding_case_id, clearance_area`).
Referential: `offboarding_case_id` is `RESTRICT` (F-01).

### `hr_employee_transfer`
Fields: `employee_id FK → hr_employee`, `from_department_id FK → org_department`,
`to_department_id FK → org_department`, `from_position_id FK → org_position`,
`to_position_id FK → org_position`, `from_branch_id FK → core_branch`,
`to_branch_id FK → core_branch`, `effective_date date`, `transfer_type enum TransferType`,
`reason? varchar(500)`, `status enum TransferStatus`,
`approval_request_id? FK → core_approval_request`, `requested_by_user_id FK → auth_user`,
`approved_by_user_id? FK → auth_user`, `approved_at? timestamptz`, `completed_at? timestamptz`.
Keys: IX(`employee_id, effective_date DESC`); IX(`status`).

---

# Part 4 — Authentication and access control (`auth_`)

### `auth_user`
Authentication principal, separate from `hr_employee` (decision D-03).
Fields: `email varchar(160)` UQ, `username varchar(64)` UQ, `password_hash varchar(255)`,
`password_changed_at? timestamptz`, `must_change_password bool`, `is_active bool`,
`is_locked bool`, `failed_login_count smallint`, `locked_until? timestamptz`,
`last_login_at? timestamptz`, `mfa_enabled bool`, `mfa_secret_encrypted? bytea`,
`account_type enum AccountType`, `deleted_at? timestamptz`.
Keys: raw SQL partial UQ(`email`), UQ(`username`) where not deleted; IX(`is_active, last_login_at DESC`).

### `auth_role`
Fields: `code varchar(48)` UQ, `name varchar(120)`, `description? varchar(300)`, `is_system bool`,
`priority smallint` (the highest-priority role granting a permission wins; `100` is the
baseline; equal priorities are a configuration error that fails closed, Q-11; architecture section
13), `is_active bool`.

Keys: UQ(`code`); IX(`is_active`).
### `auth_permission`
Fields: `code varchar(96)` UQ (`resource.action`, e.g. `payroll.run.approve`),
`module enum ModuleCode`, `resource varchar(64)`,
`action enum PermissionAction` (`CREATE`, `READ`, `UPDATE`, `DELETE`, `APPROVE`, `EXPORT`, `ASSIGN`,
`EXECUTE`, and from A6 `CONFIRM`, `TRANSFER`, `PROMOTE`, `STATUS_UPDATE`, `TERMINATE`),
`description? varchar(300)`, `is_sensitive bool`.
Keys: IX(`module`); IX(`resource`).

### `auth_role_permission`
Fields: `role_id FK → auth_role`, `permission_id FK → auth_permission`,
`granted_by_user_id? FK → auth_user`.
Keys: UQ(`role_id, permission_id`). No `updated_at`: grants are deleted and re-created.

### `auth_user_role_assignment`
Role grant carrying an organisational scope (decision D-08).
Fields: `user_id FK → auth_user`, `role_id FK → auth_role`, `scope_type enum ScopeType`
(GLOBAL, BRANCH, DEPARTMENT, LOCATION, SELF), `branch_id? FK → core_branch`,
`department_id? FK → org_department`, `location_id? FK → core_location`,
`effective_from timestamptz`, `effective_to? timestamptz`, `assigned_by_user_id? FK → auth_user`,
`is_active bool`.
Keys: IX(`user_id, is_active`); IX(`role_id`); IX(`department_id`); IX(`branch_id`).
Raw SQL: CHECK exactly one scope column set for the matching `scope_type`; five partial exclusion
constraints, one per scope type, rejecting an in-force duplicate for the same user, role and exact
scope whose `tstzrange(effective_from, effective_to, '[)')` overlaps. An assignment is in force
only when `is_active` and the current time falls inside that half-open window (architecture
section 13.1).

### `auth_session`
Fields: `user_id FK → auth_user` (ON DELETE RESTRICT), `token_hash char(64)` UQ — the SHA-256
hexadecimal hash of the opaque session identifier, never the identifier itself, `ip_address? inet`,
`user_agent? varchar(300)`, `issued_at timestamptz`, `last_seen_at timestamptz`,
`expires_at timestamptz`, `revoked_at? timestamptz`, `revoke_reason? varchar(120)`.
Keys: IX(`user_id, expires_at`); partial IX(`expires_at`) where `revoked_at IS NULL`.
Lifetimes: absolute 12 hours from `issued_at`, idle 30 minutes from `last_seen_at`; both are
service-level checks (D-19). No `created_at`/`updated_at`: `issued_at` and `last_seen_at` carry the
row's lifecycle, as with `auth_role_permission`. No refresh-token column: the approved strategy is an
opaque server-side session, not a JWT refresh flow.

### `auth_login_history`
Fields: `user_id? FK → auth_user` (ON DELETE RESTRICT; null when the email is unknown),
`email_attempted varchar(160)`, `success bool`, `failure_reason? enum LoginFailureReason`,
`ip_address? inet`, `user_agent? varchar(300)`, `occurred_at timestamptz`.
Keys: IX(`user_id, occurred_at DESC`); IX(`email_attempted, occurred_at DESC`); IX(`ip_address`).
Security evidence, kept separate from `core_audit_log`: history records authentication attempts, the
audit log records state changes. No password, hash, token or session identifier is stored here.

### `auth_password_reset_token`
**Deferred, not modelled.** The approved initial reset workflow is administrator-controlled: an
administrator initiates the reset, it sets `must_change_password = true`, revokes existing sessions,
is audited, and the user must change the password before reaching any other authenticated endpoint.
That workflow issues no token, so this table is not needed and does not exist. It becomes necessary
only if self-service email reset is approved, which is deferred until an approved email delivery
service and workflow exist.

Fields: `user_id FK → auth_user`, `token_hash char(64)` UQ, `requested_ip? inet`,
`expires_at timestamptz`, `used_at? timestamptz`, `invalidated_at? timestamptz`.
Keys: IX(`user_id, expires_at`).

### `auth_user_access_restriction`
Fields: `user_id FK → auth_user`, `restriction_type enum RestrictionType`
(IP_ALLOWLIST, IP_BLOCKLIST, TIME_WINDOW, MODULE_BLOCK, LOCATION_RESTRICT),
`value varchar(255)`, `reason varchar(300)`, `starts_at timestamptz`, `ends_at? timestamptz`,
`is_active bool`, `created_by_user_id FK → auth_user`.
Keys: IX(`user_id, is_active`); IX(`restriction_type`).

---

# Part 5 — Attendance and scheduling (`att_`)

### `att_shift`
Fields: `code varchar(24)` UQ, `name varchar(80)`, `start_time time`, `end_time time`,
`crosses_midnight bool`, `break_minutes smallint`, `grace_minutes smallint`,
`half_day_minutes? smallint`, `is_active bool`.

Keys: UQ(`code`); IX(`is_active`).
### `att_work_schedule`
Fields: `code varchar(24)` UQ, `name varchar(80)`, `branch_id? FK → core_branch`,
`weekly_off_days smallint[]`, `is_active bool`.

Keys: UQ(`code`).
### `att_work_schedule_day`
Fields: `work_schedule_id FK → att_work_schedule`, `day_of_week smallint` (1 = Monday),
`shift_id FK → att_shift`, `is_working_day bool`.
Keys: UQ(`work_schedule_id, day_of_week`).

### `att_schedule_assignment`
Fields: `employee_id FK → hr_employee`, `work_schedule_id FK → att_work_schedule`,
`effective_from date`, `effective_to? date`, `assigned_by_user_id FK → auth_user`.
Keys: IX(`employee_id, effective_from DESC`). Raw SQL: exclusion constraint per employee.

### `att_attendance_record`
One row per employee per work date, derived from clock events, corrections and leave.
Fields: `employee_id FK → hr_employee`, `work_date date`, `shift_id? FK → att_shift`,
`policy_id? FK → att_attendance_policy`, `scheduled_start? timestamptz`,
`scheduled_end? timestamptz`, `first_clock_in_at? timestamptz`, `last_clock_out_at? timestamptz`,
`worked_minutes integer`, `break_minutes integer`, `overtime_minutes integer`,
`late_minutes integer`, `early_departure_minutes integer`, `status enum AttendanceStatus`,
`source enum AttendanceSource`, `leave_application_id? FK → leave_application`,
`is_corrected bool`, `remarks? varchar(300)`.
Keys: UQ(`employee_id, work_date`); IX(`work_date, status`); IX(`employee_id, work_date DESC`);
IX(`status`) where status in (ABSENT, LATE).

### `att_clock_event`
Raw, immutable punches — the audit trail behind attendance records.
Fields: `employee_id FK → hr_employee`, `event_type enum ClockEventType`,
`occurred_at timestamptz`, `source enum AttendanceSource`,
`attendance_record_id? FK → att_attendance_record`, `location_id? FK → core_location`,
`device_identifier? varchar(64)`, `ip_address? inet`, `latitude? numeric(9,6)`,
`longitude? numeric(9,6)`, `is_manual bool`.
Keys: IX(`employee_id, occurred_at DESC`); IX(`occurred_at`). Append-only: raw SQL trigger
blocks UPDATE and DELETE.

### `att_attendance_correction`
Fields: `attendance_record_id FK → att_attendance_record`, `requested_by_user_id FK → auth_user`,
`requested_clock_in? timestamptz`, `requested_clock_out? timestamptz`,
`requested_status? enum AttendanceStatus`, `reason varchar(500)`,
`status enum CorrectionStatus`, `reviewed_by_user_id? FK → auth_user`,
`reviewed_at? timestamptz`, `review_comment? varchar(300)`, `applied_at? timestamptz`,
`approval_request_id? FK → core_approval_request`.
Keys: IX(`status, created_at`); IX(`attendance_record_id`).

### `att_attendance_policy`
Fields: `code varchar(32)` UQ, `name varchar(120)`, `branch_id? FK → core_branch`,
`department_id? FK → org_department`, `employment_type_id? FK → org_employment_type`,
`grace_minutes smallint`, `late_mark_after_minutes smallint`, `half_day_after_minutes smallint`,
`overtime_after_minutes smallint`, `requires_geofence bool`,
`geofence_radius_meters? integer`, `effective_from date`, `effective_to? date`, `is_active bool`.
Keys: IX(`branch_id, department_id, effective_from DESC`). Resolution order: decision D-09.

### `att_overtime_record`
Fields: `employee_id FK → hr_employee`, `attendance_record_id? FK → att_attendance_record`,
`work_date date`, `minutes integer`, `rate_multiplier numeric(4,2)`,
`status enum OvertimeStatus`, `approved_by_user_id? FK → auth_user`, `approved_at? timestamptz`,
`reason? varchar(300)`, `payslip_line_id? FK → pay_payslip_line`.
Keys: UQ(`employee_id, work_date`); IX(`status, work_date`). Raw SQL: CHECK `minutes > 0`.

### `att_absence_record`
Non-leave absences; leave absences live in `leave_application`.
Fields: `employee_id FK → hr_employee`, `start_date date`, `end_date date`,
`absence_type enum AbsenceType`, `reason? varchar(500)`, `status enum AbsenceStatus`,
`recorded_by_user_id FK → auth_user`, `document_attachment_id? FK → core_attachment`.
Keys: IX(`employee_id, start_date DESC`); IX(`status`).

### Implementation note — A7.1 subset (2026-12-21)

The seven foundation tables exist in `prisma/schema.prisma` and in the applied migration
`20261222190000_attendance_foundation`: `att_shift`, `att_work_schedule`, `att_work_schedule_day`,
`att_schedule_assignment`, `att_attendance_record`, `att_clock_event`, `att_attendance_correction`.

The fields below that do not yet exist are deferred, not forgotten: `att_attendance_policy`,
`att_overtime_record`, `att_absence_record`, `policy_id`, `overtime_minutes`,
`leave_application_id`, `half_day_minutes`, `weekly_off_days`, and the device/geolocation columns on
`att_clock_event`. Weekday coverage lives in `att_work_schedule_day` rows only, so a pattern cannot
describe two different weeks; `is_working_day` is constrained to agree with `shift_id`. The
correction lifecycle is enforced by CHECK constraints, including `APPROVED` ⇔ `applied_at`, which is
why `CorrectionStatus` has four values and no `APPLIED`. Rationale and the full deviation list are in
`docs/backend/ATTENDANCE_MANAGEMENT.md` §8 and `DATABASE_DECISIONS.md` §1 (A7.1 amendment).

---

# Part 6 — Leave management (`leave_`)

### `leave_type`
Fields: `code varchar(24)` UQ, `name varchar(80)`, `is_paid bool`, `requires_document bool`,
`requires_approval bool`, `allow_half_day bool`, `gender_restriction? enum Gender`,
`max_consecutive_days? smallint`, `is_active bool`.

Keys: UQ(`code`); IX(`is_active`).
### `leave_policy`
Fields: `code varchar(32)`, `version smallint`, `name varchar(120)`, `leave_type_id FK → leave_type`,
`establishment_type? enum EstablishmentType`, `entitlement_unit enum LeaveEntitlementUnit`,
`annual_entitlement_days numeric(6,2)` (the company grant), `statutory_minimum_days? numeric(6,2)`
(null means "not established", not zero), `legal_verification_status enum LegalVerificationStatus`,
`legal_verified_at? timestamptz`, `legal_verified_by_user_id? FK → auth_user`,
`legal_reference? varchar(120)` (the document examined; kept when a verification is withdrawn),
`statutory_note? varchar(300)`,
`accrual_frequency enum AccrualFrequency`, `accrual_amount numeric(5,2)`,
`max_balance_days? numeric(6,2)`, `carry_forward_limit_days? numeric(6,2)`,
`carry_forward_expiry_months? smallint`, `min_service_days integer`,
`requires_confirmation bool` (the probation gate), `notice_days smallint`,
`max_days_per_request? numeric(5,2)`, `allow_half_day bool`, `requires_document bool`,
`document_required_after_days? smallint`, `branch_id? FK → core_branch`,
`department_id? FK → org_department`, `employment_type_id? FK → org_employment_type`,
`effective_from date`, `effective_to? date`, `is_active bool`.
Keys: UQ(`code, version`); IX(`leave_type_id`);
IX(`branch_id, department_id, effective_from DESC`);
IX(`establishment_type, effective_from DESC`).
Checks: `chk_leave_policy_verification` (a `VERIFIED` row needs a figure, a reference, a verifier and
a timestamp), `chk_leave_policy_no_figure_states` (`NOT_APPLICABLE` and `UNDER_REVIEW` carry no
figure), `chk_leave_policy_pending_has_figure` (a claim is positive),
`chk_leave_policy_verified_figure` (a verified floor is positive and no larger than the grant),
`chk_leave_policy_range` (an effective range cannot be inverted).

### `leave_employee_policy`
Explicit per-employee override that beats scope-based resolution.
Fields: `employee_id FK → hr_employee`, `leave_policy_id FK → leave_policy`,
`effective_from date`, `effective_to? date`, `override_reason? varchar(300)`.
Keys: UQ(`employee_id, leave_policy_id, effective_from`).

### `leave_balance`
Current snapshot per employee and leave type; available days are computed, not stored.
Fields: `employee_id FK → hr_employee`, `leave_type_id FK → leave_type`, `period_year smallint`,
`entitled_days numeric(6,2)`, `accrued_days numeric(6,2)`, `carried_forward_days numeric(6,2)`,
`used_days numeric(6,2)`, `pending_days numeric(6,2)`, `adjusted_days numeric(6,2)`,
`last_recalculated_at timestamptz`.
Keys: UQ(`employee_id, leave_type_id, period_year`). Available = entitled + accrued +
carried_forward + adjusted − used − pending, exposed as a database view (decision D-12).

### `leave_accrual`
Immutable accrual ledger and source of truth for balances.
Fields: `employee_id FK → hr_employee`, `leave_type_id FK → leave_type`, `period_year smallint`,
`period_month? smallint`, `accrued_days numeric(5,2)`, `balance_id FK → leave_balance`,
`note? varchar(200)`, `accrued_at timestamptz`.
Keys: UQ(`employee_id, leave_type_id, period_year, period_month`).

### `leave_application`
Fields: `application_number varchar(24)` UQ, `employee_id FK → hr_employee`,
`leave_type_id FK → leave_type`, `leave_policy_id? FK → leave_policy`, `start_date date`,
`end_date date`, `total_days numeric(5,2)`, `reason varchar(500)`,
`contact_during_leave? varchar(120)`, `handover_to_employee_id? FK → hr_employee`,
`status enum LeaveApplicationStatus`, `approval_request_id? FK → core_approval_request`,
`document_attachment_id? FK → core_attachment`, `submitted_at? timestamptz`,
`decided_at? timestamptz`, `decided_by_user_id? FK → auth_user`,
`decision_comment? varchar(500)`, `cancelled_at? timestamptz`.
Keys: IX(`employee_id, start_date DESC`); IX(`status, start_date`); IX(`leave_type_id, start_date`);
IX(`approval_request_id`); IX(`status, submitted_at, id`) — the approver queue pages by keyset over
that tuple, so a page is a range scan rather than a sort of every pending row.
Raw SQL: CHECK `end_date >= start_date`; EXCLUDE on overlapping ranges per employee and type.

### `leave_application_day`
Supports half days and working-day snapshots.
Fields: `leave_application_id FK → leave_application`, `leave_date date`,
`day_portion enum DayPortion` (FULL, HALF_AM, HALF_PM), `days numeric(3,2)`,
`is_working_day bool`.
Keys: UQ(`leave_application_id, leave_date`); IX(`leave_date`).

### `leave_application_status_history`
Fields: `leave_application_id FK → leave_application`,
`from_status? enum LeaveApplicationStatus`, `to_status enum LeaveApplicationStatus`,
`actor_user_id? FK → auth_user`, `note? varchar(300)`, `occurred_at timestamptz`.
Keys: IX(`leave_application_id, occurred_at`).

---

# Part 7 — Payroll (`pay_`)

Approved payroll data is immutable (decision D-07): runs, payslips and lines are never updated
after approval; corrections go through `pay_payroll_adjustment` or a new run.

### `pay_salary_component`
Fields: `code varchar(32)` UQ, `name varchar(120)`,
`component_type enum SalaryComponentType` (EARNING, DEDUCTION, EMPLOYER_CONTRIBUTION),
`calculation_basis enum CalculationBasis` (FIXED, PERCENT_OF_BASIC, PERCENT_OF_GROSS,
ATTENDANCE_BASED, FORMULA, STATUTORY), `is_taxable bool`, `is_statutory bool`,
`affects_gross bool`, `is_active bool`.
Keys: IX(`component_type`) where active.

### `pay_salary_structure`
Fields: `code varchar(32)` UQ, `name varchar(120)`, `designation_id? FK → org_designation`,
`grade_level? smallint`, `currency char(3)`, `effective_from date`, `effective_to? date`,
`is_active bool`.

Keys: UQ(`code`); IX(`effective_from, effective_to`).
### `pay_salary_structure_component`
Fields: `salary_structure_id FK → pay_salary_structure`,
`salary_component_id FK → pay_salary_component`, `amount? numeric(14,2)`,
`percentage? numeric(6,3)`, `sequence smallint`, `is_mandatory bool`.
Keys: UQ(`salary_structure_id, salary_component_id`). Raw SQL: CHECK exactly one of `amount`,
`percentage`.

### `pay_employee_compensation`
Effective-dated salary assignment; history is never overwritten.
Fields: `employee_id FK → hr_employee`, `salary_structure_id FK → pay_salary_structure`,
`base_amount numeric(14,2)`, `currency char(3)`, `effective_from date`, `effective_to? date`,
`revision_reason? enum CompensationRevisionReason`, `approved_by_user_id? FK → auth_user`,
`approved_at? timestamptz`, `notes? varchar(300)`.
Keys: IX(`employee_id, effective_from DESC`). Raw SQL: exclusion constraint per employee.
Access: `payroll.compensation.read`; reads audited.

### `pay_employee_allowance`
Fields: `employee_id FK → hr_employee`, `salary_component_id FK → pay_salary_component`,
`amount numeric(14,2)`, `currency char(3)`, `frequency enum AllowanceFrequency`,
`effective_from date`, `effective_to? date`, `status enum AllowanceStatus`,
`approved_by_user_id? FK → auth_user`.
Keys: IX(`employee_id, status`).

### `pay_bonus`
Fields: `employee_id FK → hr_employee`, `bonus_type enum BonusType`,
`amount numeric(14,2)`, `currency char(3)`, `period_year smallint`, `reason? varchar(300)`,
`status enum BonusStatus`, `approval_request_id? FK → core_approval_request`,
`approved_by_user_id? FK → auth_user`, `approved_at? timestamptz`,
`payroll_run_id? FK → pay_payroll_run`, `paid_at? timestamptz`.
Keys: IX(`employee_id, period_year`); IX(`status`).

### `pay_employee_deduction`
Fields: `employee_id FK → hr_employee`, `salary_component_id FK → pay_salary_component`,
`deduction_type enum DeductionType`, `amount numeric(14,2)`, `currency char(3)`,
`frequency enum AllowanceFrequency`, `effective_from date`, `effective_to? date`,
`status enum DeductionStatus`, `approved_by_user_id? FK → auth_user`, `reason? varchar(300)`.
Keys: IX(`employee_id, status`).

### `pay_tax_regime`
Fields: `code varchar(32)`, `name varchar(120)`, `country varchar(80)`, `tax_year smallint`,
`is_active bool`.
Keys: UQ(`code, tax_year`).

### `pay_tax_slab`
Fields: `tax_regime_id FK → pay_tax_regime`, `lower_bound numeric(14,2)`,
`upper_bound? numeric(14,2)`, `rate_percent numeric(5,2)`, `fixed_amount numeric(14,2)`,
`sequence smallint`.
Keys: UQ(`tax_regime_id, sequence`). Raw SQL: CHECK upper bound above lower bound.

### `pay_payroll_period`
Fields: `code varchar(24)` UQ, `period_year smallint`, `period_month smallint`,
`start_date date`, `end_date date`, `pay_date date`, `branch_id? FK → core_branch`,
`status enum PayrollPeriodStatus` (OPEN, PROCESSING, LOCKED, CLOSED).
Keys: raw SQL UQ(`period_year, period_month, COALESCE(branch_id, …)`); CHECK `end_date >= start_date`.

### `pay_payroll_run`
Fields: `payroll_period_id FK → pay_payroll_period`, `run_number smallint`,
`status enum PayrollRunStatus`, `currency char(3)`, `employee_count integer`,
`total_gross numeric(16,2)`, `total_deductions numeric(16,2)`,
`total_employer_contributions numeric(16,2)`, `total_net numeric(16,2)`,
`calculated_at? timestamptz`, `calculated_by_user_id? FK → auth_user`,
`approval_request_id? FK → core_approval_request`, `approved_by_user_id? FK → auth_user`,
`approved_at? timestamptz`, `paid_at? timestamptz`, `rejection_reason? varchar(500)`.
Keys: UQ(`payroll_period_id, run_number`); IX(`status, payroll_period_id`).
Raw SQL: CHECK approver differs from calculator (segregation of duties).

### `pay_payslip`
Fields: `payroll_run_id FK → pay_payroll_run`, `employee_id FK → hr_employee`,
`employee_number_snapshot varchar(32)`, `department_name_snapshot varchar(120)`,
`designation_title_snapshot varchar(120)`, `currency char(3)`, `gross_amount numeric(14,2)`,
`total_deductions numeric(14,2)`, `total_employer_contributions numeric(14,2)`,
`net_amount numeric(14,2)`, `days_paid numeric(5,2)`, `paid_leave_days numeric(5,2)`,
`unpaid_leave_days numeric(5,2)`, `overtime_amount numeric(14,2)`,
`status enum PayslipStatus`, `generated_at timestamptz`, `released_at? timestamptz`,
`pdf_attachment_id? FK → core_attachment`, `is_immutable bool`.
Keys: UQ(`payroll_run_id, employee_id`); IX(`employee_id, payroll_run_id`).
Raw SQL: trigger blocks updates while `is_immutable`. Access: employees read only their own.

### `pay_payslip_line`
Fields: `payslip_id FK → pay_payslip`, `salary_component_id FK → pay_salary_component`,
`component_code_snapshot varchar(32)`, `component_name_snapshot varchar(120)`,
`component_type enum SalaryComponentType`, `description? varchar(200)`, `quantity? numeric(10,2)`,
`rate? numeric(14,4)`, `amount numeric(14,2)`, `is_taxable bool`, `sequence smallint`.
Keys: IX(`payslip_id, sequence`). Raw SQL: trigger blocks changes once the run is approved.

### `pay_payroll_adjustment`
Arrears, corrections and one-off adjustments applied to a future run.
Fields: `employee_id FK → hr_employee`, `payroll_period_id FK → pay_payroll_period`,
`adjustment_type enum PayrollAdjustmentType`, `amount numeric(14,2)`, `currency char(3)`,
`reason varchar(500)`, `status enum PayrollAdjustmentStatus`,
`approval_request_id? FK → core_approval_request`, `approved_by_user_id? FK → auth_user`,
`applied_payslip_id? FK → pay_payslip`.
Keys: IX(`employee_id, payroll_period_id`); IX(`status`).

### `pay_payroll_run_status_history`
Fields: `payroll_run_id FK → pay_payroll_run`, `from_status? enum PayrollRunStatus`,
`to_status enum PayrollRunStatus`, `actor_user_id? FK → auth_user`, `note? varchar(300)`,
`occurred_at timestamptz`.
Keys: IX(`payroll_run_id, occurred_at`).

---

# Part 8 — Recruitment (`rec_`)

### `rec_job_vacancy`
Fields: `vacancy_number varchar(24)` UQ, `title varchar(160)`,
`department_id FK → org_department`, `designation_id FK → org_designation`,
`position_id? FK → org_position`, `employment_type_id FK → org_employment_type`,
`location_id? FK → core_location`, `hiring_manager_employee_id? FK → hr_employee`,
`vacancies_count smallint`, `description text`, `requirements? text`,
`min_experience_years? numeric(4,1)`, `salary_range_min? numeric(14,2)`,
`salary_range_max? numeric(14,2)`, `currency? char(3)`, `status enum VacancyStatus`,
`opened_at? timestamptz`, `closes_at? date`, `closed_at? timestamptz`,
`created_by_user_id FK → auth_user`.
Keys: IX(`status, opened_at DESC`); IX(`department_id`).

### `rec_stage`
Fields: `code varchar(32)` UQ, `name varchar(80)`, `sequence smallint`, `is_terminal bool`,
`is_active bool`.

Keys: UQ(`code`); IX(`sequence`).
### `rec_candidate`
Fields: `first_name varchar(80)`, `last_name varchar(80)`, `email varchar(160)` UQ,
`phone? varchar(32)`, `resume_attachment_id? FK → core_attachment`,
`source enum CandidateSource`, `current_company? varchar(160)`, `current_title? varchar(120)`,
`total_experience_years? numeric(4,1)`, `current_salary? numeric(14,2)`,
`expected_salary? numeric(14,2)`, `notice_period_days? smallint`, `linkedin_url? varchar(255)`,
`notes? text`, `deleted_at? timestamptz`.
Keys: raw SQL partial UQ(`email`); IX(`last_name, first_name`). Access: `recruitment.candidate.read`.

### `rec_application`
Fields: `vacancy_id FK → rec_job_vacancy`, `candidate_id FK → rec_candidate`,
`current_stage_id FK → rec_stage`, `status enum ApplicationStatus`, `applied_at timestamptz`,
`source enum CandidateSource`, `screening_score? numeric(5,2)`, `rejection_reason? varchar(500)`,
`hired_employee_id? FK → hr_employee`, `owner_user_id? FK → auth_user`.
Keys: UQ(`vacancy_id, candidate_id`); IX(`current_stage_id, status`); IX(`candidate_id`).

### `rec_application_stage_history`
Fields: `application_id FK → rec_application`, `from_stage_id? FK → rec_stage`,
`to_stage_id FK → rec_stage`, `moved_by_user_id? FK → auth_user`, `note? varchar(300)`,
`occurred_at timestamptz`.
Keys: IX(`application_id, occurred_at`).

### `rec_interview`
Fields: `application_id FK → rec_application`, `round_number smallint`,
`interview_type enum InterviewType`, `scheduled_start timestamptz`,
`scheduled_end timestamptz`, `location_id? FK → core_location`, `meeting_link? varchar(255)`,
`status enum InterviewStatus`, `created_by_user_id FK → auth_user`, `notes? text`.
Keys: UQ(`application_id, round_number`); IX(`scheduled_start, status`).

### `rec_interview_panelist`
Fields: `interview_id FK → rec_interview`, `employee_id FK → hr_employee`,
`panel_role enum PanelRole` (LEAD, INTERVIEWER, OBSERVER, HR).
Keys: UQ(`interview_id, employee_id`).

### `rec_interview_evaluation`
Fields: `interview_id FK → rec_interview`, `panelist_employee_id FK → hr_employee`,
`rating numeric(3,1)`, `recommendation enum HiringRecommendation`, `strengths? text`,
`weaknesses? text`, `submitted_at? timestamptz`.
Keys: UQ(`interview_id, panelist_employee_id`). Raw SQL: CHECK rating between 1 and 5.
Access: `recruitment.evaluation.read`.

### `rec_job_offer`
Fields: `application_id FK → rec_application` UQ, `designation_id FK → org_designation`,
`position_id? FK → org_position`, `offered_salary numeric(14,2)`, `currency char(3)`,
`salary_structure_id? FK → pay_salary_structure`, `proposed_start_date date`,
`expires_at timestamptz`, `status enum OfferStatus`,
`approval_request_id? FK → core_approval_request`, `document_attachment_id? FK → core_attachment`,
`sent_at? timestamptz`, `responded_at? timestamptz`, `decline_reason? varchar(300)`.
Keys: IX(`status, expires_at`).

### `rec_hiring_decision`
Fields: `application_id FK → rec_application` UQ, `decision enum HiringDecisionType`,
`decided_by_employee_id FK → hr_employee`, `decided_at timestamptz`, `reason? varchar(500)`,
`offer_id? FK → rec_job_offer`.

Keys: UQ(`application_id`).
---

# Part 9 — Performance management (`perf_`)

### `perf_appraisal_cycle`
Fields: `code varchar(24)` UQ, `name varchar(120)`, `period_start date`, `period_end date`,
`self_review_due? date`, `manager_review_due? date`, `status enum AppraisalCycleStatus`,
`created_by_user_id FK → auth_user`.
Keys: IX(`status, period_end DESC`).

### `perf_review`
Fields: `appraisal_cycle_id FK → perf_appraisal_cycle`, `employee_id FK → hr_employee`,
`reviewer_employee_id FK → hr_employee`, `review_type enum ReviewType`,
`status enum ReviewStatus`, `overall_rating? numeric(3,1)`, `rating_scale_max smallint`,
`summary? text`, `submitted_at? timestamptz`, `acknowledged_at? timestamptz`,
`closed_at? timestamptz`.
Keys: UQ(`appraisal_cycle_id, employee_id, reviewer_employee_id, review_type`);
IX(`employee_id, appraisal_cycle_id`). Access: reviewee, reviewer, management chain,
`performance.review.read`.

### `perf_goal`
Goals and objectives, personal or departmental, optionally cascaded.
Fields: `appraisal_cycle_id? FK → perf_appraisal_cycle`, `goal_type enum GoalType`,
`parent_goal_id? FK → perf_goal`, `owner_employee_id? FK → hr_employee`,
`department_id? FK → org_department`, `title varchar(200)`, `description? text`,
`weight numeric(5,2)`, `target_value? numeric(14,2)`, `unit? varchar(32)`,
`direction enum GoalDirection`, `start_date date`, `due_date date`,
`progress_percent numeric(5,2)`, `status enum GoalStatus`.
Keys: IX(`owner_employee_id, status`); IX(`department_id, status`); IX(`parent_goal_id`).
Raw SQL: CHECK `parent_goal_id <> id`; CHECK owner set for INDIVIDUAL, department for DEPARTMENT.

### `perf_kpi_definition`
Fields: `code varchar(32)` UQ, `name varchar(160)`, `description? varchar(500)`,
`unit? varchar(32)`, `direction enum GoalDirection`, `category? varchar(60)`, `is_active bool`.

Keys: UQ(`code`).
### `perf_review_goal`
Fields: `review_id FK → perf_review`, `goal_id FK → perf_goal`,
`kpi_definition_id? FK → perf_kpi_definition`, `weight numeric(5,2)`,
`self_rating? numeric(3,1)`, `manager_rating? numeric(3,1)`,
`achievement_percent? numeric(5,2)`, `comments? text`.
Keys: UQ(`review_id, goal_id`).

### `perf_feedback`
Fields: `from_employee_id? FK → hr_employee`, `to_employee_id FK → hr_employee`,
`review_id? FK → perf_review`, `feedback_type enum FeedbackType`, `message text`,
`is_anonymous bool`, `visibility enum FeedbackVisibility`, `submitted_at timestamptz`.
Keys: IX(`to_employee_id, submitted_at DESC`). Raw SQL: CHECK reporter set unless anonymous.

---

# Part 10 — Training and development (`train_`)

### `train_program`
Fields: `code varchar(32)` UQ, `name varchar(160)`, `category enum TrainingCategory`,
`description? text`, `provider? varchar(160)`, `is_mandatory bool`, `validity_months? smallint`,
`owner_department_id? FK → org_department`, `is_active bool`.

Keys: UQ(`code`).
### `train_course`
Fields: `program_id? FK → train_program`, `code varchar(32)` UQ, `title varchar(160)`,
`description? text`, `duration_hours numeric(5,1)`, `delivery_mode enum DeliveryMode`,
`level enum CourseLevel`, `is_active bool`.
Keys: IX(`program_id`); IX(`delivery_mode`).

### `train_session`
Fields: `course_id FK → train_course`, `trainer_name? varchar(160)`,
`trainer_employee_id? FK → hr_employee`, `start_at timestamptz`, `end_at timestamptz`,
`location_id? FK → core_location`, `meeting_link? varchar(255)`, `capacity smallint`,
`status enum TrainingSessionStatus`.
Keys: IX(`course_id, start_at DESC`); IX(`status, start_at`).

### `train_enrollment`
Fields: `session_id FK → train_session`, `employee_id FK → hr_employee`,
`status enum EnrollmentStatus`, `enrolled_at timestamptz`, `completion_date? date`,
`final_score? numeric(5,2)`, `certificate_issued bool`.
Keys: UQ(`session_id, employee_id`); IX(`employee_id, status`).

### `train_attendance`
Fields: `enrollment_id FK → train_enrollment`, `attendance_date date`,
`status enum TrainingAttendanceStatus`, `minutes_attended? smallint`, `remarks? varchar(300)`.
Keys: UQ(`enrollment_id, attendance_date`).

### `train_assessment`
Fields: `course_id FK → train_course`, `session_id? FK → train_session`, `title varchar(160)`,
`assessment_type enum AssessmentType`, `max_score numeric(6,2)`, `pass_score numeric(6,2)`,
`scheduled_at? timestamptz`, `is_active bool`.
Keys: IX(`course_id`). Raw SQL: CHECK `pass_score <= max_score`.

### `train_assessment_result`
Fields: `assessment_id FK → train_assessment`, `enrollment_id FK → train_enrollment`,
`score? numeric(6,2)`, `result enum AssessmentResultStatus`,
`evaluated_by_employee_id? FK → hr_employee`, `evaluated_at? timestamptz`, `remarks? varchar(300)`.
Keys: UQ(`assessment_id, enrollment_id`).

### `train_certification`
Fields: `employee_id FK → hr_employee`, `course_id? FK → train_course`,
`certification_name varchar(160)`, `issuing_body? varchar(160)`,
`certificate_number? varchar(64)`, `issue_date date`, `expiry_date? date`,
`status enum CertificationStatus`, `attachment_id? FK → core_attachment`,
`verified_by_user_id? FK → auth_user`.
Keys: IX(`employee_id, expiry_date`); IX(`status, expiry_date`).

---

# Part 11 — Operational workforce and office services (`svc_`)

### `svc_category`
Service catalogue for office services, room setup and general assistance.
Fields: `code varchar(32)` UQ (TEA_COFFEE, CLEANING, BIN_EMPTY, PACKAGE_DELIVERY,
DOCUMENT_DELIVERY, MEETING_ROOM_SETUP, GENERAL_ASSISTANCE, …), `name varchar(120)`,
`parent_category_id? FK → svc_category`, `description? varchar(500)`,
`default_priority enum Priority`, `default_sla_minutes integer`,
`requires_requester_confirmation bool`, `requires_photo_evidence bool`, `is_active bool`.
Keys: UQ(`code`); IX(`parent_category_id`).

### `svc_request`
Fields: `request_number varchar(24)` UQ, `service_category_id FK → svc_category`,
`requester_user_id FK → auth_user`, `requester_employee_id? FK → hr_employee`,
`title varchar(160)`, `description? text`, `details? jsonb` (category-specific attributes such as
package sender, tracking number, document destination — attributes only, never relationships),
`priority enum Priority`, `location_id? FK → core_location`,
`meeting_room_booking_id? FK → ops_meeting_room_booking`, `requested_for_at? timestamptz`,
`status enum ServiceRequestStatus`, `assigned_supervisor_employee_id? FK → hr_employee`,
`sla_due_at? timestamptz`, `accepted_at? timestamptz`, `started_at? timestamptz`,
`completed_at? timestamptz`, `verified_at? timestamptz`, `confirmed_at? timestamptz`,
`cancelled_at? timestamptz`, `cancellation_reason? varchar(300)`, `is_escalated bool`,
`escalation_level smallint`.
Keys: UQ(`request_number`); IX(`status, sla_due_at`); IX(`requester_user_id, created_at DESC`);
IX(`service_category_id, status`); IX(`location_id`); IX(`status`) where escalated.

### `svc_assignment`
Assignment of operational staff to a request; many per request over its life.
Fields: `service_request_id FK → svc_request`, `staff_employee_id FK → hr_employee`,
`assignment_role enum ServiceAssignmentRole` (PRIMARY, SUPPORT, SUPERVISOR),
`assignment_method enum AssignmentMethod` (AUTOMATIC, MANUAL, SUPERVISOR_REASSIGNED, SELF_CLAIMED),
`status enum ServiceAssignmentStatus`, `assigned_by_user_id? FK → auth_user`,
`assigned_at timestamptz`, `accepted_at? timestamptz`, `started_at? timestamptz`,
`completed_at? timestamptz`, `rejection_reason? varchar(300)`,
`reassigned_from_assignment_id? FK → svc_assignment`, `assignment_rule_id? FK → svc_assignment_rule`.
Keys: IX(`service_request_id, status`); IX(`staff_employee_id, status`);
IX(`staff_employee_id`) where status in (OFFERED, ACCEPTED). Raw SQL: partial UQ — one active
PRIMARY assignment per request.

### `svc_request_status_history`
Fields: `service_request_id FK → svc_request`, `from_status? enum ServiceRequestStatus`,
`to_status enum ServiceRequestStatus`, `actor_user_id? FK → auth_user`, `note? varchar(300)`,
`occurred_at timestamptz`.
Keys: IX(`service_request_id, occurred_at`).

### `svc_escalation`
Fields: `service_request_id FK → svc_request`, `level smallint`,
`reason enum EscalationReason`, `escalated_by_user_id? FK → auth_user`,
`escalated_to_employee_id? FK → hr_employee`, `escalated_to_role_id? FK → auth_role`,
`note? varchar(500)`, `resolved_at? timestamptz`, `resolution_note? varchar(500)`.
Keys: IX(`service_request_id, created_at DESC`); IX(`resolved_at`) where unresolved.

### `svc_request_feedback`
Fields: `service_request_id FK → svc_request` UQ, `rating smallint`, `comments? varchar(500)`,
`submitted_by_user_id FK → auth_user`, `submitted_at timestamptz`.
Keys: UQ(`service_request_id`).
Raw SQL: CHECK rating between 1 and 5.

### `svc_staff_skill`
Which service categories a staff member may handle.
Fields: `employee_id FK → hr_employee`, `service_category_id FK → svc_category`,
`proficiency enum SkillProficiency`, `certified_at? date`, `is_active bool`.
Keys: UQ(`employee_id, service_category_id`); IX(`service_category_id, is_active`).

### `svc_staff_availability_window`
Recurring weekly availability.
Fields: `employee_id FK → hr_employee`, `day_of_week smallint` (1–7), `start_time time`,
`end_time time`, `is_active bool`.
Keys: UQ(`employee_id, day_of_week, start_time`). Raw SQL: CHECK `end_time > start_time`.

### `svc_staff_unavailability`
One-off blocks from leave, breaks or manual entries.
Fields: `employee_id FK → hr_employee`, `starts_at timestamptz`, `ends_at timestamptz`,
`reason enum UnavailabilityReason`, `leave_application_id? FK → leave_application`,
`note? varchar(300)`.
Keys: IX(`employee_id, starts_at, ends_at`). Raw SQL: exclusion constraint per employee.

### `svc_staff_capacity`
Fields: `employee_id FK → hr_employee` UQ, `max_concurrent_requests smallint`,
`daily_request_limit? smallint`, `is_accepting_assignments bool`,
`current_active_requests smallint`.
Live counter only; workload history is derived from `svc_assignment` timestamps (decision D-13).

Keys: UQ(`employee_id`).
### `svc_assignment_rule`
Automatic assignment configuration per category.
Fields: `service_category_id FK → svc_category`,
`strategy enum AssignmentStrategy` (ROUND_ROBIN, LEAST_LOADED, LOCATION_NEAREST,
SKILL_PRIORITY, MANUAL_ONLY), `priority smallint`, `max_distance_meters? integer`,
`is_active bool`.
Keys: IX(`service_category_id, priority`).

---

# Part 12 — Cafeteria (`cafe_`)

### `cafe_menu_category`
Fields: `name varchar(80)` UQ, `sequence smallint`, `is_active bool`.

Keys: UQ(`name`).
### `cafe_food_item`
Fields: `code varchar(32)` UQ, `name varchar(120)`, `menu_category_id FK → cafe_menu_category`,
`description? varchar(500)`, `unit_price numeric(10,2)`, `currency char(3)`,
`is_vegetarian bool`, `allergens? varchar(300)`, `calories? integer`,
`image_attachment_id? FK → core_attachment`, `is_available bool`, `deleted_at? timestamptz`.
Keys: IX(`menu_category_id, is_available`).

### `cafe_menu`
Fields: `name varchar(120)`, `menu_date date`, `service_period enum ServicePeriod`,
`status enum MenuStatus`, `published_by_user_id? FK → auth_user`, `published_at? timestamptz`.
Keys: UQ(`menu_date, service_period`); IX(`menu_date DESC, status`).

### `cafe_menu_item`
Fields: `menu_id FK → cafe_menu`, `food_item_id FK → cafe_food_item`,
`price_override? numeric(10,2)`, `quantity_available? integer`, `is_available bool`.
Keys: UQ(`menu_id, food_item_id`).

### `cafe_order`
Fields: `order_number varchar(24)` UQ, `employee_id FK → hr_employee`,
`menu_id? FK → cafe_menu`, `ordered_for_date date`, `service_period enum ServicePeriod`,
`status enum CafeteriaOrderStatus`, `total_amount numeric(10,2)`, `currency char(3)`,
`payment_status enum PaymentStatus`, `payment_method? enum CafeteriaPaymentMethod`,
`location_id? FK → core_location`, `notes? varchar(300)`, `placed_at timestamptz`,
`delivered_at? timestamptz`, `cancelled_at? timestamptz`, `cancellation_reason? varchar(300)`.
Keys: IX(`employee_id, placed_at DESC`); IX(`status, ordered_for_date`); IX(`payment_status`).

### `cafe_order_item`
Fields: `order_id FK → cafe_order`, `food_item_id FK → cafe_food_item`, `quantity smallint`,
`unit_price numeric(10,2)`, `amount numeric(10,2)`, `notes? varchar(200)`.
Keys: IX(`order_id`). Raw SQL: CHECK `quantity > 0`.

### `cafe_inventory_item`
Fields: `code varchar(32)` UQ, `name varchar(120)`, `item_category enum InventoryCategory`,
`unit_of_measure varchar(16)`, `reorder_level numeric(12,3)`, `current_stock numeric(12,3)`,
`unit_cost numeric(12,4)`, `currency char(3)`, `is_active bool`.
Keys: IX(`item_category`); IX(`current_stock, reorder_level`) for low-stock queries.

### `cafe_stock_movement`
Append-only stock ledger.
Fields: `inventory_item_id FK → cafe_inventory_item`, `movement_type enum StockMovementType`,
`quantity numeric(12,3)` (signed), `unit_cost? numeric(12,4)`,
`reference_type? enum StockReferenceType`, `reference_id? uuid`,
`performed_by_employee_id FK → hr_employee`, `vendor_id? FK → core_vendor`,
`occurred_at timestamptz`, `note? varchar(300)`.
Keys: IX(`inventory_item_id, occurred_at DESC`); IX(`movement_type, occurred_at`).
Raw SQL: trigger maintains `cafe_inventory_item.current_stock` after insert.

---

# Part 13 — IT helpdesk (`it_`)

### `it_ticket_category`
Fields: `code varchar(32)` UQ, `name varchar(120)`, `parent_category_id? FK → it_ticket_category`,
`default_priority enum Priority`, `default_sla_minutes integer`,
`default_assignee_role_id? FK → auth_role`, `is_active bool`.
Keys: IX(`parent_category_id`).

### `it_ticket`
Fields: `ticket_number varchar(24)` UQ, `title varchar(200)`, `description text`,
`requester_user_id FK → auth_user`, `requester_employee_id? FK → hr_employee`,
`category_id FK → it_ticket_category`, `priority enum Priority`,
`impact enum TicketImpact`, `urgency enum TicketUrgency`, `status enum TicketStatus`,
`current_assignee_user_id? FK → auth_user`, `current_assignee_employee_id? FK → hr_employee`,
`location_id? FK → core_location`, `asset_id? FK → asset`, `sla_due_at? timestamptz`,
`first_response_at? timestamptz`, `resolved_at? timestamptz`, `closed_at? timestamptz`,
`resolution_summary? varchar(500)`, `satisfaction_rating? smallint`,
`satisfaction_comment? varchar(500)`, `is_escalated bool`.
Keys: UQ(`ticket_number`); IX(`status, sla_due_at`); IX(`current_assignee_user_id, status`);
IX(`requester_user_id, created_at DESC`); IX(`category_id, status`); IX(`priority, status`).
Raw SQL: CHECK satisfaction rating between 1 and 5.

### `it_ticket_assignment`
Fields: `ticket_id FK → it_ticket`, `assignee_user_id FK → auth_user`,
`assigned_by_user_id FK → auth_user`, `assigned_at timestamptz`, `unassigned_at? timestamptz`,
`reason? varchar(300)`.
Keys: IX(`ticket_id, assigned_at DESC`); IX(`assignee_user_id`) where not unassigned.

### `it_ticket_comment`
Fields: `ticket_id FK → it_ticket`, `author_user_id FK → auth_user`, `body text`,
`is_internal bool`, `deleted_at? timestamptz`.
Keys: IX(`ticket_id, created_at`). Attachments via `core_attachment_link`.

### `it_ticket_status_history`
Fields: `ticket_id FK → it_ticket`, `from_status? enum TicketStatus`,
`to_status enum TicketStatus`, `actor_user_id? FK → auth_user`, `note? varchar(300)`,
`occurred_at timestamptz`.
Keys: IX(`ticket_id, occurred_at`).

### `it_ticket_resolution`
Fields: `ticket_id FK → it_ticket` UQ, `resolved_by_user_id FK → auth_user`,
`resolution_type enum ResolutionType`, `summary varchar(500)`, `root_cause? varchar(500)`,
`resolved_at timestamptz`, `time_spent_minutes? integer`.

Keys: UQ(`ticket_id`).
### `it_ticket_escalation`
Fields: `ticket_id FK → it_ticket`, `level smallint`, `reason enum EscalationReason`,
`escalated_by_user_id? FK → auth_user`, `escalated_to_user_id? FK → auth_user`,
`escalated_to_role_id? FK → auth_role`, `note? varchar(500)`, `resolved_at? timestamptz`.
Keys: IX(`ticket_id, created_at DESC`); IX(`resolved_at`) where unresolved.

---

# Part 14 — Asset management (`asset_`)

### `asset_category`
Fields: `code varchar(32)` UQ, `name varchar(120)`, `parent_category_id? FK → asset_category`,
`is_it_asset bool`, `requires_serial_number bool`, `depreciation_rate_percent? numeric(5,2)`,
`useful_life_months? smallint`, `is_active bool`.
Keys: IX(`parent_category_id`).

### `asset`
Fields: `asset_tag varchar(32)` UQ, `name varchar(160)`, `category_id FK → asset_category`,
`serial_number? varchar(120)`, `manufacturer? varchar(120)`, `model? varchar(120)`,
`purchase_date? date`, `purchase_cost? numeric(14,2)`, `currency? char(3)`,
`vendor_id? FK → core_vendor`, `warranty_expiry_date? date`, `status enum AssetStatus`,
`condition enum AssetCondition`, `current_custodian_employee_id? FK → hr_employee`,
`current_location_id? FK → core_location`, `owning_department_id? FK → org_department`,
`is_it_asset bool`, `notes? text`, `deleted_at? timestamptz`.
Keys: UQ(`asset_tag`); raw SQL partial UQ(`category_id, serial_number`);
IX(`category_id, status`); IX(`current_custodian_employee_id`); IX(`status`);
IX(`warranty_expiry_date`).

### `asset_assignment`
Fields: `asset_id FK → asset`, `employee_id FK → hr_employee`,
`assigned_by_user_id FK → auth_user`, `assigned_at timestamptz`,
`expected_return_at? timestamptz`, `returned_at? timestamptz`,
`condition_on_assignment enum AssetCondition`, `condition_on_return? enum AssetCondition`,
`received_by_user_id? FK → auth_user`, `return_notes? varchar(300)`,
`status enum AssetAssignmentStatus`, `acknowledgment_attachment_id? FK → core_attachment`.
Keys: IX(`employee_id, status`); IX(`asset_id, assigned_at DESC`); raw SQL partial UQ on
`asset_id` where status is ACTIVE. Return is recorded on this row rather than a duplicate
`asset_return` table (decision D-14).

### `asset_transfer`
Fields: `asset_id FK → asset`, `from_employee_id? FK → hr_employee`,
`to_employee_id FK → hr_employee`, `from_department_id? FK → org_department`,
`to_department_id? FK → org_department`, `from_location_id? FK → core_location`,
`to_location_id? FK → core_location`, `requested_by_user_id FK → auth_user`,
`approved_by_user_id? FK → auth_user`, `transfer_date date`,
`status enum AssetTransferStatus`, `reason? varchar(300)`.
Keys: IX(`asset_id, transfer_date DESC`); IX(`status`).

### `asset_maintenance`
Fields: `asset_id FK → asset`, `maintenance_type enum AssetMaintenanceType`,
`reported_by_user_id? FK → auth_user`, `vendor_id? FK → core_vendor`,
`ticket_id? FK → it_ticket`, `scheduled_date? date`, `started_at? timestamptz`,
`completed_at? timestamptz`, `cost? numeric(14,2)`, `currency? char(3)`,
`status enum AssetMaintenanceStatus`, `description varchar(500)`, `resolution? varchar(500)`,
`next_due_date? date`.
Keys: IX(`asset_id, scheduled_date DESC`); IX(`status, scheduled_date`).

### `asset_history`
Append-only lifecycle timeline.
Fields: `asset_id FK → asset`, `event_type enum AssetEventType`,
`from_status? enum AssetStatus`, `to_status? enum AssetStatus`,
`employee_id? FK → hr_employee`, `actor_user_id? FK → auth_user`,
`reference_type? enum AssetEventReferenceType`, `reference_id? uuid`, `note? varchar(300)`,
`occurred_at timestamptz`.
Keys: IX(`asset_id, occurred_at DESC`).

---

# Part 15 — Facilities (`fac_`)

### `fac_maintenance_request`
Fields: `request_number varchar(24)` UQ, `location_id FK → core_location`,
`category enum FacilityMaintenanceCategory`, `title varchar(200)`, `description text`,
`priority enum Priority`, `reported_by_user_id FK → auth_user`,
`reported_by_employee_id? FK → hr_employee`, `status enum FacilityRequestStatus`,
`sla_due_at? timestamptz`, `completed_at? timestamptz`, `verified_at? timestamptz`,
`verified_by_user_id? FK → auth_user`, `cost? numeric(14,2)`, `currency? char(3)`.
Keys: UQ(`request_number`); IX(`status, sla_due_at`); IX(`location_id, status`); IX(`category`).

### `fac_maintenance_assignment`
Fields: `maintenance_request_id FK → fac_maintenance_request`,
`assignee_employee_id? FK → hr_employee`, `vendor_id? FK → core_vendor`,
`assigned_by_user_id FK → auth_user`, `assigned_at timestamptz`, `started_at? timestamptz`,
`completed_at? timestamptz`, `status enum MaintenanceAssignmentStatus`, `note? varchar(300)`.
Keys: IX(`maintenance_request_id, assigned_at DESC`); IX(`assignee_employee_id, status`).
Raw SQL: CHECK exactly one of `assignee_employee_id`, `vendor_id`.

### `fac_maintenance_inspection`
Fields: `location_id? FK → core_location`, `asset_id? FK → asset`,
`maintenance_request_id? FK → fac_maintenance_request`,
`inspection_type enum InspectionType`, `scheduled_date date`,
`performed_by_employee_id? FK → hr_employee`, `performed_at? timestamptz`,
`outcome enum InspectionOutcome`, `findings? text`, `next_due_date? date`,
`status enum InspectionStatus`.
Keys: IX(`scheduled_date, status`); IX(`location_id, scheduled_date DESC`); IX(`next_due_date`).

### `fac_maintenance_status_history`
Fields: `maintenance_request_id FK → fac_maintenance_request`,
`from_status? enum FacilityRequestStatus`, `to_status enum FacilityRequestStatus`,
`actor_user_id? FK → auth_user`, `note? varchar(300)`, `occurred_at timestamptz`.
Keys: IX(`maintenance_request_id, occurred_at`).

---

# Part 16 — Other office operations (`ops_`)

### `ops_visitor`
Fields: `full_name varchar(160)`, `company? varchar(160)`, `phone varchar(32)`,
`email? varchar(160)`, `id_type enum VisitorIdType`, `id_number_encrypted? bytea`,
`is_blacklisted bool`, `blacklist_reason? varchar(300)`, `deleted_at? timestamptz`.
Keys: IX(`phone`); IX(`full_name`).

### `ops_visitor_visit`
Fields: `visitor_id FK → ops_visitor`, `host_employee_id FK → hr_employee`,
`purpose varchar(300)`, `expected_at timestamptz`, `expected_duration_minutes? smallint`,
`location_id? FK → core_location`, `badge_number? varchar(32)`,
`status enum VisitorVisitStatus`, `approval_request_id? FK → core_approval_request`,
`approved_by_user_id? FK → auth_user`, `approved_at? timestamptz`,
`checked_in_at? timestamptz`, `checked_out_at? timestamptz`, `escort_required bool`,
`vehicle_number? varchar(32)`, `visit_notes? varchar(500)`.
Keys: IX(`status, expected_at`); IX(`visitor_id, expected_at DESC`);
IX(`host_employee_id, expected_at DESC`). Raw SQL: CHECK checkout after check-in.
Visitor approval is implemented with the shared workflow, not a duplicate approval table (D-05).

### `ops_meeting_room_booking`
Fields: `location_id FK → core_location` (must be a bookable ROOM),
`booked_by_employee_id FK → hr_employee`, `title varchar(160)`, `purpose? varchar(300)`,
`attendee_count smallint`, `start_at timestamptz`, `end_at timestamptz`,
`status enum MeetingBookingStatus`, `approval_request_id? FK → core_approval_request`,
`setup_required bool`, `setup_service_request_id? FK → svc_request`,
`recurrence_rule? varchar(200)`, `cancellation_reason? varchar(300)`.
Keys: IX(`location_id, start_at`); IX(`booked_by_employee_id, start_at DESC`);
IX(`status, start_at`). Raw SQL: CHECK `end_at > start_at`; exclusion constraint preventing
overlapping active bookings in the same room.

### `ops_parking_allocation`
Fields: `parking_bay_location_id FK → core_location` (must be PARKING_BAY),
`employee_id FK → hr_employee`, `vehicle_number varchar(32)`,
`vehicle_type enum VehicleType`, `allocated_from date`, `allocated_to? date`,
`status enum ParkingAllocationStatus`, `approval_request_id? FK → core_approval_request`,
`allocated_by_user_id? FK → auth_user`, `notes? varchar(300)`.
Keys: IX(`employee_id, status`); IX(`parking_bay_location_id, status`); raw SQL partial UQ for
one ACTIVE allocation per bay and per vehicle.

### `ops_announcement`
Fields: `title varchar(200)`, `body text`, `category enum AnnouncementCategory`,
`audience_type enum AnnouncementAudienceType`, `status enum AnnouncementStatus`,
`published_by_user_id? FK → auth_user`, `published_at? timestamptz`, `expires_at? timestamptz`,
`is_pinned bool`, `requires_acknowledgment bool`, `deleted_at? timestamptz`.
Keys: IX(`status, published_at DESC`); IX(`expires_at`) where published.

### `ops_announcement_audience`
Targeting rows for branch, department, role or individual audiences.
Fields: `announcement_id FK → ops_announcement`,
`audience_type enum AnnouncementAudienceType`, `branch_id? FK → core_branch`,
`department_id? FK → org_department`, `role_id? FK → auth_role`,
`employee_id? FK → hr_employee`.
Keys: IX(`announcement_id`); IX(`department_id`); IX(`branch_id`); IX(`role_id`).
Raw SQL: CHECK exactly one target column matching `audience_type`.

### `ops_announcement_read`
Fields: `announcement_id FK → ops_announcement`, `user_id FK → auth_user`,
`read_at timestamptz`, `acknowledged_at? timestamptz`.
Keys: UQ(`announcement_id, user_id`).

### `ops_recognition`
Fields: `recognized_employee_id FK → hr_employee`,
`recognized_by_employee_id FK → hr_employee`, `category enum RecognitionCategory`,
`title varchar(160)`, `message text`, `points? integer`, `is_public bool`,
`approved_by_user_id? FK → auth_user`.
Keys: IX(`recognized_employee_id, created_at DESC`); IX(`category`).

### `ops_grievance`
Fields: `case_number varchar(24)` UQ, `raised_by_employee_id FK → hr_employee`,
`is_anonymous bool`, `against_employee_id? FK → hr_employee`,
`category enum GrievanceCategory`, `severity enum GrievanceSeverity`, `subject varchar(200)`,
`description text`, `confidentiality enum ConfidentialityLevel`,
`status enum GrievanceStatus`, `assigned_investigator_employee_id? FK → hr_employee`,
`approval_request_id? FK → core_approval_request`, `submitted_at timestamptz`,
`acknowledged_at? timestamptz`, `resolved_at? timestamptz`, `resolution_summary? text`,
`deleted_at? timestamptz`.
Keys: UQ(`case_number`); IX(`status, submitted_at DESC`); IX(`raised_by_employee_id`);
IX(`assigned_investigator_employee_id`). Access: `grievance.case.read` plus explicit case
membership; never exposed to AI tools.

### `ops_grievance_comment`
Fields: `grievance_id FK → ops_grievance`, `author_user_id FK → auth_user`, `body text`,
`is_internal bool`, `deleted_at? timestamptz`.
Keys: IX(`grievance_id, created_at`).

### `ops_grievance_status_history`
Fields: `grievance_id FK → ops_grievance`, `from_status? enum GrievanceStatus`,
`to_status enum GrievanceStatus`, `actor_user_id? FK → auth_user`, `note? varchar(300)`,
`occurred_at timestamptz`.
Keys: IX(`grievance_id, occurred_at`).

---

# Part 17 — AI and reporting (`ai_`, `rep_`)

AI tables are separate from business tables. An AI workflow may only propose actions; approval of
payroll, leave, grievances and employment actions always stays with a human approver through
`core_approval_request` (decision D-06).

### `ai_conversation`
Fields: `user_id FK → auth_user`, `title? varchar(200)`, `module_context? enum ModuleCode`,
`status enum AiConversationStatus`, `last_message_at? timestamptz`, `deleted_at? timestamptz`.
Keys: IX(`user_id, last_message_at DESC`).

### `ai_message`
Fields: `conversation_id FK → ai_conversation`, `role enum AiMessageRole`
(USER, ASSISTANT, SYSTEM, TOOL), `content text`, `model? varchar(64)`,
`prompt_tokens? integer`, `completion_tokens? integer`, `tool_name? varchar(64)`,
`tool_payload? jsonb`.
Keys: IX(`conversation_id, created_at`). Attachments via `core_attachment_link`.

### `ai_workflow_execution`
Fields: `conversation_id? FK → ai_conversation`, `requested_by_user_id FK → auth_user`,
`workflow_code varchar(64)`, `intent? varchar(200)`, `status enum AiExecutionStatus`,
`input? jsonb`, `output? jsonb`, `error_message? varchar(500)`,
`requires_human_approval bool`, `approval_request_id? FK → core_approval_request`,
`started_at timestamptz`, `completed_at? timestamptz`.
Keys: IX(`requested_by_user_id, started_at DESC`); IX(`status, started_at`); IX(`workflow_code`).

### `ai_action_audit`
Every action the assistant attempts, allowed or blocked.
Fields: `ai_workflow_execution_id? FK → ai_workflow_execution`,
`actor_user_id? FK → auth_user`, `action_code varchar(96)`, `target_entity_type? varchar(64)`,
`target_entity_id? uuid`, `risk_level enum AiRiskLevel`, `permission_checked varchar(96)`,
`was_allowed bool`, `blocked_reason? varchar(300)`, `executed_at timestamptz`,
`payload_summary? jsonb`.
Keys: IX(`executed_at DESC`); IX(`action_code, was_allowed`); IX(`actor_user_id, executed_at DESC`).

### `ai_action_policy`
Server-side allow-list that overrides model behaviour.
Fields: `action_code varchar(96)` UQ, `risk_level enum AiRiskLevel`, `is_allowed bool`,
`requires_human_approval bool`, `max_auto_executions_per_day? smallint`, `notes? varchar(300)`.
Keys: UQ(`action_code`).
Seed rule: `payroll.run.approve`, `leave.application.approve`, `grievance.resolve` and every
employment action are seeded with `is_allowed = false` and `requires_human_approval = true`.

### `rep_workforce_plan`
Fields: `code varchar(32)`, `name varchar(160)`, `period_year smallint`,
`plan_type enum WorkforcePlanType`, `scenario enum WorkforcePlanScenario`,
`status enum WorkforcePlanStatus`, `created_by_user_id FK → auth_user`,
`approved_by_user_id? FK → auth_user`, `approved_at? timestamptz`, `notes? text`.
Keys: UQ(`code, period_year, scenario`).

### `rep_workforce_plan_line`
Fields: `workforce_plan_id FK → rep_workforce_plan`, `department_id FK → org_department`,
`designation_id? FK → org_designation`, `current_headcount integer`,
`planned_headcount integer`, `planned_cost numeric(16,2)`, `currency char(3)`,
`gap_reason? varchar(300)`.
Keys: raw SQL UQ(`workforce_plan_id, department_id, COALESCE(designation_id, …)`).

### `rep_report_definition`
Fields: `code varchar(48)` UQ, `name varchar(160)`, `module enum ModuleCode`,
`description? varchar(500)`, `query_definition jsonb` (declarative dataset, filters and grouping
executed by the reporting service — never user-supplied SQL), `parameter_schema? jsonb`,
`output_format enum ReportOutputFormat`, `required_permission_code varchar(96)`,
`owner_user_id? FK → auth_user`, `is_system bool`, `is_active bool`, `version integer`.
Keys: IX(`module, is_active`).

### `rep_report_execution`
Fields: `report_definition_id FK → rep_report_definition`,
`requested_by_user_id FK → auth_user`, `parameters? jsonb`,
`status enum ReportExecutionStatus`, `started_at timestamptz`, `completed_at? timestamptz`,
`duration_ms? integer`, `row_count? integer`, `output_attachment_id? FK → core_attachment`,
`error_message? varchar(500)`.
Keys: IX(`report_definition_id, started_at DESC`); IX(`requested_by_user_id, started_at DESC`).

---

# 18. Cross-namespace relationships

The foreign keys that cross a namespace boundary. Everything else points at `core_*` or `org_*`
shared entities.

| From | To | Cardinality | Purpose |
| --- | --- | --- | --- |
| `hr_employee.user_id` | `auth_user.id` | 0..1 : 1 | One login account per employee at most |
| `hr_employee.position_id` | `org_position.id` | N : 1 | Structural assignment |
| `hr_employee.department_id` | `org_department.id` | N : 1 | Denormalised mirror of the position's department |
| `hr_employee.manager_employee_id` | `hr_employee.id` | N : 1 | Reporting line |
| `org_department.head_employee_id` | `hr_employee.id` | N : 1 | Circular with `hr_employee.department_id`; nullable |
| `hr_employee_payroll_profile.tax_regime_id` | `pay_tax_regime.id` | N : 1 | HR references payroll tax setup |
| `att_attendance_record.leave_application_id` | `leave_application.id` | N : 1 | Attendance reflects approved leave |
| `att_overtime_record.payslip_line_id` | `pay_payslip_line.id` | N : 1 | Overtime paid on a payslip |
| `svc_request.meeting_room_booking_id` | `ops_meeting_room_booking.id` | N : 1 | Room setup request |
| `ops_meeting_room_booking.setup_service_request_id` | `svc_request.id` | 0..1 : 1 | Circular; both nullable |
| `it_ticket.asset_id` | `asset.id` | N : 1 | Faulty asset |
| `asset_maintenance.ticket_id` | `it_ticket.id` | N : 1 | Ticket that triggered maintenance |
| `fac_maintenance_inspection.asset_id` | `asset.id` | N : 1 | Asset inspection |
| `cafe_stock_movement.vendor_id` | `core_vendor.id` | N : 1 | Purchase source |
| `core_audit_log.ai_execution_id` | `ai_workflow_execution.id` | N : 1 | AI attribution |
| `core_notification.recipient_user_id` | `auth_user.id` | N : 1 | Delivery target |
| `core_attachment_link.entity_id` | any entity | N : 1 | Polymorphic by design (D-11) |
| `core_approval_request.subject_id` | any approval subject | N : 1 | Polymorphic by design (D-05) |

## 19. Table count by namespace

| Namespace | Tables |
| --- | --- |
| `core_` | 14 |
| `org_` | 6 |
| `hr_` | 16 |
| `auth_` | 9 |
| `att_` | 10 |
| `leave_` | 8 |
| `pay_` | 15 |
| `rec_` | 10 |
| `perf_` | 6 |
| `train_` | 8 |
| `svc_` | 11 |
| `cafe_` | 8 |
| `it_` | 7 |
| `asset_` | 6 |
| `fac_` | 4 |
| `ops_` | 11 |
| `ai_` | 5 |
| `rep_` | 4 |
| **Total** | **158** |

## Appendix A — Database defaults

Every column that carries a database default, grouped by category. Generated from
`server/prisma/schema.prisma` and consistent with the generated DDL in the initial migration.

### A.1 Technical defaults

| Default | Tables | Rationale |
| --- | --- | --- |
| `id` → `uuid(7)` | all 41 tables | Time-ordered UUID, index-friendly, generated per row |
| `created_at` → `now()` | all 41 tables | Row creation instant |
| `occurred_at`, `submitted_at`, `acted_at` → `now()` | `core_audit_log`, `core_approval_request`, `core_approval_action` | Event instant defaults to the insert time |

### A.2 Semantic defaults

| Table | Column | Default | Category | Rationale |
| --- | --- | --- | --- | --- |
| `auth_permission` | `is_sensitive` | `false` | security | Not sensitive unless flagged |
| `auth_role` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `auth_role` | `is_system` | `false` | flag | Seeded system roles are marked explicitly |
| `auth_role` | `priority` | `100` | business | Baseline precedence; a higher value wins (architecture section 13) |
| `auth_user` | `failed_login_count` | `0` | security | Counter starts at zero |
| `auth_user` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `auth_user` | `is_locked` | `false` | security | Account unlocked on creation |
| `auth_user` | `mfa_enabled` | `false` | security | MFA is opt-in per account |
| `auth_user` | `must_change_password` | `false` | security | No forced reset unless an administrator sets one |
| `auth_user_role_assignment` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `core_approval_request` | `status` | `PENDING` | lifecycle | Initial lifecycle state |
| `core_approval_workflow` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `core_approval_workflow` | `version` | `1` | business | Versioned definitions start at 1 |
| `core_approval_workflow_step` | `can_delegate` | `true` | business | Delegation permitted unless the workflow forbids it |
| `core_approval_workflow_step` | `is_optional` | `false` | flag | Steps mandatory unless marked optional |
| `core_approval_workflow_step` | `min_approvals` | `1` | business | One approval unless the workflow sets more |
| `core_attachment` | `is_confidential` | `false` | security | Not confidential unless flagged |
| `core_branch` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `core_location` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `core_location` | `is_bookable` | `false` | flag | Not bookable unless flagged |
| `core_notification` | `status` | `PENDING` | lifecycle | Initial lifecycle state |
| `core_notification_preference` | `is_enabled` | `true` | flag | Notifications opted in by default |
| `core_organization` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `core_vendor` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `hr_contract` | `status` | `DRAFT` | lifecycle | Initial lifecycle state |
| `hr_document_type` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `hr_document_type` | `is_confidential` | `false` | security | Not confidential unless flagged |
| `hr_document_type` | `is_mandatory` | `false` | flag | Set explicitly per document type |
| `hr_document_type` | `requires_expiry` | `false` | flag | Set explicitly per document type |
| `hr_employee` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `hr_employee_address` | `is_primary` | `false` | flag | Set explicitly on the chosen row |
| `hr_employee_document` | `is_confidential` | `false` | security | Not confidential unless flagged |
| `hr_employee_document` | `status` | `PENDING` | lifecycle | Initial lifecycle state |
| `hr_employee_emergency_contact` | `is_primary` | `false` | flag | Set explicitly on the chosen row |
| `hr_employee_payroll_profile` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `hr_employee_transfer` | `status` | `DRAFT` | lifecycle | Initial lifecycle state |
| `hr_exit_clearance_item` | `status` | `PENDING` | lifecycle | Initial lifecycle state |
| `hr_offboarding_case` | `status` | `INITIATED` | lifecycle | Initial lifecycle state |
| `hr_offboarding_task` | `status` | `PENDING` | lifecycle | Initial lifecycle state |
| `hr_onboarding_case` | `status` | `NOT_STARTED` | lifecycle | Initial lifecycle state |
| `hr_onboarding_task` | `status` | `PENDING` | lifecycle | Initial lifecycle state |
| `hr_probation_record` | `outcome` | `PENDING` | lifecycle | Evaluation pending until recorded |
| `org_department` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `org_designation` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `org_designation` | `is_managerial` | `false` | flag | Set explicitly on the designation |
| `org_employment_status` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `org_employment_status` | `is_terminal` | `false` | flag | Terminal statuses are marked explicitly |
| `org_employment_type` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `org_employment_type` | `is_contractor` | `false` | flag | Set explicitly per employment type |
| `org_employment_type` | `is_payroll_eligible` | `true` | business | Most employment types are payable |
| `org_employment_type` | `requires_end_date` | `false` | flag | Set explicitly per employment type |
| `org_holiday` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `org_holiday` | `is_recurring_annually` | `false` | flag | One-off unless marked recurring |
| `org_position` | `headcount` | `1` | business | A position starts with one slot |
| `org_position` | `is_active` | `true` | lifecycle | Created active; deactivation is an explicit action |
| `org_position` | `is_approved` | `false` | business | Creating a position is not an approval (P8-B) |

Categories: **technical** (identifier and timestamp plumbing), **lifecycle** (initial state of a
state machine), **flag** (a boolean that is only true or false by convention), **security** (a
control that must fail safe), **business** (a value with business meaning that a seed or an
operator may override).

Defaults that were removed rather than documented: `core_organization.default_currency` (`PKR`)
and `hr_exit_interview.would_recommend` / `would_rehire` (`false`). The currency is supplied at
provisioning, and the two exit-interview answers are nullable so that "no" and "not answered"
stay distinguishable.
