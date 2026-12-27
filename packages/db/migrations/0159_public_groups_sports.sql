-- The list of a club's groups on its public page (P3.11) read the sport of one
-- group at a time, up through the groups above it; since 0154 that is several
-- reads for each. The list now reads all of the club's at once, with the
-- function that says the same. One group's own page is as before.

CREATE OR REPLACE FUNCTION app.public_groups(p_club uuid, p_slug text DEFAULT NULL) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
  v_group uuid;
  v_places boolean;
  v_result jsonb;
BEGIN
  IF v_prev IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_slug IS NOT NULL THEN
    SELECT s.group_id INTO v_group FROM public.group_public_settings s
    WHERE s.club_id = p_club AND s.slug = p_slug;
  END IF;
  IF p_slug IS NULL OR v_group IS NOT NULL THEN
    v_places := app.public_block_shown(p_club, 'open_places');
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'slug', st.slug, 'name', g.name, 'kind', g.kind,
      'sport', CASE WHEN p_slug IS NULL THEN sports.sport ELSE app.group_sport(g, c) END,
      'section', CASE WHEN parent.kind = 'section' THEN parent.name END,
      'birthYearFrom', g.birth_year_from, 'birthYearTo', g.birth_year_to,
      'genderCategory', g.gender_category, 'level', g.level,
      'introduction', st.introduction, 'childrens', st.childrens, 'shows', st.shows,
      'items', to_jsonb(st.items),
      'places', CASE WHEN v_places AND g.waitlist_visible_publicly AND g.admission_mode = 'waitlist'
          AND c.join_policy <> 'invite_only'
        THEN (SELECT CASE WHEN pl.capacity IS NOT NULL AND pl.occupied >= pl.capacity
            OR EXISTS (SELECT 1 FROM public.group_waitlist_entries w
              WHERE w.group_id = g.id AND w.status = 'waiting')
            THEN 'queue' ELSE 'open' END
          FROM app.group_places(g.id) pl) END)
      ORDER BY parent.name NULLS FIRST, g.name, g.id), '[]')
    INTO v_result
    FROM (SELECT * FROM app.public_group_states(p_club, v_group) LIMIT 300) st
    JOIN public.groups g ON g.id = st.group_id
    JOIN public.clubs c ON c.id = g.club_id
    LEFT JOIN public.groups parent ON parent.club_id = g.club_id AND parent.id = g.parent_group_id
    LEFT JOIN (SELECT gs.group_id, gs.sport FROM app.group_sports(p_club) gs WHERE p_slug IS NULL) sports
      ON sports.group_id = g.id;
  END IF;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN coalesce(v_result, '[]');
END
$$;
