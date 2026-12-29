-- P3.38 part A (ADR 0100): one's own training programmes, with their pictures
-- and films. Global tables, reached as the workouts are (migration 0187).
-- - A programme is written and read whole: title, sessions, exercises and texts
--   are one sealed value (AAD `training_programmes:<id>`).
-- - `training_media`: a picture or film, first loose (unused), then in one
--   programme. Taken out of it, the row goes, and its files with it. From
--   the consent age a guardian does not reach them at all.
-- - A workout remembers which session of which programme it was.

CREATE TABLE public.training_programmes (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  -- Made by the client: the same programme sent twice is one.
  client_id uuid NOT NULL,
  -- One more at each change: two devices do not write over each other.
  revision integer DEFAULT 1 NOT NULL CONSTRAINT training_programmes_revision CHECK (revision > 0),
  sealed text NOT NULL,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_programmes_client_unique UNIQUE (person_id, client_id)
);

CREATE TABLE public.training_media (
  id uuid PRIMARY KEY NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  -- Null: uploaded and not saved in a programme yet.
  programme_id uuid REFERENCES public.training_programmes (id) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT training_media_kind CHECK (kind IN ('picture', 'film')),
  state text DEFAULT 'uploading' NOT NULL
    CONSTRAINT training_media_state CHECK (state IN ('uploading', 'processing', 'ready', 'refused')),
  shows text NOT NULL CONSTRAINT training_media_shows CHECK (shows IN ('nobody', 'self', 'adult')),
  content_type text NOT NULL,
  -- Of the upload, then of what is kept.
  size bigint NOT NULL CONSTRAINT training_media_size CHECK (size BETWEEN 1 AND 419430400),
  has_sound boolean DEFAULT false NOT NULL,
  width integer,
  height integer,
  seconds integer CONSTRAINT training_media_seconds CHECK (seconds BETWEEN 1 AND 120),
  -- How often the worker has started on it.
  tries smallint DEFAULT 0 NOT NULL,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_media_ready
    CHECK (state <> 'ready' OR (width >= 1 AND height >= 1 AND (kind = 'picture' OR seconds >= 1)))
);
CREATE INDEX training_media_person_idx ON public.training_media (person_id);
CREATE INDEX training_media_programme_idx ON public.training_media (programme_id)
  WHERE programme_id IS NOT NULL;
-- What the worker still has to do, and what nobody saved. Few rows.
CREATE INDEX training_media_open_idx ON public.training_media (created_at)
  WHERE state <> 'ready' OR programme_id IS NULL;

ALTER TABLE public.workouts
  ADD COLUMN programme_id uuid REFERENCES public.training_programmes (id) ON DELETE SET NULL,
  ADD COLUMN programme_session_id uuid;
CREATE INDEX workouts_programme_idx ON public.workouts (programme_id, programme_session_id, started_at DESC)
  WHERE programme_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_updated_at(t)
  FROM unnest(ARRAY['public.training_programmes', 'public.training_media']::regclass[]) t;
SELECT history.enable_history('public.training_programmes',
    redact => ARRAY['person_id', 'client_id', 'sealed', 'merged_from']),
  history.enable_history('public.training_media',
    redact => ARRAY['person_id', 'programme_id', 'kind', 'shows', 'content_type', 'size',
      'has_sound', 'width', 'height', 'seconds', 'merged_from']),
  history.enable_history('public.workouts',
    redact => ARRAY['person_id', 'client_id', 'form', 'started_at', 'time_zone', 'duration_s',
      'distance_m', 'climb_m', 'measures', 'sealed', 'activity_id', 'programme_id',
      'programme_session_id', 'merged_from']);
--> statement-breakpoint

DO $$
DECLARE
  t text;
  v_read text;
BEGIN
  FOREACH t IN ARRAY ARRAY['training_programmes', 'training_media'] LOOP
    -- A guardian of a child from the consent age sees that there is a
    -- programme (the API shows no more), never a picture or a film.
    v_read := CASE t WHEN 'training_programmes' THEN 'app.adult_age(NULL)'
      ELSE 'app.training_consent_age()' END;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_training ON public.%I FOR SELECT TO laganda_app
      USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(%s))::uuid[]))', t, v_read);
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

-- However a picture or film goes (taken out, its programme, the consent, an
-- erasure), its files go too.
CREATE FUNCTION app.training_media_deleted() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO outbox.events (type, payload, idempotency_key)
  VALUES ('training.media.deleted', jsonb_build_object('mediaId', OLD.id),
    'training.media.deleted:' || OLD.id || ':' || uuidv7());
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION app.training_media_deleted() FROM PUBLIC;
CREATE TRIGGER training_media_deleted AFTER DELETE ON public.training_media
  FOR EACH ROW EXECUTE FUNCTION app.training_media_deleted();
--> statement-breakpoint

-- A merge moves them with the workouts, and undoing it moves them back.
CREATE OR REPLACE FUNCTION app.move_training_at_merge() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.merged_into_person_id IS NOT NULL THEN
    UPDATE public.workouts w SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE w.person_id = NEW.id AND NOT EXISTS (
      SELECT 1 FROM public.workouts k
      WHERE k.person_id = NEW.merged_into_person_id AND k.client_id = w.client_id);
    UPDATE public.training_programmes w SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE w.person_id = NEW.id AND NOT EXISTS (
      SELECT 1 FROM public.training_programmes k
      WHERE k.person_id = NEW.merged_into_person_id AND k.client_id = w.client_id);
    -- With its programme; a loose one always.
    UPDATE public.training_media m SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE m.person_id = NEW.id AND (m.programme_id IS NULL OR EXISTS (
      SELECT 1 FROM public.training_programmes k
      WHERE k.id = m.programme_id AND k.person_id = NEW.merged_into_person_id));
    UPDATE public.training_consents c SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE c.person_id = NEW.id AND NOT EXISTS (
      SELECT 1 FROM public.training_consents k WHERE k.person_id = NEW.merged_into_person_id);
  ELSE
    UPDATE public.workouts SET person_id = NEW.id, merged_from = NULL
    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;
    UPDATE public.training_programmes SET person_id = NEW.id, merged_from = NULL
    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;
    -- One in a programme goes where the programme is, whoever added it since.
    UPDATE public.training_media m SET person_id = NEW.id, merged_from = NULL
    WHERE m.person_id = OLD.merged_into_person_id AND CASE
      WHEN m.programme_id IS NULL THEN m.merged_from = NEW.id
      ELSE EXISTS (SELECT 1 FROM public.training_programmes p
        WHERE p.id = m.programme_id AND p.person_id = NEW.id) END;
    UPDATE public.training_consents SET person_id = NEW.id, merged_from = NULL
    WHERE person_id = OLD.merged_into_person_id AND merged_from = NEW.id;
  END IF;
  -- A workout does not point at a programme that is the other person's now.
  UPDATE public.workouts w SET programme_id = NULL, programme_session_id = NULL
  FROM public.training_programmes p
  WHERE w.programme_id = p.id AND w.person_id <> p.person_id
    AND p.person_id IN (NEW.id, coalesce(NEW.merged_into_person_id, OLD.merged_into_person_id));
  RETURN NULL;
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
  FOREACH v_table IN ARRAY ARRAY['workout_exercises', 'workouts', 'training_media',
      'training_programmes', 'training_consents'] LOOP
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
