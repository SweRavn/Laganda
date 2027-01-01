-- P3.48 part A (ADR 0109): statistics for the operator. Figures of the server
-- over time, numbers of clubs and people per day, and requests per day by
-- web, iPhone and Android. Sums and samples only: no table here has a person,
-- a club, an address, a device or a free text, and none may get one
-- (packages/db/src/statistics.integration.test.ts). Part B (pages, functions
-- and repeated presses per day) gets a table of its own beside these,
-- ops.statistics_use.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- One figure every five minutes, kept for 14 days. The host's service sends
-- it (scripts/host-figures.sh); without it the worker writes what it can read
-- where it runs. One row per five minutes whoever writes, so several workers
-- count once.
CREATE TABLE ops.statistics_samples (
  sampled_at timestamptz PRIMARY KEY,
  source text NOT NULL CONSTRAINT statistics_samples_source CHECK (source IN ('host', 'worker')),
  -- What the processor's share and the data in and out cover.
  seconds integer NOT NULL CONSTRAINT statistics_samples_seconds CHECK (seconds BETWEEN 1 AND 86400),
  cpu_percent real CONSTRAINT statistics_samples_cpu CHECK (cpu_percent BETWEEN 0 AND 100),
  load real CONSTRAINT statistics_samples_load CHECK (load >= 0),
  cores smallint CONSTRAINT statistics_samples_cores CHECK (cores > 0),
  memory_total_bytes bigint CHECK (memory_total_bytes >= 0),
  memory_available_bytes bigint CHECK (memory_available_bytes >= 0),
  disk_total_bytes bigint CHECK (disk_total_bytes >= 0),
  disk_free_bytes bigint CHECK (disk_free_bytes >= 0),
  network_in_bytes bigint CHECK (network_in_bytes >= 0),
  network_out_bytes bigint CHECK (network_out_bytes >= 0)
);
--> statement-breakpoint
-- The same per hour (90 days) and per day (three years): the average and the
-- highest share of the processor, the least memory and disk that was free, and
-- the data in and out together.
CREATE TABLE ops.statistics_hours (
  hour timestamptz PRIMARY KEY,
  samples smallint NOT NULL,
  -- How many of them were the host's own.
  host_samples smallint NOT NULL,
  seconds integer NOT NULL,
  cpu_percent real,
  cpu_percent_max real,
  load real,
  memory_total_bytes bigint,
  memory_available_bytes bigint,
  disk_total_bytes bigint,
  disk_free_bytes bigint,
  network_in_bytes bigint,
  network_out_bytes bigint
);
CREATE TABLE ops.statistics_days (
  day date PRIMARY KEY,
  samples smallint NOT NULL,
  host_samples smallint NOT NULL,
  seconds integer NOT NULL,
  cpu_percent real,
  cpu_percent_max real,
  load real,
  memory_total_bytes bigint,
  memory_available_bytes bigint,
  disk_total_bytes bigint,
  disk_free_bytes bigint,
  network_in_bytes bigint,
  network_out_bytes bigint
);
--> statement-breakpoint
-- Numbers per day (UTC), kept three years: clubs, people with a login, people
-- who used a session during the 24 hours before the count, and sessions begun.
-- Counted from what is there for other reasons (the sessions in Valkey); who
-- it was is never written down.
CREATE TABLE ops.statistics_counts (
  day date PRIMARY KEY,
  clubs integer CHECK (clubs >= 0),
  accounts integer CHECK (accounts >= 0),
  active_people integer CHECK (active_people >= 0),
  logins integer CHECK (logins >= 0)
);
--> statement-breakpoint
-- Requests to the API per day by who sent them, kept 24 months. Each API
-- process counts in memory and adds its sum about once a minute.
CREATE TABLE ops.statistics_requests (
  day date NOT NULL,
  platform text NOT NULL
    CONSTRAINT statistics_requests_platform CHECK (platform IN ('web', 'ios', 'android', 'other')),
  requests bigint NOT NULL CHECK (requests >= 0),
  PRIMARY KEY (day, platform)
);
--> statement-breakpoint
DO $grants$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['statistics_samples', 'statistics_hours', 'statistics_days',
    'statistics_counts', 'statistics_requests'] LOOP
    EXECUTE format('ALTER TABLE ops.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY operator_read ON ops.%I FOR SELECT TO laganda_app '
      'USING (app.is_system() OR (SELECT app.has_operator_capability(''maintenance'')))', t);
    EXECUTE format('CREATE POLICY system_write ON ops.%I TO laganda_app '
      'USING (app.is_system()) WITH CHECK (app.is_system())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ops.%I TO laganda_app', t);
  END LOOP;
END
$grants$;
--> statement-breakpoint
-- A number the host sent, or NULL for anything else: the host's word is
-- checked as everybody's.
CREATE FUNCTION ops.statistics_number(p jsonb, p_key text, p_max numeric) RETURNS numeric
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(p -> p_key) = 'number' AND (p ->> p_key)::numeric BETWEEN 0 AND p_max
    THEN (p ->> p_key)::numeric END
$$;
--> statement-breakpoint
-- The host's figures for the time since it last sent some: the fourth function
-- of laganda_host. Two reports within the same five minutes become one row,
-- and the host's figures replace the worker's.
CREATE FUNCTION ops.host_figures(p jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_seconds integer := ops.statistics_number(p, 'seconds', 86400)::integer;
BEGIN
  IF v_seconds IS NULL OR v_seconds < 1 THEN RETURN; END IF;
  INSERT INTO ops.statistics_samples AS s (sampled_at, source, seconds, cpu_percent, load, cores,
    memory_total_bytes, memory_available_bytes, disk_total_bytes, disk_free_bytes,
    network_in_bytes, network_out_bytes)
  VALUES (date_bin('5 minutes', now(), '2000-01-01'), 'host', v_seconds,
    ops.statistics_number(p, 'cpuPercent', 100), ops.statistics_number(p, 'load', 100000),
    ops.statistics_number(p, 'cores', 4096),
    ops.statistics_number(p, 'memoryTotalBytes', 1e17), ops.statistics_number(p, 'memoryAvailableBytes', 1e17),
    ops.statistics_number(p, 'diskTotalBytes', 1e17), ops.statistics_number(p, 'diskFreeBytes', 1e17),
    ops.statistics_number(p, 'networkInBytes', 1e17), ops.statistics_number(p, 'networkOutBytes', 1e17))
  ON CONFLICT (sampled_at) DO UPDATE SET source = 'host',
    seconds = least(86400, excluded.seconds + CASE WHEN s.source = 'host' THEN s.seconds ELSE 0 END),
    cpu_percent = CASE WHEN s.source = 'host' AND s.cpu_percent IS NOT NULL AND excluded.cpu_percent IS NOT NULL
      THEN (s.cpu_percent * s.seconds + excluded.cpu_percent * excluded.seconds) / (s.seconds + excluded.seconds)
      ELSE excluded.cpu_percent END,
    load = excluded.load, cores = excluded.cores,
    memory_total_bytes = excluded.memory_total_bytes,
    memory_available_bytes = excluded.memory_available_bytes,
    disk_total_bytes = excluded.disk_total_bytes, disk_free_bytes = excluded.disk_free_bytes,
    network_in_bytes = CASE WHEN s.source = 'host'
      THEN coalesce(s.network_in_bytes, 0) + excluded.network_in_bytes ELSE excluded.network_in_bytes END,
    network_out_bytes = CASE WHEN s.source = 'host'
      THEN coalesce(s.network_out_bytes, 0) + excluded.network_out_bytes ELSE excluded.network_out_bytes END;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.host_figures(jsonb), ops.statistics_number(jsonb, text, numeric) FROM PUBLIC;
-- As 0196: the role comes with db:bootstrap, which gives the same right to an
-- installation that is older than this.
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'laganda_host') THEN
    GRANT EXECUTE ON FUNCTION ops.host_figures(jsonb) TO laganda_host;
  END IF;
END
$grants$;
