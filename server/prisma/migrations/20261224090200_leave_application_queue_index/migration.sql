-- Approver queue index (LM-R5-B)
--
-- The queue pages by keyset over `(submitted_at, id)` within one status, and filters on the caller's
-- employee scope. `leave_application` previously had `(status, start_date)` only, so a page was a sort
-- of every pending row. This index gives the range scan the queue needs.
--
-- `CREATE INDEX` takes a share lock that blocks writes for its duration; on a table this size that is
-- milliseconds. It is not written as `CONCURRENTLY` because Prisma runs each migration inside a
-- transaction and `CREATE INDEX CONCURRENTLY` cannot run there. If the table has grown large by the
-- time this is applied, apply it outside the migration runner with `CONCURRENTLY` instead.

CREATE INDEX "leave_application_status_submitted_at_id_idx"
  ON "leave_application" ("status", "submitted_at", "id");
