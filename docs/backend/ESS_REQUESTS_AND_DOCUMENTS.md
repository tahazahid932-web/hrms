# My Requests and My Documents (ESS-04/05)

The third employee self-service milestone, and two screens delivered together because they answer
the same question from two sides: *what have I asked my organization for, and what does it hold
about me?*

My Requests reads the two modules that already store an employee's requests — leave applications
(A8) and attendance corrections (A7) — and presents one list. My Documents reads the document
records ESS-05 was scoped for: the `EmployeeDocument` rows and their types.

The rule from ESS-02, ESS-02.1 and ESS-03 holds: **the employee is resolved from the session, never
from the request.** Neither list accepts an employee identifier.

ESS-04/05 adds no business logic to either module. A withdrawal is still performed by the leave
module's own route and a cancellation by the attendance module's own route; this milestone adds
reads and one flag that quotes the rule those paths already enforce.

Status: **complete in code** — server, client screens, tests and this document, plus the query
hardening of ESS-04/05.1 (§2.1, §9.1). The server suite (1034 tests) and the client suite
(87 tests) pass; the client lints and builds clean. Nothing here has been exercised against
PostgreSQL (§9).

---

## 1. The endpoints

All of them are under `/api/v1/ess`, mounted behind the session guard and the password-change guard,
and every one uses `requireOwnEmployee()`. None takes an employee identifier; the only thing a
caller names is *which of their own* requests to read.

| Method | Path | Status |
| --- | --- | --- |
| `GET` | `/requests?type=&status=&from=&to=&page=&pageSize=` | **new (ESS-04)** |
| `GET` | `/requests/:type/:id` | **new (ESS-04)** |
| `GET` | `/documents?status=&page=&pageSize=` | **new (ESS-05)** |

Neither list has a write counterpart here, and that is deliberate. Withdrawing stays with the module
that owns the request (`POST /leave/me/requests/:id/withdraw`,
`POST /attendance/me/corrections/:id/cancel`), so this surface cannot become a second way to change
a request, and the rules of withdrawal live in exactly one place. A `POST` to either path answers
`404`: no route matches it.

## 2. The merged list

```
GET /api/v1/ess/requests?type=leave&status=PENDING_APPROVAL&from=2026-12-01&to=2026-12-31&page=2
```

```json
{
  "success": true,
  "data": {
    "requests": [],
    "pagination": {
      "page": 2, "pageSize": 20, "total": 0, "totalPages": 0,
      "hasNextPage": false, "hasPreviousPage": true
    },
    "from": "2026-12-01",
    "to": "2026-12-31"
  }
}
```

Two shapes share the list, and they are discriminated by `type`:

| Field | `type: "leave"` | `type: "correction"` |
| --- | --- | --- |
| `requestId` | application id | correction id |
| `reference` | `applicationNumber` | `null` — a correction has no human reference in the schema |
| `status` | `LeaveApplicationStatus` | `CorrectionStatus` |
| `submittedAt` | `submittedAt` | `createdAt` |
| `decidedAt` | `decidedAt` | `reviewedAt` |
| `canWithdraw` | draft or pending approval | pending only |
| `leaveType` | `{ code, name }` or `null` | absent |
| `startDate` / `endDate` / `totalDays` / `entitlementUnit` | present | absent |
| `workDate` | absent | the attendance record's business date |
| `requestedStatus` / `requestedClockIn` / `requestedClockOut` | absent | present |
| `reason` | present | present |
| `approval` | `{ status, currentStep, stepsDone, stepsTotal }` or `null` | always `null` |

`requestId` is a routing key, not a display value: the screen puts it in a link and never prints it.
`reference` is what a person quotes in a conversation, and a correction has none — the work date
identifies it.

### Ordering

Newest first by the timestamp the row was created (`createdAt`), then by id, so two rows written in
the same millisecond keep a stable order across pages. The two sources are read separately and
merged in memory.

### The merge window

A merge of two tables cannot be paginated by the database, so `skip + pageSize` rows are read from
each source and the page is cut after the merge. Two bounds keep that honest, and both are enforced
in the validator, before any query runs:

- `MAX_MERGE_WINDOW = 1000` — `page * pageSize` may not exceed it. At the default page size that is
  fifty pages of one employee's requests. A deeper page is a `400` whose message says to narrow by
  `from`, `to`, `type` or `status`.
- `MAX_REQUEST_RANGE_DAYS = 1095` — the widest `from`–`to` window, shared with the attendance range
  validation.

### 2.1 How the correction half is read (ESS-04/05.1)

A correction is linked to an employee only through the attendance record it is about, and that link
is the reason the first version of this list was expensive. It resolved the employee's corrections
by reading **every attendance record the employee had ever had**, collecting the ids and passing
them into an `IN` list. Three rows in a test, thousands after two years of attendance: the cost grew
with the employee's history, every call, for a page of twenty.

The correction half is now one query whose `where` names the record:

```js
db.attendanceCorrection.findMany({
  where: {
    attendanceRecord: { employeeId, workDate: { gte, lte } }, // ownership and range, joined
    status,                                                    // when a filter was given
  },
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  take: window,                                                // skip + pageSize
  select: CORRECTION_LIST_SELECT,
})
```

Prisma compiles a to-one filter into a join, so the database decides which corrections belong to the
employee and which fall in the range. No attendance row is returned for the purpose, no id list is
built in JavaScript, and nothing is filtered after it was read. `count` uses the same `where`, so
the total and the page cannot disagree. The filter is built in one place —
`correctionFilterOf` in `src/services/essRequests.service.js` — and the work-date predicate is
containment of the single day a correction is about, which is what the record-range filter meant
before. Leave keeps its overlap semantics (§2, Filters).

**Everything else read for a page is scoped to that page.** The page is cut first, then:

| Follow-up | Bounded by |
| --- | --- |
| the attendance records behind the page's corrections (one `id IN` query, for the work date) | page size |
| the approval requests, steps and actions behind the page's leave applications (three queries) | page size |
| the leave types of the page's leaves (one query) | page size |

So a call issues at most nine statements — two counts, two page reads, then at most five
page-scoped reads — and each is either limited by `take` or addressed by an id list no longer than
the page. `test/essRequestsBoundedness.test.js` asserts that against the rows a call actually read,
not against the text of the query: the fake database journals every read with its `where` and the
number of rows it returned, and one test fails if any attendance read is not addressed by id.

### Filters

- `type` — `leave` or `correction`. Absent means both.
- `status` — any code from **either** vocabulary. This is deliberate: a filter that changed meaning
  depending on another parameter would be worse than one that matches nothing. `status=DRAFT` with
  `type=correction` is valid and returns an empty page, because no correction is ever a draft.
- `from` / `to` — a request is in range if it **overlaps** it, not if it is contained by it. A leave
  application that started before the range and ends inside it is a request in the range. For a
  correction the work date is compared: a request about a single day is in range when that day is.
  Both are applied by the database — as `startDate`/`endDate` bounds on the application, and as a
  `workDate` bound on the joined record (§2.1).

An unknown `type` or an unknown `status` is `400` with the field that failed; a repeated parameter
is `400` as well, from the shared list-query parser.

## 3. One request

```
GET /api/v1/ess/requests/leave/01a0a1e0-0000-7000-8000-000000000001
GET /api/v1/ess/requests/correction/01a0a1e0-0000-7000-8000-000000000002
```

The detail is the list item plus what a list has no room for:

- **Leave** — `isRetrospective`, `contactDuringLeave`, `decisionComment`, `withdrawnAt`,
  `cancelledAt`, `cancellationReason`, `days[]` (`date`, `portion`, `days`, `isWorkingDay`),
  `history[]` (`fromStatus`, `toStatus`, `note`, `occurredAt`), and `approval.steps[]`.
- **Correction** — `reviewComment`, `appliedAt`.

A request that belongs to another employee is `404`, exactly like one that does not exist. The
self-service surface must not confirm that an identifier is real; `403` would say that it is.

An unknown `:type` is `400` (`must be one of: leave, correction`) and is checked before any query.

## 4. Status vocabularies

The two modules were built separately and their statuses mean different things, so the API keeps
both and the client labels them separately. There is no shared "request status".

| Module | Codes |
| --- | --- |
| Leave (`LeaveApplicationStatus`) | `DRAFT`, `SUBMITTED`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `CANCELLED`, `WITHDRAWN` |
| Correction (`CorrectionStatus`) | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED` |

`PENDING` on a correction and `PENDING_APPROVAL` on a leave application are both "waiting", and
collapsing them into one word would erase the difference the two modules rely on: a leave
application waits in a workflow, a correction waits for a reviewer to look at a day. The screens
show the module's own wording and a `type` label beside it, so the reader knows which vocabulary
they are reading.

A status the client does not recognise is displayed exactly as it arrived rather than folded into a
neighbouring one.

## 5. Approval progress, without names

`approval` is derived by `src/ess/approvalProgress.js` from `core_approval_request`,
`core_approval_workflow_step` and `core_approval_action`:

```json
{
  "status": "PENDING",
  "currentStep": { "sequence": 1, "name": "Department head review" },
  "stepsDone": 0,
  "stepsTotal": 2,
  "steps": [
    { "sequence": 1, "name": "Department head review", "state": "current", "approvals": 0, "required": 1 },
    { "sequence": 2, "name": "HR confirmation", "state": "pending", "approvals": 0, "required": 2 }
  ]
}
```

The steps are named, counted and ordered. **Nobody is named.** No approver account id, user id,
display name or role appears anywhere in the payload — the requester needs to know how far the
request has moved, not who is holding it, and an employee who could read the name of a reviewer
could infer a great deal about a workflow they are not part of. `verify no approver identity` is a
test, not a review note.

Step states are derived, never stored: `approved`, `rejected`, `changes-requested`, `current`,
`pending`, `not-reached`. An optional step the engine skipped because nobody could act on it leaves
no row of its own and appears as `approved`; that limitation is recorded in §9 rather than guessed
around.

A request with no workflow reports `approval: null`, and the screen shows no approval section at
all. A correction is reviewed directly: `approval` is always `null` for one.

## 6. Withdrawing and cancelling

This milestone adds reads. The writes are the ones that already existed, called by the screen
directly:

| Request | Route | Rule |
| --- | --- | --- |
| Leave | `POST /leave/me/requests/:id/withdraw` | `WITHDRAWABLE_STATUSES` = `DRAFT`, `PENDING_APPROVAL` |
| Correction | `POST /attendance/me/corrections/:id/cancel` | `CANCELLABLE_STATUSES` = `PENDING` |

`canWithdraw` in the list is computed from those same two constants, imported from the services that
enforce them. There is no third list of withdrawable statuses: if the rule changes in the leave
module, the flag changes with it, and a test asserts the flag and the constant agree.

A terminated employment can read both lists and withdraw nothing: the module's own write guard
refuses it. The screens say so instead of offering a button that would fail.

## 7. My Documents

```
GET /api/v1/ess/documents?status=VERIFIED&page=1&pageSize=20
```

```json
{
  "documents": [
    {
      "documentType": { "code": "PASSPORT", "name": "Passport", "isMandatory": true },
      "reference": "P1234567",
      "issueDate": "2021-04-02",
      "expiryDate": "2031-04-01",
      "status": "VERIFIED",
      "verifiedAt": "2026-11-03T10:15:00.000Z",
      "rejectionReason": null,
      "isConfidential": false,
      "file": { "name": "passport-scan.pdf", "mimeType": "application/pdf", "sizeBytes": 240118 }
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 1, "totalPages": 1, "hasNextPage": false, "hasPreviousPage": false }
}
```

The payload is a short allowlist, short on purpose:

- **No storage details.** `storageKey`, `storageProvider`, the checksum and the attachment id stay on
  the server. A storage key is a capability in most providers, and a checksum of a personal document
  is a fingerprint of it.
- **No verifier identity.** `verifiedAt` says when a document was checked; `verifiedByUserId` is
  another person's account.
- **No download.** There is no attachment read route in this repository — no storage provider is
  configured and no signed-URL service exists — so the payload offers no URL that would not work.
- **Soft deletes are respected.** A soft-deleted document is not listed; a soft-deleted attachment
  is reported as `file: null`, which is what the column means: the file was withdrawn and the
  document row remains.

Ordering is `createdAt` descending, then id. Paging is done by the database here (only one table),
so there is no merge window. `status` is checked against `DocumentStatus`; an unknown code is `400`.

## 8. The screens

| Path | Screen |
| --- | --- |
| `/employee/requests` | My Requests: filters (type, status, from, to), the merged list, pagination, withdraw |
| `/employee/requests/:type/:id` | One request: details, approval steps, leave days, status history, withdraw |
| `/employee/documents` | My Documents: status filter, the list, pagination |

The detail path carries the key the list returned. It is not an employee identifier, and the server
answers `404` for a request the caller does not own — a stale or forwarded link shows a "not found"
panel, not somebody else's request.

Withdrawing is offered only where `canWithdraw` is true, and only while the employment is not
terminated. The button calls the module route; the screen reloads afterwards, so what is displayed
is what the server now holds.

There is no download control on a document, because there is no endpoint to call. Saying what is on
file is more useful than a button that fails.

Employees reach both screens from the dashboard cards, in the same way as the other self-service
screens.

## 9. Verification status and limitations

- Server: `npm test` — **1034 tests pass**, including 25 for requests, 11 for documents and 16 for
  the boundedness of the request list.
- Client: `npm test` — **87 tests pass**, including 18 for the models and calls these screens use.
- `npm run lint` and `npm run build` are clean; `npm run check` and `prisma validate` in the server
  pass.
- **Nothing has been run against PostgreSQL.** The tests drive the services over the in-memory fake
  database, which stores rows and answers `where`/`select`/`orderBy`. No constraint, index, lock or
  query plan is exercised: the statements are the same shape as production, and their cost is not.
- The merge reads `skip + pageSize` rows from each source per request, so a deep page costs more
  than a shallow one; `MAX_MERGE_WINDOW` bounds how deep that goes, and nothing optimises it.
- The fake can now resolve a to-one relation filter (§2.1) by looking the related row up by id. It
  stores rows without relations, so a relation *select* is still unsupported and the services read
  leave types, approval steps and attachments with their own statements rather than through
  `include`. That is a faithful shape for Prisma too, but it has not been compared against a real
  client.

### 9.1 Where the correction query still costs more than it must

The rewrite removes the unbounded read: no attendance row ever leaves the database for this list,
and what is returned is limited by `take`. What it cannot remove from JavaScript is the *plan*,
which the indexes decide, and that plan has not been measured against data.

The statement Prisma will issue is, in shape:

```sql
SELECT ... FROM att_attendance_correction
WHERE attendance_record_id IN (
        SELECT id FROM att_attendance_record
        WHERE employee_id = $1 AND work_date BETWEEN $2 AND $3)
  AND status = $4
ORDER BY created_at DESC, id DESC
LIMIT $5
```

The indexes that serve it are already declared:

| Index | Serves |
| --- | --- |
| `att_attendance_record` `UNIQUE (employee_id, work_date)` | the employee scope and the work-date range, in one range scan |
| `att_attendance_correction (attendance_record_id)` | the join from a record to its corrections |
| `att_attendance_correction (status, created_at)` | a status-filtered list |

So the plan is index-driven rather than a scan of either table, and the rows it examines are the
employee's own records and their corrections — not the table. What it cannot avoid is a **sort**:
neither index provides `created_at DESC, id DESC` for the joined result, so PostgreSQL sorts the
employee's corrections before applying `LIMIT`.

The smallest change that would remove the sort is one index, still **proposed and not written** — a
migration was out of scope for this task:

```prisma
// prisma/schema.prisma — model AttendanceCorrection
@@index([attendanceRecordId, createdAt])
```

It replaces the single-column `attendanceRecordId` index (same leading column, so the existing
look-ups keep their index), and lets each record's corrections be read in creation order, which
turns the global sort into a merge of short sorted runs. It is an optimisation, not a requirement:
correctness, ownership and the bound on rows returned do not depend on it.

If a stricter bound is ever needed — a plan whose cost does not grow with the employee's tenure at
all — the change is structural rather than an index: carry `employee_id` on
`att_attendance_correction` (denormalised from the record, kept in step by the write path) and index
`(employee_id, created_at DESC, id DESC)`. That buys an index-only walk of exactly the page, at the
price of a second place where ownership is recorded, which is why it is not proposed here.
- An optional approval step skipped by the engine has no row and is reported as `approved` (§5).
- `GET /ess/documents` reports `total` and pages by `createdAt`; it does not detect a document whose
  type is inactive, and it does not compute "expiring soon" — both belong to a reminder feature that
  does not exist yet.

## 10. Tests

Server (`server/test/essRequests.test.js`, `server/test/essDocuments.test.js`,
`server/test/essRequestsBoundedness.test.js`):

- an unauthenticated caller is refused before any read;
- the merged list carries both sources newest first;
- each request keeps its own module status and reference;
- an approver's identity never appears in an answer;
- one employee never sees another employee's requests or documents, including through an
  `employeeId` in the query string;
- a status filter applies only to the vocabulary that defines it;
- the range filter matches by overlap for leave and by work date for corrections;
- pagination walks the merged list without repeating or skipping a row, and a page beyond the window
  is refused before any query runs;
- an unknown type or status is a validation error;
- a leave detail reports days, timeline and approval steps; an approved leave shows completed steps;
- a correction detail reports its request, decision and work date;
- another employee's request is `404`, never `403`;
- the surface offers no write route, and reading writes no audit row;
- a terminated employee can still read both lists;
- `canWithdraw` is the constant the withdraw path enforces;
- document payloads carry no storage key, provider, checksum, attachment id or verifier;
- a withdrawn file is reported as no file, and an unresolvable type as no type;
- a page reads one attendance record per correction on it, not one per row of history;
- the rows a call reads do not grow when the seeded history grows from ten records to six hundred;
- a leave-only read issues no attendance query at all;
- ownership, the work-date range and the status are on the correction `where`, and the page read is
  limited by `take`;
- **regression**: no attendance read is issued without an `id` filter, so the unbounded scan cannot
  come back unnoticed — reverting to it fails seven of the sixteen tests in that file;
- twelve requests written in the same millisecond walk four pages with no repeat and no gap, and a
  second read of a page returns the same rows;
- a page past the end is empty and reports its position;
- the list item's key set is unchanged for both kinds, and `canWithdraw` still equals the cancel
  path's constant.

Client (`client/test/requestsAndDocuments.test.js`): the calls each screen makes, the merge, the two
vocabularies, the detail model, the document model, pagination and the detail path.

## 11. Known gaps

- No notification when a request is decided: the screens show what the server holds when they are
  opened.
- No bulk withdrawal, and no reason field in the UI for a withdrawal, though the leave route accepts
  one.
- No document upload: ESS-05 is a read surface only, and no upload route exists.
- The merged list cannot be sorted by anything but creation time.
- The correction query's plan has not been measured against PostgreSQL, and the index that would
  remove its sort is proposed but not applied (§9.1).
