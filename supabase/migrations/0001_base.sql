-- Balcão: base schema
-- Lojas (clientes), planos, créditos, conversas e sessões de WhatsApp.
-- Regra geral de segurança:
--   * admin da plataforma (tabela admins) vê e edita tudo;
--   * dono/equipe de uma loja só vê os dados da própria loja;
--   * créditos só mudam por funções (nunca por UPDATE direto do app).

-- ---------- Tipos ----------
create type public.store_status as enum ('active', 'paused', 'canceled');
create type public.member_role as enum ('owner', 'staff');
create type public.channel as enum ('whatsapp', 'site');
create type public.conv_status as enum ('ai', 'human', 'closed');
create type public.msg_author as enum ('customer', 'ai', 'owner', 'system');
create type public.credit_bucket as enum ('monthly', 'extra');
create type public.ledger_reason as enum ('monthly_grant', 'monthly_expire', 'ai_reply', 'extra_pack', 'manual_adjust', 'refund');
create type public.wa_status as enum ('disconnected', 'connecting', 'qr', 'connected');

-- ---------- Tabelas ----------
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  currency text not null default 'BRL' check (currency in ('BRL', 'USD')),
  price_cents integer not null check (price_cents >= 0),
  monthly_credits integer not null check (monthly_credits >= 0),
  modules text[] not null default '{}',
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  niche text,
  phone text,
  plan_id uuid references public.plans (id),
  status public.store_status not null default 'active',
  locale text not null default 'pt-BR',
  timezone text not null default 'America/Sao_Paulo',
  ai_model text not null default 'claude-opus-5-5'
    check (ai_model in ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')),
  ai_enabled boolean not null default true,
  ai_knowledge text not null default '',
  credits_monthly integer not null default 0 check (credits_monthly >= 0),
  credits_extra integer not null default 0 check (credits_extra >= 0),
  period_start date not null default current_date,
  period_end date not null default (current_date + interval '1 month')::date,
  max_ai_replies_per_conversation integer not null default 40,
  created_at timestamptz not null default now()
);

create table public.store_members (
  store_id uuid not null references public.stores (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'owner',
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);
create index store_members_user_idx on public.store_members (user_id);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  phone text not null,
  name text,
  opted_out boolean not null default false,
  created_at timestamptz not null default now(),
  unique (store_id, phone)
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  channel public.channel not null default 'whatsapp',
  status public.conv_status not null default 'ai',
  ai_replies integer not null default 0,
  needs_owner boolean not null default false,
  handoff_reason text,
  summary text,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index conversations_store_idx on public.conversations (store_id, last_message_at desc);
create index conversations_contact_idx on public.conversations (contact_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  author public.msg_author not null,
  body text not null,
  wa_id text,
  created_at timestamptz not null default now()
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_store_idx on public.messages (store_id);

create table public.credit_ledger (
  id bigint generated always as identity primary key,
  store_id uuid not null references public.stores (id) on delete cascade,
  delta integer not null,
  bucket public.credit_bucket not null,
  reason public.ledger_reason not null,
  conversation_id uuid references public.conversations (id) on delete set null,
  message_id uuid references public.messages (id) on delete set null,
  model text,
  input_tokens integer,
  output_tokens integer,
  cache_read_tokens integer,
  cache_write_tokens integer,
  cost_usd numeric(12, 6) not null default 0,
  note text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index credit_ledger_store_idx on public.credit_ledger (store_id, created_at desc);
create index credit_ledger_conversation_idx on public.credit_ledger (conversation_id);
create index credit_ledger_message_idx on public.credit_ledger (message_id);
create index credit_ledger_created_by_idx on public.credit_ledger (created_by);
create index stores_plan_idx on public.stores (plan_id);

create table public.whatsapp_sessions (
  store_id uuid primary key references public.stores (id) on delete cascade,
  status public.wa_status not null default 'disconnected',
  phone text,
  qr text,
  last_error text,
  updated_at timestamptz not null default now()
);

-- Credenciais do Baileys: só o servidor (service role) lê e escreve.
create table public.whatsapp_auth (
  store_id uuid not null references public.stores (id) on delete cascade,
  key text not null,
  value jsonb not null,
  primary key (store_id, key)
);

-- ---------- Funções auxiliares ----------
create function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;

create function public.is_member(p_store uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.store_members
    where store_id = p_store and user_id = (select auth.uid())
  );
$$;

-- O primeiro usuário que chamar vira admin da plataforma. Depois disso, não faz nada.
create function public.claim_first_admin()
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    return false;
  end if;
  lock table public.admins in exclusive mode;
  if exists (select 1 from public.admins) then
    return false;
  end if;
  insert into public.admins (user_id) values ((select auth.uid()));
  return true;
end;
$$;

create function public.admin_exists()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins);
$$;

-- Admin dá ou tira créditos de uma loja (pacote extra, ajuste manual, devolução).
create function public.admin_adjust_credits(
  p_store uuid,
  p_amount integer,
  p_bucket public.credit_bucket default 'extra',
  p_reason public.ledger_reason default 'manual_adjust',
  p_note text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins can adjust credits' using errcode = '42501';
  end if;
  if p_amount = 0 then
    return;
  end if;
  if p_bucket = 'monthly' then
    update public.stores set credits_monthly = credits_monthly + p_amount where id = p_store;
  else
    update public.stores set credits_extra = credits_extra + p_amount where id = p_store;
  end if;
  if not found then
    raise exception 'store not found';
  end if;
  insert into public.credit_ledger (store_id, delta, bucket, reason, note, created_by)
  values (p_store, p_amount, p_bucket, p_reason, p_note, (select auth.uid()));
end;
$$;

-- Gasta 1 crédito por resposta da IA. Usa primeiro os créditos do mês, depois os extras.
-- Retorna false quando não há crédito: o servidor então passa a conversa para o dono.
-- Só o servidor (service role) pode chamar.
create function public.consume_credit(
  p_store uuid,
  p_conversation uuid,
  p_message uuid,
  p_model text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cache_read_tokens integer,
  p_cache_write_tokens integer,
  p_cost_usd numeric
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_bucket public.credit_bucket;
begin
  update public.stores set credits_monthly = credits_monthly - 1
  where id = p_store and credits_monthly > 0;
  if found then
    v_bucket := 'monthly';
  else
    update public.stores set credits_extra = credits_extra - 1
    where id = p_store and credits_extra > 0;
    if found then
      v_bucket := 'extra';
    else
      return false;
    end if;
  end if;

  insert into public.credit_ledger (
    store_id, delta, bucket, reason, conversation_id, message_id, model,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd
  ) values (
    p_store, -1, v_bucket, 'ai_reply', p_conversation, p_message, p_model,
    p_input_tokens, p_output_tokens, p_cache_read_tokens, p_cache_write_tokens, coalesce(p_cost_usd, 0)
  );

  if p_conversation is not null then
    update public.conversations set ai_replies = ai_replies + 1 where id = p_conversation;
  end if;
  return true;
end;
$$;

-- Renovação mensal: créditos do mês que sobraram expiram e o plano dá o pacote novo.
-- Créditos extras não expiram. Roda todo dia pelo pg_cron.
create function public.reset_monthly_credits()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_count integer := 0;
  v_grant integer;
begin
  for r in
    select s.id, s.credits_monthly, s.period_end, coalesce(p.monthly_credits, 0) as plan_credits
    from public.stores s
    left join public.plans p on p.id = s.plan_id
    where s.status = 'active' and s.period_end <= current_date
    for update of s
  loop
    if r.credits_monthly > 0 then
      insert into public.credit_ledger (store_id, delta, bucket, reason, note)
      values (r.id, -r.credits_monthly, 'monthly', 'monthly_expire', 'Créditos do mês anterior expiraram');
    end if;
    v_grant := r.plan_credits;
    update public.stores
    set credits_monthly = v_grant,
        period_start = r.period_end,
        period_end = (r.period_end + interval '1 month')::date
    where id = r.id;
    if v_grant > 0 then
      insert into public.credit_ledger (store_id, delta, bucket, reason, note)
      values (r.id, v_grant, 'monthly', 'monthly_grant', 'Créditos do plano');
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Dono da loja edita só o que é dele: texto da IA e liga/desliga a IA.
create function public.update_store_settings(p_store uuid, p_ai_knowledge text, p_ai_enabled boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (public.is_member(p_store) or public.is_admin()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.stores
  set ai_knowledge = coalesce(p_ai_knowledge, ai_knowledge),
      ai_enabled = coalesce(p_ai_enabled, ai_enabled)
  where id = p_store;
end;
$$;

-- Permissões das funções
revoke execute on function public.consume_credit(uuid, uuid, uuid, text, integer, integer, integer, integer, numeric) from public, anon, authenticated;
revoke execute on function public.reset_monthly_credits() from public, anon, authenticated;
revoke execute on function public.admin_adjust_credits(uuid, integer, public.credit_bucket, public.ledger_reason, text) from public, anon;
revoke execute on function public.update_store_settings(uuid, text, boolean) from public, anon;
revoke execute on function public.claim_first_admin() from public, anon;
grant execute on function public.admin_adjust_credits(uuid, integer, public.credit_bucket, public.ledger_reason, text) to authenticated;
grant execute on function public.update_store_settings(uuid, text, boolean) to authenticated;
grant execute on function public.claim_first_admin() to authenticated;
grant execute on function public.consume_credit(uuid, uuid, uuid, text, integer, integer, integer, integer, numeric) to service_role;
grant execute on function public.reset_monthly_credits() to service_role;

-- ---------- Row Level Security ----------
alter table public.admins enable row level security;
alter table public.plans enable row level security;
alter table public.stores enable row level security;
alter table public.store_members enable row level security;
alter table public.contacts enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.credit_ledger enable row level security;
alter table public.whatsapp_sessions enable row level security;
alter table public.whatsapp_auth enable row level security;
-- whatsapp_auth fica sem nenhuma policy: só o service role acessa.

create policy "admins: admin reads" on public.admins for select to authenticated
  using ((select public.is_admin()));

create policy "plans: logged users read" on public.plans for select to authenticated using (true);
create policy "plans: admin inserts" on public.plans for insert to authenticated with check ((select public.is_admin()));
create policy "plans: admin updates" on public.plans for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "plans: admin deletes" on public.plans for delete to authenticated using ((select public.is_admin()));

create policy "stores: member or admin reads" on public.stores for select to authenticated
  using ((select public.is_admin()) or public.is_member(id));
create policy "stores: admin inserts" on public.stores for insert to authenticated with check ((select public.is_admin()));
create policy "stores: admin updates" on public.stores for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "stores: admin deletes" on public.stores for delete to authenticated using ((select public.is_admin()));

create policy "members: own rows or admin" on public.store_members for select to authenticated
  using ((select public.is_admin()) or user_id = (select auth.uid()));
create policy "members: admin inserts" on public.store_members for insert to authenticated with check ((select public.is_admin()));
create policy "members: admin deletes" on public.store_members for delete to authenticated using ((select public.is_admin()));

create policy "contacts: member or admin reads" on public.contacts for select to authenticated
  using ((select public.is_admin()) or public.is_member(store_id));
create policy "conversations: member or admin reads" on public.conversations for select to authenticated
  using ((select public.is_admin()) or public.is_member(store_id));
create policy "messages: member or admin reads" on public.messages for select to authenticated
  using ((select public.is_admin()) or public.is_member(store_id));
create policy "ledger: member or admin reads" on public.credit_ledger for select to authenticated
  using ((select public.is_admin()) or public.is_member(store_id));
create policy "wa sessions: member or admin reads" on public.whatsapp_sessions for select to authenticated
  using ((select public.is_admin()) or public.is_member(store_id));

-- ---------- Visão geral (respeita o RLS de quem consulta) ----------
create view public.store_overview with (security_invoker = true) as
select
  s.id,
  s.name,
  s.niche,
  s.status,
  s.ai_model,
  s.ai_enabled,
  s.credits_monthly,
  s.credits_extra,
  s.period_start,
  s.period_end,
  s.created_at,
  p.id as plan_id,
  p.name as plan_name,
  p.currency,
  p.price_cents,
  p.monthly_credits,
  p.modules,
  coalesce(w.status, 'disconnected') as whatsapp_status,
  coalesce(u.replies, 0) as replies_this_period,
  coalesce(u.cost_usd, 0) as cost_usd_this_period
from public.stores s
left join public.plans p on p.id = s.plan_id
left join public.whatsapp_sessions w on w.store_id = s.id
left join lateral (
  select count(*) filter (where l.reason = 'ai_reply')::integer as replies, sum(l.cost_usd) as cost_usd
  from public.credit_ledger l
  where l.store_id = s.id and l.created_at >= s.period_start
) u on true;

-- ---------- Planos iniciais (exemplo, o admin edita no painel) ----------
insert into public.plans (name, currency, price_cents, monthly_credits, modules, sort) values
  ('Essencial', 'BRL', 19700, 1000, array['atendente'], 1),
  ('Profissional', 'BRL', 39700, 3000, array['atendente', 'site', 'avaliacoes'], 2),
  ('Completo', 'BRL', 69700, 6000, array['atendente', 'site', 'avaliacoes', 'chamadas', 'reativacao'], 3),
  ('Starter', 'USD', 9700, 1000, array['atendente'], 11),
  ('Pro', 'USD', 19700, 3000, array['atendente', 'site', 'avaliacoes'], 12),
  ('Scale', 'USD', 39700, 8000, array['atendente', 'site', 'avaliacoes', 'chamadas', 'reativacao'], 13);

-- ---------- Renovação diária dos créditos ----------
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('reset-monthly-credits', '17 3 * * *', $$select public.reset_monthly_credits();$$);
