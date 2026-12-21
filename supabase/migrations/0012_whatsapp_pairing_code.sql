-- Conectar o WhatsApp pelo número (código de 8 letras), sem precisar ler o QR Code com a câmera.
alter table public.whatsapp_sessions
  add column pair_phone text check (pair_phone ~ '^[0-9]{10,15}$'),
  add column pair_code text;

-- Conectar pelo QR Code (p_wanted true) ou desconectar (false). Limpa o pedido de código.
create or replace function public.whatsapp_set_wanted(p_store uuid, p_wanted boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_manage_store(p_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.whatsapp_sessions (store_id, wanted, status)
  values (p_store, p_wanted, case when p_wanted then 'connecting'::public.wa_status else 'disconnected'::public.wa_status end)
  on conflict (store_id) do update set
    wanted = excluded.wanted,
    last_error = null,
    pair_phone = null,
    pair_code = null,
    qr = case when excluded.wanted then public.whatsapp_sessions.qr else null end,
    status = case
      when excluded.wanted and public.whatsapp_sessions.status = 'disconnected' then 'connecting'::public.wa_status
      else public.whatsapp_sessions.status
    end,
    updated_at = now();
end;
$$;

-- Conectar pelo número: o servidor pede o código ao WhatsApp e mostra no app.
-- Número sem o código do país (10 ou 11 dígitos) é tratado como do Brasil.
create function public.whatsapp_connect_phone(p_store uuid, p_phone text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if not public.can_manage_store(p_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if length(v_phone) in (10, 11) then
    v_phone := '55' || v_phone;
  end if;
  if v_phone !~ '^[0-9]{12,15}$' then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;
  insert into public.whatsapp_sessions (store_id, wanted, status, pair_phone)
  values (p_store, true, 'connecting', v_phone)
  on conflict (store_id) do update set
    wanted = true,
    last_error = null,
    pair_phone = v_phone,
    pair_code = null,
    qr = null,
    status = case when public.whatsapp_sessions.status = 'connected' then public.whatsapp_sessions.status else 'connecting'::public.wa_status end,
    updated_at = now();
end;
$$;

revoke execute on function public.whatsapp_connect_phone(uuid, text) from public, anon;
grant execute on function public.whatsapp_connect_phone(uuid, text) to authenticated;
