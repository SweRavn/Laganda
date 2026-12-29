-- P3.40 part B (ADR 0102 decisions 2-6): the check before members are invoiced.
-- - `fee_settings.attendance_limit_percent`: the club's limit; null: off.
-- - `fee_run_people`: those a fee run's preview has found below the limit
--   (`below_limit`), and those the treasurer has left out of the run. Never a
--   share, a date or a count: only that the person is below. They go with the
--   preview; when the run is sent only those left out stay, by whom, and what
--   the leaders answered. No record history: it would keep what is deleted.
-- - `fee_run_people_groups`: the groups it is about, whether their leaders
--   have been asked and what they answered.
-- - `fee_invoice_runs.left_out` and `.not_checked`: how many, never who.

ALTER TABLE public.fee_settings
  ADD COLUMN attendance_limit_percent smallint
    CONSTRAINT fee_settings_attendance_limit CHECK (attendance_limit_percent BETWEEN 1 AND 100);
ALTER TABLE public.fee_invoice_runs
  ADD COLUMN left_out integer NOT NULL DEFAULT 0
    CONSTRAINT fee_invoice_runs_left_out CHECK (left_out >= 0),
  ADD COLUMN not_checked integer
    CONSTRAINT fee_invoice_runs_not_checked CHECK (not_checked >= 0);
--> statement-breakpoint

CREATE TABLE public.fee_run_people (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL,
  run_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.people (id),
  below_limit boolean NOT NULL DEFAULT false,
  left_out_at timestamptz,
  -- Null too when whoever did it has been erased.
  left_out_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_run_people_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT fee_run_people_unique UNIQUE (club_id, run_id, person_id),
  CONSTRAINT fee_run_people_run_fk FOREIGN KEY (club_id, run_id)
    REFERENCES public.fee_invoice_runs (club_id, id) ON DELETE CASCADE,
  CONSTRAINT fee_run_people_left_out CHECK (left_out_by_person_id IS NULL OR left_out_at IS NOT NULL)
);
CREATE INDEX fee_run_people_person_idx ON public.fee_run_people (person_id);
CREATE INDEX fee_run_people_left_out_by_idx ON public.fee_run_people (left_out_by_person_id)
  WHERE left_out_by_person_id IS NOT NULL;

CREATE TABLE public.fee_run_people_groups (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL,
  run_person_id uuid NOT NULL,
  group_id uuid NOT NULL,
  asked_at timestamptz,
  answer text CONSTRAINT fee_run_people_groups_answer CHECK (answer IN ('still_here', 'has_stopped')),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT fee_run_people_groups_unique UNIQUE (club_id, run_person_id, group_id),
  CONSTRAINT fee_run_people_groups_person_fk FOREIGN KEY (club_id, run_person_id)
    REFERENCES public.fee_run_people (club_id, id) ON DELETE CASCADE,
  CONSTRAINT fee_run_people_groups_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE,
  CONSTRAINT fee_run_people_groups_asked CHECK (answer IS NULL OR asked_at IS NOT NULL)
);
-- What a group's leaders are asked.
CREATE INDEX fee_run_people_groups_group_idx ON public.fee_run_people_groups (club_id, group_id);

SELECT app.enable_tenant_rls('public.fee_run_people'),
  app.enable_updated_at('public.fee_run_people'),
  app.enable_tenant_rls('public.fee_run_people_groups'),
  app.enable_updated_at('public.fee_run_people_groups');
GRANT SELECT, UPDATE, DELETE ON public.fee_run_people, public.fee_run_people_groups TO laganda_retention;
--> statement-breakpoint

-- The run is sent, whoever says so (the API's job, or the worker when it ends
-- a run that stopped): the warnings go. Those left out stay with the answers.
CREATE FUNCTION app.fee_run_sent() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.fee_run_people
  WHERE club_id = NEW.club_id AND run_id = NEW.id AND left_out_at IS NULL;
  DELETE FROM public.fee_run_people_groups g USING public.fee_run_people p
  WHERE p.club_id = NEW.club_id AND p.run_id = NEW.id
    AND g.club_id = p.club_id AND g.run_person_id = p.id AND g.answer IS NULL;
  UPDATE public.fee_run_people SET below_limit = false
  WHERE club_id = NEW.club_id AND run_id = NEW.id AND below_limit;
  RETURN NULL;
END
$$;
CREATE TRIGGER fee_invoice_runs_sent AFTER UPDATE OF status ON public.fee_invoice_runs
  FOR EACH ROW WHEN (NEW.status = 'confirmed' AND OLD.status <> 'confirmed')
  EXECUTE FUNCTION app.fee_run_sent();
--> statement-breakpoint

-- Who may be asked whether somebody is still in a group: those who lead it
-- (there or in the section above) and read its attendance, but never the
-- person or one of their guardians, who would answer about their own invoice.
-- One rule for the API (is there anybody to ask?) and the worker (whom to tell).
CREATE FUNCTION app.member_question_leaders(p_club uuid, p_group uuid, p_person uuid)
  RETURNS TABLE (person_id uuid)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT DISTINCT gm.person_id
  FROM public.group_ancestors ga
  JOIN public.groups g ON g.club_id = ga.club_id AND g.id = ga.ancestor_id
    AND (ga.depth = 0 OR g.kind = 'section')
  JOIN public.group_memberships gm ON gm.club_id = ga.club_id AND gm.group_id = ga.ancestor_id
    AND gm.valid_to IS NULL
  WHERE ga.club_id = p_club AND ga.group_id = p_group
    AND EXISTS (SELECT 1 FROM public.role_permissions rp
      WHERE rp.club_id = gm.club_id AND rp.role_id = gm.role_id AND rp.permission = 'group.lead')
    AND EXISTS (SELECT 1 FROM public.role_permissions rp
      WHERE rp.club_id = gm.club_id AND rp.role_id = gm.role_id AND rp.permission IN
        ('group.attendance.read', 'group.activities.manage', 'activity.responses.read'))
    AND gm.person_id <> p_person
    AND NOT EXISTS (SELECT 1 FROM public.guardianships w
      WHERE w.ward_person_id = p_person AND w.guardian_person_id = gm.person_id
        AND w.status = 'active' AND w.valid_to IS NULL)
$$;
REVOKE EXECUTE ON FUNCTION app.member_question_leaders(uuid, uuid, uuid), app.fee_run_sent() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_question_leaders(uuid, uuid, uuid) TO laganda_app;
--> statement-breakpoint

-- Erasure: not accounting records, so nothing of it is kept.
CREATE FUNCTION privacy.erase_person_fee_checks(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_changed boolean;
BEGIN
  DELETE FROM public.fee_run_people WHERE person_id = p_person_id;
  v_changed := FOUND;
  UPDATE public.fee_run_people SET left_out_by_person_id = NULL
  WHERE left_out_by_person_id = p_person_id;
  RETURN v_changed OR FOUND;
END
$$;
REVOKE EXECUTE ON FUNCTION privacy.erase_person_fee_checks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.erase_person_fee_checks(uuid) TO laganda_retention;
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
    E'\n  -- The check before invoicing (P3.40, ADR 0102).'
    || E'\n  v_changed := privacy.erase_person_fee_checks(p_person_id) OR v_changed;\n' || v_before);
END
$$;
--> statement-breakpoint
-- A former member's profile takes with it that they were once left out.
DO $$
DECLARE
  v_definition text;
  v_before CONSTANT text := E'\n  -- Their account for payouts (P3.9';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT v_definition FROM pg_proc p
  WHERE p.pronamespace = 'privacy'::regnamespace AND p.proname = 'purge_former_member';
  IF strpos(v_definition, v_before) = 0 THEN
    RAISE EXCEPTION 'privacy.purge_former_member() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_before,
    E'\n  -- The check before invoicing (P3.40).'
    || E'\n  DELETE FROM public.fee_run_people WHERE club_id = p_club_id AND person_id = p_person_id;'
    || v_before);
END
$$;
