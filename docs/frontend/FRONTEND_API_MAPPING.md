# Frontend API Mapping — Systems Workforce

**Status:** assessment, corrected against source in Phase 3. Produced by reading `server/src/routes/*`
(21 modules, 144 route registrations), the controllers, the 19 validation modules and the
provisioning catalogues. No endpoint was called to produce this document; every claim is traceable
to source.
**Date:** 2026-12-23, corrections 2026-12-21.

**Phase 3 corrections.** Five claims in the first edition were wrong, and the data layer is built on
the corrected ones:

| Was written | Actually is | Where |
|---|---|---|
| `?orderBy=<field>&order=…` | `?sort=<field>&order=…` — `parseSortQuery` reads `sort` and refuses `orderBy` by ignoring it | §2, and every sortable endpoint below |
| `pagination: { …, hasNextPage, hasPreviousPage }` | `{ page, pageSize, total, totalPages }` from `buildPagination`; `hasNextPage` is added by three services only | §2 |
| `/organisations` | `/organisation` — a singular mount (`server/src/app.js`) | §4.5.1, §12.1 |
| queue guarded by `attendance.approve`; `/leave/overrides` adjusts days | the queue is `attendance.read`; `/leave/overrides` assigns a **policy** to an employee, and the day adjustment is `/leave/balances/adjust` | §5, §8.2 |
| unknown parameters are rejected | a body is rejected; an unknown query parameter is ignored | §2 |

**What this document is for:** it tells the frontend exactly what it may call today, what each call
costs in authority, and what does not exist yet. Where a feature has no API, it is listed in §12 and
nothing in the UI may pretend otherwise.

---

## 1. Reading this document

| Column | Meaning |
|---|---|
| **Permission** | The RBAC code the route guard requires (`requirePermission(code, scope)`). `—` means the route is not permission-based |
| **Scope** | How the guard resolves scope, named after the helper in `server/src/authorization/scopes.js`: `globalScope()` — a global grant is required; `scopeFromParam(TYPE[, param])` — scope taken from a URL parameter (shown as `PARAM:<TYPE>`); `scopeFromBody(TYPE, field)` — scope taken from a request-body field (shown as `BODY:<TYPE>`); `PERMISSION_ONLY` — the guard checks the permission only and the **service** re-checks each row's scope; `OWN` — `requireOwnEmployee()`, identity from the session and no grant at all |
| **Request** | Path/query/body parameters. Anything not listed is rejected by `validatePayload`/`parseListQuery` |
| **Response** | The shape inside `data`, plus `pagination` where present. Field lists are the ones a screen needs, not every column |
| **State** | `Complete` (implemented, tested, usable), `Partial` (works for some cases — the limitation is stated), `Unavailable` (no endpoint) |

Every route below is mounted under `/api/v1` and, unless stated, behind `authenticate` **and**
`requirePasswordChangeSatisfied` (so an account owing a password change is refused `403`).

---

## 2. Conventions every screen must obey

| Rule | Detail |
|---|---|
| Envelope | Success `{ success: true, data, pagination? }`. Some list endpoints spread siblings (`{ success, data, pagination, from, to }`) |
| Error | `{ success: false, message, details? }` — **no error code**. Branch on status, never on text (`server/src/middleware/errorHandler.js`) |
| Validation error | `400` with `details: [{ field, message }]`; the field names match the request body's names |
| Status codes | `200` ok · `201` created · `400` malformed/invalid · `401` no session · `403` not permitted **or** refused origin **or** password change owed · `404` missing **or** deliberately indistinguishable from missing · `409` state conflict · `413` too large · `415` wrong content type · `422` semantically invalid · `429` throttled (login) · `503` database unavailable |
| Pagination | `?page` (1-based) and `?pageSize` (1–100, default 20 — `parseListQuery`'s `MAX_PAGE_SIZE`) → `pagination: { page, pageSize, total, totalPages }`. `totalPages` is the server's count, not something to derive; a few services add `hasNextPage` (`server/src/services/query.js`, `buildPagination`) |
| Cursor queues | `?limit` (1–500) and `?cursor` → `{ applications \| data, total, hasMore, nextCursor, pendingTotal, anomalies? }` |
| Sorting | `?sort=<field>&order=asc\|desc` (the server's `parseSortQuery` reads `sort`, never `orderBy`); the allowed fields are per endpoint and a bad one is a `400`. Only these endpoints sort: `/employees`, `/attendance`, `/attendance/corrections`, `/leave/requests`, `/shifts`, `/work-schedules`, `/holidays`. Every other list has a fixed order and rejects nothing — it simply ignores the parameter |
| Unknown parameters | A **body** is rejected with `400` — the client must send only documented keys. An unknown **query** parameter is ignored (`parseListQuery`: "clients can send cache-busting or sorting hints"), which is why a misspelt filter fails silently and the client whitelists filters itself |
| CSRF | Every unsafe method needs the browser's `Origin` to match `CLIENT_URL` (`server/src/middleware/originGuard.js`). Same-origin deployments need no client work |
| Uploads | `multipart/form-data`, ≤ 10 MiB, type-checked; a JSON body is ≤ 1 MiB |
| Ownership routes | `/ess/**`, `/attendance/me/**`, `/leave/me/**` take **no** employee identifier — the employee comes from the session |

---

## 3. Coverage summary

| Area | Endpoints | State |
|---|---|---|
| Health | 2 | Complete (no auth) |
| Authentication | 5 | Complete |
| Organisation structure (organisation, branches, locations, departments, designations, positions) | 32 | Complete for writes that exist; no delete for branches/designations/positions |
| Employees | 5 | Complete for create/read/update; no delete, no document management beyond download |
| Employment lifecycle | 5 | Complete (confirm, transfer, promote, status, terminate) |
| Attendance (self-service + administration) | 16 | Complete |
| Schedule configuration (shifts, work schedules, assignments, holidays) | 14 | Complete |
| Leave (self-service, configuration, approvals, balances, accrual, reports) | 38 | Complete |
| Employee self-service | 21 | Complete |
| Review queues (profile changes, leave cancellations) | 6 | Complete |
| Administration — users, roles, permissions, scopes, audit | **0** | Unavailable |
| Payroll | **0** | Unavailable |
| Office operations (assets, helpdesk, facilities, rooms, visitors, parking, cafeteria, supplies, announcements, recognition, training, performance, exit, grievance) | **0** | Unavailable |
| AI (assistant, workforce planning, natural-language reporting) | **0** | Unavailable |
| Dashboard aggregation | **0** | Unavailable (each screen composes from the lists above) |
| **Total** | **144** | |

Nothing in this inventory is inferred: 144 is the count of `router.<verb>(` registrations across
`server/src/routes/*.js`.

---

## 4. Core

### 4.1 Authentication — `/auth` (5 endpoints)

| Method | Path | Permission | Scope | Request | Response | State |
|---|---|---|---|---|---|---|
| POST | `/auth/login` | — (throttled: failed attempts per client address, `429` + `Retry-After`) | — | `{ email, password }` | `data: { user: { id, email, username, accountType, mustChangePassword, lastLoginAt }, expiresAt }` + `Set-Cookie` | Complete |
| POST | `/auth/logout` | — (optional session; idempotent) | — | `{}` | `data: { loggedOut: true }` | Complete |
| POST | `/auth/logout-all` | session | — | `{}` | `data: { loggedOut: true, revoked }` | Complete |
| POST | `/auth/change-password` | session (allowed while a change is owed) | — | `{ currentPassword, newPassword }` | `data: { sessionsRevoked }`; **every session is revoked, including this one** | Complete |
| GET | `/auth/me` | session | — | — | `data: { authenticated, id, email, username, accountType, mustChangePassword, lastLoginAt, capabilities }` | Complete — identity plus the resolved capability description (§4.4) |

Notes that matter to the UI:

- `accountType` is one of `SYSTEM_ADMIN`, `EMPLOYEE` (and `SERVICE_ACCOUNT`, which has no UI). It is
  **not** a role and cannot be used to infer permissions.
- A wrong current password and a password that fails the policy are both `400` with
  `details[{ field, message }]`; the new password must differ from the current one.
- There is **no** administrator password-reset endpoint. `authService.resetPasswordByAdministrator`
  exists as a service boundary only (its route comment says so), so "Reset password" cannot be a
  screen.
- There is no registration, no invitation, and no email-verification endpoint. Accounts are created
  by CLI: `npm run provision:admin`, `npm run provision:employee-account`, `npm run provision:rbac`.

### 4.2 Health — `/health` (2 endpoints)

| Method | Path | Auth | Response | Use in the UI |
|---|---|---|---|---|
| GET | `/health` | none | `{ success, data: { status } }` | Optional readiness banner |
| GET | `/health/ready` | none | `{ success, ready, checks: {...} }` (verified live on port 12000: `{"success":true,"ready":true,…}`) | Shown only as an operator signal; never blocks the UI |

### 4.3 User profile — 1 endpoint (the same `GET /auth/me`, listed here for what it cannot do)

| Method | Path | Permission | Scope | Request | Response | State |
|---|---|---|---|---|---|---|
| GET | `/auth/me` | session | — | — | identity, account flags, and the caller's own capability description | Complete |
| — | — | — | — | — | **No endpoint updates the signed-in user's own name, email or username** | Unavailable |
| — | — | — | — | — | **No endpoint reads or writes a "user" record** (the `User` model is not exposed) | Unavailable |

Consequence: the "Profile" item in the user menu must lead to the employee self-service profile
(`/employee/profile`) when the account owns an employee record, and otherwise be absent. There is no
"Account settings" screen to build — no endpoint would back it.

### 4.4 Dashboard — 1 endpoint (and the capability block it depends on)

`GET /dashboard/summary` is the one aggregation endpoint that exists. It takes no parameters, reads
the caller from the session, and decides for itself which sections to include: a section whose
permission the caller does not hold comes back **omitted with a reason**, never as a zero.

| Method | Path | Permission | Scope | Request | Response | State |
|---|---|---|---|---|---|---|
| GET | `/dashboard/summary` | session (per section) | caller's own | — | `data: { generatedAt, sections: [{ key, permission, included, data } \| { key, permission, included: false, reason }] }` | Complete for `workforce` and `leave` |

```
GET /dashboard/summary
{ "success": true, "data": {
    "generatedAt": "2026-12-23T09:43:41.842Z",
    "sections": [
      { "key": "workforce", "permission": "employee.read", "included": true, "data": { "employees": 0 } },
      { "key": "leave",     "permission": "leave.approve", "included": false, "reason": "PERMISSION_NOT_HELD" }
    ] } }
```

`reason` is one of `PERMISSION_NOT_HELD`, `FORBIDDEN` or `UNAVAILABLE`. The three mean different
things and the interface says which one it got. A new `key` is added by the server and rendered only
when the client has a label for it, so an unknown section is dropped rather than printed raw.

The capability block (the same shape on `POST /auth/login` and `GET /auth/me`):

```
"capabilities": {
  "status": "known",
  "permissions": ["employee.read", "leave.approve"],
  "permissionScopes": { "employee.read": [{ "type": "DEPARTMENT", "departmentId": "…" }] },
  "roles": [{ "code": "HR_MANAGER", "name": "HR Manager", "priority": 600,
              "scopes": [{ "type": "DEPARTMENT", "departmentId": "…" }] }],
  "conflicts": [],
  "resolvedAt": "2026-12-23T09:43:41.786Z"
}
```

`capabilities` is `null` when the server could not resolve it; the client then runs in unknown mode
(it draws nothing that needs a permission and says so) rather than claiming the account holds none.
A permission absent from `permissionScopes` is global; a permission that appears only in `conflicts`
is held but blocked, and the interface says an administrator must resolve it.

Every other figure below still costs its own request, because no other aggregation endpoint exists:

| Figure | Source that exists | Permission | Cost |
|---|---|---|---|
| My day (context, punches) | `GET /ess/context`, `GET /attendance/me`, `GET /attendance/me/schedule` | OWN | 3 requests |
| Pending leave approvals | `GET /leave/queue` | `leave.approve` | 1 request, cursor mode |
| Pending attendance corrections | `GET /attendance/corrections` | `attendance.read` | 1 request |
| Pending profile changes | `GET /profile-change-requests` | `employee.update` | 1 request |
| Pending leave cancellations | `GET /leave/cancellation-requests` | `leave.update` | 1 request |
| Headcount | `GET /employees?pageSize=1` and read `pagination.total` | `employee.read` | 1 request, scoped |
| Attendance today | `GET /attendance/summary?from&to&groupBy` | `attendance.read` | 1 request |
| Balance overview | `GET /leave/reports/summary` or `GET /leave/balances/:employeeId` | `leave_balance.read` | 1 request |
| Payroll cost, attrition, recruitment funnel | — | — | **Unavailable** |

The rule for the dashboards: **each panel declares its own permission and its own state.** A role
without `employee.read` (OPERATIONS_MANAGER) sees the attendance panel and not the headcount panel,
without an error.

### 4.4.1 Which dashboard an account lands on

`GET /dashboard/summary` is the same for every role; the *screen* that reads it is not. Resolution is
client-side and comes from the capability block `/auth/me` already returns — no extra request:

| Route | Screen | Audience |
|---|---|---|
| `/admin/dashboard` | `AdminDashboard` | `SYSTEM_ADMIN` |
| `/hr/dashboard` | `HrAdminDashboard` | `HR_ADMIN` |
| `/hr-manager/dashboard` | `HrManagerDashboard` | `HR_MANAGER` |
| `/operations/dashboard` | `OperationsDashboard` | `OPERATIONS_MANAGER` |
| `/department/dashboard` | `DepartmentDashboard` | `DEPARTMENT_MANAGER` |
| `/employee/dashboard` | `EmployeeDashboard` | any account that owns an employee record |
| `/dashboard` | `DashboardAccessPage` | no role, unknown role, or an unresolvable conflict |

`resolveDashboard` (`client/src/access/dashboards.js`) is the only place that decides, and the router
guard, the sidebar's `Dashboard` link and `LandingPage` all read it. Each role dashboard asks
`GET /dashboard/summary` for the sections it actually renders, so a screen never shows a cascade of
permission notices for sections it does not want: `/operations/dashboard` asks for `attendanceToday`
alone and gets "1 of 1 sections". See AGENTS.md, "Role-aware landing dashboards", for the guard and
conflict rules.

### 4.5 Organisation structure (32 endpoints)

All six entities below share one envelope, one 404 rule, and one `isActive` convention: a record is
deactivated, never deleted, except where a `DELETE` is listed.

#### 4.5.1 Organisation — `/organisation` (4)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/organisation` | `organisation.read` | GLOBAL | — | `data: Organisation` |
| POST | `/organisation` | `organisation.create` | GLOBAL | `{ legalName, displayName, defaultCurrency, timezone, fiscalYearStartMonth }` | `201 data: Organisation` |
| GET | `/organisation/:id` | `organisation.read` | GLOBAL | — | `data: Organisation` |
| PATCH | `/organisation/:id` | `organisation.update` | GLOBAL | subset of the create fields | `data: Organisation` |

#### 4.5.2 Branches — `/branches` (4)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/branches` | `branch.read` | GLOBAL | `?organizationId&branchType&isActive&q&page&pageSize` | `data: Branch[]`, `pagination` |
| POST | `/branches` | `branch.create` | GLOBAL | `{ organizationId, code, name, branchType, addressLocationId?, timezone?, costCenterCode?, isActive? }` | `201 data: Branch` |
| GET | `/branches/:id` | `branch.read` | `PARAM:BRANCH` | — | `data: Branch` |
| PATCH | `/branches/:id` | `branch.update` | `PARAM:BRANCH` | subset of create | `data: Branch` |

`branchType` ∈ `BranchType` enum. No `DELETE`: a branch is closed by `isActive: false`.

#### 4.5.3 Locations — `/locations` (7)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/locations` | `location.read` | GLOBAL | `?locationType&branchId&parentLocationId&isActive&q&page&pageSize` | `data: Location[]`, `pagination` |
| POST | `/locations` | `location.create` | `BODY:BRANCH` (`branchId`) | `{ code, name, locationType, branchId, parentLocationId?, floorNumber?, capacity?, isBookable?, city?, state?, postalCode?, country?, latitude?, longitude?, isActive? }` | `201 data: Location` |
| GET | `/locations/:id` | `location.read` | `PARAM:LOCATION` | — | `data: Location` |
| PATCH | `/locations/:id` | `location.update` | `PARAM:LOCATION` | subset of create | `data: Location` |
| DELETE | `/locations/:id` | `location.delete` | `PARAM:LOCATION` | — | `204` |
| GET | `/locations/:id/children` | `location.read` | `PARAM:LOCATION` | `?page&pageSize` | `data: Location[]`, `pagination` |
| GET | `/locations/:id/parent` | `location.read` | `PARAM:LOCATION` | — | `data: Location \| null` |

`isBookable` is the only field that anticipates meeting rooms; no booking endpoint exists.

#### 4.5.4 Departments — `/departments` (7)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/departments` | `department.read` | GLOBAL | `?branchId&parentDepartmentId&departmentType&isActive&q&page&pageSize` | `data: Department[]`, `pagination` |
| POST | `/departments` | `department.create` | `BODY:BRANCH` (`branchId`) | `{ branchId, parentDepartmentId?, code, name, departmentType, headEmployeeId?, costCenterCode?, description?, isActive? }` | `201 data: Department` |
| GET | `/departments/:id` | `department.read` | `PARAM:DEPARTMENT` | — | `data: Department` |
| PATCH | `/departments/:id` | `department.update` | `PARAM:DEPARTMENT` | subset of create | `data: Department` |
| DELETE | `/departments/:id` | `department.delete` | `PARAM:DEPARTMENT` | — | `204` |
| GET | `/departments/:id/children` | `department.read` | `PARAM:DEPARTMENT` | `?page&pageSize` | `data: Department[]`, `pagination` |
| GET | `/departments/:id/parent` | `department.read` | `PARAM:DEPARTMENT` | — | `data: Department \| null` |

The `children`/`parent` pair is enough for a tree view one level at a time. There is **no** endpoint
that returns the whole tree in one call, so an org chart must be built by repeated expansion.

#### 4.5.5 Designations — `/designations` (4)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/designations` | `designation.read` | GLOBAL | `?jobFamily&gradeLevel&isManagerial&isActive&q&page&pageSize` | `data: Designation[]`, `pagination` |
| POST | `/designations` | `designation.create` | GLOBAL | `{ code, title, gradeLevel, jobFamily, isManagerial?, description?, isActive? }` | `201 data: Designation` |
| GET | `/designations/:id` | `designation.read` | GLOBAL | — | `data: Designation` |
| PATCH | `/designations/:id` | `designation.update` | GLOBAL | subset of create | `data: Designation` |

#### 4.5.6 Positions — `/positions` (6)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/positions` | `position.read` | GLOBAL | `?departmentId&designationId&reportsToPositionId&isApproved&isActive&q&page&pageSize` | `data: Position[]`, `pagination` |
| POST | `/positions` | `position.create` | GLOBAL | `{ departmentId, designationId, reportsToPositionId?, code, titleOverride?, headcount?, isActive? }` (`isApproved` is refused here) | `201 data: Position` |
| GET | `/positions/:id` | `position.read` | GLOBAL | — | `data: Position` |
| PATCH | `/positions/:id` | `position.update` | GLOBAL | subset of create (approval flag refused) | `data: Position` |
| GET | `/positions/:id/reports` | `position.read` | GLOBAL | `?page&pageSize` | `data: Position[]`, `pagination` |
| GET | `/positions/:id/reports-to` | `position.read` | GLOBAL | — | `data: Position \| null` |

Positions are the only structure entity that knows about hierarchy of *posts*; `reports`/`reports-to`
are the building blocks of a reporting-line view. A position is created with `isApproved = false`,
and nothing in the API can approve one: sending `isApproved` is a `400` whose message says the
approval workflow is not implemented (`position.validation.js` `rejectApprovalFields`). The UI must
therefore show the flag as read-only, with an explanation — not as a toggle.

---

## 5. HR management

### 5.1 Employees — `/employees` (5 endpoints)

The scope of an employee is a property of the row (its branch and department), not of the URL, so
every route is `PERMISSION_ONLY`: the guard checks the permission and the service resolves and
re-checks the row's scope. A record outside the caller's scope answers `404`, not `403`.

| Method | Path | Permission | Scope | Request | Response | State |
|---|---|---|---|---|---|---|
| GET | `/employees` | `employee.read` | `PERMISSION_ONLY` | `?q&branchId&departmentId&positionId&employmentTypeId&employmentStatusId&managerEmployeeId&employeeCategory&isActive&sort&order&page&pageSize` | `data: DirectoryEntry[]`, `pagination` | Complete |
| POST | `/employees` | `employee.create` | `PERMISSION_ONLY` | see body below | `201 data: EmployeeProfile` | Complete |
| GET | `/employees/:id` | `employee.read` | `PERMISSION_ONLY` | — | `data: EmployeeProfile` | Complete |
| PATCH | `/employees/:id` | `employee.update` | `PERMISSION_ONLY` | `{ firstName, middleName, lastName, preferredName, dateOfBirth, gender, maritalStatus, nationality, personalEmail, workEmail, personalPhone, workPhone, photoAttachmentId, employeeCategory }` | `data: EmployeeProfile` | Complete |
| GET | `/employees/:id/documents/:documentId/download` | `employee.read` | `PERMISSION_ONLY` | — | binary stream (`Content-Disposition`) | Complete |

**Create body** — `{ employeeNumber, firstName, middleName?, lastName, preferredName?, dateOfBirth,
gender, maritalStatus?, nationality?, personalEmail?, workEmail?, personalPhone?, workPhone?,
photoAttachmentId?, positionId, employmentTypeId, employmentStatusId, managerEmployeeId?, hireDate,
confirmationDate?, employeeCategory }`.

**Deliberately not accepted** (a `400` names the field): `branchId` and `departmentId` are derived
from the position (BR-03); `userId`, `isActive`, `deletedAt` and timestamps are server-controlled;
`positionId`/`employmentTypeId`/`employmentStatusId`/`managerEmployeeId`/`confirmationDate` are
**create-only** — afterwards they change through the lifecycle operations in §5.2.

**`DirectoryEntry`** (list): `{ id, employeeNumber, name: { firstName, middleName, lastName,
preferredName }, contact: { workEmail, workPhone }, organisationalAssignment: { branch, department,
position, manager }, employment: { employmentType, employmentStatus, employeeCategory, hireDate,
isActive } }`. Personal data (date of birth, gender, marital status, nationality, personal contact)
is **omitted from the list on purpose** — a list is not a reason to read it.

**`EmployeeProfile`** (detail): `{ id, employeeNumber, personal: {…}, contact: {…},
organisationalAssignment: { branch, department, position, manager }, employment: { employmentType,
employmentStatus, employeeCategory, hireDate, confirmationDate, terminationDate, terminationReason,
isActive, userId, photoAttachmentId }, deletedAt, createdAt, updatedAt }`. `manager` is `null` when
the manager is outside the caller's scope — never an identifier.

**What the frontend does not get:** no delete (the service implements neither hard deletion nor a
deletion workflow), no bulk import/export, no address or emergency-contact writes (the models exist;
the ESS profile reads them but no route writes them), no employee-photo upload route (only
`photoAttachmentId` can be set, and only with an attachment that already exists).

### 5.2 Employment lifecycle — `/employees/:id/...` (5 endpoints)

Each operation is its own permission, its own effective date and its own reason. Only `SYSTEM_ADMIN`
and `HR_ADMIN` hold any of them.

| Method | Path | Permission | Request | Response | State |
|---|---|---|---|---|---|
| POST | `/employees/:id/confirmation` | `employee.confirm` | `{ employmentStatusId, effectiveDate, reason? }` | `data: EmployeeProfile` | Complete |
| POST | `/employees/:id/transfer` | `employee.transfer` | `{ positionId, departmentId?, effectiveDate, reason? }` | `data: EmployeeProfile` | Complete |
| POST | `/employees/:id/promotion` | `employee.promote` | `{ positionId, effectiveDate, reason? }` | `data: EmployeeProfile` | Complete |
| POST | `/employees/:id/status` | `employee.status_update` | `{ employmentStatusId, effectiveDate, reason? }` | `data: EmployeeProfile` | Complete |
| POST | `/employees/:id/termination` | `employee.terminate` | `{ employmentStatusId?, effectiveDate, reason? }` | `data: EmployeeProfile` | Complete |

Rules a screen must reflect rather than re-implement:

- `effectiveDate` is a business date (`YYYY-MM-DD`); `reason` is optional, at most 300 characters.
- A transfer accepts `departmentId` **only** as a declaration that must equal the position's
  department (`422`/`400` otherwise) — the position decides the department. The UI should not offer a
  department picker at all; it should show the department the chosen position implies.
- A promotion cannot change status; a status change cannot change position; a termination accepts no
  structural field. Sending one is a `400`, and the message names the field.
- Each operation writes an `EmploymentHistory` row. **There is no endpoint to read that history**, so
  a "history" tab cannot be built (see §12).

### 5.3 Structure entities used by these screens

Branches, departments, designations, positions, locations: §4.5. Employees reference them by id in
list filters (all UUIDs, validated). A filter form therefore needs lookup lists, each of which costs
a call with its own permission — `branch.read`, `department.read`, `designation.read`,
`position.read`. Every one of those reads is GLOBAL-scoped, so a department-scoped manager can read
the full list of departments even though their employee list is narrowed.

---

## 6. Attendance — `/attendance` (16 endpoints)

### 6.1 Self-service (7, ownership only)

Identity comes from the session; no employee id is accepted anywhere in this group.

| Method | Path | Scope | Request | Response | State |
|---|---|---|---|---|---|
| GET | `/attendance/me` | OWN | `?from&to` (max 366 days) | `data: { from, to, employee, records: Record[], summary }` | Complete |
| GET | `/attendance/me/schedule` | OWN | `?days` (default 14, max 31) | `data: { from, to, days: ScheduleDay[] }` | Complete |
| POST | `/attendance/me/check-in` | OWN + write | `{}` | `201 data: Record` | Complete |
| POST | `/attendance/me/check-out` | OWN + write | `{}` | `data: Record` | Complete |
| GET | `/attendance/me/corrections` | OWN | `?page&pageSize&status` | `data: Correction[]`, `pagination` | Complete |
| POST | `/attendance/me/corrections` | OWN + write | `{ workDate, requestedClockIn?, requestedClockOut?, requestedStatus?, reason }` (reason 10–500 chars; at least one requested change) | `201 data: Correction` | Complete |
| POST | `/attendance/me/corrections/:id/cancel` | OWN + write | `{}` | `data: Correction` | Complete |

`Record` = `{ id, employeeId, workDate, shiftId, scheduledStart, scheduledEnd, firstClockInAt,
lastClockOutAt, workedMinutes, breakMinutes, lateMinutes, earlyDepartureMinutes, status, source,
isCorrected, remarks, createdAt, updatedAt }`.

`status` ∈ `AttendanceStatus` enum; the correctable subset is `PRESENT`, `LATE`, `HALF_DAY`,
`MISSING_PUNCH` — absence, holiday and weekly off are facts, not requests.

A terminated employee keeps GET access and loses the write routes (ESS-02.1), which is why the
existing screens go read-only rather than hiding themselves.

### 6.2 Administration (9)

All are `PERMISSION_ONLY`: the permission is checked by the guard, the branch/department scope by the
service.

| Method | Path | Permission | Request | Response | State |
|---|---|---|---|---|---|
| GET | `/attendance` | `attendance.read` | `?employeeId&branchId&departmentId&status&from&to&sort&order&page&pageSize` | `data: Record[]` (+ employee summary per row), `pagination` | Complete |
| GET | `/attendance/:id` | `attendance.read` | — | `data: Record & { employee }` | Complete |
| GET | `/attendance/employees/:employeeId` | `attendance.read` | `?from&to` | `data: { employee, records, summary }` | Complete |
| GET | `/attendance/summary` | `attendance.read` | `?from&to&groupBy=status\|department\|branch&branchId&departmentId` | `data: { from, to, groupBy, totals: { records, workedMinutes }, byStatus, groups[], daily[] }` | Complete |
| GET | `/attendance/corrections` | `attendance.read` | `?status&employeeId&sort&order&page&pageSize` (`sort`: `createdAt`, `status`) | `data: Correction[]` (+ employee, + record), `pagination` | Complete |
| POST | `/attendance/corrections/:id/approve` | `attendance.approve` | `{ reviewComment? }` (≤ 300) | `data: Correction` | Complete |
| POST | `/attendance/corrections/:id/reject` | `attendance.approve` | `{ reviewComment? }` | `data: Correction` | Complete |
| POST | `/attendance/finalization` | `attendance.update` | `{ from, to }` (range ≤ 7 days) | `data: { from, to, created, skipped, … }` | Complete |
| POST | `/attendance/:id/corrections` | `attendance.update` | `{ firstClockInAt?, lastClockOutAt?, status?, reason }` (at least one change; `null` refused — a punch never recorded and a punch erased must not look alike) | `data: Record` | Complete |

Notes that shape the screens:

- Finalisation writes absence rows for a range. It is a **write with side effects** and must sit
  behind a confirm dialog that names the range and the count of days.
- `summary` returns `groups[]` and `daily[]`, which is enough for a status breakdown and a trend,
  and it returns an explicit empty shape (zeros, empty arrays) rather than `null` when the caller's
  scope is empty.
- The corrections queue is **page-based** here (not cursor-based like the leave queue). The two must
  not be assumed to behave the same.

---

## 7. Schedule configuration — 14 endpoints

### 7.1 Shifts — `/shifts` (4)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/shifts` | `shift.read` | `PERMISSION_ONLY` | `?code&isActive&page&pageSize` | `data: Shift[]`, `pagination` |
| POST | `/shifts` | `shift.create` | `PERMISSION_ONLY` | `{ code, name, startTime, endTime, crossesMidnight?, breakMinutes?, graceMinutes?, isActive? }` | `201 data: Shift` |
| GET | `/shifts/:id` | `shift.read` | `PERMISSION_ONLY` | — | `data: Shift` |
| PATCH | `/shifts/:id` | `shift.update` | `PERMISSION_ONLY` | subset of create | `data: Shift` |

`startTime`/`endTime` are `HH:MM` wall-clock values. `crossesMidnight` must agree with the ordering
of the two times (a mismatch is `400` naming the field), so the form should derive it or validate it
before submitting. `breakMinutes` ≤ 480, `graceMinutes` ≤ 120.

### 7.2 Work schedules — `/work-schedules` (4)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/work-schedules` | `shift.read` | `PERMISSION_ONLY` | `?code&branchId&isActive&page&pageSize` | `data: WorkSchedule[]`, `pagination` |
| POST | `/work-schedules` | `work_schedule.create` | `PERMISSION_ONLY` | `{ code, name, branchId?, isActive?, days: [{ dayOfWeek 1–7, isWorkingDay?, shiftId? }] }` | `201 data: WorkSchedule` |
| GET | `/work-schedules/:id` | `shift.read` | `PERMISSION_ONLY` | — | `data: WorkSchedule` (with `days`) |
| PATCH | `/work-schedules/:id` | `work_schedule.update` | `PERMISSION_ONLY` | subset of create | `data: WorkSchedule` |

A schedule is a weekly pattern: one entry per weekday, each naming a shift or marking the day
non-working. The form is therefore a seven-row grid, not a free-form list, and it needs the shift
list from §7.1 to populate each row.

### 7.3 Schedule assignments — `/schedule-assignments` (3)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/schedule-assignments` | `shift.read` (service also requires `attendance.read` on the named employee) | `PERMISSION_ONLY` | `?employeeId` — **required**, no pagination | `data: (ScheduleAssignment & { workSchedule } )[]` |
| POST | `/schedule-assignments` | `schedule.assign` | `PERMISSION_ONLY` | `{ employeeId, workScheduleId, effectiveFrom, effectiveTo? }` | `201 data: ScheduleAssignment` |
| PATCH | `/schedule-assignments/:id` | `schedule.assign` | `PERMISSION_ONLY` | `{ effectiveTo }` — closes the assignment | `data: ScheduleAssignment` |

The list is **per employee**, not a global register: a screen must name an employee first, which
makes this an employee-detail panel rather than a standalone module page. A schedule's full
assignment history for one person comes back in one response, newest first, with no pagination —
acceptable because an employee has few assignments, and it must not be used as a directory.

There is no way to extend an assignment other than closing it and creating a new one: the PATCH
accepts `effectiveTo` to close, and the validation module refuses every other field.

### 7.4 Holidays — `/holidays` (3)

| Method | Path | Permission | Scope | Request | Response |
|---|---|---|---|---|---|
| GET | `/holidays` | `shift.read` | `PERMISSION_ONLY` | `?branchId&holidayType&isActive&sort&order&page&pageSize` (`sort`: `holidayDate`, `name`) | `data: Holiday[]`, `pagination` |
| POST | `/holidays` | `shift.create` | `PERMISSION_ONLY` | `{ name, holidayDate, holidayType, branchId?, isRecurringAnnually?, isActive? }` | `201 data: Holiday` |
| PATCH | `/holidays/:id` | `shift.update` | `PERMISSION_ONLY` | subset of create | `data: Holiday` |

Shifts, work schedules and holidays are not employee-scoped, so `PERMISSION_ONLY` here means the
guard checks the code and there is nothing further to check: a grant on any scope can read and write
the configuration. Only the assignment endpoints narrow to an employee.

Holiday writes reuse the **shift** permissions — there is no `holiday.*` code in the catalogue. A UI
that gates the Holidays screen on a "holiday.update" permission would gate it on something that does
not exist. No delete: a cancelled holiday is deactivated.

---

## 8. Leave — `/leave` (38 endpoints)

Status values (`LEAVE_APPLICATION_STATUSES`): `DRAFT`, `SUBMITTED`, `PENDING_APPROVAL`, `APPROVED`,
`REJECTED`, `CANCELLED`, `WITHDRAWN`. Decisions: `APPROVE`, `REJECT`, `REQUEST_CHANGES`.

### 8.1 Self-service (8, ownership only)

| Method | Path | Scope | Request | Response |
|---|---|---|---|---|
| GET | `/leave/me/balances` | OWN | `?periodYear&page&pageSize` | `data: { employeeId, periodYear, generatedAt, scope: 'SELF', balances: [{ leaveType: {id,code,name}, entitledDays, accruedDays, carriedForwardDays, adjustedDays, usedDays, pendingDays, availableDays, cachedAvailableDays, cachePresent, cacheConsistent, accrualEntriesTotal, entries[], pagination }] }` |
| GET | `/leave/me/requests` | OWN | `?status&leaveTypeId&from&to&sort&order&page&pageSize` (the employee filters are ignored: ownership wins) | `data: Application[]`, `pagination` |
| POST | `/leave/me/requests/preview` | OWN | `{ leaveTypeId, startDate, endDate }` (portions optional) | `data: { eligible, reason, policySource, policyId?, entitlementUnit, statutory, workingDays, days[], skippedDays, usedFallbackCalendar, balance, availableDays, remainingAfter, allocation[], documentRequired, … }` — a dry run that writes nothing |
| POST | `/leave/me/requests` | OWN + write | `{ leaveTypeId, startDate, endDate, reason, contactDuringLeave?, handoverToEmployeeId?, documentAttachmentId?, days?: { 'YYYY-MM-DD': portion } }` | `201 data: Application` (created as `DRAFT`) |
| GET | `/leave/me/requests/:id` | OWN | — | `data: Application & { days[], history[] }` |
| PATCH | `/leave/me/requests/:id` | OWN + write | partial of create (draft only) | `data: Application` |
| POST | `/leave/me/requests/:id/submit` | OWN + write | `{}` | `data: Application` (`SUBMITTED` → `PENDING_APPROVAL`) |
| POST | `/leave/me/requests/:id/withdraw` | OWN + write | `{}` | `data: Application` |

Rules a screen must reflect: `reason` is 10–500 characters; a request is created as a **draft** and
must be submitted; half-days are expressed per date through `days` and are only allowed when the
type permits it; the preview is the only way to know the computed duration before writing.

### 8.2 Configuration (9)

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/leave/types` | `leave.read` | `?activeOnly=true` | `data: LeaveType[]` (not paginated) |
| POST | `/leave/types` | `leave_type.update` | `{ code, name, isPaid, requiresDocument, requiresApproval, allowHalfDay, genderRestriction?, maxConsecutiveDays?, isActive }` | `201 data: LeaveType` |
| PATCH | `/leave/types/:id` | `leave_type.update` | partial of create | `data: LeaveType` |
| GET | `/leave/policies` | `leave.read` | `?leaveTypeId` | `data: LeavePolicy[]` (not paginated) |
| POST | `/leave/policies` | `leave_type.update` | 30-field policy body (see below) | `201 data: LeavePolicy` |
| POST | `/leave/policies/:id/verify` | `leave_type.update` **and** `leave_balance.update` | `{ reference, note?, statutoryMinimumDays? }` | `data: LeavePolicy` |
| POST | `/leave/policies/:id/statutory-assessment` | `leave_type.update` | `{ status: 'UNDER_REVIEW' \| 'NOT_APPLICABLE', note }` (note 10–300) | `data: LeavePolicy` |
| POST | `/leave/overrides` | `leave_balance.update` | `{ employeeId, leavePolicyId, effectiveFrom, effectiveTo?, overrideReason? }` — a per-employee **policy** assignment. A day adjustment is `POST /leave/balances/adjust`, against a leave type and a year | `201 data: override` |
| POST | `/leave/config/seed` | `leave_type.update` | `{}` | `data: …` (idempotent baseline configuration) |

Policy body: `{ code, name, leaveTypeId, establishmentType?, entitlementUnit, annualEntitlementDays,
statutoryMinimumDays?, legalVerificationStatus?, statutoryNote?, accrualFrequency, accrualAmount,
maxBalanceDays?, carryForwardLimitDays?, carryForwardExpiryMonths?, minServiceDays?,
requiresConfirmation?, noticeDays?, maxDaysPerRequest?, allowHalfDay, requiresDocument,
documentRequiredAfterDays?, branchId?, departmentId?, employmentTypeId?, effectiveFrom, effectiveTo?,
isActive }`. `entitlementUnit`: `WORKING_DAY` | `CALENDAR_DAY`. `establishmentType`: `OFFICE` |
`FACTORY`. `VERIFIED` is **not** settable by a client: verification is a separate call carrying
evidence.

### 8.3 Approvals and requests (7)

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/leave/queue` | `leave.approve` | `?limit` (≤ 500) `&cursor` | `data: { applications[], total, truncated, hasMore, limit, candidates, pendingTotal, nextCursor, anomalies: { missingSubmittedAt } }` |
| GET | `/leave/requests` | `leave.read` | `?status&leaveTypeId&employeeId&departmentId&branchId&from&to&sort&order&page&pageSize` | `data: Application[]`, `pagination` |
| GET | `/leave/requests/:id` | `leave.read` | — | `data: Application & { days[], history[] }` |
| POST | `/leave/requests/:id/approve` | `leave.approve` | `{ comment? }` (≤ 500) | `data: Application` |
| POST | `/leave/requests/:id/reject` | `leave.approve` | `{ comment? }` | `data: Application` |
| POST | `/leave/requests/:id/request-changes` | `leave.approve` | `{ comment? }` | `data: Application` |
| POST | `/leave/requests/:id/cancel` | `leave.update` | `{ comment? }` | `data: Application` (administrative cancellation) |

The queue is **cursor-based** and reports three different numbers that must not be conflated:
`total` (rows on this page after filtering), `pendingTotal` (the whole queue for the caller's scope)
and `candidates`. It also reports `anomalies.missingSubmittedAt` — rows whose position in the order
cannot be trusted. The UI shows that as a notice, never as a sorted list pretending otherwise.

### 8.4 Balances, accrual and reconciliation (8)

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/leave/balances/:employeeId` | `leave_balance.read` | `?periodYear&page&pageSize` | `data: BalanceStatement` (same shape as §8.1, `scope: 'AUTHORIZED'`) |
| POST | `/leave/balances/adjust` | `leave_balance.update` | `{ employeeId, leaveTypeId, periodYear, days (signed, ±366), reason, operationKey }` | `data: …` |
| POST | `/leave/balances/opening` | `leave_balance.update` | `{ employeeId, leaveTypeId, periodYear, days (0–366), note?, operationKey? }` | `data: …` |
| POST | `/leave/accruals/run` | `leave_accrual.execute` | `{ periodYear, periodMonth?, leaveTypeId?, employeeId? }` | `data: { … }` (accrues the month before) |
| POST | `/leave/accruals/carry-forward` | `leave_accrual.execute` | `{ fromYear?, dryRun? }` | `data: …` |
| POST | `/leave/accruals/expiry` | `leave_accrual.execute` | `{ dryRun? }` | `data: …` |
| POST | `/leave/accruals/rebuild` | `leave_accrual.execute` | `{ employeeId?, leaveTypeId?, periodYear?, dryRun? }` | `data: …` |
| GET | `/leave/accruals/reconcile` | `leave_accrual.execute` | `?employeeId&leaveTypeId&periodYear&page&pageSize` | `data: { … }` |

Every balance row carries `cachedAvailableDays`, `cachePresent` and `cacheConsistent`. A screen must
show a discrepancy when `cacheConsistent === false` rather than picking one of the two numbers.

### 8.5 Reports (6)

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/leave/reports/calendar` | `leave.read` | `?from&to` | `{ success, data: ApprovedLeave[] }` (approved leave in the caller's scope) |
| GET | `/leave/reports/summary` | `leave.read` | `?from&to` | `{ success, data: … }` absence summary |
| GET | `/leave/reports/payroll-inputs` | `leave_balance.read` | `?from&to&employeeId` | `{ success, data: … }` |
| GET | `/leave/reports/liability` | `leave_balance.read` | `?periodYear` | `{ success, data: … }` accrued-liability figures |
| GET | `/leave/requests/:id/attendance-projection` | `leave.update` | — | `data: …` what approving would write into attendance |
| POST | `/leave/requests/:id/attendance-sync` | `leave_accrual.execute` | `{}` | `data: …` |

`payroll-inputs` is the only payroll-shaped data that exists. It is a leave report, not a payroll run,
and the Payroll module cannot be built from it.

---

## 9. Employee self-service — `/ess` (21 endpoints)

All ownership-based (`requireOwnEmployee`): no employee identifier is ever sent, and no permission is
required. A `403` here means **the account owns no employee record**, and the existing UI maps it to
exactly that message.

### 9.1 Context and profile (5)

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/ess/context` | — | `data: { employee: { employeeNumber, displayName, firstName, lastName, preferredName, employmentStatus, branch, department, designation, employmentStartDate, terminationDate, isActive }, account: { accountType, mustChangePassword } }` |
| GET | `/ess/profile` | — | `data: { identity, contact, employment, addresses[], emergencyContacts[] }` — read-only |
| GET | `/ess/requests` | `?type=leave\|correction&status&from&to&page&pageSize` (page depth capped: `skip + pageSize` ≤ 1000) | `data: { requests[], pagination (with hasNextPage/hasPreviousPage), from, to }` — leave and corrections merged, newest first |
| GET | `/ess/requests/:type/:id` | — | `data: request detail` for `type` ∈ the two request kinds |
| GET | `/ess/documents` | `?status&page&pageSize` | `data: Document[]`, `pagination` |

A merged request list item carries `{ type, requestId, reference, status, submittedAt, decidedAt,
canWithdraw, …type-specific fields, approval }`. `reference` is the human reference
(`applicationNumber`) for leave and **`null`** for a correction, which has no reference in the
schema. This is already handled by the existing view model and must stay that way.

### 9.2 Documents (3)

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/ess/documents/types` | — | `data: DocumentType[]` |
| GET | `/ess/documents/:documentId/download` | — | binary stream |
| POST | `/ess/documents` | `multipart/form-data`, ≤ 10 MiB | `201 data: Document` |

Upload is raw-body multipart with a strict type check. The form must state the size limit and the
accepted types **before** the attempt, and a `413`/`415` needs its own message.

### 9.3 Notifications (4)

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/ess/notifications` | `?unread=true&page&pageSize` | `data: Notification[]`, `pagination` |
| GET | `/ess/notifications/unread-count` | — | `data: { unread }` |
| POST | `/ess/notifications/read-all` | `{}` | `data: { updated }` |
| POST | `/ess/notifications/:id/read` | `{}` | `data: Notification` |

This is the only notification surface. There is no endpoint to send, compose or administer a
notification, so an "Announcements" module cannot reuse it.

### 9.4 Profile change requests (4)

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/ess/profile/change-requests/options` | — | `data` — the fields and values a change may target |
| GET | `/ess/profile/change-requests` | `?status&page&pageSize` | `data: ChangeRequest[]` (wrapped as the service returns it) |
| POST | `/ess/profile/change-requests` | `{ fieldKey, proposedValue, reason }` — exactly three fields; anything else is refused. `409` if the value is already on record, if nothing is on record for that field, or if a request for the same field is already pending | `201 data: ChangeRequest` |
| GET | `/ess/profile/change-requests/:id` | — | `data: ChangeRequest` |

### 9.5 Leave cancellations (5)

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/ess/leave/cancellations/eligible` | — | `data: { requests[] }` — approved future leave the employee may ask to cancel |
| GET | `/ess/leave/cancellations` | `?status&page&pageSize` | `data: CancellationRequest[]`, `pagination` |
| POST | `/ess/leave/cancellations` | `{ leaveApplicationId, reason }` (`reason` mandatory, bounded) | `201 data: CancellationRequest` |
| GET | `/ess/leave/cancellations/:id` | — | `data: CancellationRequest` |
| POST | `/ess/leave/cancellations/:id/withdraw` | `{}` | `data: CancellationRequest` |

---

## 10. Review queues outside the ESS namespace (6)

These are the *other side* of the two self-service workflows. They are permission-based and mounted
outside `/ess`, which is why the frontend must not assume that everything with "profile change" or
"cancellation" in its name is self-service.

| Method | Path | Permission | Request | Response |
|---|---|---|---|---|
| GET | `/profile-change-requests` | `employee.update` (`PERMISSION_ONLY`) | `?status&fieldKey&page&pageSize` | `data: { requests[], pagination }` (array key is `requests`, not `data`) |
| POST | `/profile-change-requests/:id/approve` | `employee.update` | `{ comment? }` | `data: ChangeRequest` |
| POST | `/profile-change-requests/:id/reject` | `employee.update` | `{ comment? }` | `data: ChangeRequest` |
| GET | `/leave/cancellation-requests` | `leave.update` (`PERMISSION_ONLY`) | `?status&page&pageSize` | `data: { requests[], pagination }` (array key is `requests`, not `data`) |
| POST | `/leave/cancellation-requests/:id/approve` | `leave.update` | `{ comment? }` | `data: CancellationRequest` |
| POST | `/leave/cancellation-requests/:id/reject` | `leave.update` | `{ comment? }` | `data: CancellationRequest` |

Note the asymmetry a UI must respect. `HR_MANAGER` holds `employee.update` and `leave.update`, so it
sees **both** review queues. `DEPARTMENT_MANAGER` holds neither and sees **neither**, even though it
approves leave and corrections elsewhere. `OPERATIONS_MANAGER` holds `attendance.read`, `shift.read`
and `leave.read` only — no approval permission at all — so no queue appears for it. Two adjacent
queues, three different audiences, and none of it can be inferred from a job title.

---

## 11. Administration — 0 endpoints

Everything an administrator needs to *govern* the platform is either a CLI command or a service with
no HTTP route. This is the largest gap between the product brief and the delivered API.

| Capability | What exists | What the frontend can do |
|---|---|---|
| User accounts | `User` model; `scripts/provision-admin.js`, `scripts/provision-employee-account.js` | Nothing — no list, no create, no deactivate, no lock/unlock, no password reset |
| Role assignments | `rbac.service.js`: `assignRole`, `updateAssignment`, `revokeAssignment` (scoped, effective-dated, audited); CLI `scripts/provision-rbac.js` | Nothing — the service has **no route** |
| Role permission grants | `rbac.service.js`: `grantPermissionToRole`, `revokePermissionFromRole` | Nothing — no route |
| Roles, permissions, scopes catalogue | `permissionCatalogue.js` (44 implemented + 2 planned), `roleCatalogue.js` (5 roles, 123 grants) as **code** | Nothing — no catalogue endpoint |
| Effective permissions of a user | `capabilityService.describeForAccount(accountId)` served on `/auth/me` and `/auth/login` | Nothing for the caller's own account; there is still no endpoint that reads **another** user's permissions (that is the administration module, §12) |
| Audit trail | `audit.service.js` writes `AuditLog` rows for lifecycle, RBAC and leave accrual events | Nothing — **no read endpoint**, so no audit viewer |
| Approval workflow definitions | `ApprovalWorkflow`, `ApprovalWorkflowStep`, `ApprovalRequest`, `ApprovalAction`, `ApprovalDelegation` models and `approvalEngine.service.js` | Nothing — no definition editor, no delegation screen |
| Notifications administration | `Notification`, `NotificationPreference`, `NotificationChannel` models | Nothing beyond the ESS inbox |
| Attachments | `Attachment`, `AttachmentLink`, `StorageProvider` models; upload used by ESS documents | Nothing beyond the ESS document upload |
| Vendors | `Vendor`, `VendorCategory` models | Nothing — no route at all |
| Sessions | `AuthSession`, `AuthLoginHistory`; `POST /auth/logout-all` | Only "sign out everywhere" for the signed-in user; no session list, no login history screen |

The honest UI consequence: the **Administration** area of the navigation must be built last and must
be preceded by backend work. A "Users" screen cannot be faked with the employee directory — the
`User` record, the role assignment and the employee record are three different things.

---

## 12. Gap register — requested capability → API status

Statuses: **Available** (build it now), **Partial** (an API exists but covers only part of the
capability — the limit is stated), **Unavailable** (no API; backend work required first).

### 12.1 Organisation and workforce

| Requested capability | Status | Detail |
|---|---|---|
| Organisation profile | Available | `GET/POST/PATCH /organisation` — one organisation record (singular mount) |
| Branches | Available (no delete) | Deactivate with `isActive: false` |
| Locations, including hierarchy | Available | Plus `children`/`parent`, `DELETE` |
| Departments, including hierarchy | Available | Plus `children`/`parent`, `DELETE` |
| Designations | Available (no delete) | |
| Positions and reporting lines | Available (no delete, no approval) | `isApproved` is unwritable and always `false` |
| Employee directory | Available | Scoped; personal data omitted from the list by design |
| Employee profile, create, update | Available | No delete |
| Employment history viewer | **Unavailable** | Rows are written; no read endpoint |
| Org chart (whole tree) | **Partial** | Only one level per call; chart must be expanded incrementally |
| Headcount, turnover, attrition analytics | **Unavailable** | Would need aggregation endpoints |

### 12.2 Employment lifecycle

| Capability | Status | Detail |
|---|---|---|
| Confirmation, transfer, promotion, status change, termination | Available | Five permissions, five endpoints |
| Contracts | **Unavailable** | `Contract`, `ContractType`, `ContractStatus` models only |
| Probation reviews | **Unavailable** | `ProbationRecord`, `ProbationOutcome` models only |
| Onboarding | **Unavailable** | `OnboardingCase`, `OnboardingTask` models only |
| Offboarding and clearance | **Unavailable** | `OffboardingCase`, `ExitInterview`, `ExitClearanceItem` models only |
| Transfers register | **Partial** | `EmployeeTransfer` model exists; only the lifecycle action writes it, nothing reads it |

### 12.3 Attendance and scheduling

| Capability | Status | Detail |
|---|---|---|
| Own punches, schedule, history | Available | |
| Attendance records, per-employee history, summary | Available | |
| Corrections: request, cancel, approve, reject, direct edit | Available | |
| Absence finalisation | Available | Range ≤ 7 days |
| Shifts, work schedules, assignments, holidays | Available | No delete anywhere; deactivate |
| Roster planning (drag-and-drop shifts) | **Unavailable** | Assignments are per employee, effective-dated; no bulk or pattern API |
| Overtime, timesheets, biometric device management | **Unavailable** | No models, no routes |

### 12.4 Leave

| Capability | Status | Detail |
|---|---|---|
| Own balances, request, preview, submit, withdraw | Available | |
| Approver queue, decisions, request-changes | Available | Cursor-based |
| Types, policies, statutory verification, overrides, seed | Available | Two permissions gate verification |
| Accrual, carry-forward, expiry, rebuild, reconcile | Available | Complete run controls |
| Reports: calendar, summary, payroll inputs, liability | Available | |
| Multi-step approval display | **Unavailable** | Engine rows exist; no endpoint exposes the step list |
| Leave calendar across the organisation in one screen | **Partial** | `reports/calendar` returns approved leave in scope, no pagination |

### 12.5 Payroll — Unavailable in full

No payroll run, payslip, salary structure, bank file, tax or deduction endpoint exists.
`EmployeePayrollProfile` and `PaymentMethod` are models; `leave/reports/payroll-inputs` is a leave
report. A Payroll module cannot be started.

### 12.6 Office operations — Unavailable in full

Assets, helpdesk tickets, facilities, maintenance, meeting rooms (only `Location.isBookable` exists),
visitors, parking, cafeteria, office supplies, announcements, recognition, training, performance
appraisal, grievances: **no models and no routes** for most; `Vendor` exists without a route. These
navigation entries must not be built.

### 12.7 AI — Unavailable in full

No endpoint, no model, no service. Nothing can be labelled "AI" in the UI.

### 12.8 Platform

| Capability | Status | Detail |
|---|---|---|
| Capability/permission discovery for the client | **Unavailable** | The one blocking dependency (architecture §7.3) |
| Dashboard aggregation | **Unavailable** | Compose from lists, or wait |
| Global search | **Unavailable** | No cross-entity search endpoint |
| Profile photo display | **Partial** | Only `photoAttachmentId`; no upload route and no employee-photo read route |
| Bulk import/export | **Unavailable** | No CSV endpoints; client-side CSV of the current page is possible and honest if labelled |
| Audit log viewer | **Unavailable** | |
| User/session administration | **Unavailable** | |
| Email or in-app message composition | **Unavailable** | |
| Reports builder | **Unavailable** | |

---

## 13. Contracts proposed for the gaps (NOT implemented)

Written down so backend work can be reviewed and prioritised, and explicitly marked: **none of
these exist**. If any of them appears in the UI before it exists in the server, the UI is lying.

| # | Proposed | Purpose | Why this shape |
|---|---|---|---|
| P1 | **Shipped.** `GET /auth/me` and `POST /auth/login` now carry a `capabilities` block (permissions, per-permission scopes, roles, conflicts) | Permission-aware navigation | Resolved by `capability.service.js` on top of `authorizationService`; additive; no new authority, and the client still never decides |
| P2 | `GET /audit-logs?entityType&entityId&actorUserId&from&to&page&pageSize` | Audit viewer | The table and writer already exist |
| P3 | `GET /employees/:id/history` | Employment history tab | `EmploymentHistory` rows already written |
| P4 | `GET /users`, `POST /users/:id/deactivate`, `POST /users/:id/reset-password` | Administration | `User` + `auth.service.resetPasswordByAdministrator` already exist |
| P5 | `GET /roles`, `GET /permissions`, `POST /users/:id/role-assignments`, `DELETE /role-assignments/:id` | Role administration | `rbac.service` already implements the mutations |
| P6 | `GET /approvals/requests/:id` (steps, actions, delegation) | Approval progress display | Engine tables exist |
| P7 | **Shipped for seven sections.** `GET /dashboard/summary` | One call for the dashboards | `workforce`, `attendanceToday`, `leave`, `leaveCancellations`, `attendanceCorrections`, `profileChanges`, `leaveBalances`, each gated by the permission of the screen it counts and omitted with a reason otherwise; further keys are added server-side as their modules ship |
| P8 | `GET /search?q&types` | Global search | Replaces the disabled topbar input |
| P9 | Payroll, assets, helpdesk, rooms, visitors, announcements, training, performance, AI | The remaining product surface | New domains; no model exists for most |

---

## 14. Capabilities that exist only as data or only as code

Stated once, because it prevents a whole class of wrong screens: these are **real** in the server and
**unreachable** from any client.

| Thing | Where it lives | Reachable from HTTP? |
|---|---|---|
| Audit trail | `AuditLog` rows written by `audit.service.js` | No |
| Role assignment history | `UserRoleAssignment` (effective-dated, deactivated not deleted) | No |
| Approval engine | `ApprovalWorkflow*`, `ApprovalRequest`, `ApprovalAction`, `ApprovalDelegation` + `approvalEngine.service.js` | Only indirectly: an approval updates a leave/ESS request; the engine itself has no route |
| Login history | `AuthLoginHistory` | No |
| Notification preferences | `NotificationPreference` | No |
| Attachments/vendors | `Attachment`, `Vendor` | No (attachment rows are written by ESS upload) |
| Contracts, probation, onboarding, offboarding, exit, transfers | Their models | No |
| Provisioning | `scripts/provision-*.js` | CLI only |

---

## 15. How to verify this document

Every claim above can be re-checked without reading the frontend:

```bash
cd server
# every route registration, with its guard
grep -nE "router\.(get|post|patch|delete)\(" src/routes/*.js
# the exact count quoted in §3
grep -hcE "router\.(get|post|patch|delete)\(" src/routes/*.js | paste -sd+ | bc   # 144
# permission codes and role grants
node -e "import('./src/provisioning/permissionCatalogue.js').then(m=>console.log(m.IMPLEMENTED_PERMISSIONS.length, m.PLANNED_PERMISSIONS.length))"
node -e "import('./src/provisioning/roleCatalogue.js').then(m=>console.log(m.SYSTEM_ROLES.map(r=>[r.code,r.permissions.length])))"
"
# what /auth/me returns
grep -n "toAuthUser" -A20 src/services/auth.service.js
```

If a later phase adds an endpoint, this document is updated **before** the screen that uses it is
merged — a screen built on an unlisted endpoint is a defect, not a feature.

---

## 16. Which client module owns which endpoints

Phase 3 turned this document into code, so every endpoint a screen may call now has exactly one
module, and the module is named after the surface an administrator sees rather than after the URL.

| Client module | Endpoints | Notes |
|---|---|---|
| `client/src/api/client.js` | — | The only door. `credentials: 'include'`, `ApiError`, and the three envelope readers (`itemOf`, `collectionOf`, `membersOf`) |
| `client/src/api/auth.js` | `/auth/*` | Session, sign-in, sign-out, password change |
| `client/src/api/dashboard.js` | `/dashboard/summary` | |
| `client/src/api/organisation.js` | `/organisation`, `/branches`, `/locations`, `/departments`, `/designations`, `/positions` | No sort on any of these — the server fixes the order |
| `client/src/api/employees.js` | `/employees`, `/employees/:id`, the five lifecycle routes | The only place that knows the employee sort allowlist |
| `client/src/api/attendance.js` | `/attendance/me/**` | Ownership; no employee id by design |
| `client/src/api/attendanceAdmin.js` | `/attendance`, `/attendance/:id`, `/attendance/employees/:id`, `/attendance/summary`, `/attendance/corrections`, `/attendance/corrections/:id/{approve,reject}`, `/attendance/finalization`, `/:id/corrections` | Page-based queue |
| `client/src/api/schedule.js` | `/shifts`, `/work-schedules`, `/schedule-assignments`, `/holidays` | Holidays reuse the shift permissions |
| `client/src/api/leave.js` | `/leave/me/**` | Withdrawal of one's own request |
| `client/src/api/leaveAdmin.js` | `/leave/{types,policies,overrides,config}`, `/leave/queue`, `/leave/requests`, `/leave/balances`, `/leave/accruals`, `/leave/reports` | Cursor-based queue; reports spread their members |
| `client/src/api/ess.js` | `/ess/**`, `/profile-change-requests` | |

`client/test/apiSurface.test.js` is the guard: it reads every `request(...)` path out of these modules
and every `router.<verb>(...)` registration out of the server, and fails when a path the client calls
is not served. A new endpoint is therefore either mapped here and called, or it is not called at all.
