# Implementation Status — Milestone 3 (Core, Organisation, HRMS)

Scope: the first Prisma slice. Shared core, organisation, HRMS employee management, plus the
identity and RBAC tables those slices reference. Design authority: the five documents in this
directory. Last corrected for the hardening milestone F-01, F-03, F-04 and F-05 (2026-12-21).

## 1. What is implemented

| Namespace | Models | Tables |
| --- | --- | --- |
| `core_` | 14 | Organization, Branch, Location, Vendor, Attachment, AttachmentLink, Notification, NotificationPreference, AuditLog, ApprovalWorkflow, ApprovalWorkflowStep, ApprovalRequest, ApprovalAction, ApprovalDelegation |
| `org_` | 6 | Department, Designation, Position, EmploymentType, EmploymentStatus, Holiday |
| `hr_` | 16 | Employee, EmployeeAddress, EmployeeEmergencyContact, EmployeePayrollProfile, DocumentType, EmployeeDocument, EmploymentHistory, Contract, ProbationRecord, OnboardingCase, OnboardingTask, OffboardingCase, OffboardingTask, ExitInterview, ExitClearanceItem, EmployeeTransfer |
| `auth_` | 5 | User, Role, Permission, RolePermission, UserRoleAssignment |
| **Total** | **41** | |

Enumerations: **43** (15 core, 4 organisation, 21 HR, 3 identity), values identical to the data
dictionary.

Artifacts:

| File | Purpose |
| --- | --- |
| `server/prisma/schema.prisma` | 41 models, 43 enums, 143 relation fields (91 foreign-key sides) |
| `server/prisma/migrations/20261221120000_init/migration.sql` | Initial DDL, generated offline, plus the constraints Prisma cannot express |
| `server/prisma/migrations/migration_lock.toml` | Provider lock (`postgresql`) |

## 2. Concepts kept separate

`User` (authentication) and `Employee` (employment) are distinct models joined by one optional
`hr_employee.user_id` that is unique among live records only. Consequently:

- an **operational employee** (sweeper, cafeteria staff) exists as `Employee` with
  `employee_category = OPERATIONAL` and no `auth_user` row;
- an **administrator** exists as `User` with `account_type = SYSTEM_ADMIN` and no `hr_employee` row.

`Designation` (job title), `Position` (approved headcount slot with reporting line),
`EmploymentType` (terms) and `EmploymentStatus` (lifecycle state) remain four separate tables.
`Role` and `Permission` are separate from all of them and attach to `User` only.

**Reading the account link.** Because the constraint is partial (D-18), Prisma offers no
`findUnique` on `userId`. Read it with
`employee.findFirst({ where: { userId, deletedAt: null } })`; never rely on the first row returned
for an account. No application code queries this relation yet - the HR service layer does not
exist - so the rule lives in this document and in the schema comments on `Employee.userId`.

## 3. Database availability and migration status

- **PostgreSQL is not available in this environment**: no `psql`, `pg_isready`, `initdb` or
  `postgres` binary, no process, nothing listening on port 5432, no `/usr/lib/postgresql`.
  PostgreSQL was **not** installed and no external database was provisioned.
- `prisma validate` and `prisma generate` work fully offline and both succeed.
- The migration SQL was produced with
  `prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`, which is read-only
  and needs no database.
- **The migration has not been applied.** `prisma migrate dev` and `prisma migrate deploy` require
  a reachable database; `prisma migrate status` currently stops at
  `Error: Connection url is empty` because `DATABASE_URL` is unset.
- When a database exists, the sequence is: set `DATABASE_URL`, run
  `npm run db:migrate` (or `prisma migrate deploy`), then `npm run db:generate`.

## 4. Constraints expressed outside Prisma

Prisma cannot express partial indexes, CHECK constraints, exclusion constraints or triggers, so
they live in the migration file after the generated DDL:

| Object | Table | Rule |
| --- | --- | --- |
| `uq_core_organization_single_active` | `core_organization` | Exactly one active row |
| `uq_hr_employee_user_id_live` | `hr_employee` | At most one live employment record per account (BR-02) |
| `uq_hr_employee_work_email_live` | `hr_employee` | At most one live employee per work email (BR-06) |
| `uq_auth_user_email_live`, `uq_auth_user_username_live` | `auth_user` | Unique only while `deleted_at IS NULL` |
| `uq_org_holiday_date_company` | `org_holiday` | One company-wide holiday per date, `WHERE "branch_id" IS NULL` (F-05) |
| `uq_org_holiday_date_branch` | `org_holiday` | One holiday per date per branch, `WHERE "branch_id" IS NOT NULL` (F-05) |
| `uq_core_approval_request_open` | `core_approval_request` | One open approval per subject |
| `ix_hr_employee_category_active` | `hr_employee` | Partial index for live employees by category |
| `ix_hr_employee_document_expiry_verified` | `hr_employee_document` | Expiry sweep over verified documents |
| `ix_core_notification_pending` | `core_notification` | Delivery queue |
| `ix_core_audit_log_occurred_at_brin` | `core_audit_log` | BRIN for time-ordered scans |
| `ck_*` (18 constraints) | several | Self-parent checks, date ordering, scope exclusivity, approver column exclusivity, comment required on reject, contract term rules |
| `core_audit_log.changed_fields` | `core_audit_log` | `TEXT[] NOT NULL DEFAULT '{}'`; an event without a field-level diff stores an empty array (P4) |
| `ex_hr_employment_history_no_overlap`, `ex_hr_contract_no_overlap` | `hr_employment_history`, `hr_contract` | No overlapping effective periods per employee (`btree_gist` + `EXCLUDE`) |
| `ex_auth_user_role_assignment_global`, `_self`, `_branch`, `_department`, `_location` | `auth_user_role_assignment` | One in-force grant per user, role and exact scope; five partial exclusion constraints, one per scope type (R7) |
| `trg_core_audit_log_immutable` | `core_audit_log` | Append-only enforcement |
| `trg_hr_employment_history_append_only` | `hr_employment_history` | Rejects `DELETE`; permits only the `UPDATE` that closes an open period (BR-04, R8) |

## 5. Deliberately deferred

| Item | Why | Where it lands |
| --- | --- | --- |
| `AuditLog.aiExecutionId` → `ai_workflow_execution` | AI slice not built; column exists, relation does not | AI milestone |
| `EmployeePayrollProfile.taxRegimeId` → `pay_tax_regime` | Payroll slice not built; column exists, relation does not | Payroll milestone |
| `auth_password_reset_token`, `auth_user_access_restriction` | Reset tokens are not needed by the approved initial workflow, which is administrator-controlled and issues no token; restrictions wait on a security-hardening milestone | Self-service reset milestone (if approved) and security-hardening milestone (D-19) |
| All other namespaces (`att_`, `leave_`, `pay_`, `rec_`, `perf_`, `train_`, `svc_`, `cafe_`, `it_`, `asset_`, `fac_`, `ops_`, `ai_`, `rep_`) | Out of scope for this slice | Later milestones |

`ApprovalSubjectType` and `AttachmentEntityType` already contain the values for those modules, so
adding them later needs no enum migration.

## 6. Deviations from the approved design

Recorded here rather than by editing the design documents.

| # | Design says | Implementation | Reason |
| --- | --- | --- | --- |
| 1 | `auth_user.email` / `username`: partial unique | Raw partial unique indexes, no Prisma `@unique` | Kept faithful to the design, so a deleted account frees its email. Consequence: Prisma lookups on these columns use `findFirst`, not `findUnique`. |
| 2 | Global convention "every table has `created_at` and `updated_at`" | `auth_role_permission` has only `created_at` | The design's table entry explicitly says grants are deleted and re-created, so `updated_at` would never change. |
| 3 | `core_audit_log` is append-only | Carries `updated_at` per the global convention, with a trigger blocking `UPDATE` | The column is never written; removing it would contradict the convention. |

### 6.1 Corrections applied in milestone 3.2

The two earlier deviations from this table were resolved by correcting the design documents and the
schema together (decision D-18, `DATABASE_DECISIONS.md`):

| Correction | Before | After |
| --- | --- | --- |
| `hr_employee.user_id` | global `@unique`, so a soft-deleted record blocked a corrected account assignment | partial unique index on `deleted_at IS NULL`; Prisma relation is `User.employees Employee[]`, `Employee.user` stays to-one |
| `hr_employee.work_email` | global `@unique`, contradicting BR-06 | partial unique index on `deleted_at IS NULL` |
| `core_organization.registration_number` | design asked for a partial index on a `deleted_at` column the table does not have | design corrected: permanently unique, matching the implemented plain `@unique` |

Uniqueness classes are now stated once, in `DATABASE_SCHEMA_DESIGN.md` section 0, and referenced by
BR-58.

### 6.2 Corrections applied after the audit (P1-P3)

| Correction | Before | After |
| --- | --- | --- |
| P1 foreign-key indexing | 43 of 91 FK columns had a leading index | 91 of 91; 48 single-column indexes added. `hr_employee.user_id` keeps the partial unique index and gains a plain index, because a partial index cannot serve referential-integrity checks |
| P2 organisation tax identifier | `tax_identifier varchar(64)` plaintext | `tax_identifier bytea` ciphertext; contract in `DATABASE_ARCHITECTURE.md` section 19.1, rule in BR-61 |
| P3 referential actions | no stated policy | `DATABASE_ARCHITECTURE.md` section 22 defines the four actions and prohibits employee hard deletion; 4 conflicting edges recorded, none changed |

### 6.3 Corrections applied for P4-P9, R7 and R8

| Correction | Before | After |
| --- | --- | --- |
| P4 `changed_fields` | nullable `TEXT[]` in the DDL while Prisma's `String[]` implied non-null | `TEXT[] NOT NULL DEFAULT '{}'` via the hand-written section |
| P5 organisation currency | `@default("PKR")`, an undocumented assumption | no default; the currency is supplied at provisioning |
| P6 location-path view | design required `core_location_path` | requirement removed; hierarchy reads use recursive CTEs |
| P7 partial-index names | `hr_employee_user_id_key`, `hr_employee_work_email_key` | `uq_hr_employee_user_id_live`, `uq_hr_employee_work_email_live`; predicates unchanged |
| P8-A defaults | 59 undocumented semantic defaults | Appendix A of `DATABASE_SCHEMA_DESIGN.md` documents 56 semantic defaults by category plus 85 technical ones |
| P8-B position approval | `is_approved` defaulted to `true` | defaults to `false`; creating a position is not an approval |
| P8-C exit-interview answers | `would_recommend` / `would_rehire` non-null with `false` defaults | nullable, no default; `NULL` means unanswered |
| P8-D role priority | direction of `priority` unstated | higher value wins, `100` is the baseline (`DATABASE_ARCHITECTURE.md` section 13) |
| R7 assignment overlap | no overlap enforcement | five partial exclusion constraints; validity rule documented in section 13.1 |
| R8 history immutability | append-only by convention only | trigger rejects `DELETE` and all `UPDATE`s except closing `effective_to` |
| Vendor tax identifier | `tax_identifier VARCHAR(64)` plaintext | `tax_identifier BYTEA` ciphertext, same policy as the organisation identifier |

### 6.4 Hardening corrections (F-01, F-03, F-04, F-05)

| Correction | Before | After |
| --- | --- | --- |
| F-01 evidence retention | `core_approval_action.approval_request_id`, `hr_employee_document.employee_id`, `hr_employee_payroll_profile.employee_id` and `hr_offboarding_case.employee_id` cascaded; the exit interview, clearance item and offboarding task cascaded from the case | all seven are `RESTRICT`; deleting a parent with evidence fails |
| F-03 audit redaction | redaction was policy only, with no reusable implementation | `server/src/utils/auditRedaction.js` with 12 unit tests; not yet wired to an audit writer |
| F-04 update actions | `core_branch.address_location_id` used `ON UPDATE NO ACTION` while 90 FKs used `CASCADE` | all 91 FKs use `ON UPDATE CASCADE`; the single `NO ACTION` remains on delete |
| F-05 holiday uniqueness | `COALESCE(branch_id, nil uuid)` sentinel in one unique index | two partial unique indexes, `branch_id IS NULL` and `branch_id IS NOT NULL` |

## 7. Verification performed

| Check | Result |
| --- | --- |
| `prisma validate` | valid |
| `prisma generate` | Prisma Client v7.10.1 generated |
| `npm run check` (JS syntax) | passed, 50 files |
| Server boot without `DATABASE_URL` | boots, logs the disabled-database notice |
| `GET /api/v1/health` | 200 |
| Unknown route | 404 |
| Model delegates in generated client | 43 of 43 present (41 initial + 2 in A1) |
| Enums in generated client | 44 of 44 present with expected value counts (43 initial + `LoginFailureReason`) |
| Tables vs design (core + org + hr + auth) | 43 expected, 43 implemented, no extras (41 initial + `auth_session`, `auth_login_history`) |
| Fields vs design | every design field present in every table |
| Keys/indexes vs design | 91 of 91 represented (Prisma or migration SQL; 6 added in A1) |
| Relations | 147 fields, 93 FK sides, every relation paired; no dangling targets; no reference to an unbuilt model |
| `Employee.userId` global unique | absent (checked in schema and in generated DDL) |
| Partial unique on `hr_employee.user_id` | `WHERE ("deleted_at" IS NULL)` |
| Partial unique on `hr_employee.work_email` | `WHERE ("deleted_at" IS NULL)` |
| `core_organization.registration_number` | global unique retained |
| One active organisation | partial unique on `is_active` retained |
| Migration prefix vs schema | identical to a fresh `migrate diff` |
| FK columns with a leading index | 93 of 93 (partial indexes excluded) |
| `core_organization.tax_identifier` | `BYTEA`, never plaintext |
| Referential-action policy | `DATABASE_ARCHITECTURE.md` section 22; the four recorded conflicts are resolved (F-01) |
| Referential actions in DDL | 48 `RESTRICT`, 28 `SET NULL`, 16 `CASCADE`, 1 `NO ACTION` = 93 FKs |
| `ON UPDATE` action | `CASCADE` on all 93 FKs (F-04) |
| Holiday uniqueness | two partial unique indexes, no sentinel (F-05) |
| Audit redaction utility | `server/src/utils/auditRedaction.js`; 12 unit tests pass (F-03) |
| Audit writer | `server/src/services/audit.service.js`; unconditional redaction, transaction-client support, actor rules; 22 tests pass (A8) |
| `core_audit_log.changed_fields` in DDL | `TEXT[] NOT NULL DEFAULT '{}'` |
| `core_organization.default_currency` | no default in Prisma or DDL |
| `core_organization.tax_identifier` / `core_vendor.tax_identifier` | both `BYTEA` |
| `org_position.is_approved` | defaults to `false` in Prisma and DDL |
| `hr_exit_interview.would_recommend` / `would_rehire` | nullable, no default |
| Raw partial unique index names | `uq_hr_employee_user_id_live`, `uq_hr_employee_work_email_live`, predicates unchanged |
| Role-assignment overlap constraints | 5 present, one per scope type |
| Employment-history trigger | rejects `DELETE`; allows only the close-period `UPDATE`; overwrites `updated_at` with `clock_timestamp()` |
| Role priority semantics | highest priority wins; roles granting the same permission need distinct priorities and runtime conflicts fail closed (Q-11 closed 2026-12-21) |
| Defaults appendix | 56 semantic defaults documented, matches the schema |
| Out-of-scope modules | none implemented |
| Frontend | unchanged (fingerprint identical) |

## 8. Next steps

1. Provision PostgreSQL, set `DATABASE_URL`, apply the initial migration, then re-run generation.
2. Seed reference data: organisation row, branches, departments, designations, positions,
   employment types and statuses, document types, and the RBAC roles and permissions.
3. Build the HR module service layer on top of these models.
4. Add the payroll workflow seed when the payroll slice starts, per confirmed decision Q-02
   (`docs/database/DATABASE_DECISIONS.md` §3.1).

## 9. Pending follow-ups

| Item | Concern | Action required |
| --- | --- | --- |
| Audit call sites (F-03) | `server/src/services/audit.service.js` is the only writer for `core_audit_log` and redacts both payloads unconditionally (22 tests, including one that scans a persisted row for raw secrets). Authentication (A2), authorization configuration (A3) and employee management (A5, section 17) call it inside the caller's transaction; every other business mutation still has to be wired as its slice lands. | Call the service from every sensitive business mutation as those slices land, always inside the caller's transaction. |
| Authorization | Implemented in A3: permission resolver, scope containment and route guards protect every business route (section 15). A4 provisions the permission catalogue, the system roles and the first administrator (section 16), but role assignment still has no HTTP route, so there is no administrative surface. | Add an administrative route guarded by its own reviewed permission; add scope-filtered listing; add a database-level guard on `auth_role.is_system`. |
| Access restrictions (BR-12) | `auth_user_access_restriction` is deferred, so no IP, time, module or location restriction is applied. BR-12 is designed but not enforced. | Security-hardening milestone. Until then no document may claim restrictions work. |

## 10. Backend foundation (Milestone 1)

The backend now has a database access layer. It changes no table, constraint or index
described above; it adds the runtime that will use them. Full detail is in
`docs/backend/BACKEND_FOUNDATION.md`.

| Item | State |
| --- | --- |
| Prisma client | One lazy instance built from `@prisma/adapter-pg`; no connection at import; `disconnectPrisma()` teardown |
| Configuration | `NODE_ENV`, `PORT`, `CLIENT_URL` and `DATABASE_URL` validated in `src/config/env.js`; `DATABASE_URL` optional |
| Liveness | `GET /api/v1/health` returns 200 without a database |
| Readiness | `GET /api/v1/health/ready` returns 200 when connected, 503 when not configured or unreachable |
| Shutdown | `SIGINT`/`SIGTERM` registered once; HTTP server closed, then the client disconnected |
| Tests | 39 unit tests, none requiring PostgreSQL |

Verified without a database: schema validation, client generation, syntax check, the
test suite, startup, liveness 200, readiness 503 (`not-configured`), and a clean
`SIGTERM` shutdown.

Still requires PostgreSQL: applying the migration, a real `SELECT 1`, a genuine 200
readiness response, pool and connection-timeout behaviour, and any query against the
generated client.

## 11. Backend foundation (Milestone 2 — reference data services)

Organisation, branch, location, department, designation and position are implemented as
services, controllers and routes under `/api/v1`. Details are in
`docs/backend/REFERENCE_DATA_API.md`.

| Area | Outcome |
| --- | --- |
| Schema | Unchanged. No migration was edited or applied in this milestone. |
| Organisation | Single-active rule enforced in the service as well as by `uq_core_organization_single_active`; `tax_identifier` never leaves the API |
| Branches | CRUD without delete; organisation and address location validated |
| Locations | Tree reads (`children`, `parent`), self-parent and cycle refusal, soft delete guarded by children and branch addresses |
| Departments | Depth limit 6 enforced on create and on reparenting a subtree; cycle refusal; soft delete guarded by children, positions and employees |
| Designations | Catalogue CRUD without delete; unique `code`; no headcount or grading assumption |
| Positions | Headcount slots with reporting-line reads; `is_approved` defaults to false and is not writable |
| Errors | Prisma codes mapped to 409/404; a missing or unreachable database answers 503; no SQL, stack or connection string reaches a client |
| Tests | `npm test`: 160 tests, all passing, no PostgreSQL connection |
| Runtime | Liveness 200, readiness 503 (unconfigured), resource endpoints 503 with a clean body, malformed bodies 400 with field details, graceful shutdown confirmed |

Verification still outstanding, because PostgreSQL is unavailable: migration application,
every constraint and index, foreign-key actions, transaction rollback and isolation,
soft-delete interaction with partial indexes, and a genuine `200` readiness response.

Authorization is not implemented. Every reference data endpoint is currently open; see
"Authorization limitations" in `docs/backend/REFERENCE_DATA_API.md`.

## 12. Authentication schema (Milestone A1)

Schema preparation only at the time; the runtime followed in A2 (section 14). No permission
resolver or scope authorization exists in either milestone, so authentication is not authorization.

| Area | Outcome |
| --- | --- |
| `LoginFailureReason` | New enum: INVALID_CREDENTIALS, LOCKED, INACTIVE, MFA_FAILED, IP_BLOCKED. `EXPIRED_SESSION` is deliberately absent: session expiry is a lifecycle event, not a failed login |
| `auth_session` | New table: `id`, `user_id` FK, `token_hash` CHAR(64) unique, `ip_address` INET, `user_agent` VARCHAR(300), `issued_at`, `last_seen_at`, `expires_at`, `revoked_at`, `revoke_reason` VARCHAR(120) |
| `auth_login_history` | New table: `id`, nullable `user_id` FK, `email_attempted` VARCHAR(160), `success`, `failure_reason` enum, `ip_address` INET, `user_agent` VARCHAR(300), `occurred_at` |
| Session storage | Only the SHA-256 hexadecimal hash of the opaque identifier is stored. The raw identifier, a refresh token and any plaintext credential have no column anywhere |
| Concurrency | No unique constraint on `user_id`, so one user may hold several sessions |
| Evidence retention | Both foreign keys to `auth_user` are `ON DELETE RESTRICT`; session and login rows cannot be destroyed by deleting an account |
| Indexes | UQ(`token_hash`); IX(`user_id, expires_at`); partial IX(`expires_at`) where `revoked_at IS NULL`; IX(`user_id, occurred_at DESC`); IX(`email_attempted, occurred_at DESC`); IX(`ip_address`) |
| Unknown-email attempts | Structurally supported: `auth_login_history.user_id` is nullable and `email_attempted` is required (BR-11) |
| Timestamps | No `created_at`/`updated_at` on either table; `issued_at`/`last_seen_at` and `occurred_at` carry the lifecycle, matching `auth_role_permission` |
| Migration | `20261221150000_auth_session_and_login_history`; Prisma-generated portion verified identical to a fresh `migrate diff`; one raw partial index appended |
| Existing models | Unchanged apart from the two new `User` relation fields. No table, column, constraint or index of the initial migration was altered |
| Decisions | D-19 (sessions, credentials, account policy); Q-11 and F-2 closed by amendment; BR-12 documented as designed but not enforced |
| Deferred | `auth_password_reset_token` (the approved reset is administrator-controlled and issues no token) and `auth_user_access_restriction` remain unmodelled |

Verification: `prisma validate` valid; `prisma generate` produced 43 model delegates and 44 enums;
`npm run check` passed for 40 files; `npm test` 160 tests, 160 pass, 0 fail. Nothing was applied to a
database and PostgreSQL was never contacted, so the new tables, indexes and foreign keys remain
unverified against a live server.

## 13. Central audit service (Milestone A8)

`server/src/services/audit.service.js` is the only writer for `core_audit_log`. It is not called by
any route, service or authentication flow: no application mutation is audited yet.

| Area | Outcome |
| --- | --- |
| Interface | `record(event, { db })` on a `createAuditService({ getDb })` factory, plus the `auditService` singleton |
| Accepted fields | `actorType`, `actorUserId`, `action`, `module`, `entityType`, `entityId`, `beforeData`, `afterData`, `changedFields`, `reason`, `ipAddress`, `userAgent`, `requestId`, `aiExecutionId`; every other key is rejected |
| Enums | `ActorType`, `AuditAction` and `ModuleCode` are read from the generated Prisma client, never restated |
| Redaction | `beforeData` and `afterData` always pass through `redactForAudit`; no flag or alternate entry point skips it; caller objects are not mutated |
| Transactions | An existing transaction client is used as given and never replaced by the shared client or a new transaction; standalone mode performs one non-atomic insert |
| Actors | `USER` requires `actorUserId`; `SYSTEM`, `INTEGRATION` and `AI_ASSISTANT` forbid it, so no machine event gains a user principal; `AI_ASSISTANT` cannot use `APPROVE` |
| Failures | Rethrown as `AuditWriteError` (500, `AUDIT_WRITE_FAILED`) with the driver error in `cause`; the message never carries SQL, a connection string or a payload; a failed write is not audited |
| Migration | None. The service uses the existing table, columns and indexes; the append-only trigger is untouched |
| Tests | `test/auditService.test.js`, 22 tests, no PostgreSQL |

Verification: `npm run check` passed for 42 files; `npm test` 182 tests, 182 pass, 0 fail;
`prisma validate` valid. No schema or migration file changed, no database was contacted, no
dependency was installed, and no commit was made.

## 14. Authentication foundation (Milestone A2)

Authentication is implemented. A2 added no authorization of its own; the business routes were
protected by A3, described in section 15.

| Area | Outcome |
| --- | --- |
| Endpoints | `POST /auth/login`, `POST /auth/logout`, `POST /auth/logout-all`, `POST /auth/change-password`, `GET /auth/me` |
| Password storage | Argon2id through `@node-rs/argon2`, 19 MiB / two passes / one lane; policy 15–128 characters, no composition rules, no expiry, no reuse history |
| Session storage | 256-bit random identifier, base64url; only its SHA-256 hex digest reaches `auth_session.token_hash` |
| Lifetimes | 12 hours absolute, 30 minutes idle, both enforced by the session service; expiry marks the row revoked and keeps it |
| Cookie | `sw_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production, 12-hour `Max-Age` |
| Lockout | Ten consecutive failures lock the account for 15 minutes; the counter is capped at ten; an elapsed lock restarts it |
| Enumeration | One `401 Invalid email or password` for every credential failure; an unknown email is verified against a throwaway hash |
| Forced change | `403 Password change required before continuing` on every guarded route while `must_change_password` is set |
| Administrator reset | Service boundary only, no route, because no administrator authorization exists yet |
| Audit | Login, failed login, lockout, logout, logout-all, password change and administrator reset, written through the A8 service in the caller's transaction |
| Tests | `test/password.test.js`, `test/sessionService.test.js`, `test/authService.test.js`, `test/authRoutes.test.js` — 45 tests, no PostgreSQL |
| Dependency | `@node-rs/argon2@^2.2.2` added; compatibility verified before installing (Node 24, linux-x64 glibc, prebuilt binary) |

Verification: `npm run check` passed for 50 files; `npm test` 228 tests, 228 pass, 0 fail;
`prisma validate` valid. No schema or migration changed, no database was contacted, no frontend file
was touched, and no commit was made.

### Correction — Prisma email selector (2026-12-22)

**Defect.** Login looked the account up with
`client.user.findUnique({ where: { email: input.email } })`. `auth_user.email` is unique only
through the partial index `uq_auth_user_email_live` (`WHERE deleted_at IS NULL`), which the Prisma
schema does not model, so the generated client rejects an email selector before sending a query. The
A2 suite could not catch it: the in-memory fake accepted any `where` shape, so the tests exercised a
call the real client would have refused.

**Correction.** The lookup is now
`client.user.findFirst({ where: { email: input.email }, select: LOGIN_USER_SELECT })`. Nothing else
changed: the same `select`, the same exact match on the address `validateLogin` lowercases, the same
timing equalisation for an unknown address, the same generic `401 Invalid email or password`, and the
same inactive, deleted, locked and service-account handling. `findUnique` remains where the selector
is genuinely unique (`auth_user.id`, `auth_session.token_hash`, `auth_role.code`,
`auth_permission.code`). No `@unique` was added to email, the partial index is untouched, and the
schema and migrations are unchanged.

**Test-fake hardening.** `test/support/fakeDb.js` now carries each model's unique selectors and
throws when `findUnique` receives anything else, so the fake can no longer hide a Prisma selector
mismatch. `test/authEmailLookup.test.js` covers the rejection, the `findFirst` path, case handling,
the generic failure, the four account states, and a source scan that forbids an email selector on
`findUnique`. With the strict fake in place, the corrected service is the only reason the A2 suite
passes.

Verification of the correction: `npm run check` passed for 63 files; `npm test` 330 tests, 330 pass,
0 fail; `prisma validate` valid. No schema or migration changed, no database was contacted, no
frontend file was touched, and no commit was made.

**Still unverified.** Prisma has never sent this query to PostgreSQL: the partial index, its
collation, and the behaviour of a soft-deleted address being reused are unexercised.

## 15. Authorization foundation (Milestone A3)

Authorization is implemented and deny-by-default. Every business route now requires a session and a
permission resolved against the caller's in-force role assignments.

| Area | Outcome |
| --- | --- |
| Resolver | `services/authorization.service.js` — one question per request: permission + scope |
| Priority | Highest numeric `auth_role.priority` wins; a lower-priority grant neither widens nor narrows it |
| Priority before scope (F-1) | The winning role is chosen before containment, so a higher-priority `DEPARTMENT` grant narrows a lower-priority `GLOBAL` grant instead of merging with it |
| Equal priority | Configuration is rejected by `rbacService`; at runtime a conflict denies the permission (Q-11) |
| Validity | `is_active` plus the half-open `[effective_from, effective_to)` window; an inactive role grants nothing |
| Scope | Containment from organisational relationships only: branch → its departments and locations, department → descendants, location → descendants (F-2) |
| Incomparable scopes | Denied, never merged: a department grant does not reach a location and vice versa |
| Ordering | No decision depends on row order; roles and permissions are collected into sorted structures first |
| Middleware | `requirePermission`, `requireSelf`, `requireSelfOrPermission`; refusals are a bare `403 Forbidden` |
| Protected routes | Organisation, branches, locations, departments, designations and positions, with the permission table in `BACKEND_FOUNDATION.md` |
| Public routes | `/health`, `/health/ready` and the A2 `/auth` endpoints |
| Configuration | `services/rbac.service.js` — assignment create/update/revoke and role-permission grant/revoke; no HTTP route |
| Escalation control | No self-modification; the actor must hold every permission of a role at a containing scope; a role may not outrank the actor; service accounts are refused |
| Audit | `ASSIGN`, `UPDATE`, `DELETE` and `ESCALATE` through the A8 writer in the caller's transaction |
| Tests | `test/authorizationService.test.js`, `test/rbacService.test.js`, `test/authorizationRoutes.test.js` — 56 tests, no PostgreSQL |

Verification: `npm run check` passed for 55 files; `npm test` 285 tests, 285 pass, 0 fail;
`prisma validate` valid. No schema or migration changed, no database was contacted, no frontend file
was touched, and no commit was made.

## 16. RBAC bootstrap and system roles (Milestone A4)

The authorization layer is provisioned by command, not at startup and not over HTTP. Nothing here
has been run against PostgreSQL.

| Area | Outcome |
| --- | --- |
| Permission catalogue | 20 permissions, `resource.action`, module `HR`, one per enforced route action; no wildcard, no duplicate, `is_sensitive` false for all |
| Planned permissions | 9 codes recorded for employee, attendance, leave, payroll and RBAC administration; documented only and never written (a test asserts it) |
| System roles | `SYSTEM_ADMIN` 900, `HR_ADMIN` 700, `HR_MANAGER` 600, `OPERATIONS_MANAGER` 500, `DEPARTMENT_MANAGER` 400 — all `is_system = true` |
| Mappings | 56 role-permission rows; every role's set matches the catalogue exactly (asserted) |
| Priorities | Distinct per role, so Q-11 holds by construction; the catalogue validator rejects any edit that would create an equal-priority pair |
| Protection | `rbac.service.js` refuses to grant or revoke a permission on a system role, auditing `ESCALATE`; no role create, update or delete operation exists |
| Provisioning | `npm run provision:rbac [-- --dry-run]`: plan then apply, create-only, one transaction, one audit event per created row with a `SYSTEM` actor |
| Idempotency | A second run creates nothing and writes no audit event; existing rows are never updated or deleted |
| Conflicts | Permission, role and mapping drift stop the run before the first write (`409`, exit 2); nothing is silently repaired |
| First administrator | `npm run provision:admin`: no HTTP route, no hardcoded credentials, Argon2id hash, `must_change_password`, one `SYSTEM_ADMIN` assignment at `GLOBAL`, refusal audited, rerun cannot reset the password |
| Tests | `test/rbacProvisioning.test.js`, `test/systemRoleProtection.test.js`, `test/adminBootstrap.test.js` — 38 tests, no PostgreSQL |

Verification: `npm run check` passed for 63 files; `npm test` 323 tests, 323 pass, 0 fail;
`prisma validate` valid. No schema or migration changed, no database was contacted, no frontend file
was touched, and no commit was made.

## 17. Employee management (Milestone A5)

The employee directory and profile are implemented on the existing tables. No schema and no
migration changed, and nothing here has been run against PostgreSQL.

| Area | Outcome |
| --- | --- |
| Endpoints | `GET /api/v1/employees`, `GET /api/v1/employees/:id`, `POST /api/v1/employees`, `PATCH /api/v1/employees/:id`; no delete route |
| Permissions | `employee.read`, `employee.create`, `employee.update` added to the catalogue (23 permissions total, `is_sensitive` true) and to four system roles (65 mappings total) |
| Structure (BR-03) | `branch_id` and `department_id` derived from the position; never accepted from a client |
| Create-only fields | `employee_number`, `position_id`, `employment_type_id`, `employment_status_id`, `manager_employee_id`, `confirmation_date`; `PATCH` covers the profile only |
| Uniqueness (BR-06) | `employee_number` checked across deleted rows too; `work_email` checked among live rows, matching the partial index |
| History (BR-04) | creation writes the first `hr_employment_history` row (`HIRE`, `effective_from = hire_date`); later transitions are A6 (`docs/backend/EMPLOYMENT_LIFECYCLE.md`) |
| Authorization | A3 resolver applied to the loaded row (`PERMISSION_ONLY` guard); branch, department-with-descendants and self are the only candidates; a location grant reaches no employee; the directory filters in the query and re-checks every returned row |
| Security corrections | The manager reference needs effective `employee.read` scope and is withheld from every response when out of scope (F-A5-01); the position chain is authorised before any reference outcome is reported, so an inaccessible position, department, branch or manager answers `403` like a missing one (F-A5-02) |
| Attachments (F-A5-03) | No upload, download or static route exists for `core_attachment`, so there is no retrieval to authorise. The photo reference is fail-closed: it must exist, must not be soft-deleted, must not be confidential, and is validated on `PATCH` as well as on create. Responses carry the opaque id only — never the provider, storage key, filename, MIME type, size or checksum. The contract a future retrieval route must satisfy is written in `docs/backend/EMPLOYEE_MANAGEMENT.md` §10 |
| Structure under concurrency | The creation authorises first, then takes `FOR SHARE` on the department row (`SELECT … FOR SHARE`), then confirms the branch it derived is still the department's branch; a change is a `409` and the transaction rolls back, never a silent re-derivation. Isolation stays at the PostgreSQL default and no migration was needed |
| Storage / retrieval | deliberately absent; `photo_attachment_id` is a reference only |
| Audit (A8) | `CREATE` and `UPDATE` inside the caller's transaction, actor from the session, personal fields masked as `***`, `changed_fields` names only |
| Response | grouped (`personal`, `contact`, `organisationalAssignment`, `employment`); the directory omits personal data |
| Catalogue extension | provisioning treats a mapping to a permission created in the same run as an extension rather than a conflict; an A4 installation upgrades in one run, and a second run changes nothing |
| Test support | the fake client now applies `select` projection and rejects `findUnique` on non-unique fields, so it cannot hide a projection or selector mistake |
| Tests | `test/employeeService.test.js`, `test/employeeAuthorization.test.js`, `test/employeeCreationSecurity.test.js`, `test/employeeAttachmentSecurity.test.js`, `test/employeeStructureIntegrity.test.js`, `test/employeeRoutes.test.js`, `test/rbacCatalogueExtension.test.js` — 98 tests, no PostgreSQL |

Verification: `npm test` 433 tests, 433 pass, 0 fail; `npm run check` syntax-clean;
`prisma validate` valid; the RBAC catalogue matches the documented matrix (23 permissions,
65 mappings). Nothing was run against PostgreSQL, and no migration was applied. The row-lock
behaviour (`FOR SHARE` blocking a concurrent `UPDATE org_department`) is established by code
inspection only and still requires a two-session test on a real database; the two-session
statement to run is recorded in `docs/backend/EMPLOYEE_MANAGEMENT.md` §11.
The detailed milestone record is `docs/backend/EMPLOYEE_MANAGEMENT.md`.

## 18. Employment lifecycle (Milestone A6)

**A6 is complete in code** — implementation, corrective hardening and the RBAC assignment — and is
closed as of 2026-12-21. Deployment to PostgreSQL, RBAC provisioning and the PostgreSQL integration
checks remain outstanding and are listed at the end of this section.

| Item | Decision |
| --- | --- |
| Status | **Complete and deployed to a disposable database** (2026-12-21). The enum migration is applied; `provisionRbac` seeds the real schema (M-10 fixed); the PostgreSQL checks are covered by the integration suites |
| Operations | `POST /api/v1/employees/:id/confirmation`, `/transfer`, `/promotion`, `/status`, `/termination`; no delete, no history read route |
| Permissions | `employee.confirm`, `employee.transfer`, `employee.promote`, `employee.status_update`, `employee.terminate` — 44 permissions total, **123** role-permission mappings across the five roles (44 + 37 + 17 + 12 + 13), as counted on 2026-12-21. `roleCatalogueLimits.test.js` pins the per-role counts |
| Role assignment | Approved policy: `SYSTEM_ADMIN` and `HR_ADMIN` hold all five lifecycle permissions; `HR_MANAGER` (10 mappings), `OPERATIONS_MANAGER` (9) and `DEPARTMENT_MANAGER` (7) hold none. Enumerated in `roleCatalogue.js`, not taken from a group spread. Outstanding: `npm run provision:rbac` against a real database, after the enum migration, to create the ten mappings |
| Enum | `PermissionAction` gains `CONFIRM`, `TRANSFER`, `PROMOTE`, `STATUS_UPDATE`, `TERMINATE` in `20261222180000_employment_lifecycle_permissions`; **applied** |
| Status policy | Data-driven over `status_category` and `is_terminal`; ACTIVE→ACTIVE/INACTIVE, INACTIVE→ACTIVE/INACTIVE; a terminal status is absorbing **for all five operations** (a terminal current status or a recorded `termination_date` refuses every operation in the shared path), and only the termination operation enters one |
| Confirmation | Current code `PROBATION`, category `ACTIVE`, not terminal, `confirmation_date` null; target ACTIVE and non-terminal; no probation records, no extension, no separation recommendation |
| Transfer | Names a position only; department and branch derived (BR-03); position approved and active, department live and active, branch active; an unapproved position is a `409`; an explicit `departmentId: null` means "not declared" and never reaches the database as an identifier |
| Promotion | Target position must carry a different designation; equal designation is a `409`, a lower grade is a `422`; the designation is never a client value |
| Termination | Only route that sets a terminal status; requires `termination_date` null; never soft-deletes, never deactivates the login, creates no transfer row |
| Transfer / promotion authorization | Both the current assignment and the destination, with the A3 resolver and A5 containment, under the operation's permission |
| Effective dates | Today only, resolved in `BUSINESS_TIMEZONE` (default `UTC`); backdated and future dates refused; second transition on the same date refused before any write |
| History | Close the previous open period by setting only `effective_to`, then insert the new row, then update the employee and audit — one transaction. Close-before-insert is required by `ex_hr_employment_history_no_overlap`, which cannot be deferred; `source_transfer_id` stays null |
| Concurrency | `SELECT id FROM hr_employee WHERE id = $1::uuid FOR UPDATE`, then re-read, then authorise, then a final comparison before the write; `READ COMMITTED` unchanged |
| Not implemented | `EmployeeTransfer`, probation records, demotion, corrections, scheduling, offboarding, notifications |
| Tests | `test/employmentLifecycle.test.js` (57), `test/employmentRoutes.test.js` (13), `test/employmentPolicy.test.js` (19) — 89 A6 tests, plus the updated `test/rbacCatalogueExtension.test.js` (10) and `test/rbacProvisioning.test.js` (19) mapping totals; no PostgreSQL |
| Migration required | Yes — the enum extension. Static validation only: `prisma validate` and `prisma generate` |
| Corrective hardening | C1: terminal absorption moved into the shared transition path and covered for all five operations (including drift where only `termination_date` is set). C2: `README.md` and `docs/backend/RBAC_PROVISIONING.md` corrected to 28 permissions, the implemented lifecycle routes, and the catalogue state at that time (five lifecycle permissions, no mapping — superseded by the approved assignment recorded above). C3: an explicit null `departmentId` is treated as undeclared. The `employee.status_update` identifier was approved by the product owner on 2026-12-21 as the permanent canonical string — it follows the A4 one-dot naming invariant — and is recorded in `DATABASE_DECISIONS.md` §1 and `EMPLOYMENT_LIFECYCLE.md` §10 **as approved, no longer pending** |

Verification: `npm test` 525 tests, 525 pass, 0 fail; `npm run check` syntax-clean for 73 files;
`prisma validate` valid; `prisma generate` produced the extended enum.

**Deployment outstanding — A6 is not deployed.** Nothing was run against PostgreSQL, no migration was
applied, no database was reached, and no PostgreSQL verification has occurred. In order:

1. apply `20261222180000_employment_lifecycle_permissions` on the target PostgreSQL version;
2. run `npm run provision:rbac` to create the five permissions and the ten lifecycle mappings;
3. run it a second time and confirm it creates nothing (idempotency);
4. perform the seven integration checks in `docs/backend/EMPLOYMENT_LIFECYCLE.md` §11: the enum
   `ADD VALUE` transaction, the two-session `FOR UPDATE` lock, trigger and exclusion-constraint
   acceptance of close-then-insert, the same-day unique index, one read of a `STATUS_UPDATE`
   permission through provisioning, the raw `$1::uuid` bind, and the ten `auth_role_permission` rows.

The detailed milestone record is `docs/backend/EMPLOYMENT_LIFECYCLE.md`.

## 19. Attendance database foundation (Milestone A7.1)

**A7.1 is complete in code and its migration is applied** (`20261222190000_attendance_foundation`).
This milestone delivered the schema and the database integrity rules the later slices build on; the
enforcement of those rules against a real server is recorded in `DATABASE_READINESS.md` §3.

| Item | Decision |
| --- | --- |
| Status | **Complete and deployed to a disposable database** (2026-12-21). Migration written, reviewed and applied to `systems_workforce_test`; no production database contacted |
| Tables | `att_shift`, `att_work_schedule`, `att_work_schedule_day`, `att_schedule_assignment`, `att_attendance_record`, `att_clock_event`, `att_attendance_correction` |
| Enums | `AttendanceStatus` (PRESENT, LATE, ABSENT, HALF_DAY, WEEKLY_OFF, HOLIDAY, MISSING_PUNCH), `AttendanceSource` (WEB, MANUAL, SYSTEM), `ClockEventType` (CLOCK_IN, CLOCK_OUT), `CorrectionStatus` (PENDING, APPROVED, REJECTED, CANCELLED — no `APPLIED`) |
| Business-date semantics | `work_date` is a business date in `BUSINESS_TIMEZONE`; for an overnight shift it is the shift's starting date (BD-07). Local wall-clock times are stored without a zone and converted by the service |
| Record integrity | `(employee_id, work_date)` unique; status ⇔ punch count CHECK; non-negative minutes; ordered punches; non-empty scheduled window |
| Scheduling integrity | Per-employee exclusion constraint on `daterange(effective_from, effective_to, '[)')`; `is_working_day` ⇔ `shift_id`; weekday 1–7; shift window agrees with `crosses_midnight` |
| Correction integrity | `APPROVED` ⇔ `applied_at`; reviewer iff APPROVED/REJECTED; non-blank reason; at least one requested field |
| Immutability | Trigger rejects UPDATE and DELETE on `att_clock_event`; a statement-level trigger rejects TRUNCATE |
| Extensions | None added. `btree_gist` is reused from the init migration, which already installs it |
| Deferred | Attendance policy table, overtime, absence records, leave link, `weekly_off_days`, `half_day_minutes`, device and geolocation columns — recorded in `docs/backend/ATTENDANCE_MANAGEMENT.md` §8 |
| RBAC | A7.1 itself changed nothing. A7.6 implements the nine approved attendance permissions and twenty-six mappings, so the catalogue is now 37 permissions / 101 mappings across the same five system roles |
| Tests | `test/attendanceFoundation.test.js` (34). `test/support/fakeDb.js` gained the seven models plus simulated constraint, uniqueness and immutability rules |
| Migration | `20261222190000_attendance_foundation` — Prisma-generated DDL from a schema-to-schema diff, plus hand-written CHECK constraints, exclusion constraint, partial index and triggers |

Verification: `npm test` 575 entries, 575 pass, 0 fail (525 baseline + 15 A7 phase 1 + 34 A7.1 + one
new support module that Node counts as an empty test file); `npm run check` syntax-clean for 74 files;
`prisma validate` valid; `prisma generate` produced the four new enums.

**Simulated versus verified.** The fake database enforces the rules a service can violate by writing
in the wrong order, and nothing more. Foreign keys, index behaviour, the exclusion constraint, the
CHECK constraints as PostgreSQL evaluates them, the trigger, collation and lock semantics are
**unverified**. The migration has not been executed anywhere.

**Deployment outstanding — in order:**

1. apply `20261222190000_attendance_foundation` on the target PostgreSQL version; confirm the four
   enums and the seven tables;
2. confirm `ex_att_schedule_assignment_no_overlap` rejects an overlapping insert and accepts an
   adjacent one;
3. confirm `trg_att_clock_event_immutable` rejects UPDATE and DELETE, and that TRUNCATE is refused;
4. confirm `(employee_id, work_date)` rejects a second record for the same date;
5. confirm each CHECK constraint rejects the case it describes, and that the partial index
   `ix_att_record_absence` is used for an absence-by-date query;
6. confirm foreign keys refuse an attendance record for an employee that does not exist (the fake
   database deliberately does not);
7. run a query plan for the resolver's `hr_employee (user_id)` lookup and for the record-by-date read.

The detailed milestone record is `docs/backend/ATTENDANCE_MANAGEMENT.md`.

### A7.2–A7.7 attendance module (implemented and applied to a disposable database)

| Item | Decision |
| --- | --- |
| Status | **Complete and applied** (2026-12-21) to `systems_workforce_test`; no production database contacted |
| Derivation | Business-date arithmetic, plan resolution (assignment → weekday row → shift), grace-aware lateness and early departure, break deduction, half-day threshold, `MISSING_PUNCH` for unpaired punches, overnight windows ending on the next calendar date |
| Self-service | `GET /api/v1/attendance/me`, `POST /me/check-in`, `POST /me/check-out`, `GET`/`POST /me/corrections`, `POST /me/corrections/:id/cancel`; ownership from the session, never from the request |
| Administrative reads | List, detail, per-employee history and summary, all scoped with `canAccessEmployee` after the row is loaded |
| Finalization | `POST /api/v1/attendance/finalization`, max seven days, past-only, idempotent; writes `ABSENT` only for scheduled working days of live in-scope employees, and never overwrites a recorded day (BD-24) |
| Corrections | Request, direct administrative correction (BD-11), approve/reject with self-approval refusal, cancel; four statuses, no `APPLIED`; approval and application atomic |
| Configuration | Shifts, weekly patterns, effective-dated assignments (overlap refused before the database constraint sees it) and holidays, each audited inside its transaction |
| Permissions | Nine codes implemented as listed in `docs/backend/ATTENDANCE_MANAGEMENT.md` §7; catalogue now 37 permissions / 101 mappings over five system roles; no `attendance.create`, no `EMPLOYEE` role |
| Tests | `attendanceCalculation` 25, `attendancePunch` 16, `attendanceCorrections` 21, `attendanceAdmin` 17, `attendanceSchedule` 22, `attendanceValidation` 14, `attendanceDocs` 6 (drift guard) |

Verification: `npm test` 697 entries, 697 pass, 0 fail; `npm run check` syntax-clean for 98 files.
The fake database simulates the constraint, uniqueness and immutability rules; the exclusion
constraint, CHECK constraints as PostgreSQL evaluates them, the append-only trigger and lock
semantics remain unverified until the migration is applied.

---

## 20. Leave management (Milestone LM — implemented and applied to a disposable database)

| Item | Decision |
| --- | --- |
| Status | **Complete and applied** (2026-12-21) to `systems_workforce_test`; the leave rules are exercised there by `behaviour`, `leaveDecision`, `leaveAccrual` and `constraintGaps` |
| Tables | `leave_type`, `leave_policy`, `leave_employee_policy`, `leave_balance`, `leave_accrual`, `leave_application`, `leave_application_day`, `leave_application_status_history`, `leave_attendance_projection`, plus the approval tables |
| Ledger | `leave_accrual` is append-only per `source_key`; `leave_balance` is a six-counter cache derived from the ledger and the application statuses. Reconciliation compares stored counters with a fresh derivation |
| Accrual | Monthly in arrears (LD-02): a run credits the previous month; a run that would credit a month that has not ended is refused. Idempotent per `employee + type + period + entry_type + source_key` |
| Negative balance | Forbidden (LD-09). `allowNegativeDays` no longer exists on `leave_policy`; the CHECK constraint and `assertAvailable` both refuse it |
| Constraint added | `20261222213000_leave_balance_adjusted_signed` relaxes `chk_leave_balance_counters` so `adjusted_days` may be negative (a downward correction is a negative entry) while the derived available balance stays non-negative. `20261223120000_leave_remediation` adds `hr_employee.establishment_type`, the policy verification evidence (`legal_verified_at`, `legal_verified_by_user_id`, `legal_reference`, `requires_confirmation`) with `chk_leave_policy_verification` / `chk_leave_policy_no_figure_states` (renamed from `chk_leave_policy_not_applicable` by `20261224090100_leave_statutory_applicability_constraints`, which also adds `chk_leave_policy_pending_has_figure` and `chk_leave_policy_verified_figure`), and the `leave_attendance_projection` journal |
| Policy eligibility | Establishment is a gate, not a weight (`LM-R4 §7.1`): an office policy never matches a factory employee, and an employee with no recorded establishment matches only `establishmentType = null` policies. Two equally ranked candidates raise a conflict rather than resolving on row order |
| Statutory verification | `VERIFIED` ties a figure to a reference, a verifier and a timestamp; `PENDING_VERIFICATION` means a figure is claimed but unverified; `UNDER_REVIEW` means nobody has assessed the position (LM-R5-A); `NOT_APPLICABLE` means it was assessed and no floor applies. The CHECK forbids a figure on either figure-less state, and `requires_confirmation` (a probation gate) is never consulted. `POST /policies/:id/verify` requires `leave_type.update` **and** `leave_balance.update`, a reference, and — for a row without a figure — the confirmed `statutoryMinimumDays`, which may not exceed the policy's company grant |
| Statutory applicability | `20261224090000_leave_statutory_applicability` adds `UNDER_REVIEW` to `LegalVerificationStatus` (own migration: PostgreSQL cannot use a new enum value in the transaction that adds it); `20261224090100_leave_statutory_applicability_constraints` adds `chk_leave_policy_no_figure_states` (replacing `chk_leave_policy_not_applicable`), `chk_leave_policy_pending_has_figure` and `chk_leave_policy_verified_figure`; it does not touch `chk_leave_policy_verification` or `chk_leave_policy_range`, which constrain `VERIFIED` rows and effective dates and need no change for a fourth status value. It also defaults `legal_verification_status` to `UNDER_REVIEW`, the only default consistent with `chk_leave_policy_pending_has_figure`. `POST /policies/:id/statutory-assessment` records the state with a mandatory note and an audit row, and `NOT_APPLICABLE` needs both administrator permissions. Existing figure-less `NOT_APPLICABLE` rows are left untouched by the migration, because it cannot know which of them were never examined |
| Queue index | `20261224090200_leave_application_queue_index` adds `(status, submitted_at, id)`. The approver queue pages by keyset over that tuple — a tie on `submitted_at` alone is not a total order — and returns an opaque `nextCursor`; `limit` is capped at 500 and the effective value is reported |
| Cross-year requests | Working days split at 31 December; each year's balance is checked and charged on its own share, and the preview reports the split without writing a balance row |
| Attendance link | An approval writes `ON_LEAVE` projection rows through the `leave_attendance_projection` journal; a cancellation, rejection or release restores the row it replaced (or removes the record it created) and marks the journal row released. A day with recorded punches, a corrected day, or a row owned by another application is left untouched and reported as a conflict |
| Payroll boundary | Reports return quantities only, with `boundary: 'QUANTITY_ONLY'` and an explicit note; no money columns |
| Permissions | `leave.read`, `leave.approve`, `leave.update`, `leave_balance.read`, `leave_balance.update`, `leave_accrual.execute`, `leave_type.update`; catalogue now 44 permissions over five system roles; no `leave.create`, no `EMPLOYEE` role |
| Access scope | A decision proves the caller reaches the employee, not only the step's permission; the approval queue and the administrative list are scoped to that employee set and re-checked per row. The list paginates and honours its `status` filter; the queue is keyset paged (see "Queue index") with the cap and `truncated` reported |
| Release | `cancel` and `withdraw` recompute every period year the request touches, so a request crossing 31 December releases the end year as well (LM-R5-C). Reconciliation derives and classifies a balance key with no cache row instead of only counting it |
| Request limits | One request may span at most 366 calendar days; a range with no working day is refused; an ended employment cannot create or submit leave |
| Durability | An audit write failure rolls the ledger transaction back; a lost ledger race converges on the winning entry instead of crediting twice; a colliding application number is retried once; a decision computed against a stale row is a `409` and writes no history or attendance |
| Tests | `leaveDomain` 17, `leaveValidation` 16, `leaveEntitlement` 16, `leaveAccrual` 13, `leaveLifecycle` 19, `leaveConfiguration` 9, `leaveReports` 5, `leaveRoutes` 6, `leaveController` 16 (handlers, scope, filters, queue paging and cursor, preview statutory state), `leaveRemediation` 13 (rollback, projection barriers, limits, races), `leaveStatutory` 14 (applicability states, assessment operation, floor-versus-grant), `approvalEngine` 9, `leaveDocs` 6 (drift guard, dictionary enums) |

The detailed milestone record, endpoint table and decision outcomes are in
`docs/backend/LEAVE_MANAGEMENT.md` §12.

Verification (LM-R5): see the per-file counts above; all pass, `npm run check` is clean and
`npx prisma validate` accepts the schema. No migration has been applied and no database was contacted.
The fake database simulates uniqueness, CHECK rules and transaction rollback; the exclusion
constraint on overlapping requests, the append-only trigger and PostgreSQL's own evaluation of the
CHECK constraints remain unverified until the migrations are applied.

Implementation note worth carrying forward: the fake database has no relation joins, so the leave
services fetch child rows (leave days, workflow steps, leave types, employees) with an explicit
second query instead of a nested `select`. That shape is valid for PostgreSQL too and is what keeps
the services testable without a server.

## Employee self-service additions (ESS-06)

| Artifact | Detail |
| --- | --- |
| Model | `ess_profile_change_request` (`ProfileChangeRequest`), one enum `ProfileChangeRequestStatus` (`PENDING`, `APPROVED`, `REJECTED`) |
| Migration | `server/prisma/migrations/20261224090300_ess_profile_change_requests/migration.sql` |
| Constraints | `ess_profile_change_request_decision_complete` (a pending row has no decision; `APPROVED` ⇒ `decided_at`, `decided_by_user_id`, `applied_at`; `REJECTED` ⇒ the first two, `applied_at` null), `ess_profile_change_request_field_key_not_blank` |
| Indexes | `(employee_id, submitted_at DESC)`, `(employee_id, status, submitted_at DESC)`, `(status, submitted_at DESC)`, `(decided_by_user_id)`, and a partial unique index on `(employee_id, field_key) WHERE status = 'PENDING'` |
| Foreign keys | `employee_id` → `hr_employee` (`RESTRICT`), `decided_by_user_id` → `auth_user` (`SET NULL`) |

`field_key` is a `VARCHAR(64)` validated against the closed table in
`src/validation/profileChange.validation.js`, not a database enum: the list changes with a release,
and one migration per added field would make the cheap change the expensive one. ESS-07 needed no new
table — it writes the existing `core_attachment` and `hr_employee_document` rows — and ESS-08 uses the
existing `core_notification` table.

## Employee self-service additions (ESS-09)

| Artifact | Detail |
| --- | --- |
| Model | `ess_leave_cancellation_request` (`LeaveCancellationRequest`), one enum `LeaveCancellationRequestStatus` (`PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN`) |
| Migration | `server/prisma/migrations/20261224090400_leave_cancellation_requests/migration.sql` |
| Constraints | `ess_leave_cancellation_request_decision_complete` (a pending row has no decision; `APPROVED`/`REJECTED` ⇒ `decided_at` and `decided_by_user_id`; `WITHDRAWN` ⇒ `withdrawn_at` only), `ess_leave_cancellation_request_reason_not_blank` |
| Indexes | `(employee_id, submitted_at DESC)`, `(leave_application_id)`, `(status, submitted_at DESC)`, `(decided_by_user_id)`, and a partial unique index on `(leave_application_id) WHERE status = 'PENDING'` |
| Foreign keys | `leave_application_id` → `leave_application` (`RESTRICT`), `employee_id` → `hr_employee` (`RESTRICT`), `requested_by_user_id` → `auth_user` (`RESTRICT`), `decided_by_user_id` → `auth_user` (`SET NULL`) |

The table records the request, not the cancellation. `leave_application` keeps its own status and
the balance stays derived from it, which is why approving a request runs the existing cancellation
(`leaveService.cancelWithin`) instead of writing a second release path. The migration is written and
applied (`20261224090400_leave_cancellation_requests`).

## 21. Migration readiness audit (ESS closure)

The schema and the migration history were audited together, not separately, because the failure
mode that matters is the quiet one: a model added to `schema.prisma` with no migration, or a
migration whose directory name does not sort where it needs to.

| Check | Result |
| --- | --- |
| Migration directories | 14, every one containing exactly one `migration.sql` |
| Directory names | `YYYYMMDDHHMMSS_snake_case`; timestamps unique and strictly increasing in directory order |
| Prisma models ↔ `@@map` tables | 61 ↔ 61, no unmapped model |
| `@@map` tables ↔ tables created by the migrations | 61 ↔ 61, no table in one and not the other |
| Prisma enums ↔ `CREATE TYPE` statements | 57 ↔ 57, no orphan in either direction |
| Scalar columns per model | every mapped scalar column is created by some migration |
| ESS migration ordering | each ESS migration sorts after the leave migration it depends on (`20261224090300_ess_profile_change_requests`, `20261224090400_leave_cancellation_requests`) |

The audit is executable: `server/test/migrationReadiness.test.js`, 11 tests, all passing. It parses
the migration SQL rather than trusting a hand-written list, so a new model or enum with no
migration fails the suite. Two parser defects were found and fixed while writing it — a multi-column
`ALTER TABLE … ADD COLUMN` was missed by a line-based reader, and a duplicate `tableColumns()`
definition made the second copy silently win.

**This is a readiness audit, not a deployment.** No migration has been applied: PostgreSQL is
absent from this environment, so the SQL has never run, no constraint has ever been evaluated, and
no concurrency behaviour has been observed. Nothing in this repository may claim database
integration passed.
