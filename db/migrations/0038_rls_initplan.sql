-- Speed: evaluate the row-level-security helpers once per query instead of once per row.
--
-- Every policy calls public.is_staff() / is_owner() / current_app_role() (which look up the caller's
-- profile) and auth.uid(). Written bare, Postgres runs them for every row it reads, which made pages over
-- big tables (activities, contacts, jobs…) take seconds. Wrapped in (select …) they become an "initPlan",
-- computed once per query: the documented Supabase fix. The conditions themselves don't change, so who can
-- see or change what is exactly the same (tests/db/rls-initplan.test.ts checks every policy was rewritten,
-- and the existing RLS tests check the rules still hold).
do $$
declare
  p record;
  q text;
  w text;
begin
  for p in select schemaname, tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    q := p.qual;
    w := p.with_check;
    if q is not null then
      q := regexp_replace(q, '(public\.)?\m(is_staff|is_owner|current_app_role)\(\)', '(select public.\2())', 'g');
      q := regexp_replace(q, '\mauth\.uid\(\)', '(select auth.uid())', 'g');
    end if;
    if w is not null then
      w := regexp_replace(w, '(public\.)?\m(is_staff|is_owner|current_app_role)\(\)', '(select public.\2())', 'g');
      w := regexp_replace(w, '\mauth\.uid\(\)', '(select auth.uid())', 'g');
    end if;
    if q is distinct from p.qual or w is distinct from p.with_check then
      execute format(
        'alter policy %I on %I.%I%s%s',
        p.policyname, p.schemaname, p.tablename,
        case when q is not null then format(' using (%s)', q) else '' end,
        case when w is not null then format(' with check (%s)', w) else '' end
      );
    end if;
  end loop;
end $$;
