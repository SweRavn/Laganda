-- Moving a match between clubs (P3.42 part D, P3.43 part C; ADR 0104 decisions
-- 14 to 17, ADR 0105 decision 12; docs/dpia-moving-matches.md, M1 to M8).
-- - Everything about a request is the asking club's. Another club's team
--   reaches its own part and nothing else, through the functions below: never
--   another team's answers, and never what is in the way in anybody's calendar.
-- - The words, and the name somebody gave by the link, are sealed. Of a link
--   only a hash is kept.
-- - Nobody but those who plan the teams' activities is told before it is decided.

SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

CREATE TABLE public.match_moves (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  activity_id uuid NOT NULL,
  -- applying: agreed, and the federation's calendar has the last word.
  -- overtaken: the match was moved, cancelled or taken away meanwhile.
  state text DEFAULT 'open' NOT NULL CONSTRAINT match_moves_state
    CHECK (state IN ('open', 'applying', 'moved', 'withdrawn', 'expired', 'overtaken')),
  reason text NOT NULL CONSTRAINT match_moves_reason
    CHECK (reason IN ('place', 'few_players', 'clash', 'travel_weather', 'other')),
  words_sealed text,
  -- The match's time when it was asked about.
  from_starts_at timestamptz NOT NULL,
  from_ends_at timestamptz NOT NULL,
  -- When the match ends, as it is now: what the times to keep are counted from.
  match_ends_at timestamptz NOT NULL,
  -- While applying: when the match begins at its old time.
  expires_at timestamptz NOT NULL,
  -- Null: reminded, or no reminder.
  remind_at timestamptz,
  chosen_time_id uuid,
  asked_by_person_id uuid REFERENCES public.people (id),
  chosen_by_person_id uuid REFERENCES public.people (id),
  closed_at timestamptz,
  -- When the words and the names from links were deleted.
  cleared_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_moves_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT match_moves_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_moves_closed
    CHECK ((state IN ('open', 'applying')) = (closed_at IS NULL)),
  CONSTRAINT match_moves_chosen CHECK (state NOT IN ('applying', 'moved') OR chosen_time_id IS NOT NULL),
  CONSTRAINT match_moves_cleared CHECK (cleared_at IS NULL OR words_sealed IS NULL)
);
-- One at a time for a match.
CREATE UNIQUE INDEX match_moves_one_open ON public.match_moves (club_id, activity_id)
  WHERE state IN ('open', 'applying');
CREATE INDEX match_moves_activity_idx ON public.match_moves (club_id, activity_id, id DESC);
CREATE INDEX match_moves_asked_by_idx ON public.match_moves (asked_by_person_id, created_at);
CREATE INDEX match_moves_chosen_by_idx ON public.match_moves (chosen_by_person_id);
CREATE INDEX match_moves_due_idx ON public.match_moves (least(expires_at, remind_at))
  WHERE state IN ('open', 'applying');
CREATE INDEX match_moves_ends_idx ON public.match_moves (match_ends_at);
CREATE INDEX match_moves_clear_idx ON public.match_moves (match_ends_at) WHERE cleared_at IS NULL;

CREATE TABLE public.match_move_times (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  move_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_move_times_unique UNIQUE (move_id, starts_at),
  CONSTRAINT match_move_times_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT match_move_times_move_fk FOREIGN KEY (club_id, move_id)
    REFERENCES public.match_moves (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_move_times_order CHECK (ends_at > starts_at)
);
CREATE INDEX match_move_times_move_idx ON public.match_move_times (club_id, move_id);
ALTER TABLE public.match_moves ADD CONSTRAINT match_moves_chosen_fk
  FOREIGN KEY (club_id, chosen_time_id) REFERENCES public.match_move_times (club_id, id);
CREATE INDEX match_moves_chosen_idx ON public.match_moves (club_id, chosen_time_id)
  WHERE chosen_time_id IS NOT NULL;

-- A team that is asked: one in Laganda, or one outside it with a link.
CREATE TABLE public.match_move_teams (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  move_id uuid NOT NULL,
  other_club_id uuid,
  other_group_id uuid,
  -- What the asking leader calls a team outside Laganda.
  link_name text CONSTRAINT match_move_teams_link_name
    CHECK (char_length(btrim(link_name)) BETWEEN 1 AND 80),
  key_hash text CONSTRAINT match_move_teams_key_hash CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  -- The match in the asked team's own calendar: pointed out, or not there.
  calendar text CONSTRAINT match_move_teams_calendar CHECK (calendar IN ('pointed', 'not_there')),
  other_activity_id uuid,
  answered_at timestamptz,
  answered_by_person_id uuid REFERENCES public.people (id),
  answered_name_sealed text,
  answered_role_sealed text,
  -- A link's answer counts when the asking leader has said that it is the right person.
  confirmed_at timestamptz,
  -- Taken out of the request.
  removed_at timestamptz,
  -- What became of it in the asked team's own calendar.
  outcome text CONSTRAINT match_move_teams_outcome
    CHECK (outcome IN ('moved', 'no_place', 'none', 'calendar', 'refused', 'gone')),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_move_teams_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT match_move_teams_unique UNIQUE (move_id, other_group_id),
  CONSTRAINT match_move_teams_key_unique UNIQUE (key_hash),
  CONSTRAINT match_move_teams_move_fk FOREIGN KEY (club_id, move_id)
    REFERENCES public.match_moves (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_move_teams_group_fk FOREIGN KEY (other_club_id, other_group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_move_teams_activity_fk FOREIGN KEY (other_club_id, other_activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE SET NULL (other_activity_id),
  CONSTRAINT match_move_teams_kind CHECK ((other_club_id IS NULL) = (other_group_id IS NULL)
    AND (other_group_id IS NULL) = (link_name IS NOT NULL)
    AND (other_group_id IS NULL OR key_hash IS NULL)
    AND (other_club_id IS NULL OR other_club_id <> club_id)),
  CONSTRAINT match_move_teams_answered CHECK (answered_at IS NOT NULL
    OR (answered_by_person_id IS NULL AND answered_name_sealed IS NULL
      AND answered_role_sealed IS NULL AND confirmed_at IS NULL AND calendar IS NULL))
);
CREATE INDEX match_move_teams_move_idx ON public.match_move_teams (club_id, move_id);
CREATE INDEX match_move_teams_group_idx
  ON public.match_move_teams (other_club_id, other_group_id, id DESC) WHERE other_group_id IS NOT NULL;
CREATE INDEX match_move_teams_activity_idx
  ON public.match_move_teams (other_club_id, other_activity_id) WHERE other_activity_id IS NOT NULL;
CREATE INDEX match_move_teams_answered_by_idx ON public.match_move_teams (answered_by_person_id);

CREATE TABLE public.match_move_answers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  team_id uuid NOT NULL,
  time_id uuid NOT NULL,
  can boolean NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_move_answers_unique UNIQUE (team_id, time_id),
  CONSTRAINT match_move_answers_team_fk FOREIGN KEY (club_id, team_id)
    REFERENCES public.match_move_teams (club_id, id) ON DELETE CASCADE,
  CONSTRAINT match_move_answers_time_fk FOREIGN KEY (club_id, time_id)
    REFERENCES public.match_move_times (club_id, id) ON DELETE CASCADE
);
CREATE INDEX match_move_answers_team_idx ON public.match_move_answers (club_id, team_id);
CREATE INDEX match_move_answers_time_idx ON public.match_move_answers (club_id, time_id);
--> statement-breakpoint

SELECT app.enable_tenant_rls(t), app.enable_updated_at(t)
FROM unnest(ARRAY['public.match_moves', 'public.match_move_times', 'public.match_move_teams',
  'public.match_move_answers']::regclass[]) t;
SELECT history.enable_history('public.match_moves', redact => ARRAY['words_sealed']);
SELECT history.enable_history('public.match_move_times');
SELECT history.enable_history('public.match_move_teams',
  redact => ARRAY['key_hash', 'answered_name_sealed', 'answered_role_sealed']);
SELECT history.enable_history('public.match_move_answers');

-- A team's own part, and a link's key, are looked up before the asking club is
-- known: by the functions below only.
CREATE POLICY asked_lookup ON public.match_move_teams FOR SELECT TO laganda_owner
  USING ((SELECT app.setting('app.lookup')) = 'match_move');
-- The jobs find the requests that are due, across the clubs, and "Download my
-- data" what a person has answered for their team.
CREATE POLICY system_read ON public.match_moves FOR SELECT USING ((SELECT app.is_system()));
CREATE POLICY system_read ON public.match_move_times FOR SELECT USING ((SELECT app.is_system()));
CREATE POLICY system_read ON public.match_move_teams FOR SELECT USING ((SELECT app.is_system()));
CREATE POLICY system_read ON public.match_move_answers FOR SELECT USING ((SELECT app.is_system()));
GRANT SELECT, UPDATE, DELETE ON public.match_moves, public.match_move_times,
  public.match_move_teams, public.match_move_answers TO laganda_retention;

-- Clubs by invitation only that have chosen to be found (app.match_move_opponents).
CREATE INDEX clubs_shown_name_idx ON public.clubs (lower(name), id)
  WHERE status = 'active' AND access_state <> 'suspended' AND join_policy = 'invite_only' AND nearby_shown;
--> statement-breakpoint

-- --- Telling the teams -----------------------------------------------------------------------

-- The asked teams in Laganda hear that a request is over. Within the asking
-- club's context.
CREATE FUNCTION app.tell_match_move_teams(p_move uuid, p_how text) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  SELECT 'match_move.ended', t.other_club_id,
    jsonb_build_object('clubId', t.other_club_id, 'groupId', t.other_group_id, 'askId', t.id,
      'how', p_how),
    'match_move.ended:' || t.id
  FROM public.match_move_teams t
  WHERE t.club_id = app.current_club_id() AND t.move_id = p_move AND t.other_group_id IS NOT NULL
    AND t.removed_at IS NULL
$$;

-- The match is moved, cancelled or taken away: by a leader, a series or the
-- federation's calendar. What was asked for is then over; an agreed time that
-- the calendar has brought is what everybody waited for.
CREATE FUNCTION app.match_move_follows() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_move record;
  v_state text;
BEGIN
  PERFORM set_config('app.club_id', OLD.club_id::text, true);
  IF TG_OP = 'UPDATE' AND NEW.ends_at IS DISTINCT FROM OLD.ends_at THEN
    UPDATE public.match_moves SET match_ends_at = NEW.ends_at
    WHERE club_id = OLD.club_id AND activity_id = OLD.id;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = 'scheduled' AND NEW.starts_at = OLD.starts_at THEN
    PERFORM set_config('app.club_id', v_prev, true);
    RETURN NULL;
  END IF;
  SELECT m.id, m.state, t.starts_at AS chosen INTO v_move
  FROM public.match_moves m
  LEFT JOIN public.match_move_times t ON t.club_id = m.club_id AND t.id = m.chosen_time_id
  WHERE m.club_id = OLD.club_id AND m.activity_id = OLD.id AND m.state IN ('open', 'applying')
  FOR UPDATE OF m;
  IF v_move.id IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN
      -- The request goes with the match; the others are told first.
      PERFORM app.tell_match_move_teams(v_move.id, 'overtaken');
    ELSE
      v_state := CASE WHEN v_move.state = 'applying' AND NEW.status = 'scheduled'
        AND NEW.starts_at = v_move.chosen THEN 'moved' ELSE 'overtaken' END;
      UPDATE public.match_moves SET state = v_state, closed_at = now(), remind_at = NULL
      WHERE club_id = OLD.club_id AND id = v_move.id;
      IF v_state = 'moved' THEN
        INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
        VALUES ('match_move.agreed', OLD.club_id,
          jsonb_build_object('clubId', OLD.club_id, 'moveId', v_move.id),
          'match_move.agreed:' || v_move.id);
      ELSE
        PERFORM app.tell_match_move_teams(v_move.id, 'overtaken');
        INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
        VALUES ('match_move.closed', OLD.club_id,
          jsonb_build_object('clubId', OLD.club_id, 'moveId', v_move.id, 'how', 'overtaken',
            'byPersonId', app.current_person_id()),
          'match_move.closed:' || v_move.id);
      END IF;
    END IF;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD END;
END
$$;
CREATE TRIGGER activities_match_move AFTER UPDATE OF starts_at, ends_at, status ON public.activities
  FOR EACH ROW WHEN (OLD.starts_at IS DISTINCT FROM NEW.starts_at
    OR OLD.ends_at IS DISTINCT FROM NEW.ends_at
    OR (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'cancelled'))
  EXECUTE FUNCTION app.match_move_follows();
CREATE TRIGGER activities_match_move_gone BEFORE DELETE ON public.activities
  FOR EACH ROW EXECUTE FUNCTION app.match_move_follows();

-- A team that is archived asks nobody any more. Where it was asked, the asking
-- leader sees that it is gone.
CREATE FUNCTION app.match_moves_of_archived_group() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_move uuid;
BEGIN
  PERFORM set_config('app.club_id', NEW.club_id::text, true);
  FOR v_move IN
    UPDATE public.match_moves m SET state = 'withdrawn', closed_at = now(), remind_at = NULL
    WHERE m.club_id = NEW.club_id AND m.state IN ('open', 'applying')
      AND EXISTS (SELECT 1 FROM public.activity_groups ag
        WHERE ag.activity_id = m.activity_id AND ag.group_id = NEW.id)
      AND NOT EXISTS (SELECT 1 FROM public.activity_groups ag
        JOIN public.groups g ON g.club_id = ag.club_id AND g.id = ag.group_id
        WHERE ag.activity_id = m.activity_id AND ag.reach <> 'chosen' AND g.archived_at IS NULL)
    RETURNING m.id
  LOOP
    PERFORM app.tell_match_move_teams(v_move, 'withdrawn');
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN NULL;
END
$$;
CREATE TRIGGER groups_archived_match_moves AFTER UPDATE OF archived_at ON public.groups
  FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION app.match_moves_of_archived_group();
REVOKE EXECUTE ON FUNCTION app.tell_match_move_teams(uuid, text), app.match_move_follows(),
  app.match_moves_of_archived_group() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.tell_match_move_teams(uuid, text) TO laganda_app;
--> statement-breakpoint

-- --- What one club sees of the other -----------------------------------------------------------

-- A leader's name to another club, or null: "a leader of the team". Null for a
-- protected identity in any club, for one under 18 and without a birth date,
-- and nothing says which.
CREATE FUNCTION app.match_move_leader(p_person uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_name jsonb;
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  SELECT jsonb_build_object('givenName', p.given_name, 'familyName', p.family_name) INTO v_name
  FROM public.people p
  WHERE p.id = p_person AND app.forum_shown(p.id) AND app.forum_adult(p.id);
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_name;
END
$$;
REVOKE EXECUTE ON FUNCTION app.match_move_leader(uuid) FROM PUBLIC;

-- The teams in Laganda that a request of the current club went to: their names,
-- whether they are still there, and who answered.
CREATE FUNCTION app.match_move_asked_teams(p_move uuid)
  RETURNS TABLE (ask_id uuid, club_name text, team_name text, gone boolean, leader jsonb)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_ask record;
BEGIN
  FOR v_ask IN
    SELECT t.id, t.other_club_id, t.other_group_id, t.answered_by_person_id
    FROM public.match_move_teams t
    WHERE t.club_id = v_club AND t.move_id = p_move AND t.other_group_id IS NOT NULL
  LOOP
    PERFORM set_config('app.club_id', v_ask.other_club_id::text, true);
    RETURN QUERY
    SELECT v_ask.id, c.name, g.name,
      g.archived_at IS NOT NULL OR c.status <> 'active' OR c.access_state = 'suspended',
      app.match_move_leader(v_ask.answered_by_person_id)
    FROM public.groups g JOIN public.clubs c ON c.id = g.club_id
    WHERE g.club_id = v_ask.other_club_id AND g.id = v_ask.other_group_id;
    PERFORM set_config('app.club_id', v_prev, true);
  END LOOP;
END
$$;

-- A request as the asked team sees it: whose it is, the match, the times and
-- the team's own answers. Within the asking club's context.
CREATE FUNCTION app.match_move_as_asked(p_ask uuid, p_whole boolean) RETURNS jsonb
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'askId', t.id, 'moveId', m.id, 'clubId', m.club_id,
    'state', CASE WHEN t.removed_at IS NOT NULL THEN 'withdrawn'
      WHEN m.state = 'open' AND m.expires_at <= now() THEN 'expired' ELSE m.state END,
    'club', c.name,
    'team', (SELECT string_agg(g.name, ', ' ORDER BY g.name) FROM public.activity_groups ag
      JOIN public.groups g ON g.club_id = ag.club_id AND g.id = ag.group_id
      WHERE ag.club_id = m.club_id AND ag.activity_id = m.activity_id AND ag.reach <> 'chosen'),
    'opponent', a.opponent, 'timeZone', c.time_zone,
    'fromStartsAt', m.from_starts_at, 'fromEndsAt', m.from_ends_at,
    'askedAt', m.created_at, 'expiresAt', m.expires_at,
    'chosenTimeId', m.chosen_time_id, 'outcome', t.outcome,
    'answeredAt', t.answered_at, 'answeredById', t.answered_by_person_id,
    'calendar', t.calendar, 'activityId', t.other_activity_id,
    'times', (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'startsAt', x.starts_at,
        'endsAt', x.ends_at, 'can', w.can) ORDER BY x.starts_at)
      FROM public.match_move_times x
      LEFT JOIN public.match_move_answers w ON w.club_id = x.club_id AND w.time_id = x.id
        AND w.team_id = t.id
      WHERE x.club_id = m.club_id AND x.move_id = m.id))
    || CASE WHEN p_whole THEN jsonb_build_object('reason', m.reason,
      'leader', app.match_move_leader(m.asked_by_person_id),
      -- When it is over the words have done what they were for.
      'wordsSealed', CASE WHEN t.removed_at IS NULL AND (m.state = 'applying'
        OR (m.state = 'open' AND m.expires_at > now())) THEN m.words_sealed END,
      'otherTeams', (SELECT count(*) FROM public.match_move_teams o
        WHERE o.club_id = m.club_id AND o.move_id = m.id AND o.id <> t.id AND o.removed_at IS NULL))
      ELSE '{}'::jsonb END
  FROM public.match_move_teams t
  JOIN public.match_moves m ON m.club_id = t.club_id AND m.id = t.move_id
  JOIN public.activities a ON a.club_id = m.club_id AND a.id = m.activity_id
  JOIN public.clubs c ON c.id = m.club_id
  WHERE t.club_id = app.current_club_id() AND t.id = p_ask
$$;
REVOKE EXECUTE ON FUNCTION app.match_move_as_asked(uuid, boolean) FROM PUBLIC;

-- What other clubs have asked a team of the current club: one of them whole,
-- or a page of them, the newest first.
CREATE FUNCTION app.match_moves_asked_of(p_group uuid, p_ask uuid, p_before uuid, p_limit integer)
  RETURNS SETOF jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_asks record;
  v_view jsonb;
BEGIN
  IF v_club IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'match_move', true);
  IF p_ask IS NOT NULL THEN
    SELECT array_agg(t.id) AS ids, array_agg(t.club_id) AS clubs INTO v_asks
    FROM public.match_move_teams t
    WHERE t.id = p_ask AND t.other_club_id = v_club AND t.other_group_id = p_group;
  ELSE
    SELECT array_agg(x.id ORDER BY x.id DESC) AS ids, array_agg(x.club_id ORDER BY x.id DESC) AS clubs
    INTO v_asks FROM (
      SELECT t.id, t.club_id FROM public.match_move_teams t
      WHERE t.other_club_id = v_club AND t.other_group_id = p_group
        AND t.id < coalesce(p_before, 'ffffffff-ffff-ffff-ffff-ffffffffffff')
      ORDER BY t.id DESC LIMIT least(greatest(p_limit, 1), 51)) x;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  FOR i IN 1 .. coalesce(array_length(v_asks.ids, 1), 0) LOOP
    PERFORM set_config('app.club_id', v_asks.clubs[i]::text, true);
    v_view := app.match_move_as_asked(v_asks.ids[i], p_ask IS NOT NULL);
    PERFORM set_config('app.club_id', v_prev, true);
    IF v_view IS NOT NULL THEN
      RETURN NEXT v_view;
    END IF;
  END LOOP;
END
$$;

-- The request behind a link. Null, whatever the cause, when the link is wrong,
-- replaced or taken back, or the request is over.
CREATE FUNCTION app.match_move_by_key(p_key_hash text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ask record;
  v_view jsonb;
BEGIN
  PERFORM set_config('app.lookup', 'match_move', true);
  SELECT t.id, t.club_id INTO v_ask FROM public.match_move_teams t
  WHERE t.key_hash = p_key_hash AND t.removed_at IS NULL;
  PERFORM set_config('app.lookup', v_lookup, true);
  IF v_ask.id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.club_id', v_ask.club_id::text, true);
  SELECT app.match_move_as_asked(v_ask.id, true) INTO v_view
  FROM public.clubs c WHERE c.id = v_ask.club_id AND c.access_state <> 'suspended';
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN CASE WHEN v_view ->> 'state' = 'open' THEN v_view END;
END
$$;
--> statement-breakpoint

-- --- Answering ------------------------------------------------------------------------------------

-- Writes a team's answer, within the asking club's context: every time, or
-- nothing. The request is locked first, so that an answer, a choice and taking
-- it back come one after the other. Answers 'saved', or why not: 'closed',
-- 'changed' (somebody has answered since `p_seen`) or 'times' (not exactly the
-- request's times).
CREATE FUNCTION app.save_match_move_answer(p_ask uuid, p_key_hash text, p_seen timestamptz,
    p_check_seen boolean, p_can uuid[], p_cannot uuid[], p_person uuid, p_name text, p_role text,
    p_calendar text, p_activity uuid) RETURNS text
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := app.current_club_id();
  v_move uuid;
  v_open boolean;
  v_team public.match_move_teams;
BEGIN
  SELECT t.move_id INTO v_move FROM public.match_move_teams t WHERE t.club_id = v_club AND t.id = p_ask;
  SELECT m.state = 'open' AND m.expires_at > clock_timestamp() INTO v_open
  FROM public.match_moves m WHERE m.club_id = v_club AND m.id = v_move FOR UPDATE;
  SELECT * INTO v_team FROM public.match_move_teams t WHERE t.club_id = v_club AND t.id = p_ask;
  IF v_open IS NOT TRUE OR v_team.removed_at IS NOT NULL
    OR v_team.key_hash IS DISTINCT FROM p_key_hash THEN
    RETURN 'closed';
  END IF;
  IF p_check_seen AND v_team.answered_at IS DISTINCT FROM p_seen THEN
    RETURN 'changed';
  END IF;
  IF ARRAY(SELECT x.id FROM public.match_move_times x
      WHERE x.club_id = v_club AND x.move_id = v_move ORDER BY x.id)
    IS DISTINCT FROM ARRAY(SELECT y FROM unnest(p_can || p_cannot) y ORDER BY y) THEN
    RETURN 'times';
  END IF;
  -- In whole milliseconds, as clients send it back.
  UPDATE public.match_move_teams
  SET answered_at = greatest(date_trunc('milliseconds', clock_timestamp()),
      answered_at + interval '1 millisecond'),
    answered_by_person_id = p_person, answered_name_sealed = p_name, answered_role_sealed = p_role,
    confirmed_at = NULL, calendar = p_calendar, other_activity_id = p_activity
  WHERE club_id = v_club AND id = p_ask;
  INSERT INTO public.match_move_answers (club_id, team_id, time_id, can)
  SELECT v_club, p_ask, y, y = ANY (p_can) FROM unnest(p_can || p_cannot) y
  ON CONFLICT (team_id, time_id) DO UPDATE SET can = excluded.can
    WHERE match_move_answers.can <> excluded.can;
  RETURN 'saved';
END
$$;

-- The answer of a team in Laganda, by whoever is logged in, from the team's
-- own club. Null: the team has not been asked. The activity is the team's own.
CREATE FUNCTION app.answer_match_move(p_group uuid, p_ask uuid, p_seen timestamptz,
    p_can uuid[], p_cannot uuid[], p_calendar text, p_activity uuid) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ask record;
  v_result text;
BEGIN
  IF p_activity IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.activity_groups ag
    WHERE ag.club_id = v_club AND ag.group_id = p_group AND ag.activity_id = p_activity) THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'match_move', true);
  SELECT t.club_id, t.move_id INTO v_ask FROM public.match_move_teams t
  WHERE t.id = p_ask AND t.other_club_id = v_club AND t.other_group_id = p_group;
  PERFORM set_config('app.lookup', v_lookup, true);
  IF v_ask.club_id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.club_id', v_ask.club_id::text, true);
  v_result := app.save_match_move_answer(p_ask, NULL, p_seen, true, p_can, p_cannot,
    app.current_person_id(), NULL, NULL, p_calendar, p_activity);
  IF v_result = 'saved' THEN
    INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
    VALUES ('match_move.answered', v_ask.club_id,
      jsonb_build_object('clubId', v_ask.club_id, 'moveId', v_ask.move_id, 'askId', p_ask),
      'match_move.answered:' || p_ask || ':' || uuidv7());
    -- The asking club's own log says that the team answered; who is in the row.
    INSERT INTO audit.events (club_id, actor_kind, action, resource_type, resource_id, request_id)
    VALUES (v_ask.club_id, 'system_job', 'match_move.answered', 'match_move_team', p_ask,
      app.current_request_id());
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_result;
END
$$;
--> statement-breakpoint

-- --- Whom to ask -----------------------------------------------------------------------------------

-- Clubs that others can find (as Föreningar i närheten, 0216), and their teams.
-- No people, and at most five clubs.
CREATE FUNCTION app.match_move_opponents(p_query text)
  RETURNS TABLE (club_id uuid, club_name text, group_id uuid, group_name text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_own uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_start text := lower(btrim(p_query));
  v_club record;
BEGIN
  IF app.current_person_id() IS NULL OR char_length(v_start) < 2 THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'club_search', true);
  FOR v_club IN
    (SELECT c.id, c.name, lower(c.name) AS sorted FROM public.clubs c
      WHERE c.status = 'active' AND c.join_policy <> 'invite_only' AND c.access_state <> 'suspended'
        AND c.nearby_shown IS NOT FALSE AND c.id <> v_own AND starts_with(lower(c.name), v_start)
      ORDER BY lower(c.name), c.id LIMIT 5)
    UNION ALL
    (SELECT c.id, c.name, lower(c.name) FROM public.clubs c
      WHERE c.status = 'active' AND c.join_policy = 'invite_only' AND c.access_state <> 'suspended'
        AND c.nearby_shown AND c.id <> v_own AND starts_with(lower(c.name), v_start)
      ORDER BY lower(c.name), c.id LIMIT 5)
    ORDER BY sorted, id LIMIT 5
  LOOP
    PERFORM set_config('app.club_id', v_club.id::text, true);
    RETURN QUERY
    SELECT v_club.id, v_club.name, g.id, g.name FROM public.groups g
    WHERE g.club_id = v_club.id AND g.archived_at IS NULL AND g.kind = 'team'
    ORDER BY g.name, g.id LIMIT 40;
  END LOOP;
  PERFORM set_config('app.lookup', v_lookup, true), set_config('app.club_id', v_prev, true);
END
$$;

-- Whether a team is one of those: asked for by ID, not by the search.
CREATE FUNCTION app.match_move_can_ask(p_club uuid, p_group uuid) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_own uuid := app.current_club_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_found boolean;
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  v_found := p_club <> v_own AND EXISTS (SELECT 1 FROM public.groups g
    JOIN public.clubs c ON c.id = g.club_id
    WHERE g.club_id = p_club AND g.id = p_group AND g.kind = 'team' AND g.archived_at IS NULL
      AND c.status = 'active' AND c.access_state <> 'suspended'
      AND coalesce(c.nearby_shown, c.join_policy <> 'invite_only'));
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_found;
END
$$;

REVOKE EXECUTE ON FUNCTION app.match_move_asked_teams(uuid),
  app.match_moves_asked_of(uuid, uuid, uuid, integer), app.match_move_by_key(text),
  app.save_match_move_answer(uuid, text, timestamptz, boolean, uuid[], uuid[], uuid, text, text, text, uuid),
  app.answer_match_move(uuid, uuid, timestamptz, uuid[], uuid[], text, uuid),
  app.match_move_opponents(text), app.match_move_can_ask(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.match_move_asked_teams(uuid),
  app.match_moves_asked_of(uuid, uuid, uuid, integer), app.match_move_by_key(text),
  app.save_match_move_answer(uuid, text, timestamptz, boolean, uuid[], uuid[], uuid, text, text, text, uuid),
  app.answer_match_move(uuid, uuid, timestamptz, uuid[], uuid[], text, uuid),
  app.match_move_opponents(text), app.match_move_can_ask(uuid, uuid) TO laganda_app;
--> statement-breakpoint

-- --- Erasure ----------------------------------------------------------------------------------------

-- The name goes and the team stays; what they wrote goes too.
CREATE FUNCTION privacy.erase_person_match_moves(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_changed boolean;
BEGIN
  UPDATE public.match_moves SET asked_by_person_id = NULL, words_sealed = NULL
  WHERE asked_by_person_id = p_person_id;
  v_changed := FOUND;
  UPDATE public.match_moves SET chosen_by_person_id = NULL WHERE chosen_by_person_id = p_person_id;
  v_changed := FOUND OR v_changed;
  UPDATE public.match_move_teams SET answered_by_person_id = NULL
  WHERE answered_by_person_id = p_person_id;
  RETURN FOUND OR v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_match_moves(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_match_moves(uuid) TO laganda_retention;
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
    E'\n  -- Moving a match between clubs (P3.42 part D, ADR 0104).'
    || E'\n  v_changed := privacy.erase_person_match_moves(p_person_id) OR v_changed;\n' || v_before);
END
$$;
