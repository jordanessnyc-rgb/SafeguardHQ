-- ============================================================================================
-- 0050 — Team to-dos groups RLS. Staff (OWNER + VA) can see, add, rename and delete to-do groups
-- (anyone on the team can organise anyone's list, same as the to-dos themselves). Subcontractors and
-- clients have no access. Helpers wrapped in (select …) so they run once per query (see 0038).
-- ============================================================================================
alter table public.todo_groups enable row level security;
revoke all on public.todo_groups from anon;
create policy staff_all on public.todo_groups for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
