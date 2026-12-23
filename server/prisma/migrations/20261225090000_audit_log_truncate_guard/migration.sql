-- M-9 — the audit log was append-only against UPDATE and DELETE, but not against TRUNCATE.
--
-- `trg_core_audit_log_immutable` is a row trigger: PostgreSQL does not fire row triggers for
-- TRUNCATE, so `TRUNCATE core_audit_log` removed every audit row without raising. The leave ledger
-- and the clock-event table already carry a statement-level guard; this migration closes the same
-- hole on the audit log.
--
-- Forward-only: no table is rebuilt, no existing object is dropped, no data is touched, and the
-- existing row triggers keep their behaviour. Applying it to the migrated schema creates one
-- function and one trigger.

CREATE OR REPLACE FUNCTION core_audit_log_block_truncate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'core_audit_log is append-only: TRUNCATE is not permitted'
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Remove audit rows through the retention process, never by truncating the table.';
END;
$$;

CREATE TRIGGER trg_core_audit_log_no_truncate
  BEFORE TRUNCATE ON "core_audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION core_audit_log_block_truncate();
