# API Specification — Systems Workforce

This document is the contract a client codes against. It describes the envelope, the error shape,
authentication, the cross-origin rule, pagination, and the two file endpoints. Per-module payloads
are documented next to the modules (`docs/backend/*.md`); this file is the part that is the same
everywhere.

Everything here is checked against the running code in `server/src`. Where a rule is enforced by a
test, the test file is named. Nothing in this document describes an endpoint that does not exist.

## 1. Base path and versioning

All business routes live under one prefix, `env.apiPrefix`, which is `/api/v1` in every environment
(`server/src/config/env.js`). The version is in the path because it is the only versioning signal
clients get: there is no `Accept-Version` header and no content negotiation.

| Mount | Module |
| --- | --- |
| `/api/v1/health`, `/api/v1/health/ready` | Liveness and readiness (unauthenticated) |
| `/api/v1/auth` | Sign-in, sign-out, current session |
| `/api/v1/organisation` | Organisation profile |
| `/api/v1/branches` | Branches |
| `/api/v1/locations` | Locations |
| `/api/v1/departments` | Departments |
| `/api/v1/designations` | Designations |
| `/api/v1/positions` | Positions |
| `/api/v1/employees` | Employee directory, profile, employment records, document download |
| `/api/v1/ess` | Employee self-service: profile, documents, change requests, inbox |
| `/api/v1/profile-change-requests` | HR-side review of profile change requests |
| `/api/v1/leave` | Leave types, policies, balances, requests, approvals, reports, cancellation requests |
| `/api/v1/attendance` | Attendance records and check-in |
| `/api/v1/shifts` | Shift definitions |
| `/api/v1/work-schedules` | Work schedules |
| `/api/v1/schedule-assignments` | Roster assignments |
| `/api/v1/holidays` | Holiday calendar |

## 2. Response envelope

A success is `200`, `201` or `204` and, when there is a body, it is one of:

```json
{ "success": true, "data": {} }
```

```json
{
  "success": true,
  "data": [],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 41,
    "totalPages": 3,
    "hasNextPage": true,
    "hasPreviousPage": false
  }
}
```

A failure is one object with **no** successful fields and **no** `error.code`:

```json
{ "success": false, "message": "Invalid email or password" }
```

Validation failures add a `details` array. Each entry names the field and one sentence:

```json
{
  "success": false,
  "message": "Validation failed",
  "details": [{ "field": "email", "message": "must be a valid email address" }]
}
```

Two consequences a client must respect:

- **`message` is written for a person and is not a code.** A client must branch on the HTTP status,
  never on the text. This is why `test/csrfOrigin.test.js` asserts `success === false` and the exact
  message rather than a `code` field that does not exist.
- **`details` is present only for a validation failure**, and it never echoes a submitted value.

## 3. Status codes and what they mean here

| Status | When |
| --- | --- |
| `200` | Read, update, or a state change that returns the record |
| `201` | A new record was created |
| `204` | The change has no body (sign-out, some deletes) |
| `400` | Malformed JSON, or a body that is not the declared content type |
| `401` | No session, or an expired one |
| `403` | Authenticated but not permitted: no permission, out of branch/department scope, or a refused origin |
| `404` | Not found — **or deliberately indistinguishable from not found**: another employee's record, a deleted record, a document whose file has gone |
| `409` | State conflict: duplicate, already decided, version mismatch |
| `413` | Body over the limit (JSON 1 MiB; document upload 10 MiB) |
| `415` | Unsupported media type |
| `422` | Semantically invalid although syntactically fine (policy refusal, overlap) |
| `431` | Header block too large — produced by the socket layer before Express |
| `503` | Database unavailable. Always retryable with backoff |

`404` rather than `403` for a foreign record is deliberate and is tested: a `403` would confirm that
the id exists and belongs to somebody.

## 4. Authentication

- Sign-in is `POST /api/v1/auth/login` with `{ "email", "password" }`. Success sets one cookie:
  `HttpOnly`, `SameSite=Lax`, `Secure` in production, path `/`.
- There is no bearer token and no refresh token. The cookie *is* the session, and the client never
  reads it. Nothing is written to `localStorage` or `sessionStorage`
  (`client/src/app/providers/AuthProvider.jsx`).
- `POST /api/v1/auth/logout` clears it. `GET /api/v1/auth/me` returns the principal, which is how a
  client learns whether it is still signed in after a reload.
- `GET /api/v1/auth/me` and `POST /api/v1/auth/login` also return a `capabilities` block: the
  caller's own effective permissions, the scope of each, the roles behind them and any conflict the
  resolver refuses. It is a description, not a grant — every route authorises again from the cookie —
  and it is `null` when the server cannot resolve authority, which a client must read as *unknown*
  and never as *no permissions* (`docs/backend/CAPABILITY_AND_DASHBOARD.md`).
- `GET /api/v1/dashboard/summary` is the only aggregation endpoint. It takes no parameters and
  returns, per section, either real counts or an omission with a reason, so a client can tell "zero"
  from "you may not see this" (`docs/backend/CAPABILITY_AND_DASHBOARD.md` §3).
- Failed sign-ins are rate limited per account (lock after 10 failures for 15 minutes) and per client
  address. Every failure answers the same message and the same status, whatever the reason
  (`docs/production/SECURITY_REVIEW.md` §1).

## 5. Cross-origin rule (CSRF)

Every unsafe method — `POST`, `PUT`, `PATCH`, `DELETE` — must arrive with an `Origin` (or, when
`Origin` is absent, a `Referer`) that matches the configured client origin, or the request is refused
with `403` and no cookie is issued. `server/src/middleware/originGuard.js` implements it and
`server/test/csrfOrigin.test.js` pins nine cases.

A non-browser caller — a script, `curl`, a server-to-server integration — usually sends neither
header, and is allowed: a request with no `Origin` cannot originate from a victim's browser.

If you write a client, send the session cookie and let the browser set `Origin`. Do not add CORS
headers yourself; there is exactly one allowed origin.

## 6. Pagination, filtering and limits

- `?page` is 1-based, `?pageSize` is 1–100 (`MAX_PAGE_SIZE`), validated — an out-of-range value is a
  `400`, not a silent clamp.
- Lists return `pagination` beside `data`; the object always carries `hasNextPage` and
  `hasPreviousPage` so a client never has to compute `totalPages` to know whether to keep going.
- Queue-shaped endpoints (approval inbox) use an opaque cursor instead of pages, because the order
  changes while a reviewer works through the queue.
- Unknown query parameters are rejected, in the same spirit as unknown body fields.

## 7. File endpoints

Upload: `POST /api/v1/ess/documents` — `multipart/form-data`, one file plus metadata. The declared
MIME type is ignored; the type is detected from the file's leading bytes and the extension comes from
the detected type. Maximum 10 MiB.

Download: two routes, both authenticated, both answering the file itself rather than JSON.

| Route | Who | Rule |
| --- | --- | --- |
| `GET /api/v1/ess/documents/:documentId/download` | The employee who owns the document | The employee is taken from the session and is part of the query, not compared afterwards |
| `GET /api/v1/employees/:id/documents/:documentId/download` | An administrator | Requires `employee.read`, and re-checks branch/department scope against the employee the document belongs to |

Response headers:

| Header | Value | Reason |
| --- | --- | --- |
| `Content-Type` | The stored type, but only if it is on a short allowlist | A stored `text/html` or `image/svg+xml` is served as `application/octet-stream`, so a document cannot execute in the application's origin |
| `Content-Disposition` | `attachment; filename="…"; filename*=UTF-8''…` | Save, never render. The name is stripped of CR, LF, quotes, backslashes and path separators |
| `Content-Length` | Bytes on disk | The client can show progress and detect truncation |
| `Cache-Control` | `private, no-store` | A private file never enters a shared cache or a shared disk cache |
| `X-Content-Type-Options` | `nosniff` | The browser does not second-guess the type |
| `Content-Security-Policy` | `default-src 'none'; sandbox` | The response is inert even if opened directly |
| `Cross-Origin-Resource-Policy` | `same-origin` | No cross-origin embedding |
| `X-Checksum-Sha256` | The stored digest | The client can verify what it saved |

Failure answers are one generic `404` (`{"success": false, "message": "Document not found"}`) for a
missing document, a foreign document, a deleted document, a deleted attachment and a file missing
from disk. No response — success or failure — carries a storage key, a filesystem path or a stack
trace. Every successful download writes an audit row: `EXPORT`, or `VIEW_SENSITIVE` for a
confidential document, with the type and size but never the filename.

## 8. Errors a client must handle

1. **`401` at any time.** A session can expire between two requests. The client redirects to the
   sign-in screen and keeps the intended destination.
2. **`403` from the origin guard.** Happens when a client is served from a second hostname that is
   not the configured origin. It is a deployment mistake, not a user error; do not retry.
3. **`503`.** Retry with exponential backoff, then show an "unavailable" state. Never retry a `409`
   or a `422`: both mean the request itself will not succeed.
4. **Lockout looks like a wrong password.** The lockout answers `401` with the neutral message. A
   client must not tell the user "wrong password" with certainty; it cannot know.

## 9. What this API does not do

- No partial update of a decision through `PATCH` (`approve`/`reject` are their own routes, so an
  accidental body cannot change a status).
- No client-supplied ids on create, no client-supplied actor, no client-supplied timestamps.
- No soft-delete toggle through the API: deletion is a workflow, not a field.
- No file endpoint that returns storage keys.
