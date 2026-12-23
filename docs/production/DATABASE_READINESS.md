# Database Readiness — Systems Workforce

Status: **all 15 migrations are applied and audited; the catalog suite passes and 40 behavioural tests
pass against a disposable PostgreSQL 17.12 database.** The guarantee register (§3) stands at
**18 verified, 0 partial, 0 outstanding** and the scenario mapping (§7.3) at **14 executed**. Two
defects found by running the suite are now closed: M-9 (audit `TRUNCATE`) was approved, applied on
2026-12-21 and verified by executing `TRUNCATE`; M-10 (RBAC provisioning exceeded
`auth_role.description`) was fixed by shortening the `HR_ADMIN` description, and `provisionRbac` now
seeds all five roles against the real schema.

## 1. Environment and infrastructure

### 1.1 Discovery, before anything was installed

| Probe | Result |
| --- | --- |
| `psql`, `pg_dump`, `pg_ctl`, `initdb`, `postgres`, `pg_isready`, `createdb` | all absent from `PATH` |
| `/usr/lib/postgresql`, `/var/run/postgresql` | absent |
| TCP 5432, 5433, 5434, 26257, 3306 on `127.0.0.1` | all closed |
| `TEST_DATABASE_URL`, `DATABASE_URL`, `PG*`, `SHADOW_DATABASE_URL` | all unset |
| `server/.env` | absent (only `.env.example`) |
| `pg` and `@prisma/adapter-pg` | **present** — the client library was installed; only the server was missing |
| `sudo -n` | passwordless |
| Host | Debian GNU/Linux 13.8 (trixie), x86_64, 4 vCPU, 15.6 GiB RAM, 59 GiB free |

### 1.2 What was installed

Debian 13 ships **PostgreSQL 17** only; `postgresql-16` is not in the distribution repository. Rather
than install a different major version, the **official PostgreSQL package repository** (PGDG) was
added for `trixie-pgdg`, signed by fingerprint `B97B 0AFC AA1A 47F0 44F2 44A0 7FCC 7D46 ACCC 4CF8`
(`/etc/apt/sources.list.d/pgdg.list`, key at `/usr/share/keyrings/postgresql-pgdg.gpg`).

| Package | Version |
| --- | --- |
| `postgresql-16` | 16.16-1.pgdg13+1 |
| `postgresql-client-16` | 16.16-1.pgdg13+1 |
| `postgresql-common` | 297.pgdg13+1 |
| `libpq5` | 19.0-2.pgdg13+1 |

The installation created cluster `16/main` with `initdb --auth-local peer --auth-host scram-sha-256`,
owned by the dedicated unprivileged system account `postgres`. No existing cluster was present, so
nothing was overwritten; the operating system was not upgraded and no other major version was
installed.

### 1.3 How it is configured

| Setting | Value | Why |
| --- | --- | --- |
| `listen_addresses` | `localhost` | Loopback only, as the provisioning brief requires |
| Listening socket | `127.0.0.1:5432` (verified in `/proc/net/tcp`) | No wildcard bind |
| External interface | `10.8.113.69:5432` **refused** | Proven by a TCP connect attempt, not assumed |
| Local socket | `/var/run/postgresql` | Peer authentication for the `postgres` account |
| `pg_hba.conf` | `peer` for local, `scram-sha-256` for host | No `trust` entry anywhere |
| Service control | `pg_ctlcluster 16 main start\|stop\|status` | The container has no systemd; `policy-rc.d` blocks auto-start, so it must be started explicitly |

Start and stop:

```bash
sudo pg_ctlcluster 16 main start     # or `restart` / `status`
pg_lsclusters                        # 16 main 5432 online postgres /var/lib/postgresql/16/main
pg_isready -h 127.0.0.1 -p 5432      # 127.0.0.1:5432 - accepting connections
```

### 1.4 The test database

| Object | Name | Properties |
| --- | --- | --- |
| OS account running the server | `postgres` | Dedicated, unprivileged, owns the data directory |
| Database role for the tests | `sw_test` | `LOGIN`, **not** superuser, **not** `CREATEDB`, **not** `CREATEROLE` |
| Test database | `systems_workforce_test` | Owned by `sw_test`, UTF8, name ends in `_test` |
| Access model | `REVOKE ALL … FROM PUBLIC` on the test database, then `GRANT CONNECT, TEMPORARY` to `sw_test` | Nothing else can connect |
| Isolation | `REVOKE ALL … FROM PUBLIC` on `postgres` and `template1` | The test role cannot reach them either |

The password was generated locally with `openssl rand -hex 24` and written only to
`~/.config/systems-workforce/test-database.env` (mode `0600`, outside the repository). It is not in
any tracked file, in this document, or in the shell history; no command in this project prints it.

The variable is **session-scoped**, not exported into a fresh shell. Load it explicitly:

```bash
set -a; . ~/.config/systems-workforce/test-database.env; set +a
cd server && node --test test/integration/*.test.js
```

### 1.5 Verification performed

| Check | Result |
| --- | --- |
| Server major version | **17** (`server_version_num` 170012, PostgreSQL 17.12) — the sandbox was rebuilt before M-9 and the cluster re-provisioned from Debian trixie packages; the earlier session had 16.16 |
| Accepting local connections | `pg_isready` and a real client connection |
| Test database exists, name ends `_test` | `systems_workforce_test` |
| Role can create and drop objects | created a table, inserted, created and dropped a schema, dropped the table; no objects left behind |
| Role cannot create databases | refused, SQLSTATE `42501` |
| Role cannot connect to `postgres` | refused, SQLSTATE `42501` |
| A wrong password is rejected | `FATAL: password authentication failed` — authentication is enforced, not `trust` |
| `pg_hba.conf` | `peer` for local, `scram-sha-256` for `127.0.0.1/32` and `::1/128`; no wildcard and no `trust` row |
| Harness accepts the configured URL | `integrationTarget()` → accepted; database and host reported, credential never printed |
| Harness refuses unsafe targets | 6 gate tests pass (production, malformed URL, unsafe name, remote host, no-TEST_DATABASE_URL, secret never echoed) |
| Catalog suite reaches the server | 8 assertions now **fail** with `relation "_prisma_migrations" does not exist` — proving a real connection and an empty database |

That last row is the important one. Before provisioning, the suite reported `skipped`; now it
reports a failure that names a missing relation, which is what an un-migrated database should
produce. It is a negative control, not a regression.

### 1.6 Migration execution

Approved and executed on 2026-12-21 against this database only. Prisma's CLI reads `DATABASE_URL`, so
the verified `TEST_DATABASE_URL` value was assigned to it for that one command — the same string, no
other connection, and no `.env` file written.

```bash
set -a; . ~/.config/systems-workforce/test-database.env; set +a
cd server && DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy
```

Result: **exit code 0**, all 14 migrations applied in order, `All migrations have been
successfully applied.` No migration failed and none is marked rolled back.

`20261225090000_audit_log_truncate_guard` was left out of that run on purpose (the directory was moved
aside for the deploy, then restored), so the database sat in the state the preflight needed: 14 applied,
one pending. It was then applied as the single approved step — see §6.

To re-create the schema from scratch (destroys the contents, never touches another database):
`npx prisma migrate reset --force --skip-seed` is **not** recommended here — drop and recreate the
database instead, so the destructive path is explicit rather than a Prisma flag.

## 2. Migration review (Phase 2, Step 2)

Reviewed by reading all 15 files and by an executable audit
(`server/test/migrationSqlAudit.test.js`), which will fail if a future migration breaks any invariant
below.

| Property | Result |
| --- | --- |
| Migration count and ordering | 15 files, timestamps unique and strictly increasing, no gaps |
| Tables | 61, **every one has a primary key** |
| Enum types | 57, each created no later than the migration that uses it |
| Foreign keys | 141, **every one resolves** — local column exists, target table exists, target column exists |
| Indexes | 273 total: 62 primary key, 53 unique (10 partial), 158 non-unique (11 partial). The migrations contain 202 `CREATE [UNIQUE] INDEX` statements; the SQL audit's parser recognises 173 of them (see `PRODUCTION_READINESS_FINAL_REVIEW.md` T-01) |
| Exclusion constraints | 9, all using `gist` |
| Required extension | `btree_gist`, created in `init` *before* the first exclusion constraint (line order verified) |
| Triggers / functions | 8 triggers, 5 functions, every trigger names an existing table and function |
| Views | 1 (`v_leave_balance_available`) |
| Named CHECK constraints | 58 distinct (two redefined by later migrations: `chk_att_record_punch_count`, `chk_leave_balance_counters`) |
| Statements that cannot run in a transaction | none (`CREATE INDEX CONCURRENTLY` is absent — the one place it is mentioned is a comment explaining why) |
| Destructive statements | none (`DROP TABLE`, `DROP COLUMN`, `DELETE FROM`, `TRUNCATE` as a statement) |
| Prisma consistency | `npx prisma validate` passes; 61 models ↔ 61 tables, 57 enums ↔ 57 `CREATE TYPE` |

Two findings from the review, both documentation defects in this repository, corrected here:

- **M-8 — this document previously overstated a guarantee.** It claimed a partial unique index
  enforced "one open employment per employee". There is no `employment` table and no such index.
  What exists is stronger in one place and weaker in another: overlapping employment *history* and
  *contract* periods are impossible (exclusion constraints), and a live account/employee link is
  unique, but nothing stops two `hr_employee` rows for one person.
- **L-8 — this document previously overstated a second guarantee.** It claimed a CHECK makes leave
  ledger totals equal their entries. `chk_leave_balance_counters` (as redefined by
  `20261222213000`) enforces *non-negative counters and a non-negative derived balance*; equality
  with the ledger is a **service-level** recompute claim (D-12), not a database guarantee.

Performance observation (not a defect): **20 foreign-key columns have no index with that column
first** (measured 2026-12-21; the earlier figure of 18 was stale). PostgreSQL does not index FK columns automatically, so cascade and referential checks on
those columns scan. The tables are small today; if any of them grows, the interesting ones are
`leave_accrual.balance_id`, `leave_application_status_history.actor_user_id` and
`att_clock_event.attendance_record_id`.

## 3. Guarantees the database actually makes

One row per guarantee, each with the object that implements it, the evidence that it holds, and what
is still missing. "verified" means a real server refused an invalid write; "partial" names the part
with no evidence; "outstanding" means nothing has been executed against it.

| # | Guarantee | Implementation | Evidence | Status | Remaining work |
| --- | --- | --- | --- | --- | --- |
| 1 | No overlapping live leave for one employee | `ex_leave_application_no_overlap` on `leave_application`, inclusive `daterange`, `btree_gist` | `behaviour` 8: two overlapping `APPROVED` ranges refused (`23P01`), a boundary-touching range refused, a disjoint range accepted | verified | — |
| 2 | A live account email is unique; a soft delete frees it | `uq_auth_user_email_live` (`WHERE deleted_at IS NULL`) | `behaviour` 15: duplicate refused (`23505`); the address reusable after `deleted_at` | verified | — |
| 3 | A live username is unique; a live employee link and work email are unique | `uq_auth_user_username_live`, `uq_hr_employee_user_id_live`, `uq_hr_employee_work_email_live` | `behaviour` 15 verifies the username; `constraintGaps` G3 verifies a second live employee for one account (`23505`) and a duplicate live work email (`23505`) | verified | — |
| 4 | Employment history and contract periods never overlap | `ex_hr_employment_history_no_overlap`, `ex_hr_contract_no_overlap` | `behaviour` 2 and 21: both refuse an overlap and accept an adjacent period | verified | — |
| 5 | One in-force role grant per user, role and exact scope | five `ex_auth_user_role_assignment_*` constraints, one per scope type | `constraintGaps` G5: every scope type accepted once and refused as a duplicate (`23505`/`23P01`), the same role at a second location accepted, a `BRANCH` grant without its branch refused (`23514`), and a window that ends before it starts refused (`23514`) | verified | — |
| 6 | One schedule assignment per employee at a time | `ex_att_schedule_assignment_no_overlap` | `authorizationRbac` 6: a second open assignment refused (`23P01`); closing the first makes room | verified | — |
| 7 | Leave counters and the derived balance are never negative | `chk_leave_balance_counters` (redefined in `20261222213000`) | `behaviour` 5: `used_days = -1` refused (`23514`) | verified | — |
| 8 | The leave ledger is append-only | `trg_leave_accrual_immutable`, `trg_leave_accrual_no_truncate` | `behaviour` 5 and 20: update, delete and `TRUNCATE` all refused | verified | — |
| 9 | The audit log cannot be edited, deleted or truncated | `trg_core_audit_log_immutable` (row, `BEFORE UPDATE OR DELETE`), `trg_core_audit_log_no_truncate` (statement, `BEFORE TRUNCATE`, **applied 2026-12-21**) | `behaviour` 12: update and delete refused; `behaviour` 12b: `TRUNCATE` refused (`42501`) and the row survives; `auditTruncate` 1–6: insert allowed, update/delete refused, `TRUNCATE` refused, transaction rollback still removes an audit row, `4b` asserts the trigger is enabled, non-deferrable and statement-level, `4c` asserts a `TRUNCATE` inside an explicit transaction aborts it with the rows intact | verified | — (limit preserved: an owner or superuser can disable the trigger — see §6) |
| 10 | Employment history is append-only | `trg_hr_employment_history_append_only` | `behaviour` 2: a rewrite refused, and the one permitted close is bounded | verified | — |
| 11 | Clock events cannot be changed or truncated | `trg_att_clock_event_immutable`, `trg_att_clock_event_no_truncate` | `behaviour` 16: update, delete and `TRUNCATE` refused | verified | — |
| 12 | Leave status history cannot be rewritten | `trg_leave_status_history_immutable` | `behaviour` 17: update and delete refused | verified | — |
| 13 | `ON_LEAVE` requires a leave link, and only `ON_LEAVE` may carry one | `chk_att_record_leave_link` | `behaviour` 13 verifies the first half; `constraintGaps` G13 verifies the second (`PRESENT` with a link refused, `23514`) and that `ON_LEAVE` with a link is accepted | verified | — |
| 14 | Leave-sourced attendance is `SYSTEM`, never a punch | `chk_att_record_leave_source` | `behaviour` 18: `WEB` refused (`23514`), `SYSTEM` accepted | verified | — |
| 15 | One open approval per subject | `uq_core_approval_request_open` | `behaviour` 6: two concurrent inserts, exactly one survived | verified | — |
| 16 | One open profile-change per field; one open cancellation per application | `ess_profile_change_request_one_pending_per_field_idx`, `ess_leave_cancellation_request_one_pending_per_application_idx` | `constraintGaps` G16: a second `PENDING` row for the same field or application refused (`23505`), a decided row allowed alongside the open one, and a new request accepted once the open one is decided; `essProfileChange` 9f reaches the same index through the service | verified | — |
| 17 | Enum columns reject values the application does not know | 57 PostgreSQL enum types | `behaviour` 14: an unknown status raises `22P02` | verified | — |
| 18 | A session token cannot be duplicated | `auth_session_token_hash_key` | `behaviour` 19: duplicate hash refused (`23505`) | verified | — |

**Totals: 18 guarantees — 18 verified, 0 partial, 0 outstanding.**

The previous version of this line said "13 verified, 4 partial, 1 outstanding", which the table had
already overtaken: rows 3, 5, 13 and 16 were verified by `constraintGaps` and the ledger rows above
were updated without the total being re-summed. M-9 was the last genuine partial, and applying
`20261225090000_audit_log_truncate_guard` closed it. The count is now derived from the rows, which is
the only way it stays true — a register whose total is maintained by hand drifts from the register.

### Reconciliation of the earlier tally

The Phase 2 report said "11 verified, 4 partial, 2 outstanding", which **sums to 17**, and the
register itself said 18. Re-deriving each row from the tests found two errors in that report, and no
missing or invented guarantee:

- **Row 14** (leave-sourced attendance must be `SYSTEM`) was **verified** by `behaviour` 18 but was
  omitted from the sum. The correct Phase 2 total was 12 + 4 + 2 = 18.
- **Row 6** (schedule-assignment overlap) was correctly outstanding; it is now verified by
  `authorizationRbac` 6, which is where this phase's 13th "verified" comes from.

The enumeration was right and the arithmetic was wrong. Every claim now carries the test that
produced it, so the number is derivable rather than asserted.

Not a database guarantee, despite the appearance of one: ledger totals matching their entries
(service recompute, D-12), session TTL (service-enforced), and "one employee per person" (no
constraint exists).

`v_leave_balance_available` is created by the SQL but read by nothing in the codebase — a reporting
object waiting for a report.

## 4. Concurrency and locking

`SELECT … FOR UPDATE` appears in every path that mutates a shared row: leave submission and
cancellation, balance accrual, and the ESS profile-change and cancellation reviews. The pattern is
load `FOR UPDATE` inside `db.$transaction`, re-read, then write.

The fake database records that a lock was requested and against which row, but
`server/test/support/fakeDb.js` states plainly that it "does not model blocking". So none of the
following is tested:

- that the lock is taken **before** state is read (a lost update would show only under a real race);
- that lock ordering across application → balance → ledger cannot deadlock when two decisions touch
  the same employee in opposite order;
- that a constraint violation rolls back the audit row and the notification with the write;
- that the accrual recompute is correct under the row lock at the isolation level Prisma uses.

**Deadlock assessment (static).** Write paths lock the parent row before the child rows, and the
accrual path locks the employee row first (`lockEmployeeRow`), which should order two accruals for
one employee. Two different requests for one employee can still interleave on the balance row. This
is the first thing to run when a server exists — scenario 13 in §7.

## 5. Retention, soft deletion, backups

- **Soft deletion** (`deleted_at`) is used where records must stay referenceable. The partial unique
  indexes in §3 items 2–3 are what keep it working; they are also the most valuable to prove first.
- **Retention** is unimplemented (finding M-6): `core_audit_log` is immutable by trigger, so growth
  can only be managed by moving rows out, and no archival procedure exists.
- **Backups**: none exist, because no database exists. `DEPLOYMENT_READINESS.md` §9 states the
  requirement.

## 6. Precise gap statement

| Question | Answer |
| --- | --- |
| Does the schema parse, validate and reference itself correctly? | **Yes** — 10 static assertions, and now confirmed against a live database |
| Has any migration ever executed? | **Yes** — all 15, exit code 0, on 2026-12-21 (14 initially, then the audit guard once it was approved) |
| Has any constraint ever refused a write? | **Yes** — 49 integration tests, including 6 refusal classes (`23505`, `23514`, `23503`, `23P01`, `22P02`, `55P03`) |
| Is anything known to be wrong with the SQL? | **No open gap.** M-9 (`core_audit_log` accepted `TRUNCATE`) was applied and verified on 2026-12-21; M-10 (role description over the column width) was fixed and `provisionRbac` now seeds the real schema |
| Can the application be operated against PostgreSQL today? | **No** — no leave request, no approval, no ESS flow has been run end to end on this database |
| Would a real leave approval corrupt anything? | **Unknown** — the ledger and overlap rules hold, the service path above them is unproven |

**M-9 — the audit log is append-only row by row, but not against `TRUNCATE`.** Root cause:
`trg_core_audit_log_immutable` is declared `BEFORE UPDATE OR DELETE ... FOR EACH ROW`. PostgreSQL does
not fire row triggers for `TRUNCATE` — it is a statement-level operation with no rows to visit — so a
row trigger cannot see it however the trigger is written. The leave ledger and the clock-event table
are protected because each carries a second, statement-level trigger; `core_audit_log` was simply
never given one.

The fix is prepared as `prisma/migrations/20261225090000_audit_log_truncate_guard/migration.sql`: a
`core_audit_log_block_truncate()` function that raises `insufficient_privilege` (SQLSTATE `42501`) with
`core_audit_log is append-only: TRUNCATE is not permitted`, and
`trg_core_audit_log_no_truncate BEFORE TRUNCATE ... FOR EACH STATEMENT`. It adds one function and one
trigger, drops nothing, rebuilds no table and does not touch the existing row trigger.

**Applied on 2026-12-21, with approval, against `systems_workforce_test` only.** Preflight verified the
database name, the loopback address, the disposable data directory, the role, the PostgreSQL version
(17.12), the 14 preceding migrations, the absence of failed or rolled-back rows, that the file contains
no destructive statement, and the pre-existing audit triggers. `prisma migrate deploy` applied exactly
that one migration (`All migrations have been successfully applied`), and `migrate status` then
reported `Database schema is up to date!`.

Verified against the live database afterwards:

| Check | Evidence |
| --- | --- |
| Recorded as applied | `_prisma_migrations.finished_at` set, `rolled_back_at` null, `applied_steps_count` 1 |
| Function exists | `core_audit_log_block_truncate()` returns `trigger`, language `plpgsql` |
| Trigger exists and is enabled | `trg_core_audit_log_no_truncate`, `tgenabled = 'O'`, `BEFORE TRUNCATE … FOR EACH STATEMENT` |
| `TRUNCATE` as the application role (`sw_test`, table owner) | `ERROR: 42501: core_audit_log is append-only: TRUNCATE is not permitted`, with the retention hint |
| Rows preserved | 3 probe rows inserted before applying, 3 still present with their payloads after the refusal |
| `INSERT` still works | one row inserted inside a transaction, count 3 → 4 |
| Rollback still works | `ROLLBACK`, count back to 3 |
| `UPDATE` / `DELETE` still refused | `P0001: core_audit_log is append-only: UPDATE is not permitted` and `… DELETE is not permitted`, unchanged row count |
| Application writes unaffected | the full suite runs real service paths that write audit rows, including downloads: 1263 passing |

`schema.test.js` no longer lists it in `PENDING_MIGRATIONS` (the map is now empty and the mechanism
kept for the next prepared migration); `behaviour` 12b flipped from "TRUNCATE succeeds" to "TRUNCATE
is refused"; `auditTruncate.test.js` lost its pending branch, which is why nothing in the suite
truncates the audit log any more.

**What this cannot do.** A trigger is enforced by the server for ordinary sessions, not against
authority. A superuser can `ALTER TABLE ... DISABLE TRIGGER`, `DROP TRIGGER`, or set
`session_replication_role = replica`; the table owner can replace the function. The guard therefore
protects against application bugs, accidental maintenance statements and compromised application
credentials — not against someone who already holds superuser or table ownership. The mitigation for
that is a separate role that owns the schema and does not own the runtime, plus an audit trail
exported off the database; neither is in this repository yet.

**M-10 — RBAC provisioning could not seed the catalogue against the real schema. Fixed 2026-12-21.**
`provisionRbac` writes each role's `description` into `auth_role.description`, declared `VARCHAR(300)`
in `20261221120000_init`. The catalogue's `HR_ADMIN` description was **306** characters, so
provisioning failed with a `PrismaClientKnownRequestError` the moment it reached that role and the
transaction rolled back, leaving no roles at all. The service had only ever run against fakes, where a
length limit does not exist.

The approved fix was the shorter description, not a wider column: 306 → **272** characters, no schema
change, no permission changed. `catalogue.validation.js` also gained the check it was missing — an
over-long *role* description is now rejected before the first write, so this class of defect fails in
`npm test` rather than against a database. `authorizationRbac` 3a now provisions the real catalogue and
reads the five rows back; 3b no longer hand-seeds roles, so the resolver is verified against rows the
product wrote itself.

## 7. PostgreSQL integration harness

`server/test/integration/` runs when `TEST_DATABASE_URL` is set and refuses targets that do not look
disposable: the name must end `_test`, the host must be loopback unless `TEST_DATABASE_ALLOW_REMOTE=1`,
`NODE_ENV=production` is refused, a malformed URL is refused, and no refusal message contains the
password. Without the variable every integration test reports **skipped**, never passed.

```bash
set -a; . ~/.config/systems-workforce/test-database.env; set +a
cd server && node --test test/integration/*.test.js
```

### 7.1 Catalog suite — 10 of 10 pass

`schema.test.js` reads `pg_catalog` and asserts: 15 migrations applied and none failed; 61 tables and
141 foreign keys; `btree_gist`; all 9 exclusion constraints by name; all 8 triggers present and
enabled; all 8 partial unique indexes still `UNIQUE` and still carrying a `WHERE`; the 4 CHECK
constraints the application relies on; the reporting view; and that the M-9 guard is recorded as
applied with its trigger present.

Measured against the live database:

| Object | Count | Note |
| --- | --- | --- |
| Tables | 61 | excluding `_prisma_migrations` |
| Foreign keys | **141** | see M-8 below — the audit previously reported 130 |
| Enums | 57 | |
| Indexes | 273 | 202 `CREATE INDEX`/`CREATE UNIQUE INDEX` statements in the migrations, of which the SQL audit's parser matches 173; the rest are implied by `PRIMARY KEY`/`UNIQUE` |
| Unique indexes | 115 | 10 of them partial |
| Exclusion constraints | 9 | |
| Triggers | 7 applied (8 once the M-9 guard is applied) | all non-internal, none disabled |
| CHECK constraints | 63 | 58 of them explicitly named |
| Views | 1 | `v_leave_balance_available`, read by nothing |

**M-8 — the audit undercounted foreign keys (found by running it).** The static parser reported 130
foreign keys because eleven statements in later migrations wrap `FOREIGN KEY` onto its own line, and
the regex required it on the `ADD CONSTRAINT` line. The database has 141; the parser now reads 141,
the integrity check covers all of them, and a new test (`the parser sees every foreign key the SQL
declares`) compares the parsed count with an independent count so the same blind spot cannot return.
The 61-table and 9-exclusion figures were correct.

### 7.2 Behavioural suites — 40 tests across three files

| File | Tests | Layer |
| --- | --- | --- |
| `behaviour.test.js` | 23 | services where a service path exists, constraints where the rule belongs to the database |
| `authorizationRbac.test.js` | 6 | role resolution and scope containment over real joins; the schedule-assignment overlap; M-10 provisioning (3a), idempotency (3a-ii) and the description limit (3a-iii) |
| `auditTruncate.test.js` | 9 | the audit log's four mutations, the applied M-9 guard (4b: enabled, non-deferrable, statement-level) and 4c: a `TRUNCATE` inside an explicit transaction |

`harness.js` holds the shared fixtures: `resetDatabase` (which disables the user triggers on the five
append-only tables, a harness privilege documented at the top of the file) and `seedGraph`, which
writes an organisation, a branch, a department, a position, two accounts and two employees.

What the behavioural layer proves, by test:

- **Auth** — sign in → resolve → revoke → the token stops resolving; two sessions coexist and revoking
  one leaves the other valid; a duplicate token hash is refused.
- **Employment** — history is append-only and non-overlapping; a contract overlap is refused; a
  status change to a `TERMINAL` status is refused by the service before any write, and a legal
  `ACTIVE → INACTIVE` change closes the open period, writes exactly one `STATUS_CHANGE` row and moves
  the employee.
- **Authorization** — the five system roles resolve to exactly the catalogue's permission sets, a
  `SELF` grant reaches only the principal's own employee, and a principal with no grant reaches
  nothing.
- **Leave** — overlapping and boundary-touching approved ranges refused; the ledger refuses update,
  delete and `TRUNCATE`; a negative counter is refused; a notification written inside a rolled-back
  decision is not delivered, and a repeat is deduplicated.
- **Attendance** — clock events immutable and untruncatable; `ON_LEAVE` needs a leave link;
  leave-sourced attendance must be `SYSTEM`; a locked day blocks a second writer (`55P03`); a second
  schedule assignment is refused.
- **Concurrency** — two concurrent open approvals, exactly one survivor; a second accrual writer waits
  for the lock.
- **Audit** — insert allowed, update, delete and `TRUNCATE` refused; the refused `TRUNCATE` leaves the
  row in place (M-9, applied and verified).

### 7.3 The 14 documented scenarios — what is actually covered

| # | Planned scenario | State |
| --- | --- | --- |
| 1 | Sign in, resolve, revoke, present again → `401` | **executed** — `behaviour` 1 at the service layer; the HTTP `401` is covered by route tests |
| 2 | Employee lifecycle, illegal transition refused | **executed** — `behaviour` 2 (append-only, overlap) and 2b (service refusal with no write, then a legal transition recorded once) |
| 3 | Permission set and scope for the five roles | **executed** — `authorizationRbac` 3a provisions all five roles with the real service and reads the descriptions and mappings back; 3b compares each role's resolver output with the catalogue |
| 4 | Two concurrent attendance corrections, one conflicts | **executed** — `attendanceCorrection.test.js` runs two `directEdit` calls concurrently through the real service: both succeed serially under the employee row lock, the day ends as one whole correction (never a mix), both corrections are recorded and both leave audit rows. The service's semantics are last-writer-wins under a lock, not conflict-on-stale-read, and 4b proves an administrator cannot correct their own record |
| 5 | Approve leave, cancel, ledger and balance restore | **executed** — `leaveDecision.test.js` (7 tests) through the real services: approval moves three days from `pending` to `used` exactly once, and the balance still reconciles from its own columns; rejection releases the reservation and returns the full opening balance; cancellation of approved leave restores the days once and closes the attendance projection; a request larger than the available balance is refused before any row is written; an approver without `leave.approve` is refused and the request stays pending; two concurrent approvals decide once and consume the days once; a draft cannot be approved. Writing it found M-14 |
| 6 | Approve the same request twice concurrently | **executed** — `behaviour` 6, exactly one open approval survives a real race |
| 7 | Audit write fails inside a decision, nothing persists | **executed** — `behaviour` 7 |
| 8 | ESS read/write on another employee → `403` | **executed** — `authorizationRbac` 8: a `SELF` grant reaches the principal's row and not another employee's, through the real resolver |
| 9 | Approve a profile change; the row changes once | **executed** — `essProfileChange.test.js` (10 tests) through the real service: submission writes nothing to the employee row, approval applies the value once with `decided_by_user_id` and `applied_at` and one `APPROVE` audit row, rejection applies nothing, the employee cannot decide their own request even holding `employee.update`, a reviewer without it is refused, a stale snapshot is a `409` and the newer HR value survives, a second pending request for the same field is refused and names the open one, a no-op and an out-of-catalogue field are refused with no row written, two concurrent approvals decide once, an address change writes the address row and no duplicate, and a field with nothing on record is refused before a request exists |
| 10 | Document metadata, then a key outside the storage root | **executed** — `test/storageContainment.test.js` (6 tests) on a real temporary root: generated key lands under the root with 0o640-or-stricter mode and a matching digest; eight traversal/absolute/null-byte/malformed keys refused; a symlinked directory cannot redirect a write; missing files remove as a no-op; existing files are never overwritten. The authenticated download endpoint is Phase 4 work, not part of this scenario |
| 11 | Notification vanishes with the rollback | **executed** — `behaviour` 9 |
| 12 | Overlapping leave refused | **executed** — `behaviour` 8 |
| 13 | Concurrent accrual for one employee and period | **executed** — `leaveAccrual.test.js` runs two `runMonthlyAccrual` calls concurrently for the same period against a real policy: each active employee receives exactly one ledger entry, the balance cache equals the ledger rather than twice it, and a third run creates nothing. 13b proves accrual in arrears refuses a month that has not ended and writes nothing |
| 14 | Two sessions, revoke one | **executed** — `behaviour` 11 |

**Totals: 14 scenarios — 14 executed, 0 partial, 0 outstanding.**

Two earlier tallies were wrong in the same way §3's was: "5 executed, 6 partial, 3 outstanding"
mislabelled rows 1 and 14, and "12 executed, 1 partial, 1 outstanding" survived after rows 4 and 13
were executed. Every row above now names the test that produced its state, so the total can be counted
rather than trusted.

### 7.3a Findings raised while executing these scenarios

**M-11 — the leave services selected a column that does not exist (fixed).** `leaveAccrual`,
`leave`, `leaveReport` and `leaveScope` all selected `employeeCode` from `hr_employee`, but the column
— and the Prisma field — is `employeeNumber`. Any Prisma read through those selects failed with
"Unknown field `employeeCode`", so accrual, the leave balance report and leave scope resolution could
not run against the real schema at all. They had only ever been exercised through fakes, which accept
any field. Fixed by selecting and using `employeeNumber`; `leaveAccrual.test.js` is the first test to
run those services against real rows, and it fails if the field is ever renamed back.

**M-12 — the generated Prisma client was stale (environment).** The committed `schema.prisma` declares
`Employee.establishmentType`, but the generated client in `node_modules` did not, so every Prisma
select touching it failed with "Unknown field `establishmentType`". `npx prisma generate` fixed the
environment; the code was already correct. The lesson is procedural: `prisma generate` must run after
every schema change and in CI before tests, or the suite tests a schema nobody deployed. No repository
file changed for this finding.

### 7.4 Foreign-key index review

Eighteen foreign keys have no covering index (a `pg_index` whose key list contains every constrained
column). Almost all are actor/audit columns — `requested_by_user_id`, `reviewed_by_user_id`,
`actor_user_id`, `created_by_user_id`, `decided_by_user_id`, `legal_verified_by_user_id`,
`assigned_by_user_id`, `recorded_by_user_id` — which are written once and rarely filtered; the
remaining candidates are `leave_accrual.balance_id`, `leave_application.leave_policy_id`,
`att_clock_event.attendance_record_id`, `att_attendance_record.shift_id` and
`att_work_schedule_day.shift_id`, all of which would help a join or a cascade.

**No index is added.** There is no production workload, no table above a few thousand rows and no
plan that shows a sequential scan being paid for, so an index here would be a guess paid for on every
write. The review is recorded so the decision is visible rather than forgotten: revisit with
production-scale data and `EXPLAIN (ANALYZE, BUFFERS)` on the five join candidates, then add only the
indexes the plans justify, in a forward-only migration.

### 7.5 The leave-balance view

`v_leave_balance_available` computes `entitled + accrued + carried_forward + adjusted − used − pending`
from `leave_balance`. Nothing in `src/` reads it; `leaveLedger.service.js` recomputes the same cache
from the ledger, which is the record. The view is therefore a reporting convenience and a second
statement of one formula — a drift risk if a report ever trusts it over the service.

It is kept, unchanged and unreferenced, and this is recorded so that no one mistakes it for the
authoritative balance. Any future report that reads it must be reconciled against the service
recompute, and the comparison must be tested before the report ships.

### 7.6 Exit criteria

Integration counts as proven when the catalog suite passes **and** every planned scenario passes
**and** every guarantee has been shown to refuse an invalid write. All three now hold for the areas
this register covers: the catalog suite passes, all 14 scenarios have been executed against PostgreSQL,
and all 18 guarantees are verified.

The repository may say "schema, constraint and trigger integration verified against PostgreSQL 17.12",
and "RBAC provisioning verified against the real schema". It still may **not** say "the application is
operationally verified": no staging environment exists, no load has been applied, and the audit-trail
export that would survive a superuser does not exist.

## 8. Schema drift guard and migration replay (Phase 9, 2026-12-23)

### 8.1 Why `migrate diff` is not empty, and why that is now guarded

Six objects in this database exist only as raw SQL:

| Object | Created by | Why `schema.prisma` cannot describe it |
|---|---|---|
| `ix_core_audit_log_occurred_at_brin` | `20261221120000_init:1602` | No index-method attribute in the Prisma schema language |
| `core_audit_log.changed_fields` default `'{}'` | `20261221120000_init:1611` | No default on a scalar list |
| `leave_employee_policy_…_effective_f_k` | `20261222210000_leave_foundation:220` | Name truncated at 63 bytes by PostgreSQL; Prisma derives a different truncation |
| `leave_accrual_…_period_mo_k` | `20261222210000_leave_foundation:232` | Same |
| `leave_application_status_history_…_occurre_i` | `20261222210000_leave_foundation:262` | Same |
| `leave_attendance_projection_…_leave_applicat` | `20261223120000_leave_remediation:84` | Same |

`prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma` therefore always
reports six differences. That is not drift; it is the boundary of the schema language.

`prisma/expected-schema-drift.json` records all six, and `npm run check:drift`
(`scripts/check-schema-drift.js`) compares the live database against that list in both directions:

- a difference the list does not name → **exit 1** (something exists that the repository does not
  describe);
- a list entry that no longer occurs → **exit 1** (the list now documents a database that is gone);
- no `DATABASE_URL` → **exit 2** (a check that could not run is not a pass).

Current state: **6 accepted, 0 unexpected, 0 stale**, measured on `systems_workforce_test` and again on
a database built from empty. `test/integration/schemaDrift.test.js` additionally asserts that each
accepted difference still names an object that exists — the BRIN index with `USING brin (occurred_at)`,
the `'{}'` default with `NOT NULL`, and the four truncated index names.

### 8.2 `migrate dev` and `migrate reset` must not be used on any database you care about

This is no longer advice; it is a measured consequence. `migrate dev` would, on the next run:

1. drop `ix_core_audit_log_occurred_at_brin` and recreate a btree index — a different index with a
   different purpose on the largest table in the system;
2. drop the `'{}'` default on `core_audit_log.changed_fields`, so a direct insert that omits the column
   fails its `NOT NULL` constraint instead of storing an empty array;
3. rename four unique indexes, rewriting each one, for a change that alters no behaviour.

`migrate deploy` applies the migration history and nothing else, which is why it is the only path used
by CI and by the deployment procedure (`AGENTS.md`; G-09). The guard in §8.1 makes the damage visible
(the next `npm run check:drift` fails with six unexpected differences), but it cannot prevent the
command from running: intent is not expressible in an npm script.

### 8.3 Replay from an empty database (C-04)

Previously unperformed; now measured. A new database was created, `prisma migrate deploy` applied all
15 migrations, `prisma migrate status` reported the schema up to date, the drift guard reproduced the
same six accepted differences, and `npm run test:db` passed against it with the same counts as
`systems_workforce_test` (1286 tests, 1284 pass, 0 fail, 2 skip). The database was dropped afterwards.
CI repeats this replay on every run, so a migration that only works on top of one particular database
now fails the build rather than production.
