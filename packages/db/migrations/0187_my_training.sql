-- P3.25 part A (ADR 0082): "Min träning". A person's own workouts and their
-- consent to keep them. Global tables: no club owns them, and nobody at a club
-- or at the installation reads them.
-- - RLS lets the person in, and a child's parents and legal guardians; nothing
--   else in the application reaches a row. A guardian writes until the consent
--   age and reads until the child is an adult.
-- - What says how it felt (title, note, feeling, pulse) is one sealed value.
--   The record history keeps that a row changed, never what is in it.
-- - The clubs' sessions are read where they are (app.training_sessions), never
--   copied. A workout may point at one; the club does not see that.
-- - Merging duplicates moves the rows without telling whoever merges.
-- - Withdrawing the consent and erasing the person delete them.

CREATE TABLE public.training_consents (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  -- Which text was agreed to (packages/i18n, consentTexts.my_training).
  text_version integer NOT NULL CONSTRAINT training_consents_version CHECK (text_version > 0),
  consented_at timestamptz DEFAULT now() NOT NULL,
  consented_by_person_id uuid NOT NULL REFERENCES public.people (id),
  -- Who it came from at a merge, to go back if the merge is undone.
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_consents_person_unique UNIQUE (person_id)
);
CREATE INDEX training_consents_consenter_idx
  ON public.training_consents (consented_by_person_id);

CREATE TABLE public.workouts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  -- Made by the client: the same workout sent twice is one.
  client_id uuid NOT NULL,
  -- Which there are is in packages/shared (TRAINING_FORMS): a new one needs no migration.
  form text NOT NULL CONSTRAINT workouts_form CHECK (form ~ '^[a-z][a-z_]{1,29}$'),
  started_at timestamptz NOT NULL,
  -- Where it was done, in time: the day it belongs to.
  time_zone text NOT NULL CONSTRAINT workouts_time_zone CHECK (char_length(time_zone) BETWEEN 1 AND 64),
  duration_s integer CONSTRAINT workouts_duration CHECK (duration_s BETWEEN 1 AND 604800),
  distance_m integer CONSTRAINT workouts_distance CHECK (distance_m BETWEEN 1 AND 2000000),
  climb_m integer CONSTRAINT workouts_climb CHECK (climb_m BETWEEN 0 AND 30000),
  -- What only this form has (a pool's length, a stroke), checked per form by the API.
  measures jsonb DEFAULT '{}' NOT NULL
    CONSTRAINT workouts_measures CHECK (jsonb_typeof(measures) = 'object'),
  sealed text,
  -- A club's session it is the person's own result of; the session may go.
  activity_id uuid REFERENCES public.activities (id) ON DELETE SET NULL,
  source text DEFAULT 'manual' NOT NULL
    CONSTRAINT workouts_source CHECK (source IN ('manual', 'gps', 'file')),
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workouts_client_unique UNIQUE (person_id, client_id)
);
CREATE INDEX workouts_person_idx ON public.workouts (person_id, started_at DESC, id);
CREATE INDEX workouts_activity_idx ON public.workouts (activity_id) WHERE activity_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_updated_at(t)
  FROM unnest(ARRAY['public.training_consents', 'public.workouts']::regclass[]) t;
SELECT history.enable_history('public.training_consents',
    redact => ARRAY['person_id', 'consented_by_person_id', 'merged_from']),
  history.enable_history('public.workouts',
    redact => ARRAY['person_id', 'client_id', 'form', 'started_at', 'time_zone', 'duration_s',
      'distance_m', 'climb_m', 'measures', 'sealed', 'activity_id', 'merged_from']);
--> statement-breakpoint

-- From this age the person decides about their own workouts; below it a
-- guardian does (the country packs' consent age; a test compares them).
CREATE FUNCTION app.training_consent_age() RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 13 $$;

-- Whose training the acting person reaches: their own, and that of the
-- children below the age whose parent or legal guardian they are. A person
-- without a birth date is an adult here. The API's trainingRights() is the
-- same rule (a test compares them). Evaluated once per statement.
CREATE FUNCTION app.training_people(p_below_age integer) RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN app.current_person_id() IS NULL THEN '{}'::uuid[]
    ELSE array_prepend(app.current_person_id(), ARRAY(
      SELECT p.id FROM public.guardianships g JOIN public.people p ON p.id = g.ward_person_id
      WHERE g.guardian_person_id = app.current_person_id()
        AND g.status = 'active' AND g.valid_to IS NULL
        AND g.kind IN ('parent', 'legal_guardian')
        AND extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
          p.birth_date::timestamp)) < p_below_age))
  END
$$;

CREATE FUNCTION app.may_read_training(p_person uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.is_system() OR p_person = ANY (app.training_people(app.adult_age(NULL)))
$$;
GRANT EXECUTE ON FUNCTION app.training_consent_age(), app.training_people(integer),
  app.may_read_training(uuid) TO laganda_app;
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['training_consents', 'workouts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_training ON public.%I FOR SELECT TO laganda_app
      USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[]))', t);
    -- One per command: a read then works out one list of people, not two.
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

-- The clubs' sessions of a person, for the function below only: it runs as the
-- owner, whom row-level security binds in the clubs' tables.
CREATE POLICY training_lookup ON public.clubs FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.group_memberships FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.schedule_entries FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.activity_invitees FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.activity_responses FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.attendance_records FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
-- Sessions somebody came to as a guest, without a call-up. Few rows.
CREATE INDEX attendance_records_guest_idx ON public.attendance_records (person_id, activity_id)
  WHERE guest;

-- The trainings and matches a person took part in or is expected at, in every
-- club they are or were in. Taking part is the leaders' mark; without one,
-- having answered yes. Leading a session is not one's own training. Starts
-- from the person's groups and guest marks, then each group's entries in the
-- range. Empty for whoever may not read the person's training.
CREATE FUNCTION app.training_sessions(
  p_person uuid, p_from timestamptz, p_to timestamptz, p_activity uuid DEFAULT NULL)
  RETURNS TABLE (activity_id uuid, club_id uuid, club_name text, kind text, kind_label text,
    title text, starts_at timestamptz, ends_at timestamptz, all_day boolean, place text, state text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    WITH hits AS (
      SELECT s.activity_id AS id, s.club_id AS club, s.kind AS k, s.kind_label AS label,
        s.title AS name, s.starts_at AS begins, s.ends_at AS ends, s.all_day AS whole_day,
        s.place AS at_place
      FROM public.group_memberships gm
      JOIN public.schedule_entries s ON s.group_id = gm.group_id
      WHERE gm.person_id = p_person AND gm.participates
        AND s.starts_at >= p_from AND s.starts_at < p_to
        AND (gm.valid_to IS NULL OR gm.valid_to > p_from)
        AND s.starts_at >= gm.valid_from AND (gm.valid_to IS NULL OR s.starts_at < gm.valid_to)
        AND s.status = 'scheduled' AND s.kind IN ('training', 'match')
        AND (p_activity IS NULL OR s.activity_id = p_activity)
        AND (NOT s.invitees_only OR EXISTS (
          SELECT 1 FROM public.activity_invitees i
          WHERE i.activity_id = s.activity_id AND i.person_id = p_person))
      UNION
      SELECT s.activity_id, s.club_id, s.kind, s.kind_label, s.title, s.starts_at, s.ends_at,
        s.all_day, s.place
      FROM (
        SELECT i.activity_id AS id FROM public.activity_invitees i
        WHERE i.person_id = p_person AND i.guest
        UNION
        SELECT a.activity_id FROM public.attendance_records a
        WHERE a.person_id = p_person AND a.guest
      ) g
      JOIN LATERAL (SELECT e.* FROM public.schedule_entries e WHERE e.activity_id = g.id
        ORDER BY e.group_id LIMIT 1) s ON true
      WHERE s.starts_at >= p_from AND s.starts_at < p_to
        AND s.status = 'scheduled' AND s.kind IN ('training', 'match')
        AND (p_activity IS NULL OR s.activity_id = p_activity)
    ), states AS (
      SELECT h.*, CASE
          WHEN a.role = 'leader' THEN NULL
          WHEN a.status = 'present' THEN 'attended'
          WHEN a.status IS NOT NULL THEN NULL
          WHEN r.status = 'not_attending' THEN NULL
          WHEN h.ends > now() THEN 'coming'
          WHEN r.status = 'attending' THEN 'said_yes'
        END AS st
      FROM hits h
      LEFT JOIN public.attendance_records a ON a.activity_id = h.id AND a.person_id = p_person
      LEFT JOIN public.activity_responses r ON r.activity_id = h.id AND r.person_id = p_person
    )
    SELECT t.id, t.club, c.name, t.k, t.label, t.name, t.begins, t.ends, t.whole_day, t.at_place, t.st
    FROM states t JOIN public.clubs c ON c.id = t.club
    WHERE t.st IS NOT NULL
    ORDER BY t.begins, t.id
    LIMIT 500;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
REVOKE EXECUTE ON FUNCTION app.training_sessions(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.training_sessions(uuid, timestamptz, timestamptz, uuid) TO laganda_app;
--> statement-breakpoint

-- A merge moves the training with the person, and undoing it moves it back. In
-- the database, since a club may merge its members without being allowed to
-- know that one of them has workouts at all. What the kept person already has
-- stays with the duplicate.
CREATE FUNCTION app.move_training_at_merge() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.merged_into_person_id IS NOT NULL THEN
    UPDATE public.workouts w SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE w.person_id = NEW.id AND NOT EXISTS (
      SELECT 1 FROM public.workouts k
      WHERE k.person_id = NEW.merged_into_person_id AND k.client_id = w.client_id);
    UPDATE public.training_consents c SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE c.person_id = NEW.id AND NOT EXISTS (
      SELECT 1 FROM public.training_consents k WHERE k.person_id = NEW.merged_into_person_id);
  ELSE
    UPDATE public.workouts SET person_id = NEW.id, merged_from = NULL
    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;
    UPDATE public.training_consents SET person_id = NEW.id, merged_from = NULL
    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER move_training_at_merge AFTER UPDATE OF merged_into_person_id ON public.people
  FOR EACH ROW WHEN (OLD.merged_into_person_id IS DISTINCT FROM NEW.merged_into_person_id)
  EXECUTE FUNCTION app.move_training_at_merge();
--> statement-breakpoint

-- Erasure: the workouts, the consent and what the history says of them.
CREATE FUNCTION privacy.erase_person_workouts(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_workouts uuid[];
  v_consents uuid[];
BEGIN
  WITH gone AS (DELETE FROM public.workouts WHERE person_id = p_person_id RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO v_workouts FROM gone;
  WITH gone AS (DELETE FROM public.training_consents WHERE person_id = p_person_id RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO v_consents FROM gone;
  IF cardinality(v_workouts) = 0 AND cardinality(v_consents) = 0 THEN
    RETURN false;
  END IF;
  DELETE FROM history.record_changes
  WHERE table_name = 'public.workouts' AND record_id = ANY (v_workouts);
  DELETE FROM history.record_changes
  WHERE table_name = 'public.training_consents' AND record_id = ANY (v_consents);
  RETURN true;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_workouts(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_workouts(uuid) TO laganda_retention;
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
    E'\n  -- My training (P3.25, ADR 0082).'
    || E'\n  v_changed := privacy.erase_person_workouts(p_person_id) OR v_changed;\n' || v_before);
END
$$;
