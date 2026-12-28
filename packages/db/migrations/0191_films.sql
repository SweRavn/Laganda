-- Film for the team's own learning (P4.1 part A, ADR 0090 decisions 11 to 19):
-- a situation filmed with the phone, seen by those who took part and the
-- group's leaders.
-- - Whether something may be filmed or seen is worked out when it is asked,
--   from app.film_facts() and the rules in packages/shared (film.ts): a new
--   no hides a film at once, without a job.
-- - "Ska inte filmas" is one column, `refuses`: an objection and a protected
--   identity are the same thing from there on.
-- - The films themselves are objects named by the film's ID in a bucket of
--   their own. However a row goes, a trigger has the objects deleted.
-- - Who has watched is not stored.

SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

CREATE TABLE public.video_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Null: the club's. A null choice means as the group above, then the club.
  group_id uuid,
  learning_on boolean,
  who_may_film text CONSTRAINT video_settings_who
    CHECK (who_may_film IN ('leaders', 'chosen', 'adults', 'everyone')),
  -- Why the group films children under the country's age.
  under_age_reason text
    CONSTRAINT video_settings_reason CHECK (char_length(btrim(under_age_reason)) BETWEEN 1 AND 2000),
  learning_keep_days smallint
    CONSTRAINT video_settings_keep_days CHECK (learning_keep_days BETWEEN 1 AND 90),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT video_settings_unique UNIQUE NULLS NOT DISTINCT (club_id, group_id),
  CONSTRAINT video_settings_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT video_settings_reason_is_a_groups CHECK (group_id IS NOT NULL OR under_age_reason IS NULL)
);

-- Those the leaders chose, when "chosen" may film.
CREATE TABLE public.video_makers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT video_makers_unique UNIQUE (group_id, person_id),
  CONSTRAINT video_makers_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE INDEX video_makers_person_idx ON public.video_makers (person_id);

-- "Ska inte filmas": a row is a no. It has no reason and tells nobody.
CREATE TABLE public.film_objections (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  person_id uuid NOT NULL REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT film_objections_unique UNIQUE (club_id, person_id)
);
CREATE INDEX film_objections_person_idx ON public.film_objections (person_id);

-- The other club's answer for a match. Asked in Laganda (its club and team)
-- or by a link, whose key is stored as a hash.
CREATE TABLE public.film_agreements (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  activity_id uuid NOT NULL,
  other_club_id uuid,
  other_group_id uuid,
  key_hash text CONSTRAINT film_agreements_key_hash CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  -- What they are asked to agree to.
  keep_days smallint NOT NULL
    CONSTRAINT film_agreements_keep_days CHECK (keep_days BETWEEN 1 AND 90),
  asked_by_person_id uuid REFERENCES public.people (id),
  answer text CONSTRAINT film_agreements_answer CHECK (answer IN ('yes', 'no')),
  answered_at timestamptz,
  -- As they wrote it on the link's page, sealed; a leader in Laganda has an ID.
  answered_name_sealed text,
  answered_role_sealed text,
  answered_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT film_agreements_activity_unique UNIQUE (club_id, activity_id),
  CONSTRAINT film_agreements_key_unique UNIQUE (key_hash),
  CONSTRAINT film_agreements_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE CASCADE,
  CONSTRAINT film_agreements_group_fk FOREIGN KEY (other_club_id, other_group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT film_agreements_other
    CHECK ((other_club_id IS NULL) = (other_group_id IS NULL)
      AND (other_group_id IS NULL) = (key_hash IS NOT NULL)),
  CONSTRAINT film_agreements_answered CHECK ((answer IS NULL) = (answered_at IS NULL))
);
CREATE INDEX film_agreements_other_idx ON public.film_agreements (other_club_id, other_group_id)
  WHERE other_group_id IS NOT NULL;
CREATE INDEX film_agreements_asked_by_idx ON public.film_agreements (asked_by_person_id);
CREATE INDEX film_agreements_answered_by_idx ON public.film_agreements (answered_by_person_id);
CREATE INDEX film_agreements_created_idx ON public.film_agreements (created_at);

CREATE TABLE public.films (
  -- Made on the phone (UUIDv7): asking again goes on with the same film. The
  -- objects' keys are made of it.
  id uuid PRIMARY KEY NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  activity_id uuid NOT NULL,
  made_by_person_id uuid REFERENCES public.people (id),
  purpose text DEFAULT 'learning' NOT NULL
    CONSTRAINT films_purpose CHECK (purpose IN ('learning', 'relatives')),
  state text DEFAULT 'uploading' NOT NULL CONSTRAINT films_state
    CHECK (state IN ('uploading', 'processing', 'ready', 'taken_down', 'refused')),
  content_type text NOT NULL
    CONSTRAINT films_content_type CHECK (content_type IN ('video/mp4', 'video/quicktime')),
  size bigint NOT NULL CONSTRAINT films_size CHECK (size BETWEEN 1 AND 1073741824),
  seconds smallint NOT NULL CONSTRAINT films_seconds CHECK (seconds BETWEEN 1 AND 600),
  has_sound boolean DEFAULT false NOT NULL,
  codec text CONSTRAINT films_codec CHECK (codec IN ('h264', 'hevc')),
  -- How often the worker has begun to look at it: a film that stops the
  -- programs again and again is refused.
  tries smallint DEFAULT 0 NOT NULL,
  -- The storage's own name for the upload in parts, while it goes on.
  upload_id text CONSTRAINT films_upload_id CHECK (char_length(upload_id) <= 1024),
  -- The last day it is kept.
  keep_until date NOT NULL,
  kept_longer boolean DEFAULT false NOT NULL,
  -- The leaders keep it even if whoever made it is erased.
  taken_over_by_person_id uuid REFERENCES public.people (id),
  taken_down_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT films_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT films_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE CASCADE,
  CONSTRAINT films_taken_down CHECK ((state = 'taken_down') = (taken_down_at IS NOT NULL)),
  CONSTRAINT films_ready CHECK (state <> 'ready' OR codec IS NOT NULL)
);
CREATE INDEX films_activity_idx ON public.films (club_id, activity_id) INCLUDE (seconds, state);
CREATE INDEX films_maker_idx ON public.films (made_by_person_id);
CREATE INDEX films_taken_over_idx ON public.films (taken_over_by_person_id)
  WHERE taken_over_by_person_id IS NOT NULL;
CREATE INDEX films_keep_until_idx ON public.films (keep_until);
CREATE INDEX films_unfinished_idx ON public.films (created_at)
  WHERE state IN ('uploading', 'processing', 'refused', 'taken_down');

-- A leader has looked: this person is not in the picture of this film.
CREATE TABLE public.film_clearances (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  film_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  cleared_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT film_clearances_unique UNIQUE (film_id, person_id),
  CONSTRAINT film_clearances_film_fk FOREIGN KEY (club_id, film_id)
    REFERENCES public.films (club_id, id) ON DELETE CASCADE
);
CREATE INDEX film_clearances_person_idx ON public.film_clearances (person_id);
CREATE INDEX film_clearances_cleared_by_idx ON public.film_clearances (cleared_by_person_id);

-- Somebody wants a film away (without an account), or reports one to those who
-- handle safeguarding. What they wrote and how to reach them is sealed, and
-- deleted when the request is closed.
CREATE TABLE public.film_removal_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  kind text NOT NULL CONSTRAINT film_removal_requests_kind CHECK (kind IN ('removal', 'report')),
  activity_id uuid,
  film_id uuid,
  about_sealed text,
  contact_sealed text,
  asked_by_person_id uuid REFERENCES public.people (id),
  outcome text CONSTRAINT film_removal_requests_outcome
    CHECK (outcome IN ('taken_down', 'kept', 'not_found')),
  closed_at timestamptz,
  closed_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT film_removal_requests_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE SET NULL (activity_id),
  CONSTRAINT film_removal_requests_film_fk FOREIGN KEY (club_id, film_id)
    REFERENCES public.films (club_id, id) ON DELETE SET NULL (film_id),
  CONSTRAINT film_removal_requests_closed CHECK ((outcome IS NULL) = (closed_at IS NULL)
    AND (closed_at IS NULL OR (about_sealed IS NULL AND contact_sealed IS NULL)))
);
CREATE INDEX film_removal_requests_club_idx ON public.film_removal_requests (club_id, id);
CREATE INDEX film_removal_requests_activity_idx ON public.film_removal_requests (club_id, activity_id);
CREATE INDEX film_removal_requests_film_idx ON public.film_removal_requests (club_id, film_id);
CREATE INDEX film_removal_requests_asked_by_idx ON public.film_removal_requests (asked_by_person_id);
CREATE INDEX film_removal_requests_closed_by_idx ON public.film_removal_requests (closed_by_person_id);
CREATE INDEX film_removal_requests_closed_idx ON public.film_removal_requests (closed_at)
  WHERE closed_at IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls(t), app.enable_updated_at(t)
FROM unnest(ARRAY['public.video_settings', 'public.video_makers', 'public.film_objections',
  'public.film_agreements', 'public.films', 'public.film_clearances',
  'public.film_removal_requests']::regclass[]) t;
SELECT history.enable_history('public.video_settings', redact => ARRAY['under_age_reason']);
SELECT history.enable_history('public.video_makers');
SELECT history.enable_history('public.film_objections');
SELECT history.enable_history('public.film_agreements',
  redact => ARRAY['key_hash', 'answered_name_sealed', 'answered_role_sealed']);
SELECT history.enable_history('public.films', redact => ARRAY['upload_id']);
SELECT history.enable_history('public.film_clearances');
SELECT history.enable_history('public.film_removal_requests',
  redact => ARRAY['about_sealed', 'contact_sealed']);

-- One's own no, and a child's, across one's clubs; the clubs that film.
CREATE POLICY own_relationships ON public.film_objections
  USING (person_id = ANY ((SELECT app.self_and_wards())::uuid[]))
  WITH CHECK (person_id = ANY ((SELECT app.self_and_wards())::uuid[]));
CREATE POLICY insider_read ON public.video_settings FOR SELECT USING (
  (SELECT app.current_club_id()) IS NULL AND group_id IS NULL
  AND club_id = ANY ((SELECT app.related_club_ids())::uuid[]));
CREATE POLICY insider_read ON public.films FOR SELECT USING (
  (SELECT app.current_club_id()) IS NULL
  AND club_id = ANY ((SELECT app.related_club_ids())::uuid[]));
-- The link's key is looked up before its club is known.
CREATE POLICY key_lookup ON public.film_agreements FOR SELECT TO laganda_owner
  USING ((SELECT app.setting('app.lookup')) = 'film_key');
-- Jobs look across the clubs.
CREATE POLICY system_read ON public.films FOR SELECT USING ((SELECT app.is_system()));
CREATE POLICY system_read ON public.film_agreements FOR SELECT USING ((SELECT app.is_system()));
CREATE POLICY system_read ON public.film_removal_requests FOR SELECT USING ((SELECT app.is_system()));
GRANT SELECT, UPDATE, DELETE ON public.video_makers, public.film_objections, public.film_agreements,
  public.films, public.film_clearances, public.film_removal_requests TO laganda_retention;
--> statement-breakpoint

-- What a film was made for is decided once: another purpose is another film.
CREATE FUNCTION app.film_purpose_stays() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'the purpose of a film cannot be changed' USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER films_purpose_stays BEFORE UPDATE ON public.films
  FOR EACH ROW WHEN (OLD.purpose IS DISTINCT FROM NEW.purpose)
  EXECUTE FUNCTION app.film_purpose_stays();

-- However a film goes (its time, taken down, an erasure, the activity), its
-- objects go too, and an upload that never ended.
CREATE FUNCTION app.film_deleted() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  VALUES ('film.deleted', OLD.club_id,
    jsonb_strip_nulls(jsonb_build_object('clubId', OLD.club_id, 'filmId', OLD.id,
      'uploadId', OLD.upload_id)), 'film.deleted:' || OLD.id || ':' || uuidv7());
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION app.film_deleted() FROM PUBLIC;
CREATE TRIGGER films_deleted AFTER DELETE ON public.films
  FOR EACH ROW EXECUTE FUNCTION app.film_deleted();
--> statement-breakpoint

-- A yes is for one match against one team on one day. Another opponent: the
-- question is gone, and its link with it. Another day, in the club's time: the
-- same team is asked again, by the same question. A name written with other
-- capitals or spaces is the same opponent.
CREATE FUNCTION app.film_agreement_ends() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
BEGIN
  PERFORM set_config('app.club_id', NEW.club_id::text, true);
  IF lower(regexp_replace(coalesce(OLD.opponent, ''), '\s', '', 'g'))
      <> lower(regexp_replace(coalesce(NEW.opponent, ''), '\s', '', 'g')) THEN
    DELETE FROM public.film_agreements WHERE club_id = NEW.club_id AND activity_id = NEW.id;
  ELSE
    UPDATE public.film_agreements g
    SET answer = NULL, answered_at = NULL, answered_name_sealed = NULL,
      answered_role_sealed = NULL, answered_by_person_id = NULL
    FROM public.clubs c
    WHERE g.club_id = NEW.club_id AND g.activity_id = NEW.id AND g.answer IS NOT NULL
      AND c.id = g.club_id
      AND (OLD.starts_at AT TIME ZONE c.time_zone)::date
        <> (NEW.starts_at AT TIME ZONE c.time_zone)::date;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION app.film_agreement_ends() FROM PUBLIC;
CREATE TRIGGER activities_film_agreement AFTER UPDATE OF opponent, starts_at ON public.activities
  FOR EACH ROW WHEN (NEW.kind = 'match' AND (OLD.opponent IS DISTINCT FROM NEW.opponent
    OR OLD.starts_at IS DISTINCT FROM NEW.starts_at))
  EXECUTE FUNCTION app.film_agreement_ends();
--> statement-breakpoint

-- Who is in an activity's picture, who took part and who "ska inte filmas".
-- - in_picture: marked present; before anybody is marked, everyone in the squad
--   and every leader who has not said no.
-- - took_part: marked present; before that those who said yes; before any yes
--   everyone in the squad who has not said no.
-- - refuses: an objection and a protected identity are one answer.
CREATE FUNCTION app.film_people(p_club uuid, p_activity uuid)
  RETURNS TABLE (person_id uuid, guest boolean, member_now boolean, in_picture boolean,
    took_part boolean, plays boolean, refuses boolean, birth_date date)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH a AS (
    SELECT x.id, x.club_id, x.starts_at, x.invitees_only FROM public.activities x
    WHERE x.club_id = p_club AND x.id = p_activity
  ), listed AS (
    SELECT gm.person_id, gm.participates AS plays, gm.participates AND NOT gm.guest AS member
    FROM a
    JOIN public.activity_groups ag ON ag.club_id = a.club_id AND ag.activity_id = a.id
    JOIN public.group_memberships gm ON gm.club_id = ag.club_id AND gm.group_id = ag.group_id
      AND gm.valid_from <= a.starts_at AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    WHERE NOT gm.participates OR NOT a.invitees_only OR EXISTS (
      SELECT 1 FROM public.activity_invitees i
      WHERE i.activity_id = a.id AND i.person_id = gm.person_id)
    UNION ALL
    SELECT i.person_id, true, false FROM a
    JOIN public.activity_invitees i ON i.club_id = a.club_id AND i.activity_id = a.id AND i.guest
    UNION ALL
    SELECT r.person_id, r.role = 'participant', NOT r.guest FROM a
    JOIN public.attendance_records r ON r.club_id = a.club_id AND r.activity_id = a.id
      AND r.status = 'present'
  ), roster AS (
    SELECT l.person_id, bool_or(l.plays) AS plays, bool_or(l.plays) AND NOT bool_or(l.member) AS guest
    FROM listed l GROUP BY l.person_id
  ), known AS (
    SELECT r.*, m.status AS mark, s.status AS answer,
      coalesce(bool_or(r.plays AND m.status = 'present') OVER (), false) AS marked,
      coalesce(bool_or(r.plays AND s.status = 'attending') OVER (), false) AS answered
    FROM roster r
    LEFT JOIN public.attendance_records m ON m.club_id = p_club AND m.activity_id = p_activity
      AND m.person_id = r.person_id
    LEFT JOIN public.activity_responses s ON s.club_id = p_club AND s.activity_id = p_activity
      AND s.person_id = r.person_id
  ), placed AS (
    SELECT k.*, CASE WHEN k.mark IS NOT NULL THEN k.mark = 'present'
      WHEN k.plays AND k.marked THEN false
      ELSE k.answer IS DISTINCT FROM 'not_attending' END AS here
    FROM known k
  )
  SELECT p.person_id, p.guest,
    EXISTS (SELECT 1 FROM public.activity_groups ag
      JOIN public.group_memberships gm ON gm.group_id = ag.group_id AND gm.person_id = p.person_id
        AND gm.valid_to IS NULL AND gm.valid_from <= now() AND NOT gm.guest
      WHERE ag.club_id = p_club AND ag.activity_id = p_activity),
    p.here,
    p.here AND (p.mark IS NOT NULL OR NOT p.plays OR NOT p.answered OR p.answer = 'attending'),
    p.plays,
    coalesce(pe.protected_identity, false) OR coalesce(cp.protected_identity_club, false)
      OR o.id IS NOT NULL,
    pe.birth_date
  FROM placed p
  LEFT JOIN public.people pe ON pe.id = p.person_id
  LEFT JOIN public.club_profiles cp ON cp.club_id = p_club AND cp.person_id = p.person_id
  LEFT JOIN public.film_objections o ON o.club_id = p_club AND o.person_id = p.person_id
$$;
--> statement-breakpoint

-- Those in the other team who are in the picture: of its own match at that
-- time, or the whole team when it has none written down.
CREATE FUNCTION app.film_other_people(p_club uuid, p_group uuid, p_from timestamptz, p_to timestamptz)
  RETURNS TABLE (person_id uuid, refuses boolean, birth_date date)
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_activity uuid;
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  SELECT a.id INTO v_activity FROM public.activities a
  JOIN public.activity_groups ag ON ag.club_id = a.club_id AND ag.activity_id = a.id
    AND ag.group_id = p_group
  WHERE a.club_id = p_club AND a.kind = 'match' AND a.status = 'scheduled'
    AND a.starts_at > p_from - interval '6 hours' AND a.starts_at < p_to AND a.ends_at > p_from
  ORDER BY abs(extract(epoch FROM a.starts_at - p_from)), a.id LIMIT 1;
  IF v_activity IS NOT NULL THEN
    RETURN QUERY SELECT f.person_id, f.refuses, f.birth_date
    FROM app.film_people(p_club, v_activity) f WHERE f.in_picture;
  ELSE
    RETURN QUERY SELECT DISTINCT gm.person_id, coalesce(p.protected_identity, false)
      OR coalesce(cp.protected_identity_club, false) OR o.id IS NOT NULL, p.birth_date
    FROM public.group_memberships gm
    LEFT JOIN public.people p ON p.id = gm.person_id
    LEFT JOIN public.club_profiles cp ON cp.club_id = p_club AND cp.person_id = gm.person_id
    LEFT JOIN public.film_objections o ON o.club_id = p_club AND o.person_id = gm.person_id
    WHERE gm.club_id = p_club AND gm.group_id = p_group AND gm.valid_to IS NULL;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;

-- What leaves that club: whether somebody there "ska inte filmas", and only
-- when nobody does, whether somebody is under the age (an unknown birth date
-- is). Both at once would say that a yes is there and does not hold.
CREATE FUNCTION app.film_other_team(p_club uuid, p_group uuid, p_from timestamptz, p_to timestamptz,
  p_day date, p_age integer) RETURNS TABLE (refuses boolean, young boolean)
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.refuses, x.young AND NOT x.refuses FROM (
    SELECT coalesce(bool_or(p.refuses), false) AS refuses,
      coalesce(bool_or(p.birth_date IS NULL
        OR p.birth_date > p_day - make_interval(years => p_age)), false) AS young
    FROM app.film_other_people(p_club, p_group, p_from, p_to) p) x
$$;

-- The age for this kind of film, as in the country packs (a test compares).
CREATE FUNCTION app.film_learning_age(p_country text) RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 13 $$;
--> statement-breakpoint

-- Everything the check needs about an activity, in one answer
-- (`FilmFactsRow` in packages/shared). Nothing more is read where the club or
-- a group has the function off.
CREATE FUNCTION app.film_facts(p_club uuid, p_activity uuid) RETURNS jsonb
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_facts jsonb;
  v_agreement public.film_agreements;
  v_other record;
BEGIN
  SELECT jsonb_build_object(
    'kind', a.kind, 'status', a.status, 'startsAt', a.starts_at, 'endsAt', a.ends_at,
    'day', (a.starts_at AT TIME ZONE c.time_zone)::date,
    'today', (now() AT TIME ZONE c.time_zone)::date,
    'timeZone', c.time_zone, 'country', c.country, 'opponent', a.opponent IS NOT NULL,
    'club', (SELECT jsonb_build_object('learningOn', s.learning_on, 'whoMayFilm', s.who_may_film,
        'keepDays', s.learning_keep_days)
      FROM public.video_settings s WHERE s.club_id = p_club AND s.group_id IS NULL),
    'groups', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', g.group_id,
        'underAgeReason', EXISTS (SELECT 1 FROM public.video_settings s
          WHERE s.club_id = p_club AND s.group_id = g.group_id AND s.under_age_reason IS NOT NULL),
        'chosen', ARRAY(SELECT m.person_id FROM public.video_makers m WHERE m.group_id = g.group_id),
        'chain', (SELECT coalesce(jsonb_agg(jsonb_build_object('learningOn', s.learning_on,
              'whoMayFilm', s.who_may_film, 'keepDays', s.learning_keep_days) ORDER BY ga.depth), '[]')
          FROM public.group_ancestors ga
          JOIN public.video_settings s ON s.club_id = p_club AND s.group_id = ga.ancestor_id
          WHERE ga.group_id = g.group_id)) ORDER BY g.group_id), '[]')
      FROM public.activity_groups g WHERE g.club_id = p_club AND g.activity_id = p_activity),
    'people', '[]'::jsonb, 'agreement', NULL, 'removalAsked', false)
  INTO v_facts
  FROM public.activities a JOIN public.clubs c ON c.id = a.club_id
  WHERE a.club_id = p_club AND a.id = p_activity;

  IF v_facts IS NULL OR v_facts #>> '{club,learningOn}' IS DISTINCT FROM 'true' THEN
    RETURN v_facts;
  END IF;

  v_facts := v_facts || jsonb_build_object('people', (
    SELECT coalesce(jsonb_agg(jsonb_build_object('personId', f.person_id, 'guest', f.guest,
      'member', f.member_now, 'inPicture', f.in_picture, 'tookPart', f.took_part,
      'plays', f.plays, 'refuses', f.refuses, 'birthDate', f.birth_date)), '[]')
    FROM app.film_people(p_club, p_activity) f),
    -- Somebody has asked for the activity's films to be taken away, and nobody
    -- has looked yet.
    'removalAsked', EXISTS (SELECT 1 FROM public.film_removal_requests r
      WHERE r.club_id = p_club AND r.activity_id = p_activity AND r.kind = 'removal'
        AND r.closed_at IS NULL));

  SELECT * INTO v_agreement FROM public.film_agreements g
  WHERE g.club_id = p_club AND g.activity_id = p_activity;
  IF v_agreement.id IS NOT NULL THEN
    -- Nothing is read in the other club before it has said yes.
    IF v_agreement.answer = 'yes' AND v_agreement.other_group_id IS NOT NULL THEN
      SELECT * INTO v_other FROM app.film_other_team(v_agreement.other_club_id,
        v_agreement.other_group_id, (v_facts ->> 'startsAt')::timestamptz,
        (v_facts ->> 'endsAt')::timestamptz, (v_facts ->> 'day')::date,
        app.film_learning_age(v_facts ->> 'country'));
    ELSE
      SELECT false AS refuses, false AS young INTO v_other;
    END IF;
    v_facts := v_facts || jsonb_build_object('agreement', jsonb_build_object(
      'id', v_agreement.id, 'answer', v_agreement.answer, 'keepDays', v_agreement.keep_days,
      'otherRefuses', v_other.refuses, 'otherYoung', v_other.young));
  END IF;
  RETURN v_facts;
END
$$;
--> statement-breakpoint

-- Whether a club has the function on (the assessments' page asks).
CREATE FUNCTION app.film_learning_on(p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.video_settings s
    WHERE s.club_id = p_club AND s.group_id IS NULL AND s.learning_on)
$$;

-- What a request about an activity, or one of its films, needs to decide who
-- the caller is there: the facts, the film, and the caller's own membership.
-- Null: there is no such thing in a club the caller has anything to do with.
CREATE FUNCTION app.film_scope(p_activity uuid, p_film uuid) RETURNS jsonb
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_activity uuid := p_activity;
  v_club uuid;
  v_scope jsonb;
BEGIN
  IF p_film IS NOT NULL THEN
    SELECT f.club_id, f.activity_id INTO v_club, v_activity FROM public.films f WHERE f.id = p_film;
  ELSE
    SELECT a.club_id INTO v_club FROM public.activities a WHERE a.id = p_activity;
  END IF;
  IF v_club IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.club_id', v_club::text, true);
  SELECT jsonb_build_object('clubId', v_club, 'activityId', v_activity,
    'facts', app.film_facts(v_club, v_activity),
    'calledUp', ARRAY(SELECT i.person_id FROM public.activity_invitees i
      WHERE i.activity_id = v_activity AND i.person_id = ANY ((SELECT app.self_and_wards())::uuid[])),
    'birthDate', (SELECT p.birth_date FROM public.people p WHERE p.id = v_me),
    'memberOf', ARRAY(SELECT gm.group_id FROM public.activity_groups ag
      JOIN public.group_memberships gm ON gm.group_id = ag.group_id AND gm.person_id = v_me
        AND gm.valid_to IS NULL AND gm.valid_from <= now() AND NOT gm.guest
      WHERE ag.club_id = v_club AND ag.activity_id = v_activity),
    'film', (SELECT jsonb_build_object('id', f.id, 'mine', f.made_by_person_id IS NOT DISTINCT FROM v_me,
        'reported', EXISTS (SELECT 1 FROM public.film_removal_requests r
          WHERE r.club_id = v_club AND r.film_id = f.id AND r.kind = 'report' AND r.closed_at IS NULL))
      FROM public.films f WHERE f.club_id = v_club AND f.id = p_film))
  INTO v_scope;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_scope;
END
$$;
--> statement-breakpoint

-- The link's page: which match it is about, by its key. The key answers until
-- the match has ended; a request to take a film away can follow it for as long
-- as the answer is kept.
CREATE FUNCTION app.film_agreement_by_key(p_key_hash text)
  RETURNS TABLE (id uuid, club_id uuid, activity_id uuid, club_name text, team_name text,
    opponent text, starts_at timestamptz, ends_at timestamptz, time_zone text, keep_days smallint,
    answer text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_club uuid;
BEGIN
  PERFORM set_config('app.lookup', 'film_key', true);
  SELECT a.club_id INTO v_club FROM public.film_agreements a WHERE a.key_hash = p_key_hash;
  PERFORM set_config('app.lookup', '', true);
  IF v_club IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.club_id', v_club::text, true);
  RETURN QUERY
  SELECT f.id, f.club_id, f.activity_id, c.name,
    (SELECT string_agg(g.name, ', ' ORDER BY g.name) FROM public.activity_groups ag
      JOIN public.groups g ON g.club_id = ag.club_id AND g.id = ag.group_id
      WHERE ag.club_id = v_club AND ag.activity_id = f.activity_id),
    a.opponent, a.starts_at, a.ends_at, c.time_zone, f.keep_days, f.answer
  FROM public.film_agreements f
  JOIN public.activities a ON a.club_id = f.club_id AND a.id = f.activity_id
  JOIN public.clubs c ON c.id = f.club_id
  WHERE f.club_id = v_club AND f.key_hash = p_key_hash AND a.status = 'scheduled'
    AND c.access_state <> 'suspended';
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;

-- The names of the team in Laganda that was asked: the asking leaders chose it.
CREATE FUNCTION app.film_asked_team(p_activity uuid)
  RETURNS TABLE (club_name text, group_name text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_club uuid;
  v_group uuid;
BEGIN
  SELECT f.other_club_id, f.other_group_id INTO v_club, v_group FROM public.film_agreements f
  WHERE f.club_id = app.current_club_id() AND f.activity_id = p_activity;
  IF v_club IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.club_id', v_club::text, true);
  RETURN QUERY SELECT c.name, g.name FROM public.groups g JOIN public.clubs c ON c.id = g.club_id
  WHERE g.club_id = v_club AND g.id = v_group;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;

-- The page behind the sign's QR code, and where a request to take a film away
-- goes: a club that films, found by its address, whether or not it has a
-- public page.
CREATE FUNCTION app.film_info(p_slug text)
  RETURNS TABLE (club_id uuid, club_name text, keep_days smallint, contact_email text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_club uuid;
BEGIN
  PERFORM set_config('app.lookup', 'public_page', true);
  SELECT c.id INTO v_club FROM public.clubs c WHERE c.slug = p_slug;
  PERFORM set_config('app.lookup', '', true);
  IF v_club IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.club_id', v_club::text, true);
  RETURN QUERY
  SELECT c.id, c.name, coalesce(s.learning_keep_days, 90)::smallint,
    coalesce(c.privacy_contact_email, c.email)
  FROM public.clubs c
  JOIN public.video_settings s ON s.club_id = c.id AND s.group_id IS NULL AND s.learning_on
  WHERE c.id = v_club AND c.status = 'active' AND c.access_state <> 'suspended';
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;

-- The questions other clubs have asked a team, of the caller's current club.
CREATE FUNCTION app.film_questions(p_group uuid)
  RETURNS TABLE (id uuid, club_name text, team_name text, starts_at timestamptz,
    ends_at timestamptz, time_zone text, keep_days smallint, answer text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_club uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_asked record;
BEGIN
  IF v_club IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'film_key', true);
  FOR v_asked IN
    SELECT f.id, f.club_id FROM public.film_agreements f
    WHERE f.other_club_id = v_club AND f.other_group_id = p_group
    ORDER BY f.id DESC LIMIT 50
  LOOP
    PERFORM set_config('app.club_id', v_asked.club_id::text, true);
    RETURN QUERY
    SELECT f.id, c.name,
      (SELECT string_agg(g.name, ', ' ORDER BY g.name) FROM public.activity_groups ag
        JOIN public.groups g ON g.club_id = ag.club_id AND g.id = ag.group_id
        WHERE ag.club_id = f.club_id AND ag.activity_id = f.activity_id),
      a.starts_at, a.ends_at, c.time_zone, f.keep_days, f.answer
    FROM public.film_agreements f
    JOIN public.activities a ON a.club_id = f.club_id AND a.id = f.activity_id
    JOIN public.clubs c ON c.id = f.club_id
    WHERE f.club_id = v_asked.club_id AND f.id = v_asked.id AND a.status = 'scheduled';
  END LOOP;
  PERFORM set_config('app.lookup', '', true), set_config('app.club_id', v_prev, true);
END
$$;

-- The other team's answer. Returns the asking club, or null: not asked.
CREATE FUNCTION app.answer_film_question(p_group uuid, p_agreement uuid, p_answer text)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_asking uuid;
BEGIN
  PERFORM set_config('app.lookup', 'film_key', true);
  SELECT f.club_id INTO v_asking FROM public.film_agreements f
  WHERE f.id = p_agreement AND f.other_club_id = v_club AND f.other_group_id = p_group;
  PERFORM set_config('app.lookup', '', true);
  IF v_asking IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.club_id', v_asking::text, true);
  UPDATE public.film_agreements
  SET answer = p_answer, answered_at = now(), answered_by_person_id = app.current_person_id()
  WHERE club_id = v_asking AND id = p_agreement;
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  VALUES ('film.agreement.answered', v_asking,
    jsonb_build_object('clubId', v_asking, 'agreementId', p_agreement),
    'film.agreement.answered:' || p_agreement || ':' || uuidv7());
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_asking;
END
$$;
--> statement-breakpoint

-- Teams of other clubs a question can be sent to: clubs that can be found, and
-- their groups with members. No people, and at most 20.
CREATE FUNCTION app.film_opponents(p_query text)
  RETURNS TABLE (club_id uuid, club_name text, group_id uuid, group_name text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_own uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_club record;
BEGIN
  IF app.current_person_id() IS NULL OR char_length(btrim(p_query)) < 2 THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'club_search', true);
  FOR v_club IN
    SELECT c.id, c.name FROM public.clubs c
    WHERE c.status = 'active' AND c.join_policy <> 'invite_only' AND c.access_state <> 'suspended'
      AND c.id <> v_own
      AND starts_with(lower(c.name), lower(btrim(p_query)))
    ORDER BY lower(c.name), c.id LIMIT 5
  LOOP
    PERFORM set_config('app.club_id', v_club.id::text, true);
    RETURN QUERY
    SELECT v_club.id, v_club.name, g.id, g.name FROM public.groups g
    WHERE g.club_id = v_club.id AND g.archived_at IS NULL AND g.kind = 'team'
    ORDER BY g.name, g.id LIMIT 40;
  END LOOP;
  PERFORM set_config('app.lookup', '', true), set_config('app.club_id', v_prev, true);
END
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.film_people(uuid, uuid),
  app.film_other_people(uuid, uuid, timestamptz, timestamptz),
  app.film_other_team(uuid, uuid, timestamptz, timestamptz, date, integer),
  app.film_learning_age(text), app.film_facts(uuid, uuid),
  app.film_learning_on(uuid), app.film_scope(uuid, uuid), app.film_agreement_by_key(text),
  app.film_asked_team(uuid), app.film_info(text), app.film_questions(uuid),
  app.answer_film_question(uuid, uuid, text), app.film_opponents(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.film_people(uuid, uuid),
  app.film_other_people(uuid, uuid, timestamptz, timestamptz),
  app.film_other_team(uuid, uuid, timestamptz, timestamptz, date, integer),
  app.film_learning_age(text), app.film_facts(uuid, uuid),
  app.film_learning_on(uuid), app.film_scope(uuid, uuid), app.film_agreement_by_key(text),
  app.film_asked_team(uuid), app.film_info(text), app.film_questions(uuid),
  app.answer_film_question(uuid, uuid, text), app.film_opponents(text) TO laganda_app;
--> statement-breakpoint

-- A no that goes with what is deleted about somebody would show the films
-- they are in again. So those films go first, their own club's and those of
-- the teams it played: all but the ones a leader has said they are not in.
CREATE FUNCTION privacy.delete_films_of_refusing(p_club_id uuid, p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_changed boolean;
BEGIN
  DELETE FROM public.films f
  WHERE f.club_id = p_club_id
    AND NOT EXISTS (SELECT 1 FROM public.film_clearances c
      WHERE c.film_id = f.id AND c.person_id = p_person_id)
    AND EXISTS (SELECT 1 FROM app.film_people(f.club_id, f.activity_id) p
      WHERE p.person_id = p_person_id AND p.in_picture AND p.refuses);
  v_changed := FOUND;
  DELETE FROM public.films f
  USING public.film_agreements g, public.activities a
  WHERE g.other_club_id = p_club_id AND f.club_id = g.club_id AND f.activity_id = g.activity_id
    AND a.club_id = g.club_id AND a.id = g.activity_id
    AND EXISTS (SELECT 1
      FROM app.film_other_people(g.other_club_id, g.other_group_id, a.starts_at, a.ends_at) p
      WHERE p.person_id = p_person_id AND p.refuses);
  RETURN v_changed OR FOUND;
END
$$;

-- Erasure: the films somebody made go, unless the group's leaders have taken
-- them over; what else says their ID goes or is cleared.
CREATE FUNCTION privacy.erase_person_films(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_changed boolean := false;
  v_club uuid;
BEGIN
  -- A protected identity too: nobody can tell afterwards whose no it was.
  FOR v_club IN SELECT m.club_id FROM public.group_memberships m WHERE m.person_id = p_person_id
    UNION SELECT r.club_id FROM public.attendance_records r WHERE r.person_id = p_person_id
    UNION SELECT i.club_id FROM public.activity_invitees i WHERE i.person_id = p_person_id
  LOOP
    v_changed := privacy.delete_films_of_refusing(v_club, p_person_id) OR v_changed;
  END LOOP;
  DELETE FROM public.films
  WHERE made_by_person_id = p_person_id AND taken_over_by_person_id IS NULL;
  v_changed := v_changed OR FOUND;
  UPDATE public.films SET made_by_person_id = NULL WHERE made_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.films SET taken_over_by_person_id = NULL WHERE taken_over_by_person_id = p_person_id;
  DELETE FROM public.film_objections WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.video_makers WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.film_clearances WHERE person_id = p_person_id;
  UPDATE public.film_clearances SET cleared_by_person_id = NULL WHERE cleared_by_person_id = p_person_id;
  UPDATE public.film_agreements SET asked_by_person_id = NULL WHERE asked_by_person_id = p_person_id;
  UPDATE public.film_agreements SET answered_by_person_id = NULL
  WHERE answered_by_person_id = p_person_id;
  UPDATE public.film_removal_requests SET asked_by_person_id = NULL
  WHERE asked_by_person_id = p_person_id;
  UPDATE public.film_removal_requests SET closed_by_person_id = NULL
  WHERE closed_by_person_id = p_person_id;
  RETURN v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_films(uuid),
  privacy.delete_films_of_refusing(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_films(uuid),
  privacy.delete_films_of_refusing(uuid, uuid), app.film_people(uuid, uuid),
  app.film_other_people(uuid, uuid, timestamptz, timestamptz) TO laganda_retention;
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
    E'\n  -- Film for the team''s own learning (P4.1, ADR 0090).'
    || E'\n  v_changed := privacy.erase_person_films(p_person_id) OR v_changed;\n' || v_before);
END
$$;
--> statement-breakpoint
-- A former member's no, and being chosen to film, go with the rest of what the
-- club has about them, and before the no the films they are in. The films they
-- made have a time of their own.
DO $$
DECLARE
  v_definition text;
  v_before CONSTANT text := E'\n  -- Their account for payouts (P3.9';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT v_definition FROM pg_proc p
  WHERE p.pronamespace = 'privacy'::regnamespace AND p.proname = 'purge_former_member';
  IF strpos(v_definition, v_before) = 0 THEN
    RAISE EXCEPTION 'privacy.purge_former_member() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_before,
    E'\n  -- Film for the team''s own learning (P4.1).'
    || E'\n  PERFORM privacy.delete_films_of_refusing(p_club_id, p_person_id);'
    || E'\n  DELETE FROM public.film_objections WHERE club_id = p_club_id AND person_id = p_person_id;'
    || E'\n  DELETE FROM public.video_makers WHERE club_id = p_club_id AND person_id = p_person_id;'
    || v_before);
END
$$;
