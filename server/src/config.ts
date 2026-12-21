// Configuração lida do ambiente (.env). Os números têm valores padrão pensados para
// parecer atendimento humano e proteger o número da loja.

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta a variável ${name} no arquivo .env`);
  return value;
}

function number(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} precisa ser um número`);
  return value;
}

export const config = {
  supabaseUrl: required("SUPABASE_URL"),
  supabaseKey: required("SUPABASE_SECRET_KEY"),
  hasAnthropicKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  logLevel: process.env.LOG_LEVEL ?? "info",

  // Espera o cliente terminar de mandar várias mensagens seguidas antes de responder.
  replyDebounceMs: number("REPLY_DEBOUNCE_MS", 7000),
  // Mensagens mais velhas que isso (ex.: servidor ficou fora do ar) não recebem resposta da IA.
  maxReplyAgeMinutes: number("MAX_REPLY_AGE_MINUTES", 120),
  // Depois que o dono responde pelo celular, a IA fica quieta nessa conversa por este tempo.
  ownerQuietHours: number("OWNER_QUIET_HOURS", 12),
  // Conversa parada por este tempo vira uma conversa nova na próxima mensagem.
  conversationIdleHours: number("CONVERSATION_IDLE_HOURS", 24),
  // Limite de respostas da IA por loja por minuto (protege contra robôs e loops).
  storeRepliesPerMinute: number("STORE_REPLIES_PER_MINUTE", 20),
  // Cliente que manda mais que isso em 2 minutos é tratado como robô/spam e vai para o dono.
  floodMessagesPer2Min: number("FLOOD_MESSAGES_PER_2MIN", 15),
  // Mensagem de chamada perdida: no máximo uma por contato nesse intervalo.
  missedCallCooldownHours: number("MISSED_CALL_COOLDOWN_HOURS", 6),
  // QR Codes mostrados antes de desistir (cada um dura uns 20 segundos).
  maxQrCodes: number("MAX_QR_CODES", 12),
  // Quantas mensagens da conversa a IA lê.
  historyMessages: number("HISTORY_MESSAGES", 30),
};

export const SERVER_VERSION = "0.3.2";
