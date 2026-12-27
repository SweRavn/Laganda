-- Association work, and what a group shows (P3.35, ADR 0093).
-- - Which profile applies to a group is said in one place,
--   `app.applied_profiles(ids)`: its own choice, what its kind suggests (a
--   board is no sports team), the nearest group above that has one, the
--   club's, and last a plain one. Nothing is stored: boards that are there
--   already are right at once. `app.group_sport` and `app.group_sports`,
--   which lists and grant reports read, follow the same order.
-- - `app.kind_profile`, `app.last_profile` and `app.shipped_profile_family`
--   hold what SQL needs to know about the shipped profiles, which are files
--   in packages/shared. A test compares them.
-- - `app.group_contents(group)`: which functions have something in the group,
--   so that none disappears with something in it.
-- `app.group_profiles` stays as it is for the previous version, which runs
-- beside this one during an update. A later migration drops it. No tables
-- and no columns: what a club turns on and off is in `club_tool_settings`,
-- which takes any key.

CREATE FUNCTION app.shipped_profile_family(p_key text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_key IN ('board', 'committee', 'working_group') THEN 'association'
    WHEN p_key IN ('sport', 'football', 'floorball', 'handball', 'ice_hockey', 'basketball',
      'volleyball') THEN 'sport'
    WHEN p_key IN ('choir', 'orchestra', 'music_teaching') THEN 'music'
    WHEN p_key = 'scout_troop' THEN 'scouting'
    WHEN p_key IS NOT NULL THEN 'general' END
$$;

-- What a kind of group suggests; null: nothing.
CREATE FUNCTION app.kind_profile(p_kind text) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_kind WHEN 'board' THEN 'board' WHEN 'committee' THEN 'committee'
    WHEN 'volunteers' THEN 'working_group' END
$$;

-- What a kind has when nothing else says anything.
CREATE FUNCTION app.last_profile(p_kind text) RETURNS text
  LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_kind IN ('team', 'training_group', 'age_group') THEN 'sport' ELSE 'general' END
$$;

-- Whether a profile reaches a group of the kind from above or from the club:
-- a team in a section of committees is still a team.
CREATE FUNCTION app.profile_reaches(p_kind text, p_family text) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT p_kind NOT IN ('team', 'training_group', 'age_group')
    OR p_family IS DISTINCT FROM 'association'
$$;
--> statement-breakpoint

-- With the caller's rights: row-level security applies. One row per group.
-- `source`: group, kind, above, club or none; `family` is null for a profile
-- of the club's own that is gone. `content` is that of the club's own.
CREATE FUNCTION app.applied_profiles(p_group_ids uuid[])
  RETURNS TABLE (group_id uuid, profile_key text, profile_id uuid, family text, content jsonb,
    source text, from_group_id uuid, from_group_name text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.id, x.profile_key, x.profile_id, x.family, x.content, x.source,
    CASE WHEN x.source = 'above' THEN x.from_id END, CASE WHEN x.source = 'above' THEN x.from_name END
  FROM public.groups g
  JOIN public.clubs c ON c.id = g.club_id
  CROSS JOIN LATERAL (
    SELECT * FROM (
      SELECT ga.depth, up.id AS from_id, up.name AS from_name, up.profile_id,
        CASE WHEN up.profile_id IS NULL THEN coalesce(up.profile_key, app.kind_profile(up.kind)) END
          AS profile_key,
        CASE WHEN up.profile_id IS NOT NULL THEN p.content->>'family'
          ELSE app.shipped_profile_family(coalesce(up.profile_key, app.kind_profile(up.kind))) END
          AS family,
        p.content,
        CASE WHEN ga.depth > 0 THEN 'above'
          WHEN up.profile_key IS NULL AND up.profile_id IS NULL THEN 'kind' ELSE 'group' END AS source
      FROM public.group_ancestors ga
      JOIN public.groups up ON up.id = ga.ancestor_id
      LEFT JOIN public.activity_profiles p ON p.id = up.profile_id
      WHERE ga.group_id = g.id
        AND (up.profile_key IS NOT NULL OR up.profile_id IS NOT NULL
          OR app.kind_profile(up.kind) IS NOT NULL)
      UNION ALL
      SELECT 1000, NULL, NULL, c.profile_id, c.profile_key,
        CASE WHEN c.profile_id IS NOT NULL THEN own.content->>'family'
          ELSE app.shipped_profile_family(c.profile_key) END, own.content, 'club'
      FROM (SELECT) one LEFT JOIN public.activity_profiles own ON own.id = c.profile_id
      WHERE c.profile_key IS NOT NULL OR c.profile_id IS NOT NULL
      UNION ALL
      SELECT 1001, NULL, NULL, NULL, app.last_profile(g.kind),
        app.shipped_profile_family(app.last_profile(g.kind)), NULL, 'none'
    ) candidates
    WHERE candidates.depth = 0 OR app.profile_reaches(g.kind, candidates.family)
    ORDER BY candidates.depth LIMIT 1) x
  WHERE g.id = ANY (p_group_ids)
$$;
--> statement-breakpoint

-- What the club has turned on and off, as the code reads it.
CREATE FUNCTION app.profile_switches(p_club_id uuid) RETURNS jsonb
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('tool', s.tool, 'enabled', s.enabled, 'profile',
    CASE WHEN s.profile_key IS NOT NULL THEN jsonb_build_object('key', s.profile_key)
      WHEN s.profile_id IS NOT NULL THEN jsonb_build_object('id', s.profile_id) END)), '[]')
  FROM public.club_tool_settings s WHERE s.club_id = p_club_id
$$;
--> statement-breakpoint

-- As before (0144), in the order above. A group with a profile of its own, or
-- one that its kind suggests, reads nothing more.
CREATE OR REPLACE FUNCTION app.group_sport(g public.groups, c public.clubs) RETURNS text
  LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_key text := g.profile_key;
  v_id uuid := g.profile_id;
  v_content jsonb;
BEGIN
  IF v_key IS NULL AND v_id IS NULL THEN
    IF app.kind_profile(g.kind) IS NOT NULL THEN
      RETURN NULL;
    END IF;
    SELECT a.profile_key, a.profile_id, a.content INTO v_key, v_id, v_content
    FROM app.applied_profiles(ARRAY[g.id]) a;
    IF v_id IS NOT NULL THEN
      RETURN v_content->>'sport';
    END IF;
  END IF;
  IF v_id IS NOT NULL THEN
    RETURN (SELECT p.content->>'sport' FROM public.activity_profiles p WHERE p.id = v_id);
  END IF;
  RETURN app.shipped_sport_name(v_key, c.default_locale);
END
$$;

-- The whole club at once, from the top of the tree down, as before: the club,
-- its groups and its profiles are read once each. What a group hands down is
-- not always what it has: a team under a committee has a sport, and what is
-- below the team has the committee's.
CREATE OR REPLACE FUNCTION app.group_sports(p_club_id uuid) RETURNS TABLE (group_id uuid, sport text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE own AS MATERIALIZED (
    SELECT id, content->>'sport' AS sport, content->>'family' AS family
    FROM public.activity_profiles WHERE club_id = p_club_id
  ), c AS MATERIALIZED (
    SELECT c.profile_key, c.profile_id, c.default_locale,
      coalesce(own.family, app.shipped_profile_family(c.profile_key)) AS family
    FROM public.clubs c LEFT JOIN own ON own.id = c.profile_id WHERE c.id = p_club_id
  ), g AS MATERIALIZED (
    SELECT g.id, g.parent_group_id, g.kind, g.profile_id,
      CASE WHEN g.profile_id IS NULL THEN coalesce(g.profile_key, app.kind_profile(g.kind)) END
        AS profile_key,
      coalesce(own.family,
        app.shipped_profile_family(coalesce(g.profile_key, app.kind_profile(g.kind)))) AS family
    FROM public.groups g LEFT JOIN own ON own.id = g.profile_id WHERE g.club_id = p_club_id
  ), above AS (
    -- The nearest at or above that has one, and the nearest that is not
    -- association work, for the teams.
    SELECT g.id, g.kind, g.profile_key, g.profile_id, g.family,
      CASE WHEN g.family <> 'association' THEN g.profile_key END AS other_key,
      CASE WHEN g.family <> 'association' THEN g.profile_id END AS other_id,
      g.profile_key IS NOT NULL OR g.profile_id IS NOT NULL AS has_own
    FROM g WHERE g.parent_group_id IS NULL
    UNION ALL
    SELECT g.id, g.kind,
      CASE WHEN n.has_own THEN g.profile_key ELSE up.profile_key END,
      CASE WHEN n.has_own THEN g.profile_id ELSE up.profile_id END,
      CASE WHEN n.has_own THEN g.family ELSE up.family END,
      CASE WHEN n.has_own AND g.family <> 'association' THEN g.profile_key ELSE up.other_key END,
      CASE WHEN n.has_own AND g.family <> 'association' THEN g.profile_id ELSE up.other_id END,
      n.has_own
    FROM above up JOIN g ON g.parent_group_id = up.id
    CROSS JOIN LATERAL (SELECT g.profile_key IS NOT NULL OR g.profile_id IS NOT NULL AS has_own) n
  ), applied AS (
    SELECT a.id, n.key, n.id AS profile_id
    FROM above a CROSS JOIN c
    CROSS JOIN LATERAL (
      SELECT x.key, x.id FROM (VALUES
        (1, a.profile_key, a.profile_id, a.has_own OR app.profile_reaches(a.kind, a.family)),
        (2, a.other_key, a.other_id, true),
        (3, c.profile_key, c.profile_id, app.profile_reaches(a.kind, c.family))
      ) AS x (rank, key, id, reaches)
      WHERE x.reaches AND (x.key IS NOT NULL OR x.id IS NOT NULL)
      ORDER BY x.rank LIMIT 1) n
  )
  SELECT g.id, CASE WHEN a.profile_id IS NOT NULL THEN own.sport
      ELSE app.shipped_sport_name(a.key, c.default_locale) END
  FROM g CROSS JOIN c LEFT JOIN applied a ON a.id = g.id LEFT JOIN own ON own.id = a.profile_id
$$;
--> statement-breakpoint

-- What there is in the group, by the names of SHOWN_FUNCTIONS, and `works`
-- for the repertoire. Each is one search in an index of the group's (thirty
-- for the rides), so it costs the same however much there is.
CREATE FUNCTION app.group_contents(p_group_id uuid) RETURNS text[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.group_waitlist_entries w
      WHERE w.group_id = g.id AND w.status IN ('waiting', 'offered', 'accepted')) THEN 'waitlist' END,
    CASE WHEN g.capacity IS NOT NULL OR EXISTS (SELECT 1 FROM public.group_seasons s
      WHERE s.group_id = g.id AND s.capacity IS NOT NULL) THEN 'places' END,
    CASE WHEN num_nonnulls(g.birth_year_from, g.birth_year_to, g.gender_category) > 0
      THEN 'birth_years' END,
    CASE WHEN g.level IS NOT NULL THEN 'level' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_memberships m
      WHERE m.group_id = g.id AND m.valid_to IS NULL AND m.jersey_number IS NOT NULL)
      THEN 'jersey_numbers' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_parts p WHERE p.group_id = g.id) THEN 'parts' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.programme_groups p WHERE p.group_id = g.id)
      THEN 'programmes' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.tasks t
      WHERE t.group_id = g.id AND t.kind = 'duty_shift') THEN 'duties' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.match_records r WHERE r.group_id = g.id)
      THEN 'matches' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.repertoire_works w
      WHERE w.group_id = g.id AND w.archived_at IS NULL) THEN 'works' END,
    -- Rides belong to the activities: the group's newest are looked at.
    CASE WHEN EXISTS (SELECT 1 FROM (SELECT ag.activity_id FROM public.activity_groups ag
        WHERE ag.club_id = g.club_id AND ag.group_id = g.id
        ORDER BY ag.activity_id DESC LIMIT 30) n
      JOIN public.carpool_offers o ON o.activity_id = n.activity_id) THEN 'carpools' END
  ], NULL)
  FROM public.groups g WHERE g.id = p_group_id
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.shipped_profile_family(text), app.kind_profile(text),
  app.last_profile(text), app.profile_reaches(text, text), app.applied_profiles(uuid[]),
  app.profile_switches(uuid), app.group_contents(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.shipped_profile_family(text), app.kind_profile(text),
  app.last_profile(text), app.profile_reaches(text, text), app.applied_profiles(uuid[]),
  app.profile_switches(uuid), app.group_contents(uuid) TO laganda_app, laganda_operator;
