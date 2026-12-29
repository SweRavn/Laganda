-- "Mina dokument" asked for every document whether the person is in its
-- audience, though the documents of a folder share one. Each audience is now
-- asked about once. What may be read is the same: app.document_readable is the
-- document's audience, or that it belongs to a notice of the person's.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.my_documents(uuid, integer)'::regprocedure);
  v_old CONSTANT text := $old$    pick AS (
      SELECT c.id, c.published_at FROM candidates c
      WHERE app.document_readable(c.id, v_me)
$old$;
  v_new CONSTANT text := $new$    asked AS MATERIALIZED (
      SELECT c.id, c.published_at, app.document_audience(c.id) AS audience_id FROM candidates c),
    mine AS MATERIALIZED (
      SELECT a.audience_id FROM (SELECT DISTINCT asked.audience_id FROM asked) a
      WHERE app.audience_includes(a.audience_id, v_me)),
    pick AS (
      SELECT c.id, c.published_at FROM asked c
      WHERE EXISTS (SELECT 1 FROM mine WHERE mine.audience_id = c.audience_id)
        OR app.notice_reader(c.id, v_me)
$new$;
BEGIN
  IF array_length(string_to_array(v_definition, v_old), 1) <> 2 THEN
    RAISE EXCEPTION 'app.my_documents() has changed: write the change of this migration by hand';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$patch$;
