-- P3.28 part C (ADR 0088, "As built: part C"): pictures in the texts of
-- governing documents and of meetings' minutes. One table for both: a
-- meeting's items are put together into a document, which then shows the same
-- pictures. A text refers to a picture by its ID, alone on its line. Whoever
-- may read that text gets links to it, nobody else. Until a text with it is
-- saved it is its uploader's.

CREATE TABLE public.document_pictures (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Whose text has it: a governing document (any of its versions), a meeting's
  -- items, or both. None until it is saved in one.
  document_id uuid,
  activity_id uuid,
  event_id uuid,
  uploaded_by_person_id uuid REFERENCES public.people (id),
  status text NOT NULL DEFAULT 'uploading'
    CONSTRAINT document_pictures_status CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
  content_type text NOT NULL
    CONSTRAINT document_pictures_content_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size integer NOT NULL CONSTRAINT document_pictures_size CHECK (size BETWEEN 1 AND 10485760),
  width integer,
  height integer,
  -- Since when no text has it: deleted after a day (documents:cleanup_pictures),
  -- if none has it then either.
  unused_since timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT document_pictures_document_fk FOREIGN KEY (club_id, document_id)
    REFERENCES public.documents (club_id, id) ON DELETE SET NULL (document_id),
  CONSTRAINT document_pictures_activity_fk FOREIGN KEY (club_id, activity_id)
    REFERENCES public.activities (club_id, id) ON DELETE SET NULL (activity_id),
  CONSTRAINT document_pictures_event_fk FOREIGN KEY (club_id, event_id)
    REFERENCES public.events (club_id, id) ON DELETE SET NULL (event_id),
  CONSTRAINT document_pictures_one_meeting CHECK (activity_id IS NULL OR event_id IS NULL),
  CONSTRAINT document_pictures_used CHECK (
    unused_since IS NOT NULL OR num_nonnulls(document_id, activity_id, event_id) > 0),
  CONSTRAINT document_pictures_ready CHECK (status <> 'ready' OR (width >= 1 AND height >= 1))
);
CREATE INDEX document_pictures_document_idx ON public.document_pictures (document_id)
  WHERE document_id IS NOT NULL;
CREATE INDEX document_pictures_activity_idx ON public.document_pictures (activity_id)
  WHERE activity_id IS NOT NULL;
CREATE INDEX document_pictures_event_idx ON public.document_pictures (event_id)
  WHERE event_id IS NOT NULL;
CREATE INDEX document_pictures_uploader_idx
  ON public.document_pictures (uploaded_by_person_id, created_at);
CREATE INDEX document_pictures_unused_idx ON public.document_pictures (club_id, unused_since)
  WHERE unused_since IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.document_pictures'),
  app.enable_updated_at('public.document_pictures'),
  history.enable_history('public.document_pictures');
--> statement-breakpoint

-- Whether a text has the picture now: any version of its document (an adopted
-- one is never changed, so what it shows stays), unless that is deleted, or any
-- item of its meeting. As the caller, whose row-level security applies.
CREATE FUNCTION app.document_picture_used(p_picture uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.document_pictures p
    WHERE p.id = p_picture AND (
      EXISTS (SELECT 1 FROM public.documents d
        JOIN public.document_versions v ON v.document_id = d.id
        WHERE d.id = p.document_id AND d.deleted_at IS NULL
          AND strpos(lower(v.body), 'picture:' || p.id) > 0)
      OR EXISTS (SELECT 1 FROM public.meeting_agenda_items i
        WHERE i.activity_id = p.activity_id AND strpos(lower(i.minutes), 'picture:' || p.id) > 0)
      OR EXISTS (SELECT 1 FROM public.meeting_agenda_items i
        WHERE i.event_id = p.event_id AND strpos(lower(i.minutes), 'picture:' || p.id) > 0)))
$$;
REVOKE ALL ON FUNCTION app.document_picture_used(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.document_picture_used(uuid) TO laganda_app;
--> statement-breakpoint

-- A document or a meeting that goes may have been the last to have it: the
-- cleaning looks, a day later.
CREATE FUNCTION app.document_picture_let_go() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF num_nonnulls(NEW.document_id, NEW.activity_id, NEW.event_id)
    < num_nonnulls(OLD.document_id, OLD.activity_id, OLD.event_id) THEN
    NEW.unused_since := coalesce(NEW.unused_since, now());
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_picture_let_go BEFORE UPDATE OF document_id, activity_id, event_id
  ON public.document_pictures FOR EACH ROW EXECUTE FUNCTION app.document_picture_let_go();

-- A draft that is deleted, by itself or with its series.
CREATE FUNCTION app.document_deleted_pictures() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.document_pictures SET unused_since = now()
  WHERE document_id = NEW.id AND unused_since IS NULL;
  RETURN NULL;
END
$$;
CREATE TRIGGER document_deleted_pictures AFTER UPDATE OF deleted_at ON public.documents
  FOR EACH ROW WHEN (NEW.kind = 'governing' AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION app.document_deleted_pictures();
--> statement-breakpoint

-- However a picture goes, its images go too.
CREATE FUNCTION app.document_picture_deleted() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  VALUES ('document.picture.deleted', OLD.club_id, jsonb_build_object('pictureId', OLD.id),
    'document.picture.deleted:' || OLD.id);
  RETURN NULL;
END
$$;
CREATE TRIGGER document_picture_deleted AFTER DELETE ON public.document_pictures
  FOR EACH ROW EXECUTE FUNCTION app.document_picture_deleted();
--> statement-breakpoint

-- The pictures of a text on the club's public page ("about us"): of the club's
-- own posts, and only those that a visitor may fetch now, asked at every
-- reading. The rule is the one that gives the image itself (ADR 0077,
-- app.public_picture_version), for all of them at once.
CREATE FUNCTION app.public_text_pictures(p_club uuid, p_pictures uuid[])
  RETURNS TABLE (id uuid, alt text, width integer, height integer, version integer)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev text := app.public_scope(p_club);
BEGIN
  IF v_prev IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH posts AS MATERIALIZED (
    SELECT DISTINCT p.id, p.kind, p.group_id FROM public.public_pictures pp
    JOIN public.public_posts p ON p.id = pp.post_id
    WHERE pp.club_id = p_club AND pp.id = ANY (p_pictures) AND p.status = 'published'
      AND p.reach = 'public'),
  teams AS MATERIALIZED (
    SELECT st.group_id, st.items
    FROM (SELECT DISTINCT p.group_id FROM posts p WHERE p.group_id IS NOT NULL) g
    CROSS JOIN LATERAL app.public_group_states(p_club, g.group_id) st)
  SELECT x.picture_id, x.alt, x.width, x.height, x.version
  FROM app.public_post_pictures(p_club, ARRAY(
    SELECT p.id FROM posts p
    WHERE CASE WHEN p.group_id IS NULL THEN app.public_block_shown(p_club, 'news')
      ELSE EXISTS (SELECT 1 FROM teams t WHERE t.group_id = p.group_id
        AND CASE p.kind WHEN 'match_report' THEN 'match_reports' ELSE 'blog' END
          = ANY (t.items)) END)) x
  WHERE x.picture_id = ANY (p_pictures);
  PERFORM set_config('app.club_id', v_prev, true);
END
$$;
REVOKE ALL ON FUNCTION app.public_text_pictures(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_text_pictures(uuid, uuid[]) TO laganda_app;
--> statement-breakpoint

-- 0176 wrote app.public_picture_version anew without the condition on the
-- post's reach that 0167 gave it. app.public_post_pictures still has it, so
-- nothing was shown; the condition belongs in both.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app.public_picture_version(uuid, uuid)'::regprocedure);
  v_found constant text := 'pp.id = p_picture AND p.status = ''published''';
BEGIN
  IF strpos(v_definition, v_found) = 0 OR strpos(v_definition, 'p.reach') > 0 THEN
    RAISE EXCEPTION 'app.public_picture_version is not the function this migration knows';
  END IF;
  EXECUTE replace(v_definition, v_found, v_found || ' AND p.reach = ''public''');
END
$patch$;
