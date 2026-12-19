-- Reativação: chama de volta, pelo WhatsApp, clientes que sumiram.
-- Cuidados para proteger o número da loja: só fala com quem já mandou mensagem para a loja,
-- poucas mensagens por dia, uma de cada vez com intervalo, só de segunda a sábado das 9h às 19h,
-- e cada contato recebe no máximo uma a cada 120 dias.

alter table public.stores
  add column reactivation_enabled boolean not null default false,
  add column reactivation_days integer not null default 45 check (reactivation_days between 14 and 365),
  add column reactivation_daily_limit integer not null default 10 check (reactivation_daily_limit between 1 and 30),
  add column reactivation_message text not null
    default 'Oi, {nome}! Faz um tempinho que você não aparece por aqui. Quer que eu veja um horário pra você essa semana?'
    check (char_length(reactivation_message) between 1 and 1000);

create table public.reactivations (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  replied_at timestamptz,
  booked_at timestamptz
);
create index reactivations_store_idx on public.reactivations (store_id, created_at desc);
create index reactivations_contact_idx on public.reactivations (contact_id, created_at desc);
create index reactivations_conversation_idx on public.reactivations (conversation_id);

alter table public.reactivations enable row level security;
create policy "reactivations: member or admin reads" on public.reactivations for select to authenticated
  using ((select public.can_manage_store(store_id)));
revoke all on public.reactivations from anon;
revoke insert, update, delete on public.reactivations from authenticated;

-- O dono liga, desliga e ajusta pela mesma função das outras automações.
create or replace function public.update_store_automation(p_store uuid, p_settings jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  s jsonb := coalesce(p_settings, '{}');
begin
  if not public.can_manage_store(p_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if s ? 'booking_hours' and not public.valid_booking_hours(s->'booking_hours') then
    raise exception 'invalid booking hours' using errcode = '22023';
  end if;
  if s ? 'review_link' and coalesce(s->>'review_link', '') <> '' and (s->>'review_link') !~ '^https://' then
    raise exception 'invalid review link' using errcode = '22023';
  end if;
  update public.stores set
    booking_enabled = coalesce((s->>'booking_enabled')::boolean, booking_enabled),
    booking_hours = case when s ? 'booking_hours' then s->'booking_hours' else booking_hours end,
    booking_slot_min = coalesce((s->>'booking_slot_min')::integer, booking_slot_min),
    booking_min_notice_min = coalesce((s->>'booking_min_notice_min')::integer, booking_min_notice_min),
    booking_days_ahead = coalesce((s->>'booking_days_ahead')::integer, booking_days_ahead),
    missed_call_enabled = coalesce((s->>'missed_call_enabled')::boolean, missed_call_enabled),
    missed_call_message = coalesce(nullif(left(trim(s->>'missed_call_message'), 1000), ''), missed_call_message),
    reminder_enabled = coalesce((s->>'reminder_enabled')::boolean, reminder_enabled),
    reminder_message = coalesce(nullif(left(trim(s->>'reminder_message'), 1000), ''), reminder_message),
    review_request_enabled = coalesce((s->>'review_request_enabled')::boolean, review_request_enabled),
    review_link = case when s ? 'review_link' then nullif(left(trim(s->>'review_link'), 500), '') else review_link end,
    review_message = coalesce(nullif(left(trim(s->>'review_message'), 1000), ''), review_message),
    review_delay_hours = coalesce((s->>'review_delay_hours')::integer, review_delay_hours),
    reactivation_enabled = coalesce((s->>'reactivation_enabled')::boolean, reactivation_enabled),
    reactivation_days = coalesce((s->>'reactivation_days')::integer, reactivation_days),
    reactivation_daily_limit = coalesce((s->>'reactivation_daily_limit')::integer, reactivation_daily_limit),
    reactivation_message = coalesce(nullif(left(trim(s->>'reactivation_message'), 1000), ''), reactivation_message)
  where id = p_store;
end $$;

-- Para o servidor: no máximo um contato por loja a cada chamada, já respeitando todos os limites.
create function public.server_reactivation_candidates()
returns table (store_id uuid, contact_id uuid, contact_name text, locale text, message text, last_service text)
language sql stable security definer set search_path = '' as $$
  with ready as (
    select s.id, s.locale, s.reactivation_days, s.reactivation_message
    from public.stores s
    join public.plans p on p.id = s.plan_id
    where s.status = 'active'
      and s.reactivation_enabled
      and 'reativacao' = any (p.modules)
      and extract(isodow from now() at time zone s.timezone) between 1 and 6
      and extract(hour from now() at time zone s.timezone) between 9 and 18
      and (select count(*) from public.reactivations r
           where r.store_id = s.id
             and r.created_at >= (date_trunc('day', now() at time zone s.timezone) at time zone s.timezone)
          ) < s.reactivation_daily_limit
      and not exists (select 1 from public.reactivations r where r.store_id = s.id and r.created_at > now() - interval '7 minutes')
  ),
  picked as (
    select distinct on (rd.id)
      rd.id as store_id, c.id as contact_id, c.name, rd.locale, rd.reactivation_message as message
    from ready rd
    join public.contacts c on c.store_id = rd.id
    cross join lateral (
      select greatest(
        (select max(m.created_at) from public.messages m
           join public.conversations v on v.id = m.conversation_id
          where v.contact_id = c.id and m.author in ('customer', 'owner', 'ai')),
        (select max(a.ends_at) from public.appointments a
          where a.contact_id = c.id and a.status in ('marcado', 'concluido'))
      ) as last_at
    ) act
    where not c.opted_out
      and not c.ai_ignore
      and c.stage <> 'perdido'
      -- só quem já mandou mensagem para a loja
      and exists (select 1 from public.messages m
                    join public.conversations v on v.id = m.conversation_id
                   where v.contact_id = c.id and m.author = 'customer')
      and act.last_at < now() - make_interval(days => rd.reactivation_days)
      -- mais de um ano sem falar: o número pode ter mudado de dono
      and act.last_at > now() - interval '365 days'
      and not exists (select 1 from public.appointments a
                       where a.contact_id = c.id and a.status = 'marcado' and a.starts_at > now())
      and not exists (select 1 from public.reactivations r
                       where r.contact_id = c.id and r.created_at > now() - interval '120 days')
    -- primeiro quem já fechou com a loja; entre eles, quem sumiu há menos tempo
    order by rd.id, (c.stage = 'fechado') desc, act.last_at desc
  )
  select pk.store_id, pk.contact_id, pk.name, pk.locale, pk.message,
    (select coalesce(sv.name, split_part(a.title, ' · ', 1))
       from public.appointments a
       left join public.services sv on sv.id = a.service_id
      where a.contact_id = pk.contact_id and a.status in ('marcado', 'concluido')
      order by a.starts_at desc limit 1)
  from picked pk;
$$;

-- Resultado: o cliente respondeu (até 7 dias depois) ou marcou horário (até 14 dias depois).
create function public.messages_mark_reactivation_reply()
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
create trigger messages_mark_reactivation_reply after insert on public.messages
  for each row execute function public.messages_mark_reactivation_reply();

create function public.appointments_mark_reactivation_booking()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.contact_id is not null and new.status = 'marcado' then
    update public.reactivations set booked_at = now()
     where contact_id = new.contact_id
       and booked_at is null
       and created_at > now() - interval '14 days';
  end if;
  return null;
end $$;
create trigger appointments_mark_reactivation_booking after insert on public.appointments
  for each row execute function public.appointments_mark_reactivation_booking();

revoke execute on function public.server_reactivation_candidates() from public, anon, authenticated;
grant execute on function public.server_reactivation_candidates() to service_role;
revoke execute on function public.messages_mark_reactivation_reply() from public, anon, authenticated;
revoke execute on function public.appointments_mark_reactivation_booking() from public, anon, authenticated;
