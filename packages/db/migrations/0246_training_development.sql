-- P3.38 part D (ADR 0100, docs/dpia-my-training.md section 15): development in
-- detail. Two things are kept: that somebody from 16 has chosen to see their own
-- figures over time, and the splits of a workout. The figures themselves are
-- worked out when the page is opened, and are never stored.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

-- The choice. Only the person reads it: not a guardian, a leader or an
-- operator. It hangs on the consent to "Min träning": it is deleted with it, and
-- goes with it when duplicate people are merged and back when that is undone.
CREATE TABLE public.training_development_choices (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL,
  -- Which text was agreed to (packages/i18n, consentTexts.training_detail).
  text_version integer NOT NULL
    CONSTRAINT training_development_choices_version CHECK (text_version > 0),
  chosen_at timestamptz DEFAULT now() NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_development_choices_person_unique UNIQUE (person_id),
  CONSTRAINT training_development_choices_consent_fk FOREIGN KEY (person_id)
    REFERENCES public.training_consents (person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
SELECT app.enable_updated_at('public.training_development_choices');
SELECT history.enable_history('public.training_development_choices',
  redact => ARRAY['person_id', 'text_version', 'chosen_at']);
--> statement-breakpoint

-- From this age one may turn it on. The API has the same number (a test compares them).
CREATE FUNCTION app.training_development_age() RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 16 $$;

-- The acting person's own choice, and whether they may make it: 16 years by the
-- birth date, counted on the day it is where their teams are (the earliest, with
-- clubs in several time zones), in Sweden without one. Nobody else can be asked
-- about. A yes from a day when the person was not yet 16 is no yes, also when
-- the birth date was corrected later.
CREATE FUNCTION app.training_development()
  RETURNS TABLE (may boolean, today date, chosen_at timestamptz, text_version integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_zone text;
  v_birth date;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT c.time_zone INTO v_zone
  FROM public.group_memberships gm JOIN public.clubs c ON c.id = gm.club_id
  WHERE gm.person_id = v_me AND gm.valid_to IS NULL
  ORDER BY now() AT TIME ZONE c.time_zone LIMIT 1;
  PERFORM set_config('app.lookup', v_lookup, true);
  v_zone := coalesce(v_zone, 'Europe/Stockholm');
  SELECT p.birth_date INTO v_birth FROM public.people p WHERE p.id = v_me;
  today := (now() AT TIME ZONE v_zone)::date;
  may := coalesce(extract(year FROM age(today::timestamp, v_birth::timestamp))
    >= app.training_development_age(), false);
  SELECT d.chosen_at, d.text_version INTO chosen_at, text_version
  FROM public.training_development_choices d
  WHERE d.person_id = v_me AND may
    AND extract(year FROM age((d.chosen_at AT TIME ZONE v_zone)::date::timestamp,
      v_birth::timestamp)) >= app.training_development_age();
  RETURN NEXT;
END
$$;

-- Whose workouts figures over time are worked out from: the acting person's
-- own, and null unless they have turned it on and may have it on now.
CREATE FUNCTION app.training_development_person() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.current_person_id() FROM app.training_development() d WHERE d.chosen_at IS NOT NULL
$$;
REVOKE EXECUTE ON FUNCTION app.training_development_age(), app.training_development(),
  app.training_development_person() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.training_development_age(), app.training_development(),
  app.training_development_person() TO laganda_app;
--> statement-breakpoint

ALTER TABLE public.training_development_choices ENABLE ROW LEVEL SECURITY;
-- The worker reads it for the person's own "Download my data".
CREATE POLICY only_oneself ON public.training_development_choices FOR SELECT TO laganda_app
  USING (app.is_system() OR person_id = (SELECT app.current_person_id()));
CREATE POLICY only_oneself_insert ON public.training_development_choices FOR INSERT TO laganda_app
  WITH CHECK (person_id = (SELECT app.current_person_id())
    AND (SELECT d.may FROM app.training_development() d));
CREATE POLICY only_oneself_delete ON public.training_development_choices FOR DELETE TO laganda_app
  USING (person_id = (SELECT app.current_person_id()));
CREATE POLICY retention_access ON public.training_development_choices TO laganda_retention
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON public.training_development_choices TO laganda_app;
GRANT SELECT, DELETE ON public.training_development_choices TO laganda_retention;
--> statement-breakpoint

-- The splits and intervals of a workout, in order: always read and written with
-- it, so one value and not rows (as the sets of an exercise, migration 0200).
-- A column of its own and not in `measures`: that is shown to every leader
-- who gets the workout, and an app that does not know of splits sends it whole.
-- [{"distanceM": 1000, "durationS": 240, "rest": false}, ...], checked by the API.
ALTER TABLE public.workouts ADD COLUMN splits jsonb;
ALTER TABLE public.workouts ADD CONSTRAINT workouts_splits CHECK (
  CASE WHEN jsonb_typeof(splits) = 'array' THEN jsonb_array_length(splits) BETWEEN 1 AND 100
    ELSE splits IS NULL END) NOT VALID;
ALTER TABLE public.workouts VALIDATE CONSTRAINT workouts_splits;
SELECT history.enable_history('public.workouts',
    redact => ARRAY['person_id', 'client_id', 'form', 'started_at', 'time_zone', 'duration_s',
      'distance_m', 'climb_m', 'measures', 'sealed', 'activity_id', 'merged_from', 'programme_id',
      'programme_session_id', 'tip_id', 'activity_club_id', 'friends_choice', 'splits']);
-- The longest distance of a form, and the shortest time for one distance: one
-- step each in the index, however many workouts there are.
CREATE INDEX workouts_distance_idx ON public.workouts (person_id, form, distance_m, duration_s)
  WHERE distance_m IS NOT NULL;
-- The same for a split: only the workouts that have any are read.
CREATE INDEX workouts_splits_idx ON public.workouts (person_id, form, started_at DESC)
  WHERE splits IS NOT NULL;
--> statement-breakpoint

-- Splits are of the kind `splits`, as climb is: only for one workout, and an
-- empty list both when there are none and when they are not shared.
DO $$
DECLARE
  v_names CONSTANT text[] := ARRAY['app.shared_workouts(uuid, uuid, uuid, uuid, integer)',
    'app.preview_shared_workout(uuid, text[])', 'app.shared_workout_with_comments(uuid, uuid)'];
  v_defs text[] := '{}';
  v_def text;
  v_name text;
BEGIN
  FOREACH v_name IN ARRAY v_names LOOP
    v_def := replace(pg_get_functiondef(v_name::regprocedure), 'exercises jsonb', 'exercises jsonb, splits jsonb');
    v_def := replace(v_def, 'v.measures, v.sealed, v.exercises', 'v.measures, v.sealed, v.exercises, v.splits');
    IF strpos(v_def, 'splits jsonb') = 0
        OR (v_name LIKE 'app.shared_workouts(%' AND strpos(v_def, 'v.splits') = 0) THEN
      RAISE EXCEPTION '% has changed: add the splits of this migration by hand', v_name;
    END IF;
    v_defs := v_defs || v_def;
  END LOOP;
  DROP FUNCTION app.shared_workout_with_comments(uuid, uuid);
  DROP FUNCTION app.preview_shared_workout(uuid, text[]);
  DROP FUNCTION app.shared_workouts(uuid, uuid, uuid, uuid, integer);
  DROP FUNCTION app.workout_as_shared(uuid, text[], boolean);
  CREATE FUNCTION app.workout_as_shared(p_workout uuid, p_kinds text[], p_whole boolean)
    RETURNS TABLE (id uuid, person_id uuid, kinds text[], form text, day date, duration_s integer,
      distance_m integer, climb_m integer, measures jsonb, sealed text, exercises jsonb, splits jsonb)
    LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$
    SELECT w.id, w.person_id, p_kinds, w.form, (w.started_at AT TIME ZONE w.time_zone)::date,
      w.duration_s, w.distance_m,
      CASE WHEN 'splits' = ANY (p_kinds) THEN w.climb_m END,
      w.measures,
      CASE WHEN p_kinds && ARRAY['pulse', 'feeling'] THEN w.sealed END,
      CASE WHEN p_whole AND 'sets' = ANY (p_kinds) THEN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'fromLibrary', e.from_library,
          'sealedName', CASE WHEN e.from_library OR 'exercise_names' = ANY (p_kinds)
            THEN e.sealed_name END,
          'sets', e.sets) ORDER BY e.sort_order), '[]')
        FROM public.workout_exercises e WHERE e.workout_id = w.id) ELSE '[]' END,
      CASE WHEN p_whole AND 'splits' = ANY (p_kinds) THEN coalesce(w.splits, '[]') ELSE '[]' END
    FROM public.workouts w WHERE w.id = p_workout AND 'basic' = ANY (p_kinds)
  $f$;
  FOREACH v_def IN ARRAY v_defs LOOP
    EXECUTE v_def;
  END LOOP;
END
$$;
REVOKE EXECUTE ON FUNCTION app.workout_as_shared(uuid, text[], boolean),
  app.shared_workouts(uuid, uuid, uuid, uuid, integer), app.preview_shared_workout(uuid, text[]),
  app.shared_workout_with_comments(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.shared_workouts(uuid, uuid, uuid, uuid, integer),
  app.preview_shared_workout(uuid, text[]), app.shared_workout_with_comments(uuid, uuid)
  TO laganda_app;
--> statement-breakpoint

-- Erasure: the choice too, and what the history says of it. Before the consent,
-- which would take it along without its history.
DO $$
DECLARE
  v_def text := pg_get_functiondef('privacy.erase_person_workouts(uuid)'::regprocedure);
  v_before CONSTANT text := '''training_consents''] LOOP';
BEGIN
  IF strpos(v_def, v_before) = 0 THEN
    RAISE EXCEPTION 'privacy.erase_person_workouts() has changed: add the choice of this migration by hand';
  END IF;
  EXECUTE replace(v_def, v_before, '''training_development_choices'', ' || v_before);
END
$$;
