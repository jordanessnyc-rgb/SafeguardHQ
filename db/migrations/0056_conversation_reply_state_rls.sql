-- ============================================================================================
-- 0056 — Messages "Needs reply" set by hand: office staff (OWNER + VA) only, shared by the team
-- (same as conversation assignments). FIELD, SUB and no-role users see none of it.
-- ============================================================================================
alter table public.conversation_reply_state enable row level security;
revoke all on public.conversation_reply_state from anon;
create policy staff_all on public.conversation_reply_state for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
