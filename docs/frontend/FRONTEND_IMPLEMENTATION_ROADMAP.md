# Frontend Implementation Roadmap — Systems Workforce

**Status:** phases 0–2 are built and Phase 3's **data layer** is built; the capability dependency
(D1) is resolved, and Phase 4's role-aware dashboard is built on the server-composed summary: seven
permission-gated sections, each rendered only for the accounts that hold what the screen behind it
requires (see §7). Phase 3's remaining slice — the `DataTable` pattern and the Branches reference
screen — is listed in §6.1 and belongs with the first business module.
**Date:** 2026-12-21 (Phase 3 data layer).
**Reads with:** `FRONTEND_ARCHITECTURE.md` (design and decisions) and `FRONTEND_API_MAPPING.md`
(what the API actually offers).

---

## 1. What this plan optimises for

1. **Ship something real in every phase.** Each phase ends with screens a user can complete a task
   on, not with infrastructure waiting for a screen.
2. **Do not break the 13 working screens.** They stay at their current URLs, with their current
   behaviour, until the phase that deliberately rebuilds them (Phase 10) has a regression run.
3. **Never build a screen on an endpoint that does not exist.** The gap register decides order:
   modules with APIs come before modules without.
4. **One horizontal pass beats fifteen vertical starts.** The primitives, shell and data layer are
   built once (Phases 0–3); after that each module is mostly composition.
5. **Determine authority before drawing permissions.** Navigation cannot be permission-aware until
   the capability payload exists, so that backend change is a gating item, not a nice-to-have.

### 1.1 Two hard dependencies on the backend

| Dependency | Blocks | Workaround if it is not approved |
|---|---|---|
| **D1** — capability payload on `GET /auth/me` (mapping §13 P1) | Permission-aware navigation, per-role dashboards, hiding write actions per permission | Ship "unknown capability mode": only ESS navigation, every permission-gated area absent. Signals the platform is smaller than it is |
| **D2** — a dashboard summary endpoint (mapping §13 P7) | A fast, single-call dashboard | Compose each panel from existing lists; 5–8 requests per dashboard load, and each panel must degrade on its own |

Neither is required to start Phase 0–1. Both are required before Phase 4 can be called complete.

---

## 2. Phase overview

| Phase | Theme | Delivers | Backend needs | Can start now |
|---|---|---|---|---|
| 0 | Baseline and invariants | Token split, `lib/` utilities, structural tests, build/lint/test gates documented | none | **Yes** |
| 1 | Design system and primitives | 20+ UI primitives, table primitive, feedback states, form field, dialogs, toasts — no business screens | none | **Yes** |
| 2 | Shell and capability model | New navigation registry, `CapabilityProvider`, user menu, notifications menu, access-denied and not-found pages, error boundary | **D1** for full behaviour | **Yes** (unknown mode) |
| 3 | Data layer and screen patterns | `useResource`, `useList`, `useMutation`, `DataTable`, filter bar, pagination bar, one reference screen built on them | none | **Yes** — the data layer is **done**; the table pattern and reference screen are **not started** (§6.1) |
| 4 | Dashboards | Role-aware admin and operations dashboards from real data; employee dashboard kept | D1, D2 (or composed panels) | After 2–3 |
| 5 | Organisation module | Branches, locations, departments, designations, positions (list, detail, create, edit; hierarchy views) | none | After 3 |
| 6 | Employees and review queues | Directory, employee profile with five lifecycle actions, create/edit, profile-change and cancellation review queues | none | After 5 |
| 7 | Attendance administration | Records list and detail, per-employee history, summary, corrections queue with decisions, finalisation | none | After 6 |
| 8 | Schedule configuration | Shifts, work schedules (7-day grid), assignments panel, holidays | none | After 6 |
| 9 | Leave administration | Types, policies, approval queue with decisions, balances and adjustments, accrual runs, reports | none | After 7 |
| 10 | ESS redesign | Existing 11 ESS screens rebuilt on the design system, same URLs, same behaviour | none | After 9 |
| 11 | Administration | Users, roles, permissions, scopes, audit viewer | **Blocked** — needs P2–P6 | No |
| 12 | Payroll, office operations, AI | The remaining product surface | **Blocked** — needs P9 and new domains | No |
| 13 | Hardening | Accessibility audit, performance pass, dark mode (optional), documentation | none | After 10 |

### Status against this plan (2026-12-21)

| Phase | State | Evidence |
|---|---|---|
| 0 — Baseline and invariants | **Done** | `styles/tokens/*` + `theme.css` split; `lib/{classNames,format,errors,initials}.js`; `test/apiSurface.test.js` reads the real server route table; gates documented in `client/README.md` |
| 1 — Design system | **Done for the primitives a screen needs today**; the form and data widgets a real form requires (`Combobox`, `DateInput`, `RadioGroup`, `Switch`, `Pagination`, `FilterBar`) are deferred to the phase that uses them, listed in `DESIGN_SYSTEM.md` §7 | `/__ui` gallery in a development build, absent from production; `test/designSystem.test.js`, `test/interaction.test.js`, `test/feedback.test.js` |
| 2 — Shell and capability model | **Done, and now permission-aware.** **D1 resolved** — `/auth/me` and `/auth/login` carry a server-resolved `capabilities` block, so the shell reads real permissions instead of running in unknown mode | Navigation registry in `access/navigation.js`; `CapabilityProvider`; drawer/rail shell; `test/access.test.js`, `test/shell.test.js`, `test/dashboard.test.js`, `test/capabilities.test.js`; payload documented in `docs/backend/CAPABILITY_AND_DASHBOARD.md` |
| 3 — Data layer | **Done for the data layer.** `lib/{query,resourceState,invalidation,mutation}.js`, `hooks/{useResource,useList,useMutation}.js`, five administrator API modules, envelope readers and the full status taxonomy. 137 new tests. `DataTable` predates the phase and is reused as-is; the `status`→table wrapper, the filter and pagination bars, and the Branches reference screen are **not built** — see §6.2 | `test/{queryLib,resourceState,invalidationLib,mutationLib,organisationApi,employeesApi,attendanceAdminApi,scheduleApi,leaveAdminApi,hooks}.test.js`; `test/apiSurface.test.js` covers the new modules without change |
| 4 — Dashboards | **Done (2026-12-23).** `GET /dashboard/summary` composes seven ordered, permission-gated sections from the services that own them (`workforce`, `attendanceToday`, `leave`, `leaveCancellations`, `attendanceCorrections`, `profileChanges`, `leaveBalances`); a section the caller may not see is omitted with a reason, never sent as a zero. The client renders them as **Live totals** beside the `/auth/me` identity and authority facts. Each of the five roles was signed in and verified in a browser — see §7 | `server/test/dashboardSummary.test.js`, `server/test/integration/dashboardSummary.test.js` (five roles against PostgreSQL), `client/test/dashboardSummary.test.js` (15 tests: order, groups, omissions, links, zeros) |

**D1 is resolved** (2026-12-23): `GET /auth/me` and `POST /auth/login` return a `capabilities` block —
effective permissions, the scope of each, the roles behind them, and any conflict the resolver refuses —
along with `GET /dashboard/summary`, which returns the panels' counts and omits with a reason any panel the
caller may not see. See `docs/backend/CAPABILITY_AND_DASHBOARD.md`. **D2** dissolved rather than landed:
instead of a per-panel read of every module, the summary composes the sections whose numbers the owning
services already enforce, so the dashboard reads one endpoint and cannot disagree with the screen behind
a count. What it still cannot show — headcount by active status, a 14-day leave calendar, the leave
liability in money — has no service to compose it from, and the panels that would need those numbers are
the ones §7 records as remaining.

The interface still never claims a permission the server did not grant: `capabilities: null` is read as
`unknown` (draw nothing, say so), an empty permission set as `known` with no role, and no screen infers
authority from `accountType`.

---

## 3. Phase 0 — Baseline and invariants

> **Status: done (2026-12-21).** The split, the helpers, the structural test and the documented gates
> all exist. One deviation: `lib/debounce.js` and `lib/initials.js` were not needed in the forms planned
> here — `initials` exists, `debounce` does not, because no screen debounces input yet.

**Goal:** make the existing codebase safe to change, with no visible change.

| Work | Files | Done when |
|---|---|---|
| Split `index.css` into tokens / base / utilities | `src/styles/{tokens,base,utilities}.css` | Same computed styles; `npm run build` unchanged; screenshots match |
| Move pure helpers into `src/lib/` | `formatDate`, `formatDateTime`, `formatMinutes`, `initials`, `classNames`, `debounce` | Each has a unit test; the modules that used local copies import from `lib/` |
| Extract `lib/errors.js` | One function mapping `{status, code}` → user-facing message | Existing error strings preserved by test |
| Structural test for the API surface | `test/apiSurface.test.js` | The test reads `client/src/api/*.js` and asserts every call targets a path that exists in the server's route list (a checked-in fixture, updated deliberately) |
| Document the gates | `client/README.md` | `npm run lint`, `npm test`, `npm run build` all pass on a clean checkout, and the doc says so |

**Not in this phase:** no component rewrites, no new screens, no dependency additions.

**Exit criteria:** zero behaviour change, all 106 client tests still pass, plus the new ones.

---

## 4. Phase 1 — Design system and primitives

> **Status: done for what a screen needs today (2026-12-21).** Built: `Button`, `IconButton`, `Icon`,
> `Badge`, `Avatar`, `Card`, `PageHeader`, `PageContainer`, `Breadcrumbs`, `Tabs`, `TextField`, `Select`,
> `Textarea`, `Checkbox`, `DataTable`, `Table`, `Skeleton`, `LoadingState`, `EmptyState`, `ErrorState`,
> `InlineNotice`, `Modal`, `Dropdown`/`MenuItem`, `Tooltip`, `Spinner`. Deferred with reasons in
> `DESIGN_SYSTEM.md` §7: `Combobox`, `DateInput`, `RadioGroup`, `Switch` (need a real form, phase 6),
> `Pagination`, `FilterBar` (phase 3), `Drawer`, `ConfirmDialog` (phase 5), `StatCard` (deliberately
> never: a stat card assumes a statistic).

**Goal:** every visual element a module page needs exists once, in `src/components/ui/`.

| Group | Components |
|---|---|
| Layout | `PageHeader`, `Section`, `Card`, `Stack`, `Grid`, `Toolbar`, `SplitPanel` |
| Feedback | `EmptyState`, `ErrorState`, `LoadingState`, `Skeleton`, `InlineNotice`, `FullPageLoader` |
| Data | `DataTable` (columns, sort, row actions, empty/loading/error slots), `DescriptionList`, `StatCard`, `Badge`/`StatusPill`, `Pagination`, `FilterBar` |
| Forms | `FormField`, `Input`, `Select`, `Combobox`, `DateInput`, `Textarea`, `Checkbox`, `RadioGroup`, `Switch`, `FormError`, `FormActions`, `fieldError()` helper |
| Overlays | `Modal`, `ConfirmDialog`, `Drawer`, `ToastProvider`, `DropdownMenu` |
| Navigation | `Tabs`, `Breadcrumbs` (exists), `Icon` (exists — only the 23 names) |

Rules for this phase:

- Each primitive ships with a "component contract" comment: the props, the states it renders, the
  keyboard behaviour, and what it deliberately does not do.
- No primitive reads the API, the auth context or the router. Pure props in, markup out.
- Every primitive renders its `aria-*` attributes and focus states from the start; retrofitting
  accessibility into 40 components later is more expensive than building it once.
- `Icon` only supports the 23 existing names. A phase that needs a new glyph adds it in that phase
  and says so, rather than borrowing a wrong one.

**Exit criteria:** a gallery route (`/__ui`, dev-only, not linked) renders every primitive in every
state, and the build excludes it from production. This gallery is how a reviewer checks the system
without hunting through screens.

---

## 5. Phase 2 — Shell and capability model

> **Status: done, and permission-aware since 2026-12-23.** The registry, the three-state capability
> model, the rail/drawer shell, the account and notification menus, the guards, the error boundary and
> the not-found and access-denied pages exist. **D1 is resolved**, so `/auth/me` carries the caller's
> effective permissions, their scopes and the roles behind them, and the sidebar renders the areas the
> server actually granted. The `unknown` state remains, because it is what the client must do when the
> server cannot resolve authority — not because the payload is missing.

**Goal:** a shell that knows what the user may do, and says so honestly.

| Work | Detail |
|---|---|
| Navigation registry | Replace the flat `navItems.js` with module-owned contributions: each module exports `{ id, label, group, icon, path, permission, element }`. One registry renders the sidebar; a module can be added or removed without editing the shell |
| `CapabilityProvider` | Calls `GET /auth/me` once; exposes `can(permission)`, `status: 'known' \| 'unknown'`, and the scope map if present. `can()` returns `undefined` when the payload is absent — **not** `false` |
| Unknown mode | With no capability payload: only ESS entries plus the dashboard; no permission-gated item is rendered; no write button is shown on any page. A single notice explains that capability data is unavailable. This is the honest fallback, not a degraded guess |
| User menu | Identity, account type, "change password", "sign out", "sign out everywhere" (`POST /auth/logout-all` revokes the session then calls `/login`) |
| Notifications menu | Unread count from `/ess/notifications/unread-count`, latest five, "view all". `403` (no employee record) hides the menu — the count endpoint is ownership-based |
| Access states | `AccessDeniedPage` (403), `NotFoundPage` (404), a route-level `ErrorBoundary` with a "copy details" affordance, and a session-expired redirect that preserves the intended path |
| Route guard | Guarded routes take a `permission` and render `AccessDeniedPage` when `can()` is `false`; when `can()` is `undefined` they render the unknown-mode notice rather than a false denial |
| Topbar search | Removed or disabled with a tooltip. There is no search endpoint (mapping §12.8); a box that does nothing is worse than no box |

**Exit criteria:** sidebar renders from the registry; an admin token with a capability payload sees
organisation and employee entries; the same build with no payload shows ESS only; direct URL access to
a forbidden route produces a real access-denied page, not a blank screen.

---

## 6. Phase 3 — Data layer and screen patterns

> **Status: the data layer is done (2026-12-21); the screen patterns are not started.** §6.1 is what
> was built and why it deviates from the table below; §6.2 is what remains. Nothing in §6.1 was built
> on an endpoint the mapping document did not list, and building it corrected five claims in that
> document (mapping, corrections table).

**Goal:** stop writing fetch logic per screen.

| Work | Detail |
|---|---|
| `useResource(key, load)` | `{ status: 'loading' \| 'ready' \| 'empty' \| 'forbidden' \| 'error', data, pagination, failure, reload }`. Aborts in-flight requests on unmount or key change, and refuses to let a superseded response settle. One place maps `401/403/404/429/5xx` to states |
| `useList({ load, base, filterKeys, sortable })` | Wraps `useResource` with pagination state in the URL query string, so a filtered list is linkable and survives reload. A filter change returns to page one |
| `useMutation(fn, { invalidates, onSuccess })` | `{ run, status, failure, fieldErrors, pending }`; converts `details[]` from the error envelope into per-field errors without screen-specific parsing; one request at a time, enforced synchronously; bumps the invalidation keys on success |
| `DataTable` pattern | The table reads `status` and renders skeleton rows, an empty state with the active filters named, or an error state with retry |
| Reference screen | Build **one** real screen end to end on these pieces: `Branches` list + create + edit, with its three permissions. It is the template every later module copies |
| Query-string helpers | `buildListQuery`/`readListQuery`/`writeListQuery` in `lib/query.js` mirroring the server's parameter names (`page`, `pageSize`, `sort`, `order`, filters) so URLs match the API |

**Exit criteria:** the Branches screen demonstrates list, filter, sort, paginate, create, edit, error,
empty and forbidden states; the four hooks have unit tests with a stubbed `fetch`; no screen contains
a bare `fetch(` or a hand-rolled spinner.

### 6.1 What the data layer is (built)

Five modules, each pure enough to test without a renderer, and three hooks thin enough to hold no
policy of their own.

| Layer | Module | Decides |
|---|---|---|
| Query string | `lib/query.js` | Pagination (`page`, `pageSize` 1–100), the `sort` allowlist per endpoint, `order` of `asc`/`desc`, the filter allowlist (`pickFilters`), and the list's resource key (`listResourceKey`, which keeps a list inside its resource's invalidation subtree). An unset filter is **absent** rather than empty. Refuses a `Date` (a business date is a `YYYY-MM-DD` string) and a page size the server would reject |
| Read state | `lib/resourceState.js` | Five statuses, and the request tracker that stops a superseded response from landing |
| Write state | `lib/mutation.js` | One-at-a-time gate (synchronous, released in `finally`), per-field errors from `details[]` |
| Cache | `lib/invalidation.js` | Hierarchical keys: a bump of `employees` reloads `employees` and `employees:detail:<id>`, never `leave:requests` |
| Transport | `api/client.js` | One door: `credentials: 'include'`, `ApiError`, the eight status getters a screen branches on (`isUnauthenticated`, `isForbidden`, `isNotFound`, `isConflict`, `isUnprocessable`, `isRateLimited`, `isServerError`, `isUnavailable`), and three envelope readers |

The five statuses are the point of the phase. `EMPTY` is not `LOADING` and not `ERROR`; `FORBIDDEN` is
an answer, not a fault; a `401` is an error that names signing in because the guards will have already
moved the user. A zero count is **content**, so a dashboard saying "0 employees" is never rendered as
an empty state.

API modules added, all with tests that pin the path, the verb, the query the server's validator
actually reads, and the body:

| Module | Surface |
|---|---|
| `api/organisation.js` (31) | organisation, branches, locations, departments, designations, positions, and the one-level `children`/`parent`/`reports` reads |
| `api/employees.js` (9) | directory, profile, and the five lifecycle operations |
| `api/attendanceAdmin.js` (9) | records, per-employee history, summary, corrections queue and decisions, finalisation, direct correction |
| `api/schedule.js` (14) | shifts, work schedules with the seven-day grid, assignments, holidays |
| `api/leaveAdmin.js` (30) | configuration, cursor queue, requests and decisions, balances, accrual runs, reconciliation, reports |

Each module whitelists its filters and its sort columns, so a screen cannot send another endpoint's
spelling: a misspelt filter is *ignored* by the server (`parseListQuery`), which is exactly the kind of
silent failure the whitelist prevents.

### 6.2 What remains in this phase

1. `FilterBar` and `PaginationBar` — no such primitives exist yet, and `paginationView(pagination)`
   (which they will read) is written and tested. `DataTable` **does** exist from Phase 1 and already
   renders an empty state inside the table's own geometry; what is missing is a wrapper that maps the
   hook's five statuses onto it — skeleton rows while loading, `ErrorState` in place of rows, and
   `AccessDenied` for `forbidden`.
2. The Branches reference screen on `/organisation/branches`, proving the pattern against a real
   backend, as the exit criteria above require.
3. A component-level test of `useResource` and `useMutation`. Both need a renderer, and the project has
   none by design (no Jest, no testing-library); the pure modules behind them carry the behavioural
   tests instead. Wire one only when a screen needs it.

---

## 7. Phase 4 — Dashboards

> **Status: done (2026-12-23).** `GET /dashboard/summary` composes seven ordered sections, each read
> through the service that owns the screen behind it and each gated by that screen's permission
> (`docs/backend/CAPABILITY_AND_DASHBOARD.md` §3). The dashboard renders them as **Live totals**
> beside the identity and authority facts from `/auth/me`. A section the caller may not see is
> omitted with a reason and named under one explanation, so a role that holds one permission reads a
> deliberate page rather than a broken one. The table below is kept as the specification it was
> written as, with its gaps now stated in §7.2 instead of being left to arrive.

### 7.1 What the summary returns, and why each section exists

| Section | Permission | Screen behind the count | What a holder sees |
|---|---|---|---|
| `workforce` | `employee.read` | `/employees` | employees the caller's scope reaches |
| `attendanceToday` | `attendance.read` | `/attendance/summary` | today's records, reduced to `records` and `byStatus` |
| `leave` | `leave.approve` | `/leave/queue` | requests awaiting a decision |
| `leaveCancellations` | `leave.update` | `/leave/cancellations` | cancellation requests awaiting a decision |
| `attendanceCorrections` | `attendance.approve` | `/attendance/corrections` | corrections awaiting a decision |
| `profileChanges` | `employee.update` | `/people/profile-changes` | profile changes awaiting a decision |
| `leaveBalances` | `leave_balance.read` | `/leave/balances` | balances and the days they add up to |

The order above is the order they render in, composed on the server: the client does not sort, group or
re-rank sections, and a section that gains a permission check does not need a client change. Every row
links to the screen it counted, and the link is only offered where the caller can open that screen.

Today's attendance is counted for the **server's** business date, not the browser's, and the panel
prints the date it counted for — a dashboard read at 00:30 cannot silently show yesterday's day.

### 7.2 What phase 4 still does not show

None of these is a permission problem; each needs a number no service currently produces.

| Wanted | Why it is absent |
|---|---|
| Headcount split active / inactive | `employee.read` supports a list, but no aggregate by `isActive`; the section counts employees, full stop |
| Leave calendar for the next 14 days | `GET /leave/reports/calendar` exists; it is a per-day breakdown, not a summary figure, and belongs on the report screen |
| Accrued leave liability in money | The liability report is quantity-based today; no currency value is computed anywhere |
| Attendance summary "for the period" | The section reports today only. A period summary is a report with its own filter state, which is the attendance report's job |
| Unread notifications | No notification store |

Each is added as a section when the owning service computes it, which keeps the rule this plan started
with: a panel arrives with the screen that can act on it, never before.

### 7.3 Verification

The five roles were signed in against a real server and a real PostgreSQL database, through the built
client, and each was checked in the browser:

| Role | Sections | What the screen showed |
|---|---|---|
| `SYSTEM_ADMIN` | 7 of 7 | every section, from `/auth/me` (`44` permissions) and the summary. Verified in the integration suite and in an earlier browser run; the development administrator's password is not used for scripted sign-in, so this role was not re-verified in a browser for phase 4 |
| `HR_ADMIN` | 7 of 7 | `3` employees; today's attendance for `23 Dec 2026` (`1` record, `1` missing punch); `1` leave; `0` cancellations; `2` corrections; `1` profile change; `3` balances / `24.33` days |
| `HR_MANAGER` | 7 of 7 | identical figures to `HR_ADMIN`, `17` permissions, scope `department`. The two roles differ in the demo data only where the data does — every employee sits in `Engineering`, so a department-scoped holder reaches all of them |
| `DEPARTMENT_MANAGER` | 5 of 7 | the same five minus cancellations and profile changes; **Leave cancellations · Profile changes** named in one line with the permission explanation, `13` permissions |
| `OPERATIONS_MANAGER` | 1 of 7 | today's attendance only; the six others named in one line; `12` permissions, scope `branch` |

States checked in the same browser run: the **live** payload for each role, the **error** state (the
endpoint forced to `500` — "Something went wrong / Try again" inside the panel, the rest of the page
still live, and Try again recovering once the fault was removed), and **navigation** (the corrections
count opened `/attendance/corrections` on the same pending rows). Two departments in the integration
suite cover the scope-filtered case the demo data cannot show, since every seeded employee is in
`Engineering`. The temporary verification accounts were revoked and soft-deleted when the run ended.

### 7.4 The original panel specification

Kept as written, because §7.1 was derived from it and a later reader should be able to see what was
promised before the endpoint existed.

**Goal:** a dashboard that shows real counts for the user's actual permissions.

| Role | Panels (each panel names its endpoint) | Permission gate |
|---|---|---|
| `SYSTEM_ADMIN` / `HR_ADMIN` | Headcount (`GET /employees?pageSize=1` → `pagination.total`), active vs inactive (`GET /employees?isActive=false&pageSize=1`), pending leave (`GET /leave/queue?limit=1` → `pendingTotal`), pending corrections (`GET /attendance/corrections?status=PENDING&pageSize=1`), today's absences (`GET /attendance/summary?from=today&to=today&groupBy=status`), accrued leave liability (`GET /leave/reports/liability`) | `employee.read`, `leave.approve`, `attendance.approve`, `attendance.read`, `leave_balance.read` |
| `HR_MANAGER` | Pending leave, pending corrections, pending leave cancellations, team absences today, leave calendar for the next 14 days (`GET /leave/reports/calendar`) | `employee.read`, `leave.approve`, `attendance.approve`, `leave.update`, `attendance.read`, `leave.read` |
| `DEPARTMENT_MANAGER` | Attendance summary for the period, corrections queue, pending leave, absences today | `attendance.read`, `attendance.approve`, `leave.approve` |
| `OPERATIONS_MANAGER` | Attendance summary for the period and structure counts only — **no approval panel and no employee panel**, because it holds neither `attendance.approve` nor `employee.read` | `attendance.read` |
| Employee with no admin grant | Their own next shift, balance summary, pending requests, unread notifications — the current `EmployeeDashboard` | ownership only |

Rules:

- Every panel is independently loadable: one failing endpoint shows an error inside its card, never a
  blank page. This is what makes the missing summary endpoint (D2) survivable.
- Every count is a real `pagination.total` or a documented field — never "number of rows on this
  page", which would understate a long queue.
- A panel whose permission is absent is not rendered, and the layout must look deliberate with three
  panels missing, not broken.
- If D2 lands, the panels read one endpoint and this table becomes the specification for it.

**Exit criteria:** signing in as each of the five roles shows a different, working dashboard; every
number is traceable to an endpoint in the mapping document. Met, with one honest caveat: roles that
differ only in permission produce different dashboards, and roles that differ only in scope produce
different **numbers** on the same sections — but only where the data separates them. `HR_ADMIN` and a
department-scoped `HR_MANAGER` read the same seven sections and, in demo data where every employee is
in one department, the same figures; the integration suite proves the figures diverge once a second
department exists.

---

## 8. Phase 5 — Organisation module

**Goal:** the structural data every other screen depends on becomes editable.

| Screen | Routes | Permissions | Notes |
|---|---|---|---|
| Branch list / detail / create / edit | `/organisation/branches`, `/:id` | `branch.read`, `branch.create`, `branch.update` | No delete: deactivate. `timezone` and `currency` are validated enums |
| Location list / detail / create / edit | `/organisation/locations`, `/:id` | `location.read`, `location.create`, `location.update` | Nested sets; the detail screen shows `children` and offers "add child". `DELETE` exists and must be guarded by a confirm that names what happens on failure |
| Department list / detail / create / edit | `/organisation/departments`, `/:id` | `department.read`, `department.create`, `department.update` | Parent picker reads `children` lazily; a full tree is not available in one call |
| Designation list / create / edit | `/organisation/designations` | `designation.read`, `designation.create`, `designation.update` | Grade field is free text |
| Position list / detail / create / edit | `/organisation/positions` | `position.read`, `position.create`, `position.update` | Branch and department are derived from the location and department fields — read the create body in mapping §4.5 before building the form. `isApproved` is not editable and must be shown as a read-only fact |

Shared components introduced here and reused later: hierarchy path breadcrumb, parent picker,
reference-code input with the server's code/name validation messages.

**Exit criteria:** an admin can build a branch → department → position tree from the UI alone, and
the employee create form's pickers then have real data.

---

## 9. Phase 6 — Employees and review queues

**Goal:** the largest module, and the one every other module links into.

| Screen | Routes | Permissions | Notes |
|---|---|---|---|
| Employee directory | `/employees` | `employee.read` | Server-side filters: branch, department, position, employment type/status, manager, category, active flag, text search. The list returns `DirectoryEntry` — no date of birth, no personal contact. Do not "helpfully" fetch profiles per row |
| Employee profile | `/employees/:id` | `employee.read` | Tabs: Overview (profile), Employment (assignment + status + dates), Documents (download only — there is no employee document list endpoint, so the tab lists the documents returned with the profile if any, otherwise states that HR holds them) |
| Create employee | `/employees/new` | `employee.create` | Branch and department are **not** inputs: they come from the position. The form shows the derived branch/department as read-only text as soon as a position is chosen |
| Edit employee | `/employees/:id/edit` | `employee.update` | Only the personal/contact fields the PATCH accepts. Everything structural routes to the lifecycle actions |
| Lifecycle actions | dialogs on the profile | `employee.confirm`, `employee.transfer`, `employee.promote`, `employee.status_update`, `employee.terminate` | One dialog per action with only that action's fields. Effective date is required; reason optional. The transfer dialog has no department picker — it displays the department implied by the chosen position |
| Profile-change review queue | `/people/profile-changes` | `employee.update` | Approve/reject with a comment |
| Leave-cancellation review queue | `/leave/cancellations` | `leave.update` | Approve/reject with a comment. Distinct audience from the leave queue |

> **Status: the profile-change queue shipped (2026-12-23), after Phase 10.** It lives in its own
> module, `client/src/modules/people/`, with `api/people.js`, its own paths, view model and route
> table; ESS keeps the employee's own screen under `/employee/profile/change-requests`. The queue pages
> through `requests`, filters by `status` and `fieldKey` only (the endpoint takes no `sort`), names the
> employee by number and name because the payload carries no id, and shows a decided row's comment. See
> `AGENTS.md` for the contract and the browser pass.

Deliberately absent, each with a one-line reason shown in the UI where a user expects it: employment
history (no endpoint), employee delete (no route), photo upload (no route), bulk import (no endpoint).

**Exit criteria:** create → view → lifecycle actions → profile visible; a manager scoped to one
department sees only their people; a profile outside scope is a 404 with the platform's not-found
page, not a permission error.

---

## 10. Phase 7 — Attendance administration

**Goal:** the screens an attendance supervisor and an HR officer use every day.

| Screen | Routes | Permissions | Notes |
|---|---|---|---|
| Attendance records | `/attendance` | `attendance.read` | Filters: employee, branch, department, status, date range. Columns: date, employee, scheduled, in/out, worked, late, status, corrected flag |
| Record detail | `/attendance/:id` | `attendance.read` | Includes the employee summary; the direct-edit action lives here |
| Direct edit | dialog | `attendance.update` | Requires a reason of 10–500 characters and at least one change. `null` is refused by the server: "erase the punch" and "was never punched" must not look the same, so the UI must offer the status field rather than an empty value |
| Per-employee history | `/attendance/employees/:employeeId` | `attendance.read` | Reached from the employee profile and the records list |
| Summary | `/attendance/summary` | `attendance.read` | `groupBy=status\|department\|branch`; renders `totals`, `byStatus`, `groups[]`, `daily[]`. An empty scope renders zeros, not an empty page |
| Corrections queue | `/attendance/corrections` | `attendance.approve` | Page-based. Approve/reject with an optional comment (≤ 300). After a decision the row leaves the queue — refetch the page, do not mutate locally and hope |
| Finalisation | dialog on the summary screen | `attendance.update` | Range ≤ 7 days, requires a confirm naming both dates and warning that absence rows will be written |

**Exit criteria:** a supervisor can review a month of records, correct one with a reason, approve a
correction, and produce an absence run for last week — with every write audited server-side.

---

## 11. Phase 8 — Schedule configuration

**Goal:** the configuration attendance depends on, without pretending to be a roster planner.

| Screen | Routes | Permissions | Notes |
|---|---|---|---|
| Shifts | `/schedule/shifts` | `shift.read`, `shift.create`, `shift.update` | `HH:MM` inputs; `crossesMidnight` derived from the times and shown, not asked |
| Work schedules | `/schedule/work-schedules` | `shift.read`, `work_schedule.create`, `work_schedule.update` | Seven-row weekday grid: working day toggle + shift select per row. One save writes the whole pattern |
| Assignments | employee profile panel `/employees/:id` and `/schedule/assignments?employeeId=` | `shift.read`, `schedule.assign` | Per-employee only. Close (set `effectiveTo`) is the only mutation on an existing assignment; there is no extend |
| Holidays | `/schedule/holidays` | `shift.read`, `shift.create`, `shift.update` | Gated on the **shift** permissions — there is no `holiday.*` code. Filter by branch, type and active flag; no year filter exists, so a year view is a client-side grouping of a filtered list and must say so when the list is paginated |

**Exit criteria:** an administrator can define a shift, put it in a weekly pattern, assign the pattern
to an employee from a date, and see the effect in that employee's ESS schedule screen.

---

## 12. Phase 9 — Leave administration

**Goal:** the queue, the rules and the ledger — the module with the most invariants.

| Screen | Routes | Permissions | Notes |
|---|---|---|---|
| Leave types | `/leave/types` | `leave.read`, `leave_type.update` | Not paginated (`?activeOnly`). Boolean rules are required fields |
| Leave policies | `/leave/policies` | `leave.read`, `leave_type.update` | The 30-field form is the largest form in the product: group it (entitlement, accrual, carry-forward, eligibility, documents, scope). `VERIFIED` is not selectable — verification is its own dialog requiring a reference |
| Statutory verification | dialog | `leave_type.update` **and** `leave_balance.update` | Show the two-permission requirement in the disabled state's tooltip, otherwise it looks like a bug |
| Approval queue | `/leave/queue` | `leave.approve` | **Cursor-based.** Shows `pendingTotal` as the queue size and `total` as the page size; `anomalies.missingSubmittedAt > 0` renders a notice. Decisions leave the row; the next page is fetched with `nextCursor` |
| Requests list | `/leave/requests` | `leave.read` | Page-based, different filters from the queue — a deliberate difference that must not be "unified" |
| Request detail | `/leave/requests/:id` | `leave.read` | Days, history, and the attendance projection (`leave.update`) for approvers |
| Balances | `/leave/balances/:employeeId` | `leave_balance.read` | Renders `cacheConsistent`; a mismatch is a visible warning with both numbers |
| Adjustments and opening balances | dialogs | `leave_balance.update` | `operationKey` is an idempotency key: generate a UUID per submit and reuse it on retry, never regenerate on a network error |
| Accrual runs | `/leave/accruals` | `leave_accrual.execute` | Four destructive-by-nature actions (run, carry-forward, expiry, rebuild) plus reconcile. Each is a confirm with a dry-run option where the API supports it (`dryRun`) |
| Reports | `/leave/reports` | `leave.read` / `leave_balance.read` | Calendar, summary, payroll inputs, liability. Label payroll inputs as a leave report, not payroll |

**Exit criteria:** an approver clears the queue with cursor paging; an administrator adjusts a balance
idempotently; a rebuild dry run reports what it would change and changes nothing.

---

## 13. Phase 10 — ESS redesign

> **Status: done (2026-12-23).** The 11 screens are rebuilt on the phase 1–3 primitives as thin views
> over the unchanged `ess/viewModel.js`: no URL, request, guard or view-model changed, and the client
> suite grew from 586 to 600 tests rather than being replaced. `styles/ess.css` is deleted; the module's
> own rules live in `styles/modules/ess.css`, imported with the other module sheets. Walked in a
> browser as a linked employee: the dashboard, attendance (check-in recorded), schedule, corrections
> (a request sent and withdrawn), the requests list and a leave detail (a draft withdrawn),
> documents, profile, change requests (validation), leave cancellations (a request withdrawn) and the
> inbox (one notification marked read). Two defects were found this way and fixed: the corrections
> table dropped its withdraw confirmation when the page refetched around it, and the requests table
> labelled a leave row's empty day column "Working day".

**Goal:** the 11 working ESS screens move onto the design system with **no behavioural change**.

Screens: dashboard (employee), attendance, corrections, schedule, profile, requests list, request
detail, documents, notifications, profile change requests, leave cancellations.

Method, in this order:

1. Freeze current behaviour with the existing 19 + 10 + 9 + 18 ESS tests (see architecture §6).
2. Rebuild each screen as a thin view over the existing view-models — the view-models do not change
   in this phase, so a regression is a rendering regression, not a logic regression.
3. Keep URLs identical (`src/ess/paths.js`). If a URL must change, add a redirect in the same commit.
4. Re-run the same tests after each screen; the test count must not drop.

**Exit criteria:** the ESS screens look like the new product, behave exactly as before, and every
previously passing test still passes unchanged.

---

## 14. Phase 11 — Administration (blocked)

Cannot start: no user, role, permission, scope or audit endpoint exists (mapping §11). The phase is
listed so nobody plans around it: it opens only after P2–P6 are delivered and their contracts are
added to the mapping document.

When it does open: users (list, deactivate, reset password), roles (list, permission grants),
per-user role assignments with scope and effective dates, the permission catalogue, and an audit
viewer with entity and actor filters.

## 15. Phase 12 — Payroll, office operations, AI (blocked)

No endpoints and, for most, no models. Building UI here would be building a mock. If stakeholders
want to see the direction, a static prototype clearly labelled "not connected" is acceptable —
shipping it as product functionality is not.

---

## 16. Phase 13 — Hardening

| Work | Detail |
|---|---|
| Accessibility pass | Keyboard-only walkthrough of every route; focus trap in modals; `aria-live` on async results; contrast check of the token set including status colours |
| Performance | Route-level code splitting; the module registry must lazy-load; measure the employee list at 200 rows and the leave queue at `limit=500` |
| Responsive pass | Admin tables collapse to cards below 768px; filters become a sheet |
| Error budget | Every `status` the server can return is mapped somewhere visible: 400 field errors, 401 redirect, 403 access page, 404 not-found, 409 conflict message, 422 rule violation, 429 retry countdown from `Retry-After`, 500 error page |
| Documentation | A short "add a module" guide: create the folder, export the registry entry, add tests, update the mapping document |

**Dark mode** is optional and last: the token layer supports it only if Phase 0 kept colours in
tokens rather than components. If that was not achieved, dark mode is a separate project.

---

## 17. Definition of done for a screen

A screen is finished when all thirteen are true. This list is the review checklist, not a suggestion.

1. Its route is registered through the module registry with the permission that guards it.
2. Loading, empty, error, forbidden and not-found states each render something deliberate.
3. The empty state names the active filters and offers the action that would change the result.
4. Every write goes through `useMutation`; server `details[]` appear on the fields they name.
5. Destructive or side-effecting actions ask for confirmation and name what will change.
6. Pagination or cursor state is in the URL, so the view is linkable and reloadable.
7. Permission-gated controls are absent (not disabled) for users without the permission — except
   where the server would accept the action and the only obstacle is the UI.
8. The API calls it makes appear in `FRONTEND_API_MAPPING.md`, with the exact permission.
9. No `fetch(` outside `src/api/`; no business rule re-implemented that the server already enforces.
10. Keyboard operable, labelled inputs, `aria-live` on async updates.
11. Tests cover the view-model logic and the error mapping with a stubbed `fetch`.
12. `npm run lint`, `npm test` and `npm run build` pass.
13. The screen has been exercised as at least two different roles, one of which lacks the write
    permission.

---

## 18. Module conventions

```
src/modules/<module>/
  index.js                 registry entry: { id, label, group, icon, path, permission, routes }
  pages/                   one file per route
  components/              module-only composition
  viewModels.js            pure functions: API payload → view model (testable, no React)
  test/                    node --test files for viewModels + hooks
src/api/<module>.js        one function per endpoint, named after the action, not the URL
```

Rules:

- `src/api/*` knows the paths, the methods and the payload shapes; it does not know about React.
- `viewModels.js` holds every transformation worth testing: status labels, date formatting, derived
  flags (`canWithdraw`, `cacheConsistent` warnings). This is the layer the existing 106 tests already
  cover for ESS, and it is why those tests can survive a redesign.
- A module never imports from another module's `components/`. Shared things move to
  `components/ui/` or `lib/`.
- The registry entry is the only file the shell reads.

---

## 19. Risks and how each is caught

| Risk | Trigger that shows it is happening | Mitigation |
|---|---|---|
| Permission model guessed in the client | A hardcoded role→menu map appears in the codebase | Banned by review; unknown mode until D1 lands |
| Endpoint drift between client and server | A call to a path with no route | Phase 0 structural test against a checked-in route fixture |
| Two pagination styles "unified" by accident | The leave queue starts using `page`/`pageSize` | The mapping document states the difference; review enforces it |
| Cache/ledger numbers presented as one truth | A screen shows `availableDays` without `cacheConsistent` | Phase 9 checklist item; the balance component takes the whole row |
| Placeholder pages mistaken for features | A nav item with a route but no screen | Phase 2 removes every nav item without a registry entry |
| ESS regression during redesign | Test count drops or a path changes without a redirect | Phase 10's four-step method |
| Hidden writes | Finalisation or an accrual run firing from a stray click | Confirm dialogs mandated in Phases 7 and 9 |
| Accessibility retrofitted late | Modals without focus traps appear in review | Phase 1 builds `aria-*` into primitives |
| Scope errors read as permission errors | A 404 renders "you do not have access" | 404 and 403 have separate pages and separate copy |

---

## 20. What this roadmap deliberately does not do

- Build any screen for payroll, recruitment, performance, training, workforce operations, office
  services, cafeteria, helpdesk, assets, facilities, meetings, visitors, parking, grievances,
  announcements, reports or AI. There is no API behind them.
- Add a UI component library or a state-management dependency. The current stack (React 19, react-router
  7, hand-written CSS) is enough, and a redesign is the wrong moment to change three things at once.
- Introduce TypeScript. The project is JavaScript by instruction, and the view-model layer plus tests
  is where correctness is defended instead.
- Guess the permission model. Unknown mode is the fallback until the capability payload exists.
- Touch the server, the database or any migration. Every dependency in this plan is a **request** to
  the backend, recorded in the mapping document, and implemented behind its own review.

---

## 21. Questions that need answers before Phase 4

1. **D1 — capability payload.** Approved? If yes, when? If no, accept unknown mode permanently and
   ship a smaller product.
2. **D2 — dashboard endpoint.** Approved, or do we accept 5–8 requests per dashboard load?
3. **Employee documents.** HR holds them, but with no list endpoint the profile can only show what
   arrives with the profile. Is the documents tab acceptable, or is a list endpoint needed first?
4. **Photo upload.** Employees cannot set a photo. Accept initials avatars, or request an upload route?
5. **Employment history.** Auditors will ask for it. No endpoint exists. Is P3 approved?
6. **Audit viewer.** The data is written and unreadable. Is P2 approved, and is it a Phase 11 item?
7. **Role names.** Should the five system roles be renamed for the business (HR Officer, HR Manager,
   Operations Manager, Department Manager, Administrator)? Renaming is cosmetic and safe; inventing
   roles is not.

---

## 22. The first two weeks, concretely

1. Phase 0: token split, `lib/` helpers with tests, error mapper, structural API test, README gates.
2. Phase 1: layout, feedback, data and form primitives; the `/__ui` gallery.
3. Phase 2: module registry replacing `navItems.js`; `CapabilityProvider` in unknown mode; access,
   not-found and error pages; user and notification menus.
4. Phase 3: the four hooks, the table pattern, and the Branches screen as the reference.

At the end of two weeks the product should look unchanged except that navigation is honest, the
primitives exist, and one real admin screen works from URL to database. That is the earliest point at
which the rest of this plan can be estimated honestly rather than guessed at.
