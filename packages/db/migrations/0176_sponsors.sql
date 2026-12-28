-- Sponsors (P3.12 parts A, B and D): the club's sponsors, what was agreed
-- with them, what is to be invoiced and when, and where their logos show.
-- - A logo is a row of `public_pictures` with the purpose "sponsor", of one
--   sponsor and for a light or a dark background. The ready one is shown.
-- - What is shown is a matter of dates in app.sponsors_shown(): no job ends
--   an agreement.
-- - No people here: a company's contacts belong to its customer (ADR 0081).

CREATE TABLE public.sponsors (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  kind text DEFAULT 'company' NOT NULL
    CONSTRAINT sponsors_kind CHECK (kind IN ('company', 'private')),
  name text NOT NULL CONSTRAINT sponsors_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  -- Which there are is in packages/shared (SPONSOR_BUSINESSES).
  business text DEFAULT 'other' NOT NULL
    CONSTRAINT sponsors_business CHECK (business ~ '^[a-z][a-z_]{1,29}$'),
  website text CONSTRAINT sponsors_website
    CHECK (website ~ '^https://[^[:space:]]+$' AND char_length(website) <= 300),
  note text CONSTRAINT sponsors_note CHECK (char_length(btrim(note)) BETWEEN 1 AND 2000),
  -- When the club said that a private donor agreed to be shown.
  donor_agreed_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT sponsors_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT sponsors_donor_private CHECK (donor_agreed_at IS NULL OR kind = 'private')
);

-- Private donors past their time, across the clubs.
CREATE INDEX sponsors_private_idx ON public.sponsors (created_at) WHERE kind = 'private';

-- What the club calls its levels, and its hidden folder with the agreements.
CREATE TABLE public.sponsor_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  main_name text CONSTRAINT sponsor_settings_main CHECK (char_length(btrim(main_name)) BETWEEN 1 AND 40),
  partner_name text
    CONSTRAINT sponsor_settings_partner CHECK (char_length(btrim(partner_name)) BETWEEN 1 AND 40),
  supporter_name text
    CONSTRAINT sponsor_settings_supporter CHECK (char_length(btrim(supporter_name)) BETWEEN 1 AND 40),
  document_folder_id uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT sponsor_settings_club_unique UNIQUE (club_id),
  CONSTRAINT sponsor_settings_folder_fk FOREIGN KEY (club_id, document_folder_id)
    REFERENCES public.document_folders (club_id, id)
);

CREATE TABLE public.sponsor_agreements (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  sponsor_id uuid NOT NULL,
  -- Null: for the whole club; else for a group and those below it.
  group_id uuid,
  level text NOT NULL
    CONSTRAINT sponsor_agreements_level CHECK (level IN ('main', 'partner', 'supporter')),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  amount_minor bigint CONSTRAINT sponsor_agreements_amount CHECK (amount_minor > 0),
  currency text NOT NULL CONSTRAINT sponsor_agreements_currency CHECK (currency ~ '^[A-Z]{3}$'),
  -- Goods and services, in words.
  in_kind text CONSTRAINT sponsor_agreements_in_kind CHECK (char_length(btrim(in_kind)) BETWEEN 1 AND 1000),
  -- What the club promised in return.
  promised text
    CONSTRAINT sponsor_agreements_promised CHECK (char_length(btrim(promised)) BETWEEN 1 AND 2000),
  placements text[] DEFAULT '{}' NOT NULL CONSTRAINT sponsor_agreements_placements
    CHECK (placements <@ ARRAY['public_page', 'app_club', 'app_group']::text[]),
  -- `ended`: ended before its last day. The last day itself needs no change.
  status text DEFAULT 'draft' NOT NULL
    CONSTRAINT sponsor_agreements_status CHECK (status IN ('draft', 'active', 'ended')),
  document_id uuid,
  -- When those who manage sponsors were told that it ends.
  reminded_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT sponsor_agreements_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT sponsor_agreements_dates CHECK (ends_on >= starts_on),
  CONSTRAINT sponsor_agreements_something CHECK (status = 'draft' OR num_nonnulls(amount_minor, in_kind) > 0),
  CONSTRAINT sponsor_agreements_group_placement
    CHECK (group_id IS NOT NULL OR NOT 'app_group' = ANY (placements)),
  CONSTRAINT sponsor_agreements_sponsor_fk FOREIGN KEY (club_id, sponsor_id)
    REFERENCES public.sponsors (club_id, id) ON DELETE CASCADE,
  CONSTRAINT sponsor_agreements_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id),
  CONSTRAINT sponsor_agreements_document_fk FOREIGN KEY (club_id, document_id)
    REFERENCES public.documents (club_id, id)
);
-- What is shown.
CREATE INDEX sponsor_agreements_shown_idx ON public.sponsor_agreements (club_id, status, ends_on);
CREATE INDEX sponsor_agreements_sponsor_idx ON public.sponsor_agreements (club_id, sponsor_id);
CREATE INDEX sponsor_agreements_group_idx ON public.sponsor_agreements (club_id, group_id)
  WHERE group_id IS NOT NULL;
CREATE INDEX sponsor_agreements_document_idx ON public.sponsor_agreements (club_id, document_id)
  WHERE document_id IS NOT NULL;
-- The daily reminder, across the clubs.
CREATE INDEX sponsor_agreements_reminder_idx ON public.sponsor_agreements (ends_on)
  WHERE status = 'active' AND reminded_at IS NULL;

CREATE TABLE public.sponsor_instalments (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  agreement_id uuid NOT NULL,
  due_on date NOT NULL,
  amount_minor bigint NOT NULL CONSTRAINT sponsor_instalments_amount CHECK (amount_minor > 0),
  -- The day the treasurer said that it is invoiced (by hand, outside the product).
  handled_on date,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT sponsor_instalments_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT sponsor_instalments_agreement_fk FOREIGN KEY (club_id, agreement_id)
    REFERENCES public.sponsor_agreements (club_id, id) ON DELETE CASCADE
);
CREATE INDEX sponsor_instalments_agreement_idx ON public.sponsor_instalments (club_id, agreement_id);
CREATE INDEX sponsor_instalments_due_idx ON public.sponsor_instalments (club_id, due_on, id)
  WHERE handled_on IS NULL;

SELECT app.enable_tenant_rls('public.sponsors'), app.enable_updated_at('public.sponsors'),
  history.enable_history('public.sponsors');
SELECT app.enable_tenant_rls('public.sponsor_settings'), app.enable_updated_at('public.sponsor_settings'),
  history.enable_history('public.sponsor_settings');
SELECT app.enable_tenant_rls('public.sponsor_agreements'),
  app.enable_updated_at('public.sponsor_agreements'), history.enable_history('public.sponsor_agreements');
SELECT app.enable_tenant_rls('public.sponsor_instalments'),
  app.enable_updated_at('public.sponsor_instalments'),
  history.enable_history('public.sponsor_instalments');
-- The daily job starts across the clubs.
CREATE POLICY system_read ON public.sponsor_agreements FOR SELECT USING (app.is_system());
CREATE POLICY system_read ON public.sponsors FOR SELECT USING (app.is_system());
--> statement-breakpoint

ALTER TABLE public.public_pictures
  DROP CONSTRAINT public_pictures_purpose,
  ADD CONSTRAINT public_pictures_purpose CHECK (purpose IN ('logo', 'post', 'header', 'sponsor')),
  ADD COLUMN sponsor_id uuid,
  ADD COLUMN background text
    CONSTRAINT public_pictures_background CHECK (background IN ('light', 'dark')),
  ADD CONSTRAINT public_pictures_of_a_sponsor
    CHECK ((purpose = 'sponsor') = (sponsor_id IS NOT NULL)
      AND (purpose = 'sponsor') = (background IS NOT NULL)),
  ADD CONSTRAINT public_pictures_sponsor_fk FOREIGN KEY (club_id, sponsor_id)
    REFERENCES public.sponsors (club_id, id) ON DELETE CASCADE;
CREATE INDEX public_pictures_sponsor_idx ON public.public_pictures (club_id, sponsor_id, background)
  WHERE sponsor_id IS NOT NULL;
--> statement-breakpoint

-- Whether an agreement is shown today: by its dates in the club's time, its
-- sponsor, and for a private donor that they agreed.
CREATE FUNCTION app.sponsor_agreements_now(p_club uuid, p_placement text)
  RETURNS TABLE (agreement_id uuid, sponsor_id uuid, group_id uuid, level text, restricted boolean)
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.id, a.sponsor_id, a.group_id, a.level,
    s.business IN ('alcohol', 'gambling', 'tobacco', 'loans')
  FROM public.sponsor_agreements a
  JOIN public.sponsors s ON s.club_id = a.club_id AND s.id = a.sponsor_id
  JOIN public.clubs c ON c.id = a.club_id
  WHERE a.club_id = p_club AND a.status = 'active' AND p_placement = ANY (a.placements)
    AND (now() AT TIME ZONE c.time_zone)::date BETWEEN a.starts_on AND a.ends_on
    AND s.archived_at IS NULL AND (s.kind = 'company' OR s.donor_agreed_at IS NOT NULL)
$$;

-- Whether a group, or one below it, has children as members.
CREATE FUNCTION app.has_childrens_group(p_club uuid, p_group uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_ancestors t
    JOIN public.groups g ON g.id = t.group_id AND g.archived_at IS NULL
    WHERE t.club_id = p_club AND t.ancestor_id = p_group AND app.is_childrens_group(t.group_id))
$$;

-- The sponsors of a place, once each, by their highest level. Advertisements
-- that may not be aimed at children (P3.12 decision 4) are never on the
-- public pages, never where a group's members are children, and never shown
-- for an agreement of such a group.
CREATE FUNCTION app.sponsors_shown(p_club uuid, p_placement text, p_group uuid DEFAULT NULL)
  RETURNS jsonb
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH shown AS (
    SELECT n.sponsor_id,
      min(CASE n.level WHEN 'main' THEN 1 WHEN 'partner' THEN 2 ELSE 3 END) AS rank
    FROM app.sponsor_agreements_now(p_club, p_placement) n
    WHERE (p_placement <> 'app_group' OR EXISTS (
        SELECT 1 FROM public.group_ancestors t
        WHERE t.club_id = p_club AND t.group_id = p_group AND t.ancestor_id = n.group_id))
      AND (NOT n.restricted OR (p_placement <> 'public_page'
        AND (n.group_id IS NULL OR NOT app.has_childrens_group(p_club, n.group_id))
        AND (p_group IS NULL OR NOT app.has_childrens_group(p_club, p_group))))
    GROUP BY n.sponsor_id
  ), logos AS (
    SELECT DISTINCT ON (p.sponsor_id, p.background) p.sponsor_id, p.background,
      jsonb_build_object('id', p.id, 'width', p.width, 'height', p.height) AS logo
    FROM public.public_pictures p
    WHERE p.club_id = p_club AND p.sponsor_id IN (SELECT sponsor_id FROM shown) AND p.status = 'ready'
    ORDER BY p.sponsor_id, p.background, p.id DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'website', s.website,
      'level', (ARRAY['main', 'partner', 'supporter'])[x.rank],
      'logo', (SELECT l.logo FROM logos l WHERE l.sponsor_id = s.id AND l.background = 'light'),
      'darkLogo', (SELECT l.logo FROM logos l WHERE l.sponsor_id = s.id AND l.background = 'dark'))
    ORDER BY x.rank, lower(s.name), s.id), '[]')
  FROM (SELECT * FROM shown ORDER BY rank, sponsor_id LIMIT 60) x
  JOIN public.sponsors s ON s.club_id = p_club AND s.id = x.sponsor_id
$$;

-- For a member (P3.12 decision 3): nothing unless everyone the request is
-- for (the caller, and the person they act for) is an adult in the club's
-- country. An unknown birth date is a child's. Null: no such group.
CREATE FUNCTION app.sponsors_for(p_club uuid, p_group uuid, p_people uuid[]) RETURNS jsonb
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_group IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.groups g WHERE g.club_id = p_club AND g.id = p_group) THEN NULL
    WHEN cardinality(p_people) > 0 AND cardinality(p_people) = (
      SELECT count(*) FROM public.people p JOIN public.clubs c ON c.id = p_club
      WHERE p.id = ANY (p_people) AND p.birth_date <= ((now() AT TIME ZONE c.time_zone)::date
        - make_interval(years => app.adult_age(c.country))))
      THEN app.sponsors_shown(p_club, CASE WHEN p_group IS NULL THEN 'app_club' ELSE 'app_group' END,
        p_group)
    ELSE '[]'::jsonb END
$$;

-- For everyone (the block "Sponsorer" and the endpoint of the public pages).
CREATE FUNCTION app.public_sponsors(p_club uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  IF app.public_block_shown(p_club, 'sponsors') THEN
    v_result := app.sponsors_shown(p_club, 'public_page');
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN coalesce(v_result, '[]');
END
$$;
--> statement-breakpoint

-- As in 0104, with the sponsors: the agreement already says that they are to
-- be on the public pages, so the block is there until the club hides it.
CREATE OR REPLACE FUNCTION app.public_block_shown(p_club uuid, p_key text) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(
    (SELECT (b ->> 'shown')::boolean FROM public.club_public_sites s,
       jsonb_array_elements(s.blocks) b
     WHERE s.club_id = p_club AND b ->> 'key' = p_key LIMIT 1),
    p_key IN ('about', 'groups', 'contacts', 'sponsors')
      AND EXISTS (SELECT 1 FROM public.club_public_sites s WHERE s.club_id = p_club))
$$;

-- As in 0171: a visitor may fetch the logo of a sponsor that the page shows.
CREATE OR REPLACE FUNCTION app.public_picture_version(p_club uuid, p_picture uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_post record;
  v_version integer;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT pp.version INTO v_version FROM public.public_pictures pp
  JOIN public.club_looks l ON l.club_id = pp.club_id
    AND pp.id IN (l.logo_picture_id, l.header_picture_id)
  WHERE pp.club_id = p_club AND pp.id = p_picture AND pp.status = 'ready';
  IF v_version IS NULL AND app.public_block_shown(p_club, 'sponsors') THEN
    SELECT pp.version INTO v_version FROM public.public_pictures pp
    WHERE pp.club_id = p_club AND pp.id = p_picture AND pp.status = 'ready'
      AND pp.sponsor_id IN (SELECT n.sponsor_id FROM app.sponsor_agreements_now(p_club, 'public_page') n
        WHERE NOT n.restricted);
  END IF;
  IF v_version IS NULL THEN
    SELECT p.id, p.kind, p.group_id INTO v_post FROM public.public_pictures pp
    JOIN public.public_posts p ON p.id = pp.post_id
    WHERE pp.club_id = p_club AND pp.id = p_picture AND p.status = 'published';
    IF FOUND AND (CASE WHEN v_post.group_id IS NULL THEN app.public_block_shown(p_club, 'news')
      ELSE EXISTS (SELECT 1 FROM app.public_group_states(p_club, v_post.group_id) st
        WHERE CASE v_post.kind WHEN 'match_report' THEN 'match_reports' ELSE 'blog' END
          = ANY (st.items)) END) THEN
      SELECT x.version INTO v_version FROM app.public_post_pictures(p_club, ARRAY[v_post.id]) x
      WHERE x.picture_id = p_picture;
    END IF;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_version;
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.sponsor_agreements_now(uuid, text), app.has_childrens_group(uuid, uuid),
  app.sponsors_shown(uuid, text, uuid), app.sponsors_for(uuid, uuid, uuid[]),
  app.public_sponsors(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sponsor_agreements_now(uuid, text), app.has_childrens_group(uuid, uuid),
  app.sponsors_shown(uuid, text, uuid), app.sponsors_for(uuid, uuid, uuid[]),
  app.public_sponsors(uuid) TO laganda_app;
--> statement-breakpoint

-- The permissions: club.sponsors.read for the board, the treasurer and club
-- managers, club.sponsors.manage for club managers. As in 0110: the lines are
-- added to the function as it stands in the database.
DO $$
DECLARE
  v_definition text := pg_get_functiondef('app.builtin_role_template()'::regprocedure);
  v_end CONSTANT text := E'\n  ) AS t (template_key, scope, permission)';
BEGIN
  IF strpos(v_definition, v_end) = 0 THEN
    RAISE EXCEPTION 'app.builtin_role_template() has changed: add the lines of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_end,
    E',\n    (''club_manager'', ''club'', ''club.sponsors.manage'')'
    || (SELECT string_agg(E',\n    (''' || r || ''', ''club'', ''club.sponsors.read'')', '')
        FROM unnest(ARRAY['club_manager', 'chair', 'vice_chair', 'treasurer', 'secretary',
          'board_member', 'deputy_board_member']) r)
    || v_end);
END
$$;
--> statement-breakpoint

INSERT INTO public.club_type_role_permissions (club_type_role_id, permission)
SELECT r.id, t.permission
FROM app.builtin_role_template() t
JOIN public.club_type_roles r ON r.scope = t.scope AND r.key = t.template_key
WHERE t.permission IN ('club.sponsors.read', 'club.sponsors.manage')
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
      WHERE t.permission IN ('club.sponsors.read', 'club.sponsors.manage')
      ON CONFLICT (role_id, permission) DO NOTHING
      RETURNING role_id)
    UPDATE public.roles SET version = version + 1
    WHERE club_id = v_club AND id IN (SELECT DISTINCT role_id FROM added);
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
