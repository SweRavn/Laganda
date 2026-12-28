-- The public posts are also read inside the club (P3.29 part C, ADR 0094,
-- decision 11): the lists and `GET /posts/:postId` give them to everyone in
-- the club. app.may_read_post() and the restrictive policy stay as they are:
-- a post with the reach `public` was never kept from anybody by them.

-- As in 0167, but a post for everyone is `readable` for those in the club,
-- while its group is not archived. A visitor reads it on the public page.
CREATE OR REPLACE FUNCTION app.post_access(p_post uuid) RETURNS TABLE (club_id uuid, group_id uuid,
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
      v_post.status = 'published' AND app.may_read_post(
        app.post_reader_of(v_post.club_id, app.current_person_id()), v_post.group_id,
        -- Inside the club it is read as one for the whole club.
        CASE WHEN v_post.reach = 'public' THEN 'club' ELSE v_post.reach END,
        v_post.section_group_id),
      EXISTS (SELECT 1 FROM public.public_reports r
        WHERE r.post_id = v_post.id AND r.handled_at IS NULL);
  END IF;
  PERFORM set_config('app.club_id', v_club, true);
  PERFORM set_config('app.post_desk', v_desk, true);
END
$$;
--> statement-breakpoint

-- As in 0167, and of a post for everyone the pictures that are on the public
-- page, by its own rule (0118): the consents, the protection and the club's
-- months for children are never looser because somebody is in the club.
CREATE OR REPLACE FUNCTION app.post_pictures(p_club uuid, p_posts uuid[])
  RETURNS TABLE (post_id uuid, picture_id uuid, alt text, width integer, height integer, sort integer)
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  WITH candidates AS MATERIALIZED (
    SELECT k.id, k.post_id, k.alt, k.width, k.height, k.position, k.recognisable, p.reach
    FROM public.public_pictures k JOIN public.public_posts p ON p.id = k.post_id
    WHERE k.club_id = p_club AND k.post_id = ANY (p_posts) AND p.status = 'published'
      AND k.visibility = 'shown' AND k.status = 'ready'
      AND (p.reach = 'group' OR k.recognisable <> 'others' OR k.reviewed_at IS NOT NULL)),
  picked AS MATERIALIZED (
    SELECT x.picture_id, x.person_id FROM public.public_picture_people x
    WHERE x.picture_id IN (SELECT c.id FROM candidates c WHERE c.reach IN ('section', 'club'))),
  allowed AS MATERIALIZED (
    SELECT a.person_id, a.child
    FROM app.people_shown_inside(p_club, ARRAY(SELECT person_id FROM picked)) a)
  SELECT c.post_id, c.id, c.alt, c.width, c.height, c.position
  FROM candidates c JOIN public.clubs club ON club.id = p_club
  WHERE c.reach <> 'public' AND (c.reach = 'group'
    OR ((c.recognisable <> 'picked' OR EXISTS (SELECT 1 FROM picked x WHERE x.picture_id = c.id))
      AND NOT EXISTS (SELECT 1 FROM picked x LEFT JOIN allowed a ON a.person_id = x.person_id
        WHERE x.picture_id = c.id AND (a.person_id IS NULL
          OR (a.child AND NOT app.child_pictures_shown(club.country))))))
  UNION ALL
  SELECT k.post_id, k.picture_id, k.alt, k.width, k.height, k.sort
  FROM (SELECT array_agg(DISTINCT c.post_id) AS ids FROM candidates c
    WHERE c.reach = 'public' HAVING count(*) > 0) open
  CROSS JOIN LATERAL app.public_post_pictures(p_club, open.ids) k
$$;
