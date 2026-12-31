-- SPDX-License-Identifier: AGPL-3.0-only
-- Training programmes between friends (P3.38 part C, ADR 0100;
-- docs/dpia-my-training.md, sections 12 and 14).
-- - `friend_programmes`: one row for each friend a programme is given to. It
--   names no person: who gave it and who got it follow from the friendship,
--   so ending that, a consent taken back, erasing somebody and merging
--   duplicates take it along.
-- - Whoever adds one gets a copy of their own in `training_programmes`, which
--   never changes by itself and names nobody either.
-- - The giver is never told what the friend did with it. So nothing they see,
--   count or are refused may depend on that: their line and the limits follow
--   the time alone, the pictures and films hang on the row and not on the
--   copy, and one that a report keeps is gone for its owner all the same when
--   they delete it (`training_media.gone_at`).
-- - `friend_programme_reports`: "Anmäl", on the same road as a comment between
--   friends. It hides the programme by being open; nothing is marked on it.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

CREATE TABLE public.friend_programmes (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  friendship_id uuid NOT NULL REFERENCES public.training_friendships (id) ON DELETE CASCADE,
  -- Which of the two gave it: the one who asked to be friends, or the other.
  from_asker boolean NOT NULL,
  -- Made by the client: the same programme given twice is one.
  client_id uuid NOT NULL,
  -- What it was made from, and its revision then.
  -- No foreign key: the giver's own may be gone, which is looked at when it
  -- matters, instead of here for every programme that anybody deletes.
  source_programme_id uuid NOT NULL,
  source_revision integer NOT NULL
    CONSTRAINT friend_programmes_source_revision CHECK (source_revision > 0),
  -- 1, and one more each time the giver gives the newest version.
  revision integer NOT NULL DEFAULT 1 CONSTRAINT friend_programmes_revision CHECK (revision > 0),
  -- ProgrammeContent, AAD `friend_programmes:<id>`. Null when it is offered no more.
  sealed text,
  -- The title and the number of sessions, for lists. AAD `friend_programmes:<id>:head`.
  sealed_head text NOT NULL,
  -- Pictures or films stayed with the giver, who is told so.
  media_left_out boolean NOT NULL,
  -- When this version was given. It can be added for 30 days from then.
  offered_at timestamptz DEFAULT now() NOT NULL,
  -- "Inte nu", or a copy that was deleted. The giver is not told.
  put_aside boolean NOT NULL DEFAULT false,
  -- Kept a day, for it counts among the day's ten; and as long as there is a
  -- copy, so that the copy can be reported.
  taken_back_at timestamptz,
  -- A report took it away from the friend. The giver is not told.
  removed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT friend_programmes_client_unique UNIQUE (friendship_id, from_asker, client_id)
);
-- The giver's lines, newest first, friend by friend.
CREATE INDEX friend_programmes_given_idx
  ON public.friend_programmes (friendship_id, from_asker, id DESC);
CREATE INDEX friend_programmes_offered_idx ON public.friend_programmes (friendship_id, offered_at);
-- The daily clean-up.
CREATE INDEX friend_programmes_age_idx ON public.friend_programmes (offered_at)
  WHERE sealed IS NOT NULL;
CREATE INDEX friend_programmes_taken_back_idx ON public.friend_programmes (taken_back_at)
  WHERE taken_back_at IS NOT NULL;
--> statement-breakpoint

-- A copy: of which one, which revision and when that was given. Kept with it
-- when the other is gone. Whose it was is not in it.
ALTER TABLE public.training_programmes
  ADD COLUMN friend_origin_id uuid,
  ADD COLUMN friend_revision integer,
  ADD COLUMN friend_given_at timestamptz;
ALTER TABLE public.training_programmes ADD CONSTRAINT training_programmes_from_friend CHECK (
  num_nonnulls(friend_origin_id, friend_revision, friend_given_at) IN (0, 3)
    AND num_nonnulls(friend_origin_id, given_origin_id) < 2) NOT VALID;
CREATE INDEX training_programmes_friend_idx ON public.training_programmes (friend_origin_id)
  WHERE friend_origin_id IS NOT NULL;
-- Where a picture or film is shown: also in what was given to a friend.
ALTER TABLE public.training_media_uses ADD COLUMN friend_programme_id uuid
  REFERENCES public.friend_programmes (id) ON DELETE CASCADE;
ALTER TABLE public.training_media_uses DROP CONSTRAINT training_media_uses_one;
ALTER TABLE public.training_media_uses ADD CONSTRAINT training_media_uses_one CHECK (
  num_nonnulls(given_programme_id, programme_id, friend_programme_id) = 1) NOT VALID;
CREATE UNIQUE INDEX training_media_uses_friend_unique
  ON public.training_media_uses (friend_programme_id, media_id)
  WHERE friend_programme_id IS NOT NULL;
-- Deleted by its owner while a report between friends keeps it: gone for the
-- owner as any other, who is not told that there is a report.
ALTER TABLE public.training_media ADD COLUMN gone_at timestamptz;
CREATE INDEX training_media_gone_idx ON public.training_media (gone_at) WHERE gone_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.training_programmes VALIDATE CONSTRAINT training_programmes_from_friend;
ALTER TABLE public.training_media_uses VALIDATE CONSTRAINT training_media_uses_one;
--> statement-breakpoint

-- "Anmäl", with a copy of the programme, as for a comment between friends
-- (migration 0233): of those under 18 to the safeguarding officers of the club
-- whose team the two have in common; between adults, without a club, to those
-- who moderate for whoever runs the server.
CREATE TABLE public.friend_programme_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid REFERENCES public.clubs (id),
  -- The friend_programmes row's ID, also when it is gone: its copy has it.
  origin_id uuid NOT NULL,
  -- What was read: judged as harmless, the same person does not hide it again.
  origin_revision integer NOT NULL
    CONSTRAINT friend_programme_reports_revision CHECK (origin_revision > 0),
  reporter_person_id uuid NOT NULL REFERENCES public.people (id),
  reported_person_id uuid NOT NULL REFERENCES public.people (id),
  reason text NOT NULL CONSTRAINT friend_programme_reports_reason
    CHECK (reason IN ('bullying', 'inappropriate', 'unsafe_contact', 'self_harm', 'other')),
  note text CONSTRAINT friend_programme_reports_note_length CHECK (char_length(note) <= 1000),
  -- When that version was given.
  written_at timestamptz NOT NULL,
  -- ProgrammeContent, AAD `friend_programme_reports:<id>`.
  sealed text NOT NULL,
  -- The pictures and films that were in it: kept until it has been judged.
  media_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT friend_programme_reports_status CHECK (status IN ('open', 'closed')),
  outcome text CONSTRAINT friend_programme_reports_outcome
    CHECK (outcome IN ('no_action', 'programme_removed', 'referred')),
  outcome_note text CONSTRAINT friend_programme_reports_outcome_note_length
    CHECK (char_length(outcome_note) <= 1000),
  closed_by_person_id uuid REFERENCES public.people (id),
  closed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT friend_programme_reports_closed
    CHECK ((status = 'closed') = (closed_at IS NOT NULL AND outcome IS NOT NULL)),
  CONSTRAINT friend_programme_reports_not_by_oneself
    CHECK (closed_by_person_id IS DISTINCT FROM reported_person_id)
);
CREATE INDEX friend_programme_reports_club_idx
  ON public.friend_programme_reports (club_id, status, id DESC);
CREATE INDEX friend_programme_reports_operators_idx
  ON public.friend_programme_reports (id DESC) WHERE club_id IS NULL;
CREATE INDEX friend_programme_reports_waiting_idx
  ON public.friend_programme_reports (id DESC) WHERE club_id IS NULL AND status = 'open';
-- What is hidden now: few rows, asked for by everything that shows a programme.
CREATE INDEX friend_programme_reports_hidden_idx ON public.friend_programme_reports (origin_id)
  WHERE status = 'open' OR outcome = 'referred';
CREATE INDEX friend_programme_reports_origin_idx ON public.friend_programme_reports (origin_id);
CREATE INDEX friend_programme_reports_closed_idx
  ON public.friend_programme_reports (closed_at) WHERE closed_at IS NOT NULL;
CREATE INDEX friend_programme_reports_reporter_idx
  ON public.friend_programme_reports (reporter_person_id);
CREATE INDEX friend_programme_reports_reported_idx
  ON public.friend_programme_reports (reported_person_id);
--> statement-breakpoint

SELECT app.enable_updated_at(t)
FROM unnest(ARRAY['public.friend_programmes', 'public.friend_programme_reports']::regclass[]) t;
SELECT history.enable_history('public.friend_programmes',
    redact => ARRAY['friendship_id', 'from_asker', 'client_id', 'source_programme_id', 'sealed',
      'sealed_head', 'media_left_out', 'put_aside', 'removed_at']),
  history.enable_history('public.friend_programme_reports',
    redact => ARRAY['origin_id', 'note', 'sealed', 'media_ids', 'outcome_note',
      'reporter_person_id', 'reported_person_id']),
  history.enable_history('public.training_programmes',
    redact => ARRAY['person_id', 'client_id', 'sealed', 'merged_from', 'given_origin_id',
      'given_revision', 'given_at', 'given_club_id', 'given_by_person_id', 'given_to_one',
      'friend_origin_id', 'friend_revision', 'friend_given_at']),
  history.enable_history('public.training_media_uses',
    redact => ARRAY['media_id', 'given_programme_id', 'programme_id', 'friend_programme_id']),
  history.enable_history('public.training_media',
    redact => ARRAY['person_id', 'programme_id', 'kind', 'shows', 'content_type', 'size',
      'has_sound', 'width', 'height', 'seconds', 'merged_from', 'gone_at']);
--> statement-breakpoint

-- What was given is read and written by the functions below alone.
ALTER TABLE public.friend_programmes ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON public.friend_programmes TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY retention_access ON public.friend_programmes TO laganda_retention
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.friend_programmes TO laganda_app;
GRANT SELECT, DELETE ON public.friend_programmes TO laganda_retention;

CREATE POLICY not_gone ON public.training_media AS RESTRICTIVE FOR ALL TO laganda_app
  USING (gone_at IS NULL OR app.is_system()) WITH CHECK (true);

SELECT app.enable_tenant_rls('public.friend_programme_reports');
CREATE POLICY operators_read ON public.friend_programme_reports FOR SELECT TO laganda_app
  USING (club_id IS NULL AND (SELECT app.has_operator_capability('forum'))
    AND reported_person_id <> (SELECT app.current_person_id()));
CREATE POLICY operators_close ON public.friend_programme_reports FOR UPDATE TO laganda_app
  USING (club_id IS NULL AND (SELECT app.has_operator_capability('forum'))
    AND reported_person_id <> (SELECT app.current_person_id()))
  WITH CHECK (club_id IS NULL);
CREATE POLICY system_access ON public.friend_programme_reports TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY training_lookup ON public.friend_programme_reports TO laganda_owner
  USING (app.setting('app.lookup') = 'training') WITH CHECK (app.setting('app.lookup') = 'training');
GRANT SELECT, INSERT, UPDATE, DELETE ON public.friend_programme_reports TO laganda_app;
GRANT SELECT, DELETE ON public.friend_programme_reports TO laganda_retention;
--> statement-breakpoint

-- --- Parts of the functions below; nobody else calls them ------------------------------------------

-- It can be read and added by the friend, as far as time and the giver go.
CREATE FUNCTION app.friend_programme_offered(g public.friend_programmes) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.sealed IS NOT NULL AND g.taken_back_at IS NULL AND g.removed_at IS NULL
    AND g.offered_at > now() - interval '30 days'
$$;

-- A report hides it from the friend, and from their guardians and the copy.
CREATE FUNCTION app.friend_programme_held(p_origin uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.friend_programme_reports r
    WHERE r.origin_id = p_origin AND (r.status = 'open' OR r.outcome = 'referred'))
$$;

-- What a report between friends keeps. The owner is never told, so this is not
-- app.training_media_held(), which hides a picture from its owner.
CREATE FUNCTION app.friend_media_held() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ids uuid[];
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT coalesce(array_agg(DISTINCT m.id), '{}') INTO v_ids
  FROM public.friend_programme_reports r CROSS JOIN LATERAL unnest(r.media_ids) AS m (id)
  WHERE r.status = 'open' OR r.outcome = 'referred';
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_ids;
END
$$;

-- As before (migration 0211), and what is hidden between friends.
CREATE OR REPLACE FUNCTION app.given_origins_held() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ids uuid[];
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT coalesce(array_agg(h.origin_id), '{}') INTO v_ids FROM (
    SELECT r.origin_id FROM public.given_programme_reports r
    WHERE r.status = 'open' OR r.outcome = 'referred'
    UNION
    SELECT r.origin_id FROM public.friend_programme_reports r
    WHERE r.status = 'open' OR r.outcome = 'referred') h;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_ids;
END
$$;

-- Goes when nothing shows it any more; not while a report holds it. One that a
-- report between friends holds is gone for its owner all the same.
CREATE OR REPLACE FUNCTION app.drop_unused_training_media(p_ids uuid[]) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- Mostly a programme without pictures: nothing to look for.
  IF cardinality(p_ids) = 0 THEN
    RETURN;
  END IF;
  UPDATE public.training_media m SET gone_at = now()
  WHERE m.id = ANY (p_ids) AND m.programme_id IS NULL AND m.gone_at IS NULL
    AND m.id = ANY (app.friend_media_held())
    AND NOT EXISTS (SELECT 1 FROM public.training_media_uses u WHERE u.media_id = m.id);
  DELETE FROM public.training_media m
  WHERE m.id = ANY (p_ids) AND m.programme_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.training_media_uses u WHERE u.media_id = m.id)
    AND m.id <> ALL (app.training_media_held()) AND m.id <> ALL (app.friend_media_held());
END
$$;
--> statement-breakpoint

-- Deletes some of a person's pictures and films, from everything that shows
-- them; not while a report about a leader's programme holds one. How many went.
CREATE FUNCTION app.delete_training_media(p_ids uuid[]) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ids uuid[];
  v_kept uuid[];
BEGIN
  SELECT coalesce(array_agg(m.id), '{}') INTO v_ids FROM public.training_media m
  WHERE m.id = ANY (p_ids) AND m.gone_at IS NULL AND m.id <> ALL (app.training_media_held())
    AND (app.is_system() OR m.person_id = ANY (app.training_people(app.training_consent_age())));
  SELECT coalesce(array_agg(x.id), '{}') INTO v_kept FROM unnest(v_ids) AS x (id)
  WHERE x.id = ANY (app.friend_media_held());
  DELETE FROM public.training_media_uses u WHERE u.media_id = ANY (v_kept);
  UPDATE public.training_media m SET gone_at = now(), programme_id = NULL WHERE m.id = ANY (v_kept);
  DELETE FROM public.training_media m WHERE m.id = ANY (v_ids) AND m.id <> ALL (v_kept);
  RETURN cardinality(v_ids);
END
$$;

-- As before (migration 0211), with what friends have.
CREATE OR REPLACE FUNCTION app.training_programme_goes() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  IF EXISTS (SELECT 1 FROM public.training_media m WHERE m.programme_id = OLD.id) THEN
    UPDATE public.training_media m SET programme_id = NULL
    WHERE m.programme_id = OLD.id AND (m.id = ANY (app.training_media_held())
      OR EXISTS (SELECT 1 FROM public.training_media_uses u WHERE u.media_id = m.id));
    UPDATE public.training_media m SET programme_id = NULL, gone_at = now()
    WHERE m.programme_id = OLD.id AND m.id = ANY (app.friend_media_held());
  END IF;
  IF OLD.given_to_one THEN
    DELETE FROM public.given_programmes p
    WHERE p.id = OLD.given_origin_id AND p.for_person_id = OLD.person_id;
  ELSIF OLD.given_origin_id IS NOT NULL THEN
    UPDATE public.given_programme_answers a SET answer = 'put_aside', programme_id = NULL
    WHERE a.given_programme_id = OLD.given_origin_id AND a.person_id = OLD.person_id;
  ELSIF OLD.friend_origin_id IS NOT NULL THEN
    UPDATE public.friend_programmes g SET put_aside = true WHERE g.id = OLD.friend_origin_id;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN OLD;
END
$$;

-- As before (migration 0211), but for what its owner has deleted.
CREATE OR REPLACE FUNCTION app.training_media_given(p_person uuid, p_cursor uuid, p_limit integer)
  RETURNS SETOF public.training_media
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.* FROM public.training_media m
  WHERE m.person_id = p_person AND p_person = ANY (app.training_people(app.training_consent_age()))
    AND (p_cursor IS NULL OR m.id < p_cursor) AND m.gone_at IS NULL
    AND EXISTS (SELECT 1 FROM public.training_media_uses u WHERE u.media_id = m.id)
    AND m.id <> ALL ((SELECT app.training_media_held())::uuid[])
  ORDER BY m.id DESC LIMIT p_limit
$$;
DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.use_given_media(uuid,uuid[])'::regprocedure);
  v_own CONSTANT text := 'WHERE m.id = ANY (p_ids) AND m.person_id = v_me AND m.id <> ALL (app.training_media_held())';
BEGIN
  IF strpos(v_definition, v_own) = 0 THEN
    RAISE EXCEPTION 'app.use_given_media() has changed: add the line of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_own, v_own || ' AND m.gone_at IS NULL');
END
$$;
--> statement-breakpoint

-- --- The giver's -------------------------------------------------------------------------------------

-- What the acting person gives of these: their own, from when they were an
-- adult if it shows somebody. Nothing at all from somebody under 18.
CREATE FUNCTION app.friend_media_allowed(p_ids uuid[]) RETURNS TABLE (id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.id FROM public.training_media m JOIN public.people h ON h.id = m.person_id
  WHERE m.id = ANY (p_ids) AND m.person_id = app.current_person_id()
    AND m.state <> 'refused' AND m.gone_at IS NULL AND m.id <> ALL (app.training_media_held())
    AND app.training_age(h.birth_date) >= app.adult_age(NULL)
    AND (m.shows = 'nobody' OR extract(year FROM age((m.created_at AT TIME ZONE 'UTC')::date::timestamp,
      h.birth_date::timestamp)) >= app.adult_age(NULL))
$$;

-- How many the acting person has given since yesterday: also those taken back.
-- A part of the functions below.
CREATE FUNCTION app.friend_programmes_today(p_person uuid) RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(given.n), 0)::integer FROM public.training_friendships f
  CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.friend_programmes g
    WHERE g.friendship_id = f.id AND g.from_asker = (f.asked_by_person_id = p_person)
      AND g.offered_at > now() - interval '1 day') given
  WHERE f.asked_by_person_id = p_person OR f.asked_person_id = p_person
$$;
-- How many wait with this friend: by the time alone. Whether one of them was
-- added, put aside or taken away would show in the giver's refusals.
CREATE FUNCTION app.friend_programmes_waiting(p_friendship uuid, p_from_asker boolean)
  RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::integer FROM public.friend_programmes g
  WHERE g.friendship_id = p_friendship AND g.from_asker = p_from_asker
    AND g.offered_at > now() - interval '30 days' AND g.taken_back_at IS NULL
$$;

-- Those of these people who are the acting person's friends now, held until the
-- end of the transaction so that ending it waits. `given_id`: given already
-- with this client ID. Fewer rows than asked for: the API refuses the whole.
CREATE FUNCTION app.friends_to_give_to(p_friends uuid[], p_client uuid)
  RETURNS TABLE (friend_id uuid, friendship_id uuid, young boolean, given_id uuid,
    waiting integer, today integer)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  PERFORM 1 FROM public.training_friend_shares s
  WHERE s.person_id = ANY (p_friends || v_me) ORDER BY s.person_id FOR UPDATE;
  RETURN QUERY
    SELECT x.id, f.id, f.young, (SELECT g.id FROM public.friend_programmes g
        WHERE g.friendship_id = f.id AND g.from_asker = (f.asked_by_person_id = v_me)
          AND g.client_id = p_client),
      app.friend_programmes_waiting(f.id, f.asked_by_person_id = v_me),
      (SELECT app.friend_programmes_today(v_me))
    FROM unnest(p_friends) AS x (id)
    JOIN public.training_friendships f
      ON least(f.asked_by_person_id, f.asked_person_id) = least(v_me, x.id)
      AND greatest(f.asked_by_person_id, f.asked_person_id) = greatest(v_me, x.id)
    WHERE app.friendship_counts(f);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- Gives a programme that the acting person has written, to one friend for each
-- ID. The caller has the friends from the function above. How many it was.
CREATE FUNCTION app.give_friend_programmes(p_programme uuid, p_revision integer, p_client uuid,
    p_left_out boolean, p_ids uuid[], p_friendships uuid[], p_sealed text[], p_heads text[],
    p_media uuid[]) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_count integer;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  -- Never a leader's or a friend's: whoever wrote it has not given it to more.
  PERFORM 1 FROM public.training_programmes p
  WHERE p.id = p_programme AND p.person_id = v_me AND p.revision = p_revision
    AND p.given_origin_id IS NULL AND p.friend_origin_id IS NULL FOR SHARE;
  IF NOT FOUND THEN
    PERFORM set_config('app.lookup', v_lookup, true);
    RETURN 0;
  END IF;
  INSERT INTO public.friend_programmes (id, friendship_id, from_asker, client_id,
    source_programme_id, source_revision, sealed, sealed_head, media_left_out)
  SELECT n.id, f.id, f.asked_by_person_id = v_me, p_client, p_programme, p_revision, n.sealed,
    n.head, p_left_out
  FROM unnest(p_ids, p_friendships, p_sealed, p_heads) AS n (id, friendship_id, sealed, head)
  JOIN public.training_friendships f ON f.id = n.friendship_id
  WHERE v_me IN (f.asked_by_person_id, f.asked_person_id) AND app.friendship_counts(f);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM app.show_friend_media(p_ids, p_media);
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_count;
END
$$;

-- Puts these pictures and films in what was given just now. What was in an
-- earlier version stays: a copy of that one shows it. A part of the functions
-- around it.
CREATE FUNCTION app.show_friend_media(p_gifts uuid[], p_media uuid[]) RETURNS void
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF cardinality(p_media) = 0 THEN
    RETURN;
  END IF;
  -- Held, so that taking one back waits.
  PERFORM 1 FROM public.training_media m WHERE m.id = ANY (p_media) FOR UPDATE;
  INSERT INTO public.training_media_uses (media_id, friend_programme_id)
  SELECT m.id, g.id FROM app.friend_media_allowed(p_media) m
  CROSS JOIN public.friend_programmes g
  JOIN public.training_friendships f ON f.id = g.friendship_id AND NOT f.young
  WHERE g.id = ANY (p_gifts) AND NOT EXISTS (SELECT 1 FROM public.training_media_uses u
    WHERE u.friend_programme_id = g.id AND u.media_id = m.id);
END
$$;

-- One that the acting person has given and that stands, held with the two as
-- above, to give the newest version of it.
CREATE FUNCTION app.friend_programme_to_renew(p_id uuid)
  RETURNS TABLE (young boolean, programme_id uuid, source_revision integer, waiting integer,
    today integer, counts_waiting boolean, counts_today boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT x.* INTO f FROM public.training_friendships x
  WHERE x.id = (SELECT y.friendship_id FROM public.friend_programmes y WHERE y.id = p_id);
  PERFORM app.lock_friend_shares(f.asked_by_person_id, f.asked_person_id);
  RETURN QUERY
    SELECT f.young, (SELECT p.id FROM public.training_programmes p
        WHERE p.id = g.source_programme_id), g.source_revision,
      app.friend_programmes_waiting(f.id, g.from_asker), app.friend_programmes_today(v_me),
      g.offered_at > now() - interval '30 days', g.offered_at > now() - interval '1 day'
    FROM public.friend_programmes g
    WHERE g.id = p_id AND g.taken_back_at IS NULL AND app.friendship_counts(f)
      AND v_me = CASE WHEN g.from_asker THEN f.asked_by_person_id ELSE f.asked_person_id END;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The same row with another text. A copy that was made of it stays as it is.
-- What a report took away is not offered again; the giver sees no difference.
CREATE FUNCTION app.renew_friend_programme(p_id uuid, p_source_revision integer,
    p_left_out boolean, p_sealed text, p_head text, p_media uuid[]) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_done boolean;
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT x.* INTO f FROM public.training_friendships x
  WHERE x.id = (SELECT y.friendship_id FROM public.friend_programmes y WHERE y.id = p_id);
  UPDATE public.friend_programmes g SET revision = g.revision + 1,
    source_revision = p_source_revision, media_left_out = p_left_out, sealed_head = p_head,
    sealed = p_sealed, offered_at = now()
  WHERE g.id = p_id AND g.taken_back_at IS NULL
    AND app.friendship_counts(f)
    AND v_me = CASE WHEN g.from_asker THEN f.asked_by_person_id ELSE f.asked_person_id END;
  v_done := FOUND;
  IF v_done THEN
    PERFORM app.show_friend_media(ARRAY[p_id], p_media);
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_done;
END
$$;

-- Taken back: gone for a friend who has not added it, and its pictures and
-- films for whoever has. The text that was added is the friend's.
CREATE FUNCTION app.take_back_friend_programme(p_id uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_done boolean;
  v_media uuid[];
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT x.* INTO f FROM public.training_friendships x
  WHERE x.id = (SELECT y.friendship_id FROM public.friend_programmes y WHERE y.id = p_id);
  UPDATE public.friend_programmes g SET taken_back_at = now(), sealed = NULL
  WHERE g.id = p_id AND g.taken_back_at IS NULL
    AND v_me = CASE WHEN g.from_asker THEN f.asked_by_person_id ELSE f.asked_person_id END;
  v_done := FOUND;
  IF v_done THEN
    WITH gone AS (DELETE FROM public.training_media_uses u WHERE u.friend_programme_id = p_id
      RETURNING u.media_id)
    SELECT coalesce(array_agg(g.media_id), '{}') INTO v_media FROM gone g;
    PERFORM app.drop_unused_training_media(v_media);
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_done;
END
$$;

-- What a person has given that stands, newest first, or these of them with
-- their texts; for themselves and for a guardian of somebody under 18. Never
-- anything of what the friend did with it, nor that a report has been made.
CREATE FUNCTION app.friend_programmes_given(p_person uuid, p_cursor uuid, p_limit integer,
    p_ids uuid[] DEFAULT NULL)
  RETURNS TABLE (id uuid, friend jsonb, sealed text, sealed_head text, revision integer,
    given_at timestamptz, offered_at timestamptz, media_left_out boolean, programme_id uuid,
    newer boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT l.id, app.training_friend_name(CASE f.asked_by_person_id WHEN p_person
        THEN f.asked_person_id ELSE f.asked_by_person_id END),
      CASE WHEN p_ids IS NOT NULL THEN l.sealed END, l.sealed_head, l.revision, l.created_at,
      l.offered_at, l.media_left_out, p.id, coalesce(p.revision > l.source_revision, false)
    FROM public.training_friendships f CROSS JOIN LATERAL (
      SELECT * FROM public.friend_programmes g
      WHERE g.friendship_id = f.id AND g.from_asker = (f.asked_by_person_id = p_person)
        AND g.taken_back_at IS NULL AND (p_cursor IS NULL OR g.id < p_cursor)
        AND (p_ids IS NULL OR g.id = ANY (p_ids))
      ORDER BY g.id DESC LIMIT p_limit) l
    LEFT JOIN public.training_programmes p ON p.id = l.source_programme_id
    WHERE (f.asked_by_person_id = p_person OR f.asked_person_id = p_person)
      AND f.status = 'friends' AND app.friendship_counts(f)
      -- Asked for by ID: only of whom these were given to.
      AND (p_ids IS NULL OR f.id = ANY (ARRAY(SELECT x.friendship_id
        FROM public.friend_programmes x WHERE x.id = ANY (p_ids))))
    ORDER BY l.id DESC LIMIT p_limit;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

-- --- The friend's ------------------------------------------------------------------------------------

-- What a person has been offered and not added, newest first; or one of them,
-- added or not. For themselves and for a guardian of somebody under 18.
CREATE FUNCTION app.friend_programmes_got(p_person uuid, p_id uuid DEFAULT NULL)
  RETURNS TABLE (id uuid, friend jsonb, sealed text, sealed_head text, revision integer,
    offered_at timestamptz, put_aside boolean, copy_id uuid, copy_revision integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    -- Those who have given something, each asked about once.
    SELECT g.id, app.training_friend_name(CASE WHEN g.from_asker THEN (h.f).asked_by_person_id
        ELSE (h.f).asked_person_id END),
      CASE WHEN p_id IS NOT NULL THEN g.sealed END, g.sealed_head, g.revision, g.offered_at,
      g.put_aside, c.id, c.friend_revision
    FROM (SELECT f FROM public.training_friendships f
      WHERE (f.asked_by_person_id = p_person OR f.asked_person_id = p_person)
        AND f.status = 'friends' AND EXISTS (SELECT 1 FROM public.friend_programmes x
          WHERE x.friendship_id = f.id AND x.from_asker = (f.asked_person_id = p_person)
            AND x.offered_at > now() - interval '30 days' AND (p_id IS NULL OR x.id = p_id))
      OFFSET 0) h
    CROSS JOIN LATERAL (SELECT * FROM public.friend_programmes x
      WHERE x.friendship_id = (h.f).id AND x.from_asker = ((h.f).asked_person_id = p_person)
        AND x.offered_at > now() - interval '30 days' AND app.friend_programme_offered(x)
        AND (p_id IS NULL OR x.id = p_id)
      OFFSET 0) g
    LEFT JOIN LATERAL (SELECT x.id, x.friend_revision FROM public.training_programmes x
      WHERE x.friend_origin_id = g.id AND x.person_id = p_person OFFSET 0) c ON true
    WHERE app.friendship_counts(h.f) AND (p_id IS NOT NULL OR c.id IS NULL)
      AND NOT app.friend_programme_held(g.id)
    ORDER BY g.id DESC LIMIT 100;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The acting person adds one, or takes its newer version into their copy.
-- `result`: added; changed (another version than was read); full. No row: it
-- is not offered to them.
CREATE FUNCTION app.add_friend_programme(p_id uuid, p_revision integer, p_copy uuid,
    p_sealed text, p_max integer) RETURNS TABLE (result text, copy_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  f public.training_friendships;
  g public.friend_programmes;
  v_there record;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT x.* INTO f FROM public.training_friendships x
  WHERE x.id = (SELECT y.friendship_id FROM public.friend_programmes y WHERE y.id = p_id);
  PERFORM app.lock_friend_shares(f.asked_by_person_id, f.asked_person_id);
  PERFORM 1 FROM public.training_consents c WHERE c.person_id = v_me FOR UPDATE;
  -- The giver may be changing it: whoever comes second waits.
  SELECT * INTO g FROM public.friend_programmes y WHERE y.id = p_id FOR UPDATE;
  IF v_me = (CASE WHEN g.from_asker THEN f.asked_person_id ELSE f.asked_by_person_id END)
      AND app.friend_programme_offered(g) AND NOT app.friend_programme_held(p_id)
      AND app.friendship_counts(f) THEN
    SELECT c.id, c.friend_revision INTO v_there FROM public.training_programmes c
    WHERE c.person_id = v_me AND c.friend_origin_id = p_id;
    copy_id := coalesce(v_there.id, p_copy);
    IF v_there.friend_revision = g.revision THEN
      result := 'added';
    ELSIF g.revision <> p_revision OR copy_id <> p_copy THEN
      result := 'changed';
    ELSIF v_there.id IS NOT NULL THEN
      UPDATE public.training_programmes c SET sealed = p_sealed, revision = c.revision + 1,
        friend_revision = g.revision, friend_given_at = g.offered_at WHERE c.id = p_copy;
      result := 'added';
    ELSIF (SELECT count(*) FROM public.training_programmes c WHERE c.person_id = v_me) >= p_max THEN
      result := 'full';
    ELSE
      INSERT INTO public.training_programmes (id, person_id, client_id, sealed, friend_origin_id,
        friend_revision, friend_given_at)
      VALUES (p_copy, v_me, p_id, p_sealed, p_id, g.revision, g.offered_at);
      result := 'added';
    END IF;
    RETURN NEXT;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- "Inte nu". One that is added is not put aside: its copy is deleted.
CREATE FUNCTION app.put_aside_friend_programme(p_id uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_there boolean;
BEGIN
  SELECT true INTO v_there FROM app.friend_programmes_got(app.current_person_id(), p_id);
  UPDATE public.friend_programmes g SET put_aside = true
  WHERE g.id = p_id AND v_there AND NOT g.put_aside
    AND NOT EXISTS (SELECT 1 FROM public.training_programmes c WHERE c.friend_origin_id = p_id);
  RETURN coalesce(v_there, false);
END
$$;

-- What a person's copies say about where they came from. The friend's name and
-- `open` only while the giver has not taken it back; `origin_id`, by which it
-- can be reported, while the two are friends.
CREATE FUNCTION app.friend_copies(p_person uuid, p_programme uuid DEFAULT NULL)
  RETURNS TABLE (programme_id uuid, origin_id uuid, friend jsonb, given_at timestamptz,
    newer boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    WITH mine AS MATERIALIZED (
      SELECT c.id, c.friend_revision, c.friend_given_at, (SELECT g FROM public.friend_programmes g
        WHERE g.id = c.friend_origin_id) AS g
      FROM public.training_programmes c
      WHERE c.person_id = p_person AND c.friend_origin_id IS NOT NULL
        AND (p_programme IS NULL OR c.id = p_programme)),
    -- Each friend is asked about once, however many programmes are from them.
    friends AS MATERIALIZED (
      SELECT x.f, CASE (x.f).asked_by_person_id WHEN p_person THEN (x.f).asked_person_id
        ELSE (x.f).asked_by_person_id END AS giver
      FROM (SELECT (SELECT f FROM public.training_friendships f WHERE f.id = d.id) AS f
        FROM (SELECT DISTINCT (m.g).friendship_id AS id FROM mine m) d OFFSET 0) x
      WHERE app.friendship_counts(x.f) AND p_person IN ((x.f).asked_by_person_id,
        (x.f).asked_person_id))
    SELECT m.id, (o.g).id,
      CASE WHEN (o.g).taken_back_at IS NULL THEN app.training_friend_name(o.giver) END,
      m.friend_given_at,
      coalesce(app.friend_programme_offered(o.g) AND (o.g).revision > m.friend_revision, false)
    FROM mine m LEFT JOIN LATERAL (SELECT m.g, h.giver FROM friends h
      WHERE (h.f).id = (m.g).friendship_id
        AND (m.g).from_asker = ((h.f).asked_person_id = p_person)) o ON true;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The pictures and films of one that stands, for either of the two and for a
-- guardian of theirs: of all its versions; the API shows those that the text
-- it opens points at. `p_person`: which of the two it is for.
CREATE FUNCTION app.friend_programme_media(p_id uuid, p_person uuid)
  RETURNS SETOF public.training_media
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  f public.training_friendships;
  g public.friend_programmes;
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT * INTO g FROM public.friend_programmes x WHERE x.id = p_id;
  SELECT * INTO f FROM public.training_friendships x WHERE x.id = g.friendship_id;
  IF g.taken_back_at IS NULL AND app.friendship_counts(f) AND (CASE p_person
      WHEN CASE WHEN g.from_asker THEN f.asked_by_person_id ELSE f.asked_person_id END THEN true
      WHEN CASE WHEN g.from_asker THEN f.asked_person_id ELSE f.asked_by_person_id END
        THEN NOT app.friend_programme_held(p_id) AND (app.friend_programme_offered(g)
          OR EXISTS (SELECT 1 FROM public.training_programmes c
            WHERE c.friend_origin_id = p_id AND c.person_id = p_person))
      ELSE false END) THEN
    RETURN QUERY
      SELECT m.* FROM public.training_media_uses u JOIN public.training_media m ON m.id = u.media_id
      WHERE u.friend_programme_id = p_id AND m.state <> 'refused' AND m.gone_at IS NULL
        AND m.id <> ALL (app.training_media_held())
      ORDER BY m.created_at, m.id;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- What the API's own policy asks: about the two, and about the programme.
CREATE FUNCTION app.friend_programme_facts(p_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_facts jsonb;
  g public.friend_programmes;
  f public.training_friendships;
BEGIN
  IF NOT app.is_system() THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT * INTO g FROM public.friend_programmes x WHERE x.id = p_id;
  SELECT * INTO f FROM public.training_friendships x
  WHERE x.id = g.friendship_id AND x.status = 'friends';
  SELECT jsonb_build_object(
      'giver', jsonb_build_object('personId', a.id, 'birthDate', a.birth_date,
        'guardianIds', app.training_guardians(a.id)),
      'friend', jsonb_build_object('personId', b.id, 'birthDate', b.birth_date,
        'guardianIds', app.training_guardians(b.id)),
      'young', f.young, 'byCode', f.by_code,
      'protectedIdentity', app.training_protected(a.id) OR app.training_protected(b.id),
      'teamInCommon', app.team_in_common(a.id, b.id) IS NOT NULL,
      -- A friendship is between two who have (its foreign keys).
      'bothAgreed', true,
      'takenBack', g.taken_back_at IS NOT NULL, 'offered', app.friend_programme_offered(g),
      'hidden', app.friend_programme_held(g.id),
      'copied', EXISTS (SELECT 1 FROM public.training_programmes c
        WHERE c.friend_origin_id = g.id AND c.person_id = b.id))
    INTO v_facts
  FROM public.people a, public.people b
  WHERE a.id = CASE WHEN g.from_asker THEN f.asked_by_person_id ELSE f.asked_person_id END
    AND b.id = CASE WHEN g.from_asker THEN f.asked_person_id ELSE f.asked_by_person_id END
    AND a.merged_into_person_id IS NULL AND b.merged_into_person_id IS NULL;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_facts;
END
$$;
CREATE FUNCTION app.training_guardians(p_person uuid) RETURNS uuid[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT s.guardian_person_id FROM public.guardianships s
    WHERE s.ward_person_id = p_person AND s.status = 'active' AND s.valid_to IS NULL
      AND s.kind IN ('parent', 'legal_guardian'))
$$;
--> statement-breakpoint

-- --- Reports -----------------------------------------------------------------------------------------

-- The acting person reports what they, or a child of theirs under 18, have
-- got: hidden at once, a copy too. No row: they do not read it, or it is their
-- own.
-- `is_new` false: it is hidden already, or this version has been judged when
-- they reported it before.
CREATE FUNCTION app.report_friend_programme(p_id uuid, p_origin uuid, p_revision integer,
    p_reason text, p_note text, p_written timestamptz, p_sealed text, p_media uuid[])
  RETURNS TABLE (report_id uuid, club_id uuid, is_new boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_giver uuid;
  v_friend uuid;
  g public.friend_programmes;
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT * INTO g FROM public.friend_programmes x WHERE x.id = p_origin FOR UPDATE;
  SELECT * INTO f FROM public.training_friendships x WHERE x.id = g.friendship_id;
  v_giver := CASE WHEN g.from_asker THEN f.asked_by_person_id ELSE f.asked_person_id END;
  v_friend := CASE WHEN g.from_asker THEN f.asked_person_id ELSE f.asked_by_person_id END;
  IF v_me IS NOT NULL AND v_friend = ANY (app.training_people(app.adult_age(NULL)))
      AND v_giver <> v_me AND app.friendship_counts(f)
      AND (app.friend_programme_offered(g) OR EXISTS (SELECT 1 FROM public.training_programmes c
        WHERE c.friend_origin_id = p_origin AND c.person_id = v_friend)) THEN
    SELECT r.id, r.club_id INTO report_id, club_id FROM public.friend_programme_reports r
    WHERE r.origin_id = p_origin AND r.reporter_person_id = v_me
      AND (r.status = 'open' OR (r.outcome = 'no_action' AND r.origin_revision = p_revision))
    ORDER BY r.id DESC LIMIT 1;
    is_new := NOT FOUND;
    IF NOT is_new THEN
      RETURN NEXT;
    ELSIF app.friend_programme_held(p_origin) THEN
      is_new := false;
      RETURN NEXT;
    ELSIF p_sealed IS NOT NULL THEN
      report_id := p_id;
      club_id := CASE WHEN f.young THEN (SELECT x.club_id FROM public.groups x
        WHERE x.id = app.team_in_common(f.asked_by_person_id, f.asked_person_id)) END;
      INSERT INTO public.friend_programme_reports (id, club_id, origin_id, origin_revision,
        reporter_person_id, reported_person_id, reason, note, written_at, sealed, media_ids)
      VALUES (p_id, club_id, p_origin, p_revision, v_me, v_giver, p_reason, p_note, p_written,
        p_sealed, ARRAY(SELECT u.media_id FROM public.training_media_uses u
          WHERE u.friend_programme_id = p_origin AND u.media_id = ANY (p_media)));
      RETURN NEXT;
    END IF;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- Deletes what was kept for reports between friends and no longer is. A part of
-- the functions below.
CREATE FUNCTION app.drop_gone_training_media() RETURNS void
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM public.training_media m WHERE m.gone_at IS NOT NULL
    AND m.id <> ALL (app.friend_media_held()) AND m.id <> ALL (app.training_media_held())
$$;

-- Taken from the friend, the copy too. What the giver has stays, the text they
-- gave too: that it is gone would tell them of the report.
CREATE FUNCTION app.remove_friend_programme(p_origin uuid) RETURNS void
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM public.training_programmes c WHERE c.friend_origin_id = p_origin;
  UPDATE public.friend_programmes g SET removed_at = now() WHERE g.id = p_origin
$$;

-- What a report that was closed just now leads to. The API has checked who
-- closes it; here: the club's own or, without a club, those who moderate, and
-- never one about themselves.
CREATE FUNCTION app.settle_friend_programme(p_report uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_report record;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT r.origin_id, r.outcome INTO v_report FROM public.friend_programme_reports r
  WHERE r.id = p_report AND r.status = 'closed' AND r.reported_person_id <> app.current_person_id()
    AND (r.club_id = app.current_club_id()
      OR (r.club_id IS NULL AND app.has_operator_capability('forum')));
  IF v_report.outcome = 'programme_removed' THEN
    PERFORM app.remove_friend_programme(v_report.origin_id);
  END IF;
  IF v_report.origin_id IS NOT NULL THEN
    PERFORM app.drop_gone_training_media();
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- What whoever judges it looks at: the pictures and films of a report that is
-- theirs to handle, while it keeps them.
CREATE FUNCTION app.reported_friend_programme_media(p_report uuid)
  RETURNS SETOF public.training_media
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT m.* FROM public.friend_programme_reports r
    JOIN public.training_media m ON m.id = ANY (r.media_ids) AND m.state <> 'refused'
    WHERE r.id = p_report AND r.reported_person_id <> app.current_person_id()
      AND (r.status = 'open' OR r.outcome = 'referred')
      AND CASE WHEN r.club_id IS NULL THEN app.has_operator_capability('forum')
        ELSE r.club_id = app.current_club_id()
          AND app.holds_permission(r.club_id, 'club.safeguarding.handle') END
    ORDER BY m.created_at, m.id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- As before (migration 0233), also for a programme.
CREATE OR REPLACE FUNCTION app.reported_friend_name(p_report uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_name jsonb;
BEGIN
  IF NOT app.has_operator_capability('forum') THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT app.training_friend_name(p.id) INTO v_name
  FROM (SELECT r.club_id, r.reported_person_id FROM public.workout_friend_comment_reports r
      WHERE r.id = p_report
    UNION ALL
    SELECT r.club_id, r.reported_person_id FROM public.friend_programme_reports r
      WHERE r.id = p_report) r
  JOIN public.people p ON p.id = r.reported_person_id
  WHERE r.club_id IS NULL AND r.reported_person_id <> app.current_person_id()
    AND p.anonymized_at IS NULL;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_name;
END
$$;
--> statement-breakpoint

-- --- The worker, erasure -------------------------------------------------------------------------------

-- Who is told of a programme that was given: the friend, unless they have put
-- it aside, it is hidden or gone, or the two are no longer friends.
CREATE FUNCTION app.friend_programme_notice(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_person uuid;
BEGIN
  IF NOT app.is_system() THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT CASE WHEN g.from_asker THEN f.asked_person_id ELSE f.asked_by_person_id END INTO v_person
  FROM public.friend_programmes g JOIN public.training_friendships f ON f.id = g.friendship_id
  WHERE g.id = p_id AND NOT g.put_aside AND app.friend_programme_offered(g)
    AND NOT app.friend_programme_held(p_id) AND app.friendship_counts(f);
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_person;
END
$$;

-- Daily, with the friends' own clean-up: the text of what was offered 30 days
-- ago, whether it was added or not; what was taken back, after a day and when
-- no copy is left; reports a year after they were closed, and with one that
-- somebody else had until then what it was about; and the pictures and films
-- that only a report kept.
CREATE FUNCTION app.clean_up_friend_programmes() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_count integer;
  v_total integer := 0;
  v_old record;
BEGIN
  IF NOT app.is_system() THEN
    RETURN 0;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  UPDATE public.friend_programmes g SET sealed = NULL
  WHERE g.sealed IS NOT NULL AND g.offered_at <= now() - interval '30 days';
  GET DIAGNOSTICS v_total = ROW_COUNT;
  DELETE FROM public.friend_programmes g
  WHERE g.taken_back_at IS NOT NULL AND g.offered_at <= now() - interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM public.training_programmes c WHERE c.friend_origin_id = g.id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;
  FOR v_old IN
    DELETE FROM public.friend_programme_reports r WHERE r.closed_at < now() - interval '12 months'
    RETURNING r.origin_id, r.outcome
  LOOP
    v_total := v_total + 1;
    IF v_old.outcome = 'referred' AND NOT app.friend_programme_held(v_old.origin_id) THEN
      PERFORM app.remove_friend_programme(v_old.origin_id);
    END IF;
  END LOOP;
  -- What a friendship that ended let go of, and a report keeps.
  PERFORM app.drop_unused_training_media(app.friend_media_held());
  PERFORM app.drop_gone_training_media();
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_total;
END
$$;
DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.clean_up_training_friends()'::regprocedure);
  v_end CONSTANT text := 'RETURN v_total + v_count;';
BEGIN
  IF strpos(v_definition, v_end) = 0 THEN
    RAISE EXCEPTION 'app.clean_up_training_friends() has changed: add the line of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_end, 'RETURN v_total + v_count + app.clean_up_friend_programmes();');
  -- Erasure takes them along, what the two gave each other, and what the
  -- history says of it. A copy that a friend has added names nobody, and stays.
  v_definition := pg_get_functiondef('privacy.erase_person_workouts(uuid)'::regprocedure);
  IF strpos(v_definition, 'ARRAY[''workout_friend_comments'',') = 0
      OR strpos(v_definition, 'WHEN ''workout_cheers'' THEN ''person_id = $1 OR '' || v_between') = 0 THEN
    RAISE EXCEPTION 'privacy.erase_person_workouts() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(replace(v_definition,
    'ARRAY[''workout_friend_comments'',', 'ARRAY[''friend_programmes'', ''workout_friend_comments'','),
    'WHEN ''workout_cheers'' THEN ''person_id = $1 OR '' || v_between',
    'WHEN ''friend_programmes'' THEN v_between
        WHEN ''workout_cheers'' THEN ''person_id = $1 OR '' || v_between');
END
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.friend_programme_offered(public.friend_programmes),
  app.friend_programme_held(uuid), app.friend_media_held(), app.delete_training_media(uuid[]),
  app.friend_media_allowed(uuid[]), app.friend_programmes_today(uuid),
  app.friend_programmes_waiting(uuid, boolean), app.friends_to_give_to(uuid[], uuid),
  app.give_friend_programmes(uuid, integer, uuid, boolean, uuid[], uuid[], text[], text[], uuid[]),
  app.show_friend_media(uuid[], uuid[]), app.friend_programme_to_renew(uuid),
  app.renew_friend_programme(uuid, integer, boolean, text, text, uuid[]),
  app.take_back_friend_programme(uuid), app.friend_programmes_given(uuid, uuid, integer, uuid[]),
  app.friend_programmes_got(uuid, uuid), app.add_friend_programme(uuid, integer, uuid, text, integer),
  app.put_aside_friend_programme(uuid), app.friend_copies(uuid, uuid),
  app.friend_programme_media(uuid, uuid), app.friend_programme_facts(uuid),
  app.training_guardians(uuid),
  app.report_friend_programme(uuid, uuid, integer, text, text, timestamptz, text, uuid[]),
  app.drop_gone_training_media(), app.remove_friend_programme(uuid),
  app.settle_friend_programme(uuid), app.reported_friend_programme_media(uuid),
  app.friend_programme_notice(uuid), app.clean_up_friend_programmes()
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.friend_media_held(), app.delete_training_media(uuid[]),
  app.friend_media_allowed(uuid[]), app.friends_to_give_to(uuid[], uuid),
  app.give_friend_programmes(uuid, integer, uuid, boolean, uuid[], uuid[], text[], text[], uuid[]),
  app.friend_programme_to_renew(uuid),
  app.renew_friend_programme(uuid, integer, boolean, text, text, uuid[]),
  app.take_back_friend_programme(uuid), app.friend_programmes_given(uuid, uuid, integer, uuid[]),
  app.friend_programmes_got(uuid, uuid), app.add_friend_programme(uuid, integer, uuid, text, integer),
  app.put_aside_friend_programme(uuid), app.friend_copies(uuid, uuid),
  app.friend_programme_media(uuid, uuid), app.friend_programme_facts(uuid),
  app.report_friend_programme(uuid, uuid, integer, text, text, timestamptz, text, uuid[]),
  app.settle_friend_programme(uuid), app.reported_friend_programme_media(uuid),
  app.friend_programme_notice(uuid), app.clean_up_friend_programmes()
  TO laganda_app;
