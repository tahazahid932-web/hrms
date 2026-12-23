# Employee self-service — change requests, uploads and notifications (ESS-06, ESS-07, ESS-08)

Scope: three additions to employee self-service that build on ESS-02 … ESS-05 without changing
them.

| Milestone | Surface | What it adds |
| --- | --- | --- |
| ESS-06 | `GET/POST /api/v1/ess/profile/change-requests`, `GET /api/v1/ess/profile/change-requests/:id`, `GET/POST /api/v1/profile-change-requests[/:id/approve|/reject]` | An employee asks for an allowlisted personal detail to change; HR decides |
| ESS-07 | `GET /api/v1/ess/documents/types`, `POST /api/v1/ess/documents` | An employee uploads one document, stored locally and marked `PENDING` |
| ESS-08 | `GET /api/v1/ess/notifications`, `GET …/unread-count`, `POST …/:id/read`, `POST …/read-all` | One inbox for decisions and changes about the employee's own record |

ESS-09 (approved-leave cancellation requests) was delivered after this document was written. It is
not part of this milestone set and has its own document —
`ESS_LEAVE_CANCELLATION_REQUESTS.md` — because it owns a table, a review queue and a different grant
(`leave.update`) from the `employee.update` this set proves.

Decisions carried in from earlier milestones, unchanged: the employee is resolved from the session
(`requireOwnEmployee`), never from a parameter; a terminated employment keeps every read and loses
every self-service write (`requireOwnEmployee({ write: true })`, ESS-02.1); and no response carries
an identifier the caller did not already hold.

---

## 1. ESS-06 — profile change requests

### The allowlist is the feature

`src/validation/profileChange.validation.js` holds a closed table of eleven field keys: personal
phone, personal email, three address lines and four other address parts, and three emergency-contact
parts. Everything else is refused before a query runs — name, date of birth, gender, marital status,
designation, position, department, branch, location, manager, employment type and status, hire and
termination dates, salary and every payroll field, the authentication link, roles and permissions.

A request names a **field key**, never a column, a table, an object path or a JSON patch. That is what
makes "HR-controlled fields" structural rather than a review note: there is no expression an employee
can send that reaches a column outside the table.

### Lifecycle

```
employee submits ──▶ PENDING ──▶ APPROVED   (value applied in the same transaction, applied_at set)
                        └──────▶ REJECTED   (record untouched, applied_at null)
```

- **One outstanding request per field.** A second `PENDING` request for the same field is `409`.
- **A stale request cannot overwrite a newer value.** `current_value` is a snapshot taken at
  submission; approval compares it with the live row and answers `409` rather than silently
  replacing an HR correction made in the meantime.
- **Same-value requests are refused** (`409`): nothing would change, so it would be a no-op dressed as
  a decision.
- **A field with nothing on record cannot be self-service changed** for the address and emergency
  contact rows: creating those rows is HR's action, and the message says so.
- The decision is written with `updateMany({ where: { id, status: 'PENDING' } })` inside a
  transaction that began with `SELECT … FOR UPDATE`, so two reviewers are serialised at the database
  and the loser gets `409` rather than a second application.
- The migration adds the same invariants as `CHECK` constraints
  (`prisma/migrations/20261224090300_ess_profile_change_requests`), plus a **partial unique index**
  on `(employee_id, field_key) WHERE status = 'PENDING'`. History is unlimited; a second outstanding
  request is impossible even if the service is bypassed.

### Authorisation

| Route | Proof |
| --- | --- |
| `GET /ess/profile/change-requests/options`, `GET /`, `GET /:id`, `POST /` | `requireOwnEmployee()`, `POST` the write variant |
| `GET /profile-change-requests`, `POST /:id/approve`, `POST /:id/reject` | `requirePermission('employee.update', { scope: PERMISSION_ONLY })`, then `canAccessEmployee` against the employee the request belongs to |

The review routes deliberately reuse `employee.update` — the same grant the employee record itself
requires — so nobody can approve a change to a record they could not edit.

### Audit and notification

Submission and each decision write `core_audit_log` rows (`PROFILE_CHANGE_REQUEST`; `CREATE`,
`UPDATE`) naming the field key, the old and new values and the reason text. An approval that does
not touch the record is not possible: the value write and the audit rows share the transaction.

Approval and rejection also notify the employee (`PROFILE_CHANGE_APPROVED` /
`PROFILE_CHANGE_REJECTED`) through ESS-08.

---

## 2. ESS-07 — document uploads

### One multipart body, parsed once

`POST /api/v1/ess/documents` accepts `multipart/form-data` and nothing else. The body is read as a
bounded raw buffer (`express.raw`, `UPLOAD_MAX_BYTES + 64 KiB`) and split by
`src/uploads/multipart.js`.

The parser is small on purpose. It accepts one file part and at most eight parts in total, refuses a
part without a name, a second file, a nested `multipart/*` part and a truncated body. It decides
nothing about the file's type.

### The type is read from the bytes

`src/uploads/fileSignature.js` recognises PDF, PNG, JPEG and WEBP by their leading bytes. The file is
refused when

- its bytes match no accepted type (`400`), or
- the declared `Content-Type` disagrees with its bytes (`400`) — that is how an HTML page announced
  as `application/pdf` is stopped.

An unrecognised file is refused rather than stored as `application/octet-stream`: an
accept-anything endpoint is a file-sharing service, and this is not one.

### The path is never the client's

The storage key is `employee-documents/<YYYY>/<MM>/<uuid>.<ext>`, generated by the server
(`src/storage/localStorage.service.js`). No filename, directory or `..` reaches a path. The original
filename is reduced to a display name (`sanitiseFilename`): path segments stripped, control
characters removed, truncated to the 255-character column with the extension kept.

`StorageProvider.LOCAL` is the only provider implemented, because no cloud bucket is configured.
`resolve()` re-proves containment under the configured root, and files are written with `wx` so a key
collision is an error rather than an overwrite.

### Size, duplicates and atomicity

- `UPLOAD_MAX_BYTES` (default 10 MiB) is enforced on the parsed buffer; a body beyond the raw limit
  is a `413` from the body parser (`entity.too.large` → `413` in `errorHandler`).
- The SHA-256 checksum is computed from the same buffer that is written. An identical file already
  attached to **the same employee's** record is `409`: the accidental double-submit. Two different
  employees may hold the same scan.
- The file is written first, then the `core_attachment` + `hr_employee_document` rows and the audit
  row are created in one transaction. If the transaction fails, the file is removed before the error
  leaves the service, so a refused upload leaves no orphan.

### What the employee cannot say

`employeeId`, `status` (`PENDING` always), `isConfidential` (from the document type),
`verifiedByUserId`, `verifiedAt`, `storageKey`, `mimeType` and `sizeBytes` are server-side. The
parser refuses unknown field names, and the service never reads those keys.

### Downloads are absent on purpose

There is no `GET /ess/documents/:id/download` and no signed URL. This project has no document
authorisation model beyond "the row is yours", and a download endpoint is where an upload feature
actually leaks. Metadata (ESS-05) is safe to show; bytes are a separate decision, and the contract a
future route must satisfy is the one in `EMPLOYEE_MANAGEMENT.md` §10.

### Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `UPLOAD_DIR` | `<server>/var/uploads` | Resolved to an absolute path at startup. Not the system temporary directory: a reboot that empties it would lose files the database still references |
| `UPLOAD_MAX_BYTES` | `10485760` (10 MiB) | Integer, 1 KiB … 100 MiB, validated at startup |

---

## 3. ESS-08 — notifications

The `core_notification` table already existed; this milestone gives it a service, an API and the
events that fill it.

### Events

| Code | Emitted by | Recipient |
| --- | --- | --- |
| `LEAVE_SUBMITTED` | `leave.service.js#submit` | the application's employee |
| `LEAVE_APPROVED`, `LEAVE_REJECTED` | `leave.service.js#applyOutcome` | the application's employee |
| `LEAVE_CANCELLED` | `leave.service.js#cancel` | the application's employee |
| `CORRECTION_SUBMITTED` | `attendanceCorrection.service.js#request` | the requesting account |
| `CORRECTION_APPROVED`, `CORRECTION_REJECTED` | `attendanceCorrection.service.js#review` | `requestedByUserId` on the correction |
| `DOCUMENT_UPLOADED` | `essDocumentUpload.service.js#upload` | the uploader |
| `PROFILE_CHANGE_APPROVED`, `PROFILE_CHANGE_REJECTED` | `essProfileChange.service.js` | the requester |

The recipient is read from the row (or is the session's own user id), never from the request. Each
row carries `entity_type`, `entity_id` and a `payload.target` path inside `/employee/…`.

### Delivery semantics

- **In the same transaction as the business change.** A rolled-back approval leaves no message
  saying it happened.
- **`safeRecord` swallows failures.** A notification is not part of the decision, so an inbox problem
  must not turn a recorded approval into an error.
- **Duplicate deliveries collapse.** `(recipient_user_id, notification_code, entity_id)` with a
  non-null entity id is unique among rows that are not soft-deleted
  (`notificationService.record` checks first; the index is the backstop).
- **`IN_APP` only.** No mailer is configured, and a test of a mailer that does not exist proves
  nothing.

### API and isolation

`GET /ess/notifications` (paged, `unread=true` filter), `GET /ess/notifications/unread-count`,
`POST /ess/notifications/:id/read`, `POST /ess/notifications/read-all`. Every read and write is
scoped by `recipient_user_id = <session user>`; another employee's notification is `404`, not `403`.

`?employeeId=` and `?recipientUserId=` are ignored — the query parser reads only `page`, `pageSize`
and `unread`, and a test asserts that passing both changes nothing.

`unread-count` and `read-all` are literal paths registered before `/:id/read`, so neither can be
captured as an identifier.

Marking a notification read is the one ESS write that survives termination, and it uses the plain
`requireOwnEmployee()` guard: a leaver keeps every read, and reading one's own messages is not a
write to the employment record. `test/selfServiceWriteProtection.test.js` states that decision.

> ESS-09 (approved-leave cancellation requests) is a separate workflow with its own table and its
> own review queue; see `ESS_LEAVE_CANCELLATION_REQUESTS.md`.

---

## 4. Client

| Screen | Path | Model |
| --- | --- | --- |
| Change requests | `/employee/profile/change-requests` | `src/ess/profileChangeViewModel.js` |
| My documents (upload added) | `/employee/documents` | `src/ess/requestsViewModel.js` + page-local form |
| Notifications | `/employee/notifications` | `src/ess/notificationViewModel.js` |

- The change form is built from `GET …/options`, so it cannot offer a field the server would refuse;
  a field with an outstanding request is shown as waiting rather than as a second form.
- `safeTarget()` refuses any notification link that is not a path inside `/employee/`, including
  absolute URLs, `//host`, backslashes, control characters and `..` segments. A stored path is data,
  and data that becomes a URL is where an open redirect lives.
- The upload form checks size and type before sending, as a courtesy. The server still decides.

## 5. Tests

| File | What it holds |
| --- | --- |
| `test/essProfileChangeRequests.test.js` | worker self-service submit/list/get; HR approve and reject; conflicts; audit rows |
| `test/essDocumentUpload.test.js` | catalogue; a stored PDF; type mismatch; unsupported bytes; oversize; duplicate; allowlist; expiry rules; traversal filename; retired type; termination; unauthenticated; file removed on failure; parser refusals |
| `test/essNotifications.test.js` | inbox isolation; unread filter and count; mark one / mark all; `404` on another employee's row; malformed id; unauthenticated; correction and leave events end to end |
| `test/selfServiceWriteProtection.test.js` | the ESS sub-routers keep their writes behind the write guard, and the inbox does not |
| `client/test/essProfileAndInbox.test.js` | field catalogue grouping, status labels, pagination, link refusal, categories, badge cap |

The fake database's `RELATIONS` map gained `profileChangeRequest.employee`, and `project()` now
resolves a **declared** to-one relation in a `select`, because the review list reads
`request.employee.employeeNumber`. An undeclared relation is still refused, so a query this fake
cannot evaluate fails loudly.
