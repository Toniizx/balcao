// Regras puras (sem rede nem banco), fáceis de testar.

export type Author = "customer" | "ai" | "owner" | "system";
export type ConvStatus = "ai" | "human" | "closed";

// ---------- Conteúdo das mensagens ----------

export type ContentKind =
  | "text" | "image" | "video" | "audio" | "document" | "sticker"
  | "location" | "contact" | "ignore";

export type Described = { kind: ContentKind; body: string };

// Recebe a mensagem já "desembrulhada" (normalizeMessageContent do Baileys).
// Usa um tipo mínimo para não depender do protobuf aqui.
export type MinimalContent = {
  conversation?: string | null;
  extendedTextMessage?: { text?: string | null } | null;
  imageMessage?: { caption?: string | null } | null;
  videoMessage?: { caption?: string | null } | null;
  audioMessage?: object | null;
  documentMessage?: { fileName?: string | null; caption?: string | null } | null;
  documentWithCaptionMessage?: { message?: MinimalContent | null } | null;
  stickerMessage?: object | null;
  locationMessage?: { name?: string | null; address?: string | null } | null;
  liveLocationMessage?: object | null;
  contactMessage?: { displayName?: string | null } | null;
  contactsArrayMessage?: object | null;
  buttonsResponseMessage?: { selectedDisplayText?: string | null } | null;
  listResponseMessage?: { title?: string | null } | null;
  templateButtonReplyMessage?: { selectedDisplayText?: string | null } | null;
};

const clean = (s: string | null | undefined) => (s ?? "").trim();

export function describeContent(content: MinimalContent | null | undefined): Described {
  if (!content) return { kind: "ignore", body: "" };
  const text = clean(content.conversation) || clean(content.extendedTextMessage?.text);
  if (text) return { kind: "text", body: text };
  const choice =
    clean(content.buttonsResponseMessage?.selectedDisplayText) ||
    clean(content.listResponseMessage?.title) ||
    clean(content.templateButtonReplyMessage?.selectedDisplayText);
  if (choice) return { kind: "text", body: choice };
  if (content.imageMessage) {
    const cap = clean(content.imageMessage.caption);
    return { kind: "image", body: cap ? `[Foto] ${cap}` : "[Foto sem legenda]" };
  }
  if (content.videoMessage) {
    const cap = clean(content.videoMessage.caption);
    return { kind: "video", body: cap ? `[Vídeo] ${cap}` : "[Vídeo sem legenda]" };
  }
  if (content.audioMessage) return { kind: "audio", body: "[Áudio]" };
  const doc = content.documentMessage ?? content.documentWithCaptionMessage?.message?.documentMessage;
  if (doc) {
    const name = clean(doc.fileName);
    const cap = clean(doc.caption);
    return { kind: "document", body: `[Documento${name ? `: ${name}` : ""}]${cap ? ` ${cap}` : ""}` };
  }
  if (content.stickerMessage) return { kind: "sticker", body: "[Figurinha]" };
  if (content.locationMessage || content.liveLocationMessage) {
    const place = clean(content.locationMessage?.name) || clean(content.locationMessage?.address);
    return { kind: "location", body: `[Localização]${place ? ` ${place}` : ""}` };
  }
  if (content.contactMessage || content.contactsArrayMessage) {
    const name = clean(content.contactMessage?.displayName);
    return { kind: "contact", body: `[Contato]${name ? ` ${name}` : ""}` };
  }
  return { kind: "ignore", body: "" };
}

// Figurinha sozinha não precisa de resposta.
export const kindWantsReply = (kind: ContentKind) => kind !== "sticker" && kind !== "ignore";

// ---------- Descadastro ----------

const OPT_OUT = /^\s*(sair|parar|pare|stop|cancelar|descadastrar|remover)\s*[.!]*\s*$/i;
export const isOptOut = (text: string) => OPT_OUT.test(text);

// ---------- Ritmo humano ----------

// Tempo "digitando..." antes de enviar: cresce com o tamanho, entre 1,5 e 9 segundos.
export function typingDelayMs(text: string): number {
  return Math.round(Math.min(9000, Math.max(1500, 1200 + text.length * 35)));
}

// ---------- Custo da IA ----------

// Dólares por milhão de tokens. cacheWrite = 1,25x a entrada (cache de 5 minutos).
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  // Modelos que podem atender quando o principal recusa (fallback do servidor da Anthropic).
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export function costUsd(model: string, usage: Usage, fallbackModel?: string): number {
  const p = PRICES[model] ?? (fallbackModel ? PRICES[fallbackModel] : undefined) ?? PRICES["claude-opus-5-5"];
  const total =
    (usage.input * p.input + usage.output * p.output + usage.cacheRead * p.cacheRead + usage.cacheWrite * p.cacheWrite) /
    1_000_000;
  return Math.round(total * 1_000_000) / 1_000_000;
}

// ---------- Falhas da IA ----------

// "no_balance": acabou o saldo da conta da Anthropic. "bad_key": chave errada ou sem permissão.
// "unavailable": qualquer outra falha (API fora do ar, sobrecarga...), que costuma passar sozinha.
export type AiProblem = "no_balance" | "bad_key" | "unavailable";

export function classifyAiError(err: unknown): AiProblem {
  const e = (err ?? {}) as { status?: unknown; type?: unknown; error?: { error?: { type?: unknown } }; message?: unknown };
  const status = typeof e.status === "number" ? e.status : null;
  const type = typeof e.type === "string" ? e.type : typeof e.error?.error?.type === "string" ? e.error.error.type : "";
  const message = typeof e.message === "string" ? e.message : "";
  if (status === 402 || type === "billing_error" || /credit balance/i.test(message)) return "no_balance";
  if (status === 401 || status === 403 || type === "authentication_error" || type === "permission_error") return "bad_key";
  return "unavailable";
}

// ---------- Histórico para a IA ----------

// send_status null numa mensagem "system" = registro interno (ex.: horário marcado), o cliente não recebeu.
export type HistoryRow = { author: Author; body: string; created_at: string; send_status?: string | null };
export type Turn = { role: "user" | "assistant"; content: string };

// Data e hora no fuso da loja, ex.: "sáb 07/12 14:32".
export function stamp(iso: string, timeZone: string, locale: string): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = get("weekday").replace(".", "").toLowerCase();
  return `${weekday} ${get("day")}/${get("month")} ${get("hour")}:${get("minute")}`;
}

// Cliente vira "user"; IA, dono e avisos automáticos viram "assistant" (falam pela loja).
// Mensagens seguidas do mesmo lado são juntadas. O texto é sempre igual para a mesma
// conversa, então o cache da Anthropic aproveita o começo da conversa entre uma resposta e outra.
const LABELS = {
  "pt-BR": { owner: "[Dono]", notice: "[Aviso automático]", event: "[Agenda da loja]", start: "[Início da conversa]" },
  en: { owner: "[Owner]", notice: "[Automatic notice]", event: "[Store calendar]", start: "[Conversation start]" },
};

export function buildHistory(rows: HistoryRow[], timeZone: string, locale: string): Turn[] {
  const L = locale === "en" ? LABELS.en : LABELS["pt-BR"];
  const turns: Turn[] = [];
  for (const row of rows) {
    const role = row.author === "customer" ? "user" : "assistant";
    let text: string;
    if (row.author === "customer") text = `[${stamp(row.created_at, timeZone, locale)}] ${row.body}`;
    else if (row.author === "owner") text = `${L.owner} ${row.body}`;
    else if (row.author === "system") text = `${row.send_status === null ? L.event : L.notice} ${row.body}`;
    else text = row.body;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content += `\n${text}`;
    else turns.push({ role, content: text });
  }
  // A API pede que a conversa comece pelo cliente.
  if (turns[0]?.role === "assistant") turns.unshift({ role: "user", content: L.start });
  return turns;
}

// Tira marcadores que a IA possa ter copiado do histórico e limita o tamanho.
export function cleanReply(text: string): string {
  let out = text.trim();
  while (/^\[[^\]\n]{1,40}\]\s*/.test(out)) out = out.replace(/^\[[^\]\n]{1,40}\]\s*/, "");
  return out.slice(0, 1500).trim();
}

// ---------- Quando a IA responde ----------

export type DecisionInput = {
  storeStatus: string;
  aiEnabled: boolean;
  planHasAttendant: boolean;
  apiKeyConfigured: boolean;
  waConnected: boolean;
  convStatus: ConvStatus;
  contactIgnored: boolean;
  aiReplies: number;
  maxReplies: number;
  credits: number;
  lastAuthor: Author | undefined;
  lastMessageAgeMinutes: number;
  maxAgeMinutes: number;
  customerMsgsLast2Min: number;
  floodLimit: number;
  storeRepliesLastMinute: number;
  storeRepliesPerMinute: number;
};

export type Decision =
  | { action: "reply" }
  | { action: "skip"; reason: string }
  | { action: "handoff"; reason: string };

export function decideAi(i: DecisionInput): Decision {
  if (i.lastAuthor !== "customer") return { action: "skip", reason: "last_message_not_customer" };
  if (!i.waConnected) return { action: "skip", reason: "whatsapp_disconnected" };
  if (i.storeStatus !== "active") return { action: "skip", reason: "store_not_active" };
  if (i.contactIgnored) return { action: "skip", reason: "contact_ignored" };
  if (i.convStatus !== "ai") return { action: "skip", reason: "owner_handling" };
  if (!i.aiEnabled || !i.planHasAttendant) return { action: "skip", reason: "ai_off" };
  if (i.lastMessageAgeMinutes > i.maxAgeMinutes) return { action: "skip", reason: "too_old" };
  if (!i.apiKeyConfigured) return { action: "handoff", reason: "IA sem chave configurada no servidor" };
  if (i.customerMsgsLast2Min > i.floodLimit) return { action: "handoff", reason: "Muitas mensagens seguidas (possível robô)" };
  if (i.aiReplies >= i.maxReplies) return { action: "handoff", reason: "Conversa chegou no limite de respostas da IA" };
  if (i.credits <= 0) return { action: "handoff", reason: "Créditos acabaram" };
  if (i.storeRepliesLastMinute >= i.storeRepliesPerMinute) return { action: "handoff", reason: "Muitas conversas ao mesmo tempo" };
  return { action: "reply" };
}

// A IA volta a atender depois que o dono ficou quieto por um tempo.
export function ownerQuietExpired(lastOwnerAt: string | null, now: Date, hours: number): boolean {
  if (!lastOwnerAt) return false;
  return now.getTime() - new Date(lastOwnerAt).getTime() > hours * 3_600_000;
}

export function isConversationIdle(lastMessageAt: string, now: Date, hours: number): boolean {
  return now.getTime() - new Date(lastMessageAt).getTime() > hours * 3_600_000;
}

// ---------- Telefones ----------

export const digitsOf = (s: string) => s.replace(/\D/g, "");

// "user@server" ou "user:device@server" -> "user"
export function jidUser(jid: string): string {
  return jid.split("@")[0].split(":")[0];
}

// Número digitado pelo dono -> número com código do país.
export function normalizePhone(raw: string, locale: string): string | null {
  const d = digitsOf(raw);
  if (d.length < 8) return null;
  if (locale === "pt-BR" && (d.length === 10 || d.length === 11)) return `55${d}`;
  return d;
}

// ---------- Chamadas ----------

// Decide se o fim de uma ligação foi uma chamada perdida.
// timeout = tocou até cair; reject = recusada; terminate sem "accept" e curta = desligou antes de atender.
export function isMissedCall(status: string, accepted: boolean, msSinceOffer: number): boolean {
  if (accepted) return false;
  if (status === "timeout" || status === "reject") return true;
  if (status === "terminate") return msSinceOffer < 40_000;
  return false;
}

// ---------- Limite por minuto ----------

export class SlidingWindow {
  private hits: number[] = [];
  constructor(private windowMs: number) {}
  count(now = Date.now()): number {
    this.hits = this.hits.filter((t) => now - t < this.windowMs);
    return this.hits.length;
  }
  add(now = Date.now()) {
    this.hits.push(now);
  }
}
