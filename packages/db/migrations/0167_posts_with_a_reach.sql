-- Posts with a reach (P3.29 part B, ADR 0094): the posts of the public pages
-- (0117) can also be for a group, its section or the whole club.
-- - `reach`: who reads it; what exists is `public`. `section_group_id`: the
--   section it was written for, kept when the team moves. `wanted_reach`: a
--   wider reach that waits for the check.
-- - app.may_read_post(): the one rule for who reads a post with a narrower
--   reach, in a restrictive policy, the lists and the authorization.
-- - The public pages' functions read only what has the reach `public`.
-- - `post_follows`: when a person last looked at a group's posts, and whether
--   they want to be told about new ones.
-- - `clubs.approve_inside_posts`: posts for the section or the club are read
--   by one of its leaders first.

ALTER TABLE public.clubs ADD COLUMN approve_inside_posts boolean DEFAULT false NOT NULL;

ALTER TABLE public.public_posts
  ADD COLUMN reach text DEFAULT 'public' NOT NULL CONSTRAINT public_posts_reach
    CHECK (reach IN ('group', 'section', 'club', 'public')),
  ADD COLUMN section_group_id uuid,
  ADD COLUMN wanted_reach text CONSTRAINT public_posts_wanted_reach
    CHECK (wanted_reach IN ('section', 'club', 'public')),
  ADD CONSTRAINT public_posts_reach_of_kind CHECK (CASE kind
    WHEN 'match_report' THEN reach = 'public'
    WHEN 'news' THEN reach IN ('club', 'public') ELSE true END),
  -- Null with the reach `section`: the section is gone, and its team reads it.
  ADD CONSTRAINT public_posts_section_only CHECK (section_group_id IS NULL OR reach = 'section'),
  ADD CONSTRAINT public_posts_section_fk FOREIGN KEY (club_id, section_group_id)
    REFERENCES public.groups (club_id, id) ON DELETE SET NULL (section_group_id),
  DROP CONSTRAINT public_posts_submitted_as,
  ADD CONSTRAINT public_posts_submitted_as
    CHECK (submitted_as IN ('writer', 'group', 'section', 'club')),
  -- Only what everyone reads has an address of its own.
  DROP CONSTRAINT public_posts_published,
  ADD CONSTRAINT public_posts_published CHECK (status <> 'published'
    OR (published_at IS NOT NULL AND (reach <> 'public' OR slug IS NOT NULL)));

-- The lists inside the club, newest first: of a group by reach, of a section,
-- and of the club. (The section's index is also its foreign key's.)
-- The public pages' two (0117) without what is not public: a visitor never
-- waits while a team's own posts are passed over.
DROP INDEX public.public_posts_club_published_idx, public.public_posts_group_published_idx;
CREATE INDEX public_posts_club_public_idx ON public.public_posts (club_id, published_at DESC, id DESC)
  WHERE status = 'published' AND reach = 'public';
CREATE INDEX public_posts_group_public_idx ON public.public_posts (group_id, published_at DESC, id DESC)
  WHERE status = 'published' AND reach = 'public';
CREATE INDEX public_posts_group_inside_idx ON public.public_posts
  (group_id, reach, published_at DESC, id DESC) WHERE status = 'published' AND reach <> 'public';
CREATE INDEX public_posts_section_idx ON public.public_posts
  (section_group_id, status, published_at DESC, id DESC) WHERE section_group_id IS NOT NULL;
CREATE INDEX public_posts_club_inside_idx ON public.public_posts
  (club_id, published_at DESC, id DESC) WHERE status = 'published' AND reach = 'club';
--> statement-breakpoint

CREATE TABLE public.post_follows (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  person_id uuid NOT NULL REFERENCES public.people (id),
  group_id uuid NOT NULL,
  last_seen_at timestamptz,
  -- They asked to be told about new posts.
  notify boolean DEFAULT false NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT post_follows_unique UNIQUE (person_id, group_id),
  CONSTRAINT post_follows_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE INDEX post_follows_club_idx ON public.post_follows (club_id);
CREATE INDEX post_follows_group_idx ON public.post_follows (group_id, person_id);
--> statement-breakpoint
SELECT app.enable_tenant_rls('public.post_follows'), app.enable_updated_at('public.post_follows');
GRANT SELECT, DELETE ON public.post_follows TO laganda_retention;
--> statement-breakpoint

-- The section a post of the group can be for: the group itself when it has
-- groups below it, else the group above. Null: there is none.
CREATE FUNCTION app.post_section(p_group uuid) RETURNS uuid
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.groups b
      WHERE b.club_id = g.club_id AND b.parent_group_id = g.id AND b.archived_at IS NULL) THEN g.id
    ELSE (SELECT a.id FROM public.groups a
      WHERE a.id = g.parent_group_id AND a.archived_at IS NULL) END
  FROM public.groups g WHERE g.id = p_group
$$;

-- What decides which posts a person reads in a club: whether they are in it,
-- the groups they (or a child whose messages they get) are in now, and those
-- groups with every group above them. In the club's own context.
CREATE TYPE app.post_reader AS (in_club boolean, groups uuid[], sections uuid[]);
CREATE FUNCTION app.post_reader_of(p_club uuid, p_person uuid) RETURNS app.post_reader
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH who AS MATERIALIZED (
    SELECT p_person AS person_id WHERE p_person IS NOT NULL
    UNION
    SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = p_person AND g.status = 'active' AND g.valid_to IS NULL
      AND 'receive_messages' = ANY (g.rights)),
  mine AS MATERIALIZED (
    SELECT DISTINCT gm.group_id FROM who CROSS JOIN LATERAL (
      SELECT m.group_id FROM public.group_memberships m
      WHERE m.person_id = who.person_id AND m.valid_to IS NULL AND m.club_id = p_club OFFSET 0) gm)
  SELECT ROW(
    EXISTS (SELECT 1 FROM mine)
      OR EXISTS (SELECT 1 FROM who JOIN public.club_memberships m ON m.person_id = who.person_id
        WHERE m.club_id = p_club AND m.valid_to IS NULL AND m.status IN ('active', 'paused'))
      OR EXISTS (SELECT 1 FROM public.club_role_assignments r
        WHERE r.person_id = p_person AND r.club_id = p_club AND r.valid_to IS NULL),
    ARRAY(SELECT group_id FROM mine),
    ARRAY(SELECT DISTINCT a.ancestor_id FROM mine JOIN public.group_ancestors a
      ON a.group_id = mine.group_id AND a.club_id = p_club))::app.post_reader
$$;

-- Whether that person may read a published post with a reach inside the club.
-- A post with the reach `public` is not asked about here (ADR 0077). The posts
-- of an archived group are read by nobody.
CREATE FUNCTION app.may_read_post(p_reader app.post_reader, p_group uuid, p_reach text, p_section uuid)
  RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(CASE p_reach
      WHEN 'group' THEN p_group = ANY ((p_reader).groups)
      WHEN 'section' THEN p_group = ANY ((p_reader).groups) OR p_section = ANY ((p_reader).sections)
      WHEN 'club' THEN (p_reader).in_club
      ELSE false END, false)
    AND NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = p_group AND g.archived_at IS NOT NULL)
$$;

-- Set by the posts' service for writing and approving, once a policy has let
-- the caller in (withTenant postDesk).
CREATE FUNCTION app.post_desk() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
  AS $$ SELECT coalesce(app.setting('app.post_desk') = 'on', false) $$;

-- On top of every other policy: a post with a narrower reach is there only for
-- those it is for, its writer (and guardians), the desk and the system's jobs.
CREATE POLICY reach_read ON public.public_posts AS RESTRICTIVE FOR SELECT
  TO laganda_app, laganda_owner
  USING (reach = 'public' OR app.is_system() OR (SELECT app.post_desk())
    OR author_person_id = ANY ((SELECT app.self_and_wards())::uuid[])
    OR (status = 'published' AND app.may_read_post(
      (SELECT app.post_reader_of(app.current_club_id(), app.current_person_id())),
      group_id, reach, section_group_id)));

-- What the authorization asks about a post by its ID (it does not know the
-- club yet). Nothing for somebody outside the club, unless it is their own.
CREATE FUNCTION app.post_access(p_post uuid) RETURNS TABLE (club_id uuid, group_id uuid,
    author_person_id uuid, reach text, section_id uuid, readable boolean, reported boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_club text := coalesce(current_setting('app.club_id', true), '');
  v_desk text := coalesce(current_setting('app.post_desk', true), '');
  v_post public.public_posts;
BEGIN
  PERFORM set_config('app.post_desk', 'on', true);
  SELECT * INTO v_post FROM public.public_posts p WHERE p.id = p_post;
  IF FOUND THEN
    PERFORM set_config('app.club_id', v_post.club_id::text, true);
    RETURN QUERY SELECT v_post.club_id, v_post.group_id, v_post.author_person_id, v_post.reach,
      CASE WHEN v_post.reach <> 'public'
        THEN coalesce(v_post.section_group_id, app.post_section(v_post.group_id)) END,
      v_post.reach <> 'public' AND v_post.status = 'published' AND app.may_read_post(
        app.post_reader_of(v_post.club_id, app.current_person_id()),
        v_post.group_id, v_post.reach, v_post.section_group_id),
      EXISTS (SELECT 1 FROM public.public_reports r
        WHERE r.post_id = v_post.id AND r.handled_at IS NULL);
  END IF;
  PERFORM set_config('app.club_id', v_club, true);
  PERFORM set_config('app.post_desk', v_desk, true);
END
$$;

-- Who may be in a picture shown to the section or the club: never somebody
-- protected, and with the picture consent where the club asks for it.
CREATE FUNCTION app.people_shown_inside(p_club uuid, p_people uuid[])
  RETURNS TABLE (person_id uuid, child boolean)
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.id, coalesce(p.birth_date > (now() AT TIME ZONE c.time_zone)::date
    - make_interval(years => app.adult_age(c.country)), true)
  FROM public.clubs c
  JOIN public.club_profiles cp ON cp.club_id = c.id AND cp.person_id = ANY (p_people)
  JOIN public.people p ON p.id = cp.person_id
  WHERE c.id = p_club AND NOT p.protected_identity AND NOT cp.protected_identity_club
    AND p.anonymized_at IS NULL AND p.merged_into_person_id IS NULL
    AND (NOT 'photo_publication' = ANY (c.consent_purposes) OR p.id IN (
      SELECT a.person_id FROM app.publishable_people(p_club, 'photo_publication', p_people) a))
$$;

-- The pictures of posts inside the club that are shown now, asked at every
-- reading. Reads the posts as the caller: none of a post they may not read.
CREATE FUNCTION app.post_pictures(p_club uuid, p_posts uuid[])
  RETURNS TABLE (post_id uuid, picture_id uuid, alt text, width integer, height integer, sort integer)
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  WITH candidates AS MATERIALIZED (
    SELECT k.id, k.post_id, k.alt, k.width, k.height, k.position, k.recognisable, p.reach
    FROM public.public_pictures k JOIN public.public_posts p ON p.id = k.post_id
    WHERE k.club_id = p_club AND k.post_id = ANY (p_posts) AND p.status = 'published'
      AND p.reach <> 'public' AND k.visibility = 'shown' AND k.status = 'ready'
      AND (p.reach = 'group' OR k.recognisable <> 'others' OR k.reviewed_at IS NOT NULL)),
  picked AS MATERIALIZED (
    SELECT x.picture_id, x.person_id FROM public.public_picture_people x
    WHERE x.picture_id IN (SELECT c.id FROM candidates c WHERE c.reach <> 'group')),
  allowed AS MATERIALIZED (
    SELECT a.person_id, a.child
    FROM app.people_shown_inside(p_club, ARRAY(SELECT person_id FROM picked)) a)
  SELECT c.post_id, c.id, c.alt, c.width, c.height, c.position
  FROM candidates c JOIN public.clubs club ON club.id = p_club
  WHERE c.reach = 'group'
    OR ((c.recognisable <> 'picked' OR EXISTS (SELECT 1 FROM picked x WHERE x.picture_id = c.id))
      AND NOT EXISTS (SELECT 1 FROM picked x LEFT JOIN allowed a ON a.person_id = x.person_id
        WHERE x.picture_id = c.id AND (a.person_id IS NULL
          OR (a.child AND NOT app.child_pictures_shown(club.country)))))
$$;
--> statement-breakpoint

-- The public pages read only what is for everyone, whoever asks (the page's
-- preview runs with a person, whom the policy above would let read more).
DO $$
DECLARE
  v_function regprocedure;
  v_definition text;
  v_found CONSTANT text := 'p.status = ''published''';
BEGIN
  FOREACH v_function IN ARRAY ARRAY['app.public_post_pictures(uuid, uuid[])',
    'app.public_posts(uuid, text, uuid, integer)', 'app.public_post(uuid, text)',
    'app.public_picture_version(uuid, uuid)', 'app.public_post_id(uuid, text)']::regprocedure[]
  LOOP
    v_definition := pg_get_functiondef(v_function);
    IF strpos(v_definition, v_found) = 0 OR strpos(v_definition, 'p.reach') > 0 THEN
      RAISE EXCEPTION '% has changed: add the reach by hand', v_function;
    END IF;
    EXECUTE replace(v_definition, v_found, v_found || ' AND p.reach = ''public''');
  END LOOP;
END
$$;
--> statement-breakpoint

-- "Här syns du" (0118) with posts of every reach: somebody written about may
-- take themselves out also of a post they cannot read. `path` is for those
-- who can.
CREATE OR REPLACE FUNCTION app.public_appearances(p_cursor uuid, p_limit integer, p_id uuid DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_desk text := coalesce(current_setting('app.post_desk', true), '');
  v_reader app.post_reader;
  v_people uuid[] := ARRAY(SELECT app.current_person_id()
    UNION SELECT g.ward_person_id FROM public.guardianships g
    WHERE g.guardian_person_id = app.current_person_id() AND g.status = 'active'
      AND g.valid_to IS NULL);
  v_before uuid := coalesce(p_cursor, 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  v_items jsonb := '[]';
  v_squads jsonb := '[]';
  v_part jsonb;
  v_club uuid;
BEGIN
  PERFORM set_config('app.club_id', '', true);
  PERFORM set_config('app.post_desk', 'on', true);
  FOR v_club IN
    -- From club to club in the indexes, not through every post they are in.
    WITH RECURSIVE hops (person_id, club_id) AS (
      SELECT w.person_id, '00000000-0000-0000-0000-000000000000'::uuid
      FROM unnest(v_people) w (person_id)
      UNION ALL
      SELECT h.person_id, n.club_id FROM hops h CROSS JOIN LATERAL (SELECT least(
          (SELECT m.club_id FROM public.public_post_mentions m
            WHERE m.person_id = h.person_id AND m.club_id > h.club_id ORDER BY m.club_id LIMIT 1),
          (SELECT k.club_id FROM public.public_picture_people k
            WHERE k.person_id = h.person_id AND k.club_id > h.club_id ORDER BY k.club_id LIMIT 1),
          (SELECT p.club_id FROM public.public_posts p
            WHERE p.author_person_id = h.person_id AND p.club_id > h.club_id
            ORDER BY p.club_id LIMIT 1)) AS club_id) n
      WHERE n.club_id IS NOT NULL)
    SELECT DISTINCT hops.club_id FROM hops
    WHERE hops.club_id <> '00000000-0000-0000-0000-000000000000'
  LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    v_reader := app.post_reader_of(v_club, app.current_person_id());
    WITH mine AS MATERIALIZED (
      -- The newest of each person's, by their index: a page of each is enough.
      SELECT f.* FROM unnest(v_people) w (person_id) CROSS JOIN LATERAL (
        (SELECT m.id, 'mention' AS kind, m.person_id, m.post_id, NULL::uuid AS picture_id,
            p.group_id, p.kind AS post_kind,
            p.title, p.slug, p.status, p.published_at, p.reach, p.section_group_id
          FROM public.public_post_mentions m JOIN public.public_posts p ON p.id = m.post_id
          WHERE m.club_id = v_club AND m.person_id = w.person_id AND m.id < v_before
            AND (p_id IS NULL OR m.id = p_id) AND p.status = 'published'
          ORDER BY m.id DESC LIMIT p_limit)
        UNION ALL
        (SELECT k.id, 'picture', k.person_id, pp.post_id, pp.id,
            p.group_id, p.kind,
            p.title, p.slug, p.status, p.published_at, p.reach, p.section_group_id
          FROM public.public_picture_people k JOIN public.public_pictures pp ON pp.id = k.picture_id
          JOIN public.public_posts p ON p.id = pp.post_id
          WHERE k.club_id = v_club AND k.person_id = w.person_id AND k.id < v_before
            AND (p_id IS NULL OR k.id = p_id) AND p.status = 'published'
          ORDER BY k.id DESC LIMIT p_limit)
        UNION ALL
        (SELECT p.id, 'author', p.author_person_id, p.id, NULL,
            p.group_id, p.kind,
            p.title, p.slug, p.status, p.published_at, p.reach, p.section_group_id
          FROM public.public_posts p
          WHERE p.club_id = v_club AND p.author_person_id = w.person_id AND p.id < v_before
            AND (p_id IS NULL OR p.id = p_id) AND p.status <> 'withdrawn'
          ORDER BY p.id DESC LIMIT p_limit)) f),
    page AS MATERIALIZED (
      SELECT * FROM mine ORDER BY id DESC LIMIT p_limit),
    states AS MATERIALIZED (
      SELECT st.* FROM (SELECT DISTINCT group_id FROM page WHERE group_id IS NOT NULL) d
      CROSS JOIN LATERAL app.public_group_states(v_club, d.group_id) st)
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'personId', q.person_id,
        'postId', q.post_id, 'pictureId', q.picture_id, 'clubId', c.id, 'club', c.name,
        'group', g.name, 'title', q.title, 'publishedAt', q.published_at, 'reach', q.reach,
        'path', CASE WHEN q.reach <> 'public' THEN CASE WHEN q.status = 'published'
            AND app.may_read_post(v_reader, q.group_id, q.reach, q.section_group_id)
          THEN '/posts/' || q.post_id END
          WHEN q.status = 'published' AND s.turned_on_at IS NOT NULL
            AND CASE q.post_kind WHEN 'news' THEN app.public_block_shown(v_club, 'news')
              WHEN 'match_report' THEN 'match_reports' = ANY (st.items)
              ELSE 'blog' = ANY (st.items) END
          THEN '/c/' || c.slug || '/news/' || q.slug END)), '[]')
    INTO v_part
    FROM page q JOIN public.clubs c ON c.id = v_club
    LEFT JOIN public.club_public_sites s ON s.club_id = c.id
    LEFT JOIN public.groups g ON g.id = q.group_id
    LEFT JOIN states st ON st.group_id = q.group_id;
    v_items := v_items || v_part;
  END LOOP;

  IF p_cursor IS NULL AND p_id IS NULL THEN
    PERFORM set_config('app.club_id', '', true);
    FOR v_club IN
      SELECT DISTINCT c.club_id FROM public.consents c
      WHERE c.person_id = ANY (v_people) AND c.purpose = 'name_publication' AND c.revoked_at IS NULL
    LOOP
      CONTINUE WHEN app.public_scope(v_club) IS NULL;
      PERFORM set_config('app.club_id', v_club::text, true);
      WITH mine AS MATERIALIZED (
        SELECT DISTINCT m.person_id, m.group_id
        FROM app.publishable_people(v_club, 'name_publication', v_people) pp
        JOIN public.group_memberships m ON m.club_id = v_club AND m.person_id = pp.person_id
          AND m.valid_to IS NULL AND m.participates AND NOT m.guest),
      -- Only of their own groups, each once.
      states AS MATERIALIZED (
        SELECT st.* FROM (SELECT DISTINCT group_id FROM mine) d CROSS JOIN LATERAL (
          SELECT * FROM app.public_group_states(v_club, d.group_id) OFFSET 0) st)
      SELECT coalesce(jsonb_agg(jsonb_build_object('personId', m.person_id, 'clubId', c.id,
          'club', c.name, 'group', g.name, 'path', '/c/' || c.slug || '/teams/' || st.slug)), '[]')
      INTO v_part
      FROM mine m JOIN states st ON st.group_id = m.group_id
      JOIN public.groups g ON g.id = m.group_id
      JOIN public.clubs c ON c.id = v_club
      WHERE 'squad' = ANY (st.items);
      v_squads := v_squads || v_part;
      PERFORM set_config('app.club_id', '', true);
    END LOOP;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  PERFORM set_config('app.post_desk', v_desk, true);
  RETURN jsonb_build_object('items', v_items, 'squads', v_squads);
END
$$;
--> statement-breakpoint

DO $$
DECLARE
  v_definition text := pg_get_functiondef('privacy.erase_person_public_posts(uuid)'::regprocedure);
  v_before CONSTANT text := E'\n  -- The clubs'' cached pages.';
BEGIN
  IF strpos(v_definition, v_before) = 0 THEN
    RAISE EXCEPTION 'privacy.erase_person_public_posts() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_before,
    E'\n  -- Which groups'' posts they follow (P3.29).'
    || E'\n  DELETE FROM public.post_follows WHERE person_id = p_person_id;'
    || E'\n  v_changed := v_changed OR FOUND;\n' || v_before);
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.post_section(uuid), app.post_reader_of(uuid, uuid),
  app.may_read_post(app.post_reader, uuid, text, uuid), app.post_desk(), app.post_access(uuid),
  app.people_shown_inside(uuid, uuid[]), app.post_pictures(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.post_section(uuid), app.post_reader_of(uuid, uuid),
  app.may_read_post(app.post_reader, uuid, text, uuid), app.post_desk(), app.post_access(uuid),
  app.people_shown_inside(uuid, uuid[]), app.post_pictures(uuid, uuid[]) TO laganda_app;
