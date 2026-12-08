import { createClient } from "@supabase/supabase-js";

// Chaves públicas: podem ficar no navegador. Quem protege os dados é o RLS do banco.
const url = import.meta.env.VITE_SUPABASE_URL ?? "https://dxisauluzrgspazywwya.supabase.co";
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_HUXG1tQwmN3zu5ERdL442Q_CZWjBzBf";

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true },
});

export const MODELS = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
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
};

export type WhatsAppSession = {
  store_id: string;
  status: "disconnected" | "connecting" | "qr" | "connected";
  wanted: boolean;
  phone: string | null;
  qr: string | null;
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
  contacts: { id: string; name: string | null; phone: string; ai_ignore: boolean } | null;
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
