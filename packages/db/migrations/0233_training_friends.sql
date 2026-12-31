-- SPDX-License-Identifier: AGPL-3.0-only
-- Friends in "Min träning" (P3.25 part E, ADR 0082; docs/dpia-my-training.md,
-- section 14). All of it is the persons' own. No policy lets a friend into the
-- workouts, nor into what is here: a friend reads through
-- app.friend_workouts(), which asks at every request whether the two may be
-- friends now, and answers with what is shown and nothing about the rest. All
-- that is written goes through the functions below.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

-- What a person shares with all friends together, and the consent to having
-- friends at all: which text was shown and when. Only with a consent to
-- "Min träning", and gone with it; everything below goes with this row.
CREATE TABLE public.training_friend_shares (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL,
  scope text NOT NULL DEFAULT 'none'
    CONSTRAINT training_friend_shares_scope CHECK (scope IN ('none', 'chosen', 'all')),
  -- With "all": the workouts from then on.
  since timestamptz,
  text_version integer NOT NULL
    CONSTRAINT training_friend_shares_text_version CHECK (text_version >= 1),
  agreed_at timestamptz DEFAULT now() NOT NULL,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_friend_shares_person_unique UNIQUE (person_id),
  CONSTRAINT training_friend_shares_since CHECK ((scope = 'all') = (since IS NOT NULL)),
  CONSTRAINT training_friend_shares_consent_fk FOREIGN KEY (person_id)
    REFERENCES public.training_consents (person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint

-- Two people, once whichever of them asked: a question, or friends.
CREATE TABLE public.training_friendships (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  -- With a code: whoever showed it.
  asked_by_person_id uuid NOT NULL,
  asked_person_id uuid NOT NULL,
  status text NOT NULL
    CONSTRAINT training_friendships_status CHECK (status IN ('asked', 'friends')),
  -- Both were under 18 when it was made. It never becomes one between adults.
  young boolean NOT NULL,
  by_code boolean NOT NULL DEFAULT false,
  asked_at timestamptz DEFAULT now() NOT NULL,
  friends_since timestamptz,
  -- A no. Whoever asked is not told: the question stays until it is too old.
  refused_at timestamptz,
  -- No team in common, noticed by the worker: deleted 30 days later.
  rests_since timestamptz,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_friendships_two CHECK (asked_by_person_id <> asked_person_id),
  CONSTRAINT training_friendships_friends CHECK (CASE status
    WHEN 'friends' THEN friends_since IS NOT NULL AND refused_at IS NULL
    ELSE friends_since IS NULL AND rests_since IS NULL END),
  CONSTRAINT training_friendships_asked_by_fk FOREIGN KEY (asked_by_person_id)
    REFERENCES public.training_friend_shares (person_id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT training_friendships_asked_fk FOREIGN KEY (asked_person_id)
    REFERENCES public.training_friend_shares (person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE UNIQUE INDEX training_friendships_two_unique ON public.training_friendships
  (least(asked_by_person_id, asked_person_id), greatest(asked_by_person_id, asked_person_id));
CREATE INDEX training_friendships_asked_by_idx ON public.training_friendships (asked_by_person_id);
CREATE INDEX training_friendships_asked_idx ON public.training_friendships (asked_person_id);
--> statement-breakpoint

-- One's own code: a hash of it, one at a time, gone when it has been used.
CREATE TABLE public.training_friend_codes (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_friend_codes_person_unique UNIQUE (person_id),
  CONSTRAINT training_friend_codes_hash_unique UNIQUE (code_hash),
  CONSTRAINT training_friend_codes_person_fk FOREIGN KEY (person_id)
    REFERENCES public.training_friend_shares (person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint

-- Who may not ask whom, and until when. Kept beyond the consents, so that
-- taking one's own back does not open the way to ask again.
CREATE TABLE public.training_friend_refusals (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  asker_person_id uuid NOT NULL REFERENCES public.people (id),
  -- When the question was asked: it counts among the day's ten.
  asked_at timestamptz,
  until timestamptz NOT NULL,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_friend_refusals_two CHECK (person_id <> asker_person_id),
  CONSTRAINT training_friend_refusals_unique UNIQUE (asker_person_id, person_id)
);
CREATE INDEX training_friend_refusals_person_idx ON public.training_friend_refusals (person_id);
CREATE INDEX training_friend_refusals_until_idx ON public.training_friend_refusals (until);
--> statement-breakpoint

-- Another choice for one workout, for all friends together. Null: as the
-- person's share says.
ALTER TABLE public.workouts ADD COLUMN friends_choice text;
ALTER TABLE public.workouts ADD CONSTRAINT workouts_friends_choice
  CHECK (friends_choice IN ('shared', 'left_out')) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.workouts VALIDATE CONSTRAINT workouts_friends_choice;
-- With the choice last, a friend's page still reads the index alone.
DROP INDEX public.workouts_person_idx;
CREATE INDEX workouts_person_idx
  ON public.workouts (person_id, started_at DESC, id, activity_club_id, friends_choice);
-- The ID by which friends know a workout. Its own says to the millisecond when
-- it was written down (UUIDv7), which is never told to friends.
CREATE FUNCTION app.friend_workout_ref(p_workout uuid) RETURNS uuid
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT pg_catalog.overlay(pg_catalog.overlay(pg_catalog.substr(pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.uuid_send(p_workout)), 'hex'), 1, 32),
    '8', 13, 1), '8', 17, 1)::pg_catalog.uuid
$$;
REVOKE EXECUTE ON FUNCTION app.friend_workout_ref(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.friend_workout_ref(uuid) TO laganda_app, laganda_retention;
CREATE UNIQUE INDEX workouts_friend_ref_idx ON public.workouts (app.friend_workout_ref(id));
CREATE INDEX workouts_friends_chosen_idx ON public.workouts (person_id, started_at DESC, id)
  WHERE friends_choice = 'shared';
--> statement-breakpoint

-- "Heja!" from the friend of a friendship to the workout's owner.
CREATE TABLE public.workout_cheers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  workout_id uuid NOT NULL,
  -- Whose workout.
  person_id uuid NOT NULL,
  friendship_id uuid NOT NULL REFERENCES public.training_friendships (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_cheers_unique UNIQUE (workout_id, friendship_id),
  CONSTRAINT workout_cheers_workout_fk FOREIGN KEY (workout_id, person_id)
    REFERENCES public.workouts (id, person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX workout_cheers_friendship_idx ON public.workout_cheers (friendship_id);
CREATE INDEX workout_cheers_person_idx ON public.workout_cheers (person_id);
--> statement-breakpoint

-- What two friends write to each other about a workout. Other friends do not
-- see it, nor that there are other friends. Who wrote it follows from the
-- friendship: the workout's owner, or the other one.
CREATE TABLE public.workout_friend_comments (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  workout_id uuid NOT NULL,
  -- Whose workout.
  person_id uuid NOT NULL,
  friendship_id uuid NOT NULL REFERENCES public.training_friendships (id) ON DELETE CASCADE,
  by_owner boolean NOT NULL,
  -- AAD `workout_friend_comments:<id>`.
  sealed text NOT NULL,
  -- Reported: only its author, and that one's guardians, still see it.
  hidden_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_friend_comments_workout_fk FOREIGN KEY (workout_id, person_id)
    REFERENCES public.workouts (id, person_id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX workout_friend_comments_workout_idx
  ON public.workout_friend_comments (workout_id, friendship_id, id);
CREATE INDEX workout_friend_comments_friendship_idx
  ON public.workout_friend_comments (friendship_id, id);
CREATE INDEX workout_friend_comments_person_idx ON public.workout_friend_comments (person_id);
--> statement-breakpoint

-- "Anmäl", with a copy of what was written. Somebody under 18 wrote it: the
-- safeguarding officers of the club whose team the two have in common. Between
-- adults no club has anything to do with it: without one, for those who
-- moderate for whoever runs the server.
CREATE TABLE public.workout_friend_comment_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid REFERENCES public.clubs (id),
  comment_id uuid REFERENCES public.workout_friend_comments (id) ON DELETE SET NULL,
  reporter_person_id uuid NOT NULL REFERENCES public.people (id),
  reported_person_id uuid NOT NULL REFERENCES public.people (id),
  reason text NOT NULL CONSTRAINT workout_friend_comment_reports_reason
    CHECK (reason IN ('bullying', 'inappropriate', 'unsafe_contact', 'self_harm', 'other')),
  note text CONSTRAINT workout_friend_comment_reports_note_length
    CHECK (char_length(note) <= 1000),
  written_at timestamptz NOT NULL,
  -- AAD `workout_friend_comment_reports:<id>`.
  sealed text NOT NULL,
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT workout_friend_comment_reports_status CHECK (status IN ('open', 'closed')),
  outcome text CONSTRAINT workout_friend_comment_reports_outcome
    CHECK (outcome IN ('no_action', 'comment_removed', 'referred')),
  outcome_note text CONSTRAINT workout_friend_comment_reports_outcome_note_length
    CHECK (char_length(outcome_note) <= 1000),
  closed_by_person_id uuid REFERENCES public.people (id),
  closed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT workout_friend_comment_reports_closed
    CHECK ((status = 'closed') = (closed_at IS NOT NULL AND outcome IS NOT NULL)),
  CONSTRAINT workout_friend_comment_reports_not_by_oneself
    CHECK (closed_by_person_id IS DISTINCT FROM reported_person_id)
);
CREATE INDEX workout_friend_comment_reports_club_idx
  ON public.workout_friend_comment_reports (club_id, status, id DESC);
CREATE INDEX workout_friend_comment_reports_operators_idx
  ON public.workout_friend_comment_reports (id DESC) WHERE club_id IS NULL;
CREATE INDEX workout_friend_comment_reports_waiting_idx
  ON public.workout_friend_comment_reports (id DESC) WHERE club_id IS NULL AND status = 'open';
CREATE INDEX workout_friend_comment_reports_comment_idx
  ON public.workout_friend_comment_reports (comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX workout_friend_comment_reports_closed_idx
  ON public.workout_friend_comment_reports (closed_at) WHERE closed_at IS NOT NULL;
CREATE INDEX workout_friend_comment_reports_reporter_idx
  ON public.workout_friend_comment_reports (reporter_person_id);
CREATE INDEX workout_friend_comment_reports_reported_idx
  ON public.workout_friend_comment_reports (reported_person_id);
--> statement-breakpoint

SELECT app.enable_updated_at(t)
FROM unnest(ARRAY['public.training_friend_shares', 'public.training_friendships',
  'public.training_friend_codes', 'public.training_friend_refusals', 'public.workout_cheers',
  'public.workout_friend_comments', 'public.workout_friend_comment_reports']::regclass[]) t;
SELECT history.enable_history('public.training_friend_shares',
    redact => ARRAY['person_id', 'scope', 'since', 'merged_from']),
  history.enable_history('public.training_friendships',
    redact => ARRAY['asked_by_person_id', 'asked_person_id', 'young', 'by_code', 'refused_at',
      'rests_since', 'merged_from']),
  history.enable_history('public.training_friend_codes', redact => ARRAY['person_id', 'code_hash']),
  history.enable_history('public.training_friend_refusals',
    redact => ARRAY['person_id', 'asker_person_id', 'merged_from']),
  history.enable_history('public.workout_cheers',
    redact => ARRAY['workout_id', 'person_id', 'friendship_id']),
  history.enable_history('public.workout_friend_comments',
    redact => ARRAY['workout_id', 'person_id', 'friendship_id', 'by_owner', 'sealed']),
  history.enable_history('public.workout_friend_comment_reports',
    redact => ARRAY['note', 'sealed', 'outcome_note', 'reporter_person_id', 'reported_person_id']);
SELECT history.enable_history('public.workouts',
    redact => ARRAY['person_id', 'client_id', 'form', 'started_at', 'time_zone', 'duration_s',
      'distance_m', 'climb_m', 'measures', 'sealed', 'activity_id', 'merged_from', 'programme_id',
      'programme_session_id', 'tip_id', 'activity_club_id', 'friends_choice']);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.workout_friend_comment_reports');
-- Without a club: the operators who moderate, and never about themselves.
CREATE POLICY operators_read ON public.workout_friend_comment_reports FOR SELECT TO laganda_app
  USING (club_id IS NULL AND (SELECT app.has_operator_capability('forum'))
    AND reported_person_id <> (SELECT app.current_person_id()));
CREATE POLICY operators_close ON public.workout_friend_comment_reports FOR UPDATE TO laganda_app
  USING (club_id IS NULL AND (SELECT app.has_operator_capability('forum'))
    AND reported_person_id <> (SELECT app.current_person_id()))
  WITH CHECK (club_id IS NULL);
CREATE POLICY system_access ON public.workout_friend_comment_reports TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY training_lookup ON public.workout_friend_comment_reports TO laganda_owner
  USING (app.setting('app.lookup') = 'training') WITH CHECK (app.setting('app.lookup') = 'training');
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_friend_comment_reports TO laganda_app;
GRANT SELECT, DELETE ON public.workout_friend_comment_reports TO laganda_retention;

-- The rest is read by the persons themselves and the guardians of one under
-- 18, for "Download my data"; the worker reads all. Nobody writes but the
-- functions: UPDATE is granted for merging duplicates and reaches no row.
DO $$
DECLARE
  t text;
  v_mine text;
BEGIN
  FOREACH t IN ARRAY ARRAY['training_friend_shares', 'training_friendships',
      'training_friend_codes', 'training_friend_refusals', 'workout_cheers',
      'workout_friend_comments'] LOOP
    v_mine := CASE t
      WHEN 'training_friendships' THEN
        'asked_by_person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[])
          OR asked_person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[])'
      WHEN 'workout_friend_comments' THEN
        '(hidden_at IS NULL OR by_owner)
          AND person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[])'
      ELSE 'person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[])' END;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_training ON public.%I FOR SELECT TO laganda_app
      USING (app.is_system() OR %s)', t, v_mine);
    EXECUTE format('CREATE POLICY retention_access ON public.%I TO laganda_retention USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO laganda_app', t);
    EXECUTE format('GRANT SELECT, DELETE ON public.%I TO laganda_retention', t);
  END LOOP;
END
$$;
CREATE POLICY training_lookup ON public.club_profiles FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');
--> statement-breakpoint

-- --- The rule ----------------------------------------------------------------------------------

-- What two people may be to each other now: 'adult', 'young' or null. The
-- API's friendshipKind() is the same rule (a test compares them).
CREATE FUNCTION app.friendship_kind(p_age integer, p_other_age integer, p_protected boolean,
    p_by_code boolean, p_team_in_common boolean, p_both_agreed boolean) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_both_agreed IS NOT TRUE OR p_age IS NULL OR p_other_age IS NULL THEN NULL
    WHEN p_protected AND NOT p_by_code THEN NULL
    WHEN least(p_age, p_other_age) >= app.adult_age(NULL) THEN 'adult'
    WHEN least(p_age, p_other_age) >= app.training_consent_age()
      AND greatest(p_age, p_other_age) < app.adult_age(NULL) AND p_team_in_common THEN 'young'
  END
$$;

-- Whether friends get a workout. The API's shownToFriends() is the same rule.
CREATE FUNCTION app.shown_to_friends(p_scope text, p_since timestamptz, p_choice text,
    p_started timestamptz, p_club_session boolean) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_club_session OR p_scope = 'none' OR p_choice IS NOT DISTINCT FROM 'left_out' THEN false
    WHEN p_choice = 'shared' THEN true
    ELSE p_scope = 'all' AND p_since IS NOT NULL AND p_started >= p_since
  END
$$;

-- Parts of the functions below; nobody else calls them. ------------------------

CREATE FUNCTION app.training_age(p_birth date) RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
    p_birth::timestamp))::integer
$$;

-- A team both take part in now: the one whose club handles a report.
CREATE FUNCTION app.team_in_common(p_person uuid, p_other uuid) RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.id FROM public.group_memberships a
  JOIN public.group_memberships b ON b.group_id = a.group_id AND b.club_id = a.club_id
    AND b.person_id = p_other AND b.valid_to IS NULL AND b.participates
  JOIN public.groups g ON g.id = a.group_id AND g.archived_at IS NULL
    AND g.kind IN ('team', 'training_group', 'age_group', 'other')
  WHERE a.person_id = p_person AND a.valid_to IS NULL AND a.participates
  ORDER BY g.id LIMIT 1
$$;

CREATE FUNCTION app.training_protected(p_person uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.people p WHERE p.id = p_person AND p.protected_identity)
    OR EXISTS (SELECT 1 FROM public.club_profiles cp
      WHERE cp.person_id = p_person AND cp.protected_identity_club)
$$;

-- The rule asked of two people as they are now.
CREATE FUNCTION app.may_be_friends(p_person uuid, p_other uuid, p_by_code boolean) RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.friendship_kind(app.training_age(a.birth_date), app.training_age(b.birth_date),
    app.training_protected(a.id) OR app.training_protected(b.id), p_by_code,
    -- Asked only of the young: it means nothing between adults.
    CASE WHEN greatest(app.training_age(a.birth_date), app.training_age(b.birth_date))
        < app.adult_age(NULL)
      THEN app.team_in_common(a.id, b.id) IS NOT NULL ELSE false END,
    EXISTS (SELECT 1 FROM public.training_friend_shares s WHERE s.person_id = a.id)
      AND EXISTS (SELECT 1 FROM public.training_friend_shares s WHERE s.person_id = b.id))
  FROM public.people a, public.people b
  WHERE a.id = p_person AND b.id = p_other AND a.id <> b.id
    AND a.merged_into_person_id IS NULL AND a.anonymized_at IS NULL
    AND b.merged_into_person_id IS NULL AND b.anonymized_at IS NULL
$$;

-- Whether a friendship counts now: the two may be friends, as when it was made.
CREATE FUNCTION app.friendship_counts(f public.training_friendships) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT f.status = 'friends' AND coalesce(
    app.may_be_friends(f.asked_by_person_id, f.asked_person_id, f.by_code)
      = CASE WHEN f.young THEN 'young' ELSE 'adult' END, false)
$$;

-- A question that waits, and that a yes could still answer.
CREATE FUNCTION app.friend_question_open(f public.training_friendships) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT f.status = 'asked' AND f.asked_at > now() - interval '14 days'
    AND app.may_be_friends(f.asked_by_person_id, f.asked_person_id, false) IS NOT NULL
$$;

-- The friends somebody has now.
CREATE FUNCTION app.training_friends_now(p_person uuid)
  RETURNS TABLE (friendship_id uuid, friend_id uuid, young boolean, friends_since timestamptz)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT f.id, CASE f.asked_by_person_id WHEN p_person THEN f.asked_person_id
      ELSE f.asked_by_person_id END, f.young, f.friends_since
  FROM public.training_friendships f
  WHERE (f.asked_by_person_id = p_person OR f.asked_person_id = p_person)
    AND f.status = 'friends' AND app.friendship_counts(f)
$$;

-- The name, which being friends, an open question or a used code is a reason to see.
CREATE FUNCTION app.training_friend_name(p_person uuid) RETURNS jsonb
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('personId', p.id, 'givenName', p.given_name,
    'familyName', p.family_name) FROM public.people p WHERE p.id = p_person
$$;

-- The consents of the two, held in the order of their IDs: all that changes
-- who are friends does this first. True when both have one.
CREATE FUNCTION app.lock_friend_shares(p_person uuid, p_other uuid) RETURNS boolean
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  WITH held AS (SELECT s.id FROM public.training_friend_shares s
    WHERE s.person_id IN (p_person, p_other) ORDER BY s.person_id FOR UPDATE)
  SELECT count(*) = 2 FROM held
$$;

-- Nobody asks this person before then. The longest counts.
CREATE FUNCTION app.refuse_training_friend(p_person uuid, p_asker uuid, p_asked_at timestamptz,
    p_until timestamptz) RETURNS void
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.training_friend_refusals AS r (person_id, asker_person_id, asked_at, until)
  VALUES (p_person, p_asker, p_asked_at, p_until)
  ON CONFLICT (asker_person_id, person_id) DO UPDATE
    SET until = greatest(r.until, excluded.until), asked_at = greatest(r.asked_at, excluded.asked_at)
$$;

-- A question taken back, also by taking back the consent: it is not asked
-- again before it would have been too old, and still counts among the ten.
CREATE FUNCTION app.training_question_gone() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM app.refuse_training_friend(OLD.asked_person_id, OLD.asked_by_person_id, OLD.asked_at,
    OLD.asked_at + interval '14 days');
  RETURN NULL;
END
$$;
CREATE TRIGGER training_question_gone AFTER DELETE ON public.training_friendships
  FOR EACH ROW WHEN (OLD.status = 'asked' AND OLD.asked_at > now() - interval '14 days')
  EXECUTE FUNCTION app.training_question_gone();
--> statement-breakpoint

-- --- The friends, and the questions --------------------------------------------------------------

-- The page: the share, the friends, the questions and whether a code waits.
CREATE FUNCTION app.training_friends_page(p_person uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_page jsonb;
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  WITH questions AS MATERIALIZED (
    SELECT f.id, f.asked_at, f.asked_by_person_id = p_person AS sent, f.refused_at IS NOT NULL AS refused,
      CASE f.asked_by_person_id WHEN p_person THEN f.asked_person_id ELSE f.asked_by_person_id END AS other
    FROM public.training_friendships f
    WHERE (f.asked_by_person_id = p_person OR f.asked_person_id = p_person)
      AND f.status = 'asked' AND app.friend_question_open(f)
  )
  SELECT jsonb_build_object(
    'share', (SELECT jsonb_build_object('scope', s.scope, 'since', s.since,
        'textVersion', s.text_version, 'agreedAt', s.agreed_at)
      FROM public.training_friend_shares s WHERE s.person_id = p_person),
    'friends', (SELECT coalesce(jsonb_agg(app.training_friend_name(f.friend_id)
        || jsonb_build_object('since', f.friends_since) ORDER BY f.friends_since, f.friendship_id), '[]')
      FROM app.training_friends_now(p_person) f),
    'received', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'askedAt', q.asked_at,
        'person', app.training_friend_name(q.other)) ORDER BY q.id), '[]')
      FROM questions q WHERE NOT q.sent AND NOT q.refused),
    -- A no is not told.
    'sent', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'askedAt', q.asked_at,
        'person', app.training_friend_name(q.other)) ORDER BY q.id), '[]')
      FROM questions q WHERE q.sent),
    'codeUntil', (SELECT c.expires_at FROM public.training_friend_codes c
      WHERE c.person_id = p_person AND c.expires_at > now())) INTO v_page;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_page;
END
$$;

-- The acting person's own share. False: not for somebody under 13, without a
-- birth date or without "Min träning".
CREATE FUNCTION app.put_training_friend_share(p_scope text, p_from timestamptz, p_text integer)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
BEGIN
  INSERT INTO public.training_friend_shares AS s (person_id, scope, since, text_version)
  SELECT p.id, p_scope, CASE p_scope WHEN 'all' THEN p_from END, p_text
  FROM public.people p JOIN public.training_consents c ON c.person_id = p.id
  WHERE p.id = v_me AND app.training_age(p.birth_date) >= app.training_consent_age()
  ON CONFLICT (person_id) DO UPDATE SET scope = excluded.scope,
    -- Chosen again: from when it was.
    since = CASE excluded.scope WHEN 'all' THEN coalesce(s.since, excluded.since) END,
    agreed_at = CASE WHEN s.text_version < excluded.text_version THEN now() ELSE s.agreed_at END,
    text_version = greatest(s.text_version, excluded.text_version);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  -- "Nothing" does not wait to be shown again. What was left out stays so.
  IF p_scope = 'none' THEN
    UPDATE public.workouts SET friends_choice = NULL
    WHERE person_id = v_me AND friends_choice = 'shared';
  END IF;
  RETURN true;
END
$$;

-- Takes the consent back: no friends, questions, code, "Heja!" or comments are left.
CREATE FUNCTION app.end_training_friend_share() RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.workouts SET friends_choice = NULL
  WHERE person_id = app.current_person_id() AND friends_choice = 'shared';
  DELETE FROM public.training_friend_shares WHERE person_id = app.current_person_id();
  RETURN FOUND;
END
$$;

-- The two are friends from now on: nothing said before is left between them.
CREATE FUNCTION app.make_training_friends(p_asked_by uuid, p_asked uuid, p_kind text,
    p_by_code boolean) RETURNS uuid
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.training_friendships AS f (asked_by_person_id, asked_person_id, status, young,
    by_code, friends_since)
  VALUES (p_asked_by, p_asked, 'friends', p_kind = 'young', p_by_code, now())
  ON CONFLICT ((least(asked_by_person_id, asked_person_id)),
      (greatest(asked_by_person_id, asked_person_id))) DO UPDATE
    SET status = 'friends', young = excluded.young, by_code = excluded.by_code,
      friends_since = coalesce(f.friends_since, now()), refused_at = NULL, rests_since = NULL
  RETURNING f.id INTO v_id;
  DELETE FROM public.training_friend_refusals r
  WHERE (r.person_id = p_asked AND r.asker_person_id = p_asked_by)
    OR (r.person_id = p_asked_by AND r.asker_person_id = p_asked);
  RETURN v_id;
END
$$;

-- The acting person asks somebody in a team of theirs. `result`: asked or
-- friends (they had asked already); refused, whatever the reason; full; limit.
CREATE FUNCTION app.ask_training_friend(p_person uuid)
  RETURNS TABLE (result text, friendship_id uuid, is_new boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_both boolean;
  v_kind text;
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  v_both := app.lock_friend_shares(v_me, p_person);
  SELECT * INTO f FROM public.training_friendships x
  WHERE least(x.asked_by_person_id, x.asked_person_id) = least(v_me, p_person)
    AND greatest(x.asked_by_person_id, x.asked_person_id) = greatest(v_me, p_person);
  IF f.status = 'asked' AND f.asked_at <= now() - interval '14 days' THEN
    DELETE FROM public.training_friendships WHERE id = f.id;
    f := NULL;
  END IF;
  v_kind := CASE WHEN v_both THEN app.may_be_friends(v_me, p_person, false) END;
  is_new := false;
  friendship_id := f.id;
  IF f.status = 'friends' THEN
    result := CASE WHEN app.friendship_counts(f) THEN 'friends' ELSE 'refused' END;
  ELSIF f.asked_by_person_id = v_me THEN
    -- Asked already, whatever has been answered.
    result := 'asked';
  ELSIF f.id IS NOT NULL AND v_kind IS NOT NULL THEN
    result := app.friends_room(v_me, p_person);
    IF result IS NULL THEN
      friendship_id := app.make_training_friends(p_person, v_me, v_kind, false);
      result := 'friends';
      is_new := true;
    END IF;
  ELSIF (SELECT count(*) FROM public.training_friendships x WHERE x.asked_by_person_id = v_me
      AND NOT x.by_code AND x.asked_at > now() - interval '1 day')
    + (SELECT count(*) FROM public.training_friend_refusals r WHERE r.asker_person_id = v_me
      AND r.asked_at > now() - interval '1 day' AND NOT EXISTS (
        SELECT 1 FROM public.training_friendships x
        WHERE x.asked_by_person_id = v_me AND x.asked_person_id = r.person_id)) >= 10 THEN
    result := 'limit';
  ELSIF v_kind IS NULL OR app.team_in_common(v_me, p_person) IS NULL OR EXISTS (
      SELECT 1 FROM public.training_friend_refusals r
      WHERE r.asker_person_id = v_me AND r.person_id = p_person AND r.until > now()) THEN
    result := 'refused';
  ELSE
    result := app.friends_room(v_me, p_person);
    IF result IS NULL THEN
      INSERT INTO public.training_friendships (asked_by_person_id, asked_person_id, status, young)
      VALUES (v_me, p_person, 'asked', v_kind = 'young') RETURNING id INTO friendship_id;
      result := 'asked';
      is_new := true;
    END IF;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NEXT;
END
$$;

-- Null when both have room for another friend. That the other one has not is
-- a refusal as any other.
CREATE FUNCTION app.friends_room(p_me uuid, p_other uuid) RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN n.mine >= 200 THEN 'full' WHEN n.theirs >= 200 THEN 'refused' END
  FROM (SELECT
    (SELECT count(*) FROM public.training_friendships f WHERE f.status = 'friends'
      AND (f.asked_by_person_id = p_me OR f.asked_person_id = p_me)) AS mine,
    (SELECT count(*) FROM public.training_friendships f WHERE f.status = 'friends'
      AND (f.asked_by_person_id = p_other OR f.asked_person_id = p_other)) AS theirs) n
$$;

-- The acting person answers a question put to them. `result`: friends, no,
-- gone or full.
CREATE FUNCTION app.answer_training_friend(p_question uuid, p_accept boolean) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_asker uuid;
  v_kind text;
  v_result text := 'gone';
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT x.asked_by_person_id INTO v_asker FROM public.training_friendships x
  WHERE x.id = p_question AND x.asked_person_id = v_me;
  IF FOUND AND app.lock_friend_shares(v_me, v_asker) THEN
    -- Asked again with the consents held: it may have been taken back.
    SELECT * INTO f FROM public.training_friendships x
    WHERE x.id = p_question AND x.asked_person_id = v_me AND x.status = 'asked'
      AND x.refused_at IS NULL AND x.asked_at > now() - interval '14 days';
    IF NOT FOUND THEN
      NULL;
    ELSIF NOT p_accept THEN
      UPDATE public.training_friendships SET refused_at = now() WHERE id = f.id;
      PERFORM app.refuse_training_friend(v_me, v_asker, f.asked_at, now() + interval '90 days');
      v_result := 'no';
    ELSE
      v_kind := app.may_be_friends(v_me, v_asker, false);
      IF v_kind IS NOT NULL THEN
        v_result := CASE app.friends_room(v_me, v_asker) WHEN 'full' THEN 'full'
          WHEN 'refused' THEN 'gone' ELSE 'friends' END;
        IF v_result = 'friends' THEN
          PERFORM app.make_training_friends(v_asker, v_me, v_kind, false);
        END IF;
      END IF;
    END IF;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_result;
END
$$;

-- The acting person ends a friendship, or takes back a question of theirs. The
-- other one is not told, and neither asks the other for 90 days. The ID of
-- what ended, or null.
CREATE FUNCTION app.end_training_friend(p_person uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  f public.training_friendships;
BEGIN
  PERFORM app.lock_friend_shares(v_me, p_person);
  DELETE FROM public.training_friendships x
  WHERE least(x.asked_by_person_id, x.asked_person_id) = least(v_me, p_person)
    AND greatest(x.asked_by_person_id, x.asked_person_id) = greatest(v_me, p_person)
    AND (x.status = 'friends' OR x.asked_by_person_id = v_me)
  RETURNING * INTO f;
  IF f.status = 'friends' THEN
    PERFORM app.refuse_training_friend(v_me, p_person, NULL, now() + interval '90 days'),
      app.refuse_training_friend(p_person, v_me, NULL, now() + interval '90 days');
  END IF;
  RETURN f.id;
END
$$;

-- A new code ends the old one. Null: without a consent to friends.
CREATE FUNCTION app.make_training_friend_code(p_hash text) RETURNS timestamptz
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.training_friend_codes AS c (person_id, code_hash, expires_at)
  SELECT s.person_id, p_hash, now() + interval '24 hours' FROM public.training_friend_shares s
  WHERE s.person_id = app.current_person_id()
  ON CONFLICT (person_id) DO UPDATE SET code_hash = excluded.code_hash,
    expires_at = excluded.expires_at
  RETURNING expires_at
$$;

-- The acting person uses somebody's code. `result`: friends; invalid, whatever
-- the reason, and then the code still works for somebody else; full.
CREATE FUNCTION app.use_training_friend_code(p_hash text)
  RETURNS TABLE (result text, friendship_id uuid, friend jsonb, is_new boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_owner uuid;
  v_kind text;
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  result := 'invalid';
  is_new := false;
  SELECT c.person_id INTO v_owner FROM public.training_friend_codes c
  WHERE c.code_hash = p_hash AND c.expires_at > now() AND c.person_id <> v_me;
  IF FOUND AND app.lock_friend_shares(v_me, v_owner) THEN
    -- Two at once: the second finds it gone.
    PERFORM 1 FROM public.training_friend_codes c
    WHERE c.code_hash = p_hash AND c.person_id = v_owner FOR UPDATE;
    IF FOUND THEN
      v_kind := app.may_be_friends(v_me, v_owner, true);
      SELECT * INTO f FROM public.training_friendships x
      WHERE least(x.asked_by_person_id, x.asked_person_id) = least(v_me, v_owner)
        AND greatest(x.asked_by_person_id, x.asked_person_id) = greatest(v_me, v_owner);
      -- What was made between two under 18 does not become one between adults.
      IF f.status = 'friends' AND v_kind IS NOT NULL AND f.young <> (v_kind = 'young') THEN
        DELETE FROM public.training_friendships WHERE id = f.id;
        f := NULL;
      END IF;
      IF v_kind IS NOT NULL THEN
        result := CASE WHEN f.status = 'friends' THEN 'friends' ELSE
          CASE app.friends_room(v_me, v_owner) WHEN 'full' THEN 'full'
            WHEN 'refused' THEN 'invalid' ELSE 'friends' END END;
        IF result = 'friends' THEN
          is_new := f.status IS DISTINCT FROM 'friends';
          friendship_id := app.make_training_friends(v_owner, v_me, v_kind, true);
          friend := app.training_friend_name(v_owner);
          DELETE FROM public.training_friend_codes c WHERE c.person_id = v_owner;
        END IF;
      END IF;
    END IF;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NEXT;
END
$$;

-- Those who take part in a team with the acting person and whom they may ask
-- by age. Not said: who does not use "Min träning", has said no or is left out
-- of the list because of a protected identity.
CREATE FUNCTION app.training_friend_candidates(p_group uuid, p_cursor uuid, p_limit integer)
  RETURNS TABLE (person_id uuid, state text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_age integer;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT app.training_age(p.birth_date) INTO v_age FROM public.people p
  JOIN public.training_friend_shares s ON s.person_id = p.id
  WHERE p.id = v_me AND app.participates_in(p.id, p_group) AND NOT app.training_protected(p.id)
    AND EXISTS (SELECT 1 FROM public.groups g WHERE g.id = p_group AND g.archived_at IS NULL
      AND g.kind IN ('team', 'training_group', 'age_group', 'other'));
  IF FOUND THEN
    RETURN QUERY
      SELECT m.pid, CASE
          WHEN f.status = 'friends' AND app.friendship_counts(f) THEN 'friends'
          WHEN f.status = 'asked' AND f.asked_by_person_id = v_me
            AND app.friend_question_open(f) THEN 'asked'
          WHEN f.status = 'asked' AND f.asked_person_id = v_me AND f.refused_at IS NULL
            AND app.friend_question_open(f) THEN 'asks'
          ELSE 'none' END
      FROM (SELECT DISTINCT gm.person_id AS pid FROM public.group_memberships gm
        JOIN public.people p ON p.id = gm.person_id
        WHERE gm.group_id = p_group AND gm.valid_to IS NULL AND gm.participates
          AND gm.person_id <> v_me AND (p_cursor IS NULL OR gm.person_id > p_cursor)
          AND p.merged_into_person_id IS NULL AND p.anonymized_at IS NULL
          AND app.friendship_kind(v_age, app.training_age(p.birth_date), false, false, true, true)
            IS NOT NULL
          AND NOT app.training_protected(p.id)
        ORDER BY 1 LIMIT p_limit) m
      LEFT JOIN public.training_friendships f
        ON least(f.asked_by_person_id, f.asked_person_id) = least(v_me, m.pid)
        AND greatest(f.asked_by_person_id, f.asked_person_id) = greatest(v_me, m.pid)
      ORDER BY m.pid;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

-- --- What a friend gets --------------------------------------------------------------------------

-- What p_reader's friends show, newest first, for p_reader and the guardians of
-- one under 18: the one place that says what a friend gets. No time of day,
-- name, note, pulse, feeling, source, session, programme or measures, no name
-- of an exercise the person wrote, and nothing that says that something was
-- left out. A workout has the ID that friends know it by, here and in the
-- cursor. For one workout also what the two have written.
CREATE FUNCTION app.friend_workouts(p_reader uuid, p_friend uuid DEFAULT NULL,
    p_workout uuid DEFAULT NULL, p_cursor uuid DEFAULT NULL, p_limit integer DEFAULT 21)
  RETURNS TABLE (id uuid, friendship_id uuid, young boolean, friend jsonb, form text, day date,
    duration_s integer, distance_m integer, climb_m integer, cheered boolean, exercises jsonb,
    comments jsonb, reader jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_friend uuid := p_friend;
  v_from timestamptz := '-infinity';
  v_to timestamptz := 'infinity';
  v_last timestamptz;
  v_id uuid;
BEGIN
  IF NOT app.may_read_training(p_reader) THEN
    RETURN;
  END IF;
  IF p_workout IS NOT NULL THEN
    SELECT w.id, w.person_id, w.started_at, w.started_at INTO v_id, v_friend, v_from, v_to
    FROM public.workouts w
    WHERE app.friend_workout_ref(w.id) = p_workout AND (p_friend IS NULL OR w.person_id = p_friend);
    IF NOT FOUND THEN
      RETURN;
    END IF;
  ELSIF p_cursor IS NOT NULL THEN
    SELECT w.id, w.started_at INTO v_id, v_last FROM public.workouts w
    WHERE app.friend_workout_ref(w.id) = p_cursor
      AND EXISTS (SELECT 1 FROM public.training_friendships f WHERE f.status = 'friends'
        AND ((f.asked_by_person_id = p_reader AND f.asked_person_id = w.person_id)
          OR (f.asked_person_id = p_reader AND f.asked_by_person_id = w.person_id)));
    IF NOT FOUND THEN
      RETURN;
    END IF;
    v_to := v_last;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    WITH shares AS MATERIALIZED (
      SELECT x.id AS fid, x.young AS is_young, x.who, s.scope, s.since
      FROM (SELECT f.*, CASE f.asked_by_person_id WHEN p_reader THEN f.asked_person_id
            ELSE f.asked_by_person_id END AS who
          FROM public.training_friendships f
          WHERE (f.asked_by_person_id = p_reader OR f.asked_person_id = p_reader)
            AND f.status = 'friends') x
      JOIN public.training_friend_shares s ON s.person_id = x.who AND s.scope <> 'none'
      JOIN public.training_friendships f ON f.id = x.id
      WHERE (v_friend IS NULL OR x.who = v_friend) AND app.friendship_counts(f)
    ), found AS (
      SELECT y.wid, y.at, y.choice, s.who FROM shares s CROSS JOIN LATERAL (
        SELECT w.id AS wid, w.started_at AS at, w.friends_choice AS choice
        FROM public.workouts w
        WHERE s.scope = 'all' AND w.person_id = s.who
          AND w.started_at >= greatest(s.since, v_from) AND w.started_at <= v_to
          AND (p_workout IS NULL OR w.id = v_id)
          AND (v_last IS NULL OR w.started_at < v_last OR w.id > v_id)
          AND w.activity_club_id IS NULL AND w.friends_choice IS DISTINCT FROM 'left_out'
        ORDER BY w.started_at DESC, w.id LIMIT p_limit) y
      UNION
      SELECT y.wid, y.at, y.choice, s.who FROM shares s CROSS JOIN LATERAL (
        SELECT w.id AS wid, w.started_at AS at, w.friends_choice AS choice
        FROM public.workouts w
        WHERE w.person_id = s.who AND w.friends_choice = 'shared'
          AND w.started_at BETWEEN v_from AND v_to
          AND (p_workout IS NULL OR w.id = v_id)
          AND (v_last IS NULL OR w.started_at < v_last OR w.id > v_id)
          AND w.activity_club_id IS NULL
        ORDER BY w.started_at DESC, w.id LIMIT p_limit) y
    ), page AS MATERIALIZED (
      SELECT f.wid, f.at, f.who, f.choice FROM found f ORDER BY f.at DESC, f.wid LIMIT p_limit
    )
    SELECT app.friend_workout_ref(w.id), s.fid, s.is_young, app.training_friend_name(page.who), w.form,
      (w.started_at AT TIME ZONE w.time_zone)::date, w.duration_s, w.distance_m, w.climb_m,
      EXISTS (SELECT 1 FROM public.workout_cheers h
        WHERE h.workout_id = w.id AND h.friendship_id = s.fid),
      CASE WHEN p_workout IS NULL THEN '[]' ELSE (
        SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id,
          'sealedName', CASE WHEN e.from_library THEN e.sealed_name END, 'sets', e.sets)
          ORDER BY e.sort_order), '[]')
        FROM public.workout_exercises e WHERE e.workout_id = w.id) END,
      CASE WHEN p_workout IS NULL THEN '[]' ELSE app.friend_thread(w.id, s.fid, false) END,
      CASE WHEN p_workout IS NOT NULL THEN app.training_friend_name(p_reader) END
    FROM page
    JOIN shares s ON s.who = page.who
    JOIN public.workouts w ON w.id = page.wid
    WHERE app.shown_to_friends(s.scope, s.since, page.choice, page.at, w.activity_club_id IS NOT NULL)
    ORDER BY page.at DESC, page.wid;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- What two friends have written about a workout, as one of them reads it: a
-- reported comment is there for its author alone.
CREATE FUNCTION app.friend_thread(p_workout uuid, p_friendship uuid, p_as_owner boolean)
  RETURNS jsonb
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'byOwner', c.by_owner,
    'sealed', c.sealed, 'createdAt', c.created_at) ORDER BY c.id), '[]')
  FROM public.workout_friend_comments c
  WHERE c.workout_id = p_workout AND c.friendship_id = p_friendship
    AND (c.hidden_at IS NULL OR c.by_owner = p_as_owner)
$$;

-- What the API's own policy asks about, beside the function above. Null: the
-- two are not friends.
CREATE FUNCTION app.friend_workout_facts(p_reader uuid, p_workout uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_facts jsonb;
BEGIN
  IF NOT app.is_system() THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT jsonb_build_object('friendId', w.person_id, 'readerBirthDate', r.birth_date,
      'friendBirthDate', o.birth_date, 'guardianIds', ARRAY(
        SELECT g.guardian_person_id FROM public.guardianships g
        WHERE g.ward_person_id = r.id AND g.status = 'active' AND g.valid_to IS NULL
          AND g.kind IN ('parent', 'legal_guardian')),
      'young', f.young, 'byCode', f.by_code,
      'protectedIdentity', app.training_protected(r.id) OR app.training_protected(o.id),
      'teamInCommon', app.team_in_common(r.id, o.id) IS NOT NULL,
      -- A friendship is between two who have (its foreign keys).
      'bothAgreed', true,
      'scope', s.scope, 'since', s.since, 'choice', w.friends_choice, 'startedAt', w.started_at,
      'clubSession', w.activity_club_id IS NOT NULL)
    INTO v_facts
  FROM public.workouts w
  JOIN public.people o ON o.id = w.person_id AND o.merged_into_person_id IS NULL
  JOIN public.people r ON r.id = p_reader AND r.merged_into_person_id IS NULL
  JOIN public.training_friendships f ON f.status = 'friends'
    AND least(f.asked_by_person_id, f.asked_person_id) = least(r.id, o.id)
    AND greatest(f.asked_by_person_id, f.asked_person_id) = greatest(r.id, o.id)
  JOIN public.training_friend_shares s ON s.person_id = o.id
  WHERE app.friend_workout_ref(w.id) = p_workout;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_facts;
END
$$;

-- The acting person's "Heja!", said or taken back. False: not a workout they get.
CREATE FUNCTION app.cheer_friend_workout(p_workout uuid, p_on boolean) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_friendship uuid;
BEGIN
  SELECT w.friendship_id INTO v_friendship
  FROM app.friend_workouts(app.current_person_id(), NULL, p_workout, NULL, 1) w;
  IF v_friendship IS NULL THEN
    RETURN false;
  END IF;
  IF p_on THEN
    INSERT INTO public.workout_cheers (workout_id, person_id, friendship_id)
    SELECT w.id, w.person_id, v_friendship FROM public.workouts w
    WHERE app.friend_workout_ref(w.id) = p_workout
    ON CONFLICT (workout_id, friendship_id) DO NOTHING;
  ELSE
    DELETE FROM public.workout_cheers c USING public.workouts w
    WHERE app.friend_workout_ref(w.id) = p_workout AND c.workout_id = w.id
      AND c.friendship_id = v_friendship;
  END IF;
  RETURN true;
END
$$;

-- A comment by the acting person: on a friend's workout (by the ID friends know), or (p_friend) on their
-- own to one of their friends, who gets the workout. ok, full or null.
CREATE FUNCTION app.write_friend_comment(p_workout uuid, p_friend uuid, p_id uuid, p_sealed text)
  RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_friendship uuid;
  v_workout uuid := p_workout;
BEGIN
  IF p_friend IS NULL THEN
    SELECT w.id INTO v_workout FROM public.workouts w
    WHERE app.friend_workout_ref(w.id) = p_workout;
    SELECT w.friendship_id INTO v_friendship
    FROM app.friend_workouts(v_me, NULL, p_workout, NULL, 1) w;
  ELSE
    PERFORM set_config('app.lookup', 'training', true);
    SELECT f.friendship_id INTO v_friendship FROM public.workouts w
    JOIN public.training_friend_shares s ON s.person_id = w.person_id
    JOIN app.training_friends_now(v_me) f ON f.friend_id = p_friend
    WHERE w.id = p_workout AND w.person_id = v_me AND app.shown_to_friends(s.scope, s.since,
      w.friends_choice, w.started_at, w.activity_club_id IS NOT NULL);
    PERFORM set_config('app.lookup', v_lookup, true);
  END IF;
  IF v_friendship IS NULL THEN
    RETURN NULL;
  END IF;
  IF (SELECT count(*) FROM public.workout_friend_comments c
      WHERE c.workout_id = v_workout AND c.friendship_id = v_friendship) >= 200 THEN
    RETURN 'full';
  END IF;
  INSERT INTO public.workout_friend_comments (id, workout_id, person_id, friendship_id, by_owner,
    sealed)
  SELECT p_id, w.id, w.person_id, v_friendship, p_friend IS NOT NULL, p_sealed
  FROM public.workouts w WHERE w.id = v_workout;
  RETURN 'ok';
END
$$;

-- One's own workout as the friends have it, for the person and the guardians
-- of one under 18: whether they get it, who has said "Heja!", and what each
-- friend and the person have written.
CREATE FUNCTION app.workout_friends(p_workout uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_answer jsonb;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  WITH w AS MATERIALIZED (
    SELECT x.* FROM public.workouts x WHERE x.id = p_workout AND app.may_read_training(x.person_id)
  ), friends AS MATERIALIZED (
    -- Those with something here, only.
    SELECT f.* FROM w CROSS JOIN LATERAL app.training_friends_now(w.person_id) f
    WHERE EXISTS (SELECT 1 FROM public.workout_cheers c
        WHERE c.workout_id = p_workout AND c.friendship_id = f.friendship_id)
      OR EXISTS (SELECT 1 FROM public.workout_friend_comments c
        WHERE c.workout_id = p_workout AND c.friendship_id = f.friendship_id)
  )
  SELECT jsonb_build_object('choice', w.friends_choice,
      'clubSession', w.activity_club_id IS NOT NULL,
      'shown', coalesce((SELECT app.shown_to_friends(s.scope, s.since, w.friends_choice,
          w.started_at, w.activity_club_id IS NOT NULL)
        FROM public.training_friend_shares s WHERE s.person_id = w.person_id), false),
      'owner', app.training_friend_name(w.person_id),
      'cheers', (SELECT coalesce(jsonb_agg(app.training_friend_name(f.friend_id) ORDER BY c.id), '[]')
        FROM friends f JOIN public.workout_cheers c
          ON c.workout_id = p_workout AND c.friendship_id = f.friendship_id),
      'threads', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'friend', app.training_friend_name(f.friend_id), 'young', f.young, 'comments', t.thread)
          ORDER BY f.friendship_id), '[]')
        FROM friends f CROSS JOIN LATERAL (
          SELECT app.friend_thread(p_workout, f.friendship_id, true) AS thread) t
        WHERE t.thread <> '[]')) INTO v_answer
  FROM w;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_answer;
END
$$;

-- The acting person's choice for one workout of theirs; null: as the share says.
CREATE FUNCTION app.choose_workout_for_friends(p_workout uuid, p_choice text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.workouts w SET friends_choice = p_choice
  WHERE w.id = p_workout AND w.person_id = app.current_person_id()
    AND EXISTS (SELECT 1 FROM public.training_friend_shares s WHERE s.person_id = w.person_id);
  RETURN FOUND;
END
$$;

-- Any comment on one's own workout.
CREATE FUNCTION app.remove_friend_comment(p_workout uuid, p_comment uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.workout_friend_comments c
  WHERE c.id = p_comment AND c.workout_id = p_workout AND c.person_id = app.current_person_id();
  RETURN FOUND;
END
$$;

-- What the acting person has written to friends, newest first; also while a
-- friendship rests, or the workout is no longer shown.
CREATE FUNCTION app.my_friend_comments(p_cursor uuid, p_limit integer)
  RETURNS TABLE (id uuid, by_owner boolean, sealed text, created_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.id, c.by_owner, c.sealed, c.created_at
  FROM public.training_friendships f
  CROSS JOIN LATERAL (SELECT x.* FROM public.workout_friend_comments x
    WHERE x.friendship_id = f.id AND (p_cursor IS NULL OR x.id < p_cursor)
      AND x.by_owner = (x.person_id = app.current_person_id())
    ORDER BY x.id DESC LIMIT p_limit) c
  WHERE f.asked_by_person_id = app.current_person_id() OR f.asked_person_id = app.current_person_id()
  ORDER BY c.id DESC LIMIT p_limit
$$;

CREATE FUNCTION app.delete_my_friend_comment(p_comment uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.workout_friend_comments c USING public.training_friendships f
  WHERE c.id = p_comment AND f.id = c.friendship_id
    AND app.current_person_id() IN (f.asked_by_person_id, f.asked_person_id)
    AND c.by_owner = (c.person_id = app.current_person_id());
  RETURN FOUND;
END
$$;
--> statement-breakpoint

-- --- Reports -------------------------------------------------------------------------------------

-- The acting person reports a comment to them, or to a child of theirs under
-- 18: hidden at once. Null: not one they read, or their own (or their
-- child's). `is_new` false: they have reported it already.
CREATE FUNCTION app.report_friend_comment(p_id uuid, p_comment uuid, p_reason text, p_note text,
    p_sealed text) RETURNS TABLE (report_id uuid, club_id uuid, is_new boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_author uuid;
  v_to uuid;
  c public.workout_friend_comments;
  f public.training_friendships;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT * INTO c FROM public.workout_friend_comments x WHERE x.id = p_comment FOR UPDATE;
  SELECT * INTO f FROM public.training_friendships x WHERE x.id = c.friendship_id;
  v_to := CASE WHEN c.by_owner THEN CASE f.asked_by_person_id WHEN c.person_id
    THEN f.asked_person_id ELSE f.asked_by_person_id END ELSE c.person_id END;
  v_author := CASE v_to WHEN f.asked_by_person_id THEN f.asked_person_id ELSE f.asked_by_person_id END;
  IF v_me IS NOT NULL AND v_to = ANY (app.training_people(app.adult_age(NULL)))
      AND v_author <> v_me AND app.friendship_counts(f) THEN
    SELECT r.id, r.club_id INTO report_id, club_id
    FROM public.workout_friend_comment_reports r
    WHERE r.comment_id = p_comment AND r.reporter_person_id = v_me AND r.status = 'open';
    is_new := NOT FOUND;
    IF is_new AND c.hidden_at IS NULL AND p_sealed IS NOT NULL THEN
      report_id := p_id;
      club_id := CASE WHEN f.young THEN (SELECT g.club_id FROM public.groups g
        WHERE g.id = app.team_in_common(f.asked_by_person_id, f.asked_person_id)) END;
      INSERT INTO public.workout_friend_comment_reports (id, club_id, comment_id,
        reporter_person_id, reported_person_id, reason, note, written_at, sealed)
      VALUES (p_id, club_id, p_comment, v_me, v_author, p_reason, p_note, c.created_at, p_sealed);
      UPDATE public.workout_friend_comments x SET hidden_at = now() WHERE x.id = p_comment;
      RETURN NEXT;
    ELSIF NOT is_new THEN
      RETURN NEXT;
    END IF;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- What a closed report does to the comment: removed, shown again, or hidden as
-- it is. The caller has the report through row-level security, and closes it.
CREATE FUNCTION app.settle_friend_comment(p_report uuid, p_outcome text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_comment uuid;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT r.comment_id INTO v_comment FROM public.workout_friend_comment_reports r
  WHERE r.id = p_report AND r.status = 'open' AND r.reported_person_id <> app.current_person_id()
    AND (r.club_id = app.current_club_id()
      OR (r.club_id IS NULL AND app.has_operator_capability('forum')));
  IF p_outcome = 'comment_removed' THEN
    DELETE FROM public.workout_friend_comments WHERE id = v_comment;
  ELSIF p_outcome = 'no_action' AND NOT EXISTS (
      SELECT 1 FROM public.workout_friend_comment_reports r WHERE r.comment_id = v_comment
        AND r.id <> p_report AND (r.status = 'open' OR r.outcome = 'referred')) THEN
    UPDATE public.workout_friend_comments SET hidden_at = NULL WHERE id = v_comment;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- Whose comment it is, for those who moderate: the name and nothing more.
CREATE FUNCTION app.reported_friend_name(p_report uuid) RETURNS jsonb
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
  FROM public.workout_friend_comment_reports r JOIN public.people p ON p.id = r.reported_person_id
  WHERE r.id = p_report AND r.club_id IS NULL AND r.reported_person_id <> app.current_person_id()
    AND p.anonymized_at IS NULL;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_name;
END
$$;
--> statement-breakpoint

-- For the worker: whom a new comment is told to (the other of the two), and how
-- they reach it. Nobody when it is reported, or the two are no longer friends.
CREATE FUNCTION app.friend_comment_notice(p_comment uuid)
  RETURNS TABLE (recipient_person_id uuid, workout_id uuid, on_own boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT CASE WHEN NOT c.by_owner THEN c.person_id
        WHEN f.asked_by_person_id = c.person_id THEN f.asked_person_id
        ELSE f.asked_by_person_id END,
      CASE WHEN c.by_owner THEN app.friend_workout_ref(c.workout_id) ELSE c.workout_id END,
      NOT c.by_owner
    FROM public.workout_friend_comments c
    JOIN public.training_friendships f ON f.id = c.friendship_id
    WHERE c.id = p_comment AND c.hidden_at IS NULL AND app.friendship_counts(f);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

-- --- Clean-up ------------------------------------------------------------------------------------

-- For the worker, daily: questions after 14 days, codes after 24 hours,
-- refusals when they no longer count, friendships that the ages have ended,
-- those that have rested for 30 days, and reports a year after they were closed.
CREATE FUNCTION app.clean_up_training_friends() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_count integer;
  v_total integer := 0;
BEGIN
  IF NOT app.is_system() THEN
    RETURN 0;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  DELETE FROM public.training_friendships f
  WHERE f.status = 'asked' AND f.asked_at <= now() - interval '14 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;
  DELETE FROM public.training_friend_codes c WHERE c.expires_at <= now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;
  DELETE FROM public.training_friend_refusals r WHERE r.until <= now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;
  -- The ages alone, as if all else were well: this does not come back.
  DELETE FROM public.training_friendships f USING public.people a, public.people b
  WHERE f.status = 'friends' AND a.id = f.asked_by_person_id AND b.id = f.asked_person_id
    AND app.friendship_kind(app.training_age(a.birth_date), app.training_age(b.birth_date),
      false, false, true, true) IS DISTINCT FROM CASE WHEN f.young THEN 'young' ELSE 'adult' END;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;
  UPDATE public.training_friendships f
  SET rests_since = CASE WHEN f.rests_since IS NULL THEN now() END
  WHERE f.status = 'friends' AND app.friendship_counts(f) = (f.rests_since IS NOT NULL);
  DELETE FROM public.training_friendships f WHERE f.rests_since <= now() - interval '30 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_total := v_total + v_count;
  DELETE FROM public.workout_friend_comment_reports r
  WHERE r.closed_at < now() - interval '12 months';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_total + v_count;
END
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.friendship_kind(integer, integer, boolean, boolean, boolean, boolean),
  app.shown_to_friends(text, timestamptz, text, timestamptz, boolean), app.training_age(date),
  app.team_in_common(uuid, uuid), app.training_protected(uuid),
  app.may_be_friends(uuid, uuid, boolean), app.friendship_counts(public.training_friendships),
  app.friend_question_open(public.training_friendships), app.training_friends_now(uuid),
  app.training_friend_name(uuid), app.lock_friend_shares(uuid, uuid),
  app.refuse_training_friend(uuid, uuid, timestamptz, timestamptz), app.training_question_gone(),
  app.training_friends_page(uuid), app.put_training_friend_share(text, timestamptz, integer),
  app.end_training_friend_share(), app.make_training_friends(uuid, uuid, text, boolean),
  app.ask_training_friend(uuid), app.friends_room(uuid, uuid),
  app.answer_training_friend(uuid, boolean), app.end_training_friend(uuid),
  app.make_training_friend_code(text), app.use_training_friend_code(text),
  app.training_friend_candidates(uuid, uuid, integer),
  app.friend_workouts(uuid, uuid, uuid, uuid, integer), app.friend_thread(uuid, uuid, boolean),
  app.friend_workout_facts(uuid, uuid), app.cheer_friend_workout(uuid, boolean),
  app.write_friend_comment(uuid, uuid, uuid, text), app.workout_friends(uuid),
  app.choose_workout_for_friends(uuid, text), app.remove_friend_comment(uuid, uuid),
  app.my_friend_comments(uuid, integer), app.delete_my_friend_comment(uuid),
  app.report_friend_comment(uuid, uuid, text, text, text), app.settle_friend_comment(uuid, text),
  app.reported_friend_name(uuid), app.friend_comment_notice(uuid),
  app.clean_up_training_friends()
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  app.friendship_kind(integer, integer, boolean, boolean, boolean, boolean),
  app.shown_to_friends(text, timestamptz, text, timestamptz, boolean),
  app.training_friends_page(uuid), app.put_training_friend_share(text, timestamptz, integer),
  app.end_training_friend_share(), app.ask_training_friend(uuid),
  app.answer_training_friend(uuid, boolean), app.end_training_friend(uuid),
  app.make_training_friend_code(text), app.use_training_friend_code(text),
  app.training_friend_candidates(uuid, uuid, integer),
  app.friend_workouts(uuid, uuid, uuid, uuid, integer), app.friend_workout_facts(uuid, uuid),
  app.cheer_friend_workout(uuid, boolean), app.write_friend_comment(uuid, uuid, uuid, text),
  app.workout_friends(uuid), app.choose_workout_for_friends(uuid, text),
  app.remove_friend_comment(uuid, uuid), app.my_friend_comments(uuid, integer),
  app.delete_my_friend_comment(uuid), app.report_friend_comment(uuid, uuid, text, text, text),
  app.settle_friend_comment(uuid, text), app.reported_friend_name(uuid),
  app.friend_comment_notice(uuid), app.clean_up_training_friends()
  TO laganda_app;
--> statement-breakpoint

-- --- Merging duplicates, and erasure ---------------------------------------------------------------

-- What is somebody's with their friends goes to the kept person before the
-- consent does, which takes the rest along by the foreign keys. What the kept
-- person has too stays with the duplicate, and counts for nothing there.
CREATE FUNCTION app.move_training_friends_at_merge(p_from uuid, p_to uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.training_friend_shares s SET person_id = p_to, merged_from = p_from
  WHERE s.person_id = p_from
    AND EXISTS (SELECT 1 FROM public.training_consents k WHERE k.person_id = p_to)
    AND NOT EXISTS (SELECT 1 FROM public.training_friend_shares k WHERE k.person_id = p_to);
  -- Both have friends: theirs are put together, each friend once.
  IF EXISTS (SELECT 1 FROM public.training_friend_shares k WHERE k.person_id = p_to) THEN
    UPDATE public.training_friendships f SET merged_from = p_from,
      asked_by_person_id = CASE f.asked_by_person_id WHEN p_from THEN p_to ELSE f.asked_by_person_id END,
      asked_person_id = CASE f.asked_person_id WHEN p_from THEN p_to ELSE f.asked_person_id END
    WHERE p_from IN (f.asked_by_person_id, f.asked_person_id)
      AND p_to NOT IN (f.asked_by_person_id, f.asked_person_id)
      AND NOT EXISTS (SELECT 1 FROM public.training_friendships k
        WHERE p_to IN (k.asked_by_person_id, k.asked_person_id)
          AND CASE f.asked_by_person_id WHEN p_from THEN f.asked_person_id
            ELSE f.asked_by_person_id END IN (k.asked_by_person_id, k.asked_person_id));
  END IF;
  DELETE FROM public.training_friend_codes c WHERE c.person_id = p_from;
  UPDATE public.training_friend_refusals r SET merged_from = p_from,
    person_id = CASE r.person_id WHEN p_from THEN p_to ELSE r.person_id END,
    asker_person_id = CASE r.asker_person_id WHEN p_from THEN p_to ELSE r.asker_person_id END
  WHERE p_from IN (r.person_id, r.asker_person_id) AND p_to NOT IN (r.person_id, r.asker_person_id)
    AND NOT EXISTS (SELECT 1 FROM public.training_friend_refusals k WHERE CASE r.person_id
      WHEN p_from THEN k.person_id = p_to AND k.asker_person_id = r.asker_person_id
      ELSE k.asker_person_id = p_to AND k.person_id = r.person_id END);
END
$$;

-- Undone: what was moved goes back.
CREATE FUNCTION app.move_training_friends_back(p_from uuid, p_kept uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.training_friend_shares SET person_id = p_from, merged_from = NULL
  WHERE person_id = p_kept AND merged_from = p_from;
  UPDATE public.training_friendships f SET merged_from = NULL,
    asked_by_person_id = CASE f.asked_by_person_id WHEN p_kept THEN p_from ELSE f.asked_by_person_id END,
    asked_person_id = CASE f.asked_person_id WHEN p_kept THEN p_from ELSE f.asked_person_id END
  WHERE f.merged_from = p_from AND p_kept IN (f.asked_by_person_id, f.asked_person_id);
  UPDATE public.training_friend_refusals r SET merged_from = NULL,
    person_id = CASE r.person_id WHEN p_kept THEN p_from ELSE r.person_id END,
    asker_person_id = CASE r.asker_person_id WHEN p_kept THEN p_from ELSE r.asker_person_id END
  WHERE r.merged_from = p_from AND p_kept IN (r.person_id, r.asker_person_id);
END
$$;
REVOKE EXECUTE ON FUNCTION app.move_training_friends_at_merge(uuid, uuid),
  app.move_training_friends_back(uuid, uuid) FROM PUBLIC;

DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.move_training_at_merge()'::regprocedure);
  v_moved CONSTANT text := E'\n    UPDATE public.training_consents c SET person_id = NEW.merged_into_person_id';
  v_back CONSTANT text := E'\n    UPDATE public.training_consents SET person_id = NEW.id, merged_from = NULL';
BEGIN
  IF strpos(v_definition, v_moved) = 0 OR strpos(v_definition, v_back) = 0 THEN
    RAISE EXCEPTION 'app.move_training_at_merge() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(replace(v_definition,
    v_moved, E'\n    PERFORM app.move_training_friends_at_merge(NEW.id, NEW.merged_into_person_id);' || v_moved),
    v_back, E'\n    PERFORM app.move_training_friends_back(NEW.id, OLD.merged_into_person_id);' || v_back);
END
$$;
--> statement-breakpoint

-- Erasure takes them along, with what the friends wrote between them, and what
-- the history says of it.
CREATE OR REPLACE FUNCTION privacy.erase_person_workouts(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_table text;
  v_gone uuid[];
  v_changed boolean := false;
  v_between CONSTANT text := 'friendship_id IN (SELECT f.id FROM public.training_friendships f
    WHERE f.asked_by_person_id = $1 OR f.asked_person_id = $1)';
BEGIN
  FOREACH v_table IN ARRAY ARRAY['workout_friend_comments', 'workout_cheers',
      'training_friendships', 'training_friend_codes', 'training_friend_refusals',
      'training_friend_shares', 'workout_comments', 'workout_share_choices', 'workout_shares',
      'workout_tip_dismissals', 'workout_tip_people', 'workout_exercises', 'workouts',
      'training_media', 'training_programmes', 'given_programme_answers', 'given_programmes',
      'training_consents'] LOOP
    EXECUTE format('WITH gone AS (DELETE FROM public.%I WHERE %s RETURNING id)
      SELECT coalesce(array_agg(id), ''{}'') FROM gone', v_table,
      CASE v_table
        WHEN 'given_programmes'
          THEN 'for_person_id = $1 OR (author_person_id = $1 AND for_person_id IS NOT NULL)'
        WHEN 'workout_friend_comments' THEN 'person_id = $1 OR ' || v_between
        WHEN 'workout_cheers' THEN 'person_id = $1 OR ' || v_between
        WHEN 'training_friendships' THEN 'asked_by_person_id = $1 OR asked_person_id = $1'
        WHEN 'training_friend_refusals' THEN 'person_id = $1 OR asker_person_id = $1'
        ELSE 'person_id = $1' END) INTO v_gone USING p_person_id;
    CONTINUE WHEN cardinality(v_gone) = 0;
    v_changed := true;
    DELETE FROM history.record_changes
    WHERE table_name = 'public.' || v_table AND record_id = ANY (v_gone);
  END LOOP;
  RETURN v_changed;
END
$$;
