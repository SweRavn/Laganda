-- SPDX-License-Identifier: AGPL-3.0-only
-- Who may start a club is chosen in the operators' console (ADR 0018, as the
-- functions in ADR 0107). One row once somebody has chosen; no row, or `env`,
-- is as CLUB_CREATION in `.env` says; the age is the operators' alone, 18 until
-- they choose another. No club, and no person but the operator who chose.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE TABLE ops.club_creation (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  choice text NOT NULL DEFAULT 'env' CONSTRAINT club_creation_choice
    CHECK (choice IN ('env', 'open', 'approval', 'operators_only')),
  -- From what age: whoever starts a club answers for its members' data.
  minimum_age smallint NOT NULL DEFAULT 18 CONSTRAINT club_creation_minimum_age
    CHECK (minimum_age IN (13, 15, 16, 18)),
  -- As in ops.operator_actions: an ID only, read as the operator's short name.
  changed_by_person_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX club_creation_single ON ops.club_creation ((true));
SELECT app.enable_updated_at('ops.club_creation'),
  history.enable_history('ops.club_creation');
ALTER TABLE ops.club_creation ENABLE ROW LEVEL SECURITY;
CREATE POLICY clubs_read ON ops.club_creation FOR SELECT TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('clubs')));
CREATE POLICY clubs_insert ON ops.club_creation FOR INSERT TO laganda_app
  WITH CHECK ((SELECT app.has_operator_capability('clubs'))
    AND changed_by_person_id = (SELECT app.current_person_id()));
CREATE POLICY clubs_update ON ops.club_creation FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('clubs')))
  WITH CHECK ((SELECT app.has_operator_capability('clubs'))
    AND changed_by_person_id = (SELECT app.current_person_id()));
GRANT SELECT, INSERT, UPDATE ON ops.club_creation TO laganda_app;
