-- Statutory applicability (LM-R5-A)
--
-- `NOT_APPLICABLE` used to carry two meanings at once: "an assessment found no statutory floor" and
-- "nobody has looked yet", because both states have no figure on the row. `UNDER_REVIEW` separates
-- the unknown case from the assessed one, so "we have not established an obligation" can no longer be
-- read as "there is no obligation".
--
-- This migration only adds the enum value. It is deliberately alone: PostgreSQL forbids using a new
-- enum value in the transaction that added it ("unsafe use of new value"), so the CHECK constraints
-- and the data normalisation that name `UNDER_REVIEW` live in 20261224090100, a separate migration.
--
-- No row is reclassified here. Whether a specific policy's statutory position was assessed is a legal
-- finding, not something this migration may infer from a note or from the absence of a figure:
-- existing `NOT_APPLICABLE` rows keep their meaning and are reclassified deliberately through
-- `POST /api/v1/leave/policies/:id/statutory-assessment`, which is audited.

ALTER TYPE "LegalVerificationStatus" ADD VALUE IF NOT EXISTS 'UNDER_REVIEW';
