-- P3.26 part E2 (ADR 0084): the rest of the server from the console, besides
-- new versions (0196): the services' security updates, the weekly run, a hold,
-- the machine's packages and its restart. The API writes a name from a closed
-- list and nothing else; a service on the host (scripts/lib/
-- server-maintenance.sh) fetches it and decides. No personal data: who asked, and
-- why, is in ops.operator_actions and the audit log.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- The tables are small (a row per request and per update), and the host's older
-- functions see requests of the action 'deploy' only.
ALTER TABLE ops.requests
  DROP CONSTRAINT requests_action, DROP CONSTRAINT requests_step, DROP CONSTRAINT requests_refusal,
  ALTER COLUMN version DROP NOT NULL,
  ADD CONSTRAINT requests_action CHECK (action IN ('deploy', 'refresh', 'weekly_on', 'weekly_off',
    'hold', 'release', 'os_install', 'restart')),
  -- A version belongs to an update of the version, and nothing belongs to the rest.
  ADD CONSTRAINT requests_arguments CHECK ((action = 'deploy') = (version IS NOT NULL)
    AND (action = 'deploy' OR NOT urgent)),
  ADD CONSTRAINT requests_step CHECK (step IN ('checking', 'images', 'backup', 'migrating', 'starting',
    'services', 'downloading', 'installing', 'restarting', 'health')),
  ADD CONSTRAINT requests_refusal CHECK (refusal IN ('unknown_release', 'not_newer', 'no_images',
    'unsigned', 'not_tested', 'on_hold', 'too_many', 'turned_off', 'held_on_server',
    'weekly_not_installed', 'system_part_off', 'too_soon', 'unhealthy', 'docker_not_enabled',
    'service_not_enabled', 'containers_not_restarting', 'packages_unfinished'));
--> statement-breakpoint
-- What was done: an update of the version, or one of the others.
ALTER TABLE ops.server_updates ADD COLUMN kind text NOT NULL DEFAULT 'deploy'
  CONSTRAINT server_updates_kind CHECK (kind IN ('deploy', 'refresh', 'weekly_on', 'weekly_off',
    'hold', 'release', 'os_install', 'restart'));
ALTER TABLE ops.server_updates DROP CONSTRAINT server_updates_once,
  ADD CONSTRAINT server_updates_once UNIQUE (server, finished_at, version, kind);
--> statement-breakpoint
-- What the host said last about the rest of the server, one row.
CREATE TABLE ops.host_machine (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  reported_at timestamptz NOT NULL,
  -- Turned on, on the host, by somebody with root there.
  turned_on boolean NOT NULL,
  -- host: set on the server itself, and ended there.
  hold text NOT NULL CONSTRAINT host_machine_hold CHECK (hold IN ('off', 'console', 'host')),
  weekly text NOT NULL CONSTRAINT host_machine_weekly CHECK (weekly IN ('on', 'off', 'not_installed')),
  weekly_next_at timestamptz,
  busy text CONSTRAINT host_machine_busy CHECK (busy IN ('update', 'backup')),
  -- The machine: its packages, and whether it needs a restart and can have one
  -- (HostSystemSchema in packages/shared); null where there is no apt.
  system jsonb CONSTRAINT host_machine_system
    CHECK (jsonb_typeof(system) = 'object' AND octet_length(system::text) <= 4000)
);
ALTER TABLE ops.host_machine ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON ops.host_machine FOR SELECT TO laganda_app
  USING (app.is_system() OR (SELECT app.has_operator_capability('maintenance')));
GRANT SELECT ON ops.host_machine TO laganda_app;
--> statement-breakpoint
-- The request to carry out, if any, as ops.host_request() for versions: not one
-- without a record of who asked and why, and not one that nobody has fetched
-- within an hour. How it goes is told through ops.host_progress().
CREATE FUNCTION ops.host_work() RETURNS TABLE (id uuid, action text, state text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE ops.requests r SET state = 'expired', finished_at = now()
  WHERE r.state = 'waiting' AND r.created_at < now() - interval '1 hour';
  RETURN QUERY SELECT r.id, r.action, r.state FROM ops.requests r
    WHERE r.finished_at IS NULL AND r.action <> 'deploy' AND EXISTS (
      SELECT 1 FROM ops.operator_actions a
      WHERE a.created_at = r.created_at AND a.resource_id = r.id
        AND a.action = 'platform.maintenance.' || r.action AND a.reason IS NOT NULL);
END
$$;
--> statement-breakpoint
-- What the host knows, every time it looks. Work that is new here and was
-- finished during the last day is told to the operators, as an update of the
-- version is.
CREATE FUNCTION ops.host_machine_report(p_report jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO ops.host_machine AS m (one, reported_at, turned_on, hold, weekly, weekly_next_at, busy, system)
  VALUES (true, now(), (p_report ->> 'turnedOn')::boolean, p_report ->> 'hold', p_report ->> 'weekly',
    (p_report ->> 'weeklyNextAt')::timestamptz, p_report ->> 'busy', nullif(p_report -> 'system', 'null'))
  ON CONFLICT (one) DO UPDATE SET reported_at = excluded.reported_at, turned_on = excluded.turned_on,
    hold = excluded.hold, weekly = excluded.weekly, weekly_next_at = excluded.weekly_next_at,
    busy = excluded.busy, system = excluded.system;
  WITH added AS (
    INSERT INTO ops.server_updates (server, kind, finished_at, version, result, detail)
    SELECT 'this', u.kind, u."finishedAt", u.version, u.result, nullif(left(u.detail, 300), '')
    FROM jsonb_to_recordset(p_report -> 'updates')
      AS u(kind text, "finishedAt" timestamptz, version text, result text, detail text)
    WHERE u.kind <> 'deploy' AND u."finishedAt" <= now() + interval '5 minutes'
    ON CONFLICT DO NOTHING RETURNING id, finished_at)
  INSERT INTO outbox.events (type, payload, idempotency_key)
  SELECT 'platform.server.updated', jsonb_build_object('updateId', id), 'platform.server.updated:' || id
  FROM added WHERE finished_at > now() - interval '1 day';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.host_work(), ops.host_machine_report(jsonb) FROM PUBLIC;
-- As in 0196: db:bootstrap gives the same where the role is made later.
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'laganda_host') THEN
    GRANT EXECUTE ON FUNCTION ops.host_work(), ops.host_machine_report(jsonb) TO laganda_host;
  END IF;
END
$grants$;
