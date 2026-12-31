-- SPDX-License-Identifier: AGPL-3.0-only
-- A chat for a forum's members (P3.42 part C2, ADR 0104 decision 12,
-- docs/dpia-forum.md section 10, G1 to G9).
-- - The chat is one thread of its own kind with the forum's own ID, and its
--   messages are posts in it: `thread_id = forum_id` is what a message is known
--   by, in checks, indexes and policies. So reporting, hiding, objecting,
--   shutting out, merging and erasing are what they are for posts.
-- - Who is in it is a row that the person alone reads (forum_chat_members). It
--   hangs on their membership of the forum and goes with it, whatever ends it.
-- - Messages are read by those who have joined the chat, their author, and the
--   moderators once they are reported or decided about: restrictive policies,
--   beside those that say who reads the forum. They are not counted on the
--   thread and are not searchable, so that nothing else says that they are there.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

ALTER TABLE public.forums
  -- On: those who have joined read and write in it. Off: nobody reads, and
  -- what is written is kept until its time is out (G2).
  ADD COLUMN chat_on boolean NOT NULL DEFAULT false,
  -- Never where nobody knows who reads (G1).
  ADD CONSTRAINT forums_chat
    CHECK (NOT chat_on OR (kind = 'subject' AND entry IN ('approval', 'invitation'))) NOT VALID;
ALTER TABLE public.forums VALIDATE CONSTRAINT forums_chat;

ALTER TABLE public.forum_threads
  DROP CONSTRAINT forum_threads_kind,
  ADD CONSTRAINT forum_threads_kind
    CHECK (kind IN ('question', 'wish', 'news', 'conversation', 'chat')) NOT VALID,
  -- One in each forum, known by its ID.
  ADD CONSTRAINT forum_threads_chat CHECK ((kind = 'chat') = (id = forum_id)) NOT VALID;
ALTER TABLE public.forum_threads VALIDATE CONSTRAINT forum_threads_kind;
ALTER TABLE public.forum_threads VALIDATE CONSTRAINT forum_threads_chat;

ALTER TABLE public.forum_posts
  -- A message in the chat that is reported or decided about: the forum's
  -- moderators read it, whether or not they are in the chat. Kept by triggers.
  ADD COLUMN for_moderators boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT forum_posts_chat CHECK (thread_id <> forum_id OR deleted_at IS NOT NULL
    OR (NOT by_operator AND char_length(body) <= 2000)) NOT VALID;
ALTER TABLE public.forum_posts VALIDATE CONSTRAINT forum_posts_chat;
-- A message is in no search. The table is written once more, as in 0227: it is
-- small while the forum is off for real clubs.
ALTER TABLE public.forum_posts ALTER COLUMN search SET EXPRESSION AS (
  CASE WHEN thread_id <> forum_id THEN setweight(to_tsvector('simple', coalesce(title, '')), 'A')
    || setweight(to_tsvector('simple', coalesce(body, '')), 'B')
    || array_to_tsvector(ARRAY['forum:' || forum_id::text]) END);
-- For the 12 months of G7.
CREATE INDEX forum_posts_chat_old_idx ON public.forum_posts (created_at) WHERE thread_id = forum_id;
--> statement-breakpoint

-- One's place in the chat (G2, G4): for oneself alone. Not on forum_members,
-- which the moderators read. It goes when the membership does, and when the
-- person's identity becomes protected (G3, G8).
CREATE TABLE public.forum_chat_members (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  person_id uuid NOT NULL,
  forum_id uuid NOT NULL,
  -- Read as far as this message; it may be gone since.
  read_to uuid,
  -- Told when something is written: off from the start, and once until it is read.
  notices boolean NOT NULL DEFAULT false,
  noticed boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT forum_chat_members_unique UNIQUE (person_id, forum_id),
  -- A merge of two people moves the membership, and this with it.
  CONSTRAINT forum_chat_members_member_fk FOREIGN KEY (person_id, forum_id)
    REFERENCES public.forum_members (person_id, forum_id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX forum_chat_members_tell_idx ON public.forum_chat_members (forum_id)
  WHERE notices AND NOT noticed;
SELECT app.enable_updated_at('public.forum_chat_members'),
  -- No history of the places: it would say who (history-exclusions.ts). That a
  -- message is for the moderators would say that it was reported.
  history.enable_history('public.forum_posts', redact => ARRAY['author_person_id', 'merged_from', 'from_club_id',
    'client_id', 'title', 'body', 'search'], ignore => ARRAY['for_operators', 'for_moderators']);
--> statement-breakpoint

-- The chat of the forum that the transaction is about (app.forum), when the
-- acting person may join it, or has joined it (`p_joined`) and so reads it now.
CREATE FUNCTION app.forum_chats(p_joined boolean) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_me uuid := app.current_person_id();
  v_here uuid := app.setting('app.forum')::uuid;
BEGIN
  IF v_me IS NULL OR v_here IS NULL OR (p_joined AND NOT EXISTS (SELECT 1 FROM public.forum_chat_members c
      WHERE c.person_id = v_me AND c.forum_id = v_here)) THEN
    RETURN '{}';
  END IF;
  RETURN ARRAY(SELECT f.id FROM public.forums f JOIN public.forum_members m ON m.forum_id = f.id
    WHERE f.id = v_here AND f.chat_on AND f.entry <> 'open' AND m.person_id = v_me AND NOT m.concealed
      AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[]));
END
$$;

-- Of these people, those who read the chat now: before each live event and each notice (G8).
CREATE FUNCTION app.forum_chat_readers(p_forum uuid, p_people uuid[]) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_people uuid[];
BEGIN
  IF NOT app.is_system() THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'forum', true);
  v_people := ARRAY(SELECT c.person_id FROM public.forum_chat_members c
    JOIN public.forums f ON f.id = c.forum_id AND f.chat_on AND f.entry <> 'open'
    JOIN public.forum_members m ON m.person_id = c.person_id AND m.forum_id = c.forum_id AND NOT m.concealed
    WHERE c.forum_id = p_forum AND c.person_id = ANY (p_people)
      AND app.forum_adult(c.person_id) AND app.forum_shown(c.person_id)
      AND app.forum_club_open(m.from_club_id) AND app.forum_belongs(c.person_id, m.from_club_id));
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_people;
END
$$;

-- Something is written: those who want to know and have not been told since
-- they last read. They are marked as told in the same statement.
CREATE FUNCTION app.tell_forum_chat(p_post uuid) RETURNS TABLE (person_id uuid, forum_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_post record;
  v_people uuid[];
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  SELECT p.id, p.forum_id, p.author_person_id INTO v_post FROM public.forum_posts p
  WHERE p.id = p_post AND p.thread_id = p.forum_id AND p.deleted_at IS NULL AND p.hidden_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_people := app.forum_chat_readers(v_post.forum_id, ARRAY(SELECT c.person_id FROM public.forum_chat_members c
    WHERE c.forum_id = v_post.forum_id AND c.notices AND NOT c.noticed AND c.person_id <> v_post.author_person_id
      AND (c.read_to IS NULL OR c.read_to < v_post.id)
      AND NOT EXISTS (SELECT 1 FROM public.forum_muted_authors a
        WHERE a.person_id = c.person_id AND a.muted_person_id = v_post.author_person_id)));
  RETURN QUERY UPDATE public.forum_chat_members c SET noticed = true
    WHERE c.forum_id = v_post.forum_id AND c.person_id = ANY (v_people) AND c.notices AND NOT c.noticed
    RETURNING c.person_id, c.forum_id;
END
$$;

-- By a moderator. Turned off, a chat that nobody has written in is gone, and
-- the forum may be made open again.
CREATE FUNCTION app.turn_forum_chat(p_forum uuid, p_on boolean) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_forum record;
BEGIN
  IF NOT (p_forum = ANY (app.moderated_forums())) THEN
    RETURN 'not_found';
  END IF;
  SELECT f.entry, f.chat_on, f.closed_at IS NOT NULL AS closed INTO v_forum
  FROM public.forums f WHERE f.id = p_forum FOR UPDATE;
  IF v_forum.chat_on = p_on THEN
    RETURN 'same';
  END IF;
  IF p_on THEN
    IF v_forum.entry = 'open' THEN
      RETURN 'open';
    ELSIF v_forum.closed THEN
      RETURN 'closed';
    END IF;
    INSERT INTO public.forum_threads (id, forum_id, kind) VALUES (p_forum, p_forum, 'chat')
    ON CONFLICT (id) DO NOTHING;
  END IF;
  UPDATE public.forums SET chat_on = p_on WHERE id = p_forum;
  IF NOT p_on AND NOT EXISTS (SELECT 1 FROM public.forum_posts p
      WHERE p.thread_id = p_forum AND p.deleted_at IS NULL) THEN
    DELETE FROM public.forum_threads WHERE id = p_forum;
  END IF;
  RETURN 'ok';
END
$$;

-- Where one's own posts in forums on other subjects are: the forum's name, and
-- the thread they are under, with its title while one reads it. The policies
-- of a forum that the request is not about show neither.
CREATE FUNCTION app.own_forum_places(p_posts uuid[])
  RETURNS TABLE (post_id uuid, forum_name text, thread_kind text, thread_title text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF cardinality(p_posts) = 0 THEN
    RETURN;
  END IF;
  -- One's clubs are asked for only when there is an answer among them.
  RETURN QUERY SELECT p.id, f.name, t.kind,
    CASE WHEN p.id = p.thread_id THEN p.title
      WHEN t.kind <> 'chat' AND (SELECT cardinality(app.subject_clubs())) > 0
        AND ((f.entry = 'open' AND f.opened_at IS NOT NULL) OR EXISTS (SELECT 1 FROM public.forum_members m
          WHERE m.person_id = app.current_person_id() AND m.forum_id = f.id
            AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[])))
      THEN (SELECT q.title FROM public.forum_posts q WHERE q.id = p.thread_id AND q.hidden_ground IS NULL) END
  FROM (SELECT DISTINCT x AS id FROM unnest(p_posts[1:200]) x) asked
  JOIN public.forum_posts p ON p.id = asked.id AND p.author_person_id = app.current_person_id()
  JOIN public.forums f ON f.id = p.forum_id AND f.kind = 'subject'
  JOIN public.forum_threads t ON t.id = p.thread_id;
END
$$;

-- Who was taken away from a forum, for its moderators: there is no post that says it.
CREATE FUNCTION app.forum_taken_away(p_decisions uuid[]) RETURNS TABLE (decision_id uuid, author jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_mine uuid[] := app.moderated_forums();
BEGIN
  PERFORM set_config('app.lookup', 'forum', true);
  RETURN QUERY SELECT d.id, jsonb_build_object('givenName', p.given_name, 'familyName', p.family_name,
      'club', (SELECT c.name FROM public.clubs c WHERE c.id = d.from_club_id
        AND app.forum_belongs(d.person_id, d.from_club_id)))
    FROM (SELECT DISTINCT x AS id FROM unnest(p_decisions[1:200]) x) asked
    JOIN public.forum_decisions d ON d.id = asked.id AND d.kind = 'removed'
    JOIN public.people p ON p.id = d.person_id
    WHERE d.forum_id = ANY (v_mine) AND d.person_id IS DISTINCT FROM app.current_person_id()
      AND app.forum_shown(d.person_id);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

-- --- Triggers -------------------------------------------------------------------------------

-- A forum with a chat is not made open (G1); the check on `chat_on` says the
-- same of one that is on, this also of one that is off with messages in it.
CREATE FUNCTION app.guard_forum_entry() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.forum_threads t WHERE t.id = NEW.id) THEN
    RAISE EXCEPTION 'a forum with a chat is not open' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'forums_chat';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_forum_entry BEFORE UPDATE OF entry ON public.forums FOR EACH ROW
  WHEN (NEW.entry = 'open' AND OLD.entry <> 'open') EXECUTE FUNCTION app.guard_forum_entry();

-- Reported, or decided about: the moderators read this message, and no other.
CREATE FUNCTION app.show_forum_message_to_moderators() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.forum_posts SET for_moderators = true
  WHERE id = NEW.post_id AND thread_id = forum_id AND NOT for_moderators;
  RETURN NULL;
END
$$;
CREATE TRIGGER show_forum_message_to_moderators AFTER INSERT ON public.forum_reports
  FOR EACH ROW WHEN (NEW.post_id IS NOT NULL) EXECUTE FUNCTION app.show_forum_message_to_moderators();
CREATE TRIGGER show_forum_message_to_moderators AFTER INSERT ON public.forum_decisions
  FOR EACH ROW WHEN (NEW.post_id IS NOT NULL) EXECUTE FUNCTION app.show_forum_message_to_moderators();

-- A protected identity: out of the chat at once, by their own choice in again.
CREATE FUNCTION app.end_forum_chat_place() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.forum_chat_members WHERE person_id = NEW.person_id AND forum_id = NEW.forum_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER end_forum_chat_place AFTER UPDATE OF concealed ON public.forum_members
  FOR EACH ROW WHEN (NEW.concealed) EXECUTE FUNCTION app.end_forum_chat_place();
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.forum_chats(boolean), app.forum_chat_readers(uuid, uuid[]),
  app.tell_forum_chat(uuid), app.turn_forum_chat(uuid, boolean), app.own_forum_places(uuid[]),
  app.forum_taken_away(uuid[]), app.guard_forum_entry(), app.show_forum_message_to_moderators(),
  app.end_forum_chat_place() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.forum_chats(boolean), app.forum_chat_readers(uuid, uuid[]),
  app.tell_forum_chat(uuid), app.turn_forum_chat(uuid, boolean), app.own_forum_places(uuid[]),
  app.forum_taken_away(uuid[]) TO laganda_app;
--> statement-breakpoint

-- --- Row-level security ------------------------------------------------------------------------

ALTER TABLE public.forum_chat_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_access ON public.forum_chat_members TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY retention_access ON public.forum_chat_members TO laganda_retention USING (true) WITH CHECK (true);
CREATE POLICY own ON public.forum_chat_members FOR SELECT TO laganda_app
  USING (person_id = (SELECT app.current_person_id()));
CREATE POLICY own_join ON public.forum_chat_members FOR INSERT TO laganda_app
  WITH CHECK (person_id = (SELECT app.current_person_id())
    AND forum_id = ANY ((SELECT app.forum_chats(false))::uuid[]));
CREATE POLICY own_update ON public.forum_chat_members FOR UPDATE TO laganda_app
  USING (person_id = (SELECT app.current_person_id()))
  WITH CHECK (person_id = (SELECT app.current_person_id())
    AND forum_id = ANY ((SELECT app.forum_chats(false))::uuid[]));
CREATE POLICY own_leave ON public.forum_chat_members FOR DELETE TO laganda_app
  USING (person_id = (SELECT app.current_person_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.forum_chat_members TO laganda_app;
GRANT SELECT, UPDATE, DELETE ON public.forum_chat_members TO laganda_retention;

-- Beside what the other policies allow: who reads the forum does not read its chat.
CREATE POLICY chat_threads ON public.forum_threads AS RESTRICTIVE FOR ALL TO laganda_app
  USING (kind <> 'chat' OR (SELECT app.is_system()));
CREATE POLICY chat_readers ON public.forum_posts AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (thread_id <> forum_id OR (SELECT app.is_system())
    OR author_person_id = (SELECT app.current_person_id())
    OR thread_id = ANY ((SELECT app.forum_chats(true))::uuid[])
    OR (for_moderators AND forum_id = ANY ((SELECT app.moderates_here())::uuid[]))
    OR (for_operators AND (SELECT app.has_operator_capability('forum'))));
CREATE POLICY chat_changes ON public.forum_posts AS RESTRICTIVE FOR UPDATE TO laganda_app
  USING (thread_id <> forum_id OR (SELECT app.is_system())
    OR author_person_id = (SELECT app.current_person_id())
    OR thread_id = ANY ((SELECT app.forum_chats(true))::uuid[])
    OR (for_moderators AND forum_id = ANY ((SELECT app.moderates_here())::uuid[]))
    OR (for_operators AND (SELECT app.has_operator_capability('forum'))));
CREATE POLICY chat_writers ON public.forum_posts AS RESTRICTIVE FOR INSERT TO laganda_app
  WITH CHECK (thread_id <> forum_id OR (SELECT app.is_system())
    OR thread_id = ANY ((SELECT app.forum_chats(true))::uuid[]));
--> statement-breakpoint

-- --- What 0226 and 0227 answer, with the chat ----------------------------------------------------

-- `chat`: 'off', 'on' (not joined) or 'joined'; null for whoever is no member.
-- A message in it is there for those who have joined, and one that is reported
-- or decided about for the moderators.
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
  v_chat text;
  v_shown_to_us boolean := false;
  v_facts jsonb;
BEGIN
  IF p_post IS NOT NULL THEN
    SELECT p.forum_id, p.thread_id, p.author_person_id, p.for_moderators
    INTO v_forum, v_thread, v_author, v_shown_to_us FROM public.forum_posts p WHERE p.id = p_post;
  ELSIF p_thread IS NOT NULL THEN
    SELECT p.forum_id, p.author_person_id INTO v_forum, v_author
    FROM public.forum_posts p WHERE p.id = p_thread;
  END IF;
  -- A post in another forum than the address says is not there.
  IF p_forum IS NOT NULL AND v_forum IS DISTINCT FROM p_forum THEN
    RETURN NULL;
  END IF;
  SELECT f.kind, f.entry, f.opened_at IS NOT NULL AS opened, f.chat_on INTO v_row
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
  SELECT m.moderator, CASE WHEN NOT v_row.chat_on THEN 'off' WHEN NOT m.concealed AND EXISTS (SELECT 1
      FROM public.forum_chat_members c WHERE c.person_id = v_me AND c.forum_id = v_forum) THEN 'joined'
    ELSE 'on' END INTO v_moderator, v_chat FROM public.forum_members m WHERE m.person_id = v_me
    AND m.forum_id = v_forum AND m.from_club_id = ANY (v_clubs);
  v_member := FOUND;
  v_asked := NOT v_member AND EXISTS (SELECT 1 FROM public.forum_namings n WHERE n.person_id = v_me
    AND n.forum_id = v_forum AND n.from_club_id = ANY (v_clubs));
  v_reads := v_member OR (cardinality(v_clubs) > 0 AND v_row.opened AND v_row.entry = 'open');
  v_moderator := v_member AND v_moderator AND NOT app.forum_shut_out(v_me, v_forum);
  -- A message in the chat is there for those who have joined it; one that is
  -- reported or decided about for the moderators too.
  IF v_thread = v_forum THEN
    v_moderator := v_moderator AND (v_chat = 'joined' OR v_shown_to_us);
    v_reads := coalesce(v_chat = 'joined' OR v_moderator, false);
  END IF;
  RETURN v_facts || jsonb_build_object('reached', v_reads, 'chat', v_chat,
    'seen', v_reads OR v_asked OR (cardinality(v_clubs) > 0 AND v_row.opened
      AND (v_row.entry = 'approval' OR app.forum_invited(v_forum))),
    'open', v_row.opened AND v_row.entry = 'open',
    'moderates', v_moderator,
    'stop', CASE WHEN v_reads THEN app.forum_stop(v_forum) END);
END
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.forum_about(p_forum uuid) RETURNS jsonb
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
  -- Whom they may answer an invitation for matters where there is one.
  IF EXISTS (SELECT 1 FROM public.forum_invitations i WHERE i.forum_id = p_forum AND i.declined_at IS NULL
      AND i.invited_club_id = ANY (v_clubs)) THEN
    v_start := app.forum_start_clubs();
  END IF;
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
    -- One's own place in the chat; nobody is told of anybody else's.
    'chat', CASE WHEN v_member.from_club_id IS NOT NULL THEN (SELECT jsonb_build_object('on', f.chat_on,
        'joined', c.id IS NOT NULL, 'notices', coalesce(c.notices, false),
        'unread', f.chat_on AND c.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.forum_posts p
          WHERE p.thread_id = f.id AND p.id > coalesce(c.read_to, '00000000-0000-0000-0000-000000000000')
            AND p.deleted_at IS NULL AND p.hidden_at IS NULL AND p.author_person_id <> v_me))
      FROM (SELECT 1) one LEFT JOIN public.forum_chat_members c ON c.person_id = v_me AND c.forum_id = f.id) END,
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
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.forum_authors(p_posts uuid[]) RETURNS TABLE (post_id uuid, author jsonb)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_forums uuid[] := app.readable_forums();
  v_operator boolean := coalesce(app.has_operator_capability('forum'), false);
  v_all boolean := app.setting('app.forum') IS NULL;
  v_here uuid[] := app.moderates_here();
  v_moderated uuid[] := app.operator_forums() || v_here;
  v_chats uuid[] := app.forum_chats(true);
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
    WHERE CASE WHEN p.thread_id = p.forum_id THEN
      -- A message in the chat, as the policies of forum_posts have it.
      app.is_system() OR (p.thread_id = ANY (v_chats) AND p.hidden_at IS NULL)
        OR (p.for_moderators AND p.forum_id = ANY (v_here)) OR (p.for_operators AND v_operator)
        OR (v_all AND p.hidden_at IS NULL AND EXISTS (SELECT 1 FROM public.forum_chat_members c
          JOIN public.forum_members m ON m.person_id = c.person_id AND m.forum_id = c.forum_id
          JOIN public.forums f ON f.id = c.forum_id
          WHERE c.person_id = app.current_person_id() AND c.forum_id = p.forum_id AND f.chat_on
            AND NOT m.concealed AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[])))
    ELSE app.is_system() OR p.forum_id = ANY (v_moderated)
      OR (p.forum_id = ANY (v_forums) AND p.hidden_at IS NULL)
      OR (v_operator AND p.for_operators)
      -- One's own list of whom one has hidden: posts of all the forums one is in.
      OR (v_all AND p.hidden_at IS NULL AND EXISTS (SELECT 1 FROM public.forum_members m
        WHERE m.person_id = app.current_person_id() AND m.forum_id = p.forum_id
          AND m.from_club_id = ANY ((SELECT app.subject_clubs())::uuid[]))) END;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.count_forum_posts() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- The chat has no number of messages: nothing but them says that something is written.
  IF NEW.id = NEW.thread_id OR NEW.thread_id = NEW.forum_id THEN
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
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.delete_forum_post(p_post uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_thread uuid;
  v_chat boolean;
BEGIN
  SELECT p.thread_id, p.thread_id = p.forum_id INTO v_thread, v_chat FROM public.forum_posts p
  WHERE p.id = p_post AND p.deleted_at IS NULL
    AND (app.is_system() OR p.author_person_id = app.current_person_id()
      OR (p.by_operator AND app.has_operator_capability('forum')));
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  -- The chat is there without messages too, and nothing in it waits for the others.
  IF NOT v_chat THEN
    PERFORM 1 FROM public.forum_threads t WHERE t.id = v_thread FOR UPDATE;
  END IF;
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
  IF NOT v_chat AND NOT EXISTS (SELECT 1 FROM public.forum_posts p WHERE p.thread_id = v_thread AND p.deleted_at IS NULL) THEN
    DELETE FROM public.forum_threads WHERE id = v_thread;
  END IF;
  RETURN true;
END
$$;
--> statement-breakpoint

-- Each message in a chat goes 12 months after it was written (G7).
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
    WHERE t.last_post_at < now() - interval '3 years' AND t.kind <> 'chat'
      AND (t.helped_post_id IS NULL OR t.forum_id <> v_product)
    ORDER BY t.last_post_at LIMIT p_limit);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- A message in a chat, on its own; not while a report or an objection about it is open.
  IF EXISTS (SELECT 1 FROM public.forum_posts p
      WHERE p.thread_id = p.forum_id AND p.created_at < now() - interval '12 months') THEN
    DELETE FROM public.forum_posts WHERE id IN (SELECT p.id FROM public.forum_posts p
      WHERE p.thread_id = p.forum_id AND p.created_at < now() - interval '12 months'
        AND NOT EXISTS (SELECT 1 FROM public.forum_reports r WHERE r.post_id = p.id AND r.closed_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM public.forum_decisions d WHERE d.post_id = p.id
          AND d.objected_at IS NOT NULL AND d.answered_at IS NULL)
      ORDER BY p.created_at LIMIT p_limit);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_total := v_total + v_rows;
  END IF;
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
  IF EXISTS (SELECT 1 FROM public.forums f WHERE f.closed_at < now() - interval '12 months') THEN
    DELETE FROM public.forums WHERE id IN (SELECT f.id FROM public.forums f
      WHERE f.closed_at < now() - interval '12 months'
        AND NOT EXISTS (SELECT 1 FROM public.forum_threads t WHERE t.forum_id = f.id AND t.kind <> 'chat')
        AND NOT EXISTS (SELECT 1 FROM public.forum_posts p WHERE p.thread_id = f.id)
      ORDER BY f.closed_at LIMIT p_limit);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_total := v_total + v_rows;
  END IF;
  RETURN v_total;
END
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.move_forum_members_at_merge() RETURNS trigger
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
    -- Their place in a chat goes with the membership (the foreign key); where
    -- both are members, with the one that stays.
    INSERT INTO public.forum_chat_members (person_id, forum_id, read_to, notices)
    SELECT v_to, c.forum_id, c.read_to, c.notices FROM public.forum_chat_members c
    JOIN public.forum_members k ON k.person_id = v_to AND k.forum_id = c.forum_id AND NOT k.concealed
    WHERE c.person_id = v_from
    ON CONFLICT (person_id, forum_id) DO UPDATE SET
      read_to = greatest(forum_chat_members.read_to, excluded.read_to),
      notices = forum_chat_members.notices OR excluded.notices;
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
