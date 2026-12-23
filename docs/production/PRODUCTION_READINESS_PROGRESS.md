# Production Readiness Progress — Systems Workforce

Snapshot: 2026-12-21. Every number below was produced by a command run in this session; the commands
are quoted so they can be repeated. Nothing in this document is projected.

For the readiness position as a whole — staging and production classifications, the findings register
and the operational requirements — see `docs/production/PRODUCTION_READINESS_FINAL_REVIEW.md`.

## 1. Executive summary

The database layer now stands at **18 verified guarantees, 0 partial, 0 outstanding** of 18 and
**14 of 14 behavioural scenarios executed**. The last gap was environmental: no PostgreSQL existed in
this sandbox, so scenarios 5 and 9 could be written but never run. This session built a disposable
PostgreSQL 17.12 cluster from Debian packages (no root, no Docker, outside the repository), applied the
14 existing migrations to a fresh database, and ran them.

Both scenarios then found real defects, which is exactly why they were worth executing:

- **M-14** — cancelling approved leave threw `P2025` on `leave_attendance_projection`. The attendance
  record is deleted inside `release()`, and `ON DELETE CASCADE` removes the projection row with it, so
  the following `update` had nothing to write. Every cancellation of a leave-created day failed. Fixed
  by marking the projection released before the record is touched.
- Scenario 9 confirmed the review path is sound: nothing is written before a decision, self-approval is
  refused even with `employee.update`, and a stale snapshot is a `409` rather than an overwrite.

Four guarantee rows that had no probe (3, 5, 13, 16) were closed with a SQL-layer file, and the last
outstanding scenario register row (16) disappeared with them. Phase 3's "CSRF/CORS review" was closed
the same way: the cookie and CORS policy now has four tests behind it, and the CSRF posture is stated
as a gap (`SameSite=Lax`, no token) instead of being implied.

M-9 and M-10 were then approved in writing and closed in a follow-up pass: the audit `TRUNCATE` guard
was applied to `systems_workforce_test` after a nine-point preflight and verified by executing
`TRUNCATE`, and the `HR_ADMIN` description was shortened from 306 to 272 characters so `provisionRbac`
can seed the real schema (§5, §8, C-23, C-24).

Nothing was deployed, no branch, commit or pull request was created, and no production database was
contacted. The one migration applied is the approved M-9 guard, and only to the disposable test
database.

## 1.1 What Phases 3–8 added (this session)

| Phase | Delivered | Evidence |
| --- | --- | --- |
| 3 | Origin guard (CSRF) on every unsafe method; transport defences asserted | `csrfOrigin.test.js` 9, `securityTransport.test.js` 4 |
| 4 | Private document download: two routes, three containment checks, allowlisted types, generic `404`s, per-download audit | `documentDownload.test.js` 12 (real PostgreSQL, real files), `documentDownloadHeaders.test.js` 5 |
| 5 | Socket-level limits (`headersTimeout` 15 s, `requestTimeout` 30 s, `keepAliveTimeout` 5 s) applied to the server | `httpLimits.test.js` 3, including a real `431` |
| 6 | Frontend review: guards, no token storage, no `dangerouslySetInnerHTML`, error/empty/loading states | §12 |
| 7 | `docs/api/API_SPECIFICATION.md`, monitoring requirements, download documentation | this document, `SECURITY_REVIEW.md` |
| 8 | Staging preparation checklist, dependency findings, rollback procedure | §14, `DEPLOYMENT_READINESS.md` |

## 2. Engineering changes

| ID | Change | Files | Verification |
| --- | --- | --- | --- |
| C-1 | Storage containment now verified on the filesystem, not only in the string. `assertRealContainment` walks to the deepest existing ancestor **before** `mkdir` (checking after would already have followed the symlink), then re-checks after creation. `remove` uses the same check | `server/src/storage/localStorage.service.js` | `storageContainment.test.js`, 6 tests |
| C-2 | Audit `TRUNCATE` guard prepared as a forward-only migration; `auditTruncate.test.js` covers the six requirements in both pending and applied states; `schema.test.js` gained `PENDING_MIGRATIONS` | `server/prisma/migrations/20261225090000_audit_log_truncate_guard/migration.sql`, `server/test/integration/auditTruncate.test.js`, `schema.test.js` | 7 + 9 tests |
| C-3 | Integration files serialised on a session advisory lock; fixtures moved to `harness.js` | `server/test/integration/harness.js`, all integration files | 49 integration tests |
| C-4 | Scenarios 2, 3, 8 executed against real services and real rows; guarantee 6 verified | `behaviour.test.js`, `authorizationRbac.test.js` | 23 + 4 tests |
| C-5 | Foreign-key index and leave-balance-view reviews recorded, with no schema change | `docs/production/DATABASE_READINESS.md` §7.4, §7.5 | review only |
| C-6 | Scenario 4 executed through the real correction service; scenario 13 through the real accrual service | `test/integration/attendanceCorrection.test.js`, `leaveAccrual.test.js` | 4 tests |
| C-7 | **M-11 fixed:** the leave services selected `employeeCode`, which does not exist (`employeeNumber` does), so accrual, leave reads and scope resolution failed against the real schema | `leaveAccrual`, `leave`, `leaveReport`, `leaveScope` services | `leaveAccrual` runs green against PostgreSQL |
| C-8 | **M-12 (environment):** the generated Prisma client was stale and rejected `Employee.establishmentType`; `npx prisma generate` fixed it. No repository file changed | — | suite green |
| C-9 | **M-13 fixed:** employee documents were written with mode `0o640`, readable by the host's group, while the containment test claimed otherwise. Now `0o600`, asserted exactly | `localStorage.service.js`, `storageContainment.test.js` | 6 storage tests |
| C-10 | Static Prisma field gate added and wired into `npm run check`; self-tested by reintroducing `employeeCode` | `scripts/check-prisma-fields.js`, `package.json` | 1264 references checked, 0 unknown |
| C-11 | Local PostgreSQL 17.12 provisioned without root: Debian packages extracted to `/tmp/pgroot`, cluster at `/tmp/pgdata`, database `systems_workforce_test`; 14 migrations applied with `migrate deploy` | outside the repository; steps recorded in `AGENTS.md` | `prisma migrate status`: 14 applied, 1 pending |
| C-12 | Scenario 5 executed — `leaveDecision.test.js`, 7 tests through the real leave and approval services | approve/reject/cancel, over-balance refusal, missing permission, concurrent approval, draft refusal | 7/7 |
| C-13 | **M-14 fixed:** `release()` marks the projection released before deleting a leave-created attendance record, because the delete cascades to the projection | `src/services/leaveAttendance.service.js` | `leaveDecision` 5c, plus the full suite |
| C-14 | Scenario 9 executed — `essProfileChange.test.js`, 10 tests through the real profile-change service | apply-once, no-write-before-decision, self-approval, permission, staleness, duplicate pending, no-op, concurrency, address row, missing row | 10/10 |
| C-15 | Guarantees 3, 5, 13 and 16 verified — `constraintGaps.test.js`, 4 probes asserting SQLSTATE at the SQL layer | `23505`, `23P01`, `23514` each asserted for the intended reason | 4/4 |
| C-16 | Prisma field gate extended to `data` and `where`; model taken from the innermost enclosing call; spreads and operators excluded | `scripts/check-prisma-fields.js` | 2060 references, 0 unknown; self-test fails on `readAtz:` |
| C-17 | Transport defences asserted — `securityTransport.test.js`, 4 tests: cookie flags, wire `Set-Cookie`, CORS never echoing a foreign origin, helmet headers | `server/test/securityTransport.test.js` | 4/4 |
| C-18 | **Origin guard (CSRF):** `createOriginGuard(allowedOrigins)` checks `Origin` on every unsafe method, falls back to `Referer`, ignores only requests that have neither, and refuses `null`/unparseable origins with a generic `403` | `server/src/middleware/originGuard.js`, `server/src/app.js` | `csrfOrigin.test.js`, 9 tests |
| C-19 | **Private download:** `storage.read()` proves containment on the key, the parent directory and the file's own `realpath`, and refuses non-regular files; `documentDownload.service.js` answers one `404` for every way a document can be unavailable; controller sets an attachment/`no-store`/`nosniff`/sandboxed-CSP header set | `localStorage.service.js`, `documentDownload.service.js`, `documentDownload.controller.js`, `essDocumentUpload.routes.js`, `employee.routes.js` | 12 integration + 5 header tests |
| C-20 | **Socket limits:** `applyHttpLimits` sets header/request/keep-alive timeouts on the `http.Server`; `index.js` now creates the server explicitly instead of `app.listen` | `server/src/server.js`, `server/src/index.js` | `httpLimits.test.js`, 3 tests (one sends an oversized header block over a socket and expects `431`) |
| C-21 | **CI proven locally, step by step.** `npm ci` was run in both packages, then `prisma generate`, `prisma validate`, `npm run check`, both suites, client lint/test/build — every command the workflow declares | `.github/workflows/ci.yml` | with database 1255/1255; without 1175 passed + 80 skipped; client 106/106 |
| C-23 | **M-9 applied and verified:** `20261225090000_audit_log_truncate_guard` applied to `systems_workforce_test` after a nine-point preflight, then verified by executing `TRUNCATE` (SQLSTATE `42501`, message and hint), by confirming three pre-existing audit rows survived, and by re-proving `INSERT`, rollback, `UPDATE` and `DELETE` behaviour | `prisma/migrations/…/migration.sql` (unchanged), `_prisma_migrations`, `schema.test.js`, `auditTruncate.test.js`, `behaviour.test.js` | `auditTruncate` 9/9, `behaviour` 23/23, `schema` 9/9, suite 1263 passing |
| C-24 | **M-10 fixed:** `HR_ADMIN` description shortened 306 → 272 characters; `catalogue.validation.js` now rejects an over-long role description, the check it was missing; `authorizationRbac` 3a provisions the real catalogue instead of pinning the failure, 3b no longer hand-seeds roles | `src/provisioning/roleCatalogue.js`, `src/provisioning/catalogue.validation.js`, `test/integration/authorizationRbac.test.js`, `test/roleCatalogueLimits.test.js` (new) | `authorizationRbac` 6/6 against PostgreSQL; `roleCatalogueLimits` 6/6 |
| C-22 | **Dependency review:** `npm audit --omit=dev` in both packages. Client: 0. Server: 4 high, all in the Prisma toolchain (`prisma`, `@prisma/config`, `effect`, `mysql2`), fix requires Prisma 8 (major) | `docs/production/SECURITY_REVIEW.md` §8 | recorded as a decision, not silently upgraded |

## 3. Database changes

**None applied.** One migration file exists that the database has not seen:
`20261225090000_audit_log_truncate_guard` — a `core_audit_log_block_truncate()` function raising
`insufficient_privilege` (`42501`) with `core_audit_log is append-only: TRUNCATE is not permitted`,
and `trg_core_audit_log_no_truncate BEFORE TRUNCATE … FOR EACH STATEMENT`. It adds one function and one
trigger, drops nothing, rebuilds no table, and leaves `trg_core_audit_log_immutable` untouched.

## 4. Migration status

| Item | Value |
| --- | --- |
| Migration files | 15 |
| Applied | 14 |
| Pending | 1 — `20261225090000_audit_log_truncate_guard` |
| Failed or rolled back | 0 |
| Drift | none reported; applied checksums unchanged, so no applied file was edited |

## 5. M-9 status and approval boundary

**Root cause:** `trg_core_audit_log_immutable` is a row trigger, and PostgreSQL does not fire row
triggers for `TRUNCATE`. The leave ledger and clock-event tables carry an additional statement-level
guard; the audit log never got one, so `TRUNCATE core_audit_log` erased the trail silently.

**Status: applied and verified on 2026-12-21**, after the approval below was given in writing and only
against `systems_workforce_test`.

**Preflight (all nine checks, evidence in `DATABASE_READINESS.md` §6):** the target was
`systems_workforce_test` on `127.0.0.1:5432` with the data directory at `/tmp/pgdata`; 14 migrations
applied and none failed or rolled back; the guard present and the only pending migration; the file
contains one `CREATE OR REPLACE FUNCTION` and one `CREATE TRIGGER` and no `DROP`, `DELETE`, `UPDATE` or
`ALTER`; `core_audit_log` carried its three pre-existing triggers. Three probe audit rows were inserted
before applying so that "existing rows preserved" could be checked rather than assumed.

**Applied:** `DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy` → `Applying migration
20261225090000_audit_log_truncate_guard … All migrations have been successfully applied`, and
`migrate status` → `Database schema is up to date!`.

**Verified on the live database:** the migration row is recorded (`finished_at` set, `applied_steps_count`
1); `core_audit_log_block_truncate()` exists and returns `trigger`; `trg_core_audit_log_no_truncate` is
`BEFORE TRUNCATE … FOR EACH STATEMENT` and enabled; `TRUNCATE` as the application role `sw_test` (the
table owner) fails with `ERROR: 42501: core_audit_log is append-only: TRUNCATE is not permitted` and the
retention hint; the three probe rows and their payloads survived; an `INSERT` inside a transaction took
the count 3 → 4 and the `ROLLBACK` returned it to 3; `UPDATE` and `DELETE` are still refused
(`P0001`). The full suite, which writes audit rows through real service paths, passes.

**Tests changed:** `PENDING_MIGRATIONS` in `schema.test.js` is now empty and the trigger was added to
its expected list; `auditTruncate.test.js` lost its pending branch (nothing in the suite truncates the
audit log any more) and gained 4b (enabled, non-deferrable, statement-level bits) and 4c (a `TRUNCATE`
inside an explicit transaction); `behaviour` 12b flipped from "TRUNCATE succeeds" to "TRUNCATE is
refused and the row survives".

**Limit that must be stated:** a trigger does not bind authority. A superuser can disable or drop it
or set `session_replication_role = replica`; the table owner can replace the function. The guard
protects against application bugs, accidental maintenance and compromised application credentials —
not against someone who already owns the database. A schema-owning role distinct from the runtime role
and an off-box audit export are the mitigations, and neither exists here.

## 6. Database guarantee register

**18 verified, 0 partial, 0 outstanding — 18 total.**

The expected total after M-9 was given as "14 verified / 3 partial / 1 outstanding". That number does
not match this register and was not written in to match: it matches a stale totals line in
`DATABASE_READINESS.md` §3 ("13 verified, 4 partial, 1 outstanding") that the table beneath it had
already overtaken — rows 3, 5, 13 and 16 were verified by `constraintGaps` after that line was last
edited. Counting the rows gives 17 verified and 1 partial before M-9 and 18 verified after it. The
stale line has been corrected in that document and the discrepancy is reported rather than smoothed
over.

| Status | Guarantees |
| --- | --- |
| Verified (17) | 1 overlapping leave, 2 live email, 3 employee-link/work-email/username uniques, 4 history/contract overlap, 5 role-grant scopes (all five types), 6 schedule assignment, 7 non-negative counters, 8 ledger append-only, 10 history append-only, 11 clock events, 12 status history, 13 `ON_LEAVE`-only-may-carry-a-link (both halves), 14 leave-source `SYSTEM`, 15 one open approval, 16 one open profile-change / cancellation request, 17 enum rejection, 18 token uniqueness |
| Verified — was partial (1) | 9 audit log — `TRUNCATE` refused with SQLSTATE `42501` (M-9 applied and verified 2026-12-21) |
| Outstanding (0) | — |

Full evidence per row: `docs/production/DATABASE_READINESS.md` §3. The earlier "11 + 4 + 2" report was
an arithmetic error — row 14 was verified but omitted from the sum; the enumeration was correct and no
guarantee was invented or removed.

## 7. Behavioural integration scenarios

**14 executed, 0 partial, 0 outstanding — 14 total.**

| # | Scenario | State |
| --- | --- | --- |
| 1 | Sign in, resolve, revoke | executed |
| 2 | Employment lifecycle, illegal transition | executed (`behaviour` 2, 2b) |
| 3 | Permission set per role | executed (`authorizationRbac` 3b) |
| 4 | Concurrent attendance corrections | **executed** — `attendanceCorrection` 2 tests |
| 5 | Approve and cancel leave | **executed** — `leaveDecision` 7 tests: pending→used once, rejection releases, cancellation restores once, over-balance refused before the write, missing `leave.approve` refused, concurrent approval decided once, draft refused. Found and fixed M-14 |
| 6 | Approve the same request twice | executed |
| 7 | Audit failure inside a decision | executed |
| 8 | ESS cross-employee denial | executed (`authorizationRbac` 8) |
| 9 | Profile-change application | **executed** — `essProfileChange` 10 tests: apply-once on approval, no write before the decision, self-approval refused, reviewer without `employee.update` refused, stale snapshot is a `409`, duplicate pending refused, no-op and unknown field refused, concurrent approval decided once, address row written without duplication, missing row refused |
| 10 | Document storage-key containment | executed (`storageContainment`, 6 tests, real filesystem) |
| 11 | Notification rollback | executed |
| 12 | Overlapping leave refused | executed |
| 13 | Concurrent accrual | **executed** — `leaveAccrual` 2 tests |
| 14 | Two sessions, revoke one | executed |

## 8. M-10 — RBAC provisioning defect

**Fixed 2026-12-21 — shorter copy, as approved; no schema change.**

**Failure (before):** `provisionRbac` raised `PrismaClientKnownRequestError` — "the provided value for
the column is too long" — and the transaction rolled back, leaving no roles.

**Cause:** the catalogue's `HR_ADMIN` description was **306** characters; `auth_role.description` is
`VARCHAR(300)` (created in `20261221120000_init`). `catalogue.validation.js` checked the length of a
*permission* description but not a *role* description, which is why the defect reached a database at
all.

**Fix:** 306 → **272** characters, keeping every element: ownership of the HR side, the four record
types it creates and maintains, the five employment lifecycle operations, and read-only access to the
structure above. No permission identifier, mapping, role code, priority or rule changed; the difference
is one sentence of prose.

**Verification against PostgreSQL 17.12** (`authorizationRbac` 3a, 3a-ii, 3a-iii — real
`provisionRbac`, real rows):

- exactly five system roles created, no `EMPLOYEE` system role (the fixture's non-system `EMPLOYEE` row
  is not counted);
- every description stored byte-for-byte as the catalogue declares it, with the expected name,
  priority, `is_system = true` and `is_active = true`;
- every role's mapping set read back from `auth_role_permission` deep-equals its catalogue list
  (44/37/17/12/13 permissions for `SYSTEM_ADMIN`/`HR_ADMIN`/`HR_MANAGER`/`OPERATIONS_MANAGER`/`DEPARTMENT_MANAGER`);
- a second run creates nothing, warns nothing, leaves row counts and role ids identical and writes no
  duplicate `(role, permission)` pair;
- the longest description fits `information_schema.columns.character_maximum_length`;
- `test/roleCatalogueLimits.test.js` (6 tests, no database) reads the limit from
  `prisma/schema.prisma`, rejects a 301-character role description, and pins the five role codes,
  priorities and permission counts so a future edit to prose cannot quietly change authorisation.

**Options, neither authorised:** (A) widen the column in a forward-only migration; (B) shorten the
catalogue copy. A changes schema; B changes product wording. A is the smaller blast radius and the
description is documentation, not a constraint — but the decision is the owner's.

## 9. Authentication and security

Reviewed, not changed. Session architecture, Argon2id hashing, opaque 256-bit tokens with SHA-256
digests, 12-hour absolute and 30-minute idle expiry, 15-character minimum password and
administrator-controlled reset are all covered by the existing unit and route suites, and session
revocation, independence and token-hash uniqueness now also have PostgreSQL evidence
(`behaviour` 1, 11, 19). **Not done:** CSRF/CORS review, lockout review against a live server,
security-header verification, dependency audit, and a route-by-route authorization sweep. Phase 3 is
**PARTIAL**.

## 10. Private document storage

**Improved:** the local adapter now refuses to write or delete through a symlinked directory. The
check runs before `mkdir`, because creating the directories first would already have followed the
symlink out of the root. **Tests:** six, on a real temporary root — containment, digest, mode, eight
traversal shapes, symlink escape, missing-file no-op, no silent overwrite.

**Download implemented (Phase 4).** Two authenticated routes, neither of which serves bytes from a
static handler:

- `GET /api/v1/ess/documents/:documentId/download` — the employee from the session is part of the
  query, so ownership is a condition of the read rather than a comparison afterwards.
- `GET /api/v1/employees/:id/documents/:documentId/download` — requires `employee.read` **and**
  re-checks branch/department scope against the employee the document belongs to, because scope is a
  property of the record.

What the tests prove (12 against the real schema and a real temporary storage root):

| Case | Answer |
| --- | --- |
| Owner downloads | Bytes, size, allowlisted type, sanitised name, checksum |
| Another employee's document | `404`, not `403` — existence is not confirmed |
| Deleted document / deleted attachment | `404` |
| Row present, file removed outside the application | `404`, and the message contains no path |
| File is a symlink out of the root | `404` — the file's own `realpath` is checked, not only its directory |
| Key with `..` or a non-generated shape | Refused by the storage layer |
| Confidential document | Audited `VIEW_SENSITIVE` |
| Any successful download | One audit row with type and size, never the key or the filename |
| Refused download | No audit row |
| Administrator inside scope / outside scope | Served / `403` |

Header behaviour is pinned separately (`test/documentDownloadHeaders.test.js`, 5 tests): a filename
carrying CR/LF, quotes and `..` cannot break the `Content-Disposition` header, a stored `text/html` or
`image/svg+xml` is served as `application/octet-stream`, and the `404` body carries no path and no
stack. **IMPLEMENTED.**

## 11. Reliability and performance

**Socket limits added (Phase 5).** `HTTP_LIMITS` in `server/src/server.js` sets `headersTimeout`
15 s, `requestTimeout` 30 s and `keepAliveTimeout` 5 s on the `http.Server`, and `index.js` now builds
the server explicitly (`http.createServer(app)`) so the limits can be applied at all. Node's own
default of 300 s for `requestTimeout` is five minutes of a held worker per slow client; behind a proxy
this is a second line, and the test sends a 20 kB header block over a real socket to prove the socket
layer answers `431` before Express sees the request.

Graceful shutdown already existed and is unchanged: stop accepting, drain with a 10 s bound, close
the database client, and force-close remaining connections at the bound (`server/src/server.js`,
`test/shutdown.test.js`). The concurrency behaviour already proven stands (row lock on a day, lock ordering on
accrual and approval). The foreign-key review found 18 unindexed FKs, 8 of them actor columns, and
concluded **no index is justified yet** — no production workload, no measured plan. Documented in
`DATABASE_READINESS.md` §7.4 rather than guessed at. **PARTIAL.**

## 12. Frontend

Reviewed (Phase 6), and the review found no defect worth a code change:

| Area | Finding |
| --- | --- |
| Route guards | `client/src/auth/guards.jsx` gates on session status, password-change state and account type, and states in its own comment that it is navigation, not enforcement — every request is refused by the API if authority is missing. The decision lives in `resolveGuard` (`session.js`), so it is tested without rendering |
| Token storage | Nothing is written to `localStorage`, `sessionStorage` or a readable cookie. The session is an `HttpOnly` cookie the client never reads (`AuthProvider.jsx`) |
| XSS surface | No `dangerouslySetInnerHTML`, no `innerHTML` anywhere in `client/src` |
| Failure states | `useEssResource` distinguishes loading, ready, empty and error, and maps a failure through `describeFailure`; an unavailable API does not render as an empty list |
| CSRF | No client change needed: the guard accepts the browser's own `Origin`, which every unsafe same-origin request carries |
| Accessibility | 85 `aria-*`/`<label>` occurrences; forms label their inputs rather than relying on placeholders |
| Verification | 106/106 tests, lint clean, production build 428.63 kB JS / 28.14 kB CSS — all re-run after a clean `npm ci` |

**Remaining frontend gap:** no test covers a CSRF refusal reaching the UI, because the client cannot
produce one without a second origin. Recorded, not worked around.

## 13. Monitoring and operations

**Requirements recorded (Phase 7); nothing instrumented.** What exists: `/api/v1/health` (liveness)
and `/api/v1/health/ready` (probes the database), structured error logs with a correlation id per
request, and audit rows for every state change. What does not exist: metrics, alerting, dashboards
and runbooks.

The minimum an operator needs, stated as requirements rather than built:

| Signal | Why | Where it would come from |
| --- | --- | --- |
| `5xx` rate and latency per route | The only honest measure of "is it working" | Request log with `requestId` and duration |
| `503` rate | Distinguishes "database is gone" from "code is broken" | Error handler already emits these |
| Login failures and lockouts per address | Brute force, and a user who cannot get in | Audit rows for `LOGIN` |
| Document download volume per actor | Data exfiltration looks like a spike | Audit rows for `EXPORT`/`VIEW_SENSITIVE` |
| Upload storage bytes written | Disk exhaustion is a scheduled outage | Storage adapter |
| Audit-log write failures | A change that cannot be audited must not happen | Error path, already fatal to the request |
| Migration drift | Schema and code disagreeing silently | `prisma migrate status` in the deploy job |

No alerting thresholds are written, because there is no production workload to calibrate them
against, and a threshold invented now would be noise.

## 14. Deployment and release

**CI added, never run.** `.github/workflows/ci.yml` now runs, on push and pull request: `npm ci`,
`prisma generate`, `prisma validate`, `npm run check` and the suites for the server, and `npm ci`,
lint, tests and build for the client. It deliberately has no database, so the 68 integration tests
report `skipped` — the workflow's own comment says to read the skip count, not just the pass count.

**Every declared step has now been executed locally (Phase 8), in order, after a clean install.**
Server: `npm ci` → `prisma generate` → `prisma validate` → `npm run check` → `npm test` (1263 passed +
2 skipped with a database — the two skips are the tests that require `DATABASE_URL` to be *absent*;
1181 passed + 84 skipped without). Client: `npm ci` → `npm run lint` → `npm test` (106/106)
→ `npm run build`. One finding came out of it: **`npm ci` deletes the generated Prisma client**, so the
workflow's `prisma generate` step is not optional — without it every suite that imports
`@prisma/client` fails with `does not provide an export named 'PrismaClient'`. That is exactly the
kind of first-run failure the workflow was written to avoid, and it is now documented rather than
discovered on a runner.

**Limit that must still be stated:** the workflow has never executed on a runner. There is no remote
configured in this sandbox and nothing was pushed, so "CI exists and its steps pass" is a claim about
a file and a local shell, not about a green pipeline. No staging environment exists and no release
gate can pass. **PARTIAL.**

## 15. SDLC documentation

Created: `docs/sdlc/SDLC_MASTER_PLAN.md`, `docs/sdlc/SDLC_PROGRESS_REPORT.md`, this document.
Updated: `docs/production/DATABASE_READINESS.md` (§3 register, §6 findings, §7 scenarios, §7.4 FK
review, §7.5 view), `docs/production/PRODUCTION_READINESS_AUDIT.md` (status, measurements, findings),
`AGENTS.md`, `README.md`.

The stage documents listed in the programme (SRS, API specification, test strategy and the rest) were
**not** created. They would duplicate existing module documents, and a traceability matrix built after
the fact from invented requirement IDs would look complete and be worthless. The master plan says so
explicitly.

## 16. Complete test results

| Suite | Command | Total | Passed | Failed | Skipped |
| --- | --- | ---: | ---: | ---: | ---: |
| Server with PostgreSQL | `set -a; . ~/.config/systems-workforce/test-database.env; set +a; npm test` (in `server/`) | 1265 | 1263 | 0 | 2 |
| Server without PostgreSQL | `npm test` (in `server/`) | 1265 | 1181 | 0 | 84 |
| Integration folder | `node --test test/integration/*.test.js` (with `TEST_DATABASE_URL`) | 90 | 90 | 0 | 0 |
| Catalog assertions | `node --test test/integration/schema.test.js` | 9 | 9 | 0 | 0 |
| Behavioural | `node --test test/integration/behaviour.test.js` | 23 | 23 | 0 | 0 |
| RBAC, scope and provisioning | `node --test test/integration/authorizationRbac.test.js` | 6 | 6 | 0 | 0 |
| Audit guard | `node --test test/integration/auditTruncate.test.js` | 9 | 9 | 0 | 0 |
| Role catalogue limits (no database) | `node --test test/roleCatalogueLimits.test.js` | 6 | 6 | 0 | 0 |
| Storage containment | `node --test test/storageContainment.test.js` | 6 | 6 | 0 | 0 |
| Document download (real PostgreSQL + real files) | `node --test test/integration/documentDownload.test.js` | 12 | 12 | 0 | 0 |
| Document download headers | `node --test test/documentDownloadHeaders.test.js` | 5 | 5 | 0 | 0 |
| CSRF / origin guard | `node --test test/csrfOrigin.test.js` | 9 | 9 | 0 | 0 |
| Socket limits | `node --test test/httpLimits.test.js` | 3 | 3 | 0 | 0 |
| Client | `npm test` (in `client/`) | 106 | 106 | 0 | 0 |
| Client lint | `npm run lint` | — | clean | 0 | 0 |
| Client build | `npm run build` | — | succeeds | 0 | 0 |
| Syntax and Prisma fields | `npm run check` (in `server/`) | 152 files / 2086 refs | all | 0 | 0 |
| Prisma validation | `npx prisma validate` | — | valid | 0 | 0 |
| Migration status | `prisma migrate status` | 15 files | 15 applied | 0 | 0 pending — `Database schema is up to date!` |

**Skipped tests are not passes.** The 84 skipped without a database are the tests that require a live
connection; they report `skipped` and never `passed`. With `TEST_DATABASE_URL` set, 1263 pass. The two
remaining skips in that run are not gaps: they are the tests asserting the `503` behaviour when
`DATABASE_URL` is missing, which by definition cannot run while a database is configured. The two runs
have the same total (1265) because the gate skips rather than omits.

## 17. Failed and skipped tests

No failures. The 84 skips without `TEST_DATABASE_URL` are exactly the database-dependent tests; with it
set, 1263 pass and the only 2 skips are the "no `DATABASE_URL` configured" cases, which require the
opposite environment. `test/roleCatalogueLimits.test.js` needs no database and runs in both.

Two failures were seen and fixed during this session, and they are worth recording because both were
real:

1. `documentDownload.service.js` imported `getPrismaClient` from `../config/database.js`, which does not
   exist — the module is `../utils/prisma.js`. Every test that loaded the service failed with
   `ERR_MODULE_NOT_FOUND`. Caught by the first integration run.
2. `npm ci` removes the generated Prisma client. Without `prisma generate`, 88 test files fail with
   `does not provide an export named 'PrismaClient'`. This is why the CI workflow runs `prisma generate`
   between `npm ci` and the tests, and the reason that step must never be removed.

## 18. Remaining risks

| Risk | Severity | Impact | Mitigation | Next action |
| --- | --- | --- | --- | --- |
| ~~Audit log can be truncated (M-9)~~ | ~~High~~ | **Closed** — `20261225090000_audit_log_truncate_guard` applied and verified; `TRUNCATE` now fails with `42501` and rows survive | — | — |
| ~~RBAC provisioning cannot seed a database (M-10)~~ | ~~High~~ | **Closed** — description shortened, validator now checks role lengths, `provisionRbac` seeds the real schema | 6 tests run against PostgreSQL | — |
| ~~Leave approval and accrual service paths unverified against PostgreSQL~~ | ~~High~~ | **Closed** — scenarios 5 and 13 executed; the first run found M-14, which is fixed | — | — |
| ~~No authenticated document download~~ | ~~Medium~~ | **Closed (Phase 4)** — two routes, three containment checks, generic `404`, per-download audit | 12 integration + 5 header tests | — |
| 4 high dependency advisories in the Prisma toolchain | **Medium** | `effect` ReDoS and `mysql2` injection are reachable only through Prisma's schema tooling; this project uses PostgreSQL and never loads `mysql2` at request time | No route invokes them; recorded with the exact package list | Decide on the Prisma 8 major upgrade |
| ~~1 partial guarantee (audit `TRUNCATE`, M-9)~~ | ~~Medium~~ | **Closed** — register is 18 verified, 0 partial, 0 outstanding | Row 9 names its evidence | — |
| No CSRF token; `SameSite=Lax` is the control | **Low** | A same-site deployment or a browser without `SameSite` support would need a token | Cookie is `HttpOnly`, API is JSON-only, CORS is pinned to one origin | Add a double-submit token if the deployment shape changes |
| Login is the only throttled endpoint | **Low** | Authenticated endpoints can be driven at any rate by a valid session | Per-account lockout and authorisation still apply | Add per-route limits where a cost is identified |
| No staging environment | **Medium** | Release gates cannot pass; nothing has been deployed | Suites are green locally and repeatable | Provision staging |
| CI workflow never executed on a runner | **Low** | Its first run may still fail on something this sandbox does not reproduce (runner image, cache, service containers) | Every declared command now runs locally after a clean `npm ci`, and the `prisma generate` trap is documented | Push a branch and read the first run |
| No staging environment, so no release gate | **Medium** | Phases 3–8 are verified locally only; nothing has been deployed | `DEPLOYMENT_READINESS.md` now carries a staging preparation checklist with owners and evidence | Provision staging |
| Trigger guards do not bind superusers | **Medium** | A privileged operator can disable the guard | Documented in M-9 | Separate schema-owning role; off-box audit export |
| 20 unindexed foreign keys | **Low** | Possible slow joins at scale | Review recorded with candidates (figure re-measured 2026-12-21; it was 18) | Revisit with production data and `EXPLAIN` |

| `schema.prisma` does not fully describe the database (review C-03) | **Low** | `migrate diff` is non-empty: one BRIN index, one column default and four index names exist only in raw SQL | `migrate deploy` is unaffected and remains the only migration path | Follow-up recorded in `PRODUCTION_READINESS_FINAL_REVIEW.md` §8.2 |
| Migration SQL audit cannot see 29 of 202 `CREATE INDEX` statements (review T-01) | **Low** | The audit's index coverage is narrower than it appears; live `schema.test.js` still verifies the partial unique indexes | Documented with the exact parser defect | Fix the parser and add the index meta-test |

## 19. Blocked tasks

- Any staging or release gate — no staging environment exists.
- Off-box audit export and a schema-owning role distinct from the runtime role — M-9's guard does not
  bind an owner or superuser, and neither mitigation exists yet.
- Prisma 8 upgrade — a major version bump, so it needs a decision rather than a quiet `npm audit fix --force`.

## 20. Outstanding business decisions

1. Prisma 8: take the major upgrade (clears 4 high advisories), or accept them in writing with the
   reasoning above.
2. Whether a CSRF token is required for the deployment shape that will actually be used (single origin
   today; a token becomes necessary with a second origin or an embedded widget).
3. Audit-trail durability beyond the database: an off-box export, and a schema-owning role separate
   from the runtime role. M-9 closed the application-level gap; it did not close this one.

Decided and closed in this pass: M-9 (apply the prepared migration) and M-10 (shorten the description,
keep the schema). Both decisions are recorded in §5 and §8 with their evidence.

## 21. Exact next engineering actions

1. Push a branch so the CI workflow runs for the first time, and read the run — not just the pass
   count, but the skip count, which must be 84 on a runner with no database (the count moved from 80
   because M-9, M-10 and the guard assertions added integration tests).
2. ~~Apply the pending migration and fix M-10~~ — done in this pass; the register is 18 / 0 / 0 and
   `prisma migrate status` reports `Database schema is up to date!`. Note that the earlier version of
   this item predicted "14 / 3 / 1", which was wrong: see §6. The register's table is the authority.
3. Provision staging from the checklist in `DEPLOYMENT_READINESS.md` §9, then run the release gates
   there against a staging database — never against anything that resembles production.
4. Decide the Prisma 8 question (§20.1); if taken, do it as its own change with the suite green before
   and after.
5. Add a download link in the ESS documents screen, now that the endpoint exists — the client change is
   small and was deliberately deferred until the API was proven.
6. Design the audit-export and schema-ownership split (§20.3). Until then, M-9's guarantee is stated
   with its limit rather than as absolute.

## 22. Phase 9 — CI database coverage and schema integrity (2026-12-23)

Two engineering findings from the final review were addressed, and one cleanup from an earlier session
was completed. Commands are quoted so they can be repeated; the counts are from those runs.

### 22.1 S-2 / G-02 — CI now runs the database tests

`.github/workflows/ci.yml` has three jobs. The one that matters is `server-database`: a PostgreSQL 17
service, `npm ci`, `prisma generate`, `prisma validate`, `npm run check`, `prisma migrate deploy`
(all 15 migrations, from an empty database), `prisma migrate status`, `npm run check:drift`, then
`npm run test:db`.

`npm run test:db` is deliberately not `npm test`. `scripts/verify-db-suite.js` reads the TAP stream and
fails on a non-zero runner exit, on any failing test, on any skip whose reason is not "a database is
present", on more than the two expected inverse skips, and on a pass count below 1284. The rule itself
lives in `scripts/lib/dbSuiteGate.js` with 8 unit tests built from recorded TAP output, so the gate
cannot rot silently.

Measured locally (PostgreSQL 17.12):

| Run | Tests | Pass | Fail | Skip |
|---|---|---|---|---|
| With database | 1286 | 1284 | 0 | 2 |
| Without database | 1286 | 1200 | 0 | 86 |
| Integration folder only | 92 | 92 | 0 | 0 |

Failure paths were exercised, not assumed: without `TEST_DATABASE_URL` the gate exits 2 with "this
cannot be reported as a pass"; with an unusable credential it exits 1, naming the 87 failures and the
pass count below the floor.

### 22.2 C-03 — the SQL-defined objects are guarded

`prisma/expected-schema-drift.json` names the six differences `migrate diff` always reports: the BRIN
index, the `'{}'` default on `core_audit_log.changed_fields`, and four index names that PostgreSQL
truncated at 63 bytes and Prisma truncates differently. Each entry carries its reason, the migration
file and line that creates it, and the consequence of losing it.

`npm run check:drift` compares the live database with that list. It fails on a difference the list does
not name, on a list entry that no longer occurs, and (exit 2) when it cannot run at all. Current state:
**6 accepted, 0 unexpected, 0 stale**, on the test database and on a database built from empty. Two
test files pin the behaviour: `test/schemaDrift.test.js` (11 tests, parser and comparison against
recorded output) and `test/integration/schemaDrift.test.js` (2 tests, live database, plus proof that
each accepted object still exists with the property that makes it worth protecting).

### 22.3 C-04 — replay from empty, measured

A database was created for the purpose, `migrate deploy` applied all 15 migrations, `migrate status`
reported up to date, the drift guard reproduced the same six differences, and the full suite passed
against it (1286 / 1284 / 0 / 2). The database was dropped. CI repeats this on every run.

### 22.4 G-04 — Node 22 verified

v22.24.0 (npm 10.9.9, checksum verified) was used to re-run everything: server 1286 / 1284 / 0 / 2 with
a database and 1200 pass / 86 skip without; `npm run check` 156 files; drift guard clean;
`prisma validate` clean; client 106/106, lint and build clean. Identical to Node 24.22.3, so the CI
Node pin is now a measured equivalence rather than an assumption.

### 22.5 Credential rotation

The disposable role's password, exposed in a scratch file during an earlier session, was rotated with
`ALTER ROLE` over the local socket; the two `0600` configuration files were rewritten; the new
credential was proved to authenticate and the old one to be refused; the scratch file was deleted. A
search of the repository for the exact string returns no matches.

### 22.6 What is still open

- G-03: the workflow has still never run on a remote runner (no remote, no commit).
- G-06: no `npm audit` step in CI.
- T-01: the migration SQL audit still cannot see 29 of 202 statement forms. It is the next engineering
  item; the drift guard does not cover it (that guard compares the database with `schema.prisma`).
- S-1: no staging environment, so every operational claim remains unproven.
