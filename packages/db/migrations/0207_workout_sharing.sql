-- SPDX-License-Identifier: AGPL-3.0-only
-- Sharing one's workouts with the leaders of a team (P3.25 part D, ADR 0082;
-- docs/dpia-my-training.md, section 13). The shares, the choices for one
-- workout and the comments are the person's, as the workouts are: no policy
-- lets a leader into them. A leader reads through app.shared_workouts(), which
-- asks everything again at every request and answers with what is shared and
-- nothing about the rest. The club's own: its switch, the tips its leaders
-- write and the reports about comments.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

-- The club's switch, off without a row.
CREATE TABLE public.club_training_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  sharing_on boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_training_settings_club_unique UNIQUE (club_id)
);
--> statement-breakpoint

-- What a person shares with a team. No row: nothing. It is a consent of its
-- own: which text was shown, who said yes and when.
CREATE TABLE public.workout_shares (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  -- Only those chosen one at a time, or all of them.
  scope text NOT NULL CONSTRAINT workout_shares_scope CHECK (scope IN ('chosen', 'all')),
  kinds text[] NOT NULL CONSTRAINT workout_shares_kinds CHECK (
    'basic' = ANY (kinds)
    AND kinds <@ ARRAY['basic', 'splits', 'sets', 'exercise_names', 'pulse', 'feeling']),
  -- With "all": the workouts from then on. Null: the older ones too.
  since timestamptz,
  text_version integer NOT NULL CONSTRAINT workout_shares_text_version CHECK (text_version >= 1),
  chosen_at timestamptz DEFAULT now() NOT NULL,
  chosen_by_person_id uuid NOT NULL REFERENCES public.people (id),
  -- A guardian's choice for a child under 13: it counts until that birthday.
  by_guardian boolean NOT NULL,
  -- The leaders the person was shown, or has been told of since.
  known_leaders uuid[] NOT NULL DEFAULT '{}',
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_shares_unique UNIQUE (group_id, person_id)
);
CREATE INDEX workout_shares_person_idx ON public.workout_shares (person_id);
CREATE INDEX workout_shares_chosen_by_idx ON public.workout_shares (chosen_by_person_id);
--> statement-breakpoint

-- Another choice for one workout: shared or left out, perhaps with other kinds.
CREATE TABLE public.workout_share_choices (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  workout_id uuid NOT NULL,
  person_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  -- The workout's (a trigger keeps it so), to read a team's newest by an index.
  started_at timestamptz NOT NULL,
  -- The workout's (the same trigger).
  activity_club_id uuid,
  shared boolean NOT NULL,
  -- Null: the team's.
  kinds text[] CONSTRAINT workout_share_choices_kinds CHECK (kinds IS NULL OR (
    shared AND 'basic' = ANY (kinds)
    AND kinds <@ ARRAY['basic', 'splits', 'sets', 'exercise_names', 'pulse', 'feeling'])),
  chosen_by_person_id uuid NOT NULL REFERENCES public.people (id),
  by_guardian boolean NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_share_choices_unique UNIQUE (workout_id, group_id),
  CONSTRAINT workout_share_choices_workout_fk FOREIGN KEY (workout_id, person_id)
    REFERENCES public.workouts (id, person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX workout_share_choices_team_idx
  ON public.workout_share_choices (group_id, person_id, started_at DESC, workout_id);
CREATE INDEX workout_share_choices_person_idx ON public.workout_share_choices (person_id);
CREATE INDEX workout_share_choices_chosen_by_idx
  ON public.workout_share_choices (chosen_by_person_id);
--> statement-breakpoint

-- What a team's leaders and the person write about a workout. Kept with it.
-- For each team on its own: one team does not learn of the other.
CREATE TABLE public.workout_comments (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  workout_id uuid NOT NULL,
  -- Whose workout.
  person_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES public.groups (id) ON DELETE CASCADE,
  author_person_id uuid NOT NULL REFERENCES public.people (id),
  written_as text NOT NULL
    CONSTRAINT workout_comments_written_as CHECK (written_as IN ('leader', 'person', 'guardian')),
  -- By an adult then: guardians of a child see it.
  by_adult boolean NOT NULL,
  -- AAD `workout_comments:<id>`.
  sealed text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_comments_workout_fk FOREIGN KEY (workout_id, person_id)
    REFERENCES public.workouts (id, person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX workout_comments_workout_idx ON public.workout_comments (workout_id, group_id, id);
CREATE INDEX workout_comments_person_idx ON public.workout_comments (person_id);
CREATE INDEX workout_comments_group_idx ON public.workout_comments (group_id);
CREATE INDEX workout_comments_author_idx ON public.workout_comments (author_person_id, id);
--> statement-breakpoint

-- "Anmäl": to the club's safeguarding officers, with a copy of what was
-- written, so that removing the comment does not end the case.
CREATE TABLE public.workout_comment_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  comment_id uuid REFERENCES public.workout_comments (id) ON DELETE SET NULL,
  reporter_person_id uuid NOT NULL REFERENCES public.people (id),
  reported_person_id uuid NOT NULL REFERENCES public.people (id),
  reason text NOT NULL CONSTRAINT workout_comment_reports_reason
    CHECK (reason IN ('bullying', 'inappropriate', 'unsafe_contact', 'self_harm', 'other')),
  note text CONSTRAINT workout_comment_reports_note_length CHECK (char_length(note) <= 1000),
  written_at timestamptz NOT NULL,
  -- AAD `workout_comment_reports:<id>`.
  sealed text NOT NULL,
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT workout_comment_reports_status CHECK (status IN ('open', 'closed')),
  outcome text CONSTRAINT workout_comment_reports_outcome
    CHECK (outcome IN ('no_action', 'comment_removed', 'referred')),
  outcome_note text CONSTRAINT workout_comment_reports_outcome_note_length
    CHECK (char_length(outcome_note) <= 1000),
  closed_by_person_id uuid REFERENCES public.people (id),
  closed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_comment_reports_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT workout_comment_reports_closed
    CHECK ((status = 'closed') = (closed_at IS NOT NULL AND outcome IS NOT NULL))
);
CREATE INDEX workout_comment_reports_club_idx
  ON public.workout_comment_reports (club_id, status, id DESC);
CREATE INDEX workout_comment_reports_group_idx ON public.workout_comment_reports (club_id, group_id);
CREATE INDEX workout_comment_reports_comment_idx ON public.workout_comment_reports (comment_id)
  WHERE comment_id IS NOT NULL;
CREATE INDEX workout_comment_reports_closed_idx ON public.workout_comment_reports (closed_at)
  WHERE closed_at IS NOT NULL;
CREATE INDEX workout_comment_reports_reporter_idx
  ON public.workout_comment_reports (reporter_person_id);
CREATE INDEX workout_comment_reports_reported_idx
  ON public.workout_comment_reports (reported_person_id);
--> statement-breakpoint

-- A tip from a team's leader: never an order, so nothing says who has not
-- done it. `until` is the last day it is shown.
CREATE TABLE public.workout_tips (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  author_person_id uuid NOT NULL REFERENCES public.people (id),
  -- To everyone in the team, or to those in workout_tip_people.
  everyone boolean NOT NULL,
  form text NOT NULL CONSTRAINT workout_tips_form CHECK (char_length(form) BETWEEN 1 AND 40),
  title text NOT NULL CONSTRAINT workout_tips_title CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  body text CONSTRAINT workout_tips_body CHECK (char_length(body) <= 4000),
  duration_s integer CONSTRAINT workout_tips_duration CHECK (duration_s BETWEEN 1 AND 604800),
  distance_m integer CONSTRAINT workout_tips_distance CHECK (distance_m BETWEEN 1 AND 2000000),
  -- A version in the training library: the club's own, or one that is shared.
  training_version_id uuid,
  from_day date NOT NULL,
  until_day date NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_tips_days CHECK (until_day BETWEEN from_day AND from_day + 366),
  CONSTRAINT workout_tips_club_unique UNIQUE (club_id, id),
  CONSTRAINT workout_tips_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE INDEX workout_tips_group_idx ON public.workout_tips (club_id, group_id, id DESC);
CREATE INDEX workout_tips_shown_idx ON public.workout_tips (group_id, until_day);
CREATE INDEX workout_tips_until_idx ON public.workout_tips (until_day);
CREATE INDEX workout_tips_author_idx ON public.workout_tips (author_person_id);

CREATE TABLE public.workout_tip_people (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  tip_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_tip_people_unique UNIQUE (tip_id, person_id),
  CONSTRAINT workout_tip_people_tip_fk FOREIGN KEY (club_id, tip_id)
    REFERENCES public.workout_tips (club_id, id) ON DELETE CASCADE
);
CREATE INDEX workout_tip_people_person_idx ON public.workout_tip_people (person_id);

-- "Inte nu": the person's own, and no leader is told of it.
CREATE TABLE public.workout_tip_dismissals (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  tip_id uuid NOT NULL REFERENCES public.workout_tips (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id),
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_tip_dismissals_unique UNIQUE (person_id, tip_id)
);
CREATE INDEX workout_tip_dismissals_tip_idx ON public.workout_tip_dismissals (tip_id);

-- The tip a workout was done from.
ALTER TABLE public.workouts ADD COLUMN tip_id uuid;
--> statement-breakpoint
ALTER TABLE public.workouts ADD CONSTRAINT workouts_tip_fk
  FOREIGN KEY (tip_id) REFERENCES public.workout_tips (id) ON DELETE SET NULL NOT VALID;
--> statement-breakpoint
ALTER TABLE public.workouts VALIDATE CONSTRAINT workouts_tip_fk;
CREATE INDEX workouts_tip_idx ON public.workouts (tip_id, person_id) WHERE tip_id IS NOT NULL;
--> statement-breakpoint

-- Whose session a workout is the result of. Such a workout is never shared with
-- a team of another club. Kept here, for the session can be deleted
-- (activity_id is then emptied) and the workout must not be taken for one of
-- the person's own; and so that a page needs no lookup for each workout.
-- Without a foreign key: a club that is gone is still not the team's.
ALTER TABLE public.workouts ADD COLUMN activity_club_id uuid;
CREATE POLICY training_lookup ON public.activities FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE FUNCTION app.workout_activity_club() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  -- Not found: null, which the constraint below refuses.
  NEW.activity_club_id := (SELECT a.club_id FROM public.activities a WHERE a.id = NEW.activity_id);
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NEW;
END
$$;
CREATE TRIGGER workout_activity_club BEFORE INSERT OR UPDATE OF activity_id ON public.workouts
  FOR EACH ROW WHEN (NEW.activity_id IS NOT NULL)
  EXECUTE FUNCTION app.workout_activity_club();
UPDATE public.workouts SET activity_id = activity_id WHERE activity_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.workouts ADD CONSTRAINT workouts_activity_club
  CHECK (activity_id IS NULL OR activity_club_id IS NOT NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.workouts VALIDATE CONSTRAINT workouts_activity_club;
-- With the club last, a team's page still reads the index alone.
DROP INDEX public.workouts_person_idx;
CREATE INDEX workouts_person_idx
  ON public.workouts (person_id, started_at DESC, id, activity_club_id);
--> statement-breakpoint

SELECT app.enable_updated_at(t)
FROM unnest(ARRAY['public.club_training_settings', 'public.workout_shares',
  'public.workout_share_choices', 'public.workout_comments', 'public.workout_comment_reports',
  'public.workout_tips', 'public.workout_tip_people', 'public.workout_tip_dismissals']::regclass[]) t;
SELECT history.enable_history('public.club_training_settings'),
  history.enable_history('public.workout_shares',
    redact => ARRAY['person_id', 'group_id', 'scope', 'kinds', 'since', 'chosen_by_person_id',
      'by_guardian', 'known_leaders', 'merged_from']),
  history.enable_history('public.workout_share_choices',
    redact => ARRAY['workout_id', 'person_id', 'group_id', 'started_at', 'activity_club_id',
      'shared', 'kinds', 'chosen_by_person_id', 'by_guardian']),
  history.enable_history('public.workout_comments',
    redact => ARRAY['workout_id', 'person_id', 'group_id', 'author_person_id', 'sealed']),
  history.enable_history('public.workout_comment_reports',
    redact => ARRAY['note', 'sealed', 'outcome_note', 'reporter_person_id', 'reported_person_id']),
  history.enable_history('public.workout_tips', redact => ARRAY['title', 'body']),
  history.enable_history('public.workout_tip_people', redact => ARRAY['person_id']),
  history.enable_history('public.workout_tip_dismissals',
    redact => ARRAY['tip_id', 'person_id', 'merged_from']);
SELECT history.enable_history('public.workouts',
    redact => ARRAY['person_id', 'client_id', 'form', 'started_at', 'time_zone', 'duration_s',
      'distance_m', 'climb_m', 'measures', 'sealed', 'activity_id', 'merged_from', 'programme_id',
      'programme_session_id', 'tip_id', 'activity_club_id']);
--> statement-breakpoint

SELECT app.enable_tenant_rls(t)
FROM unnest(ARRAY['public.club_training_settings', 'public.workout_comment_reports',
  'public.workout_tips', 'public.workout_tip_people']::regclass[]) t;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.club_training_settings,
  public.workout_comment_reports, public.workout_tips, public.workout_tip_people TO laganda_app;
GRANT SELECT, DELETE ON public.club_training_settings, public.workout_comment_reports,
  public.workout_tips, public.workout_tip_people TO laganda_retention;

-- The person's own, as the workouts: read with the children under 18, written
-- by whoever decides.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workout_shares', 'workout_share_choices', 'workout_comments',
      'workout_tip_dismissals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_training ON public.%I FOR SELECT TO laganda_app
      USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[]))', t);
    EXECUTE format('CREATE POLICY own_training_insert ON public.%I FOR INSERT TO laganda_app
      WITH CHECK (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]))', t);
    EXECUTE format('CREATE POLICY own_training_update ON public.%I FOR UPDATE TO laganda_app
      USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]))
      WITH CHECK (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]))', t);
    EXECUTE format('CREATE POLICY own_training_delete ON public.%I FOR DELETE TO laganda_app
      USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]))', t);
    EXECUTE format('CREATE POLICY retention_access ON public.%I TO laganda_retention USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO laganda_app', t);
    EXECUTE format('GRANT SELECT, DELETE ON public.%I TO laganda_retention', t);
  END LOOP;
END
$$;
--> statement-breakpoint

-- What the functions below read in the clubs' tables (as in migration 0187).
CREATE POLICY training_lookup ON public.groups FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.role_permissions FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.club_training_settings FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.workout_tips FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.workout_tip_people FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.workout_comment_reports FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_clean_up ON public.workout_tips FOR DELETE TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_clean_up ON public.workout_comment_reports FOR DELETE TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
--> statement-breakpoint

-- Whether a club has the function on (the assessments' page asks).
CREATE FUNCTION app.workout_sharing_on(p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.club_training_settings s
    WHERE s.club_id = p_club AND s.sharing_on)
$$;

-- Parts of the functions below; nobody else calls them. ------------------------

-- The team workouts may be shared with now: its club; null when it is not one.
CREATE FUNCTION app.sharing_team_club(p_group uuid) RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.club_id FROM public.groups g
  WHERE g.id = p_group AND g.archived_at IS NULL
    AND g.kind IN ('team', 'training_group', 'age_group', 'other')
    AND app.workout_sharing_on(g.club_id)
$$;

-- Its leaders: those whose role in this very group plans its activities. Not
-- those of the club, of a section above, or who own the group.
CREATE FUNCTION app.team_leaders(p_group uuid) RETURNS uuid[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT DISTINCT gm.person_id FROM public.group_memberships gm
    JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
      AND rp.permission = 'group.activities.manage'
    WHERE gm.group_id = p_group AND gm.valid_to IS NULL ORDER BY gm.person_id)
$$;

-- Under the age from which one decides oneself; without a birth date an adult.
CREATE FUNCTION app.guardian_decides_training(p_birth date) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
    p_birth::timestamp)) < app.training_consent_age(), false)
$$;

-- Whether a workout is the result of a session with another club than the
-- team's: then it is never shared with that team, whatever was chosen.
CREATE FUNCTION app.other_clubs_session(p_session_club uuid, p_club uuid) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT p_session_club IS NOT NULL AND p_session_club IS DISTINCT FROM p_club
$$;

-- Which kinds of a workout a team gets; null: it does not get the workout. The
-- API's sharedKinds() is the same rule (a test compares them). A choice made by
-- a guardian counts while a guardian decides, and one's own from then on; but
-- what somebody has left out stays left out.
CREATE FUNCTION app.workout_share_kinds(p_scope text, p_kinds text[], p_since timestamptz,
    p_by_guardian boolean, p_guardian_decides boolean, p_started timestamptz,
    p_choice_shared boolean, p_choice_kinds text[], p_choice_by_guardian boolean,
    p_other_club boolean) RETURNS text[]
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_other_club THEN NULL
    WHEN p_scope IS NULL OR p_by_guardian IS DISTINCT FROM p_guardian_decides THEN NULL
    WHEN p_choice_shared IS FALSE THEN NULL
    WHEN p_choice_shared AND p_choice_by_guardian = p_guardian_decides
      THEN coalesce(p_choice_kinds, p_kinds)
    WHEN p_scope = 'all' AND (p_since IS NULL OR p_started >= p_since) THEN p_kinds
  END
$$;

-- A workout as it is shown with these kinds: the one place that says what each
-- of them is. No time of day, name, source, session or programme, and nothing
-- that says that something was left out.
CREATE FUNCTION app.workout_as_shared(p_workout uuid, p_kinds text[], p_exercises boolean)
  RETURNS TABLE (id uuid, person_id uuid, kinds text[], form text, day date, duration_s integer,
    distance_m integer, climb_m integer, measures jsonb, sealed text, exercises jsonb)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT w.id, w.person_id, p_kinds, w.form, (w.started_at AT TIME ZONE w.time_zone)::date,
    w.duration_s, w.distance_m,
    CASE WHEN 'splits' = ANY (p_kinds) THEN w.climb_m END,
    w.measures,
    CASE WHEN p_kinds && ARRAY['pulse', 'feeling'] THEN w.sealed END,
    CASE WHEN p_exercises AND 'sets' = ANY (p_kinds) THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'fromLibrary', e.from_library,
        'sealedName', CASE WHEN e.from_library OR 'exercise_names' = ANY (p_kinds)
          THEN e.sealed_name END,
        'sets', e.sets) ORDER BY e.sort_order), '[]')
      FROM public.workout_exercises e WHERE e.workout_id = w.id) ELSE '[]' END
  FROM public.workouts w WHERE w.id = p_workout AND 'basic' = ANY (p_kinds)
$$;
--> statement-breakpoint

-- What the acting person may read of a team's workouts, newest first: they lead
-- it, its club has the function on, and whoever shares takes part in it now.
-- Starts from the team's members; the cursor is the last workout's ID.
CREATE FUNCTION app.shared_workouts(p_group uuid, p_person uuid DEFAULT NULL,
    p_workout uuid DEFAULT NULL, p_cursor uuid DEFAULT NULL, p_limit integer DEFAULT 21)
  RETURNS TABLE (id uuid, person_id uuid, kinds text[], form text, day date, duration_s integer,
    distance_m integer, climb_m integer, measures jsonb, sealed text, exercises jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_last timestamptz;
  v_person uuid := p_person;
  v_from timestamptz := '-infinity';
  v_to timestamptz := 'infinity';
  v_club uuid;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  v_club := app.sharing_team_club(p_group);
  IF app.current_person_id() IS NOT NULL AND v_club IS NOT NULL
      AND app.current_person_id() = ANY (app.team_leaders(p_group)) THEN
    IF p_cursor IS NOT NULL THEN
      SELECT w.started_at INTO v_last FROM public.workouts w
      JOIN public.workout_shares s ON s.person_id = w.person_id AND s.group_id = p_group
      WHERE w.id = p_cursor;
    END IF;
    v_to := coalesce(v_last, v_to);
    -- One workout: only whose it is and when it was, not everybody's of all time.
    IF p_workout IS NOT NULL THEN
      SELECT w.person_id, w.started_at, w.started_at INTO v_person, v_from, v_to
      FROM public.workouts w
      WHERE w.id = p_workout AND (p_person IS NULL OR w.person_id = p_person);
    END IF;
    IF (p_cursor IS NULL OR v_last IS NOT NULL) AND (p_workout IS NULL OR v_person IS NOT NULL) THEN
      RETURN QUERY
        WITH shares AS MATERIALIZED (
          SELECT s.person_id AS who, s.scope, s.kinds AS chosen, s.since, s.by_guardian,
            app.guardian_decides_training(p.birth_date) AS guardian_decides,
            ARRAY(SELECT c.workout_id FROM public.workout_share_choices c
              WHERE c.group_id = p_group AND c.person_id = s.person_id AND NOT c.shared) AS left_out
          FROM public.workout_shares s JOIN public.people p ON p.id = s.person_id
          WHERE s.group_id = p_group AND (v_person IS NULL OR s.person_id = v_person)
            AND s.by_guardian = app.guardian_decides_training(p.birth_date)
            AND EXISTS (SELECT 1 FROM public.group_memberships gm
              WHERE gm.group_id = p_group AND gm.person_id = s.person_id
                AND gm.valid_to IS NULL AND gm.participates)
        ), found AS (
          SELECT x.*, s.who FROM shares s CROSS JOIN LATERAL (
            SELECT w.id AS wid, w.started_at AS at, w.activity_club_id AS session_club
            FROM public.workouts w
            WHERE s.scope = 'all' AND w.person_id = s.who
              AND w.started_at >= greatest(s.since, v_from)
              AND (p_workout IS NULL OR w.id = p_workout)
              AND w.started_at <= v_to
              AND (v_last IS NULL OR w.started_at < v_last OR w.id > p_cursor)
              AND w.id <> ALL (s.left_out)
              AND NOT app.other_clubs_session(w.activity_club_id, v_club)
            ORDER BY w.started_at DESC, w.id LIMIT p_limit) x
          UNION
          SELECT x.*, s.who FROM shares s CROSS JOIN LATERAL (
            SELECT c.workout_id AS wid, c.started_at AS at, c.activity_club_id AS session_club
            FROM public.workout_share_choices c
            WHERE c.group_id = p_group AND c.person_id = s.who AND c.shared
              AND c.by_guardian = s.guardian_decides
              AND NOT app.other_clubs_session(c.activity_club_id, v_club)
              AND (p_workout IS NULL OR c.workout_id = p_workout)
              AND c.started_at BETWEEN v_from AND v_to
              AND (v_last IS NULL OR c.started_at < v_last OR c.workout_id > p_cursor)
            ORDER BY c.started_at DESC, c.workout_id LIMIT p_limit) x
        ), page AS MATERIALIZED (
          SELECT f.wid, f.at, f.who, f.session_club FROM found f ORDER BY f.at DESC, f.wid LIMIT p_limit
        )
        SELECT v.id, v.person_id, v.kinds, v.form, v.day, v.duration_s, v.distance_m, v.climb_m,
          v.measures, v.sealed, v.exercises
        FROM page
        JOIN shares s ON s.who = page.who
        LEFT JOIN public.workout_share_choices c ON c.workout_id = page.wid
          AND c.group_id = p_group
        CROSS JOIN LATERAL app.workout_as_shared(page.wid,
          app.workout_share_kinds(s.scope, s.chosen, s.since, s.by_guardian, s.guardian_decides,
            page.at, c.shared, c.kinds, c.by_guardian,
            app.other_clubs_session(page.session_club, v_club)), p_workout IS NOT NULL) v
        ORDER BY page.at DESC, page.wid;
    END IF;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- "Så här ser tränaren det": the same answer for these kinds, before saving, to
-- whoever decides.
CREATE FUNCTION app.preview_shared_workout(p_workout uuid, p_kinds text[])
  RETURNS TABLE (id uuid, person_id uuid, kinds text[], form text, day date, duration_s integer,
    distance_m integer, climb_m integer, measures jsonb, sealed text, exercises jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.* FROM public.workouts w
  CROSS JOIN LATERAL app.workout_as_shared(w.id, p_kinds, true) v
  WHERE w.id = p_workout
    AND w.person_id = ANY (app.training_people(app.training_consent_age()))
$$;

-- What the API's own policy asks about for one workout and team, beside the
-- function above. Null: there is no share between them.
CREATE FUNCTION app.shared_workout_facts(p_group uuid, p_workout uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_facts jsonb;
BEGIN
  IF NOT app.is_system() THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT jsonb_build_object('clubId', g.club_id, 'personId', w.person_id,
      'birthDate', p.birth_date, 'teamOpen', app.sharing_team_club(g.id) IS NOT NULL,
      'participates', EXISTS (SELECT 1 FROM public.group_memberships gm
        WHERE gm.group_id = g.id AND gm.person_id = w.person_id AND gm.valid_to IS NULL
          AND gm.participates),
      'startedAt', w.started_at,
      'otherClub', app.other_clubs_session(w.activity_club_id, g.club_id),
      'share', jsonb_build_object('scope', s.scope, 'kinds', s.kinds, 'since', s.since,
        'byGuardian', s.by_guardian),
      'choice', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('shared', c.shared,
        'kinds', c.kinds, 'byGuardian', c.by_guardian) END)
    INTO v_facts
  FROM public.workouts w
  JOIN public.people p ON p.id = w.person_id
  JOIN public.groups g ON g.id = p_group
  JOIN public.workout_shares s ON s.group_id = g.id AND s.person_id = w.person_id
  LEFT JOIN public.workout_share_choices c ON c.workout_id = w.id AND c.group_id = g.id
  WHERE w.id = p_workout;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_facts;
END
$$;
--> statement-breakpoint

-- The teams a person takes part in and may share with, and those they do share
-- with, for the person and a child's guardians: with the leaders, and for one
-- workout the choice made for it and what the team gets of it.
CREATE FUNCTION app.workout_share_teams(p_person uuid, p_workout uuid DEFAULT NULL)
  RETURNS TABLE (group_id uuid, group_name text, club_id uuid, club_name text, open boolean,
    leaders uuid[], share_id uuid, scope text, kinds text[], since timestamptz, chosen_at timestamptz,
    by_guardian boolean, counts boolean, choice_shared boolean, choice_kinds text[], shown text[],
    other_club boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT g.id, g.name, k.id, k.name, t.is_open, app.team_leaders(g.id), s.id, s.scope, s.kinds,
      s.since, s.chosen_at, s.by_guardian, s.by_guardian = d.guardian_decides,
      c.shared, c.kinds,
      CASE WHEN t.is_open THEN app.workout_share_kinds(s.scope, s.kinds, s.since, s.by_guardian,
        d.guardian_decides, w.started_at, c.shared, c.kinds, c.by_guardian,
        app.other_clubs_session(w.activity_club_id, k.id)) END,
      app.other_clubs_session(w.activity_club_id, k.id)
    FROM (SELECT DISTINCT gm.group_id AS gid FROM public.group_memberships gm
      WHERE gm.person_id = p_person AND gm.valid_to IS NULL AND gm.participates) m
    JOIN public.groups g ON g.id = m.gid
    JOIN public.clubs k ON k.id = g.club_id
    CROSS JOIN LATERAL (SELECT app.sharing_team_club(g.id) IS NOT NULL AS is_open) t
    CROSS JOIN (SELECT app.guardian_decides_training(p.birth_date) AS guardian_decides
      FROM public.people p WHERE p.id = p_person) d
    LEFT JOIN public.workout_shares s ON s.group_id = g.id AND s.person_id = p_person
    LEFT JOIN public.workouts w ON w.id = p_workout AND w.person_id = p_person
    LEFT JOIN public.workout_share_choices c ON c.workout_id = w.id AND c.group_id = g.id
    WHERE t.is_open OR s.id IS NOT NULL
    ORDER BY k.name, g.name, g.id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

-- One workout with what has been written about it, for the team's leaders:
-- asked once for both.
CREATE FUNCTION app.shared_workout_with_comments(p_group uuid, p_workout uuid)
  RETURNS TABLE (id uuid, person_id uuid, kinds text[], form text, day date, duration_s integer,
    distance_m integer, climb_m integer, measures jsonb, sealed text, exercises jsonb,
    comments jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.*, (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id,
      'author_person_id', c.author_person_id, 'written_as', c.written_as, 'sealed', c.sealed,
      'created_at', c.created_at) ORDER BY c.id), '[]')
    FROM public.workout_comments c WHERE c.workout_id = p_workout AND c.group_id = p_group)
  FROM app.shared_workouts(p_group, NULL, p_workout, NULL, 1) v
$$;

-- What has been written about a workout in a team, for its leaders.
CREATE FUNCTION app.shared_workout_comments(p_group uuid, p_workout uuid)
  RETURNS TABLE (id uuid, author_person_id uuid, written_as text, sealed text, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.id, c.author_person_id, c.written_as, c.sealed, c.created_at
  FROM public.workout_comments c
  WHERE c.workout_id = p_workout AND c.group_id = p_group
    AND EXISTS (SELECT 1 FROM app.shared_workouts(p_group, NULL, p_workout, NULL, 1))
  ORDER BY c.id
$$;

-- The same for the person and a child's guardians, in every team: with the
-- team's name, which they may not reach otherwise once they have left it.
CREATE FUNCTION app.workout_comments_of(p_workout uuid)
  RETURNS TABLE (id uuid, group_id uuid, group_name text, club_id uuid, author_person_id uuid,
    written_as text, by_adult boolean, sealed text, created_at timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT c.id, g.id, g.name, g.club_id, c.author_person_id, c.written_as, c.by_adult, c.sealed,
      c.created_at
    FROM public.workout_comments c JOIN public.groups g ON g.id = c.group_id
    -- Asked once, not for every comment.
    WHERE c.workout_id = p_workout AND (app.is_system()
      OR c.person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[]))
    ORDER BY c.id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- A leader's comment. Null when they may not see the workout (any more).
CREATE FUNCTION app.comment_on_shared_workout(p_group uuid, p_workout uuid, p_id uuid,
    p_sealed text) RETURNS uuid
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.workout_comments (id, workout_id, person_id, group_id, author_person_id,
    written_as, by_adult, sealed)
  SELECT p_id, w.id, w.person_id, p_group, me.id, 'leader',
    coalesce(extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
      me.birth_date::timestamp)) >= app.adult_age(NULL), true), p_sealed
  FROM app.shared_workouts(p_group, NULL, p_workout, NULL, 1) w
  JOIN public.people me ON me.id = app.current_person_id()
  RETURNING person_id
$$;

-- A safeguarding officer removes a reported comment (the API has checked who
-- it is; here: the club's own open report, and not about themselves).
CREATE FUNCTION app.remove_reported_comment(p_report uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_comment uuid;
BEGIN
  -- The club's row-level security decides which report there is.
  SELECT r.comment_id INTO v_comment FROM public.workout_comment_reports r
  WHERE r.id = p_report AND r.club_id = app.current_club_id()
    AND r.reported_person_id <> app.current_person_id();
  DELETE FROM public.workout_comments WHERE id = v_comment;
  RETURN FOUND;
END
$$;
--> statement-breakpoint

-- When today began where the club is.
CREATE FUNCTION app.club_day_start(p_club uuid) RETURNS timestamptz
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_start timestamptz;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT date_trunc('day', now(), k.time_zone) INTO v_start FROM public.clubs k WHERE k.id = p_club;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_start;
END
$$;

-- Those who take part in a team now, or which of these do: whom a tip can go
-- to. In the club's own transaction.
CREATE FUNCTION app.team_participants(p_group uuid, p_people uuid[] DEFAULT NULL) RETURNS uuid[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT DISTINCT gm.person_id FROM public.group_memberships gm
    WHERE gm.group_id = p_group AND gm.valid_to IS NULL AND gm.participates
      AND (p_people IS NULL OR gm.person_id = ANY (p_people)))
$$;

-- The tips a person has got and that are shown today, or one of them.
CREATE FUNCTION app.workout_tips_for(p_person uuid, p_tip uuid DEFAULT NULL)
  RETURNS TABLE (id uuid, club_id uuid, group_id uuid, group_name text, author_person_id uuid,
    form text, title text, body text, duration_s integer, distance_m integer,
    training_version_id uuid, from_day date, until_day date, done boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT t.id, t.club_id, g.id, g.name, t.author_person_id, t.form, t.title, t.body,
      t.duration_s, t.distance_m, t.training_version_id, t.from_day, t.until_day,
      EXISTS (SELECT 1 FROM public.workouts w WHERE w.tip_id = t.id AND w.person_id = p_person)
    FROM (SELECT DISTINCT gm.group_id AS gid FROM public.group_memberships gm
      WHERE gm.person_id = p_person AND gm.valid_to IS NULL AND gm.participates) m
    JOIN public.groups g ON g.id = m.gid AND app.sharing_team_club(g.id) IS NOT NULL
    JOIN public.clubs k ON k.id = g.club_id
    JOIN public.workout_tips t ON t.group_id = g.id
      AND t.until_day >= (now() AT TIME ZONE k.time_zone)::date
    WHERE (p_tip IS NULL OR t.id = p_tip)
      AND (t.everyone OR EXISTS (SELECT 1 FROM public.workout_tip_people tp
        WHERE tp.tip_id = t.id AND tp.person_id = p_person))
      AND NOT EXISTS (SELECT 1 FROM public.workout_tip_dismissals d
        WHERE d.tip_id = t.id AND d.person_id = p_person)
      AND EXISTS (SELECT 1 FROM public.training_consents c WHERE c.person_id = p_person)
    ORDER BY t.until_day, t.id LIMIT 50;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- How many have done each of a team's tips, for its leaders: null below five.
CREATE FUNCTION app.workout_tip_counts(p_group uuid, p_tips uuid[])
  RETURNS TABLE (tip_id uuid, done integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  IF app.current_person_id() = ANY (app.team_leaders(p_group)) THEN
    RETURN QUERY
      SELECT t.id, count(DISTINCT w.person_id)::integer FROM public.workout_tips t
      JOIN public.workouts w ON w.tip_id = t.id
      WHERE t.group_id = p_group AND t.id = ANY (p_tips)
      GROUP BY t.id HAVING count(DISTINCT w.person_id) >= 5;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

-- For the worker: leaders the sharers have not been told of yet (of a club, or
-- all), who are then known. Whoever stops leading is forgotten, so that they
-- are new if they come back.
CREATE FUNCTION app.new_workout_leaders(p_club uuid DEFAULT NULL)
  RETURNS TABLE (share_id uuid, person_id uuid, group_id uuid, club_id uuid, leader_ids uuid[])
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
      SELECT g.id AS gid, g.club_id AS cid, app.team_leaders(g.id) AS leads
      FROM public.groups g
      WHERE (p_club IS NULL OR g.club_id = p_club)
        AND EXISTS (SELECT 1 FROM public.workout_shares s WHERE s.group_id = g.id)
        AND app.sharing_team_club(g.id) IS NOT NULL
    ), before AS MATERIALIZED (
      SELECT s.id AS sid, t.gid, t.cid, t.leads, ARRAY(SELECT unnest(t.leads)
        EXCEPT SELECT unnest(s.known_leaders || s.person_id)) AS new_ones
      FROM teams t JOIN public.workout_shares s ON s.group_id = t.gid
      WHERE s.known_leaders <> t.leads FOR UPDATE OF s
    ), told AS (
      UPDATE public.workout_shares s SET known_leaders = b.leads FROM before b WHERE s.id = b.sid
      RETURNING s.id AS sid, s.person_id AS who, s.by_guardian AS by_g, b.gid, b.cid, b.new_ones
    )
    SELECT told.sid, told.who, told.gid, told.cid, told.new_ones
    FROM told JOIN public.people p ON p.id = told.who
    WHERE cardinality(told.new_ones) > 0
      AND told.by_g = app.guardian_decides_training(p.birth_date);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- For the worker: whom a tip is for, of those who use "Min träning".
CREATE FUNCTION app.workout_tip_recipients(p_tip uuid) RETURNS TABLE (person_id uuid)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT DISTINCT gm.person_id FROM public.workout_tips t
    JOIN public.group_memberships gm ON gm.group_id = t.group_id
      AND gm.valid_to IS NULL AND gm.participates
    JOIN public.training_consents c ON c.person_id = gm.person_id
    WHERE t.id = p_tip AND app.sharing_team_club(t.group_id) IS NOT NULL
      AND gm.person_id <> t.author_person_id
      AND (t.everyone OR EXISTS (SELECT 1 FROM public.workout_tip_people tp
        WHERE tp.tip_id = t.id AND tp.person_id = gm.person_id));
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- For the worker, daily: tips a year after their last day, reports a year after
-- they were closed.
CREATE FUNCTION app.clean_up_workout_sharing() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_tips integer;
  v_reports integer;
BEGIN
  IF NOT app.is_system() THEN
    RETURN 0;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  DELETE FROM public.workout_tips t
  WHERE t.until_day < (now() AT TIME ZONE 'UTC')::date - interval '12 months';
  GET DIAGNOSTICS v_tips = ROW_COUNT;
  DELETE FROM public.workout_comment_reports r WHERE r.closed_at < now() - interval '12 months';
  GET DIAGNOSTICS v_reports = ROW_COUNT;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_tips + v_reports;
END
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.workout_sharing_on(uuid), app.sharing_team_club(uuid),
  app.team_leaders(uuid), app.guardian_decides_training(date),
  app.workout_share_kinds(text, text[], timestamptz, boolean, boolean, timestamptz, boolean, text[], boolean,
    boolean),
  app.workout_as_shared(uuid, text[], boolean),
  app.shared_workouts(uuid, uuid, uuid, uuid, integer),
  app.preview_shared_workout(uuid, text[]), app.shared_workout_facts(uuid, uuid),
  app.workout_share_teams(uuid, uuid), app.shared_workout_with_comments(uuid, uuid),
  app.shared_workout_comments(uuid, uuid), app.workout_comments_of(uuid),
  app.club_day_start(uuid), app.team_participants(uuid, uuid[]),
  app.comment_on_shared_workout(uuid, uuid, uuid, text), app.remove_reported_comment(uuid),
  app.workout_tips_for(uuid, uuid), app.workout_tip_counts(uuid, uuid[]),
  app.new_workout_leaders(uuid), app.workout_tip_recipients(uuid), app.clean_up_workout_sharing()
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.workout_sharing_on(uuid), app.team_leaders(uuid),
  app.workout_share_kinds(text, text[], timestamptz, boolean, boolean, timestamptz, boolean, text[], boolean,
    boolean),
  app.shared_workouts(uuid, uuid, uuid, uuid, integer),
  app.preview_shared_workout(uuid, text[]), app.shared_workout_facts(uuid, uuid),
  app.workout_share_teams(uuid, uuid), app.shared_workout_with_comments(uuid, uuid),
  app.shared_workout_comments(uuid, uuid), app.workout_comments_of(uuid),
  app.club_day_start(uuid), app.team_participants(uuid, uuid[]),
  app.comment_on_shared_workout(uuid, uuid, uuid, text), app.remove_reported_comment(uuid),
  app.workout_tips_for(uuid, uuid), app.workout_tip_counts(uuid, uuid[]),
  app.new_workout_leaders(uuid), app.workout_tip_recipients(uuid), app.clean_up_workout_sharing()
  TO laganda_app;
--> statement-breakpoint

-- A share that ends takes its choices for single workouts along.
CREATE FUNCTION app.workout_share_ended() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.workout_share_choices c
  WHERE c.group_id = OLD.group_id AND c.person_id = OLD.person_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER workout_share_ended AFTER DELETE ON public.workout_shares
  FOR EACH ROW EXECUTE FUNCTION app.workout_share_ended();

-- A workout that has got another time or session has it in the choices too.
CREATE FUNCTION app.workout_moved() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.workout_share_choices c SET started_at = NEW.started_at,
    activity_club_id = NEW.activity_club_id
  WHERE c.workout_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER workout_moved AFTER UPDATE OF started_at, activity_id ON public.workouts
  FOR EACH ROW WHEN (OLD.started_at IS DISTINCT FROM NEW.started_at
    OR OLD.activity_club_id IS DISTINCT FROM NEW.activity_club_id)
  EXECUTE FUNCTION app.workout_moved();

-- Whoever leaves a team shares nothing with it any more, not even after coming
-- back. Asked when the transaction ends: somebody who gets another role there
-- has not left.
CREATE FUNCTION app.team_left() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  DELETE FROM public.workout_shares s
  WHERE s.group_id = OLD.group_id AND s.person_id = OLD.person_id AND NOT EXISTS (
    SELECT 1 FROM public.group_memberships gm WHERE gm.group_id = OLD.group_id
      AND gm.person_id = OLD.person_id AND gm.valid_to IS NULL AND gm.participates);
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER team_left AFTER UPDATE ON public.group_memberships
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.valid_to IS NULL AND OLD.participates AND (NEW.valid_to IS NOT NULL
    OR NOT NEW.participates OR NEW.person_id <> OLD.person_id))
  EXECUTE FUNCTION app.team_left();
CREATE CONSTRAINT TRIGGER team_left_deleted AFTER DELETE ON public.group_memberships
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.valid_to IS NULL AND OLD.participates) EXECUTE FUNCTION app.team_left();
REVOKE EXECUTE ON FUNCTION app.workout_share_ended(), app.workout_moved(), app.team_left()
  FROM PUBLIC;
--> statement-breakpoint

-- A merge moves the shares and what was put aside with the workouts (the
-- choices and comments follow their workout by its foreign key).
DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.move_training_at_merge()'::regprocedure);
  v_moved CONSTANT text := E'\n    UPDATE public.training_consents c SET person_id = NEW.merged_into_person_id';
  v_back CONSTANT text := E'\n    UPDATE public.training_consents SET person_id = NEW.id, merged_from = NULL';
  t text;
  v_there text := '';
  v_home text := '';
  v_key text;
BEGIN
  IF strpos(v_definition, v_moved) = 0 OR strpos(v_definition, v_back) = 0 THEN
    RAISE EXCEPTION 'app.move_training_at_merge() has changed: add the lines of this migration by hand';
  END IF;
  FOREACH t IN ARRAY ARRAY['workout_shares', 'workout_tip_dismissals'] LOOP
    v_key := CASE t WHEN 'workout_shares' THEN 'group_id' ELSE 'tip_id' END;
    v_there := v_there || format(E'\n    UPDATE public.%1$I x SET person_id = NEW.merged_into_person_id, merged_from = NEW.id'
      || E'\n    WHERE x.person_id = NEW.id AND NOT EXISTS (SELECT 1 FROM public.%1$I k'
      || E'\n      WHERE k.person_id = NEW.merged_into_person_id AND k.%2$I = x.%2$I);', t, v_key);
    v_home := v_home || format(E'\n    UPDATE public.%1$I SET person_id = NEW.id, merged_from = NULL'
      || E'\n    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;', t);
  END LOOP;
  EXECUTE replace(replace(v_definition, v_moved, v_there || v_moved), v_back, v_home || v_back);
END
$$;
--> statement-breakpoint

-- Erasure takes them along, and what the history says of them.
CREATE OR REPLACE FUNCTION privacy.erase_person_workouts(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_table text;
  v_gone uuid[];
  v_changed boolean := false;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['workout_comments', 'workout_share_choices', 'workout_shares',
      'workout_tip_dismissals', 'workout_tip_people', 'workout_exercises', 'workouts',
      'training_media', 'training_programmes', 'training_consents'] LOOP
    EXECUTE format('WITH gone AS (DELETE FROM public.%I WHERE person_id = $1 RETURNING id)
      SELECT coalesce(array_agg(id), ''{}'') FROM gone', v_table) INTO v_gone USING p_person_id;
    CONTINUE WHEN cardinality(v_gone) = 0;
    v_changed := true;
    DELETE FROM history.record_changes
    WHERE table_name = 'public.' || v_table AND record_id = ANY (v_gone);
  END LOOP;
  RETURN v_changed;
END
$$;
