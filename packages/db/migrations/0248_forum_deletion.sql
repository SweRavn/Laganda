-- SPDX-License-Identifier: AGPL-3.0-only
-- A moderator deletes a forum while only they have written there (ADR 0104).
-- The rule asked that of every forum that the person moderates, so deleting one
-- read the threads of them all. It now asks only about the forum itself: the
-- row is found by its ID first, then the question is put. And the question is
-- asked thread by thread, from the forum's own index: joined, the planner could
-- begin with the posts of every forum there is.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.forum_only_mine(p_forum uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  -- MATERIALIZED: found as if all were wanted, so by their index; for the first
  -- one alone the planner reads the table and hopes. It still stops at the first
  -- that answers. LIMIT keeps the posts inside their thread.
  WITH threads AS MATERIALIZED (SELECT t.id FROM public.forum_threads t WHERE t.forum_id = p_forum)
  SELECT NOT EXISTS (SELECT 1 FROM threads t
    CROSS JOIN LATERAL (SELECT 1 FROM public.forum_posts p
      WHERE p.thread_id = t.id AND p.deleted_at IS NULL
        AND p.author_person_id IS DISTINCT FROM app.current_person_id() LIMIT 1) other)
$$;
--> statement-breakpoint
DROP POLICY own_moderators_delete ON public.forums;
CREATE POLICY own_moderators_delete ON public.forums FOR DELETE TO laganda_app
  USING (kind = 'subject' AND id = ANY ((SELECT app.moderates_here())::uuid[])
    AND app.forum_only_mine(id));
DROP FUNCTION app.forums_only_mine();
