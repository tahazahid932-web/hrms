-- Leave Management remediation (LM-R1 §3.3, LM-R3 §6.3, LM-R4 §7.1)
--
-- Additive only. Nothing here changes an existing entitlement, ledger entry or balance:
--
-- 1. `hr_employee.establishment_type` makes OFFICE/FACTORY policy matching a real condition. It is
--    nullable on purpose: an employee whose establishment is not recorded fails closed to global
--    policies instead of inheriting an office policy by accident. Backfilling it is a data decision
--    for the organisation, not something this migration may guess.
-- 2. `leave_policy` gains the evidence behind a statutory verification: who verified it, when, and
--    the reference of the document. The CHECK constraints make "verified without evidence"
--    unrepresentable, and keep a company policy (which claims no statutory floor) out of the
--    verification workflow entirely.
-- 3. `leave_attendance_projection` records what a leave approval replaced on an attendance day, so a
--    cancellation can restore the previous state instead of deleting the day.

-- 1. Establishment on the employee -------------------------------------------------------------

ALTER TABLE "hr_employee" ADD COLUMN "establishment_type" "EstablishmentType";

-- 2. Verification metadata on the policy -------------------------------------------------------

ALTER TABLE "leave_policy"
  ADD COLUMN "legal_verified_at" TIMESTAMPTZ(6),
  ADD COLUMN "legal_verified_by_user_id" UUID,
  ADD COLUMN "legal_reference" VARCHAR(120),
  ADD COLUMN "requires_confirmation" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "leave_policy_legal_verified_by_user_id_fkey"
  FOREIGN KEY ("legal_verified_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A policy that claims no statutory minimum can never be "pending verification": there is nothing to
-- verify. Normalising that pair is the only data change in this migration, and it moves a status, not
-- an entitlement or a balance. `requires_confirmation` is deliberately not consulted: it means the
-- employee must be confirmed from probation, which is unrelated to a statutory floor.
UPDATE "leave_policy"
   SET "legal_verification_status" = 'NOT_APPLICABLE'
 WHERE "legal_verification_status" = 'PENDING_VERIFICATION'
   AND "statutory_minimum_days" IS NULL;

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_verification" CHECK (
    "legal_verification_status" <> 'VERIFIED'
    OR (
      "legal_verified_at" IS NOT NULL
      AND "legal_verified_by_user_id" IS NOT NULL
      AND "legal_reference" IS NOT NULL
      AND "statutory_minimum_days" IS NOT NULL
    )
  );

-- `NOT_APPLICABLE` asserts that no statutory floor applies, so a row in that state may not carry a
-- figure. Probation (`requires_confirmation`) is an independent axis and is not constrained here.
ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_not_applicable" CHECK (
    "legal_verification_status" <> 'NOT_APPLICABLE'
    OR "statutory_minimum_days" IS NULL
  );

-- No index for `establishment_type`: `leave_policy_establishment_type_effective_from_idx` from
-- 20261222210000 already covers it.

-- 3. Attendance projection journal -------------------------------------------------------------

CREATE TABLE "leave_attendance_projection" (
    "id" UUID NOT NULL,
    "attendance_record_id" UUID NOT NULL,
    "leave_application_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "created_by_leave" BOOLEAN NOT NULL,
    "previous_status" "AttendanceStatus",
    "previous_source" "AttendanceSource",
    "previous_leave_application_id" UUID,
    "previous_first_clock_in_at" TIMESTAMPTZ(6),
    "previous_last_clock_out_at" TIMESTAMPTZ(6),
    "released_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_attendance_projection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "leave_attendance_projection_attendance_record_id_leave_applicati_key"
  ON "leave_attendance_projection"("attendance_record_id", "leave_application_id");
CREATE INDEX "leave_attendance_projection_leave_application_id_idx"
  ON "leave_attendance_projection"("leave_application_id");
CREATE INDEX "leave_attendance_projection_employee_id_work_date_idx"
  ON "leave_attendance_projection"("employee_id", "work_date");

ALTER TABLE "leave_attendance_projection"
  ADD CONSTRAINT "leave_attendance_projection_attendance_record_id_fkey"
  FOREIGN KEY ("attendance_record_id") REFERENCES "att_attendance_record"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "leave_attendance_projection"
  ADD CONSTRAINT "leave_attendance_projection_leave_application_id_fkey"
  FOREIGN KEY ("leave_application_id") REFERENCES "leave_application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "leave_attendance_projection"
  ADD CONSTRAINT "leave_attendance_projection_employee_id_fkey"
  FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A restored row must carry a restorable status; a row that leave created has nothing to restore.
ALTER TABLE "leave_attendance_projection"
  ADD CONSTRAINT "chk_leave_attendance_projection_previous" CHECK (
    "created_by_leave" = true
    OR "previous_status" IS NOT NULL
  );
