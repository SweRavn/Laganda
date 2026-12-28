-- Integrations (P3.15 part D, ADR 0051 as amended, ADR 0079 decision 12): a
-- club's connection to a system outside, kept in step by the API's job
-- `integrations:sync`, and places whose bookings somebody else decides.
-- - `integration_connections`: one per club and plugin. What a person
--   decides (connected, paused, stopped) has history; how far the job has
--   come is rewritten by every run and has none.
-- - `integration_runs`: a log of the runs that did something or failed:
--   codes and counts, 90 days.
-- - `plugin_secret_state`: what a plugin has to remember and nobody may read
--   (tokens), and the secret of the connection's webhook; encrypted.
-- - `booking_places.connection_id` and `booking_spaces.external_ref`: the
--   place is the outside system's, and which of its spaces is meant.
-- - `bookings`: `external` is a time the outside system says is busy (no
--   request, no person, no text); `displaced` one that the owner took back.
--   `external_state` is what the outside system knows of the club's own:
--   null nothing, `asked` it may have been told, `held` it has it, `ended`
--   it is done with it. The booking is itself the queue of what is to be sent.

CREATE TABLE public.integration_connections (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plugin_id text NOT NULL,
  status text NOT NULL CONSTRAINT integration_connections_status
    CHECK (status IN ('active', 'paused', 'stopped')),
  -- Why the host stopped it: until somebody connects it again.
  stop_reason text CONSTRAINT integration_connections_stop_reason
    CHECK (stop_reason IN ('credentials', 'failures', 'settings', 'plugin')),
  -- The outside system's spaces when it was last connected ({ref, name}).
  remote_spaces jsonb NOT NULL DEFAULT '[]' CONSTRAINT integration_connections_spaces
    CHECK (jsonb_typeof(remote_spaces) = 'array' AND pg_column_size(remote_spaces) <= 65536),
  -- SHA-256 of the token in the webhook's address; null: no webhook.
  hook_token_hash text,
  -- From here on: the job's own, without history.
  cursor text CONSTRAINT integration_connections_cursor CHECK (char_length(cursor) <= 2000),
  full_started_at timestamptz,
  full_at timestamptz,
  next_sync_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  lease_until timestamptz,
  last_started_at timestamptz,
  last_sync_at timestamptz,
  failures integer NOT NULL DEFAULT 0,
  last_error text CONSTRAINT integration_connections_error CHECK (last_error ~ '^[a-z_]{1,40}$'),
  error_since timestamptz,
  last_hook_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT integration_connections_unique UNIQUE (club_id, plugin_id),
  CONSTRAINT integration_connections_club_id_unique UNIQUE (club_id, id),
  CONSTRAINT integration_connections_plugin_fk FOREIGN KEY (club_id, plugin_id)
    REFERENCES public.club_plugins (club_id, plugin_id),
  CONSTRAINT integration_connections_stopped CHECK ((status = 'stopped') = (stop_reason IS NOT NULL))
);
-- The job: what is due, in every club.
CREATE INDEX integration_connections_due_idx ON public.integration_connections (next_sync_at)
  WHERE status = 'active';
CREATE UNIQUE INDEX integration_connections_hook_unique ON public.integration_connections (hook_token_hash)
  WHERE hook_token_hash IS NOT NULL;
--> statement-breakpoint

CREATE TABLE public.integration_runs (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  connection_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  outcome text NOT NULL CONSTRAINT integration_runs_outcome CHECK (outcome ~ '^[a-z_]{1,40}$'),
  complete boolean NOT NULL,
  received integer NOT NULL,
  sent integer NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT integration_runs_connection_fk FOREIGN KEY (club_id, connection_id)
    REFERENCES public.integration_connections (club_id, id) ON DELETE CASCADE
);
CREATE INDEX integration_runs_connection_idx ON public.integration_runs (connection_id, id DESC);
CREATE INDEX integration_runs_club_idx ON public.integration_runs (club_id, started_at);
--> statement-breakpoint

CREATE TABLE public.plugin_secret_state (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  plugin_id text NOT NULL,
  -- `host:` is the host's own and out of the plugin's reach.
  key text NOT NULL CONSTRAINT plugin_secret_state_key CHECK (char_length(key) BETWEEN 1 AND 200),
  value text NOT NULL CONSTRAINT plugin_secret_state_size CHECK (char_length(value) <= 100000),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT plugin_secret_state_plugin_fk FOREIGN KEY (club_id, plugin_id)
    REFERENCES public.club_plugins (club_id, plugin_id) ON DELETE CASCADE,
  CONSTRAINT plugin_secret_state_unique UNIQUE (club_id, plugin_id, key)
);
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.integration_connections'),
  app.enable_updated_at('public.integration_connections'),
  history.enable_history('public.integration_connections', redact => ARRAY['hook_token_hash'],
    ignore => ARRAY['cursor', 'full_started_at', 'full_at', 'next_sync_at', 'lease', 'lease_until',
      'last_started_at', 'last_sync_at', 'failures', 'last_error', 'error_since', 'last_hook_at']);
SELECT app.enable_tenant_rls('public.integration_runs'), app.enable_updated_at('public.integration_runs');
SELECT app.enable_tenant_rls('public.plugin_secret_state'),
  app.enable_updated_at('public.plugin_secret_state');
-- The job finds what is due, and a webhook its connection, across clubs.
CREATE POLICY system_read ON public.integration_connections FOR SELECT USING (app.is_system());
--> statement-breakpoint

ALTER TABLE public.booking_places
  ADD COLUMN connection_id uuid,
  ADD CONSTRAINT booking_places_connection_fk FOREIGN KEY (club_id, connection_id)
    REFERENCES public.integration_connections (club_id, id) NOT VALID;
CREATE INDEX booking_places_connection_idx ON public.booking_places (connection_id)
  WHERE connection_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.booking_spaces
  ADD COLUMN external_ref text,
  ADD CONSTRAINT booking_spaces_external_ref CHECK (char_length(external_ref) BETWEEN 1 AND 100) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.bookings
  ALTER COLUMN request_id DROP NOT NULL,
  ADD COLUMN external_ref text,
  ADD COLUMN external_state text,
  ADD COLUMN external_seen_at timestamptz,
  -- A booking of the club's that the outside system no longer lists.
  ADD COLUMN external_missing_at timestamptz,
  DROP CONSTRAINT bookings_status,
  ADD CONSTRAINT bookings_status CHECK (
    status IN ('requested', 'confirmed', 'declined', 'cancelled', 'displaced', 'external')) NOT VALID,
  ADD CONSTRAINT bookings_external CHECK ((status = 'external') = (request_id IS NULL)
    AND (status <> 'external' OR (external_ref IS NOT NULL AND external_state IS NULL))) NOT VALID,
  ADD CONSTRAINT bookings_external_ref CHECK (char_length(external_ref) BETWEEN 1 AND 100) NOT VALID,
  ADD CONSTRAINT bookings_external_state CHECK (external_state IN ('asked', 'held', 'ended')) NOT VALID;
--> statement-breakpoint

-- Every row fits already: this only reads, and does not stop writing.
ALTER TABLE public.booking_places VALIDATE CONSTRAINT booking_places_connection_fk;
ALTER TABLE public.booking_spaces VALIDATE CONSTRAINT booking_spaces_external_ref;
ALTER TABLE public.bookings VALIDATE CONSTRAINT bookings_status;
ALTER TABLE public.bookings VALIDATE CONSTRAINT bookings_external;
ALTER TABLE public.bookings VALIDATE CONSTRAINT bookings_external_ref;
ALTER TABLE public.bookings VALIDATE CONSTRAINT bookings_external_state;
--> statement-breakpoint

-- What the outside system says is busy: the calendar, and its own reference.
CREATE INDEX bookings_external_idx ON public.bookings (place_id, starts_at) WHERE status = 'external';
CREATE UNIQUE INDEX bookings_external_ref_unique ON public.bookings (place_id, external_ref, space_id, starts_at)
  WHERE status = 'external';
-- The club's own there, by the outside system's reference.
CREATE INDEX bookings_held_ref_idx ON public.bookings (place_id, external_ref)
  WHERE external_state IS NOT NULL AND external_ref IS NOT NULL;
-- What has to be asked for, and what has to be cancelled, at the outside system.
CREATE INDEX bookings_to_ask_idx ON public.bookings (place_id, starts_at)
  WHERE status = 'requested' AND external_state IS DISTINCT FROM 'held';
CREATE INDEX bookings_to_cancel_idx ON public.bookings (place_id, starts_at)
  WHERE status IN ('cancelled', 'declined', 'displaced') AND external_state IN ('asked', 'held');
-- When the outside system last said it (every full sync) is not a change.
SELECT history.enable_history('public.bookings', ignore => ARRAY['external_seen_at']);
