-- Conta a resposta também quando ela chega no mesmo instante do registro da reativação.
create or replace function public.messages_mark_reactivation_reply()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.author = 'customer' then
    update public.reactivations r set replied_at = new.created_at
      from public.conversations v
     where v.id = new.conversation_id
       and r.contact_id = v.contact_id
       and r.replied_at is null
       and r.created_at <= new.created_at
       and r.created_at > new.created_at - interval '7 days';
  end if;
  return null;
end $$;
revoke execute on function public.messages_mark_reactivation_reply() from public, anon, authenticated;
