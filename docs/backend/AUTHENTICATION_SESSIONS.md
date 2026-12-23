# Sessions and authentication (ESS-01)

Signing in, staying signed in, changing a password that an administrator set, and signing out — on
the server and in the browser.

The rule that shapes this document: **the browser is told who the caller is, and never what the
caller may do.** `GET /api/v1/auth/me` returns an identity and one flag. It returns no permission
list, so no client-side guard can be mistaken for an authorization decision. Every request is still
authorised on the server, and a user who defeats every guard in the browser receives `401` or `403`
from the API.

ESS-01 status: **complete in code** — routes, controller, guard, password-reuse rejection, client
session policy, sign-in and password-change screens, tests and this document. The server suite
(918 tests) and the client policy suite (17 tests) pass; the client builds and lints clean. Nothing
has been run against PostgreSQL: the session rows, the revocation and the audit writes are verified
against the in-memory fake, and the browser flow was exercised against a stub API (§11).

---

## 1. The endpoints

All of them live under `/api/v1/auth` and are mounted before any business route.

| Route | Guard | Purpose |
| --- | --- | --- |
| `POST /login` | none | Exchange an email and password for a session cookie |
| `GET /me` | session | Report the caller's own identity |
| `POST /change-password` | session | Replace the caller's password with one they choose |
| `POST /logout` | optional session | End the current session, idempotently |
| `POST /logout-all` | session | Revoke every session of the account |

`GET /me` is deliberately **not** behind the password-change guard. It returns only the caller's own
identity, and the client cannot choose between "sign in" and "change your password" without it.
Every business route is behind that guard (§4).

There is deliberately no administrator reset route: the project has no administrator authorization
for account operations yet, so the operation exists only as a service boundary
(`authService.resetPasswordByAdministrator`).

## 2. The session cookie

| Property | Value |
| --- | --- |
| Name | `sw_session` |
| Flags | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production |
| Absolute lifetime | 12 hours from issue |
| Idle lifetime | 30 minutes since the session was last seen |

The session identifier appears in no response body. It is stored hashed in `auth_session`, so a
database read does not yield a usable token. The cookie flags are fixed once, when the controller is
constructed, so no request can weaken them.

A session is unusable once it is revoked, once the absolute lifetime has passed, or once the idle
lifetime has passed. All three are checked on every request, and each refusal is the same `401` as
a missing cookie: the client learns that it is signed out and nothing more.

### 2.1 Cross-site request forgery

There is no anti-CSRF token, and the reason is structural rather than an omission:

- the identifier travels only in a `SameSite=Lax` cookie. A cross-site `POST`, `PUT`, `PATCH` or
  `DELETE` — form submission, `fetch`, `XMLHttpRequest` — does not carry it, and `Lax` sends it only
  on a top-level `GET` navigation. No business route performs a state change on `GET`; the route
  table is asserted in `test/releaseScopeGuard.test.js` and every mutating route is `POST`, `PATCH`
  or `DELETE`.
- `CORS` is pinned to `CLIENT_URL` with `credentials: true` (`src/app.js`), so a page on another
  origin cannot read a response or set a header that would make its request non-simple.
- The API answers JSON. A cross-site form post can only send `application/x-www-form-urlencoded`,
  `multipart/form-data` or `text/plain`, none of which the handlers validate, so a forged request
  would fail validation even if the cookie were present.

The residual risk is a deployment where the client is served from a **different site** than the API:
`SameSite=Lax` would then block the session cookie and the tempting fix is `SameSite=None`, which
removes the protection above. If that deployment is ever needed, an anti-CSRF token becomes
mandatory in the same change, and this section must be rewritten. A cookie-flag regression test
pins `HttpOnly`, `SameSite=Lax` and the absence of `Secure` on a plain-HTTP test origin
(`test/authRoutes.test.js`).

## 3. What `/me` returns

```json
{
  "success": true,
  "data": {
    "authenticated": true,
    "id": "3f6a…",
    "email": "ada@example.com",
    "username": "ada",
    "accountType": "EMPLOYEE",
    "mustChangePassword": false,
    "lastLoginAt": "2026-12-21T09:14:02.113Z",
    "capabilities": {
      "status": "known",
      "permissions": ["employee.read", "leave.approve"],
      "permissionScopes": { "employee.read": [{ "type": "DEPARTMENT", "departmentId": "…" }] },
      "roles": [{ "code": "HR_MANAGER", "name": "HR Manager", "priority": 600,
                  "scopes": [{ "type": "DEPARTMENT", "departmentId": "…" }] }],
      "conflicts": [],
      "resolvedAt": "2026-12-21T09:14:02.113Z"
    }
  }
}
```

`POST /auth/login` returns the same object under `data.user`, so a client needs one request to sign
in and one to restore a session, and neither needs a second call for authority.

Absent from this response, on purpose: the password hash, the session token, the session id, the
caller's employee record, and any internal role or assignment identifier. `accountType` is an
identity attribute, not a permission — the client uses it to pick a landing dashboard, and the server
ignores whatever the client does with it.

### 3.1 The capability block (D1)

`capabilities` describes the caller's **own** effective authority, resolved by
`capability.service.js` from `authorizationService.resolveGrants` — the same resolver the route
guards use, so the payload can never claim a permission the API would refuse. Two consequences:

- **A conflict is visible.** Two roles granting one permission at the same priority is a
  configuration error the resolver denies; the code appears in `conflicts` so a screen can say an
  administrator must fix it, instead of the entry vanishing silently.
- **Absence from `permissionScopes` means global.** Holding is decided by `permissions` alone; the
  scope map only says *where* a held permission applies.

`capabilities` is `null` when resolution fails (a database problem, for example). Authentication
itself still succeeds: the failure is logged, never echoed, and the client reads `null` as *unknown*
— it draws nothing that requires a permission and says so, rather than claiming the account holds
none. A resolver failure must not lock a user out of the dashboard, and an empty array would be a
claim the server cannot make.

Nothing here grants authority. Every business route authorises from the session cookie alone; a
client that edited this payload would draw navigation it cannot use and collect `403`s.

## 4. The forced password change

`requirePasswordChangeSatisfied` is mounted on every business router. While
`mustChangePassword === true` the API answers `403` with code `PASSWORD_CHANGE_REQUIRED` and this
message:

> Password change required before continuing

The routes that stay reachable in that state are exactly the ones needed to escape it: `/me`,
`/change-password`, `/logout` and `/logout-all`.

Changing the password:

1. verifies the current password (a mismatch is a `400` on field `currentPassword`);
2. enforces the approved policy on the new one — at least 15 characters, at most 128, no
   composition rules (D-19);
3. refuses a new password identical to the current one (`400` on field `newPassword`) — otherwise
   the forced change could be satisfied without changing anything;
4. stores an Argon2id hash, clears the flag, records `passwordChangedAt`, resets the failed-login
   counter and any lock;
5. revokes **every** session of the account, including the caller's, with reason
   `PASSWORD_CHANGE`;
6. writes an audit row against entity `auth_user`, action `UPDATE`.

Because step 5 removes the caller's own session, the client is signed out by the change. It is not
a failure and it is not a bug: the response clears the cookie, and the sign-in screen explains what
happened (§7).

## 5. Signing out

`POST /logout` uses the *optional* session middleware, so it works in three states:

| Cookie state | Result |
| --- | --- |
| Live session | Session revoked, audit row written, cookie cleared |
| Expired or already revoked | Nothing to revoke, cookie still cleared |
| No cookie | Nothing to revoke, cookie still cleared |

All three answer `200` with `{ "loggedOut": true }`. A user who clicks "Sign out" on a stale tab
gets a clean sign-in screen instead of an error they cannot act on.

## 6. The client's routing policy

The decisions live in `client/src/auth/session.js` as plain functions, so they are tested without a
DOM, a renderer or a test framework. `resolveGuard` answers `wait`, `render` or `navigate`, and the
guards in `guards.jsx` do nothing but carry that answer out.

| Guard | Signed out | Signed in, password flagged | Signed in, ready |
| --- | --- | --- | --- |
| `RequireAuth` (business routes) | `/login`, remembering the destination | `/change-password` | render |
| `RequirePasswordChange` | `/login` | render | the destination, or the account's dashboard |
| `RedirectIfAuthenticated` (`/login`, `/change-password`) | render | `/change-password` | the destination, or the account's dashboard |

Two details matter more than they look:

**A post-login destination is only accepted when it is a path in this application.** The value
arrives through router state, which a user can craft, so an absolute URL, a protocol-relative URL
(`//evil.example`), a scheme (`javascript:`) or a backslash is replaced by the account's own
dashboard. So is `/login` and `/change-password`: sending a signed-in user back to an
authentication screen bounces them straight out of it again, which is an endless redirect rather
than a destination.

**A pending password change outranks the requested screen.** A flagged account that asks for
`/admin/dashboard` is sent to `/change-password` first, and the guard decides where to go afterwards
— not the URL the user typed.

While the session is being resolved the guards render a waiting state, never a redirect. Rendering
the sign-in screen first and replacing it a moment later would flash "signed out" at every reload
for a user who is signed in.

## 7. The screens

`/login` asks for the work email and password. The email is prefilled when the client knows it: the
destination it was sent from, or the account that just changed its password. Failures show the
server's own message and clear only the password field — the address the user typed is kept.

`/change-password` asks for the current password, the new one and a repeat. The policy is checked in
the browser first so an obvious mistake costs no round trip, and the server's rejection is shown on
the field it names when the two disagree. The confirmation after a successful change is carried in
provider state rather than router state, because the redirect that follows it is performed by the
guard, not by the page: router state written by the page would be replaced before it could be read.

Both screens sit outside the application shell — there is no sidebar to navigate and nothing else to
do until the account is usable.

## 8. Sign-out in the shell

The profile menu in the topbar ends the session and clears the client's copy of the identity. The
topbar shows the account's address and its account type; the route's own `roleLabel` is a page
badge and is already shown in the page header, so it is not repeated there.

## 9. Failure behaviour

| Situation | Server | Client |
| --- | --- | --- |
| Wrong password | `401`, one message for every credential failure | Message shown, password cleared |
| Account locked (10 failures, 15 minutes) | `401`, same message | Same |
| No cookie, expired, revoked | `401` | Guards send the user to `/login` |
| Flagged password, business route | `403 PASSWORD_CHANGE_REQUIRED` | Guards send the user to `/change-password` |
| New password equals the current one | `400` on `newPassword` | Shown on the new-password field |
| New password fails the policy | `400` on `newPassword` | Shown on the new-password field |
| Current password wrong | `400` on `currentPassword` | Shown on the current-password field |
| `GET /me` unreachable | — | The client reports that the session could not be checked |
| Capability resolution fails | `200` with `capabilities: null`, reason logged | The shell says authority could not be determined and draws no permission-gated area |

A failed login and a login for an address that does not exist take the same time and return the
same message, so the endpoint does not reveal which addresses have accounts.

## 10. Tests

Server (`server/test/authSessionApi.test.js`, part of the 918-test suite): the full login → `/me` →
change-password → logout cycle against the fake database, cookie attributes on every response,
cookie clearing for a stale session, session revocation after a password change, audit rows for
login and for the password change, no password or hash in any response body, and every policy
rejection including reuse of the current password.

Client (`client/test/session.test.js`, 17 tests): landing paths per account type, redirect refusal
for off-site and authentication-screen destinations, every guard decision in every session state,
the waiting state while the session resolves, and the password policy mirroring the server's
bounds.

## 11. Verification status

The browser flow was exercised end to end against a stub API that reproduces these routes, the
envelope and the cookie — no PostgreSQL was available. Confirmed in a real browser: a signed-out
visit to `/admin/dashboard` redirects to `/login`; signing in returns to the requested screen; the
session survives a reload; a flagged account lands on `/change-password` and is refused a business
route until the change is done; a short password is refused in the browser; a successful change
signs the user out with the confirmation shown and the address prefilled; the new password works;
signing out returns to `/login`; `/login` and `/change-password` are unreachable while signed in;
and a wrong password shows the server's message.

Two defects were found this way and fixed: a duplicated role label in the topbar, and the
`/change-password` → `/change-password` redirect loop that followed signing in from that screen.

Not verified here: the row lock and the session revocation against PostgreSQL, which remain covered
only by the fake database until a migration is applied.
