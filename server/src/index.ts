import pino from "pino";
import { sendReactivations, sendReminders, sendReviewRequests } from "./automations.js";
import { Brain } from "./brain.js";
import { config, SERVER_VERSION } from "./config.js";
import { db } from "./db.js";
import { aiHealth } from "./health.js";
import { SessionManager } from "./whatsapp.js";

const log = pino({ level: config.logLevel });

let manager: SessionManager;
const brain = new Brain(log, () => manager);
manager = new SessionManager(log, { onMessage: brain.onMessage, onCalls: brain.onCalls });

// Repete uma tarefa sem sobrepor execuções e sem derrubar o servidor se der erro.
function every(ms: number, name: string, task: () => Promise<void>) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await task();
    } catch (err) {
      log.error({ err }, `falha em ${name}`);
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(tick, ms);
}

async function heartbeat() {
  const { error } = await db.from("server_heartbeat").upsert({
    id: true,
    last_seen: new Date().toISOString(),
    version: SERVER_VERSION,
    sessions: manager.connectedCount(),
    ai_error: aiHealth.current()?.code ?? null,
    ai_error_at: aiHealth.current()?.at ?? null,
  });
  if (error) throw error;
}

async function main() {
  log.info({ version: SERVER_VERSION }, "Balcão: servidor do WhatsApp iniciando");
  if (!config.hasAnthropicKey) log.warn("ANTHROPIC_API_KEY não configurada: a IA não vai responder, as conversas vão para o dono");

  await brain.markInterruptedSends();
  const timers = [
    every(5_000, "sessões", () => manager.reconcile()),
    every(2_000, "envio do dono", () => brain.processOutbox()),
    every(30_000, "heartbeat", heartbeat),
    every(60_000, "lembretes", () => sendReminders(manager, log)),
    every(60_000, "pedidos de avaliação", () => sendReviewRequests(manager, log)),
    every(60_000, "reativação", () => sendReactivations(manager, log)),
  ];

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    log.info({ signal }, "desligando");
    timers.forEach(clearInterval);
    await manager.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (err) => log.error({ err }, "erro não tratado"));
}

main().catch((err) => {
  log.fatal({ err }, "não deu para iniciar");
  process.exit(1);
});
