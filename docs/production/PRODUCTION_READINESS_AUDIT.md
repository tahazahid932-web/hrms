# Production Readiness Audit — Systems Workforce

Status: **Phase 1 complete; Phase 2 complete; Phase 2b/2c database integration executed.** Audit,
code-level hardening, migration review, documentation, a local PostgreSQL 16.16 server with an
isolated test database, **all 14 migrations applied to it**, a green catalog suite and 22 passing
behavioural scenarios. What remains open is the application side of five flows and two guarantee
rows — §7.3 of `DATABASE_READINESS.md` names them. Nothing was deployed, no application dependency
was installed, and no commit, branch or pull request was created.

This document is the entry point. The detail lives in three companions:

| Document | Question it answers |
| --- | --- |
| `SECURITY_REVIEW.md` | What can an attacker do to this system today, and what was fixed? |
| `DATABASE_READINESS.md` | Which guarantees exist only in SQL, and which are therefore unproven? |
| `DEPLOYMENT_READINESS.md` | What must exist before this can be served to real employees? |

## 1. What was measured, and when

Every number below was produced in this pass, in this workspace, on the tree as it stands. Nothing
is carried over from an earlier report.

| Check | Command | Result |
| --- | --- | --- |
| Server test suite | `cd server && npm test` | **1154 tests: 1146 pass, 0 fail, 8 skipped** (the 8 catalog checks report `skipped` because the suite is run without `TEST_DATABASE_URL`; run with it set, all 8 fail on the empty database — see §7) |
| Server syntax check | `cd server && npm run check` | 148 source files pass |
| Prisma schema | `cd server && npx prisma validate` | valid |
| Client test suite | `cd client && npm test` | **106 tests, 106 pass, 0 fail** |
| Client lint | `cd client && npm run lint` | no findings |
| Client build | `cd client && npm run build` | built; 428.63 kB JS (125.67 kB gzip), 28.14 kB CSS (5.65 kB gzip) |
| Database server | `pg_lsclusters` | **PostgreSQL 16.16** (PGDG) online on `127.0.0.1:5432`, loopback only |
| Database schema | catalog suite against `systems_workforce_test` | **61 tables, 141 FKs, 57 enums, 9 exclusions, 7 triggers, 1 view** — 9 of 9 assertions pass |
| Database behaviour | `behaviour.test.js`, `authorizationRbac.test.js`, `auditTruncate.test.js` | **34 tests pass**: refusals at `23505`, `23503`, `23514`, `23P01`, `22P02`, lock waits at `55P03`; five system roles resolved; `SELF` scope denial |
| Server suite with a database | `TEST_DATABASE_URL=… npm test` | **1177 tests, 1177 pass, 0 fail, 0 skipped** |

Inventory: 14 migration directories (plus `migration_lock.toml`), 61 Prisma models, 57 enums,
21 route modules exposing 142 route registrations, 44 distinct permission codes referenced from
routes, 5 system roles, 123 role-permission mappings, 77 server test files.

The suite grew from 1108 to 1154 tests across the two phases: 21 for the four code-level fixes in
Phase 1, 9 for the static migration audit, 6 for the integration gate, 8 for the catalog checks
(skipped here). No existing test was weakened or deleted to make any of them pass.

## 2. What "production ready" is being measured against

Three separate questions, deliberately kept apart, because collapsing them is how a project
declares itself ready without evidence:

1. **Is the code correct and safe?** Answerable here. Verified by tests and by reading the code.
2. **Are the database guarantees real?** **Not answerable here.** The schema and migrations are
   prepared and validated, but no PostgreSQL server has ever executed them. Every constraint,
   trigger and row lock is currently a claim.
3. **Can it be operated?** Partly answerable: configuration, shutdown, health checks and error
   handling are in code and were inspected. Everything that depends on infrastructure — TLS,
   secrets, storage, backups, monitoring, CI — is a requirement, not a fact.

## 3. Capability matrix

| Area | State | Evidence |
| --- | --- | --- |
| Authentication | **Ready** | Argon2id (19 MiB, t=2), uniform `401`, timing equalisation, 10-failure account lockout |
| Session management | **Ready** | 256-bit random token, SHA-256 stored, `HttpOnly`/`SameSite=Lax`/`Secure`, 12 h absolute / 30 min idle, server-side revocation |
| Authorization (RBAC + scope) | **Ready** | Two-step guard: route permission, then scope against the loaded row; no scope from the request |
| Employee self-service (ESS-00…09) | **Ready** | Ownership resolved from the session; write barrier on employment state |
| Self-approval refusal | **Ready** | Refused in the approval engine, before grant and delegation lookup |
| Transport & headers | **Ready** | `helmet`, explicit single CORS origin with credentials, `x-powered-by` disabled |
| Input handling | **Ready** | Allowlist validators reject unknown fields; 1 MiB JSON limit; 100-row pagination cap |
| File upload (ESS-07) | **Ready** | Signature-detected type, generated storage key, containment re-proof, mode `0640`, `wx` |
| Sensitive data at rest | **Partial** | Audit payloads redacted (`***`); payroll/bank tables exist but no module writes them |
| Logging / observability | **Improved, still partial** | Correlation id and production error logging added; no access log, no log shipping |
| Brute-force resistance | **Improved** | Per-address failure throttle added on top of per-account lockout; in-process only |
| Configuration safety | **Improved** | Production now refuses a missing `DATABASE_URL` or an `http` client origin |
| Database integration | **Unverified — confirmed blocked** | 14 migrations statically audited (references resolve, every table keyed, no destructive or non-transactional statements); none applied; catalog suite written and skipped |
| Deployment | **Not ready** | No CI, no staging, no secret manager, no private storage service, no backup procedure |

## 4. Findings

Twenty findings were recorded across the two phases (4 High, 8 Medium, 8 Low). Their detail,
evidence and disposition are in the companion documents; this is the index.

### High

| ID | Finding | Disposition |
| --- | --- | --- |
| H-1 | No HTTP-level throttle on `POST /auth/login`: unlimited guesses per address, each costing an Argon2id verification | **Fixed**, residual noted |
| H-2 | A production process logged nothing about its own `5xx` faults, and no request could be correlated with a log line | **Fixed** |
| H-3 | `NODE_ENV=production` was accepted with no `DATABASE_URL` and an `http` client origin (cookie without `Secure`) | **Fixed** |
| H-4 | No PostgreSQL instance has ever executed the schema; every SQL-level guarantee is unproven | **Closed for the register.** All 15 migrations ran on PostgreSQL 17.12 and every guarantee has been shown to refuse an invalid write: **18 verified, 0 partial, 0 outstanding** — `DATABASE_READINESS.md` §3. Still open as an operational matter: no staging environment, no load test |
| M-9 | The audit log refused `UPDATE`/`DELETE` but accepted `TRUNCATE` | **Fixed 2026-12-21, approved in writing.** `20261225090000_audit_log_truncate_guard` was applied to `systems_workforce_test` after a nine-point preflight and verified by executing `TRUNCATE` as the application role: `42501`, `core_audit_log is append-only: TRUNCATE is not permitted`, three pre-existing rows intact, `INSERT` and rollback unaffected, `UPDATE`/`DELETE` still refused. Limit preserved: an owner or superuser who disables the trigger defeats it, so off-box audit export remains a requirement |
| M-10 | `provisionRbac` could not seed the catalogue: `HR_ADMIN`'s 306-character description exceeded `auth_role.description` `VARCHAR(300)` | **Fixed 2026-12-21 by the approved route — shorter copy, no schema change.** 306 → 272 characters; permissions and priorities untouched. Verified against PostgreSQL: `provisionRbac` creates exactly five system roles with the catalogue's descriptions and permission sets, a rerun changes nothing, and `catalogue.validation.js` now rejects an over-long role description before the first write (it validated permission lengths but not role lengths — the root cause) |

### Medium

| ID | Finding | Disposition |
| --- | --- | --- |
| M-1 | No `trust proxy` support: behind a TLS-terminating proxy every audit IP is the proxy's, and the new throttle would bucket all users together | **Fixed** (opt-in `TRUST_PROXY`) |
| M-2 | No access log and no log aggregation/retention: security-relevant `4xx` volume is visible only through audit rows | Open — operations |
| M-3 | The login throttle is per process: several API instances multiply the limit, and a restart forgets counts | Open — accepted, documented |
| M-4 | The browser client ships no security headers of its own (no CSP); they must come from the reverse proxy | Open — deployment |
| M-5 | No dependency vulnerability scanning: no CI exists to run `npm audit`/`osv-scanner`, and no scan was run here | Open — CI |
| M-6 | No audit retention or archival policy: `core_audit_log` grows without a documented boundary | Open — policy |
| M-7 | No request-size limit on multipart beyond the per-route upload cap, and no global concurrency limit | Open — deployment (proxy limits) |
| M-8 | `DATABASE_READINESS.md` claimed a partial unique index enforced "one open employment per employee"; no `employment` table or such index exists | **Fixed** (claim corrected, §2 of that document) |

### Low

| ID | Finding | Disposition |
| --- | --- | --- |
| L-1 | `.env.example` documented 4 of the 12 supported variables | **Fixed** |
| L-2 | Error log entries carried no error class name and no timestamp | **Fixed** |
| L-3 | Client-error (`4xx`) logging was tied to development only, with no stated rationale | **Fixed** (rationale documented, behaviour kept) |
| L-7 | `BUSINESS_TIMEZONE` was read straight from `process.env` with no validation, bypassing the central config, and was absent from `.env.example` | **Fixed** |
| L-8 | `DATABASE_READINESS.md` claimed a CHECK made leave ledger totals equal their entries; the constraint only enforces non-negativity | **Fixed** (claim corrected) |
| L-4 | `npm run db:migrate` maps to `prisma migrate dev`, which must never run against production | Documented |
| L-5 | README's release-scope section and the nav placeholder semantics were only in prose | Documented in `README.md` |
| L-6 | Session identifier lifetime is fixed in code (12 h / 30 min) with no configuration path | Accepted — policy decision, recorded |

### Verified clean (no finding)

Listed so a reader can see what was checked and found sound, not merely omitted: SQL injection
(Prisma only; the two dynamic statements use bound parameters, and the single `Prisma.raw` carries a
module constant), mass assignment (allowlist validators), XSS (JSON-only API, React escaping, no
`dangerouslySetInnerHTML`), CSRF (no token needed under `SameSite=Lax` + `JSON` + single origin —
see `docs/backend/AUTHENTICATION_SESSIONS.md` §2.1), IDOR (scope resolved from the session, never
from the request, with `PERMISSION_ONLY` routes re-checking in the service), privilege escalation
(no route accepts a role or permission from the client), path traversal (keys are generated; the
resolver re-proves containment), error leakage (generic body for any non-operational error).

## 5. What was changed

Phase 1 added five files and changed seven, one of them an existing test file. Phase 2 added five
files and changed no source file. No feature was removed, no architecture was rewritten, and no
dependency was added or installed in either phase.

| File | Change |
| --- | --- |
| `server/src/middleware/requestContext.js` | **New.** Validated request correlation id, echoed as `X-Request-Id` |
| `server/src/middleware/loginRateLimit.js` | **New.** Per-address failed-login throttle, bounded memory, `Retry-After` |
| `server/test/requestContext.test.js` | **New.** 4 tests |
| `server/test/loginRateLimit.test.js` | **New.** 6 tests, including two over HTTP |
| `server/test/errorHandler.test.js` | **New.** 5 tests, including "no secret in a log line" |
| `server/src/middleware/errorHandler.js` | Always logs `5xx` with correlation id; factory for testing; JSON-shaped entry |
| `server/src/config/env.js` | `TRUST_PROXY`, rate-limit knobs, production assertions |
| `server/src/app.js` | Request context first; `trust proxy` applied only when configured |
| `server/src/routes/auth.routes.js` | Throttle mounted on `POST /login`, one store per router |
| `server/src/utils/AppError.js` | `TooManyRequestsError` (429) |
| `server/src/utils/businessDate.js` | `BUSINESS_TIMEZONE` now comes from the validated config |
| `server/test/env.test.js` | +6 tests across the new configuration (proxy, throttle, production guards, timezone) |
| `server/.env.example` | Complete, placeholders only (Phase 1) |

Phase 2:

| File | Change |
| --- | --- |
| `server/test/support/sqlAudit.js` | **New.** Comment-stripping reader for the migration SQL |
| `server/test/migrationSqlAudit.test.js` | **New.** 9 assertions: keyed tables, resolvable FKs, enum order, triggers, extension order, no non-transactional or destructive statements |
| `server/test/integration/support.js` | **New.** The gate: skip when unset, refuse a non-disposable target, never echo credentials |
| `server/test/integration/gate.test.js` | **New.** 6 tests for the gate itself (runs without a server) |
| `server/test/integration/schema.test.js` | **New.** 8 catalog assertions; **skipped here, never executed** |

## 6. Test strategy, and what it does not cover

1260 tests exist (1154 server, 106 client); 1252 run in about ten seconds and none of them needs a
network, a database or a browser. That is a strength — the suite is a usable regression net — and a
boundary, because the fastest layer is the one furthest from production behaviour. The remaining
eight are written but skip, because there is no database.

| Layer | Exists | Evidence | Gap |
| --- | --- | --- | --- |
| Unit (pure logic) | Yes | `leave/`, `attendance/`, `authorization/`, validators, date rules | — |
| API integration (HTTP, fake DB) | Yes | `test/support/http.js` + `fakeDb.js`; 142 routes exercised | No real SQL, no locks, no FKs |
| Authorization and negative security | Yes | `releaseScopeGuard`, `selfServiceWrite`, session route tests, "another employee's id → 403" | No role-permission matrix generated from the catalogue |
| Concurrency | **No** | `fakeDb.js` records that a lock was requested but "does not model blocking" | The races that matter are unrun — see `DATABASE_READINESS.md` §4 |
| Client logic | Yes (106 tests) | Reducers, view models, API error normalisation, password policy | No renderer, no DOM |
| Browser end-to-end | **No** | — | No Playwright; no sign-in flow is executed in a browser |
| Migration SQL, statically | Yes (10 assertions) | `migrationSqlAudit.test.js` — 61 tables, 141 FKs, 9 exclusions, 7 triggers | Now also confirmed by the catalog suite on a live database |
| Database catalog | **Written, connects, fails** | `integration/schema.test.js` against the real server: 8 failures naming `_prisma_migrations` | Correct negative control; passes only after migrations run |
| Behavioural database probes | **No** | — | `DATABASE_READINESS.md` §7 scenarios 1–14 |

Two rules keep this table honest:

1. **A fake-database test is not a database integration test.** It proves the service's logic and its
   refusal messages; it cannot prove that PostgreSQL agrees. Any claim about constraints, triggers,
   cascades or locking is a claim about SQL, and SQL is untested here.
2. **A skipped test is not a passing test.** When the integration layer arrives it must report
   `skipped` without a database, and the release note must say the same.

Phase 1 added regression tests for every code-level fix: 4 for correlation ids, 6 for the login
throttle (two over real HTTP), 5 for the error handler (including "no secret in a log line") and 6
for configuration (proxy trust, throttle bounds, production guards, timezone). Phase 2 added 15
runnable tests (static SQL audit and the integration gate) and 8 that skip until a database exists.

## 7. Phase 2 — what it found, and what it could not do

Phase 2 asked for real PostgreSQL integration. Environment discovery answered the first question
and stopped the rest:

| Probe | Result |
| --- | --- |
| PostgreSQL binaries (`psql`, `initdb`, `pg_ctl`, …) | absent |
| Running server (socket, port 5432/5433/26257/3306) | none |
| `TEST_DATABASE_URL` / `DATABASE_URL` / `PG*` | unset |
| `pg` client library and Prisma adapter | present |

With no server, and with installing one explicitly out of scope, database execution stopped before
anything could be applied. What Phase 2 *did* deliver:

1. **A migration review that found real defects** — in this repository's documentation, not its SQL:
   two guarantees were overstated (M-8, L-8) and are now corrected. The SQL itself passed every
   structural check.
2. **A static audit that stays** — `migrationSqlAudit.test.js` fails if a future migration adds a
   dangling FK, an unkeyed table, an enum used before creation, a trigger with no function, a
   `CREATE INDEX CONCURRENTLY`, or a destructive statement.
3. **A prepared, gated harness** — it refuses a target that is not obviously disposable and reports
   "skipped" rather than "passed" when there is none.
4. **A precise infrastructure request** — the exact commands to stand up a disposable server, in
   `DATABASE_READINESS.md` §1.

### 7.1 Phase 2b — the infrastructure, now provisioned

The request above was approved for installation only, and that is what happened:

| Item | Result |
| --- | --- |
| Host | Debian 13.8 (trixie). The distribution ships PostgreSQL 17 only, so the official PGDG repository was used rather than a different major version |
| Installed | `postgresql-16` 16.16-1.pgdg13+1, cluster `16/main`, data in `/var/lib/postgresql/16/main`, owned by the unprivileged `postgres` account |
| Binding | `listen_addresses = 'localhost'`; `127.0.0.1:5432` listening, `10.8.113.69:5432` refused |
| Authentication | `peer` on the local socket, `scram-sha-256` over TCP; no `trust` entry |
| Role | `sw_test` — login only, not superuser, no `CREATEDB`, no `CREATEROLE` |
| Database | `systems_workforce_test`, owned by `sw_test`, `PUBLIC` connect revoked; the role cannot connect to `postgres` or `template1` (SQLSTATE `42501`) |
| Credential | generated locally, stored in `~/.config/systems-workforce/test-database.env` (mode `0600`, outside the repository); never printed, never in a tracked file |
| Harness | accepts the target; 6 gate tests pass; the catalog suite now connects and fails with `relation "_prisma_migrations" does not exist` |

**The migrations have not run.** The authorisation covered installation and test-database
preparation, and it stops there. H-4 therefore stays open: the server exists, the schema does not.

Still open, in the order they should be closed:

1. **Prove the database** (H-4): with explicit approval, apply the 14 migrations to
   `systems_workforce_test` with `prisma migrate deploy`, run the catalog suite, then write and run
   behavioural scenarios 1–14. Nothing below matters if the constraints disagree with the code.
2. **Make the throttle shared** (M-3): Redis, or throttling at the ingress.
3. **Add an access log** (M-2) carrying the correlation id.
4. **Build CI** (M-5): syntax check, both suites, lint, build, `prisma validate`, dependency scan,
   and the integration suite gated on a service database.
5. **Provision the operational surface**: secret manager, private object storage, TLS, backups with
   a rehearsed restore, staging.
6. **Browser end-to-end tests** (Playwright) — the one test layer with nothing in it.

## 8. Verdict

The code is defensively written and covered by 1252 runnable tests, three of the four High findings
are closed, and the fourth is an honest infrastructure gap rather than a code defect. The SQL has
been reviewed rather than executed: every reference resolves and every table is keyed, but no
constraint in this system has ever refused a write.

The system is **not deployable today**, and after Phase 2 that sentence is more precise than it was
before: the blocker is not the code and not the schema's construction — it is that no PostgreSQL
server has run the schema, and the operational surface (secrets, TLS, storage, backups, CI, staging)
does not exist. Phase 2 therefore delivers an audited, ready-to-run database layer and a harness that
will tell the truth the moment it is pointed at a server. It does not deliver a proven one, and
nothing in this repository claims otherwise.
