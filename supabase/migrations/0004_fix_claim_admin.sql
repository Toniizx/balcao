-- O Supabase bloqueia DELETE sem WHERE em chamadas pela API (extensão safeupdate),
-- mesmo dentro de funções. "where true" apaga o código do mesmo jeito.
create or replace function public.claim_first_admin(p_code text)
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
  delete from private.setup where true;
  return true;
end;
$$;
