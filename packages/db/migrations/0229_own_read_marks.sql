-- SPDX-License-Identifier: AGPL-3.0-only
-- How far somebody has read in the conversation of a development plan is a row
-- that only they read (0221). The policy also asked which plans they may read,
-- which costs as much as reading the page of messages and is asked there: the
-- mark itself says nothing but the ID of a message. Now it is enough that the
-- row is one's own.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER POLICY readers ON public.development_plan_reads
  USING (app.is_system() OR person_id = (SELECT app.current_person_id()));
