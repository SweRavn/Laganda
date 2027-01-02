-- SPDX-License-Identifier: AGPL-3.0-only
-- What is new in the product (P3.49, ADR 0112): the account keeps the number
-- of the last news its person has seen, on any device. 0: none yet. A constant
-- default, so the column is added without rewriting the table.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.accounts
  ADD COLUMN news_seen integer NOT NULL DEFAULT 0
  CONSTRAINT accounts_news_seen CHECK (news_seen >= 0);
