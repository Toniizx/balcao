-- Fase 3: funil de clientes, agenda, agentes e reputação.

-- ---------- Funil (contatos) ----------
-- stage: novo -> atendimento -> agendado -> fechado (ou perdido).
alter table public.contacts
  add column stage text not null default 'novo'
    check (stage in ('novo', 'atendimento', 'agendado', 'fechado', 'perdido')),
  add column deal_value_cents integer check (deal_value_cents is null or deal_value_cents between 0 and 100000000),
  add column email text check (email is null or char_length(email) <= 200),
  add column source text not null default 'whatsapp' check (char_length(source) <= 40),
  add column tags text[] not null default '{}',
  add column notes text not null default '' check (char_length(notes) <= 4000),
  add column stage_changed_at timestamptz not null default now(),
  add column closed_at timestamptz;
create index contacts_store_stage_idx on public.contacts (store_id, stage);
create index contacts_store_created_idx on public.contacts (store_id, created_at desc);

create function public.contacts_stage_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.stage is distinct from old.stage then
    new.stage_changed_at := now();
    new.closed_at := case when new.stage = 'fechado' then now() end;
  end if;
  return new;
end $$;
create trigger contacts_stage_stamp before update of stage on public.contacts
  for each row execute function public.contacts_stage_stamp();

-- O dono muda nome, e-mail, etapa, valor, etiquetas e anotações. null = não mexe; valor < 0 = apaga o valor.
create function public.update_contact(
  p_contact uuid, p_name text, p_email text, p_stage text, p_deal_value_cents integer, p_tags text[], p_notes text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_store uuid;
begin
  select store_id into v_store from public.contacts where id = p_contact;
  if v_store is null or not public.can_manage_store(v_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.contacts set
    name = case when p_name is null then name else nullif(left(trim(p_name), 80), '') end,
    email = case when p_email is null then email else nullif(left(trim(p_email), 200), '') end,
    stage = coalesce(p_stage, stage),
    deal_value_cents = case when p_deal_value_cents is null then deal_value_cents
                            when p_deal_value_cents < 0 then null else p_deal_value_cents end,
    tags = case when p_tags is null then tags else coalesce(
      (select array_agg(distinct left(trim(t), 30)) from unnest(p_tags) t where trim(t) <> ''), '{}') end,
    notes = coalesce(left(p_notes, 4000), notes)
  where id = p_contact;
end $$;

-- O dono cadastra um contato que veio de outro lugar (Instagram, indicação...).
create function public.create_contact(p_store uuid, p_name text, p_phone text, p_email text, p_source text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_locale text;
  v_id uuid;
begin
  if not public.can_manage_store(p_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select locale into v_locale from public.stores where id = p_store;
  if v_locale = 'pt-BR' and length(v_phone) in (10, 11) then v_phone := '55' || v_phone; end if;
  if length(v_phone) not between 8 and 15 then
    raise exception 'invalid phone' using errcode = '22023';
  end if;
  insert into public.contacts (store_id, phone, name, email, source)
  values (p_store, v_phone, nullif(left(trim(coalesce(p_name, '')), 80), ''), nullif(left(trim(coalesce(p_email, '')), 200), ''),
          coalesce(nullif(left(trim(coalesce(p_source, '')), 40), ''), 'manual'))
  on conflict (store_id, phone) do update set name = coalesce(public.contacts.name, excluded.name)
  returning id into v_id;
  return v_id;
end $$;

-- ---------- Serviços (o que dá pra agendar) ----------
create table public.services (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  duration_min integer not null default 30 check (duration_min between 5 and 600),
  price_cents integer check (price_cents is null or price_cents >= 0),
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index services_store_idx on public.services (store_id, sort);
alter table public.services enable row level security;
create policy "services: member or admin reads" on public.services for select to authenticated
  using (public.can_manage_store(store_id));
create policy "services: member or admin inserts" on public.services for insert to authenticated
  with check (public.can_manage_store(store_id));
create policy "services: member or admin updates" on public.services for update to authenticated
  using (public.can_manage_store(store_id)) with check (public.can_manage_store(store_id));
create policy "services: member or admin deletes" on public.services for delete to authenticated
  using (public.can_manage_store(store_id));

-- ---------- Configurações da agenda e dos agentes ----------
-- booking_hours: dia da semana (0 = domingo) -> faixas ["HH:MM", "HH:MM"] no fuso da loja.
-- calendar_token: segredo do link que o celular assina para ver a agenda.
alter table public.stores
  add column booking_enabled boolean not null default false,
  add column booking_hours jsonb not null default
    '{"0":[],"1":[["09:00","18:00"]],"2":[["09:00","18:00"]],"3":[["09:00","18:00"]],"4":[["09:00","18:00"]],"5":[["09:00","18:00"]],"6":[["09:00","13:00"]]}',
  add column booking_slot_min integer not null default 30 check (booking_slot_min between 5 and 240),
  add column booking_min_notice_min integer not null default 60 check (booking_min_notice_min between 0 and 10080),
  add column booking_days_ahead integer not null default 14 check (booking_days_ahead between 1 and 90),
  add column calendar_token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  add column missed_call_enabled boolean not null default true,
  add column reminder_enabled boolean not null default false,
  add column reminder_message text not null default
    'Oi, {nome}! Passando pra lembrar do seu horário {quando} ({servico}). Se não puder vir, é só avisar por aqui.',
  add column review_request_enabled boolean not null default false,
  add column review_link text,
  add column review_message text not null default
    'Oi, {nome}! Obrigado pela visita. Se puder, deixe sua avaliação pra gente no Google, ajuda muito: {link}',
  add column review_delay_hours integer not null default 2 check (review_delay_hours between 0 and 72),
  add column google_place_id text;
create unique index stores_calendar_token_uniq on public.stores (calendar_token);

create function public.valid_booking_hours(h jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  d record;
  r jsonb;
begin
  if h is null or jsonb_typeof(h) <> 'object' then return false; end if;
  for d in select key, value from jsonb_each(h) loop
    if d.key not in ('0', '1', '2', '3', '4', '5', '6') or jsonb_typeof(d.value) <> 'array' then return false; end if;
    for r in select value from jsonb_array_elements(d.value) loop
      if jsonb_typeof(r) <> 'array' or jsonb_array_length(r) <> 2 then return false; end if;
      if coalesce(r->>0, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
      if coalesce(r->>1, '') !~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' then return false; end if;
      if r->>0 >= r->>1 then return false; end if;
    end loop;
  end loop;
  return true;
end $$;

-- O dono muda agenda, lembretes, avaliações e ligação perdida. Só as chaves enviadas mudam.
create function public.update_store_automation(p_store uuid, p_settings jsonb)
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
    review_delay_hours = coalesce((s->>'review_delay_hours')::integer, review_delay_hours)
  where id = p_store;
end $$;

-- Link novo para a agenda no celular (o antigo para de funcionar).
create function public.reset_calendar_token(p_store uuid)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not public.can_manage_store(p_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.stores set calendar_token = v where id = p_store;
  return v;
end $$;

-- ---------- Agenda ----------
create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  service_id uuid references public.services (id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 120),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'marcado' check (status in ('marcado', 'concluido', 'cancelado', 'faltou')),
  created_by text not null default 'dono' check (created_by in ('ia', 'dono')),
  notes text not null default '' check (char_length(notes) <= 2000),
  reminder_sent_at timestamptz,
  review_requested_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at - starts_at <= interval '12 hours')
);
create index appointments_store_time_idx on public.appointments (store_id, starts_at);
create index appointments_contact_idx on public.appointments (contact_id);
create index appointments_due_idx on public.appointments (starts_at) where status = 'marcado';
alter table public.appointments enable row level security;

create function public.appointment_refs_ok(p_store uuid, p_contact uuid, p_service uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (p_contact is null or exists (select 1 from public.contacts where id = p_contact and store_id = p_store))
     and (p_service is null or exists (select 1 from public.services where id = p_service and store_id = p_store));
$$;

create policy "appointments: member or admin reads" on public.appointments for select to authenticated
  using (public.can_manage_store(store_id));
create policy "appointments: member or admin inserts" on public.appointments for insert to authenticated
  with check (public.can_manage_store(store_id) and public.appointment_refs_ok(store_id, contact_id, service_id));
create policy "appointments: member or admin updates" on public.appointments for update to authenticated
  using (public.can_manage_store(store_id))
  with check (public.can_manage_store(store_id) and public.appointment_refs_ok(store_id, contact_id, service_id));
create policy "appointments: member or admin deletes" on public.appointments for delete to authenticated
  using (public.can_manage_store(store_id));

-- Horário marcado move o contato para "agendado"; concluído move para "fechado" com o valor do serviço.
create function public.appointments_move_contact() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.contact_id is null then return new; end if;
  if tg_op = 'INSERT' and new.status = 'marcado' then
    update public.contacts set stage = 'agendado'
    where id = new.contact_id and store_id = new.store_id and stage in ('novo', 'atendimento');
  elsif tg_op = 'UPDATE' and new.status = 'concluido' and old.status is distinct from 'concluido' then
    update public.contacts c set
      stage = 'fechado',
      deal_value_cents = coalesce(c.deal_value_cents, (select price_cents from public.services where id = new.service_id))
    where c.id = new.contact_id and c.store_id = new.store_id and c.stage in ('novo', 'atendimento', 'agendado');
  end if;
  return new;
end $$;
create trigger appointments_move_contact after insert or update of status on public.appointments
  for each row execute function public.appointments_move_contact();

-- ---------- Reputação ----------
-- Foto das avaliações do Google, atualizada pela função google-reviews.
create table public.store_reviews (
  store_id uuid primary key references public.stores (id) on delete cascade,
  place_name text,
  rating numeric(2, 1),
  total integer,
  maps_url text,
  reviews jsonb not null default '[]',
  fetched_at timestamptz not null default now()
);
alter table public.store_reviews enable row level security;
create policy "store reviews: member or admin reads" on public.store_reviews for select to authenticated
  using (public.can_manage_store(store_id));

create table public.review_requests (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  via text not null check (via in ('auto', 'manual')),
  created_at timestamptz not null default now()
);
create index review_requests_store_idx on public.review_requests (store_id, created_at desc);
alter table public.review_requests enable row level security;
create policy "review requests: member or admin reads" on public.review_requests for select to authenticated
  using (public.can_manage_store(store_id));

-- Preenche {nome} e {link} na mensagem de pedido de avaliação.
create function public.fill_review_message(p_template text, p_name text, p_link text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(p_template, '{nome}', coalesce(nullif(split_part(trim(coalesce(p_name, '')), ' ', 1), ''), 'tudo bem')), '{link}', coalesce(p_link, ''));
$$;

-- O dono pede uma avaliação agora para um contato: a mensagem entra na fila e o servidor envia.
create function public.request_review(p_contact uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.contacts;
  s public.stores;
  v_conv uuid;
  v_msg uuid;
begin
  select * into c from public.contacts where id = p_contact;
  if c.id is null or not public.can_manage_store(c.store_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into s from public.stores where id = c.store_id;
  if s.review_link is null then raise exception 'no_review_link' using errcode = '22023'; end if;
  if c.opted_out then raise exception 'opted_out' using errcode = '22023'; end if;
  select id into v_conv from public.conversations
  where contact_id = c.id and status <> 'closed' order by last_message_at desc limit 1;
  if v_conv is null then
    insert into public.conversations (store_id, contact_id, channel, status)
    values (c.store_id, c.id, 'whatsapp', 'ai') returning id into v_conv;
  end if;
  insert into public.messages (store_id, conversation_id, author, body, send_status)
  values (c.store_id, v_conv, 'system', public.fill_review_message(s.review_message, c.name, s.review_link), 'pending')
  returning id into v_msg;
  update public.conversations set last_message_at = now() where id = v_conv;
  insert into public.review_requests (store_id, contact_id, via) values (c.store_id, c.id, 'manual');
  return v_msg;
end $$;

-- ---------- Painel ----------
-- Números do painel da loja nos últimos p_days dias. Contatos que a IA ignora (família, fornecedor) ficam de fora.
create function public.store_dashboard(p_store uuid, p_days integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)));
  v_tz text;
  r jsonb;
begin
  if not public.can_manage_store(p_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select timezone into v_tz from public.stores where id = p_store;
  select jsonb_build_object(
    'new_leads', (select count(*) from public.contacts where store_id = p_store and not ai_ignore and created_at >= v_from),
    'stages', (select coalesce(jsonb_object_agg(stage, n), '{}') from (
      select stage, count(*) n from public.contacts
      where store_id = p_store and not ai_ignore and created_at >= v_from group by stage) x),
    'closed', (select count(*) from public.contacts where store_id = p_store and closed_at >= v_from),
    'closed_value_cents', (select coalesce(sum(deal_value_cents), 0) from public.contacts where store_id = p_store and closed_at >= v_from),
    'open_value_cents', (select coalesce(sum(deal_value_cents), 0) from public.contacts
      where store_id = p_store and not ai_ignore and stage in ('novo', 'atendimento', 'agendado')),
    'appointments', (select count(*) from public.appointments where store_id = p_store and created_at >= v_from and status <> 'cancelado'),
    'appointments_by_ai', (select count(*) from public.appointments where store_id = p_store and created_at >= v_from and status <> 'cancelado' and created_by = 'ia'),
    'upcoming', (select count(*) from public.appointments where store_id = p_store and status = 'marcado' and starts_at between now() and now() + interval '7 days'),
    'no_shows', (select count(*) from public.appointments where store_id = p_store and status = 'faltou' and starts_at >= v_from),
    'conversations', (select count(*) from public.conversations where store_id = p_store and created_at >= v_from),
    'ai_replies', (select count(*) from public.messages where store_id = p_store and author = 'ai' and created_at >= v_from),
    'needs_owner', (select count(*) from public.conversations where store_id = p_store and needs_owner),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'n', n) order by d), '[]') from (
      select (created_at at time zone v_tz)::date d, count(*) n from public.contacts
      where store_id = p_store and not ai_ignore and created_at >= v_from group by 1) y)
  ) into r;
  return r;
end $$;

revoke execute on function public.update_contact(uuid, text, text, text, integer, text[], text) from public, anon;
revoke execute on function public.create_contact(uuid, text, text, text, text) from public, anon;
revoke execute on function public.update_store_automation(uuid, jsonb) from public, anon;
revoke execute on function public.reset_calendar_token(uuid) from public, anon;
revoke execute on function public.request_review(uuid) from public, anon;
revoke execute on function public.store_dashboard(uuid, integer) from public, anon;
revoke execute on function public.appointment_refs_ok(uuid, uuid, uuid) from public, anon;
revoke execute on function public.appointments_move_contact() from public, anon, authenticated;
revoke execute on function public.contacts_stage_stamp() from public, anon, authenticated;
grant execute on function public.update_contact(uuid, text, text, text, integer, text[], text) to authenticated;
grant execute on function public.create_contact(uuid, text, text, text, text) to authenticated;
grant execute on function public.update_store_automation(uuid, jsonb) to authenticated;
grant execute on function public.reset_calendar_token(uuid) to authenticated;
grant execute on function public.request_review(uuid) to authenticated;
grant execute on function public.store_dashboard(uuid, integer) to authenticated;
grant execute on function public.appointment_refs_ok(uuid, uuid, uuid) to authenticated;
