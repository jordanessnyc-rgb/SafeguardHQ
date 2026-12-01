-- ============================================================================================
-- 0040 — Boards RLS. Office staff (OWNER + VA) only; FIELD, SUB and no-role users see none of it.
-- An owner-only board (boards.owner_only) — and its groups, columns, items and cells — is visible
-- to the OWNER only, so anything sensitive typed into a board (e.g. prices) stays away from VAs
-- (CLAUDE.md rule 4). Helpers are wrapped in (select …) so they run once per query (see 0038).
-- Hard delete is OWNER only on boards/items (the app archives); groups, columns and cells can be
-- removed by staff who can see the board.
-- ============================================================================================
do $$
declare t text;
begin
  foreach t in array array['boards', 'board_groups', 'board_columns', 'board_items', 'board_item_values'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Can the caller see this board?
create or replace function public.can_see_board(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff() and exists (
    select 1 from public.boards where id = b and (not owner_only or public.is_owner())
  )
$$;
revoke all on function public.can_see_board(uuid) from public;
grant execute on function public.can_see_board(uuid) to authenticated, service_role;

create policy staff_select on public.boards for select to authenticated
  using ((select public.is_staff()) and (not owner_only or (select public.is_owner())));
create policy staff_insert on public.boards for insert to authenticated
  with check ((select public.is_staff()) and (not owner_only or (select public.is_owner())));
create policy staff_update on public.boards for update to authenticated
  using ((select public.is_staff()) and (not owner_only or (select public.is_owner())))
  with check ((select public.is_staff()) and (not owner_only or (select public.is_owner())));
create policy owner_delete on public.boards for delete to authenticated using ((select public.is_owner()));

do $$
declare t text;
begin
  foreach t in array array['board_groups', 'board_columns', 'board_items'] loop
    execute format('create policy board_select on public.%I for select to authenticated using (public.can_see_board(board_id))', t);
    execute format('create policy board_insert on public.%I for insert to authenticated with check (public.can_see_board(board_id))', t);
    execute format('create policy board_update on public.%I for update to authenticated using (public.can_see_board(board_id)) with check (public.can_see_board(board_id))', t);
  end loop;
end $$;
create policy board_delete on public.board_groups for delete to authenticated using (public.can_see_board(board_id));
create policy board_delete on public.board_columns for delete to authenticated using (public.can_see_board(board_id));
create policy owner_delete on public.board_items for delete to authenticated using ((select public.is_owner()));

create policy board_all on public.board_item_values for all to authenticated
  using (exists (select 1 from public.board_items i where i.id = item_id and public.can_see_board(i.board_id)))
  with check (exists (select 1 from public.board_items i where i.id = item_id and public.can_see_board(i.board_id)));
