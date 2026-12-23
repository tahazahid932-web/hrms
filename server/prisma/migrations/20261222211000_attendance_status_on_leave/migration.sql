-- LD-20 (amends BD-02): `ON_LEAVE` becomes the eighth attendance status.
--
-- This is its own migration on purpose. PostgreSQL does not allow a value added by
-- `ALTER TYPE ... ADD VALUE` to be used in the same transaction, and the next migration writes a
-- CHECK constraint that compares against the literal. Splitting the statement keeps both legal
-- whether the runner wraps each file in a transaction (Prisma does) or not.
ALTER TYPE "AttendanceStatus" ADD VALUE IF NOT EXISTS 'ON_LEAVE';
