-- SPDX-License-Identifier: AGPL-3.0-only
-- Who reads and writes a workout stays exactly as it was: oneself, and a child's
-- guardians below the age in each rule. `app.training_people` always has oneself
-- in it, but looks up one's children too, and a change of a workout asks the rules
-- four times. Asked first whether the workout is one's own, the children are
-- looked up only when it is not.
ALTER POLICY own_training ON public.workouts USING (
  app.is_system()
  OR person_id = (SELECT app.current_person_id())
  OR person_id = ANY ((SELECT app.training_people(app.adult_age(NULL::text)))::uuid[])
);
--> statement-breakpoint
ALTER POLICY own_training_insert ON public.workouts WITH CHECK (
  app.is_system()
  OR person_id = (SELECT app.current_person_id())
  OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[])
);
--> statement-breakpoint
ALTER POLICY own_training_update ON public.workouts USING (
  app.is_system()
  OR person_id = (SELECT app.current_person_id())
  OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[])
) WITH CHECK (
  app.is_system()
  OR person_id = (SELECT app.current_person_id())
  OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[])
);
--> statement-breakpoint
ALTER POLICY own_training_delete ON public.workouts USING (
  app.is_system()
  OR person_id = (SELECT app.current_person_id())
  OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[])
);
