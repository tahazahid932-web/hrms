-- LD-20/BR-15/BR-21: an attendance day may point at the approved leave that explains it.
--
-- The link is nullable and `RESTRICT`-ed, matching the A7 policy that attendance evidence is never
-- silently orphaned. `chk_att_record_leave_link` makes the pairing exact: only `ON_LEAVE` carries a
-- reference, and `ON_LEAVE` must carry one. `chk_att_record_punch_count` gains an explicit
-- `ON_LEAVE` branch (the ELSE branch already implied it, but an explicit rule reads as policy), and
-- `chk_att_record_leave_source` records that leave attendance is a system statement, not a punch.

ALTER TABLE "att_attendance_record" ADD COLUMN "leave_application_id" UUID;

CREATE INDEX "att_attendance_record_leave_application_id_idx"
  ON "att_attendance_record"("leave_application_id");

ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "att_attendance_record_leave_application_id_fkey"
  FOREIGN KEY ("leave_application_id") REFERENCES "leave_application"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "chk_att_record_leave_link" CHECK (
    ("status" = 'ON_LEAVE') = ("leave_application_id" IS NOT NULL)
  );

ALTER TABLE "att_attendance_record" DROP CONSTRAINT "chk_att_record_punch_count";

ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "chk_att_record_punch_count" CHECK (
    CASE "status"
      WHEN 'PRESENT' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 2
      WHEN 'LATE' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 2
      WHEN 'HALF_DAY' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 2
      WHEN 'MISSING_PUNCH' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 1
      WHEN 'ON_LEAVE' THEN num_nonnulls("first_clock_in_at", "last_clock_out_at") = 0
      ELSE num_nonnulls("first_clock_in_at", "last_clock_out_at") = 0
    END
  );

ALTER TABLE "att_attendance_record"
  ADD CONSTRAINT "chk_att_record_leave_source" CHECK (
    "status" <> 'ON_LEAVE' OR "source" = 'SYSTEM'
  );
