-- SPDX-License-Identifier: AGPL-3.0-only
-- Keys to services outside and the mail server, changed in the operators'
-- console (P3.47 part A, ADR 0108). What somebody typed in is only in
-- ops.secret_values, encrypted with the installation's field encryption, and
-- that table has no record history: a value that is replaced is gone. What
-- changed, when and by whom is in ops.installation_secrets (with history) and
-- the audit log. No club, and no person but the operators.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.platform_operator_capabilities
  DROP CONSTRAINT platform_operator_capabilities_capability,
  ADD CONSTRAINT platform_operator_capabilities_capability CHECK (capability IN
    ('support', 'clubs', 'billing', 'messages', 'maintenance', 'operators', 'forum', 'features', 'secrets')) NOT VALID;
ALTER TABLE public.platform_operator_capabilities
  VALIDATE CONSTRAINT platform_operator_capabilities_capability;
--> statement-breakpoint
-- To those who may do everything today, and to nobody else.
INSERT INTO public.platform_operator_capabilities (person_id, capability)
SELECT o.person_id, 'secrets'
FROM public.platform_operators o
WHERE o.valid_to IS NULL AND NOT o.volunteer AND (
  SELECT count(DISTINCT c.capability) FROM public.platform_operator_capabilities c
  WHERE c.person_id = o.person_id AND c.valid_to IS NULL
    AND c.capability IN ('support', 'clubs', 'billing', 'messages', 'maintenance', 'operators', 'forum', 'features')
) = 8;
--> statement-breakpoint
-- A row per secret somebody has changed in the console; no row, or `env`, is as `.env` says.
CREATE TABLE ops.installation_secrets (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name text NOT NULL CONSTRAINT installation_secrets_name CHECK (name ~ '^[A-Z][A-Z0-9_]{1,60}$'),
  source text NOT NULL CONSTRAINT installation_secrets_source CHECK (source IN ('console', 'env')),
  -- As in ops.operator_actions: an ID only, read as the operator's short name.
  changed_by_person_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT installation_secrets_unique UNIQUE (name)
);
SELECT app.enable_updated_at('ops.installation_secrets'),
  history.enable_history('ops.installation_secrets');
ALTER TABLE ops.installation_secrets ENABLE ROW LEVEL SECURITY;
CREATE POLICY secrets_read ON ops.installation_secrets FOR SELECT TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('secrets')));
CREATE POLICY secrets_insert ON ops.installation_secrets FOR INSERT TO laganda_app
  WITH CHECK ((SELECT app.has_operator_capability('secrets'))
    AND changed_by_person_id = (SELECT app.current_person_id()));
CREATE POLICY secrets_update ON ops.installation_secrets FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('secrets')))
  WITH CHECK ((SELECT app.has_operator_capability('secrets'))
    AND changed_by_person_id = (SELECT app.current_person_id()));
GRANT SELECT, INSERT, UPDATE ON ops.installation_secrets TO laganda_app;
--> statement-breakpoint
-- The values. `trial` and `previous` are the mail server's: one that is being
-- tried, and the one before the last change.
CREATE TABLE ops.secret_values (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name text NOT NULL CONSTRAINT secret_values_name CHECK (name ~ '^[A-Z][A-Z0-9_]{1,60}$'),
  slot text NOT NULL CONSTRAINT secret_values_slot CHECK (slot IN ('current', 'previous', 'trial')),
  -- v1.<data key>.<iv>.<ciphertext>.<tag>, bound to the name and this row's ID.
  sealed text NOT NULL CONSTRAINT secret_values_sealed CHECK (sealed LIKE 'v1.%'),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT secret_values_expiry CHECK ((slot = 'current') = (expires_at IS NULL)),
  -- Checked when a statement is done: the earlier and the present one change places in one.
  CONSTRAINT secret_values_unique UNIQUE (name, slot) DEFERRABLE INITIALLY IMMEDIATE
);
SELECT app.enable_updated_at('ops.secret_values');
ALTER TABLE ops.secret_values ENABLE ROW LEVEL SECURITY;
CREATE POLICY secrets_all ON ops.secret_values FOR ALL TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('secrets')))
  WITH CHECK ((SELECT app.is_system() OR app.has_operator_capability('secrets')));
GRANT SELECT, INSERT, UPDATE, DELETE ON ops.secret_values TO laganda_app;
--> statement-breakpoint
-- A trial message with a code through a new mail server. Gone after a day.
CREATE TABLE ops.mail_trials (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- Who asked, and gets the code.
  person_id uuid NOT NULL,
  -- The row in ops.secret_values that is tried; it goes before this one does.
  value_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'sending' CONSTRAINT mail_trials_state
    CHECK (state IN ('sending', 'sent', 'failed', 'used', 'replaced')),
  failure text CONSTRAINT mail_trials_failure CHECK (failure ~ '^[a-z_]{1,40}$'),
  -- A keyed hash; the key is not in the database.
  code_hash text,
  attempts int NOT NULL DEFAULT 0 CONSTRAINT mail_trials_attempts CHECK (attempts BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mail_trials_code CHECK (state <> 'sent' OR code_hash IS NOT NULL)
);
SELECT app.enable_updated_at('ops.mail_trials');
ALTER TABLE ops.mail_trials ENABLE ROW LEVEL SECURITY;
CREATE POLICY secrets_all ON ops.mail_trials FOR ALL TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('secrets')))
  WITH CHECK ((SELECT app.is_system() OR app.has_operator_capability('secrets')));
GRANT SELECT, INSERT, UPDATE, DELETE ON ops.mail_trials TO laganda_app;
--> statement-breakpoint
-- A change of mail server, which is two: the login service's and ours. Written
-- before the login service is touched, so that one that was interrupted is found
-- and taken back (ops:mail_switch_recover). At most one is open.
CREATE TABLE ops.mail_switches (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  target text NOT NULL CONSTRAINT mail_switches_target CHECK (target IN ('trial', 'previous', 'env')),
  state text NOT NULL DEFAULT 'started' CONSTRAINT mail_switches_state
    CHECK (state IN ('started', 'undoing', 'done', 'undone')),
  -- The login service's own ID of the settings it had before; null without a login service.
  login_before text,
  person_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX mail_switches_open ON ops.mail_switches ((true)) WHERE state IN ('started', 'undoing');
SELECT app.enable_updated_at('ops.mail_switches');
ALTER TABLE ops.mail_switches ENABLE ROW LEVEL SECURITY;
CREATE POLICY secrets_all ON ops.mail_switches FOR ALL TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('secrets')))
  WITH CHECK ((SELECT app.is_system() OR app.has_operator_capability('secrets')));
GRANT SELECT, INSERT, UPDATE, DELETE ON ops.mail_switches TO laganda_app;
