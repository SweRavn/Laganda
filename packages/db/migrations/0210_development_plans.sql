-- SPDX-License-Identifier: AGPL-3.0-only
-- A plan for one person's development (P3.41 part A, ADR 0103;
-- docs/dpia-development-plan.md). The club owns the plan, and few in it may
-- read it: the person, the guardians of somebody under 18, and the leaders of
-- the teams the person has chosen, as long as both switches are on. That is
-- asked at every request by app.development_plans_readable(), which the
-- policies of the tables use on top of the club's isolation, and by
-- developmentRights() in the API; a test compares them.
-- What is written is sealed. A leader's draft is read by its author alone.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

-- The club's switch (group_id null) and each team's. Off without a row.
CREATE TABLE public.development_plan_switches (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid,
  is_on boolean NOT NULL,
  -- Since when it is off: the plans are deleted 90 days later.
  off_since timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_plan_switches_unique UNIQUE NULLS NOT DISTINCT (club_id, group_id),
  CONSTRAINT development_plan_switches_off CHECK (is_on = (off_since IS NULL)),
  CONSTRAINT development_plan_switches_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE INDEX development_plan_switches_group_idx ON public.development_plan_switches (group_id)
  WHERE group_id IS NOT NULL;
--> statement-breakpoint

-- One for a person in a club. The conversation (part B) adds its chat here.
CREATE TABLE public.development_plans (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  person_id uuid NOT NULL REFERENCES public.people (id),
  status text DEFAULT 'open' NOT NULL
    CONSTRAINT development_plans_status CHECK (status IN ('open', 'ended')),
  ended_at timestamptz,
  -- The explicit consent, with the text that was shown: the person's own and
  -- a guardian's. Whose is needed follows from the age.
  person_yes_at timestamptz,
  person_yes_text integer,
  guardian_yes_at timestamptz,
  guardian_yes_text integer,
  guardian_yes_by_person_id uuid REFERENCES public.people (id),
  -- When everybody needed had said yes the first time.
  opened_at timestamptz,
  -- When the person was asked for a yes of their own.
  asked_at timestamptz,
  -- When something in it was last written.
  changed_at timestamptz DEFAULT now() NOT NULL,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_plans_person_unique UNIQUE (club_id, person_id),
  CONSTRAINT development_plans_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT development_plans_id_person_unique UNIQUE (id, person_id),
  CONSTRAINT development_plans_ended CHECK ((status = 'ended') = (ended_at IS NOT NULL)),
  CONSTRAINT development_plans_person_yes
    CHECK ((person_yes_at IS NULL) = (person_yes_text IS NULL)),
  CONSTRAINT development_plans_guardian_yes CHECK ((guardian_yes_at IS NULL) = (guardian_yes_text IS NULL)
    AND (guardian_yes_at IS NULL) = (guardian_yes_by_person_id IS NULL))
);
CREATE INDEX development_plans_person_idx ON public.development_plans (person_id);
CREATE INDEX development_plans_guardian_idx ON public.development_plans (guardian_yes_by_person_id)
  WHERE guardian_yes_by_person_id IS NOT NULL;
CREATE INDEX development_plans_ended_idx ON public.development_plans (ended_at)
  WHERE ended_at IS NOT NULL;
--> statement-breakpoint

-- The teams whose leaders read it. Chosen, never followed by itself: a row goes
-- when the person leaves the team (app.team_left).
CREATE TABLE public.development_plan_groups (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plan_id uuid NOT NULL,
  person_id uuid NOT NULL,
  group_id uuid NOT NULL,
  chosen_by_person_id uuid NOT NULL REFERENCES public.people (id),
  -- The leaders the person was shown, or has been told of since.
  known_leaders uuid[] DEFAULT '{}' NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_plan_groups_unique UNIQUE (plan_id, group_id),
  CONSTRAINT development_plan_groups_plan_fk FOREIGN KEY (plan_id, person_id)
    REFERENCES public.development_plans (id, person_id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT development_plan_groups_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE INDEX development_plan_groups_group_idx
  ON public.development_plan_groups (group_id, person_id);
CREATE INDEX development_plan_groups_person_idx ON public.development_plan_groups (person_id);
CREATE INDEX development_plan_groups_chosen_by_idx
  ON public.development_plan_groups (chosen_by_person_id);
--> statement-breakpoint

-- A leader's offer. The one who made it sees it for 30 days, the same whatever
-- was answered.
CREATE TABLE public.development_plan_offers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  offered_by_person_id uuid NOT NULL REFERENCES public.people (id),
  declined_at timestamptz,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_plan_offers_unique UNIQUE (group_id, person_id, offered_by_person_id),
  CONSTRAINT development_plan_offers_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE INDEX development_plan_offers_person_idx ON public.development_plan_offers (person_id);
CREATE INDEX development_plan_offers_by_idx
  ON public.development_plan_offers (offered_by_person_id, group_id);
CREATE INDEX development_plan_offers_created_idx ON public.development_plan_offers (created_at);
--> statement-breakpoint

CREATE TABLE public.development_goals (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plan_id uuid NOT NULL,
  status text NOT NULL CONSTRAINT development_goals_status
    CHECK (status IN ('proposed', 'active', 'reached', 'closed')),
  -- What one wants and how it is practised, as JSON. AAD `development_goals:<id>`.
  sealed text NOT NULL,
  -- When its words were last written: kept three years from then.
  written_at timestamptz DEFAULT now() NOT NULL,
  proposed_by_person_id uuid NOT NULL REFERENCES public.people (id),
  proposed_as text NOT NULL CONSTRAINT development_goals_proposed_as
    CHECK (proposed_as IN ('person', 'guardian', 'leader')),
  -- Somebody else than the one who proposed it has changed the words. Never
  -- cleared: they are not ascribed to who did not write them.
  reworded boolean DEFAULT false NOT NULL,
  agreed_by_person_id uuid REFERENCES public.people (id),
  agreed_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_goals_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT development_goals_agreed CHECK (status = 'proposed' OR agreed_at IS NOT NULL),
  CONSTRAINT development_goals_closed CHECK ((status IN ('reached', 'closed')) = (closed_at IS NOT NULL)),
  CONSTRAINT development_goals_plan_fk FOREIGN KEY (club_id, plan_id)
    REFERENCES public.development_plans (club_id, id) ON DELETE CASCADE
);
CREATE INDEX development_goals_plan_idx ON public.development_goals (club_id, plan_id, id);
CREATE INDEX development_goals_written_idx ON public.development_goals (written_at);
CREATE INDEX development_goals_proposed_by_idx ON public.development_goals (proposed_by_person_id);

-- Under a goal: an exercise of the training library, as it was then (no foreign
-- key: it may be a shared one), or one of the person's own programmes.
CREATE TABLE public.development_goal_items (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plan_id uuid NOT NULL,
  goal_id uuid NOT NULL,
  position integer NOT NULL,
  training_version_id uuid,
  programme_id uuid REFERENCES public.training_programmes (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_goal_items_one CHECK (num_nonnulls(training_version_id, programme_id) = 1),
  CONSTRAINT development_goal_items_goal_fk FOREIGN KEY (club_id, goal_id)
    REFERENCES public.development_goals (club_id, id) ON DELETE CASCADE,
  CONSTRAINT development_goal_items_plan_fk FOREIGN KEY (club_id, plan_id)
    REFERENCES public.development_plans (club_id, id) ON DELETE CASCADE
);
CREATE INDEX development_goal_items_goal_idx ON public.development_goal_items (club_id, goal_id);
CREATE INDEX development_goal_items_plan_idx ON public.development_goal_items (club_id, plan_id);
CREATE INDEX development_goal_items_programme_idx ON public.development_goal_items (programme_id)
  WHERE programme_id IS NOT NULL;
--> statement-breakpoint

-- How it goes, by the person, a guardian of a child under 13 or a leader. The
-- writer may change it for a day (asked by the API and by a trigger).
CREATE TABLE public.development_followups (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plan_id uuid NOT NULL,
  goal_id uuid,
  author_person_id uuid NOT NULL REFERENCES public.people (id),
  written_as text NOT NULL CONSTRAINT development_followups_written_as
    CHECK (written_as IN ('person', 'guardian', 'leader')),
  day date NOT NULL,
  -- AAD `development_followups:<id>`.
  sealed text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_followups_plan_fk FOREIGN KEY (club_id, plan_id)
    REFERENCES public.development_plans (club_id, id) ON DELETE CASCADE,
  CONSTRAINT development_followups_goal_fk FOREIGN KEY (club_id, goal_id)
    REFERENCES public.development_goals (club_id, id) ON DELETE SET NULL (goal_id)
);
CREATE INDEX development_followups_plan_idx
  ON public.development_followups (club_id, plan_id, id DESC);
CREATE INDEX development_followups_goal_idx ON public.development_followups (club_id, goal_id)
  WHERE goal_id IS NOT NULL;
CREATE INDEX development_followups_created_idx ON public.development_followups (created_at);
CREATE INDEX development_followups_author_idx ON public.development_followups (author_person_id);

-- A leader's draft: one for each plan and writer, 14 days from the first word.
CREATE TABLE public.development_drafts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plan_id uuid NOT NULL,
  author_person_id uuid NOT NULL REFERENCES public.people (id),
  goal_id uuid,
  -- AAD `development_drafts:<id>`.
  sealed text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_drafts_unique UNIQUE (plan_id, author_person_id),
  CONSTRAINT development_drafts_plan_fk FOREIGN KEY (club_id, plan_id)
    REFERENCES public.development_plans (club_id, id) ON DELETE CASCADE,
  CONSTRAINT development_drafts_goal_fk FOREIGN KEY (club_id, goal_id)
    REFERENCES public.development_goals (club_id, id) ON DELETE SET NULL (goal_id)
);
CREATE INDEX development_drafts_plan_idx ON public.development_drafts (club_id, plan_id);
CREATE INDEX development_drafts_goal_idx ON public.development_drafts (club_id, goal_id)
  WHERE goal_id IS NOT NULL;
CREATE INDEX development_drafts_author_idx ON public.development_drafts (author_person_id);
CREATE INDEX development_drafts_created_idx ON public.development_drafts (created_at);
--> statement-breakpoint

SELECT app.enable_tenant_rls(t), app.enable_updated_at(t)
FROM unnest(ARRAY['public.development_plan_switches', 'public.development_plans',
  'public.development_plan_groups', 'public.development_plan_offers', 'public.development_goals',
  'public.development_goal_items', 'public.development_followups',
  'public.development_drafts']::regclass[]) t;
SELECT history.enable_history('public.development_plan_switches'),
  history.enable_history('public.development_plans',
    redact => ARRAY['person_id', 'person_yes_at', 'person_yes_text', 'guardian_yes_at',
      'guardian_yes_text', 'guardian_yes_by_person_id', 'opened_at', 'asked_at', 'merged_from']),
  history.enable_history('public.development_plan_groups',
    redact => ARRAY['person_id', 'group_id', 'chosen_by_person_id', 'known_leaders']),
  history.enable_history('public.development_plan_offers',
    redact => ARRAY['person_id', 'group_id', 'offered_by_person_id', 'declined_at', 'merged_from']),
  history.enable_history('public.development_goals',
    redact => ARRAY['sealed', 'proposed_by_person_id', 'agreed_by_person_id']),
  history.enable_history('public.development_goal_items',
    redact => ARRAY['training_version_id', 'programme_id']),
  history.enable_history('public.development_followups',
    redact => ARRAY['author_person_id', 'day', 'sealed']),
  history.enable_history('public.development_drafts',
    redact => ARRAY['author_person_id', 'sealed']);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.development_plan_switches, public.development_plans,
  public.development_plan_groups, public.development_plan_offers, public.development_goals,
  public.development_goal_items, public.development_followups, public.development_drafts
  TO laganda_app;
GRANT SELECT, DELETE ON public.development_plan_switches, public.development_plans,
  public.development_plan_groups, public.development_plan_offers, public.development_goals,
  public.development_goal_items, public.development_followups, public.development_drafts
  TO laganda_retention;
--> statement-breakpoint

-- For the functions below (as in migrations 0187 and 0207).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['development_plan_switches', 'development_plans', 'development_plan_groups',
      'development_plan_offers', 'development_goals', 'development_followups', 'development_drafts'] LOOP
    EXECUTE format('CREATE POLICY training_lookup ON public.%I TO laganda_owner
      USING (app.setting(''app.lookup'') = ''training'')
      WITH CHECK (app.setting(''app.lookup'') = ''training'')', t);
  END LOOP;
END
$$;
CREATE POLICY training_lookup ON public.club_memberships FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
--> statement-breakpoint

-- Parts of the functions below. -----------------------------------------------------

-- Oneself, and those one is a parent or legal guardian of while they are under
-- 18. Unlike app.training_people(): also a ward without a birth date, who may be
-- a child. The guardian reads, and nothing is agreed.
CREATE FUNCTION app.development_people() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN app.current_person_id() IS NULL THEN '{}'::uuid[]
    ELSE array_prepend(app.current_person_id(), ARRAY(
      SELECT p.id FROM public.guardianships g JOIN public.people p ON p.id = g.ward_person_id
      WHERE g.guardian_person_id = app.current_person_id()
        AND g.status = 'active' AND g.valid_to IS NULL
        AND g.kind IN ('parent', 'legal_guardian')
        AND (p.birth_date IS NULL OR extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
          p.birth_date::timestamp)) < app.adult_age(NULL))))
  END
$$;

-- Everybody whose yes is needed has given it: developmentPlanWaitsFor(). Never
-- without a birth date: nobody knows then whose yes is needed.
CREATE FUNCTION app.development_plan_agreed(p_birth date, p_person_yes boolean, p_guardian_yes boolean)
  RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_birth IS NOT NULL AND (a.years < 13 OR p_person_yes) AND (a.years >= 16 OR p_guardian_yes)
  FROM (SELECT extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
    p_birth::timestamp)) AS years) a
$$;

CREATE FUNCTION app.development_plans_on(p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.development_plan_switches s
    WHERE s.club_id = p_club AND s.group_id IS NULL AND s.is_on)
$$;

-- The team uses plans now: its club; null when it does not.
CREATE FUNCTION app.development_team_club(p_group uuid) RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.club_id FROM public.groups g
  WHERE g.id = p_group AND g.archived_at IS NULL
    AND g.kind IN ('team', 'training_group', 'age_group', 'other')
    AND app.development_plans_on(g.club_id)
    AND EXISTS (SELECT 1 FROM public.development_plan_switches s
      WHERE s.club_id = g.club_id AND s.group_id = g.id AND s.is_on)
$$;

-- Those whose role in this very group leads plans. Not those of the club, of a
-- section above, or who own the group.
CREATE FUNCTION app.development_plan_leaders(p_group uuid) RETURNS uuid[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT DISTINCT gm.person_id FROM public.group_memberships gm
    WHERE gm.group_id = p_group AND gm.valid_to IS NULL
      AND gm.role_id = ANY (ARRAY(SELECT rp.role_id FROM public.role_permissions rp
        WHERE rp.permission = 'group.development_plans.lead'
          AND rp.club_id = (SELECT g.club_id FROM public.groups g WHERE g.id = p_group)))
    ORDER BY gm.person_id)
$$;

CREATE FUNCTION app.participates_in(p_person uuid, p_group uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.group_memberships gm WHERE gm.group_id = p_group
    AND gm.person_id = p_person AND gm.valid_to IS NULL AND gm.participates)
$$;
--> statement-breakpoint

-- Who reads what: the rule. -----------------------------------------------------------

-- The plans the caller reads now: their own, those of their children under 18,
-- and as a leader the open ones of the teams they lead themselves.
CREATE FUNCTION app.development_plans_readable() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_plans uuid[];
BEGIN
  IF v_me IS NULL THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  v_plans := ARRAY(
    SELECT p.id FROM public.development_plans p
    WHERE p.person_id = ANY (app.development_people())
    UNION
    SELECT p.id FROM (SELECT DISTINCT gm.group_id AS gid FROM public.group_memberships gm
      JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
        AND rp.permission = 'group.development_plans.lead'
      WHERE gm.person_id = v_me AND gm.valid_to IS NULL) led
    JOIN public.development_plan_groups pg ON pg.group_id = led.gid AND pg.person_id <> v_me
    JOIN public.group_memberships own ON own.group_id = led.gid AND own.person_id = pg.person_id
      AND own.valid_to IS NULL AND own.participates
    JOIN public.development_plans p ON p.id = pg.plan_id AND p.status = 'open'
    JOIN public.people pe ON pe.id = p.person_id
    WHERE app.development_team_club(led.gid) IS NOT NULL
      AND app.development_plan_agreed(pe.birth_date, p.person_yes_at IS NOT NULL,
        p.guardian_yes_at IS NOT NULL));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_plans;
END
$$;

-- Everybody who reads a plan now, and as what: for those who read it ("who
-- reads this"), and for the worker.
CREATE FUNCTION app.development_plan_audience(p_plan uuid)
  RETURNS TABLE (person_id uuid, reads_as text, group_id uuid)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT (app.is_system() OR p_plan = ANY (app.development_plans_readable())) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    WITH plan AS MATERIALIZED (
      SELECT p.id, p.person_id AS who, pe.birth_date AS born, p.status = 'open'
        AND app.development_plan_agreed(pe.birth_date, p.person_yes_at IS NOT NULL,
          p.guardian_yes_at IS NOT NULL) AS open
      FROM public.development_plans p JOIN public.people pe ON pe.id = p.person_id
      WHERE p.id = p_plan)
    SELECT plan.who, 'person', NULL::uuid FROM plan
    UNION ALL
    SELECT g.guardian_person_id, 'guardian', NULL FROM plan
    JOIN public.guardianships g ON g.ward_person_id = plan.who AND g.status = 'active'
      AND g.valid_to IS NULL AND g.kind IN ('parent', 'legal_guardian')
    WHERE plan.born IS NULL OR extract(year FROM age(
      (now() AT TIME ZONE 'UTC')::date::timestamp, plan.born::timestamp)) < app.adult_age(NULL)
    UNION ALL
    SELECT l.id, 'leader', pg.group_id FROM plan
    JOIN public.development_plan_groups pg ON pg.plan_id = plan.id
    CROSS JOIN LATERAL unnest(app.development_plan_leaders(pg.group_id)) AS l (id)
    WHERE plan.open AND l.id <> plan.who AND app.development_team_club(pg.group_id) IS NOT NULL
      AND app.participates_in(plan.who, pg.group_id);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- What the API's own rule asks about a plan; for its loader only.
CREATE FUNCTION app.development_plan_facts(p_plan uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_facts jsonb;
BEGIN
  IF NOT app.is_system() THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT jsonb_build_object('clubId', p.club_id, 'personId', p.person_id, 'birthDate', pe.birth_date,
    'ended', p.status = 'ended', 'personYes', p.person_yes_at IS NOT NULL,
    'guardianYes', p.guardian_yes_at IS NOT NULL, 'closed', app.development_plan_closed(p),
    'guardianIds', ARRAY(SELECT g.guardian_person_id FROM public.guardianships g
      WHERE g.ward_person_id = p.person_id AND g.status = 'active' AND g.valid_to IS NULL
        AND g.kind IN ('parent', 'legal_guardian')),
    'teams', coalesce((SELECT jsonb_agg(jsonb_build_object('groupId', pg.group_id,
        'on', app.development_team_club(pg.group_id) IS NOT NULL,
        'participates', app.participates_in(p.person_id, pg.group_id)))
      FROM public.development_plan_groups pg WHERE pg.plan_id = p.id), '[]'::jsonb))
  INTO v_facts
  FROM public.development_plans p JOIN public.people pe ON pe.id = p.person_id WHERE p.id = p_plan;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_facts;
END
$$;

-- The teams that somebody, oneself or a child under 18, may choose: those they
-- take part in that use plans, with their leaders.
CREATE FUNCTION app.development_teams(p_person uuid)
  RETURNS TABLE (club_id uuid, club_name text, group_id uuid, group_name text, leader_ids uuid[])
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT p_person = ANY (app.development_people()) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT k.id, k.name, g.id, g.name, app.development_plan_leaders(g.id)
    FROM (SELECT DISTINCT gm.group_id AS gid FROM public.group_memberships gm
      WHERE gm.person_id = p_person AND gm.valid_to IS NULL AND gm.participates) m
    JOIN public.groups g ON g.id = m.gid AND app.development_team_club(g.id) IS NOT NULL
    JOIN public.clubs k ON k.id = g.club_id
    ORDER BY k.name, k.id, g.name, g.id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- When a plan that is ended or turned off is deleted; null: it is neither. Also
-- one that nobody has completed the yes of.
CREATE FUNCTION app.development_plan_deleted_at(p public.development_plans) RETURNS timestamptz
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(
    p.ended_at + interval '30 days',
    CASE WHEN p.opened_at IS NULL THEN p.created_at + interval '30 days' END,
    (SELECT s.off_since + interval '90 days' FROM public.development_plan_switches s
      WHERE s.club_id = p.club_id AND s.group_id IS NULL),
    -- Every team it is with has turned it off: from the last of them.
    (SELECT CASE WHEN bool_and(s.off_since IS NOT NULL) THEN max(s.off_since) + interval '90 days' END
      FROM public.development_plan_groups pg
      JOIN public.development_plan_switches s ON s.club_id = pg.club_id AND s.group_id = pg.group_id
      WHERE pg.plan_id = p.id))
$$;

-- Nothing can be written in it: ended, or turned off by the club or by every
-- team it is with. One that is with no team goes on: it is the person's.
CREATE FUNCTION app.development_plan_closed(p public.development_plans) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.status = 'ended' OR NOT app.development_plans_on(p.club_id)
    OR coalesce((SELECT bool_and(NOT s.is_on) FROM public.development_plan_groups pg
      JOIN public.development_plan_switches s ON s.club_id = pg.club_id AND s.group_id = pg.group_id
      WHERE pg.plan_id = p.id), false)
$$;

-- The plans of oneself or of a child under 18, in every club.
CREATE FUNCTION app.development_plans_of(p_person uuid)
  RETURNS TABLE (plan_id uuid, club_id uuid, club_name text, ended boolean, person_yes boolean,
    guardian_yes boolean, closed boolean, deleted_at timestamptz, group_ids uuid[])
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT p_person = ANY (app.development_people()) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT p.id, k.id, k.name, p.status = 'ended', p.person_yes_at IS NOT NULL,
      p.guardian_yes_at IS NOT NULL, app.development_plan_closed(p),
      app.development_plan_deleted_at(p),
      ARRAY(SELECT pg.group_id FROM public.development_plan_groups pg WHERE pg.plan_id = p.id)
    FROM public.development_plans p JOIN public.clubs k ON k.id = p.club_id
    WHERE p.person_id = p_person ORDER BY k.name, k.id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The plans a team has, for those who lead them there: never one that waits
-- for a yes, or that they only read as a parent.
CREATE FUNCTION app.team_development_plans(p_group uuid, p_after uuid, p_limit integer)
  RETURNS TABLE (plan_id uuid, person_id uuid, changed_at timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  IF v_me = ANY (app.development_plan_leaders(p_group))
    AND app.development_team_club(p_group) IS NOT NULL THEN
    RETURN QUERY
      SELECT p.id, p.person_id, p.changed_at FROM public.development_plan_groups pg
      JOIN public.development_plans p ON p.id = pg.plan_id AND p.status = 'open'
      JOIN public.people pe ON pe.id = p.person_id
      WHERE pg.group_id = p_group AND pg.person_id <> v_me AND (p_after IS NULL OR p.id > p_after)
        AND app.participates_in(p.person_id, p_group)
        AND app.development_plan_agreed(pe.birth_date, p.person_yes_at IS NOT NULL,
          p.guardian_yes_at IS NOT NULL)
      ORDER BY p.id LIMIT p_limit;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- An offer by a leader of the team to somebody who takes part in it. `offered`:
-- whether it could be made. `tell`: the offer the person is to be told of;
-- null when they have been offered it already, or somebody has said no, or
-- ended a plan, within 30 days. The leader is not told that.
CREATE FUNCTION app.offer_development_plan(p_group uuid, p_person uuid)
  RETURNS TABLE (offered boolean, tell uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_club uuid;
  v_quiet boolean;
  v_offer uuid;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  v_club := app.development_team_club(p_group);
  IF v_club = app.current_club_id() AND v_me = ANY (app.development_plan_leaders(p_group))
    AND p_person <> v_me AND app.participates_in(p_person, p_group) THEN
    v_quiet := EXISTS (SELECT 1 FROM public.development_plan_offers o
        WHERE o.group_id = p_group AND o.person_id = p_person
          AND o.declined_at > now() - interval '30 days')
      OR EXISTS (SELECT 1 FROM public.development_plans p WHERE p.club_id = v_club
        AND p.person_id = p_person AND p.status = 'ended');
    INSERT INTO public.development_plan_offers
      (club_id, group_id, person_id, offered_by_person_id, declined_at)
    VALUES (v_club, p_group, p_person, v_me, CASE WHEN v_quiet THEN now() END)
    ON CONFLICT (group_id, person_id, offered_by_person_id) DO NOTHING
    RETURNING id INTO v_offer;
    offered := true;
    tell := CASE WHEN NOT v_quiet THEN v_offer END;
  ELSE
    offered := false;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NEXT;
END
$$;
--> statement-breakpoint

-- For the worker. -------------------------------------------------------------------------

-- Leaders the person has not been told of yet (of a club, or all), who are then
-- known. Whoever stops leading is forgotten, and new if they come back.
CREATE FUNCTION app.new_development_plan_leaders(p_club uuid DEFAULT NULL)
  RETURNS TABLE (plan_id uuid, club_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    WITH teams AS MATERIALIZED (
      SELECT g.id AS gid, app.development_plan_leaders(g.id) AS leads
      FROM (SELECT DISTINCT pg.group_id AS id FROM public.development_plan_groups pg
        WHERE p_club IS NULL OR pg.club_id = p_club) g
      WHERE app.development_team_club(g.id) IS NOT NULL
    ), before AS MATERIALIZED (
      SELECT pg.id AS row_id, t.leads, ARRAY(SELECT unnest(t.leads)
        EXCEPT SELECT unnest(pg.known_leaders || pg.person_id)) AS new_ones
      FROM teams t JOIN public.development_plan_groups pg ON pg.group_id = t.gid
      WHERE pg.known_leaders <> t.leads FOR UPDATE OF pg
    ), told AS (
      UPDATE public.development_plan_groups pg SET known_leaders = b.leads
      FROM before b WHERE pg.id = b.row_id
      RETURNING pg.plan_id AS pid, pg.club_id AS cid, b.new_ones
    )
    SELECT DISTINCT told.pid, told.cid FROM told
    JOIN public.development_plans p ON p.id = told.pid AND p.status = 'open'
    WHERE cardinality(told.new_ones) > 0;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- Plans of those who have turned 13 and are to say yes themselves, once.
CREATE FUNCTION app.development_plans_to_ask() RETURNS TABLE (plan_id uuid, club_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    UPDATE public.development_plans p SET asked_at = now() FROM public.people pe
    WHERE p.status = 'open' AND p.person_yes_at IS NULL AND p.asked_at IS NULL
      AND pe.id = p.person_id AND extract(year FROM age(
        (now() AT TIME ZONE 'UTC')::date::timestamp, pe.birth_date::timestamp)) >= 13
      AND app.development_plans_on(p.club_id)
    RETURNING p.id, p.club_id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- Daily: what the retention periods end (docs/gdpr.md). How many rows went.
CREATE FUNCTION app.clean_up_development_plans() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_rows integer;
  v_total integer := 0;
BEGIN
  IF NOT app.is_system() THEN
    RETURN 0;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  DELETE FROM public.development_plan_offers o WHERE o.created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.development_drafts d WHERE d.created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- Ended, turned off, or never begun; and 12 months after the person left.
  DELETE FROM public.development_plans p
  WHERE app.development_plan_deleted_at(p) < now()
    OR (NOT EXISTS (SELECT 1 FROM public.club_memberships cm
        WHERE cm.club_id = p.club_id AND cm.person_id = p.person_id AND cm.valid_to IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.group_memberships gm
        WHERE gm.club_id = p.club_id AND gm.person_id = p.person_id AND gm.valid_to IS NULL)
      AND greatest(p.created_at,
        (SELECT max(cm.valid_to) FROM public.club_memberships cm
          WHERE cm.club_id = p.club_id AND cm.person_id = p.person_id),
        (SELECT max(gm.valid_to) FROM public.group_memberships gm
          WHERE gm.club_id = p.club_id AND gm.person_id = p.person_id)) < now() - interval '12 months');
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- Nothing written is kept longer than three years.
  DELETE FROM public.development_followups f WHERE f.created_at < now() - interval '3 years';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.development_goals g WHERE g.written_at < now() - interval '3 years';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_total;
END
$$;
--> statement-breakpoint

-- A follow-up stays as it was: a day after it was written nobody changes it.
CREATE FUNCTION app.development_followup_kept() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.sealed IS DISTINCT FROM OLD.sealed AND OLD.created_at < now() - interval '1 day' THEN
    RAISE EXCEPTION 'a follow-up is not changed after a day' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER development_followup_kept BEFORE UPDATE ON public.development_followups
  FOR EACH ROW EXECUTE FUNCTION app.development_followup_kept();

-- Whoever leaves a team also takes the plan out of it; back again, they choose
-- anew (migration 0207).
CREATE OR REPLACE FUNCTION app.team_left() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  IF NOT app.participates_in(OLD.person_id, OLD.group_id) THEN
    DELETE FROM public.workout_shares s
    WHERE s.group_id = OLD.group_id AND s.person_id = OLD.person_id;
    DELETE FROM public.development_plan_groups pg
    WHERE pg.group_id = OLD.group_id AND pg.person_id = OLD.person_id;
    DELETE FROM public.development_plan_offers o
    WHERE o.group_id = OLD.group_id AND o.person_id = OLD.person_id;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NULL;
END
$$;

-- A merge moves the plan and the offers, before the club that merges could see
-- that they are there. One in a club where the person kept has a plan stays
-- with the duplicate, and goes with it.
CREATE FUNCTION app.move_development_plans_at_merge() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  IF NEW.merged_into_person_id IS NOT NULL THEN
    UPDATE public.development_plans p SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE p.person_id = NEW.id AND NOT EXISTS (SELECT 1 FROM public.development_plans k
      WHERE k.person_id = NEW.merged_into_person_id AND k.club_id = p.club_id);
    UPDATE public.development_plan_offers o SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE o.person_id = NEW.id AND NOT EXISTS (SELECT 1 FROM public.development_plan_offers k
      WHERE k.person_id = NEW.merged_into_person_id AND k.group_id = o.group_id
        AND k.offered_by_person_id = o.offered_by_person_id);
  ELSE
    UPDATE public.development_plans SET person_id = NEW.id, merged_from = NULL
    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;
    UPDATE public.development_plan_offers SET person_id = NEW.id, merged_from = NULL
    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NULL;
END
$$;
CREATE TRIGGER move_development_plans_at_merge AFTER UPDATE OF merged_into_person_id ON public.people
  FOR EACH ROW WHEN (OLD.merged_into_person_id IS DISTINCT FROM NEW.merged_into_person_id)
  EXECUTE FUNCTION app.move_development_plans_at_merge();
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.development_people(), app.development_plan_agreed(date, boolean, boolean),
  app.development_plans_on(uuid), app.development_team_club(uuid), app.development_plan_leaders(uuid),
  app.participates_in(uuid, uuid), app.development_plans_readable(),
  app.development_plan_audience(uuid), app.development_plan_facts(uuid), app.development_teams(uuid),
  app.development_plan_deleted_at(public.development_plans),
  app.development_plan_closed(public.development_plans), app.development_plans_of(uuid),
  app.offer_development_plan(uuid, uuid), app.team_development_plans(uuid, uuid, integer),
  app.new_development_plan_leaders(uuid), app.development_plans_to_ask(),
  app.clean_up_development_plans(), app.development_followup_kept(),
  app.move_development_plans_at_merge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.development_people(), app.development_plan_agreed(date, boolean, boolean),
  app.development_plans_on(uuid), app.development_plans_readable(),
  app.development_plan_audience(uuid), app.development_plan_facts(uuid), app.development_teams(uuid),
  app.development_plan_deleted_at(public.development_plans),
  app.development_plan_closed(public.development_plans), app.development_plans_of(uuid),
  app.offer_development_plan(uuid, uuid), app.team_development_plans(uuid, uuid, integer),
  app.new_development_plan_leaders(uuid), app.development_plans_to_ask(),
  app.clean_up_development_plans() TO laganda_app;
--> statement-breakpoint

-- The policies. In the club's own transactions `tenant_isolation` lets in a
-- member's request; `readers` then leaves only what the caller may read.
CREATE POLICY own_read ON public.development_plans FOR SELECT TO laganda_app
  USING (person_id = ANY ((SELECT app.development_people())::uuid[]));
CREATE POLICY system_read ON public.development_plans FOR SELECT TO laganda_app USING (app.is_system());
CREATE POLICY readers ON public.development_plans AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (app.is_system() OR id = ANY ((SELECT app.development_plans_readable())::uuid[]));
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['development_plan_groups', 'development_goals', 'development_goal_items',
      'development_followups'] LOOP
    EXECUTE format('CREATE POLICY readers ON public.%I AS RESTRICTIVE FOR SELECT TO laganda_app
      USING (app.is_system() OR plan_id = ANY ((SELECT app.development_plans_readable())::uuid[]))', t);
  END LOOP;
END
$$;
-- A job reads what it exports or tells of, a draft excepted.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['development_plan_groups', 'development_goals', 'development_goal_items',
      'development_followups'] LOOP
    EXECUTE format('CREATE POLICY system_read ON public.%I FOR SELECT TO laganda_app
      USING (app.is_system())', t);
  END LOOP;
END
$$;
CREATE POLICY own_read ON public.development_plan_groups FOR SELECT TO laganda_app
  USING (person_id = ANY ((SELECT app.development_people())::uuid[]));
-- Nobody but the writer, not even a job.
CREATE POLICY readers ON public.development_drafts AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (author_person_id = (SELECT app.current_person_id())
    AND plan_id = ANY ((SELECT app.development_plans_readable())::uuid[]));
-- An offer: whoever made it, the person and the guardians.
CREATE POLICY own_read ON public.development_plan_offers FOR SELECT TO laganda_app
  USING (person_id = ANY ((SELECT app.development_people())::uuid[]));
CREATE POLICY system_read ON public.development_plan_offers FOR SELECT TO laganda_app
  USING (app.is_system());
CREATE POLICY readers ON public.development_plan_offers AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (app.is_system() OR offered_by_person_id = (SELECT app.current_person_id())
    OR person_id = ANY ((SELECT app.development_people())::uuid[]));
CREATE POLICY system_read ON public.development_plan_switches FOR SELECT TO laganda_app
  USING (app.is_system());
--> statement-breakpoint

-- The permission: held from the start by the roles that lead a team, and by
-- nobody through the club. Clubs change it as any role's.
DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.builtin_role_template()'::regprocedure);
  v_end CONSTANT text := E'\n  ) AS t (template_key, scope, permission)';
BEGIN
  IF strpos(v_definition, v_end) = 0 THEN
    RAISE EXCEPTION 'app.builtin_role_template() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_end,
    (SELECT string_agg(E',\n    (''' || r || ''', ''group'', ''group.development_plans.lead'')', '')
      FROM unnest(ARRAY['head_coach', 'assistant_coach', 'team_manager']) r) || v_end);
END
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'group.development_plans.lead'
ON CONFLICT (club_type_role_id, permission) DO NOTHING;

DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    WITH added AS (
      INSERT INTO public.role_permissions (club_id, role_id, permission)
      SELECT v_club, r.id, t.permission
      FROM app.builtin_role_template() t
      JOIN public.roles r ON r.club_id = v_club AND r.scope = t.scope AND r.template_key = t.template_key
      WHERE t.permission = 'group.development_plans.lead'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- Erasure: the plan with everything in it, offers to and from the person, their
-- drafts, and what the history says of them. What a leader wrote in somebody
-- else's plan is that person's too, and stays, by "Deleted user".
CREATE FUNCTION privacy.erase_person_development_plans(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_plans uuid[] := ARRAY(SELECT id FROM public.development_plans WHERE person_id = p_person_id);
  v_table text;
  v_gone uuid[];
  v_changed boolean := false;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['development_drafts', 'development_followups',
      'development_goal_items', 'development_goals', 'development_plan_groups', 'development_plans',
      'development_plan_offers'] LOOP
    EXECUTE format('WITH gone AS (DELETE FROM public.%I WHERE %s RETURNING id)
      SELECT coalesce(array_agg(id), ''{}'') FROM gone', v_table, CASE v_table
        WHEN 'development_drafts' THEN 'plan_id = ANY ($1) OR author_person_id = $2'
        WHEN 'development_plans' THEN 'id = ANY ($1)'
        WHEN 'development_plan_offers' THEN 'person_id = $2 OR offered_by_person_id = $2'
        ELSE 'plan_id = ANY ($1)' END) INTO v_gone USING v_plans, p_person_id;
    CONTINUE WHEN cardinality(v_gone) = 0;
    v_changed := true;
    DELETE FROM history.record_changes
    WHERE table_name = 'public.' || v_table AND record_id = ANY (v_gone);
  END LOOP;
  RETURN v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_development_plans(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_development_plans(uuid) TO laganda_retention;
--> statement-breakpoint
DO $$
DECLARE
  v_definition text := pg_get_functiondef('privacy.erase_person(uuid, text, boolean)'::regprocedure);
  v_before CONSTANT text := E'\n  -- "Download my data" requests (P1.8b)';
BEGIN
  IF strpos(v_definition, v_before) = 0 THEN
    RAISE EXCEPTION 'privacy.erase_person() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_before,
    E'\n  -- The plan for their development (P3.41, ADR 0103).'
    || E'\n  v_changed := privacy.erase_person_development_plans(p_person_id) OR v_changed;\n' || v_before);
END
$$;
