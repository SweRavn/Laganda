-- Names in the chat (P3.44, ADR 0047): who a message names with "@". The text
-- holds `@{id}`, the ID of a row here, never a name: the name is written when
-- somebody reads it. A row stays when an edit takes the name away (earlier
-- versions and reported messages show who was named); it goes with the message.
CREATE TABLE public.chat_message_mentions (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  message_id uuid NOT NULL REFERENCES public.chat_messages (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX chat_message_mentions_message_idx ON public.chat_message_mentions (message_id);
CREATE INDEX chat_message_mentions_person_idx ON public.chat_message_mentions (person_id, message_id);
SELECT app.enable_tenant_rls('public.chat_message_mentions'),
  app.enable_updated_at('public.chat_message_mentions'),
  history.enable_history('public.chat_message_mentions', skip_insert => true);
-- privacy.erase_person runs as the retention role.
GRANT SELECT, DELETE ON public.chat_message_mentions TO laganda_retention;
--> statement-breakpoint

-- Whether these people are in the chat now or were, one row each by their own
-- membership; nobody: never. In a section's or collection's channel some see
-- only a number of those it reaches (P3.20, ADR 0069): p_shown is then whom
-- they see among them, and `hidden` says that somebody is not (their parents,
-- added for them, neither). The same rule as the list of the chat's members.
CREATE FUNCTION app.chat_people_to_name(p_chat uuid, p_people uuid[], p_shown uuid[])
  RETURNS TABLE (person_id uuid, status text, hidden boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT cm.person_id, cm.status, p_shown IS NOT NULL AND cm.person_id <> ALL (p_shown) AND CASE
    WHEN cm.reason IN ('group_tree', 'collection') THEN true
    WHEN cm.reason = 'guardian_auto' THEN coalesce((
      SELECT bool_and(w.reason IN ('group_tree', 'collection') AND w.person_id <> ALL (p_shown))
      FROM public.guardianships g
      JOIN public.chat_members w ON w.chat_id = p_chat AND w.person_id = g.ward_person_id
        AND w.status <> 'left'
      WHERE g.guardian_person_id = cm.person_id AND g.valid_to IS NULL AND g.status = 'active'
        AND g.kind IN ('parent', 'legal_guardian')), false)
    ELSE false END
  FROM public.chat_members cm
  WHERE cm.chat_id = p_chat AND cm.person_id = ANY (p_people)
    AND cm.club_id = (SELECT app.current_club_id())
$$;
REVOKE ALL ON FUNCTION app.chat_people_to_name(uuid, uuid[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.chat_people_to_name(uuid, uuid[], uuid[]) TO laganda_app;
--> statement-breakpoint

-- A token takes more room than most names: 4,000 characters as they are
-- written, with 50 names in them, are at most 6,000 as they are kept.
ALTER TABLE public.chat_messages DROP CONSTRAINT chat_messages_body_length,
  ADD CONSTRAINT chat_messages_body_length CHECK (char_length(body) <= 6000) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.chat_messages VALIDATE CONSTRAINT chat_messages_body_length;
--> statement-breakpoint

-- Somebody who is erased is no longer named: without the row, the text says "someone".
CREATE FUNCTION privacy.erase_person_chat_mentions(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.chat_message_mentions WHERE person_id = p_person_id;
  RETURN FOUND;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_chat_mentions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_chat_mentions(uuid) TO laganda_retention;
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
    E'\n  -- Where they are named in the chats (P3.44).'
    || E'\n  v_changed := privacy.erase_person_chat_mentions(p_person_id) OR v_changed;\n' || v_before);
END
$$;
