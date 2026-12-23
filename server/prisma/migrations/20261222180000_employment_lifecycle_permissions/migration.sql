-- AlterEnum
--
-- The employment lifecycle (A6) needs verbs the initial enum did not carry. Each is a distinct,
-- narrow permission code under the `employee` resource:
--
--   employee.confirm        CONFIRM
--   employee.transfer       TRANSFER
--   employee.promote        PROMOTE
--   employee.status_update  STATUS_UPDATE
--   employee.terminate      TERMINATE
--
-- `employee.status_update` is one dot, not two: `auth_permission.code` must equal
-- `resource.action` and the A4 catalogue rejects a second dot, so the status transition is one
-- action named STATUS_UPDATE rather than a nested `status.update`.
--
-- PostgreSQL 12+ accepts ADD VALUE inside a transaction block, but the new labels cannot be used
-- in the same transaction. Nothing in this migration uses them; the provisioning run that inserts
-- the permissions is a separate transaction, so the order works. On PostgreSQL 11 or earlier the
-- statement must run outside a transaction, which would require splitting this migration.

ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'CONFIRM';
ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'TRANSFER';
ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'PROMOTE';
ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'STATUS_UPDATE';
ALTER TYPE "PermissionAction" ADD VALUE IF NOT EXISTS 'TERMINATE';
