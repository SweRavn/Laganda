-- SPDX-License-Identifier: AGPL-3.0-only
-- The next fiscal year in good time, and booking afterwards what was dated
-- after the last one (issue 69, ADR 0063 "As built: the next fiscal year").
-- What was not booked is worked out from the money itself, never stored; new
-- here is only what could not be read back:
-- - `accounting_fiscal_years.end_notice`: the last thing its club was told
--   about its end (`accounting:year_ends`), so that nothing is told twice;
-- - `duty_buyouts.received` and `expense_claims.paid_from`: bank or cash,
--   when marked by hand. Null: marked before this migration, not known.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.accounting_fiscal_years ADD COLUMN end_notice text
  CONSTRAINT accounting_fiscal_years_end_notice
  CHECK (end_notice IN ('soon', 'last_day', 'ended'));
--> statement-breakpoint
-- The job looks for years about to end across clubs, by accounting_fiscal_years_ends_idx.
CREATE POLICY system_read ON public.accounting_fiscal_years FOR SELECT USING (app.is_system());
--> statement-breakpoint
ALTER TABLE public.duty_buyouts ADD COLUMN received text
  CONSTRAINT duty_buyouts_received CHECK (received IN ('bank', 'cash'));
--> statement-breakpoint
ALTER TABLE public.expense_claims ADD COLUMN paid_from text
  CONSTRAINT expense_claims_paid_from CHECK (paid_from IN ('bank', 'cash'));
--> statement-breakpoint
-- What was not booked is asked for by club and date, among what has no voucher
-- (invoices and their payments by fee_invoices_issue_date_idx and
-- fee_invoice_payments_paid_on_idx).
CREATE INDEX payment_requests_event_created_idx ON public.payment_requests (club_id, created_at)
  WHERE purpose = 'event_registration';
--> statement-breakpoint
CREATE INDEX payment_requests_booked_cancelled_idx ON public.payment_requests (club_id, cancelled_at)
  WHERE cancelled_at IS NOT NULL AND voucher_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX cash_desk_entries_unbooked_idx ON public.cash_desk_entries (club_id, entry_date)
  WHERE voucher_id IS NULL AND transfer_id IS NULL AND claim_id IS NULL AND kind <> 'opening';
--> statement-breakpoint
CREATE INDEX cash_desk_transfers_unbooked_idx ON public.cash_desk_transfers (club_id, transfer_date)
  WHERE voucher_id IS NULL;
--> statement-breakpoint
CREATE INDEX fee_invoice_reminders_unbooked_idx ON public.fee_invoice_reminders (club_id, sent_on)
  WHERE voucher_id IS NULL AND fee_minor > 0;
--> statement-breakpoint
CREATE INDEX fee_payer_credits_unbooked_idx ON public.fee_payer_credits (club_id, refunded_on)
  WHERE voucher_id IS NULL AND source = 'refunded';
--> statement-breakpoint
CREATE INDEX expense_payout_batches_unbooked_idx ON public.expense_payout_batches (club_id, paid_on)
  WHERE voucher_id IS NULL AND paid_on IS NOT NULL;
