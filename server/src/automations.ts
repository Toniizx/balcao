import type { Logger } from "pino";
import { fillTemplate, politeHour, whenFriendly } from "./booking.js";
import { config } from "./config.js";
import { db, insertMessage, openConversation } from "./db.js";
import type { SessionManager } from "./whatsapp.js";

// Mensagens automáticas da agenda: lembrete antes do horário e pedido de avaliação depois.
// As mensagens entram na fila (send_status "pending") e saem pelo mesmo envio das mensagens do dono.

const HOUR = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();

type Due = {
  id: string;
  store_id: string;
  contact_id: string | null;
  title: string;
  starts_at: string;
  ends_at: string;
  services: { name: string } | null;
  contacts: { id: string; name: string | null; opted_out: boolean } | null;
};

type ReminderStore = { status: string; locale: string; timezone: string; reminder_message: string };
type ReviewStore = {
  status: string;
  locale: string;
  timezone: string;
  review_link: string | null;
  review_message: string;
  review_delay_hours: number;
  plans: { modules: string[] } | null;
};

// Marca o agendamento como tratado antes de enviar: se o servidor cair no meio, não manda duas vezes.
async function claim(id: string, column: "reminder_sent_at" | "review_requested_at") {
  const { data, error } = await db.from("appointments").update({ [column]: new Date().toISOString() })
    .eq("id", id).is(column, null).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

async function enqueue(storeId: string, contactId: string, body: string) {
  const conv = await openConversation(storeId, contactId, config.conversationIdleHours);
  await insertMessage({ store_id: storeId, conversation_id: conv.id, author: "system", body, send_status: "pending" });
  return conv.id as string;
}

// Lembrete: entre 24h e 1h antes, para horários marcados com pelo menos 3h de antecedência.
export async function sendReminders(manager: SessionManager, log: Logger) {
  const now = Date.now();
  const { data, error } = await db
    .from("appointments")
    .select("id, store_id, contact_id, title, starts_at, ends_at, services(name), contacts(id, name, opted_out), stores!inner(status, locale, timezone, reminder_message)")
    .eq("status", "marcado")
    .is("reminder_sent_at", null)
    .not("contact_id", "is", null)
    .eq("stores.reminder_enabled", true)
    .gt("starts_at", iso(now + HOUR))
    .lte("starts_at", iso(now + 24 * HOUR))
    .lte("created_at", iso(now - 3 * HOUR))
    .order("starts_at")
    .limit(50);
  if (error) throw error;
  for (const a of (data ?? []) as unknown as (Due & { stores: ReminderStore })[]) {
    const store = a.stores;
    if (store.status !== "active" || !a.contacts) continue;
    if (!manager.get(a.store_id)?.connected || !politeHour(now, store.timezone)) continue;
    if (!(await claim(a.id, "reminder_sent_at"))) continue;
    if (a.contacts.opted_out) continue;
    const body = fillTemplate(store.reminder_message, {
      nome: a.contacts.name,
      quando: whenFriendly(Date.parse(a.starts_at), now, store.timezone, store.locale),
      servico: a.services?.name ?? a.title.split(" · ")[0],
    }, store.locale);
    await enqueue(a.store_id, a.contacts.id, body);
    log.info({ appointment: a.id }, "lembrete na fila");
  }
}

// Pedido de avaliação no Google: algumas horas depois do atendimento (até 2 dias depois).
// Quem faltou (status "faltou") ou desmarcou não recebe. Cada contato recebe no máximo um a cada 60 dias.
export async function sendReviewRequests(manager: SessionManager, log: Logger) {
  const now = Date.now();
  const { data, error } = await db
    .from("appointments")
    .select("id, store_id, contact_id, title, starts_at, ends_at, services(name), contacts(id, name, opted_out), stores!inner(status, locale, timezone, review_link, review_message, review_delay_hours, plans(modules))")
    .in("status", ["marcado", "concluido"])
    .is("review_requested_at", null)
    .not("contact_id", "is", null)
    .eq("stores.review_request_enabled", true)
    .not("stores.review_link", "is", null)
    .lte("ends_at", iso(now))
    .gte("ends_at", iso(now - 48 * HOUR))
    .order("ends_at")
    .limit(50);
  if (error) throw error;
  for (const a of (data ?? []) as unknown as (Due & { stores: ReviewStore })[]) {
    const store = a.stores;
    if (store.status !== "active" || !store.review_link || !a.contacts) continue;
    if (!store.plans?.modules?.includes("avaliacoes")) continue;
    if (now < Date.parse(a.ends_at) + store.review_delay_hours * HOUR) continue;
    if (!manager.get(a.store_id)?.connected || !politeHour(now, store.timezone)) continue;
    if (!(await claim(a.id, "review_requested_at"))) continue;
    if (a.contacts.opted_out) continue;
    const recent = await db.from("review_requests").select("id").eq("contact_id", a.contacts.id)
      .gte("created_at", iso(now - 60 * 24 * HOUR)).limit(1);
    if (recent.error) throw recent.error;
    if ((recent.data ?? []).length) continue;
    const body = fillTemplate(store.review_message, { nome: a.contacts.name, link: store.review_link }, store.locale);
    await enqueue(a.store_id, a.contacts.id, body);
    const ins = await db.from("review_requests").insert({
      store_id: a.store_id, contact_id: a.contacts.id, appointment_id: a.id, via: "auto",
    });
    if (ins.error) throw ins.error;
    log.info({ appointment: a.id }, "pedido de avaliação na fila");
  }
}

// Reativação: chama de volta, uma de cada vez, quem já foi cliente e sumiu.
// O banco escolhe no máximo um contato por loja e só no horário comercial (segunda a sábado, 9h às 19h),
// respeitando o limite diário e um intervalo de 7 minutos entre envios. Aqui ainda pulamos
// algumas rodadas ao acaso, para os envios não saírem em intervalos certinhos.
type Candidate = {
  store_id: string;
  contact_id: string;
  contact_name: string | null;
  locale: string;
  message: string;
  last_service: string | null;
};

export async function sendReactivations(manager: SessionManager, log: Logger, random = Math.random) {
  const { data, error } = await db.rpc("server_reactivation_candidates");
  if (error) throw error;
  for (const c of (data ?? []) as Candidate[]) {
    if (!manager.get(c.store_id)?.connected) continue;
    if (random() < 0.4) continue;
    // Registra antes de enviar: se o servidor cair no meio, o contato não recebe duas vezes.
    const ins = await db.from("reactivations").insert({ store_id: c.store_id, contact_id: c.contact_id })
      .select("id").single();
    if (ins.error) throw ins.error;
    const body = fillTemplate(c.message, { nome: c.contact_name, servico: c.last_service ?? undefined }, c.locale);
    const conversationId = await enqueue(c.store_id, c.contact_id, body);
    await db.from("reactivations").update({ conversation_id: conversationId }).eq("id", ins.data.id);
    log.info({ store: c.store_id, contact: c.contact_id }, "reativação na fila");
  }
}
