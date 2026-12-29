-- How much the pictures and films of training programmes may take (P3.38,
-- ADR 0100): set by the operators, because every byte is kept several times
-- with the backups. One row of settings, and one of how much is used, counted
-- in the background so that no upload sums the table.
CREATE TABLE ops.storage_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- A film of two minutes, as it is kept; a shorter one gets its share.
  training_film_mb integer NOT NULL DEFAULT 25
    CONSTRAINT storage_settings_film CHECK (training_film_mb BETWEEN 10 AND 200),
  training_person_mb integer NOT NULL DEFAULT 250
    CONSTRAINT storage_settings_person CHECK (training_person_mb BETWEEN 50 AND 10000),
  training_total_gb integer NOT NULL DEFAULT 50
    CONSTRAINT storage_settings_total CHECK (training_total_gb BETWEEN 1 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storage_settings_film_fits CHECK (training_film_mb <= training_person_mb)
);
CREATE UNIQUE INDEX storage_settings_single ON ops.storage_settings ((true));
INSERT INTO ops.storage_settings DEFAULT VALUES;
--> statement-breakpoint
CREATE TABLE ops.storage_status (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  training_bytes bigint NOT NULL DEFAULT 0 CHECK (training_bytes >= 0),
  counted_at timestamptz,
  -- Since it was last below the warning.
  warned_at timestamptz
);
INSERT INTO ops.storage_status DEFAULT VALUES;
--> statement-breakpoint
SELECT app.enable_updated_at('ops.storage_settings'),
  history.enable_history('ops.storage_settings');
ALTER TABLE ops.storage_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.storage_status ENABLE ROW LEVEL SECURITY;
CREATE POLICY maintenance_read ON ops.storage_settings FOR SELECT TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('maintenance')));
CREATE POLICY maintenance_update ON ops.storage_settings FOR UPDATE TO laganda_app
  USING ((SELECT app.has_operator_capability('maintenance')))
  WITH CHECK ((SELECT app.has_operator_capability('maintenance')));
CREATE POLICY maintenance_read ON ops.storage_status FOR SELECT TO laganda_app
  USING ((SELECT app.is_system() OR app.has_operator_capability('maintenance')));
CREATE POLICY system_update ON ops.storage_status FOR UPDATE TO laganda_app
  USING ((SELECT app.is_system())) WITH CHECK ((SELECT app.is_system()));
GRANT SELECT, UPDATE ON ops.storage_settings, ops.storage_status TO laganda_app;
--> statement-breakpoint
-- What an upload has to know, for everybody: the limits, and whether there is
-- room at all; never how much is used.
CREATE FUNCTION app.training_storage(
  OUT film_bytes bigint, OUT person_bytes bigint, OUT is_full boolean
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.training_film_mb * 1048576::bigint, s.training_person_mb * 1048576::bigint,
    u.training_bytes >= s.training_total_gb * 1073741824::bigint
  FROM ops.storage_settings s CROSS JOIN ops.storage_status u
$$;
REVOKE ALL ON FUNCTION app.training_storage() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.training_storage() TO laganda_app;
