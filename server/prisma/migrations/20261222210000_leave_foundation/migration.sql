-- Leave management foundation (LM-2).
--
-- Eight tables from the approved schema design (Part 6) plus the approved amendments:
--   * LD-05  ledger gains `entry_type` and a mandatory `source_key`; `period_month` is 0 for
--            year-level entries so the six-column unique key deduplicates (PostgreSQL treats
--            NULLs as distinct in a unique index).
--   * LD-09  no negative balances: the cache refuses a negative counter.
--   * LD-12  overlap is refused by a partial exclusion constraint over the active statuses.
--   * LD-25  ledger and status history are append-only triggers, like `att_clock_event`.
--   * LD-30  `is_working_day` is kept on the day row as a snapshot.
--
-- CHECK constraints, the exclusion constraint, the triggers and the view are raw SQL because
-- Prisma has no syntax for them. Prepared only: no database has been contacted.

-- CreateEnum
CREATE TYPE "LeaveApplicationStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "AccrualFrequency" AS ENUM ('NONE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "DayPortion" AS ENUM ('FULL', 'HALF_AM', 'HALF_PM');

-- CreateEnum
CREATE TYPE "LeaveEntitlementUnit" AS ENUM ('WORKING_DAY', 'CALENDAR_DAY');

-- CreateEnum
CREATE TYPE "LeaveLedgerEntryType" AS ENUM ('ACCRUAL', 'OPENING', 'CARRY_FORWARD', 'EXPIRY', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "EstablishmentType" AS ENUM ('OFFICE', 'FACTORY');

-- CreateEnum
CREATE TYPE "LegalVerificationStatus" AS ENUM ('PENDING_VERIFICATION', 'VERIFIED', 'NOT_APPLICABLE');

-- CreateTable
CREATE TABLE "leave_type" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "is_paid" BOOLEAN NOT NULL,
    "requires_document" BOOLEAN NOT NULL DEFAULT false,
    "requires_approval" BOOLEAN NOT NULL DEFAULT true,
    "allow_half_day" BOOLEAN NOT NULL DEFAULT false,
    "gender_restriction" "Gender",
    "max_consecutive_days" SMALLINT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policy" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "version" SMALLINT NOT NULL DEFAULT 1,
    "leave_type_id" UUID NOT NULL,
    "establishment_type" "EstablishmentType",
    "branch_id" UUID,
    "department_id" UUID,
    "employment_type_id" UUID,
    "entitlement_unit" "LeaveEntitlementUnit" NOT NULL,
    "annual_entitlement_days" DECIMAL(6,2) NOT NULL,
    "statutory_minimum_days" DECIMAL(6,2),
    "legal_verification_status" "LegalVerificationStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "statutory_note" VARCHAR(300),
    "accrual_frequency" "AccrualFrequency" NOT NULL,
    "accrual_amount" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "max_balance_days" DECIMAL(6,2),
    "carry_forward_limit_days" DECIMAL(6,2),
    "carry_forward_expiry_months" SMALLINT,
    "min_service_days" INTEGER NOT NULL DEFAULT 0,
    "notice_days" SMALLINT NOT NULL DEFAULT 0,
    "max_days_per_request" DECIMAL(5,2),
    "allow_half_day" BOOLEAN NOT NULL DEFAULT false,
    "requires_document" BOOLEAN NOT NULL DEFAULT false,
    "document_required_after_days" SMALLINT,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_employee_policy" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_policy_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "override_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_employee_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balance" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "period_year" SMALLINT NOT NULL,
    "entitled_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "accrued_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "carried_forward_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "used_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "pending_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "adjusted_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "last_recalculated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_balance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_accrual" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "period_year" SMALLINT NOT NULL,
    "period_month" SMALLINT NOT NULL DEFAULT 0,
    "entry_type" "LeaveLedgerEntryType" NOT NULL,
    "source_key" VARCHAR(64) NOT NULL,
    "days" DECIMAL(6,2) NOT NULL,
    "balance_id" UUID,
    "note" VARCHAR(300),
    "actor_user_id" UUID,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_accrual_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_application" (
    "id" UUID NOT NULL,
    "application_number" VARCHAR(24) NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "leave_policy_id" UUID,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "total_days" DECIMAL(5,2) NOT NULL,
    "entitlement_unit" "LeaveEntitlementUnit" NOT NULL,
    "is_retrospective" BOOLEAN NOT NULL DEFAULT false,
    "reason" VARCHAR(500) NOT NULL,
    "contact_during_leave" VARCHAR(120),
    "handover_to_employee_id" UUID,
    "status" "LeaveApplicationStatus" NOT NULL DEFAULT 'DRAFT',
    "approval_request_id" UUID,
    "document_attachment_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "decided_by_user_id" UUID,
    "decision_comment" VARCHAR(500),
    "withdrawn_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancellation_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_application_day" (
    "id" UUID NOT NULL,
    "leave_application_id" UUID NOT NULL,
    "leave_date" DATE NOT NULL,
    "day_portion" "DayPortion" NOT NULL,
    "days" DECIMAL(3,2) NOT NULL,
    "is_working_day" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_application_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_application_status_history" (
    "id" UUID NOT NULL,
    "leave_application_id" UUID NOT NULL,
    "from_status" "LeaveApplicationStatus",
    "to_status" "LeaveApplicationStatus" NOT NULL,
    "actor_user_id" UUID,
    "note" VARCHAR(300),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_application_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_code_key" ON "leave_type"("code");

-- CreateIndex
CREATE INDEX "leave_type_is_active_idx" ON "leave_type"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_code_version_key" ON "leave_policy"("code", "version");

-- CreateIndex
CREATE INDEX "leave_policy_leave_type_id_idx" ON "leave_policy"("leave_type_id");

-- CreateIndex
CREATE INDEX "leave_policy_branch_id_department_id_effective_from_idx" ON "leave_policy"("branch_id", "department_id", "effective_from" DESC);

-- CreateIndex
CREATE INDEX "leave_policy_establishment_type_effective_from_idx" ON "leave_policy"("establishment_type", "effective_from" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "leave_employee_policy_employee_id_leave_policy_id_effective_f_key" ON "leave_employee_policy"("employee_id", "leave_policy_id", "effective_from");

-- CreateIndex
CREATE INDEX "leave_employee_policy_employee_id_effective_from_idx" ON "leave_employee_policy"("employee_id", "effective_from" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "leave_balance_employee_id_leave_type_id_period_year_key" ON "leave_balance"("employee_id", "leave_type_id", "period_year");

-- CreateIndex
CREATE INDEX "leave_balance_leave_type_id_period_year_idx" ON "leave_balance"("leave_type_id", "period_year");

-- CreateIndex
CREATE UNIQUE INDEX "leave_accrual_employee_id_leave_type_id_period_year_period_mo_key" ON "leave_accrual"("employee_id", "leave_type_id", "period_year", "period_month", "entry_type", "source_key");

-- CreateIndex
CREATE INDEX "leave_accrual_employee_id_period_year_idx" ON "leave_accrual"("employee_id", "period_year" DESC);

-- CreateIndex
CREATE INDEX "leave_accrual_leave_type_id_period_year_period_month_idx" ON "leave_accrual"("leave_type_id", "period_year", "period_month");

-- CreateIndex
CREATE UNIQUE INDEX "leave_application_application_number_key" ON "leave_application"("application_number");

-- CreateIndex
CREATE INDEX "leave_application_employee_id_start_date_idx" ON "leave_application"("employee_id", "start_date" DESC);

-- CreateIndex
CREATE INDEX "leave_application_status_start_date_idx" ON "leave_application"("status", "start_date");

-- CreateIndex
CREATE INDEX "leave_application_leave_type_id_start_date_idx" ON "leave_application"("leave_type_id", "start_date");

-- CreateIndex
CREATE INDEX "leave_application_approval_request_id_idx" ON "leave_application"("approval_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_application_day_leave_application_id_leave_date_key" ON "leave_application_day"("leave_application_id", "leave_date");

-- CreateIndex
CREATE INDEX "leave_application_day_leave_date_idx" ON "leave_application_day"("leave_date");

-- CreateIndex
CREATE INDEX "leave_application_status_history_leave_application_id_occurre_idx" ON "leave_application_status_history"("leave_application_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "org_department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_employment_type_id_fkey" FOREIGN KEY ("employment_type_id") REFERENCES "org_employment_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_employee_policy" ADD CONSTRAINT "leave_employee_policy_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_employee_policy" ADD CONSTRAINT "leave_employee_policy_leave_policy_id_fkey" FOREIGN KEY ("leave_policy_id") REFERENCES "leave_policy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance" ADD CONSTRAINT "leave_balance_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balance" ADD CONSTRAINT "leave_balance_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_accrual" ADD CONSTRAINT "leave_accrual_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_accrual" ADD CONSTRAINT "leave_accrual_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_accrual" ADD CONSTRAINT "leave_accrual_balance_id_fkey" FOREIGN KEY ("balance_id") REFERENCES "leave_balance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_accrual" ADD CONSTRAINT "leave_accrual_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_leave_policy_id_fkey" FOREIGN KEY ("leave_policy_id") REFERENCES "leave_policy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_handover_to_employee_id_fkey" FOREIGN KEY ("handover_to_employee_id") REFERENCES "hr_employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_approval_request_id_fkey" FOREIGN KEY ("approval_request_id") REFERENCES "core_approval_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_document_attachment_id_fkey" FOREIGN KEY ("document_attachment_id") REFERENCES "core_attachment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application" ADD CONSTRAINT "leave_application_decided_by_user_id_fkey" FOREIGN KEY ("decided_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application_day" ADD CONSTRAINT "leave_application_day_leave_application_id_fkey" FOREIGN KEY ("leave_application_id") REFERENCES "leave_application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application_status_history" ADD CONSTRAINT "leave_application_status_history_leave_application_id_fkey" FOREIGN KEY ("leave_application_id") REFERENCES "leave_application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_application_status_history" ADD CONSTRAINT "leave_application_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CHECK constraints and column rules Prisma cannot express -------------------

ALTER TABLE "leave_type"
  ADD CONSTRAINT "chk_leave_type_code" CHECK (btrim("code") <> '' AND "code" = upper("code"));

ALTER TABLE "leave_type"
  ADD CONSTRAINT "chk_leave_type_max_days" CHECK (
    "max_consecutive_days" IS NULL OR "max_consecutive_days" BETWEEN 1 AND 365
  );

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_amounts" CHECK (
    "annual_entitlement_days" >= 0
    AND "accrual_amount" >= 0
    AND ("statutory_minimum_days" IS NULL OR "statutory_minimum_days" >= 0)
    AND ("max_balance_days" IS NULL OR "max_balance_days" >= 0)
    AND ("carry_forward_limit_days" IS NULL OR "carry_forward_limit_days" >= 0)
    AND ("max_days_per_request" IS NULL OR "max_days_per_request" > 0)
  );

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_range" CHECK (
    "effective_to" IS NULL OR "effective_to" >= "effective_from"
  );

-- A frequency of NONE carries no accrual; a frequency that accrues must move days.
ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_accrual" CHECK (
    ("accrual_frequency" = 'NONE' AND "accrual_amount" = 0)
    OR ("accrual_frequency" <> 'NONE' AND "accrual_amount" > 0)
  );

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_carry" CHECK (
    ("carry_forward_limit_days" IS NULL OR "carry_forward_limit_days" <= "annual_entitlement_days")
    AND ("carry_forward_expiry_months" IS NULL
      OR ("carry_forward_expiry_months" BETWEEN 1 AND 24 AND "carry_forward_limit_days" > 0))
  );

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_document" CHECK (
    "document_required_after_days" IS NULL
    OR ("requires_document" AND "document_required_after_days" BETWEEN 0 AND 365)
  );

ALTER TABLE "leave_employee_policy"
  ADD CONSTRAINT "chk_leave_employee_policy_range" CHECK (
    "effective_to" IS NULL OR "effective_to" >= "effective_from"
  );

-- LD-09: no negative balances reachable from the cache.
ALTER TABLE "leave_balance"
  ADD CONSTRAINT "chk_leave_balance_counters" CHECK (
    "entitled_days" >= 0 AND "accrued_days" >= 0 AND "carried_forward_days" >= 0
    AND "used_days" >= 0 AND "pending_days" >= 0 AND "adjusted_days" >= 0
  );

ALTER TABLE "leave_balance"
  ADD CONSTRAINT "chk_leave_balance_period" CHECK ("period_year" BETWEEN 2000 AND 2100);

ALTER TABLE "leave_accrual"
  ADD CONSTRAINT "chk_leave_accrual_days" CHECK ("days" <> 0);

ALTER TABLE "leave_accrual"
  ADD CONSTRAINT "chk_leave_accrual_period" CHECK (
    "period_year" BETWEEN 2000 AND 2100 AND "period_month" BETWEEN 0 AND 12
  );

-- The sign of an entry is part of its meaning: expiry removes days, accrual adds them.
ALTER TABLE "leave_accrual"
  ADD CONSTRAINT "chk_leave_accrual_entry_sign" CHECK (
    ("entry_type" IN ('ACCRUAL', 'OPENING', 'CARRY_FORWARD') AND "days" > 0)
    OR ("entry_type" = 'EXPIRY' AND "days" < 0)
    OR "entry_type" = 'ADJUSTMENT'
  );

ALTER TABLE "leave_accrual"
  ADD CONSTRAINT "chk_leave_accrual_source_key" CHECK (btrim("source_key") <> '');

ALTER TABLE "leave_application"
  ADD CONSTRAINT "chk_leave_application_range" CHECK ("end_date" >= "start_date");

ALTER TABLE "leave_application"
  ADD CONSTRAINT "chk_leave_application_days" CHECK ("total_days" > 0);

ALTER TABLE "leave_application"
  ADD CONSTRAINT "chk_leave_application_reason" CHECK (btrim("reason") <> '');

ALTER TABLE "leave_application"
  ADD CONSTRAINT "chk_leave_application_approval" CHECK (
    ("status" <> 'PENDING_APPROVAL' OR "approval_request_id" IS NOT NULL)
    AND ("status" <> 'APPROVED' OR ("decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL))
    AND ("status" <> 'REJECTED' OR ("decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL))
    AND ("status" <> 'WITHDRAWN' OR "withdrawn_at" IS NOT NULL)
    AND ("status" <> 'CANCELLED' OR ("cancelled_at" IS NOT NULL AND btrim(coalesce("cancellation_reason", '')) <> ''))
  );

ALTER TABLE "leave_application_day"
  ADD CONSTRAINT "chk_leave_application_day_portion" CHECK (
    ("day_portion" = 'FULL' AND "days" = 1)
    OR ("day_portion" IN ('HALF_AM', 'HALF_PM') AND "days" = 0.5)
  );

-- LD-12: no overlapping active request for one employee. DRAFT is excluded by the predicate, so
-- an application being prepared blocks nothing and withdrawal/cancellation releases the range.
ALTER TABLE "leave_application"
  ADD CONSTRAINT "ex_leave_application_no_overlap"
  EXCLUDE USING gist (
    "employee_id" WITH =,
    daterange("start_date", "end_date", '[]') WITH &&
  )
  WHERE ("status" IN ('SUBMITTED', 'PENDING_APPROVAL', 'APPROVED'));

-- LD-25: the ledger is append-only. A correction is a compensating entry, never an edit.
CREATE OR REPLACE FUNCTION leave_accrual_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'leave_accrual is append-only: % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_leave_accrual_immutable
  BEFORE UPDATE OR DELETE ON leave_accrual
  FOR EACH ROW EXECUTE FUNCTION leave_accrual_immutable();

CREATE TRIGGER trg_leave_accrual_no_truncate
  BEFORE TRUNCATE ON leave_accrual
  FOR EACH STATEMENT EXECUTE FUNCTION leave_accrual_immutable();

CREATE TRIGGER trg_leave_status_history_immutable
  BEFORE UPDATE OR DELETE ON leave_application_status_history
  FOR EACH ROW EXECUTE FUNCTION leave_accrual_immutable();

-- D-12: available days are derived, never stored.
CREATE VIEW "v_leave_balance_available" AS
SELECT
  b."id" AS balance_id,
  b."employee_id",
  b."leave_type_id",
  b."period_year",
  b."entitled_days",
  b."accrued_days",
  b."carried_forward_days",
  b."adjusted_days",
  b."used_days",
  b."pending_days",
  (b."entitled_days" + b."accrued_days" + b."carried_forward_days"
    + b."adjusted_days" - b."used_days" - b."pending_days") AS "available_days"
FROM "leave_balance" b;
