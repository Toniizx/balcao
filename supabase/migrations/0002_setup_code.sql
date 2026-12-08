-- Código secreto para criar o primeiro admin.
-- Sem ele, alguém que achasse o app antes do dono poderia se tornar admin.
-- O código fica numa tabela fora da API (schema private) e é apagado quando o admin é criado.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.setup (
  id boolean primary key default true check (id),
  code text not null
);

-- O valor real é inserido fora deste arquivo (não fica no GitHub).

drop function public.claim_first_admin();

create function public.claim_first_admin(p_code text)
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
  if not exists (select 1 from private.setup where code = upper(trim(p_code))) then
    raise exception 'invalid setup code' using errcode = '42501';
  end if;
  insert into public.admins (user_id) values ((select auth.uid()));
  delete from private.setup;
  return true;
end;
$$;

revoke execute on function public.claim_first_admin(text) from public, anon;
grant execute on function public.claim_first_admin(text) to authenticated;

-- Funções de checagem não precisam ser chamadas por quem não entrou.
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.is_member(uuid) from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_member(uuid) to authenticated;
