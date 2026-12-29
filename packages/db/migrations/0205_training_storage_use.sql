-- P3.38: how much the pictures and films of training programmes take, counted
-- every 15 minutes (worker training:count_storage) into ops.storage_status.

-- The operators are told twice: near the total, and when it is full.
ALTER TABLE ops.storage_status ADD COLUMN full_warned_at timestamptz;
--> statement-breakpoint
-- The sum reads this index and not the rows: some 20 bytes for each picture
-- or film, written once when it is ready.
CREATE INDEX training_media_size_idx ON public.training_media (size) WHERE state = 'ready';
--> statement-breakpoint
-- What they take now, and those on their way at no more than a film may.
-- Not through the rows' policy, which would have every row read. For the
-- worker only: everybody's together, never whose.
CREATE FUNCTION app.training_storage_used() RETURNS bigint
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT app.is_system() THEN
    RAISE EXCEPTION 'only for system jobs' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT coalesce(sum(size), 0) FROM public.training_media WHERE state = 'ready')
    + (SELECT coalesce(sum(least(m.size, s.film_bytes)), 0)
       FROM app.training_storage() s CROSS JOIN public.training_media m
       WHERE m.state IN ('uploading', 'processing'));
END
$$;
REVOKE ALL ON FUNCTION app.training_storage_used() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.training_storage_used() TO laganda_app;
