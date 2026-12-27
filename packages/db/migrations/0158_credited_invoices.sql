-- P3.33 part F: the treasurer's sums lead to the invoices they are made up of.
-- The unpaid and overdue ones have a partial index (0072), nearly all are
-- paid; the credited ones are few, and finding them read the whole club's.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE INDEX fee_invoices_credited_idx ON public.fee_invoices (club_id, id)
  WHERE kind = 'invoice' AND credited_minor > 0;
