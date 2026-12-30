-- Follow-ups on time in a development plan (P3.41 part C, ADR 0103): a day for
-- the next follow-up, the club's own templates for one, and a work of the
-- repertoire or a badge under a goal.
SET LOCAL lock_timeout = '3s';

-- One day at most, with one notice on it. Both columns go when a follow-up is
-- written, when the plan ends and when the day has passed: nothing says that a
-- day was missed, or who has none.
ALTER TABLE public.development_plans
  ADD COLUMN next_on date,
  -- The day it was at the club when somebody chose it: a follow-up about an
  -- earlier day, sent late by a phone without coverage, does not take it away.
  ADD COLUMN next_chosen_on date,
  ADD CONSTRAINT development_plans_next
    CHECK ((next_on IS NULL) = (next_chosen_on IS NULL) AND next_on > next_chosen_on) NOT VALID;
ALTER TABLE public.development_plans VALIDATE CONSTRAINT development_plans_next;
CREATE INDEX development_plans_next_idx ON public.development_plans (next_on)
  WHERE next_on IS NOT NULL;
SELECT history.enable_history('public.development_plans',
  redact => ARRAY['person_id', 'person_yes_at', 'person_yes_text', 'guardian_yes_at',
    'guardian_yes_text', 'guardian_yes_by_person_id', 'opened_at', 'asked_at', 'merged_from',
    'chat_id', 'adult_told_at', 'next_on', 'next_chosen_on']);

-- The plans with a follow-up today, where the club is; and the days that have
-- passed everywhere are forgotten. Daily, for the worker.
CREATE FUNCTION app.development_followups_due()
  RETURNS TABLE (plan_id uuid, club_id uuid, followup_day date)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  UPDATE public.development_plans p SET next_on = NULL, next_chosen_on = NULL
  WHERE p.next_on < v_today - 1;
  RETURN QUERY
    SELECT p.id, p.club_id, p.next_on FROM public.development_plans p
    JOIN public.clubs k ON k.id = p.club_id JOIN public.people pe ON pe.id = p.person_id
    WHERE p.next_on BETWEEN v_today - 1 AND v_today + 1
      AND p.next_on = (now() AT TIME ZONE k.time_zone)::date
      AND NOT app.development_plan_closed(p)
      AND app.development_plan_agreed(pe.birth_date, p.person_yes_at IS NOT NULL,
        p.guardian_yes_at IS NOT NULL);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

REVOKE EXECUTE ON FUNCTION app.development_followups_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.development_followups_due() TO laganda_app;

-- Headings and questions that the club writes. Copied into the text of a
-- follow-up when somebody chooses one: nothing points at it from there, so it
-- is changed and deleted freely. No people in it.
CREATE TABLE public.development_followup_templates (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  name text NOT NULL CONSTRAINT development_followup_templates_name
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  questions text[] NOT NULL CONSTRAINT development_followup_templates_questions
    CHECK (cardinality(questions) BETWEEN 1 AND 10 AND array_position(questions, NULL) IS NULL
      AND char_length(array_to_string(questions, '')) BETWEEN 1 AND 1500),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX development_followup_templates_club_idx
  ON public.development_followup_templates (club_id, id);
SELECT app.enable_tenant_rls('public.development_followup_templates'),
  app.enable_updated_at('public.development_followup_templates'),
  history.enable_history('public.development_followup_templates',
    redact => ARRAY['name', 'questions']);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.development_followup_templates TO laganda_app;

-- Under a goal also a work of the repertoire or a badge of the club. Who may
-- see them is asked when the plan is read; one that is gone goes from the goal.
ALTER TABLE public.development_goal_items
  ADD COLUMN work_id uuid,
  ADD COLUMN badge_id uuid,
  ADD CONSTRAINT development_goal_items_work_fk FOREIGN KEY (club_id, work_id)
    REFERENCES public.repertoire_works (club_id, id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT development_goal_items_badge_fk FOREIGN KEY (club_id, badge_id)
    REFERENCES public.badges (club_id, id) ON DELETE CASCADE NOT VALID,
  DROP CONSTRAINT development_goal_items_one,
  ADD CONSTRAINT development_goal_items_one CHECK
    (num_nonnulls(training_version_id, programme_id, work_id, badge_id) = 1) NOT VALID;
ALTER TABLE public.development_goal_items VALIDATE CONSTRAINT development_goal_items_work_fk;
ALTER TABLE public.development_goal_items VALIDATE CONSTRAINT development_goal_items_badge_fk;
ALTER TABLE public.development_goal_items VALIDATE CONSTRAINT development_goal_items_one;
CREATE INDEX development_goal_items_work_idx ON public.development_goal_items (club_id, work_id)
  WHERE work_id IS NOT NULL;
CREATE INDEX development_goal_items_badge_idx ON public.development_goal_items (club_id, badge_id)
  WHERE badge_id IS NOT NULL;
SELECT history.enable_history('public.development_goal_items',
  redact => ARRAY['training_version_id', 'programme_id', 'work_id', 'badge_id']);
