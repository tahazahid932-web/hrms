# Employee accounts (ESS-00)

Provisioning an authentication account for an employee who already has an `hr_employee` record,
and linking the two through `hr_employee.user_id`. Backend only, command-line only.

The rule that shapes this document: **an account is created for an employee by an authorised
administrator, and by nobody else.** There is no self-registration, no self-service account
creation, no invitation link and no HTTP route. An employee cannot create an account, cannot link
one to their own record, and cannot create their employee record either.

ESS-00 status: **complete in code** — service, command, tests and this document. Nothing has been
run against PostgreSQL: the row lock, the conditional update and the partial unique index are
verified only against the in-memory fake (§9).

---

## 1. The command

```
npm run provision:employee -- --employee <hr_employee.id> --actor-email <administrator email>
```

| Value | Source | Secret |
| --- | --- | --- |
| Employee id | `--employee`, or `PROVISION_EMPLOYEE_ID` | no |
| Acting administrator | `--actor-email`, or `PROVISION_ACTOR_EMAIL` | no |
| Account address | `--email`, or `PROVISION_EMPLOYEE_EMAIL`, or the employee's `work_email` | no |
| Username | `--username`, or `PROVISION_EMPLOYEE_USERNAME`, or derived from the address | no |
| Initial password | `PROVISION_EMPLOYEE_PASSWORD` (automation only) or a hidden prompt asked twice | **yes** |

The password is never a command-line argument, because arguments are visible to every process on
the host and are kept in shell history. When it comes from the environment it is read once and
deleted from `process.env` so a child process cannot inherit it. The command prints the employee
number, the address, the user id and a reminder that the password must change; it never prints the
password or its hash.

Exit codes: `0` provisioned, `1` invalid input, no database, or no such administrator, `2` refused
(ineligible employee, already linked, address taken), `3` unexpected failure.

## 2. Authority

The acting administrator is resolved to a user id by the command and then authorised by the
service, which requires:

1. a live, active `auth_user` (`deleted_at IS NULL`, `is_active = true`);
2. `employee.create` held at a scope that contains the target employee (`canAccessEmployee`, A5).

No new permission code is introduced: the catalogue stays at 44 codes and five system roles, and
`SYSTEM_ADMIN` and `HR_ADMIN` are the roles that hold `employee.create`. This follows the
precedent set when the holiday routes reused `shift.read` / `shift.create` rather than widening the
approved catalogue; a dedicated `employee_account.provision` code would be a catalogue decision,
not an ESS-00 one.

The authority check runs before the employee is loaded when the actor holds no grant at all, so a
caller with no permission learns nothing about the identifier — not even whether it exists. When
the actor does hold the grant, the row is loaded to resolve its branch and department, and a grant
that does not reach the record is refused before any state of that record is reported.

The actor id is never read from a payload. `validateProvisioningInput` rejects unknown fields, so
an `actorUserId`, an `accountType` or a role cannot be smuggled into the write.

## 3. Eligibility

The employee must be live and in a state where an account still makes sense. The facts and the
rules are the attendance ones (`loadEmploymentState`, `assertEligible` in A7), with one addition:
the employment status row must resolve, because provisioning creates an identity and an
unprovable status is refused rather than assumed eligible.

The status codes below are the ones the error classes carry; there is no HTTP surface to answer
them.

| Condition | Error |
| --- | --- |
| No such employee, or `deleted_at` is set | `404` |
| `hr_employee.is_active = false` | `409` |
| Employment status is terminal (`is_terminal`) | `409` |
| `termination_date` is today or earlier (business timezone) | `409` |
| Employment status row cannot be resolved | `409` |
| `hr_employee.user_id` is already set | `409` |
| No `work_email` and no `--email` | `400` |

A terminated employee keeps `deleted_at = NULL` (D-18), so the termination date and the terminal
status are what refuse them; deleting the record is not a precondition.

## 4. The account

| Column | Value | Why |
| --- | --- | --- |
| `email` | the employee's `work_email`, or the supplied address, lowercased | the address the organisation already uses |
| `username` | supplied, or derived from the address by the same rule as the first-administrator bootstrap | one derivation rule, two commands |
| `password_hash` | Argon2id (A2, D-19) | the approved helper, before the first write |
| `account_type` | `EMPLOYEE` | it is an employee's account |
| `is_active` | `true` | the employee is eligible (§3) |
| `must_change_password` | `true` | the administrator knows the initial password |
| `password_changed_at` | `NULL` | the employee has not chosen a password yet |
| role assignment | **none** | see below |

**No role is granted.** There is no `EMPLOYEE` role and this service does not create one: the five
system roles are unchanged and self-service authority is ownership of the employee record
(`requireSelf`, `req.selfEmployee`), not a grant. A provisioned account therefore holds no
permission at all until an administrator assigns a role deliberately — which is a separate,
audited action (`rbacService`, no HTTP surface yet).

`must_change_password = true` means the A2 guard answers `403 PASSWORD_CHANGE_REQUIRED` on every
route except the password change until the employee has replaced the initial password.

## 5. Credentials

The initial password is chosen by the administrator and follows the A2 policy (15–128 characters,
no composition rules). This is deliberately the same contract as
`resetPasswordByAdministrator`:

- it is hashed before the first write, and only the hash is stored;
- it is never returned by the service, never audited, never logged and never printed;
- the plaintext exists only in the caller's memory for the duration of the call.

A generated password that the command printed would be a credential in a terminal scrollback and
in any log that captures stdout, which is exactly what this design avoids.

## 6. Duplicates and account takeover

An existing account is never reused, relinked or taken over. Three checks, in this order:

1. **The employee already has an account** — `hr_employee.user_id` is set → `409`, audited.
2. **The address or the username belongs to an account linked to another employee** → `409`
   ("already linked to another employee"), audited.
3. **The address or the username belongs to an unlinked account** → `409` ("already exists"),
   audited. Reusing it would hand one person's account to another.

A soft-deleted account still blocks its address, because the partial index
`uq_auth_user_email_live` would allow the reuse and that is an identity decision, not a
provisioning detail. This is the same choice the bootstrap makes.

One employee can only ever hold one account: `hr_employee` has a single `user_id` column and the
partial unique index `uq_hr_employee_user_id_live` allows one live employee per user. Neither
constraint is a substitute for the checks above — they fail with a database error instead of a
readable refusal — but they are the backstop.

## 7. Transactions, concurrency and audit

The write is one transaction:

1. `SELECT … FROM hr_employee WHERE id = $1::uuid FOR UPDATE` (`lockEmployee`, the same lock the
   attendance path takes);
2. re-read the employment state and re-check eligibility and the link;
3. re-check the address and the username;
4. insert `auth_user`;
5. `UPDATE hr_employee SET user_id = … WHERE id = … AND user_id IS NULL AND deleted_at IS NULL`
   and require exactly one row — a compare-and-set, so a second run that raced past the preflight
   matches nothing and throws;
6. confirm the link points at the account just created;
7. write the two audit events.

A failed audit write aborts the transaction, so an account cannot exist without its audit trail.
A loser in the race rolls back its own newly created account; it is the only case where a refusal
is not audited, because there is no surviving state to attach it to.

Two events, filed under the module that owns each row:

| Event | Actor | Action | Module | Entity |
| --- | --- | --- | --- | --- |
| Account created | `USER`, the administrator | `CREATE` | `AUTH` | `auth_user` (the new account) |
| Employee linked | `USER`, the administrator | `UPDATE` | `HR` | `hr_employee` (the employee) |
| Refusal | `USER`, the administrator | `ESCALATE` | `AUTH` or `HR` | the account or the employee that caused it |

`changedFields` for the link is `['userId']`, with `beforeData: { userId: null }` and
`afterData: { userId }`. Neither payload carries the password, the hash or the address value; a
test scans every audit row for the password and for the `$argon2id$` prefix.

A refusal is committed in its own transaction before the error is thrown, because the caller's
transaction has written nothing to roll back. A refusal by an actor who holds no permission at all
is not audited: the request never got past authority, and writing rows on behalf of a principal
that may not act is not an audit trail worth having.

## 8. What this does not do

- No HTTP route, no self-registration, no invitation email, no password-reset link.
- No role assignment, no employee-scoped grant, no default permissions.
- No account for a person who is not an employee: there is no path that creates an account and an
  employee record together.
- No email delivery: the administrator hands the initial password to the employee out of band.
- No bulk import. One employee per run, so every account has its own audit entry.
- No deletion or disabling: those are `rbacService` / account administration concerns and do not
  exist yet.

## 9. Verification owed on PostgreSQL

The fake database simulates uniqueness, CHECK-style constraints and `$transaction` rollback, but it
does not model row locks, partial indexes or concurrency. Still unverified:

1. that `lockEmployee` serialises two concurrent runs for the same employee;
2. that the conditional `UPDATE … WHERE user_id IS NULL` matches zero rows for the loser;
3. that `uq_hr_employee_user_id_live` and `uq_auth_user_email_live` behave as the comments claim
   under concurrent inserts;
4. that inserting the account before the link satisfies `hr_employee.user_id → auth_user.id`
   inside one transaction;
5. the Argon2 cost on the deployment host.

## 10. Tests

`test/employeeAccountProvisioning.test.js` (27 cases):

- input rules: minimal payload, email normalisation, the password policy, unknown fields rejected;
- success: Argon2id hash, `must_change_password`, `password_changed_at` stays null, the employee
  link, the returned DTO holding no secret;
- no role granted and no system role created;
- the account authenticates through `authService.login`, carries `mustChangePassword`, resolves a
  session, and a wrong password is refused;
- audit: two events with the right actor, module and entity, and no password or hash anywhere;
- duplicates: second run, employee already linked, address linked to another employee, unlinked
  address, taken username — each refused and audited;
- eligibility: missing, soft-deleted, inactive, terminal status, termination date reached, no work
  email;
- authority: no `employee.create`, a grant that does not reach the employee, an inactive
  administrator, a missing actor;
- atomicity: a failed link rolls the account back, a failed audit write rolls the account back;
- boundaries: no HTTP route answers, the employee create and update payloads reject a `userId`
  field (so no client can link an account), and the command holds no credentials.
