-- Angi job requests no longer add a to-do (Jordan, 2026-12-24). Put away the ones still open so they
-- leave Team to-dos, Today and the task counts. Archived, not deleted: the lead jobs are untouched.
UPDATE "tasks"
SET "archived_at" = now()
WHERE "archived_at" IS NULL
  AND "source" = 'SYSTEM_RULE'
  AND "status" IN ('OPEN', 'IN_PROGRESS')
  AND "title" LIKE 'Angi job request — respond on Angi before it expires%';
