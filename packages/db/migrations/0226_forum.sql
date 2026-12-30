-- The Laganda forum (P3.42 part B, ADR 0104 decisions 6-10; docs/dpia-forum.md,
-- approved with F1-F7). No club owns it: the operator is the controller. A
-- forum is a row, so that part C adds others beside it.
-- - Who reads and who writes is decided here, once per statement
--   (app.readable_forums, app.writable_forums), and again by the API's policy.
-- - An author is seen across clubs as a name and the club they wrote from,
--   and nothing else: only through app.forum_authors, for posts one may read.
-- - Who voted, who reported and whom somebody has hidden is shown to nobody.
-- - A question or wish and its opening post have the same ID.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

-- Whoever moderates is an operator with this capability; a volunteer in the
-- support does not have it (app.guard_operator_capability).
ALTER TABLE public.platform_operator_capabilities
  DROP CONSTRAINT platform_operator_capabilities_capability,
  ADD CONSTRAINT platform_operator_capabilities_capability CHECK (capability IN
    ('support', 'clubs', 'billing', 'messages', 'maintenance', 'operators', 'forum')) NOT VALID;
ALTER TABLE public.platform_operator_capabilities
  VALIDATE CONSTRAINT platform_operator_capabilities_capability;
--> statement-breakpoint

CREATE TABLE public.forums (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  -- `product`: the one about the product itself. Part C adds kinds.
  kind text NOT NULL CONSTRAINT forums_kind CHECK (kind IN ('product')),
  -- A few clubs try it first (F7).
  reach text NOT NULL DEFAULT 'nobody'
    CONSTRAINT forums_reach CHECK (reach IN ('nobody', 'clubs', 'everyone')),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX forums_product_unique ON public.forums (kind) WHERE kind = 'product';
INSERT INTO public.forums (kind) VALUES ('product');

-- The clubs that try a forum. Not the clubs' own rows: an operator writes them.
CREATE TABLE public.forum_clubs (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  open_to_club_id uuid NOT NULL REFERENCES public.clubs (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_clubs_unique UNIQUE (forum_id, open_to_club_id)
);
CREATE INDEX forum_clubs_club_idx ON public.forum_clubs (open_to_club_id);

CREATE TABLE public.forum_threads (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT forum_threads_kind CHECK (kind IN ('question', 'wish', 'news')),
  -- Kept by triggers, so that a list never counts.
  replies integer NOT NULL DEFAULT 0 CONSTRAINT forum_threads_replies CHECK (replies >= 0),
  votes integer NOT NULL DEFAULT 0 CONSTRAINT forum_threads_votes CHECK (votes >= 0),
  last_post_at timestamptz NOT NULL DEFAULT now(),
  -- Its opening post is hidden: not in the lists.
  hidden boolean NOT NULL DEFAULT false,
  -- The answer that helped, chosen by whoever asked.
  helped_post_id uuid,
  helped_at timestamptz,
  -- When an operator last found that the answer is still right.
  looked_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_threads_forum_unique UNIQUE (id, forum_id),
  CONSTRAINT forum_threads_helped CHECK ((helped_post_id IS NULL) = (helped_at IS NULL)
    AND (helped_post_id IS NULL OR (kind = 'question' AND helped_post_id <> id))
    AND (looked_at IS NULL OR helped_at IS NOT NULL)),
  CONSTRAINT forum_threads_only_wishes CHECK (votes = 0 OR kind = 'wish')
);
CREATE INDEX forum_threads_latest_idx ON public.forum_threads (forum_id, last_post_at DESC, id DESC)
  WHERE NOT hidden;
CREATE INDEX forum_threads_kind_idx ON public.forum_threads (forum_id, kind, last_post_at DESC, id DESC)
  WHERE NOT hidden;
CREATE INDEX forum_threads_votes_idx ON public.forum_threads (forum_id, votes DESC, id DESC)
  WHERE kind = 'wish' AND NOT hidden;
CREATE INDEX forum_threads_old_idx ON public.forum_threads (last_post_at);
CREATE INDEX forum_threads_helped_idx ON public.forum_threads (helped_post_id)
  WHERE helped_post_id IS NOT NULL;
CREATE INDEX forum_threads_look_idx ON public.forum_threads ((coalesce(looked_at, helped_at)), id)
  INCLUDE (looked_at, helped_at, helped_post_id)
  WHERE helped_post_id IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.forum_posts (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  -- Null: from whoever runs the service, or deleted.
  author_person_id uuid REFERENCES public.people (id),
  -- The club it was written from; shown while the author belongs to it. Never
  -- named club_id: the row is not the club's, nor is its history.
  from_club_id uuid REFERENCES public.clubs (id) ON DELETE SET NULL,
  -- The duplicate it was moved from (app.move_forum_at_merge), to give back at an undo.
  merged_from uuid,
  by_operator boolean NOT NULL DEFAULT false,
  -- Made by the client: the same post sent twice is one.
  client_id uuid,
  title text CONSTRAINT forum_posts_title CHECK (char_length(btrim(title)) BETWEEN 1 AND 150),
  body text CONSTRAINT forum_posts_body CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
  edited_at timestamptz,
  deleted_at timestamptz,
  hidden_at timestamptz,
  hidden_ground text,
  search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A')
    || setweight(to_tsvector('simple', coalesce(body, '')), 'B')) STORED,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_posts_thread_fk FOREIGN KEY (thread_id, forum_id)
    REFERENCES public.forum_threads (id, forum_id) ON DELETE CASCADE,
  CONSTRAINT forum_posts_client_unique UNIQUE (author_person_id, client_id),
  -- "A deleted post": nothing of it is left but that it was there.
  CONSTRAINT forum_posts_deleted CHECK (CASE WHEN deleted_at IS NULL
    THEN body IS NOT NULL AND (title IS NOT NULL) = (id = thread_id)
      AND (author_person_id IS NULL) = by_operator
    ELSE num_nonnulls(body, title, author_person_id, merged_from, from_club_id, client_id, edited_at,
      hidden_at) = 0 END),
  CONSTRAINT forum_posts_hidden CHECK ((hidden_at IS NULL) = (hidden_ground IS NULL))
);
CREATE UNIQUE INDEX forum_posts_official_client_unique ON public.forum_posts (client_id)
  WHERE by_operator AND client_id IS NOT NULL;
CREATE INDEX forum_posts_thread_idx ON public.forum_posts (thread_id, id);
CREATE INDEX forum_posts_author_idx ON public.forum_posts (author_person_id, id)
  WHERE author_person_id IS NOT NULL;
CREATE INDEX forum_posts_club_idx ON public.forum_posts (from_club_id) WHERE from_club_id IS NOT NULL;
CREATE INDEX forum_posts_search_idx ON public.forum_posts USING gin (search) WITH (fastupdate = off);
ALTER TABLE public.forum_threads ADD CONSTRAINT forum_threads_helped_fk
  FOREIGN KEY (helped_post_id) REFERENCES public.forum_posts (id) DEFERRABLE INITIALLY DEFERRED;

-- One for each person and wish. Who voted is shown to nobody.
CREATE TABLE public.forum_votes (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  thread_id uuid NOT NULL REFERENCES public.forum_threads (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id),
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_votes_unique UNIQUE (thread_id, person_id)
);
CREATE INDEX forum_votes_person_idx ON public.forum_votes (person_id, id);

-- Whose posts somebody does not want to see, and the post that it began with:
-- the name is shown in one's own list only through that post.
CREATE TABLE public.forum_muted_authors (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  muted_person_id uuid NOT NULL REFERENCES public.people (id),
  post_id uuid REFERENCES public.forum_posts (id) ON DELETE SET NULL,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_muted_authors_unique UNIQUE (person_id, muted_person_id),
  CONSTRAINT forum_muted_authors_others CHECK (person_id <> muted_person_id)
);
CREATE INDEX forum_muted_authors_muted_idx ON public.forum_muted_authors (muted_person_id);
CREATE INDEX forum_muted_authors_post_idx ON public.forum_muted_authors (post_id) WHERE post_id IS NOT NULL;

-- The rules somebody has accepted, by version (forum.rules in the catalogues).
CREATE TABLE public.forum_rule_acceptances (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  version integer NOT NULL CONSTRAINT forum_rule_acceptances_version CHECK (version > 0),
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_rule_acceptances_unique UNIQUE (person_id, version)
);
--> statement-breakpoint

CREATE TABLE public.forum_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  post_id uuid REFERENCES public.forum_posts (id) ON DELETE SET NULL,
  -- Whose post it was, also when it is deleted: nobody decides about a report
  -- against themselves. Null: whoever runs the service wrote it, or erased.
  about_person_id uuid REFERENCES public.people (id),
  -- Null once erased.
  reporter_person_id uuid REFERENCES public.people (id),
  ground text NOT NULL CONSTRAINT forum_reports_ground
    CHECK (ground IN ('child', 'person', 'hate', 'illegal', 'spam', 'other')),
  body text CONSTRAINT forum_reports_body CHECK (char_length(body) <= 1000),
  -- About a child: first in the queue (R1).
  urgent boolean GENERATED ALWAYS AS (ground = 'child') STORED,
  outcome text CONSTRAINT forum_reports_outcome CHECK (outcome IN ('hidden', 'kept', 'gone')),
  closed_by_person_id uuid REFERENCES public.people (id),
  closed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_reports_closed CHECK ((closed_at IS NULL) = (outcome IS NULL)),
  CONSTRAINT forum_reports_not_ones_own CHECK (closed_by_person_id <> about_person_id)
);
CREATE UNIQUE INDEX forum_reports_open_unique ON public.forum_reports (post_id, reporter_person_id)
  WHERE closed_at IS NULL;
CREATE INDEX forum_reports_queue_idx ON public.forum_reports (urgent DESC, id)
  INCLUDE (about_person_id) WHERE closed_at IS NULL;
CREATE INDEX forum_reports_post_idx ON public.forum_reports (post_id) WHERE post_id IS NOT NULL;
CREATE INDEX forum_reports_about_idx ON public.forum_reports (about_person_id);
CREATE INDEX forum_reports_reporter_idx ON public.forum_reports (reporter_person_id, id);
CREATE INDEX forum_reports_closed_idx ON public.forum_reports (closed_at) WHERE closed_at IS NOT NULL;

-- What a moderator decided about somebody: a hidden post, or being shut out
-- from writing. The person reads why and may object once; somebody else answers.
CREATE TABLE public.forum_decisions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  -- Null: shut out of every forum.
  forum_id uuid REFERENCES public.forums (id) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT forum_decisions_kind CHECK (kind IN ('hidden', 'shut_out')),
  post_id uuid REFERENCES public.forum_posts (id) ON DELETE SET NULL,
  -- Null once erased.
  person_id uuid REFERENCES public.people (id),
  ground text NOT NULL CONSTRAINT forum_decisions_ground
    CHECK (ground IN ('child', 'person', 'hate', 'illegal', 'spam', 'other')),
  reason text CONSTRAINT forum_decisions_reason CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  made_by_person_id uuid NOT NULL REFERENCES public.people (id),
  -- Shut out until then; null: until further notice.
  until timestamptz,
  objection text CONSTRAINT forum_decisions_objection CHECK (char_length(btrim(objection)) BETWEEN 1 AND 2000),
  objected_at timestamptz,
  answer text CONSTRAINT forum_decisions_answer CHECK (char_length(btrim(answer)) BETWEEN 1 AND 1000),
  answered_by_person_id uuid REFERENCES public.people (id),
  answered_at timestamptz,
  -- Taken back: after an objection, or when shutting out ends early.
  ended_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_decisions_forum CHECK (forum_id IS NOT NULL OR kind = 'shut_out'),
  CONSTRAINT forum_decisions_until CHECK (until IS NULL OR kind = 'shut_out'),
  CONSTRAINT forum_decisions_not_ones_own CHECK (person_id <> made_by_person_id
    AND person_id <> answered_by_person_id),
  CONSTRAINT forum_decisions_somebody_else CHECK (answered_by_person_id <> made_by_person_id),
  CONSTRAINT forum_decisions_answered CHECK (answered_at IS NULL OR objected_at IS NOT NULL)
);
CREATE INDEX forum_decisions_person_idx ON public.forum_decisions (person_id, id);
CREATE INDEX forum_decisions_post_idx ON public.forum_decisions (post_id) WHERE post_id IS NOT NULL;
CREATE INDEX forum_decisions_objections_idx ON public.forum_decisions (id) INCLUDE (person_id)
  WHERE objected_at IS NOT NULL AND answered_at IS NULL;
CREATE INDEX forum_decisions_old_idx ON public.forum_decisions (created_at);
--> statement-breakpoint

CREATE TABLE public.forum_pictures (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  -- Null until its post is sent.
  post_id uuid REFERENCES public.forum_posts (id) ON DELETE CASCADE,
  uploaded_by_person_id uuid NOT NULL REFERENCES public.people (id),
  sort_order smallint NOT NULL DEFAULT 0,
  -- What it shows, for those who do not see it.
  alt text CONSTRAINT forum_pictures_alt CHECK (char_length(alt) <= 200),
  status text NOT NULL DEFAULT 'uploading'
    CONSTRAINT forum_pictures_status CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
  content_type text NOT NULL
    CONSTRAINT forum_pictures_content_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size integer NOT NULL CONSTRAINT forum_pictures_size CHECK (size BETWEEN 1 AND 10485760),
  width integer,
  height integer,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_pictures_ready CHECK (status <> 'ready' OR num_nonnulls(width, height) = 2)
);
CREATE INDEX forum_pictures_post_idx ON public.forum_pictures (post_id, sort_order) WHERE post_id IS NOT NULL;
CREATE INDEX forum_pictures_uploader_idx ON public.forum_pictures (uploaded_by_person_id, created_at);
CREATE INDEX forum_pictures_unused_idx ON public.forum_pictures (created_at) WHERE post_id IS NULL;
--> statement-breakpoint

SELECT app.enable_updated_at(t) FROM unnest(ARRAY['public.forums', 'public.forum_clubs',
  'public.forum_threads', 'public.forum_posts', 'public.forum_votes', 'public.forum_muted_authors',
  'public.forum_rule_acceptances', 'public.forum_reports', 'public.forum_decisions',
  'public.forum_pictures']::regclass[]) t;
-- Never a text, a name or a person in the history. Votes, hidden authors and
-- reports have none at all: it would say who (history-exclusions.ts).
SELECT history.enable_history('public.forums'),
  history.enable_history('public.forum_clubs'),
  history.enable_history('public.forum_threads', ignore => ARRAY['replies', 'votes', 'last_post_at']),
  history.enable_history('public.forum_posts', redact => ARRAY['author_person_id', 'merged_from', 'from_club_id',
    'client_id', 'title', 'body', 'search']),
  history.enable_history('public.forum_rule_acceptances', redact => ARRAY['person_id', 'merged_from']),
  history.enable_history('public.forum_decisions', redact => ARRAY['person_id', 'reason', 'objection',
    'answer']),
  history.enable_history('public.forum_pictures', redact => ARRAY['uploaded_by_person_id', 'merged_from', 'alt']);
--> statement-breakpoint

-- --- Who reads and who writes ---------------------------------------------------------------

-- The clubs' tables bind their owner too: opened for the functions below only.
CREATE POLICY forum_lookup ON public.clubs FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');
CREATE POLICY forum_lookup ON public.club_profiles FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');
CREATE POLICY forum_lookup ON public.club_memberships FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');
CREATE POLICY forum_lookup ON public.club_role_assignments FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');
CREATE POLICY forum_lookup ON public.employments FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');

-- From this age (F2). Without a birth date somebody is not that old.
CREATE FUNCTION app.forum_age() RETURNS integer
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 18 $$;

CREATE FUNCTION app.forum_adult(p_person uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.people p WHERE p.id = p_person AND p.anonymized_at IS NULL
    AND extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
      p.birth_date::timestamp)) >= app.forum_age())
$$;

-- Somebody whose name may be seen by people of other clubs: no protected
-- identity, here or in any club. Needs app.lookup = 'forum'.
CREATE FUNCTION app.forum_shown(p_person uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.people p WHERE p.id = p_person
      AND NOT p.protected_identity AND p.anonymized_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.club_profiles cp
      WHERE cp.person_id = p_person AND cp.protected_identity_club)
$$;

-- Belongs to the club now, or a child of theirs does. Needs app.lookup = 'forum'.
CREATE FUNCTION app.forum_belongs(p_person uuid, p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.club_memberships m
      WHERE m.club_id = p_club AND m.valid_to IS NULL AND m.status IN ('active', 'paused')
        AND m.person_id = ANY (array_prepend(p_person, ARRAY(SELECT g.ward_person_id
          FROM public.guardianships g WHERE g.guardian_person_id = p_person
            AND g.status = 'active' AND g.valid_to IS NULL))))
    OR EXISTS (SELECT 1 FROM public.club_role_assignments r
      WHERE r.club_id = p_club AND r.person_id = p_person AND r.valid_to IS NULL)
    OR EXISTS (SELECT 1 FROM public.employments e
      WHERE e.club_id = p_club AND e.person_id = p_person
        AND e.starts_on <= current_date AND (e.ends_on IS NULL OR e.ends_on >= current_date))
$$;
REVOKE EXECUTE ON FUNCTION app.forum_adult(uuid), app.forum_shown(uuid),
  app.forum_belongs(uuid, uuid) FROM PUBLIC;

-- The forums the acting person reads.
CREATE FUNCTION app.readable_forums() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF app.current_person_id() IS NULL OR NOT app.forum_adult(app.current_person_id()) THEN
    RETURN '{}';
  END IF;
  RETURN ARRAY(SELECT f.id FROM public.forums f WHERE f.reach = 'everyone'
    OR (f.reach = 'clubs' AND EXISTS (SELECT 1 FROM public.forum_clubs c
      WHERE c.forum_id = f.id AND c.open_to_club_id = ANY ((SELECT app.related_club_ids())::uuid[]))));
END
$$;

-- The clubs the acting person writes from in a forum: while a few clubs try
-- it, only those of theirs that do.
CREATE FUNCTION app.forum_clubs_of_mine(p_forum uuid) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN ARRAY(SELECT m FROM unnest(app.related_club_ids()) m
    WHERE EXISTS (SELECT 1 FROM public.forums f WHERE f.id = p_forum AND f.reach = 'everyone')
      OR EXISTS (SELECT 1 FROM public.forum_clubs c
        WHERE c.forum_id = p_forum AND c.open_to_club_id = m));
END
$$;

-- How many moderate: operators with the capability.
CREATE FUNCTION app.forum_moderators() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::int FROM public.platform_operator_capabilities c
  JOIN public.platform_operators o ON o.person_id = c.person_id AND o.valid_to IS NULL
  WHERE c.capability = 'forum' AND c.valid_to IS NULL
$$;

-- What waits for the acting moderator, never what is about themselves; each
-- counted to 100 at most. Null without the capability.
CREATE FUNCTION app.forum_waiting() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_reports integer;
  v_urgent integer;
BEGIN
  IF NOT coalesce(app.has_operator_capability('forum'), false) THEN
    RETURN NULL;
  END IF;
  -- The urgent are the first; everything is in the indexes.
  SELECT count(*), count(*) FILTER (WHERE n.urgent) INTO v_reports, v_urgent
  FROM (SELECT r.urgent FROM public.forum_reports r
    WHERE r.closed_at IS NULL AND r.about_person_id IS DISTINCT FROM v_me
    ORDER BY r.urgent DESC, r.id LIMIT 100) n;
  RETURN jsonb_build_object('reports', v_reports, 'urgent', v_urgent,
    'objections', (SELECT count(*) FROM (SELECT d.id FROM public.forum_decisions d
      WHERE d.objected_at IS NOT NULL AND d.answered_at IS NULL
        AND d.person_id IS DISTINCT FROM v_me ORDER BY d.id LIMIT 100) n),
    'answers', (SELECT count(*) FROM (SELECT t.helped_at FROM public.forum_threads t
      WHERE t.helped_post_id IS NOT NULL
        AND coalesce(t.looked_at, t.helped_at) < now() - interval '1 year'
      ORDER BY coalesce(t.looked_at, t.helped_at) LIMIT 100) n));
END
$$;
REVOKE EXECUTE ON FUNCTION app.forum_waiting() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.forum_waiting() TO laganda_app;

-- Open for everyone only when at least two moderate (F7).
CREATE FUNCTION app.guard_forum_reach() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF app.forum_moderators() < 2 THEN
    RAISE EXCEPTION 'at least two must moderate a forum that is open for everyone'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'forums_moderators';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_forum_reach BEFORE UPDATE OF reach ON public.forums
  FOR EACH ROW WHEN (NEW.reach = 'everyone' AND OLD.reach <> 'everyone')
  EXECUTE FUNCTION app.guard_forum_reach();

-- What stops the acting person from writing in a forum they read; null: nothing.
CREATE FUNCTION app.forum_stop(p_forum uuid) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_stop text;
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  v_stop := CASE
    WHEN NOT app.forum_shown(v_me) THEN 'protected'
    WHEN EXISTS (SELECT 1 FROM public.forum_decisions d WHERE d.person_id = v_me
      AND (d.forum_id = p_forum OR d.forum_id IS NULL) AND d.kind = 'shut_out' AND d.ended_at IS NULL
      AND (d.until IS NULL OR d.until > now())) THEN 'shut_out'
    WHEN cardinality(app.related_club_ids()) = 0 THEN 'no_club'
    WHEN app.forum_moderators() = 0 THEN 'closed'
  END;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_stop;
END
$$;

CREATE FUNCTION app.writable_forums() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT f FROM unnest(app.readable_forums()) f WHERE app.forum_stop(f) IS NULL)
$$;

-- Whom the worker tells that a post answers them: whoever asked, unless they
-- wrote it, have hidden its author or no longer read the forum.
CREATE FUNCTION app.forum_answered(p_post uuid) RETURNS TABLE (person_id uuid, thread_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  RETURN QUERY
    SELECT q.author_person_id, q.id FROM public.forum_posts p
    JOIN public.forum_posts q ON q.id = p.thread_id
    JOIN public.forums f ON f.id = q.forum_id
    WHERE p.id = p_post AND p.id <> p.thread_id
      AND p.deleted_at IS NULL AND p.hidden_at IS NULL AND q.author_person_id IS NOT NULL
      AND q.author_person_id IS DISTINCT FROM p.author_person_id
      AND app.forum_adult(q.author_person_id)
      AND NOT EXISTS (SELECT 1 FROM public.forum_muted_authors m
        WHERE m.person_id = q.author_person_id AND m.muted_person_id = p.author_person_id)
      AND (f.reach = 'everyone' OR (f.reach = 'clubs' AND EXISTS (SELECT 1 FROM public.forum_clubs c
        WHERE c.forum_id = f.id AND app.forum_belongs(q.author_person_id, c.open_to_club_id))));
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
REVOKE EXECUTE ON FUNCTION app.forum_answered(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.forum_answered(uuid) TO laganda_app;

-- What the endpoint's policy needs to know, for a forum, a thread or a post:
-- of the acting person, whatever they may read.
CREATE FUNCTION app.forum_facts(p_forum uuid, p_thread uuid, p_post uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_forum uuid := p_forum;
  v_thread uuid := p_thread;
  v_author uuid;
  v_me uuid := app.current_person_id();
  v_reads boolean;
BEGIN
  IF p_post IS NOT NULL THEN
    SELECT p.forum_id, p.thread_id, p.author_person_id INTO v_forum, v_thread, v_author
    FROM public.forum_posts p WHERE p.id = p_post;
  ELSIF p_thread IS NOT NULL THEN
    SELECT p.forum_id, p.author_person_id INTO v_forum, v_author
    FROM public.forum_posts p WHERE p.id = p_thread;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.forums f WHERE f.id = v_forum) THEN
    RETURN NULL;
  END IF;
  v_reads := v_forum = ANY (app.readable_forums());
  RETURN jsonb_build_object('forumId', v_forum, 'threadId', v_thread,
    'birthDate', (SELECT birth_date FROM public.people WHERE id = v_me),
    'reached', v_reads, 'mine', coalesce(v_author = v_me, false),
    'stop', CASE WHEN v_reads THEN app.forum_stop(v_forum) END);
END
$$;
GRANT EXECUTE ON FUNCTION app.forum_age(), app.readable_forums(), app.writable_forums(),
  app.forum_moderators(), app.forum_clubs_of_mine(uuid), app.forum_stop(uuid),
  app.forum_facts(uuid, uuid, uuid) TO laganda_app;
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['forums', 'forum_clubs', 'forum_threads', 'forum_posts', 'forum_votes',
      'forum_muted_authors', 'forum_rule_acceptances', 'forum_reports', 'forum_decisions',
      'forum_pictures'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_access ON public.%I TO laganda_app USING (app.is_system()) WITH CHECK (app.is_system())', t);
    EXECUTE format('CREATE POLICY retention_access ON public.%I TO laganda_retention USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO laganda_app', t);
    EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO laganda_retention', t);
  END LOOP;
END
$$;

CREATE POLICY readers ON public.forums FOR SELECT TO laganda_app
  USING (id = ANY ((SELECT app.readable_forums())::uuid[]));
CREATE POLICY readers ON public.forum_threads FOR SELECT TO laganda_app
  USING (forum_id = ANY ((SELECT app.readable_forums())::uuid[]));
-- One's own are always there, to change and to delete (section 7).
CREATE POLICY readers ON public.forum_posts FOR SELECT TO laganda_app
  USING (forum_id = ANY ((SELECT app.readable_forums())::uuid[])
    OR author_person_id = (SELECT app.current_person_id()));
CREATE POLICY readers ON public.forum_pictures FOR SELECT TO laganda_app
  USING (uploaded_by_person_id = (SELECT app.current_person_id())
    OR (post_id IS NOT NULL AND forum_id = ANY ((SELECT app.readable_forums())::uuid[])));

CREATE POLICY writers ON public.forum_threads FOR INSERT TO laganda_app
  WITH CHECK (kind <> 'news' AND forum_id = ANY ((SELECT app.writable_forums())::uuid[]));
CREATE POLICY writers ON public.forum_posts FOR INSERT TO laganda_app
  WITH CHECK (author_person_id = (SELECT app.current_person_id()) AND NOT by_operator
    AND from_club_id = ANY (app.forum_clubs_of_mine(forum_id))
    AND forum_id = ANY ((SELECT app.writable_forums())::uuid[]));
CREATE POLICY own ON public.forum_posts FOR UPDATE TO laganda_app
  USING (author_person_id = (SELECT app.current_person_id()))
  WITH CHECK (author_person_id = (SELECT app.current_person_id()));
-- The one who asked marks the answer.
CREATE POLICY asker ON public.forum_threads FOR UPDATE TO laganda_app
  USING (EXISTS (SELECT 1 FROM public.forum_posts p
    WHERE p.id = forum_threads.id AND p.author_person_id = (SELECT app.current_person_id())));
CREATE POLICY own_insert ON public.forum_pictures FOR INSERT TO laganda_app
  WITH CHECK (uploaded_by_person_id = (SELECT app.current_person_id()) AND post_id IS NULL
    AND (forum_id = ANY ((SELECT app.writable_forums())::uuid[])
      OR (SELECT app.has_operator_capability('forum'))));
CREATE POLICY own_update ON public.forum_pictures FOR UPDATE TO laganda_app
  USING (uploaded_by_person_id = (SELECT app.current_person_id()))
  WITH CHECK (uploaded_by_person_id = (SELECT app.current_person_id()));
CREATE POLICY own_delete ON public.forum_pictures FOR DELETE TO laganda_app
  USING (uploaded_by_person_id = (SELECT app.current_person_id()));

-- One's own only: the operators have no policy for who voted or whom one hides.
CREATE POLICY own ON public.forum_votes FOR SELECT TO laganda_app
  USING (person_id = (SELECT app.current_person_id()));
CREATE POLICY own_insert ON public.forum_votes FOR INSERT TO laganda_app
  WITH CHECK (person_id = (SELECT app.current_person_id()) AND EXISTS (
    SELECT 1 FROM public.forum_threads t WHERE t.id = thread_id AND t.kind = 'wish' AND NOT t.hidden
      AND t.forum_id = ANY ((SELECT app.writable_forums())::uuid[])));
CREATE POLICY own_delete ON public.forum_votes FOR DELETE TO laganda_app
  USING (person_id = (SELECT app.current_person_id()));
CREATE POLICY own ON public.forum_muted_authors TO laganda_app
  USING (person_id = (SELECT app.current_person_id()))
  WITH CHECK (person_id = (SELECT app.current_person_id()));
CREATE POLICY own ON public.forum_rule_acceptances TO laganda_app
  USING (person_id = (SELECT app.current_person_id()))
  WITH CHECK (person_id = (SELECT app.current_person_id()));
CREATE POLICY own ON public.forum_reports FOR SELECT TO laganda_app
  USING (reporter_person_id = (SELECT app.current_person_id()));
CREATE POLICY own_insert ON public.forum_reports FOR INSERT TO laganda_app
  WITH CHECK (reporter_person_id = (SELECT app.current_person_id()) AND closed_at IS NULL
    AND forum_id = ANY ((SELECT app.readable_forums())::uuid[]));
CREATE POLICY own ON public.forum_decisions FOR SELECT TO laganda_app
  USING (person_id = (SELECT app.current_person_id()));
CREATE POLICY own_objection ON public.forum_decisions FOR UPDATE TO laganda_app
  USING (person_id = (SELECT app.current_person_id()) AND objected_at IS NULL AND ended_at IS NULL)
  WITH CHECK (person_id = (SELECT app.current_person_id()) AND answered_at IS NULL AND ended_at IS NULL);

-- The operators who moderate. Never about themselves: neither to read nor to decide.
CREATE POLICY moderators ON public.forums TO laganda_app
  USING ((SELECT app.has_operator_capability('forum')))
  WITH CHECK ((SELECT app.has_operator_capability('forum')));
CREATE POLICY moderators ON public.forum_clubs TO laganda_app
  USING ((SELECT app.has_operator_capability('forum')))
  WITH CHECK ((SELECT app.has_operator_capability('forum')));
CREATE POLICY moderators ON public.forum_threads TO laganda_app
  USING ((SELECT app.has_operator_capability('forum')))
  WITH CHECK ((SELECT app.has_operator_capability('forum')));
CREATE POLICY moderators_read ON public.forum_posts FOR SELECT TO laganda_app
  USING ((SELECT app.has_operator_capability('forum')));
CREATE POLICY moderators_insert ON public.forum_posts FOR INSERT TO laganda_app
  WITH CHECK ((SELECT app.has_operator_capability('forum')) AND by_operator);
CREATE POLICY moderators_update ON public.forum_posts FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('forum'))
    AND author_person_id IS DISTINCT FROM (SELECT app.current_person_id()));
CREATE POLICY moderators_read ON public.forum_pictures FOR SELECT TO laganda_app
  USING (post_id IS NOT NULL AND (SELECT app.has_operator_capability('forum')));
CREATE POLICY moderators ON public.forum_reports TO laganda_app
  USING ((SELECT app.has_operator_capability('forum'))
    AND about_person_id IS DISTINCT FROM (SELECT app.current_person_id()))
  WITH CHECK ((SELECT app.has_operator_capability('forum'))
    AND closed_by_person_id = (SELECT app.current_person_id()));
CREATE POLICY moderators ON public.forum_decisions TO laganda_app
  USING ((SELECT app.has_operator_capability('forum'))
    AND person_id IS DISTINCT FROM (SELECT app.current_person_id()))
  WITH CHECK ((SELECT app.has_operator_capability('forum'))
    AND person_id IS DISTINCT FROM (SELECT app.current_person_id()));
-- The names of the clubs that try the forum, and to choose them by.
CREATE POLICY ops_forum_lookup ON public.clubs FOR SELECT TO laganda_app
  USING (app.setting('app.lookup') = 'ops_forum' AND (SELECT app.has_operator_capability('forum')));
--> statement-breakpoint

-- --- The one path to an author's name and club across clubs ------------------------------------

-- For posts the caller may read: a name, and the club written from while the
-- author belongs to it. Null: from whoever runs the service, a protected
-- identity, or a post that is deleted or hidden (a moderator still sees that
-- one's). Nothing else about a person can be asked for here, nor by person.
CREATE FUNCTION app.forum_authors(p_posts uuid[]) RETURNS TABLE (post_id uuid, author jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_forums uuid[] := app.readable_forums();
  v_moderates boolean := app.is_system() OR coalesce(app.has_operator_capability('forum'), false);
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  RETURN QUERY
    SELECT p.id, CASE WHEN app.forum_shown(p.author_person_id) THEN jsonb_build_object(
      'givenName', a.given_name, 'familyName', a.family_name,
      'club', (SELECT c.name FROM public.clubs c WHERE c.id = p.from_club_id
        AND app.forum_belongs(p.author_person_id, p.from_club_id))) END
    FROM (SELECT DISTINCT x AS id FROM unnest(p_posts[1:200]) x) asked
    JOIN public.forum_posts p ON p.id = asked.id
    JOIN public.people a ON a.id = p.author_person_id
    WHERE v_moderates OR (p.forum_id = ANY (v_forums) AND p.hidden_at IS NULL);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The threads that hold the words, the best first: every word, or any of them
-- (what is like a question). Through the index alone, and never more than some
-- hundred of the posts that have a word, however many there are.
CREATE FUNCTION app.search_forum(p_forum uuid, p_words text[], p_any boolean, p_limit integer)
  RETURNS TABLE (thread_id uuid)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  SET gin_fuzzy_search_limit = 1000 AS $$
DECLARE
  v_query tsquery;
BEGIN
  IF NOT (p_forum = ANY (app.readable_forums())
      OR coalesce(app.has_operator_capability('forum'), false)) THEN
    RETURN;
  END IF;
  SELECT string_agg('(' || w.q || ':*)', CASE WHEN p_any THEN ' | ' ELSE ' & ' END)::tsquery INTO v_query
  FROM (SELECT plainto_tsquery('simple', x)::text AS q FROM unnest(p_words[1:12]) x) w WHERE w.q <> '';
  IF v_query IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    WITH hits AS MATERIALIZED (
      SELECT p.thread_id AS id, ts_rank(p.search, v_query) AS rank FROM public.forum_posts p
      WHERE p.search @@ v_query AND p.forum_id = p_forum AND p.hidden_at IS NULL LIMIT 300),
    -- Some more than asked for: a thread may be hidden while its answers are not.
    best AS MATERIALIZED (SELECT h.id, max(h.rank) AS rank FROM hits h
      GROUP BY h.id ORDER BY max(h.rank) DESC, h.id DESC LIMIT least(greatest(p_limit, 1), 51) + 20)
    SELECT b.id FROM best b JOIN public.forum_threads t ON t.id = b.id AND NOT t.hidden
    ORDER BY b.rank DESC, b.id DESC LIMIT least(greatest(p_limit, 1), 51);
END
$$;
REVOKE EXECUTE ON FUNCTION app.forum_authors(uuid[]),
  app.search_forum(uuid, text[], boolean, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.forum_authors(uuid[]),
  app.search_forum(uuid, text[], boolean, integer) TO laganda_app;
--> statement-breakpoint

-- --- Numbers, pictures and what is deleted ------------------------------------------------------

CREATE FUNCTION app.count_forum_posts() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.id = NEW.thread_id THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    UPDATE public.forum_threads SET replies = replies + 1, last_post_at = greatest(last_post_at, NEW.created_at)
    WHERE id = NEW.thread_id;
  ELSE
    UPDATE public.forum_threads SET replies = replies - 1 WHERE id = NEW.thread_id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER count_forum_posts AFTER INSERT ON public.forum_posts
  FOR EACH ROW WHEN (NEW.deleted_at IS NULL) EXECUTE FUNCTION app.count_forum_posts();
CREATE TRIGGER count_deleted_forum_posts AFTER UPDATE OF deleted_at ON public.forum_posts
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION app.count_forum_posts();

CREATE FUNCTION app.count_forum_votes() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- The wish itself may be on its way out: then there is nothing to count.
  UPDATE public.forum_threads SET votes = votes + CASE TG_OP WHEN 'INSERT' THEN 1 ELSE -1 END
  WHERE id = coalesce(NEW.thread_id, OLD.thread_id);
  RETURN NULL;
END
$$;
CREATE TRIGGER count_forum_votes AFTER INSERT OR DELETE ON public.forum_votes
  FOR EACH ROW EXECUTE FUNCTION app.count_forum_votes();

-- However a picture goes, its images go too.
CREATE FUNCTION app.forum_picture_deleted() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO outbox.events (type, payload, idempotency_key)
  VALUES ('forum.picture.deleted', jsonb_build_object('pictureId', OLD.id), 'forum.picture.deleted:' || OLD.id);
  RETURN NULL;
END
$$;
CREATE TRIGGER forum_picture_deleted AFTER DELETE ON public.forum_pictures
  FOR EACH ROW EXECUTE FUNCTION app.forum_picture_deleted();

-- Deletes a post: by its author, for whoever runs the service, or when a
-- person is erased. "A deleted post" stays where others have written; a thread
-- where nothing is left goes. False: there was nothing to delete.
CREATE FUNCTION app.delete_forum_post(p_post uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_thread uuid;
BEGIN
  SELECT p.thread_id INTO v_thread FROM public.forum_posts p
  WHERE p.id = p_post AND p.deleted_at IS NULL
    AND (app.is_system() OR p.author_person_id = app.current_person_id()
      OR (p.by_operator AND app.has_operator_capability('forum')));
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.forum_threads t WHERE t.id = v_thread FOR UPDATE;
  DELETE FROM public.forum_pictures WHERE post_id = p_post;
  UPDATE public.forum_muted_authors SET post_id = NULL WHERE post_id = p_post;
  UPDATE public.forum_threads SET helped_post_id = NULL, helped_at = NULL, looked_at = NULL
  WHERE id = v_thread AND (helped_post_id = p_post OR (p_post = v_thread AND helped_post_id IS NOT NULL));
  IF p_post = v_thread THEN
    DELETE FROM public.forum_votes WHERE thread_id = v_thread;
    UPDATE public.forum_threads SET hidden = false WHERE id = v_thread AND hidden;
  END IF;
  UPDATE public.forum_posts SET deleted_at = now(), body = NULL, title = NULL, author_person_id = NULL,
    merged_from = NULL, from_club_id = NULL, client_id = NULL, edited_at = NULL, hidden_at = NULL, hidden_ground = NULL
  WHERE id = p_post AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.forum_posts p WHERE p.thread_id = v_thread AND p.deleted_at IS NULL) THEN
    DELETE FROM public.forum_threads WHERE id = v_thread;
  END IF;
  RETURN true;
END
$$;

-- How long (docs/dpia-forum.md, section 6), nightly and in turns: answers how
-- many rows went. A question with a marked answer stays until an operator no
-- longer finds it right; then it goes with the others.
CREATE FUNCTION app.clean_up_forums(p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_rows integer;
  v_total integer := 0;
BEGIN
  IF NOT app.is_system() THEN
    RETURN 0;
  END IF;
  DELETE FROM public.forum_threads WHERE id IN (SELECT t.id FROM public.forum_threads t
    WHERE t.last_post_at < now() - interval '3 years' AND t.helped_post_id IS NULL
    ORDER BY t.last_post_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.forum_reports WHERE id IN (SELECT r.id FROM public.forum_reports r
    WHERE r.closed_at < now() - interval '12 months' ORDER BY r.closed_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- A decision is closed when an objection is answered or, without one, at
  -- once; being shut out when it no longer holds.
  DELETE FROM public.forum_decisions WHERE id IN (SELECT d.id FROM public.forum_decisions d
    WHERE d.created_at < now() - interval '12 months'
      AND (d.objected_at IS NULL OR d.answered_at < now() - interval '12 months')
      AND (d.kind = 'hidden' OR coalesce(d.ended_at, d.until) < now() - interval '12 months')
    ORDER BY d.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- Uploaded and never sent.
  DELETE FROM public.forum_pictures WHERE id IN (SELECT p.id FROM public.forum_pictures p
    WHERE p.post_id IS NULL AND p.created_at < now() - interval '1 day'
    ORDER BY p.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_total + v_rows;
END
$$;
REVOKE EXECUTE ON FUNCTION app.delete_forum_post(uuid), app.clean_up_forums(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.delete_forum_post(uuid) TO laganda_app, laganda_retention;
GRANT EXECUTE ON FUNCTION app.clean_up_forums(integer) TO laganda_app;
--> statement-breakpoint

-- --- Merging and erasing people -------------------------------------------------------------------

-- A merge moves what the person wrote and chose, in the database: a club that
-- merges its members does not see that one of them is in a forum. One vote,
-- one acceptance and one hidden author are left of two.
CREATE FUNCTION app.move_forum_at_merge() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_from uuid := NEW.id;
  v_to uuid := NEW.merged_into_person_id;
  v_kept uuid := OLD.merged_into_person_id;
BEGIN
  IF v_to IS NOT NULL THEN
    UPDATE public.forum_posts p SET author_person_id = v_to, merged_from = v_from,
      client_id = CASE WHEN NOT EXISTS (SELECT 1 FROM public.forum_posts k
        WHERE k.author_person_id = v_to AND k.client_id = p.client_id) THEN p.client_id END
    WHERE p.author_person_id = v_from;
    UPDATE public.forum_pictures SET uploaded_by_person_id = v_to, merged_from = v_from
    WHERE uploaded_by_person_id = v_from;
    DELETE FROM public.forum_votes v WHERE v.person_id = v_from AND EXISTS (
      SELECT 1 FROM public.forum_votes k WHERE k.person_id = v_to AND k.thread_id = v.thread_id);
    UPDATE public.forum_votes SET person_id = v_to, merged_from = v_from WHERE person_id = v_from;
    DELETE FROM public.forum_rule_acceptances a WHERE a.person_id = v_from AND EXISTS (
      SELECT 1 FROM public.forum_rule_acceptances k WHERE k.person_id = v_to AND k.version = a.version);
    UPDATE public.forum_rule_acceptances SET person_id = v_to, merged_from = v_from WHERE person_id = v_from;
    DELETE FROM public.forum_muted_authors m WHERE (m.person_id = v_from AND (m.muted_person_id = v_to
        OR EXISTS (SELECT 1 FROM public.forum_muted_authors k
          WHERE k.person_id = v_to AND k.muted_person_id = m.muted_person_id)))
      OR (m.muted_person_id = v_from AND (m.person_id = v_to
        OR EXISTS (SELECT 1 FROM public.forum_muted_authors k
          WHERE k.person_id = m.person_id AND k.muted_person_id = v_to)));
    UPDATE public.forum_muted_authors SET person_id = v_to, merged_from = v_from WHERE person_id = v_from;
    UPDATE public.forum_muted_authors SET muted_person_id = v_to WHERE muted_person_id = v_from;
    -- Two open reports of one post by the same person now: one of them has no reporter left.
    UPDATE public.forum_reports r SET reporter_person_id = NULL WHERE r.reporter_person_id = v_from
      AND r.closed_at IS NULL AND EXISTS (SELECT 1 FROM public.forum_reports k WHERE k.closed_at IS NULL
        AND k.reporter_person_id = v_to AND k.post_id = r.post_id);
    UPDATE public.forum_reports SET reporter_person_id = v_to WHERE reporter_person_id = v_from;
    UPDATE public.forum_reports SET about_person_id = v_to WHERE about_person_id = v_from
      AND closed_by_person_id IS DISTINCT FROM v_to;
    UPDATE public.forum_decisions SET person_id = v_to WHERE person_id = v_from
      AND made_by_person_id <> v_to AND answered_by_person_id IS DISTINCT FROM v_to;
    RETURN NULL;
  END IF;
  -- Undone: what was moved goes back, and what is about a post follows the post.
  UPDATE public.forum_posts SET author_person_id = v_from, merged_from = NULL
  WHERE author_person_id = v_kept AND merged_from = v_from;
  UPDATE public.forum_pictures SET uploaded_by_person_id = v_from, merged_from = NULL
  WHERE uploaded_by_person_id = v_kept AND merged_from = v_from;
  UPDATE public.forum_votes SET person_id = v_from, merged_from = NULL
  WHERE person_id = v_kept AND merged_from = v_from;
  UPDATE public.forum_rule_acceptances SET person_id = v_from, merged_from = NULL
  WHERE person_id = v_kept AND merged_from = v_from;
  UPDATE public.forum_muted_authors SET person_id = v_from, merged_from = NULL
  WHERE person_id = v_kept AND merged_from = v_from;
  UPDATE public.forum_muted_authors m SET muted_person_id = v_from FROM public.forum_posts p
  WHERE m.muted_person_id = v_kept AND p.id = m.post_id AND p.author_person_id = v_from;
  UPDATE public.forum_reports r SET about_person_id = v_from FROM public.forum_posts p
  WHERE r.about_person_id = v_kept AND p.id = r.post_id AND p.author_person_id = v_from;
  UPDATE public.forum_decisions d SET person_id = v_from FROM public.forum_posts p
  WHERE d.person_id = v_kept AND p.id = d.post_id AND p.author_person_id = v_from;
  RETURN NULL;
END
$$;
CREATE TRIGGER move_forum_at_merge AFTER UPDATE OF merged_into_person_id ON public.people
  FOR EACH ROW WHEN (OLD.merged_into_person_id IS DISTINCT FROM NEW.merged_into_person_id)
  EXECUTE FUNCTION app.move_forum_at_merge();

-- Erasure (F3): every post, also those that helped, the pictures, the votes
-- and the choices. A report or a decision stays until its time, without the
-- person and without what was written.
CREATE FUNCTION privacy.erase_person_forum(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_posts uuid[] := ARRAY(SELECT id FROM public.forum_posts WHERE author_person_id = p_person_id);
  v_pictures uuid[];
  v_other uuid[];
  v_changed boolean := cardinality(v_posts) > 0;
BEGIN
  v_pictures := ARRAY(SELECT id FROM public.forum_pictures WHERE uploaded_by_person_id = p_person_id);
  PERFORM app.delete_forum_post(p) FROM unnest(v_posts) p;
  DELETE FROM public.forum_pictures WHERE uploaded_by_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.forum_votes WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.forum_muted_authors WHERE p_person_id IN (person_id, muted_person_id);
  v_changed := v_changed OR FOUND;
  WITH gone AS (DELETE FROM public.forum_rule_acceptances WHERE person_id = p_person_id RETURNING id)
  SELECT coalesce(array_agg(id), '{}') INTO v_other FROM gone;
  UPDATE public.forum_reports SET reporter_person_id = NULL, body = NULL WHERE reporter_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.forum_reports SET about_person_id = NULL, body = NULL WHERE about_person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.forum_decisions SET person_id = NULL, reason = NULL, objection = NULL, answer = NULL
  WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND OR cardinality(v_other) > 0;
  DELETE FROM history.record_changes WHERE (table_name = 'public.forum_posts' AND record_id = ANY (v_posts))
    OR (table_name = 'public.forum_threads' AND record_id = ANY (v_posts))
    OR (table_name = 'public.forum_pictures' AND record_id = ANY (v_pictures))
    OR (table_name = 'public.forum_rule_acceptances' AND record_id = ANY (v_other));
  RETURN v_changed;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_forum(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_forum(uuid) TO laganda_retention;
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
    E'\n  -- The forum (P3.42 part B, ADR 0104).'
    || E'\n  v_changed := privacy.erase_person_forum(p_person_id) OR v_changed;\n' || v_before);
END
$$;
