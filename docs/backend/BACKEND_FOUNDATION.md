# Backend foundation

Status: milestones A1, A2, A3, A4 and A8. The database access layer, the organisation, branch,
location, department, designation and position services, session authentication, permission
resolution with organisational scope, the permission and system-role catalogue with its
provisioning command, and the central audit writer exist. Employee management, payroll and an
administrative HTTP surface do not.

The reference data endpoints are documented in `docs/backend/REFERENCE_DATA_API.md`.

The backend is a Node.js Express application written as ES modules. It talks to
PostgreSQL through Prisma 7 with the `@prisma/adapter-pg` driver adapter. The schema and
the initial migration are described in `docs/database/`.

## Layering

```text
HTTP request
  → routes/            path definitions only
  → controllers/       HTTP concerns: status codes and response shape
  → services/          decisions; the only layer that knows what "ready" means
  → validation/        field-shape rules derived from the column definitions
  → utils/prisma.js    the single Prisma client lifecycle
  → @prisma/adapter-pg → pg pool → PostgreSQL
```

Controllers never import Prisma. A controller receives a service, a service receives a
checker, and the default wiring supplies the real implementation. That keeps the
database client behind one boundary and lets tests replace it without a database.

## Prisma client lifecycle

| Property | Behaviour |
| --- | --- |
| Construction | `getPrismaClient()` in `src/utils/prisma.js`, once per process |
| Adapter | `new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 })` |
| Import time | **No connection.** Building the client creates a `pg` pool; the first query borrows a connection |
| Reuse | A module-level singleton; repeated calls return the same instance |
| Missing configuration | `DatabaseConfigurationError` at the moment of use, never at import |
| Teardown | `disconnectPrisma()` closes the client and pool, and is safe to call when no client was created |

`connectionTimeoutMillis` bounds how long a probe waits for a connection, so a
readiness request against an unreachable host fails instead of hanging.

Prisma 7 specifics: the client is constructed from an adapter rather than from a `url`
in the schema, and `prisma.config.mjs` (not `package.json`) supplies the schema path,
the migrations path and the CLI datasource URL. Do not copy Prisma 6 patterns such as
`datasource db { url = env("DATABASE_URL") }` usage at runtime.

## Environment variables

Loaded by `dotenv` from `server/.env`, then validated by `readConfig()` in
`src/config/env.js`. Validation runs at import, but only for values that are present and
malformed. Missing optional values fall back to defaults.

| Variable | Required | Default | Rules |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | One of `development`, `test`, `production` |
| `PORT` | no | `5000` | Integer 1–65535 |
| `CLIENT_URL` | no | `http://localhost:5173` | Absolute `http`/`https` URL; used for CORS |
| `DATABASE_URL` | no | — | PostgreSQL connection URL; absence disables database access |

Expected connection string format, with placeholders only:

```text
postgresql://USER:PASSWORD@HOST:5432/DATABASE?schema=public
```

`postgres://` is accepted as an alias. A `DATABASE_URL` that is present but malformed
fails fast at startup, and the error message never contains the value. Connection
strings are redacted from every log line the application writes.

## Startup

1. `src/index.js` starts the HTTP listener on `PORT`.
2. Once listening, it probes the database through `checkDatabaseConnection()`.
3. The result is logged as `connected`, `not-configured` or `unreachable`.

The probe never prevents the process from serving. A missing database is a warning, not
a crash, so the API can run for development and static checks without PostgreSQL.

## Shutdown

`src/server.js` registers `SIGINT` and `SIGTERM` exactly once and runs an idempotent
shutdown:

1. Stop accepting new connections (`server.close()`).
2. Wait for in-flight requests, bounded by 10 seconds; afterwards remaining connections
   are closed forcibly.
3. Close the Prisma client and its pool.
4. Exit.

Every step tolerates a failed or database-less start: a server that never listened is
skipped, a client that was never created is a no-op, and a failing disconnect is logged
rather than propagated. A second signal reuses the pending shutdown instead of starting
another one.

## Reference data services

Six services cover the organisation domain. Each is a factory that accepts `{ getDb }`, so
the Prisma client is resolved on first use and can be replaced in tests:

| Service | Resource | Notable rules |
| --- | --- | --- |
| `organisation.service.js` | `/api/v1/organisation` | one active organisation; `tax_identifier` never returned |
| `branch.service.js` | `/api/v1/branches` | organisation and address location must exist |
| `location.service.js` | `/api/v1/locations` | tree reads, cycle prevention, soft delete |
| `department.service.js` | `/api/v1/departments` | depth limit 6, cycle prevention, soft delete |
| `designation.service.js` | `/api/v1/designations` | job-title catalogue, no headcount |
| `position.service.js` | `/api/v1/positions` | headcount slots, reporting lines, approval read-only |

`services/hierarchy.js` holds the shared ancestor/descendant traversal, and
`services/query.js` holds pagination and search helpers. The full endpoint inventory,
validation rules and open risks are in `docs/backend/REFERENCE_DATA_API.md`.

## Health endpoints

| Endpoint | Meaning | Database required | 200 | 503 |
| --- | --- | --- | --- | --- |
| `GET /api/v1/health` | Liveness: the process is running and serving | no | always | never |
| `GET /api/v1/health/ready` | Readiness: the database is reachable right now | yes | database connected | not configured or unreachable |

Readiness runs one lightweight query (`SELECT 1`). Liveness never touches the database,
so an outage does not mark a healthy process as dead.

Liveness response:

```json
{ "success": true, "status": "ok", "message": "Systems Workforce API is running", "environment": "development", "timestamp": "…" }
```

Readiness response (200 when `checks.database.status` is `connected`, 503 otherwise):

```json
{ "success": false, "ready": false, "status": "not_ready", "checks": { "database": { "status": "not-configured" } }, "timestamp": "…" }
```

`checks.database.status` is one of `connected`, `unreachable` or `not-configured`. The
body never contains a connection string, a credential, a driver message or a stack
trace; the detailed, redacted reason is written to the server log only.

## Testing

`npm test` runs the Node.js built-in test runner (`node --test`), so no test dependency
is installed.

| Area | Covered by |
| --- | --- |
| Environment validation, defaults, rejected values | `test/env.test.js` |
| Missing `DATABASE_URL`: import safety, typed error, probe status, no-op disconnect | `test/prismaClient.test.js` (child processes) |
| One client per process, no connection during construction | `test/prismaClient.test.js` |
| Liveness 200 without a database | `test/health.test.js` |
| Readiness 503 when unconfigured, unreachable or throwing | `test/health.test.js` (injected checker) |
| Readiness 200 when connected | `test/health.test.js` (injected checker) |
| Readiness leaks no connection details | `test/health.test.js` |
| Shutdown: idempotent, never-listened, failing disconnect, single signal handlers | `test/shutdown.test.js` |
| Audit payload redaction | `test/auditRedaction.test.js` |
| Audit writer: validation, redaction, transactions, actor rules, failure handling | `test/auditService.test.js` |
| Argon2id hashing and the password policy | `test/password.test.js` |
| Session issuance, hashing, absolute and idle expiry, revocation | `test/sessionService.test.js` |
| Login, lockout, password change, administrator reset, audit integration | `test/authService.test.js` |
| Authentication HTTP surface, cookie flags, forced password change | `test/authRoutes.test.js` |
| Reference data validation, pagination and filter parsing | `test/validation.test.js` |
| Hierarchy traversal, cycles and bounds | `test/hierarchy.test.js` |
| Organisation, branch, location, department, designation, position services | `test/*Service.test.js` |
| Reference data HTTP status codes, response shapes and error handling | `test/referenceDataRoutes.test.js` |

## Authentication schema (Milestone A1)

The database holds the session state authentication needs. Milestone A2, documented below, adds the
runtime that uses these two tables.

| Table | Model | Purpose |
| --- | --- | --- |
| `auth_session` | `AuthSession` | One server-side session per login; stores only the SHA-256 hash of the opaque identifier |
| `auth_login_history` | `AuthLoginHistory` | One row per authentication attempt, successful or not; `user_id` is nullable so unknown emails are recorded (BR-11) |

Decisions (D-19): absolute lifetime 12 hours, idle lifetime 30 minutes, logout revokes the current
session, logout-all revokes every session for the user, and both a password change and an
administrator reset revoke every session. Those lifetimes are enforced by the session service, not by
the database; the columns only record the state.

Schema rules that are deliberate:

- `token_hash` is `CHAR(64)` and unique. The raw session identifier is never stored, logged or
  audited.
- No unique constraint on `user_id`: a user may hold several concurrent sessions.
- Both foreign keys to `auth_user` use `ON DELETE RESTRICT`, so session and login evidence cannot be
  destroyed by deleting an account. Accounts are disabled or soft-deleted instead.
- No `created_at`/`updated_at` on either table. `issued_at`/`last_seen_at` and `occurred_at` already
  carry the row's lifecycle, matching the `auth_role_permission` precedent.
- No refresh-token column: the approved strategy is an opaque server-side session.

### Not implemented yet

Nothing in this list exists in code, and no document should describe it as working:

- An HTTP route for the administrator password reset; the operation is a service boundary only.
- An HTTP route for role assignment and role-permission configuration (A3 service boundary only).
- Login throttling and rate limiting per client address.
- A CSRF token; `SameSite=Lax` is the only cross-site protection today.
- A compromised-password blocklist, required before production.
- MFA, deferred until encryption infrastructure exists.
- Self-service email password reset, deferred until an approved email delivery service and workflow
  exist. The approved initial reset issues no reset token.
- Access-restriction enforcement: BR-12 is designed but not enforced.
- Auditing of business mutations. Only authentication events are audited.

## Authentication (Milestone A2)

Authentication is implemented. A2 itself added no authorization: a session proves who the caller is
and nothing else, and the reference-data routes stayed open until A3, which is described below.

```
routes/auth.routes.js -> controllers/auth.controller.js -> services/auth.service.js
                                                        -> services/session.service.js
                                                        -> services/audit.service.js (A8)
                                                        -> utils/password.js (@node-rs/argon2)
```

| Route | Guard | Behaviour |
| --- | --- | --- |
| `POST /api/v1/auth/login` | none | `{ email, password }`; opens a session and sets the cookie |
| `POST /api/v1/auth/logout` | session | revokes the current session |
| `POST /api/v1/auth/logout-all` | session | revokes every live session of the user |
| `POST /api/v1/auth/change-password` | session | `{ currentPassword, newPassword }`; revokes every session |
| `GET /api/v1/auth/me` | session + password changed | the authenticated principal |

There is no administrator-reset route. `authService.resetPasswordByAdministrator` exists and is
tested, but exposing it requires the RBAC milestone to prove the caller is an administrator; a route
without that check would let any authenticated user reset any account.

### Password policy

Argon2id via `@node-rs/argon2` (a NAPI binding with prebuilt binaries, so no compiler is needed),
with the OWASP baseline parameters: 19 MiB memory, two passes, one lane, 32-byte output, 16-byte
salt. Parameters live in `utils/password.js` and are recorded inside each hash, so they can be
raised later by rehashing on next login.

- Minimum 15 characters, maximum 128 (the maximum only bounds hashing cost).
- Spaces and passphrases are allowed; passwords are never trimmed.
- No composition rules, no routine expiry, no reuse history.
- Only the hash is stored; plaintext never reaches the database, a log or an audit row.
- A malformed or foreign hash reads as "wrong password" rather than raising an error.
- A compromised-password blocklist is still a production prerequisite.

### Session lifecycle

- The identifier is 256 bits from `crypto.randomBytes`, base64url-encoded; only its SHA-256 hex
  digest is stored in `auth_session.token_hash`.
- Absolute lifetime 12 hours from `issued_at`; idle lifetime 30 minutes from `last_seen_at`.
  Both are enforced by `session.service.js` because no column can express them.
- A request inside both windows slides `last_seen_at`; an expired session is marked revoked with
  `ABSOLUTE_EXPIRY` or `IDLE_EXPIRY` and the row is kept as evidence.
- Revocation reasons: `LOGOUT`, `LOGOUT_ALL`, `PASSWORD_CHANGE`, `ADMIN_RESET`,
  `ABSOLUTE_EXPIRY`, `IDLE_EXPIRY`, `ACCOUNT_DISABLED`, `ACCOUNT_LOCKED`.
- A session whose account became inactive, deleted or locked is revoked on the next request.
- No refresh token exists; there is nothing to rotate.

### Cookie security

| Attribute | Value | Why |
| --- | --- | --- |
| Name | `sw_session` | one cookie, one purpose |
| `HttpOnly` | always | page scripts cannot read the identifier |
| `SameSite` | `Lax` | a cross-site POST cannot attach the cookie |
| `Secure` | `true` when `NODE_ENV=production` | local HTTP development keeps working; production never sends it in the clear |
| `Path` | `/` | the API and any future same-origin surface |
| `Max-Age` | 12 hours | matches the absolute lifetime |

`cors` now sends `Access-Control-Allow-Credentials` with `CLIENT_URL` as the only allowed origin, so
a browser can send the cookie. The attributes are computed once at construction from configuration;
no request can weaken them. A CSRF token is not implemented: `SameSite=Lax` is the mitigation, and a
token remains a production prerequisite.

### Lockout

- Ten consecutive failed attempts lock the account for 15 minutes (`is_locked`, `locked_until`).
- The counter is capped at ten, so it can never overflow `SMALLINT`.
- A lock that has elapsed restarts the counter at zero; the next success clears both fields.
- A locked, inactive, deleted or service account all answer the same `401 Invalid email or password`
  as a wrong password, and an unknown email is verified against a throwaway hash so the response time
  does not reveal whether the account exists.
- `SERVICE_ACCOUNT` cannot log in interactively; `SYSTEM_ADMIN` uses the normal path.

### Mandatory password change

`must_change_password = true` is enforced by `requirePasswordChangeSatisfied`, which answers
`403 Password change required before continuing`. Only `change-password` and the two logout routes
are mounted without it, so a client that ignores the flag cannot reach anything else. The login
response reports the flag so the client knows to send the user to the change form.

### Administrator reset

`resetPasswordByAdministrator({ actorUserId, targetUserId, newPassword })` sets the new hash, forces
`must_change_password = true`, clears any lock, revokes every session and audits the action with the
administrator as actor and the target account as entity. `actorUserId` must come from
`req.auth.user.id`; it is never read from a body. The integration dependency is explicit: **no route
may be mounted until RBAC can authorize the caller**, and no placeholder authorization check exists.

### Audit events

Every event goes through the A8 writer, inside the same transaction as the state change.

| Event | Actor | Action | Entity |
| --- | --- | --- | --- |
| Successful login | `USER` (the account) | `LOGIN` | `auth_user` |
| Failed login (account known) | `SYSTEM`, no user id | `LOGIN` | `auth_user` |
| Failed login (unknown email) | none — `auth_login_history` only | — | — |
| Account lockout | `SYSTEM`, no user id | `UPDATE` | `auth_user` |
| Logout | `USER` | `LOGOUT` | `auth_session` |
| Logout-all | `USER` | `LOGOUT` | `auth_user` |
| Password change | `USER` | `UPDATE` | `auth_user` |
| Administrator reset | `USER` (the administrator) | `UPDATE` | the target `auth_user` |
| Employee account provisioned | `USER` (the administrator) | `CREATE` | the new `auth_user` |
| Employee record linked to an account | `USER` (the administrator) | `UPDATE` | `hr_employee` |
| Employee provisioning refused | `USER` (the administrator) | `ESCALATE` | the account or employee that caused it |

A failed login has no user actor because nobody authenticated; the affected account is the entity,
not the actor. Unknown-email attempts are recorded only in `auth_login_history`, because
`core_audit_log.entity_id` is `NOT NULL` and there is no entity to point at. Audit payloads carry
field names only — never a password, hash, token or secret — and an audit failure aborts the
transaction, so a login that cannot be audited does not succeed.

### Email lookup

Login resolves the account with `user.findFirst({ where: { email }, select: LOGIN_USER_SELECT })`,
never `findUnique`. `auth_user.email` is unique only through the partial index
`uq_auth_user_email_live` (`WHERE deleted_at IS NULL`), which the Prisma schema does not model, so a
real client rejects `findUnique({ where: { email } })` before sending a query. The address is
lowercased by `validateLogin` and matched exactly; a deleted account frees its address for reuse by
that same index. `findUnique` is still used where the selector really is unique: `auth_user.id`,
`auth_session.token_hash`, `auth_role.code`, `auth_permission.code`.

The in-memory test fake enforces the same rule (it knows each model's unique selectors and throws on
anything else), so a selector Prisma would reject fails the suite instead of passing silently.

### Known authorization limitations

- A2 adds no permission check of its own. Authorization arrives with A3 (below).
- The administrator reset is unreachable over HTTP by design.
- No per-address throttling: lockout is per account, so distributed guessing against many accounts
  is not slowed down.
- No MFA, no BR-12 access restrictions, no IP allowlist.

### Production prerequisites

1. Serve the API over HTTPS so the `Secure` cookie is accepted.
2. Set `NODE_ENV=production` and keep `CLIENT_URL` on the same site as the API.
3. Configure `trust proxy` deliberately if a reverse proxy terminates TLS, or `req.ip` will be the
   proxy address in `auth_login_history`.
4. Add a CSRF token for state-changing routes.
5. Add per-address rate limiting in front of `/auth/login`.
6. Provide the compromised-password blocklist.
7. Run the migrations and the full suite against PostgreSQL; nothing here has been verified against
   a real database.
8. Move `DATABASE_URL` and any future signing material into a secret manager.

## Authorization (Milestone A3)

Authorization is implemented and deny-by-default. A session proves identity; a role assignment
granting the required permission at a scope containing the resource proves authority. Both are
required, and neither is ever read from the request body, a header or a query string.

```
routes/*.routes.js  -> middleware/authenticate.js (A2: req.auth)
                    -> middleware/authorize.js    (A3: requirePermission / requireSelf)
                    -> services/authorization.service.js (resolution + scope containment)
                    -> services/rbac.service.js   (configuration changes + audit)
                    -> services/audit.service.js  (A8)
```

### Permission resolution

`authorizationService.authorize({ userId, permission, scope, subjectUserId })` answers one
question and returns `{ allowed, reason, roleCode }`. `reason` is for logs and tests; a client
only ever sees `403 Forbidden`.

1. Load the user's assignments with `is_active = true`, then keep those whose half-open window
   `[effective_from, effective_to)` contains the current time. An assignment outside its window
   grants nothing, whatever `is_active` says.
2. Drop assignments whose role is inactive. A disabled role grants nothing.
3. Keep the roles that grant the requested permission code. A code no role grants is denied: an
   unknown permission is never a wildcard.
4. Group the surviving grants by role and pick the highest numeric `auth_role.priority`. If two
   **different** roles share the highest priority for the same permission, that is the Q-11
   configuration error and the permission is denied.
5. The winning role's assignments give the effective scopes. The request is allowed when its scope
   is contained in at least one of them.

Every step is order-independent: roles and permissions are collected into sorted structures before
the winner is chosen, so no result depends on the order rows come back in. Four explicit queries
(assignments, roles, role-permissions, permissions) are used instead of nested includes, so the
shape is identical on every driver and in the test fake.

**Denial reasons.** `NO_PERMISSION` (no in-force assignment grants the code), `PRIORITY_CONFLICT`
(equal-priority grants), `SCOPE_MISMATCH` (the grant does not contain the resource),
`SUBJECT_MISMATCH` (a `SELF` request for another user), `SCOPE_UNRESOLVED` (a `SELF` request with no
subject). None is returned to a caller.

### Role priority semantics (Q-11, unchanged)

- Higher numeric `auth_role.priority` wins; `100` is the baseline.
- A lower-priority grant can neither widen nor narrow the winning grant. A `GLOBAL` grant from a
  lower-priority role does not restore access a higher-priority `DEPARTMENT` grant withholds.
- Two roles granting the same permission must carry distinct priorities. `rbacService` rejects a
  role-permission grant that would create an equal-priority pair before it is stored.
- If such a pair exists anyway, resolution denies the permission. There is no tie-breaker, and the
  database is never asked to decide.

### Scope containment (F-2, unchanged)

Containment is established from organisational relationships, never from the order of the
`ScopeType` enum.

| Grant | Contains |
| --- | --- |
| `GLOBAL` | every scope |
| `SELF` | only the principal's own records (`subjectUserId` must equal the principal) |
| `BRANCH` | that branch, its departments (via `department.branch_id`), and locations that resolve to it |
| `DEPARTMENT` | that department and its descendants (via `parent_department_id`) |
| `LOCATION` | that location and its descendants (via `parent_location_id`) |

A `DEPARTMENT` grant does not contain a `LOCATION` (a department can span locations) and a
`LOCATION` grant does not contain a `DEPARTMENT`. A `BRANCH` grant does not contain a `GLOBAL`
request, so a branch manager cannot list every branch. A location with no branch and no ancestor
carrying one has no relationship to any branch, so containment fails and access is denied. Walks are
bounded at 32 levels; a longer chain is treated as broken and denies.

Incomparable scopes are never merged. The winning role's assignments are a *set* of scopes and the
request must fall inside one of them; two unrelated grants never combine into a broader one.

### Protected routes and permissions

Every business route requires a session and a permission. Health and readiness stay public, and the
`/api/v1/auth` routes keep their A2 behaviour.

| Route | Permission | Request scope |
| --- | --- | --- |
| `GET /organisation`, `POST /organisation`, `GET /organisation/:id`, `PATCH /organisation/:id` | `organisation.read` / `.create` / `.read` / `.update` | `GLOBAL` |
| `GET /branches` | `branch.read` | `GLOBAL` (it returns every branch) |
| `POST /branches` | `branch.create` | `GLOBAL` (the branch does not exist yet) |
| `GET /branches/:id` | `branch.read` | `BRANCH` |
| `PATCH /branches/:id` | `branch.update` | `BRANCH` |
| `GET /locations` | `location.read` | `GLOBAL` |
| `POST /locations` | `location.create` | `BRANCH` from `body.branchId`, else `GLOBAL` |
| `GET /locations/:id`, `/children`, `/parent` | `location.read` | `LOCATION` |
| `PATCH /locations/:id` | `location.update` | `LOCATION` |
| `DELETE /locations/:id` | `location.delete` | `LOCATION` |
| `GET /departments` | `department.read` | `GLOBAL` |
| `POST /departments` | `department.create` | `BRANCH` from `body.branchId` |
| `GET /departments/:id`, `/children`, `/parent` | `department.read` | `DEPARTMENT` |
| `PATCH /departments/:id` | `department.update` | `DEPARTMENT` |
| `DELETE /departments/:id` | `department.delete` | `DEPARTMENT` |
| `GET|POST /designations`, `GET|PATCH /designations/:id` | `designation.read` / `.create` / `.read` / `.update` | `GLOBAL` |
| `GET|POST /positions`, `GET|PATCH /positions/:id`, `/reports-to`, `/reports` | `position.read` / `.create` / `.read` / `.update` | `GLOBAL` |
| `GET /employees`, `GET /employees/:id` | `employee.read` | resolved from the record by the service (`PERMISSION_ONLY`) |
| `POST /employees` | `employee.create` | resolved from the position the request names (`PERMISSION_ONLY`) |
| `PATCH /employees/:id` | `employee.update` | resolved from the record by the service (`PERMISSION_ONLY`) |

Designations and positions are `GLOBAL`-only on purpose: a designation has no organisational
column, and a position id is not a scope id, so no safe containment rule exists for them today. A
`GLOBAL` requirement is a denial for everyone else, which is the least-privilege answer while those
relationships are not exposed. A list endpoint requires `GLOBAL` because the services return
unfiltered collections; scoped filtering is a later change, and until then a scoped grant cannot
list.

The employee routes are the one exception to a guard-resolved scope, and the reason is structural:
an employee's scope *is* the row (its branch and department), so it cannot be known before the row
is read. `PERMISSION_ONLY` proves the permission at the guard and the service applies the same A3
resolver to the record it loaded. Section 2 of `docs/backend/EMPLOYEE_MANAGEMENT.md` describes the
containment rules.

The permission codes are the `resource.action` form the architecture already defines, with
`resource` set to the entity name and `action` to the `PermissionAction` enum value. Nothing else is
invented, and a code that has no `auth_permission` row grants nothing.

### Middleware surface

`createAuthorizationGuards({ authorization })` returns three guards:

- `requirePermission(code, { scope, subject })` — the main guard. `scope` is a function of the
  request built from a route parameter (`scopeFromParam`) or a validated body field
  (`scopeFromBody`). A refusal is `403 Forbidden` with no detail.
- `requireSelf({ param })` — the target in the route parameter must be the principal.
- `requireSelfOrPermission(code, { param, scope })` — self-service first, then the permission.

Guards also refuse a principal with a pending password change, so the A2 rule keeps applying to
every business route. `req.authz` records what was checked, for later logging.

Nothing the client sends can name an actor, a role or a permission: `x-user-id`, `x-role`,
`x-permission`, `x-scope` headers and body fields such as `userId` are ignored, and a test asserts
it. The scope used for a creation comes from the body only to *narrow* the check — a branch the
caller does not hold, or one that does not exist, is refused.

### Assignment and configuration security

`rbacService` owns every change to the grant graph. It has **no HTTP route**: the project has no
administrative surface yet, and adding one requires a reviewed permission and scope decision. The
service boundary is what such a route will call.

| Operation | Rules |
| --- | --- |
| `assignRole` | actor must be an active human user; target must exist; role must exist and be active; the scope column must match the scope type; scope references must exist; the window must be valid and non-overlapping; the actor may not assign to itself; the actor must hold every permission of the role at a containing scope and may not delegate a role that outranks its own |
| `updateAssignment` | same delegation and overlap rules when re-enabling or moving a window; no self-modification |
| `revokeAssignment` | deactivates the row (history survives); no self-modification; a second call is a no-op |
| `grantPermissionToRole` | actor must hold the permission; the role may not outrank the actor; a second active role at the same priority may not already grant it (Q-11); duplicates are refused |
| `revokePermissionFromRole` | the role may not outrank the actor |

A service account cannot change authorization. AI principals cannot authenticate at all (A2 has no
machine identity), so no AI actor can grant a role or approve its own action; the service also
refuses `SERVICE_ACCOUNT` actors explicitly rather than relying on that.

### Audit events

Every change is audited through the A8 writer **inside the caller's transaction**, so a failed
audit write rolls the change back. Refused escalation attempts are audited in their own committed
transaction before the error is thrown, because there is no state change to roll back.

| Event | Action | Entity |
| --- | --- | --- |
| Role assignment created | `ASSIGN` | `auth_user_role_assignment` |
| Role assignment modified | `UPDATE` (before/after) | `auth_user_role_assignment` |
| Role assignment revoked | `DELETE` (before/after) | `auth_user_role_assignment` |
| Permission added to a role | `ASSIGN` | `auth_role_permission` |
| Permission removed from a role | `DELETE` | `auth_role_permission` |
| Refused self-grant or escalation | `ESCALATE` | `auth_user` or `auth_role` |

Payloads carry identifiers, scope columns and permission codes. No password, hash, token or
personal data is written, and the A8 writer redacts both payloads regardless.

### Known authorization limitations

- **No administrative HTTP route.** Roles, role permissions and assignments can only be changed by
  calling the service. A4 provisions the permission catalogue and the system roles
  (`docs/backend/RBAC_PROVISIONING.md`), but a fresh database still authorises nobody until an
  administrator exists and assignments are created.
- **No permission cache.** Every guarded request runs four queries. Correct, but the cost grows with
  the number of assignments.
- **Lists are not scope-filtered.** A scoped grant cannot list; only `GLOBAL` can. Filtering the
  collections by the caller's scopes is a separate change.
- **Designations and positions are `GLOBAL`-only** for the reason above.
- **No separation-of-duties rules** beyond self-modification: an administrator holding every
  permission can grant any of them to anyone else.
- **No approval workflow** for sensitive grants; `auth_role.is_system` is not yet used to protect
  system roles from edits.
- **No session revocation on revoke.** Revoking an assignment takes effect on the next request
  (permissions are resolved per request) but existing sessions stay valid, which is correct for
  authorization and irrelevant to identity.
- **`SELF` scope is implemented in the resolver but no endpoint uses it yet**; there is no employee
  self-service route in this milestone.

## Provisioning (Milestone A4)

The permission catalogue, the five system roles, their role-permission mappings and the first
administrator are provisioned by commands an operator runs, never by the server at startup and
never over HTTP (the A6 lifecycle mappings raised the total from 65 to 75; see
`RBAC_PROVISIONING.md`):

```
npm run provision:rbac [-- --dry-run]   permissions, system roles, role-permission mappings
npm run provision:admin                 the first system administrator
npm run provision:employee              an employee's authentication account (ESS-00)
```

Provisioning is idempotent, refuses to update or delete an existing row, stops before writing when
the database disagrees with the catalogue, and audits every row it creates with a `SYSTEM` actor.
System roles are protected from ordinary role management. The catalogue, the role matrix, the
conflict policy, the bootstrap security properties and the remaining gaps are in
`docs/backend/RBAC_PROVISIONING.md`.

`provision:employee` (ESS-00) creates an `auth_user` for an existing `hr_employee` and links it
through `hr_employee.user_id`, under the acting administrator's `employee.create` and the
employee's scope. Unlike the two catalogue commands it has a human actor, so it audits with that
administrator as `USER`. It grants no role: an employee account holds no permission until an
assignment is made. See `docs/backend/EMPLOYEE_ACCOUNTS.md`.

## Employee management (Milestone A5)

`server/src/services/employee.service.js` implements the employee directory and the employee
profile: list, read, create and update, behind `employee.read`, `employee.create` and
`employee.update`.

```js
const employees = createEmployeeService({ getDb, audit, authorization })

await employees.create(payload, { userId, ipAddress, userAgent })
await employees.getById(id, { userId })
await employees.list(query, { userId })
await employees.update(id, payload, { userId, ipAddress, userAgent })
```

Four decisions are worth knowing before reading the code:

- **The structure is derived.** The client names a position; the service reads the position, its
  department and its branch, and writes `branch_id` and `department_id` from them (BR-03). Those
  columns, `user_id`, `is_active` and the timestamps are rejected as not writable.
- **Only the profile is updatable.** Position, employment type, status, manager and confirmation
  date are set once and then belong to the effective-dated workflows (BR-04, BR-07) that write
  `hr_employment_history`. Creation writes the first `HIRE` row of that timeline.
- **Scope is resolved from the record.** The routes use `PERMISSION_ONLY`; the service applies the
  A3 resolver to the row, so Q-11, F-1 and F-2 behave exactly as they do elsewhere. The directory
  filters by that scope in the query *and* re-checks each returned row.
- **Personal data is minimised.** A directory entry omits date of birth, marital status,
  nationality and personal contact details; audit snapshots mask them as `***`.

There is no delete route. The endpoints, the response groups, the validation rules and the deferred
workflows are in `docs/backend/EMPLOYEE_MANAGEMENT.md`.

## Audit service (Milestone A8)

`server/src/services/audit.service.js` is the single writer for `core_audit_log`. It exposes one
function, `record(event, { db })`, through the usual factory shape
(`createAuditService({ getDb })`, plus the `auditService` singleton).

```js
await prisma.$transaction(async (tx) => {
  await tx.employee.update({ where: { id }, data })
  await auditService.record(
    {
      actorType: 'USER',
      actorUserId: req.user.id,
      action: 'UPDATE',
      module: 'HR',
      entityType: 'hr_employee',
      entityId: id,
      beforeData: previous,
      afterData: updated,
      changedFields: ['workEmail', 'departmentId'],
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      requestId: req.id,
    },
    { db: tx },
  )
})
```

**Accepted fields.** `actorType`, `actorUserId`, `action`, `module`, `entityType`, `entityId`,
`beforeData`, `afterData`, `changedFields`, `reason`, `ipAddress`, `userAgent`, `requestId`,
`aiExecutionId`. Each maps to a column of `AuditLog`; `actorType`, `action` and `module` are
validated against the generated Prisma enums, `entityId`, `requestId` and `aiExecutionId` must be
UUIDs, and the length bounds are the column lengths. Any other key is rejected, including `id`,
`occurredAt`, `createdAt` and `updatedAt`, so an audit row cannot be backdated or re-keyed.

**When to pass a transaction client.** Pass `{ db: tx }` for every sensitive business mutation, so
the change and its audit row commit or roll back together. Without `db` the service performs one
standalone insert on the shared client; that insert is not atomic with anything else, and a later
caller failure leaves the audit row committed. The service never opens a transaction of its own,
and it never falls back to the shared client when a transaction client is supplied.

**Redaction.** `beforeData` and `afterData` always pass through `redactForAudit`. There is no
option, flag or alternate entry point that skips it, and unknown keys such as `redact` or
`skipRedaction` are rejected as invalid fields. Passwords, password hashes, reset and session
tokens, refresh tokens, MFA secrets, encryption keys, API keys and personal identifiers are
replaced with `***` at any nesting depth, inside objects and arrays, bounded to twelve levels.
Caller objects are never mutated: the service redacts a deep copy. `changedFields` carries field
names only, never values.

**Actors.** `USER` requires `actorUserId` and is the only type allowed to carry one. `SYSTEM`,
`INTEGRATION` and `AI_ASSISTANT` must pass `null`, so a machine event never acquires a user
principal and no fake user id is ever created. An `AI_ASSISTANT` event may not use the `APPROVE`
action: an AI approval is recorded as `AI_ACTION_BLOCKED`, and an AI actor never holds a permission
that can approve. `actorUserId` must come from trusted server context — an authenticated session,
never a request body field.

**Failures.** A rejected insert is rethrown as `AuditWriteError` (`500`, `AUDIT_WRITE_FAILED`) with
the driver error kept in `cause`. The error is marked non-operational, so a client receives
`500 Internal server error` and the development log records the fixed message `Audit write failed`;
neither carries SQL, a connection string or a payload. Failures are never swallowed:
inside a transaction the throw rolls the business change back (fail-closed). A failed write is not
itself audited, so there is no recursion. An unconfigured database surfaces as its own
configuration error, not as an audit failure.

**`core_audit_log` versus `auth_login_history`.** `core_audit_log` records what changed, who caused
it and what the record looked like before and after, and it is the business and security trail.
`auth_login_history` records authentication attempts only — success or failure, the email tried, the
failure reason and the source address — including attempts against addresses that match no user,
which the audit log cannot represent because its actor is nullable but its entity is not. The two
are not duplicates: a successful login writes a login-history row, and later a `LOGIN` audit event
as well.

**Planned callers.** A2 and later will route these through the service: `LOGIN`, `LOGOUT`,
administrator password reset, password change, role assignment and revocation, access-restriction
changes and `VIEW_SENSITIVE` reads. None of them exist yet, and no business mutation is audited
today merely because the service exists.

## What still requires PostgreSQL

Nothing below has been executed against a real server, and none of it is claimed:

- Applying the initial migration and any migration status check.
- A real `SELECT 1` returning from a live database, and therefore a genuine
  `200` readiness response. The 200 path is proven only through an injected checker.
- Pool behaviour, connection reuse and `connectionTimeoutMillis` under a real outage.
- Prisma query execution against the generated client and the actual schema.
- TLS, authentication and network configuration of the production database.
- Every reference data query. The services are tested against an in-memory fake of the
  Prisma query surface, so constraints, indexes, foreign-key actions and transaction
  rollback remain unverified against PostgreSQL.
- Every authentication query: session lookup by `token_hash`, `updateMany` revocation, the
  `INET` columns, and the `Restrict` foreign keys on `auth_session` and `auth_login_history`. The
  authentication tests use the same fake, with an in-memory transaction that rolls back on throw.
- Whether a real `UNIQUE` violation on `auth_session.token_hash` is reachable; a 256-bit random
  identifier makes a collision implausible, but the constraint has never been exercised.
- The login email lookup. `findFirst` is the selector Prisma accepts, but the partial index
  `uq_auth_user_email_live`, its collation and the reuse of an address after a soft delete have
  never been exercised against PostgreSQL.
