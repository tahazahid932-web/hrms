-- Statutory applicability constraints (LM-R5-A), second half of 20261224090000.
--
-- Runs in its own transaction so the enum value added by the previous migration can be named here.
--
-- The rules encode what each state may carry:
--
--   UNDER_REVIEW, NOT_APPLICABLE  -> no figure (nothing has been established)
--   PENDING_VERIFICATION          -> a figure, positive, evidence outstanding
--   VERIFIED                      -> a figure, positive, no larger than the grant, plus reference,
--                                    verifier and timestamp
--
-- A zero figure is not a floor: it is "no floor", which the two figure-less states already express.
-- Rejecting it stops "claims no floor" from arriving disguised as a claimed amount of zero.

-- 1. Normalise states that could not carry their own claim --------------------------------------
--
-- These statements exist so the constraints below can be added without failing against rows an
-- earlier version of the service could have written. Each moves a status, never an entitlement, a
-- ledger entry or a balance. Nothing here guesses a legal finding: a row that claims a floor it cannot
-- show becomes `UNDER_REVIEW`, which is the honest description of "not established".

-- A pending claim with no usable figure has nothing to verify later.
UPDATE "leave_policy"
   SET "legal_verification_status" = 'UNDER_REVIEW',
       "statutory_minimum_days" = NULL
 WHERE "legal_verification_status" = 'PENDING_VERIFICATION'
   AND ("statutory_minimum_days" IS NULL OR "statutory_minimum_days" <= 0);

-- A verified row with no figure was never verifiable; its evidence columns cannot stand either.
UPDATE "leave_policy"
   SET "legal_verification_status" = 'UNDER_REVIEW',
       "statutory_minimum_days" = NULL,
       "legal_verified_at" = NULL,
       "legal_verified_by_user_id" = NULL,
       "legal_reference" = NULL
 WHERE "legal_verification_status" = 'VERIFIED'
   AND ("statutory_minimum_days" IS NULL OR "statutory_minimum_days" <= 0);

-- A verified floor above the company grant means the entitlement contradicts the claim. The claim
-- survives as pending, the verification does not, and the reference *stays on the row*: it is the
-- document that was examined, and it is the durable record that the withdrawal happened against
-- something real. Publishing a corrected version and verifying that is the remedy.
--
-- The note gets the explanation only when the whole sentence fits in its 300 characters. `LEFT(...)`
-- truncated the note and could cut the appended reference in half, so the explanation is conditional
-- and the note is never shortened: a row whose note has no room keeps its note, its reference and the
-- status change, which is the evidence that matters. Nothing is destroyed to make space.
UPDATE "leave_policy"
   SET "legal_verification_status" = 'PENDING_VERIFICATION',
       "legal_verified_at" = NULL,
       "legal_verified_by_user_id" = NULL,
       "statutory_note" = CASE
         WHEN char_length(COALESCE("statutory_note" || ' | ', '')) + char_length(
                'Verification withdrawn by migration 20261224090100: statutory floor '
                || "statutory_minimum_days" || ' exceeds the grant '
                || "annual_entitlement_days" || ' - the cited reference is kept on the row'
              ) <= 300
           THEN COALESCE("statutory_note" || ' | ', '') ||
                'Verification withdrawn by migration 20261224090100: statutory floor '
                || "statutory_minimum_days" || ' exceeds the grant '
                || "annual_entitlement_days" || ' - the cited reference is kept on the row'
         ELSE "statutory_note"
       END
 WHERE "legal_verification_status" = 'VERIFIED'
   AND "statutory_minimum_days" > "annual_entitlement_days";

-- 2. Figure-less states carry no figure ---------------------------------------------------------

-- Replaces `chk_leave_policy_not_applicable`, which named one state and no longer describes the
-- model: `UNDER_REVIEW` asserts nothing was established, `NOT_APPLICABLE` asserts nothing applies.
ALTER TABLE "leave_policy" DROP CONSTRAINT IF EXISTS "chk_leave_policy_not_applicable";

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_no_figure_states" CHECK (
    "legal_verification_status" NOT IN ('NOT_APPLICABLE', 'UNDER_REVIEW')
    OR "statutory_minimum_days" IS NULL
  );

-- 3. A claim needs a positive figure ------------------------------------------------------------

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_pending_has_figure" CHECK (
    "legal_verification_status" <> 'PENDING_VERIFICATION'
    OR ("statutory_minimum_days" IS NOT NULL AND "statutory_minimum_days" > 0)
  );

-- 4. A verified floor is positive and covered by the grant --------------------------------------

ALTER TABLE "leave_policy"
  ADD CONSTRAINT "chk_leave_policy_verified_figure" CHECK (
    "legal_verification_status" <> 'VERIFIED'
    OR (
      "statutory_minimum_days" IS NOT NULL
      AND "statutory_minimum_days" > 0
      AND "statutory_minimum_days" <= "annual_entitlement_days"
    )
  );

-- 5. Documentation visible to anyone reading the database without the application ----------------

COMMENT ON COLUMN "leave_policy"."legal_verification_status" IS
  'UNDER_REVIEW: applicability not determined, no figure. NOT_APPLICABLE: assessed as no statutory floor, no figure. PENDING_VERIFICATION: figure claimed, evidence outstanding. VERIFIED: figure and evidence recorded.';

-- 6. The default state is the one that asserts nothing -----------------------------------------

-- The column defaulted to `PENDING_VERIFICATION`, which `chk_leave_policy_pending_has_figure` now
-- forbids without a positive figure: an insert that named neither column could not succeed, so the
-- default promised a state the row could not occupy. `UNDER_REVIEW` is the fail-closed default - the
-- same state `statutoryStateOf` gives a row with no status - and it is the state a policy created
-- without a statutory finding is supposed to have.
--
-- The service always writes this column explicitly, so no existing row changes here.
ALTER TABLE "leave_policy"
  ALTER COLUMN "legal_verification_status" SET DEFAULT 'UNDER_REVIEW';

-- 7. Tell the operator what the normalisation did -----------------------------------------------

-- A retained reference on a pending claim is the fingerprint of a withdrawn verification (step 1).
-- Printing the count makes the migration's effect visible in `prisma migrate` output instead of
-- leaving an operator to diff the table afterwards.
DO $$
DECLARE
  withdrawn integer;
BEGIN
  SELECT count(*) INTO withdrawn
    FROM "leave_policy"
   WHERE "legal_verification_status" = 'PENDING_VERIFICATION'
     AND "legal_reference" IS NOT NULL;

  RAISE NOTICE 'leave_policy: % row(s) carry a retained legal reference on a pending claim', withdrawn;
END $$;
