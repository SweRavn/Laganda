-- A club's log is read newest first through events_club_idx. The index on the
-- time alone, which is the retention's, gave the same order and looked cheaper,
-- since events lie in the table by time: PostgreSQL then read every club's
-- events and left the others out (37 pages for 100 events, now 15). With the
-- empty values at the other end it no longer gives that order, and still finds
-- the oldest events for the retention, which asks for them in the same way.
DROP INDEX audit.events_created_idx;
--> statement-breakpoint
CREATE INDEX events_created_idx ON audit.events (created_at NULLS FIRST);
