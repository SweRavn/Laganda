-- A club that filled in a member's missing birth date can correct its own
-- mistake for fourteen days (ADR 0057, rule 3). Which club, and when. The
-- mark goes as soon as anybody else changes the date, the person is erased,
-- or a personal identity number says what the date is.
ALTER TABLE public.people
  ADD COLUMN birth_date_filled_by_club_id uuid REFERENCES public.clubs (id) ON DELETE SET NULL,
  ADD COLUMN birth_date_filled_at timestamptz;

CREATE INDEX people_birth_date_filled_by_club_idx ON public.people (birth_date_filled_by_club_id)
  WHERE birth_date_filled_by_club_id IS NOT NULL;

CREATE FUNCTION app.forget_who_filled_birth_date() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.birth_date_filled_by_club_id := NULL;
  NEW.birth_date_filled_at := NULL;
  RETURN NEW;
END;
$$;

-- Not when the mark is written in the same change: then it is the club's.
CREATE TRIGGER people_birth_date_filled
  BEFORE UPDATE OF birth_date, personal_identity_number_hash ON public.people
  FOR EACH ROW
  WHEN (OLD.birth_date_filled_at IS NOT NULL
    AND NEW.birth_date_filled_at IS NOT DISTINCT FROM OLD.birth_date_filled_at
    AND (NEW.birth_date IS DISTINCT FROM OLD.birth_date
      OR NEW.personal_identity_number_hash IS DISTINCT FROM OLD.personal_identity_number_hash))
  EXECUTE FUNCTION app.forget_who_filled_birth_date();
