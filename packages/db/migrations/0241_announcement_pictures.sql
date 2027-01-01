-- P3.28 part B (ADR 0088, "As built: part B"): pictures in announcements'
-- texts. A text refers to a picture by its ID, alone on its line, and says
-- there what it shows. A picture belongs to one announcement: whoever may read
-- that gets links to it, nobody else. Until the announcement is saved it is
-- its uploader's. Posts keep their own pictures (public_pictures), whose
-- consents decide where they are shown.

CREATE TABLE public.announcement_pictures (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Null until the announcement with it is saved.
  announcement_id uuid,
  uploaded_by_person_id uuid REFERENCES public.people (id),
  status text NOT NULL DEFAULT 'uploading'
    CONSTRAINT announcement_pictures_status CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
  content_type text NOT NULL
    CONSTRAINT announcement_pictures_content_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size integer NOT NULL CONSTRAINT announcement_pictures_size CHECK (size BETWEEN 1 AND 10485760),
  width integer,
  height integer,
  -- Since when no text has it: deleted after a day (announcements:cleanup_pictures).
  unused_since timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT announcement_pictures_announcement_fk FOREIGN KEY (club_id, announcement_id)
    REFERENCES public.announcements (club_id, id) ON DELETE CASCADE,
  CONSTRAINT announcement_pictures_used CHECK (unused_since IS NOT NULL OR announcement_id IS NOT NULL),
  CONSTRAINT announcement_pictures_ready CHECK (status <> 'ready' OR (width >= 1 AND height >= 1))
);
CREATE INDEX announcement_pictures_announcement_idx ON public.announcement_pictures (announcement_id)
  WHERE announcement_id IS NOT NULL;
CREATE INDEX announcement_pictures_uploader_idx
  ON public.announcement_pictures (uploaded_by_person_id, created_at);
CREATE INDEX announcement_pictures_unused_idx ON public.announcement_pictures (club_id, unused_since)
  WHERE unused_since IS NOT NULL;
--> statement-breakpoint

SELECT app.enable_tenant_rls('public.announcement_pictures'),
  app.enable_updated_at('public.announcement_pictures'),
  history.enable_history('public.announcement_pictures');
--> statement-breakpoint

-- However a picture goes, also with its announcement, its images go too.
CREATE FUNCTION app.announcement_picture_deleted() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO outbox.events (type, club_id, payload, idempotency_key)
  VALUES ('announcement.picture.deleted', OLD.club_id, jsonb_build_object('pictureId', OLD.id),
    'announcement.picture.deleted:' || OLD.id);
  RETURN NULL;
END
$$;
CREATE TRIGGER announcement_picture_deleted AFTER DELETE ON public.announcement_pictures
  FOR EACH ROW EXECUTE FUNCTION app.announcement_picture_deleted();
