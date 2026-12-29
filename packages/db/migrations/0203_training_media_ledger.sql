-- P3.38 part A (docs/dpia-my-training.md, section 12, R17): a picture or film
-- that was taken out of a training programme stays away after a restore to an
-- earlier time. Its ID is kept beside the deletion ledger, exported next to
-- the backups with it (infra/backup/bin/laganda-backup) and applied again by
-- the same replay. The ID alone: not whose it was, nor what it showed.

CREATE TABLE privacy.training_media_ledger (
  media_id uuid PRIMARY KEY,
  deleted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX training_media_ledger_age_idx ON privacy.training_media_ledger (deleted_at);
-- Written by the trigger below; deleted when it is older than every backup
-- (worker training:cleanup_media), and replayed as the retention role.
GRANT SELECT, DELETE ON privacy.training_media_ledger TO laganda_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON privacy.training_media_ledger TO laganda_retention;
--> statement-breakpoint

-- However a picture or film goes, its files go too, and it stays away.
-- A phone may send one again under the same ID: the latest time counts, and
-- what was made after it is another one.
CREATE OR REPLACE FUNCTION app.training_media_deleted() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO privacy.training_media_ledger AS l (media_id, deleted_at)
  VALUES (OLD.id, greatest(now(), OLD.created_at))
  ON CONFLICT (media_id) DO UPDATE SET deleted_at = greatest(l.deleted_at, excluded.deleted_at);
  INSERT INTO outbox.events (type, payload, idempotency_key)
  VALUES ('training.media.deleted', jsonb_build_object('mediaId', OLD.id),
    'training.media.deleted:' || OLD.id || ':' || uuidv7());
  RETURN NULL;
END
$$;
--> statement-breakpoint

-- As before (migration 0026), and the pictures and films of training
-- programmes: external entries with "kind": "training_media". An export
-- without them is read as before. One column more in the answer, so it is
-- made anew. Rows go, and with them their files; a programme that still
-- points at one shows that it is gone.
DROP FUNCTION privacy.replay_deletion_ledger(jsonb);
CREATE FUNCTION privacy.replay_deletion_ledger(p_external jsonb DEFAULT '[]')
  RETURNS TABLE (ledger_entries integer, added integer, erased integer, media_removed integer)
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_entry record;
BEGIN
  ledger_entries := 0;
  added := 0;
  erased := 0;
  media_removed := 0;
  INSERT INTO privacy.deletion_ledger (person_id, erased_at, reason)
  SELECT (e ->> 'person_id')::uuid, coalesce((e ->> 'erased_at')::timestamptz, now()),
         coalesce(e ->> 'reason', 'restored')
  FROM jsonb_array_elements(coalesce(p_external, '[]')) AS e
  WHERE coalesce(e ->> 'kind', 'deletion') = 'deletion'
  ON CONFLICT (person_id) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  INSERT INTO privacy.anonymization_ledger (person_id, club_id, scope, anonymized_at)
  SELECT (e ->> 'person_id')::uuid, (e ->> 'club_id')::uuid, e ->> 'scope',
         coalesce((e ->> 'erased_at')::timestamptz, now())
  FROM jsonb_array_elements(coalesce(p_external, '[]')) AS e
  WHERE e ->> 'kind' = 'anonymization'
  ON CONFLICT DO NOTHING;
  INSERT INTO privacy.training_media_ledger AS l (media_id, deleted_at)
  SELECT (e ->> 'media_id')::uuid, max(coalesce((e ->> 'erased_at')::timestamptz, now()))
  FROM jsonb_array_elements(coalesce(p_external, '[]')) AS e
  WHERE e ->> 'kind' = 'training_media'
  GROUP BY 1
  ON CONFLICT (media_id) DO UPDATE SET deleted_at = greatest(l.deleted_at, excluded.deleted_at);

  FOR v_entry IN SELECT person_id, reason FROM privacy.deletion_ledger ORDER BY erased_at LOOP
    ledger_entries := ledger_entries + 1;
    IF privacy.erase_person(v_entry.person_id, v_entry.reason, true) THEN
      erased := erased + 1;
    END IF;
  END LOOP;
  PERFORM set_config('app.actor_kind', 'system_job', true);
  FOR v_entry IN SELECT person_id, club_id FROM privacy.anonymization_ledger
      WHERE scope = 'profile_views' ORDER BY anonymized_at LOOP
    PERFORM privacy.anonymize_profile_views(v_entry.person_id, v_entry.club_id, false);
  END LOOP;
  DELETE FROM public.training_media m USING privacy.training_media_ledger l
  WHERE m.id = l.media_id AND m.created_at <= l.deleted_at;
  GET DIAGNOSTICS media_removed = ROW_COUNT;
  RETURN NEXT;
END
$$;
REVOKE ALL ON FUNCTION privacy.replay_deletion_ledger(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privacy.replay_deletion_ledger(jsonb) TO laganda_retention;
