import { createClient } from "@supabase/supabase-js";

// Chaves públicas: podem ficar no navegador. Quem protege os dados é o RLS do banco.
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? "https://dxisauluzrgspazywwya.supabase.co";
const url = SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_HUXG1tQwmN3zu5ERdL442Q_CZWjBzBf";

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true },
});

// Do mais barato para o mais caro. O Haiku é o padrão: cerca de 40x mais barato que o Opus.
export const MODELS = [
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5 ($)" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5 ($$)" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5 ($$$)" },
] as const;

export const MODULES = ["atendente", "site", "avaliacoes", "chamadas", "reativacao"] as const;
export type ModuleId = (typeof MODULES)[number];

export type Plan = {
  id: string;
  name: string;
  currency: "BRL" | "USD";
  price_cents: number;
  monthly_credits: number;
  modules: string[];
  active: boolean;
  sort: number;
};

export type StoreOverview = {
  id: string;
  name: string;
  niche: string | null;
  status: "active" | "paused" | "canceled";
  ai_model: string;
  ai_enabled: boolean;
  credits_monthly: number;
  credits_extra: number;
  period_start: string;
  period_end: string;
  created_at: string;
  plan_id: string | null;
  plan_name: string | null;
  currency: "BRL" | "USD" | null;
  price_cents: number | null;
  monthly_credits: number | null;
  modules: string[] | null;
  whatsapp_status: "disconnected" | "connecting" | "qr" | "connected";
  replies_this_period: number;
  cost_usd_this_period: number;
};

export type Store = {
  id: string;
  name: string;
  niche: string | null;
  phone: string | null;
  plan_id: string | null;
  status: "active" | "paused" | "canceled";
  locale: string;
  ai_model: string;
  ai_enabled: boolean;
  ai_knowledge: string;
  credits_monthly: number;
  credits_extra: number;
  period_start: string;
  period_end: string;
  max_ai_replies_per_conversation: number;
  notify_phone: string | null;
  missed_call_message: string;
  timezone: string;
  missed_call_enabled: boolean;
  booking_enabled: boolean;
  booking_hours: Hours;
  booking_slot_min: number;
  booking_min_notice_min: number;
  booking_days_ahead: number;
  calendar_token: string;
  reminder_enabled: boolean;
  reminder_message: string;
  review_request_enabled: boolean;
  review_link: string | null;
  review_message: string;
  review_delay_hours: number;
  google_place_id: string | null;
  // Opcionais: só existem depois da migração 0010.
  reactivation_enabled?: boolean;
  reactivation_days?: number;
  reactivation_daily_limit?: number;
  reactivation_message?: string;
};

// Dia da semana ("0" = domingo) -> faixas ["HH:MM", "HH:MM"] no horário da loja.
export type Hours = Record<string, [string, string][]>;

export const STAGES = ["novo", "atendimento", "agendado", "fechado", "perdido"] as const;
export type Stage = (typeof STAGES)[number];

export type Contact = {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  stage: Stage;
  deal_value_cents: number | null;
  source: string;
  tags: string[];
  notes: string;
  created_at: string;
  stage_changed_at: string;
  ai_ignore: boolean;
  opted_out: boolean;
};
export const CONTACT_COLUMNS = "id, name, phone, email, stage, deal_value_cents, source, tags, notes, created_at, stage_changed_at, ai_ignore, opted_out";

export type Service = { id: string; name: string; duration_min: number; price_cents: number | null; active: boolean; sort: number };

export type Appointment = {
  id: string;
  contact_id: string | null;
  conversation_id: string | null;
  service_id: string | null;
  title: string;
  starts_at: string;
  ends_at: string;
  status: "marcado" | "concluido" | "cancelado" | "faltou";
  created_by: "ia" | "dono";
  notes: string;
  contacts?: { id: string; name: string | null; phone: string } | null;
};
export const APPOINTMENT_COLUMNS = "id, contact_id, conversation_id, service_id, title, starts_at, ends_at, status, created_by, notes, contacts(id, name, phone)";

export type Review = {
  author: string;
  author_uri: string | null;
  photo: string | null;
  rating: number | null;
  text: string;
  when: string;
  published_at: string | null;
  uri: string | null;
};
export type StoreReviews = {
  store_id: string;
  place_name: string | null;
  rating: number | null;
  total: number | null;
  maps_url: string | null;
  reviews: Review[];
  fetched_at: string;
};

export type DashboardData = {
  new_leads: number;
  stages: Partial<Record<Stage, number>>;
  closed: number;
  closed_value_cents: number;
  open_value_cents: number;
  appointments: number;
  appointments_by_ai: number;
  upcoming: number;
  no_shows: number;
  conversations: number;
  ai_replies: number;
  needs_owner: number;
  daily: { d: string; n: number }[];
};

export type WhatsAppSession = {
  store_id: string;
  status: "disconnected" | "connecting" | "qr" | "connected";
  wanted: boolean;
  phone: string | null;
  qr: string | null;
  pair_phone?: string | null;
  pair_code?: string | null;
  last_error: string | null;
  updated_at: string;
};

export type LedgerRow = {
  id: number;
  delta: number;
  bucket: "monthly" | "extra";
  reason: "monthly_grant" | "monthly_expire" | "ai_reply" | "extra_pack" | "manual_adjust" | "refund";
  model: string | null;
  cost_usd: number;
  note: string | null;
  created_at: string;
};

export type Conversation = {
  id: string;
  channel: "whatsapp" | "site";
  status: "ai" | "human" | "closed";
  ai_replies: number;
  needs_owner: boolean;
  handoff_reason: string | null;
  summary: string | null;
  last_message_at: string;
  contacts: Contact | null;
};

export type Message = {
  id: string;
  author: "customer" | "ai" | "owner" | "system";
  body: string;
  created_at: string;
  send_status: "pending" | "sending" | "sent" | "failed" | null;
  error: string | null;
};

export function money(cents: number | null | undefined, currency: string | null | undefined, locale: string) {
  if (cents == null || !currency) return "—";
  return (cents / 100).toLocaleString(locale, { style: "currency", currency, maximumFractionDigits: cents % 100 ? 2 : 0 });
}

export function usd(value: number, locale: string) {
  return value.toLocaleString(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: value < 1 && value > 0 ? 4 : 2 });
}

export function num(n: number, locale: string) {
  return n.toLocaleString(locale);
}

// Datas "YYYY-MM-DD" do banco são datas do calendário: não converter para UTC.
export function day(dateOnly: string, locale: string) {
  const [y, m, d] = dateOnly.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, { day: "2-digit", month: "short" });
}

export function when(iso: string, locale: string) {
  return new Date(iso).toLocaleString(locale, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function errorText(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

// 5511987654321 -> (11) 98765-4321
export function phoneText(p: string) {
  if (p.startsWith("55") && (p.length === 12 || p.length === 13)) {
    const d = p.slice(2);
    return `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}`;
  }
  return `+${p}`;
}

// Iniciais do nome para o avatar (sem nome, só o número: "#").
export function initials(name: string) {
  const words = name.match(/\p{L}+/gu);
  if (!words) return "#";
  return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
}

// ---------- Fuso da loja ----------
// A agenda mostra e grava os horários no fuso da loja, mesmo se o navegador estiver em outro.

type ZParts = { y: number; m: number; d: number; h: number; min: number; wd: number };
const zfmt = new Map<string, Intl.DateTimeFormat>();
export function zoned(t: number | string | Date, timeZone: string): ZParts {
  let f = zfmt.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
    });
    zfmt.set(timeZone, f);
  }
  const p = f.formatToParts(new Date(t));
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? "";
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday"));
  return { y: +g("year"), m: +g("month"), d: +g("day"), h: +g("hour") % 24, min: +g("minute"), wd };
}

function offsetMs(t: number, timeZone: string) {
  const p = zoned(t, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Math.floor(t / 60_000) * 60_000;
}

// Data e hora no relógio da loja -> instante.
export function zonedToUtc(y: number, m: number, d: number, h: number, min: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const first = guess - offsetMs(guess, timeZone);
  return new Date(guess - offsetMs(first, timeZone));
}

const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export const hm = (h: number, min: number) => `${pad(h)}:${pad(min)}`;

// "2026-12-12" -> dia civil somado (sem fuso).
export function addDays(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
export const weekdayOf = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

// "sáb, 12 dez" para um dia civil.
export function dayLabel(date: string, locale: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(locale, { ...opts, timeZone: "UTC" });
}

export function timeIn(iso: string, timeZone: string) {
  const p = zoned(iso, timeZone);
  return hm(p.h, p.min);
}
export function dateIn(iso: string, timeZone: string) {
  const p = zoned(iso, timeZone);
  return ymd(p.y, p.m, p.d);
}

// Valor em dinheiro da loja (moeda do plano; sem plano, pelo idioma da loja).
export function storeCurrency(currency: string | null | undefined, storeLocale: string) {
  return currency ?? (storeLocale === "en" ? "USD" : "BRL");
}

// "45" ou "45,90" digitado -> centavos. Vazio -> null.
export function parseMoney(text: string): number | null {
  const clean = text.trim().replace(/[^0-9,.-]/g, "");
  if (!clean) return null;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
export function moneyInput(cents: number | null | undefined, locale: string) {
  if (cents == null) return "";
  return (cents / 100).toLocaleString(locale, { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2, useGrouping: false });
}

export const calendarFeedUrl = (token: string) => `${SUPABASE_URL}/functions/v1/calendar-feed?t=${token}`;
