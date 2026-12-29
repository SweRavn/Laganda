-- P3.39 part B (ADR 0101 decisions 7-9): a section has activities.
-- - `reach` says whom a group of an activity (or of a series) brings:
--     own     its own members (every activity until now);
--     all     its members and everybody in the groups below it;
--     chosen  as `all`, for a group chosen by the section above it; its
--             leaders do not lead the activity;
--     lead    the section of an activity for chosen groups: it leads, and only
--             its leaders come.
--   Those of `own`, `all` and `lead` lead the activity.
-- - Who is below a group is read from group_ancestors, never copied: a new
--   team, or one that is moved, is in (or out of) the section's activities at
--   once. app.activity_members and app.series_members are the one place that
--   says who that is.
-- - "My schedule" is read across clubs with the person's own rights: they may
--   see which groups are above theirs, and the activities those have for
--   everybody below.
-- - Call-ups that follow the groups also follow somebody who joins a group
--   below the section, and a group that is moved.

ALTER TABLE public.activity_groups ADD COLUMN reach text NOT NULL DEFAULT 'own'
  CONSTRAINT activity_groups_reach CHECK (reach IN ('own', 'all', 'chosen', 'lead'));
ALTER TABLE public.activity_series_groups ADD COLUMN reach text NOT NULL DEFAULT 'own'
  CONSTRAINT activity_series_groups_reach CHECK (reach IN ('own', 'all', 'chosen', 'lead'));
ALTER TABLE public.schedule_entries ADD COLUMN reach text NOT NULL DEFAULT 'own'
  CONSTRAINT schedule_entries_reach CHECK (reach IN ('own', 'all', 'chosen', 'lead'));
--> statement-breakpoint

-- Whether a group's activity is somebody's who is in it (depth 0) or in a
-- group so many levels below it. Without SET, so that it is inlined.
CREATE FUNCTION app.activity_reaches(p_reach text, p_depth smallint, p_participates boolean)
  RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_reach = 'own' THEN p_depth = 0
    WHEN p_reach = 'lead' THEN p_depth = 0 AND NOT p_participates
    ELSE true END
$$;
REVOKE ALL ON FUNCTION app.activity_reaches(text, smallint, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.activity_reaches(text, smallint, boolean)
  TO laganda_app, laganda_operator;
--> statement-breakpoint

-- Who an activity's groups bring: one row per membership, ended ones too
-- (compare valid_from and valid_to with the activity's start).
-- The tree is read only for those that bring the groups below: nearly every
-- activity is a team's own, and that is one lookup less for each of them.
CREATE VIEW app.activity_members WITH (security_invoker = true) AS
  SELECT ag.club_id, ag.activity_id, ag.group_id AS through_group_id, ag.reach,
    gm.id, gm.group_id, gm.person_id, gm.role_id, gm.participates, gm.leads, gm.guest,
    gm.valid_from, gm.valid_to, gm.created_at
  FROM public.activity_groups ag
  CROSS JOIN LATERAL (
    SELECT ag.group_id
    UNION ALL
    SELECT ga.group_id FROM public.group_ancestors ga
    WHERE ag.reach IN ('all', 'chosen') AND ga.club_id = ag.club_id
      AND ga.ancestor_id = ag.group_id AND ga.depth > 0) b
  JOIN public.group_memberships gm ON gm.club_id = ag.club_id AND gm.group_id = b.group_id
    AND (ag.reach <> 'lead' OR NOT gm.participates);
GRANT SELECT ON app.activity_members TO laganda_app, laganda_operator;

-- The same for a series, as its groups are now.
CREATE VIEW app.series_members WITH (security_invoker = true) AS
  SELECT sg.club_id, sg.series_id, gm.group_id, gm.person_id, gm.participates, gm.guest
  FROM public.activity_series_groups sg
  CROSS JOIN LATERAL (
    SELECT sg.group_id
    UNION ALL
    SELECT ga.group_id FROM public.group_ancestors ga
    WHERE sg.reach IN ('all', 'chosen') AND ga.club_id = sg.club_id
      AND ga.ancestor_id = sg.group_id AND ga.depth > 0) b
  JOIN public.group_memberships gm ON gm.club_id = sg.club_id AND gm.group_id = b.group_id
    AND gm.valid_to IS NULL AND (sg.reach <> 'lead' OR NOT gm.participates);
GRANT SELECT ON app.series_members TO laganda_app, laganda_operator;
--> statement-breakpoint

-- The tree of one's own clubs, as public.groups shows it already (parent_group_id).
CREATE POLICY insider_read ON public.group_ancestors FOR SELECT
  USING (app.current_club_id() IS NULL
    AND club_id = ANY ((SELECT app.related_club_ids())::uuid[]));
CREATE POLICY training_lookup ON public.group_ancestors FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');

-- The groups above those that I and my wards are in. It reads as the lookup of
-- the training log does: the rows are those of the caller
-- by its own condition, and policies on them would only cost.
CREATE FUNCTION app.groups_above_mine() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_mine uuid[] := app.self_and_wards();
  v_groups uuid[];
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT coalesce(array_agg(DISTINCT ga.ancestor_id), '{}') INTO v_groups
  FROM public.group_memberships gm
  JOIN public.group_ancestors ga ON ga.group_id = gm.group_id AND ga.depth > 0
  WHERE gm.person_id = ANY (v_mine) AND gm.valid_to IS NULL;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_groups;
END
$$;
REVOKE ALL ON FUNCTION app.groups_above_mine() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.groups_above_mine() TO laganda_app, laganda_operator;
CREATE POLICY section_read ON public.schedule_entries FOR SELECT
  USING (reach IN ('all', 'chosen')
    AND group_id = ANY ((SELECT app.groups_above_mine())::uuid[]));
--> statement-breakpoint

-- What the policies of an activity need: the groups that lead it, and those
-- it reaches without their leading it: the chosen ones, and the groups below
-- them in which the caller or a ward is, or that the caller owns.
DROP FUNCTION app.activity_scope(uuid, uuid);
CREATE FUNCTION app.activity_scope(p_activity uuid, p_series uuid)
  RETURNS TABLE (club_id uuid, group_ids uuid[], reached_ids uuid[]) LANGUAGE sql STABLE AS $$
  WITH g AS MATERIALIZED (
    SELECT ag.club_id, ag.group_id, ag.reach FROM public.activity_groups ag
    WHERE p_activity IS NOT NULL AND ag.activity_id = p_activity
    UNION ALL
    SELECT sg.club_id, sg.group_id, sg.reach FROM public.activity_series_groups sg
    WHERE p_series IS NOT NULL AND sg.series_id = p_series
  )
  SELECT g.club_id,
    coalesce(array_agg(g.group_id ORDER BY g.group_id) FILTER (WHERE g.reach <> 'chosen'), '{}'),
    CASE WHEN bool_or(g.reach IN ('all', 'chosen')) THEN ARRAY(
      SELECT c.group_id FROM g c WHERE c.reach = 'chosen'
      UNION
      SELECT ga.group_id FROM (
        SELECT gm.group_id FROM public.group_memberships gm
        WHERE gm.person_id = ANY ((SELECT app.self_and_wards())::uuid[]) AND gm.valid_to IS NULL
        UNION
        SELECT o.group_id FROM public.group_owners o
        WHERE o.person_id = app.current_person_id() AND o.valid_to IS NULL) mine
      JOIN public.group_ancestors ga ON ga.group_id = mine.group_id AND ga.depth > 0
      JOIN g w ON w.group_id = ga.ancestor_id AND w.reach IN ('all', 'chosen')
    ) ELSE '{}' END
  FROM g GROUP BY g.club_id
$$;
REVOKE ALL ON FUNCTION app.activity_scope(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.activity_scope(uuid, uuid) TO laganda_app, laganda_operator;
--> statement-breakpoint

-- What read the roster from the groups themselves.
CREATE OR REPLACE FUNCTION app.activity_invitees_guest() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.guest := NOT EXISTS (
    SELECT 1 FROM public.activities a
    JOIN app.activity_members gm ON gm.activity_id = a.id AND gm.person_id = NEW.person_id
      AND gm.participates
      AND gm.valid_from <= a.starts_at AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    WHERE a.id = NEW.activity_id);
  RETURN NEW;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  v_change record;
  v_definition text;
BEGIN
  FOR v_change IN SELECT * FROM (VALUES
    ('app.notice_reader(uuid, uuid)',
      'SELECT 1 FROM public.activity_groups ag
          JOIN public.group_memberships gm ON gm.group_id = ag.group_id AND gm.valid_to IS NULL AND NOT gm.guest
          JOIN who ON who.person_id = gm.person_id
          WHERE ag.activity_id = a.id)',
      'SELECT 1 FROM app.activity_members gm
          JOIN who ON who.person_id = gm.person_id
          WHERE gm.activity_id = a.id AND gm.valid_to IS NULL AND NOT gm.guest)'),
    ('app.training_sessions(uuid, timestamptz, timestamptz, uuid)',
      'JOIN public.schedule_entries s ON s.group_id = gm.group_id
',
      'JOIN public.group_ancestors ga ON ga.group_id = gm.group_id
      JOIN public.schedule_entries s ON s.group_id = ga.ancestor_id
        AND app.activity_reaches(s.reach, ga.depth, gm.participates)
'),
    -- Each team has decided about filming for itself. An activity that brings
    -- the groups below a section cannot be filmed until that has a rule of its
    -- own: without a group nobody has said that filming is on.
    ('app.film_facts(uuid, uuid)',
      'FROM public.activity_groups g WHERE g.club_id = p_club AND g.activity_id = p_activity),',
      'FROM public.activity_groups g WHERE g.club_id = p_club AND g.activity_id = p_activity
        AND g.reach = ''own''),'),
    -- Who is a member now is read once for the activity, not once for each person.
    ('app.film_people(uuid, uuid)',
      'EXISTS (SELECT 1 FROM public.activity_groups ag
      JOIN public.group_memberships gm ON gm.group_id = ag.group_id AND gm.person_id = p.person_id
        AND gm.valid_to IS NULL',
      'p.person_id IN (SELECT gm.person_id FROM public.activity_groups ag
      JOIN public.group_memberships gm ON gm.group_id = ag.group_id
        AND gm.valid_to IS NULL')
  ) AS c (name, before, after) LOOP
    v_definition := pg_get_functiondef(v_change.name::regprocedure);
    IF strpos(v_definition, v_change.before) = 0 THEN
      RAISE EXCEPTION '% has changed: add the lines of this migration by hand', v_change.name;
    END IF;
    EXECUTE replace(v_definition, v_change.before, v_change.after);
  END LOOP;
END
$$;
--> statement-breakpoint

-- As in migration 0206, and for the activities of the groups above. The
-- trigger on group_memberships calls it with the first four.
DROP FUNCTION app.callups_follow_member(uuid, uuid, uuid, uuid);
CREATE FUNCTION app.callups_follow_member(
  p_club uuid, p_group uuid, p_person uuid, p_membership uuid,
  p_former uuid[] DEFAULT '{}') RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_previous text := current_setting('app.club_id', true);
  -- The group, the groups above it, whose activities may be for everybody
  -- below, and those that were above it until now.
  v_groups uuid[];
  v_gone uuid[];
  v_visits uuid[];
  v_follows uuid[];
  v_whole uuid[];
  v_new uuid[];
  v_added uuid[] := '{}';
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  -- A leader who changes a call-up of the group holds the same lock alone:
  -- neither misses what the other has just written.
  v_groups := ARRAY(
    SELECT p_group UNION SELECT unnest(p_former)
    UNION SELECT ga.ancestor_id FROM public.group_ancestors ga WHERE ga.group_id = p_group);
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('callups:' || g.id::text, 0))
  FROM (SELECT id FROM unnest(v_groups) AS x(id) ORDER BY id) g;

  -- An event's sessions follow the event's own list. The person's own
  -- memberships are read once, with the groups above them, not once for each
  -- activity: this runs for every person of an import.
  WITH mine AS MATERIALIZED (
    SELECT gm.id, gm.guest, gm.participates, gm.valid_from, gm.valid_to, gm.created_at,
      ga.ancestor_id, ga.depth
    FROM public.group_memberships gm
    JOIN public.group_ancestors ga ON ga.group_id = gm.group_id
    WHERE gm.person_id = p_person AND gm.participates)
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
    FROM (SELECT DISTINCT se.activity_id FROM public.schedule_entries se
      WHERE se.group_id = ANY (v_groups) AND se.starts_at > now()
        AND (se.group_id = p_group OR se.reach IN ('all', 'chosen'))) coming
    JOIN public.activities a ON a.club_id = p_club AND a.id = coming.activity_id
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
      FROM public.activity_groups ag
      JOIN mine gm ON gm.ancestor_id = ag.group_id
        AND app.activity_reaches(ag.reach, gm.depth, gm.participates)
      WHERE ag.activity_id = a.id) m
    WHERE NOT EXISTS (SELECT 1 FROM public.event_activities e WHERE e.activity_id = a.id)
  ) c;

  -- In none of the activity's groups any more: no longer called up, and what
  -- was said about them goes. Somebody called up from elsewhere stays.
  IF cardinality(v_gone) > 0 THEN
    DELETE FROM public.activity_invitees i
    WHERE i.activity_id = ANY (v_gone) AND i.person_id = p_person AND NOT i.guest;
    DELETE FROM public.activity_invitee_overrides o
    WHERE o.activity_id = ANY (v_gone) AND o.person_id = p_person
      AND NOT EXISTS (SELECT 1 FROM public.activity_invitees i
        WHERE i.activity_id = o.activity_id AND i.person_id = p_person);
    DELETE FROM public.activity_series_invitees si
    USING public.activity_series_groups sg
    WHERE si.club_id = p_club AND si.person_id = p_person
      AND sg.club_id = p_club AND sg.group_id = ANY (v_groups) AND sg.series_id = si.series_id
      AND NOT EXISTS (
        SELECT 1 FROM app.series_members gm
        WHERE gm.series_id = si.series_id AND gm.person_id = p_person AND gm.participates);
  END IF;

  -- Now one of the group, called up from elsewhere before: no longer a guest from outside.
  UPDATE public.activity_invitees i SET guest = false
  FROM public.activities a
  WHERE i.person_id = p_person AND i.guest AND a.id = i.activity_id AND a.starts_at > now()
    AND EXISTS (SELECT 1 FROM app.activity_members gm
      WHERE gm.activity_id = a.id AND gm.person_id = p_person AND gm.participates
        AND gm.valid_from <= a.starts_at AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at));

  -- A guest from now on: only where a leader has called them up.
  IF cardinality(v_visits) > 0 THEN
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
  END IF;

  -- A player: called up where the call-up follows the group and nobody has
  -- left them out, of the session or of its series.
  IF cardinality(v_follows) > 0 THEN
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
  END IF;

  IF p_membership IS NOT NULL AND cardinality(v_added || v_whole) > 0 THEN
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
REVOKE ALL ON FUNCTION app.callups_follow_member(uuid, uuid, uuid, uuid, uuid[]) FROM PUBLIC;
--> statement-breakpoint

-- A group that gets another group above it: the call-ups of the sections'
-- coming activities follow, for the people of the group and those below it.
-- Without a call-up nothing is stored and nothing has to follow.
CREATE FUNCTION app.groups_moved_callups() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_previous text := current_setting('app.club_id', true);
  v_former uuid[];
  v_above uuid[];
BEGIN
  PERFORM set_config('app.club_id', NEW.club_id::text, true);
  v_former := ARRAY(SELECT ga.ancestor_id FROM public.group_ancestors ga
    WHERE ga.group_id = OLD.parent_group_id);
  v_above := v_former || ARRAY(SELECT ga.ancestor_id FROM public.group_ancestors ga
    WHERE ga.group_id = NEW.id AND ga.depth > 0);
  IF EXISTS (SELECT 1 FROM public.schedule_entries se
    WHERE se.group_id = ANY (v_above) AND se.starts_at > now()
      AND se.reach IN ('all', 'chosen') AND se.invitees_only) THEN
    PERFORM app.callups_follow_member(NEW.club_id, m.group_id, m.person_id, NULL, v_former)
    FROM (SELECT DISTINCT gm.group_id, gm.person_id
      FROM public.group_ancestors ga
      JOIN public.group_memberships gm ON gm.club_id = ga.club_id AND gm.group_id = ga.group_id
        AND gm.participates AND gm.valid_to IS NULL
      WHERE ga.club_id = NEW.club_id AND ga.ancestor_id = NEW.id) m;
  END IF;
  PERFORM set_config('app.club_id', coalesce(v_previous, ''), true);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.groups_moved_callups() FROM PUBLIC;
--> statement-breakpoint
-- By its name it runs after groups_maintain_ancestors, whose rows it reads.
CREATE TRIGGER groups_moved_callups AFTER UPDATE OF parent_group_id
  ON public.groups FOR EACH ROW
  WHEN (OLD.parent_group_id IS DISTINCT FROM NEW.parent_group_id)
  EXECUTE FUNCTION app.groups_moved_callups();
