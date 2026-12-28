-- Whose memberships a person may read is asked once for each statement, not
-- once for each row: the same people as app.is_self_or_ward(person_id), in the
-- form the newer policies have (schedule_entries, activity_responses). The
-- schedule read 12 rows and looked in public.guardianships for each.

ALTER POLICY own_relationships ON public.club_memberships
  USING (person_id = ANY ((SELECT app.self_and_wards())::uuid[]));
ALTER POLICY own_relationships ON public.group_memberships
  USING (person_id = ANY ((SELECT app.self_and_wards())::uuid[]));
