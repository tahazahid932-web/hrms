# SDLC Master Plan — Systems Workforce

Status: living document. It indexes the eight SDLC stages, names the artefact that holds the truth for
each, and records what is complete, partial, blocked or not started. It does not repeat the content of
the documents it points to.

A stage is COMPLETE only when its artefact exists **and** the claims inside it are backed by an
executed test. An existing document is not evidence.

## Stage map

| # | Stage | Authoritative artefact | Status |
| --- | --- | --- | --- |
| 1 | Requirements Analysis | `docs/backend/*` (functional), `docs/production/*` (non-functional and readiness) | PARTIAL — functional requirements are documented per module; there is no single SRS with identifiers, so the traceability matrix below is organised by module rather than by requirement ID |
| 2 | System Analysis and Architecture | `docs/database/DATABASE_ARCHITECTURE.md`, `DATABASE_SCHEMA_DESIGN.md`, `DATABASE_ERD.md`, `docs/backend/BACKEND_FOUNDATION.md`, `docs/production/SECURITY_REVIEW.md` | COMPLETE for the implemented modules |
| 3 | System Design | `docs/database/DATABASE_DATA_DICTIONARY.md`, `docs/database/DATABASE_DECISIONS.md`, `docs/backend/AUTHENTICATION_SESSIONS.md`, `docs/backend/RBAC_PROVISIONING.md`, `docs/api/API_SPECIFICATION.md` | COMPLETE for the implemented modules. The API contract now has one document (envelope, errors, status codes, auth, origin rule, pagination, file endpoints); per-module payloads stay in the module documents |
| 4 | Implementation | `docs/database/IMPLEMENTATION_STATUS.md`, `docs/backend/*` | PARTIAL — see the module table in the progress report |
| 5 | Verification and Validation | `docs/production/DATABASE_READINESS.md` §3 and §7, `docs/production/PRODUCTION_READINESS_AUDIT.md` §1, `docs/production/PRODUCTION_READINESS_PROGRESS.md` §16, the test suites themselves | PARTIAL — 18 of 18 database guarantees verified and 14 of 14 behavioural scenarios executed against PostgreSQL 17.12; 1263 server tests pass with a database (2 skips that require *no* database), 1181 + 84 skipped without, and 106 client tests green. M-9 (audit `TRUNCATE`) and M-10 (RBAC provisioning) are closed and verified. Still absent: a staging or UAT environment, any performance measurement, and an off-box audit export |
| 6 | Deployment Preparation | `docs/production/DEPLOYMENT_READINESS.md`, `.github/workflows/ci.yml` | PARTIAL — a CI workflow exists and every command in it has been executed locally in order after a clean install, but it has never run on a runner. No staging environment exists; the staging checklist is written (§11.1) and unexecuted. TLS termination is a proxy concern, not repository code |
| 7 | Release and User Acceptance | — | NOT STARTED — no release candidate exists and no user acceptance has been performed |
| 8 | Maintenance and Continuous Improvement | `docs/production/PRODUCTION_READINESS_AUDIT.md` (findings register), `docs/production/SECURITY_REVIEW.md` §8, `AGENTS.md` | PARTIAL — findings are recorded and pinned by tests, and the dependency scan now has a dated result with a reachability analysis. No operational runbook beyond the readiness documents, and no alerting thresholds, because there is no production workload to calibrate them |

## Deliberate deviations

- **No separate SRS with requirement identifiers.** The project documents requirements per module
  (`docs/backend/*`). Inventing identifiers now, after implementation, would produce a matrix that
  looks traceable and is not. The traceability table in `SDLC_PROGRESS_REPORT.md` therefore traces
  module → implementation → test, which is verifiable today.
- **No staging or UAT stage artefacts.** There is no staging environment. Writing a UAT plan for an
  environment that does not exist would be a document claiming work that has not happened.

## Stage gates

| Gate | Criterion | Current |
| --- | --- | --- |
| Design → Implementation | Schema reviewed and validated statically | passed |
| Implementation → Verification | Suite green without a database | passed |
| Verification → Deployment | Every database guarantee verified and every behavioural scenario executed | **verification half passed, deployment half not** — scenarios 14/14 executed and guarantees 18/18 verified on PostgreSQL 17.12; the gate still cannot pass because no staging environment exists and nothing has been deployed |
| Deployment → Release | Staging deployment, smoke test, rollback rehearsal | **not passed** (no staging environment) |
