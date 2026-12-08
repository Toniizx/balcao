// Agenda da loja no celular: um link secreto que o Google Agenda ou o app Calendário do iPhone assinam.
// Devolve os horários no formato iCalendar (.ics). Só leitura: quem tem o link vê a agenda, nada mais.
import { createClient } from "npm:@supabase/supabase-js@2";

function secretKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const keys = JSON.parse(raw) as Record<string, string>;
      const key = keys.default ?? Object.values(keys)[0];
      if (key) return key;
    } catch {
      // cai para a chave antiga
    }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("missing secret key");
  return legacy;
}

const DAY = 86_400_000;

// Texto dentro do .ics: barra, ponto e vírgula, vírgula e quebra de linha precisam de escape.
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// 20261212T140000Z
const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// Linhas com mais de 75 bytes são quebradas (regra do formato), sem cortar letras acentuadas no meio.
function fold(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

type Row = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: string;
  notes: string;
  created_by: string;
  created_at: string;
  contacts: { name: string | null; phone: string } | null;
  services: { name: string } | null;
};

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
  const token = new URL(req.url).searchParams.get("t") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) return new Response("not found", { status: 404 });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: store } = await db.from("stores").select("id, name, timezone, locale").eq("calendar_token", token).maybeSingle();
  if (!store) return new Response("not found", { status: 404 });

  const now = Date.now();
  const { data, error } = await db
    .from("appointments")
    .select("id, title, starts_at, ends_at, status, notes, created_by, created_at, contacts(name, phone), services(name)")
    .eq("store_id", store.id)
    .in("status", ["marcado", "concluido"])
    .gte("starts_at", new Date(now - 60 * DAY).toISOString())
    .lte("starts_at", new Date(now + 365 * DAY).toISOString())
    .order("starts_at")
    .limit(3000);
  if (error) return new Response("error", { status: 500 });

  const en = store.locale === "en";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Balcao//Agenda//PT",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(`${store.name} · Balcão`)}`,
    `X-WR-TIMEZONE:${store.timezone}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    "X-PUBLISHED-TTL:PT15M",
  ];
  const dtstamp = stamp(new Date(now).toISOString());
  for (const a of (data ?? []) as unknown as Row[]) {
    const info: string[] = [];
    if (a.contacts) {
      info.push(`${en ? "Customer" : "Cliente"}: ${a.contacts.name ?? "—"}`);
      info.push(`WhatsApp: +${a.contacts.phone} (https://wa.me/${a.contacts.phone})`);
    }
    if (a.services) info.push(`${en ? "Service" : "Serviço"}: ${a.services.name}`);
    if (a.created_by === "ia") info.push(en ? "Booked by the AI attendant" : "Marcado pela IA");
    if (a.notes) info.push(a.notes);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${a.id}@balcao`,
      `DTSTAMP:${dtstamp}`,
      `CREATED:${stamp(a.created_at)}`,
      `DTSTART:${stamp(a.starts_at)}`,
      `DTEND:${stamp(a.ends_at)}`,
      `SUMMARY:${esc(a.title)}`,
      `DESCRIPTION:${esc(info.join("\n"))}`,
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  const body = lines.map(fold).join("\r\n") + "\r\n";
  return new Response(req.method === "HEAD" ? null : body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="agenda.ics"',
      "Cache-Control": "private, max-age=300",
    },
  });
});
