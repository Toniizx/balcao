import { createClient } from "@supabase/supabase-js";
import { config } from "./config.js";
import type { Author, ConvStatus } from "./rules.js";

// Cliente com a chave secreta: ignora o RLS. Só roda no servidor.
export const db = createClient(config.supabaseUrl, config.supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export type StoreRow = {
  id: string;
  name: string;
  niche: string | null;
  status: string;
  locale: string;
  timezone: string;
  ai_model: string;
  ai_enabled: boolean;
  ai_knowledge: string;
  credits_monthly: number;
  credits_extra: number;
  max_ai_replies_per_conversation: number;
  notify_phone: string | null;
  missed_call_message: string;
  missed_call_enabled: boolean;
  booking_enabled: boolean;
  booking_hours: Record<string, [string, string][]>;
  booking_slot_min: number;
  booking_min_notice_min: number;
  booking_days_ahead: number;
  plans: { modules: string[] } | null;
};

export type ContactRow = {
  id: string;
  store_id: string;
  phone: string;
  name: string | null;
  wa_jid: string | null;
  opted_out: boolean;
  ai_ignore: boolean;
  last_missed_call_at: string | null;
  stage: string;
};

export type ConversationRow = {
  id: string;
  store_id: string;
  contact_id: string | null;
  status: ConvStatus;
  ai_replies: number;
  needs_owner: boolean;
  last_message_at: string;
  last_owner_at: string | null;
};

export type MessageRow = {
  id: string;
  store_id: string;
  conversation_id: string;
  author: Author;
  body: string;
  wa_id: string | null;
  created_at: string;
};

const STORE_COLUMNS =
  "id, name, niche, status, locale, timezone, ai_model, ai_enabled, ai_knowledge, credits_monthly, credits_extra, max_ai_replies_per_conversation, notify_phone, missed_call_message, " +
  "missed_call_enabled, booking_enabled, booking_hours, booking_slot_min, booking_min_notice_min, booking_days_ahead, plans(modules)";

export async function getStore(storeId: string): Promise<StoreRow | null> {
  const { data, error } = await db.from("stores").select(STORE_COLUMNS).eq("id", storeId).maybeSingle();
  if (error) throw error;
  return data as unknown as StoreRow | null;
}

export const hasModule = (store: StoreRow, module: string) => !!store.plans?.modules?.includes(module);

// Acha o contato pelo telefone ou cria. Atualiza nome e endereço do WhatsApp quando mudam.
export async function upsertContact(storeId: string, phone: string, waJid: string, name: string | null): Promise<ContactRow> {
  const found = await db.from("contacts").select("*").eq("store_id", storeId).eq("phone", phone).maybeSingle();
  if (found.error) throw found.error;
  if (found.data) {
    const c = found.data as ContactRow;
    const patch: Partial<ContactRow> = {};
    if (c.wa_jid !== waJid) patch.wa_jid = waJid;
    if (name && !c.name) patch.name = name;
    if (Object.keys(patch).length) {
      const up = await db.from("contacts").update(patch).eq("id", c.id).select("*").single();
      if (up.error) throw up.error;
      return up.data as ContactRow;
    }
    return c;
  }
  const ins = await db
    .from("contacts")
    .upsert({ store_id: storeId, phone, wa_jid: waJid, name }, { onConflict: "store_id,phone", ignoreDuplicates: false })
    .select("*")
    .single();
  if (ins.error) throw ins.error;
  return ins.data as ContactRow;
}

// Conversa aberta do contato. Se a última ficou parada demais, fecha e abre outra.
export async function openConversation(storeId: string, contactId: string, idleHours: number): Promise<ConversationRow> {
  const found = await db
    .from("conversations")
    .select("*")
    .eq("store_id", storeId)
    .eq("contact_id", contactId)
    .neq("status", "closed")
    .order("last_message_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (found.error) throw found.error;
  const conv = found.data as ConversationRow | null;
  if (conv && Date.now() - new Date(conv.last_message_at).getTime() <= idleHours * 3_600_000) return conv;
  if (conv) {
    const closed = await db.from("conversations").update({ status: "closed", needs_owner: false }).eq("id", conv.id);
    if (closed.error) throw closed.error;
  }
  const ins = await db
    .from("conversations")
    .insert({ store_id: storeId, contact_id: contactId, channel: "whatsapp", status: "ai" })
    .select("*")
    .single();
  if (ins.error) throw ins.error;
  return ins.data as ConversationRow;
}

// Grava uma mensagem. Devolve null se ela já existia (mesmo id do WhatsApp): evita responder duas vezes.
export async function insertMessage(row: {
  store_id: string;
  conversation_id: string;
  author: Author;
  body: string;
  wa_id?: string | null;
  send_status?: "pending" | "sending" | "sent" | "failed" | null;
  created_at?: string;
}): Promise<MessageRow | null> {
  const { data, error } = await db.from("messages").insert(row).select("*").single();
  if (error) {
    if (error.code === "23505") return null;
    throw error;
  }
  await db.from("conversations").update({ last_message_at: data.created_at }).eq("id", row.conversation_id);
  return data as MessageRow;
}

export async function updateConversation(id: string, patch: Partial<ConversationRow> & { handoff_reason?: string | null }) {
  const { error } = await db.from("conversations").update(patch).eq("id", id);
  if (error) throw error;
}

export async function setSession(
  storeId: string,
  patch: { status?: "disconnected" | "connecting" | "qr" | "connected"; qr?: string | null; pair_code?: string | null; phone?: string | null; last_error?: string | null; wanted?: boolean },
) {
  const { error } = await db
    .from("whatsapp_sessions")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("store_id", storeId);
  if (error) throw error;
}
