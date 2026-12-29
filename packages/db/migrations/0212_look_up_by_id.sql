-- "Mina uppgifter" names the activity or event a task comes from. It asked
-- for the row whose ID is coalesce(...), and beside row-level security
-- PostgreSQL does not look such an expression up in the index: it read the
-- club's activities, and all clubs' since 0207 gave the table one more policy.
-- The IDs are now worked out first and looked up as they are.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.my_tasks(uuid, integer, boolean)'::regprocedure);
  v_change text[];
  -- Pairs: the text that is there, and what stands there instead.
  v_changes CONSTANT text[] := ARRAY[
    ['coalesce(i.activity_id, t.source_activity_id), coalesce(i.event_id, t.source_event_id),',
     'src.activity_id, src.event_id,'],
    ['ac.id = coalesce(i.activity_id, t.source_activity_id))', 'ac.id = src.activity_id)'],
    ['ev.id = coalesce(i.event_id, t.source_event_id))', 'ev.id = src.event_id)'],
    ['LEFT JOIN public.meeting_agenda_items i ON i.id = t.source_agenda_item_id;',
     'LEFT JOIN public.meeting_agenda_items i ON i.id = t.source_agenda_item_id
    CROSS JOIN LATERAL (
      SELECT coalesce(i.activity_id, t.source_activity_id) AS activity_id,
        coalesce(i.event_id, t.source_event_id) AS event_id OFFSET 0) src;']];
BEGIN
  FOREACH v_change SLICE 1 IN ARRAY v_changes LOOP
    IF array_length(string_to_array(v_definition, v_change[1]), 1) <> 2 THEN
      RAISE EXCEPTION 'app.my_tasks() has changed: write the changes of this migration by hand';
    END IF;
    v_definition := replace(v_definition, v_change[1], v_change[2]);
  END LOOP;
  EXECUTE v_definition;
END
$patch$;
--> statement-breakpoint

-- A document is in a folder of its club, and a version belongs to a document
-- of its club (documents_folder_fk, document_versions_document_fk): that the
-- club exists was checked once more for every stored file, without need.
ALTER TABLE public.documents DROP CONSTRAINT documents_club_id_fkey;
--> statement-breakpoint
ALTER TABLE public.document_versions DROP CONSTRAINT document_versions_club_id_fkey;
