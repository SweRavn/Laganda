-- "Anslagstavlan" (0156) read more the more clubs and members there were,
-- whenever the planner knew enough about the tables to join them:
--
-- * the club's name came through a join that walked through every club; now it
--   is looked up once per club by primary key, and a group's name per row;
-- * app.audience_includes went through all the members of the group, asking
--   for each whether the person may see them. It now starts from the person's
--   own memberships. The answer is the same for every kind of entry.
--
-- And the page about erasing one child asked about the logins of every child of
-- the guardian: app.ward_logins(guardian, ward) asks about that one.
CREATE OR REPLACE FUNCTION app.my_board(p_cursor uuid, p_limit integer, p_pinned_limit integer)
  RETURNS TABLE (announcement_id uuid, club_id uuid, club_name text, group_id uuid,
    group_name text, title text, body text, channels text[], important boolean,
    pinned_until timestamptz, expires_at timestamptz, sent_at timestamptz,
    edited_at timestamptz, created_by_person_id uuid, is_read boolean,
    in_pinned boolean)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_me uuid := app.current_person_id();
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  -- Looked up once, not once per club.
  v_family uuid[] := app.self_and_wards();
  v_who uuid[];
  v_clubs uuid[];
  v_club uuid;
  v_club_name text;
  v_groups uuid[];
  v_pinned boolean;
  v_limit integer;
  v_at timestamptz;
  v_id uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  -- Themselves and the children whose messages they get.
  v_who := ARRAY(
    SELECT v_me
    UNION
    SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = v_me AND g.status = 'active' AND g.valid_to IS NULL
      AND 'receive_messages' = ANY (g.rights));
  SELECT coalesce(array_agg(DISTINCT c), '{}') INTO v_clubs FROM (
    SELECT m.club_id AS c FROM public.club_memberships m
    WHERE m.person_id = ANY (v_family) AND m.valid_to IS NULL
      AND m.status IN ('active', 'paused')
    UNION SELECT gm.club_id FROM public.group_memberships gm
    WHERE gm.person_id = ANY (v_family) AND gm.valid_to IS NULL
    UNION SELECT r.club_id FROM public.club_role_assignments r
    WHERE r.person_id = v_me AND r.valid_to IS NULL) x;
  IF p_cursor IS NOT NULL THEN
    FOREACH v_club IN ARRAY v_clubs LOOP
      PERFORM set_config('app.club_id', v_club::text, true);
      SELECT a.sent_at, a.id INTO v_at, v_id FROM public.announcements a WHERE a.id = p_cursor;
      EXIT WHEN v_id IS NOT NULL;
    END LOOP;
    IF v_id IS NULL THEN
      PERFORM set_config('app.club_id', v_prev, true);
      RETURN;
    END IF;
  END IF;
  FOREACH v_club IN ARRAY v_clubs LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    -- By primary key: a join let the planner walk through every club.
    SELECT cl.name INTO v_club_name FROM public.clubs cl WHERE cl.id = v_club;
    v_groups := ARRAY(SELECT r.group_id FROM app.reach_groups_of(v_club, v_who) r);
    FOREACH v_pinned IN ARRAY CASE WHEN p_cursor IS NULL AND p_pinned_limit > 0
        THEN '{t,f}'::boolean[] ELSE '{f}'::boolean[] END LOOP
      v_limit := CASE WHEN v_pinned THEN p_pinned_limit ELSE p_limit END;
      RETURN QUERY
      WITH candidates AS (
        SELECT c.* FROM unnest(v_groups) AS g(group_id) CROSS JOIN LATERAL (
          SELECT a.id, a.sent_at, a.audience_id FROM public.announcements a
          WHERE a.group_id = g.group_id AND a.sent_at IS NOT NULL AND a.withdrawn_at IS NULL
            AND (a.expires_at IS NULL OR a.expires_at > now())
            AND (NOT v_pinned OR a.pinned_until > now())
            AND (v_id IS NULL OR (a.sent_at, a.id) < (v_at, v_id))
          ORDER BY a.sent_at DESC, a.id DESC LIMIT v_limit * 3) c
        UNION ALL
        (SELECT a.id, a.sent_at, a.audience_id FROM public.announcements a
         WHERE a.club_id = v_club AND a.group_id IS NULL AND a.sent_at IS NOT NULL
           AND a.withdrawn_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > now())
           AND (NOT v_pinned OR a.pinned_until > now())
           AND (v_id IS NULL OR (a.sent_at, a.id) < (v_at, v_id))
         ORDER BY a.sent_at DESC, a.id DESC LIMIT v_limit * 3)),
      pick AS (
        -- In order first, and only as many audiences looked up as the page needs:
        -- without OFFSET 0 the planner asks for every candidate's before sorting.
        SELECT s.id, s.sent_at FROM (
          SELECT c.id, c.sent_at, c.audience_id FROM candidates c
          ORDER BY c.sent_at DESC, c.id DESC OFFSET 0) s
        WHERE app.audience_includes(s.audience_id, v_me)
        LIMIT v_limit)
      SELECT a.id, a.club_id, v_club_name, a.group_id,
        (SELECT g.name FROM public.groups g WHERE g.id = a.group_id), a.title, a.body, a.channels,
        a.important, a.pinned_until, a.expires_at, a.sent_at, a.edited_at,
        a.created_by_person_id, app.announcement_read(a.id, v_me), v_pinned
      FROM pick
      JOIN public.announcements a ON a.id = pick.id;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.audience_includes(p_audience uuid, p_person uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH who AS MATERIALIZED (
    SELECT p_person AS person_id
    UNION
    SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = p_person AND g.status = 'active' AND g.valid_to IS NULL
      AND 'receive_messages' = ANY (g.rights)),
  -- What they are in, from the person's own rows (OFFSET 0 keeps the lookup by
  -- person): read only when an entry of the kind asks for it.
  my_clubs AS MATERIALIZED (
    SELECT m.club_id FROM who CROSS JOIN LATERAL (
      SELECT m.club_id FROM public.club_memberships m
      WHERE m.person_id = who.person_id AND m.valid_to IS NULL
        AND m.status IN ('active', 'paused') OFFSET 0) m),
  my_groups AS MATERIALIZED (
    SELECT gm.club_id, gm.group_id, gm.role_id FROM who CROSS JOIN LATERAL (
      SELECT gm.club_id, gm.group_id, gm.role_id FROM public.group_memberships gm
      WHERE gm.person_id = who.person_id AND gm.valid_to IS NULL OFFSET 0) gm),
  e AS MATERIALIZED (
    SELECT e.kind, e.club_id, e.group_id, e.role_ids, e.role_id
    FROM public.audience_entries e WHERE e.audience_id = p_audience)
  SELECT p_person IS NOT NULL AND EXISTS (
    SELECT 1 FROM e
    WHERE e.kind = 'public'
      OR (e.kind = 'club' AND (
        EXISTS (SELECT 1 FROM my_clubs mc WHERE mc.club_id = e.club_id)
        OR EXISTS (SELECT 1 FROM my_groups mg WHERE mg.club_id = e.club_id)
        OR EXISTS (SELECT 1 FROM public.club_role_assignments r
                   WHERE r.person_id = p_person AND r.club_id = e.club_id AND r.valid_to IS NULL)))
      OR (e.kind = 'group' AND EXISTS (
        SELECT 1 FROM my_groups mg WHERE mg.group_id = e.group_id))
      OR (e.kind = 'group_roles' AND EXISTS (
        SELECT 1 FROM my_groups mg WHERE mg.group_id = e.group_id AND mg.role_id = ANY (e.role_ids)))
      OR (e.kind = 'club_role' AND EXISTS (
        SELECT 1 FROM public.club_role_assignments r
        WHERE r.person_id = p_person AND r.role_id = e.role_id AND r.valid_to IS NULL)))
    OR p_person IS NOT NULL AND EXISTS (
      SELECT 1 FROM e WHERE e.kind IN ('group_tree', 'collection')
        AND app.audience_reaches(e.kind, e.club_id, e.group_id, p_person))
$$;
--> statement-breakpoint
CREATE FUNCTION app.ward_logins(p_guardian uuid, p_ward uuid)
  RETURNS TABLE (ward_person_id uuid, ward_has_login boolean, other_guardian_ids uuid[],
                 other_guardians_with_login integer)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  -- Each lookup by key (accounts by person, people by primary key): joins
  -- would let the planner scan people and accounts under their policies.
  WITH wards AS (
    SELECT g.ward_person_id
    FROM public.guardianships g
    WHERE g.guardian_person_id = p_guardian
      AND g.ward_person_id = p_ward
      AND (app.is_system() OR p_guardian = app.current_person_id())
      AND g.kind IN ('parent', 'legal_guardian') AND g.status = 'active' AND g.valid_to IS NULL),
  others AS (
    SELECT w.ward_person_id, o.guardian_person_id,
      EXISTS (SELECT 1 FROM public.accounts a WHERE a.person_id = o.guardian_person_id)
        AND (SELECT p.anonymized_at FROM public.people p WHERE p.id = o.guardian_person_id)
          IS NULL AS has_login
    FROM wards w
    JOIN public.guardianships o ON o.ward_person_id = w.ward_person_id
    WHERE o.guardian_person_id <> p_guardian
      AND o.kind IN ('parent', 'legal_guardian') AND o.status = 'active' AND o.valid_to IS NULL)
  SELECT w.ward_person_id,
    EXISTS (SELECT 1 FROM public.accounts a WHERE a.person_id = w.ward_person_id)
      AND (SELECT p.anonymized_at FROM public.people p WHERE p.id = w.ward_person_id) IS NULL,
    coalesce((SELECT array_agg(o.guardian_person_id ORDER BY o.guardian_person_id)
              FROM others o WHERE o.ward_person_id = w.ward_person_id), '{}'),
    (SELECT count(*)::int FROM others o
     WHERE o.ward_person_id = w.ward_person_id AND o.has_login)
  FROM wards w
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ward_logins(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ward_logins(uuid, uuid) TO laganda_app;
