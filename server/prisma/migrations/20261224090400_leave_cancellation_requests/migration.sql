-- Approved-leave cancellation requests (ESS-09)
--
-- The employee asks; Human Resources decides. The leave application is not touched by this table:
-- `leave_application` keeps its own status and its own ledger-derived balances, and an approval
-- runs the existing cancellation path (`leave.service.cancel`) inside the same transaction that
-- records the decision here. Nothing in this table restates a balance, a day allocation or a
-- status that another module owns.
--
-- `reason` is NOT NULL because the reviewer decides on the employee's stated grounds; the length
-- matches the service's validation, which is the authority on what a reason may contain.

CREATE TYPE "LeaveCancellationRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

CREATE TABLE "ess_leave_cancellation_request" (
    "id" UUID NOT NULL,
    "leave_application_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "LeaveCancellationRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_user_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_user_id" UUID,
    "decision_comment" VARCHAR(500),
    "withdrawn_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ess_leave_cancellation_request_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ess_leave_cancellation_request_employee_id_submitted_at_idx"
  ON "ess_leave_cancellation_request" ("employee_id", "submitted_at" DESC);

CREATE INDEX "ess_leave_cancellation_request_leave_application_id_idx"
  ON "ess_leave_cancellation_request" ("leave_application_id");

CREATE INDEX "ess_leave_cancellation_request_status_submitted_at_idx"
  ON "ess_leave_cancellation_request" ("status", "submitted_at" DESC);

CREATE INDEX "ess_leave_cancellation_request_decided_by_user_id_idx"
  ON "ess_leave_cancellation_request" ("decided_by_user_id");

ALTER TABLE "ess_leave_cancellation_request"
  ADD CONSTRAINT "ess_leave_cancellation_request_leave_application_id_fkey"
  FOREIGN KEY ("leave_application_id") REFERENCES "leave_application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ess_leave_cancellation_request"
  ADD CONSTRAINT "ess_leave_cancellation_request_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RESTRICT, not SetNull: the requester is part of the record. A request whose author could be
-- deleted silently would be a request nobody can be held to.
ALTER TABLE "ess_leave_cancellation_request"
  ADD CONSTRAINT "ess_leave_cancellation_request_requested_by_user_id_fkey"
  FOREIGN KEY ("requested_by_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- SetNull, matching every other decision column: deleting a reviewer's account must not delete the
-- record of what was decided, and the decision is proved complete by the CHECK below.
ALTER TABLE "ess_leave_cancellation_request"
  ADD CONSTRAINT "ess_leave_cancellation_request_decided_by_user_id_fkey"
  FOREIGN KEY ("decided_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The same invariants the service holds: a pending request has no decision, a decided one names who
-- decided and when, and only a withdrawn row carries `withdrawn_at`.
ALTER TABLE "ess_leave_cancellation_request"
  ADD CONSTRAINT "ess_leave_cancellation_request_decision_complete" CHECK (
    ("status" = 'PENDING' AND "decided_at" IS NULL AND "decided_by_user_id" IS NULL AND "withdrawn_at" IS NULL)
    OR ("status" IN ('APPROVED', 'REJECTED') AND "decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL AND "withdrawn_at" IS NULL)
    OR ("status" = 'WITHDRAWN' AND "decided_at" IS NULL AND "decided_by_user_id" IS NULL AND "withdrawn_at" IS NOT NULL)
  );

ALTER TABLE "ess_leave_cancellation_request"
  ADD CONSTRAINT "ess_leave_cancellation_request_reason_not_blank" CHECK (btrim("reason") <> '');

-- One live request per leave application. Partial, so the history is unlimited: an employee may ask
-- again after a rejection or a withdrawal, and never twice at once. This is also what lets an
-- approval treat "the pending request for this application" as a single row.
CREATE UNIQUE INDEX "ess_leave_cancellation_request_one_pending_per_application_idx"
  ON "ess_leave_cancellation_request" ("leave_application_id")
  WHERE "status" = 'PENDING';
