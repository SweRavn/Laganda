-- P3.39 part A (ADR 0101 decisions 1-6): who is called up to an activity.
-- - A call-up may follow its groups (`callup_follows_groups`): the groups'
--   players, minus those left out, plus the guests and others called up.
--   Without it (and with `invitees_only`) it is "only those I pick".
--   `activity_invitees` stays the read model of both.
-- - A series' list says who is left out as well (`left_out`).
-- - A guest of a group takes part only in what they are called up to; with
--   the whole group called up that is nothing. The functions that read the
--   roster in the database say so too.
-- - Somebody who joins or leaves a group, or whose role there changes from
--   guest to player or back: the coming sessions' call-ups follow in the same
--   transaction, whatever wrote the membership (joining, a waiting list, an
--   invitation, an import, a merge, a changed role). At commit, so that a
--   change of role (one membership ends, another begins) is seen as a whole.
--   Those who come into a session whose call-up has gone out are told
--   through the outbox, as when a leader adds them.

ALTER TABLE public.activities ADD COLUMN callup_follows_groups boolean NOT NULL DEFAULT false;
ALTER TABLE public.activity_series ADD COLUMN callup_follows_groups boolean NOT NULL DEFAULT false;
ALTER TABLE public.activity_series_invitees ADD COLUMN left_out boolean NOT NULL DEFAULT false;
--> statement-breakpoint

-- Whether a change to a call-up is told now: it has gone out, and the grace
-- for corrections is over. The same rule as callUpAnnounced() in the API
-- (72 hours before the start without a request; 15 minutes of grace); a test
-- compares the two.
CREATE FUNCTION app.callup_told(
  p_requested_at timestamptz, p_request_at timestamptz, p_starts_at timestamptz,
  p_created_at timestamptz, p_now timestamptz) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_requested_at IS NOT NULL THEN p_requested_at
    WHEN p_request_at IS NOT NULL THEN p_request_at
    ELSE greatest(p_created_at, p_starts_at - interval '72 hours')
  END + interval '15 minutes' <= p_now
$$;
REVOKE ALL ON FUNCTION app.callup_told(timestamptz, timestamptz, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.callup_told(timestamptz, timestamptz, timestamptz, timestamptz, timestamptz)
  TO laganda_app;
--> statement-breakpoint

-- One person and one group: the call-ups of the group's coming activities as
-- the memberships are now. `p_membership` is the new or changed membership
-- when it may have made them a player (they are then told where the call-up
-- has gone out); null when nobody is to be told.
CREATE FUNCTION app.callups_follow_member(
  p_club uuid, p_group uuid, p_person uuid, p_membership uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_previous text := current_setting('app.club_id', true);
  v_gone uuid[];
  v_visits uuid[];
  v_follows uuid[];
  v_whole uuid[];
  v_new uuid[];
  v_added uuid[];
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  -- A leader who changes a call-up of the group holds the same lock alone:
  -- neither misses what the other has just written.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('callups:' || p_group::text, 0));

  -- An event's sessions follow the event's own list.
  SELECT
    coalesce(array_agg(c.id) FILTER (WHERE NOT c.plays AND NOT c.visits), '{}'),
    coalesce(array_agg(c.id) FILTER (WHERE NOT c.plays AND c.visits AND c.invitees_only AND c.follows), '{}'),
    coalesce(array_agg(c.id) FILTER (WHERE c.plays AND c.invitees_only AND c.follows), '{}'),
    coalesce(array_agg(c.id) FILTER (WHERE c.plays AND NOT c.invitees_only), '{}'),
    coalesce(array_agg(c.id) FILTER (WHERE NOT c.played), '{}')
  INTO v_gone, v_visits, v_follows, v_whole, v_new
  FROM (
    SELECT a.id, a.invitees_only, a.callup_follows_groups AS follows, m.plays, m.visits, m.played
    -- The schedule's index on (group_id, starts_at): the coming ones only.
    FROM public.schedule_entries se
    JOIN public.activities a ON a.club_id = se.club_id AND a.id = se.activity_id
    CROSS JOIN LATERAL (
      SELECT
        coalesce(bool_or(NOT gm.guest AND gm.valid_from <= a.starts_at
          AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)), false) AS plays,
        coalesce(bool_or(gm.guest AND gm.valid_from <= a.starts_at
          AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)), false) AS visits,
        -- A player before this change too (another group's, or the role that
        -- was just replaced): nothing new to tell.
        coalesce(bool_or(NOT gm.guest AND gm.id IS DISTINCT FROM p_membership
          AND gm.created_at < now()
          AND (gm.valid_to IS NULL OR gm.valid_to > now() - interval '1 minute')), false) AS played
      FROM public.activity_groups x
      JOIN public.group_memberships gm ON gm.club_id = x.club_id AND gm.group_id = x.group_id
        AND gm.person_id = p_person AND gm.participates
      WHERE x.activity_id = a.id) m
    WHERE se.club_id = p_club AND se.group_id = p_group AND se.starts_at > now()
      AND NOT EXISTS (SELECT 1 FROM public.event_activities e WHERE e.activity_id = a.id)
  ) c;

  -- In none of the activity's groups any more: no longer called up, and what
  -- was said about them goes. Somebody called up from elsewhere stays.
  DELETE FROM public.activity_invitees i
  WHERE i.activity_id = ANY (v_gone) AND i.person_id = p_person AND NOT i.guest;
  DELETE FROM public.activity_invitee_overrides o
  WHERE o.activity_id = ANY (v_gone) AND o.person_id = p_person
    AND NOT EXISTS (SELECT 1 FROM public.activity_invitees i
      WHERE i.activity_id = o.activity_id AND i.person_id = p_person);
  IF cardinality(v_gone) > 0 THEN
    DELETE FROM public.activity_series_invitees si
    USING public.activity_series_groups sg
    WHERE si.club_id = p_club AND si.person_id = p_person
      AND sg.club_id = p_club AND sg.group_id = p_group AND sg.series_id = si.series_id
      AND NOT EXISTS (
        SELECT 1 FROM public.activity_series_groups x
        JOIN public.group_memberships gm ON gm.club_id = x.club_id AND gm.group_id = x.group_id
          AND gm.person_id = p_person AND gm.participates AND gm.valid_to IS NULL
        WHERE x.series_id = si.series_id);
  END IF;

  -- Now one of the group, called up from elsewhere before: no longer a guest from outside.
  UPDATE public.activity_invitees i SET guest = false
  FROM public.activity_groups ag
  JOIN public.group_memberships gm ON gm.club_id = ag.club_id AND gm.group_id = ag.group_id
    AND gm.person_id = p_person AND gm.participates
  JOIN public.activities a ON a.id = ag.activity_id
  WHERE i.person_id = p_person AND i.guest AND ag.activity_id = i.activity_id
    AND ag.group_id = p_group AND a.starts_at > now()
    AND gm.valid_from <= a.starts_at AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at);

  -- A guest from now on: only where a leader has called them up.
  DELETE FROM public.activity_invitees i
  USING public.activities a
  WHERE i.activity_id = ANY (v_visits) AND i.person_id = p_person AND a.id = i.activity_id
    AND NOT coalesce(
      (SELECT o.kind = 'added' FROM public.activity_invitee_overrides o
        WHERE o.activity_id = a.id AND o.person_id = p_person),
      (SELECT NOT si.left_out FROM public.activity_series s
        JOIN public.activity_series_invitees si ON si.series_id = s.id
        WHERE s.id = a.series_id AND s.callup_follows_groups AND NOT a.detached
          AND si.person_id = p_person),
      false);

  -- A player: called up where the call-up follows the group and nobody has
  -- left them out, of the session or of its series.
  WITH added AS (
    INSERT INTO public.activity_invitees (club_id, activity_id, person_id, invited_by_person_id)
    SELECT a.club_id, a.id, p_person, a.created_by_person_id
    FROM public.activities a
    WHERE a.id = ANY (v_follows) AND coalesce(
      (SELECT o.kind = 'added' FROM public.activity_invitee_overrides o
        WHERE o.activity_id = a.id AND o.person_id = p_person),
      (SELECT NOT si.left_out FROM public.activity_series s
        JOIN public.activity_series_invitees si ON si.series_id = s.id
        WHERE s.id = a.series_id AND s.callup_follows_groups AND NOT a.detached
          AND si.person_id = p_person),
      true)
    ON CONFLICT (activity_id, person_id) DO NOTHING
    RETURNING activity_id)
  SELECT coalesce(array_agg(activity_id), '{}') INTO v_added FROM added;
  DELETE FROM public.activity_callup_revocations v
  WHERE v.activity_id = ANY (v_added) AND v.person_id = p_person;

  IF p_membership IS NOT NULL THEN
    INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
    SELECT 'activity.invitees.changed', p_club,
      jsonb_build_object('clubId', p_club, 'activityId', a.id,
        'added', jsonb_build_array(p_person), 'removed', '[]'::jsonb),
      'callups:' || a.id || ':' || uuidv7()
    FROM public.activities a
    WHERE a.id = ANY (v_added || v_whole) AND a.id = ANY (v_new) AND a.status = 'scheduled'
      AND app.callup_told(a.requested_at, a.request_at, a.starts_at, a.created_at, now());
  END IF;
  PERFORM set_config('app.club_id', coalesce(v_previous, ''), true);
END
$$;
REVOKE ALL ON FUNCTION app.callups_follow_member(uuid, uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION app.group_memberships_callups() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- Where they were before, when it is another person (a merge) or group.
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND
    (OLD.person_id, OLD.group_id) IS DISTINCT FROM (NEW.person_id, NEW.group_id)) THEN
    PERFORM app.callups_follow_member(OLD.club_id, OLD.group_id, OLD.person_id, NULL);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    -- A merge gives somebody no new call-up to be told about.
    PERFORM app.callups_follow_member(NEW.club_id, NEW.group_id, NEW.person_id,
      CASE WHEN NEW.participates AND NOT NEW.guest AND NEW.valid_to IS NULL
        AND (TG_OP = 'INSERT' OR OLD.person_id = NEW.person_id) THEN NEW.id END);
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.group_memberships_callups() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER group_memberships_callups_on_insert AFTER INSERT ON public.group_memberships
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.participates)
  EXECUTE FUNCTION app.group_memberships_callups();
CREATE CONSTRAINT TRIGGER group_memberships_callups_on_update AFTER UPDATE ON public.group_memberships
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((OLD.participates OR NEW.participates) AND
    (OLD.person_id, OLD.group_id, OLD.participates, OLD.guest, OLD.valid_from, OLD.valid_to)
      IS DISTINCT FROM
    (NEW.person_id, NEW.group_id, NEW.participates, NEW.guest, NEW.valid_from, NEW.valid_to))
  EXECUTE FUNCTION app.group_memberships_callups();
CREATE CONSTRAINT TRIGGER group_memberships_callups_on_delete AFTER DELETE ON public.group_memberships
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.participates)
  EXECUTE FUNCTION app.group_memberships_callups();
--> statement-breakpoint

-- Duplicate people merged: what was said about the duplicate moves to the kept
-- person. Where they are called up, they are not also left out; nobody loses
-- a call-up because of a merge.
CREATE FUNCTION app.callup_exception_moved() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_previous text := current_setting('app.club_id', true);
BEGIN
  PERFORM set_config('app.club_id', NEW.club_id::text, true);
  IF TG_TABLE_NAME = 'activity_invitee_overrides' THEN
    DELETE FROM public.activity_invitee_overrides o
    WHERE o.activity_id = NEW.activity_id AND o.person_id = NEW.person_id
      AND (o.kind = 'added') <> EXISTS (SELECT 1 FROM public.activity_invitees i
        WHERE i.activity_id = o.activity_id AND i.person_id = o.person_id);
  ELSE
    DELETE FROM public.activity_series_invitees si
    WHERE si.series_id = NEW.series_id AND si.person_id = NEW.person_id AND si.left_out
      AND EXISTS (SELECT 1 FROM public.activities a
        JOIN public.activity_invitees i ON i.activity_id = a.id AND i.person_id = si.person_id
        WHERE a.series_id = si.series_id AND a.starts_at > now() AND NOT a.detached
          AND NOT EXISTS (SELECT 1 FROM public.activity_invitee_overrides o
            WHERE o.activity_id = a.id AND o.person_id = si.person_id));
  END IF;
  PERFORM set_config('app.club_id', coalesce(v_previous, ''), true);
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.callup_exception_moved() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER activity_invitee_overrides_moved AFTER UPDATE OF person_id
  ON public.activity_invitee_overrides DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.person_id IS DISTINCT FROM NEW.person_id)
  EXECUTE FUNCTION app.callup_exception_moved();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER activity_series_invitees_moved AFTER UPDATE OF person_id
  ON public.activity_series_invitees DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.person_id IS DISTINCT FROM NEW.person_id)
  EXECUTE FUNCTION app.callup_exception_moved();
--> statement-breakpoint
-- What reads the roster in the database: a guest takes part only when called
-- up. And a call-up that follows the team is the team's activity, so it is on
-- the team's public page as before; one with picked people is not.
DO $$
DECLARE
  v_change record;
  v_definition text;
BEGIN
  FOR v_change IN SELECT * FROM (VALUES
    ('app.notice_reader(uuid, uuid)',
      'JOIN public.group_memberships gm ON gm.group_id = ag.group_id AND gm.valid_to IS NULL',
      'JOIN public.group_memberships gm ON gm.group_id = ag.group_id AND gm.valid_to IS NULL AND NOT gm.guest'),
    ('app.training_sessions(uuid, timestamptz, timestamptz, uuid)',
      'AND (NOT s.invitees_only OR EXISTS (',
      'AND ((NOT s.invitees_only AND NOT gm.guest) OR s.invitees_only AND EXISTS ('),
    ('app.film_people(uuid, uuid)',
      'WHERE NOT gm.participates OR NOT a.invitees_only OR EXISTS (',
      'WHERE NOT gm.participates OR (NOT a.invitees_only AND NOT gm.guest) OR a.invitees_only AND EXISTS ('),
    ('app.public_upcoming(uuid, text, integer)',
      'AND NOT a.invitees_only', 'AND (NOT a.invitees_only OR a.callup_follows_groups)'),
    ('app.public_training_times(uuid, text)',
      'AND NOT a.invitees_only', 'AND (NOT a.invitees_only OR a.callup_follows_groups)')
  ) AS c (name, before, after) LOOP
    v_definition := pg_get_functiondef(v_change.name::regprocedure);
    IF strpos(v_definition, v_change.before) = 0 THEN
      RAISE EXCEPTION '% has changed: add the lines of this migration by hand', v_change.name;
    END IF;
    EXECUTE replace(v_definition, v_change.before, v_change.after);
  END LOOP;
END
$$;
