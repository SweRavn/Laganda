-- The support case's functions find one case by its key, so one plan is right
-- for all of them. Left to itself PostgreSQL may plan them anew at every call,
-- which reads more pages than the answer does and varies from run to run.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER FUNCTION app.support_access_until(uuid) SET plan_cache_mode = 'force_generic_plan';
--> statement-breakpoint
ALTER FUNCTION app.support_handler_label(uuid) SET plan_cache_mode = 'force_generic_plan';
