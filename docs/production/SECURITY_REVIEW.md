# Security Review — Systems Workforce

Scope: the whole server and client as they exist in `/workspace/project`. This review reads code
and runs tests; it does not run a live penetration test, because there is no deployed instance and
no database.

Every finding below names the file that carried it. A finding marked **Fixed** has a test
that fails without the fix and passes with it; a finding marked **Open** is either an
infrastructure dependency or a deliberate, documented acceptance.

## 1. Authentication

### Password storage — no finding

`server/src/utils/password.js` uses `@node-rs/argon2` with Argon2id at 19 456 KiB, `timeCost: 2`,
`parallelism: 1`, 32-byte output — the OWASP recommendation. Parameters are recorded inside the PHC
string, so a future increase can rehash on next login instead of invalidating every credential.
Minimum length 15, maximum 128, no composition rules (D-19). A malformed or foreign hash returns
`false` rather than throwing, so a corrupted column reads as "wrong password" and not as a `500`
that would confirm the account exists.

### Login enumeration — no finding

`authService.login` answers one message, `Invalid email or password`, for an unknown email, a wrong
password, a locked account and a disabled account. An unknown email still spends a full Argon2id
verification against a fixed throwaway hash (`TIMING_EQUALISATION_HASH`), and the password is
verified **before** lock state is reported, so timing does not distinguish "locked" from "wrong".
`CREATE`/`UPDATE` of `failed_login_count` and the audit row happen in the same call, so the
enumeration surface is the same for every failure.

### Brute force — H-1, Fixed

**Evidence before the fix.** `server/src/services/auth.service.js` locked an account after
`MAX_FAILED_LOGIN_ATTEMPTS = 10` failures for 15 minutes — per account. Nothing counted attempts per
client. Two holes followed:

- **Password spraying.** One guess against a thousand accounts never reaches any account's tenth
  failure.
- **CPU exhaustion.** Every attempt — including one against a non-existent email, deliberately —
  costs an Argon2id verification at 19 MiB. An unauthenticated caller could pin the process's
  memory and CPU with no credential at all.

**Fix.** `server/src/middleware/loginRateLimit.js`, mounted on `POST /auth/login` in
`server/src/routes/auth.routes.js`. Only `401` answers are counted, per client address, in a fixed
window (10 failures / 15 minutes by default, configurable through `RATE_LIMIT_LOGIN_MAX` and
`RATE_LIMIT_LOGIN_WINDOW_MS`). A blocked caller gets `429` with `Retry-After`. Refusal does not
extend the window, so a busy address is never blocked permanently. The bucket map is pruned on each
request and cleared at 10 000 keys, so the limiter cannot itself be used to exhaust memory. A
successful sign-in is never counted, so a whole office behind one NAT address can still work.

**Residual (M-3, accepted).** State is per process. With *n* API instances the effective limit is
*n* × 10, and a restart forgets counts. This is a first line of defence in front of the account
lockout, not a replacement for it, and the constructor takes `store`, so a Redis-backed store can be
substituted without touching a route.

**Tests.** `server/test/loginRateLimit.test.js` — six tests: the threshold, "only 401 counts", per
address isolation, window expiry, bounded memory, and two over real HTTP (ten failures then `429`
with `Retry-After`, and the correct password also refused so the throttle is not an oracle).

### Session fixation — no finding

A session token is generated server-side (`randomBytes(32)`, base64url) at login and never read from
the request. There is no pre-authentication session to adopt, so the classic fixation sequence has
nothing to fix. The token is stored as SHA-256; the raw value exists only in the `HttpOnly` cookie.

### Session cookie and revocation — no finding

`server/src/utils/cookies.js` fixes `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` (from
`env.isProduction`) and the absolute `maxAge` at construction, so no request can weaken them. The
12-hour absolute and 30-minute idle limits are enforced against the session row, not a client
claim. Logout, logout-all, a password change and an administrative disable all revoke server-side
rows; a revoked token fails at the next request with the same `401` as a missing one.

### CSRF — no finding, with a stated boundary

No CSRF token is issued. That is correct for this design: the cookie is `SameSite=Lax`, every write
is `application/json` (which a cross-site HTML form cannot send without a CORS preflight that would
fail), and CORS allows exactly one configured origin. `docs/backend/AUTHENTICATION_SESSIONS.md` §2.1
records the reasoning and the condition that would make a token mandatory (a cross-origin client, or
a `SameSite=None` cookie). **Open item for deployment:** if a reverse proxy is configured to rewrite
or split the `Set-Cookie` header, re-check that `SameSite=Lax` survives.

### Password change and reset — no finding

`change-password` requires the current password, and the mandatory-change flag is enforced
server-side in `requirePasswordChangeSatisfied`, which every business route mounts. There is no
administrator reset *route* at all: `resetPasswordByAdministrator` exists as a service boundary only,
because the project has no administrator authorization for it. A missing feature cannot be
escalated through.

## 2. Authorization

Two steps, always in that order, and never inverted:

1. `requirePermission(code, { scope })` at the route (`server/src/middleware/authorize.js`).
2. The service re-resolves the scope against the row it just read (`canAccessEmployee`,
   `scopeIncludes`, `assertScopeIncludes`).

`PERMISSION_ONLY` is the only relaxation: it checks the permission at the route and leaves the scope
to the service, which is correct only because the service then refuses anything outside the grant.
`req.authz` is written by the guard and read by the service; no scope, role, permission or user id
is ever read from a header, query string or body.

**IDOR — no finding.** Four administrative surfaces accept an `employeeId` (`leaveAccrual.rebuild`,
`leaveAccrual.reconcile`, `leaveReport.payrollInputs`, `scheduleAssignment.list`). Each treats it as
a filter and proves access independently: `assertScopeIncludes`, `scopeIncludes` with `403` on a
miss, `canAccessEmployee`. It narrows a result the caller could already read; it never grants one.

**Self-approval — no finding since the previous closure pass.** `approvalEngine.authorization`
refuses a decision by the requester's own account *before* the grant check and the delegation
lookup. Tests: `server/test/leaveLifecycle.test.js` (global `leave.approve` case and delegation
case).

**Privilege escalation — no finding.** No route accepts a role code, a permission code or a scope
from the client. Role assignment is a provisioning script, not an API. Exactly five system roles
exist and no `EMPLOYEE` role exists; self-service is ownership-based, so a request cannot acquire
authority by asking for a role.

**Cross-employee exposure — no finding.** ESS reads resolve the employee from the session
(`resolveSelfEmployee`) and ignore any identifier in the request; `requireOwnEmployee({ write: true
})` additionally refuses writes when the employment state forbids self-service (ESS-02.1).

## 3. API security

| Control | State | Evidence |
| --- | --- | --- |
| Input validation | Good | Allowlist validators in `server/src/validation/*` reject unknown fields; `validatePayload` is the single door |
| Mass assignment | Good | Rejecting unknown fields means `isActive`, `userId`, `employeeId` cannot be smuggled into a payload |
| SQL injection | Good | Prisma only. `queuePageQuery` binds scope ids and the cursor; the one `Prisma.raw` carries a module constant (`PENDING_APPROVAL`) |
| XSS | Good | API returns JSON; React escapes; no `dangerouslySetInnerHTML` in `client/src` |
| CSRF | **Fixed (origin guard, Phase 3)** | `server/src/middleware/originGuard.js`: every unsafe method must name the configured origin; 9 attack tests. Residual: no token — §3.1 |
| CORS | Good | `cors({ origin: env.clientUrl, credentials: true })` — one exact origin, never `*` |
| Rate limiting | **Fixed (login only)** | §1. H-1 |
| Request size | Good | `express.json({ limit: '1mb' })`; uploads capped by `UPLOAD_MAX_BYTES` (10 MiB) |
| Security headers | Good (API) | `helmet()` defaults; `x-powered-by` disabled. Download responses add `Content-Disposition: attachment`, `Cache-Control: private, no-store`, `nosniff`, `CSP: default-src 'none'; sandbox` and `Cross-Origin-Resource-Policy: same-origin`. Client headers are a deployment item (M-4) |
| Slow clients | **Fixed (Phase 5)** | `headersTimeout` 15 s, `requestTimeout` 30 s, `keepAliveTimeout` 5 s, applied to the socket server; oversized header blocks get `431` before Express runs |
| Error leakage | **Fixed** | `errorHandler` returns a generic body for any non-operational error, and maps Prisma codes to fixed sentences |
| Pagination | Good | `MAX_PAGE_SIZE = 100`, enforced by the validator, not by the caller |

**H-2, Fixed — the production process was silent about its own faults.** `errorHandler` logged only
when `env.isDevelopment`, so in production an unexpected `500` produced no log line at all: the
process could fail indefinitely with nothing in the log to say so, and no log line could be tied to
a user's report. Two changes:

- `server/src/middleware/requestContext.js` gives every request a correlation id (validated
  inbound value or generated), returns it as `X-Request-Id`, and exposes it as `req.id`.
- `errorHandler` now always writes a `5xx` entry carrying `requestId`, `errorName`, `message` and
  `stack`, as a structured object with a level and timestamp. `4xx` stays development-only: a
  failed login is already an audit row, and logging every refusal would bury the faults.

The entry carries nothing from the request — no cookie, no body, no authorization header — and
`server/test/errorHandler.test.js` asserts exactly that a session token, a `Bearer` header and a
password in the body do not appear in the serialised line.

### 3.1 CSRF — the analysis behind the origin guard

`SameSite=Lax` on an `HttpOnly` cookie is the first control, and it is not the whole answer:

1. **Same-site is not same-origin.** `admin.example.com` and `evil.example.com` share a site, so a
   `Lax` cookie is attached to a cross-origin form post between them. Any sibling subdomain an
   attacker can influence defeats `SameSite` alone.
2. **Browsers that ignore `SameSite`** (older Safari, IE) send the cookie on every cross-site request.
3. **A top-level GET navigation carries the cookie**, which is only exploitable if a state-changing
   route answers `GET`. None does: every mutating route is `POST`, `PATCH` or `DELETE`.

`server/src/middleware/originGuard.js` therefore requires an allowed origin on every unsafe method:
`Origin` when present (browsers send it on all unsafe requests, same-origin included), otherwise
`Referer`, otherwise the request is treated as a non-browser client and allowed — a request with
neither header cannot come from a victim's browser, and refusing it would break every script and
server-to-server caller. The refusal is a generic `403` that echoes nothing.

**Residual risk, accepted and recorded:** there is no double-submit token. A token would additionally
cover a same-site attacker who can run script on a sibling origin *and* a browser that sends no
`Origin`. It costs a readable cookie, a new header on every mutating request and a change to every
existing caller. The gap is narrow and the mitigation is available if the deployment shape changes
(third-party origins, embedded widgets). `server/test/csrfOrigin.test.js` pins nine cases, including
the sibling-origin case that `SameSite` misses.

## 4. Sensitive information

- **Audit payloads.** `server/src/utils/auditRedaction.js` replaces any secret-shaped key with
  `***` (a fixed mask, because a partial mask still leaks length and format) before an immutable
  audit row is written. Keys include password, token, cookie, authorization, IBAN and account
  number forms.
- **Payroll and bank data.** `employee_bank_detail` holds `account_number_encrypted` and
  `iban_encrypted` as bytes, plus `pan_encrypted` on the statutory table. **No module in this
  repository reads or writes those columns**, so no route can expose them; the schema exists for
  later phases. There is no payroll route: the only payroll-named endpoint is
  `GET /leave/reports/payroll-inputs`, which returns leave quantities, not money, and is
  scope-filtered (`server/test/releaseScopeGuard.test.js`).
- **Employee documents.** Metadata in the database; bytes on disk under a generated key. Since Phase
  4 the bytes are served by two authenticated routes only (`GET /ess/documents/:documentId/download`
  and `GET /employees/:id/documents/:documentId/download`), never by static serving. A download is
  audited as `EXPORT`, or `VIEW_SENSITIVE` when the document is confidential, and the audit row
  carries the size and type — never the filename, the key or the path.
- **Credentials.** Never logged: the audit writer redacts, the error handler logs no request
  content, and the login path never puts a password in a message.
- **Logs and audit integrity.** Audit writes share the transaction of the change they describe, so a
  rolled-back change leaves no audit row and a failed audit aborts the change. Audit rows are
  append-only at the database level: `trg_core_audit_log_immutable` refuses `UPDATE` and `DELETE`
  row by row, and since 2026-12-21 `trg_core_audit_log_no_truncate` refuses `TRUNCATE`
  (`20261225090000_audit_log_truncate_guard`, applied and verified on PostgreSQL 17.12 — `42501`,
  message `core_audit_log is append-only: TRUNCATE is not permitted`, rows preserved). The limit is
  stated rather than hidden: a trigger does not bind authority. An owner or superuser can
  `ALTER TABLE … DISABLE TRIGGER`, `DROP TRIGGER` or set `session_replication_role = replica`, and
  the table owner can replace the function. The mitigations are a schema-owning role distinct from
  the runtime role, the runtime role not owning `core_audit_log`, and an audit export written
  off-box; none of the three exists yet, so "the audit trail cannot be erased" is not a claim this
  system can make — only "an ordinary writer cannot erase it".

## 5. File security

`server/src/storage/localStorage.service.js` and `server/src/uploads/`.

| Risk | State |
| --- | --- |
| Path traversal | Structurally impossible: the key is generated (`employee-documents/YYYY/MM/<uuid>.<ext>`), matches a strict pattern, and `resolve()` re-proves containment for a key that predates the current code |
| File signature | `fileSignature.js` sniffs magic bytes; the declared MIME type is not trusted, and the extension comes from the detected type |
| Overwrite / race | `writeFile` with `wx`; a collision is an error |
| Permissions | Mode `0600` written by `writeFile`; the directory must not be served by a web server |
| Unauthorised access | Two download routes, both authenticated: the ESS route takes the employee from the session (ownership is part of the query), the administrator route re-checks `employee.read` scope against the employee the document belongs to. Another employee's document answers `404`, not `403` (`test/integration/documentDownload.test.js`) |
| Symlinked file | `read()` resolves `realpath` on the *file*, not only on its directory, so a symlink inside a legitimate directory is refused; a non-regular file (FIFO, device) is refused rather than read |
| Path disclosure on failure | A missing file, a deleted row, a foreign document and an unusable key all answer one generic `404`; the storage layer's `ENOENT` path is replaced before it reaches the response |
| Orphaned uploads | A file is removed when the change that wrote it fails; a crash between write and commit can still orphan a file — recorded as a known gap, housekeeping not implemented |

## 6. Configuration and secrets

**H-3, Fixed.** `readConfig` accepted `NODE_ENV=production` with no `DATABASE_URL` (every business
request would answer `503`) and with an `http` client origin (the session cookie would then be
issued without `Secure`, so the token could travel in clear text). Both now fail at startup with a
message naming the variable. A loopback origin stays allowed in production so a single-host
smoke test remains possible. Tests: `server/test/env.test.js`.

Also fixed: **M-1** — no `trust proxy` support. Behind a TLS-terminating load balancer `req.ip`
was the balancer's address, so every audit `ipAddress` was wrong and the new throttle would have
counted the whole company as one client. `TRUST_PROXY` (empty, `false`, `true`, or 1–10 hops)
now sets `app.set('trust proxy', …)`; the default remains "trust nothing", because a forwarded
header that nothing overwrites is a header a client controls.

**L-1, Fixed.** `server/.env.example` documented four variables and omitted `UPLOAD_DIR`,
`UPLOAD_MAX_BYTES`, the correction and leave windows, `TRUST_PROXY` and the rate-limit knobs. It
now lists every supported variable with placeholders only and no real value.

**L-7, Fixed.** `server/src/utils/businessDate.js` read `process.env.BUSINESS_TIMEZONE` directly —
the one place in `src/` that bypassed `readConfig` — so an unknown IANA name threw from inside a
formatter rather than at startup. It is now validated in `config/env.js` by asking `Intl` for the
zone, with a test for the default, a valid zone and a rejected one.

## 7. Client

- The session token never reaches JavaScript: the cookie is `HttpOnly`, and `client/src/api/client.js`
  sets `credentials: 'include'` and stores nothing.
- `401` from any call marks the client anonymous (`AuthProvider`); `403` triggers one `/auth/me`
  re-check, so an administrator-forced password change is discovered rather than hidden.
- Duplicate submissions are blocked by `createInFlightGate` in `client/src/hooks/useEssAction.js`,
  which closes the same-tick double-click window that a `pending` flag alone cannot.
- Errors are normalised to `ApiError` with `isUnauthenticated`/`isForbidden`/`isValidation`/
  `isUnavailable`, so no screen parses prose.
- No `dangerouslySetInnerHTML`, no `eval`, no dynamic `Function`.
- **M-4, open:** the built client ships no CSP or other security headers; they must come from the
  reverse proxy that serves `client/dist`. See `DEPLOYMENT_READINESS.md` §6.

## 8. Findings not fixed, and why

| ID | Finding | Why it stays open |
| --- | --- | --- |
| H-4 | Database guarantees unproven | No PostgreSQL instance; cannot be simulated |
| M-2 | No access log / log shipping | Requires an operational destination; inventing one here would be fiction |
| M-3 | Throttle is per process | Needs a shared store; documented as a known limit |
| M-4 | No client-side security headers | Comes from the proxy configuration |
| M-5 | No automated dependency scanning | `npm audit --omit=dev` was run by hand on 2026-12-21 (client 0, server 4 High in the Prisma toolchain). Automating it needs a pipeline that has actually run, which does not exist yet |
| R-1 | No CSRF token (origin guard only) | Deliberate: `SameSite=Lax` plus an origin check covers a single-origin deployment. A token is required the day a second origin or an embedded widget appears — §3.1 |
| R-2 | 4 High advisories in the Prisma toolchain | Reachable only through `prisma` CLI/`effect`/`mysql2` (a MySQL driver this PostgreSQL-only project never loads). The fix is a major upgrade and is a decision, not a patch |
| M-6 | No audit retention policy | A business/legal decision, not a code defect |
| M-7 | No global concurrency/size limits | Proxy-level concern |

Nothing in this list is disguised as "handled". Each is a prerequisite that a deployment must
satisfy or explicitly accept.
