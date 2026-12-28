-- The club's header (P3.32 part B, ADR 0092): the style that the public page
-- already had, for members' pages and the app too, and what is behind its
-- text: a ready-made pattern or the club's own picture, never both.
-- - `club_public_sites.theme` is written alongside, like the colours (0147),
--   for the version before this one. The column goes with the others later.
-- - A header picture is a row of `public_pictures` with the purpose "header".
--   Whoever uploads one says that nobody can be recognised in it.

ALTER TABLE public.club_looks
  -- Null: the plain one ("clear").
  ADD COLUMN header_style text
    CONSTRAINT club_looks_header_style CHECK (header_style IN ('clear', 'bold', 'classic')),
  -- Which there are is in packages/shared (HEADER_PATTERNS).
  ADD COLUMN header_pattern text
    CONSTRAINT club_looks_header_pattern CHECK (header_pattern ~ '^[a-z][a-z_]{1,29}$'),
  ADD COLUMN header_picture_id uuid,
  ADD CONSTRAINT club_looks_one_backdrop
    CHECK (header_pattern IS NULL OR header_picture_id IS NULL),
  ADD CONSTRAINT club_looks_header_picture_fk FOREIGN KEY (club_id, header_picture_id)
    REFERENCES public.public_pictures (club_id, id);
--> statement-breakpoint
ALTER TABLE public.public_pictures
  DROP CONSTRAINT public_pictures_purpose,
  ADD CONSTRAINT public_pictures_purpose CHECK (purpose IN ('logo', 'post', 'header')),
  ADD CONSTRAINT public_pictures_of_a_header
    CHECK (purpose <> 'header' OR recognisable IS NOT DISTINCT FROM 'nobody');
--> statement-breakpoint

-- What clubs have chosen for their public page is their look.
DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs ORDER BY id LOOP
    PERFORM set_config('app.club_id', v_club::text, true);
    INSERT INTO public.club_looks AS l (club_id, header_style, logo_picture_id)
    SELECT s.club_id, s.theme, s.logo_picture_id FROM public.club_public_sites s
    WHERE s.club_id = v_club AND s.theme <> 'clear'
    ON CONFLICT (club_id) DO UPDATE SET header_style = excluded.header_style
      WHERE l.header_style IS DISTINCT FROM excluded.header_style;
  END LOOP;
  PERFORM set_config('app.club_id', '', true);
END
$$;
--> statement-breakpoint

-- As in 0147, with the style.
CREATE OR REPLACE FUNCTION app.mirror_club_look() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.club_id ELSE NEW.club_id END;
  v_primary text := CASE WHEN TG_OP <> 'DELETE' THEN NEW.primary_colour END;
  v_accent text := CASE WHEN TG_OP <> 'DELETE' THEN NEW.accent_colour END;
  v_logo uuid := CASE WHEN TG_OP <> 'DELETE' THEN NEW.logo_picture_id END;
  v_theme text := CASE WHEN TG_OP <> 'DELETE' THEN NEW.header_style END;
  -- A logo alone leaves the colours of a page that never chose any.
  v_colours boolean := CASE TG_OP
    WHEN 'INSERT' THEN NEW.primary_colour IS NOT NULL OR NEW.variant IS NOT NULL
    WHEN 'UPDATE' THEN (NEW.variant, NEW.primary_colour, NEW.accent_colour)
      IS DISTINCT FROM (OLD.variant, OLD.primary_colour, OLD.accent_colour)
    ELSE true END;
BEGIN
  UPDATE public.club_public_sites s SET
    primary_colour = CASE WHEN v_colours THEN coalesce(v_primary, '#7f5bb5') ELSE s.primary_colour END,
    accent_colour = CASE WHEN v_colours THEN v_accent ELSE s.accent_colour END,
    logo_picture_id = v_logo,
    theme = coalesce(v_theme, 'clear')
  WHERE s.club_id = v_club;
  RETURN NULL;
END
$$;
CREATE OR REPLACE FUNCTION app.site_from_club_look() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_look public.club_looks;
BEGIN
  SELECT * INTO v_look FROM public.club_looks l WHERE l.club_id = NEW.club_id;
  IF FOUND THEN
    NEW.primary_colour := coalesce(v_look.primary_colour, NEW.primary_colour);
    NEW.accent_colour := v_look.accent_colour;
    NEW.logo_picture_id := v_look.logo_picture_id;
    NEW.theme := coalesce(v_look.header_style, NEW.theme);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- As in 0147, with the header: the same one row, so /me/clubs reads nothing more.
CREATE OR REPLACE FUNCTION app.club_look_of(p_club uuid, p_profile_key text, p_profile uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_look public.club_looks;
  v_family text;
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  SELECT * INTO v_look FROM public.club_looks l WHERE l.club_id = p_club;
  IF p_profile IS NOT NULL THEN
    SELECT p.content->>'family' INTO v_family FROM public.activity_profiles p
    WHERE p.id = p_profile;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN jsonb_build_object('variant', v_look.variant, 'primaryColour', v_look.primary_colour,
    'accentColour', v_look.accent_colour,
    'logo', CASE WHEN v_look.logo_picture_id IS NOT NULL
      THEN jsonb_build_object('id', v_look.logo_picture_id) END,
    'headerStyle', v_look.header_style, 'headerPattern', v_look.header_pattern,
    'headerPicture', CASE WHEN v_look.header_picture_id IS NOT NULL
      THEN jsonb_build_object('id', v_look.header_picture_id) END,
    'profileKey', p_profile_key, 'family', v_family);
END
$$;
--> statement-breakpoint

-- As in 0147, with the size of both pictures.
CREATE OR REPLACE FUNCTION app.club_look(p_club uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_look jsonb;
  v_sizes jsonb;
BEGIN
  SELECT app.club_look_of(c.id, c.profile_key, c.profile_id) INTO v_look
  FROM public.clubs c WHERE c.id = p_club;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF coalesce(v_look->'logo'->>'id', v_look->'headerPicture'->>'id') IS NOT NULL THEN
    PERFORM set_config('app.club_id', p_club::text, true);
    SELECT jsonb_object_agg(p.id, jsonb_build_object('id', p.id, 'width', p.width,
      'height', p.height)) INTO v_sizes
    FROM public.public_pictures p
    WHERE p.club_id = p_club AND p.status = 'ready' AND p.id IN
      ((v_look->'logo'->>'id')::uuid, (v_look->'headerPicture'->>'id')::uuid);
    PERFORM set_config('app.club_id', v_prev, true);
    v_look := v_look || jsonb_build_object('logo', v_sizes->(v_look->'logo'->>'id'),
      'headerPicture', v_sizes->(v_look->'headerPicture'->>'id'));
  END IF;
  RETURN v_look;
END
$$;
--> statement-breakpoint

-- As in 0147: a visitor may fetch the header's picture too, while the page is on.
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
