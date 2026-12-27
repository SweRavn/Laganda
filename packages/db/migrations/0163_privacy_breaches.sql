-- The club's data protection contact, parts C and D (P3.31, ADR 0091).
-- - `privacy_breaches`: the club's record of personal data breaches with the
--   72 hours to tell the authority. What people write is one sealed text
--   (AAD: the row's ID), redacted in the history.
-- - `privacy_cases.extended_at`: the last day was moved once (GDPR art. 12.3).
-- - `platform_messages.breach_*`: a security message from the operators that
--   tells the clubs about a breach; sending it makes a row at each club.
-- Expand only: the previous release keeps working on this schema.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE public.privacy_cases ADD COLUMN extended_at timestamptz;
ALTER TABLE public.platform_messages
  -- Null: the message is not about a personal data breach.
  ADD COLUMN breach_data_kinds text[],
  ADD COLUMN breach_happened_at timestamptz,
  ADD CONSTRAINT platform_messages_breach CHECK (CASE WHEN breach_data_kinds IS NULL
    THEN breach_happened_at IS NULL ELSE kind = 'security' END) NOT VALID;
ALTER TABLE public.platform_messages VALIDATE CONSTRAINT platform_messages_breach;
--> statement-breakpoint

CREATE TABLE public.privacy_breaches (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  source text NOT NULL CONSTRAINT privacy_breaches_source CHECK (source IN ('club', 'operator')),
  -- The operators' message, and its texts as they were sent: the message is
  -- deleted long before this row.
  platform_message_id uuid REFERENCES public.platform_messages (id) ON DELETE SET NULL,
  operator_texts jsonb,
  happened_at timestamptz,
  -- When the club got to know: the clock starts here.
  known_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL,
  data_kinds text[] NOT NULL DEFAULT '{}',
  people_count integer CONSTRAINT privacy_breaches_people_count CHECK (people_count >= 0),
  risk text NOT NULL DEFAULT 'unknown'
    CONSTRAINT privacy_breaches_risk CHECK (risk IN ('unknown', 'none', 'risk', 'high')),
  -- {what, consequences, measures, authorityReason, peopleReason}, sealed.
  details_sealed text,
  authority_status text NOT NULL DEFAULT 'undecided'
    CONSTRAINT privacy_breaches_authority CHECK (authority_status IN ('undecided', 'told', 'not_needed')),
  authority_told_at timestamptz,
  people_status text NOT NULL DEFAULT 'undecided'
    CONSTRAINT privacy_breaches_people CHECK (people_status IN ('undecided', 'told', 'not_needed')),
  people_told_at timestamptz,
  state text NOT NULL DEFAULT 'open' CONSTRAINT privacy_breaches_state CHECK (state IN ('open', 'closed')),
  closed_at timestamptz,
  reminded_at timestamptz,
  late_told_at timestamptz,
  -- Null: the operators told the club.
  recorded_by_person_id uuid REFERENCES public.people (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT privacy_breaches_operator CHECK ((source = 'operator') = (operator_texts IS NOT NULL)),
  CONSTRAINT privacy_breaches_told CHECK ((authority_status = 'told') = (authority_told_at IS NOT NULL)
    AND (people_status = 'told') = (people_told_at IS NOT NULL)),
  CONSTRAINT privacy_breaches_closed CHECK ((state = 'closed') = (closed_at IS NOT NULL)
    AND (state = 'open' OR (risk <> 'unknown' AND authority_status <> 'undecided'
      AND (risk <> 'high' OR people_status <> 'undecided'))))
);
CREATE INDEX privacy_breaches_club_idx ON public.privacy_breaches (club_id, state, id);
-- One per club and message, however often the sending is tried again.
CREATE UNIQUE INDEX privacy_breaches_message_unique
  ON public.privacy_breaches (platform_message_id, club_id) WHERE platform_message_id IS NOT NULL;
-- The hourly job, across the clubs.
CREATE INDEX privacy_breaches_due_idx ON public.privacy_breaches (due_at)
  WHERE state = 'open' AND authority_status = 'undecided';
CREATE INDEX privacy_breaches_closed_idx ON public.privacy_breaches (closed_at) WHERE state = 'closed';
--> statement-breakpoint
SELECT app.enable_updated_at('public.privacy_breaches'), app.enable_tenant_rls('public.privacy_breaches'),
  history.enable_history('public.privacy_breaches', redact => ARRAY['details_sealed']);
CREATE POLICY system_read ON public.privacy_breaches FOR SELECT TO laganda_app USING (app.is_system());
