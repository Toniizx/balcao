import type { BookingContext, BookingRequest } from "./ai.js";
import {
  describeFreeDays,
  fits,
  freeDays,
  matchService,
  parseLocal,
  suggest,
  whenFriendly,
  whenShort,
  type BookingRules,
  type Busy,
} from "./booking.js";
import { db, type ContactRow, type StoreRow } from "./db.js";

// Agenda da loja vista pelo servidor: o que a IA recebe e como um pedido de horário vira agendamento.

type Service = { id: string; name: string; duration_min: number; price_cents: number | null };
type Appt = {
  id: string;
  title: string;
  status: string;
  starts_at: string;
  ends_at: string;
  service_id: string | null;
  contact_id: string | null;
};

const MIN = 60_000;
const iso = (t: number) => new Date(t).toISOString();
// A IA vê no máximo 14 dias de horários livres (o texto fica curto); a validação usa o limite da loja.
const PROMPT_DAYS = 14;

export function rulesOf(store: StoreRow, maxDays = 90): BookingRules {
  return {
    hours: store.booking_hours ?? {},
    slotMin: store.booking_slot_min,
    noticeMin: store.booking_min_notice_min,
    daysAhead: Math.min(store.booking_days_ahead, maxDays),
    timeZone: store.timezone,
  };
}

async function loadAgenda(store: StoreRow) {
  const now = Date.now();
  const horizon = now + (store.booking_days_ahead + 1) * 86_400_000;
  const [svc, appts] = await Promise.all([
    db.from("services").select("id, name, duration_min, price_cents").eq("store_id", store.id).eq("active", true)
      .order("sort").order("name"),
    db.from("appointments").select("id, title, status, starts_at, ends_at, service_id, contact_id").eq("store_id", store.id)
      .in("status", ["marcado", "concluido"]).lt("starts_at", iso(horizon)).gt("ends_at", iso(now)).order("starts_at"),
  ]);
  if (svc.error) throw svc.error;
  if (appts.error) throw appts.error;
  return { now, services: (svc.data ?? []) as Service[], appts: (appts.data ?? []) as Appt[] };
}

const busyOf = (appts: Appt[], exceptId?: string): Busy[] =>
  appts.filter((a) => a.id !== exceptId).map((a) => ({ start: Date.parse(a.starts_at), end: Date.parse(a.ends_at) }));

const upcomingOf = (appts: Appt[], contactId: string, now: number) =>
  appts.filter((a) => a.contact_id === contactId && a.status === "marcado" && Date.parse(a.starts_at) > now);

function money(cents: number, locale: string) {
  return new Intl.NumberFormat(locale === "en" ? "en-US" : "pt-BR", {
    style: "currency",
    currency: locale === "en" ? "USD" : "BRL",
  }).format(cents / 100);
}

// O que a IA precisa saber para marcar: serviços, horários livres e os horários que o cliente já tem.
export async function bookingContext(store: StoreRow, contact: ContactRow): Promise<BookingContext> {
  const { now, services, appts } = await loadAgenda(store);
  const en = store.locale === "en";
  const rules = rulesOf(store, PROMPT_DAYS);
  const minLen = services.length ? Math.min(...services.map((s) => s.duration_min)) : rules.slotMin;
  const servicesText = services.length
    ? services
        .map((s) => `- ${s.name}: ${s.duration_min} min${s.price_cents != null ? `, ${money(s.price_cents, store.locale)}` : ""}`)
        .join("\n")
    : en
      ? `- (no services listed: each appointment takes ${rules.slotMin} min; leave booking_service empty)`
      : `- (nenhum serviço cadastrado: cada horário dura ${rules.slotMin} min; deixe booking_service vazio)`;
  const grid = en ? `Grid: every ${rules.slotMin} min.` : `Grid: a cada ${rules.slotMin} min.`;
  const mine = upcomingOf(appts, contact.id, now)
    .map((a) => `${whenShort(Date.parse(a.starts_at), store.timezone, store.locale)} (${a.title})`)
    .join("; ");
  return {
    services: servicesText,
    free: `${grid}\n${describeFreeDays(freeDays(rules, busyOf(appts), now, minLen), store.timezone, store.locale)}`,
    mine: mine || (en ? "none" : "nenhum"),
  };
}

// Um agendamento por vez em cada loja: duas conversas não pegam o mesmo horário.
const locks = new Map<string, Promise<unknown>>();
function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => undefined));
  return next;
}

export type BookingOutcome = {
  reply?: string; // substitui a resposta da IA (ex.: horário não estava livre)
  event?: string; // registro na conversa ("Agendamento criado · ...")
  notify?: string; // aviso para o dono no WhatsApp pessoal
  failed?: boolean; // erro ao gravar: o dono assume a conversa
};

function orList(items: string[], en: boolean) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${en ? "or" : "ou"} ${items[items.length - 1]}`;
}

export function applyBooking(store: StoreRow, contact: ContactRow, conversationId: string, req: BookingRequest): Promise<BookingOutcome> {
  return withLock(store.id, async () => {
    const { now, services, appts } = await loadAgenda(store);
    const en = store.locale === "en";
    const tz = store.timezone;
    const rules = rulesOf(store);
    const who = contact.name ? `${contact.name} (${contact.phone})` : contact.phone;
    const firstName = (contact.name ?? "").trim().split(/\s+/)[0] || contact.phone;
    const current = upcomingOf(appts, contact.id, now)[0];

    if (req.action === "cancel") {
      if (!current) {
        return { reply: en ? "I couldn't find an appointment under your name. Would you like to book one?" : "Não achei nenhum horário marcado no seu nome. Quer marcar um?" };
      }
      const { error } = await db.from("appointments").update({ status: "cancelado" }).eq("id", current.id);
      if (error) throw error;
      const t = Date.parse(current.starts_at);
      return {
        event: `${en ? "Appointment cancelled" : "Agendamento cancelado"} · ${current.title} · ${whenShort(t, tz, store.locale)}`,
        notify: en
          ? `❌ *${who}* cancelled ${current.title} ${whenFriendly(t, now, tz, "en")}.`
          : `❌ *${who}* desmarcou ${current.title} de ${whenFriendly(t, now, tz, "pt-BR")}.`,
      };
    }

    const service = services.length ? matchService(services, req.service) : null;
    if (services.length && !service) {
      const names = orList(services.map((s) => s.name), en);
      return { reply: en ? `Which service would you like to book? We have ${names}.` : `Qual serviço você quer marcar? Temos ${names}.` };
    }
    const duration = service?.duration_min ?? rules.slotMin;
    const start = parseLocal(req.start, tz);
    const moving = req.action === "reschedule" ? current : undefined;
    const busy = busyOf(appts, moving?.id);

    if (start === null || !fits(rules, busy, now, start, duration)) {
      const options = suggest(rules, busy, now, duration, start ?? now, 3).map((t) => whenShort(t, tz, store.locale));
      if (!options.length) {
        return { reply: en ? "Sorry, I couldn't find a free time around then. Want to try another day?" : "Opa, não achei horário livre perto disso. Quer tentar outro dia?" };
      }
      return {
        reply: en
          ? `Sorry, that time isn't available. I have ${orList(options, true)}. Which works best?`
          : `Opa, esse horário não está livre. Tenho ${orList(options, false)}. Qual fica melhor?`,
      };
    }

    const label = service?.name ?? (en ? "Appointment" : "Horário");
    const title = `${label} · ${firstName}`.slice(0, 120);
    const row = {
      service_id: service?.id ?? null,
      title,
      starts_at: iso(start),
      ends_at: iso(start + duration * MIN),
    };
    if (moving) {
      const { error } = await db.from("appointments").update({ ...row, reminder_sent_at: null }).eq("id", moving.id);
      if (error) throw error;
    } else {
      const { error } = await db.from("appointments").insert({
        ...row, store_id: store.id, contact_id: contact.id, conversation_id: conversationId, created_by: "ia",
      });
      if (error) throw error;
    }
    const short = whenShort(start, tz, store.locale);
    const friendly = whenFriendly(start, now, tz, store.locale);
    if (moving) {
      return {
        event: `${en ? "Appointment rescheduled" : "Agendamento remarcado"} · ${title} · ${short}`,
        notify: en ? `🔁 *${who}* moved ${label} to ${friendly} (by the AI).` : `🔁 *${who}* remarcou ${label} para ${friendly} (pela IA).`,
      };
    }
    return {
      event: `${en ? "Appointment booked" : "Agendamento criado"} · ${title} · ${short}`,
      notify: en ? `📅 *${who}* booked ${label} for ${friendly} (by the AI).` : `📅 *${who}* marcou ${label} para ${friendly} (pela IA).`,
    };
  });
}
