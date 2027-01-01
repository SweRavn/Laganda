-- P3.48 part B (ADR 0109): statistics of use. How many times a day each
-- function (a help topic) was opened, and how many times the same control was
-- pressed again and again without anything happening, by web, iPhone and
-- Android. Sums per day only, as in 0237: never a person, a club, an address,
-- a device, an app version or a time of day. Which topics and controls there
-- are is the code's list (apps/api/src/modules/statistics/use-names.ts); the
-- database holds them to small letters in words, so that no ID, number,
-- address or personal name with its capital can be one.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE TABLE ops.statistics_use (
  day date NOT NULL,
  platform text NOT NULL
    CONSTRAINT statistics_use_platform CHECK (platform IN ('web', 'ios', 'android')),
  topic text NOT NULL CONSTRAINT statistics_use_topic
    CHECK (length(topic) <= 60 AND topic ~ '^[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*$'),
  times bigint NOT NULL CHECK (times > 0),
  PRIMARY KEY (day, platform, topic)
);
CREATE TABLE ops.statistics_presses (
  day date NOT NULL,
  platform text NOT NULL
    CONSTRAINT statistics_presses_platform CHECK (platform IN ('web', 'ios', 'android')),
  topic text NOT NULL CONSTRAINT statistics_presses_topic
    CHECK (length(topic) <= 60 AND topic ~ '^[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*$'),
  -- Its name in the source, never what it says; 'other' for one without a name.
  control text NOT NULL CONSTRAINT statistics_presses_control
    CHECK (length(control) <= 60 AND control ~ '^[a-z]+(-[a-z]+)*$'),
  times bigint NOT NULL CHECK (times > 0),
  PRIMARY KEY (day, platform, topic, control)
);
--> statement-breakpoint
-- As the tables of 0237: read by operators with `maintenance`, written by the system.
DO $grants$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['statistics_use', 'statistics_presses'] LOOP
    EXECUTE format('ALTER TABLE ops.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY operator_read ON ops.%I FOR SELECT TO laganda_app '
      'USING (app.is_system() OR (SELECT app.has_operator_capability(''maintenance'')))', t);
    EXECUTE format('CREATE POLICY system_write ON ops.%I TO laganda_app '
      'USING (app.is_system()) WITH CHECK (app.is_system())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ops.%I TO laganda_app', t);
  END LOOP;
END
$grants$;
