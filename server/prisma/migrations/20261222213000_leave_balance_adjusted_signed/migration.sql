-- A downward manual correction has to be expressible.
--
-- The original counter CHECK (20261222210000_leave_foundation) required `adjusted_days >= 0`, which
-- makes a negative correction impossible without rewriting the `adjusted_days` bucket: the ledger
-- entry is negative, so the cache column that sums it is negative too. LD-09 forbids a negative
-- *balance*, not a negative adjustment total, so the constraint is relaxed for that one column while
-- the five grant/usage counters stay non-negative and the derived balance stays non-negative.
ALTER TABLE "leave_balance"
  DROP CONSTRAINT "chk_leave_balance_counters";

ALTER TABLE "leave_balance"
  ADD CONSTRAINT "chk_leave_balance_counters" CHECK (
    "entitled_days" >= 0 AND "accrued_days" >= 0 AND "carried_forward_days" >= 0
    AND "used_days" >= 0 AND "pending_days" >= 0
    AND ("entitled_days" + "accrued_days" + "carried_forward_days"
         + "adjusted_days" - "used_days" - "pending_days") >= 0
  );
