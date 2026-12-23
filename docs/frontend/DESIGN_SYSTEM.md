# Design System — Systems Workforce

**Status:** built and in use. This document describes what exists in `client/src`, not what is planned.
**Date:** 2026-12-21.
**Companions:** `FRONTEND_ARCHITECTURE.md` (§5 design system), `FRONTEND_IMPLEMENTATION_ROADMAP.md`
(phases 0–2), `FRONTEND_API_MAPPING.md` (what can be fetched).

---

## 1. See it

```
cd client && npm run dev     # then open /__ui
```

`/__ui` is the gallery: every primitive in every state, plus the real sidebar and header rendered with
a preview session. It is a **development-only route** — `app/routes/devRoutes.jsx` builds it behind
`import.meta.env.DEV`, so a production bundle contains neither the route nor its code (verified:
`grep __ui dist/assets/*.js` returns nothing). Nothing in the product links to it.

---

## 2. Foundations

### 2.1 Where the styles live

| File | Owns |
|---|---|
| `src/styles/tokens/colors.css` | Palette, surfaces, text, borders, and the status triples |
| `src/styles/tokens/space.css` | The 4 px spacing scale, control heights, layout metrics |
| `src/styles/tokens/type.css` | Font stack, type scale, weights, line heights, tracking |
| `src/styles/tokens/metrics.css` | Widths, radii, border widths |
| `src/styles/tokens/elevation.css` | The five shadows |
| `src/styles/tokens/motion.css` | Durations and easing |
| `src/styles/tokens/layers.css` | The z-index order |
| `src/styles/theme.css` | **The only file that imports tokens.** Screens import nothing. |
| `src/styles/base.css`, `reset.css`, `utilities.css` | Element defaults and the four utility classes |
| `src/styles/layout.css` | The shell: grid, sidebar, header, page canvas, legacy `.panel` |
| `src/styles/components/*.css` | One file per primitive |
| `src/styles/modules/*.css`, `pages/*.css` | Module and page styles |
| `src/index.css` | **Imports only.** The cascade order is the list. |

**Rule:** below `theme.css` there is no literal colour. A new colour is a token first. Two exceptions,
both commented: the sidebar's active indicator (`#8fb4ff`, a tint of the brand blue that only works on
the dark rail) and the danger hover (`#94190f`).

### 2.2 The tokens worth knowing

```css
/* Type — 14 px body, 13 px table and secondary, 11.5 px metadata */
--sw-text-xs  --sw-text-sm  --sw-text-base  --sw-text-lg  --sw-text-xl
--sw-font-sans  --sw-font-mono
--sw-weight-regular  --sw-weight-medium  --sw-weight-semibold  --sw-weight-bold

/* Space — on a 4 px grid */
--sw-space-1  --sw-space-2  --sw-space-3  --sw-space-4
--sw-space-5  --sw-space-6  --sw-space-7  --sw-space-8  --sw-space-9  --sw-space-10

/* Controls */
--sw-control-sm (30px)  --sw-control-md (34px)  --sw-control-lg (40px)

/* Shape and depth */
--sw-radius-sm (6px)  --sw-radius (8px)  --sw-radius-lg (10px)  --sw-radius-pill
--sw-shadow-xs  --sw-shadow-sm  --sw-shadow-md  --sw-shadow-lg  --sw-shadow-overlay

/* Motion — 120–160 ms, no bounce */
--sw-duration-fast (120ms)  --sw-duration (160ms)  --sw-ease

/* Layers */
--sw-z-sticky  --sw-z-nav  --sw-z-scrim  --sw-z-drawer  --sw-z-dialog  --sw-z-toast
```

### 2.3 Colour as status, always in threes

A status colour never appears alone. Each has a text colour, a soft background and a border, and every
user-visible status also carries a **word**:

| Tone | Text | Background | Border | Used for |
|---|---|---|---|---|
| `success` | `--sw-success` | `--sw-success-soft` | `--sw-success-border` | approved, active, saved |
| `warning` | `--sw-warning` | `--sw-warning-soft` | `--sw-warning-border` | pending, probation, scope limits |
| `danger` | `--sw-danger` | `--sw-danger-soft` | `--sw-danger-border` | rejected, invalid, destructive |
| `info` | `--sw-info` | `--sw-info-soft` | `--sw-info-border` | scheduled, explanatory |
| `accent` | `--sw-accent-strong` | `--sw-accent-soft` | `#c7dbff` | in review, selected |
| `neutral` | `--sw-neutral` | `--sw-neutral-soft` | `--sw-neutral-border` | closed, not started |

### 2.4 Layout

- Sidebar rail: 264 px expanded, 68 px collapsed, dark (`--sw-sidebar-top` → `bottom`).
- Header: 56 px, sticky, one hairline border, no shadow.
- Page canvas: max `--sw-content-max` (1280 px), padding `24px` growing to `32px`.
- Breakpoint: `(min-width: 1024px)` is the desktop rail; below it the sidebar is an off-canvas drawer
  with a scrim. The threshold lives in **one** place for code (`shellState.js` `DESKTOP_MIN_WIDTH`) and
  **one** place for CSS (`layout.css`), and a test asserts they agree.

---

## 3. The primitives

All live in `src/components/ui/`. Each file opens with a "Contract" comment: props, states, keyboard
behaviour, and what it deliberately does not do. **No primitive reads the API, the auth context or the
router.**

| Component | Contract in one line | States |
|---|---|---|
| `Button` | `variant` primary/secondary/ghost/danger/quiet, `size` md/sm/lg, `leadingIcon`, `trailingIcon`, `block`, `loading` | hover, focus, disabled, loading (label hidden, width kept) |
| `IconButton` | Square icon-only button; `label` is **required** and becomes `aria-label` | hover, focus, disabled, danger |
| `Icon` | 24 px inline SVG, `aria-hidden`, decorative only | — |
| `Badge` | Status pill, `tone`, `size`, `dot` | six tones |
| `Avatar` | Initials in a circle; no photo support (the API has no avatar field) | 3 sizes, 2 tones |
| `Card` | Surface with `title`, `description`, `actions`, `footer`, `padding` | pad md/sm/lg/none |
| `PageHeader` | Title, optional `badge`, `description`, `meta`, one action area | wraps under 768 px |
| `Breadcrumbs` | `items: [{ label, to? }]`, last item `aria-current="page"` | — |
| `Tabs` | `tabs: [{ id, label, content }]`, `orientation`, activation follows focus | selected, focus |
| `TextField` | `label`, `hint`, `error`, `leadingIcon`, `size`, `labelHidden` | invalid, disabled, readonly |
| `Select` | Native `<select>` with the same field chrome | invalid, disabled |
| `Textarea` | `maxLength` shows a remaining counter | invalid, over-limit |
| `Checkbox` | `label`, `hint`, `error` | invalid, disabled |
| `DataTable` | `columns`, `rows`, `sort`, `onSortChange`, `caption`, `emptyState`, `dense`, `stickyHeader` | loading, empty, filtered-empty |
| `Table` (+ `TableHead`, `TableBody`, `TableRow`, `TableCell`) | The bare table, for a screen that needs its own head | — |
| `Skeleton` (+ `SkeletonText`, `SkeletonTable`) | Placeholder geometry while a request runs | shimmer |
| `LoadingState` | A spinner and a sentence: "Loading attendance records" | inline |
| `EmptyState` | `variant` empty/filtered/absent, `icon`, `title`, `description`, `action` | — |
| `ErrorState` | Takes a `describeFailure()` result: title, message, retry, sign-in link | retryable, not retryable |
| `InlineNotice` | `tone`, `title`, `children`, `meta`, `action`, `onDismiss` | five tones |
| `Modal` | Portal, focus trap, focus return, `aria-modal`, Escape | open, busy (dismissal frozen) |
| `Dropdown` + `MenuItem` | `renderTrigger`, `align`, `label`; arrow keys, Home/End, Escape, Tab | open, closed |
| `Tooltip` | Hover and focus, `placement` top/bottom; never contains an action | visible on hover/focus |
| `Spinner` | A 14–20 px ring | — |

### 3.1 Pure behaviour modules

The parts of an overlay that are worth testing are functions, not DOM operations:

| Module | Exports |
|---|---|
| `variants.js` | `buttonClassName`, `badgeClassName`, `cardClassName`, `controlClassName`, `fieldClassName`, `tableClassName`, `skeletonClassName`, `statePanelClassName`, `noticeClassName`, `avatarClassName` and the vocabularies behind them |
| `dialogBehavior.js` | `nextFocusIndex`, `initialFocusIndex`, `shouldCloseOnKey`, `canDismiss`, `focusReturnTarget` |
| `menuBehavior.js` | `menuKeyAction`, `menuOpenKeyAction`, `nextEnabledIndex`, `menuItemTabIndex` |
| `tabsBehavior.js` | `tabKeyAction`, `tabIds`, `tabTabIndex`, `indexOfTab` |
| `toastQueue.js` | `createToast`, `pushToast`, `dismissToast`, `dismissTone` (max 4, dedupe by message) |
| `fieldIds.js` | `fieldIdsFor`, `describedByFor`, `isInvalid` |
| `components/data/tableSort.js` | `nextSort` — ascending → descending → unsorted |
| `components/layout/shellState.js` | `shellReducer`, `initialShellState`, `viewportFor`, `navToggleLabel`, `shellClassName` |
| `components/layout/layoutModel.js` | `activeHandle`, `breadcrumbItems`, `pageTitle`, `pageBadge`, `pageDescription` |

If you add interactive behaviour, put the decision in one of these and let the component call it.

---

## 4. Patterns

### 4.1 A screen

```jsx
// app/routes/organisationRoutes.jsx
export const organisationRoutes = [
  {
    path: '/organisation/branches',
    element: <BranchesPage />,
    handle: {
      title: 'Branches',
      badge: 'Organisation',
      description: 'The branches the organisation runs from.',
      breadcrumbs: ['Organisation', 'Branches'],
    },
  },
]
```

The shell renders the breadcrumbs, the `PageHeader` and the outlet from that `handle` — a screen never
writes its own title twice. Inside the page:

```jsx
<Card title="Branches" actions={<Button>New branch</Button>}>
  <DataTable columns={columns} rows={rows} sort={sort} onSortChange={setSort} />
</Card>
```

### 4.2 Loading, empty, error — in that order

Every remote read renders four things: a `LoadingState` while it runs, `EmptyState` when the list is
empty (with `variant="filtered"` when a filter caused it), `ErrorState` from `describeFailure(error)`
when it fails, and the data otherwise. A screen that shows only the happy path is unfinished.

### 4.2.1 The five states a read can be in

The data layer answers with one of five statuses, so a screen switches once instead of guessing from
`data === null`:

| Status | Render | Notes |
|---|---|---|
| `loading` | `LoadingState` or table skeleton rows | Names what is loading. `useResource` derives it, so it is never a stale `false` |
| `ready` | the data | Even when the data's own totals are zero — a zero count is content |
| `empty` | `EmptyState`, `variant="filtered"` when a filter is active | The hook decides, not the screen: a filter that produced nothing is a different message from a collection with nothing in it |
| `forbidden` | `AccessDenied` | A `403` is an answer. The screen says which authority is missing and links to the dashboard |
| `error` | `ErrorState` from `describeFailure(failure)` | A `401` names signing in; a `429` and a `503` name waiting. Retry is offered only where it can help |

`failure` is the object `describeFailure` (in `ess/viewModel.js`) already understands — it branches on
`status`, so the data layer needed no new case there. `paginationView(pagination)` likewise turns the server's page counts
into what a bar shows, including a previous page the server does not report.

A write has its own three states — `idle`, `pending`, `error` — and its field errors come from
`fieldErrorsFrom(failure)`, unchanged from §4.3. A screen never prints a mutation error inline in a
list row: the toast carries it (or the form, when it is a field error).

### 4.3 Forms

```jsx
<TextField label="Work email" hint="Your organisation address." error={errors.email} value={email} onChange={…} />
```

`TextField`, `Select`, `Textarea` and `Checkbox` take `label`, `hint`, `error` and wire
`aria-describedby` / `aria-invalid` themselves. Server field errors come from `fieldErrorsFrom(error)`
keyed by the body field name.

### 4.4 Dialogs

`Modal` traps Tab, returns focus to the opener, closes on Escape unless `busy`. A dialog's body states
the consequence; the confirm button carries the verb ("Approve request", not "OK").

### 4.5 Toasts

```jsx
const { toast } = useToast()
toast({ tone: 'success', message: 'The change was recorded by the server.' })
```

Four at a time, newest last, the same message in the same tone replaces itself, an error stays until
dismissed. Toasts confirm; they never carry the only copy of an error message.

---

## 5. Rules that outlive the tokens

1. **No invented data.** A number appears only if the API returned it. No fixtures, no sample
   dashboards, no "coming soon" counters. Where there is no data, the screen says why in a sentence.
2. **Unknown is not empty.** The capability model distinguishes `known` (permissions present), `unknown`
   (the endpoint does not carry them) and `anonymous`. An unknown answer hides a permission-gated area
   and explains itself; it never renders a zero.
3. **Nothing exists that cannot act.** No disabled search box, no menu entry for a screen without an
   endpoint, no placeholder page. If it is in the interface, it works or it explains.
4. **Status is a word first.** Every tone has a label next to it; colour reinforces, never carries.
5. **Accessibility is not a pass.** `label` on icon buttons, `aria-current` on the active nav item,
   `aria-sort` on sortable headers, one `<main>`, a skip link, a focus trap in dialogs, decorative icons
   `aria-hidden`, a polite live region for toasts. Tests read the source and fail if these disappear.
6. **Wording.** Sentence case. Say what happened and what to do. "The service is temporarily
   unavailable. Try again shortly." — not "Error 503".
7. **No new dependencies for components.** No MUI, no Tailwind, no icon package: React, the existing
   router, and CSS. A dependency needs a written reason in the PR.

---

## 6. Testing the system

`npm test` runs `node --test`. Every behaviour module has tests; the shell and the design system also
have **source guards** — tests that read a component's text and assert a property that is otherwise
only noticed by a screen-reader user:

| Test file | Guards |
|---|---|
| `designSystem.test.js` | Variant fallbacks, field id wiring, icon coverage for every navigation entry, `Icon` stays decorative |
| `interaction.test.js` | Focus trap, Escape while busy, menu arrow keys, tab activation |
| `feedback.test.js` | Toast lifetimes and dedupe, failure wording per status, business-date formatting |
| `access.test.js` | The client permission list equals the server's, five roles see what their permissions allow, planned entries never render |
| `shell.test.js` | Breakpoint agreement, drawer vs rail, one `<main>`, skip link, no search box, no `accountType` decisions in the shell |
| `dashboard.test.js` | Every panel names its source, no computed statistics |
| `apiSurface.test.js` | Every `request()` in `client/src/api` matches a route the server mounts |

---

## 7. Not built yet, and why

| Missing | Reason | Phase |
|---|---|---|
| `Drawer`, `ConfirmDialog` | No screen needs them yet; `Modal` covers both shapes | 5 |
| `Combobox`, `DateInput`, `RadioGroup`, `Switch` | Need a real form to design against (employee create/edit) | 6 |
| `Pagination`, `FilterBar`, a `status`-aware table wrapper | The hooks behind them exist (§4.2.1); `DataTable` already renders its own empty state, so the widgets arrive with the Branches reference screen | 5 |
| `StatCard` | A stat card is a promise to have a statistic; `FactList` shows the facts the API sends | 4 |
| Dark mode | Optional, and only after the tokens settle | 13 |

---

## 8. Adding to the system

1. Put the token in `styles/tokens/*.css` if it is a value; put the rule in its component file if it
   is not.
2. Put the class list in `variants.js` and the behaviour in a `*Behavior.js` module.
3. Write the component with a Contract comment and no data fetching.
4. Add it to `/__ui` in every state it can be in.
5. Test the pure parts; add a source guard for any accessibility property that could silently vanish.
6. Update this document's table in §3 — it is the index a reviewer reads first.
