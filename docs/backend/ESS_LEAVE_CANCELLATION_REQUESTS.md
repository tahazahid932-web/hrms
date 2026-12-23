# Self-service leave cancellation requests (ESS-09)

An employee can ask for an approved leave to be cancelled. They cannot cancel it themselves.

That sentence is the whole design. This document records why the module is shaped that way, what it
writes, and what is proved by tests.

---

## 1. Why the employee cannot cancel, and what was added instead

`POST /api/v1/leave/requests/:id/cancel` already exists and does a lot: it needs `leave.update`, it
releases the leave's day rows, it recomputes the ledger, it releases the attendance projection and
it writes an audit row. Two things make it the wrong door for an employee:

- **The grant.** `leave.update` is a departmental grant. Giving an employee that code to let them
  cancel their own leave would let them cancel anything their scope contains.
- **The decision.** A cancellation after approval is HR's call: a balance was consumed, attendance
  was projected and a team plan may depend on the dates. Even inside the notice period, somebody has
  to say yes.

So the employee files a *request*. The row says what they asked and why. Nothing about the leave
changes at submission:

| Actor | Endpoint | What it does |
| --- | --- | --- |
| Employee | `POST /ess/leave/cancellations` | Records a `PENDING` request |
| Employee | `POST /ess/leave/cancellations/:id/withdraw` | `PENDING` → `WITHDRAWN` |
| HR (`leave.update`) | `POST /leave/cancellation-requests/:id/approve` | Cancels the leave **and** approves the request, in one transaction |
| HR (`leave.update`) | `POST /leave/cancellation-requests/:id/reject` | Records the decision; the leave is untouched |

The approval does not re-implement cancellation. `leaveService.cancelWithin(tx, …)` is the
cancellation body that `leaveService.cancel` itself calls, extracted so both entry points share one
implementation. Extracting it changed no behaviour: the leave suite (166 tests) passed unchanged
before and after.

---

## 2. Rules the employee half holds

- **Own approved leaves only.** Eligibility is: status `APPROVED`, `endDate >= businessToday()`, and
  no request already `PENDING`. `GET /ess/leave/cancellations/eligible` returns exactly that list, so
  the form cannot offer a leave the submission would refuse.
- **A reason is required**, 10–500 characters, stored on the row. The reviewer decides on the
  employee's stated grounds, so the reason is not optional.
- **The body is closed.** `leaveApplicationId` and `reason` are the only writable fields; anything
  else — `employeeId`, `status`, a balance, a date range — is refused by name
  (`is not a writable field`), not ignored.
- **Another employee's row is missing, not forbidden.** Ownership is part of every lookup
  (`where: { id, employeeId }`), so a probe gets a `404`.
- **One live request per leave.** Checked in the service and enforced by a partial unique index.
- **The write guard.** Submission and withdrawal use `requireOwnEmployee({ write: true })`, so a
  terminated employment keeps read access and loses both writes (ESS-02.1 / D2).

## 3. Rules the review half holds

- **The grant is `leave.update`.** It is the grant the direct cancellation needs, so a reviewer of a
  cancellation can always carry the decision out. The employee's own code (`leave.read`) is not
  enough to see the queue.
- **Scope is re-proved per row** against the employee the request belongs to
  (`canAccessEmployee`), and the list re-filters rows after the query.
- **Nobody decides their own request**, even when their account holds the grant. This is checked
  before the scope check because no grant can express it.
- **Decisions are final.** A request that is not `PENDING` is a `409`.

## 4. Transactions, locking and idempotency

```
submission: LOCK leave_application → read → check status/eligibility → check pending → INSERT request
withdrawal: LOCK ess_leave_cancellation_request → read → check PENDING → UPDATE … WHERE status='PENDING'
approval:   LOCK ess_leave_cancellation_request → read + authorise
            LOCK leave_application → re-read → re-check (employee, APPROVED, not ended)
            → leave.cancelWithin(tx)  → UPDATE request … WHERE status='PENDING'
rejection:  LOCK ess_leave_cancellation_request → read + authorise → UPDATE … WHERE status='PENDING'
```

The lock order (request, then application) is the same in both decision paths, so two decisions
cannot deadlock on the two rows.

Two independent rows of defence against a double decision:

1. the request row is locked and must still be `PENDING`;
2. the cancellation itself is a conditional `updateMany` on the application's *observed* status.

Neither can restore a balance twice, because the ledger is only ever recomputed from the
application's own status — an already-`CANCELLED` application refuses the transition before any
ledger work. An approval that arrives after HR cancelled the leave directly is therefore a `409`,
not a second release. That case is a test.

## 5. What an approval writes

Everything the administrative cancellation writes, plus the decision:

- `leave_application` → `CANCELLED` (via `cancelWithin`)
- `leave_application_day` rows released, ledger recomputed, `leave_balance.used_days` back to zero
- attendance projection released
- audit `leave.application.cancelled` (from `cancelWithin`) **and** audit `APPROVE` on
  `leave_cancellation_request` naming the leave application
- notification `LEAVE_CANCELLATION_APPROVED` to the employee

A rejection writes the decision, its audit row and `LEAVE_CANCELLATION_REJECTED` — and nothing else.
No balance, no day row and no application field is written, which is what makes "a rejected request
changes nothing" checkable rather than merely claimed.

Submission notifies `LEAVE_CANCELLATION_SUBMITTED` to the employee's own account.

Notification bodies name the application number, never an approver. Who decided is in the audit
trail and on the row (`decided_by_user_id`), and the employee-facing projection does not include it.

## 6. API

| Method and path | Guard | Result |
| --- | --- | --- |
| `GET /api/v1/ess/leave/cancellations/eligible` | `requireOwnEmployee()` | approved, un-ended leaves with `canRequestCancellation`, `reasonUnavailable` and `pendingRequestId` |
| `GET /api/v1/ess/leave/cancellations` | `requireOwnEmployee()` | one page of the caller's requests; `?status=` filter |
| `GET /api/v1/ess/leave/cancellations/:id` | `requireOwnEmployee()` | one of the caller's requests, or `404` |
| `POST /api/v1/ess/leave/cancellations` | `requireOwnEmployee({ write: true })` | `201`, the request as `PENDING` |
| `POST /api/v1/ess/leave/cancellations/:id/withdraw` | `requireOwnEmployee({ write: true })` | `200`, `WITHDRAWN`; `409` unless `PENDING` |
| `GET /api/v1/leave/cancellation-requests` | `requirePermission('leave.update')` | one page of the review queue; `?status=` filter |
| `POST /api/v1/leave/cancellation-requests/:id/approve` | `requirePermission('leave.update')` | `200`, the decision and the cancelled leave |
| `POST /api/v1/leave/cancellation-requests/:id/reject` | `requirePermission('leave.update')` | `200`, the decision |

`/eligible` is a literal path registered before `/:id`, so it is never captured as an identifier.
The review router is mounted before `/api/v1/leave`, so `/leave/cancellation-requests` is not
swallowed by the leave router.

Refusals: `400` malformed body or id, `401` no session, `403` no grant or self-decision, `404` not
the caller's row, `409` not approved / already ended / already cancelled / already decided / a
request already pending / employment ended.

## 7. Schema

`ess_leave_cancellation_request` — see
`server/prisma/migrations/20261224090400_leave_cancellation_requests/migration.sql`.

| Column | Notes |
| --- | --- |
| `id` | UUID |
| `leave_application_id` | FK → `leave_application` (`RESTRICT`) |
| `employee_id` | FK → `hr_employee` (`RESTRICT`) |
| `reason` | `VARCHAR(500)`, `NOT NULL` |
| `status` | enum `LeaveCancellationRequestStatus` |
| `requested_by_user_id` | FK → `auth_user` (`RESTRICT`: the author is part of the record) |
| `decided_by_user_id` | FK → `auth_user` (`SET NULL`: a deleted account must not delete the decision) |
| `submitted_at`, `decided_at`, `withdrawn_at` | `decided_at` set exactly when decided; `withdrawn_at` only on a withdrawal |

Constraints: `…_decision_complete` (a pending row has no decision; approved/rejected name who and
when; withdrawn carries `withdrawn_at` and no decision), `…_reason_not_blank`, and the partial unique
index `(leave_application_id) WHERE status = 'PENDING'`.

**The migration is written and applied** (`20261224090400_leave_cancellation_requests`, run against
the disposable `systems_workforce_test` on PostgreSQL 17.12). The partial unique index and the CHECK
constraints are therefore enforced by the server, not only by the fake. The service-level behaviour
above is still proved against the in-memory fake, which simulates uniqueness, CHECK rules and
transaction rollback; the constraints themselves are verified against PostgreSQL by the catalog
suite.

## 8. Client

| Screen | Path | Model |
| --- | --- | --- |
| Cancellation requests | `/employee/leave/cancellations` | `src/ess/cancellationViewModel.js` |

- The leave picker is built from `GET …/eligible`; a leave with a waiting request is drawn as
  waiting, and an unavailable one carries the server's own reason rather than a guess.
- The reason is checked against the server's limits before sending, as a courtesy; the API decides.
- A pending request shows a *Withdraw* button. A decided one shows the reviewer's note and no
  reviewer name — the API does not send one.
- The page reuses the existing `ess-*` and `att-*` classes and the existing `status-pill` modifiers
  (`pending`, `approved`, `rejected`, `withdrawn`), so no new colour is introduced.
- The dashboard gains a card, and the route is registered from `ESS_ROUTES.LEAVE_CANCELLATIONS`.

## 9. Tests

| File | What it holds |
| --- | --- |
| `server/test/essLeaveCancellation.test.js` | eligibility scoping; submission stored/audited/notified; validation refusals; duplicate request; foreign leave is `404`; not-approved and ended leaves; the employee cannot reach the direct cancel or the queue; withdrawal and re-filing; cross-employee read/withdraw/decide; approval that cancels and restores the balance exactly once; rejection that changes nothing; self-decision; terminated employment; approval after an out-of-band cancellation; ordinary leave flows unchanged; unauthenticated |
| `server/test/selfServiceWriteProtection.test.js` | the new sub-router's writes stay behind the write guard; the review router proves `leave.update` |
| `client/test/essLeaveCancellation.test.js` | date range and day labels; eligible/unavailable choices; limits; withdraw eligibility; no reviewer identity; pagination; status options; the route constant |
