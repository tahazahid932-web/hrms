-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'LATE', 'ABSENT', 'HALF_DAY', 'WEEKLY_OFF', 'HOLIDAY', 'MISSING_PUNCH');

-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('WEB', 'MANUAL', 'SYSTEM');

-- CreateEnum
CREATE TYPE "ClockEventType" AS ENUM ('CLOCK_IN', 'CLOCK_OUT');

-- CreateEnum
CREATE TYPE "CorrectionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "att_shift" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "start_time" TIME(0) NOT NULL,
    "end_time" TIME(0) NOT NULL,
    "crosses_midnight" BOOLEAN NOT NULL DEFAULT false,
    "break_minutes" SMALLINT NOT NULL DEFAULT 0,
    "grace_minutes" SMALLINT NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "att_shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_work_schedule" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "branch_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "att_work_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_work_schedule_day" (
    "id" UUID NOT NULL,
    "work_schedule_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "shift_id" UUID,
    "is_working_day" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "att_work_schedule_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_schedule_assignment" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_schedule_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "assigned_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "att_schedule_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_attendance_record" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "shift_id" UUID,
    "scheduled_start" TIMESTAMPTZ(6),
    "scheduled_end" TIMESTAMPTZ(6),
    "first_clock_in_at" TIMESTAMPTZ(6),
    "last_clock_out_at" TIMESTAMPTZ(6),
    "worked_minutes" INTEGER NOT NULL DEFAULT 0,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "late_minutes" INTEGER NOT NULL DEFAULT 0,
    "early_departure_minutes" INTEGER NOT NULL DEFAULT 0,
    "status" "AttendanceStatus" NOT NULL,
    "source" "AttendanceSource" NOT NULL,
    "is_corrected" BOOLEAN NOT NULL DEFAULT false,
    "remarks" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "att_attendance_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_clock_event" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "event_type" "ClockEventType" NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "source" "AttendanceSource" NOT NULL,
    "attendance_record_id" UUID,
    "is_manual" BOOLEAN NOT NULL DEFAULT false,
    "recorded_by_user_id" UUID,
    "ip_address" INET,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "att_clock_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "att_attendance_correction" (
    "id" UUID NOT NULL,
    "attendance_record_id" UUID NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "requested_clock_in" TIMESTAMPTZ(6),
    "requested_clock_out" TIMESTAMPTZ(6),
    "requested_status" "AttendanceStatus",
    "reason" VARCHAR(500) NOT NULL,
    "status" "CorrectionStatus" NOT NULL DEFAULT 'PENDING',
    "reviewed_by_user_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "review_comment" VARCHAR(300),
    "applied_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "att_attendance_correction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "att_shift_code_key" ON "att_shift"("code");

-- CreateIndex
CREATE INDEX "att_shift_is_active_idx" ON "att_shift"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "att_work_schedule_code_key" ON "att_work_schedule"("code");

-- CreateIndex
CREATE INDEX "att_work_schedule_branch_id_idx" ON "att_work_schedule"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "att_work_schedule_day_work_schedule_id_day_of_week_key" ON "att_work_schedule_day"("work_schedule_id", "day_of_week");

-- CreateIndex
CREATE INDEX "att_schedule_assignment_employee_id_effective_from_idx" ON "att_schedule_assignment"("employee_id", "effective_from" DESC);

-- CreateIndex
CREATE INDEX "att_schedule_assignment_work_schedule_id_idx" ON "att_schedule_assignment"("work_schedule_id");

-- CreateIndex
CREATE INDEX "att_attendance_record_work_date_status_idx" ON "att_attendance_record"("work_date", "status");

-- CreateIndex
CREATE UNIQUE INDEX "att_attendance_record_employee_id_work_date_key" ON "att_attendance_record"("employee_id", "work_date");

-- CreateIndex
CREATE INDEX "att_clock_event_employee_id_occurred_at_idx" ON "att_clock_event"("employee_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "att_clock_event_occurred_at_idx" ON "att_clock_event"("occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "att_clock_event_employee_id_event_type_occurred_at_key" ON "att_clock_event"("employee_id", "event_type", "occurred_at");

-- CreateIndex
CREATE INDEX "att_attendance_correction_status_created_at_idx" ON "att_attendance_correction"("status", "created_at");

-- CreateIndex
CREATE INDEX "att_attendance_correction_attendance_record_id_idx" ON "att_attendance_correction"("attendance_record_id");

-- AddForeignKey
ALTER TABLE "att_work_schedule" ADD CONSTRAINT "att_work_schedule_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "core_branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_work_schedule_day" ADD CONSTRAINT "att_work_schedule_day_work_schedule_id_fkey" FOREIGN KEY ("work_schedule_id") REFERENCES "att_work_schedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_work_schedule_day" ADD CONSTRAINT "att_work_schedule_day_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "att_shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_schedule_assignment" ADD CONSTRAINT "att_schedule_assignment_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_schedule_assignment" ADD CONSTRAINT "att_schedule_assignment_work_schedule_id_fkey" FOREIGN KEY ("work_schedule_id") REFERENCES "att_work_schedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_schedule_assignment" ADD CONSTRAINT "att_schedule_assignment_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_attendance_record" ADD CONSTRAINT "att_attendance_record_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_attendance_record" ADD CONSTRAINT "att_attendance_record_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "att_shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_clock_event" ADD CONSTRAINT "att_clock_event_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_clock_event" ADD CONSTRAINT "att_clock_event_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "att_attendance_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_clock_event" ADD CONSTRAINT "att_clock_event_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "auth_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_attendance_correction" ADD CONSTRAINT "att_attendance_correction_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "att_attendance_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_attendance_correction" ADD CONSTRAINT "att_attendance_correction_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "att_attendance_correction" ADD CONSTRAINT "att_attendance_correction_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Integrity rules that Prisma cannot express.
--
-- Everything below is raw SQL because Prisma has no syntax for CHECK constraints, exclusion
-- constraints, partial indexes or triggers. `btree_gist` is already installed by the init
-- migration; no new extension is needed.
-- ===========================================================================

-- att_shift: a window that does not cross midnight must end after it starts, and one that does
-- must end before it starts. Either way the two times differ, so a zero-length shift cannot
-- exist. Minutes are bounded by a day.
ALTER TABLE "att_shift"
  ADD CONSTRAINT "chk_att_shift_window" CHECK (
    ("crosses_midnight" = false AND "end_time" > "start_time")
    OR ("crosses_midnight" = true AND "end_time" < "start_time")
  );

ALTER TABLE "att_shift"
  ADD CONSTRAINT "chk_att_shift_minutes" CHECK (
    "break_minutes" >= 0 AND "break_minutes" < 1440
    AND "grace_minutes" >= 0 AND "grace_minutes" < 1440
  );

-- att_work_schedule_day: ISO-8601 weekday, and the two ways of saying "this day is off" cannot
-- disagree: a working day has a shift, a non-working day does not.
ALTER TABLE "att_work_schedule_day"
  ADD CONSTRAINT "chk_att_schedule_day_of_week" CHECK ("day_of_week" BETWEEN 1 AND 7);

ALTER TABLE "att_work_schedule_day"
  ADD CONSTRAINT "chk_att_schedule_day_shift" CHECK (
    "is_working_day" = ("shift_id" IS NOT NULL)
  );

-- att_schedule_assignment: no inverted period, and no two periods for one employee that
-- overlap. `[)` makes one period ending on a date and the next starting on that date legal.
ALTER TABLE "att_schedule_assignment"
  ADD CONSTRAINT "chk_att_schedule_assignment_range" CHECK (
    "effective_to" IS NULL OR "effective_to" >= "effective_from"
  );

ALTER TABLE "att_schedule_assignment"
  ADD CONSTRAINT "ex_att_schedule_assignment_no_overlap"
  EXCLUDE USING gist (
    "employee_id" WITH =,
    daterange("effective_from", "effective_to", '[)') WITH &&
  );

-- att_attendance_record: minutes cannot go negative, a scheduled window cannot be inverted or
-- empty, and the punch count must agree with the status (BD-02, BD-03). Three derived statuses
-- need both punches, MISSING_PUNCH needs exactly one, and the three non-working statuses carry
-- none — so a forgotten punch can never be stored as absence.
ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "chk_att_record_minutes" CHECK (
    "worked_minutes" >= 0 AND "break_minutes" >= 0
    AND "late_minutes" >= 0 AND "early_departure_minutes" >= 0
  );

ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "chk_att_record_scheduled_window" CHECK (
    "scheduled_start" IS NULL
    OR "scheduled_end" IS NULL
    OR "scheduled_end" > "scheduled_start"
  );

ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "chk_att_record_punch_order" CHECK (
    "first_clock_in_at" IS NULL
    OR "last_clock_out_at" IS NULL
    OR "last_clock_out_at" >= "first_clock_in_at"
  );

ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "chk_att_record_punch_count" CHECK (
    CASE "status"
      WHEN 'PRESENT' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 2
      WHEN 'LATE' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 2
      WHEN 'HALF_DAY' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 2
      WHEN 'MISSING_PUNCH' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 1
      ELSE num_nonnulls("first_clock_in_at", "last_clock_out_at") = 0
    END
  );

-- Absence and lateness are the statuses a reviewer queries by date. The predicate keeps the
-- index small instead of indexing every present record.
CREATE INDEX "ix_att_record_absence"
  ON "att_attendance_record" ("work_date")
  WHERE "status" IN ('ABSENT', 'LATE');

-- att_attendance_correction: the approved lifecycle, as constraints rather than conventions.
-- `APPROVED` always carries `applied_at` (BD-11 clarification); only a decision carries a
-- reviewer; a request must ask for something; and a reason is mandatory.
ALTER TABLE "att_attendance_correction"
  ADD CONSTRAINT "chk_att_correction_reason" CHECK (btrim("reason") <> '');

ALTER TABLE "att_attendance_correction"
  ADD CONSTRAINT "chk_att_correction_applied" CHECK (
    ("status" = 'APPROVED') = ("applied_at" IS NOT NULL)
  );

ALTER TABLE "att_attendance_correction"
  ADD CONSTRAINT "chk_att_correction_review" CHECK (
    ("status" IN ('APPROVED', 'REJECTED'))
    = ("reviewed_at" IS NOT NULL AND "reviewed_by_user_id" IS NOT NULL)
  );

ALTER TABLE "att_attendance_correction"
  ADD CONSTRAINT "chk_att_correction_request" CHECK (
    num_nonnulls("requested_clock_in", "requested_clock_out", "requested_status") > 0
  );

-- att_clock_event: append-only. The punch is the evidence behind an attendance record, so the
-- database itself refuses to rewrite or remove one, whatever a future query or migration says
-- (BD-13). TRUNCATE is blocked too, because a statement-level delete would bypass the row
-- trigger.
CREATE FUNCTION "att_clock_event_reject_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'att_clock_event is append-only: % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_att_clock_event_immutable"
  BEFORE UPDATE OR DELETE ON "att_clock_event"
  FOR EACH ROW EXECUTE FUNCTION "att_clock_event_reject_mutation"();

CREATE TRIGGER "trg_att_clock_event_no_truncate"
  BEFORE TRUNCATE ON "att_clock_event"
  FOR EACH STATEMENT EXECUTE FUNCTION "att_clock_event_reject_mutation"();
