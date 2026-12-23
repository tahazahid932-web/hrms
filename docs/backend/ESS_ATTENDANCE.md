# Employee attendance self-service (ESS-03)

The second employee self-service feature: an authenticated employee records their own attendance,
reads back what the server holds, sees the shift and calendar that apply to them, and asks for a
correction when a punch is wrong.

The rule is unchanged from ESS-02 and ESS-02.1: **the employee is resolved from the session, never
from the request.** No route in this document accepts an employee identifier, so there is no value a
client could substitute to reach another employee's record or another branch's calendar.

ESS-03 adds no attendance business logic. Check-in, check-out, derivation, the correction lifecycle,
approval and audit are A7's, and they are called exactly as they were. What this milestone adds is
one read-only endpoint (the employee's own schedule) and the screens that use the existing ones.

Status: **complete in code** — server changes, client screens, tests and this document. The server
suite (982 tests) and the client suite (68 tests) pass; the client lints and builds clean; the Prisma
schema validates. Nothing has been run against PostgreSQL (§12).

---

## 1. The endpoints

All of them live under `/api/v1/attendance`, mounted behind the session guard and the
password-change guard. `/me/...` routes use `requireOwnEmployee`; the write routes use its `write`
mode, which refuses a terminated employment (ESS-02.1/D2).

| Method | Path | Guard | Status |
| --- | --- | --- | --- |
| `GET` | `/me?from=&to=` | `requireOwnEmployee()` | A7.3, reused |
| `POST` | `/me/check-in` | `requireOwnEmployee({ write: true })` | A7.3, reused |
| `POST` | `/me/check-out` | `requireOwnEmployee({ write: true })` | A7.3, reused |
| `GET` | `/me/corrections?status=` | `requireOwnEmployee()` | A7.4, reused |
| `POST` | `/me/corrections` | `requireOwnEmployee({ write: true })` | A7.4, reused |
| `POST` | `/me/corrections/:id/cancel` | `requireOwnEmployee({ write: true })` | A7.4, reused |
| `GET` | `/me/schedule?from=&to=` | `requireOwnEmployee()` | **new, read-only (ESS-03)** |

The new route is registered next to the other `me` literals, before `/:id`, so `schedule` can never
be captured as a record identifier. It has no write counterpart: an employee cannot assign
themselves a shift, change a working day or add a holiday, because no such route exists for anyone
except the administrator (`PATCH /schedule-assignments/:id`, `POST/PATCH /holidays`, both behind
`shift.update` / `schedule.assign`).

Two existing payloads changed additively, and nothing was removed:

- `GET /me` — each record may now carry a `shift: { name }`, and `today.plan.shift` carries
  `startTime` / `endTime` as `HH:MM` wall clocks. The employee needs the shift to read their own
  history, and a wall clock is what a shift is configured with.
- `GET /me/corrections` — `reviewedByUserId` is no longer returned (§7).

## 2. Check-in and check-out

```
POST /api/v1/attendance/me/check-in      (empty body)
POST /api/v1/attendance/me/check-out     (empty body)
```

Both return `{ success: true, data: { record, plan } }`, `201` and `200` respectively. `record` is
the attendance row the server derived; `plan` is the day's resolved schedule (§5).

The contract the screens depend on:

- **The time is the server's.** The service stamps `clock()` inside the transaction. There is no
  field to send a time, and the validator refuses unknown body fields, so a browser cannot choose or
  move the authoritative timestamp.
- **The employee is the session's.** `req.selfEmployee` comes from `requireOwnEmployee`, which reads
  `req.auth.user.id`. A body or query `employeeId` is not read by anything on this path.
- **The rules are the service's.** Two concurrent check-ins cannot both find "no open record"
  (`SELECT … FOR UPDATE` on `hr_employee`, then the state is re-read under the lock); a second
  check-in returns `409 A check-in is already open for this employee`; a check-out with no open
  session returns `409 No open check-in exists for this employee`; a check-out at or before the
  recorded check-in is refused. The screen never decides any of this — it offers a button from the
  shape of today's record and displays the server's answer.
- **A punch is three writes in one transaction** — the clock event, the derived record and the audit
  row — so a failed audit rolls the record back.

The screen disables both buttons while a request is in flight, and `useEssAction` holds a
synchronous one-at-a-time gate behind them, so a double click sends one punch (§10).

## 3. Today, and the history

```
GET /api/v1/attendance/me?from=YYYY-MM-DD&to=YYYY-MM-DD
```

```json
{
  "success": true,
  "data": [ { "id", "workDate", "status", "firstClockInAt", "lastClockOutAt",
              "workedMinutes", "lateMinutes", "isCorrected", "shift": { "name" } } ],
  "from": "2026-11-21",
  "to": "2026-12-21",
  "today": { "workDate": "2026-12-21", "plan": { "...": "§5" }, "record": { "...": "or null" } }
}
```

`today` is part of this read on purpose: the self-service screen needs the day it is about to punch
into, and asking for it separately would allow two answers that disagree across midnight.

**History is a range, not a page.** The endpoint returns every record between `from` and `to`,
newest first. Server-side pagination is not offered here — `GET /attendance/me` is the approved A7
shape and it has none — so the range *is* the bound:

- both ends omitted → the last 30 days (`DEFAULT_HISTORY_DAYS`);
- one end omitted → the missing end defaults as above;
- a range longer than 366 days (`MAX_REPORT_RANGE_DAYS`), or one whose `from` is after its `to`, or a
  value that is not a real calendar date → `400`.

So the largest possible response is one row per day for a year, which is the same bound the reporting
routes use. The screen offers a `from`/`to` filter with the default window and renders the rows it
gets, with a line naming the range the server actually used.

**A missing record is not an absence.** Nothing in this payload turns silence into a status: a day
with no row simply has no row. `ABSENT` exists only where finalization wrote it (§8).

## 4. Reading one day

The client turns `today` into one state, from the record if there is one and the plan if there is
not, in this order:

| Condition | State shown |
| --- | --- |
| record with a punch pair, checked in and not out | `checked-in` — "You are checked in" |
| record with a punch pair, both | `checked-out` — the derived status (`PRESENT`, `LATE`, `HALF_DAY`) |
| record with no usable pair | `incomplete` — one punch is missing |
| record with status `ABSENT` | `absent` — "finalised as an absence by your administrator" |
| record with status `WEEKLY_OFF` / `HOLIDAY` | the same, as a rest day |
| no record, plan says holiday | `holiday` |
| no record, plan says weekly off | `weekly-off` |
| no record, plan says not scheduled | `unscheduled` — no working day, and not an absence |
| no record, plan says scheduled | `not-started` — "Not checked in yet" |
| no plan at all | `no-plan` — nothing is claimed about the day |

Both buttons are always rendered and each is enabled or disabled from the record alone
(`canCheckIn` / `canCheckOut` in `attendanceViewModel.js`): check-in when there is no check-in yet,
check-out when there is an open session, neither once the day is closed. That is a statement about
the form, not about validity — an employee on a weekly off still has an enabled button, because the
backend, not the browser, decides whether the punch is allowed. A disabled button never stands
alone: the state line above it says why ("You have checked out for today.", "Your employment has
ended, so attendance cannot be recorded.").

## 5. The schedule (new endpoint)

```
GET /api/v1/attendance/me/schedule?from=YYYY-MM-DD&to=YYYY-MM-DD
```

```json
{
  "success": true,
  "from": "2026-12-21",
  "to": "2027-01-04",
  "today": "2026-12-21",
  "assignment": {
    "effectiveFrom": "2026-01-01",
    "effectiveTo": null,
    "workSchedule": { "code": "STANDARD", "name": "Standard week" },
    "days": [ { "dayOfWeek": 1, "isWorkingDay": true,
                "shift": { "code", "name", "startTime": "09:00", "endTime": "17:30",
                           "crossesMidnight": false, "breakMinutes": 60, "graceMinutes": 10 } } ]
  },
  "days": [ { "workDate", "scheduled", "isHoliday", "isWeeklyOff", "reason",
              "shift": { "...": "or null" }, "scheduledStart", "scheduledEnd", "windowMinutes" } ],
  "holidays": [ { "name": "Year end", "holidayDate": "2026-12-25",
                  "holidayType": "PUBLIC", "isRecurringAnnually": false } ]
}
```

- **`assignment`** is the schedule assignment in force on `from` (effective-dated: it started on or
  before that date and has not ended), with the weekly pattern it points at. A pattern row whose
  shift is missing or no longer active shows `shift: null`, exactly as the resolver would treat it.
  No assignment means `assignment: null` — an unscheduled employee, never an absent one.
- **`days`** is `resolveDayPlan` per date — the same function that decides today's plan for the
  punch flow and for absence finalization. Where the pattern and the per-date answer disagree, the
  per-date answer is the one shown, because it is the one the service acts on.
- **`holidays`** is the calendar that applies to this employee: the holidays with no branch plus the
  ones pinned to their own branch. It carries no id and no branch, so there is nothing to use as an
  identifier and nothing from another branch to read.
- The window is short by construction: `from` defaults to the business date, `to` to fourteen days
  after it (fifteen dates), and a caller may ask for a span of at most 31 days
  (`MAX_SCHEDULE_DAYS`). This is one plan resolution per date, the same loop absence finalization
  runs over a bounded range; asking for a year of dates one at a time is refused in both directions,
  including when only one end is given.

Two rules were extracted so the two callers cannot drift apart: `findAssignment` and
`holidayApplicability` in `src/attendance/schedulePlan.js`. `resolveDayPlan` now uses both, so
"which assignment am I on" and "is this date a holiday for me" have one definition each.

## 6. Holidays and weekly offs

Both come from the same resolution the punch flow uses:

- **weekly off** — the assignment's pattern has no row for that weekday, or the row says it is not a
  working day. Saturday and Sunday in the seeded example.
- **holiday** — a row in `org_holiday` on that date, active, with `branch_id` either null or the
  employee's own branch.

A holiday is an independent fact about the day, not a replacement for it: a holiday that falls on a
Friday still describes the shift the employee was rostered on, and the API returns both
(`isHoliday: true` and the shift). A day that is both a holiday and a weekly off reports
`isWeeklyOff: true` and `isHoliday: true`.

Applicability is established from the existing `hr_employee.branch_id` relationship, which the
employee row already carries. When an employee has no branch, the rule still holds: the global
calendar applies and a branch-pinned holiday does not.

**Leave is not integrated.** There is no leave-aware attendance status in the approved enum, and the
attendance services never read a leave table. An employee whose leave was approved but who has no
attendance record therefore sees `not-started` or `unscheduled` for that day, not "on leave". This is
a limitation of the existing integration, not something ESS-03 could infer — showing a leave state
would mean inventing one (§12).

## 7. Corrections

```
GET  /api/v1/attendance/me/corrections?status=PENDING|APPROVED|REJECTED|CANCELLED
POST /api/v1/attendance/me/corrections
POST /api/v1/attendance/me/corrections/:id/cancel
```

Request body for the POST — the approved A7.4 contract, all but `workDate` and `reason` optional:

```json
{
  "workDate": "2026-12-21",
  "requestedStatus": "PRESENT",
  "requestedClockIn": "2026-12-21T09:00:00.000Z",
  "requestedClockOut": "2026-12-21T17:30:00.000Z",
  "reason": "I forgot to check out before leaving the office."
}
```

- `workDate` must be a real calendar date inside the correction window (30 days by default,
  `ATTENDANCE_CORRECTION_WINDOW_DAYS`), and the day must already have an attendance record — a
  correction corrects, it does not create. A day with no record is `404 Attendance record not found`.
- `reason` is required, 10–500 characters.
- At least one of `requestedStatus` / `requestedClockIn` / `requestedClockOut` must be present; a
  request that names only nulls is refused. `requestedStatus` may only be `PRESENT`, `LATE`,
  `HALF_DAY` or `MISSING_PUNCH` — absence, holiday and weekly off are facts, not requests.
- The timestamps must carry a timezone. The screen builds them from the entered date and wall clock
  in the browser's timezone and sends the resulting instant (§12).

The lifecycle is A7's and is untouched: `PENDING → APPROVED | REJECTED | CANCELLED`, `APPROVED`
always carries `appliedAt`, and approval applies the change to the record in the same transaction.
An employee may withdraw their own request while it is `PENDING`; a decided request is `409`, and
another employee's request is `404` (not `403`, so the id cannot be probed).

The self-service list drops `reviewedByUserId`. The requester needs the decision, the comment and the
dates; another person's account identifier is not theirs to read. `reviewedAt`, `reviewComment` and
`appliedAt` stay, so the approval progress is visible without naming the approver.

There is no route that edits a record directly, and the screen offers none: the only way an employee
changes a record is by asking, and the only way the change is applied is an approver's decision.

## 8. The statuses

The seven approved statuses are displayed with these labels, and no other code is invented:

| Code | Label | Meaning |
| --- | --- | --- |
| `PRESENT` | Present | Two punches covering at least the expected day |
| `LATE` | Late | Two punches, first one after the shift start plus grace |
| `HALF_DAY` | Half day | Worked less than the half-day threshold (BD-05) |
| `MISSING_PUNCH` | Missing punch | Exactly one punch; never absence (BD-03) |
| `ABSENT` | Absent | Written only by absence finalization (BD-24) |
| `WEEKLY_OFF` | Weekly off | Written by finalization for a non-working day |
| `HOLIDAY` | Holiday | Written by finalization for a holiday |

A code the client does not recognise is shown as it arrived rather than folded into one of these.

## 9. The screens

Three new pages under `/employee`, plus today's card on the existing dashboard. They link only to
each other and to the dashboard, and a client test fails if any of them mentions `/admin` or
`/employees`.

| Path | Screen | Reads |
| --- | --- | --- |
| `/employee/dashboard` | Employee dashboard | `/ess/context`, `/attendance/me` |
| `/employee/attendance` | My attendance — today's card, check in/out, history, range filter | `/attendance/me` |
| `/employee/schedule` | My schedule — assignment, weekly pattern, days, holidays | `/attendance/me/schedule` |
| `/employee/corrections` | Corrections — request form, own requests, withdraw | `/attendance/me/corrections` |
| `/employee/profile` | My profile (ESS-02, unchanged) | `/ess/profile` |

Files: `src/api/attendance.js`, `src/ess/attendanceViewModel.js`, `src/hooks/useEssAction.js`,
`src/hooks/useSelfEmployment.js`, `src/modules/ess/{AttendanceUi,EmployeeAttendancePage,
EmployeeSchedulePage,EmployeeCorrectionsPage}.jsx`, with styles appended to `src/styles/ess.css`
using the existing tokens only.

Every screen derives what it shows through the view model, so a `null` field produces no row and a
section with no rows shows an explicit empty state. Nothing is hardcoded and no figures are invented:
a test asserts that a different response renders different values.

## 10. Security and authorization

Every route in §1 is behind the session guard and the password-change guard, and resolves the
employee with `requireOwnEmployee` — one live `hr_employee` row owned by `req.auth.user.id`. An
account with no link gets the same bare `403` as everywhere else.

The employee cannot:

- **select a record by identifier.** There is no id in any path, and a body or query `employeeId` is
  not read. A test sends `?employeeId=<other>` to `/me` and gets the caller's own records back.
- **choose a timestamp.** The check-in and check-out bodies are empty and the server stamps the time.
  A test posts `occurredAt`, `firstClockInAt` and `employeeId` and asserts the stored record is the
  caller's, with the clock's time.
- **edit a record.** There is no such route; a correction is a request that an approver decides.
- **change their shift or schedule, or add a holiday.** No self-service route exists for either, and
  `/me/schedule` is a `GET`.
- **finalize an absence.** `POST /finalization` requires `attendance.update`.
- **approve a correction.** `approve` and `reject` require `attendance.approve`, and the service
  refuses a reviewer reviewing their own case in any event.
- **reach an administrative route.** `/attendance`, `/attendance/:id`,
  `/attendance/employees/:employeeId`, `/attendance/summary`, `/attendance/finalization`,
  `/attendance/corrections` and `/attendance/:id/corrections` all require a permission the employee
  role does not hold.

Direct object references were swept: the only identifiers an employee can send are a correction id
(re-checked against the resolved employee, `404` when it is not theirs) and a date. Both `from` and
`to` are validated as calendar dates and bounded, and the schedule window is bounded in both
directions including when one end is omitted.

## 11. Termination restrictions

An employee whose employment has ended keeps every read in §1 and loses every write, through the
ESS-02.1 guard on the three write routes: the check-in, check-out, correction request and correction
cancel are all `409` once the record is inactive, the status is terminal or the termination date has
arrived. A test terminates an employee between filing and withdrawing a correction and asserts both
the refusal and that the pending request survives for an administrator to decide.

The screens reflect it without pretending to enforce it. Each attendance screen reads
`GET /ess/context` through `useSelfEmployment` and, when `employmentStatus.isTerminal` is true,
disables the punch buttons, hides the correction form and the withdraw buttons, and says why. The
server refuses the same writes whether or not a screen remembered to.

## 12. Verification status and PostgreSQL limitations

Confirmed against the in-memory fake, through the real router, guards and services:

- check-in, check-out, duplicate check-in, orphan check-out, and the audit and clock-event rows they
  write;
- the terminated, inactive and unresolvable-status refusals on the write routes, and the same
  employee reading all three self-service endpoints successfully;
- history isolation, range validation, the default window, and an `employeeId` in the query string
  selecting nothing;
- the schedule: assignment, weekly pattern, per-day resolution, holiday applicability, another
  branch's calendar and another employee's assignment being invisible, and the window bounds;
- corrections: request, list, withdraw, another employee's request, a decided request, the approval
  path applying the change, and the approver identifier being absent from the payload;
- the administrative list still scoped, paginated and `403` without a grant.

Not verified, because no migrated database has ever run them (a PostgreSQL 16 server now exists,
but the schema has not been applied):

- the real `att_schedule_assignment` exclusion constraint and the effective-dated lookup under
  concurrency;
- the `att_attendance_record` CHECK constraints that tie a status to its punch count — the fake does
  not simulate them, so an approval that would violate one on PostgreSQL is not caught here;
- `org_holiday` uniqueness per branch and date, and how the date column round-trips through the
  driver;
- `SELECT … FOR UPDATE` serialising two simultaneous punches. The fake cannot interleave two
  transactions, so the lock remains a PostgreSQL-only guarantee;
- the browser flow against a live API. The three screens *were* exercised in a browser against a
  stub API that reproduces these routes and the envelope: the checked-in card, a successful
  check-out with its confirmation surviving the reload of the range, a failed punch rendering the
  server's message, the history range filter re-querying with `from`/`to`, the correction form's
  validation and an approved request showing its decision without an approver identity, and the
  leaver variant of all three screens. What that cannot show is the real `GET /api/v1/attendance/me`
  answering, which needs PostgreSQL.

No migration was applied and no database was deployed.

## 13. Tests

Server, `test/attendanceSelfService.test.js`, 24 tests (part of the 982-test suite): the checks
listed in §12, half of them over HTTP through `withServer`.

Client, `test/attendance.test.js`, 33 tests (part of the 69-test suite): the API calls and their
query strings, the absence of an employee identifier, the refused-punch message, today's ten states,
history rows and the missing duration on an incomplete record, the schedule and holiday projections,
the correction lifecycle and its `canCancel` condition, the approver identifier never being
rendered, the form's validation and timestamp conversion, formatting, the route table, the read-only
behaviour of the three screens, the one-at-a-time gate behind the punch buttons, and a check that
every hook a screen calls is imported from `react` — the build does not resolve free identifiers, so
that check is what caught a missing `useState` during this milestone.

## 14. Known gaps

- **No server-side pagination on the history.** The range is the bound (§3). If the history grows
  past a year of rows, this needs a paginated read in the A7 style, not a bigger range.
- **The history does not say which days had no record.** It lists records; a range with gaps shows
  them as gaps. Filling the gaps would mean deciding what a missing day *was*, which §6 will not do
  without leave integration.
- **Leave is not visible in attendance** (§6), and neither are approved leave days in the schedule.
- **The correction form converts times with the browser's timezone.** An employee whose device is in
  another timezone from the business timezone should not use the time fields; the status field and
  the reason are unaffected. Fixing it properly needs the business timezone to reach the client and a
  zone-aware conversion, which is a dependency this milestone did not take.
- **No notification** when a correction is decided; the employee sees the new status on their next
  visit.
- **No month view, no export, no summary tiles.** The screen shows the records the API returns.
- **The `GET /me` payload now includes a shift name and wall-clock times.** Both are additive, but a
  client that deep-equals a record would need updating; nothing in the repository does.
