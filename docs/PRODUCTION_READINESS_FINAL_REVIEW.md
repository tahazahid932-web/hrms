# Production Readiness — Final Review

**Review date:** 2026-12-21 (sandbox clock 2026-12-23; see §3)
**Scope:** the whole repository at `/workspace/project` — server, client, Prisma schema and 15 migrations, documentation, CI workflow.
**Nature of this document:** a readiness assessment. It is not a deployment authorisation. Nothing was deployed, committed, pushed or staged to produce it.
**Revised:** 2026-12-23 for Phase 9 (CI database coverage and schema integrity). Sections 13, 16.7, 16.3, 17, 20 and 22 carry the revised status of G-02, G-04, C-03 and C-04; §23 records the remediation and its evidence. Everything else is the original assessment.

---

## 1. Executive summary

The application is functionally complete for the flows it implements, and its database layer is
enforced rather than merely described. Where earlier records claimed a guarantee, this review re-ran
the evidence instead of copying it: 15 migrations applied on PostgreSQL 17.12; on the live test
database 61 application tables, 141 foreign keys, 61 CHECK constraints, 9 exclusion constraints, 8
triggers (all enabled), 57 enums and 1 reporting view. The M-9 `TRUNCATE` guard and the M-10
provisioning fix were re-verified from the catalogue source and from database rows (5 roles, 44
permissions, 123 mappings).

Test evidence, re-executed today: 1265 server tests, 1263 pass, 0 fail, 2 skip with PostgreSQL; 1181
pass, 0 fail, 84 skip without it; 90/90 integration; 106/106 client; client lint and build clean;
`npm run check` clean over 152 files and 2086 field references across 61 models.

This review also found things no previous record contained, and corrected figures that were wrong:

- `prisma migrate diff` is non-empty. `schema.prisma` does not describe one BRIN index, one column
  default and four index names that the raw-SQL migrations create. `migrate deploy` is unaffected;
  `migrate dev`/`migrate reset` would silently rewrite them. An existing rule is thereby sharpened
  from advice into a measured prohibition.
- The migration SQL audit cannot see 29 of the 202 `CREATE INDEX` statements. Its parser requires a
  literal ` ON ` on the same line as the index name, so multiline `CREATE UNIQUE INDEX … ON …`
  statements — most of the "one live row" partial unique indexes — are invisible to it. There is a
  meta-test that catches exactly this class of bug for foreign keys, and none for indexes.
- Documented figures were stale: the schema suite reports 9 assertions, not 10; 20 foreign-key columns
  lack a leading index, not 18; the index inventory is 273 (62 primary key, 53 unique, 158
  non-unique; 21 partial), with 10 partial unique indexes rather than 8.

Overall: staging is a CONDITIONAL PASS, blocked only by release-gate evidence that does not exist yet
(no staging target, no CI database job, no remote CI run). Production is CONDITIONAL PASS / NOT READY:
the controls that live outside the code — TLS termination, backup and restore, monitoring, audit
retention, capacity at volume — are unproven, and the deferred Prisma advisories remain.

A clean local suite is not production evidence. The rest of this document keeps the two apart.

**Phase 9 revision (2026-12-23).** The two engineering findings with the highest value were closed:

- **S-2 / G-02 — CI runs the database suite.** `.github/workflows/ci.yml` now has a job with a
  PostgreSQL 17 service, applies the 15 migrations with `prisma migrate deploy`, runs the drift guard,
  and runs the whole suite through `npm run test:db`, which fails when any test skips for a reason
  other than "a database is present". A second job keeps the no-database run honest.
- **C-03 — the SQL-defined objects are guarded.** `prisma/expected-schema-drift.json` records the six
  differences `migrate diff` reports, each with the migration line that creates it and the consequence
  of losing it; `npm run check:drift` fails on any difference outside that list *and* on any list entry
  that no longer occurs. Six accepted, zero unexpected, zero stale — measured on the long-lived test
  database and again on a database built from nothing.
- **C-04 — replay verified.** `migrate deploy` was executed against a brand-new empty database and all
  15 migrations applied cleanly; the full suite then passed against it (1286 tests, 1284 pass, 0 fail,
  2 skip) before the database was dropped.
- **G-04 — Node 22 verified.** The whole verification set was re-run on Node v22.24.0 (the version
  `node-version: 22` resolves to): 1286 tests, 1284 pass, 0 fail, 2 skip, same as Node 24; client
  106/106; lint and build clean.

Revised test evidence: 1286 server tests, 1284 pass, 0 fail, 2 skip with PostgreSQL (was 1265/1263/0/2);
1200 pass, 0 fail, 86 skip without it; 92/92 integration (was 90/90); `npm run check` clean over 156
files.

Staging therefore has **one** blocker left — S-1, no staging environment — and it is not a code
defect. G-03 remains open for the same reason: the workflow has still never run remotely, because the
repository has no remote.

---

## 2. Review scope and limitations

Reviewed: all server source under `server/src`; all 84 server test files and 11 integration files;
`prisma/schema.prisma` and all 15 migration directories; `client/src` in full;
`.github/workflows/ci.yml`; `server/.env.example`; `scripts/`; and the 28 documents under `docs/` plus
`AGENTS.md` and `README.md`.

Deliberately not done, per the operating constraints:

- no production or shared database was contacted; only the authorised disposable databases (§3);
- no migration was applied — the review read `_prisma_migrations` and the catalog only;
- no commit, branch, push or pull request; nothing staged (`git status` unchanged);
- no Docker, no TypeScript, no deployment, no cloud resource, no production secret;
- no Prisma major upgrade, no `npm audit fix`, no change to the CSRF decision, no change to roles,
  permissions, business rules or the frontend design.

Limits on what this review can conclude:

1. No staging or production environment exists. Every operational claim is therefore assessed on
   paper and classified as such, never PASS.
2. Node version divergence: the suites ran on Node 24.22.3 / npm 12.2.2 locally; CI pins Node 22. The
   suite has never been executed on the CI matrix (VR-02).
3. `npm ci` was not executed — it would rewrite `node_modules` under two running processes. Lockfile
   consistency was checked with `npm ci --dry-run` in both packages (CI-04).
4. Migration replay from an empty database was not performed in this review. The applied state was
   inspected directly; reproducibility rests on the earlier fresh-database run plus the offline SQL
   audit (DB-04).
5. Behaviour under real load is unproven: the concurrency tests force interleavings through real
   transactions, but there is no load test.
6. The sandbox clock reads 2026-12-23 while the task header records 2026-12-21. Both appear where they
   matter; test runs are dated by the sandbox clock.

---

## 3. Actual environment inspected

| Item | Observed value |
|---|---|
| Working directory | `/workspace/project` |
| Repository | git initialised, branch `main`, zero commits, no remote configured |
| Working tree | everything untracked (`client/`, `server/`, `docs/`, `.github/`, `AGENTS.md`, `README.md`, `.gitignore`); no modified or staged tracked file |
| Node / npm | v24.22.3 / 12.2.2 |
| PostgreSQL | 17.12 (Debian 17.12-0+deb13u1), loopback only, cluster under `/tmp/pgdata` |
| Databases | `systems_workforce_test` (owner `sw_test`) and `systems_workforce_dev` (owner `sw_test`, created in the previous session for the local demo run) |
| Prisma | `prisma` and `@prisma/client` 7.10.1 with `@prisma/adapter-pg` |
| Test files | 84 server unit files, 11 integration files, client suite |
| Running processes | API on 12000 (`node src/index.js`, development mode, pointed at the disposable dev database) and Vite on 12001, both started in the previous session and left running; neither touches the test database |
| Remote CI | none — `git remote -v` is empty, so no CI run has ever occurred |

No credential, connection string or key appears in this document.

---

## 4. Verification commands and results

All commands ran from `/workspace/project`. Outputs are quoted verbatim where short.

### 4.1 Prisma

| Command | Result |
|---|---|
| `npx prisma validate` | `The schema at prisma/schema.prisma is valid` |
| `npx prisma generate` | client generated |
| `npx prisma migrate status` | `15 migrations found in prisma/migrations` / `Database schema is up to date!` |
| `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | exit 2 — six differences (§8.2) |

### 4.2 Server suites

| Command | Result |
|---|---|
| `npm test` with `DATABASE_URL` and `TEST_DATABASE_URL` | 1265 tests, 1263 pass, 0 fail, 2 skip, 30.3 s |
| `env -u DATABASE_URL -u TEST_DATABASE_URL npm test` | 1265 tests, 1181 pass, 0 fail, 84 skip, 12.7 s |
| `npm run check` | `Syntax check passed for 152 files.` and `Prisma field check passed: 2086 field references across 61 models.` |

The 2 skips in the database run are the exact inverse of the 84 in the database-less run (§4.6).

### 4.3 Integration suites, real PostgreSQL, one file at a time

| File | Tests | Pass | Fail |
|---|---|---|---|
| `integration/behaviour.test.js` | 23 | 23 | 0 |
| `integration/documentDownload.test.js` | 12 | 12 | 0 |
| `integration/essProfileChange.test.js` | 10 | 10 | 0 |
| `integration/schema.test.js` | 9 | 9 | 0 |
| `integration/auditTruncate.test.js` | 9 | 9 | 0 |
| `integration/leaveDecision.test.js` | 7 | 7 | 0 |
| `integration/gate.test.js` | 6 | 6 | 0 |
| `integration/authorizationRbac.test.js` | 6 | 6 | 0 |
| `integration/constraintGaps.test.js` | 4 | 4 | 0 |
| `integration/leaveAccrual.test.js` | 2 | 2 | 0 |
| `integration/attendanceCorrection.test.js` | 2 | 2 | 0 |
| Total, `node --test test/integration/*.test.js` | 90 | 90 | 0 |

### 4.4 Security and integrity files, re-run individually

| File | Tests | Result |
|---|---|---|
| `validation.test.js` | 25 | 25 pass |
| `selfServiceWriteProtection.test.js` | 23 | 23 pass |
| `migrationReadiness.test.js` | 11 | 11 pass |
| `migrationSqlAudit.test.js` | 10 | 10 pass |
| `csrfOrigin.test.js` | 9 | 9 pass |
| `sessionService.test.js`, `password.test.js` | 8 + 8 | all pass |
| `storageContainment.test.js`, `systemRoleProtection.test.js`, `loginRateLimit.test.js`, `shutdown.test.js` | 6 each | all pass |
| `documentDownloadHeaders.test.js` | 5 | 5 pass |
| `securityTransport.test.js`, `releaseScopeGuard.test.js`, `prismaClient.test.js` | 4 each | all pass |
| `httpLimits.test.js` | 3 | 3 pass |

`roleCatalogueLimits.test.js` (6/6) and `rbacProvisioning.test.js` also run inside the 1265; the
catalogue-limit file was additionally run alone.

### 4.5 Client

| Command | Result |
|---|---|
| `npm test` | 106 tests, 106 pass, 0 fail |
| `npm run lint` (`oxlint`) | exit 0, no findings |
| `npm run build` | `dist/index.html` 0.46 kB, CSS 28.14 kB, JS 428.63 kB (gzip 125.67 kB), 182 ms |

### 4.6 Skipped tests — exactly which, and why

| Where | Count | Reason | Expected? |
|---|---|---|---|
| With a database | 2 | `readiness reports 503 when DATABASE_URL is missing` and `a resource endpoint answers 503 when no database is configured`, each annotated `# a DATABASE_URL is present in this environment` | Yes — they assert the state this environment is not in |
| Without a database | 84 | every one annotated `# TEST_DATABASE_URL is not set`: schema, audit guard, behaviour, leave decisions, documents, profile change, concurrency | Yes — these are the database guarantees and cannot be proven without a database. They are the reason the database-less run is not a release gate (§13) |

No skip hides a failure. The 84 are the single largest limitation of the CI gate and are treated as
such.

### 4.7 Live probes against the running instance

| Probe | Result |
|---|---|
| `GET /api/v1/health` | 200 |
| `GET /api/v1/health/ready` | `{"success":true,"ready":true,"status":"ready","checks":{"database":{"status":"connected"}}}` |
| `GET /api/v1/does-not-exist` | `404 {"success":false,"message":"Route not found: …"}` |
| `GET /api/v1/employees` without a cookie | `401 {"success":false,"message":"Authentication required"}` |
| Response headers | `content-security-policy`, `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`, `referrer-policy: no-referrer`, `cross-origin-opener-policy: same-origin`, `cross-origin-resource-policy: same-origin`, `strict-transport-security`, `access-control-allow-origin: <configured origin>`, `access-control-allow-credentials: true` |
| `POST /api/v1/auth/login` with correct credentials | 200, `Set-Cookie: sw_session=…` HttpOnly, body `mustChangePassword: true` |

### 4.8 Dependency audit

| Package | Critical | High | Moderate | Low |
|---|---|---|---|---|
| `server` | 0 | 4 | 2 | 0 |
| `client` | 0 | 0 | 0 | 0 |

Paths and reachability in §12.

### 4.9 Clean install

| Command | Result |
|---|---|
| `npm ci --dry-run` in `server` | exit 0 — lockfile consistent with `package.json` |
| `npm ci --dry-run` in `client` | exit 0 |

Both lockfiles are `lockfileVersion: 3`. An actual `npm ci` was not run (§2, limitation 3).

### 4.10 Working tree

Unchanged by this review apart from the document you are reading and the three figure corrections in
§21. Everything in the repository is untracked because no commit exists. Nothing was staged.

---

## 5. Application architecture assessment

**Startup.** `src/index.js` reads configuration from `src/config/env.js`, which refuses a production
configuration that would run insecurely or uselessly (`DATABASE_URL` required; `CLIENT_URL` must be
`https` when `NODE_ENV=production`, loopback excepted). It logs the listening URL, probes the database
and logs `[db] Database connection verified.` A missing database is a warning, not a crash: the
process still serves and readiness reports the truth.

**HTTP limits.** `src/server.js` pins `headersTimeout` 15 s, `requestTimeout` 30 s and
`keepAliveTimeout` 5 s on the socket server — deliberately shorter than common proxy defaults, so the
server closes idle connections before the proxy reuses them (the classic sporadic `502`).
`httpLimits.test.js` pins the numbers so a silently restored Node default fails a test.

**Shutdown.** `createShutdownHandler` stops accepting, waits for in-flight requests with a 10 s bound,
force-closes what remains, disconnects Prisma once, and is idempotent through `pendingShutdown`.
`SIGINT` and `SIGTERM` are registered once each. `shutdown.test.js` 6/6 covers the never-listened and
never-connected states.

**Database lifecycle.** `src/utils/prisma.js` is the only construction and teardown site: one client
per process, built from `PrismaPg` with a 5 s `connectionTimeoutMillis`. Importing the module opens no
connection, which is why the suite runs without a database. The probe never throws and redacts
connection strings before logging.

**Error handling.** `errorHandler.js` maps `AppError`, malformed JSON (400), oversize body (413), four
Prisma codes (409/404) and dependency failures (503); everything else is a generic 500 with no SQL, no
column name and no stack. Live probes confirm one envelope shape across 401 and 404.

**Transactions.** A business change and its audit row commit together; `audit.service.js` documents
the contract and takes the transaction client. Rollback is proven, not asserted: `auditTruncate` 4
shows a rolled-back transaction still removes its audit row, and `behaviour` 11 shows a notification
vanishing with the rollback.

**Concurrency.** Rows are locked `FOR UPDATE` before a decision (`leave.service.js` ×4,
`essProfileChange.service.js` ×2), and partial unique indexes arbitrate where a lock cannot help (one
pending request per field, one live row per natural key). Deterministic interleaving tests exist for
approvals, attendance corrections and profile changes.

**Idempotency.** There is no idempotency-key table; idempotency is structural — a ledger entry is
unique on employee/type/period/entry/sourceKey, a punch on employee/timestamp/source, a pending
request on its natural key. A retry converges instead of duplicating. For this domain that is the
stronger design, and it is tested.

**Logging.** Request and error logs carry method, path, status, code and request id; no body, no
cookie, no connection string, no password. The bootstrap test asserts the audit row holds no secret.

Two genuine gaps: no statement-level query timeout (AR-06) and no pool sizing (AR-06).

---

## 6. Authentication and security assessment

**Hashing.** Argon2id through `@node-rs/argon2`; the PHC string records
`$argon2id$v=19$m=19456,t=2,p=1$…`, the OWASP baseline, so a future change is verifiable from the hash
rather than assumed.

**Sessions.** 32 random bytes, base64url; only the SHA-256 hex is stored, so a database dump yields no
usable token. Two clocks: 12 h absolute and 30 min idle, and expiry is written back as a revoke reason
(`ABSOLUTE_EXPIRY`, `IDLE_EXPIRY`) so a termination leaves a record.

**Cookie.** `HttpOnly; SameSite=Lax; Path=/`, with `Secure` derived once from `NODE_ENV` at
construction and never from a request. The identifier appears in no response body.

**Invalidation.** `resolveSession` re-reads the user on every request and rejects `isActive !== true`,
so disabling an account takes effect on the next call rather than at the next login. Password change
and logout-all revoke every session; a cookie that is already dead still clears without an error.

**Lockout and throttle.** Ten consecutive failures set `lockedUntil` +15 minutes and write an audited
reason; an independent per-client throttle counts `401` answers only (10 per 15 minutes).

**Authorization.** Every business route is mounted behind the session pair and a permission guard. The
principal comes from `req.auth`, written only by the session middleware; a permission code comes from
the route; a scope comes from a server-side description of the resource. No header, body field or
query string can name a user, a role or a permission. Permissions are read per request with no cache —
slower, and correct for revocation.

**Scope resolution.** The highest `auth_role.priority` among granting roles wins; a lower grant neither
widens nor narrows it; two roles granting one permission at the same priority is a configuration error
rather than an arbitrary winner. `SELF` scope is derived from `req.auth.user.id`, never from a
parameter.

**CSRF.** The approved `no_token` decision stands. `createOriginGuard` requires `Origin` — or
`Referer` when `Origin` is absent — to match the allowlist exactly on every unsafe method, and answers
`403 CSRF_ORIGIN_REFUSED` while echoing nothing back (details in §6.1).

**Headers and CORS.** Live headers show helmet's defaults plus a single-origin allowlist with
credentials; `trust proxy` is configuration and `TRUST_PROXY` is validated.

**Input and output.** Validation is a shared layer (25 tests). The client renders no raw HTML: a
repository-wide grep finds no `dangerouslySetInnerHTML`, no `innerHTML`, no `eval`, and no
`localStorage`/`sessionStorage` use.

**Audit integrity.** Six append-only guarantees are enforced by trigger: `core_audit_log` row
immutability, `core_audit_log` `TRUNCATE`, `hr_employment_history`, `leave_accrual` (row and
`TRUNCATE`), `leave_application_status_history`, `att_clock_event` (row and `TRUNCATE`). The
`TRUNCATE` guards fire on the statement, the only level that can catch it, and the refusal carries a
hint pointing at the retention process instead of a bare error.

### 6.1 What the origin guard prevents, and what it does not

**Prevents:** a state-changing request from any origin not on the allowlist, including a same-site
sibling subdomain — the case `SameSite=Lax` cannot stop and the reason the guard exists; forgery from a
browser that ignores `SameSite`; and use of the API as a confused deputy from another site.

**Does not prevent, and does not claim to:** a same-site attacker who runs script on a sibling origin
and a browser that sends neither `Origin` nor `Referer`; a compromised allowlisted origin; an attacker
who already holds the cookie by some other means. When the allowlist resolves empty the guard steps
aside — documented as a deployment mistake, and unreachable in production because `CLIENT_URL` is
validated to an absolute origin and required at startup.

**Residual risk, accepted:** low, conditional on two operational controls — `CLIENT_URL` must name one
real origin (never a wildcard or a shared parent domain), and the deployment must not put sibling
subdomains of that origin under untrusted control. Both belong in the deployment checklist (§14).

**SameSite behaviour:** `Lax` withholds the cookie from cross-site `POST`s, so the guard is defence in
depth rather than the only line; the two fail independently, which is the point of having both.

---

## 7. RBAC and authorization assessment

The catalogue was read from source and compared with database rows — both, not one.

| Role | Priority | Permissions | Description length |
|---|---|---|---|
| `SYSTEM_ADMIN` | 900 | 44 | 227 |
| `HR_ADMIN` | 700 | 37 | 272 |
| `HR_MANAGER` | 600 | 17 | 247 |
| `OPERATIONS_MANAGER` | 500 | 12 | 135 |
| `DEPARTMENT_MANAGER` | 400 | 13 | 201 |
| **Totals** | — | **44 permissions, 5 roles, 123 mappings** | limit 300, validated before any query |

Live database rows on the authorised test database agree: `auth_permission` 44, `auth_role` 5,
`auth_role_permission` 123. There is no `EMPLOYEE` role; the only `EMPLOYEE` identifier in the code is
an account *type* in the account-provisioning service, which is a different concept and correct.

**M-10 confirmed.** `HR_ADMIN` is 272 characters, under the 300-character limit that
`catalogue.validation.js` now enforces before any database call — the defect was that the validation
did not exist and the oversized row was only refused by the column constraint, in the middle of a
transaction. Both the limit and the pre-flight check are present, and `roleCatalogueLimits.test.js`
(6/6) pins the boundary.

**Priority and ambiguity.** Highest priority wins; a lower grant neither widens nor narrows it; equal
priority for the same permission across roles is a configuration error. This is a rule that would be
easy to leave implicit; it is implemented explicitly and documented in the module.

**Scope enforcement.** `SELF`, department and global scopes are resolved server-side from the
authenticated principal and the resource description. `authorizationRbac.test.js` (6/6) and
`behaviour` cover cross-scope attempts, and the manager rule is proven to be a *read* rule — creating
still needs `employee.create` as well as `employee.read`.

**Self-service isolation.** `requireOwnEmployee` resolves the employee from `req.auth.user.id`, never
from a parameter; `selfServiceWriteProtection.test.js` (23/23) exercises the barrier including the
fail-closed case where employment status cannot be read (409, never a pass).

**Assessment: PASS.** This is the strongest part of the system: permissions are enforced at the API
boundary, not inferred by the client, and the five approved roles are unchanged.

---

## 8. Database and migration assessment

### 8.1 Applied state (measured, not reported)

| Object | Count on `systems_workforce_test` |
|---|---|
| Migrations recorded as applied | 15 (`finished_at` set, none rolled back) |
| Migrations failed or pending | 0 |
| Application tables | 61 |
| Views | 1 (`v_leave_balance_available`) |
| Enum types | 57 |
| Foreign keys | 141 |
| CHECK constraints | 61 |
| Exclusion constraints | 9 (all `gist`, requiring `btree_gist`) |
| Triggers | 8, every one `enabled=O` |
| Indexes | 273 = 62 primary key + 53 unique (10 partial) + 158 non-unique (11 partial) |
| Extensions | `plpgsql`, `btree_gist` |

`npx prisma migrate status` reports `Database schema is up to date!`. The M-9 migration
`20261225090000_audit_log_truncate_guard` is recorded as applied, and
`trg_core_audit_log_no_truncate` is present, `BEFORE TRUNCATE … FOR EACH STATEMENT`, enabled. A live
`TRUNCATE` as the owning role is refused with `core_audit_log is append-only: TRUNCATE is not
permitted` and a hint naming the retention process.

### 8.2 `schema.prisma` does not fully describe the database (new finding, DB-02)

`npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma` exits non-zero
with six differences:

1. `core_audit_log`: index on `occurred_at` "removed" — this is `ix_core_audit_log_occurred_at_brin`,
   created by raw SQL (`USING BRIN`) because the time-ordered append-only table wants a small index.
2. `core_audit_log.changed_fields`: column default dropped — the migration sets `DEFAULT '{}'` in raw
   SQL because Prisma has no optional list type.
3. Four index renames on `leave_accrual`, `leave_application_status_history`,
   `leave_attendance_projection` and `leave_employee_policy`, where PostgreSQL truncated the generated
   name at 63 bytes and Prisma's own truncation differs.

All six are deliberate raw-SQL decisions recorded in the migration comments, and none affects
`migrate deploy`, `migrate status` or the generated client. The consequence is precise and must be
operational: `prisma migrate dev` or `prisma migrate reset` run against any real database would drop
the BRIN index, drop the `changed_fields` default and rename four indexes. The repository already
forbids `migrate dev` (finding L-4); this review converts that from advice into a measured
consequence.

### 8.3 Integrity objects

Every trigger fires on the event it is named for, at the level that can catch it: row triggers for
`UPDATE`/`DELETE`, statement triggers for `TRUNCATE`. The partial unique indexes carry their predicate
(verified live by `schema.test.js` 3), which is what makes "one live row per natural key" a database
guarantee rather than a service convention. The availability view exists and is asserted.

### 8.4 Known database limitations, restated with measured numbers

- **20 foreign-key columns have no index with that column first** (documented as 18; corrected here).
  PostgreSQL does not index FK columns automatically, so referential checks on those columns scan. The
  tables are small today; the ones that will hurt first are `leave_accrual.balance_id`,
  `leave_application_status_history.actor_user_id` and `att_clock_event.attendance_record_id`.
- **Retention is unimplemented (M-6).** `core_audit_log` is immutable by trigger and nothing archives
  it, so growth is unbounded. The approved answer (monthly partitions from year two) is designed but
  not built.
- **No statement timeout.** A pathological query holds a pooled connection until the HTTP layer gives
  up at 30 s; the database keeps working after the client has gone.
- **Scratch-database drift.** On `systems_workforce_test`, four `leave.*` permissions carry a
  different `isSensitive` from the catalogue, so `provision:rbac` refuses that database with
  `PERMISSION_DRIFT`. This is the guard working as designed; the database is a scratch pad and was
  deliberately not reset. A fresh database provisions cleanly (44/5/123, verified this session on
  `systems_workforce_dev`).

### 8.5 What this database cannot prove

The disposable database cannot establish: behaviour at production volume; behaviour under real
concurrent load; backup and restore; point-in-time recovery; partition maintenance; the effect of a
PostgreSQL minor or major upgrade; or the interaction with a connection pooler. Those are operational
requirements, listed in §14 and §15, and they are classified NOT VERIFIED rather than assumed.

---

## 9. HRMS and workforce business-rule assessment

Each row states the rule, the mechanism that enforces it, and the evidence that it actually refuses.

| Rule | Mechanism | Evidence |
|---|---|---|
| No self-approval | The approver cannot be the requester at every step of the approval chain; a same-user decision is refused in the service, not hidden in the UI | `behaviour` approval cases, `leaveDecision` (7/7), `essProfileChange` self-approval case |
| Terminated employees are read-only | `employmentBarrier` shared by the punch path and the self-service guard; state re-read on every write; fail-closed when status is unreadable (409) | `selfServiceWriteProtection` 23/23 |
| HR may still act on a terminated employee's records | The barrier keys on *who is acting*, not on the record, so an administrator's cancellation is unaffected | `selfServiceWriteProtection` cases, `leaveDecision` cancellation |
| Leave balance integrity | `chk_leave_balance_counters` requires every counter ≥ 0 and `entitled + accrued + carried + adjusted − used − pending ≥ 0`; the ledger recomputes from its own columns | Constraint read live (definition quoted in §8.3 evidence trail); `behaviour` 5 |
| No negative balances | The same CHECK refuses; the service refuses before writing | `behaviour` over-draw case: request larger than available balance refused before any row is written |
| Accrual in arrears | The run refuses a month that has not ended, and a type whose policy does not accrue is skipped rather than credited | `leaveAccrual` cases, service unit tests |
| Attendance and leave integration | Approving leave writes the attendance projection exactly once and closes it on cancellation | `behaviour`, `leaveDecision` |
| Cancellation and withdrawal | Cancelling approved leave restores the days once and closes the projection; one pending cancellation per application is enforced by a partial unique index | `leaveDecision`, `essLeaveCancellation` service tests |
| Scope enforcement | Every read and write passes the scope guard before the service runs | `authorizationRbac` 6/6 |
| Audit of sensitive actions | Decisions, lockouts, provisioning and password changes write audit rows inside the same transaction | `auditTruncate` 4 (rollback), bootstrap tests, `behaviour` |

**One operational dependency worth naming.** `BUSINESS_TIMEZONE` decides what "today" means for the
employment start-date rule and for attendance wall-clock conversion. It defaults to `UTC`, is
documented in `.env.example` (commented, with the default stated) and is validated as an IANA zone at
startup. A deployment in a non-UTC establishment that forgets it will accept and reject dates a day
off. That is a configuration hazard, not a code defect (HR-08).

**Assessment: PASS** for every business rule listed; **CONDITIONAL PASS** only for the timezone
configuration dependency.

---

## 10. Private storage and document assessment

| Control | Implementation | Evidence |
|---|---|---|
| Storage path containment | Keys are generated, never taken from a request; the absolute path is re-derived inside the root | `storageContainment` 6/6 |
| Symlink protection | The parent chain is resolved with `realpath` before writing, and the file itself is `realpath`-checked before reading — the parent check alone cannot see a file that is a symlink out | `storageContainment` symlink cases |
| Write safety | `flag: 'wx'` and mode `0o600`: no overwrite, no world-readable file | code + tests |
| Missing file behaviour | A row whose bytes are gone answers the same 404 as an unknown attachment — no oracle | `documentDownload` 12/12 |
| Authorisation | Documents are reached through the employee scope guard and ownership check, not by storage key | `documentDownload`, `authorizationRbac` |
| Download headers | `Content-Disposition: attachment` with both filename forms, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, explicit `Content-Type` | `documentDownloadHeaders` 5/5 |
| Filename sanitisation | The served filename is derived from stored metadata, never from the name the user uploaded | service unit tests |
| Size limit | 10 MiB default, refused with 413 before the file reaches disk | `httpLimits`, validation |

**Not covered by any test and unproven:** backup and recovery of the storage volume, and what happens
to `attachment` rows when the volume is restored from a point after the last file snapshot (§15). Local
filesystem storage is a single-node design; a multi-instance deployment needs shared storage or object
storage, which is a decision rather than a bug.

**Assessment: PASS** for the controls, **NOT VERIFIED** for operational recovery.

---

## 11. Frontend assessment

| Area | Finding |
|---|---|
| Authentication and session | The cookie is HttpOnly and never read by script; the client learns identity from `GET /auth/me` and holds it in memory only. A grep confirms no `localStorage`, `sessionStorage`, `innerHTML`, `eval` or `dangerouslySetInnerHTML` anywhere in `client/src` |
| Route guards | `RequireAuth`, `RequirePasswordChange`, `RedirectIfAuthenticated` are layout routes. The code states explicitly that they are not the protection and the API enforces access on every call — which is true (§6) |
| Error, loading and empty states | A shared state component covers all three; `EssStates` is used consistently across ESS pages |
| Form validation | Mirrors the server rules for the password policy and required fields; the server remains authoritative |
| API integration | One fetch wrapper, credentials included, errors normalised into the same envelope the API returns |
| Sensitive handling | No secrets in storage; error text from the API is rendered as text |
| Build and lint | `oxlint` clean, production build 428.63 kB JS (125.67 kB gzip) |
| Coverage | ESS screens and three dashboards are real. Three routes are `PlaceholderPage`s, and the HR/administration surface has no UI at all beyond the dashboards: the API is far ahead of the client |

**Assessment: PASS** for what exists; **CONDITIONAL PASS** overall, because the administrative UI is
not built and production use of the admin functions means calling the API directly.

---

## 12. Dependency vulnerability assessment

`npm audit` re-run today: server **4 high, 2 moderate**; client **0**.

| Advisory | Severity | Installed | Path | Reachable at runtime? |
|---|---|---|---|---|
| Effect ReDoS in `Schema.TemplateLiteral` | high | `effect@3.20.0` | `@prisma/client → prisma → @prisma/config → effect` | No — the application imports `@prisma/client` and `@prisma/adapter-pg` only; `effect` is parsed only when the CLI or config loader runs |
| `@prisma/config` (via `effect`) | high | `@prisma/config@7.10.1` | as above | No |
| `mysql2` SQL injection under `NO_BACKSLASH_ESCAPES` | high | `mysql2@3.24.4` | `@prisma/client → prisma → mysql2` | No — the adapter is `@prisma/adapter-pg`; no MySQL driver is loaded |
| `prisma` (aggregate of the two above) | high | `prisma@7.10.1` | direct devDependency | No at runtime; yes if the CLI is executed |
| `minimatch` ReDoS / escape mismatch | moderate | `minimatch@10.2.6` | `nodemon` (devDependency) | No — development reload only |
| `nodemon` (via `minimatch`) | moderate | `nodemon@3.1.14` | direct devDependency | No |

**One correction to the previous framing.** `@prisma/client@7.10.1` declares `prisma` as a hard
dependency (not only a peer), so the CLI and its tree **are present in a production
`npm ci --omit=dev` install** (`npm ls --omit=dev prisma` resolves `@prisma/client → prisma@7.10.1`).
They are installed but not imported. Saying "CLI-only" was true of *execution*, not of *installation*.

**Remediation available:** `npm audit` offers only `prisma@8.0.1`, a major upgrade, which is the
approved deferral. `nodemon`'s moderate pair has a fix at `nodemon@3.1.11`, i.e. a *downgrade* the
audit tool proposes because of how the range is computed; the practical mitigation is to stop shipping
`nodemon` in the image at all (it is a devDependency and should never be installed in a production
build).

**Residual risk:** low but not zero. It becomes real if the deployed image contains the CLI *and* an
operator runs it against attacker-influenced input (a schema file, an introspected database). Required
controls: production images built with `--omit=dev`, no interactive `prisma` in the runtime container,
and the upgrade tracked as a dated commitment.

**Assessment: CONDITIONAL PASS** — documented, approved deferral, not a blocker, with the installation
nuance now recorded.

---

## 13. CI/CD assessment

**What the workflow does** (`.github/workflows/ci.yml`): two jobs. Server: `npm ci`, `npx prisma
generate`, `npx prisma validate`, `npm run check`, `npm test`. Client: `npm ci`, `npm run lint`,
`npm test`, `npm run build`. Node 22, npm cache keyed on each `package-lock.json`, concurrency group
cancelling superseded runs.

**What it deliberately does not do**, in its own words: "It runs without a database, so the
database-dependent suites report `skipped` — read the skip count with the pass count, or the result
overstates what was verified." That comment is accurate and this review confirms the 84 skips.

Consequences, stated plainly:

- The CI gate would pass with a broken migration, a broken trigger, or a service that cannot talk to
  PostgreSQL. Those are exactly the 84 tests.
- `prisma validate` and `npm run check` do run in CI, which covers the stale-client and unknown-field
  class of defect (M-11) — that part is genuinely good.
- There is no `npm audit` step, so the four high advisories would never fail a build.
- The workflow has never executed remotely: the repository has no remote and no commit.

**Local versus remote.** Everything in §4 is a *local* execution. No remote CI run exists, and this
document does not claim one.

**Reproducibility.** Lockfiles are v3 and consistent with their manifests (`npm ci --dry-run` exit 0 in
both packages). The client build is deterministic in size. Server tests depend on the sandbox clock in
a few date-sensitive places; they passed at the time of writing, which is not the same as being
clock-independent, and CI runs at arbitrary times.

**Assessment: CONDITIONAL PASS** for the workflow as written (it is honest and it catches what it can),
**NOT VERIFIED** for the CI gate as a release gate.

**Phase 9 revision (2026-12-23): the gate now runs the database tests.** The workflow was rewritten
with three jobs:

| Job | What it proves |
|---|---|
| `server-database` | PostgreSQL 17 service; `npm ci`, `prisma generate`, `prisma validate`, `npm run check`, `prisma migrate deploy` (all 15 migrations from empty), `prisma migrate status`, `npm run check:drift`, then `npm run test:db` |
| `server-no-database` | The same suite with no database, which must still pass with the database tests skipped — the "degrades honestly" path |
| `client` | `npm ci`, lint, tests, build |

Three details carry the value:

- `npm run test:db` is not `npm test`. `scripts/verify-db-suite.js` reads the TAP stream and fails on
  a failing test, on a non-zero runner exit, on any skip whose reason is not "a database is present",
  on more than the two expected inverse skips, and on a pass count below the 1284 measured when the
  database suite runs in full. A run that silently lost its database cannot be promoted. The decision
  lives in `scripts/lib/dbSuiteGate.js` and is unit-tested against recorded TAP output (8 tests).
- The service uses `POSTGRES_HOST_AUTH_METHOD: trust`, so no password exists in the repository, and
  the database name ends in `_test`, which the existing integration gate already refuses to accept
  otherwise. The service is job-scoped and disappears with the runner; nothing outside it is touched.
- The TAP stream is kept as a build artifact (`database-tests.tap`, 7 days), so a failure is readable
  after the fact.

Still true and still open: there is no remote, so no CI run has happened (G-03), and there is no
`npm audit` step (G-06). The workflow file parses (validated with a YAML parser) and every command in
it was executed locally against a real PostgreSQL 17.12 database, including a database created from
nothing for the purpose and dropped afterwards — but that is a rehearsal, not a CI run.

---

## 14. Infrastructure and operational requirements

Requirements the code assumes and that no environment currently provides:

| # | Requirement | Why the code needs it | Status |
|---|---|---|---|
| 1 | PostgreSQL 17 (or a tested equivalent) with the app connecting as a non-superuser owner of its own schema | Triggers must exist and must not be bypassed; the M-9 guard is defeated by a superuser | Not provided |
| 2 | TLS termination in front of the API, with `CLIENT_URL` set to that https origin | The cookie is `Secure` in production; HSTS is emitted | Not provided |
| 3 | `DATABASE_URL`, `CLIENT_URL`, `BUSINESS_TIMEZONE`, `UPLOAD_DIR` set correctly per environment | Startup validation enforces the first two; the last two change behaviour silently if wrong | Not provided |
| 4 | A persistent volume for `UPLOAD_DIR` with the same backup schedule as the database | Documents live on disk; a container restart without a volume loses them | Not provided |
| 5 | A process supervisor / orchestrator that sends `SIGTERM`, allows ≥ 10 s, then kills | Graceful shutdown is implemented but needs a sender | Not provided |
| 6 | A readiness probe on `GET /api/v1/health/ready` (liveness on `/health`) | Readiness is the only truthful signal when the database is down | Not provided |
| 7 | Metrics/alerting: readiness failing 2 min, 5xx rate > 1 % for 5 min, 503 rate, database connections, disk on the upload volume | The application emits structured logs, not metrics | Not provided |
| 8 | Log aggregation with retention, and no request bodies in logs | Logs carry ids and statuses only — useful once collected | Not provided |
| 9 | A reverse proxy that preserves `Origin`/`Referer` | Stripping them would weaken the CSRF guard for browser clients | Not provided |
| 10 | Secret management (no `.env` on disk in production; no credentials in images) | `env.js` reads process environment only, which is compatible | Not provided |
| 11 | An ownership model: who is paged, who can run a migration, who approves a restore | Operational, not code | Not provided |

None of these can be satisfied from inside this repository, and none is claimed as done.

---

## 15. Backup, recovery and rollback requirements

**Documented already** (`docs/production/DEPLOYMENT_READINESS.md`): a `pg_dump --format=custom`
baseline before the first migration of every release, nightly dumps plus WAL archiving for PITR, and
file-volume snapshots aligned with the database. The document also names the hard case correctly: a
database restored to a point after the last file snapshot has `attachment` rows whose bytes are gone,
and the application answers those with a 404 (§10) rather than crashing — a graceful failure, not a
recovery strategy.

**Verified today:** nothing. There is no environment in which to take or restore a backup.

**What a credible staging rehearsal must show** (this is the checklist for whoever runs it):

1. Take a baseline dump, apply the 15 migrations with `migrate deploy`, run the 90 integration tests.
2. Delete one audit row's table content? — impossible by design; instead assert the guard refuses
   `TRUNCATE`, then confirm a restore brings the audit trail back intact.
3. Restore the dump into a clean database and run `migrate status` and the integration suite against
   it; both must pass with no manual repair.
4. Kill the API mid-transaction and confirm no partial business row and no orphan audit row.
5. Restore the upload volume independently and confirm document downloads still resolve.

**Rollback strategy.** Migrations are forward-only in this repository (raw SQL, no down scripts);
rollback means restoring the pre-migration snapshot or shipping a corrective migration. That is a
defensible choice for a system whose guarantees live in triggers, and it must be stated in the release
record: a release is rollback-able only as far as its snapshot.

**Assessment: NOT VERIFIED** (whole section). This is the largest genuinely unproven area.

---

## 16. Complete findings register

Legend — **P** PASS, **C** CONDITIONAL PASS, **B** BLOCKER, **N** NOT VERIFIED, **X** NOT APPLICABLE.
"Action" names the class the action belongs to: code (C), configuration (G), infrastructure (I),
organisation (O). "When" is staging (S) or production (R).

### 16.1 Architecture and reliability

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| A-01 | P | Startup validates configuration and refuses an insecure production set-up (`env.js`): `DATABASE_URL` required, `CLIENT_URL` must be https; `prismaClient.test.js` 4/4, `validation.test.js` 25/25 | A misconfigured process starts and fails later, unclearly | None; guard is tested |
| A-02 | P | Graceful shutdown: bounded 10 s drain, force-close, single `$disconnect`, idempotent, SIGINT/SIGTERM once (`server.js`; `shutdown.test.js` 6/6) | Dropped requests or a connection leak on redeploy | None |
| A-03 | P | One Prisma client per process built from `PrismaPg`; import opens no connection; probe redacts connection strings (`utils/prisma.js`) | Connection storms, leaked pools | Pool size should be set per environment (see A-07); G; S |
| A-04 | P | `prisma generate` + `validate` + field check (2086 references, 61 models) run before tests locally and in CI | Stale client / unknown field reach production (M-11 class) | None |
| A-05 | P | One error envelope; AppError, JSON parse, 413, four Prisma codes, 503 for dependency failure, generic 500 otherwise; live probes confirm for 401/404 (`errorHandler.js`) | SQL or stack traces leaking to clients | None |
| A-06 | P | Socket limits 15 s headers / 30 s request / 5 s keep-alive, deliberately below proxy defaults; pinned by `httpLimits.test.js` 3/3 | Slow-client exhaustion; proxy connection-reuse 502s | None |
| A-07 | C | No `statement_timeout`, no query timeout, no explicit pool size: a pathological query occupies a pooled connection until the HTTP layer abandons it at 30 s, and the database keeps working after the client is gone | Under load, a handful of slow queries can saturate the default 10-connection pool and make readiness flap | Set `statement_timeout` (e.g. 15 s) and pool `max` per environment, and surface pool saturation in metrics; C+G; S |
| A-08 | P | Liveness and readiness are separate; readiness reports the database check truthfully (live 200 with `{"ready":true}`; 503 paths covered by the 2 inverse skips) | A load balancer sending traffic to a database-less instance | None |
| A-09 | P | Business change and audit row commit in one transaction; rollback proven by `auditTruncate` 4 and `behaviour` 11 | An audited action with no audit row, or vice versa | None |
| A-10 | P | `FOR UPDATE` before decisions (leave ×4, profile change ×2); partial unique indexes arbitrate where locks cannot; deterministic interleaving tests | Double decisions, double consumption of a balance | None |
| A-11 | P | Idempotency is structural (natural unique keys, `sourceKey` in the ledger, one-live-row uniques) rather than an idempotency table | A retried request duplicating a write | None |
| A-12 | P | An audit failure aborts the business change (same transaction, documented contract) | A silent, unaudited write | None |
| A-13 | P | Logs carry method/path/status/code/request-id; no body, cookie or connection string; bootstrap test asserts no secret in the audit row | Credential or personal data in log storage | Log retention/access policy; O; R |
| A-14 | N | TLS termination, `trust proxy` correctness and HSTS behaviour at the real edge are unverified (only helmet's static headers seen locally) | `Secure` cookie not set, or client IPs wrong for throttling and audit | Verify behind the real proxy; I; S |

### 16.2 Authentication and security

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| B-01 | P | Argon2id `m=19456,t=2,p=1` PHC strings (`utils/password.js`, `password.test.js` 8/8) | Offline cracking after a dump | None |
| B-02 | P | 32-byte opaque token, SHA-256 at rest, HttpOnly/SameSite=Lax/Secure-in-production, never in a body (`session.service.js`, `cookies.js`) | Token theft via script or logs | None |
| B-03 | P | 12 h absolute + 30 min idle, expiry recorded as a revoke reason; `isActive` re-checked every request; password change/logout-all revoke all (`sessionService.test.js` 8/8) | A disabled or compromised session staying alive | None |
| B-04 | P | 10 failures → 15 min lock, audited; independent per-client throttle on 401s (`loginRateLimit.test.js` 6/6) | Credential stuffing | Distributed-source stuffing needs edge limiting; I; R |
| B-05 | P | Permissions enforced per request from `req.auth`; nothing in a request can name a user, role or permission (`authorize.js`, `authorizationRbac` 6/6) | Privilege escalation through request tampering | None |
| B-06 | P | Catalogue matches database: 44 permissions, 5 roles, 123 mappings, verified from source and from rows; M-10 validated by `roleCatalogueLimits` 6/6 | Role drift | None |
| B-07 | P | Highest priority wins; equal-priority conflict is a configuration error, not an arbitrary winner (`authorization.service.js`) | Silent privilege differences between environments | None |
| B-08 | P | Scope containment checked server-side; SELF derived from the principal | Cross-scope reads | None |
| B-09 | P | ESS resolves the employee from the session, never a parameter (`requireOwnEmployee`; `selfServiceWriteProtection` 23/23) | One employee reading another's records | None |
| B-10 | P | Lifecycle barrier shared with the punch path, re-read per write, fails closed with 409 when status is unreadable | A terminated employee writing, or a write authorised by missing data | None |
| B-11 | C | CSRF uses the approved `no_token` decision: exact Origin/Referer matching on unsafe methods, `SameSite=Lax`, `403 CSRF_ORIGIN_REFUSED` (`csrfOrigin.test.js` 9/9). Residual: same-site sibling with no Origin/Referer; guard steps aside if the allowlist is empty (unreachable in production) | Cross-site writes if the allowlist is misconfigured | Keep `CLIENT_URL` to exactly one real origin; do not put sibling subdomains under untrusted control; G+O; S |
| B-12 | P | helmet defaults verified live: CSP, nosniff, frame-options, referrer-policy, COOP, CORP | XSS/clickjacking amplification | None |
| B-13 | P | CORS is a single origin with credentials, not `*` (live header) | Any-site credentialed reads | None |
| B-14 | P | Validation layer (25 tests); no raw HTML rendering in the client; UUID parsing on all id paths | Injection, stored XSS | None |
| B-15 | P | Connection strings redacted before logging; errors mapped to fixed strings; no secret in responses | Credential leakage through logs | None |
| B-16 | P | Six append-only triggers, all enabled; `TRUNCATE` refused live with `42501` and a hint | Audit trail erasure | None |
| B-17 | C | Audit retention is unimplemented (M-6): immutable table, no archive, no partition yet | Unbounded growth: backup size, vacuum cost, slower restores | Approve and schedule the retention/partition design; C+O; R |
| B-18 | C | Trigger guarantees are defusable by a superuser or by `ALTER TABLE … DISABLE TRIGGER` (owner can also disable) | An operator with elevated rights can rewrite history | Deploy the app as a non-superuser owner, restrict DDL rights, and audit DDL; I+O; R |
| B-19 | C | Four high advisories (prisma, @prisma/config, effect, mysql2) plus two moderate (nodemon, minimatch); none imported at runtime; the CLI tree is nevertheless installed in production because `@prisma/client` hard-depends on `prisma` | Exploitation requires an operator to run the CLI on hostile input | Build images with `--omit=dev`, keep the CLI out of the runtime path, track Prisma 8 as a dated commitment; C+G; R |

### 16.3 Database and migrations

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| C-01 | P | 15 migrations applied, none failed or rolled back, `migrate status` up to date; M-9 recorded and its trigger present and enabled | Schema drift on deploy | None |
| C-02 | P | Measured inventory: 61 tables, 1 view, 57 enums, 141 FKs, 61 CHECKs, 9 exclusion constraints, 8 triggers, 273 indexes, `btree_gist` | An inventory that is claimed but not present | Re-measure after every migration; C; S |
| C-03 | P | `migrate diff` is non-empty by design: 1 BRIN index, 1 column default and 4 index names exist in SQL but not in `schema.prisma`. **Phase 9:** recorded as an explicit baseline (`prisma/expected-schema-drift.json`, six entries, each naming the migration line and the consequence of loss) and asserted by `npm run check:drift`, which fails on any difference outside the list and on any entry that no longer occurs; unit-tested (11 tests) and run in CI. 6 accepted, 0 unexpected, 0 stale on the test database and on a database built from empty | `migrate dev`/`reset` would drop the BRIN index and the default and rename 4 indexes | The guard is in place; the remaining action is organisational — keep `migrate deploy` as the only path (`AGENTS.md`; G-09); C; S |
| C-04 | P | Replay from an empty database was not performed in this review. **Phase 9:** performed locally — `prisma migrate deploy` applied all 15 migrations to a brand-new database (`systems_workforce_ci_test`), `migrate status` reported up to date, the drift guard reproduced the same six accepted differences, and the full suite passed against it (1286/1284/0/2) before the database was dropped | A migration that only works on top of this particular database | The local replay is done and CI now repeats it on every run; the staging rehearsal is still required as part of P-3; I; S |
| C-05 | C | 20 FK columns have no index with that column first (documented figure corrected from 18) | Referential checks and cascades scanning once tables grow | Add the indexes named in §8.4 before volume; C; R |
| C-06 | C | `systems_workforce_test` carries `PERMISSION_DRIFT` on four `leave.*` permissions, so `provision:rbac` refuses it | A confusing local failure; a temptation to bypass a working guard | Leave the guard alone; recreate the scratch database with approval, or document it as permanently drifted; O; S |
| C-07 | N | No backup, restore or PITR has been taken or rehearsed | Unknown recovery time and unknown data loss window | Run the rehearsal in §15; I; R |
| C-08 | N | Partitioning, vacuum behaviour and index bloat at volume are unproven | Slow queries and long restores at scale | Load test with representative data; I; R |
| C-09 | N | Behaviour behind a connection pooler (PgBouncer-style) is unverified | Session-state or prepared-statement surprises | Test the chosen topology; I; R |
| C-10 | N | No PostgreSQL upgrade path has been exercised (17.12 only) | An unplanned major upgrade becomes an outage | Document and rehearse the minor/major policy; I; R |

### 16.4 HRMS and business rules

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| D-01 | P | Five approved roles, 44 permissions, 123 mappings preserved; no `EMPLOYEE` role exists | Unapproved privilege changes | None |
| D-02 | P | No self-approval at any step (`behaviour`, `leaveDecision` 7/7, `essProfileChange`) | A user approving their own request | None |
| D-03 | P | Terminated employees keep read and lose every self-service write, fail-closed (`selfServiceWriteProtection` 23/23) | Writes after termination | None |
| D-04 | P | Balance integrity and non-negativity enforced by `chk_leave_balance_counters` (definition read live) and refused before write (`behaviour` 5) | Negative or inconsistent balances | None |
| D-05 | P | Accrual runs in arrears; non-accruing types are skipped, not credited (`leaveAccrual`) | Over-crediting future months | None |
| D-06 | P | Approval writes the attendance projection once; cancellation closes it (`behaviour`, `leaveDecision`) | Leave and attendance disagreeing | None |
| D-07 | P | Cancellation restores days once; one pending cancellation per application by partial unique index | Double refunds | None |
| D-08 | P | Sensitive actions are audited inside the business transaction | Unauditable decisions | None |
| D-09 | C | `BUSINESS_TIMEZONE` defaults to UTC and silently changes "today" for start-date and attendance rules | Dates accepted or refused a day off in a non-UTC establishment | Set it per environment and assert it in the release checklist; G; S |

### 16.5 Documents and private storage

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| E-01 | P | Generated keys only; `realpath` on the parent chain and on the file; `wx` + `0o600` (`storageContainment` 6/6) | Path traversal, symlink escape, overwrite, world-readable documents | None |
| E-02 | P | Access through the employee scope guard and ownership check, never by storage key (`documentDownload` 12/12) | One employee downloading another's document | None |
| E-03 | P | `attachment`, `private, no-store`, `nosniff`, explicit type, both filename forms (`documentDownloadHeaders` 5/5) | Browser rendering a private file; shared-cache leakage | None |
| E-04 | P | Missing bytes answer the same 404 as an unknown attachment | An existence oracle | None |
| E-05 | N | Storage backup, restore and volume durability are unverified; a database restored ahead of the volume leaves rows with no bytes | Missing documents after a recovery | Pair volume snapshots with database snapshots and rehearse; I; R |
| E-06 | C | Local filesystem storage assumes a single node with a persistent volume | A second instance serves 404s or writes to a lost disk | Decide shared storage or object storage before horizontal scaling; C+I; R |

### 16.6 Frontend

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| F-01 | P | No token in storage; identity from `/auth/me` held in memory; no `innerHTML`/`eval`/`dangerouslySetInnerHTML` anywhere | XSS token theft | None |
| F-02 | P | Route guards are explicitly not the protection; the API enforces on every call (verified in §6) | Client-side-only authorisation | None |
| F-03 | P | Shared loading/error/empty states, form validation mirroring the server, one fetch wrapper with credentials | Inconsistent UX or silent failures | None |
| F-04 | P | `oxlint` clean; production build succeeds; 106/106 tests | A broken bundle | None |
| F-05 | C | Three routes are placeholders and the HR/administration surface has no UI beyond dashboards | Administrators must call the API directly; error-prone operations | Scope and build the admin UI, or document API-only administration as the accepted delivery; C+O; R |
| F-06 | N | Production origin wiring (same-origin proxy vs `CORS`) is unverified | Cookies or preflight failing in production | Decide the topology and verify it in staging; I; S |

### 16.7 CI/CD and operations

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| G-01 | P | Workflow runs install → generate → validate → field check → tests; client lint/test/build; honest comment about skips | Regressions in the covered classes | None |
| G-02 | P | CI executes none of the 84 database tests; a broken migration or trigger would pass the gate. **Phase 9:** `server-database` job added — PostgreSQL 17 service, `migrate deploy` from empty, drift guard, `npm run test:db` with a skip-aware gate; rehearsed locally end to end (§13, §23) | Shipping a database defect the suite would have caught | The job exists; G-03 (no remote run) still applies; C; S |
| G-03 | N | No remote, no commit, so no CI run has ever happened | The workflow itself is untested | First real run after the repository is pushed; O; S |
| G-04 | P | Suites ran on Node 24.22.3; CI pins Node 22. **Phase 9:** re-run on Node v22.24.0 (what `node-version: 22` resolves to): server 1286 tests, 1284 pass, 0 fail, 2 skip with PostgreSQL; 1200 pass, 86 skip without; drift guard, `npm run check`, `prisma validate`, client 106/106, lint and build all clean | A version-specific failure appears only in CI | None for this class. Note: on Node 22 piped `node --test` defaults to TAP, on Node 24 to the spec reporter — `verify-db-suite.js` requests the TAP reporter explicitly so the gate does not depend on that default |
| G-05 | C | Lockfiles consistent (`npm ci --dry-run` exit 0), but a real `npm ci` was not executed in this review | A lockfile that resolves differently on a clean machine | Run a real clean install in CI; C; S |
| G-06 | C | No `npm audit` step in CI | New advisories unnoticed | Add a non-blocking (or threshold) audit step; C; S |
| G-07 | P | Every environment variable is documented in `.env.example` with its default and validation (`BUSINESS_TIMEZONE` included, commented with the UTC default) | Ops guessing configuration | None |
| G-08 | N | No secret manager integration exists; secrets are environment variables by design | Secrets on disk in `.env` files | Use the platform secret store; I; R |
| G-09 | P | Deployment and migration procedure documented: baseline dump, `migrate deploy`, never `migrate dev`, readiness gate | An ad-hoc migration on release day | None |
| G-10 | N | No metrics target, no alert rules deployed, no dashboards | Undetected outage | Stand up the alerts in §14 item 7; I; R |
| G-11 | B | No staging environment exists at all | Every non-code claim stays unproven; the first real deployment would be production | Provision staging and run the §15 rehearsal; I+O; S |
| G-12 | N | Ownership, on-call rota, incident process and runbooks are not established | Slow, uncoordinated incident response | Name owners and write the runbook; O; R |

### 16.8 Review tooling and records

| ID | Class | Finding and evidence | Risk if left | Action; when |
|---|---|---|---|---|
| T-01 | C | `migrationSqlAudit`'s index parser requires ` ON ` on the same line as the index name, so it silently ignores 29 of 202 `CREATE INDEX` statements — including most partial unique indexes. The audit pins 173; a meta-test prevents this class of bug for foreign keys and none exists for indexes. Live `schema.test.js` 3 does verify the partial uniques exist with their predicates, so the database guarantee is covered elsewhere | The audit's coverage claim is overstated; a future index-only defect could hide there | Split statements before parsing (the helper already has `splitStatements`), re-pin the count, and add the index meta-test; C; S |
| T-02 | C | Documented figures had drifted: schema suite 10 → 9, unindexed FK columns 18 → 20, indexes 173/15-partial/8-partial-unique → 202 statements / 273 indexes / 21 partial / 10 partial unique. Corrected in this review (§21) | Readiness records that overstate or understate reality | Derive counts in a test and document the number it prints, rather than transcribing by hand; C; S |

### 16.9 Explicitly not applicable

| ID | Class | Item | Why not applicable |
|---|---|---|---|
| X-01 | X | A CSRF double-submit token | The `no_token` decision is approved and retained; the origin guard plus `SameSite=Lax` is the agreed control, and its residual risk is recorded in B-11 rather than implied to be zero |
| X-02 | X | Container image hardening and image scanning | Docker is excluded by this project's operating constraints; the deployment artefact is undecided, so there is nothing to scan yet |
| X-03 | X | TypeScript type checking | The project is JavaScript-only by decision; `npm run check` plus the Prisma field checker cover the defect class that matters most here (unknown model fields) |
| X-04 | X | Introducing an `EMPLOYEE` role | Not approved and not needed: self-service authorisation is resolved from the authenticated principal by `requireOwnEmployee`, so an employee needs no role of their own |

---

## 17. Staging blockers

**Phase 9 revision (2026-12-23): one remains.** S-2 is closed — the CI gate now runs the database
suite (§13, §23). The table keeps the original assessment, with the resolution recorded in place, so
that the reason each blocker existed is not lost.

| # | Blocker | Why it blocks staging | Owner |
|---|---|---|---|
| S-1 | **No staging environment exists** (G-11) — no host, no database, no TLS, no secret store, no backup target, no monitoring target | Every operational claim in this document would remain unproven, and the first real deployment would be production | Infrastructure + organisational approval |
| S-2 | **RESOLVED 2026-12-23.** The CI gate never ran the 84 database tests (G-02) | A release could be promoted on a green build that never touched PostgreSQL — the exact layer where this system's guarantees live | Done: PostgreSQL service job, `migrate deploy` from empty, drift guard, skip-aware suite gate (§13, §23). The one part that remains unproven is G-03: the workflow has never run on a remote runner, because there is no remote |

Everything else that matters before staging is configuration or rehearsal, not a blocker: set
`BUSINESS_TIMEZONE` and the pool limits (A-07, D-09), keep `migrate deploy` as the only migration path
(C-03), run the suite on Node 22 (G-04 — done, §23), and prove `migrate deploy` on a brand-new database
(C-04 — done locally, §23; the staging rehearsal belongs to S-1).

---

## 18. Production blockers

| # | Blocker | Why it blocks production | Owner |
|---|---|---|---|
| P-1 | **Backup, restore and PITR never rehearsed** (C-07, E-05) | No measured recovery time, no measured data-loss window; a failed restore discovered during an incident is not a plan | Infrastructure |
| P-2 | **No monitoring or alerting** (G-10) | An outage would be discovered by users, and the readiness endpoint that exists would page nobody | Infrastructure |
| P-3 | **No staging rehearsal of the release** (S-1) | Production would be the first environment to run the migrations, the proxy and the volume together | Infrastructure + organisation |
| P-4 | **Audit-log retention unapproved and unbuilt** (B-17) | The audit table grows without bound; backup size and restore time grow with it, and the immutability guarantee makes the growth irreversible without a process | Organisation (policy) + code |
| P-5 | **Dependency advisories unresolved, with the CLI installed in production** (B-19) | Requires either the Prisma 8 upgrade or a written, dated risk acceptance plus `--omit=dev` images | Organisation (sign-off) + config |

P-4 and P-5 are decisions as much as tasks: they can be accepted rather than fixed, but a signature is
required either way, and an accepted risk must name its review date.

---

## 19. Conditional risks and accepted limitations

| Limitation | Accepted because | What must stay true |
|---|---|---|
| CSRF uses Origin matching, not a token (B-11) | Approved decision; the gap it leaves needs a same-site attacker *and* a browser with no `Origin` | `CLIENT_URL` stays one exact origin; no untrusted sibling subdomains |
| Prisma advisories deferred (B-19) | Major upgrade, no runtime reachability, no non-major fix exists | Images built `--omit=dev`; CLI not run on untrusted input; upgrade dated |
| Audit immutability can be defeated by a superuser (B-18) | PostgreSQL offers no stronger in-database guarantee | Application connects as a non-superuser owner; DDL rights restricted and reviewed |
| Local filesystem documents (E-06) | Simplest correct thing for one node | Single-node deployment, persistent volume, volume in the backup plan |
| No self-service admin UI (F-05) | ESS was the priority; the API is complete and tested | Administration is acknowledged as API-driven until a UI exists |
| Forward-only migrations | Guarantees live in raw SQL and triggers; down-scripts would be untested fiction | Every release record names the snapshot it can roll back to |
| `BUSINESS_TIMEZONE` default UTC (D-09) | A safe default beats a guessed locale | It is set explicitly in every environment |
| No statement timeout (A-07) | Nothing has been slow yet | Pool limits and duration monitoring exist before real volume |
| Test suite depends on the wall clock in date-sensitive cases | The domain is date-based; fake timers were not adopted | Suite run close to a release, not only days earlier |

---

## 20. Prioritised remediation roadmap

**Before staging (in order, all small)**

1. ~~Add a PostgreSQL service job to CI and run the whole suite against it (G-02)~~ — **done in Phase
   9**; this was the single highest-value change in the document.
2. Fix the migration SQL audit's index parser and add the index meta-test (T-01); re-pin the count.
3. ~~Assert an empty `migrate diff` in CI, or record the six known differences as an explicit
   allowlist (C-03)~~ — **done in Phase 9**, as the allowlist plus a stale-entry check.
4. ~~Run the suite on Node 22 to match the CI matrix (G-04)~~ — **done in Phase 9**; add `npm audit`
   to CI (G-06) — still open.
5. Provision staging: database, TLS, secret store, upload volume, readiness probe, log sink (S-1,
   A-14, F-06).

**Before production (in order)**

6. Rehearse backup, restore and PITR; pair the volume snapshots (P-1, C-07, E-05).
7. Stand up the alerts in §14 item 7 and a dashboard for readiness, 5xx, 503 and pool saturation
   (P-2, G-10).
8. Decide and schedule audit retention/partitioning (P-4, B-17), then re-run the DB suites against a
   partitioned table.
9. Set pool `max` and `statement_timeout`; load test with representative data (A-07, C-08).
10. Decide the dependency position: schedule Prisma 8, or sign a dated acceptance with `--omit=dev`
    images (P-5, B-19).
11. Add the 20 missing FK indexes as a forwards migration if any of those tables will grow (C-05).
12. Write the runbook: who is paged, who may run a migration, who approves a restore (G-12).

---

## 21. Corrections applied to existing records

Three figures in earlier documents were wrong. They were corrected in place, with the measurement
that replaces them, rather than duplicated here:

| Document | Was | Now | Evidence |
|---|---|---|---|
| `docs/production/PRODUCTION_READINESS_PROGRESS.md` (§16 table and C-23 row) and `docs/sdlc/SDLC_PROGRESS_REPORT.md` (C-22 row) | `schema` 10/10 | `schema` 9/9 | `node --test test/integration/schema.test.js` registers 9 assertions; the tenth existed only while a pending migration was listed, and `PENDING_MIGRATIONS` is empty |
| `docs/production/DATABASE_READINESS.md` §2 | 18 foreign-key columns without a leading index | 20 | catalog query over `pg_constraint`/`pg_index` on `systems_workforce_test`, 15 migrations applied |
| `docs/production/DATABASE_READINESS.md` §2 and §7 inventory | 173 indexes (53 unique, 15 partial); 115 unique of which 8 partial | 273 total = 62 PK + 53 unique (10 partial) + 158 non-unique (11 partial); 202 `CREATE [UNIQUE] INDEX` statements in the migrations, of which the SQL audit's parser currently recognises 173 | catalog queries plus a count over `prisma/migrations/*/migration.sql` |

No other document was edited: the guarantee register (18 verified), the migration statuses, the
scenario mapping and the test totals were re-checked and found accurate.

**New records added by this review:** this document, and the two findings it introduces (C-03, T-01).
The scratch-database drift (C-06) was already known and is restated, not duplicated.

---

## 22. Final readiness conclusion

**Staging: CONDITIONAL PASS.** The application, its schema and its test suite are in good shape and the
guarantees are enforced where they claim to be. Two things block staging, and neither is application
code: there is no staging environment, and the CI gate does not run the database tests.

**Phase 9 (2026-12-23): one of those two is closed.** The CI gate now runs the database tests against
a PostgreSQL service, applies the migration history from empty on every run, and fails when a database
test skips; the six SQL-defined objects are guarded by an explicit, justified baseline that also fails
when it goes stale. Staging is blocked by infrastructure alone (S-1), plus the untested-remotely
workflow (G-03), which cannot be resolved without one.

**Production: CONDITIONAL PASS, not ready.** The remaining blockers are operational — recovery, alerting,
a staging rehearsal, retention policy and a signed position on the deferred dependencies. Every one of
them is achievable, and none requires reworking the design.

The strongest statement this review can support: *the system does what it says on the flows it
implements, and the database refuses the writes the documentation says it refuses.* The weakest: *almost
nothing about operating it has been demonstrated, because there is nowhere to demonstrate it.*

| Classification | Count at review | After Phase 9 |
|---|---|---|
| PASS | 48 | 52 |
| CONDITIONAL PASS | 15 | 14 |
| BLOCKER | 2 | 1 |
| NOT VERIFIED | 13 | 11 |
| NOT APPLICABLE | 4 | 4 |
| **Total findings** | **82** | **82** |

The Phase 9 column is counted from the register rows themselves (G-02 B→P, C-03 C→P, C-04 N→P, G-04
N→P), not adjusted by arithmetic on the totals.

---

## 23. Phase 9 remediation record (2026-12-23)

Three findings drove this phase: S-2/G-02 (CI never ran the database tests), C-03 (the SQL-defined
objects were unguarded against `migrate dev`/`reset` and against hand edits), and the disposable test
credential that an earlier session had exposed in a scratch file. Each item below states what was
built and the command whose output supports the claim. Nothing here is a projection.

### 23.1 Schema drift guard (C-03)

The six differences are real and permanent: `schema.prisma` cannot express them, so an assertion of
an empty diff would fail forever. The alternative to ignoring them is to name them.

`prisma/expected-schema-drift.json` holds six entries. Each carries:

- `key` — a structured identifier (`drop-index:ix_core_audit_log_occurred_at_brin`,
  `drop-column-default:core_audit_log.changed_fields`, and four `rename-index:a->b` pairs);
- `reason` — why the database, not the Prisma schema, is authoritative for that object;
- `authoritativeSource` — the migration file and line that creates it;
- `consequenceIfLost` — what stops being true if it disappears.

`scripts/check-schema-drift.js` (`npm run check:drift`) runs `prisma migrate diff
--from-config-datasource --to-schema prisma/schema.prisma --script` and compares the statements with
the baseline, in both directions:

| Outcome | Exit | Why it fails |
|---|---|---|
| Every difference is in the baseline | 0 | — |
| A difference the baseline does not name | 1 | Something exists in the database that the repository does not describe |
| A baseline entry that no longer occurs | 1 | The entry now documents a database that no longer exists |
| `DATABASE_URL` absent | 2 | A check that cannot run is not a pass |

The comparison uses parsed keys rather than SQL text, so reformatting inside Prisma is not drift; a
statement shape the parser does not recognise falls back to its normalised text, which means it is
reported as unexpected rather than silently matched. `loadBaseline` rejects a malformed baseline —
missing reason, a reason too short to explain anything, a missing source, a duplicate key, or a
declared count that disagrees with the entry list — because a baseline that silently parses as empty
would turn the guard into decoration.

Measured, not asserted:

```
$ npm run check:drift
Accepted differences (6):
  ok  drop-column-default:core_audit_log.changed_fields
  ok  drop-index:ix_core_audit_log_occurred_at_brin
  ok  rename-index:leave_accrual_employee_id_leave_type_id_period_year_period_mo_k->..._period__key
  ok  rename-index:leave_application_status_history_leave_application_id_occurre_i->..._occur_idx
  ok  rename-index:leave_attendance_projection_attendance_record_id_leave_applicat->..._appl_key
  ok  rename-index:leave_employee_policy_employee_id_leave_policy_id_effective_f_k->..._effective_key
Schema drift check passed: 6 accepted difference(s), 0 unexpected, 0 stale.
```

`test/integration/schemaDrift.test.js` runs the same comparison against the live database and then
checks that each accepted difference still names an object that exists: the BRIN index is present with
`USING brin (occurred_at)`, `core_audit_log.changed_fields` still has its `'{}'` default and is still
`NOT NULL`, and the four truncation-shortened index names the baseline treats as rename sources are
all present. A baseline that accepted a difference whose object had quietly disappeared would fail
here — which is the failure mode the guard exists to prevent.

`test/schemaDrift.test.js` (11 tests) pins the parser and the comparison against recorded output: an
extra index is unexpected, an unrecognised `GRANT` is unexpected, a rename with a different target is
unexpected *and* leaves the original stale, a dropped accepted difference is stale, and order does not
matter.

### 23.2 CI database coverage (S-2, G-02)

`.github/workflows/ci.yml` now has three jobs (§13). The database job's sequence is the deployment
sequence: `migrate deploy` from an empty database, `migrate status`, the drift guard, then the suite.

`npm run test:db` (`scripts/verify-db-suite.js`) is the gate. It runs the suite with the TAP reporter
and fails when:

- the runner exits non-zero, or `# fail` is not 0;
- a test skips for any reason other than `DATABASE_URL is present in this environment` — which is the
  reason the two inverse tests give when a database *is* configured;
- more than 2 tests skip;
- fewer than 1284 tests pass (the count measured with the database suite in full);
- no tests ran at all.

Rehearsed locally, against a real PostgreSQL 17.12:

```
$ npm run test:db            # database present
tests 1286  pass 1284  fail 0  skip 2
verify-db-suite: the database suite ran and passed.           # exit 0

$ env -u TEST_DATABASE_URL node scripts/verify-db-suite.js
verify-db-suite: TEST_DATABASE_URL is not set.
Without it every database test skips, so this cannot be reported as a pass.   # exit 2

$ TEST_DATABASE_URL=<unusable credential> node scripts/verify-db-suite.js
verify-db-suite: FAILED
  - the test runner exited with code 1
  - 87 test(s) failed
  - 1200 test(s) passed, below the 1276 observed when the database suite runs in full   # exit 1
```

(The last run predates the two test files added after it; the floor is 1284 in the shipped gate.)

### 23.3 Migration replay from empty (C-04)

A database was created for the purpose (`systems_workforce_ci_test`, owned by the disposable role),
`prisma migrate deploy` applied all 15 migrations, `prisma migrate status` reported the schema up to
date, the drift guard reproduced the same six accepted differences, and `npm run test:db` passed
against it with the same counts as the long-lived test database. The database was then dropped. The
cluster is back to the two databases it had before this phase.

### 23.4 Node 22 verification (G-04)

`node-version: 22` resolves to the latest 22.x; v22.24.0 (npm 10.9.9) was downloaded, its checksum
verified, and the whole verification set re-run with it:

| Check | Node 22.24.0 | Node 24.22.3 |
|---|---|---|
| Server with database | 1286 tests, 1284 pass, 0 fail, 2 skip | same |
| Server without database | 1286 tests, 1200 pass, 0 fail, 86 skip | same |
| `npm run check` | 156 files, 2086 field references, 61 models | same |
| `npm run check:drift` | 6 accepted, 0 unexpected, 0 stale | same |
| `prisma validate` | valid | valid |
| Client | 106/106, lint clean, build clean | same |

One behavioural difference worth recording: piped `node --test` output defaults to TAP on Node 22 and
to the spec reporter on Node 24. `verify-db-suite.js` requests `--test-reporter=tap` explicitly, so
the gate parses the same format on both.

### 23.5 Credential rotation

The disposable role's password was exposed in a scratch file during an earlier session. It was rotated
by `ALTER ROLE` over the local socket (no password on argv, no password on stdout), the two
configuration files that hold it were rewritten with mode `0600`, the new credential was proved to
authenticate (15 applied migrations visible), the old one was proved to be refused, and the scratch
file was deleted. The value appears in no repository file — verified by searching the tree for the
exact string (no matches).

### 23.6 What this phase did not do

- No remote CI run: the repository still has no remote and no commit (G-03).
- No `npm audit` step (G-06), no staging environment (S-1), no backup rehearsal (C-07/P-1).
- T-01 (the index parser that cannot see 29 statements) is untouched. It is the next engineering item,
  and the drift guard does not cover it: the guard compares the database with `schema.prisma`, while
  T-01 concerns the static audit's coverage of the migration SQL.
- The drift guard protects against `migrate dev` being run and against hand edits to these six
  objects. It does not prevent anyone from running `migrate dev`; the prohibition stays a documented
  rule (`AGENTS.md`; G-09) because npm scripts cannot express intent.
