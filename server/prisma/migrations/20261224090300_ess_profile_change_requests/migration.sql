-- Employee profile change requests (ESS-06)
--
-- The employee proposes a new value for one allowlisted field; Human Resources decides. The row is
-- the request, not the change: `hr_employee`, `hr_employee_address` and
-- `hr_employee_emergency_contact` keep their own columns and their own constraints, and an approval
-- writes through them. Nothing here duplicates a value those tables own.
--
-- `field_key` is a closed vocabulary enforced in `src/validation/profileChange.validation.js`, not
-- by a database enum: the list is a product decision that changes with a release, and a migration
-- per added field would make the cheap change the expensive one. The CHECK below only proves the
-- column is not blank, which no release can make false.

CREATE TYPE "ProfileChangeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "ess_profile_change_request" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "field_key" VARCHAR(64) NOT NULL,
    "current_value" VARCHAR(300),
    "proposed_value" VARCHAR(300) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "ProfileChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_user_id" UUID,
    "decision_comment" VARCHAR(500),
    "applied_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ess_profile_change_request_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ess_profile_change_request_employee_id_submitted_at_idx"
  ON "ess_profile_change_request" ("employee_id", "submitted_at" DESC);

CREATE INDEX "ess_profile_change_request_employee_id_status_submitted_at_idx"
  ON "ess_profile_change_request" ("employee_id", "status", "submitted_at" DESC);

CREATE INDEX "ess_profile_change_request_status_submitted_at_idx"
  ON "ess_profile_change_request" ("status", "submitted_at" DESC);

CREATE INDEX "ess_profile_change_request_decided_by_user_id_idx"
  ON "ess_profile_change_request" ("decided_by_user_id");

ALTER TABLE "ess_profile_change_request"
  ADD CONSTRAINT "ess_profile_change_request_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- SetNull, not Cascade: a deleted account must not delete the record of what was decided.
ALTER TABLE "ess_profile_change_request"
  ADD CONSTRAINT "ess_profile_change_request_decided_by_user_id_fkey"
  FOREIGN KEY ("decided_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The same invariants the service holds, restated where a bug cannot get past them: a pending
-- request has no decision, and a decided one names who decided and when. An approval is also applied
-- in the same transaction, so `applied_at` is set exactly when the status is APPROVED.
ALTER TABLE "ess_profile_change_request"
  ADD CONSTRAINT "ess_profile_change_request_decision_complete" CHECK (
    ("status" = 'PENDING' AND "decided_at" IS NULL AND "decided_by_user_id" IS NULL AND "applied_at" IS NULL)
    OR ("status" = 'APPROVED' AND "decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL AND "applied_at" IS NOT NULL)
    OR ("status" = 'REJECTED' AND "decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL AND "applied_at" IS NULL)
  );

ALTER TABLE "ess_profile_change_request"
  ADD CONSTRAINT "ess_profile_change_request_field_key_not_blank" CHECK (btrim("field_key") <> '');

-- One outstanding request per field per employee. Partial, so history is unlimited: the employee may
-- ask again after a rejection or an approval, and never twice at once.
CREATE UNIQUE INDEX "ess_profile_change_request_one_pending_per_field_idx"
  ON "ess_profile_change_request" ("employee_id", "field_key")
  WHERE "status" = 'PENDING';
