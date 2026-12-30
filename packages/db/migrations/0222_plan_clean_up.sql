-- The nightly clean-up of development plans (0221) opened every conversation
-- each night. It now opens only those without a plan and those more than
-- three years old, the only ones where something can have to go.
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
    FROM public.chats c WHERE c.kind = 'development'
      -- Nothing in a conversation is older than the conversation itself.
      AND (NOT EXISTS (SELECT 1 FROM public.development_plans p
          WHERE p.club_id = c.club_id AND p.chat_id = c.id)
        OR c.created_at < now() - interval '3 years')
    ORDER BY c.club_id, c.id
  LOOP
    v_total := v_total + cardinality(app.delete_development_chat(v_chat.club_id, v_chat.id,
      CASE WHEN v_chat.has_plan THEN now() - interval '3 years' END));
  END LOOP;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_total;
END
$$;
