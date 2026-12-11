-- Team request 2026-12-11: to-dos marked "Not needed" are removed from the lists. New ones are archived by
-- the board action; this clears the ones already marked. Soft (archived_at), so they can be restored.
update public.tasks set archived_at = now() where status = 'CANCELED' and archived_at is null;
