-- S.8 (ADR 0111): known vulnerabilities in the libraries this server runs.
-- The worker compares the list its image carries with the open database of
-- vulnerabilities every night, at home, and writes here what it found. Nothing
-- about a person or a club is in it, and nothing points at another table.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
-- One row for each advisory and version of a library that has it. A look that
-- got through replaces them all: what the version that runs no longer has is
-- gone. A look that did not changes nothing.
CREATE TABLE ops.vulnerabilities (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- The advisory's name in the database of vulnerabilities.
  advisory text NOT NULL CONSTRAINT vulnerabilities_advisory CHECK (length(advisory) BETWEEN 1 AND 100),
  aliases text[] NOT NULL DEFAULT '{}',
  library text NOT NULL CONSTRAINT vulnerabilities_library CHECK (length(library) BETWEEN 1 AND 214),
  version text NOT NULL CONSTRAINT vulnerabilities_version CHECK (length(version) BETWEEN 1 AND 100),
  -- The advisory's own word; 'unknown' where it has none.
  severity text NOT NULL CONSTRAINT vulnerabilities_severity
    CHECK (severity IN ('critical', 'high', 'unknown', 'moderate', 'low')),
  -- Where the library is used.
  places text[] NOT NULL CONSTRAINT vulnerabilities_places
    CHECK (cardinality(places) >= 1 AND places <@ ARRAY['server', 'app', 'tools']),
  -- The advisory's own summary, as it was written.
  summary text CONSTRAINT vulnerabilities_summary CHECK (length(summary) <= 300),
  -- The first version without it, where there is one.
  fixed_in text CONSTRAINT vulnerabilities_fixed_in CHECK (length(fixed_in) <= 100),
  -- What we have judged (osv-scanner.toml), and the day it stops holding.
  judgement text CONSTRAINT vulnerabilities_judgement CHECK (length(judgement) <= 1000),
  judged_until date CONSTRAINT vulnerabilities_judged_until CHECK (judged_until IS NULL OR judgement IS NOT NULL),
  -- The page's order: on the server first, the most serious first.
  sort smallint NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  -- When the operators were told, once for each advisory.
  notified_at timestamptz,
  CONSTRAINT vulnerabilities_once UNIQUE (advisory, library, version)
);
CREATE INDEX vulnerabilities_sort_idx ON ops.vulnerabilities (sort, id);
--> statement-breakpoint
-- The last look, one row: when, whether it got through, and if not why.
CREATE TABLE ops.vulnerability_look (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  looked_at timestamptz NOT NULL,
  -- The last look that got through: the rows above are from then.
  succeeded_at timestamptz,
  failure text CONSTRAINT vulnerability_look_failure
    CHECK (failure IN ('fetch', 'timeout', 'too_large', 'cut_off', 'format')),
  -- How many advisories the list held and how many libraries were compared, then.
  advisories integer CHECK (advisories >= 0),
  libraries integer CHECK (libraries >= 0)
);
--> statement-breakpoint
-- As the statistics' tables (0237): read by operators with `maintenance`,
-- written by the system.
DO $grants$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vulnerabilities', 'vulnerability_look'] LOOP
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
-- What may matter (ADR 0111, 4): serious or critical, or without a word for
-- it, in a library on the server, and not judged harmless. A judgement holds
-- until its day begins (UTC), as in the Security workflow. One place says it,
-- for the notice and for the page.
CREATE FUNCTION ops.vulnerability_matters(p_severity text, p_places text[], p_judgement text,
    p_judged_until date) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'server' = ANY (p_places) AND p_severity IN ('critical', 'high', 'unknown')
    AND (p_judgement IS NULL
      OR (p_judged_until IS NOT NULL AND p_judged_until <= (now() AT TIME ZONE 'UTC')::date))
$$;
REVOKE ALL ON FUNCTION ops.vulnerability_matters(text, text[], text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.vulnerability_matters(text, text[], text, date) TO laganda_app;
