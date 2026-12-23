# Reference data API

Status: Milestone 2 (core reference data services). Organisation, branches, locations,
departments, designations and positions are implemented. Authentication, RBAC, employee
management, payroll and reference-data seeding are **not** implemented.

Source of truth for every field, limit and relationship is `server/prisma/schema.prisma`
and the approved decisions in `docs/database/`.

## Service responsibilities

| Service | File | Responsibility |
| --- | --- | --- |
| Organisation | `src/services/organisation.service.js` | The single organisation record; enforces the one-active rule; never returns `tax_identifier` |
| Branch | `src/services/branch.service.js` | Branches inside the organisation; validates organisation and address location |
| Location | `src/services/location.service.js` | Location tree; parent/child reads; cycle prevention; soft delete |
| Department | `src/services/department.service.js` | Department tree inside a branch; cycle prevention; depth limit 6; soft delete |
| Designation | `src/services/designation.service.js` | Job-title catalogue; no headcount |
| Position | `src/services/position.service.js` | Headcount slots; reporting lines; approval flag read-only |
| Hierarchy | `src/services/hierarchy.js` | Shared ancestor/descendant traversal and cycle checks |
| Query helpers | `src/services/query.js` | Pagination metadata, search filter, numeric conversion |

Every service is created by a factory that accepts `{ getDb }`. The default is
`getPrismaClient()`, resolved on first use, so importing a service never opens a
connection. Tests pass an in-memory fake.

## Layering

```text
routes/          path and method definitions only
  → controllers/ parse req.params/req.query/req.body, set status, shape JSON
  → services/    validation call, business rules, transactions, DTO mapping
  → validation/  field-shape rules derived from column definitions
  → utils/prisma.js  the single Prisma client
```

- Controllers contain no business rules and no Prisma import.
- Services own referential checks, hierarchy rules and transactions.
- Validation runs **before** the database client is acquired, so a malformed body returns
  `400` even when PostgreSQL is unavailable.
- Every service method returns a DTO. Raw Prisma rows never reach a controller.

## API endpoint inventory

Base path: `/api/v1`. No authentication middleware is mounted (see
[Authorization limitations](#authorization-limitations)).

### Organisation

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| GET | `/organisation` | The active organisation | 200 |
| POST | `/organisation` | Create the organisation record | 201 |
| GET | `/organisation/:id` | One organisation by id | 200 |
| PATCH | `/organisation/:id` | Update permitted fields | 200 |

No list and no delete: the design allows exactly one active organisation.

### Branches

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| GET | `/branches` | Paginated list | 200 |
| POST | `/branches` | Create | 201 |
| GET | `/branches/:id` | One branch | 200 |
| PATCH | `/branches/:id` | Update, including `isActive` | 200 |

Activation and deactivation use `PATCH { "isActive": false }`. There is no delete endpoint.

### Locations

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| GET | `/locations` | Paginated list | 200 |
| POST | `/locations` | Create | 201 |
| GET | `/locations/:id` | One location | 200 |
| GET | `/locations/:id/children` | Paginated direct children | 200 |
| GET | `/locations/:id/parent` | Parent record, or `null` for a root | 200 |
| PATCH | `/locations/:id` | Update, including reparenting | 200 |
| DELETE | `/locations/:id` | Soft delete | 200 |

### Departments

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| GET | `/departments` | Paginated list | 200 |
| POST | `/departments` | Create | 201 |
| GET | `/departments/:id` | One department | 200 |
| GET | `/departments/:id/children` | Paginated direct children | 200 |
| GET | `/departments/:id/parent` | Parent record, or `null` for a root | 200 |
| PATCH | `/departments/:id` | Update, including reparenting | 200 |
| DELETE | `/departments/:id` | Soft delete | 200 |

### Designations

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| GET | `/designations` | Paginated list | 200 |
| POST | `/designations` | Create | 201 |
| GET | `/designations/:id` | One designation | 200 |
| PATCH | `/designations/:id` | Update, including `isActive` | 200 |

No delete endpoint: positions reference a designation with `RESTRICT`.

### Positions

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| GET | `/positions` | Paginated list | 200 |
| POST | `/positions` | Create, always unapproved | 201 |
| GET | `/positions/:id` | One position | 200 |
| GET | `/positions/:id/reports-to` | Manager position, or `null` | 200 |
| GET | `/positions/:id/reports` | Paginated direct subordinates | 200 |
| PATCH | `/positions/:id` | Update, including `isActive` | 200 |

No delete endpoint: employees and employment history reference a position with `RESTRICT`.

## Response conventions

List:

```json
{
  "success": true,
  "data": [{ "id": "…", "code": "HQ", "name": "Head Office" }],
  "pagination": { "page": 1, "pageSize": 20, "total": 42, "totalPages": 3 }
}
```

Single record: `{ "success": true, "data": { … } }`.

Error:

```json
{ "success": false, "message": "Validation failed",
  "details": [{ "field": "branchType", "message": "must be one of: HEAD_OFFICE, …" }] }
```

| Status | Meaning |
| --- | --- |
| 200 | Read or update succeeded |
| 201 | Created |
| 400 | Body or query failed validation; `details` lists every problem |
| 404 | Record, or parent record, does not exist |
| 409 | Unique constraint, duplicate code, hierarchy cycle, depth limit, unsafe delete |
| 503 | Database not configured or unreachable |
| 500 | Unexpected failure; the body is a fixed message with no stack, SQL or credentials |

Prisma error codes are mapped in `src/middleware/errorHandler.js` (`P2002` → 409,
`P2003`/`P2014` → 409, `P2025` → 404). A raw driver message never reaches a client.

## Pagination and filters

`page` defaults to 1, `pageSize` to 20 and is capped at 100. Unknown query parameters are
ignored; malformed values for declared filters return 400.

| Resource | Filters |
| --- | --- |
| Branches | `organizationId`, `branchType`, `isActive`, `q` (code, name) |
| Locations | `locationType`, `branchId`, `parentLocationId`, `isActive`, `q` (code, name) |
| Departments | `branchId`, `parentDepartmentId`, `departmentType`, `isActive`, `q` (code, name) |
| Designations | `jobFamily`, `gradeLevel`, `isManagerial`, `isActive`, `q` (code, title) |
| Positions | `departmentId`, `designationId`, `reportsToPositionId`, `isApproved`, `isActive`, `q` (code, titleOverride) |

## Validation rules

Field rules live in `src/validation/` and mirror column definitions. Enum values are read
from the generated Prisma client (`Object.values(BranchType)`), so the API cannot drift
from the schema.

| Field | Rule |
| --- | --- |
| `legalName` | required, ≤ 200 |
| `displayName` | required, ≤ 120 |
| `registrationNumber` | optional, ≤ 64, unique |
| `defaultCurrency` | required, three upper-case letters |
| `timezone` | required, ≤ 64 |
| `fiscalYearStartMonth` | required, integer 1–12 |
| `taxIdentifier` | **not writable** through this API |
| `code` (branch) | required, ≤ 24, unique |
| `code` (location, department, designation, position) | required, ≤ 32, unique |
| `name` / `title` | required, ≤ 120 |
| `branchType`, `locationType`, `departmentType`, `jobFamily` | required, schema enum |
| `gradeLevel` | required, integer in the `smallint` range |
| `headcount` | integer 0–32767; no upper business limit is imposed |
| `floorNumber` | optional, integer in the `smallint` range |
| `capacity` | optional, integer ≥ 0 |
| `latitude` / `longitude` | optional, −90…90 / −180…180 |
| `isApproved` | **not writable** through this API |
| `*Id` references | UUID; existence checked by the service |

Unknown body fields are rejected, so a client cannot believe it wrote a column that the
API does not support.

## Business rules

### Organisation

- Exactly one active organisation. The database enforces it with the partial unique index
  `uq_core_organization_single_active`; the service checks first so the caller gets a 409
  instead of a constraint error.
- Creating a second **active** organisation is refused. An inactive row is allowed.
- Activating a second organisation through `PATCH` is refused.
- Deactivating the current organisation is allowed.
- `tax_identifier` is ciphertext (architecture §19.1). Responses expose only
  `hasTaxIdentifier: true|false`. Writes are refused until the application-layer
  encryption service exists, because the only alternative would be storing plaintext.

### Hierarchy

| Tree | Parent column | Depth rule | Cycle rule |
| --- | --- | --- | --- |
| Locations | `parent_location_id` | none defined by the approved design | self-parent and cycles refused |
| Departments | `parent_department_id` | **maximum 6**, root = 1 | self-parent and cycles refused |
| Positions | `reports_to_position_id` | none defined | self-reporting and cycles refused |

The department depth limit comes from `docs/database/DATABASE_SCHEMA_DESIGN.md`
("max depth 6 enforced in service"). No depth limit is invented for locations or
positions.

Traversal is an iterative breadth-first walk over the indexed parent column with a visited
set, so a corrupted tree cannot loop forever. The walk also carries a defensive node
bound; that bound is a safety guard, not a business rule. The approved design anticipates
recursive CTEs for hierarchy reads; a CTE can replace the walk later without changing the
API, and is not required for correctness at current data volumes.

Moving a department checks the whole subtree, not just the moved node: the new depth of the
node plus the height of its subtree must stay within 6.

### Deletion

| Resource | Mechanism | Refused while |
| --- | --- | --- |
| Location | soft delete (`deleted_at`, `is_active = false`) | live child locations exist, or a branch uses it as `address_location_id` |
| Department | soft delete (`deleted_at`, `is_active = false`) | live child departments, positions or employees reference it |
| Branch, designation, position | none exposed | permanent identifier, `RESTRICT` dependants |

Soft-deleted rows are excluded from reads and lists. `code` uniqueness is global, including
soft-deleted rows, matching the full unique indexes in the schema.

### Position versus designation

- A **designation** is a job title: `org_designation` holds `code`, `title`, `grade_level`,
  `job_family`, `is_managerial`. It has no headcount and no department.
- A **position** is an approved headcount slot: `org_position` links one designation to one
  department, adds `headcount`, `title_override`, a reporting line and `is_approved`.
- `headcount` exists only on positions. A designation never carries a seat count.
- No salary range, grade-to-salary mapping or approval workflow is assumed.

### Position approval

`is_approved` defaults to `false` and is **not writable** through this API. The schema
states that approval is set by an approval workflow (P8-B); that workflow does not exist,
so the API exposes the flag read-only rather than offering a bypass. A request that sends
`isApproved` receives 400 with an explanation.

## Authorization limitations

**These endpoints are not production-secured.** No authentication middleware, session
handling, API key or authorization check is mounted. Every endpoint above is reachable by
any client that can reach the server, including writes to organisation, branch, location,
department, designation and position data.

Until the authentication and RBAC milestones land, the API must run only in a trusted
environment. The absence of protection is deliberate and recorded here so it is not
mistaken for an oversight.

## Testing strategy

`npm test` uses the Node.js built-in runner. No test dependency is installed and no
PostgreSQL connection is opened.

| Area | File |
| --- | --- |
| Field validation, pagination, filter parsing, encrypted/approval field rejection | `test/validation.test.js` |
| Ancestor walk, subtree height, cycle detection, traversal bounds | `test/hierarchy.test.js` |
| Organisation: single-active rule, tax identifier never returned | `test/organisationService.test.js` |
| Branches: pagination, filters, reference checks, duplicate codes | `test/branchService.test.js` |
| Locations: parent/child reads, self-parent, cycles, soft delete | `test/locationService.test.js` |
| Departments: depth limit on create and on move, cycles, delete guards | `test/departmentService.test.js` |
| Designations: catalogue rules, duplicate codes, no delete | `test/designationService.test.js` |
| Positions: approval default, read-only approval, reporting cycles | `test/positionService.test.js` |
| HTTP status codes, response shapes, 404/400/409/503/500 handling | `test/referenceDataRoutes.test.js` |

Services run unmodified against `test/support/fakeDb.js`, an in-memory implementation of
the Prisma query surface they use. This exercises the real service code, not a mock of the
service, but it is **not** a database integration test.

### Not covered by these tests

- PostgreSQL constraints, indexes, foreign keys, `RESTRICT`/`SET NULL` behaviour.
- Transaction isolation, rollback and concurrency (the fake `$transaction` runs the
  callback inline and records the call).
- `mode: 'insensitive'` search semantics, `Decimal` handling and `uuid(7)` generation.
- Recursive CTE performance and behaviour on large trees.

## What still requires PostgreSQL

None of the following has been executed, and none of it is claimed as verified:

1. Applying the migration and confirming `prisma migrate status`.
2. Any query reaching a real database: every service path is exercised only against the
   fake.
3. Unique indexes (`code`, `registration_number`), the partial unique index on
   `is_active`, and the self-reference `CHECK` constraints.
4. Foreign-key actions: `RESTRICT` on branch/department/designation/position dependants,
   `SET NULL` on `core_location.branch_id`, `NO ACTION` on the branch address pair.
5. Transaction rollback when a check fails mid-transaction, and isolation between
   concurrent single-active organisation writes.
6. Soft-delete interaction with partial indexes and with `RESTRICT` foreign keys.
7. Performance of list queries, search filters and hierarchy traversal at realistic volume.
8. A genuine `200` readiness response.

## Decisions taken in this milestone

| Decision | Reason |
| --- | --- |
| Validation runs before the client is acquired | A malformed body gets `400` even with no database |
| `taxIdentifier` not writable | No encryption service exists; plaintext storage would violate architecture §19.1 |
| `isApproved` read-only | Approval belongs to the workflow defined in P8-B, not to CRUD |
| No delete for branch, designation, position | Permanent identifiers and `RESTRICT` dependants; deactivate instead |
| Soft delete for location and department | The schema provides `deleted_at` only on those tables |
| Department depth 6 enforced in the service | Stated in the approved schema design; not expressible in the schema |
| No depth limit for locations or positions | The approved design defines one for departments only |
| Iterative traversal instead of a recursive CTE | Cycle-safe and testable without a database; a CTE can replace it later |
| `code` uniqueness includes soft-deleted rows | The unique indexes are full, not partial |
