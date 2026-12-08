-- Contatos que chegam pelo formulário da página de vendas.
create table public.leads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  business text not null check (char_length(btrim(business)) between 2 and 80),
  phone text not null check (phone ~ '^[0-9]{8,15}$'),
  niche text not null default '' check (char_length(niche) <= 40),
  volume text not null default '' check (char_length(volume) <= 20),
  plan text not null default '' check (char_length(plan) <= 30),
  status text not null default 'novo' check (status in ('novo', 'conversando', 'fechou', 'perdido')),
  created_at timestamptz not null default now()
);
create index leads_created_at_idx on public.leads (created_at desc);
alter table public.leads enable row level security;

-- Qualquer visitante pode mandar o formulário; só o admin lê, muda o status e apaga.
create policy leads_insert on public.leads for insert to anon, authenticated with check (status = 'novo');
create policy leads_admin_select on public.leads for select to authenticated using (public.is_admin());
create policy leads_admin_update on public.leads for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy leads_admin_delete on public.leads for delete to authenticated using (public.is_admin());

revoke all on public.leads from anon;
grant insert (name, business, phone, niche, volume, plan) on public.leads to anon;
grant select, insert, update, delete on public.leads to authenticated;

-- O mesmo número de novo em menos de 1 hora é ignorado; enxurrada de envios é recusada.
create function public.leads_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.leads where phone = new.phone and created_at > now() - interval '1 hour') then
    return null;
  end if;
  if (select count(*) from public.leads where created_at > now() - interval '10 minutes') >= 50 then
    raise exception 'too_many_leads';
  end if;
  return new;
end $$;
revoke execute on function public.leads_guard() from public, anon, authenticated;
create trigger leads_guard before insert on public.leads for each row execute function public.leads_guard();
