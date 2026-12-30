-- P3.43 part A (ADR 0105): a team's matches come in from the calendar link of
-- the system in which the federation plans its series, and follow every move.
-- - `match_calendar_sources` (global): an address and the state of fetching
--   it, one row however many teams follow it. The address is a secret: sealed
--   with the installation's key, found again by a keyed hash. Only the system
--   reads the table, so no club learns that another has the same one.
--   `followers` is kept by a trigger; without one the row goes.
-- - `group_match_calendars`: a team's link: the name the team has in it, the
--   host it is shown as, and how the last check went.
-- - `match_calendar_entries`: what the calendar last said about each match and
--   what became of it here: linked to an activity, left out, or waiting for
--   a leader. Written only when something is new.

CREATE TABLE public.match_calendar_sources (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  address_sealed text NOT NULL,
  address_hash text NOT NULL CONSTRAINT match_calendar_sources_address_unique UNIQUE,
  followers integer NOT NULL DEFAULT 0
    CONSTRAINT match_calendar_sources_followers CHECK (followers >= 0),
  next_fetch_at timestamptz NOT NULL DEFAULT now(),
  last_fetched_at timestamptz,
  last_success_at timestamptz,
  failures integer NOT NULL DEFAULT 0
    CONSTRAINT match_calendar_sources_failures CHECK (failures >= 0),
  -- A code (timeout, http_404, not_a_calendar), never the address or an answer.
  last_error text CONSTRAINT match_calendar_sources_last_error CHECK (char_length(last_error) <= 40),
  etag text CONSTRAINT match_calendar_sources_etag CHECK (char_length(etag) <= 500),
  last_modified text
    CONSTRAINT match_calendar_sources_last_modified CHECK (char_length(last_modified) <= 100),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
-- The job: the addresses due that a team follows.
CREATE INDEX match_calendar_sources_due_idx ON public.match_calendar_sources (next_fetch_at)
  WHERE followers > 0;
-- Clearing: an address saved for a link that never came to be.
CREATE INDEX match_calendar_sources_unused_idx ON public.match_calendar_sources (created_at)
  WHERE followers = 0;
-- Not forced: the trigger's function below belongs to the migration role.
ALTER TABLE public.match_calendar_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON public.match_calendar_sources
  USING ((SELECT app.is_system())) WITH CHECK ((SELECT app.is_system()));
SELECT app.enable_updated_at('public.match_calendar_sources');
--> statement-breakpoint

CREATE TABLE public.group_match_calendars (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  source_id uuid NOT NULL REFERENCES public.match_calendar_sources (id),
  -- All that is ever shown of the address.
  host text NOT NULL CONSTRAINT group_match_calendars_host CHECK (char_length(host) BETWEEN 1 AND 253),
  -- What the team is called in it: home or away is read from that.
  team_name text NOT NULL
    CONSTRAINT group_match_calendars_team_name CHECK (char_length(team_name) BETWEEN 1 AND 120),
  -- When it was last read without a fault, and when a leader last asked.
  checked_at timestamptz,
  asked_at timestamptz,
  failing_since timestamptz,
  failing_told_at timestamptz,
  last_error text CONSTRAINT group_match_calendars_last_error CHECK (char_length(last_error) <= 40),
  -- Entries of the last check that could not be understood.
  not_understood integer NOT NULL DEFAULT 0
    CONSTRAINT group_match_calendars_not_understood CHECK (not_understood >= 0),
  created_by_person_id uuid NOT NULL REFERENCES public.people (id),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT group_match_calendars_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT group_match_calendars_source_unique UNIQUE (group_id, source_id),
  CONSTRAINT group_match_calendars_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id)
);
CREATE INDEX group_match_calendars_group_idx ON public.group_match_calendars (club_id, group_id);
CREATE INDEX group_match_calendars_source_idx ON public.group_match_calendars (source_id);
CREATE INDEX group_match_calendars_created_by_idx
  ON public.group_match_calendars (created_by_person_id);
--> statement-breakpoint

CREATE TABLE public.match_calendar_entries (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  calendar_id uuid NOT NULL,
  -- The entry is known again by its UID, else by the match's page.
  uid_hash text NOT NULL CONSTRAINT match_calendar_entries_uid CHECK (char_length(uid_hash) = 64),
  link text CONSTRAINT match_calendar_entries_link
    CHECK (link ~ '^https://' AND char_length(link) <= 500),
  state text NOT NULL
    CONSTRAINT match_calendar_entries_state CHECK (state IN ('linked', 'left_out', 'waiting')),
  -- Why it waits for a leader: the team has a match that day already, or the
  -- match had begun here when it got a new time.
  waiting_for text
    CONSTRAINT match_calendar_entries_waiting_for CHECK (waiting_for IN ('same_day', 'begun')),
  activity_id uuid,
  -- What the calendar said last.
  home text NOT NULL CONSTRAINT match_calendar_entries_home CHECK (char_length(home) BETWEEN 1 AND 120),
  away text NOT NULL CONSTRAINT match_calendar_entries_away CHECK (char_length(away) BETWEEN 1 AND 120),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  place text CONSTRAINT match_calendar_entries_place CHECK (char_length(place) BETWEEN 1 AND 200),
  latitude double precision,
  longitude double precision,
  -- Gone from the calendar since; a leader has said that it stays.
  missing_since timestamptz,
  kept_at timestamptz,
  -- The latest move, for the leaders.
  moved_at timestamptz,
  previous_starts_at timestamptz,
  previous_place text
    CONSTRAINT match_calendar_entries_previous_place CHECK (char_length(previous_place) <= 200),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT match_calendar_entries_uid_unique UNIQUE (calendar_id, uid_hash),
  CONSTRAINT match_calendar_entries_linked CHECK ((state = 'linked') = (activity_id IS NOT NULL)),
  CONSTRAINT match_calendar_entries_waiting CHECK ((state = 'waiting') = (waiting_for IS NOT NULL)),
  CONSTRAINT match_calendar_entries_period CHECK (ends_at > starts_at),
  CONSTRAINT match_calendar_entries_point CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT match_calendar_entries_calendar_fk FOREIGN KEY (club_id, calendar_id)
    REFERENCES public.group_match_calendars (club_id, id) ON DELETE CASCADE,
  -- A leader's deletion lets go of it first (the activities' hook), so that
  -- the match stays out; what retention deletes takes the entry with it.
  CONSTRAINT match_calendar_entries_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE CASCADE
);
-- An activity follows one entry; also "is this activity linked?".
CREATE UNIQUE INDEX match_calendar_entries_activity_key ON public.match_calendar_entries (activity_id)
  WHERE activity_id IS NOT NULL;
CREATE INDEX match_calendar_entries_calendar_idx
  ON public.match_calendar_entries (club_id, calendar_id, starts_at);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.group_match_calendars'),
  app.enable_updated_at('public.group_match_calendars'),
  history.enable_history('public.group_match_calendars',
    ignore => ARRAY['checked_at', 'asked_at', 'failing_since', 'failing_told_at', 'last_error',
      'not_understood']);
SELECT app.enable_tenant_rls('public.match_calendar_entries'),
  app.enable_updated_at('public.match_calendar_entries'),
  history.enable_history('public.match_calendar_entries');
-- The job finds the teams that follow an address, and notes a check that
-- brought nothing new, or that failed, for all of them in one statement.
CREATE POLICY system_read ON public.group_match_calendars FOR SELECT
  USING ((SELECT app.is_system()));
CREATE POLICY system_checked ON public.group_match_calendars FOR UPDATE
  USING ((SELECT app.is_system())) WITH CHECK ((SELECT app.is_system()));
CREATE POLICY system_read ON public.match_calendar_entries FOR SELECT
  USING ((SELECT app.is_system()));
--> statement-breakpoint

-- `followers` follows the teams' links; an address nobody follows is forgotten.
CREATE FUNCTION app.match_calendar_followers_changed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.match_calendar_sources SET followers = followers + 1 WHERE id = NEW.source_id;
  ELSE
    UPDATE public.match_calendar_sources SET followers = greatest(followers - 1, 0)
    WHERE id = OLD.source_id;
    DELETE FROM public.match_calendar_sources WHERE id = OLD.source_id AND followers = 0;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.match_calendar_followers_changed() FROM PUBLIC;
CREATE TRIGGER match_calendar_followers AFTER INSERT OR DELETE ON public.group_match_calendars
  FOR EACH ROW EXECUTE FUNCTION app.match_calendar_followers_changed();
