-- Forums on any subject (P3.42 part C1, ADR 0104 decisions 11 and 13;
-- docs/dpia-forum.md). They stand beside the Laganda forum in its tables, and
-- it behaves as before.
-- - They exist where an operator has turned them on (forums.subjects_on on the
--   product's row, off from the start), for adults of the clubs that the
--   Laganda forum is open to.
-- - Who reads, writes and moderates is decided here: a person's own forums from
--   their memberships, and of the open ones only the one that the request is
--   about (app.forum, set by the API and worth nothing unless that forum is
--   open), so that nothing goes through every forum.
-- - Who is a member, has asked or is asked to moderate is read by that person
--   and the forum's moderators, and has no history. Changes to it go through
--   the functions below only: there is no policy to write.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

ALTER TABLE public.forums
  DROP CONSTRAINT forums_kind,
  ADD CONSTRAINT forums_kind CHECK (kind IN ('product', 'subject')) NOT VALID,
  -- On the product's row: whether there are forums on other subjects.
  ADD COLUMN subjects_on boolean NOT NULL DEFAULT false,
  ADD COLUMN name text CONSTRAINT forums_name CHECK (char_length(btrim(name)) BETWEEN 3 AND 80),
  ADD COLUMN description text
    CONSTRAINT forums_description CHECK (char_length(btrim(description)) BETWEEN 1 AND 1000),
  -- The key of a shipped activity profile (ADR 0073).
  ADD COLUMN activity text CONSTRAINT forums_activity CHECK (char_length(activity) BETWEEN 1 AND 60),
  -- In words.
  ADD COLUMN district text CONSTRAINT forums_district CHECK (char_length(btrim(district)) BETWEEN 1 AND 80),
  ADD COLUMN entry text CONSTRAINT forums_entry CHECK (entry IN ('open', 'approval', 'invitation')),
  -- When a second moderator said yes; until then only the two of them see it.
  ADD COLUMN opened_at timestamptz,
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN closed_by_operator boolean NOT NULL DEFAULT false,
  -- An operator's, for the moderators.
  ADD COLUMN closed_reason text
    CONSTRAINT forums_closed_reason CHECK (char_length(btrim(closed_reason)) BETWEEN 1 AND 1000),
  -- Kept by a trigger. Members: those that the moderators see.
  ADD COLUMN members integer NOT NULL DEFAULT 0 CONSTRAINT forums_members CHECK (members >= 0),
  ADD COLUMN moderators integer NOT NULL DEFAULT 0 CONSTRAINT forums_moderators_kept CHECK (moderators >= 0),
  ADD CONSTRAINT forums_subject CHECK (CASE kind
    WHEN 'product' THEN num_nonnulls(name, description, activity, district, entry, opened_at,
      closed_at, closed_reason) = 0 AND NOT closed_by_operator
    ELSE num_nonnulls(name, description, entry) = 3 AND reach = 'nobody' AND NOT subjects_on
      AND (closed_at IS NOT NULL OR NOT closed_by_operator)
      AND closed_by_operator = (closed_reason IS NOT NULL) END) NOT VALID;
ALTER TABLE public.forums VALIDATE CONSTRAINT forums_kind;
ALTER TABLE public.forums VALIDATE CONSTRAINT forums_subject;
-- What can be found by those who are not in it, for each activity.
CREATE INDEX forums_listed_idx ON public.forums ((coalesce(activity, '')), id DESC)
  INCLUDE (activity)
  WHERE kind = 'subject' AND entry IN ('open', 'approval') AND opened_at IS NOT NULL AND closed_at IS NULL;
CREATE INDEX forums_name_trgm_idx ON public.forums USING gin (lower(name) public.gin_trgm_ops)
  WHERE kind = 'subject';
CREATE INDEX forums_subject_idx ON public.forums (id DESC) WHERE kind = 'subject';
CREATE INDEX forums_unopened_idx ON public.forums (created_at) WHERE kind = 'subject' AND opened_at IS NULL;
CREATE INDEX forums_closed_idx ON public.forums (closed_at) WHERE closed_at IS NOT NULL;
CREATE INDEX forums_unmoderated_idx ON public.forums (id)
  WHERE kind = 'subject' AND moderators = 0 AND opened_at IS NOT NULL AND closed_at IS NULL;
--> statement-breakpoint

CREATE TABLE public.forum_members (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id),
  -- The club they are a member from. Never named club_id: the row is not the club's.
  from_club_id uuid NOT NULL REFERENCES public.clubs (id) ON DELETE CASCADE,
  moderator boolean NOT NULL DEFAULT false,
  -- Protected identity since they joined: goes on reading, is in no list and in
  -- no number, and moderates nothing. Kept by triggers.
  concealed boolean NOT NULL DEFAULT false,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_members_unique UNIQUE (person_id, forum_id),
  CONSTRAINT forum_members_moderator_seen CHECK (NOT (moderator AND concealed))
);
CREATE INDEX forum_members_forum_idx ON public.forum_members (forum_id, id);
CREATE INDEX forum_members_moderators_idx ON public.forum_members (forum_id) WHERE moderator;
CREATE INDEX forum_members_club_idx ON public.forum_members (from_club_id);

-- Asked to be let in. Refused: kept for its time, so that they are not asked for again at once.
CREATE TABLE public.forum_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id),
  from_club_id uuid NOT NULL REFERENCES public.clubs (id) ON DELETE CASCADE,
  refused_at timestamptz,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_requests_unique UNIQUE (person_id, forum_id)
);
CREATE INDEX forum_requests_forum_idx ON public.forum_requests (forum_id, id);
CREATE INDEX forum_requests_club_idx ON public.forum_requests (from_club_id);
CREATE INDEX forum_requests_old_idx ON public.forum_requests (created_at);

-- Asked to moderate: they say yes themselves.
CREATE TABLE public.forum_namings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id),
  from_club_id uuid NOT NULL REFERENCES public.clubs (id) ON DELETE CASCADE,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_namings_unique UNIQUE (person_id, forum_id)
);
CREATE INDEX forum_namings_forum_idx ON public.forum_namings (forum_id, id);
CREATE INDEX forum_namings_club_idx ON public.forum_namings (from_club_id);
CREATE INDEX forum_namings_old_idx ON public.forum_namings (created_at);

-- A club is invited, never a person. Declined: the forum does not ask it again.
CREATE TABLE public.forum_invitations (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  forum_id uuid NOT NULL REFERENCES public.forums (id) ON DELETE CASCADE,
  invited_club_id uuid NOT NULL REFERENCES public.clubs (id) ON DELETE CASCADE,
  declined_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_invitations_unique UNIQUE (forum_id, invited_club_id)
);
CREATE INDEX forum_invitations_forum_idx ON public.forum_invitations (forum_id, id);
CREATE INDEX forum_invitations_club_idx ON public.forum_invitations (invited_club_id, id);
CREATE INDEX forum_invitations_old_idx ON public.forum_invitations (created_at) WHERE declined_at IS NULL;
--> statement-breakpoint

ALTER TABLE public.forum_threads
  DROP CONSTRAINT forum_threads_kind,
  ADD CONSTRAINT forum_threads_kind
    CHECK (kind IN ('question', 'wish', 'news', 'conversation')) NOT VALID;
ALTER TABLE public.forum_threads VALIDATE CONSTRAINT forum_threads_kind;
-- The yearly look is for the Laganda forum's answers: by forum now.
DROP INDEX public.forum_threads_look_idx;
CREATE INDEX forum_threads_look_idx ON public.forum_threads (forum_id, (coalesce(looked_at, helped_at)), id)
  INCLUDE (looked_at, helped_at, helped_post_id)
  WHERE helped_post_id IS NOT NULL;

-- A forum on another subject can be deleted, with what is in it.
CREATE INDEX forum_threads_forum_idx ON public.forum_threads (forum_id);
CREATE INDEX forum_pictures_forum_idx ON public.forum_pictures (forum_id);
CREATE INDEX forum_reports_whole_forum_idx ON public.forum_reports (forum_id);

-- The forum is one of the words of a post, so that a search in a small forum
-- does not go through what is written in the others.
ALTER TABLE public.forum_posts ALTER COLUMN search SET EXPRESSION AS (
  setweight(to_tsvector('simple', coalesce(title, '')), 'A')
  || setweight(to_tsvector('simple', coalesce(body, '')), 'B')
  || array_to_tsvector(ARRAY['forum:' || forum_id::text]));

ALTER TABLE public.forum_posts
  -- In a forum on another subject: it has come to the operators, who read this
  -- post there and no other. Kept with to_operators below.
  ADD COLUMN for_operators boolean NOT NULL DEFAULT false,
  -- By an operator: not for the forum's own moderators to show again. Kept by a trigger.
  ADD COLUMN hidden_by_operator boolean NOT NULL DEFAULT false;

-- Whom a report or a decision is for. True: the operators see it, as all of the
-- Laganda forum's; the others' only for the reasons in app.route_forum_report.
ALTER TABLE public.forum_reports ADD COLUMN to_operators boolean NOT NULL DEFAULT true;
DROP INDEX public.forum_reports_queue_idx;
CREATE INDEX forum_reports_queue_idx ON public.forum_reports (urgent DESC, id)
  INCLUDE (about_person_id) WHERE closed_at IS NULL AND to_operators;
CREATE INDEX forum_reports_forum_idx ON public.forum_reports (forum_id, urgent DESC, id)
  INCLUDE (about_person_id) WHERE closed_at IS NULL;
CREATE INDEX forum_reports_forum_closed_idx ON public.forum_reports (forum_id, closed_at DESC, id DESC)
  WHERE closed_at IS NOT NULL;
CREATE INDEX forum_reports_operators_closed_idx ON public.forum_reports (closed_at DESC, id DESC)
  WHERE closed_at IS NOT NULL AND to_operators;
CREATE INDEX forum_reports_raise_idx ON public.forum_reports (id)
  WHERE closed_at IS NULL AND NOT to_operators;

ALTER TABLE public.forum_decisions
  DROP CONSTRAINT forum_decisions_kind,
  ADD CONSTRAINT forum_decisions_kind CHECK (kind IN ('hidden', 'shut_out', 'removed')) NOT VALID,
  ADD COLUMN by_operator boolean NOT NULL DEFAULT true,
  ADD COLUMN to_operators boolean NOT NULL DEFAULT true,
  -- `removed`: the club they were a member from, should it be taken back.
  ADD COLUMN from_club_id uuid REFERENCES public.clubs (id) ON DELETE SET NULL,
  ADD CONSTRAINT forum_decisions_from_club CHECK (from_club_id IS NULL OR kind = 'removed') NOT VALID;
ALTER TABLE public.forum_decisions VALIDATE CONSTRAINT forum_decisions_kind;
ALTER TABLE public.forum_decisions VALIDATE CONSTRAINT forum_decisions_from_club;
DROP INDEX public.forum_decisions_objections_idx;
CREATE INDEX forum_decisions_objections_idx ON public.forum_decisions (id) INCLUDE (person_id)
  WHERE objected_at IS NOT NULL AND answered_at IS NULL AND to_operators;
CREATE INDEX forum_decisions_operators_idx ON public.forum_decisions (id DESC) WHERE to_operators;
CREATE INDEX forum_decisions_forum_idx ON public.forum_decisions (forum_id, id DESC);
CREATE INDEX forum_decisions_forum_objections_idx ON public.forum_decisions (forum_id, id)
  WHERE objected_at IS NOT NULL AND answered_at IS NULL;
CREATE INDEX forum_decisions_raise_idx ON public.forum_decisions (id)
  WHERE objected_at IS NOT NULL AND answered_at IS NULL AND NOT to_operators;
CREATE INDEX forum_decisions_shut_out_idx ON public.forum_decisions (person_id)
  WHERE kind = 'shut_out' AND ended_at IS NULL;
CREATE INDEX forum_decisions_club_idx ON public.forum_decisions (from_club_id) WHERE from_club_id IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_updated_at(t) FROM unnest(ARRAY['public.forum_members', 'public.forum_requests',
  'public.forum_namings', 'public.forum_invitations']::regclass[]) t;
-- Members, requests and namings have no history: it would say who (history-exclusions.ts).
SELECT history.enable_history('public.forum_invitations'),
  -- That a post has come to the operators would say that it was reported.
  history.enable_history('public.forum_posts', redact => ARRAY['author_person_id', 'merged_from', 'from_club_id',
    'client_id', 'title', 'body', 'search'], ignore => ARRAY['for_operators']),
  history.enable_history('public.forums', redact => ARRAY['closed_reason'],
    ignore => ARRAY['members', 'moderators']),
  history.enable_history('public.forum_decisions', redact => ARRAY['person_id', 'reason', 'objection',
    'answer', 'from_club_id']);
--> statement-breakpoint

-- --- The permission ---------------------------------------------------------------------------

-- `club.forums.start`: club managers and every leader. Added to the template
-- as it is when this runs, as in 0121.
ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0227;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0227()
  UNION ALL
  SELECT * FROM (VALUES
    ('club_manager', 'club', 'club.forums.start'),
    ('head_coach', 'group', 'club.forums.start'),
    ('assistant_coach', 'group', 'club.forums.start'),
    ('team_manager', 'group', 'club.forums.start'),
    ('physio', 'group', 'club.forums.start'),
    ('other_leader', 'group', 'club.forums.start')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission = 'club.forums.start'
ON CONFLICT (club_type_role_id, permission) DO NOTHING;

DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    WITH added AS (
      INSERT INTO public.role_permissions (club_id, role_id, permission)
      SELECT v_club, r.id, t.permission
      FROM app.builtin_role_template() t
      JOIN public.roles r ON r.club_id = v_club AND r.scope = t.scope AND r.template_key = t.template_key
      WHERE t.permission = 'club.forums.start'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- --- Who reads, who writes and who moderates -----------------------------------------------------

CREATE POLICY forum_lookup ON public.role_permissions FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');
CREATE POLICY forum_lookup ON public.group_memberships FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');
CREATE POLICY forum_lookup ON public.groups FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');
CREATE POLICY forum_lookup ON public.group_owners FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'forum');

CREATE FUNCTION app.product_forum() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT id FROM public.forums WHERE kind = 'product'
$$;

-- What a thread can be, besides news.
CREATE FUNCTION app.forum_thread_kinds(p_forum uuid) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE f.kind WHEN 'product' THEN ARRAY['question', 'wish'] ELSE ARRAY['question', 'conversation'] END
  FROM public.forums f WHERE f.id = p_forum
$$;

-- As in 0226, person by person: with an array of them PostgreSQL read all the
-- members of a large club.
CREATE OR REPLACE FUNCTION app.forum_belongs(p_person uuid, p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.club_memberships m
      WHERE m.club_id = p_club AND m.person_id = p_person AND m.valid_to IS NULL
        AND m.status IN ('active', 'paused'))
    OR EXISTS (SELECT 1 FROM public.club_role_assignments r
      WHERE r.club_id = p_club AND r.person_id = p_person AND r.valid_to IS NULL)
    OR EXISTS (SELECT 1 FROM public.guardianships g
      JOIN public.club_memberships m ON m.club_id = p_club AND m.person_id = g.ward_person_id
        AND m.valid_to IS NULL AND m.status IN ('active', 'paused')
      WHERE g.guardian_person_id = p_person AND g.status = 'active' AND g.valid_to IS NULL)
    OR EXISTS (SELECT 1 FROM public.employments e
      WHERE e.club_id = p_club AND e.person_id = p_person
        AND e.starts_on <= current_date AND (e.ends_on IS NULL OR e.ends_on >= current_date))
$$;

-- Whether there are forums on other subjects for a club.
CREATE FUNCTION app.forum_club_open(p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.forums f WHERE f.kind = 'product' AND f.subjects_on
    AND (f.reach = 'everyone' OR (f.reach = 'clubs' AND EXISTS (SELECT 1 FROM public.forum_clubs c
      WHERE c.forum_id = f.id AND c.open_to_club_id = p_club))))
$$;

-- Shut out of writing in the forum, or in all of them, now.
CREATE FUNCTION app.forum_shut_out(p_person uuid, p_forum uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.forum_decisions d WHERE d.person_id = p_person
    AND (d.forum_id = p_forum OR d.forum_id IS NULL) AND d.kind = 'shut_out' AND d.ended_at IS NULL
    AND (d.until IS NULL OR d.until > now()))
$$;

-- Moderates the forum now, whoever asks: an adult who is seen, still in the
-- club they are there from, and not shut out. Needs app.lookup = 'forum'.
CREATE FUNCTION app.forum_moderates(p_person uuid, p_forum uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.forum_members m WHERE m.person_id = p_person
    AND m.forum_id = p_forum AND m.moderator AND app.forum_adult(m.person_id)
    AND app.forum_club_open(m.from_club_id) AND app.forum_belongs(m.person_id, m.from_club_id)
    AND NOT app.forum_shut_out(m.person_id, m.forum_id))
$$;
CREATE FUNCTION app.forum_has_moderator(p_forum uuid, p_but uuid[] DEFAULT '{}') RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.forum_members m WHERE m.forum_id = p_forum AND m.moderator
    AND m.person_id <> ALL (array_remove(p_but, NULL)) AND app.forum_moderates(m.person_id, p_forum))
$$;
REVOKE EXECUTE ON FUNCTION app.forum_club_open(uuid), app.forum_shut_out(uuid, uuid),
  app.forum_moderates(uuid, uuid), app.forum_has_moderator(uuid, uuid[]) FROM PUBLIC;

-- The clubs the acting person writes from: in a forum on another subject, the
-- one they are a member from.
CREATE OR REPLACE FUNCTION app.forum_clubs_of_mine(p_forum uuid) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_forum record;
BEGIN
  SELECT f.kind, f.reach INTO v_forum FROM public.forums f WHERE f.id = p_forum;
  IF v_forum.kind = 'subject' THEN
    RETURN ARRAY(SELECT m.from_club_id FROM public.forum_members m WHERE m.forum_id = p_forum
      AND m.person_id = app.current_person_id() AND m.from_club_id = ANY (app.subject_clubs()));
  END IF;
  IF v_forum.reach = 'everyone' THEN
    RETURN app.related_club_ids();
  END IF;
  RETURN ARRAY(SELECT m FROM unnest(app.related_club_ids()) m WHERE EXISTS (SELECT 1
    FROM public.forum_clubs c WHERE c.forum_id = p_forum AND c.open_to_club_id = m));
END
$$;

-- The acting person's clubs with forums on other subjects. None: there are no
-- such forums for them (also under 18, or without a birth date).
CREATE FUNCTION app.subject_clubs() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_product uuid;
BEGIN
  SELECT f.id INTO v_product FROM public.forums f
  WHERE f.kind = 'product' AND f.subjects_on AND f.reach <> 'nobody';
  IF NOT FOUND OR app.current_person_id() IS NULL OR NOT app.forum_adult(app.current_person_id()) THEN
    RETURN '{}';
  END IF;
  RETURN app.forum_clubs_of_mine(v_product);
END
$$;

CREATE OR REPLACE FUNCTION app.readable_forums() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_here uuid := app.setting('app.forum')::uuid;
  v_product record;
  v_clubs uuid[];
BEGIN
  IF v_me IS NULL OR NOT app.forum_adult(v_me) THEN
    RETURN '{}';
  END IF;
  SELECT f.id, f.reach, f.subjects_on INTO v_product FROM public.forums f WHERE f.kind = 'product';
  IF v_product.reach = 'nobody' THEN
    RETURN '{}';
  END IF;
  IF v_product.reach = 'everyone' AND (v_here IS NULL OR NOT v_product.subjects_on) THEN
    RETURN ARRAY[v_product.id];
  END IF;
  v_clubs := app.forum_clubs_of_mine(v_product.id);
  IF cardinality(v_clubs) = 0 THEN
    RETURN CASE WHEN v_product.reach = 'everyone' THEN ARRAY[v_product.id] ELSE '{}'::uuid[] END;
  END IF;
  IF v_here IS NULL OR NOT v_product.subjects_on THEN
    RETURN ARRAY[v_product.id];
  END IF;
  -- The one that the request is about: open, or one's own. Never all of them.
  RETURN v_product.id || ARRAY(SELECT f.id FROM public.forums f WHERE f.id = v_here AND f.kind = 'subject'
    AND ((f.entry = 'open' AND f.opened_at IS NOT NULL) OR EXISTS (SELECT 1 FROM public.forum_members m
      WHERE m.person_id = v_me AND m.forum_id = f.id AND m.from_club_id = ANY (v_clubs))));
END
$$;

-- The forums the acting person moderates: their queue, requests and members, and no other's (R7).
CREATE FUNCTION app.moderated_forums() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
BEGIN
  -- Most moderate none: nothing more is read for them.
  IF v_me IS NULL OR NOT EXISTS (SELECT 1 FROM public.forum_members m
      WHERE m.person_id = v_me AND m.moderator) THEN
    RETURN '{}';
  END IF;
  RETURN ARRAY(SELECT m.forum_id FROM public.forum_members m WHERE m.person_id = v_me AND m.moderator
    AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[])
    AND NOT app.forum_shut_out(v_me, m.forum_id));
END
$$;

-- The one that the request is about, when they moderate it: for the row-level
-- security, which asks at every reading.
CREATE FUNCTION app.moderates_here() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_here uuid := app.setting('app.forum')::uuid;
BEGIN
  IF v_me IS NULL OR v_here IS NULL OR NOT EXISTS (SELECT 1 FROM public.forum_members m
      WHERE m.person_id = v_me AND m.forum_id = v_here AND m.moderator
        AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[]))
    OR app.forum_shut_out(v_me, v_here) THEN
    RETURN '{}';
  END IF;
  RETURN ARRAY[v_here];
END
$$;

-- What an operator who moderates reads as such: the Laganda forum, and the
-- open one that the request is about.
CREATE FUNCTION app.operator_forums() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_here uuid := app.setting('app.forum')::uuid;
BEGIN
  IF NOT coalesce(app.has_operator_capability('forum'), false) THEN
    RETURN '{}';
  ELSIF v_here IS NULL THEN
    RETURN ARRAY[app.product_forum()];
  END IF;
  RETURN app.product_forum() || ARRAY(SELECT f.id FROM public.forums f WHERE f.id = v_here
    AND f.entry = 'open' AND f.opened_at IS NOT NULL);
END
$$;

-- The clubs of the acting person where they hold `club.forums.start`, by a
-- role in the club or in one of its groups (not one for an occasion).
CREATE FUNCTION app.forum_start_clubs() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_mine uuid[] := app.subject_clubs();
  v_clubs uuid[];
BEGIN
  IF cardinality(v_mine) = 0 THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_clubs := ARRAY(
    SELECT r.club_id FROM public.club_role_assignments r
    WHERE r.person_id = v_me AND r.valid_to IS NULL AND r.club_id = ANY (v_mine) AND EXISTS (
      SELECT 1 FROM public.role_permissions rp WHERE rp.club_id = r.club_id AND rp.role_id = r.role_id
        AND rp.permission = 'club.forums.start')
    UNION
    SELECT gm.club_id FROM public.group_memberships gm
    JOIN public.groups g ON g.club_id = gm.club_id AND g.id = gm.group_id AND g.kind <> 'occasion'
    WHERE gm.person_id = v_me AND gm.valid_to IS NULL AND gm.club_id = ANY (v_mine) AND EXISTS (
      SELECT 1 FROM public.role_permissions rp WHERE rp.club_id = gm.club_id AND rp.role_id = gm.role_id
        AND rp.permission = 'club.forums.start'));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_clubs;
END
$$;

-- What stops the acting person from writing in a forum they read; null: nothing.
CREATE OR REPLACE FUNCTION app.forum_stop(p_forum uuid) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_forum record;
  v_stop text;
BEGIN
  SELECT f.kind, f.opened_at IS NOT NULL AND f.closed_at IS NULL AS open INTO v_forum
  FROM public.forums f WHERE f.id = p_forum;
  PERFORM set_config('app.lookup', 'forum', true);
  v_stop := CASE
    WHEN NOT app.forum_shown(v_me) THEN 'protected'
    WHEN app.forum_shut_out(v_me, p_forum) THEN 'shut_out'
    WHEN v_forum.kind = 'subject' THEN CASE
      WHEN NOT v_forum.open OR NOT app.forum_has_moderator(p_forum) THEN 'closed'
      WHEN cardinality(app.forum_clubs_of_mine(p_forum)) = 0 THEN 'not_member' END
    WHEN cardinality(app.related_club_ids()) = 0 THEN 'no_club'
    WHEN app.forum_moderators() = 0 THEN 'closed'
  END;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_stop;
END
$$;

-- Of the forums on other subjects only the one that the request is about:
-- nothing is written in another.
CREATE OR REPLACE FUNCTION app.writable_forums() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_forum uuid := coalesce(app.setting('app.forum')::uuid, app.product_forum());
BEGIN
  IF v_forum = ANY (app.readable_forums()) AND app.forum_stop(v_forum) IS NULL THEN
    RETURN ARRAY[v_forum];
  END IF;
  RETURN '{}';
END
$$;

-- Whom the worker tells that a post answers them: whoever asked, unless they
-- wrote it, have hidden its author or no longer read the forum.
CREATE OR REPLACE FUNCTION app.forum_answered(p_post uuid) RETURNS TABLE (person_id uuid, thread_id uuid)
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
      AND CASE f.kind WHEN 'product' THEN
        f.reach = 'everyone' OR (f.reach = 'clubs' AND EXISTS (SELECT 1 FROM public.forum_clubs c
          WHERE c.forum_id = f.id AND app.forum_belongs(q.author_person_id, c.open_to_club_id)))
        -- Who has left is told no more, though they may go on reading an open one.
        ELSE EXISTS (SELECT 1 FROM public.forum_members m WHERE m.forum_id = f.id
          AND m.person_id = q.author_person_id AND app.forum_club_open(m.from_club_id)
          AND app.forum_belongs(m.person_id, m.from_club_id)) END;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- Of these people, those who may be told of a forum at all: adults whose name
-- may be seen. For the worker's notices.
CREATE FUNCTION app.forum_told(p_people uuid[]) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_told uuid[];
BEGIN
  IF NOT app.is_system() THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_told := ARRAY(SELECT p FROM unnest(p_people) p WHERE app.forum_adult(p) AND app.forum_shown(p));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_told;
END
$$;
-- Who moderates a forum now, for the worker's notices.
CREATE FUNCTION app.moderators_of_forum(p_forum uuid) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_people uuid[];
BEGIN
  IF NOT app.is_system() THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_people := ARRAY(SELECT m.person_id FROM public.forum_members m WHERE m.forum_id = p_forum
    AND m.moderator AND app.forum_moderates(m.person_id, p_forum));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_people;
END
$$;

-- What the endpoint's policy needs to know, for a forum, a thread or a post:
-- of the acting person, whatever they may read. `seen`: its name and
-- description; `reached`: what is written there; `open`: read by operators.
CREATE OR REPLACE FUNCTION app.forum_facts(p_forum uuid, p_thread uuid, p_post uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_forum uuid := p_forum;
  v_thread uuid := p_thread;
  v_author uuid;
  v_me uuid := app.current_person_id();
  v_row record;
  v_reads boolean;
  v_clubs uuid[];
  v_member boolean;
  v_moderator boolean;
  v_asked boolean;
  v_facts jsonb;
BEGIN
  IF p_post IS NOT NULL THEN
    SELECT p.forum_id, p.thread_id, p.author_person_id INTO v_forum, v_thread, v_author
    FROM public.forum_posts p WHERE p.id = p_post;
  ELSIF p_thread IS NOT NULL THEN
    SELECT p.forum_id, p.author_person_id INTO v_forum, v_author
    FROM public.forum_posts p WHERE p.id = p_thread;
  END IF;
  -- A post in another forum than the address says is not there.
  IF p_forum IS NOT NULL AND v_forum IS DISTINCT FROM p_forum THEN
    RETURN NULL;
  END IF;
  SELECT f.kind, f.entry, f.opened_at IS NOT NULL AS opened INTO v_row
  FROM public.forums f WHERE f.id = v_forum;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_facts := jsonb_build_object('forumId', v_forum, 'threadId', v_thread, 'kind', v_row.kind,
    'birthDate', (SELECT birth_date FROM public.people WHERE id = v_me),
    'mine', coalesce(v_author = v_me, false));
  IF v_row.kind = 'product' THEN
    v_reads := v_forum = ANY (app.readable_forums());
    RETURN v_facts || jsonb_build_object('reached', v_reads, 'seen', v_reads, 'open', true,
      'moderates', false, 'stop', CASE WHEN v_reads THEN app.forum_stop(v_forum) END);
  END IF;
  v_clubs := app.subject_clubs();
  SELECT m.moderator INTO v_moderator FROM public.forum_members m WHERE m.person_id = v_me
    AND m.forum_id = v_forum AND m.from_club_id = ANY (v_clubs);
  v_member := FOUND;
  v_asked := NOT v_member AND EXISTS (SELECT 1 FROM public.forum_namings n WHERE n.person_id = v_me
    AND n.forum_id = v_forum AND n.from_club_id = ANY (v_clubs));
  v_reads := v_member OR (cardinality(v_clubs) > 0 AND v_row.opened AND v_row.entry = 'open');
  RETURN v_facts || jsonb_build_object('reached', v_reads,
    'seen', v_reads OR v_asked OR (cardinality(v_clubs) > 0 AND v_row.opened
      AND (v_row.entry = 'approval' OR app.forum_invited(v_forum))),
    'open', v_row.opened AND v_row.entry = 'open',
    'moderates', v_member AND v_moderator AND NOT app.forum_shut_out(v_me, v_forum),
    'stop', CASE WHEN v_reads THEN app.forum_stop(v_forum) END);
END
$$;

-- A club of the acting person is invited, and they are among those who see it.
CREATE FUNCTION app.forum_invited(p_forum uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.forum_invitations i WHERE i.forum_id = p_forum
    AND i.declined_at IS NULL AND i.invited_club_id = ANY ((SELECT app.forum_start_clubs())::uuid[]))
$$;

-- With nobody to look after it, an operator asks one of its members.
CREATE FUNCTION app.forum_unmoderated(p_forum uuid) RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_answer boolean;
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  v_answer := EXISTS (SELECT 1 FROM public.forums f WHERE f.id = p_forum AND f.kind = 'subject'
    AND f.opened_at IS NOT NULL AND NOT app.forum_has_moderator(f.id));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_answer;
END
$$;

-- The one that the request is about, when it is such a one.
CREATE FUNCTION app.unmoderated_forum() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN app.has_operator_capability('forum') AND app.forum_unmoderated(app.setting('app.forum')::uuid)
    THEN ARRAY[app.setting('app.forum')::uuid] ELSE '{}'::uuid[] END
$$;

-- What waits for the acting moderator, never what is about themselves; each
-- counted to 100 at most. Null without the capability.
CREATE OR REPLACE FUNCTION app.forum_waiting() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_product uuid;
  v_reports integer;
  v_urgent integer;
BEGIN
  IF NOT coalesce(app.has_operator_capability('forum'), false) THEN
    RETURN NULL;
  END IF;
  v_product := app.product_forum();
  -- The urgent are the first; everything is in the indexes.
  SELECT count(*), count(*) FILTER (WHERE n.urgent) INTO v_reports, v_urgent
  FROM (SELECT r.urgent FROM public.forum_reports r
    WHERE r.closed_at IS NULL AND r.to_operators AND r.about_person_id IS DISTINCT FROM v_me
    ORDER BY r.urgent DESC, r.id LIMIT 100) n;
  RETURN jsonb_build_object('reports', v_reports, 'urgent', v_urgent,
    'objections', (SELECT count(*) FROM (SELECT d.id FROM public.forum_decisions d
      WHERE d.objected_at IS NOT NULL AND d.answered_at IS NULL AND d.to_operators
        AND d.person_id IS DISTINCT FROM v_me ORDER BY d.id LIMIT 100) n),
    'answers', (SELECT count(*) FROM (SELECT t.helped_at FROM public.forum_threads t
      WHERE t.forum_id = v_product AND t.helped_post_id IS NOT NULL
        AND coalesce(t.looked_at, t.helped_at) < now() - interval '1 year'
      ORDER BY coalesce(t.looked_at, t.helped_at) LIMIT 100) n),
    'unmoderated', (SELECT count(*) FROM (SELECT f.id FROM public.forums f
      WHERE f.kind = 'subject' AND f.moderators = 0 AND f.opened_at IS NOT NULL
        AND f.closed_at IS NULL LIMIT 100) n));
END
$$;

GRANT EXECUTE ON FUNCTION app.product_forum(), app.forum_thread_kinds(uuid), app.subject_clubs(),
  app.moderated_forums(), app.moderates_here(), app.operator_forums(),
  app.forum_start_clubs(), app.forum_told(uuid[]), app.moderators_of_forum(uuid),
  app.forum_invited(uuid), app.forum_unmoderated(uuid), app.unmoderated_forum() TO laganda_app;
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['forum_members', 'forum_requests', 'forum_namings', 'forum_invitations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY system_access ON public.%I TO laganda_app USING (app.is_system()) WITH CHECK (app.is_system())', t);
    EXECUTE format('CREATE POLICY retention_access ON public.%I TO laganda_retention USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO laganda_app', t);
    EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO laganda_retention', t);
    EXECUTE format('CREATE POLICY own_moderators ON public.%I FOR SELECT TO laganda_app USING (forum_id = ANY ((SELECT app.moderates_here())::uuid[])%s)',
      t, CASE t WHEN 'forum_members' THEN ' AND NOT concealed' ELSE '' END);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['forum_members', 'forum_requests', 'forum_namings'] LOOP
    EXECUTE format('CREATE POLICY own ON public.%I FOR SELECT TO laganda_app USING (person_id = (SELECT app.current_person_id()))', t);
  END LOOP;
END
$$;
CREATE POLICY moderators ON public.forum_members FOR SELECT TO laganda_app
  USING (NOT concealed AND forum_id = ANY ((SELECT app.unmoderated_forum())::uuid[]));

-- A forum's own moderators change and close it, and delete it while only they
-- have written there. What an operator has closed stays as it is.
CREATE POLICY own_moderators ON public.forums FOR UPDATE TO laganda_app
  USING (id = ANY ((SELECT app.moderates_here())::uuid[]) AND NOT closed_by_operator)
  WITH CHECK (kind = 'subject' AND id = ANY ((SELECT app.moderates_here())::uuid[]) AND NOT closed_by_operator);
CREATE FUNCTION app.forum_only_mine(p_forum uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.forum_threads t JOIN public.forum_posts p ON p.thread_id = t.id
    WHERE t.forum_id = p_forum AND p.deleted_at IS NULL
      AND p.author_person_id IS DISTINCT FROM app.current_person_id())
$$;
-- Whether anybody has written there: then the way in is not opened wider.
CREATE FUNCTION app.forum_written(p_forum uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.forum_threads t WHERE t.forum_id = p_forum)
$$;
CREATE FUNCTION app.forums_only_mine() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT f FROM unnest(app.moderates_here()) f WHERE app.forum_only_mine(f))
$$;
GRANT EXECUTE ON FUNCTION app.forum_only_mine(uuid), app.forums_only_mine(), app.forum_written(uuid) TO laganda_app;
CREATE POLICY own_moderators_delete ON public.forums FOR DELETE TO laganda_app
  USING (kind = 'subject' AND id = ANY ((SELECT app.forums_only_mine())::uuid[]));

DROP POLICY writers ON public.forum_threads;
CREATE POLICY writers ON public.forum_threads FOR INSERT TO laganda_app
  WITH CHECK (kind = ANY (app.forum_thread_kinds(forum_id))
    AND forum_id = ANY ((SELECT app.writable_forums())::uuid[]));
CREATE POLICY own_moderators ON public.forum_threads FOR UPDATE TO laganda_app
  USING (forum_id = ANY ((SELECT app.moderates_here())::uuid[]));
CREATE FUNCTION app.forum_post_hidden() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.hidden_by_operator := NEW.hidden_at IS NOT NULL AND coalesce(app.current_actor_kind() = 'operator', false);
  RETURN NEW;
END
$$;
CREATE TRIGGER forum_post_hidden BEFORE UPDATE OF hidden_at ON public.forum_posts
  FOR EACH ROW EXECUTE FUNCTION app.forum_post_hidden();
CREATE POLICY own_moderators ON public.forum_posts FOR UPDATE TO laganda_app
  USING (forum_id = ANY ((SELECT app.moderates_here())::uuid[])
    AND author_person_id IS DISTINCT FROM (SELECT app.current_person_id())
    AND NOT hidden_by_operator)
  WITH CHECK (forum_id = ANY ((SELECT app.moderates_here())::uuid[]));
CREATE POLICY own_moderators ON public.forum_reports FOR SELECT TO laganda_app
  USING (forum_id = ANY ((SELECT app.moderates_here())::uuid[])
    AND about_person_id IS DISTINCT FROM (SELECT app.current_person_id()));
CREATE POLICY own_moderators_close ON public.forum_reports FOR UPDATE TO laganda_app
  USING (forum_id = ANY ((SELECT app.moderates_here())::uuid[])
    AND about_person_id IS DISTINCT FROM (SELECT app.current_person_id()))
  WITH CHECK (forum_id = ANY ((SELECT app.moderates_here())::uuid[])
    AND closed_by_person_id = (SELECT app.current_person_id()));
CREATE POLICY own_moderators ON public.forum_decisions FOR SELECT TO laganda_app
  USING (forum_id = ANY ((SELECT app.moderates_here())::uuid[])
    AND person_id IS DISTINCT FROM (SELECT app.current_person_id()));
CREATE POLICY own_moderators_decide ON public.forum_decisions FOR INSERT TO laganda_app
  WITH CHECK (forum_id = ANY ((SELECT app.moderates_here())::uuid[])
    AND person_id IS DISTINCT FROM (SELECT app.current_person_id())
    AND made_by_person_id = (SELECT app.current_person_id()) AND NOT by_operator);
CREATE POLICY own_moderators_answer ON public.forum_decisions FOR UPDATE TO laganda_app
  USING (forum_id = ANY ((SELECT app.moderates_here())::uuid[]) AND NOT by_operator
    AND person_id IS DISTINCT FROM (SELECT app.current_person_id()));

-- The operators: the Laganda forum as before, the open forums, and of the others
-- what has come to them. They still see every forum's own row.
-- app.operator_forums() is empty without the capability; it is only asked for
-- again where that does not answer.
ALTER POLICY moderators ON public.forum_threads
  USING (forum_id = ANY ((SELECT app.operator_forums())::uuid[])
    OR ((SELECT app.has_operator_capability('forum')) AND EXISTS (
      SELECT 1 FROM public.forum_posts p WHERE p.id = forum_threads.id AND p.for_operators)))
  WITH CHECK (forum_id = ANY ((SELECT app.operator_forums())::uuid[])
    OR ((SELECT app.has_operator_capability('forum')) AND EXISTS (
      SELECT 1 FROM public.forum_posts p WHERE p.id = forum_threads.id AND p.for_operators)));
ALTER POLICY moderators_read ON public.forum_posts
  USING (forum_id = ANY ((SELECT app.operator_forums())::uuid[])
    OR (for_operators AND (SELECT app.has_operator_capability('forum'))));
ALTER POLICY moderators_insert ON public.forum_posts
  WITH CHECK ((SELECT app.has_operator_capability('forum')) AND by_operator
    AND forum_id = (SELECT app.product_forum()));
ALTER POLICY moderators_update ON public.forum_posts
  USING (author_person_id IS DISTINCT FROM (SELECT app.current_person_id())
    AND (forum_id = ANY ((SELECT app.operator_forums())::uuid[])
      OR (for_operators AND (SELECT app.has_operator_capability('forum')))));
ALTER POLICY moderators_read ON public.forum_pictures
  USING (post_id IS NOT NULL AND (forum_id = ANY ((SELECT app.operator_forums())::uuid[])
    OR ((SELECT app.has_operator_capability('forum')) AND EXISTS (
      SELECT 1 FROM public.forum_posts p WHERE p.id = forum_pictures.post_id AND p.for_operators))));
ALTER POLICY moderators ON public.forum_reports
  USING ((SELECT app.has_operator_capability('forum')) AND to_operators
    AND about_person_id IS DISTINCT FROM (SELECT app.current_person_id()));
ALTER POLICY moderators ON public.forum_decisions
  USING ((SELECT app.has_operator_capability('forum')) AND to_operators
    AND person_id IS DISTINCT FROM (SELECT app.current_person_id()));
--> statement-breakpoint

-- --- Whom a report or an objection is for ----------------------------------------------------------

CREATE FUNCTION app.show_forum_posts_to_operators(p_posts uuid[]) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.forum_posts SET for_operators = true WHERE id = ANY (p_posts) AND NOT for_operators
$$;
REVOKE EXECUTE ON FUNCTION app.show_forum_posts_to_operators(uuid[]) FROM PUBLIC;

-- A report about a child or about a moderator goes to the operators at once, and
-- so does everything where nobody else can look at it. The rest comes to them
-- after three days (app.raise_forum_waiting).
CREATE FUNCTION app.route_forum_report() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NEW.forum_id = app.product_forum() THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  NEW.to_operators := NEW.ground = 'child'
    OR EXISTS (SELECT 1 FROM public.forum_members m WHERE m.forum_id = NEW.forum_id
      AND m.person_id = NEW.about_person_id AND m.moderator)
    OR NOT app.forum_has_moderator(NEW.forum_id, ARRAY[NEW.about_person_id]);
  PERFORM set_config('app.lookup', v_lookup, true);
  IF NEW.to_operators THEN
    PERFORM app.show_forum_posts_to_operators(ARRAY[NEW.post_id]);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER route_forum_report BEFORE INSERT ON public.forum_reports
  FOR EACH ROW EXECUTE FUNCTION app.route_forum_report();

CREATE FUNCTION app.route_forum_decision() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NEW.forum_id IS NULL OR NEW.forum_id = app.product_forum() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.by_operator := coalesce(app.current_actor_kind() = 'operator', false);
    NEW.to_operators := NEW.by_operator;
    IF NEW.to_operators THEN
      PERFORM app.show_forum_posts_to_operators(ARRAY[NEW.post_id]);
    END IF;
    RETURN NEW;
  END IF;
  -- An objection: another moderator answers, else an operator.
  PERFORM set_config('app.lookup', 'forum', true);
  NEW.to_operators := NEW.to_operators
    OR NOT app.forum_has_moderator(NEW.forum_id, ARRAY[NEW.made_by_person_id, NEW.person_id]);
  PERFORM set_config('app.lookup', v_lookup, true);
  IF NEW.to_operators THEN
    PERFORM app.show_forum_posts_to_operators(ARRAY[NEW.post_id]);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER route_forum_decision BEFORE INSERT ON public.forum_decisions
  FOR EACH ROW EXECUTE FUNCTION app.route_forum_decision();
CREATE TRIGGER route_forum_objection BEFORE UPDATE OF objected_at ON public.forum_decisions
  FOR EACH ROW WHEN (OLD.objected_at IS NULL AND NEW.objected_at IS NOT NULL)
  EXECUTE FUNCTION app.route_forum_decision();

-- Whoever is shut out of writing moderates nothing there.
CREATE FUNCTION app.forum_shut_out_moderator() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.forum_members SET moderator = false
  WHERE person_id = NEW.person_id AND moderator AND (NEW.forum_id IS NULL OR forum_id = NEW.forum_id);
  RETURN NULL;
END
$$;
CREATE TRIGGER forum_shut_out_moderator AFTER INSERT ON public.forum_decisions
  FOR EACH ROW WHEN (NEW.kind = 'shut_out') EXECUTE FUNCTION app.forum_shut_out_moderator();

-- What has waited three days, or that nobody is left to look at, comes to the
-- operators: answers with the forums it is in. Only what waits is read.
CREATE FUNCTION app.raise_forum_waiting(p_limit integer) RETURNS TABLE (forum_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  RETURN QUERY
    WITH reports AS (UPDATE public.forum_reports r SET to_operators = true WHERE r.id IN (
        SELECT w.id FROM public.forum_reports w WHERE w.closed_at IS NULL AND NOT w.to_operators
          AND (w.created_at < now() - interval '3 days'
            OR NOT app.forum_has_moderator(w.forum_id, ARRAY[w.about_person_id]))
        ORDER BY w.id LIMIT p_limit) RETURNING r.forum_id AS id, r.post_id),
    objections AS (UPDATE public.forum_decisions d SET to_operators = true WHERE d.id IN (
        SELECT w.id FROM public.forum_decisions w
        WHERE w.objected_at IS NOT NULL AND w.answered_at IS NULL AND NOT w.to_operators
          AND (w.objected_at < now() - interval '3 days'
            OR NOT app.forum_has_moderator(w.forum_id, ARRAY[w.made_by_person_id, w.person_id]))
        ORDER BY w.id LIMIT p_limit) RETURNING d.forum_id AS id, d.post_id),
    raised AS (SELECT * FROM reports UNION ALL SELECT * FROM objections),
    posts AS (UPDATE public.forum_posts p SET for_operators = true
      WHERE p.id IN (SELECT r.post_id FROM raised r) AND NOT p.for_operators)
    SELECT DISTINCT r.id FROM raised r;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
REVOKE EXECUTE ON FUNCTION app.raise_forum_waiting(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.raise_forum_waiting(integer) TO laganda_app;
--> statement-breakpoint

-- --- Members: numbers, protection and who no longer belongs ---------------------------------------------

CREATE FUNCTION app.count_forum_members() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_members integer := CASE WHEN TG_OP <> 'DELETE' AND NOT NEW.concealed THEN 1 ELSE 0 END
    - CASE WHEN TG_OP <> 'INSERT' AND NOT OLD.concealed THEN 1 ELSE 0 END;
  v_moderators integer := CASE WHEN TG_OP <> 'DELETE' AND NEW.moderator THEN 1 ELSE 0 END
    - CASE WHEN TG_OP <> 'INSERT' AND OLD.moderator THEN 1 ELSE 0 END;
  v_forum uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.forum_id ELSE NEW.forum_id END;
BEGIN
  IF v_members = 0 AND v_moderators = 0 THEN
    RETURN NULL;
  END IF;
  UPDATE public.forums SET members = greatest(members + v_members, 0),
    moderators = greatest(moderators + v_moderators, 0)
  WHERE id = v_forum;
  -- However a moderator goes, those who are left are asked to name another.
  IF FOUND AND v_moderators < 0 THEN
    INSERT INTO outbox.events (type, payload, idempotency_key)
    VALUES ('forum.moderator.left', jsonb_build_object('forumId', v_forum),
      'forum.moderator.left:' || uuidv7());
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER count_forum_members AFTER INSERT OR DELETE OR UPDATE OF concealed, moderator ON public.forum_members
  FOR EACH ROW EXECUTE FUNCTION app.count_forum_members();

-- A person's protection as it is now: hidden, they are in no list and in no
-- number from this moment, moderate nothing and have asked for nothing.
CREATE FUNCTION app.refresh_forum_protection(p_person uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_shown boolean;
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  v_shown := app.forum_shown(p_person);
  PERFORM set_config('app.lookup', v_lookup, true);
  UPDATE public.forum_members SET concealed = NOT v_shown, moderator = moderator AND v_shown
  WHERE person_id = p_person AND concealed = v_shown;
  IF NOT v_shown THEN
    DELETE FROM public.forum_requests WHERE person_id = p_person;
    DELETE FROM public.forum_namings WHERE person_id = p_person;
  END IF;
END
$$;
CREATE FUNCTION app.forum_protection_changed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM app.refresh_forum_protection(CASE TG_TABLE_NAME WHEN 'people' THEN to_jsonb(NEW) ->> 'id'
    ELSE to_jsonb(NEW) ->> 'person_id' END::uuid);
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION app.refresh_forum_protection(uuid) FROM PUBLIC;
CREATE TRIGGER forum_protection_changed AFTER UPDATE OF protected_identity ON public.people
  FOR EACH ROW WHEN (OLD.protected_identity IS DISTINCT FROM NEW.protected_identity)
  EXECUTE FUNCTION app.forum_protection_changed();
CREATE TRIGGER forum_protection_changed AFTER UPDATE OF protected_identity_club ON public.club_profiles
  FOR EACH ROW WHEN (OLD.protected_identity_club IS DISTINCT FROM NEW.protected_identity_club)
  EXECUTE FUNCTION app.forum_protection_changed();
CREATE TRIGGER forum_protection_from_start AFTER INSERT ON public.club_profiles
  FOR EACH ROW WHEN (NEW.protected_identity_club) EXECUTE FUNCTION app.forum_protection_changed();

-- Memberships, requests and namings of those who no longer belong to the club
-- they are there from: nightly and in turns. Answers where to go on; null: done.
CREATE FUNCTION app.end_forum_memberships(p_after uuid, p_limit integer,
    OUT next_id uuid, OUT ended integer)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ids uuid[];
BEGIN
  ended := 0;
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_ids := ARRAY(SELECT m.id FROM public.forum_members m
    WHERE p_after IS NULL OR m.id > p_after ORDER BY m.id LIMIT p_limit);
  -- Most are members of the club themselves: asked once for all of them.
  WITH others AS MATERIALIZED (SELECT f.id, f.person_id, f.from_club_id FROM public.forum_members f
      LEFT JOIN public.club_memberships c ON c.club_id = f.from_club_id AND c.person_id = f.person_id
        AND c.valid_to IS NULL AND c.status IN ('active', 'paused')
      WHERE f.id = ANY (v_ids) AND c.id IS NULL),
  gone AS (DELETE FROM public.forum_members m USING others o
    WHERE m.id = o.id AND NOT app.forum_belongs(o.person_id, o.from_club_id) RETURNING m.id)
  SELECT count(*) INTO ended FROM gone;
  IF p_after IS NULL THEN
    DELETE FROM public.forum_requests r WHERE NOT app.forum_belongs(r.person_id, r.from_club_id);
    DELETE FROM public.forum_namings n WHERE NOT app.forum_belongs(n.person_id, n.from_club_id);
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  IF cardinality(v_ids) = p_limit THEN
    next_id := v_ids[p_limit];
  END IF;
END
$$;
REVOKE EXECUTE ON FUNCTION app.end_forum_memberships(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.end_forum_memberships(uuid, integer) TO laganda_app;
--> statement-breakpoint

-- --- Starting, naming, joining and inviting -------------------------------------------------------------------

-- Each answers with what happened, for the API to say: 'ok', or why not.
-- 'not_found' wherever the caller is not to know more.

-- How many that are not closed the caller moderates: five at most when they start or open one.
CREATE FUNCTION app.forums_i_moderate() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::int FROM public.forum_members m JOIN public.forums f ON f.id = m.forum_id
  WHERE m.person_id = app.current_person_id() AND m.moderator AND f.closed_at IS NULL
$$;
CREATE FUNCTION app.start_forum(p_id uuid, p_club uuid, p_forum jsonb) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_shown boolean;
BEGIN
  IF NOT (p_club = ANY (app.forum_start_clubs())) THEN
    RETURN 'not_found';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_shown := app.forum_shown(v_me);
  PERFORM set_config('app.lookup', v_lookup, true);
  IF NOT v_shown THEN
    RETURN 'protected';
  END IF;
  IF app.forum_shut_out(v_me, NULL) THEN
    RETURN 'shut_out';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('forum:' || v_me, 0));
  IF app.forums_i_moderate() >= 5 THEN
    RETURN 'too_many';
  END IF;
  INSERT INTO public.forums (id, kind, name, description, activity, district, entry)
  VALUES (p_id, 'subject', p_forum ->> 'name', p_forum ->> 'description', p_forum ->> 'activity',
    p_forum ->> 'district', p_forum ->> 'entry');
  INSERT INTO public.forum_members (forum_id, person_id, from_club_id, moderator)
  VALUES (p_id, v_me, p_club, true);
  RETURN 'ok';
END
$$;

-- Adults of a club whom the acting person sees there and may ask to moderate:
-- those of their own groups, or everyone for who reads the members. Nobody with
-- a protected identity, whoever asks. `p_person`: only whether it is one of them.
CREATE FUNCTION app.forum_moderators_to_ask(p_club uuid, p_name text, p_person uuid, p_limit integer)
  RETURNS SETOF uuid
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_like text := '%' || replace(replace(replace(lower(p_name), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_groups uuid[];
BEGIN
  IF NOT (p_club = ANY (app.subject_clubs())) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  IF app.holds_permission(p_club, 'club.members.read') THEN
    RETURN QUERY
      SELECT p.id FROM public.people p JOIN public.club_profiles cp ON cp.person_id = p.id AND cp.club_id = p_club
      WHERE (p_person IS NULL OR p.id = p_person) AND p.id <> v_me
        AND (p_name IS NULL OR lower(p.given_name || ' ' || p.family_name) LIKE v_like)
        AND app.forum_adult(p.id) AND app.forum_shown(p.id) AND app.forum_belongs(p.id, p_club)
      ORDER BY lower(p.given_name || ' ' || p.family_name), p.id LIMIT p_limit;
  ELSE
    v_groups := ARRAY(SELECT gm.group_id FROM public.group_memberships gm
        WHERE gm.club_id = p_club AND gm.person_id = v_me AND gm.valid_to IS NULL
      UNION SELECT o.group_id FROM public.group_owners o
        WHERE o.club_id = p_club AND o.person_id = v_me AND o.valid_to IS NULL);
    RETURN QUERY
      SELECT p.id FROM public.people p WHERE p.id IN (
          SELECT gm.person_id FROM public.group_memberships gm
          JOIN public.groups g ON g.club_id = gm.club_id AND g.id = gm.group_id
            AND g.kind <> 'occasion' AND g.archived_at IS NULL
          WHERE gm.club_id = p_club AND gm.group_id = ANY (v_groups) AND gm.valid_to IS NULL
            AND (p_person IS NULL OR gm.person_id = p_person))
        AND p.id <> v_me AND (p_name IS NULL OR lower(p.given_name || ' ' || p.family_name) LIKE v_like)
        AND app.forum_adult(p.id) AND app.forum_shown(p.id) AND app.forum_belongs(p.id, p_club)
      ORDER BY lower(p.given_name || ' ' || p.family_name), p.id LIMIT p_limit;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- Asks an adult of the moderator's club, or a member; an operator asks a member
-- of a forum that nobody looks after. `id`: the naming.
CREATE FUNCTION app.name_forum_moderator(p_forum uuid, p_club uuid, p_person uuid, p_member uuid,
    OUT result text, OUT id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_person uuid;
  v_club uuid := p_club;
  v_may boolean;
BEGIN
  IF NOT (p_forum = ANY (app.moderated_forums())
      OR (p_member IS NOT NULL AND app.current_actor_kind() = 'operator'
        AND coalesce(app.has_operator_capability('forum'), false) AND app.forum_unmoderated(p_forum))) THEN
    result := 'not_found';
    RETURN;
  END IF;
  PERFORM 1 FROM public.forums f WHERE f.id = p_forum FOR UPDATE;
  IF p_member IS NOT NULL THEN
    SELECT m.person_id, m.from_club_id INTO v_person, v_club FROM public.forum_members m
    WHERE m.id = p_member AND m.forum_id = p_forum AND NOT m.concealed;
  ELSE
    SELECT a INTO v_person FROM app.forum_moderators_to_ask(p_club, NULL, p_person, 1) a;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_may := v_person IS NOT NULL AND v_person <> app.current_person_id() AND app.forum_adult(v_person)
    AND app.forum_shown(v_person) AND app.forum_belongs(v_person, v_club)
    AND NOT app.forum_shut_out(v_person, p_forum);
  PERFORM set_config('app.lookup', v_lookup, true);
  IF NOT v_may THEN
    result := 'person_unknown';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.forum_members m WHERE m.forum_id = p_forum
      AND m.person_id = v_person AND m.moderator)
    OR EXISTS (SELECT 1 FROM public.forum_namings n WHERE n.forum_id = p_forum AND n.person_id = v_person) THEN
    result := 'already';
    RETURN;
  END IF;
  IF (SELECT count(*) FROM public.forum_namings n WHERE n.forum_id = p_forum) >= 5
    OR (SELECT count(*) FROM public.forum_members m WHERE m.forum_id = p_forum AND m.moderator) >= 10 THEN
    result := 'too_many';
    RETURN;
  END IF;
  INSERT INTO public.forum_namings AS n (forum_id, person_id, from_club_id)
  VALUES (p_forum, v_person, v_club) RETURNING n.id INTO id;
  result := 'ok';
END
$$;

-- The one who is asked says yes or no. The second moderator opens the forum.
CREATE FUNCTION app.answer_forum_naming(p_forum uuid, p_accept boolean) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_club uuid;
  v_shown boolean;
BEGIN
  PERFORM 1 FROM public.forums f WHERE f.id = p_forum FOR UPDATE;
  DELETE FROM public.forum_namings n WHERE n.forum_id = p_forum AND n.person_id = v_me
    AND n.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[]) RETURNING n.from_club_id INTO v_club;
  IF v_club IS NULL THEN
    RETURN 'not_found';
  END IF;
  IF NOT p_accept THEN
    RETURN 'ok';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_shown := app.forum_shown(v_me);
  PERFORM set_config('app.lookup', v_lookup, true);
  IF NOT v_shown THEN
    RETURN 'protected';
  END IF;
  INSERT INTO public.forum_members (forum_id, person_id, from_club_id, moderator)
  VALUES (p_forum, v_me, v_club, true)
  -- From the club they were asked in, should they have left the other since.
  ON CONFLICT (person_id, forum_id) DO UPDATE SET moderator = true, from_club_id = excluded.from_club_id;
  DELETE FROM public.forum_requests WHERE forum_id = p_forum AND person_id = v_me;
  UPDATE public.forums SET opened_at = now() WHERE id = p_forum AND opened_at IS NULL AND moderators >= 2;
  RETURN 'ok';
END
$$;

-- Takes back the question to somebody who has not answered.
CREATE FUNCTION app.withdraw_forum_naming(p_forum uuid, p_naming uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.forum_namings WHERE id = p_naming AND forum_id = p_forum
    AND p_forum = ANY (app.moderated_forums());
  RETURN FOUND;
END
$$;

-- No longer moderates, and stays a member.
CREATE FUNCTION app.step_down_from_forum(p_forum uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.forum_members SET moderator = false
  WHERE forum_id = p_forum AND person_id = app.current_person_id() AND moderator;
  RETURN FOUND;
END
$$;

-- 'member': joined, by an open forum or their club's invitation. 'asked': the
-- moderators read the request.
CREATE FUNCTION app.join_forum(p_forum uuid, p_club uuid) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_facts jsonb := app.forum_facts(p_forum, NULL, NULL);
  v_forum record;
  v_shown boolean;
  v_in boolean;
BEGIN
  IF NOT coalesce((v_facts ->> 'seen')::boolean, false) OR v_facts ->> 'kind' <> 'subject' THEN
    RETURN 'not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('forum:' || v_me, 0));
  IF EXISTS (SELECT 1 FROM public.forum_members m WHERE m.forum_id = p_forum AND m.person_id = v_me
      AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[])) THEN
    RETURN 'member';
  END IF;
  SELECT f.entry, f.opened_at IS NOT NULL AND f.closed_at IS NULL AS open INTO v_forum
  FROM public.forums f WHERE f.id = p_forum;
  IF NOT v_forum.open THEN
    RETURN 'closed';
  END IF;
  IF NOT (p_club = ANY (app.subject_clubs())) THEN
    RETURN 'club_unknown';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_shown := app.forum_shown(v_me);
  PERFORM set_config('app.lookup', v_lookup, true);
  IF NOT v_shown THEN
    RETURN 'protected';
  END IF;
  IF EXISTS (SELECT 1 FROM public.forum_decisions d WHERE d.person_id = v_me AND d.forum_id = p_forum
      AND d.kind = 'removed' AND d.ended_at IS NULL) THEN
    RETURN 'taken_away';
  END IF;
  -- So many at most, that one's own list never grows without end.
  IF (SELECT count(*) FROM public.forum_members m WHERE m.person_id = v_me) >= 100 THEN
    RETURN 'too_many';
  END IF;
  v_in := v_forum.entry = 'open' OR EXISTS (SELECT 1 FROM public.forum_invitations i
    WHERE i.forum_id = p_forum AND i.invited_club_id = p_club AND i.declined_at IS NULL
      AND p_club = ANY (app.forum_start_clubs()));
  IF v_in THEN
    INSERT INTO public.forum_members (forum_id, person_id, from_club_id) VALUES (p_forum, v_me, p_club)
    -- A membership from a club they have left since: from this one now.
    ON CONFLICT (person_id, forum_id) DO UPDATE SET from_club_id = excluded.from_club_id, moderator = false;
    DELETE FROM public.forum_requests WHERE forum_id = p_forum AND person_id = v_me;
    RETURN 'member';
  END IF;
  IF v_forum.entry <> 'approval' THEN
    RETURN 'club_unknown';
  END IF;
  IF EXISTS (SELECT 1 FROM public.forum_requests r WHERE r.forum_id = p_forum AND r.person_id = v_me
      AND r.refused_at IS NOT NULL) THEN
    RETURN 'refused';
  END IF;
  INSERT INTO public.forum_requests (forum_id, person_id, from_club_id) VALUES (p_forum, v_me, p_club)
  ON CONFLICT (person_id, forum_id) DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'asked' ELSE 'asked_before' END;
END
$$;

-- Leaves, or takes a waiting request back. A refusal stays for its time.
CREATE FUNCTION app.leave_forum(p_forum uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_left boolean;
BEGIN
  DELETE FROM public.forum_members WHERE forum_id = p_forum AND person_id = app.current_person_id();
  v_left := FOUND;
  DELETE FROM public.forum_requests WHERE forum_id = p_forum AND person_id = app.current_person_id()
    AND refused_at IS NULL;
  RETURN v_left OR FOUND;
END
$$;

-- `id`: the new member.
CREATE FUNCTION app.answer_forum_request(p_forum uuid, p_request uuid, p_let_in boolean,
    OUT result text, OUT id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_request record;
  v_may boolean;
BEGIN
  IF NOT (p_forum = ANY (app.moderated_forums())) THEN
    result := 'not_found';
    RETURN;
  END IF;
  SELECT r.person_id, r.from_club_id INTO v_request FROM public.forum_requests r
  WHERE r.id = p_request AND r.forum_id = p_forum AND r.refused_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    result := 'not_found';
    RETURN;
  END IF;
  IF NOT p_let_in THEN
    UPDATE public.forum_requests r SET refused_at = now() WHERE r.id = p_request;
    result := 'ok';
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_may := app.forum_adult(v_request.person_id) AND app.forum_shown(v_request.person_id)
    AND app.forum_club_open(v_request.from_club_id)
    AND app.forum_belongs(v_request.person_id, v_request.from_club_id);
  PERFORM set_config('app.lookup', v_lookup, true);
  DELETE FROM public.forum_requests r WHERE r.id = p_request;
  IF NOT v_may THEN
    result := 'gone';
    RETURN;
  END IF;
  INSERT INTO public.forum_members AS m (forum_id, person_id, from_club_id)
  VALUES (p_forum, v_request.person_id, v_request.from_club_id)
  ON CONFLICT (person_id, forum_id) DO UPDATE SET from_club_id = excluded.from_club_id
  RETURNING m.id INTO id;
  result := 'ok';
END
$$;

-- Takes a member away, as a decision that they read and may object to. A
-- moderator steps down themselves, or is shut out by an operator.
CREATE FUNCTION app.take_away_from_forum(p_forum uuid, p_member uuid, p_decision uuid, p_ground text,
    p_reason text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_member record;
BEGIN
  IF NOT (p_forum = ANY (app.moderated_forums())) THEN
    RETURN 'not_found';
  END IF;
  SELECT m.person_id, m.from_club_id, m.moderator INTO v_member FROM public.forum_members m
  WHERE m.id = p_member AND m.forum_id = p_forum AND NOT m.concealed FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_member.moderator THEN
    RETURN 'moderator';
  END IF;
  DELETE FROM public.forum_members WHERE id = p_member;
  INSERT INTO public.forum_decisions (id, forum_id, kind, person_id, from_club_id, ground, reason, made_by_person_id)
  VALUES (p_decision, p_forum, 'removed', v_member.person_id, v_member.from_club_id, p_ground, p_reason,
    app.current_person_id());
  RETURN 'ok';
END
$$;
-- Taken back: a member again, where they still belong to the club.
CREATE FUNCTION app.restore_forum_member(p_decision uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  INSERT INTO public.forum_members (forum_id, person_id, from_club_id)
  SELECT d.forum_id, d.person_id, d.from_club_id FROM public.forum_decisions d
  WHERE d.id = p_decision AND d.kind = 'removed' AND d.ended_at IS NOT NULL
    AND d.person_id IS NOT NULL AND d.from_club_id IS NOT NULL
    AND (d.forum_id = ANY (app.moderated_forums()) OR (d.to_operators AND app.has_operator_capability('forum')))
    AND app.forum_shown(d.person_id) AND app.forum_belongs(d.person_id, d.from_club_id)
  ON CONFLICT (person_id, forum_id) DO NOTHING;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- A club that is in "Föreningar i närheten" or "Hitta en förening", and that
-- has the forums. Needs app.lookup = 'forum'.
CREATE FUNCTION app.forum_club_to_invite(p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.clubs c WHERE c.id = p_club AND c.status = 'active'
      AND c.access_state <> 'suspended' AND (c.join_policy <> 'invite_only' OR EXISTS (
        SELECT 1 FROM public.club_nearby_activities n WHERE n.club_id = c.id AND n.found)))
    AND app.forum_club_open(p_club)
$$;
REVOKE EXECUTE ON FUNCTION app.forum_club_to_invite(uuid) FROM PUBLIC;

-- Clubs to invite by a part of their name, with what they were asked before.
CREATE FUNCTION app.forum_clubs_to_invite(p_forum uuid, p_name text, p_limit integer)
  RETURNS TABLE (id uuid, name text, town text, state text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_like text := '%' || replace(replace(replace(lower(p_name), '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
  IF NOT (p_forum = ANY (app.moderated_forums())) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  RETURN QUERY
    SELECT c.id, c.name, c.address ->> 'city',
      (SELECT CASE WHEN i.declined_at IS NULL THEN 'invited' ELSE 'declined' END
        FROM public.forum_invitations i WHERE i.forum_id = p_forum AND i.invited_club_id = c.id)
    FROM public.clubs c WHERE lower(c.name) LIKE v_like AND app.forum_club_to_invite(c.id)
    ORDER BY lower(c.name), c.id LIMIT p_limit;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

CREATE FUNCTION app.invite_club_to_forum(p_forum uuid, p_club uuid, OUT result text, OUT id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_mine uuid[] := app.moderated_forums();
  v_may boolean;
  v_declined timestamptz;
BEGIN
  IF NOT (p_forum = ANY (v_mine)) THEN
    result := 'not_found';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.forums f WHERE f.id = p_forum AND f.opened_at IS NOT NULL
      AND f.closed_at IS NULL) THEN
    result := 'closed';
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_may := app.forum_club_to_invite(p_club);
  PERFORM set_config('app.lookup', v_lookup, true);
  IF NOT v_may THEN
    result := 'club_unknown';
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('forum:' || app.current_person_id(), 0));
  SELECT i.id, i.declined_at INTO id, v_declined FROM public.forum_invitations i
  WHERE i.forum_id = p_forum AND i.invited_club_id = p_club;
  IF FOUND THEN
    result := CASE WHEN v_declined IS NULL THEN 'already' ELSE 'declined' END;
    RETURN;
  END IF;
  -- Counted over all the forums they moderate: who invited is not kept.
  IF (SELECT count(*) FROM (SELECT 1 FROM public.forum_invitations i WHERE i.forum_id = ANY (v_mine)
      AND i.id > uuidv7(interval '-1 day') LIMIT 20) n) >= 20 THEN
    result := 'daily_limit';
    RETURN;
  END IF;
  INSERT INTO public.forum_invitations AS i (forum_id, invited_club_id) VALUES (p_forum, p_club)
  RETURNING i.id INTO id;
  result := 'ok';
END
$$;

-- For the club: the same forum does not ask it again.
CREATE FUNCTION app.decline_forum_invitation(p_club uuid, p_invitation uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.forum_invitations i SET declined_at = now() WHERE i.id = p_invitation
    AND i.invited_club_id = p_club AND i.declined_at IS NULL AND p_club = ANY (app.forum_start_clubs());
  RETURN FOUND;
END
$$;
--> statement-breakpoint

-- --- Finding and reading a forum ---------------------------------------------------------------------------------

-- Null: there are no forums on other subjects for the caller. Else the clubs
-- they can start one from.
CREATE FUNCTION app.forums_home() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_start uuid[];
  v_answer jsonb;
BEGIN
  IF cardinality(app.subject_clubs()) = 0 THEN
    RETURN NULL;
  END IF;
  v_start := app.forum_start_clubs();
  PERFORM set_config('app.lookup', 'forum', true);
  v_answer := (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name), '[]')
    FROM public.clubs c WHERE c.id = ANY (v_start));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_answer;
END
$$;

-- The list: one's own (1), those one's clubs are invited to (2), those for their
-- clubs' activities (3) and the rest (4), the newest first in each. Every part
-- is read from an index and only as far as the page goes, so it costs the same
-- however many forums there are. With a name: those that have it in theirs, or
-- are like it (`p_alike`, the most alike first).
CREATE FUNCTION app.find_forums(p_name text, p_alike boolean, p_after uuid, p_limit integer)
  RETURNS TABLE (id uuid, place integer, forum jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_clubs uuid[] := app.subject_clubs();
  v_like text := '%' || replace(replace(replace(lower(p_name), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_own uuid[];
  v_asked uuid[];
  v_invited uuid[];
  v_activities text[];
  v_from integer := 0;
BEGIN
  IF cardinality(v_clubs) = 0 THEN
    RETURN;
  END IF;
  v_asked := ARRAY(SELECT n.forum_id FROM public.forum_namings n
    WHERE n.person_id = v_me AND n.from_club_id = ANY (v_clubs));
  v_own := v_asked || ARRAY(SELECT m.forum_id FROM public.forum_members m
    WHERE m.person_id = v_me AND m.from_club_id = ANY (v_clubs));
  v_invited := ARRAY(SELECT i.forum_id FROM public.forum_invitations i JOIN public.forums f ON f.id = i.forum_id
    WHERE i.invited_club_id = ANY ((SELECT app.forum_start_clubs())::uuid[]) AND i.declined_at IS NULL
      AND f.closed_at IS NULL AND i.forum_id <> ALL (v_own)
    ORDER BY i.id DESC LIMIT 50);
  v_activities := ARRAY(SELECT DISTINCT a.activity FROM public.club_nearby_activities a
    WHERE a.club_id = ANY (v_clubs));
  IF p_after IS NOT NULL THEN
    SELECT CASE WHEN f.id = ANY (v_own) THEN 1 WHEN f.id = ANY (v_invited) THEN 2
      WHEN f.activity = ANY (v_activities) THEN 3 ELSE 4 END INTO v_from
    FROM public.forums f WHERE f.id = p_after;
    IF NOT FOUND THEN
      RETURN;
    END IF;
  END IF;
  RETURN QUERY
    -- One's own and those one is invited to by their ID; of the rest a hundred hits,
    -- so that a common word costs no more when there are more forums.
    WITH RECURSIVE named AS MATERIALIZED (
      SELECT f.id, f.activity, f.name FROM public.forums f WHERE p_name IS NOT NULL AND f.id = ANY (v_own || v_invited)
        AND CASE WHEN p_alike THEN lower(f.name) OPERATOR(public.%) lower(p_name)
          ELSE lower(f.name) LIKE v_like END
      UNION
      (SELECT f.id, f.activity, f.name FROM public.forums f WHERE p_name IS NOT NULL AND f.kind = 'subject'
        AND CASE WHEN p_alike THEN lower(f.name) OPERATOR(public.%) lower(p_name) ELSE true END
        AND (p_alike OR lower(f.name) LIKE v_like)
        AND f.opened_at IS NOT NULL AND f.closed_at IS NULL AND f.entry IN ('open', 'approval')
      LIMIT 100)),
    -- The other activities, one step in the index for each.
    others (activity) AS (
      (SELECT coalesce(f.activity, '') FROM public.forums f WHERE p_name IS NULL
          AND f.kind = 'subject' AND f.entry IN ('open', 'approval') AND f.opened_at IS NOT NULL
          AND f.closed_at IS NULL ORDER BY coalesce(f.activity, '') LIMIT 1)
      UNION ALL
      SELECT (SELECT coalesce(f.activity, '') FROM public.forums f
        WHERE f.kind = 'subject' AND f.entry IN ('open', 'approval') AND f.opened_at IS NOT NULL
          AND f.closed_at IS NULL AND coalesce(f.activity, '') > o.activity
        ORDER BY coalesce(f.activity, '') LIMIT 1)
      FROM others o WHERE o.activity IS NOT NULL),
    listed AS (
      SELECT o AS id, 1 AS place, NULL::text AS name FROM unnest(v_own) o WHERE p_name IS NULL
      UNION ALL SELECT i, 2, NULL FROM unnest(v_invited) i WHERE p_name IS NULL
      UNION ALL SELECT x.id, a.place, NULL FROM (
          SELECT v AS activity, 3 AS place FROM unnest(v_activities) v WHERE p_name IS NULL AND v_from <= 3
          UNION ALL SELECT o.activity, 4 FROM others o
            WHERE o.activity IS NOT NULL AND o.activity <> ALL (v_activities)) a
        CROSS JOIN LATERAL (SELECT f.id FROM public.forums f
          WHERE f.kind = 'subject' AND f.entry IN ('open', 'approval') AND f.opened_at IS NOT NULL
            AND f.closed_at IS NULL AND coalesce(f.activity, '') = a.activity
            AND f.id <> ALL (v_own) AND f.id <> ALL (v_invited)
            AND (v_from < a.place OR f.id < p_after)
          ORDER BY coalesce(f.activity, ''), f.id DESC LIMIT p_limit) x
      UNION ALL SELECT n.id, CASE WHEN n.id = ANY (v_own) THEN 1 WHEN n.id = ANY (v_invited) THEN 2
          WHEN n.activity = ANY (v_activities) THEN 3 ELSE 4 END, n.name FROM named n),
    page AS (SELECT DISTINCT l.id, l.place, l.name FROM listed l
      WHERE p_after IS NULL OR l.place > v_from OR (l.place = v_from AND l.id < p_after)),
    best AS (SELECT p.id, p.place, CASE WHEN p_alike THEN public.similarity(lower(p.name), lower(p_name)) END AS alike
      FROM page p
      ORDER BY 3 DESC NULLS LAST, 2, 1 DESC LIMIT p_limit)
    SELECT b.id, b.place, jsonb_build_object('id', f.id, 'name', f.name, 'description', f.description,
      'activity', f.activity, 'district', f.district, 'entry', f.entry,
      'place', (ARRAY['own', 'invited', 'activity', 'other'])[b.place],
      'member', b.place = 1 AND f.id <> ALL (v_asked),
      'moderates', EXISTS (SELECT 1 FROM public.forum_members m
        WHERE m.person_id = v_me AND m.forum_id = f.id AND m.moderator),
      'askedToModerate', f.id = ANY (v_asked),
      'requested', EXISTS (SELECT 1 FROM public.forum_requests r
        WHERE r.person_id = v_me AND r.forum_id = f.id AND r.refused_at IS NULL),
      'waiting', f.opened_at IS NULL, 'closed', f.closed_at IS NOT NULL)
    FROM best b JOIN public.forums f ON f.id = b.id
    ORDER BY b.alike DESC NULLS LAST, b.place, b.id DESC;
END
$$;

-- One forum as the caller may see it; null: it is not there. The moderators
-- for those who read it or are asked to be one of them; the number of members
-- for members; an operator's reason for the moderators.
CREATE FUNCTION app.forum_about(p_forum uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_facts jsonb := app.forum_facts(p_forum, NULL, NULL);
  v_operator boolean := coalesce(app.has_operator_capability('forum'), false)
    AND app.current_actor_kind() = 'operator';
  v_clubs uuid[];
  v_start uuid[];
  v_member record;
  v_asked boolean;
  v_reads boolean;
  v_answer jsonb;
BEGIN
  IF v_facts IS NULL OR v_facts ->> 'kind' <> 'subject'
    OR NOT ((v_facts ->> 'seen')::boolean OR (v_operator AND (v_facts ->> 'open')::boolean)) THEN
    RETURN NULL;
  END IF;
  v_clubs := app.subject_clubs();
  v_start := app.forum_start_clubs();
  SELECT m.from_club_id, m.concealed INTO v_member FROM public.forum_members m
  WHERE m.person_id = v_me AND m.forum_id = p_forum AND m.from_club_id = ANY (v_clubs);
  v_asked := EXISTS (SELECT 1 FROM public.forum_namings n
    WHERE n.person_id = v_me AND n.forum_id = p_forum AND n.from_club_id = ANY (v_clubs));
  v_reads := (v_facts ->> 'reached')::boolean OR v_operator OR v_asked;
  PERFORM set_config('app.lookup', 'forum', true);
  SELECT jsonb_build_object('id', f.id, 'kind', f.kind, 'name', f.name, 'description', f.description,
    'activity', f.activity, 'district', f.district, 'entry', f.entry,
    'state', CASE WHEN f.closed_by_operator THEN 'closed_by_operator' WHEN f.closed_at IS NOT NULL THEN 'closed'
      WHEN f.opened_at IS NULL THEN 'waiting' WHEN NOT app.forum_has_moderator(f.id) THEN 'unmoderated'
      ELSE 'open' END,
    'stop', v_facts ->> 'stop', 'reads', (v_facts ->> 'reached')::boolean,
    'member', v_member.from_club_id IS NOT NULL, 'moderates', (v_facts ->> 'moderates')::boolean,
    'askedToModerate', v_asked,
    'request', (SELECT CASE WHEN r.refused_at IS NULL THEN 'waiting' ELSE 'refused' END
      FROM public.forum_requests r WHERE r.person_id = v_me AND r.forum_id = f.id),
    'members', CASE WHEN v_member.from_club_id IS NOT NULL THEN f.members END,
    'closedReason', CASE WHEN (v_facts ->> 'moderates')::boolean THEN f.closed_reason END,
    'clubs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name), '[]')
      FROM public.clubs c WHERE c.id = v_member.from_club_id),
    'joinFrom', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name), '[]')
      FROM public.clubs c WHERE v_member.from_club_id IS NULL AND c.id = ANY (v_clubs)
        AND (f.entry <> 'invitation' OR EXISTS (SELECT 1 FROM public.forum_invitations i
          WHERE i.forum_id = f.id AND i.invited_club_id = c.id AND i.declined_at IS NULL AND c.id = ANY (v_start)))),
    'invitations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id,
        'club', jsonb_build_object('id', c.id, 'name', c.name)) ORDER BY c.name), '[]')
      FROM public.forum_invitations i JOIN public.clubs c ON c.id = i.invited_club_id
      WHERE i.forum_id = f.id AND i.declined_at IS NULL AND i.invited_club_id = ANY (v_start)),
    'moderators', CASE WHEN v_reads THEN (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'givenName', p.given_name, 'familyName', p.family_name, 'club', c.name)
          ORDER BY m.created_at, m.id), '[]')
        FROM public.forum_members m JOIN public.people p ON p.id = m.person_id
        JOIN public.clubs c ON c.id = m.from_club_id
        WHERE m.forum_id = f.id AND m.moderator AND app.forum_moderates(m.person_id, f.id)) ELSE '[]'::jsonb END)
  INTO v_answer FROM public.forums f WHERE f.id = p_forum;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_answer;
END
$$;

-- Names for the rows of members, requests and namings that the caller may see:
-- the forum's moderators, or an operator where there is none. Null: not shown.
CREATE FUNCTION app.forum_people(p_rows uuid[]) RETURNS TABLE (id uuid, author jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_mine uuid[] := app.moderated_forums();
  v_operator boolean := coalesce(app.has_operator_capability('forum'), false);
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  RETURN QUERY
    WITH asked AS MATERIALIZED (SELECT DISTINCT x AS id FROM unnest(p_rows[1:200]) x),
    found AS (
      SELECT m.id, m.person_id, m.from_club_id, m.forum_id, true AS member FROM asked a
        JOIN public.forum_members m ON m.id = a.id WHERE NOT m.concealed
      UNION ALL SELECT r.id, r.person_id, r.from_club_id, r.forum_id, false FROM asked a
        JOIN public.forum_requests r ON r.id = a.id
      UNION ALL SELECT n.id, n.person_id, n.from_club_id, n.forum_id, false FROM asked a
        JOIN public.forum_namings n ON n.id = a.id)
    SELECT f.id, jsonb_build_object('givenName', p.given_name, 'familyName', p.family_name, 'club', c.name)
    FROM found f JOIN public.people p ON p.id = f.person_id JOIN public.clubs c ON c.id = f.from_club_id
    WHERE (f.forum_id = ANY (v_mine) OR (f.member AND v_operator AND app.forum_unmoderated(f.forum_id)))
      AND app.forum_shown(f.person_id) AND app.forum_belongs(f.person_id, f.from_club_id);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The clubs a forum has invited, for its moderators.
CREATE FUNCTION app.forum_invited_clubs(p_forum uuid, p_after uuid, p_limit integer)
  RETURNS TABLE (id uuid, name text, invited_at timestamptz, declined boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT (p_forum = ANY (app.moderated_forums())) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  RETURN QUERY
    SELECT i.id, c.name, i.created_at, i.declined_at IS NOT NULL
    FROM public.forum_invitations i JOIN public.clubs c ON c.id = i.invited_club_id
    WHERE i.forum_id = p_forum AND (p_after IS NULL OR i.id < p_after) ORDER BY i.id DESC LIMIT p_limit;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
-- The invitations a club has got, for those there who may start a forum.
CREATE FUNCTION app.club_forum_invitations(p_club uuid, p_after uuid, p_limit integer)
  RETURNS TABLE (id uuid, invited_at timestamptz, forum jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT (p_club = ANY (app.forum_start_clubs())) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT i.id, i.created_at, jsonb_build_object('id', f.id, 'name', f.name, 'description', f.description,
      'activity', f.activity, 'district', f.district, 'entry', f.entry)
    FROM public.forum_invitations i JOIN public.forums f ON f.id = i.forum_id
    WHERE i.invited_club_id = p_club AND i.declined_at IS NULL AND f.closed_at IS NULL
      AND (p_after IS NULL OR i.id < p_after) ORDER BY i.id DESC LIMIT p_limit;
END
$$;

-- The forum of a decision, for the person it is about, its moderators and the
-- operators: somebody who is taken away no longer reads the forum itself.
CREATE FUNCTION app.forum_decision_name(p_decision uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT f.name FROM public.forum_decisions d JOIN public.forums f ON f.id = d.forum_id
  WHERE d.id = p_decision AND (d.person_id = app.current_person_id()
    OR f.id = ANY (app.moderated_forums()) OR (d.to_operators AND app.has_operator_capability('forum')))
$$;

DO $$
DECLARE
  f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['app.start_forum(uuid, uuid, jsonb)', 'app.forums_i_moderate()',
      'app.forum_moderators_to_ask(uuid, text, uuid, integer)',
      'app.name_forum_moderator(uuid, uuid, uuid, uuid)', 'app.answer_forum_naming(uuid, boolean)',
      'app.withdraw_forum_naming(uuid, uuid)', 'app.step_down_from_forum(uuid)', 'app.join_forum(uuid, uuid)', 'app.leave_forum(uuid)',
      'app.answer_forum_request(uuid, uuid, boolean)',
      'app.take_away_from_forum(uuid, uuid, uuid, text, text)', 'app.restore_forum_member(uuid)',
      'app.forum_clubs_to_invite(uuid, text, integer)', 'app.invite_club_to_forum(uuid, uuid)',
      'app.decline_forum_invitation(uuid, uuid)', 'app.forums_home()',
      'app.find_forums(text, boolean, uuid, integer)', 'app.forum_about(uuid)', 'app.forum_people(uuid[])',
      'app.forum_invited_clubs(uuid, uuid, integer)', 'app.club_forum_invitations(uuid, uuid, integer)',
      'app.forum_decision_name(uuid)']::regprocedure[] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO laganda_app', f);
  END LOOP;
END
$$;
--> statement-breakpoint

-- --- Authors and searching ---------------------------------------------------------------------------------------------

-- As in 0226; a hidden post's author for the moderators of its own forum, and
-- for the operators in the Laganda forum, the open ones and what has come to them.
CREATE OR REPLACE FUNCTION app.forum_authors(p_posts uuid[]) RETURNS TABLE (post_id uuid, author jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_forums uuid[] := app.readable_forums();
  v_operator boolean := coalesce(app.has_operator_capability('forum'), false);
  v_all boolean := app.setting('app.forum') IS NULL;
  v_moderated uuid[] := app.operator_forums() || app.moderates_here();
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
    WHERE app.is_system() OR p.forum_id = ANY (v_moderated)
      OR (p.forum_id = ANY (v_forums) AND p.hidden_at IS NULL)
      OR (v_operator AND p.for_operators)
      -- One's own list of whom one has hidden: posts of all the forums one is in.
      OR (v_all AND p.hidden_at IS NULL AND EXISTS (SELECT 1 FROM public.forum_members m
        WHERE m.person_id = app.current_person_id() AND m.forum_id = p.forum_id
          AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[])));
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

CREATE OR REPLACE FUNCTION app.search_forum(p_forum uuid, p_words text[], p_any boolean, p_limit integer)
  RETURNS TABLE (thread_id uuid)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  SET gin_fuzzy_search_limit = 1000 AS $$
DECLARE
  v_query tsquery;
  v_here tsquery;
BEGIN
  IF NOT (p_forum = ANY (app.readable_forums()) OR p_forum = ANY (app.operator_forums())) THEN
    RETURN;
  END IF;
  SELECT string_agg('(' || w.q || ':*)', CASE WHEN p_any THEN ' | ' ELSE ' & ' END)::tsquery INTO v_query
  FROM (SELECT plainto_tsquery('simple', x)::text AS q FROM unnest(p_words[1:12]) x) w WHERE w.q <> '';
  IF v_query IS NULL THEN
    RETURN;
  END IF;
  v_here := v_query && ('''forum:' || p_forum || '''')::tsquery;
  RETURN QUERY
    WITH hits AS MATERIALIZED (
      SELECT p.thread_id AS id, ts_rank(p.search, v_query) AS rank FROM public.forum_posts p
      WHERE p.search @@ v_here AND p.forum_id = p_forum AND p.hidden_at IS NULL LIMIT 300),
    -- Some more than asked for: a thread may be hidden while its answers are not.
    best AS MATERIALIZED (SELECT h.id, max(h.rank) AS rank FROM hits h
      GROUP BY h.id ORDER BY max(h.rank) DESC, h.id DESC LIMIT least(greatest(p_limit, 1), 51) + 20)
    SELECT b.id FROM best b JOIN public.forum_threads t ON t.id = b.id AND NOT t.hidden
    ORDER BY b.rank DESC, b.id DESC LIMIT least(greatest(p_limit, 1), 51);
END
$$;
--> statement-breakpoint

-- --- How long ----------------------------------------------------------------------------------------------------------

-- As in 0226, and: a marked answer keeps its thread in the Laganda forum only
-- (nobody looks the others through); unanswered requests and invitations go
-- after 90 days, being asked to moderate and a forum that nobody else said yes
-- to after 30, and a closed forum where nothing is left after 12 months.
CREATE OR REPLACE FUNCTION app.clean_up_forums(p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_product uuid := app.product_forum();
  v_rows integer;
  v_total integer := 0;
BEGIN
  IF NOT app.is_system() THEN
    RETURN 0;
  END IF;
  DELETE FROM public.forum_threads WHERE id IN (SELECT t.id FROM public.forum_threads t
    WHERE t.last_post_at < now() - interval '3 years'
      AND (t.helped_post_id IS NULL OR t.forum_id <> v_product)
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
      AND (d.kind <> 'shut_out' OR coalesce(d.ended_at, d.until) < now() - interval '12 months')
    ORDER BY d.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- Uploaded and never sent.
  DELETE FROM public.forum_pictures WHERE id IN (SELECT p.id FROM public.forum_pictures p
    WHERE p.post_id IS NULL AND p.created_at < now() - interval '1 day'
    ORDER BY p.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.forum_requests WHERE id IN (SELECT r.id FROM public.forum_requests r
    WHERE r.created_at < now() - interval '90 days' ORDER BY r.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.forum_invitations WHERE id IN (SELECT i.id FROM public.forum_invitations i
    WHERE i.declined_at IS NULL AND i.created_at < now() - interval '90 days'
    ORDER BY i.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.forum_namings WHERE id IN (SELECT n.id FROM public.forum_namings n
    WHERE n.created_at < now() - interval '30 days' ORDER BY n.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.forums WHERE id IN (SELECT f.id FROM public.forums f
    WHERE f.kind = 'subject' AND f.opened_at IS NULL AND f.created_at < now() - interval '30 days'
    ORDER BY f.created_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.forums WHERE id IN (SELECT f.id FROM public.forums f
    WHERE f.closed_at < now() - interval '12 months'
      AND NOT EXISTS (SELECT 1 FROM public.forum_threads t WHERE t.forum_id = f.id)
    ORDER BY f.closed_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_total + v_rows;
END
$$;
--> statement-breakpoint

-- --- Merging and erasing people -------------------------------------------------------------------------------------------

-- Memberships, requests and namings follow the person, beside what 0226 moves.
-- Two in the same forum become one; if either moderated it, so does what is left.
CREATE FUNCTION app.move_forum_members_at_merge() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_from uuid := NEW.id;
  v_to uuid := NEW.merged_into_person_id;
  v_kept uuid := OLD.merged_into_person_id;
BEGIN
  IF v_to IS NOT NULL THEN
    UPDATE public.forum_members k SET moderator = true FROM public.forum_members m
    WHERE m.person_id = v_from AND m.moderator AND k.person_id = v_to AND k.forum_id = m.forum_id
      AND NOT k.moderator AND NOT k.concealed;
    DELETE FROM public.forum_members m WHERE m.person_id = v_from AND EXISTS (
      SELECT 1 FROM public.forum_members k WHERE k.person_id = v_to AND k.forum_id = m.forum_id);
    UPDATE public.forum_members SET person_id = v_to, merged_from = v_from WHERE person_id = v_from;
    DELETE FROM public.forum_requests r WHERE r.person_id = v_from AND EXISTS (
      SELECT 1 FROM public.forum_requests k WHERE k.person_id = v_to AND k.forum_id = r.forum_id);
    UPDATE public.forum_requests SET person_id = v_to, merged_from = v_from WHERE person_id = v_from;
    DELETE FROM public.forum_namings n WHERE n.person_id = v_from AND EXISTS (
      SELECT 1 FROM public.forum_namings k WHERE k.person_id = v_to AND k.forum_id = n.forum_id);
    UPDATE public.forum_namings SET person_id = v_to, merged_from = v_from WHERE person_id = v_from;
    -- A member neither asks to be let in nor is asked to do what they do.
    DELETE FROM public.forum_requests r WHERE r.person_id = v_to AND EXISTS (
      SELECT 1 FROM public.forum_members m WHERE m.person_id = v_to AND m.forum_id = r.forum_id);
    DELETE FROM public.forum_namings n WHERE n.person_id = v_to AND EXISTS (
      SELECT 1 FROM public.forum_members m WHERE m.person_id = v_to AND m.forum_id = n.forum_id AND m.moderator);
    PERFORM app.refresh_forum_protection(v_to);
    RETURN NULL;
  END IF;
  UPDATE public.forum_members SET person_id = v_from, merged_from = NULL
  WHERE person_id = v_kept AND merged_from = v_from;
  UPDATE public.forum_requests SET person_id = v_from, merged_from = NULL
  WHERE person_id = v_kept AND merged_from = v_from;
  UPDATE public.forum_namings SET person_id = v_from, merged_from = NULL
  WHERE person_id = v_kept AND merged_from = v_from;
  PERFORM app.refresh_forum_protection(v_from);
  PERFORM app.refresh_forum_protection(v_kept);
  RETURN NULL;
END
$$;
CREATE TRIGGER move_forum_members_at_merge AFTER UPDATE OF merged_into_person_id ON public.people
  FOR EACH ROW WHEN (OLD.merged_into_person_id IS DISTINCT FROM NEW.merged_into_person_id)
  EXECUTE FUNCTION app.move_forum_members_at_merge();

-- Every membership, request and naming goes with the person; a decision about
-- them stays for its time without who it was or from where.
CREATE FUNCTION privacy.erase_person_forum_members(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_changed boolean;
BEGIN
  DELETE FROM public.forum_members WHERE person_id = p_person_id;
  v_changed := FOUND;
  DELETE FROM public.forum_requests WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  DELETE FROM public.forum_namings WHERE person_id = p_person_id;
  v_changed := v_changed OR FOUND;
  UPDATE public.forum_decisions SET from_club_id = NULL
  WHERE person_id = p_person_id AND from_club_id IS NOT NULL;
  RETURN v_changed OR FOUND;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_forum_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_forum_members(uuid) TO laganda_retention;
--> statement-breakpoint
DO $$
DECLARE
  v_definition text := pg_get_functiondef('privacy.erase_person(uuid, text, boolean)'::regprocedure);
  v_after CONSTANT text := E'\n  v_changed := privacy.erase_person_forum(p_person_id) OR v_changed;\n';
BEGIN
  IF strpos(v_definition, v_after) = 0 THEN
    RAISE EXCEPTION 'privacy.erase_person() has changed: add the line of this migration by hand';
  END IF;
  -- First the memberships: the decisions still say whose they are.
  EXECUTE replace(v_definition, v_after,
    E'\n  v_changed := privacy.erase_person_forum_members(p_person_id) OR v_changed;' || v_after);
END
$$;
