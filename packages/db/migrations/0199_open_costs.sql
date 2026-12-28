-- D.1 part A (ADR 0099): what running the installation costs, as the operator
-- writes it, and how long the money lasts. No club and no person is in it.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- What is paid in and what running costs. What repeats is one row, its first
-- month; the months after are expected without a row until somebody confirms
-- or corrects them (packages/shared/src/ops/open-costs.ts counts them).
CREATE TABLE ops.cost_entries (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  month date NOT NULL CONSTRAINT cost_entries_month CHECK (extract(day FROM month) = 1),
  flow text NOT NULL,
  kind text NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT cost_entries_amount CHECK (amount_minor BETWEEN 0 AND 100000000000),
  currency text NOT NULL CONSTRAINT cost_entries_currency CHECK (currency ~ '^[A-Z]{3}$'),
  state text NOT NULL CONSTRAINT cost_entries_state CHECK (state IN ('expected', 'confirmed')),
  -- Work nobody was paid for: shown, never taken from the balance.
  given boolean NOT NULL DEFAULT false
    CONSTRAINT cost_entries_given CHECK (NOT given OR kind = 'work'),
  -- For the operators; it may name a supplier. Never published, logged or in the history.
  note text CONSTRAINT cost_entries_note CHECK (char_length(note) BETWEEN 1 AND 500),
  -- What the months after are expected to cost; null: this month says nothing of them.
  repeat_minor bigint
    CONSTRAINT cost_entries_repeat CHECK (repeat_minor BETWEEN 0 AND 100000000000),
  repeats_from uuid REFERENCES ops.cost_entries (id),
  -- On the first month's row: the last month it is expected.
  repeats_until date CONSTRAINT cost_entries_until CHECK (repeats_until IS NULL OR (
    extract(day FROM repeats_until) = 1 AND repeats_until >= month
    AND repeats_from IS NULL AND repeat_minor IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The kinds are closed: never a supplier.
  CONSTRAINT cost_entries_kind CHECK (CASE flow
    WHEN 'contribution' THEN kind IN ('company', 'gift') AND state = 'confirmed'
      AND repeat_minor IS NULL AND repeats_from IS NULL
    WHEN 'cost' THEN kind IN
      ('servers', 'storage', 'messages', 'maps', 'film', 'domains', 'fees', 'work', 'other')
    ELSE false END)
);
-- A month of what repeats is written once, however often it is tapped.
CREATE UNIQUE INDEX cost_entries_repeats_unique ON ops.cost_entries (repeats_from, month)
  WHERE repeats_from IS NOT NULL;
CREATE TABLE ops.cost_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  warn_first_months smallint NOT NULL DEFAULT 9,
  warn_second_months smallint NOT NULL DEFAULT 7,
  limit_months smallint NOT NULL DEFAULT 6,
  currency text NOT NULL DEFAULT 'SEK'
    CONSTRAINT cost_settings_currency CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_settings_months CHECK (limit_months >= 1 AND warn_second_months > limit_months
    AND warn_first_months > warn_second_months AND warn_first_months <= 60)
);
CREATE UNIQUE INDEX cost_settings_single ON ops.cost_settings ((true));
INSERT INTO ops.cost_settings DEFAULT VALUES;
--> statement-breakpoint
-- What clubs have paid in a month, without VAT: counted from the payments
-- every night, so that a page never sums the invoices. No club is in it.
CREATE TABLE ops.cost_income (
  month date NOT NULL,
  currency text NOT NULL,
  -- Below zero when more was credited than paid.
  amount_minor bigint NOT NULL,
  PRIMARY KEY (month, currency)
);
-- One row: the margin as last counted (after each change and every night),
-- for the console's first page, and which warnings are sent.
CREATE TABLE ops.cost_status (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  -- In tenths of a month, rounded down; null when no cost is known.
  margin_tenths bigint,
  limit_month date,
  -- Since the margin was last above each level.
  first_warned_at timestamptz,
  second_warned_at timestamptz
);
INSERT INTO ops.cost_status DEFAULT VALUES;
--> statement-breakpoint
SELECT app.enable_updated_at('ops.cost_entries'), app.enable_updated_at('ops.cost_settings'),
  history.enable_history('ops.cost_entries', redact => ARRAY['note']),
  history.enable_history('ops.cost_settings');
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cost_entries', 'cost_settings', 'cost_income', 'cost_status'] LOOP
    EXECUTE format('ALTER TABLE ops.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY billing_read ON ops.%I FOR SELECT TO laganda_app '
      'USING ((SELECT app.is_system() OR app.has_operator_capability(''billing'')))', t);
    EXECUTE format('GRANT SELECT ON ops.%I TO laganda_app', t);
  END LOOP;
END
$$;
CREATE POLICY billing_insert ON ops.cost_entries FOR INSERT TO laganda_app
  WITH CHECK ((SELECT app.has_operator_capability('billing')));
CREATE POLICY billing_update ON ops.cost_entries FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('billing')))
  WITH CHECK ((SELECT app.has_operator_capability('billing')));
CREATE POLICY billing_delete ON ops.cost_entries FOR DELETE TO laganda_app
  USING ((SELECT app.has_operator_capability('billing')));
CREATE POLICY billing_update ON ops.cost_settings FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('billing')))
  WITH CHECK ((SELECT app.has_operator_capability('billing')));
CREATE POLICY system_write ON ops.cost_income TO laganda_app
  USING ((SELECT app.is_system())) WITH CHECK ((SELECT app.is_system()));
CREATE POLICY billing_update ON ops.cost_status FOR UPDATE TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('billing')))
  WITH CHECK ((SELECT app.is_system() OR app.has_operator_capability('billing')));
GRANT INSERT, UPDATE, DELETE ON ops.cost_entries TO laganda_app;
GRANT UPDATE ON ops.cost_settings TO laganda_app;
GRANT INSERT, DELETE ON ops.cost_income TO laganda_app;
GRANT UPDATE ON ops.cost_status TO laganda_app;
--> statement-breakpoint
-- The nightly sum reads the payments and invoices of every club (a lookup, as billing_due).
CREATE POLICY open_costs_lookup ON billing.payments FOR SELECT TO laganda_app
  USING ((SELECT app.is_system() AND app.setting('app.lookup') = 'open_costs'));
CREATE POLICY open_costs_lookup ON billing.invoices FOR SELECT TO laganda_app
  USING ((SELECT app.is_system() AND app.setting('app.lookup') = 'open_costs'));
