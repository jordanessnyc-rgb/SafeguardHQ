-- ============================================================================================
-- 0052 — Push notification devices. A staff member (OWNER or VA) can add, change and remove only
-- their own devices. Nobody can read anyone else's. Subcontractors and clients have no access.
-- Sending happens on the server with the service connection, which is not subject to these rules.
-- Helpers wrapped in (select …) so they run once per query (see 0038).
-- ============================================================================================
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon;
create policy own_devices on public.push_subscriptions for all to authenticated
  using ((select public.is_staff()) and user_id = (select auth.uid()))
  with check ((select public.is_staff()) and user_id = (select auth.uid()));
