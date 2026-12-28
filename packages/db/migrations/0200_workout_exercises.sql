-- P3.25 part C (ADR 0082): the gym. A workout's exercises with their sets.
-- - One row per exercise of a workout, with its sets as whole numbers (times,
--   grams, seconds): they are always read and written together.
-- - An exercise is its name. The name is sealed, like a note; `exercise_key`
--   is a keyed hash of the person and it, so that "last time" and the progress are found by
--   the person's own index. No reference to a club's training library: a name
--   from there is copied, and stays readable whatever happens at the club.
-- - `person_id` and `started_at` repeat the workout's for that index. The
--   foreign key keeps the person right, also when a merge moves the workout.
-- - Reached as the workouts are: app.training_people(), asked once.

-- What the foreign key below points at.
ALTER TABLE public.workouts ADD CONSTRAINT workouts_id_person_unique UNIQUE (id, person_id);

CREATE TABLE public.workout_exercises (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  workout_id uuid NOT NULL,
  person_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  sort_order smallint NOT NULL CONSTRAINT workout_exercises_order CHECK (sort_order >= 0),
  exercise_key uuid NOT NULL,
  -- From a club's training library, not the person's own words (those are
  -- not shown to a guardian from the consent age).
  from_library boolean NOT NULL,
  sealed_name text NOT NULL,
  -- [{"reps": 5, "weightG": 60000, "seconds": null}, ...], checked by the API.
  sets jsonb DEFAULT '[]' NOT NULL
    CONSTRAINT workout_exercises_sets CHECK (jsonb_typeof(sets) = 'array'),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_exercises_workout_unique UNIQUE (workout_id, person_id, sort_order),
  CONSTRAINT workout_exercises_workout_fk FOREIGN KEY (workout_id, person_id)
    REFERENCES public.workouts (id, person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
-- "Last time", the progress, and the person's list of exercises.
CREATE INDEX workout_exercises_last_idx
  ON public.workout_exercises (person_id, exercise_key, started_at DESC, id);
--> statement-breakpoint

SELECT app.enable_updated_at('public.workout_exercises');
SELECT history.enable_history('public.workout_exercises',
  redact => ARRAY['workout_id', 'person_id', 'started_at', 'sort_order', 'exercise_key',
    'from_library', 'sealed_name', 'sets']);
--> statement-breakpoint

ALTER TABLE public.workout_exercises ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_training ON public.workout_exercises FOR SELECT TO laganda_app
  USING (app.is_system()
    OR person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[]));
CREATE POLICY own_training_insert ON public.workout_exercises FOR INSERT TO laganda_app
  WITH CHECK (app.is_system()
    OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]));
CREATE POLICY own_training_update ON public.workout_exercises FOR UPDATE TO laganda_app
  USING (app.is_system()
    OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]))
  WITH CHECK (app.is_system()
    OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]));
CREATE POLICY own_training_delete ON public.workout_exercises FOR DELETE TO laganda_app
  USING (app.is_system()
    OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]));
CREATE POLICY retention_access ON public.workout_exercises TO laganda_retention
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_exercises TO laganda_app;
GRANT SELECT, DELETE ON public.workout_exercises TO laganda_retention;
--> statement-breakpoint

-- Erasure takes the exercises along, and what the history says of them.
CREATE OR REPLACE FUNCTION privacy.erase_person_workouts(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_exercises uuid[];
  v_workouts uuid[];
  v_consents uuid[];
BEGIN
  WITH gone AS (DELETE FROM public.workout_exercises WHERE person_id = p_person_id RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO v_exercises FROM gone;
  WITH gone AS (DELETE FROM public.workouts WHERE person_id = p_person_id RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO v_workouts FROM gone;
  WITH gone AS (DELETE FROM public.training_consents WHERE person_id = p_person_id RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO v_consents FROM gone;
  IF cardinality(v_workouts) = 0 AND cardinality(v_consents) = 0 THEN
    RETURN false;
  END IF;
  DELETE FROM history.record_changes
  WHERE table_name = 'public.workout_exercises' AND record_id = ANY (v_exercises);
  DELETE FROM history.record_changes
  WHERE table_name = 'public.workouts' AND record_id = ANY (v_workouts);
  DELETE FROM history.record_changes
  WHERE table_name = 'public.training_consents' AND record_id = ANY (v_consents);
  RETURN true;
END
$$;
