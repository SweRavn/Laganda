-- Activities, series and programmes book their place (P3.15 part C, ADR
-- 0079): which space of a bookable place is meant. Null: the whole place,
-- which is also what an app asks for that does not know spaces.
-- - The activities module keeps the choice and nothing more; what is booked
--   is in `bookings` (the bookings module, by its activity).
-- - A series' weekdays have their own in `slots`, beside their place.
-- - No index: spaces are archived, never deleted, and no query starts from
--   them (packages/db/src/index-exceptions.ts).

ALTER TABLE public.activities
  ADD COLUMN space_id uuid,
  ADD CONSTRAINT activities_space_fk FOREIGN KEY (club_id, space_id)
    REFERENCES public.booking_spaces (club_id, id) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.activity_series
  ADD COLUMN space_id uuid,
  ADD CONSTRAINT activity_series_space_fk FOREIGN KEY (club_id, space_id)
    REFERENCES public.booking_spaces (club_id, id) NOT VALID;
--> statement-breakpoint
ALTER TABLE public.programme_template_items
  ADD COLUMN space_id uuid,
  ADD CONSTRAINT programme_template_items_space_fk FOREIGN KEY (club_id, space_id)
    REFERENCES public.booking_spaces (club_id, id) NOT VALID;
--> statement-breakpoint

-- Every row is null: this only reads, and does not stop writing.
ALTER TABLE public.activities VALIDATE CONSTRAINT activities_space_fk;
ALTER TABLE public.activity_series VALIDATE CONSTRAINT activity_series_space_fk;
ALTER TABLE public.programme_template_items VALIDATE CONSTRAINT programme_template_items_space_fk;
