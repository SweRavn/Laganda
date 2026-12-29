-- "Mina dokument" looked every document up a second time for its audience, asked
-- for the folder's audience once for each document in it, and asked about notices
-- for every document that the audience did not reach. Now: each folder once, each
-- audience once (0214), and the notices only for documents that are attached to
-- one. What may be read is the same: app.document_readable is the document's
-- audience, or that it belongs to a notice of the person's.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.my_documents(uuid, integer)'::regprocedure);
  v_group CONSTANT text := 'SELECT d.id, d.published_at FROM public.documents d
        WHERE d.group_id = g.group_id';
  v_club CONSTANT text := '(SELECT d.id, d.published_at FROM public.documents d
       WHERE d.club_id = v_club AND d.group_id IS NULL';
  v_asked CONSTANT text := $old$    asked AS MATERIALIZED (
      SELECT c.id, c.published_at, app.document_audience(c.id) AS audience_id FROM candidates c),
$old$;
  v_notice CONSTANT text := $old$        OR app.notice_reader(c.id, v_me)
$old$;
  v_part text;
BEGIN
  FOREACH v_part IN ARRAY ARRAY[v_group, v_club, v_asked, v_notice] LOOP
    IF array_length(string_to_array(v_definition, v_part), 1) <> 2 THEN
      RAISE EXCEPTION 'app.my_documents() has changed: write the change of this migration by hand';
    END IF;
  END LOOP;
  v_definition := replace(v_definition, v_group, 'SELECT d.id, d.published_at, d.folder_id, d.audience_id FROM public.documents d
        WHERE d.group_id = g.group_id');
  v_definition := replace(v_definition, v_club, '(SELECT d.id, d.published_at, d.folder_id, d.audience_id FROM public.documents d
       WHERE d.club_id = v_club AND d.group_id IS NULL');
  v_definition := replace(v_definition, v_asked, $new$    found AS MATERIALIZED (SELECT * FROM candidates),
    folders AS MATERIALIZED (
      SELECT f.folder_id, app.folder_audience(f.folder_id) AS audience_id
      FROM (SELECT DISTINCT found.folder_id FROM found WHERE found.audience_id IS NULL) f),
    asked AS MATERIALIZED (
      SELECT c.id, c.published_at, coalesce(c.audience_id, f.audience_id) AS audience_id
      FROM found c LEFT JOIN folders f ON f.folder_id = c.folder_id),
    attached AS MATERIALIZED (
      SELECT n.document_id FROM public.notice_attachments n
      WHERE n.document_id = ANY (ARRAY(SELECT asked.id FROM asked))
      UNION
      SELECT i.document_id FROM public.agenda_item_documents i
      WHERE i.document_id = ANY (ARRAY(SELECT asked.id FROM asked))),
$new$);
  v_definition := replace(v_definition, v_notice, $new$        OR (EXISTS (SELECT 1 FROM attached WHERE attached.document_id = c.id)
          AND app.notice_reader(c.id, v_me))
$new$);
  EXECUTE v_definition;
END
$patch$;
