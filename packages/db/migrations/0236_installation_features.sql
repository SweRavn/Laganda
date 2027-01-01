-- SPDX-License-Identifier: AGPL-3.0-only
-- The installation's functions are turned on and off in the operators' console
-- (P3.46, ADR 0107). A row per function somebody has chosen something for; no
-- row, or `env`, is as FEATURE_* in `.env` says. Which functions there are is
-- the code's to know. No club, and no person but the operator who chose.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.platform_operator_capabilities
  DROP CONSTRAINT platform_operator_capabilities_capability,
  ADD CONSTRAINT platform_operator_capabilities_capability CHECK (capability IN
    ('support', 'clubs', 'billing', 'messages', 'maintenance', 'operators', 'forum', 'features')) NOT VALID;
ALTER TABLE public.platform_operator_capabilities
  VALIDATE CONSTRAINT platform_operator_capabilities_capability;
--> statement-breakpoint
-- To those who may do everything today, and to nobody else.
INSERT INTO public.platform_operator_capabilities (person_id, capability)
SELECT o.person_id, 'features'
FROM public.platform_operators o
WHERE o.valid_to IS NULL AND NOT o.volunteer AND (
  SELECT count(DISTINCT c.capability) FROM public.platform_operator_capabilities c
  WHERE c.person_id = o.person_id AND c.valid_to IS NULL
    AND c.capability IN ('support', 'clubs', 'billing', 'messages', 'maintenance', 'operators', 'forum')
) = 7;
--> statement-breakpoint
CREATE TABLE ops.installation_features (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  feature text NOT NULL CONSTRAINT installation_features_feature CHECK (feature ~ '^[a-z][a-z_]{1,40}$'),
  choice text NOT NULL CONSTRAINT installation_features_choice CHECK (choice IN ('env', 'on', 'off')),
  -- As in ops.operator_actions: an ID only, read as the operator's short name.
  changed_by_person_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT installation_features_unique UNIQUE (feature)
);
SELECT app.enable_updated_at('ops.installation_features'),
  history.enable_history('ops.installation_features');
ALTER TABLE ops.installation_features ENABLE ROW LEVEL SECURITY;
CREATE POLICY features_read ON ops.installation_features FOR SELECT TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('features')));
CREATE POLICY features_insert ON ops.installation_features FOR INSERT TO laganda_app
  WITH CHECK ((SELECT app.has_operator_capability('features'))
    AND changed_by_person_id = (SELECT app.current_person_id()));
CREATE POLICY features_update ON ops.installation_features FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('features')))
  WITH CHECK ((SELECT app.has_operator_capability('features'))
    AND changed_by_person_id = (SELECT app.current_person_id()));
GRANT SELECT, INSERT, UPDATE ON ops.installation_features TO laganda_app;
