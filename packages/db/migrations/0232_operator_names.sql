-- SPDX-License-Identifier: AGPL-3.0-only
-- An operator appointed on the server (the installer) has no short name, and
-- the console called them "without a name". Their own name is shown instead, to
-- the other operators only; a protected identity still has none.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE POLICY operator_names ON public.platform_operators FOR SELECT TO laganda_owner
  USING ((SELECT app.setting('app.lookup')) = 'forum');
--> statement-breakpoint
CREATE FUNCTION app.operator_name(p_person uuid) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_name text;
BEGIN
  IF NOT coalesce(app.is_platform_operator(), false) THEN
    RETURN NULL;
  END IF;
  -- The lookup that app.forum_shown() needs: people and their protection.
  PERFORM set_config('app.lookup', 'forum', true);
  SELECT nullif(btrim(concat_ws(' ', p.given_name, p.family_name)), '') INTO v_name
  FROM public.people p WHERE p.id = p_person AND app.forum_shown(p.id)
    AND EXISTS (SELECT 1 FROM public.platform_operators o WHERE o.person_id = p.id);
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_name;
END
$$;
REVOKE EXECUTE ON FUNCTION app.operator_name(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.operator_name(uuid) TO laganda_app;
