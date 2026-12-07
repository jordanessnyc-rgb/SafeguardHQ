-- Team request 2026-12-07: clear Jordan's open to-dos from Team to-dos. Archives (hides) them, the same
-- as the trash button, so they can be restored by clearing archived_at. Done items and the Violation
-- outreach to-dos are left alone. Only runs if exactly one staff profile is named Jordan.
DO $$
DECLARE
  jordan uuid;
  n int;
BEGIN
  SELECT count(*) INTO n FROM public.profiles WHERE full_name ILIKE 'Jordan%' AND role IN ('OWNER', 'VA');
  IF n <> 1 THEN
    RAISE NOTICE 'archive_jordan_open_todos: % profiles named Jordan; nothing changed', n;
    RETURN;
  END IF;
  SELECT user_id INTO jordan FROM public.profiles WHERE full_name ILIKE 'Jordan%' AND role IN ('OWNER', 'VA');
  UPDATE public.tasks
  SET archived_at = now()
  WHERE assignee = jordan
    AND status IN ('OPEN', 'IN_PROGRESS')
    AND archived_at IS NULL
    AND NOT (source = 'SYSTEM_RULE' AND title LIKE '%— draft outreach');
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'archive_jordan_open_todos: archived % to-dos', n;
END $$;
