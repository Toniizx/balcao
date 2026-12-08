// Agenda: contas de horário livre no fuso da loja. Sem rede nem banco, fácil de testar.

// Dia da semana ("0" = domingo) -> faixas de atendimento ["HH:MM", "HH:MM"] no horário local da loja.
export type Hours = Record<string, [string, string][]>;
export type BookingRules = { hours: Hours; slotMin: number; noticeMin: number; daysAhead: number; timeZone: string };
export type Busy = { start: number; end: number };
// start já está no "grid" (09:00, 09:30...); o serviço precisa terminar até end. gridFrom = início da faixa.
export type FreeWindow = { start: number; end: number; gridFrom: number };
export type FreeDay = { date: string; weekday: number; windows: FreeWindow[] };

const MIN = 60_000;

type Parts = { y: number; m: number; d: number; h: number; min: number; s: number };

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(t: number, timeZone: string): Parts {
  let fmt = fmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    fmtCache.set(timeZone, fmt);
  }
  const p = fmt.formatToParts(new Date(t));
  const g = (k: string) => Number(p.find((x) => x.type === k)?.value ?? 0);
  return { y: g("year"), m: g("month"), d: g("day"), h: g("hour") % 24, min: g("minute"), s: g("second") };
}

// Quanto o fuso está à frente do UTC naquele instante (São Paulo: -3h).
export function offsetMs(t: number, timeZone: string): number {
  const p = parts(t, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(t / 1000) * 1000;
}

// Data e hora no relógio da loja -> instante (ms). Lida com horário de verão.
export function localToUtc(y: number, m: number, d: number, h: number, min: number, timeZone: string): number {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const first = guess - offsetMs(guess, timeZone);
  return guess - offsetMs(first, timeZone);
}

export function localDate(t: number, timeZone: string) {
  const p = parts(t, timeZone);
  return { y: p.y, m: p.m, d: p.d, h: p.h, min: p.min };
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

// "2026-12-12 11:00" (hora da loja) -> instante. null se o texto não for uma data válida.
export function parseLocal(text: string, timeZone: string): number | null {
  const r = /^\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})\s*$/.exec(text);
  if (!r) return null;
  const [y, m, d, h, min] = r.slice(1).map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || min > 59) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1) return null; // 31/02 etc.
  return localToUtc(y, m, d, h, min, timeZone);
}

// Tira os pedaços ocupados de um intervalo.
function subtract(from: number, to: number, busy: Busy[]): [number, number][] {
  const out: [number, number][] = [];
  let cur = from;
  for (const b of busy) {
    if (b.end <= cur || b.start >= to) continue;
    if (b.start > cur) out.push([cur, Math.min(b.start, to)]);
    cur = Math.max(cur, b.end);
    if (cur >= to) break;
  }
  if (cur < to) out.push([cur, to]);
  return out;
}

// Janelas livres de hoje até daysAhead dias, já descontando os horários marcados e a antecedência mínima.
// minLenMin: janela menor que isso não serve para nenhum serviço e fica de fora.
export function freeDays(rules: BookingRules, busy: Busy[], now: number, minLenMin: number): FreeDay[] {
  const slot = Math.max(5, rules.slotMin) * MIN;
  const earliest = now + rules.noticeMin * MIN;
  const sorted = [...busy].sort((a, b) => a.start - b.start);
  const today = localDate(now, rules.timeZone);
  const days: FreeDay[] = [];
  for (let i = 0; i < rules.daysAhead; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth() + 1;
    const d = day.getUTCDate();
    const weekday = day.getUTCDay();
    const windows: FreeWindow[] = [];
    for (const [a, b] of rules.hours[String(weekday)] ?? []) {
      const [ah, am] = a.split(":").map(Number);
      const [bh, bm] = b.split(":").map(Number);
      const gridFrom = localToUtc(y, m, d, ah, am, rules.timeZone);
      const rangeEnd =
        bh === 24 ? localToUtc(y, m, d + 1, 0, 0, rules.timeZone) : localToUtc(y, m, d, bh, bm, rules.timeZone);
      for (const [s, e] of subtract(Math.max(gridFrom, earliest), rangeEnd, sorted)) {
        const start = gridFrom + Math.ceil((s - gridFrom) / slot) * slot;
        if (start + minLenMin * MIN <= e) windows.push({ start, end: e, gridFrom });
      }
    }
    if (windows.length) days.push({ date: isoDate(y, m, d), weekday, windows });
  }
  return days;
}

// O horário pedido cabe na agenda?
export function fits(rules: BookingRules, busy: Busy[], now: number, start: number, durationMin: number): boolean {
  const slot = Math.max(5, rules.slotMin) * MIN;
  for (const day of freeDays(rules, busy, now, durationMin)) {
    for (const w of day.windows) {
      if (start >= w.start && start + durationMin * MIN <= w.end && (start - w.gridFrom) % slot === 0) return true;
    }
  }
  return false;
}

// Até n horários livres perto do pedido, em ordem.
export function suggest(rules: BookingRules, busy: Busy[], now: number, durationMin: number, near: number, n = 3): number[] {
  const slot = Math.max(5, rules.slotMin) * MIN;
  const all: number[] = [];
  for (const day of freeDays(rules, busy, now, durationMin)) {
    for (const w of day.windows) {
      for (let t = w.start; t + durationMin * MIN <= w.end; t += slot) all.push(t);
    }
  }
  return all
    .sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b)
    .slice(0, n)
    .sort((a, b) => a - b);
}

// ---------- Textos ----------

function weekdayShort(t: number, timeZone: string, locale: string) {
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "pt-BR", { timeZone, weekday: "short" })
    .format(new Date(t))
    .replace(".", "")
    .toLowerCase();
}

export function hhmm(t: number, timeZone: string) {
  const p = localDate(t, timeZone);
  return `${pad(p.h)}:${pad(p.min)}`;
}

// "sáb 12/12 11:00" (pt) ou "Sat 12/12 11:00" no padrão do app. Em inglês, mês/dia.
export function whenShort(t: number, timeZone: string, locale: string) {
  const p = localDate(t, timeZone);
  const wd = weekdayShort(t, timeZone, locale);
  if (locale === "en") return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${pad(p.m)}/${pad(p.d)} ${hhmm(t, timeZone)}`;
  return `${wd} ${pad(p.d)}/${pad(p.m)} ${hhmm(t, timeZone)}`;
}

// "hoje às 15:00", "amanhã às 09:30" ou "sáb 12/12 às 11:00".
export function whenFriendly(t: number, now: number, timeZone: string, locale: string) {
  const a = localDate(t, timeZone);
  const b = localDate(now, timeZone);
  const days = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d)) / 86_400_000);
  const time = hhmm(t, timeZone);
  if (locale === "en") {
    if (days === 0) return `today at ${time}`;
    if (days === 1) return `tomorrow at ${time}`;
    return `${whenShort(t, timeZone, locale).replace(/ \d\d:\d\d$/, "")} at ${time}`;
  }
  if (days === 0) return `hoje às ${time}`;
  if (days === 1) return `amanhã às ${time}`;
  return `${whenShort(t, timeZone, locale).replace(/ \d\d:\d\d$/, "")} às ${time}`;
}

// Lista para a IA: "sáb 12/12 (2026-12-12): 09:00–11:30, 14:00–18:00".
export function describeFreeDays(days: FreeDay[], timeZone: string, locale: string): string {
  if (!days.length) return locale === "en" ? "(no free times in the coming days)" : "(nenhum horário livre nos próximos dias)";
  return days
    .map((day) => {
      const label = whenShort(day.windows[0].start, timeZone, locale).replace(/ \d\d:\d\d$/, "");
      const ranges = day.windows.map((w) => `${hhmm(w.start, timeZone)}–${hhmm(w.end, timeZone)}`).join(", ");
      return `${label} (${day.date}): ${ranges}`;
    })
    .join("\n");
}

// Acha o serviço pelo nome que a IA escreveu (sem ligar para maiúsculas e acentos).
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export function matchService<T extends { name: string }>(services: T[], name: string): T | null {
  const want = fold(name);
  if (!want) return services.length === 1 ? services[0] : null;
  return (
    services.find((s) => fold(s.name) === want) ??
    services.find((s) => fold(s.name).includes(want) || want.includes(fold(s.name))) ??
    null
  );
}

// Preenche {nome}, {quando}, {servico} e {link} nas mensagens automáticas.
export function fillTemplate(template: string, vars: { nome?: string | null; quando?: string; servico?: string; link?: string }, locale: string) {
  const first = (vars.nome ?? "").trim().split(/\s+/)[0] ?? "";
  return template
    .replaceAll("{nome}", first || (locale === "en" ? "there" : "tudo bem"))
    .replaceAll("{quando}", vars.quando ?? "")
    .replaceAll("{servico}", vars.servico ?? "")
    .replaceAll("{link}", vars.link ?? "")
    .trim();
}

// Mensagens automáticas só saem em horário comercial (8h às 21h no fuso da loja).
export function politeHour(now: number, timeZone: string) {
  const h = localDate(now, timeZone).h;
  return h >= 8 && h < 21;
}
