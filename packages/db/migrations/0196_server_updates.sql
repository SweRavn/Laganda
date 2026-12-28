-- P3.26 part E (ADR 0084): updates of the server, asked for in the app and
-- carried out by a service on the host (scripts/server-updates.sh). The API
-- writes a request and reads; the host's role has three functions and no
-- table. No personal data: who asked, and why, is in ops.operator_actions and
-- the audit log.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- What an operator has asked the host to do: a closed list, and no free text.
CREATE TABLE ops.requests (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  action text NOT NULL DEFAULT 'deploy' CONSTRAINT requests_action CHECK (action = 'deploy'),
  version text NOT NULL
    CONSTRAINT requests_version CHECK (version ~ '^v[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$'),
  -- Without the week on the test server; the reason is in ops.operator_actions.
  urgent boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'waiting' CONSTRAINT requests_state
    CHECK (state IN ('waiting', 'running', 'ok', 'rolled_back', 'failed', 'refused', 'expired')),
  step text CONSTRAINT requests_step
    CHECK (step IN ('checking', 'images', 'backup', 'migrating', 'starting')),
  -- Why the host said no.
  refusal text CONSTRAINT requests_refusal
    CHECK (refusal IN ('unknown_release', 'not_newer', 'no_images', 'unsigned', 'not_tested', 'on_hold', 'too_many')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  CONSTRAINT requests_finished CHECK ((state IN ('waiting', 'running')) = (finished_at IS NULL)),
  CONSTRAINT requests_refused CHECK ((state = 'refused') = (refusal IS NOT NULL))
);
-- Two presses are one update.
CREATE UNIQUE INDEX requests_open_unique ON ops.requests ((true)) WHERE finished_at IS NULL;
CREATE INDEX requests_created_idx ON ops.requests (created_at);
SELECT app.enable_updated_at('ops.requests');
--> statement-breakpoint
-- How each update went: this server's from its deployments.log, and the test
-- server's as production has seen it.
CREATE TABLE ops.server_updates (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  server text NOT NULL CONSTRAINT server_updates_server CHECK (server IN ('this', 'test')),
  finished_at timestamptz NOT NULL,
  from_version text CONSTRAINT server_updates_from CHECK (from_version ~ '^[0-9A-Za-z.-]{1,60}$'),
  version text NOT NULL CONSTRAINT server_updates_version CHECK (version ~ '^[0-9A-Za-z.-]{1,60}$'),
  result text NOT NULL CONSTRAINT server_updates_result CHECK (result IN ('ok', 'rolled_back', 'failed')),
  -- What deploy.sh wrote; for this server only.
  detail text CONSTRAINT server_updates_detail CHECK (char_length(detail) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT server_updates_once UNIQUE (server, finished_at, version)
);
--> statement-breakpoint
-- What the host said last, one row. Production's also has the test server and
-- the releases that are newer than what runs.
CREATE TABLE ops.host_state (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  reported_at timestamptz NOT NULL,
  on_hold boolean NOT NULL,
  version text NOT NULL,
  test_checked_at timestamptz,
  test_answers boolean,
  test_version text,
  test_updated_at timestamptz,
  releases jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(releases) = 'array')
);
--> statement-breakpoint
ALTER TABLE ops.requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.server_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.host_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON ops.requests FOR SELECT TO laganda_app
  USING (app.is_system() OR (SELECT app.has_operator_capability('maintenance')));
CREATE POLICY operator_ask ON ops.requests FOR INSERT TO laganda_app
  WITH CHECK (state = 'waiting' AND (SELECT app.has_operator_capability('maintenance')));
CREATE POLICY retention_delete ON ops.requests FOR DELETE TO laganda_app USING (app.is_system());
CREATE POLICY operator_read ON ops.server_updates FOR SELECT TO laganda_app
  USING (app.is_system() OR (SELECT app.has_operator_capability('maintenance')));
CREATE POLICY retention_delete ON ops.server_updates FOR DELETE TO laganda_app USING (app.is_system());
CREATE POLICY operator_read ON ops.host_state FOR SELECT TO laganda_app
  USING (app.is_system() OR (SELECT app.has_operator_capability('maintenance')));
-- The API can ask, and never say how it went.
GRANT SELECT, DELETE ON ops.requests, ops.server_updates TO laganda_app;
GRANT INSERT (id, action, version, urgent) ON ops.requests TO laganda_app;
GRANT SELECT ON ops.host_state TO laganda_app;
--> statement-breakpoint
-- The request to carry out, if any. One without a record of who asked and why
-- is not shown, and one that nobody has fetched within an hour is over: an
-- update must not start by itself when a server comes back days later.
CREATE FUNCTION ops.host_request() RETURNS TABLE (id uuid, version text, urgent boolean, state text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE ops.requests r SET state = 'expired', finished_at = now()
  WHERE r.state = 'waiting' AND r.created_at < now() - interval '1 hour';
  RETURN QUERY SELECT r.id, r.version, r.urgent, r.state FROM ops.requests r
    WHERE r.finished_at IS NULL AND r.action = 'deploy' AND EXISTS (
      SELECT 1 FROM ops.operator_actions a
      WHERE a.created_at = r.created_at AND a.resource_id = r.id
        AND a.action = 'platform.update.requested' AND a.reason IS NOT NULL);
END
$$;
--> statement-breakpoint
CREATE FUNCTION ops.host_progress(p_id uuid, p_state text, p_step text, p_refusal text) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE ops.requests SET state = p_state, step = coalesce(p_step, step), refusal = p_refusal,
    started_at = CASE WHEN p_state = 'running' THEN coalesce(started_at, now()) ELSE started_at END,
    finished_at = CASE WHEN p_state IN ('waiting', 'running') THEN NULL ELSE now() END
  WHERE id = p_id AND finished_at IS NULL
$$;
--> statement-breakpoint
-- What the host knows, every time it looks. An update that is new here, and
-- was finished during the last day, is told to the operators (the worker,
-- "platform.server.updated"), once.
CREATE FUNCTION ops.host_report(p_report jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_test jsonb := nullif(p_report -> 'testServer', 'null');
BEGIN
  INSERT INTO ops.host_state AS s (one, reported_at, on_hold, version, test_checked_at,
    test_answers, test_version, test_updated_at, releases)
  VALUES (true, now(), (p_report ->> 'onHold')::boolean, p_report ->> 'version',
    (v_test ->> 'checkedAt')::timestamptz, (v_test ->> 'answers')::boolean, v_test ->> 'version',
    (v_test ->> 'updatedAt')::timestamptz, coalesce(p_report -> 'releases', '[]'))
  ON CONFLICT (one) DO UPDATE SET reported_at = excluded.reported_at, on_hold = excluded.on_hold,
    version = excluded.version, test_checked_at = excluded.test_checked_at,
    test_answers = excluded.test_answers,
    -- What it ran when it last answered.
    test_version = coalesce(excluded.test_version, s.test_version),
    test_updated_at = coalesce(excluded.test_updated_at, s.test_updated_at),
    releases = excluded.releases;
  WITH reported AS (
    SELECT u.server, u."finishedAt" AS finished_at, u."from" AS from_version, u.version, u.result,
      left(u.detail, 300) AS detail
    FROM jsonb_to_recordset(p_report -> 'updates')
      AS u(server text, "finishedAt" timestamptz, "from" text, version text, result text, detail text)
    WHERE u."finishedAt" <= now() + interval '5 minutes'
  ), added AS (
    INSERT INTO ops.server_updates (server, finished_at, from_version, version, result, detail)
    SELECT * FROM reported
    ON CONFLICT DO NOTHING RETURNING id, server, finished_at)
  INSERT INTO outbox.events (type, payload, idempotency_key)
  SELECT 'platform.server.updated', jsonb_build_object('updateId', id), 'platform.server.updated:' || id
  FROM added a WHERE finished_at > now() - interval '1 day'
    -- What the test server says is not ours: it cannot fill the operators' inboxes.
    AND (a.server = 'this' OR 12 > (SELECT count(*) FROM ops.server_updates u
      WHERE u.server = 'test' AND u.finished_at > now() - interval '1 day'));
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.host_request(), ops.host_progress(uuid, text, text, text),
  ops.host_report(jsonb) FROM PUBLIC;
-- The role comes with db:bootstrap (packages/db/sql/roles.sql), which gives the
-- same rights to an installation that is older than it.
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'laganda_host') THEN
    GRANT USAGE ON SCHEMA ops TO laganda_host;
    GRANT EXECUTE ON FUNCTION ops.host_request(), ops.host_progress(uuid, text, text, text),
      ops.host_report(jsonb) TO laganda_host;
  END IF;
END
$grants$;
