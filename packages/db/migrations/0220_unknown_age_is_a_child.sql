-- Somebody without a birth date counts as a child where a leader's background
-- check is asked for before they write (ADR 0047 rule 9): nobody knows that
-- the person is an adult. Before, they counted as one (migration 0059).
CREATE OR REPLACE FUNCTION app.is_child_in_club(p_person uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p.birth_date > (now() AT TIME ZONE 'UTC')::date
      - make_interval(years => app.adult_age(c.country)), true)
  FROM public.people p, public.clubs c
  WHERE p.id = p_person AND c.id = app.current_club_id()
$$;
