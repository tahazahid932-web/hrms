# SDLC Progress Report — Systems Workforce

Snapshot: 2026-12-21. Every figure below comes from a command run in this session; the commands and
their exact output are in `docs/production/PRODUCTION_READINESS_PROGRESS.md`.

## Traceability by module

Statuses: COMPLETE (implemented, tested, executed), PARTIAL (implemented, some verification missing),
BLOCKED (needs an external decision or environment), NOT STARTED.

| Module | Implementation | Verification | Status |
| --- | --- | --- | --- |
| Authentication and sessions | `src/services/auth.service.js`, `session.service.js`, `src/routes/auth.routes.js`, `middleware/originGuard.js` | unit + route suites; `behaviour` 1, 11, 19 against PostgreSQL; `securityTransport` 4 tests; `csrfOrigin` 9 tests | COMPLETE for the implemented scope: lockout, the per-address failure limit, the cookie/CORS policy and the origin guard on every unsafe method all have evidence. No CSRF token is issued — the origin guard is the control, with the residual recorded in `SECURITY_REVIEW.md` §3.1 |
| RBAC and scope | `authorization.service.js`, `authorization/employeeScope.js`, `provisioning/*` | `authorizationRbac` 3a, 3a-ii, 3a-iii, 3b, 6, 8 against PostgreSQL; `roleCatalogueLimits` 6 tests without one | COMPLETE for the implemented scope — provisioning, idempotency, the description limit and scope containment are all executed against real rows (M-10 fixed) |
| Employee management | `employee.service.js`, `routes/employees.routes.js` | unit + route suites | COMPLETE |
| Employment lifecycle | `employment.service.js` | `behaviour` 2, 2b against PostgreSQL | COMPLETE |
| Attendance | `attendance.service.js`, `attendanceCorrection.service.js`, `shift.service.js`, `workSchedule.service.js` | `behaviour` 4, 10, 13, 16, 18; `attendanceCorrection` 2 (concurrent edits, self-edit refusal) | PARTIAL |
| Leave | `leave.service.js`, `leaveLedger.service.js`, `leaveAccrual.service.js`, `leaveConfiguration.service.js` | `behaviour` 5, 8, 17, 20; `leaveAccrual` 2 (in arrears, idempotent, concurrent); approve/cancel service path not exercised | PARTIAL |
| ESS requests, profile change, cancellation | `ess*.service.js` | unit + route suites; no real-database scenario for profile change | PARTIAL |
| Documents (upload, metadata, download) | `essDocumentUpload.service.js`, `essDocuments.service.js`, `documentDownload.service.js`, `storage/localStorage.service.js` | `storageContainment` 6 real-filesystem tests; `documentDownload` 12 against real PostgreSQL and real files; `documentDownloadHeaders` 5 | COMPLETE for this phase: upload, listing and authenticated download, with ownership, scope, safe headers and per-download audit |
| Notifications and audit | `notification.service.js`, `audit.service.js` | `behaviour` 7, 9, 12, 12b, `auditTruncate` 1–6, 4b, 4c | COMPLETE — the audit log refuses `UPDATE`, `DELETE` and `TRUNCATE` on a live database (M-9 applied and verified) |
| Reporting | `leaveReport.service.js` | unit suites | PARTIAL — `v_leave_balance_available` unused, see `DATABASE_READINESS.md` §7.5 |

## Verification snapshot

| Suite | Total | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Server without PostgreSQL | 1265 | 1181 | 0 | 84 |
| Server with PostgreSQL | 1265 | 1263 | 0 | 2 |
| Client | 106 | 106 | 0 | 0 |
| Integration folder | 90 | 90 | 0 | 0 |
| Role catalogue limits (no database) | 6 | 6 | 0 | 0 |

The 2 skips with a database are the two tests that assert the `503` path when `DATABASE_URL` is
absent; they cannot run while one is configured, and they are not gaps.

Commands: `npm test` in `server/` with and without `TEST_DATABASE_URL` (PostgreSQL 17.12 on
`127.0.0.1:5432`, disposable database `systems_workforce_test`), `node --test test/integration/*.test.js`
for the folder row, and `npm test` / `npm run lint` / `npm run build` in `client/`. Both suites were
re-run after a clean `npm ci` and `prisma generate`, which is the sequence CI uses.

## Database state

- 15 migration files, **15 applied, 0 pending**, no drift. `prisma migrate status` reports
  `Database schema is up to date!`. `20261225090000_audit_log_truncate_guard` was applied on
  2026-12-21 after the approval and verified by executing `TRUNCATE`.
- Guarantee register: **18 verified, 0 partial, 0 outstanding** of 18. M-9 closed row 9; the previous
  "17 verified, 1 partial" was correct for its date, and the "13 / 4 / 1" line an earlier draft of
  `DATABASE_READINESS.md` carried was stale rather than authoritative.
- Behavioural scenarios: **14 executed, 0 partial, 0 outstanding** of 14. Scenarios 5 (leave approval
  and cancellation) and 9 (ESS profile change) were executed this session against PostgreSQL once
  the database existed; both found real defects, listed as C-10 and C-11.

## Change register (this session)

| ID | Change | Reason | Verification | Status |
| --- | --- | --- | --- | --- |
| C-1 | Storage containment hardened: `assertRealContainment` walks to the deepest existing ancestor before `mkdir`, and re-checks after | `resolve()` was lexical only, so a symlinked directory inside the root could redirect a write outside it | `storageContainment` 6 tests on a real filesystem | COMPLETE |
| C-2 | `auditTruncate.test.js` added; `PENDING_MIGRATIONS` mechanism in `schema.test.js` | Pin M-9 in both states without hiding it | 9 tests now pass in the applied state; the pending branch is gone (C-23) | COMPLETE |
| C-3 | Integration files serialised on an advisory lock; fixtures extracted to `harness.js` | Files truncated the shared database concurrently and corrupted each other | 49 integration tests pass | COMPLETE |
| C-4 | Scenarios 2, 3, 8 executed; guarantee 6 verified | Close evidence gaps with real services | `behaviour` 2b, `authorizationRbac` 3a/3b/6/8 | COMPLETE |
| C-5 | M-9 migration prepared | Close the audit `TRUNCATE` gap | Applied later as C-23 | COMPLETE (approved and applied 2026-12-21) |
| C-6 | Scenarios 4 and 13 executed against real services | Close the last evidence gaps that did not need new fixtures families | 4 integration tests | COMPLETE |
| C-7 | M-11 fixed: `employeeCode` → `employeeNumber` in four leave services | The field never existed, so those Prisma reads could not run | `leaveAccrual` green against PostgreSQL | COMPLETE |
| C-8 | Static Prisma field gate, wired into `npm run check` | Stop the M-11 class statically, since fakes cannot | Self-test: reintroducing `employeeCode` fails the gate | COMPLETE |
| C-9 | M-13 fixed: document files written `0o600`, asserted exactly | They were group-readable at `0o640` | `storageContainment` 6/6 | COMPLETE |
| C-10 | Scenario 5 executed: `leaveDecision.test.js`, 7 tests — approve moves three days pending→used once, reject releases, cancel restores once, over-balance refused before write, approver without `leave.approve` refused, two concurrent approvals decide once, a draft cannot be approved | The approve/cancel path had no real-database evidence | 7/7 against PostgreSQL | COMPLETE |
| C-11 | **M-14 fixed:** cancelling approved leave threw `P2025` on `leave_attendance_projection`. The projection is now marked released *before* the attendance row is deleted, because `ON DELETE CASCADE` removed it first, leaving nothing to update. Cancel of a leave-created day was broken for every full-day leave | Found by scenario 5c | `leaveDecision` 7/7 | COMPLETE |
| C-12 | Scenario 9 executed: `essProfileChange.test.js`, 10 tests — nothing moves before the decision, approval applies once, rejection applies nothing, self-approval refused even with `employee.update`, reviewer without the permission refused, a stale snapshot is a conflict and is not overwritten, a second pending request refused, no-op and unknown-field requests refused, concurrent approvals decide once, an address change writes the address row only, a field with nothing on record refused | Scenario 9 was the last outstanding scenario | 10/10 against PostgreSQL | COMPLETE |
| C-13 | Guarantees 3, 5, 13 and 16 verified: `constraintGaps.test.js`, 4 probes at the SQL layer — duplicate account link and duplicate live work email, every scope type as a distinct grant plus the backwards window, `PRESENT` with a leave link and `ON_LEAVE` without one, one pending profile change per field and one pending cancellation per application | Four rows of the guarantee register had no probe at all | 4/4, SQLSTATE asserted | COMPLETE |
| C-14 | Prisma field gate extended to `data` and `where` blocks, model resolved from the innermost enclosing query, spreads and operators excluded | The first version only read `select`/`include`/`orderBy`, so a typo in a write was invisible | 2060 references, 0 unknown; self-test with `readAtz:` fails | COMPLETE |
| C-15 | Transport defences asserted: `securityTransport.test.js`, 4 tests — cookie flags (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production), the wire `Set-Cookie` on login with no token in the body, CORS never echoing a foreign origin, helmet headers with no `X-Powered-By` | Phase 3 listed the CORS/CSRF review as outstanding with no test behind it | 4/4 | COMPLETE |
| C-16 | **Phase 3:** origin guard on every unsafe method — `Origin` first, `Referer` as the fallback, refusal of `null`/unparseable origins, generic `403` | `SameSite=Lax` misses a same-site sibling origin and is ignored by older browsers | `csrfOrigin` 9/9 | COMPLETE |
| C-17 | **Phase 4:** private document download — service, controller, two routes, `storage.read` with file-level `realpath` and regular-file check | Uploaded documents could be listed but never retrieved | `documentDownload` 12/12 (real PostgreSQL, real files), `documentDownloadHeaders` 5/5 | COMPLETE |
| C-18 | **Phase 5:** socket limits — `applyHttpLimits` and an explicit `http.createServer` in `index.js` | Node's 300 s `requestTimeout` lets one slow client hold a worker for five minutes | `httpLimits` 3/3, including a real `431` | COMPLETE |
| C-19 | **Phase 6:** frontend review recorded — guards are navigation not enforcement, no token storage, no `dangerouslySetInnerHTML`, failure states distinguish unavailable from empty | Review had been listed as NOT STARTED | `PRODUCTION_READINESS_PROGRESS.md` §12 | COMPLETE (review, no code change needed) |
| C-20 | **Phase 7:** `docs/api/API_SPECIFICATION.md` written from the code — envelope, error shape, status table, auth, origin rule, pagination, file endpoints, client obligations | The API had no single contract document | Cross-read against `app.js` mounts, `errorHandler`, validators | COMPLETE |
| C-21 | **Phase 8:** CI executed locally step by step after a clean install; dependency scan run; staging checklist written | "CI exists" was a claim about a file | at the time: 1255/1255 with DB, 1175 + 80 skipped without, client 106/106 and build (current run: 1263 + 2 skipped with DB, §"Verification snapshot") | COMPLETE locally; the runner run is still outstanding |

| C-22 | **M-9 applied and verified:** `20261225090000_audit_log_truncate_guard` deployed to `systems_workforce_test` after a nine-point preflight; `TRUNCATE` now fails with `42501`, three pre-existing rows survived, `INSERT` and rollback unaffected, `UPDATE`/`DELETE` still refused | The audit trail could be erased by one statement (row triggers never fire for `TRUNCATE`) | `auditTruncate` 9/9, `behaviour` 23/23, `schema` 9/9, suite 1263 passing against PostgreSQL | COMPLETE |
| C-23 | **M-10 fixed:** `HR_ADMIN` description 306 → 272 characters; `catalogue.validation.js` now rejects an over-long role description (the check it was missing); `authorizationRbac` 3a provisions the real catalogue and 3b no longer hand-seeds roles; new `roleCatalogueLimits.test.js` reads the limit from `schema.prisma` | `provisionRbac` could not seed any fresh database | `authorizationRbac` 6/6 against PostgreSQL; `roleCatalogueLimits` 6/6; `npm run check` 152 files | COMPLETE |

## Outstanding decisions

- **Prisma 8 upgrade** — clears 4 High advisories in the toolchain. Still a decision, unchanged.
- **Audit durability beyond the database** — an off-box export and a schema-owning role separate from
  the runtime role. M-9 closed the application-level gap only.

Decided this pass: M-9 (apply) and M-10 (shorten the copy). Closed.

- **Whether a CSRF token is needed** for the deployment shape actually chosen — the origin guard
  covers a single origin; a second origin or an embedded widget changes the answer.
- **CSRF token** — not issued. `SameSite=Lax`, `HttpOnly`, a JSON body parser and the origin guard
  cover the current single-origin surface; a same-site deployment or a browser without `SameSite`
  support would need a token. Recorded as a residual, not as a control that exists.
- **Rate limiting beyond login** — only `POST /auth/login` counts failures per address. Other
  authenticated endpoints rely on the per-account lockout and authorisation, not on throttling.
- **Staging environment** — required before any release gate can pass.
