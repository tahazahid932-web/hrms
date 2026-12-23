# Capability resolution and the dashboard summary (D1)

> **Status: implemented (2026-12-23).** Two additive backend pieces that the interface needed before
> it could stop guessing: a description of what the signed-in account may do, and one aggregation
> endpoint for the dashboard. Neither grants anything; both restate decisions the existing
> authorization layer already makes.

## 1. Why this exists

The frontend architecture carried one blocking dependency, **D1**: `GET /auth/me` returned identity
and account flags only, so the client could not tell a department manager from an administrator
without inferring from `accountType` — which is exactly the guess the architecture forbids, because
five roles share one account type (`FRONTEND_ARCHITECTURE.md` §7.3, constraint C1).

D1 is answered here, and the dashboard gained its first real panel in the same step (`GET
/dashboard/summary`), because a capability payload nobody can see the effect of is hard to verify.

## 2. Capability resolution — `src/services/capability.service.js`

`capabilityService.describeFor(userId, { db })` returns:

| Field | Meaning |
|---|---|
| `status` | always `'known'`. The client distinguishes it from its own `unknown`/`anonymous` states |
| `permissions` | sorted implemented codes the account effectively holds |
| `permissionScopes` | for every **non-global** permission, the winning scopes, `{ type, branchId? \| departmentId? \| locationId? }[]` |
| `roles` | `{ code, name, priority, scopes }[]` — where the authority comes from, in resolver order |
| `conflicts` | codes held by two roles at the same priority, which the resolver refuses |
| `resolvedAt` | when the answer was computed |

Rules the service obeys:

- **It resolves nothing itself.** `authorizationService.resolveGrants` applies the A3 rules —
  assignment window, active-role check, highest-priority winner, Q-11 conflict refusal — and this
  module only restates the outcome. A permission that would be refused at the route guard is absent
  here, so the payload cannot promise more than the API will do.
- **Absence from `permissionScopes` means global, not unheld.** Holding is decided by
  `permissions` alone; the scope map only says *where* a held permission applies.
- **A conflict is reported, not dropped.** Two roles granting one permission at equal priority is a
  configuration error; the client shows "an administrator must resolve this" rather than a silently
  missing row.
- **Internal identifiers stay behind.** Role ids and assignment ids are not sent; a scope keeps only
  the identifier its type uses, because without it "department scope" would be indistinguishable
  from any other.

### Wiring

`auth.controller.js` composes `capabilityService.describeFor` into both `POST /auth/login` and
`GET /auth/me`, so signing in and restoring a session each cost one request. `auth.routes.js` injects
the service, so the tests substitute a stub without a database.

**Degradation:** if resolution throws, the controller logs it and sends `capabilities: null` rather
than failing the request. The client reads `null` as *unknown* — it draws nothing that needs a
permission and says so — which is strictly better than a 500 that locks the user out of a dashboard
they may legitimately open, and better than `[]`, which would claim "you hold nothing".

## 3. Dashboard summary — `src/services/dashboard.service.js`

`GET /dashboard/summary` (session only, **no query parameters**) returns:

```json
{ "generatedAt": "2026-12-23T09:43:41.842Z",
  "sections": [
    { "key": "workforce", "permission": "employee.read", "included": true, "data": { "employees": 3 } },
    { "key": "attendanceToday", "permission": "attendance.read", "included": true,
      "data": { "date": "2026-12-23", "records": 1, "byStatus": { "MISSING_PUNCH": 1 } } },
    { "key": "leave", "permission": "leave.approve", "included": true, "data": { "pendingApprovals": 1 } },
    { "key": "leaveCancellations", "permission": "leave.update", "included": false,
      "reason": "PERMISSION_NOT_HELD" }
  ] }
```

| Section | Permission | Source service | Value |
|---|---|---|---|
| `workforce` | `employee.read` | `employeeService.list` | employees in the caller's scope |
| `attendanceToday` | `attendance.read` | `attendanceService.summary` | today's records by status, in scope |
| `leave` | `leave.approve` | `leaveService.pendingFor` | requests awaiting a decision in scope |
| `leaveCancellations` | `leave.update` | `essLeaveCancellationService.listForReview` | cancellation requests awaiting a decision |
| `attendanceCorrections` | `attendance.approve` | `attendanceCorrectionService.queue` | corrections awaiting a decision |
| `profileChanges` | `employee.update` | `essProfileChangeService.listForReview` | profile changes awaiting a decision |
| `leaveBalances` | `leave_balance.read` | `leaveReportService.liability` | available days per balance, in scope |

Only sections whose numbers an existing service already enforces appear here. Nothing is counted in
this service, which is why the endpoint cannot disagree with the screen that shows the same list.

Each section's permission is the one the screen behind the count requires, so a section is never
counted from a queue its holder could not open. `attendanceCorrections` is the one deliberate
exception: its queue is *readable* with `attendance.read`, but the section counts work waiting for a
**decision**, so it is offered only with `attendance.approve`. An operations manager reads the queue
from its own screen and gets today's attendance here instead.

`byStatus` carries only the statuses that occurred; a day with no records is
`{ "records": 0, "byStatus": {} }`. `leaveBalances` reduces the liability report to
`{ periodYear, balances, availableDays }` — `balances` counts employee/leave-type pairs, not
employees, and the per-employee rows stay on the report that owns them. No section returns an employee
name, number or identifier, or any value an employee proposed.

Three omissions, deliberately distinct:

| `reason` | Meaning | Interface |
|---|---|---|
| `PERMISSION_NOT_HELD` | the account does not hold the permission | "your account does not hold the permission that section needs" |
| `FORBIDDEN` | held, but the service still refused (scope reaches nothing) | "your account holds the permission, but the records it covers are outside your scope" |
| `UNAVAILABLE` | the section failed for another reason | "that section could not be read just now", with the rest of the page intact |

An empty result is **not** an omission: a real `0` is a fact the server stands behind and is sent as
`included: true`. The client renders a zero and an omission differently, and `test/dashboardSummary.test.js`
(client) plus `test/dashboardSummary.test.js` (server) assert that a refusal never becomes a zero.

Each section is read independently: one failing module leaves the others answering, so a broken panel
cannot blank the page.

## 4. What this does not do

- No endpoint reads **another** account's permissions. That is the administration module (roadmap
  phase 11), which needs its own authority and its own audit trail.
- No trends, totals, charts or cross-module arithmetic. A section arrives with the screen that can
  act on it.
- No new authority: both routes require a session, and every downstream service re-checks its own
  permission and scope.

## 5. Verification

| Layer | Evidence |
|---|---|
| Capability resolution | `server/test/capabilityService.test.js` — a role per permission, global precedence, conflicts, a role outside its assignment window |
| Dashboard aggregation | `server/test/dashboardSummary.test.js` — included, the three omissions, a real zero, one permission per section, a broken section not blanking the page |
| Dashboard aggregation against PostgreSQL | `server/test/integration/dashboardSummary.test.js` — the five system roles provisioned by `provisionRbac` against two departments and three employees: section lists per role, scope-filtered totals, an empty department (zeros, not omissions), a role-less account, and no employee identifier anywhere in the payload |
| Auth wiring | `server/test/authSessionApi.test.js` — `/auth/login` and `/auth/me` carry the block; a failing resolver sends `capabilities: null` |
| Client reading the payload | `client/test/capabilities.test.js`, `client/test/dashboardSummary.test.js`, `client/test/apiClient.test.js` |
| Real server, real database | signed in as the development administrator through the built client: dashboard showed `Roles: Administrator`, `Permissions held: 44`, `Your authority: Administrator — everywhere`, and both totals with their source; a role-less account showed `Roles: None assigned`, `Permissions held: 0`, and both sections omitted with the permission explanation |
| Five roles in a browser (2026-12-23) | `hr-manager@verify` saw 7 of 7 sections (`3` employees, today's attendance with its date, `1` leave, `0` cancellations, `2` corrections, `1` profile change, `3` balances / `24.33` days); `dept-manager@verify` saw 5 of 7 with `Leave cancellations · Profile changes` explained in one line; `ops-manager@verify` saw 1 of 7 — today's attendance only, with the six others named under one explanation. A forced `500` on the endpoint showed "Something went wrong / Try again" inside the panel while the rest of the page stayed live, and Try again recovered. The temporary accounts were revoked and soft-deleted afterwards |
