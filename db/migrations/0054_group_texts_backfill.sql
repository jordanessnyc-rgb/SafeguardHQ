-- ============================================================================================
-- 0054 — Group texts already in the CRM. Until now a group text was filed under whoever sent it, as
-- if it were a one-to-one text. Work out, from the saved Quo event, which past texts were in a
-- conversation with more than one outside number, and mark them as a group (0053's columns).
-- Our own lines are not participants. Texts on the AIRnyc line keep no saved event, so they are
-- left as they are. Nothing is deleted and no message text changes.
-- ============================================================================================
with ctx as (
  select a.id, a.raw->'data'->'context' as c
  from public.activities a
  where a.type = 'SMS' and a.group_key is null and jsonb_typeof(a.raw->'data'->'context') = 'object'
), people as (
  select ctx.id, ctx.c->>'conversationId' as conversation_id,
    array(
      select distinct n from (
        select ctx.c->>'senderIdentifier' as n
        union all
        select jsonb_array_elements_text(case when jsonb_typeof(ctx.c->'recipientIdentifiers') = 'array' then ctx.c->'recipientIdentifiers' else '[]'::jsonb end)
      ) x
      where n ~ '^\+[0-9]{8,15}$' and n not in (select number from public.phone_lines)
      order by n
    ) as participants
  from ctx
)
update public.activities a
set group_key = people.conversation_id, group_participants = people.participants
from people
where a.id = people.id
  and people.conversation_id is not null
  and cardinality(people.participants) > 1
  -- Without our lines on file we can't tell our number from a participant: do nothing.
  and exists (select 1 from public.phone_lines);
