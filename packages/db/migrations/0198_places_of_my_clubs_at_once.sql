-- "My booking requests" asked for every row of five tables whether the person
-- has to do with its club. The places, their parts and the locations now ask
-- once which clubs those are: app.related_club_ids() says the same as
-- app.has_club_relationship(club_id) (0019, 0153). public.booking_requests and
-- public.bookings keep the question for each row: they grow, and what
-- PostgreSQL thinks the function costs is what makes it look requests up one
-- by one from the times in a calendar instead of reading the club's all.

ALTER POLICY insider_read ON public.booking_places
  USING (app.current_club_id() IS NULL AND club_id = ANY ((SELECT app.related_club_ids())::uuid[]));
ALTER POLICY insider_read ON public.booking_spaces
  USING (app.current_club_id() IS NULL AND club_id = ANY ((SELECT app.related_club_ids())::uuid[]));
ALTER POLICY insider_read ON public.locations
  USING (app.current_club_id() IS NULL AND club_id = ANY ((SELECT app.related_club_ids())::uuid[]));
