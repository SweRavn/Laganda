-- SPDX-License-Identifier: AGPL-3.0-only
-- Training programmes given by a leader (P3.38 part B, ADR 0100;
-- docs/dpia-my-training.md, section 12): to a team, or to one person.
-- - `given_programmes` is the club's: what a leader wrote, sealed. A programme
--   for one person is found by nobody but the writer, the person and a child's
--   guardians: a restrictive policy says so to the club's own transactions.
-- - `given_programme_answers` is the person's: added, or "Inte nu".
-- - Whoever adds one gets a copy of their own in `training_programmes`, which
--   never changes by itself.
-- - `training_media_uses`: who else shows a giver's picture or film. The file
--   is one, and the giver's: taken back it is gone for everybody.
-- - `given_programme_reports`: "Anmäl" hides at once, by asking for a report
--   that is open; nothing is marked on what is hidden.
-- Everything is read through app.given_programmes_open(), which asks all of it
-- again at every request. The API's opensGiven() is the same rule (a test
-- compares them).
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint

CREATE TABLE public.given_programmes (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  group_id uuid NOT NULL,
  author_person_id uuid NOT NULL REFERENCES public.people (id),
  -- Null: to everybody who takes part in the team.
  for_person_id uuid REFERENCES public.people (id),
  -- Made by the client: the same programme given twice is one.
  client_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CONSTRAINT given_programmes_revision CHECK (revision > 0),
  -- ProgrammeContent, AAD `given_programmes:<id>`.
  sealed text NOT NULL,
  -- The title and the number of sessions, for lists. AAD `given_programmes:<id>:head`.
  sealed_head text NOT NULL,
  -- For one person: the writer's last day (T3). From what is planned, never
  -- from what was done: it would tell the writer.
  readable_until date,
  -- After a merge of duplicates: whose it was, to undo it.
  author_merged_from uuid,
  person_merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT given_programmes_client_unique UNIQUE (author_person_id, client_id),
  CONSTRAINT given_programmes_one CHECK ((for_person_id IS NULL) = (readable_until IS NULL)),
  CONSTRAINT given_programmes_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE CASCADE
);
CREATE INDEX given_programmes_team_idx ON public.given_programmes (club_id, group_id, id DESC)
  WHERE for_person_id IS NULL;
CREATE INDEX given_programmes_group_idx ON public.given_programmes (club_id, group_id, author_person_id, id DESC);
CREATE INDEX given_programmes_person_idx ON public.given_programmes (for_person_id)
  WHERE for_person_id IS NOT NULL;
CREATE INDEX given_programmes_age_idx ON public.given_programmes (created_at);

CREATE TABLE public.given_programme_answers (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  given_programme_id uuid NOT NULL REFERENCES public.given_programmes (id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES public.people (id),
  answer text NOT NULL CONSTRAINT given_programme_answers_answer CHECK (answer IN ('added', 'put_aside')),
  -- The person's copy.
  programme_id uuid REFERENCES public.training_programmes (id) ON DELETE SET NULL,
  -- For one person: the text that was agreed to (consentTexts.person_programme).
  text_version integer CONSTRAINT given_programme_answers_text_version CHECK (text_version >= 1),
  answered_by_person_id uuid NOT NULL REFERENCES public.people (id),
  by_guardian boolean NOT NULL,
  merged_from uuid,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT given_programme_answers_unique UNIQUE (given_programme_id, person_id)
);
CREATE INDEX given_programme_answers_person_idx ON public.given_programme_answers (person_id);
CREATE INDEX given_programme_answers_by_idx ON public.given_programme_answers (answered_by_person_id);
CREATE INDEX given_programme_answers_programme_idx ON public.given_programme_answers (programme_id)
  WHERE programme_id IS NOT NULL;

-- A copy: where it came from. Kept with it when the leader's is gone.
ALTER TABLE public.training_programmes
  ADD COLUMN given_origin_id uuid,
  ADD COLUMN given_revision integer,
  ADD COLUMN given_at timestamptz,
  ADD COLUMN given_club_id uuid,
  ADD COLUMN given_by_person_id uuid REFERENCES public.people (id),
  ADD COLUMN given_to_one boolean,
  ADD CONSTRAINT training_programmes_given CHECK (
    num_nonnulls(given_origin_id, given_revision, given_at, given_club_id, given_by_person_id,
      given_to_one) IN (0, 6));
CREATE INDEX training_programmes_given_idx ON public.training_programmes (given_origin_id)
  WHERE given_origin_id IS NOT NULL;
CREATE INDEX training_programmes_given_by_idx ON public.training_programmes (given_by_person_id)
  WHERE given_by_person_id IS NOT NULL;

CREATE TABLE public.training_media_uses (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  media_id uuid NOT NULL REFERENCES public.training_media (id) ON DELETE CASCADE,
  -- In what a leader gave, or in somebody's copy of it.
  given_programme_id uuid REFERENCES public.given_programmes (id) ON DELETE CASCADE,
  programme_id uuid REFERENCES public.training_programmes (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT training_media_uses_one CHECK (num_nonnulls(given_programme_id, programme_id) = 1)
);
CREATE INDEX training_media_uses_media_idx ON public.training_media_uses (media_id);
CREATE UNIQUE INDEX training_media_uses_given_unique
  ON public.training_media_uses (given_programme_id, media_id) WHERE given_programme_id IS NOT NULL;
CREATE UNIQUE INDEX training_media_uses_programme_unique
  ON public.training_media_uses (programme_id, media_id) WHERE programme_id IS NOT NULL;

-- "Anmäl": to the club's safeguarding officers, with a copy of the text.
CREATE TABLE public.given_programme_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  club_id uuid NOT NULL REFERENCES public.clubs (id),
  -- Null when what was reported is a copy whose original is gone.
  group_id uuid,
  -- The given programme's ID, also when it is gone: its copies have it.
  origin_id uuid NOT NULL,
  -- What was read: judged as harmless, the same person does not hide it again.
  origin_revision integer NOT NULL DEFAULT 1
    CONSTRAINT given_programme_reports_revision CHECK (origin_revision > 0),
  to_one boolean NOT NULL,
  reporter_person_id uuid NOT NULL REFERENCES public.people (id),
  reported_person_id uuid NOT NULL REFERENCES public.people (id),
  reason text NOT NULL CONSTRAINT given_programme_reports_reason
    CHECK (reason IN ('bullying', 'inappropriate', 'unsafe_contact', 'self_harm', 'shows_person', 'other')),
  note text CONSTRAINT given_programme_reports_note_length CHECK (char_length(note) <= 1000),
  written_at timestamptz NOT NULL,
  -- ProgrammeContent, AAD `given_programme_reports:<id>`.
  sealed text NOT NULL,
  -- The pictures and films that were in it, in any copy: hidden and kept meanwhile.
  media_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT given_programme_reports_status CHECK (status IN ('open', 'closed')),
  outcome text CONSTRAINT given_programme_reports_outcome
    CHECK (outcome IN ('no_action', 'media_removed', 'programme_removed', 'referred')),
  outcome_note text CONSTRAINT given_programme_reports_outcome_note_length
    CHECK (char_length(outcome_note) <= 1000),
  closed_by_person_id uuid REFERENCES public.people (id),
  closed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT given_programme_reports_group_fk FOREIGN KEY (club_id, group_id)
    REFERENCES public.groups (club_id, id) ON DELETE SET NULL (group_id),
  CONSTRAINT given_programme_reports_closed
    CHECK ((status = 'closed') = (closed_at IS NOT NULL AND outcome IS NOT NULL))
);
CREATE INDEX given_programme_reports_club_idx
  ON public.given_programme_reports (club_id, status, id DESC);
CREATE INDEX given_programme_reports_group_idx ON public.given_programme_reports (club_id, group_id);
-- What is hidden now: few rows, asked for by everything that shows a programme.
CREATE INDEX given_programme_reports_hidden_idx ON public.given_programme_reports (origin_id)
  WHERE status = 'open' OR outcome = 'referred';
CREATE INDEX given_programme_reports_closed_idx ON public.given_programme_reports (closed_at)
  WHERE closed_at IS NOT NULL;
CREATE INDEX given_programme_reports_reporter_idx
  ON public.given_programme_reports (reporter_person_id);
CREATE INDEX given_programme_reports_reported_idx
  ON public.given_programme_reports (reported_person_id);

-- Whether the club lets those leaders it has chosen write for one person.
ALTER TABLE public.club_training_settings
  ADD COLUMN person_programmes_on boolean NOT NULL DEFAULT false;
--> statement-breakpoint

SELECT app.enable_updated_at(t)
FROM unnest(ARRAY['public.given_programmes', 'public.given_programme_answers',
  'public.training_media_uses', 'public.given_programme_reports']::regclass[]) t;
SELECT history.enable_history('public.given_programmes',
    redact => ARRAY['group_id', 'author_person_id', 'for_person_id', 'client_id', 'sealed',
      'sealed_head', 'readable_until', 'author_merged_from', 'person_merged_from']),
  history.enable_history('public.given_programme_answers',
    redact => ARRAY['given_programme_id', 'person_id', 'answer', 'programme_id', 'text_version',
      'answered_by_person_id', 'by_guardian', 'merged_from']),
  history.enable_history('public.training_media_uses',
    redact => ARRAY['media_id', 'given_programme_id', 'programme_id']),
  history.enable_history('public.given_programme_reports',
    redact => ARRAY['origin_id', 'to_one', 'note', 'sealed', 'media_ids', 'outcome_note',
      'reporter_person_id', 'reported_person_id']),
  history.enable_history('public.training_programmes',
    redact => ARRAY['person_id', 'client_id', 'sealed', 'merged_from', 'given_origin_id',
      'given_revision', 'given_at', 'given_club_id', 'given_by_person_id', 'given_to_one']);
--> statement-breakpoint

SELECT app.enable_tenant_rls(t)
FROM unnest(ARRAY['public.given_programmes', 'public.given_programme_reports']::regclass[]) t;
-- Inside the club too: one for one person is not found by another leader, a
-- manager or whoever else works in the club's transactions.
CREATE POLICY for_one_person ON public.given_programmes AS RESTRICTIVE FOR ALL TO laganda_app
  USING (for_person_id IS NULL OR app.is_system() OR author_person_id = app.current_person_id()
    OR for_person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[]))
  WITH CHECK (for_person_id IS NULL OR app.is_system() OR author_person_id = app.current_person_id());
-- A report is not found by the one it is about.
CREATE POLICY not_about_oneself ON public.given_programme_reports AS RESTRICTIVE FOR SELECT TO laganda_app
  USING (app.is_system() OR reported_person_id IS DISTINCT FROM app.current_person_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.given_programmes, public.given_programme_reports,
  public.given_programme_answers, public.training_media_uses TO laganda_app;
GRANT SELECT, DELETE ON public.given_programmes, public.given_programme_reports,
  public.given_programme_answers, public.training_media_uses TO laganda_retention;

-- The answers are reached as the programmes are; which other rows show a
-- picture only through the functions below.
ALTER TABLE public.given_programme_answers ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_training ON public.given_programme_answers FOR SELECT TO laganda_app
  USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.adult_age(NULL)))::uuid[]));
CREATE POLICY own_training_insert ON public.given_programme_answers FOR INSERT TO laganda_app
  WITH CHECK (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]));
CREATE POLICY own_training_update ON public.given_programme_answers FOR UPDATE TO laganda_app
  USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]))
  WITH CHECK (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]));
CREATE POLICY own_training_delete ON public.given_programme_answers FOR DELETE TO laganda_app
  USING (app.is_system() OR person_id = ANY ((SELECT app.training_people(app.training_consent_age()))::uuid[]));
CREATE POLICY retention_access ON public.given_programme_answers TO laganda_retention
  USING (true) WITH CHECK (true);
ALTER TABLE public.training_media_uses ENABLE ROW LEVEL SECURITY;
CREATE POLICY system_only ON public.training_media_uses TO laganda_app
  USING (app.is_system()) WITH CHECK (app.is_system());
CREATE POLICY retention_access ON public.training_media_uses TO laganda_retention
  USING (true) WITH CHECK (true);
--> statement-breakpoint

-- What the functions below do in the clubs' tables (as in migrations 0187, 0207).
CREATE POLICY training_lookup ON public.given_programmes TO laganda_owner
  USING (app.setting('app.lookup') = 'training') WITH CHECK (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.given_programme_reports TO laganda_owner
  USING (app.setting('app.lookup') = 'training') WITH CHECK (app.setting('app.lookup') = 'training');
CREATE POLICY training_lookup ON public.club_role_assignments FOR SELECT TO laganda_owner
  USING (app.setting('app.lookup') = 'training');

CREATE FUNCTION app.person_programmes_on(p_club uuid) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.club_training_settings s
    WHERE s.club_id = p_club AND s.person_programmes_on)
$$;

-- Parts of the functions below; nobody else calls them. ------------------------

-- Those whom the club has let write for one person: by the role in this very
-- group, as app.team_leaders().
CREATE FUNCTION app.person_programme_writers(p_group uuid) RETURNS uuid[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT DISTINCT gm.person_id FROM public.group_memberships gm
    WHERE gm.group_id = p_group AND gm.valid_to IS NULL
      AND gm.role_id = ANY (ARRAY(SELECT rp.role_id FROM public.role_permissions rp
        WHERE rp.permission = 'group.person_programmes.write'
          AND rp.club_id = (SELECT g.club_id FROM public.groups g WHERE g.id = p_group))))
$$;

-- As before (migration 0207), but which roles lead is asked once for the group,
-- not once for each member.
CREATE OR REPLACE FUNCTION app.team_leaders(p_group uuid) RETURNS uuid[]
  LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT DISTINCT gm.person_id FROM public.group_memberships gm
    WHERE gm.group_id = p_group AND gm.valid_to IS NULL
      AND gm.role_id = ANY (ARRAY(SELECT rp.role_id FROM public.role_permissions rp
        WHERE rp.permission = 'group.activities.manage'
          AND rp.club_id = (SELECT g.club_id FROM public.groups g WHERE g.id = p_group)))
    ORDER BY gm.person_id)
$$;

-- Hidden, and kept, while a report is open and while it is with somebody else
-- (the police, the federation): the origins, and the pictures and films.
CREATE FUNCTION app.given_origins_held() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ids uuid[];
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT coalesce(array_agg(DISTINCT r.origin_id), '{}') INTO v_ids
  FROM public.given_programme_reports r WHERE r.status = 'open' OR r.outcome = 'referred';
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_ids;
END
$$;
CREATE FUNCTION app.training_media_held() RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ids uuid[];
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  SELECT coalesce(array_agg(DISTINCT m.id), '{}') INTO v_ids
  FROM public.given_programme_reports r CROSS JOIN LATERAL unnest(r.media_ids) AS m (id)
  WHERE r.status = 'open' OR r.outcome = 'referred';
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_ids;
END
$$;

-- Who opens a given programme: the one place, and the same as the API's
-- opensGiven(). `p_recipient`: takes part in the team, or is the one it is for,
-- or a guardian who sees such a person's training.
CREATE FUNCTION app.given_programme_opens(p_to_one boolean, p_hidden boolean, p_group_open boolean,
    p_switch_on boolean, p_participates boolean, p_author_writes boolean, p_expired boolean,
    p_recipient boolean, p_author boolean, p_leads boolean, p_manages boolean) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT p_hidden AND p_group_open AND CASE
    WHEN p_to_one THEN p_switch_on AND p_participates AND p_author_writes
      AND (p_recipient OR (p_author AND NOT p_expired))
    ELSE p_recipient OR p_leads OR p_manages
  END
$$;
--> statement-breakpoint

-- Of these given programmes, those the acting person may open now, with what
-- they are to it. `sealed` only when it is asked for: a list shows the title.
-- `added`: for the team's leaders how many have added it, from five people;
-- for the writer of one for one person 1 when it is added. Never who has not.
CREATE FUNCTION app.given_programmes_open(p_ids uuid[], p_whole boolean DEFAULT false)
  RETURNS TABLE (id uuid, club_id uuid, club_name text, group_id uuid, group_name text,
    author_person_id uuid, for_person_id uuid, revision integer, sealed text, sealed_head text,
    created_at timestamptz, updated_at timestamptz, is_author boolean, leads boolean,
    recipients uuid[], answers jsonb, added integer)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_people uuid[] := app.training_people(app.adult_age(NULL));
BEGIN
  IF v_me IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    WITH asked AS MATERIALIZED (
      SELECT p.id AS pid, p.group_id AS in_group, p.author_person_id AS author,
        p.for_person_id AS for_one, p.readable_until AS last_day, p.revision AS rev,
        CASE WHEN p_whole THEN p.sealed END AS whole, p.sealed_head AS head,
        p.created_at AS given, p.updated_at AS changed
      FROM public.given_programmes p WHERE p.id = ANY (p_ids)
    ), teams AS MATERIALIZED (
      SELECT g.id AS gid, g.name AS gname, g.club_id AS cid, k.name AS cname,
        g.archived_at IS NULL AND g.kind IN ('team', 'training_group', 'age_group', 'other') AS is_open,
        app.person_programmes_on(g.club_id) AS switch_on,
        v_me = ANY (app.team_leaders(g.id)) AS i_lead,
        CASE WHEN EXISTS (SELECT 1 FROM asked a WHERE a.in_group = g.id AND a.for_one IS NOT NULL)
          THEN app.person_programme_writers(g.id) ELSE '{}' END AS writers,
        EXISTS (SELECT 1 FROM public.club_role_assignments r
          JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
          WHERE r.club_id = g.club_id AND r.person_id = v_me AND r.valid_to IS NULL
            AND rp.permission = 'club.training_library.manage') AS i_manage,
        ARRAY(SELECT DISTINCT gm.person_id FROM public.group_memberships gm
          WHERE gm.group_id = g.id AND gm.person_id = ANY (v_people)
            AND gm.valid_to IS NULL AND gm.participates) AS mine
      FROM public.groups g JOIN public.clubs k ON k.id = g.club_id
      WHERE g.id IN (SELECT a.in_group FROM asked a)
    ), opened AS (
      SELECT a.*, t.*, x.mine_here, a.author = v_me AS i_wrote
      FROM asked a JOIN teams t ON t.gid = a.in_group
      CROSS JOIN LATERAL (SELECT CASE WHEN a.for_one IS NULL THEN t.mine
        WHEN a.for_one = ANY (v_people) THEN ARRAY[a.for_one] ELSE '{}' END AS mine_here) x
      WHERE app.given_programme_opens(a.for_one IS NOT NULL,
        EXISTS (SELECT 1 FROM public.given_programme_reports r WHERE r.origin_id = a.pid
          AND (r.status = 'open' OR r.outcome = 'referred')),
        t.is_open, t.switch_on,
        a.for_one IS NULL OR EXISTS (SELECT 1 FROM public.group_memberships gm
          WHERE gm.group_id = a.in_group AND gm.person_id = a.for_one
            AND gm.valid_to IS NULL AND gm.participates),
        a.author = ANY (t.writers),
        coalesce(a.last_day < (now() AT TIME ZONE 'UTC')::date, false),
        cardinality(x.mine_here) > 0, a.author = v_me, t.i_lead, t.i_manage)
    )
    SELECT o.pid, o.cid, o.cname, o.gid, o.gname, o.author, o.for_one, o.rev, o.whole, o.head,
      o.given, o.changed,
      o.i_wrote, o.i_lead, o.mine_here,
      CASE WHEN cardinality(o.mine_here) = 0 THEN '[]'::jsonb ELSE (
        SELECT coalesce(jsonb_agg(jsonb_build_object('personId', w.person_id, 'answer', w.answer,
          'programmeId', c.id, 'revision', c.given_revision)), '[]')
        FROM public.given_programme_answers w
        LEFT JOIN public.training_programmes c ON c.id = w.programme_id
        WHERE w.given_programme_id = o.pid AND w.person_id = ANY (o.mine_here)) END,
      CASE
        WHEN o.for_one IS NULL AND o.i_lead THEN (
          SELECT CASE WHEN count(*) >= 5 THEN count(*)::integer END
          FROM public.given_programme_answers w
          WHERE w.given_programme_id = o.pid AND w.answer = 'added'
            AND w.merged_from IS DISTINCT FROM w.person_id)
        WHEN o.for_one IS NOT NULL AND o.i_wrote THEN (
          SELECT count(*)::integer FROM public.given_programme_answers w
          WHERE w.given_programme_id = o.pid AND w.person_id = o.for_one AND w.answer = 'added')
      END
    FROM opened o
    ORDER BY o.pid DESC;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The latest that a person has got and not added, whether they were put aside
-- or not. What of them opens is asked above.
CREATE FUNCTION app.given_programmes_waiting(p_person uuid) RETURNS uuid[]
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_ids uuid[];
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN '{}';
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT ARRAY(
    SELECT w.id FROM (
      SELECT p.id FROM (SELECT DISTINCT gm.club_id AS cid, gm.group_id AS gid
          FROM public.group_memberships gm
          WHERE gm.person_id = p_person AND gm.valid_to IS NULL AND gm.participates) m
        JOIN public.given_programmes p ON p.club_id = m.cid AND p.group_id = m.gid
          AND p.for_person_id IS NULL
      UNION ALL
      SELECT p.id FROM public.given_programmes p WHERE p.for_person_id = p_person) w
    WHERE NOT EXISTS (SELECT 1 FROM public.given_programme_answers a
      WHERE a.given_programme_id = w.id AND a.person_id = p_person AND a.answer = 'added')
    ORDER BY w.id DESC LIMIT 100) INTO v_ids;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_ids;
END
$$;

-- What the API's own policy asks: about the programme, and about the people the
-- viewer sees training of. Null: there is none.
CREATE FUNCTION app.given_programme_facts(p_id uuid, p_viewer uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_facts jsonb;
BEGIN
  IF NOT app.is_system() THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  SELECT jsonb_build_object('clubId', p.club_id, 'groupId', p.group_id,
      'authorId', p.author_person_id, 'toOne', p.for_person_id IS NOT NULL,
      'hidden', EXISTS (SELECT 1 FROM public.given_programme_reports r WHERE r.origin_id = p.id
        AND (r.status = 'open' OR r.outcome = 'referred')),
      'groupOpen', g.archived_at IS NULL
        AND g.kind IN ('team', 'training_group', 'age_group', 'other'),
      'switchOn', app.person_programmes_on(p.club_id),
      'participates', p.for_person_id IS NULL OR EXISTS (SELECT 1 FROM public.group_memberships gm
        WHERE gm.group_id = p.group_id AND gm.person_id = p.for_person_id
          AND gm.valid_to IS NULL AND gm.participates),
      'authorWrites', p.author_person_id = ANY (app.person_programme_writers(p.group_id)),
      'expired', coalesce(p.readable_until < (now() AT TIME ZONE 'UTC')::date, false),
      'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('personId', h.id,
          'birthDate', h.birth_date)), '[]')
        FROM public.people h
        WHERE h.id IN (SELECT p_viewer UNION SELECT s.ward_person_id FROM public.guardianships s
            WHERE s.guardian_person_id = p_viewer AND s.status = 'active' AND s.valid_to IS NULL
              AND s.kind IN ('parent', 'legal_guardian'))
          AND CASE WHEN p.for_person_id IS NOT NULL THEN h.id = p.for_person_id
            ELSE EXISTS (SELECT 1 FROM public.group_memberships gm
              WHERE gm.group_id = p.group_id AND gm.person_id = h.id AND gm.valid_to IS NULL
                AND gm.participates) END))
    INTO v_facts
  FROM public.given_programmes p JOIN public.groups g ON g.id = p.group_id
  WHERE p.id = p_id;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_facts;
END
$$;
--> statement-breakpoint

-- What a copy says about where it came from, for whoever sees the person's
-- training: also when the person has left the club. `open_id`: the leader's,
-- while it can be opened; `newer`: it has been changed since.
CREATE FUNCTION app.given_copies(p_person uuid, p_programme uuid DEFAULT NULL)
  RETURNS TABLE (programme_id uuid, club_id uuid, club_name text, author_person_id uuid,
    to_one boolean, given_at timestamptz, open_id uuid, newer boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.may_read_training(p_person) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    WITH copies AS MATERIALIZED (
      SELECT c.id AS pid, c.given_origin_id AS origin, c.given_revision AS rev, c.given_club_id AS cid,
        c.given_by_person_id AS author, c.given_to_one AS one, c.given_at AS given
      FROM public.training_programmes c
      WHERE c.person_id = p_person AND c.given_origin_id IS NOT NULL
        AND (p_programme IS NULL OR c.id = p_programme)
    )
    SELECT c.pid, c.cid, k.name, coalesce(h.merged_into_person_id, h.id), c.one, c.given, o.id,
      coalesce(o.revision > c.rev, false)
    FROM copies c JOIN public.people h ON h.id = c.author
    LEFT JOIN public.clubs k ON k.id = c.cid
    LEFT JOIN app.given_programmes_open((SELECT coalesce(array_agg(x.origin), '{}') FROM copies x)) o
      ON o.id = c.origin AND p_person = ANY (o.recipients);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The pictures and films of a given programme that the acting person opens;
-- to others than the giver not one that was refused. One that is being made
-- ready is there without a way to it (training-media-view.ts).
CREATE FUNCTION app.given_programme_media(p_given uuid) RETURNS SETOF public.training_media
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.* FROM public.training_media_uses u JOIN public.training_media m ON m.id = u.media_id
  WHERE u.given_programme_id = p_given
    AND (m.state <> 'refused' OR m.person_id = app.current_person_id())
    AND EXISTS (SELECT 1 FROM app.given_programmes_open(ARRAY[p_given]))
    AND m.id <> ALL ((SELECT app.training_media_held())::uuid[])
  ORDER BY m.created_at, m.id
$$;

-- The same for a person's copy.
CREATE FUNCTION app.copied_programme_media(p_programme uuid) RETURNS SETOF public.training_media
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.* FROM public.training_programmes c
  JOIN public.training_media_uses u ON u.programme_id = c.id
  JOIN public.training_media m ON m.id = u.media_id AND m.state <> 'refused'
  WHERE c.id = p_programme
    AND c.person_id = ANY (app.training_people(app.adult_age(NULL)))
    AND c.given_origin_id <> ALL ((SELECT app.given_origins_held())::uuid[])
    AND m.id <> ALL ((SELECT app.training_media_held())::uuid[])
  ORDER BY m.created_at, m.id
$$;

-- What a safeguarding officer looks at: the pictures and films of a report in
-- their club that is not about themselves (the API has checked who it is).
CREATE FUNCTION app.reported_programme_media(p_report uuid) RETURNS SETOF public.training_media
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  -- The club's row-level security decides which report there is.
  SELECT m.* FROM public.given_programme_reports r
  JOIN public.training_media m ON m.id = ANY (r.media_ids) AND m.state <> 'refused'
  WHERE r.id = p_report AND r.club_id = app.current_club_id()
    AND r.reported_person_id <> app.current_person_id()
    AND app.holds_permission(r.club_id, 'club.safeguarding.handle')
    AND (r.status = 'open' OR r.outcome = 'referred')
  ORDER BY m.created_at, m.id
$$;

-- One's own pictures and films that others have by a programme, newest first.
CREATE FUNCTION app.training_media_given(p_person uuid, p_cursor uuid, p_limit integer)
  RETURNS SETOF public.training_media
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.* FROM public.training_media m
  WHERE m.person_id = p_person AND p_person = ANY (app.training_people(app.training_consent_age()))
    AND (p_cursor IS NULL OR m.id < p_cursor)
    AND EXISTS (SELECT 1 FROM public.training_media_uses u WHERE u.media_id = m.id)
    AND m.id <> ALL ((SELECT app.training_media_held())::uuid[])
  ORDER BY m.id DESC LIMIT p_limit
$$;
--> statement-breakpoint

-- Goes when nothing shows it any more; not while a report holds it.
CREATE FUNCTION app.drop_unused_training_media(p_ids uuid[]) RETURNS void
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM public.training_media m
  WHERE m.id = ANY (p_ids) AND m.programme_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.training_media_uses u WHERE u.media_id = m.id)
    AND m.id <> ALL (app.training_media_held())
$$;

-- Puts exactly these in what the acting person gives: their own, loose or in a
-- programme of theirs. Fewer rows than asked for: the API refuses the whole.
-- `by_minor`: it shows a person and is from before the giver was an adult.
CREATE FUNCTION app.use_given_media(p_given uuid, p_ids uuid[])
  RETURNS TABLE (id uuid, kind text, by_minor boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_me uuid := app.current_person_id();
  v_gone uuid[];
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  IF EXISTS (SELECT 1 FROM public.given_programmes p WHERE p.id = p_given AND p.author_person_id = v_me) THEN
    -- Held, so that taking one back waits.
    PERFORM 1 FROM public.training_media m WHERE m.id = ANY (p_ids) AND m.person_id = v_me FOR UPDATE;
    INSERT INTO public.training_media_uses (media_id, given_programme_id)
    SELECT m.id, p_given FROM public.training_media m
    WHERE m.id = ANY (p_ids) AND m.person_id = v_me AND m.id <> ALL (app.training_media_held())
      AND NOT EXISTS (SELECT 1 FROM public.training_media_uses u
        WHERE u.given_programme_id = p_given AND u.media_id = m.id);
    WITH gone AS (
      DELETE FROM public.training_media_uses u
      WHERE u.given_programme_id = p_given AND u.media_id <> ALL (p_ids) RETURNING u.media_id)
    SELECT coalesce(array_agg(g.media_id), '{}') INTO v_gone FROM gone g;
    PERFORM app.drop_unused_training_media(v_gone);
    RETURN QUERY
      SELECT m.id, m.kind, m.shows <> 'nobody' AND coalesce(extract(year FROM
          age((m.created_at AT TIME ZONE 'UTC')::date::timestamp, h.birth_date::timestamp))
          < app.adult_age(NULL), false)
      FROM public.training_media_uses u JOIN public.training_media m ON m.id = u.media_id
      JOIN public.people h ON h.id = m.person_id
      WHERE u.given_programme_id = p_given;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- The pictures and films a person's copy shows: those of the given programme,
-- as it is now. False: it is gone, or another revision than the one that was
-- read. Held until the end of the transaction, so that taking back waits.
CREATE FUNCTION app.copy_given_media(p_given uuid, p_revision integer, p_programme uuid)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_there boolean;
  v_gone uuid[];
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  PERFORM 1 FROM public.given_programmes p WHERE p.id = p_given AND p.revision = p_revision FOR SHARE;
  v_there := FOUND AND EXISTS (SELECT 1 FROM public.training_programmes c
    WHERE c.id = p_programme AND c.given_origin_id = p_given
      AND c.person_id = ANY (app.training_people(app.training_consent_age())));
  IF v_there THEN
    INSERT INTO public.training_media_uses (media_id, programme_id)
    SELECT u.media_id, p_programme FROM public.training_media_uses u
    WHERE u.given_programme_id = p_given AND NOT EXISTS (SELECT 1 FROM public.training_media_uses k
      WHERE k.programme_id = p_programme AND k.media_id = u.media_id);
    WITH gone AS (
      DELETE FROM public.training_media_uses u WHERE u.programme_id = p_programme
        AND NOT EXISTS (SELECT 1 FROM public.training_media_uses k
          WHERE k.given_programme_id = p_given AND k.media_id = u.media_id)
      RETURNING u.media_id)
    SELECT coalesce(array_agg(g.media_id), '{}') INTO v_gone FROM gone g;
    PERFORM app.drop_unused_training_media(v_gone);
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_there;
END
$$;

-- What is taken out of one's own programme goes, unless others have it by a
-- programme that was given, or a report holds it: then it is no longer in this one.
CREATE FUNCTION app.release_training_media(p_programme uuid, p_keep uuid[]) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ids uuid[];
BEGIN
  WITH out_of_it AS (
    UPDATE public.training_media m SET programme_id = NULL
    WHERE m.programme_id = p_programme AND m.id <> ALL (p_keep)
      AND (app.is_system() OR m.person_id = ANY (app.training_people(app.training_consent_age())))
    RETURNING m.id)
  SELECT coalesce(array_agg(o.id), '{}') INTO v_ids FROM out_of_it o;
  PERFORM app.drop_unused_training_media(v_ids);
END
$$;

-- All pictures and films of a given programme and of its copies.
CREATE FUNCTION app.given_origin_media(p_origin uuid) RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY(SELECT DISTINCT u.media_id FROM public.training_media_uses u
    WHERE u.given_programme_id = p_origin
      OR u.programme_id IN (SELECT c.id FROM public.training_programmes c WHERE c.given_origin_id = p_origin))
$$;

-- Taken back, by whoever the API let do it: gone for whoever has not added it,
-- and its pictures and films for everybody. The texts people have stay theirs.
CREATE FUNCTION app.take_back_given_programme(p_given uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_media uuid[];
  v_there boolean;
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  PERFORM 1 FROM public.given_programmes p
  WHERE p.id = p_given AND p.club_id = app.current_club_id()
    AND CASE WHEN p.for_person_id IS NULL
      THEN app.current_person_id() = ANY (app.team_leaders(p.group_id))
      ELSE p.author_person_id = app.current_person_id() END
  FOR UPDATE;
  v_there := FOUND;
  IF v_there THEN
    v_media := app.given_origin_media(p_given);
    DELETE FROM public.training_media_uses u WHERE u.programme_id IN (
      SELECT c.id FROM public.training_programmes c WHERE c.given_origin_id = p_given);
    DELETE FROM public.given_programmes p WHERE p.id = p_given;
    PERFORM app.drop_unused_training_media(v_media);
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN v_there;
END
$$;

-- What a report that is closed leads to. The API has checked who closes it;
-- here: the club's own, and not about themselves.
CREATE FUNCTION app.settle_given_report(p_report uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_report record;
BEGIN
  SELECT r.origin_id, r.media_ids, r.outcome INTO v_report FROM public.given_programme_reports r
  WHERE r.id = p_report AND r.club_id = app.current_club_id() AND r.status = 'closed'
    AND r.reported_person_id <> app.current_person_id();
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  IF v_report.outcome IN ('media_removed', 'programme_removed') THEN
    DELETE FROM public.training_media m WHERE m.id = ANY (v_report.media_ids);
  END IF;
  IF v_report.outcome = 'programme_removed' THEN
    DELETE FROM public.training_programmes c WHERE c.given_origin_id = v_report.origin_id;
    DELETE FROM public.given_programmes p WHERE p.id = v_report.origin_id;
  END IF;
  -- Kept only for the report: whoever took back their consent has nothing here.
  DELETE FROM public.training_media m
  WHERE m.id = ANY (v_report.media_ids) AND m.id <> ALL (app.training_media_held())
    AND NOT EXISTS (SELECT 1 FROM public.training_consents c WHERE c.person_id = m.person_id);
  PERFORM app.drop_unused_training_media(v_report.media_ids);
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;
--> statement-breakpoint

-- A programme that goes, however (deleted, the consent, an erasure):
-- - a picture others have, or that a report holds, is let go of first;
-- - a copy of one for one person was that person's consent: with it, what the
--   leader has goes too; of one for a team the person is as if they had put it
--   aside.
CREATE FUNCTION app.training_programme_goes() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  UPDATE public.training_media m SET programme_id = NULL
  WHERE m.programme_id = OLD.id AND (m.id = ANY (app.training_media_held())
    OR EXISTS (SELECT 1 FROM public.training_media_uses u WHERE u.media_id = m.id));
  IF OLD.given_to_one THEN
    DELETE FROM public.given_programmes p
    WHERE p.id = OLD.given_origin_id AND p.for_person_id = OLD.person_id;
  ELSIF OLD.given_origin_id IS NOT NULL THEN
    UPDATE public.given_programme_answers a SET answer = 'put_aside', programme_id = NULL
    WHERE a.given_programme_id = OLD.given_origin_id AND a.person_id = OLD.person_id;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN OLD;
END
$$;
CREATE TRIGGER training_programme_goes BEFORE DELETE ON public.training_programmes
  FOR EACH ROW EXECUTE FUNCTION app.training_programme_goes();

-- A merge moves the answers with the copies (migration 0202), and what is for
-- or by one person: the club that merges does not see those rows.
CREATE FUNCTION app.move_given_programmes_at_merge() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  PERFORM set_config('app.lookup', 'training', true);
  IF NEW.merged_into_person_id IS NOT NULL THEN
    UPDATE public.given_programme_answers a
    SET person_id = NEW.merged_into_person_id, merged_from = NEW.id
    WHERE a.person_id = NEW.id AND NOT EXISTS (SELECT 1 FROM public.given_programme_answers k
      WHERE k.person_id = NEW.merged_into_person_id AND k.given_programme_id = a.given_programme_id);
    -- Both had answered: the duplicate's stays theirs, marked, and is not counted.
    UPDATE public.given_programme_answers a SET merged_from = NEW.id WHERE a.person_id = NEW.id;
    UPDATE public.given_programmes p
    SET for_person_id = NEW.merged_into_person_id, person_merged_from = NEW.id
    WHERE p.for_person_id = NEW.id;
    UPDATE public.given_programmes p
    SET author_person_id = NEW.merged_into_person_id, author_merged_from = NEW.id
    WHERE p.author_person_id = NEW.id AND p.for_person_id IS NOT NULL;
  ELSE
    UPDATE public.given_programme_answers a SET person_id = NEW.id, merged_from = NULL
    WHERE a.person_id IN (OLD.merged_into_person_id, NEW.id) AND a.merged_from = NEW.id;
    UPDATE public.given_programmes p SET for_person_id = NEW.id, person_merged_from = NULL
    WHERE p.for_person_id = OLD.merged_into_person_id AND p.person_merged_from = NEW.id;
    UPDATE public.given_programmes p SET author_person_id = NEW.id, author_merged_from = NULL
    WHERE p.author_person_id = OLD.merged_into_person_id AND p.author_merged_from = NEW.id;
  END IF;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NULL;
END
$$;
CREATE TRIGGER move_given_programmes_at_merge AFTER UPDATE OF merged_into_person_id ON public.people
  FOR EACH ROW WHEN (OLD.merged_into_person_id IS DISTINCT FROM NEW.merged_into_person_id)
  EXECUTE FUNCTION app.move_given_programmes_at_merge();
--> statement-breakpoint

-- For the worker: whom a given programme is for now, but for who gave it.
CREATE FUNCTION app.given_programme_recipients(p_given uuid)
  RETURNS TABLE (person_id uuid, author_person_id uuid)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  RETURN QUERY
    SELECT DISTINCT gm.person_id, p.author_person_id
    FROM public.given_programmes p
    JOIN public.groups g ON g.id = p.group_id AND g.archived_at IS NULL
    JOIN public.group_memberships gm ON gm.group_id = p.group_id AND gm.valid_to IS NULL
      AND gm.participates
    WHERE p.id = p_given AND p.id <> ALL (app.given_origins_held())
      AND (p.for_person_id IS NULL OR gm.person_id = p.for_person_id
        AND app.person_programmes_on(p.club_id)
        AND p.author_person_id = ANY (app.person_programme_writers(p.group_id)));
  PERFORM set_config('app.lookup', v_lookup, true);
END
$$;

-- For the worker, daily. For a team 12 months; for one person 30 days without
-- an answer, the writer's last day, and when the writer or the person has left.
-- Whoever has added it keeps their copy. Reports a year after they were
-- closed; what was with somebody else until then goes with its report.
CREATE FUNCTION app.clean_up_given_programmes() RETURNS TABLE (programmes integer, reports integer)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lookup text := coalesce(current_setting('app.lookup', true), '');
  v_old record;
BEGIN
  IF NOT app.is_system() THEN
    RETURN;
  END IF;
  PERFORM set_config('app.lookup', 'training', true);
  reports := 0;
  FOR v_old IN
    DELETE FROM public.given_programme_reports r WHERE r.closed_at < now() - interval '12 months'
    RETURNING r.origin_id, r.media_ids, r.outcome
  LOOP
    reports := reports + 1;
    IF v_old.outcome = 'referred' AND v_old.origin_id <> ALL (app.given_origins_held()) THEN
      DELETE FROM public.training_media m
      WHERE m.id = ANY (v_old.media_ids) AND m.id <> ALL (app.training_media_held());
      DELETE FROM public.training_programmes c WHERE c.given_origin_id = v_old.origin_id;
      DELETE FROM public.given_programmes p WHERE p.id = v_old.origin_id;
    END IF;
  END LOOP;
  DELETE FROM public.given_programmes p
  WHERE p.id <> ALL (app.given_origins_held()) AND CASE WHEN p.for_person_id IS NULL
    THEN p.created_at < now() - interval '12 months'
    ELSE p.readable_until < (now() AT TIME ZONE 'UTC')::date
      OR p.author_person_id <> ALL (app.person_programme_writers(p.group_id))
      OR NOT EXISTS (SELECT 1 FROM public.group_memberships gm WHERE gm.group_id = p.group_id
        AND gm.person_id = p.for_person_id AND gm.valid_to IS NULL AND gm.participates)
      OR p.created_at < now() - interval '30 days' AND NOT EXISTS (
        SELECT 1 FROM public.given_programme_answers a
        WHERE a.given_programme_id = p.id AND a.answer = 'added')
    END;
  GET DIAGNOSTICS programmes = ROW_COUNT;
  PERFORM set_config('app.lookup', v_lookup, true);
  RETURN NEXT;
END
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app.person_programmes_on(uuid), app.person_programme_writers(uuid),
  app.given_origins_held(), app.training_media_held(),
  app.given_programme_opens(boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
    boolean, boolean, boolean),
  app.given_programmes_open(uuid[], boolean), app.given_programmes_waiting(uuid),
  app.given_programme_facts(uuid, uuid), app.given_copies(uuid, uuid),
  app.given_programme_media(uuid), app.copied_programme_media(uuid),
  app.reported_programme_media(uuid), app.training_media_given(uuid, uuid, integer),
  app.drop_unused_training_media(uuid[]), app.use_given_media(uuid, uuid[]),
  app.copy_given_media(uuid, integer, uuid), app.release_training_media(uuid, uuid[]),
  app.given_origin_media(uuid), app.take_back_given_programme(uuid),
  app.settle_given_report(uuid), app.training_programme_goes(),
  app.move_given_programmes_at_merge(), app.given_programme_recipients(uuid),
  app.clean_up_given_programmes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.person_programmes_on(uuid),
  app.given_origins_held(), app.training_media_held(),
  app.given_programme_opens(boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
    boolean, boolean, boolean),
  app.given_programmes_open(uuid[], boolean), app.given_programmes_waiting(uuid),
  app.given_programme_facts(uuid, uuid), app.given_copies(uuid, uuid),
  app.given_programme_media(uuid), app.copied_programme_media(uuid),
  app.reported_programme_media(uuid), app.training_media_given(uuid, uuid, integer),
  app.use_given_media(uuid, uuid[]), app.copy_given_media(uuid, integer, uuid),
  app.release_training_media(uuid, uuid[]), app.given_origin_media(uuid),
  app.take_back_given_programme(uuid), app.settle_given_report(uuid),
  app.given_programme_recipients(uuid), app.clean_up_given_programmes() TO laganda_app;
--> statement-breakpoint

-- Erasure takes them along, and what the history says of them. What the person
-- gave to a team is the club's and goes with its time; the pictures and films
-- are the person's and go now, for everybody.
CREATE OR REPLACE FUNCTION privacy.erase_person_workouts(p_person_id uuid) RETURNS boolean
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_table text;
  v_gone uuid[];
  v_changed boolean := false;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['workout_comments', 'workout_share_choices', 'workout_shares',
      'workout_tip_dismissals', 'workout_tip_people', 'workout_exercises', 'workouts',
      'training_media', 'training_programmes', 'given_programme_answers', 'given_programmes',
      'training_consents'] LOOP
    EXECUTE format('WITH gone AS (DELETE FROM public.%I WHERE %s RETURNING id)
      SELECT coalesce(array_agg(id), ''{}'') FROM gone', v_table,
      CASE v_table WHEN 'given_programmes'
        THEN 'for_person_id = $1 OR (author_person_id = $1 AND for_person_id IS NOT NULL)'
        ELSE 'person_id = $1' END) INTO v_gone USING p_person_id;
    CONTINUE WHEN cardinality(v_gone) = 0;
    v_changed := true;
    DELETE FROM history.record_changes
    WHERE table_name = 'public.' || v_table AND record_id = ANY (v_gone);
  END LOOP;
  RETURN v_changed;
END
$$;
