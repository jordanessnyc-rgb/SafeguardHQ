-- Team request 2026-12-07: delete the auto-created "New inbound — qualify +1…" to-dos that are still
-- open. The caller's Lead contact and their call/text in Messages are kept. New ones are no longer created.
DELETE FROM "tasks"
WHERE "source" = 'SYSTEM_RULE'
  AND "title" LIKE 'New inbound — qualify %'
  AND "status" IN ('OPEN', 'IN_PROGRESS');
