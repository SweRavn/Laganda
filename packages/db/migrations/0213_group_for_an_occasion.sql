-- P3.39 part C (ADR 0101 decisions 10-14): a group for one occasion.
-- - `groups.kind` gains `occasion`, with a last day. It stands outside the
--   tree (no group above or below it) and in no collection, and no group
--   becomes or stops being one.
-- - `group_occasion_groups`: the groups that are asked to be in it, are in
--   it, or have left. Only `in` brings anybody.
-- - Whom it brings is said with the words of a section's activity (0208): the
--   activity's own row is `all`, and each group in it has a row `chosen`. So
--   the roster, the schedule, the call-ups and what a team's own leaders may
--   do are the same as there, and no policy is added on the large tables.
--   The rows are written here, by a trigger on group_occasion_groups, so that
--   every way in and out does the same thing in the same transaction.
-- - Its channel, announcements and files reach the groups in it as a
--   section's reach the groups below it.

ALTER TABLE public.groups DROP CONSTRAINT groups_kind;
ALTER TABLE public.groups ADD CONSTRAINT groups_kind CHECK (kind IN (
  'section', 'team', 'training_group', 'age_group', 'committee', 'board', 'volunteers', 'other',
  'collection', 'occasion')) NOT VALID;
ALTER TABLE public.groups VALIDATE CONSTRAINT groups_kind;
ALTER TABLE public.groups ADD COLUMN last_day date;
ALTER TABLE public.groups ADD CONSTRAINT groups_last_day
  CHECK ((kind = 'occasion') = (last_day IS NOT NULL)) NOT VALID;
ALTER TABLE public.groups VALIDATE CONSTRAINT groups_last_day;
-- The nightly job starts from those that have ended.
CREATE INDEX groups_occasion_idx ON public.groups (club_id, last_day)
  WHERE kind = 'occasion' AND archived_at IS NULL;
--> statement-breakpoint

CREATE TABLE public.group_occasion_groups (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  occasion_id uuid NOT NULL,
  group_id uuid NOT NULL,
  -- asked: its leaders have not answered; in: somebody who leads it said yes;
  -- declined; left: it was in it and left (or was archived); ended: it was in
  -- it when the occasion was archived.
  status text NOT NULL CONSTRAINT group_occasion_groups_status
    CHECK (status IN ('asked', 'in', 'declined', 'left', 'ended')),
  asked_by_person_id uuid REFERENCES public.people (id),
  asked_at timestamptz DEFAULT now() NOT NULL,
  answered_by_person_id uuid REFERENCES public.people (id),
  answered_at timestamptz,
  left_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT group_occasion_groups_occasion_fk FOREIGN KEY (club_id, occasion_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT group_occasion_groups_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT group_occasion_groups_unique UNIQUE (occasion_id, group_id),
  CONSTRAINT group_occasion_groups_answer CHECK ((status = 'asked') = (answered_at IS NULL)),
  CONSTRAINT group_occasion_groups_left CHECK ((status = 'left') = (left_at IS NOT NULL))
);
-- A person's reach starts from their groups; a team's page asks for its own.
CREATE INDEX group_occasion_groups_group_idx ON public.group_occasion_groups (group_id, status);
CREATE INDEX group_occasion_groups_club_idx ON public.group_occasion_groups (club_id, status);
SELECT app.enable_tenant_rls('public.group_occasion_groups'),
  app.enable_updated_at('public.group_occasion_groups'),
  history.enable_history('public.group_occasion_groups');
-- Which groups are in which, to anybody of the club, as the groups themselves
-- (policies are worked out without a club, 0208).
CREATE POLICY insider_read ON public.group_occasion_groups FOR SELECT
  USING (app.current_club_id() IS NULL
    AND club_id = ANY ((SELECT app.related_club_ids())::uuid[]));
--> statement-breakpoint

CREATE FUNCTION app.check_occasion_group() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = NEW.occasion_id AND g.kind = 'occasion')
    OR EXISTS (SELECT 1 FROM public.groups g
      WHERE g.id = NEW.group_id AND g.kind IN ('section', 'collection', 'occasion')) THEN
    RAISE EXCEPTION 'this kind of group is not in one for an occasion'
      USING ERRCODE = '23514', CONSTRAINT = 'group_occasion_kind';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER check_occasion_group BEFORE INSERT OR UPDATE OF occasion_id, group_id
  ON public.group_occasion_groups FOR EACH ROW EXECUTE FUNCTION app.check_occasion_group();

-- An event for an occasion has a row for each group that it brings, with the
-- groups below: they read the event, and do not lead it.
ALTER TABLE public.event_groups ADD COLUMN reached boolean NOT NULL DEFAULT false;
--> statement-breakpoint

DO $patch$
DECLARE
  v_change record;
  v_definition text;
BEGIN
  FOR v_change IN SELECT * FROM (VALUES
    ('app.check_group_shape()',
      'IF NEW.parent_group_id IS NULL THEN',
      'IF TG_OP = ''UPDATE'' AND NEW.kind IS DISTINCT FROM OLD.kind
    AND (NEW.kind = ''occasion'' OR OLD.kind = ''occasion'') THEN
    RAISE EXCEPTION ''a group cannot become or stop being one for an occasion''
      USING ERRCODE = ''23514'', CONSTRAINT = ''groups_occasion_kind'';
  END IF;
  IF NEW.parent_group_id IS NULL THEN'),
    ('app.check_group_shape()',
      'IF NEW.kind = ''collection''
    OR EXISTS',
      'IF NEW.kind = ''occasion''
    OR EXISTS (SELECT 1 FROM public.groups p WHERE p.id = NEW.parent_group_id AND p.kind = ''occasion'') THEN
    RAISE EXCEPTION ''a group for an occasion has no parent and no children''
      USING ERRCODE = ''23514'', CONSTRAINT = ''groups_occasion_nested'';
  END IF;
  IF NEW.kind = ''collection''
    OR EXISTS'),
    ('app.check_collection_parts()',
      'AND g.kind = ''collection'') THEN
      RAISE EXCEPTION ''a collection does not contain collections''',
      'AND g.kind IN (''collection'', ''occasion'')) THEN
      RAISE EXCEPTION ''a collection does not contain collections or groups for an occasion'''),
    ('app.collection_rule_matches(public.group_collection_rules, public.groups)',
      'g.kind <> ''collection''', 'g.kind NOT IN (''collection'', ''occasion'')'),
    ('app.reached_groups(uuid)',
      'WHERE g.id = p_group AND g.kind = ''collection''',
      'WHERE g.id = p_group AND g.kind = ''collection''
  UNION
  SELECT a.group_id FROM public.group_occasion_groups o
  JOIN public.group_ancestors a ON a.club_id = o.club_id AND a.ancestor_id = o.group_id
  WHERE o.occasion_id = p_group AND o.status = ''in'''),
    -- An occasion's announcements and files name it with `group_tree`.
    ('app.reach_groups_of(uuid, uuid[])',
      'SELECT colls.id FROM colls WHERE EXISTS (',
      'SELECT o.occasion_id FROM mine JOIN public.group_occasion_groups o
    ON o.group_id = mine.id AND o.status = ''in''
  WHERE v_tree
  UNION
  SELECT colls.id FROM colls WHERE EXISTS ('),
    ('app.audience_reaches(text, uuid, uuid, uuid)',
      'WHEN ''group_tree'' THEN EXISTS (SELECT 1 FROM mine WHERE mine.ancestor_id = p_group)',
      'WHEN ''group_tree'' THEN EXISTS (SELECT 1 FROM mine WHERE mine.ancestor_id = p_group)
      OR EXISTS (SELECT 1 FROM mine JOIN public.group_occasion_groups o
        ON o.group_id = mine.ancestor_id AND o.status = ''in'' WHERE o.occasion_id = p_group)'),
    ('app.chat_sync_group_for(uuid, uuid)',
      'WHERE v_kind IN (''section'', ''collection'')', 'WHERE v_kind IN (''section'', ''collection'', ''occasion'')'),
    ('app.chat_sync_person(uuid)',
      'WHERE g.kind IN (''section'', ''collection'')
    UNION',
      'WHERE g.kind IN (''section'', ''collection'')
    UNION
    SELECT o.occasion_id FROM public.group_memberships gm
    JOIN public.group_ancestors ga ON ga.group_id = gm.group_id
    JOIN public.group_occasion_groups o ON o.group_id = ga.ancestor_id AND o.status = ''in''
    WHERE gm.club_id = v_club AND gm.person_id = p_person AND gm.valid_to IS NULL
    UNION'),
    -- What a team does in an occasion is not on its public page (decision 14).
    ('app.public_upcoming(uuid, text, integer)',
      'AND a.starts_at > now()', 'AND NOT EXISTS (SELECT 1 FROM public.activity_groups oa
          JOIN public.groups og ON og.id = oa.group_id AND og.kind = ''occasion''
          WHERE oa.club_id = a.club_id AND oa.activity_id = a.id)
        AND a.starts_at > now()'),
    ('app.public_training_times(uuid, text)',
      'AND a.starts_at > now()', 'AND NOT EXISTS (SELECT 1 FROM public.activity_groups oa
          JOIN public.groups og ON og.id = oa.group_id AND og.kind = ''occasion''
          WHERE oa.club_id = a.club_id AND oa.activity_id = a.id)
        AND a.starts_at > now()'),
    ('app.event_scope(uuid)',
      'ON g.event_id = e.id', 'ON g.event_id = e.id AND NOT g.reached')
  ) AS c (name, before, after) LOOP
    v_definition := pg_get_functiondef(v_change.name::regprocedure);
    IF array_length(string_to_array(v_definition, v_change.before), 1) <> 2 THEN
      RAISE EXCEPTION '% has changed: add the lines of this migration by hand', v_change.name;
    END IF;
    EXECUTE replace(v_definition, v_change.before, v_change.after);
  END LOOP;
END
$patch$;
--> statement-breakpoint

-- A group that comes in or leaves: the coming activities, series and events,
-- the call-ups of its people, and the channel (by the worker). Past ones keep
-- their row: the group has its own history of what it did.
CREATE FUNCTION app.occasion_groups_follow() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_previous text := current_setting('app.club_id', true);
  v_was boolean := TG_OP <> 'INSERT' AND OLD.status = 'in';
  v_is boolean := TG_OP <> 'DELETE' AND NEW.status = 'in';
  v_club uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.club_id ELSE NEW.club_id END;
  v_occasion uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.occasion_id ELSE NEW.occasion_id END;
  v_group uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.group_id ELSE NEW.group_id END;
  v_coming uuid[];
BEGIN
  -- Archived with the groups in it: nothing is coming, and nothing changes.
  IF v_was = v_is OR (TG_OP = 'UPDATE' AND NEW.status = 'ended') THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.club_id', v_club::text, true);
  v_coming := ARRAY(SELECT se.activity_id FROM public.schedule_entries se
    WHERE se.group_id = v_occasion AND se.starts_at > now());

  IF v_is THEN
    INSERT INTO public.activity_groups (club_id, activity_id, group_id, reach)
    SELECT v_club, x.id, v_group, 'chosen' FROM unnest(v_coming) AS x(id)
    ON CONFLICT DO NOTHING;
    INSERT INTO public.activity_series_groups (club_id, series_id, group_id, reach)
    SELECT v_club, sg.series_id, v_group, 'chosen' FROM public.activity_series_groups sg
    WHERE sg.club_id = v_club AND sg.group_id = v_occasion
    ON CONFLICT DO NOTHING;
    INSERT INTO public.schedule_entries (club_id, activity_id, group_id, reach, kind, kind_label,
      profile_kind, title, status, cancelled_reason, starts_at, ends_at, all_day, meet_at, place,
      changed_at, response_mode, respond_by, invitees_only, sequence, meet_place, address,
      latitude, longitude)
    SELECT se.club_id, se.activity_id, v_group, 'chosen', se.kind, se.kind_label,
      se.profile_kind, se.title, se.status, se.cancelled_reason, se.starts_at, se.ends_at,
      se.all_day, se.meet_at, se.place, se.changed_at, se.response_mode, se.respond_by,
      se.invitees_only, se.sequence, se.meet_place, se.address, se.latitude, se.longitude
    FROM public.schedule_entries se
    WHERE se.group_id = v_occasion AND se.starts_at > now()
    ON CONFLICT DO NOTHING;
    INSERT INTO public.event_groups (club_id, event_id, group_id, reached)
    SELECT v_club, eg.event_id, ga.group_id, true
    FROM public.event_groups eg
    JOIN public.events e ON e.id = eg.event_id AND coalesce(e.ends_at, e.starts_at) > now()
    JOIN public.group_ancestors ga ON ga.club_id = v_club AND ga.ancestor_id = v_group
    WHERE eg.club_id = v_club AND eg.group_id = v_occasion AND NOT eg.reached
    ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.activity_groups ag
    WHERE ag.club_id = v_club AND ag.activity_id = ANY (v_coming) AND ag.group_id = v_group
      AND ag.reach = 'chosen';
    DELETE FROM public.schedule_entries se
    WHERE se.club_id = v_club AND se.activity_id = ANY (v_coming) AND se.group_id = v_group
      AND se.reach = 'chosen';
    DELETE FROM public.activity_series_groups sg
    USING public.activity_series_groups led
    WHERE led.club_id = v_club AND led.group_id = v_occasion AND sg.series_id = led.series_id
      AND sg.group_id = v_group AND sg.reach = 'chosen';
    DELETE FROM public.event_groups eg
    USING public.event_groups led, public.events e
    WHERE led.club_id = v_club AND led.group_id = v_occasion AND NOT led.reached
      AND e.id = led.event_id AND coalesce(e.ends_at, e.starts_at) > now()
      AND eg.event_id = led.event_id AND eg.reached
      AND eg.group_id IN (SELECT ga.group_id FROM public.group_ancestors ga
        WHERE ga.club_id = v_club AND ga.ancestor_id = v_group)
      AND NOT EXISTS (SELECT 1 FROM public.group_occasion_groups o
        JOIN public.group_ancestors ga ON ga.club_id = v_club AND ga.ancestor_id = o.group_id
        WHERE o.occasion_id = v_occasion AND o.status = 'in' AND ga.group_id = eg.group_id);
  END IF;

  -- The people's call-ups: as when a player joins or leaves a group. Those of
  -- an occasion without coming activities have none.
  IF cardinality(v_coming) > 0 THEN
    PERFORM app.callups_follow_member(v_club, m.group_id, m.person_id, NULL, ARRAY[v_occasion])
    FROM (SELECT DISTINCT gm.group_id, gm.person_id
      FROM public.group_ancestors ga
      JOIN public.group_memberships gm ON gm.club_id = ga.club_id AND gm.group_id = ga.group_id
        AND gm.participates AND gm.valid_to IS NULL
      WHERE ga.club_id = v_club AND ga.ancestor_id = v_group) m;
  END IF;

  -- Where the call-up has gone out, the new players get theirs.
  IF v_is AND cardinality(v_coming) > 0 THEN
    INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
    SELECT 'activity.invitees.changed', v_club,
      jsonb_build_object('clubId', v_club, 'activityId', n.id, 'added', n.people,
        'removed', '[]'::jsonb),
      'callups:' || n.id || ':' || uuidv7()
    FROM (
      SELECT a.id, jsonb_agg(DISTINCT gm.person_id) AS people
      FROM public.activities a
      JOIN app.activity_members gm ON gm.activity_id = a.id AND gm.through_group_id = v_group
        AND gm.participates AND NOT gm.guest AND gm.valid_from <= a.starts_at
        AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
      WHERE a.club_id = v_club AND a.id = ANY (v_coming) AND a.status = 'scheduled'
        AND app.callup_told(a.requested_at, a.request_at, a.starts_at, a.created_at, now())
        AND NOT EXISTS (SELECT 1 FROM public.event_activities ea WHERE ea.activity_id = a.id)
        AND (NOT a.invitees_only OR EXISTS (SELECT 1 FROM public.activity_invitees i
          WHERE i.activity_id = a.id AND i.person_id = gm.person_id AND i.created_at >= now()))
        AND NOT EXISTS (SELECT 1 FROM app.activity_members other
          WHERE other.activity_id = a.id AND other.person_id = gm.person_id
            AND other.through_group_id <> v_group AND other.participates AND NOT other.guest
            AND other.valid_to IS NULL)
      GROUP BY a.id) n;
  END IF;
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  VALUES ('group.reach.changed', v_club,
    jsonb_build_object('clubId', v_club, 'groupIds', jsonb_build_array(v_occasion)),
    'occasion:' || v_occasion || ':' || uuidv7());
  PERFORM set_config('app.club_id', coalesce(v_previous, ''), true);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.occasion_groups_follow() FROM PUBLIC;
CREATE TRIGGER occasion_groups_follow AFTER INSERT OR DELETE OR UPDATE OF status
  ON public.group_occasion_groups FOR EACH ROW EXECUTE FUNCTION app.occasion_groups_follow();
--> statement-breakpoint

-- Archiving, whoever does it: an occasion's questions are gone and the groups
-- in it stay as those that were there; another group leaves the occasions.
CREATE FUNCTION app.groups_archived_occasions() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.kind = 'occasion' THEN
    DELETE FROM public.group_occasion_groups o
    WHERE o.club_id = NEW.club_id AND o.occasion_id = NEW.id AND o.status = 'asked';
    UPDATE public.group_occasion_groups o SET status = 'ended'
    WHERE o.club_id = NEW.club_id AND o.occasion_id = NEW.id AND o.status = 'in';
  ELSE
    DELETE FROM public.group_occasion_groups o
    WHERE o.club_id = NEW.club_id AND o.group_id = NEW.id AND o.status = 'asked';
    UPDATE public.group_occasion_groups o SET status = 'left', left_at = now()
    WHERE o.club_id = NEW.club_id AND o.group_id = NEW.id AND o.status = 'in';
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER groups_archived_occasions AFTER UPDATE OF archived_at ON public.groups
  FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION app.groups_archived_occasions();
--> statement-breakpoint

-- Whose names an occasion's leaders no longer get: the people of the groups
-- that have left it, except those who are in it another way. With the groups
-- they were there through, as those who lead or are in one still see them.
CREATE FUNCTION app.occasion_withheld(p_occasions uuid[])
  RETURNS TABLE (person_id uuid, group_ids uuid[])
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH gone AS MATERIALIZED (
    SELECT DISTINCT gm.person_id, gm.group_id
    FROM public.group_occasion_groups o
    JOIN public.group_ancestors ga ON ga.club_id = o.club_id AND ga.ancestor_id = o.group_id
    JOIN public.group_memberships gm ON gm.club_id = o.club_id AND gm.group_id = ga.group_id
      AND (gm.valid_to IS NULL OR gm.valid_to > o.asked_at)
    WHERE o.occasion_id = ANY (p_occasions) AND o.status = 'left')
  SELECT gone.person_id, array_agg(gone.group_id) FROM gone
  WHERE NOT EXISTS (
    SELECT 1 FROM public.group_memberships gm
    WHERE gm.person_id = gone.person_id AND gm.valid_to IS NULL AND (
      gm.group_id = ANY (p_occasions)
      OR EXISTS (SELECT 1 FROM public.group_ancestors ga
        JOIN public.group_occasion_groups o ON o.group_id = ga.ancestor_id AND o.status = 'in'
        WHERE ga.group_id = gm.group_id AND o.occasion_id = ANY (p_occasions))))
  GROUP BY gone.person_id
$$;
REVOKE ALL ON FUNCTION app.occasion_withheld(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.occasion_withheld(uuid[]) TO laganda_app;
--> statement-breakpoint

-- Which groups of these clubs are for an occasion, for a person's relationship
-- set: what somebody may do there counts nowhere else in the club. By the
-- index of those that are not archived: one page where there are none.
CREATE FUNCTION app.open_occasions(p_clubs uuid[]) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(g.id), '[]') FROM public.groups g
  WHERE g.club_id = ANY (p_clubs) AND g.kind = 'occasion' AND g.archived_at IS NULL
$$;
REVOKE ALL ON FUNCTION app.open_occasions(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.open_occasions(uuid[]) TO laganda_app;
