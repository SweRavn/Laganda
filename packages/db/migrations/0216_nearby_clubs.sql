-- Clubs with the same activity nearby (P3.42 part A, ADR 0104 decisions 2-5).
-- - `clubs.nearby_shown` and `clubs.nearby_location_id`: the club's own choices.
--   Null: as "Find a club" (not by invitation only), and the place where most of
--   its activities have been.
-- - `club_nearby_activities`: what the search reads, kept ready: one row per club
--   and activity with a square of the map. Derived data like register_sort_keys:
--   changes of the club itself are followed by a trigger, so turning it off works
--   at once; groups and activities by a nightly job, so that creating one costs
--   nothing more. No record history (clubs, groups and activities have it).
-- - `app.nearby_clubs`: the only way to read other clubs' rows. It answers with
--   steps of distance, never with where a club is.

ALTER TABLE public.clubs ADD COLUMN nearby_shown boolean;
ALTER TABLE public.clubs ADD COLUMN nearby_location_id uuid;
ALTER TABLE public.clubs ADD CONSTRAINT clubs_nearby_location_fk
  FOREIGN KEY (id, nearby_location_id) REFERENCES public.locations (club_id, id) NOT VALID;
ALTER TABLE public.clubs VALIDATE CONSTRAINT clubs_nearby_location_fk;
--> statement-breakpoint

CREATE TABLE public.club_nearby_activities (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id) ON DELETE CASCADE,
  -- The key of a shipped profile, or a sport in lower case (app.sport_key).
  activity text NOT NULL,
  -- How many of its groups have it: the own activity chosen from the start.
  group_count integer NOT NULL,
  -- False: kept for the club's own searches, never in anybody else's.
  found boolean NOT NULL,
  -- The square of the map (app.map_square); null: found by town only.
  square_row integer,
  square_column integer,
  name text NOT NULL,
  slug text NOT NULL,
  town text,
  country text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT club_nearby_activities_unique UNIQUE (club_id, activity),
  CONSTRAINT club_nearby_activities_square CHECK ((square_row IS NULL) = (square_column IS NULL))
);
-- The squares around a club, row by row, for one activity.
CREATE INDEX club_nearby_activities_square_idx
  ON public.club_nearby_activities (activity, square_row, square_column) WHERE found;
-- By town, for clubs whose place is not known.
CREATE INDEX club_nearby_activities_town_idx
  ON public.club_nearby_activities (activity, country, lower(town)) WHERE found;
SELECT app.enable_tenant_rls('public.club_nearby_activities'),
  app.enable_updated_at('public.club_nearby_activities');
REVOKE INSERT, UPDATE, DELETE ON public.club_nearby_activities FROM laganda_app, laganda_operator;
CREATE POLICY search_maintenance ON public.club_nearby_activities TO laganda_owner
  USING (true) WITH CHECK (true);
--> statement-breakpoint

-- Squares of about 6.7 km, everywhere on the map: rows of 0.06 degrees, and
-- columns as wide as that is at the row's latitude. Distances are measured
-- between the middles of squares, so what anybody can work out by asking from
-- many places is the square, and two clubs in one square, or side by side, are
-- always "under 10 km".
CREATE FUNCTION app.map_column_width(p_row integer) RETURNS double precision
  LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 0.06 / greatest(cos(radians(p_row * 0.06)), 0.05)
$$;

CREATE FUNCTION app.map_square(p_latitude double precision, p_longitude double precision,
    OUT square_row integer, OUT square_column integer)
  LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.n, round(p_longitude / app.map_column_width(r.n))::integer
  FROM (SELECT round(p_latitude / 0.06)::integer) r (n)
$$;

-- 1: under 10 km, 2: 10-25, 3: 25-50, 4: 50-100; null: further away.
CREATE FUNCTION app.map_step(p_row integer, p_column integer, p_other_row integer,
    p_other_column integer) RETURNS integer
  LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.km < 10 THEN 1 WHEN d.km < 25 THEN 2 WHEN d.km < 50 THEN 3
    WHEN d.km < 100 THEN 4 END
  FROM (SELECT 2 * 6371 * asin(least(1, sqrt(
    power(sin(radians((p_other_row - p_row) * 0.06) / 2), 2)
    + cos(radians(p_row * 0.06)) * cos(radians(p_other_row * 0.06))
      * power(sin(radians(p_other_column * app.map_column_width(p_other_row)
        - p_column * app.map_column_width(p_row)) / 2), 2))))) d (km)
$$;
--> statement-breakpoint

-- Writes the club's rows again where something is different; the number of
-- rows written. Within the club's own context, which it puts back.
CREATE FUNCTION app.refresh_nearby_club(p_club uuid) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.club_id', true), '');
  v_written integer;
  v_gone integer;
BEGIN
  PERFORM set_config('app.club_id', p_club::text, true);
  WITH club AS MATERIALIZED (
    SELECT c.id, c.name, c.slug, c.country, c.profile_key, c.profile_id, c.nearby_location_id,
      nullif(btrim(c.address ->> 'city'), '') AS town,
      c.status = 'active' AND c.access_state <> 'suspended'
        AND coalesce(c.nearby_shown, c.join_policy <> 'invite_only') AS found
    FROM public.clubs c WHERE c.id = p_club
  ), place AS MATERIALIZED (
    -- The chosen one, else where most of the last year's activities were; one
    -- without coordinates gives a town when nothing else does.
    SELECT l.latitude, l.longitude, nullif(btrim(l.city), '') AS town
    FROM club JOIN public.locations l ON l.club_id = club.id
    CROSS JOIN LATERAL (
      SELECT count(*) AS n FROM (
        SELECT FROM public.activities a
        WHERE l.id IS DISTINCT FROM club.nearby_location_id
          AND a.club_id = club.id AND a.location_id = l.id AND a.status <> 'cancelled'
          AND a.starts_at BETWEEN now() - interval '1 year' AND now()
        LIMIT 1000) held) used
    WHERE l.archived_at IS NULL AND (used.n > 0 OR l.id = club.nearby_location_id)
    ORDER BY l.latitude IS NOT NULL DESC, l.id IS NOT DISTINCT FROM club.nearby_location_id DESC,
      used.n DESC, l.id LIMIT 1
  ), kinds AS (
    SELECT a.profile_key, a.family, a.content, 1 AS of_group
    FROM app.applied_profiles(ARRAY(
      SELECT g.id FROM public.groups g
      WHERE g.club_id = p_club AND g.archived_at IS NULL AND g.kind <> 'collection')) a
    UNION ALL
    -- What the club itself is, also before it has a group.
    SELECT club.profile_key, app.shipped_profile_family(club.profile_key), NULL, 0 FROM club
    WHERE club.profile_id IS NULL
    UNION ALL
    SELECT NULL, p.content ->> 'family', p.content, 0
    FROM club JOIN public.activity_profiles p ON p.id = club.profile_id
  ), activities AS (
    SELECT k.activity, sum(kinds.of_group)::integer AS n
    FROM kinds CROSS JOIN LATERAL (SELECT CASE
      WHEN kinds.profile_key IN ('general', 'sport') THEN NULL
      ELSE coalesce(kinds.profile_key, app.sport_key(kinds.content ->> 'sport')) END) k (activity)
    WHERE k.activity IS NOT NULL AND kinds.family IS DISTINCT FROM 'association'
    GROUP BY k.activity
  ), ready AS MATERIALIZED (
    SELECT club.id, a.activity, a.n, club.found, s.square_row, s.square_column, club.name,
      club.slug, CASE WHEN place.latitude IS NULL
        THEN coalesce(club.town, place.town) ELSE coalesce(place.town, club.town) END AS town,
      club.country
    FROM club CROSS JOIN activities a LEFT JOIN place ON true
    LEFT JOIN LATERAL app.map_square(place.latitude, place.longitude) s ON true
  ), gone AS (
    DELETE FROM public.club_nearby_activities r
    WHERE r.club_id = p_club AND r.activity NOT IN (SELECT activity FROM ready) RETURNING 1
  ), written AS (
    INSERT INTO public.club_nearby_activities AS r (club_id, activity, group_count, found,
      square_row, square_column, name, slug, town, country)
    SELECT * FROM ready
    ON CONFLICT (club_id, activity) DO UPDATE SET group_count = excluded.group_count,
      found = excluded.found, square_row = excluded.square_row,
      square_column = excluded.square_column, name = excluded.name, slug = excluded.slug,
      town = excluded.town, country = excluded.country
    WHERE (r.group_count, r.found, r.square_row, r.square_column, r.name, r.slug, r.town, r.country)
      IS DISTINCT FROM (excluded.group_count, excluded.found, excluded.square_row,
        excluded.square_column, excluded.name, excluded.slug, excluded.town, excluded.country)
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM written), (SELECT count(*) FROM gone) INTO v_written, v_gone;
  PERFORM set_config('app.club_id', v_prev, true);
  RETURN v_written + v_gone;
END
$$;

CREATE FUNCTION app.nearby_club_changed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM app.refresh_nearby_club(NEW.id);
  RETURN NULL;
END
$$;
CREATE TRIGGER nearby_club_created AFTER INSERT ON public.clubs
  FOR EACH ROW EXECUTE FUNCTION app.nearby_club_changed();
CREATE TRIGGER nearby_club_changed
  AFTER UPDATE OF name, slug, status, access_state, join_policy, address, country, profile_key,
    profile_id, nearby_shown, nearby_location_id ON public.clubs
  FOR EACH ROW
  WHEN ((OLD.name, OLD.slug, OLD.status, OLD.access_state, OLD.join_policy, OLD.address, OLD.country,
      OLD.profile_key, OLD.profile_id, OLD.nearby_shown, OLD.nearby_location_id)
    IS DISTINCT FROM (NEW.name, NEW.slug, NEW.status, NEW.access_state, NEW.join_policy, NEW.address,
      NEW.country, NEW.profile_key, NEW.profile_id, NEW.nearby_shown, NEW.nearby_location_id))
  EXECUTE FUNCTION app.nearby_club_changed();
--> statement-breakpoint

-- The clubs near the current one with the activity: the nearest step first,
-- within it by name, and last those that only share its town. `p_within`: the
-- last step wanted. The page follows on `p_after`; a club that is not in the
-- list, or no longer, gives an empty page, whatever the reason. The address of
-- the public page and the club's first contact address there only while the
-- page is on (app.public_scope) and shows them.
CREATE FUNCTION app.nearby_clubs(p_activity text, p_within integer, p_after uuid, p_limit integer)
  RETURNS TABLE (club_id uuid, name text, town text, country text, step integer,
    activities text[], page_slug text, contact_email text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER ROWS 20 SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_club uuid := app.current_club_id();
  own public.club_nearby_activities;
  v_prev text;
BEGIN
  SELECT r.* INTO own FROM public.club_nearby_activities r
  WHERE r.club_id = v_club AND r.activity = p_activity;
  IF own.id IS NULL OR app.current_person_id() IS NULL THEN
    RETURN;
  END IF;
  FOR club_id, name, town, country, step, activities, page_slug IN
    WITH near AS MATERIALIZED (
      -- 100 km is fifteen rows each way, and in a row so many degrees.
      SELECT r.club_id, r.name, r.town, r.country, r.slug,
        app.map_step(own.square_row, own.square_column, r.square_row, r.square_column) AS step
      FROM generate_series(own.square_row - 15, own.square_row + 15) AS n (line)
      JOIN public.club_nearby_activities r ON r.found AND r.activity = own.activity
        AND r.square_row = n.line
        AND r.square_column BETWEEN
          floor(own.square_column * app.map_column_width(own.square_row)
            / app.map_column_width(n.line))::integer - 16
          AND ceil(own.square_column * app.map_column_width(own.square_row)
            / app.map_column_width(n.line))::integer + 16
      WHERE r.club_id <> v_club
      UNION ALL
      SELECT r.club_id, r.name, r.town, r.country, r.slug, 5
      FROM public.club_nearby_activities r
      WHERE r.found AND r.activity = own.activity AND r.country = own.country
        AND lower(r.town) = lower(own.town) AND r.club_id <> v_club
        AND (own.square_row IS NULL OR r.square_row IS NULL)
    )
    SELECT f.club_id, f.name, f.town, f.country, f.step,
      ARRAY(SELECT o.activity FROM public.club_nearby_activities o
        JOIN public.club_nearby_activities mine ON mine.club_id = v_club AND mine.activity = o.activity
        WHERE o.club_id = f.club_id ORDER BY mine.group_count DESC, o.activity),
      f.slug
    FROM (SELECT * FROM near
      WHERE (near.step <= p_within OR near.step = 5)
        AND (p_after IS NULL OR (near.step, lower(near.name), near.club_id) > (
          SELECT a.step, lower(a.name), a.club_id FROM near a WHERE a.club_id = p_after))
      ORDER BY near.step, lower(near.name), near.club_id
      LIMIT least(greatest(p_limit, 1), 51)) f
    ORDER BY f.step, lower(f.name), f.club_id
  LOOP
    contact_email := NULL;
    v_prev := app.public_scope(club_id);
    IF v_prev IS NULL THEN
      page_slug := NULL;
    ELSE
      IF app.public_block_shown(club_id, 'contacts') THEN
        SELECT k.email INTO contact_email FROM public.public_contacts k
        WHERE k.club_id = nearby_clubs.club_id AND k.group_id IS NULL AND k.email IS NOT NULL
        ORDER BY k.position, k.id LIMIT 1;
      END IF;
      PERFORM set_config('app.club_id', v_prev, true);
    END IF;
    RETURN NEXT;
  END LOOP;
END
$$;

-- Whether the club can choose the place: its own, in use, with coordinates.
CREATE FUNCTION app.nearby_place_usable(p_club uuid, p_location uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.locations l WHERE l.club_id = p_club AND l.id = p_location
    AND l.archived_at IS NULL AND l.latitude IS NOT NULL)
$$;

REVOKE ALL ON FUNCTION app.map_column_width(integer),
  app.map_square(double precision, double precision),
  app.map_step(integer, integer, integer, integer), app.refresh_nearby_club(uuid),
  app.nearby_club_changed(), app.nearby_clubs(text, integer, uuid, integer),
  app.nearby_place_usable(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.refresh_nearby_club(uuid),
  app.nearby_clubs(text, integer, uuid, integer), app.nearby_place_usable(uuid, uuid)
  TO laganda_app;
--> statement-breakpoint

-- The clubs that are there already. Seeing every club takes a policy here.
CREATE POLICY nearby_backfill ON public.clubs FOR SELECT TO laganda_owner USING (true);
DO $$
DECLARE
  v_club uuid;
BEGIN
  FOR v_club IN SELECT id FROM public.clubs LOOP
    PERFORM app.refresh_nearby_club(v_club);
  END LOOP;
END
$$;
DROP POLICY nearby_backfill ON public.clubs;
ANALYZE public.club_nearby_activities;
