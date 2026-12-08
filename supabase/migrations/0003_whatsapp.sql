-- Fase 2: WhatsApp + IA no servidor.

-- ---------- Loja ----------
-- notify_phone: número pessoal do dono, recebe aviso quando a IA chama ele.
-- missed_call_message: o que a loja manda quando perde uma ligação de WhatsApp.
alter table public.stores
  add column notify_phone text,
  add column missed_call_message text not null default
    'Oi! Vi que você ligou e não consegui atender agora. Como posso te ajudar? É só mandar sua mensagem aqui.';

-- ---------- Contatos ----------
-- wa_jid: endereço do WhatsApp usado para responder (pode ser número ou LID).
-- ai_ignore: o dono marcou que a IA não responde este contato (família, fornecedor...).
alter table public.contacts
  add column wa_jid text,
  add column ai_ignore boolean not null default false,
  add column last_missed_call_at timestamptz;

-- ---------- Conversas ----------
alter table public.conversations
  add column last_owner_at timestamptz;
create index conversations_open_idx on public.conversations (contact_id, last_message_at desc) where status <> 'closed';

-- ---------- Mensagens ----------
-- send_status: só para mensagens que saem (IA, dono, sistema).
-- pending = o dono escreveu no app e o servidor ainda vai enviar.
create type public.send_status as enum ('pending', 'sending', 'sent', 'failed');
alter table public.messages
  add column send_status public.send_status,
  add column error text;
create unique index messages_wa_id_uniq on public.messages (store_id, wa_id) where wa_id is not null;
create index messages_outbox_idx on public.messages (created_at) where send_status = 'pending';

-- ---------- Sessões do WhatsApp ----------
-- wanted: alguém clicou em conectar. O servidor liga ou desliga a sessão conforme isso.
alter table public.whatsapp_sessions
  add column wanted boolean not null default false;

-- ---------- Servidor ----------
create table public.server_heartbeat (
  id boolean primary key default true check (id),
  last_seen timestamptz not null default now(),
  version text,
  sessions integer not null default 0
);
alter table public.server_heartbeat enable row level security;
create policy "heartbeat: admin reads" on public.server_heartbeat for select to authenticated
  using ((select public.is_admin()));

-- ---------- Funções para o app ----------
create function public.can_manage_store(p_store uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_admin() or public.is_member(p_store);
$$;

-- Conectar ou desconectar o WhatsApp da loja.
create function public.whatsapp_set_wanted(p_store uuid, p_wanted boolean)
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
    qr = case when excluded.wanted then public.whatsapp_sessions.qr else null end,
    status = case
      when excluded.wanted and public.whatsapp_sessions.status = 'disconnected' then 'connecting'::public.wa_status
      else public.whatsapp_sessions.status
    end,
    updated_at = now();
end;
$$;

-- O dono responde pelo app. O servidor envia pelo WhatsApp e a IA para nessa conversa.
create function public.owner_send_message(p_conversation uuid, p_body text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_store uuid;
  v_id uuid;
  v_body text := trim(coalesce(p_body, ''));
begin
  select store_id into v_store from public.conversations where id = p_conversation;
  if v_store is null or not public.can_manage_store(v_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_body = '' or length(v_body) > 4000 then
    raise exception 'invalid message' using errcode = '22023';
  end if;
  insert into public.messages (store_id, conversation_id, author, body, send_status)
  values (v_store, p_conversation, 'owner', v_body, 'pending')
  returning id into v_id;
  update public.conversations
  set status = 'human', needs_owner = false, last_owner_at = now(), last_message_at = now()
  where id = p_conversation;
  return v_id;
end;
$$;

-- Devolver para a IA, assumir ou encerrar uma conversa.
create function public.set_conversation_status(p_conversation uuid, p_status public.conv_status)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_store uuid;
begin
  select store_id into v_store from public.conversations where id = p_conversation;
  if v_store is null or not public.can_manage_store(v_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.conversations set
    status = p_status,
    needs_owner = case when p_status = 'human' then needs_owner else false end,
    handoff_reason = case when p_status = 'ai' then null else handoff_reason end,
    -- Ao devolver para a IA, o limite de respostas da conversa recomeça.
    ai_replies = case when p_status = 'ai' then 0 else ai_replies end
  where id = p_conversation;
end;
$$;

-- IA não responde este contato.
create function public.set_contact_ai_ignore(p_contact uuid, p_ignore boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_store uuid;
begin
  select store_id into v_store from public.contacts where id = p_contact;
  if v_store is null or not public.can_manage_store(v_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.contacts set ai_ignore = p_ignore where id = p_contact;
end;
$$;

-- Configurações do WhatsApp que o dono pode mudar. null = não mexe; '' no telefone = apaga.
create function public.update_store_whatsapp_settings(p_store uuid, p_notify_phone text, p_missed_call_message text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_manage_store(p_store) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.stores set
    notify_phone = case
      when p_notify_phone is null then notify_phone
      else nullif(regexp_replace(p_notify_phone, '\D', '', 'g'), '')
    end,
    missed_call_message = coalesce(nullif(trim(p_missed_call_message), ''), missed_call_message)
  where id = p_store;
end;
$$;

-- ---------- Funções só do servidor ----------
-- Pega mensagens do dono que esperam envio e marca como "enviando".
create function public.server_claim_outbox(p_limit integer default 20)
returns setof public.messages
language sql security definer set search_path = ''
as $$
  update public.messages m set send_status = 'sending'
  where m.id in (
    select id from public.messages
    where send_status = 'pending'
    order by created_at
    limit p_limit
    for update skip locked
  )
  returning m.*;
$$;

revoke execute on function public.can_manage_store(uuid) from public, anon;
revoke execute on function public.whatsapp_set_wanted(uuid, boolean) from public, anon;
revoke execute on function public.owner_send_message(uuid, text) from public, anon;
revoke execute on function public.set_conversation_status(uuid, public.conv_status) from public, anon;
revoke execute on function public.set_contact_ai_ignore(uuid, boolean) from public, anon;
revoke execute on function public.update_store_whatsapp_settings(uuid, text, text) from public, anon;
revoke execute on function public.server_claim_outbox(integer) from public, anon, authenticated;
grant execute on function public.can_manage_store(uuid) to authenticated;
grant execute on function public.whatsapp_set_wanted(uuid, boolean) to authenticated;
grant execute on function public.owner_send_message(uuid, text) to authenticated;
grant execute on function public.set_conversation_status(uuid, public.conv_status) to authenticated;
grant execute on function public.set_contact_ai_ignore(uuid, boolean) to authenticated;
grant execute on function public.update_store_whatsapp_settings(uuid, text, text) to authenticated;
grant execute on function public.server_claim_outbox(integer) to service_role;
