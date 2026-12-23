# Frontend Architecture — Systems Workforce

**Status:** assessment and design, written before any frontend code changed. Phases 0–2 of the roadmap
have since been built against it: the design system, the shell and the capability model now exist, and
`DESIGN_SYSTEM.md` records what was built.
**Date:** 2026-12-23.
**Scope:** the whole client (`client/`), the API surface it must talk to (`server/src/routes`,
`server/src/validation`, `server/src/provisioning`), and the component, state and design-system
architecture the remaining modules will be built on.

**Companion documents**

| Document | What it answers |
|---|---|
| `FRONTEND_API_MAPPING.md` | Which endpoints exist, what they accept and return, what permission each needs, and which requested features have no API at all |
| `FRONTEND_IMPLEMENTATION_ROADMAP.md` | The order to build in, per-phase pages, components, APIs, permissions, tests and completion criteria |
| `DESIGN_SYSTEM.md` | What was actually built: tokens, primitives, patterns, accessibility rules, and what is deliberately still missing |

---

## 1. How this assessment was produced

Every statement below is traceable to a file. The client was read in full (74 files, 11 230 lines of
JS/JSX/CSS/HTML);
the server's 21 route modules (144 route registrations), its 19 validation modules and its
provisioning catalogues were read to establish what each screen can actually call and what authority
each call needs. The role→permission data in §7 was produced by importing the real catalogues
(`server/src/provisioning/roleCatalogue.js`) rather than transcribed from documentation.

Two things this document does **not** claim:

- It does not claim any module is finished. Only the employee self-service surface is built end to
  end; everything else is either absent or a deliberate placeholder (§2.6).
- It does not invent endpoints. Where a feature has no API, it is named as unavailable in
  `FRONTEND_API_MAPPING.md` §12 (gap register) and the backend work is listed separately in §13.

---

## 2. What exists today

### 2.1 Stack and build

| Concern | Reality |
|---|---|
| Framework | React 19.3.1 (`react`, `react-dom`), function components and hooks only |
| Routing | `react-router-dom` 7.18.8, `createBrowserRouter` with data-router `handle` metadata |
| Build | Vite 8.4.5 + `@vitejs/plugin-react` 6.3.1 |
| Lint | `oxlint` 1.98.0 with `react/rules-of-hooks` as an error |
| Tests | `node --test` (built-in runner). No DOM renderer, no testing library, no jsdom |
| Styling | Plain CSS, imported once from `src/index.css`; custom properties as design tokens |
| Language | JavaScript and JSX only; no TypeScript, no `.ts`/`.tsx`, no prop-types package |
| API access | `fetch` through one module (`src/api/client.js`); no axios, no react-query, no state library |

Dependencies are deliberately minimal: three runtime packages — `react`, `react-dom` and
`react-router-dom`. Any addition is a decision to record (§9.2, D-F9).

### 2.2 Entry points

| File | Role |
|---|---|
| `index.html` | Single root element, `#root`; title "Systems Workforce" |
| `src/main.jsx` | `createRoot` + `StrictMode`, imports `index.css` |
| `src/App.jsx` | `AuthProvider` wraps `RouterProvider` |
| `src/app/router.jsx` | Every route, its layout, and its page metadata (`handle`) |

### 2.3 Routing, as configured

Routes are grouped by the guard they obey, not by module. `handle` carries the page chrome:

```js
{ path, element, handle: { title, roleLabel, description, breadcrumbs, dashboardPath } }
```

| Path | Page | Guard group | State today |
|---|---|---|---|
| `/` | `PlaceholderPage` (landing, links to three dashboards) | public | Working, but a stop-gap |
| `/login` | `LoginPage` | signed-out only | **Complete** |
| `/change-password` | `ChangePasswordPage` | signed-in, password change owed | **Complete** |
| `/admin/dashboard` | `AdminDashboard` | signed-in | **Placeholder** — static panel, no data |
| `/operations/dashboard` | `OperationsDashboard` | signed-in | **Placeholder** — static panel, no data |
| `/employee/dashboard` | `EmployeeDashboard` | signed-in | **Complete** (context + today's attendance) |
| `/employee/attendance` | `EmployeeAttendancePage` | signed-in | **Complete** |
| `/employee/schedule` | `EmployeeSchedulePage` | signed-in | **Complete** |
| `/employee/corrections` | `EmployeeCorrectionsPage` | signed-in | **Complete** |
| `/employee/requests` | `MyRequestsPage` | signed-in | **Complete** |
| `/employee/requests/:type/:id` | `MyRequestDetailPage` | signed-in | **Complete** |
| `/employee/documents` | `MyDocumentsPage` | signed-in | **Complete** |
| `/employee/profile` | `EmployeeProfilePage` | signed-in | **Complete** (read-only) |
| `/employee/profile/change-requests` | `ProfileChangeRequestsPage` | signed-in | **Complete** |
| `/employee/leave/cancellations` | `LeaveCancellationPage` | signed-in | **Complete** |
| `/employee/notifications` | `NotificationsPage` | signed-in | **Complete** |
| `*` | `PlaceholderPage` (404) | public | Working |

That is **13 finished screens**, 2 placeholder dashboards, a stop-gap landing page and a 404.

### 2.4 Application shell

| File | What it does | Verdict |
|---|---|---|
| `src/layouts/AppLayout.jsx` | Shell: sidebar + scrim + topbar + `main`; reads the deepest `handle` for title/badge/description/breadcrumbs; initials avatar; sign-out; closes the drawer on Escape and on navigation | **Keep**, extend |
| `src/layouts/Sidebar.jsx` | Brand block, grouped nav from `navItems.js`; a nav item without `to` renders as a non-interactive "Soon" row | **Replace** the item list; keep the component |
| `src/layouts/Topbar.jsx` | Menu button, a **read-only** search input labelled "not available yet", a notification bell that is **disabled**, avatar with a profile menu whose Profile/Settings entries are **disabled**, working Sign out | **Rebuild** search, bell, profile menu |
| `src/layouts/navItems.js` | 21 nav items in 4 groups: **1 real** (Dashboard), 20 without a destination | **Replace** with a permission-aware registry |
| `src/app/PlaceholderPage.jsx` | Centered card used for the landing page and 404 | Keep; add a real `NotFoundPage` |

Layout metrics and responsive behaviour are in `src/styles/layout.css` (668 lines): a 272 px sidebar
with a 76 px collapsed rail on desktop, and an off-canvas drawer with a scrim below 1024 px. The
skip-link, focus ring and reduced-motion rules are already correct and must be preserved.

### 2.5 Authentication and session

```
AuthProvider (src/app/providers/AuthProvider.jsx)
  ├─ one shared GET /auth/me on mount (StrictMode-safe: single in-flight promise)
  ├─ 401 anywhere  → mark anonymous (session ended)
  ├─ 403 anywhere  → one fresh /auth/me (catches an administrator-forced password change)
  ├─ login / logout / changePassword / refresh
  └─ flash state carried across the post-change sign-out (email + "password changed")
AuthContext (src/context/AuthContext.js) → useAuth() (src/hooks/useAuth.js)
Guards (src/auth/guards.jsx) → resolveGuard() in src/auth/session.js (pure, 17 tests)
```

The session is an `HttpOnly` cookie. Nothing is written to `localStorage`, `sessionStorage` or a
readable cookie, and the client never sees the token. **Keep this exactly as it is.** It is the
strongest part of the existing client, and `server/src/api` contracts depend on it.

`resolveGuard` already encodes four decisions that the redesign must not lose: wait while the
session is restored, never return a signed-out user to an authentication screen, send a
password-blocked account to `/change-password` from any protected route, and validate
post-login redirect targets (`//evil.example`, `javascript:`, backslashes are refused).

### 2.6 What "not implemented" means in the current code

Two dashboards are static panels that say so in their own text:

> "Administration workspace not implemented … No business data is displayed yet."

The sidebar advertises 22 modules that do not exist; each renders as a "Soon" row. This is honest,
but it is also the clearest measure of the distance to a complete platform: **the navigation
promises a platform the UI does not yet have, and 20 of its 21 entries lead nowhere.**

### 2.7 Data layer

| File | Contents |
|---|---|
| `src/api/client.js` | `request`, `requestMultipart`, `ApiError` (`isUnauthenticated`, `isForbidden`, `isValidation`, `isUnavailable`, `messageFor(field)`), auth-error handlers, envelope unwrapping, 401/403 hooks |
| `src/api/auth.js` | `fetchMe`, `login`, `logout`, `changePassword` |
| `src/api/attendance.js` | `fetchOverview`, `fetchSchedule`, `checkIn`, `checkOut`, `fetchCorrections`, `requestCorrection`, `cancelCorrection` |
| `src/api/leave.js` | `withdrawRequest` |
| `src/api/ess.js` | 18 functions covering context, profile, requests, documents, profile changes, upload, notifications, leave cancellations |

`ApiError` normalisation and the "one module owns `fetch`" rule are **keep as-is**. Every new module
adds its own thin endpoint module; none of them calls `fetch` directly.

### 2.8 Hooks

| Hook | Purpose | Reuse |
|---|---|---|
| `useEssResource(loader)` | One read with `loading/ready/error`, retry counter, abort-on-unmount, StrictMode-safe | **Generalise** into `useResource` for every module |
| `useEssAction(action)` | One write, single-flight gate (`createInFlightGate`), failure as state, no update after unmount | **Generalise** into `useMutation` |
| `useSelfEmployment()` | Reads `GET /ess/context` to decide whether employment has ended | **Keep**, rename later if the API grows a status field |
| `useAuth()` | Session state | **Keep** |

### 2.9 View models — the pattern worth copying everywhere

`src/ess/*ViewModel.js` (6 files, ~1 500 lines) convert API payloads into display rows as **pure
functions**, with two invariants the tests enforce:

- a `null` field produces **no row** (no "N/A", no placeholder names, no invented defaults);
- no identifier is rendered, and no data is hardcoded — a test renders a different response and
  asserts different output.

This is why 106 client tests exist without a DOM renderer, and it is the single most reusable idea
in the client. Every module proposed here follows it (`modules/<module>/viewModel.js`).

### 2.10 Shared UI components

| Component | Contract |
|---|---|
| `Breadcrumbs` | `items: string[]`, last item is `aria-current="page"`, no links except Home |
| `PageHeader` | `title`, `badge`, `description`, `actions` slot |
| `Icon` | 23 inline SVG glyphs on a 24 px grid, `size` prop, `currentColor` |
| `EssStates` (`EssLoading`, `EssFailure`, `DetailList`) | The three states every self-service screen uses, plus a definition list that renders a sentence when empty |
| `AttendanceUi` (`StatusPill`, `Fact`, `PunchPanel`, `TodayCard`) | Attendance-specific compositions |

`Breadcrumbs`, `PageHeader`, `Icon` and the `DetailList` idea generalise directly. `EssLoading`/
`EssFailure` become `LoadingState`/`ErrorState` with a module-neutral message; the ESS-specific
recovery copy stays in the ESS module.

### 2.11 CSS architecture

| File | Lines | Contents |
|---|---|---|
| `styles/reset.css` | 97 | Box-sizing, media defaults, focus-visible ring, reduced-motion kill switch |
| `styles/theme.css` | 77 | ~30 custom properties: surfaces, text, brand, sidebar, feedback, metrics, radii, elevation, fonts |
| `styles/layout.css` | 668 | Shell, sidebar, topbar, breadcrumbs, page header, panels, standalone pages, collapsed rail, tablet/mobile |
| `styles/auth.css` | 171 | Sign-in and password screens |
| `styles/ess.css` | 997 | Self-service screens, attendance, requests, documents, statuses |

275 selector blocks, one naming convention (`block__element--modifier`), tokens only in `ess.css` — no
new colours are introduced there. The gap is that there is **no component layer**: buttons, inputs,
badges, tables, dialogs and toasts exist only as the shape a particular screen needed
(`.ess-action`, `.auth-field__input`, `.status-pill`, `.badge`).

### 2.12 Tests

| File | Tests | Coverage |
|---|---|---|
| `test/session.test.js` | 17 | Guard policy: restore, redirects, safe targets, password-change routing |
| `test/ess.test.js` | 19 | Context/profile view models, failure mapping, route separation |
| `test/attendance.test.js` | 33 | Attendance API calls, today/history/schedule/correction models, payload building |
| `test/requestsAndDocuments.test.js` | 18 | Merged request list, detail, document list |
| `test/essProfileAndInbox.test.js` | 9 | Notifications, unread badge, safe targets |
| `test/essLeaveCancellation.test.js` | 10 | Eligibility, cancellation requests, limits |
| **Total** | **106** | Passing on Node 22 and Node 24 |

Several tests read source files and assert structural properties (for example "every attendance
screen goes read-only when the employment has ended", "every React hook a screen calls is imported
from react"). That technique is cheap and effective, and the roadmap keeps it for cross-cutting
invariants such as "no screen calls `fetch` directly" and "no screen hardcodes a permission it does
not check".

### 2.13 Reusable, and to be preserved

**Preserve unchanged:** `src/api/client.js`, `src/api/auth.js`, `src/auth/session.js`,
`src/auth/guards.jsx`, `src/auth/passwordPolicy.js`, `src/app/providers/AuthProvider.jsx`,
`src/context/AuthContext.js`, `src/hooks/useAuth.js`, `styles/reset.css`, all design tokens in
`styles/theme.css`, every ESS view model and every existing test.

**Preserve the behaviour, restructure the code:** `AppLayout`, `Sidebar`, `Topbar`, `Breadcrumbs`,
`PageHeader`, `Icon`, the ESS state components, and the whole employee self-service module (move
under `src/modules/ess/`, keep the routes and the URLs identical).

**Replace:** `navItems.js` (a static list of 21 promises), the topbar search/bell/profile menu
(disabled controls), the two placeholder dashboards, and the landing page.

**Do not reintroduce:** any per-screen copy of fetch logic, any hardcoded employee data, any
optimistic UI that shows a saved state the server did not confirm.

---

## 3. Constraints the backend imposes on the UI

These are not preferences. Each one is enforced by code that cannot be changed from the client, and
each shapes the design below.

| # | Constraint | Evidence | Consequence for the frontend |
|---|---|---|---|
| C1 | **`GET /auth/me` carries identity and a server-resolved capability description, never a role-to-permission map.** It returns `{ authenticated, id, email, username, accountType, mustChangePassword, lastLoginAt, capabilities }` | `server/src/services/capability.service.js`; `server/src/controllers/auth.controller.js` `me`; `docs/backend/CAPABILITY_AND_DASHBOARD.md` | The client knows what to draw and still decides nothing: every request is authorised again on the server. `capabilities: null` means unknown, not empty |
| C2 | Two account types exist: `SYSTEM_ADMIN` and `EMPLOYEE` (plus `SERVICE_ACCOUNT`, which has no UI) | `AccountType` enum; `client/src/auth/session.js` `ACCOUNT_TYPE_LANDING` | An administrator and an employee are both "signed in". Routing must not infer authority from account type — only the landing page may use it |
| C3 | Employee self-service is **ownership-based**, not permission-based: `/ess/**`, `/attendance/me/**`, `/leave/me/**` use `requireOwnEmployee` and work for an account with **no role at all** | `server/src/routes/ess.routes.js` header comment; `server/src/authorization/employeeSelf.js` | ESS must stay outside the permission system. A capability model that requires a permission to render ESS would hide the only complete module from the accounts that use it |
| C4 | `403` means "not permitted **or** you own no employee record"; a foreign record is `404`, never `403` | `docs/api/API_SPECIFICATION.md` §3 | A screen cannot distinguish "no permission" from "no employee link" by status alone. ESS screens already map `403` to "account not linked to an employee record" (`ess/viewModel.js` `describeFailure`) and that mapping must stay scoped to ESS |
| C5 | Scoped roles: a list is filtered by the caller's branch/department scope, and an empty list may mean "nothing in scope", not "no data" | `server/src/services/employee.service.js` `buildEmployeeScopeFilter`; `server/src/authorization/scopes.js` | Empty states must not claim "there are no employees". Copy must say what was actually asked ("No employees in the branch and department your role reaches") |
| C6 | Envelope, pagination and error shapes are fixed: `{success,data,pagination?}`, `{success:false,message,details?}`, `pagination.hasNextPage`/`hasPreviousPage`, `pageSize` at most 100, unknown query parameters rejected with `400` | `docs/api/API_SPECIFICATION.md` §2, §6; `server/src/validation/common.js` | Tables must send only documented parameters; filters are a fixed list per endpoint, not free-form query strings |
| C7 | **One** queue is cursor-based — the leave approval queue (`limit`, opaque `cursor`, `nextCursor`, `hasMore`, `pendingTotal`). Every other queue (attendance corrections, profile changes, leave cancellations) is page-based | `leave.service.pendingFor`; `attendanceCorrection.service.js`; `essProfileChange.service.js` `listForReview`; `docs/api/API_SPECIFICATION.md` §6 | The generic table must support both modes, and no screen may assume "queue" implies one of them |
| C8 | Cookie session plus a strict Origin check on every unsafe method | `server/src/middleware/originGuard.js` | The API must be same-origin (dev proxy or reverse proxy). No token storage, no cross-origin UI, no third-party embedded widget |
| C9 | Uploads are `multipart/form-data`, at most 10 MiB, validated by type; JSON bodies at most 1 MiB | `server/src/routes/essDocumentUpload.routes.js`; `docs/api/API_SPECIFICATION.md` §7 | File inputs must state the limit before the attempt, and a `413` needs its own message |
| C10 | `must_change_password` blocks every business route at the server | `server/src/middleware/authenticate.js` (`requirePasswordChangeSatisfied`) | The mandatory-change guard stays a top-level layout route — it cannot be a per-page check |
| C11 | Employment lifecycle operations are five **separate** permissions, held only by SYSTEM_ADMIN and HR_ADMIN | `server/src/provisioning/roleCatalogue.js` `EMPLOYMENT_LIFECYCLE` | The employee profile shows five distinct actions with five distinct gates, not one "Manage" button |
| C12 | Date and time have two distinct kinds: business dates (`YYYY-MM-DD`, `BUSINESS_TIMEZONE`) and instants (ISO with offset) | `server/src/attendance/businessTime.js`; `AGENTS.md` | Formatting is centralised in `lib/format.js`. A wall-clock shift time is never converted; a punch instant is rendered in the viewer's zone |

---

## 4. Target architecture

### 4.1 Principles

1. **One shell, many modules.** The layout is rendered once; modules contribute routes, nav entries
   and page content. No module renders its own chrome.
2. **Three layers, one direction.** `api/` (transport) → `hooks/` (state) → `modules/*/pages`
   (presentation). A page never calls `fetch`; an API module never imports React.
3. **Derivation is pure.** Anything computed for display lives in a pure function
   (`modules/<m>/viewModel.js`) that a `node --test` file can exercise without a DOM. This is the
   existing ESS pattern, promoted to a rule.
4. **Nothing is invented.** Missing data produces an empty state, never a placeholder value. This
   extends the existing ESS rule to every module.
5. **Authority is the server's.** The client hides what it cannot use and shows an access-denied
   state when it guessed wrong. No client-side check is described as security.
6. **Small dependency surface.** React, React DOM and React Router stay; anything else is a recorded
   decision with a compatibility reason (§9.2).

### 4.2 Final directory structure

```
client/
├── index.html
├── vite.config.js
├── package.json
└── src/
    ├── main.jsx
    ├── App.jsx                          # providers + router (unchanged shape)
    ├── index.css                        # single stylesheet entry, imports only
    │
    ├── app/
    │   ├── router.jsx                   # composes route trees from app/routes/*
    │   ├── routes/
    │   │   ├── publicRoutes.jsx         # landing, 404
    │   │   ├── authRoutes.jsx           # /login, /change-password
    │   │   ├── dashboardRoutes.jsx
    │   │   ├── organisationRoutes.jsx
    │   │   ├── employeeRoutes.jsx       # admin employees + employment lifecycle
    │   │   ├── attendanceRoutes.jsx     # admin attendance + schedule configuration
    │   │   ├── leaveRoutes.jsx          # admin leave
    │   │   ├── essRoutes.jsx            # /employee/** (existing screens, URLs unchanged)
    │   │   ├── administrationRoutes.jsx # awaits backend
    │   │   ├── operationsRoutes.jsx     # awaits backend
    │   │   ├── payrollRoutes.jsx        # awaits backend
    │   │   └── aiRoutes.jsx             # awaits backend
    │   ├── providers/
    │   │   ├── AuthProvider.jsx         # EXISTS — unchanged
    │   │   ├── CapabilityProvider.jsx   # NEW — derives what the account may do (§7.3)
    │   │   ├── ToastProvider.jsx        # NEW — one toast queue for the app
    │   │   └── AppProviders.jsx         # NEW — composes the three
    │   └── ErrorBoundary.jsx            # NEW — route-level crash recovery
    │
    ├── auth/                            # EXISTS
    │   ├── session.js                   # guard policy (unchanged)
    │   ├── guards.jsx                   # SessionGate + RequireAuth (unchanged)
    │   ├── passwordPolicy.js            # unchanged
    │   └── permissions.js               # NEW — permission constants + area → permission map
    │
    ├── api/                             # EXISTS, extended
    │   ├── client.js                    # unchanged
    │   ├── auth.js  ess.js  attendance.js  leave.js      # unchanged
    │   ├── organisation.js              # NEW
    │   ├── employees.js                 # NEW
    │   ├── employment.js                # NEW
    │   ├── attendanceAdmin.js           # NEW
    │   ├── schedule.js                  # NEW (shifts, work schedules, assignments, holidays)
    │   ├── leaveAdmin.js                # NEW
    │   ├── reviewQueues.js              # NEW (profile-change and cancellation reviews)
    │   └── notifications.js             # NEW
    │
    ├── components/
    │   ├── ui/                          # primitives, no business knowledge
    │   │   ├── Button.jsx  IconButton.jsx  ButtonGroup.jsx
    │   │   ├── Badge.jsx  StatusBadge.jsx  Tag.jsx
    │   │   ├── Card.jsx  Panel.jsx  Stat.jsx  SectionHeader.jsx
    │   │   ├── TextField.jsx  TextArea.jsx  SelectField.jsx  CheckboxField.jsx
    │   │   ├── RadioGroup.jsx  Toggle.jsx  DateField.jsx  FileField.jsx
    │   │   ├── FormField.jsx  FormSection.jsx  FormActions.jsx
    │   │   ├── Tabs.jsx  Tooltip.jsx  Avatar.jsx  Divider.jsx
    │   │   ├── Spinner.jsx  Skeleton.jsx
    │   │   ├── Dialog.jsx  ConfirmDialog.jsx  Drawer.jsx  Menu.jsx
    │   │   ├── Toast.jsx  ToastHost.jsx
    │   │   ├── Pagination.jsx  SearchInput.jsx  FilterBar.jsx
    │   │   ├── Breadcrumbs.jsx  PageHeader.jsx  Icon.jsx      # EXIST
    │   │   ├── LoadingState.jsx  EmptyState.jsx  ErrorState.jsx
    │   │   └── AccessDenied.jsx
    │   ├── data/
    │   │   ├── DataTable.jsx            # columns, sort, empty/loading/error slots
    │   │   ├── TableToolbar.jsx         # search + filters + actions
    │   │   ├── SortHeader.jsx
    │   │   ├── PaginationBar.jsx        # page mode and cursor mode
    │   │   └── RowActions.jsx
    │   └── layout/
    │       ├── AppLayout.jsx  Sidebar.jsx  Topbar.jsx      # EXIST — internals rebuilt
    │       ├── SidebarNav.jsx           # NEW — renders the nav registry
    │       ├── UserMenu.jsx             # NEW — profile, change password, sign out
    │       ├── NotificationsMenu.jsx    # NEW — unread count and recent items
    │       ├── GlobalSearch.jsx         # NEW — only when an API can answer it
    │       ├── AuthLayout.jsx           # NEW — extracts the auth-page shell
    │       └── PageLayout.jsx  DetailLayout.jsx
    │
    ├── access/                          # NEW — capability model
    │   ├── capabilities.js              # pure: permission set → capabilities
    │   ├── navigation.js                # nav registry + visibility resolver
    │   └── Can.jsx  useCan.js           # declarative gate + hook
    │
    ├── hooks/
    │   ├── useAuth.js                   # EXISTS
    │   ├── useResource.js               # NEW — generalises useEssResource
    │   ├── useList.js                   # NEW — list + filters + pagination in one hook
    │   ├── useMutation.js               # NEW — generalises useEssAction
    │   ├── usePermissions.js            # NEW — reads CapabilityProvider
    │   ├── useQueryState.js             # NEW — filters in the URL
    │   ├── useDisclosure.js             # NEW — dialogs and drawers
    │   ├── useDebouncedValue.js  useMediaQuery.js
    │   ├── useEssResource.js  useEssAction.js  useSelfEmployment.js   # EXIST
    │   └── …
    │
    ├── lib/
    │   ├── format.js                    # dates, business dates, instants, numbers, currency
    │   ├── query.js                     # URLSearchParams builder with allowlists
    │   ├── errors.js                    # ApiError → field errors and toast text
    │   ├── sort.js  csv.js  download.js
    │   └── invariants.js                # shared assertions used by structural tests
    │
    ├── modules/
    │   ├── auth/                        # EXISTS (LoginPage, ChangePasswordPage)
    │   ├── dashboard/                   # AdminDashboard, OperationsDashboard, EmployeeDashboard
    │   ├── organisation/                # branches, locations, departments, designations, positions
    │   ├── employees/                   # directory, profile, create/edit, lifecycle actions
    │   ├── attendance/                  # records, summary, corrections, finalisation
    │   ├── schedule/                    # shifts, work schedules, assignments, holidays
    │   ├── leave/                       # requests, queue, types, policies, balances, accrual, reports
    │   ├── ess/                         # EXISTS — 11 screens, moved, URLs unchanged
    │   ├── payroll/                     # awaits backend
    │   ├── administration/              # users, roles, permissions, scopes (awaits backend)
    │   ├── operations/                  # office operations (awaits backend)
    │   └── ai/                          # assistant, planning, NL reporting (awaits backend)
    │       └── <module>/
    │           ├── pages/*.jsx           # one file per route
    │           ├── components/*.jsx      # module-specific compositions only
    │           ├── viewModel.js          # pure derivation from API payloads
    │           ├── constants.js          # labels for the server's enums
    │           └── columns.js            # DataTable column definitions
    │
    ├── styles/
    │   ├── reset.css  theme.css                       # EXIST
    │   ├── tokens/{colors,spacing,type,elevation,motion}.css   # NEW — split for dark mode
    │   ├── base.css                                   # NEW — element defaults, focus, scrollbars
    │   ├── components/{button,form,table,card,badge,dialog,toast,skeleton}.css
    │   ├── layout/{shell,nav,topbar,page}.css
    │   ├── modules/{organisation,employees,attendance,leave,ess}.css
    │   └── utilities.css                              # the few genuinely shared helpers
    │
    └── test/ …                          # EXISTS (106 tests), extended per module
```

**Rules the structure encodes**

- A module may import from `components/`, `hooks/`, `lib/`, `api/` and `auth/` — never from another
  module. A cross-module need is promoted to `components/` or `lib/`.
- `components/ui` has no knowledge of employees, leave or permissions. `StatusBadge` takes a label
  and a tone, not a leave status.
- Route files are the only place that binds a URL to a page; `router.jsx` only composes them.
- Every `api/*.js` function returns the envelope's `data`, matching the existing convention.

### 4.3 Application shell

```
AppProviders
└── AuthProvider                     (existing)
    └── CapabilityProvider           (new)
        └── ToastProvider            (new)
            └── RouterProvider
                ├── AuthLayout       → LoginPage, ChangePasswordPage
                └── AppLayout        → Sidebar · Topbar · <main>
                                       Breadcrumbs · PageHeader · <Outlet/>
```

| Piece | Change | Why |
|---|---|---|
| `ErrorBoundary` | Wrap the outlet; render a recovery card with "reload" and "back to dashboard" | Today a render error blanks the whole application |
| `SidebarNav` | Renders the nav registry, filtered by capabilities, grouped, with `aria-current` | Replaces 22 dead entries with real ones |
| `UserMenu` | Profile, Change password, Sign out | `/change-password` exists but is unreachable from the UI today; the current menu disables Profile and Settings |
| `NotificationsMenu` | Unread count from `GET /ess/notifications/unread-count` plus recent items | The endpoint exists and is used by one screen; the bell currently does nothing |
| `GlobalSearch` | **Only** when a search endpoint exists. Until then it is removed, not shown disabled | A permanently disabled control is a promise the product cannot keep |
| `PaginationBar` | Page mode and cursor mode | Two pagination models exist in the API |
| `ToastHost` | Success and error notifications for mutations | Screens currently improvise inline messages |

### 4.4 Data flow, worked end to end

```
page component
  ├─ useList({ fetcher: employeesApi.list, params: { q, branchId, page } })
  │     ├─ reads params from the URL (useQueryState)
  │     ├─ aborts the previous request when params change
  │     └─ returns { rows, pagination, status, error, reload, setParams }
  ├─ columns.js  →  <DataTable columns rows …>
  └─ useMutation(employeesApi.update)  →  { run, pending, error }
        └─ on success: toast + reload the list (never a local optimistic patch)
```

Three properties matter here, and all three are testable without a DOM:

1. `useList` sends **only** the parameters the endpoint documents (C6) — asserted against a stub
   `fetch` that fails the test on an unknown parameter.
2. A failed mutation leaves the screen's data untouched and surfaces the server's own message
   (existing `useEssAction` behaviour).
3. Filters live in the URL, so a filtered list is linkable and survives a reload.

### 4.5 Forms and validation

- Field rules are mirrored **only** for affordances (required markers, `maxLength`, date format).
  The server is the validator; `details[]` is mapped onto fields by `lib/errors.js` →
  `{ field, message }`, and `FormField` renders the message under the input with `aria-invalid` and
  `aria-describedby`.
- A form never submits a field the endpoint does not accept: the payload is built explicitly (the
  existing `buildCorrectionPayload` pattern), so an unknown field cannot reach the API's
  `400 unknown field` path.
- Modal and drawer forms trap focus, close on `Escape`, and refuse to close while a request is in
  flight.
- Destructive actions use `ConfirmDialog` with the consequence named in the body ("Approving cancels
  the employee's remaining leave for these days") and the confirm button labelled with the verb.

### 4.6 Tables, filters and pagination

One `DataTable` supports the two shapes the API actually has:

| Mode | Used by | Controls |
|---|---|---|
| **Page mode** | every list except the leave approval queue — employees, attendance records, corrections, profile-change queue, cancellation queue, leave applications, documents, organisation lists | page/pageSize, total, page jump |
| **Cursor mode** | the leave approval queue **only** (`/leave/queue`: `limit` + opaque `cursor`, returns `nextCursor`, `pendingTotal`, `hasMore`) | "Load more", `pendingTotal`, no page numbers |

Requirements: `caption` or `aria-label`; `scope="col"` headers; a sortable header that is a real
`<button>` carrying `aria-sort`; a row action menu reachable by keyboard; sticky header on long
lists; horizontal scroll with a visible affordance on narrow viewports; and one empty state per
reason (no rows, filtered to zero, not permitted, failed).

### 4.7 Feedback states — one vocabulary

| State | Component | Contract |
|---|---|---|
| Loading | `LoadingState`, `Skeleton`, table skeleton rows | Names what is loading; `aria-busy` |
| Empty | `EmptyState` | One sentence, no dashes, an optional action |
| Filtered-empty | `EmptyState` variant | Says "no results for these filters" and offers reset |
| Error | `ErrorState` | The server's message; retry only when retry can help (401 offers sign-in, 403 offers nothing) |
| Denied | `AccessDenied` | Explains the missing authority in business terms and links to the dashboard |
| Success | `Toast` | The server's confirmation, never a fabricated one |
| Partial | `InlineNotice` | For example "scope limits this list to your department" |

### 4.8 State management

| Kind of state | Where it lives | Why |
|---|---|---|
| Session | `AuthProvider` (context) | Existing and correct |
| Capabilities | `CapabilityProvider`, derived once per session | Avoids a permission fetch per component |
| Toasts | `ToastProvider` | One queue, one host |
| Server data | `useResource` / `useList` per screen | No global cache: the API has no ETags and no push, so a cache would show stale approval queues |
| Filters, page, tab | URL (`useSearchParams`) | Linkable and back-button correct |
| Dialog and drawer state | `useDisclosure` local state | Never global |
| Form values | Local `useState` in the page | Predictable, no library |

No Redux, no Zustand, no react-query. If a later module needs cross-screen synchronisation (for
example a notification badge that updates after an action elsewhere), the answer is a small shared
context beside `ToastProvider`, not a global store — recorded as D-F7. Regular expression analysis
of the existing client shows no state library and no need for one: every screen's data is scoped to
the screen.

### 4.9 Performance rules

- Route-level code splitting for the administrative modules (`React.lazy` + `Suspense` with the
  existing loading panel). The ESS module stays in the main bundle: it is what every employee opens.
- Lists request `pageSize` 20 by default; no endpoint is polled. The one place a refresh is offered
  is the approval queue, as an explicit button.
- `useDebouncedValue(250)` on search inputs; the URL is updated on the debounce, not per keystroke.
- No image assets beyond the existing favicon and inline SVG icons; no icon font; no chart library
  until a chart is actually needed (the current dashboards have none).

---

### 4.10 The data layer as built (Phase 3)

§4.4 above is the intent. This is the shape it took, and where it departs from the sketch — every
departure is a decision, not an accident.

```
src/lib/      query.js  resourceState.js  mutation.js  invalidation.js     pure, no React
src/api/      client.js  + one module per administrative surface            no UI
src/hooks/    useResource.js  useList.js  useMutation.js                    no policy
```

**`useResource(key, load)` — identity, not dependencies.** The plan said `useResource(fetcher, deps)`.
A dependency array is a thing to get wrong in every call site, so the hook takes the request's
*identity* instead: `employees`, `employees:detail:<id>`, `leave:balances:<employeeId>`. The key is
also the invalidation key, which is what makes "a write refreshed this list" fall out of the design
rather than being wired per screen. `load` is read through a ref, so passing a fresh closure is safe
and reloading is driven by the key alone.

**Loading is derived, not dispatched.** A request identity that has not settled yet *is* a load in
progress, so the effect only ever settles; it never schedules a render to restate what is already
true. That is also what keeps `AbortController` and the ticket check honest: a superseded response
cannot write state because its ticket is no longer current.

**Five read states, not four.** `EMPTY` is its own status because "no employees yet" and "no
employees match these filters" are different sentences, and a dashboard that reports zero is showing
content, not emptiness. `FORBIDDEN` is an answer the screen renders in place; `401` stays an error
whose next step is signing in, because the guards will already have moved the user.

**Envelope readers, not a schema layer.** The server has three shapes — `{ success, data }`,
`{ success, data, pagination }`, and `{ success, ...members }` — and they are read by three functions
in `api/client.js` (`itemOf`, `collectionOf`, `membersOf`). A deeper model layer would be a second
description of the API to keep in step with the first; the modules instead name the fields a screen
uses, and `test/apiSurface.test.js` fails when a path the client calls is not served.

**Query parameters are whitelisted twice.** `lib/query.js` holds each endpoint's sort allowlist and
refuses a column the server would reject; each API module holds its filter allowlist. This matters
because the server *ignores* an unknown query parameter rather than refusing it
(`parseListQuery`), so a misspelt filter would otherwise return an unfiltered list and look like data.

**Writes invalidate by key; nothing is patched optimistically.** A successful mutation bumps the
keys it named, and any mounted `useResource` on those keys reloads. Approval queues and balances are
decided by services with side effects a response cannot summarise, so showing the server's row back
in the list is the only state that is actually true.

**Two pagination models, one view.** `paginationView(pagination)` turns the server's
`{ page, pageSize, total, totalPages }` into what a bar needs, including "is there a previous page",
which the server does not send on most lists.

Not built yet: `FilterBar`, `PaginationBar`, the wrapper that maps the five statuses onto the
existing `DataTable` (skeleton rows, in-table `ErrorState`, `AccessDenied`), and the Branches
reference screen. The hooks and readers they need are in place and tested.

---

## 5. Design system

### 5.1 Direction

A **dense, quiet enterprise interface**. Structure carries the hierarchy: a light grey canvas, white
surfaces with a single hairline border, one brand blue used only for primary action and selection,
and colour reserved for status. Type is small and tight (14 px body, 13 px table text), spacing is on
a 4 px grid, and radii stay between 6 and 10 px. No gradients beyond the existing sidebar, no card
shadows except overlays, no animation beyond 120–160 ms state transitions.

What makes it read as one product rather than fifteen screens:

- one set of primitives (§5.4), so a button in Leave is the button in Attendance;
- one page skeleton — breadcrumbs, header with a single primary action, content — for every module;
- one status vocabulary: the same tone always means the same thing (green = approved or completed,
  amber = pending or attention, red = rejected or failed, slate = neutral or closed);
- one table style, one toolbar layout, one empty state;
- no per-module colour choices. A module that needs a new colour has found a missing semantic token.

### 5.2 Tokens

The existing `theme.css` already defines the palette and the metrics. It is extended, not replaced.

| Group | Tokens | Notes |
|---|---|---|
| Surface | `--sw-bg`, `--sw-surface`, `--sw-surface-muted`, `--sw-surface-raised` | `raised` added for menus and popovers |
| Border | `--sw-border`, `--sw-border-strong`, `--sw-border-focus` | |
| Text | `--sw-text`, `--sw-text-muted`, `--sw-text-subtle`, `--sw-text-inverse` | |
| Brand | `--sw-accent`, `--sw-accent-strong`, `--sw-accent-soft`, `--sw-accent-contrast` | |
| Status | `--sw-success`, `--sw-warning`, `--sw-danger`, `--sw-info`, each with `-soft` and `-border` | Needed for pills, notices and banners |
| Space | `--sw-space-1` … `--sw-space-10` (4 px … 48 px) | Replaces ad-hoc 12/14/18 px values |
| Type | `--sw-text-xs` 12 · `-sm` 13 · `-base` 14 · `-lg` 16 · `-xl` 20 · `-2xl` 24; weights 400/500/600 | |
| Radius | `--sw-radius-sm` 6, `--sw-radius` 10, `--sw-radius-lg` 14, `--sw-radius-pill` 999 | Existing values kept |
| Elevation | `--sw-shadow-xs/sm/md`, `--sw-shadow-overlay` | |
| Focus | `--sw-focus-ring: 0 0 0 3px rgba(47,111,237,.35)` | Complements the existing 2 px outline |
| Layer | `--sw-z-nav`, `--sw-z-drawer`, `--sw-z-dialog`, `--sw-z-toast` | Prevents stacking-order drift |
| Motion | `--sw-duration-fast: 120ms`, `--sw-ease: cubic-bezier(.2,.8,.2,1)` | Already disabled under `prefers-reduced-motion` in `reset.css` |

**Colour accessibility.** Text pairs meet 4.5:1; large text and non-text UI meet 3:1; focus is
visible against every surface. Status is never carried by colour alone — a pill always has a label,
a chart would always have a table alternative, and a form error always has text.

### 5.3 Dark mode without a rewrite

Tokens are declared on `:root` and overridden by `[data-theme="dark"]` on `<html>`. No component
references a literal colour, so enabling dark mode is one attribute plus a stored preference. Phase 0
splits the tokens into `styles/tokens/*.css`; the dark block itself is an optional end-phase item in
the roadmap, not part of this programme's critical path.

### 5.4 Component inventory

| Group | Components | Notes |
|---|---|---|
| Actions | `Button` (primary/secondary/ghost/danger, three sizes), `IconButton`, `ButtonGroup`, `LinkButton` | One disabled style; a loading button keeps its width and swaps the label for a spinner |
| Forms | `TextField`, `TextArea`, `SelectField`, `CheckboxField`, `RadioGroup`, `Toggle`, `DateField`, `FileField`, `FormField`, `FormSection`, `FormActions` | `FormField` owns label, hint, error and required marker |
| Data display | `Badge`, `StatusBadge` (tone + label), `Tag`, `Stat`, `Card`/`Panel`, `DetailList`, `DefinitionGrid`, `Timeline` (approval steps), `Avatar` | `DetailList` is the existing ESS component, generalised |
| Tables | `DataTable`, `TableToolbar`, `SortHeader`, `PaginationBar`, `RowActions`, `BulkActionBar` | Bulk actions only where the API supports a per-row call |
| Overlays | `Dialog`, `ConfirmDialog`, `Drawer`, `Menu`, `Tooltip`, `Popover` | Portal-based, focus-trapped, `Escape` closes |
| Feedback | `Toast`, `ToastHost`, `LoadingState`, `Skeleton`, `EmptyState`, `ErrorState`, `AccessDenied`, `InlineNotice`, `ProgressBar` | |
| Navigation | `Breadcrumbs`, `PageHeader`, `Tabs`, `SidebarNav`, `UserMenu`, `NotificationsMenu`, `Pagination` | |
| Formatting | `lib/format.js`: `formatBusinessDate`, `formatInstant`, `formatTimeOfDay`, `formatDuration`, `formatDays`, `formatMoney` | Formatting is a function, not a component |

### 5.5 Page skeletons

Four layouts cover every screen in the roadmap. A new page picks one; it does not invent a fifth.

1. **List** — breadcrumbs, header (title, count, primary action), toolbar (search, filters), table,
   pagination.
2. **Detail** — breadcrumbs, header (title, status, actions), summary strip, tabbed sections, side
   panel for metadata.
3. **Form** — breadcrumbs, header, one or more `FormSection`s, sticky `FormActions` (cancel, save).
4. **Queue** — breadcrumbs, header with `pendingTotal`, filter row, card list with inline decision
   actions, detail drawer.

### 5.6 Responsive rules

| Breakpoint | Behaviour |
|---|---|
| 1280 px and up | Full sidebar, tables at natural width, detail pages with a side panel |
| 1024–1279 px | Sidebar collapses to the 76 px rail (already implemented); side panels move below the content |
| 768–1023 px | Off-canvas drawer with scrim (already implemented); tables scroll horizontally with a pinned first column |
| Below 768 px | Single column; list and queue screens become stacked cards; form actions become a sticky footer; dialogs become full-height sheets |

### 5.7 Accessibility baseline, per screen and non-negotiable

Skip link (exists), one `h1` per page from `PageHeader`, landmarks (`nav`, `main`, `aside`),
`aria-current` on nav and breadcrumbs, a visible focus indicator on every interactive element,
labelled controls, error text bound to its field, dialogs with `role="dialog"`, `aria-modal` and
focus return, toasts in a live region, tables with headers and captions, and no keyboard trap.
Contrast is reviewed per token pair, not per screen.

### 5.8 What the design system deliberately forbids

| Forbidden | Reason |
|---|---|
| Per-module colour or spacing values | The fastest way to make fifteen products out of one |
| Gradient backgrounds, glass effects, large shadows | They date quickly and fight dense data |
| Radii above 14 px on cards, above 999 px on pills only | Rounded-everything reads as a template |
| Decorative animation, hover transforms on rows | Distracting in a tool used all day |
| Icons without a label in primary navigation | Ambiguous at 18 px; the existing nav has labels and keeps them |
| Toasts for validation errors | A field error belongs beside the field |

---

## 6. Testing strategy and quality gates

The client has no DOM renderer today (106 tests, all `node --test`, all against pure functions, API
modules with a stubbed `fetch`, or source text). The strategy keeps that as the default and adds a
renderer only where interactivity genuinely needs one.

| Layer | What is tested | Tool | Runs in |
|---|---|---|---|
| View models | Every payload → rows decision, including nulls, unknown enum values, empty lists | `node --test` | No DOM |
| API modules | Correct method, path, query allowlist, body shape, envelope unwrapping, error mapping | `node --test` + stub `fetch` | No DOM |
| Access control | `capabilities.js` and `navigation.js` as pure functions: permission set → visible nav → allowed actions, for all five roles plus an unknown-capability session | `node --test` | No DOM |
| Route table | Every route has a `handle` with title and breadcrumbs; every nav entry points at a real route; no route is reachable without its capability | `node --test` reading `app/routes/*` | No DOM |
| Structural invariants | No screen calls `fetch`; no module imports from another module; every form action is inside `Can` | `node --test` reading source | No DOM |
| Interaction | Focus trap, keyboard navigation of a table, dialog confirm flow, form error placement | Requires a renderer — see decision D-F8 | Phase 1 decides |

**Decision D-F8 (proposed, not taken):** add `jsdom` + `@testing-library/react` as dev dependencies,
or keep the no-DOM policy and extract all interaction logic into testable reducers/hooks. The
recommendation in the roadmap is to defer the decision to Phase 1, build the primitives so their
logic is extractable either way, and adopt the renderer only if the interaction tests cannot
otherwise be written. Until a decision is recorded, no dependency is added.

**Gates per phase** (each phase's completion criteria repeat these):

1. `npm test` in `client/` — every existing test still passes.
2. `npm run lint` — clean.
3. `npm run build` — clean.
4. The phase's own new tests pass.
5. Server suite unaffected (`node --test` in `server/` — 1 182 declared cases — and `npm run test:db`
   for the database suite) — because a frontend phase
   must not touch server code, this is a regression check, not a feature check.
6. Manual keyboard pass on every new screen: tab through, `Escape` a dialog, submit with `Enter`,
   reach the primary action without a mouse.

---

## 7. Role-aware experiences

### 7.1 The five roles, exactly as provisioned

Read from `server/src/provisioning/roleCatalogue.js` and `permissionCatalogue.js` — 44 implemented
permission codes, 123 role-permission mappings, five system roles. Priorities are distinct on
purpose: `SYSTEM_ADMIN` 900 > `HR_ADMIN` 700 > `HR_MANAGER` 600 > `OPERATIONS_MANAGER` 500 >
`DEPARTMENT_MANAGER` 400. Priority decides which role wins when two grant the same permission; it is
not seniority and grants nothing by itself.

| Role | Permissions | Expected scope | What that means for the UI |
|---|---|---|---|
| `SYSTEM_ADMIN` | 44 (all) | GLOBAL | Every module, including organisation creation, employment lifecycle and leave configuration |
| `HR_ADMIN` | 37 | GLOBAL | Everything except organisation/branch/location writes; departments, designations, positions, employees, lifecycle, attendance administration, full leave administration |
| `HR_MANAGER` | 17 | DEPARTMENT | Reads structure and employees; edits department and position; updates employee profiles; approves attendance corrections and leave; cancels leave (`leave.update`, which also opens the cancellation review queue and, via `employee.update`, the profile-change queue); reads balances. **No** employee create, **no** lifecycle, **no** leave policy or accrual |
| `OPERATIONS_MANAGER` | 12 | BRANCH | Creates, updates and deletes locations; reads structure, attendance, shifts and leave. **No `employee.read`, no `attendance.approve`, no `leave.approve`, no `leave_balance.read`** — a facilities role: no directory, no approval queue, no balance figures |
| `DEPARTMENT_MANAGER` | 13 | DEPARTMENT | Reads structure and employees in scope; approves attendance corrections and leave; reads balances. Its only mutation permissions are those two approvals — no create, no update, no delete anywhere |

Two facts worth stating plainly, because they are easy to get wrong in a UI:

- `OPERATIONS_MANAGER` cannot read the employee directory. Any screen that assumes "managers can see
  people" would break for this role.
- `DEPARTMENT_MANAGER` is approval-only: every action it can take is a decision (`attendance.approve`,
  `leave.approve`), and every other button on an employee screen must be absent, not merely
  disabled-with-a-tooltip.
- `OPERATIONS_MANAGER` holds no approval permission of any kind, so no review queue exists for it. A
  dashboard that renders "pending approvals" for every manager would show it a panel that can only
  fail.

### 7.2 Navigation, area by area

Computed from the catalogues above (`Y` = every permission the area needs is held; `·` = not held).

| Area | Gate permission(s) | SYSTEM_ADMIN | HR_ADMIN | HR_MANAGER | OPERATIONS_MANAGER | DEPARTMENT_MANAGER |
|---|---|---|---|---|---|---|
| Dashboard | none (composed from permitted reads) | Y | Y | Y | Y | Y |
| Organisation (read) | `organisation.read`, `branch.read`, `location.read`, `department.read`, `designation.read`, `position.read` | Y | Y | Y | Y | Y |
| Organisation profile (write) | `organisation.create/update` | Y | · | · | · | · |
| Branches (write) | `branch.create/update` | Y | · | · | · | · |
| Locations (write) | `location.create/update/delete` | Y | · | · | Y | · |
| Departments (write) | `department.create/update/delete` | Y | Y | · (`update` only) | · | · |
| Designations (write) | `designation.create/update` | Y | Y | · | · | · |
| Positions (write) | `position.create/update` | Y | Y | · (`update` only) | · | · |
| Employees (read) | `employee.read` | Y | Y | Y | · | Y |
| Employees (create/update) | `employee.create`, `employee.update` | Y | Y | · (`update` only) | · | · |
| Employment lifecycle | `employee.confirm/transfer/promote/status_update/terminate` | Y | Y | · | · | · |
| Attendance (read/admin) | `attendance.read` | Y | Y | Y | Y | Y |
| Attendance corrections queue | `attendance.approve` | Y | Y | Y | · | Y |
| Attendance finalisation | `attendance.update` | Y | Y | · | · | · |
| Schedule configuration (read) | `shift.read` | Y | Y | Y | Y | Y |
| Shifts (write) | `shift.create/update` | Y | Y | · | · | · |
| Work schedules (write) | `work_schedule.create/update` | Y | Y | · | · | · |
| Schedule assignments | `schedule.assign` | Y | Y | · | · | · |
| Leave (read) | `leave.read` | Y | Y | Y | Y | Y |
| Leave approvals | `leave.approve` | Y | Y | Y | · | Y |
| Leave balances (read) | `leave_balance.read` | Y | Y | Y | · | Y |
| Leave balances (write) | `leave_balance.update` | Y | Y | · | · | · |
| Leave types and policies | `leave_type.update` | Y | Y | · | · | · |
| Leave accrual and reconciliation | `leave_accrual.execute` | Y | Y | · | · | · |
| Leave cancellation review | `leave.update` | Y | Y | Y | · | · |
| Profile change review | `employee.update` | Y | Y | Y | · | · |
| My workspace (ESS) | ownership, no permission | linked | linked | linked | linked | linked |
| Payroll | none exists | · | · | · | · | · |
| Administration (users, roles, permissions, scopes) | none exists | · | · | · | · | · |
| Office operations | none exists | · | · | · | · | · |
| AI | none exists | · | · | · | · | · |

The last four rows are empty on purpose: they are not "hidden for some roles", they are not
buildable at all until the backend exists (`FRONTEND_API_MAPPING.md` §11 and §12).

### 7.3 The capability source — resolved (D1)

Navigation is permission-aware. `GET /auth/me` and `POST /auth/login` both carry a `capabilities`
block, resolved on the server from the account's own role assignments:

```
"capabilities": {
  "status": "known",
  "permissions": ["employee.read", "leave.approve"],          // implemented codes the account holds
  "permissionScopes": { "employee.read": [{ "type": "DEPARTMENT", "departmentId": "…" }] },
  "roles": [{ "code": "HR_MANAGER", "name": "HR Manager", "priority": 600,
              "scopes": [{ "type": "DEPARTMENT", "departmentId": "…" }] }],
  "conflicts": [],                                            // held-but-blocked codes
  "resolvedAt": "2026-12-23T09:43:41.786Z"
}
```

Why this shape rather than the three options this section used to weigh:

- **A — extend `/auth/me`** was chosen over a new `/auth/capabilities` route, because the client
  already calls `/auth/me` at bootstrap and a permission-aware shell should not cost a second round
  trip. The login response carries the same block, so signing in needs no second request either.
- **C — send `roles` and let the client map roles → permissions** stays rejected. Roles are sent,
  but only as a *description* of where the account's authority comes from: the client never expands
  a role into permissions. `client/src/access/navigation.js` reads `permissions` and nothing else.
- `permissionScopes` is a map rather than a list because that is the shape
  `authorizationService.loadPermissionMap` already produces; a permission missing from the map is
  held **globally**, which is the server's own convention.

Three states remain, and the difference between the last two is the whole point:

| State | When | Interface |
|---|---|---|
| `known` with a permission set | the server resolved a description | every area whose permission is in the set is drawn; the rest is not |
| `known` with an empty set | the account holds no role | nothing permission-gated is drawn; the dashboard says the account holds no role and that self-service does not depend on one |
| `unknown` (`capabilities: null`) | the server could not resolve authority | nothing permission-gated is drawn, and the screen says the capability could not be determined — it never claims the user lacks it |

`can()` returns `undefined` for `unknown`, so a guard shows "we could not determine this" rather than
"you may not". That rule is asserted in `test/capabilities.test.js` for six malformed payloads,
including `capabilities: null`.

**What the client still does not do:** it never derives authority from `accountType`, never reads a
role's permissions, and never caches a decision past the payload it was given. The server refuses
what it refuses; the payload only decides what is worth drawing.

### 7.4 Employee self-service without an EMPLOYEE role

- The ESS surface stays exactly as it is: `/employee/**`, ownership guards, no permission checks.
- Its navigation group is shown when the account owns an employee record, for **any** account type —
  an administrator who is also an employee keeps both workspaces.
- A terminated employee keeps read access and loses every write at the route guard (ESS-02.1), which
  the UI already reflects by disabling punches; the redesign must keep that server-driven behaviour
  rather than replace it with a client status check.
- No `EMPLOYEE` role is created anywhere. `EMPLOYEE` in the existing code is an **account type**
  (`AccountType.EMPLOYEE`), which is a different thing from an RBAC role and must not be renamed.

### 7.5 Landing, access-denied and the "wrong door" problem

- Landing by capability, not by account type: the first area the account may use (Dashboard for
  every role, My workspace for an employee), with `/admin/dashboard` kept as an alias of the
  dashboard so existing bookmarks still resolve.
- `AccessDenied` states the area, the authority it needs, and who to ask ("Your role does not
  include Employee directory access. Ask an administrator for `employee.read` in your department.").
- A 403 from the API is never silently swallowed: if the client showed a page it should not have,
  the first request surfaces `AccessDenied` and the navigation re-derives.

---

## 8. Risks, blockers and open questions

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | ~~**No capability endpoint** (C1)~~ **Resolved.** `/auth/me` and `/auth/login` carry the capability block (§7.3) | Navigation is permission-aware; an account with no role and an account whose authority could not be resolved stay distinguishable | `test/capabilities.test.js` covers the payload, the five roles and the six malformed shapes |
| R2 | **Most requested modules have no API** (payroll, office operations, AI, administration, dashboard aggregation) | The visible platform will stay smaller than the brief for several phases | Build the shell, the module placeholders and the honest "awaiting backend" states; deliver the modules that do have APIs completely. Gap list in `FRONTEND_API_MAPPING.md` §12 |
| R3 | **Scope is invisible to the client** (C5) | A reviewer may believe an empty list means "no data" | Empty-state copy names the scope; a `InlineNotice` explains when a filter or scope narrows a list |
| R4 | **403 ambiguity** (C4) | A permission problem may be shown as "not linked" | Keep the ESS-specific mapping inside ESS; everywhere else, `403` maps to `AccessDenied` with the neutral wording |
| R5 | **Approval queue semantics** (cursor, anomalies, `pendingTotal`) | A naive table shows the wrong total or skips rows | Cursor-mode tables; display `pendingTotal` as the queue size; render `anomalies.missingSubmittedAt` as a notice rather than a broken sort |
| R6 | **Date and timezone confusion** (C12) | Wrong dates on leave and attendance screens — a correctness bug, not a style bug | One formatting module; view-model tests with fixtures on both sides of midnight and of a DST boundary where the domain allows it |
| R7 | **No DOM test harness** (D-F8) | Interactive components (dialogs, tables) could regress unnoticed | Keep logic in pure functions; decide the harness in Phase 1; manual keyboard pass per phase |
| R8 | **22 nav entries currently promise modules that do not exist** | Users perceive a broken product | The new nav registry contains only areas with a real route; unbuilt modules appear in a single "Coming later" section only where the product explicitly wants one, and never as a clickable dead entry |
| R9 | **Big-bang restyle** | Regression risk across 13 working screens | Phase 0–2 add primitives and shell without touching ESS screens; the ESS restyle is a separate, later phase with its own regression run |
| R10 | **Dependency creep** | The stack was deliberately minimal; a table/chart/form library would add weight and lock-in | Every addition is a decision in §9.2 with a stated compatibility reason. Default answer is "no" |
| R11 | **Two sources of truth for enum labels** | Status labels drift from the server enums | Labels live in one `constants.js` per module, and a test asserts every server enum value has a label (the existing ESS pattern) |
| R12 | **Employee `OPERATIONS_MANAGER` blind spot** | A dashboard that assumes employee access breaks for this role | Dashboards declare which reads they need and degrade per capability |

**Open questions for the product owner** (each blocks a specific screen, none blocks the shell):

1. Should the Administrator and Employee workspaces be one visual shell (recommended) or two
   distinct areas? The current URL split (`/admin`, `/employee`) suggests one shell with two lands.
2. What should the Administrator dashboard show first, given there is no aggregation endpoint — an
   approvals queue, a headcount from `GET /employees` (page size 1 to read `pagination.total`), or a
   "waiting for backend" state? Recommendation: approval queues, because they exist, are actionable
   and are what the roles in §7.1 actually do.
3. Is leave approval expected to be a single-level decision (the API's `approve` is one call) or a
   multi-step workflow displayed from `ApprovalRequest`/`ApprovalWorkflowStep`? The database has the
   multi-step tables; no endpoint exposes the step list.
4. Should the client show a "scope" indicator (for example "Department: Finance") in the header? It
   cannot know the scope today (§7.3 option A would provide it).

---

## 9. Decision log

### 9.1 Decisions taken in this design

| ID | Decision | Rationale | Reversible? |
|---|---|---|---|
| D-F1 | Keep the existing `AuthProvider` + `resolveGuard` model untouched | It is correct, tested (17 tests) and encodes non-obvious rules (single bootstrap, 403 re-check, safe redirects) | No need |
| D-F2 | Add a `CapabilityProvider` rather than reading permissions per component | One derivation per session; pure function, testable without a DOM | Yes |
| D-F3 | Keep the pure view-model pattern as a project rule | It is why 106 DOM-free tests exist and why "invent nothing" is enforceable | No |
| D-F4 | One `DataTable` with page and cursor modes | The API has exactly two pagination shapes; two components would duplicate sorting/filters | Yes |
| D-F5 | Filters and page live in the URL | Linkability, back-button correctness, no global state | Yes |
| D-F6 | No data-fetching library | The API has no caching semantics; screens are independent; the existing hooks already cover the need | Yes, with a recorded decision |
| D-F7 | No global store; small contexts only | Nothing in the app needs cross-screen server state | Yes |
| D-F8 | DOM test harness decision deferred to Phase 1 | Avoids adding dependencies before their need is demonstrated | Yes |
| D-F9 | Route-level code splitting only for administrative modules | Employees open ESS most; splitting it would slow the common path | Yes |
| D-F10 | Preserve every existing URL under `/employee`, `/admin`, `/operations` | Bookmarks, tests and muscle memory; a redesign is not a reason to break links | Costly later — decide now |

### 9.2 Dependency policy

Adding a package requires: a stated compatibility reason, a bundle-size note, an accessibility note,
and an entry here. Current position: **none needed** for Phases 0–4. Later candidates and the
default answer:

| Candidate | Would be used for | Default answer |
|---|---|---|
| `jsdom` + `@testing-library/react` | Interaction tests | Deferred to Phase 1 (D-F8) |
| A headless table library | Large tables | No — 20-row pages do not need virtualisation |
| A form library | Complex leave request forms | No — the forms are small and the payloads are explicit |
| A chart library | Dashboards | Not until a chart is required by an approved screen |
| A date library | Formatting | No — `Intl.DateTimeFormat` covers it; business dates are strings |
| An icon package | More glyphs | Only if the inline set becomes unmaintainable; 24 glyphs is not that |

### 9.3 What this programme must never change

- The five system roles, their codes and their permission sets (server-owned).
- No `EMPLOYEE` role; `EMPLOYEE` stays an account type.
- No client-side authorisation: the guards remain navigation aids, documented as such.
- No invented data, no fabricated success, no optimistic state that the server did not confirm.
- No backend business rule change to make a screen easier.

---

## 10. Appendix — current file to target location

| Current | Target | Action |
|---|---|---|
| `src/main.jsx`, `src/App.jsx` | same | Unchanged |
| `src/app/router.jsx` | `src/app/router.jsx` + `src/app/routes/*` | Split by area |
| `src/app/providers/AuthProvider.jsx` | same | Unchanged |
| `src/app/PlaceholderPage.jsx` | `src/modules/…` + `components/ui/EmptyState` | Keep for the landing; add `NotFoundPage` |
| `src/layouts/AppLayout.jsx` | `src/components/layout/AppLayout.jsx` | Moved, extended with `ErrorBoundary` |
| `src/layouts/Sidebar.jsx` | `src/components/layout/Sidebar.jsx` + `SidebarNav.jsx` | Rebuilt nav internals |
| `src/layouts/Topbar.jsx` | `src/components/layout/Topbar.jsx` + `UserMenu.jsx`, `NotificationsMenu.jsx` | Rebuilt controls |
| `src/layouts/navItems.js` | `src/access/navigation.js` | Replaced by a capability-aware registry |
| `src/components/ui/{Breadcrumbs,PageHeader,Icon}.jsx` | same | Unchanged |
| `src/modules/auth/*` | same | Unchanged |
| `src/modules/dashboard/*` | same, content rebuilt | Placeholders replaced |
| `src/modules/ess/*` (11 screens) | same, moved under the final structure | Preserved; URLs unchanged |
| `src/ess/*ViewModel.js` | `src/modules/ess/viewModel*.js` | Moved, behaviour identical |
| `src/ess/paths.js` | `src/modules/ess/paths.js` | Moved, constants identical |
| `src/api/*` | same + new modules | Extended |
| `src/hooks/useEssResource.js`, `useEssAction.js` | `src/hooks/useResource.js`, `useMutation.js` (generalised, ESS names kept as thin wrappers during migration) | Generalised |
| `src/styles/{reset,theme,layout,auth,ess}.css` | `src/styles/**` per §4.2 | Split by concern; tokens preserved |
| `test/*.test.js` | `src/test/*` | Moved, unchanged |

**Inventory numbers used throughout this document**, each re-checkable with the command shown:
74 files under `client/` excluding `node_modules` and `dist`; 11 230 lines of JS/JSX/CSS/HTML;
13 complete screens and 2 placeholder dashboards; 21 nav items in 4 groups; 23 icons in
`Icon.jsx`; 275 CSS selector blocks across 5 stylesheets; 106 `node --test` cases in `client/test`;
3 runtime dependencies (`react`, `react-dom`, `react-router-dom`); 144 route registrations across
21 route modules in `server/src/routes`; 44 implemented permission codes and 2 planned; 5 system
roles holding 123 grants between them.
