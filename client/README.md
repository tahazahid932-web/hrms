# Systems Workforce — client

The React client for Systems Workforce. JavaScript only: JSX, no TypeScript, no component library.

- **React 19.3** + **Vite 8.4** (rolldown), `react-router-dom` 7.18
- **oxlint** for linting, **`node --test`** for tests — no Jest, no Vitest, no testing library
- The API is the sibling `server/` (Node, Express, Prisma, PostgreSQL)

## Commands

```
npm install
npm run dev      # Vite dev server
npm run build    # production build into dist/
npm run preview  # serve dist/
npm run lint     # oxlint
npm test         # node --test test/*.test.js
```

## Gates

All three must be green before a change is complete:

| Gate | Command | Passes when |
|---|---|---|
| Lint | `npm run lint` | No output. A warning is a defect, not a style note |
| Tests | `npm test` | 615 tests pass (240 through Phase 2, 137 data-layer tests in Phase 3, and the shell, capability and per-module tests since, including the 12 in `test/essRedesign.test.js` that pin the self-service redesign and the 17 in `test/peopleProfileChanges.test.js`). A bare `node --test` reports one extra, because it runs `test/support/*.js` as an empty file; `node --test test/*.test.js` is the exact count |
| Build | `npm run build` | Builds without warnings; the dev-only `/__ui` gallery is **absent** from `dist/assets/*.js` |

## Layout

```
src/
├── api/            one module per server area; the only place that names an endpoint
├── app/            router, route groups (app/routes/*), the provider stack (app/providers/*)
├── access/         capability model, navigation registry, <Can> guard
├── auth/           session storage, guards, password policy, permission catalogue copy
├── components/
│   ├── ui/         design-system primitives (+ variants.js and the *Behavior.js modules)
│   ├── data/       DataTable and table sorting
│   └── layout/     AppLayout, Sidebar, Topbar, UserMenu, NotificationsMenu, shellState
├── context/        the three contexts (auth, capability, toast)
├── ess/            employee self-service: paths, helpers, the eleven existing screens
├── hooks/          useAuth, useCapabilities, useToast, useViewport, useEssResource, useResource,
│                   useList, useMutation (the data layer's three thin hooks)
├── lib/            pure helpers: classNames, format, errors, initials, and the data layer's
│                   query, resourceState, mutation and invalidation modules
├── modules/        feature modules (dashboard, dev gallery, public, system, and one per domain)
└── styles/         tokens, theme, base, utilities, layout, components, modules, pages
```

## Conventions

- **Route a screen through `handle`.** A route declares `{ title, badge, description, breadcrumbs }`;
  the shell draws the breadcrumbs and the page header. A page does not repeat its own title.
- **No data fetching in a primitive.** `components/ui/*` takes props and returns markup.
- **Pure logic in its own module.** Keyboard handling, sorting, the toast queue and the shell state
  machine are functions with tests; components call them.
- **No invented data, and no invented controls.** If there is no endpoint, there is no button, and the
  screen says so in a sentence.
- **Tokens, not colours.** Below `styles/theme.css`, a colour is a `var(--sw-…)`.
- **Sentence case, plain wording.** See `docs/frontend/DESIGN_SYSTEM.md` §5.

## The gallery

`npm run dev`, then open **`/__ui`**. Every primitive in every state, plus the real sidebar and header
with a preview session. Development only: `app/routes/devRoutes.jsx` is built behind
`import.meta.env.DEV`, and a production bundle contains neither the route nor its code.

## Documentation

| Document | What it answers |
|---|---|
| `docs/frontend/DESIGN_SYSTEM.md` | Tokens, primitives, patterns, accessibility rules, how to add a screen |
| `docs/frontend/FRONTEND_ARCHITECTURE.md` | Why the client is shaped this way; the API constraints behind it |
| `docs/frontend/FRONTEND_API_MAPPING.md` | Every endpoint, what it accepts and needs, and the gaps |
| `docs/frontend/FRONTEND_IMPLEMENTATION_ROADMAP.md` | The build order, phase by phase |
