-- SPDX-License-Identifier: AGPL-3.0-only
-- The list of forums (0227) worked out which of the caller's clubs take part four
-- times: twice for the clubs they may start a forum for, twice for the list.
-- Each function now asks once and passes the answer on. Nothing else changes.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- `p_mine`: always app.subject_clubs(). Only for the functions here, hence no
-- right to call it for anybody else.
CREATE FUNCTION app.forum_start_clubs_among(p_mine uuid[]) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_clubs uuid[];
BEGIN
  IF cardinality(p_mine) = 0 THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_clubs := ARRAY(
    SELECT r.club_id FROM public.club_role_assignments r
    WHERE r.person_id = v_me AND r.valid_to IS NULL AND r.club_id = ANY (p_mine) AND EXISTS (
      SELECT 1 FROM public.role_permissions rp WHERE rp.club_id = r.club_id AND rp.role_id = r.role_id
        AND rp.permission = 'club.forums.start')
    UNION
    SELECT gm.club_id FROM public.group_memberships gm
    JOIN public.groups g ON g.club_id = gm.club_id AND g.id = gm.group_id AND g.kind <> 'occasion'
    WHERE gm.person_id = v_me AND gm.valid_to IS NULL AND gm.club_id = ANY (p_mine) AND EXISTS (
      SELECT 1 FROM public.role_permissions rp WHERE rp.club_id = gm.club_id AND rp.role_id = gm.role_id
        AND rp.permission = 'club.forums.start'));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_clubs;
END
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.forum_start_clubs_among(uuid[]) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.forum_start_clubs() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT app.forum_start_clubs_among(app.subject_clubs())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.forums_home() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_mine uuid[] := app.subject_clubs();
  v_start uuid[];
  v_answer jsonb;
BEGIN
  IF cardinality(v_mine) = 0 THEN
    RETURN NULL;
  END IF;
  v_start := app.forum_start_clubs_among(v_mine);
  PERFORM set_config('app.lookup', 'forum', true);
  v_answer := (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name), '[]')
    FROM public.clubs c WHERE c.id = ANY (v_start));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_answer;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  v_was text := pg_get_functiondef('app.find_forums(text, boolean, uuid, integer)'::regprocedure);
  v_now text := replace(v_was, 'app.forum_start_clubs()', 'app.forum_start_clubs_among(v_clubs)');
BEGIN
  IF v_now = v_was THEN
    RAISE EXCEPTION 'app.find_forums is not the one that 0230 expects';
  END IF;
  EXECUTE v_now;
END
$$;
