-- The conversation in a development plan (P3.41 part B, ADR 0103 decision 7;
-- docs/dpia-development-plan.md). A chat of a kind of its own, bound to the
-- plan: opened with the first message, and never in anybody's list of chats.
-- Nobody is a member: who reads it, and from when, follows from the plan and
-- is worked out at every request, so it cannot lag behind. It therefore has no
-- rows in chat_members, and nothing that starts there (the lists, the guardian
-- rule, names, notices, real time) can reach it.
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.chats DROP CONSTRAINT chats_kind, DROP CONSTRAINT chats_channel_fields,
  ADD CONSTRAINT chats_kind CHECK (kind IN ('channel', 'direct', 'development')) NOT VALID,
  ADD CONSTRAINT chats_channel_fields
    CHECK (kind <> 'channel' OR (name IS NOT NULL AND visibility IS NOT NULL)) NOT VALID,
  -- It says neither what it is about nor whose it is.
  ADD CONSTRAINT chats_development_fields CHECK (kind <> 'development'
    OR num_nonnulls(name, description, leaders_of_group_id, created_by_person_id) = 0) NOT VALID;
ALTER TABLE public.chats VALIDATE CONSTRAINT chats_kind;
ALTER TABLE public.chats VALIDATE CONSTRAINT chats_channel_fields;
ALTER TABLE public.chats VALIDATE CONSTRAINT chats_development_fields;
CREATE INDEX chats_development_idx ON public.chats (club_id) WHERE kind = 'development';

-- What a message says, who the writer was to the plan and which goal it points
-- at, as JSON. AAD `chat_messages:<message id>`, for its earlier texts too.
ALTER TABLE public.chat_messages ADD COLUMN sealed text,
  ADD CONSTRAINT chat_messages_sealed CHECK (sealed IS NULL OR (body = '' AND kind = 'text')) NOT VALID;
ALTER TABLE public.chat_messages VALIDATE CONSTRAINT chat_messages_sealed;
ALTER TABLE public.chat_message_versions ADD COLUMN sealed text,
  ADD CONSTRAINT chat_message_versions_sealed CHECK (sealed IS NULL OR body = '') NOT VALID;
ALTER TABLE public.chat_message_versions VALIDATE CONSTRAINT chat_message_versions_sealed;
SELECT history.enable_history('public.chat_messages', redact => ARRAY['body', 'sealed'], skip_insert => true),
  history.enable_history('public.chat_message_versions', redact => ARRAY['body', 'sealed'], skip_insert => true);

ALTER TABLE public.development_plans
  ADD COLUMN chat_id uuid,
  -- When a person who has turned 18 was told that the guardians are out of it.
  ADD COLUMN adult_told_at timestamptz,
  ADD CONSTRAINT development_plans_chat_fk FOREIGN KEY (club_id, chat_id)
    REFERENCES public.chats (club_id, id);
CREATE UNIQUE INDEX development_plans_chat_unique ON public.development_plans (club_id, chat_id)
  WHERE chat_id IS NOT NULL;
SELECT history.enable_history('public.development_plans',
  redact => ARRAY['person_id', 'person_yes_at', 'person_yes_text', 'guardian_yes_at',
    'guardian_yes_text', 'guardian_yes_by_person_id', 'opened_at', 'asked_at', 'merged_from',
    'chat_id', 'adult_told_at']);

-- How far each has read, for the count of what is new.
CREATE TABLE public.development_plan_reads (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plan_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  last_read_message_id uuid NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT development_plan_reads_unique UNIQUE (plan_id, person_id),
  CONSTRAINT development_plan_reads_plan_fk FOREIGN KEY (club_id, plan_id)
    REFERENCES public.development_plans (club_id, id) ON DELETE CASCADE
);
CREATE INDEX development_plan_reads_plan_idx ON public.development_plan_reads (club_id, plan_id);
CREATE INDEX development_plan_reads_person_idx ON public.development_plan_reads (person_id);
SELECT app.enable_tenant_rls('public.development_plan_reads'),
  app.enable_updated_at('public.development_plan_reads'),
  history.enable_history('public.development_plan_reads', redact => ARRAY['person_id'],
    ignore => ARRAY['last_read_message_id']);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.development_plan_reads TO laganda_app;
GRANT SELECT, DELETE ON public.development_plan_reads TO laganda_retention;
CREATE POLICY system_read ON public.development_plan_reads FOR SELECT TO laganda_app
  USING (app.is_system());
CREATE POLICY readers ON public.development_plan_reads AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (app.is_system() OR (person_id = (SELECT app.current_person_id())
    AND plan_id = ANY ((SELECT app.development_plans_readable())::uuid[])));

-- --- Who reads it, and from when -----------------------------------------------------------

-- A leader reads from the day they began to lead the team, and never what was
-- written before the person chose it. Null: does not lead it now.
CREATE FUNCTION app.development_leader_since(p_person uuid, p_group uuid, p_chosen timestamptz)
  RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN min(gm.valid_from) IS NOT NULL THEN greatest(p_chosen, min(gm.valid_from)) END
  FROM public.group_memberships gm
  WHERE gm.person_id = p_person AND gm.group_id = p_group AND gm.valid_to IS NULL
    AND gm.role_id = ANY (ARRAY(SELECT rp.role_id FROM public.role_permissions rp
      WHERE rp.club_id = gm.club_id AND rp.role_id = gm.role_id
        AND rp.permission = 'group.development_plans.lead'))
$$;

-- Everybody who reads the conversation of a plan now: those who read the plan.
-- developmentRights().reads (TypeScript) is the same rule; a test compares them.
CREATE FUNCTION app.development_conversation_readers(p_plan uuid)
  RETURNS TABLE (person_id uuid, reads_as text, readable_from timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT (app.is_system() OR p_plan = ANY (app.development_plans_readable())) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT a.person_id,
      CASE WHEN bool_or(a.reads_as = 'person') THEN 'person'
        WHEN bool_or(a.reads_as = 'guardian') THEN 'guardian' ELSE 'leader' END,
      min(CASE WHEN a.reads_as = 'leader'
        THEN app.development_leader_since(a.person_id, a.group_id, pg.created_at)
        ELSE '-infinity' END)
    FROM app.development_plan_audience(p_plan) a
    LEFT JOIN public.development_plan_groups pg ON pg.plan_id = p_plan AND pg.group_id = a.group_id
    GROUP BY a.person_id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The conversations that the person reads now, each with the day from when:
-- the rule above, for one person's plans at once. And, for the time of a read
-- that a second safeguarding officer has confirmed, the one that is reported.
CREATE FUNCTION app.development_conversations() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_chats jsonb;
BEGIN
  IF v_me IS NULL THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT coalesce(jsonb_object_agg(x.chat_id, x.since), '{}') INTO v_chats FROM (
    SELECT c.chat_id, min(c.since) AS since FROM (
      SELECT p.chat_id, '-infinity'::timestamptz AS since FROM public.development_plans p
      WHERE p.person_id = ANY (app.development_people())
      UNION ALL
      SELECT p.chat_id, greatest(pg.created_at, led.since)
      FROM (SELECT gm.group_id AS gid, min(gm.valid_from) AS since FROM public.group_memberships gm
        JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
          AND rp.permission = 'group.development_plans.lead'
        WHERE gm.person_id = v_me AND gm.valid_to IS NULL GROUP BY gm.group_id) led
      JOIN public.development_plan_groups pg ON pg.group_id = led.gid AND pg.person_id <> v_me
      JOIN public.development_plans p ON p.id = pg.plan_id AND p.status = 'open' AND p.chat_id IS NOT NULL
      JOIN public.group_memberships own ON own.group_id = led.gid AND own.person_id = pg.person_id
        AND own.valid_to IS NULL AND own.participates
      JOIN public.people pe ON pe.id = p.person_id
      WHERE app.development_team_club(led.gid) IS NOT NULL
        AND app.development_plan_agreed(pe.birth_date, p.person_yes_at IS NOT NULL,
          p.guardian_yes_at IS NOT NULL)
      UNION ALL
      SELECT r.chat_id, '-infinity' FROM public.chat_report_reads x
      JOIN public.chat_reports r ON r.id = x.report_id
      WHERE x.expires_at > now()
        AND (x.requested_by_person_id = v_me OR x.confirmed_by_person_id = v_me)
    ) c WHERE c.chat_id IS NOT NULL GROUP BY c.chat_id) x;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_chats;
END
$$;

-- Other chats' messages are not sealed: for them nothing is looked up.
CREATE POLICY readers ON public.chat_messages AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (sealed IS NULL OR app.is_system()
    OR created_at >= ((SELECT app.development_conversations()) ->> chat_id::text)::timestamptz);
CREATE POLICY readers ON public.chat_message_versions AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (sealed IS NULL OR app.is_system()
    OR EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = message_id));

-- What the endpoint's policy needs to know (from 0210): the chat, and when each
-- team was chosen.
CREATE OR REPLACE FUNCTION app.development_plan_facts(p_plan uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_facts jsonb;
BEGIN
  IF NOT app.is_system() THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT jsonb_build_object('clubId', p.club_id, 'personId', p.person_id, 'birthDate', pe.birth_date,
    'chatId', p.chat_id,
    'ended', p.status = 'ended', 'personYes', p.person_yes_at IS NOT NULL,
    'guardianYes', p.guardian_yes_at IS NOT NULL, 'closed', app.development_plan_closed(p),
    'guardianIds', ARRAY(SELECT g.guardian_person_id FROM public.guardianships g
      WHERE g.ward_person_id = p.person_id AND g.status = 'active' AND g.valid_to IS NULL
        AND g.kind IN ('parent', 'legal_guardian')),
    'teams', coalesce((SELECT jsonb_agg(jsonb_build_object('groupId', pg.group_id,
        'chosenAt', pg.created_at,
        'on', app.development_team_club(pg.group_id) IS NOT NULL,
        'participates', app.participates_in(p.person_id, pg.group_id)))
      FROM public.development_plan_groups pg WHERE pg.plan_id = p.id), '[]'::jsonb))
  INTO v_facts
  FROM public.development_plans p JOIN public.people pe ON pe.id = p.person_id WHERE p.id = p_plan;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_facts;
END
$$;

-- --- Turning 18, and how long it is kept -------------------------------------------------------

-- Those who have turned 18 with a plan that their guardians read, once.
CREATE FUNCTION app.development_plans_of_adults() RETURNS TABLE (plan_id uuid, club_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    UPDATE public.development_plans p SET adult_told_at = now() FROM public.people pe
    WHERE p.status = 'open' AND p.adult_told_at IS NULL AND pe.id = p.person_id
      AND extract(year FROM age((now() AT TIME ZONE 'UTC')::date::timestamp,
        pe.birth_date::timestamp)) >= app.adult_age(NULL)
      AND extract(year FROM age((p.created_at AT TIME ZONE 'UTC')::date::timestamp,
        pe.birth_date::timestamp)) < app.adult_age(NULL)
      AND EXISTS (SELECT 1 FROM public.guardianships g
        WHERE g.ward_person_id = p.person_id AND g.kind IN ('parent', 'legal_guardian'))
    RETURNING p.id, p.club_id;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

CREATE POLICY training_lookup ON public.chats FOR SELECT TO laganda_owner
  USING (kind = 'development' AND app.setting('app.lookup') = 'training');

-- Deletes what is written in a conversation: all of it, or what is older than
-- `p_before`. Nothing while something in it is reported and not settled. A
-- settled case stays, without the messages. Answers the messages' IDs.
CREATE FUNCTION app.delete_development_chat(p_club uuid, p_chat uuid, p_before timestamptz)
  RETURNS uuid[]
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club text := coalesce(current_setting('app.club_id', true), '');
  v_ids uuid[] := '{}';
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  IF EXISTS (SELECT 1 FROM public.chats c WHERE c.id = p_chat AND c.kind = 'development')
    AND NOT EXISTS (SELECT 1 FROM public.chat_reports r
      WHERE r.chat_id = p_chat AND r.status = 'open') THEN
    -- An ID is made on the writer's device, at most a week from when it came.
    v_ids := ARRAY(SELECT m.id FROM public.chat_messages m WHERE m.chat_id = p_chat
      AND (p_before IS NULL OR (m.created_at < p_before
        AND m.id < app.uuidv7_floor(p_before + interval '8 days'))));
    UPDATE public.chat_reports SET message_id = NULL WHERE message_id = ANY (v_ids);
    DELETE FROM public.chat_message_versions WHERE message_id = ANY (v_ids);
    DELETE FROM public.chat_messages WHERE id = ANY (v_ids);
    IF p_before IS NULL THEN
      DELETE FROM public.chats c WHERE c.id = p_chat
        AND NOT EXISTS (SELECT 1 FROM public.chat_reports r WHERE r.chat_id = p_chat);
    END IF;
  END IF;
  PERFORM set_config('app.club_id', v_club, true);
  RETURN v_ids;
END
$$;

-- From 0210, with the conversations: they go with their plan, and a message
-- after three years.
CREATE OR REPLACE FUNCTION app.clean_up_development_plans() RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_rows integer;
  v_total integer := 0;
  v_chat record;
BEGIN
  IF NOT app.is_system() THEN
    RETURN 0;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  DELETE FROM public.development_plan_offers o WHERE o.created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.development_drafts d WHERE d.created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- Ended, turned off, or never begun; and 12 months after the person left.
  DELETE FROM public.development_plans p
  WHERE app.development_plan_deleted_at(p) < now()
    OR (NOT EXISTS (SELECT 1 FROM public.club_memberships cm
        WHERE cm.club_id = p.club_id AND cm.person_id = p.person_id AND cm.valid_to IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.group_memberships gm
        WHERE gm.club_id = p.club_id AND gm.person_id = p.person_id AND gm.valid_to IS NULL)
      AND greatest(p.created_at,
        (SELECT max(cm.valid_to) FROM public.club_memberships cm
          WHERE cm.club_id = p.club_id AND cm.person_id = p.person_id),
        (SELECT max(gm.valid_to) FROM public.group_memberships gm
          WHERE gm.club_id = p.club_id AND gm.person_id = p.person_id)) < now() - interval '12 months');
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- Nothing written is kept longer than three years.
  DELETE FROM public.development_followups f WHERE f.created_at < now() - interval '3 years';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  DELETE FROM public.development_goals g WHERE g.written_at < now() - interval '3 years';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_total := v_total + v_rows;
  -- One whose plan is gone, now or while a report was open; else what is old.
  FOR v_chat IN
    SELECT c.club_id, c.id, EXISTS (SELECT 1 FROM public.development_plans p
      WHERE p.club_id = c.club_id AND p.chat_id = c.id) AS has_plan
    FROM public.chats c WHERE c.kind = 'development' ORDER BY c.club_id, c.id
  LOOP
    v_total := v_total + cardinality(app.delete_development_chat(v_chat.club_id, v_chat.id,
      CASE WHEN v_chat.has_plan THEN now() - interval '3 years' END));
  END LOOP;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_total;
END
$$;

REVOKE EXECUTE ON FUNCTION app.development_leader_since(uuid, uuid, timestamptz),
  app.development_conversation_readers(uuid), app.development_conversations(),
  app.development_plans_of_adults(), app.delete_development_chat(uuid, uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.development_conversation_readers(uuid),
  app.development_conversations(), app.development_plans_of_adults() TO laganda_app;
GRANT EXECUTE ON FUNCTION app.delete_development_chat(uuid, uuid, timestamptz) TO laganda_retention;

-- Erasure (from 0210): the conversation goes with the person's plan, unless
-- something in it is reported: then the daily job takes it when that is settled.
CREATE OR REPLACE FUNCTION privacy.erase_person_development_plans(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_plans uuid[] := ARRAY(SELECT id FROM public.development_plans WHERE person_id = p_person_id);
  v_chats jsonb := (SELECT jsonb_object_agg(chat_id, club_id) FROM public.development_plans
    WHERE person_id = p_person_id AND chat_id IS NOT NULL);
  v_table text;
  v_gone uuid[];
  v_changed boolean := false;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['development_plan_reads', 'development_drafts',
      'development_followups', 'development_goal_items', 'development_goals',
      'development_plan_groups', 'development_plans', 'development_plan_offers'] LOOP
    EXECUTE format('WITH gone AS (DELETE FROM public.%I WHERE %s RETURNING id)
      SELECT coalesce(array_agg(id), ''{}'') FROM gone', v_table, CASE v_table
        WHEN 'development_plan_reads' THEN 'plan_id = ANY ($1) OR person_id = $2'
        WHEN 'development_drafts' THEN 'plan_id = ANY ($1) OR author_person_id = $2'
        WHEN 'development_plans' THEN 'id = ANY ($1)'
        WHEN 'development_plan_offers' THEN 'person_id = $2 OR offered_by_person_id = $2'
        ELSE 'plan_id = ANY ($1)' END) INTO v_gone USING v_plans, p_person_id;
    CONTINUE WHEN cardinality(v_gone) = 0;
    v_changed := true;
    DELETE FROM history.record_changes
    WHERE table_name = 'public.' || v_table AND record_id = ANY (v_gone);
  END LOOP;
  SELECT array_agg(m) INTO v_gone FROM jsonb_each_text(coalesce(v_chats, '{}')) c
  CROSS JOIN LATERAL unnest(app.delete_development_chat(c.value::uuid, c.key::uuid, NULL)) m;
  DELETE FROM history.record_changes
  WHERE table_name = 'public.chat_messages' AND record_id = ANY (v_gone);
  RETURN v_changed;
END
$$;
