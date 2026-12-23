# Employee self-service context and profile (ESS-02)

The first real employee self-service feature: an authenticated employee opens their dashboard, sees
their own employment context, and reads their own profile.

The rule that shapes this document: **the employee is resolved from the session, never from the
request.** Neither endpoint takes an identifier — not in the path, not in the query string, not in a
body — so there is no value a client could substitute to reach another employee's record. The
authority is ownership of the `hr_employee` row, not an RBAC grant, because a provisioned employee
account holds no role at all (ESS-00).

ESS-02 status: **complete in code** — service, controller, routes, guard reuse, client API module,
view models, dashboard and profile screens, tests and this document. The server suite (936 tests)
and the client suite (36 tests) pass; the client lints and builds clean. Nothing has been run
against PostgreSQL: every read is verified against the in-memory fake, and the browser flow was
exercised against a stub API (§10).

ESS-02.1 (decision D2, self-service write protection) is complete in code as well, and is recorded
from §12: the guard that refuses a terminated employee's writes, the audit of every self-service
route, and 22 tests (the server suite is now 958). No route, payload or screen changed in ESS-02.1
except the guards on eight existing write routes.

---

## 1. The endpoints

Both live under `/api/v1/ess`, mounted behind the session guard and the password-change guard like
every other business route.

| Route | Guard | Purpose |
| --- | --- | --- |
| `GET /context` | session + `requireOwnEmployee()` | The signed-in employee's identity, employment summary and account facts |
| `GET /profile` | session + `requireOwnEmployee()` | The signed-in employee's own profile, addresses and emergency contacts |

There is no `/:id` route and no write route. A request for `/ess/profile/:id` is a `404`, and so is
`POST /ess/profile`: the surface only ever describes the caller, and ESS-02 changes nothing.

`requireOwnEmployee()` is the guard written in milestone A7, used unchanged. It reads
`req.auth.user.id` — which only the session middleware writes — resolves the caller's single live
employee row, and stores it in `req.selfEmployee`. The service receives that row and re-reads it by
id; it never resolves an employee from anything the client sent.

## 2. Why ownership instead of a permission

An employee account is provisioned without roles (ESS-00), so `requirePermission('employee.read')`
would refuse every real employee. It would also be the wrong question: an employee may read their
own record and no other, and RBAC has no vocabulary for "this row and not that one". Ownership is
the rule, it is decided in one place, and it fails closed:

| Session resolves to | Result |
| --- | --- |
| Exactly one live employee | `200` |
| No employee row | `403 Forbidden` |
| More than one live employee | `403 Forbidden` — the duplicate is a data defect, not a choice |
| A soft-deleted employee row | `403 Forbidden` |
| An employee row deleted after the guard | `404 Employee record not found` |

Every refusal returns the same `{"success":false,"message":"Forbidden"}`. The reason
(`NOT_LINKED`, `AMBIGUOUS`, `DELETED`) is written to the server log only, so a caller cannot learn
from the response whether an employee row exists but belongs to someone else.

## 3. What `/context` returns

```json
{
  "success": true,
  "data": {
    "employee": {
      "employeeNumber": "EMP-0001",
      "displayName": "Ada Lovelace",
      "firstName": "Ada",
      "lastName": "Lovelace",
      "preferredName": null,
      "employmentStatus": { "code": "ACTIVE", "name": "Active", "statusCategory": "ACTIVE", "isTerminal": false },
      "branch": { "code": "HQ", "name": "Headquarters" },
      "department": { "code": "ENG", "name": "Engineering" },
      "designation": { "code": "DES-ENG", "title": "Platform Engineer" },
      "employmentStartDate": "2026-01-05T00:00:00.000Z",
      "terminationDate": null,
      "isActive": true
    },
    "account": { "accountType": "EMPLOYEE", "mustChangePassword": false }
  }
}
```

`displayName` is the preferred name when one is recorded, otherwise the first and last name,
otherwise the employee number. It is computed once on the server so the client cannot invent a
different one.

`designation.title` is the position's own title when it has an override, otherwise the title of the
designation the position was created from. When neither exists the field is `null` rather than a
guess.

`account` repeats the two account facts the client already receives from `/auth/me`. It is
informational: it grants nothing, and no screen makes a decision from it. The employment context is
what the dashboard renders; the account facts let it say "signed in as" without a second request.

The context is deliberately narrow. It carries no addresses, no emergency contacts, no date of
birth, no personal contact details and no HR-only field, because the dashboard does not show them
and a response should not carry data a screen does not need.

## 4. What `/profile` returns

```json
{
  "success": true,
  "data": {
    "identity": {
      "employeeNumber": "EMP-0001",
      "displayName": "Ada Lovelace",
      "name": { "firstName": "Ada", "middleName": null, "lastName": "Lovelace", "preferredName": null },
      "dateOfBirth": "1990-01-01T00:00:00.000Z",
      "gender": "FEMALE",
      "maritalStatus": null,
      "nationality": "British"
    },
    "contact": {
      "workEmail": "ada@example.com",
      "workPhone": null,
      "personalEmail": "ada.personal@example.com",
      "personalPhone": "+44 7700 900000"
    },
    "employment": {
      "branch": { "code": "HQ", "name": "Headquarters" },
      "department": { "code": "ENG", "name": "Engineering" },
      "designation": { "code": "DES-ENG", "title": "Platform Engineer" },
      "employmentType": { "code": "PERMANENT", "name": "Permanent" },
      "employmentStatus": { "code": "ACTIVE", "name": "Active", "statusCategory": "ACTIVE", "isTerminal": false },
      "employeeCategory": "OFFICE",
      "hireDate": "2026-01-05T00:00:00.000Z",
      "confirmationDate": null,
      "terminationDate": null,
      "isActive": true
    },
    "addresses": [
      {
        "addressType": "PERMANENT",
        "addressLine1": "12 Analytical Engine Way",
        "addressLine2": null,
        "city": "London",
        "state": null,
        "postalCode": "N1 9GU",
        "country": "United Kingdom",
        "isPrimary": true
      }
    ],
    "emergencyContacts": [
      {
        "fullName": "Charles Babbage",
        "relationship": "Colleague",
        "phone": "+44 20 7946 0000",
        "alternatePhone": null,
        "email": null,
        "isPrimary": true
      }
    ]
  }
}
```

Addresses are the employee's own `hr_employee_address` rows and emergency contacts their own
`hr_employee_emergency_contact` rows, read with `where: { employeeId }` on the id the guard
resolved. The primary row is listed first in each collection. An employee with no rows gets `[]`,
never a placeholder.

Employment fields are owned by the lifecycle workflows (D-18/D-19). This phase adds no route that
changes them, so the profile screen has no edit control and the server has nothing to guard: the
values are read-only because nothing can write them.

## 5. What is deliberately not returned

Two rules, both enforced by the select rather than by a later filter.

**The read does not load what it will not return.** The employee select omits `userId`,
`managerEmployeeId`, `terminationReason`, `photoAttachmentId`, `establishmentType`, `deletedAt` and
the timestamps. A column that is never loaded cannot be leaked by a later change to the response.

**No identifier leaves the response.** Reference data is projected to `{ code, name }` or
`{ code, title }`; addresses and emergency contacts are projected to their own fields. The payload
therefore contains no UUID at all, and there is nothing in it that a client could try to send back
as an input. The server suite asserts this with a regular expression over the whole body.

Also absent, and for a reason:

| Field | Why |
| --- | --- |
| `userId` | Internal account linkage; the session already says who the caller is |
| `managerEmployeeId` | Names another employee, and self-service does not describe other employees |
| `terminationReason` | HR-only narrative, not employment context |
| `photoAttachmentId` | No attachment route exists yet, so an id would be a dangling reference |
| `establishmentType` | A leave-policy input (D-19), not something an employee needs to read |
| Permissions, roles | A provisioned employee has none, and an empty list would be misleading |

## 6. Lifecycle behaviour

| Employee state | Read | Write |
| --- | --- | --- |
| Active | `200` | — (no write route exists) |
| Terminated, employee row still live | `200`; the screen says the record is read-only | refused (§12) |
| Employee row soft-deleted | `403` from the guard | — |
| Account deactivated (`auth_user.is_active = false`) | `401`: the session is refused and revoked | — |
| Account deleted | `401`, same as deactivated | — |
| No employee row (including an administrator) | `403` | — |

A terminated employee keeps read access because D-18 keeps the employee row live (`deleted_at` stays
`NULL`). Losing self-service is not what termination does: the account is deactivated separately,
and that is the switch that ends access. **There is no automatic deactivation on termination** —
that remains an open gap from ESS-00, and this milestone does not close it.

## 7. The screens

`/employee/dashboard` loads `GET /ess/context` after the guard has established a session. It shows
the display name, the employee number, an employment-status badge and an employment summary, and a
card that links to the profile. It states plainly that attendance, leave, payslips and requests are
not part of this phase, rather than showing placeholder figures.

`/employee/profile` loads `GET /ess/profile` and renders name, personal details, contact,
employment, addresses and emergency contacts. Each section has its own empty state, so an employee
with no addresses is told so instead of being shown an empty table.

Both screens are inside the application shell, under `/employee`, and link only to each other and to
the shell's own dashboard entry. They never link into `/admin` or the employee directory: a test
reads both files and fails if either path appears.

Loading, empty and failure are distinct states, not a single "nothing here". A failed read is state,
not an exception: the hook catches it and hands the screen a described failure.

## 8. Failure behaviour

| Situation | Server | Client |
| --- | --- | --- |
| No cookie, expired, revoked | `401` | The auth layer marks the client anonymous; the guard sends the user to `/login` |
| Flagged password change | `403 PASSWORD_CHANGE_REQUIRED` | The guard sends the user to `/change-password` |
| No employee row, duplicate, soft-deleted | `403 Forbidden` | "Self-service is unavailable" with no retry — an administrator has to fix the link |
| Employee row removed after the guard | `404` | Retry offered |
| API unreachable | — | "The service is unavailable", retry offered |
| Unexpected status | — | The server's message, retry offered |

The client never guesses why it was refused. `403` is always reported as "not linked to an employee
record", which is the only reason these routes return it.

## 9. Tests

Server (`server/test/essContextAndProfile.test.js`, 18 tests): the real app over the fake database
with the real session, password-change and self-service guards. Covered:
both routes without a session (`401`) and with a pending password change (`403`); no employee row,
an administrator without one, a duplicate live row and a soft-deleted row (all `403`, each with its
own log reason); the exact key sets of both payloads; that no UUID appears anywhere in a response;
that the HR-only and credential fields are absent; the designation fallback and the `null` for an
unresolvable reference; the full profile with two addresses and one contact; empty collections for
an employee with nothing recorded; a query-string `employeeId`, `id` or `employee` changing nothing;
a path-based attempt and every write method returning `404`; two employees seeing only their own
record; a terminated employee reading successfully; a deactivated account refused a session; and no
audit row written by a read.

Client (`client/test/ess.test.js`, 19 tests, part of the 36-test suite): both API calls with
credentials and no identifier, envelope unwrapping, the context and profile view models, absent
fields producing no rows, empty collections, date formatting, the failure mapping for `401`, `403`,
`404`, `503`, `500` and an unreachable service, the auth-layer notification on `401` and `403`, and
that self-service routes are separate from the administration routes.

## 10. Verification status

Confirmed in a real browser against a stub API that reproduces these routes, the envelope, the
cookie and the `403` for an unlinked account:

- an employee signs in and lands on `/employee/dashboard`, which shows the name, number, status and
  employment summary returned by the API;
- "Open my profile" opens `/employee/profile`, which renders every section including the address and
  emergency contact;
- an account with no employee record gets the "not linked" panel and no retry, with the shell still
  usable;
- signing out returns to `/login`, and the guard keeps `/employee/profile` unreachable afterwards.

Not verified, because no migrated database has ever run them (a PostgreSQL 16 server now exists,
but the schema has not been applied): the real queries against the real
schema, the `uq_hr_employee_user_id_live` index behind the duplicate refusal, enum ordering of
`addressType`, and the date columns as PostgreSQL returns them.

## 11. Known gaps

- No write route in this module. Editing contact details, addresses and emergency contacts is the
  next milestone; until then the profile is read-only by construction. The write protection of §12
  covers the other modules' self-service routes.
- No attachment route, so no photo.
- No automatic account deactivation on termination (from ESS-00).
- The self-service area is reachable only from the dashboard card. The sidebar lists the employee
  directory and the other modules as "Soon" for every account type; turning any of them into a link
  is a navigation decision for the milestone that implements the module.
- Reads are not audited. Nothing sensitive happens on a read, and every other read in the
  application is unaudited for the same reason.

## 12. The rule (ESS-02.1)

Decision D2 in one sentence: **an employee whose employment has ended keeps read access and loses
every self-service write.** This section and the five after it record how that is enforced, what it
covers, and what it deliberately does not.

A self-service write is refused when any of these is true, checked on the request, not on the
session:

| Condition | Refusal |
| --- | --- |
| The employee record is not `isActive` | `409` "this employment record is inactive" |
| The employment status is terminal | `409` "this employment status is terminal" |
| The termination date has been reached (business date) | `409` "employment ended on <date>" |
| The employment status row cannot be read | `409` "the employment state could not be resolved" |
| The employee record no longer exists | `404` |
| The session resolves to no single live employee | `403` (unchanged from A7) |

The first three are not new. They are `employmentBarrier` in
`src/attendance/employmentState.js`, which the punch path has always used through
`assertPunchAllowed`; ESS-02.1 re-expressed `assertPunchAllowed` in terms of that function so there
is one definition of "employment has ended" and the guard and the service cannot drift. The messages
the punch path already published are unchanged.

The fourth condition is this milestone's addition, and it is the fail-closed half: the punch path has
always tolerated a missing status row and fallen back to the other two facts, but a write must never
be authorised by an absence of data, so the guard refuses instead.

`403` and `409` are deliberately different. An identity refusal says nothing about why, because
whether an account is linked to an employee is not the caller's business. A termination refusal is a
`409` that names the state: the caller can already read their own employment dates from
`/ess/profile`, so the message discloses only what they own, and "Forbidden" would read as a broken
application rather than as a policy.

## 13. Where it is enforced

```
route            requireOwnEmployee({ write: true })      src/middleware/authorize.js
  ↓              resolves the employee from req.auth.user.id, then
helper           assertSelfServiceWriteAllowed            src/authorization/selfServiceWrite.js
  ↓              re-reads the employment, adds the fail-closed status check
rule             employmentBarrier                        src/attendance/employmentState.js
```

Three properties follow from that shape.

**The identifier is never the client's.** The guard passes the id it resolved from the verified
session. No path parameter, body field or query string contributes.

**The state is read per request.** The employment is re-read inside the guard, not taken from the
session or from the guard's own snapshot, so a punch one minute after the termination date is
refused even though the session predates it.

**It is a route guard, not a service rule, on purpose.** The services are shared with the
administrative callers who are still allowed to act on a terminated employee's record — HR cancels a
leaver's pending request, HR approves a correction. Putting the check in `leaveService.withdraw`
would have refused those too. "Who is acting" is known at the route and nowhere else.

`requireOwnEmployee()` without `write` is unchanged, so every self-service read behaves exactly as
it did in A7 and ESS-02.

## 14. What is protected

Every self-service route in the application was audited. There are three routers with self-service
routes, and nothing else resolves an employee from the session:

| Module | Route | Class | Guard |
| --- | --- | --- | --- |
| ESS | `GET /ess/context` | read | `self` |
| ESS | `GET /ess/profile` | read | `self` |
| Attendance | `GET /attendance/me` | read | `self` |
| Attendance | `GET /attendance/me/corrections` | read | `self` |
| Attendance | `POST /attendance/me/check-in` | **write** | `selfWrite` |
| Attendance | `POST /attendance/me/check-out` | **write** | `selfWrite` |
| Attendance | `POST /attendance/me/corrections` | **write** | `selfWrite` |
| Attendance | `POST /attendance/me/corrections/:id/cancel` | **write** | `selfWrite` |
| Leave | `GET /leave/me/balances` | read | `self` |
| Leave | `GET /leave/me/requests` | read | `self` |
| Leave | `GET /leave/me/requests/:id` | read | `self` |
| Leave | `POST /leave/me/requests/preview` | read | `self` |
| Leave | `POST /leave/me/requests` | **write** | `selfWrite` |
| Leave | `PATCH /leave/me/requests/:id` | **write** | `selfWrite` |
| Leave | `POST /leave/me/requests/:id/submit` | **write** | `selfWrite` |
| Leave | `POST /leave/me/requests/:id/withdraw` | **write** | `selfWrite` |

`POST /leave/me/requests/preview` is a POST that changes nothing — it prices a request the employee
is considering — so it is classified as a read and stays available after termination. It is the only
non-GET self-service route with that classification.

A test reads the three route files and fails if a self-service write route does not use `selfWrite`,
or if the set of such routes differs from the table above. Adding a self-service write route
therefore requires editing that list, which is the point.

## 15. What is not protected, and why

| Route | Why it is outside D2 |
| --- | --- |
| `POST /auth/change-password` | An account operation, not an employee one. A terminated employee still has a credential that must be changeable, and the route is guarded by `authenticate`, not by self-employment. |
| `POST /auth/logout`, `/logout-all` | Ending a session is never something to refuse. |
| `GET /auth/me` | Identity only. |
| Every administrative route | HR must still be able to act on a leaver's record. Those routes prove a permission and an A3 scope, and a provisioned employee holds neither. |

An internal caller of a service method (a script, a future job) is not covered by a route guard. That
is accepted: the restriction is about what an *employee* may do through the API, and no service
method is reachable from a client without a route. If a future milestone adds an internal writer that
acts as the employee, it must call `assertSelfServiceWriteAllowed` itself.

## 16. Tests

`server/test/selfServiceWriteProtection.test.js`, 22 tests, part of the 958-test suite. Both modules
run with their real services over the in-memory fake and a stubbed session.

The rule: the barrier's four codes and the day-before boundary; the punch refusal's three existing
messages, to prove the refactor changed no wording; the helper refusing a missing record with `404`.

Attendance, through the API: an active employee checks in and out and the punch is stored; a
terminated employee reads their own overview and corrections (`200`) and is refused check-in with no
record and no audit row; a punch opened before the termination cannot be closed after it, and stays
open; a terminal status and an inactive record are refused on both the punch and the correction
route; an unreadable status is refused while the read still succeeds; a correction requested while
active cannot be cancelled after termination, and no new one can be requested; an unlinked account
and an ambiguous link are refused `403` on writes.

Leave, through the API: an active employee creates, edits, submits and withdraws their own request;
a terminated employee is refused a *backdated* create — dates inside the employment window, which the
service's own window check would have allowed, so only the guard can be the refusal — and no row is
written; a draft created before termination cannot be edited, submitted or withdrawn afterwards and
stays `DRAFT`; balances, the list, the detail and the preview still answer `200`; an unreadable status
is refused.

What must keep working: an administrator cancels a terminated employee's pending request (`200`); the
same employee calling the administrative cancel route is refused `403` because they hold no
`leave.update`; a refused write writes no `leave_application` audit row.

## 17. Verification status

Verified without PostgreSQL, like the rest of ESS-02: the fake stores rows and projects selects, so
the queries, the barrier and the guard are exercised, but no index, lock or column type is. The
attendance and leave service suites that call the services directly (rather than through the API)
still pass unchanged, which is what proves the administrative paths were not narrowed.

The one behavioural change worth calling out for review: a terminated employee could previously
request an attendance correction for a date before their termination date, because the correction
service checked the work date and not the employment state. They cannot now. That is D2 applied as
written, and it is recorded in `ATTENDANCE_MANAGEMENT.md` §3.4.
