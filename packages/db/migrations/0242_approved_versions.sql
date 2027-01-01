-- S.7 (ADR 0110): a version is installed only when one of the server's own
-- passkeys has said yes to it. What is here counts for nothing by itself: the
-- host makes the signed text again and checks the signature against keys on its
-- own disk (scripts/lib/approval.sh). No personal data: a credential's ID is a
-- random number, and the keys' names are what root wrote on the server.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE ops.requests
  ADD COLUMN approval jsonb
    CONSTRAINT requests_approval CHECK (approval IS NULL OR (action = 'deploy'
      AND jsonb_typeof(approval) = 'object' AND octet_length(approval::text) <= 8000)),
  DROP CONSTRAINT requests_refusal,
  ADD CONSTRAINT requests_refusal CHECK (refusal IN ('unknown_release', 'not_newer', 'no_images',
    'unsigned', 'not_tested', 'on_hold', 'too_many', 'turned_off', 'held_on_server',
    'weekly_not_installed', 'system_part_off', 'too_soon', 'unhealthy', 'docker_not_enabled',
    'service_not_enabled', 'containers_not_restarting', 'packages_unfinished',
    'not_approved', 'approval_expired'));
GRANT INSERT (approval) ON ops.requests TO laganda_app;
--> statement-breakpoint
-- Whether the host asks for approval, and the keys' names, IDs and fingerprints.
-- Null: a host that has not said.
ALTER TABLE ops.host_state ADD COLUMN approval jsonb
  CONSTRAINT host_state_approval CHECK (jsonb_typeof(approval) = 'object');
--> statement-breakpoint
-- As in 0196, and keeps what the host says about approval.
CREATE OR REPLACE FUNCTION ops.host_report(p_report jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_test jsonb := nullif(p_report -> 'testServer', 'null');
BEGIN
  INSERT INTO ops.host_state AS s (one, reported_at, on_hold, version, test_checked_at,
    test_answers, test_version, test_updated_at, releases, approval)
  VALUES (true, now(), (p_report ->> 'onHold')::boolean, p_report ->> 'version',
    (v_test ->> 'checkedAt')::timestamptz, (v_test ->> 'answers')::boolean, v_test ->> 'version',
    (v_test ->> 'updatedAt')::timestamptz, coalesce(p_report -> 'releases', '[]'),
    nullif(p_report -> 'approval', 'null'))
  ON CONFLICT (one) DO UPDATE SET reported_at = excluded.reported_at, on_hold = excluded.on_hold,
    version = excluded.version, test_checked_at = excluded.test_checked_at,
    test_answers = excluded.test_answers,
    -- What it ran when it last answered.
    test_version = coalesce(excluded.test_version, s.test_version),
    test_updated_at = coalesce(excluded.test_updated_at, s.test_updated_at),
    releases = excluded.releases, approval = excluded.approval;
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
-- The yes that came with a request, while it is open.
CREATE FUNCTION ops.host_approval(p_id uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT approval FROM ops.requests WHERE id = p_id AND finished_at IS NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.host_approval(uuid) FROM PUBLIC;
-- As in 0196: db:bootstrap gives the same where the role is made later.
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'laganda_host') THEN
    GRANT EXECUTE ON FUNCTION ops.host_approval(uuid) TO laganda_host;
  END IF;
END
$grants$;
