# Deployment Readiness — Systems Workforce

Nothing was deployed, provisioned or migrated in this pass. This document is the specification a
deployment must satisfy, written against the code as it stands, and it says plainly where the code
is silent and the operator must decide.

## 1. What would be deployed

Two artefacts, deployed separately:

| Artefact | Source | Runtime | Notes |
| --- | --- | --- | --- |
| API | `server/` | Node.js ≥ 20, one process per instance | ES modules, no build step, starts with `node src/index.js` |
| Client | `client/` | Static files from `client/dist` | React + Vite; built by `npm run build`; served by a reverse proxy or CDN |

There is no container definition, because Docker is out of scope for this project. The API is
assumed to run under a process supervisor (systemd, a platform runner, or an orchestrator that
starts a plain command) with the environment injected.

## 2. Required infrastructure

1. **Node.js 20 or newer** on every API host (`package.json` states `>=20`).
2. **PostgreSQL 16**, reachable over a private network or TLS. `btree_gist` must be installable
   (`CREATE EXTENSION` runs in the `init` migration, so the migrating role needs that right).
3. **A TLS-terminating reverse proxy** in front of both artefacts, on one origin — the API under
   `/api/v1`, the built client under `/`. One origin is not cosmetic: it is what keeps the session
   cookie `SameSite=Lax` and removes the need for a CSRF token.
4. **A private, persistent volume** for uploaded documents (`UPLOAD_DIR`), not served by any web
   server, included in backups.
5. **Secret injection** at runtime (platform secret store, or a file mounted with restrictive
   permissions). Not a `.env` in the image, not an environment variable committed anywhere.
6. **A log destination that outlives the process** (see §8).
7. **A metrics/monitoring target** that can call `GET /api/v1/health/ready` and alert on it.

## 3. Environment variables

| Variable | Production | Default | Meaning |
| --- | --- | --- | --- |
| `NODE_ENV` | **`production`** | `development` | Enables `Secure` cookies and the startup checks |
| `PORT` | as provisioned | `5000` | HTTP listen port |
| `CLIENT_URL` | **required, `https://` origin** | `http://localhost:5173` | CORS origin, exactly one; must be the public origin |
| `DATABASE_URL` | **required** | — | `postgresql://user:pass@host:5432/db?schema=public&sslmode=require` |
| `TRUST_PROXY` | `1` behind one proxy | empty (trust none) | Hops to trust for `req.ip` and protocol |
| `RATE_LIMIT_LOGIN_MAX` | `10` (default) | `10` | Failed logins per address per window |
| `RATE_LIMIT_LOGIN_WINDOW_MS` | `900000` (default) | 15 min | Window length |
| `UPLOAD_DIR` | **required** (mounted volume) | `server/var/uploads` | Private document storage |
| `UPLOAD_MAX_BYTES` | `10485760` (default) | 10 MiB | Per-file cap |
| `ATTENDANCE_CORRECTION_WINDOW_DAYS` | `30` (default, BD-21) | 30 | Self-service correction window |
| `LEAVE_RETROSPECTIVE_WINDOW_DAYS` | `7` (default, LD-16) | 7 | How far back a request may start |
| `LEAVE_FALLBACK_WEEKLY_OFF_DAYS` | establishment decision | empty | See LD-29; empty means "refuse to guess" |

`NODE_ENV=production` is now validated: a missing `DATABASE_URL` or a non-HTTPS `CLIENT_URL` (other
than loopback) aborts startup with a message naming the variable. That is a safety net, not a
substitute for review: it cannot tell you that `CLIENT_URL` is the *right* origin.

The client build takes one variable, `VITE_API_BASE_URL`, baked in at build time. Leave it unset so
the client calls `/api/v1` on its own origin. **No secret may ever be given a `VITE_` prefix** —
those values are compiled into a file every visitor downloads.

## 4. Database provisioning and migration procedure

1. Create the database and two roles: an owner used only for migrations, and a runtime role with
   `SELECT/INSERT/UPDATE/DELETE` on the schema and no DDL.
2. Verify `btree_gist` can be created by the owner.
3. Take a baseline snapshot (`pg_dump --format=custom`) before the first migration of every release,
   even the very first one — the habit is the point.
4. Apply migrations with **`npx prisma migrate deploy`**. Never `prisma migrate dev` (finding L-4:
   `npm run db:migrate` maps to `migrate dev`, which may reset a database and prompts interactively;
   it is a developer command only).
5. Run the provisioning scripts, in this order, once per environment:
   - `npm run provision:rbac` — the 44 permissions, 5 roles and 123 mappings;
   - `npm run provision:admin` — the first administrator, with a temporary password that must be
     changed at first sign-in;
   - `npm run provision:employee` — links an existing employee to an account (ESS).
6. Verify: `GET /health/ready` returns `ready`; a sign-in with the provisioned administrator
   succeeds and must be refused by `requirePasswordChangeSatisfied` everywhere except `/auth/me`
   and the session routes.
7. Record what was applied: `prisma migrate status` output goes into the release note.

There is no seed script for business data, deliberately. A demo dataset would be a second, untested
path into the same tables.

## 5. Secret management

- One secret matters: `DATABASE_URL`, which contains the database password. Everything else is
  configuration.
- Session tokens are random values stored as SHA-256; there is no signing key to rotate, so
  rotating a secret never invalidates live sessions.
- Passwords are Argon2id hashes; there is no application-level encryption key in the code.
- Inject secrets as environment variables from the platform's secret store. Do not bake a `.env`
  into a build artefact, and do not log the environment at startup — the current code logs a single
  line naming the port, the prefix and the environment, and never the configuration object.
- Rotate `DATABASE_URL` on a schedule the platform supports, and re-deploy; the process reads the
  value once at startup.

## 6. HTTPS, domain and headers

- Terminate TLS at the proxy; redirect `http` to `https` before anything reaches Node.
- Set `TRUST_PROXY=1` (or the real hop count) so `req.ip` and the throttle see the client, not the
  proxy. Setting it too high trusts a header an attacker can forge; setting it too low (the default)
  makes every audit IP the proxy's.
- The proxy must **not** rewrite or split `Set-Cookie`. The API sets `HttpOnly; SameSite=Lax;
  Secure; Path=/` and any rewrite risks dropping an attribute.
- The client ships no security headers of its own (finding M-4). The proxy should add, at minimum:
  `Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
  `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`.
- Serve `client/dist` with long cache lifetimes for hashed assets and `no-cache` for `index.html`.
- Do not enable directory listing anywhere near `UPLOAD_DIR`, and never mount it under the web root.

## 7. Hosting topology

```
browser ──TLS──> reverse proxy ──┬─> static client (client/dist)
                                 └─> /api/v1 ──> API (node) ──> PostgreSQL
                                                     └────────> UPLOAD_DIR (private volume)
```

- One origin (`https://workforce.example.com`) for both. A second origin for the API would break the
  cookie policy and require a redesign of the CSRF stance.
- Start the API with `node src/index.js` under a supervisor; `SIGTERM` triggers the graceful
  shutdown already implemented (bounded drain to 10 s, then the database client is closed).
- Do not run the API as root; the upload directory must be writable by that user only.

## 8. Logging and monitoring

What the code gives you:

- One JSON-shaped error entry per `5xx`, with `requestId`, `errorName`, `message`, `stack`,
  `method`, `path`, `statusCode` and a timestamp.
- An `X-Request-Id` on every response, reused from the caller when well formed, so a report can be
  traced without a log line from the browser.
- Audit rows in `core_audit_log` for every security-relevant action, written in the same
  transaction as the change.
- `GET /api/v1/health` (liveness) and `GET /api/v1/health/ready` (readiness, `503` when the
  database is unreachable).

What the code does not give you, and the operator must add:

- **An access log.** Requests that succeed leave no line. If request volume or `4xx` rates must be
  observed, the reverse proxy's access log is the place, and it should carry `X-Request-Id`.
- **Shipping and retention.** `stdout`/`stderr` must reach a store with a retention period.
- **Alerts.** Suggested minimum: readiness failing for 2 minutes; `5xx` rate above 1 % for 5
  minutes; a spike in `401`/`429` on `/auth/login` (possible credential attack); disk usage on the
  upload volume; replication/backup lag.
- **Never log**: request bodies, cookies, authorization headers, document contents, or query strings
  carrying identifiers. The error handler already refuses to.

## 9. Backups and restoration

- **Database.** Nightly `pg_dump --format=custom` plus continuous WAL archiving if point-in-time
  recovery is required; retain per policy. Backups must be encrypted and stored off the database
  host.
- **Uploaded documents.** The volume must be snapshotted on the same schedule as the database. A
  database restored to a point after the last file snapshot has metadata rows whose bytes are gone;
  the two are only coherent if taken together, and the orphan/consistency check does not exist yet.
- **Restoration must be rehearsed** into a scratch environment before go-live, and again after any
  schema change. An untested backup is a hypothesis.
- Record the restore procedure's timings: the recovery point objective and recovery time objective
  are business decisions this repository cannot make.

## 10. CI/CD

None exists. The minimum pipeline, given what is already scripted:

| Stage | Command | Gate |
| --- | --- | --- |
| Syntax | `cd server && npm run check` | must pass |
| Server tests | `cd server && npm test` | 1263 passing with a database (2 skips that require no database), 1181 + 84 skipped without; must stay at zero failures |
| Schema | `cd server && npx prisma validate` | must pass |
| Client tests | `cd client && npm test` | 106 passing today |
| Lint | `cd client && npm run lint` | no findings |
| Build | `cd client && npm run build` | produces `dist/` |
| Dependency scan | `npm audit --omit=dev` or `osv-scanner` | no unresolved High/Critical. Run on 2026-12-21: client 0, server 4 High — all transitive in the Prisma toolchain (§10.1) |
| Integration (Phase 2) | gated on `TEST_DATABASE_URL` | skip is not a pass |

`.github/workflows/ci.yml` implements the first six rows. **It has never run on a runner** (nothing was
pushed; there is no remote in the sandbox). Every command in it has been executed locally, in order,
after a clean `npm ci`, so the workflow is at least not describing a procedure that fails.

### 10.1 Dependency scan result, and what it means

| Package | Severity | Advisory | Reachable here? |
| --- | --- | --- | --- |
| `prisma`, `@prisma/config` | High | transitive | The CLI, at migrate/generate time. Not in the request path |
| `effect` | High | ReDoS in `Schema.TemplateLiteral` | Only when Prisma parses a schema template; no user input reaches it |
| `mysql2` | High | SQL injection under `NO_BACKSLASH_ESCAPES` | Not used: this project is PostgreSQL-only and never loads the MySQL driver |

The fix in every case is `prisma@8`, a major upgrade. `npm audit fix --force` would take it silently
along with whatever else breaks; that is a decision (readiness doc §20.3), not a maintenance chore.
None of the four is reachable from an HTTP request today, and that is the reason it is safe to wait
for the decision rather than to rush the upgrade.

Deployment itself should be a one-way artefact promotion: build once, deploy the same artefact to
staging, then to production.

## 11. Staging

- A separate database, a separate upload volume, a separate origin.
- **No production personal data.** Employees, documents and audit rows are real people's data;
  staging gets synthetic fixtures.
- The provisioning scripts run against staging too, so the RBAC catalogue is exercised outside a
  developer machine.
- Smoke test after every deploy: readiness `ready`; sign in as the staging administrator; forced
  password change; open the ESS dashboard; submit and withdraw a leave request; upload a document
  and confirm the metadata row; check that an employee cannot reach another employee's record
  (`403`).
- Browser end-to-end tests (Playwright) belong here; they do not exist yet and are the one test
  layer still missing.

### 11.1 Staging preparation checklist (Phase 8)

Nothing below is done, because no staging host exists. Each line names what it needs and how it will
be proven, so provisioning is a checklist rather than an investigation.

| # | Step | Needs | Evidence it is done |
| --- | --- | --- | --- |
| 1 | Host and TLS certificate for a staging hostname | DNS control, certificate | `curl -I https://staging.…` shows the certificate and HSTS |
| 2 | PostgreSQL 17 database `systems_workforce_staging`; runtime role separate from the owner | A database host | `migrate status` clean; the runtime role cannot `DROP` or `TRUNCATE` — note that the M-9 audit guard is a trigger, so the runtime role must not own `core_audit_log` if the guard is to bind it |
| 3 | Secrets in a store, not in a file: `DATABASE_URL`, `SESSION_SECRET`, `CLIENT_URL`, `UPLOAD_DIR` | Secret store access | `grep` of the deployed environment shows placeholders only |
| 4 | Upload volume mounted, mode `0700`, outside the web root, snapshotted | Storage | a document upload succeeds; the file is not reachable over HTTP |
| 5 | Reverse proxy: TLS termination, `TRUST_PROXY` set to the real hop count, security headers for the client | Proxy config | `X-Forwarded-For` reaches the audit row as the client address, not the proxy's |
| 6 | **Origin/CORS check:** open the staging UI from the staging hostname and sign in | The staging origin must equal `CLIENT_URL` | sign-in succeeds; a request from any other hostname answers `403` |
| 7 | Migrations applied with `migrate deploy` only — never `migrate dev`, never against a shared database | A staging database. All 15 migrations are approved and applied on the disposable test database; nothing is pending | `migrate status` output pasted into the release record |
| 8 | Synthetic fixtures only: no production employee, document or audit data | A fixture script | row counts and a sample match the synthetic set |
| 9 | Smoke test: readiness, sign-in, forced password change, ESS dashboard, leave submit/withdraw, document upload **and download**, cross-employee `404` | A staging administrator | one recorded run per deployment |
| 10 | Alerting on readiness failure, `5xx` rate and `503` rate | Monitoring | a deliberately stopped database raises the alert |
| 11 | Snapshot before the first deployment, and a rehearsed restore with recorded timings | Backup target | restore into a scratch database and compare row counts |
| 12 | Rollback rehearsal: deploy the previous artefact against the new schema | Two artefacts | the previous version still serves traffic |

Two of these are new since Phase 4 and are easy to forget: the smoke test must **download** a
document (not only upload one), and the cross-employee check must expect `404`, not `403` — a `403`
there would mean the endpoint is confirming that somebody else's document exists.

## 12. Release and rollback

- **Migrations are forward-only.** `prisma migrate deploy` applies what is pending; there is no
  down-migration in the repository and no rollback script.
- Use expand/contract for any schema change that a running version cannot tolerate: add the new
  column/table, deploy code that writes both, backfill, then remove the old one in a later release.
- Rollback of *code* is a redeploy of the previous artefact. Rollback of *data* is a restore, which
  loses everything written since the snapshot — so a release that changes data shape must be
  reversible by code, not by restore.
- Before each release: snapshot, then migrate, then deploy, then smoke test. If the smoke test
  fails, redeploy the previous artefact and leave the schema in place (expand/contract is what makes
  that safe).

## 13. Pre-flight checklist

- [ ] PostgreSQL 16 provisioned, owner and runtime roles separated, `btree_gist` available
- [ ] All migrations applied with `migrate deploy`, `migrate status` recorded (16 files in the
      repository; the audit `TRUNCATE` guard is still awaiting approval)
- [ ] PostgreSQL integration scenarios from `DATABASE_READINESS.md` §7 executed and passing
- [ ] `NODE_ENV=production`, `DATABASE_URL`, `CLIENT_URL` (https) and `UPLOAD_DIR` set from a secret store
- [ ] `TRUST_PROXY` matches the real topology
- [ ] TLS terminates at the proxy; `Set-Cookie` passes through unmodified
- [ ] Security headers served for the client (CSP, HSTS, nosniff, referrer policy)
- [ ] `RATE_LIMIT_LOGIN_*` reviewed against expected sign-in volume
- [ ] Upload volume private, writable, snapshotted, and outside the web root
- [ ] Readiness probe wired to alerting; log shipping and retention configured
- [ ] Backup and restore rehearsed, timings recorded
- [ ] CI pipeline green, including a dependency scan — the workflow exists and its steps pass locally,
      but it has never run on a runner
- [ ] `CLIENT_URL` equals the origin the browser actually uses; otherwise the origin guard refuses
      every sign-in with `403`
- [ ] Document download smoke-tested end to end, and the audit row for it present
- [ ] Staging smoke test passed on the artefact being promoted
- [ ] Rollback plan written down and understood by whoever is on call

Every unchecked box is a reason not to serve this to employees, not a formality.
