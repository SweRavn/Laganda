-- Issue 60 (ADR 0064 as amended, ADR 0048): a payout of claims whose call got
-- no answer stays pending until the provider, or a payer, says how it ended.
-- - `started_at`: when the provider was asked to pay it. Set before the call,
--   which is made once: afterwards it is only asked about.
-- - `attention_at`: when the payers were told to look at it (once).
-- - `next_check_at`: when the job asks about a batch again (often at first,
--   then ever more seldom). The default covers batches made before their
--   payouts start, and rows an older API version writes during an update.

ALTER TABLE public.expense_payout_items
  ADD COLUMN started_at timestamptz,
  ADD COLUMN attention_at timestamptz;
ALTER TABLE public.expense_payout_batches
  ADD COLUMN next_check_at timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint

-- Payouts under way may have been sent: they are asked about, never sent
-- again. Club by club: the tables are forced under RLS here too.
DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    UPDATE public.expense_payout_items i SET started_at = b.sent_at
      FROM public.expense_payout_batches b
     WHERE i.club_id = v_club AND b.club_id = v_club AND b.id = i.batch_id
       AND b.method = 'swish' AND b.status = 'sent' AND i.status = 'pending';
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- The job's rows across clubs, the longest due first. The index it used
-- before is dropped by a later migration, when no older version runs.
CREATE INDEX expense_payout_batches_next_check_idx ON public.expense_payout_batches (next_check_at)
  WHERE method = 'swish' AND status = 'sent';
