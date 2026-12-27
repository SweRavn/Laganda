-- The club's data protection contact, part B (P3.31, ADR 0091): assessments.
-- - `privacy_assessments`: before a sensitive function is turned on somebody
--   writes what it is for, who sees it and the risks; the contact advises and
--   the board or a club manager decides. One row per version. The functions
--   are a registry in the code (ASSESSED_FUNCTIONS), so a new one needs no
--   migration. The texts are about the function and are not sealed.
-- - Clubs that have the public page or squads on it already keep them and get
--   a row that asks them to write; the daily job tells them once.
-- - Two permissions: `.advise` for the data protection contact, `.decide` for
--   club managers and the board.
-- Expand only: the previous release keeps working on this schema.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

CREATE TABLE public.privacy_assessments (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  function_key text NOT NULL
    CONSTRAINT privacy_assessments_function CHECK (function_key ~ '^[a-z][a-z_]{1,39}$'),
  version integer NOT NULL,
  -- `asked`: the function was on before assessments existed.
  state text NOT NULL CONSTRAINT privacy_assessments_state CHECK (state IN ('asked', 'waiting', 'decided')),
  purpose text,
  audience text,
  risks text,
  measures text,
  written_by_person_id uuid REFERENCES public.people (id),
  written_at timestamptz,
  advice text CONSTRAINT privacy_assessments_advice
    CHECK (advice IN ('go_ahead', 'with_changes', 'advise_against')),
  advice_text text,
  advised_by_person_id uuid REFERENCES public.people (id),
  advised_at timestamptz,
  decision text CONSTRAINT privacy_assessments_decision CHECK (decision IN ('on', 'off')),
  decision_reason text,
  decided_by_person_id uuid REFERENCES public.people (id),
  decided_at timestamptz,
  -- When the club was told that it is asked.
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The list, and the latest version of a function.
  CONSTRAINT privacy_assessments_version UNIQUE (club_id, function_key, version),
  CONSTRAINT privacy_assessments_written CHECK (CASE WHEN written_at IS NULL
    THEN num_nonnulls(purpose, audience, risks, measures, advice) = 0
    ELSE num_nulls(purpose, audience, risks) = 0 END),
  CONSTRAINT privacy_assessments_advised CHECK ((advice IS NULL) = (advised_at IS NULL)),
  CONSTRAINT privacy_assessments_states CHECK (CASE state
    WHEN 'asked' THEN written_at IS NULL AND decision IS NULL
    WHEN 'waiting' THEN written_at IS NOT NULL AND decision IS NULL
    ELSE decision IS NOT NULL AND decided_at IS NOT NULL END),
  -- Against the advice, or without an assessment: possible, with the reason.
  CONSTRAINT privacy_assessments_reason CHECK (decision IS DISTINCT FROM 'on' OR decision_reason IS NOT NULL
    OR (written_at IS NOT NULL AND advice IS DISTINCT FROM 'advise_against'))
);
CREATE UNIQUE INDEX privacy_assessments_open_unique ON public.privacy_assessments (club_id, function_key)
  WHERE state <> 'decided';
-- The daily job, across the clubs.
CREATE INDEX privacy_assessments_untold_idx ON public.privacy_assessments (club_id)
  WHERE state = 'asked' AND told_at IS NULL;
CREATE INDEX privacy_assessments_decided_idx ON public.privacy_assessments (decided_at)
  WHERE state = 'decided';
--> statement-breakpoint
SELECT app.enable_updated_at('public.privacy_assessments'),
  app.enable_tenant_rls('public.privacy_assessments'),
  history.enable_history('public.privacy_assessments');
CREATE POLICY system_read ON public.privacy_assessments FOR SELECT TO laganda_app USING (app.is_system());
--> statement-breakpoint

-- Who advises and who decides, in the template, the club types and the clubs.
ALTER FUNCTION app.builtin_role_template() RENAME TO builtin_role_template_before_0162;
CREATE FUNCTION app.builtin_role_template()
  RETURNS TABLE (template_key text, scope text, permission text)
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM app.builtin_role_template_before_0162()
  UNION ALL
  SELECT * FROM (VALUES
    ('data_protection_contact', 'club', 'club.privacy.assessments.advise'),
    ('club_manager', 'club', 'club.privacy.assessments.decide'),
    ('chair', 'club', 'club.privacy.assessments.decide'),
    ('vice_chair', 'club', 'club.privacy.assessments.decide'),
    ('treasurer', 'club', 'club.privacy.assessments.decide'),
    ('secretary', 'club', 'club.privacy.assessments.decide'),
    ('board_member', 'club', 'club.privacy.assessments.decide')
  ) AS t (template_key, scope, permission)
$$;
--> statement-breakpoint
INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission LIKE 'club.privacy.assessments.%'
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
      WHERE t.permission LIKE 'club.privacy.assessments.%'
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
    -- What is on for everyone to see now stays on; the club is asked to write.
    INSERT INTO public.privacy_assessments (club_id, function_key, version, state)
    SELECT v_club, f.key, 1, 'asked'
    FROM public.clubs c
    JOIN public.club_public_sites s ON s.club_id = c.id AND s.turned_on_at IS NOT NULL
    CROSS JOIN LATERAL (VALUES ('public_page'), (CASE c.public_squads
      WHEN 'adults' THEN 'public_squads' WHEN 'all' THEN 'public_squads_children' END)) AS f (key)
    WHERE c.id = v_club AND f.key IS NOT NULL;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
