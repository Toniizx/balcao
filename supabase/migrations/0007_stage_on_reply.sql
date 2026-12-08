-- Quando a IA ou o dono responde, o contato sai de "novo" e vai para "atendimento".
create function public.messages_move_contact() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.contacts c set stage = 'atendimento'
  from public.conversations v
  where v.id = new.conversation_id and c.id = v.contact_id and c.stage = 'novo';
  return new;
end $$;
revoke execute on function public.messages_move_contact() from public, anon, authenticated;
create trigger messages_move_contact after insert on public.messages
  for each row when (new.author in ('ai', 'owner')) execute function public.messages_move_contact();
