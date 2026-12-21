import makeWASocket, {
  Browsers,
  proto,
  DisconnectReason,
  generateMessageIDV2,
  jidDecode,
  makeCacheableSignalKeyStore,
  type WACallEvent,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
} from "baileys";
import QRCode from "qrcode";
import type { Logger } from "pino";
import { useDatabaseAuthState } from "./authState.js";
import { config } from "./config.js";
import { db, setSession } from "./db.js";
import { typingDelayMs } from "./rules.js";

const SKIPPED_HISTORY: number[] = [
  proto.HistorySync.HistorySyncType.RECENT,
  proto.HistorySync.HistorySyncType.FULL,
  proto.HistorySync.HistorySyncType.ON_DEMAND,
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Handlers = {
  onMessage: (session: StoreSession, msg: WAMessage) => Promise<void>;
  onCalls: (session: StoreSession, calls: WACallEvent[]) => Promise<void>;
};

// Uma conexão de WhatsApp de uma loja.
export class StoreSession {
  sock: WASocket | null = null;
  connected = false;
  private stopping = false;
  private retries = 0;
  private qrCount = 0;
  private opened = false;
  // Número para o qual já pedimos o código de conexão nesta tentativa.
  private pairedFor: string | null = null;
  private auth: Awaited<ReturnType<typeof useDatabaseAuthState>> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private inbox: Promise<void> = Promise.resolve();
  // Ids das mensagens que o próprio servidor enviou (para não confundir com o dono digitando no celular).
  private sentIds = new Set<string>();
  // Última mensagem do cliente por conversa, para marcar como lida quando a IA responde.
  readonly lastCustomerKeys = new Map<string, WAMessageKey>();

  constructor(
    readonly storeId: string,
    private log: Logger,
    private handlers: Handlers,
    private onEnded: (storeId: string) => void,
  ) {}

  get phone(): string | null {
    const id = this.sock?.user?.id;
    return id ? (jidDecode(id)?.user ?? null) : null;
  }

  isOwnSend(id: string | null | undefined) {
    return !!id && this.sentIds.has(id);
  }

  private remember(id: string) {
    this.sentIds.add(id);
    if (this.sentIds.size > 5000) {
      const first = this.sentIds.values().next().value;
      if (first) this.sentIds.delete(first);
    }
  }

  async start() {
    this.stopping = false;
    this.auth ??= await useDatabaseAuthState(this.storeId);
    const { state, saveCreds } = this.auth;
    const waLog = this.log.child({ module: "baileys" });
    waLog.level = config.logLevel === "debug" ? "info" : "warn";

    const sock = makeWASocket({
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, waLog) },
      logger: waLog,
      // Aparece no celular como o WhatsApp Desktop de um Mac, que o WhatsApp reconhece sem estranhar.
      browser: Browsers.macOS("Desktop"),
      // false: o celular do dono continua recebendo as notificações normalmente.
      markOnlineOnConnect: false,
      syncFullHistory: false,
      // Recebe só os pacotes pequenos do histórico: eles trazem o mapa de números (LID) que o
      // WhatsApp precisa para a conexão ficar estável. O histórico de conversas antigas fica de fora.
      shouldSyncHistoryMessage: ({ syncType }) => !SKIPPED_HISTORY.includes(syncType ?? -1),
      getMessage: async () => undefined,
    });
    this.sock = sock;

    sock.ev.on("creds.update", () => {
      saveCreds().catch((err) => this.log.error({ err }, "falha ao salvar login"));
    });

    sock.ev.on("connection.update", (update) => {
      void this.onConnectionUpdate(sock, update).catch((err) => this.log.error({ err }, "erro na conexão"));
    });

    sock.ev.on("messages.upsert", ({ messages, type }) => {
      if (type !== "notify") return;
      for (const msg of messages) {
        // Uma de cada vez por loja: duas mensagens seguidas de um cliente novo não abrem duas conversas.
        this.inbox = this.inbox
          .then(() => this.handlers.onMessage(this, msg))
          .catch((err) => this.log.error({ err }, "erro ao tratar mensagem"));
      }
    });

    sock.ev.on("call", (calls) => {
      this.handlers.onCalls(this, calls).catch((err) => this.log.error({ err }, "erro ao tratar chamada"));
    });
  }

  private async onConnectionUpdate(sock: WASocket, update: Partial<import("baileys").ConnectionState>) {
    if (sock !== this.sock) return;
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      this.qrCount++;
      if (this.qrCount > config.maxQrCodes) {
        this.log.info("ninguém leu o QR Code a tempo");
        await this.endWith("qr_timeout", true);
        return;
      }
      // Conectar pelo número: pede um código de 8 letras ao WhatsApp, em vez de mostrar o QR Code.
      const { data: row } = await db.from("whatsapp_sessions").select("pair_phone").eq("store_id", this.storeId).maybeSingle();
      const pairPhone = (row as { pair_phone: string | null } | null)?.pair_phone ?? null;
      if (pairPhone) {
        if (this.pairedFor !== pairPhone && !sock.authState.creds.registered) {
          this.pairedFor = pairPhone;
          try {
            const code = await sock.requestPairingCode(pairPhone);
            this.log.info("código de conexão gerado");
            await setSession(this.storeId, { status: "qr", qr: null, pair_code: code, last_error: null });
          } catch (err) {
            this.log.error({ err }, "falha ao pedir código de conexão");
            await this.endWith("pair_failed", true);
          }
        }
        return;
      }
      const image = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
      await setSession(this.storeId, { status: "qr", qr: image, pair_code: null, last_error: null });
    }

    if (connection === "open") {
      this.connected = true;
      this.opened = true;
      this.qrCount = 0;
      this.retries = 0;
      this.log.info({ phone: this.phone }, "WhatsApp conectado");
      await setSession(this.storeId, { status: "connected", qr: null, pair_code: null, phone: this.phone, last_error: null });
    }

    if (connection === "close") {
      this.connected = false;
      if (this.stopping) return;
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      this.log.warn({ code }, "conexão fechou");

      if (code === DisconnectReason.loggedOut) {
        // O dono tirou o aparelho no celular (ou o WhatsApp derrubou a sessão).
        await this.endWith("logged_out", true);
        return;
      }
      if (code === DisconnectReason.connectionReplaced) {
        // Outro servidor abriu a mesma sessão. Não brigar com ele.
        await this.endWith("replaced", false);
        return;
      }
      if (code === DisconnectReason.forbidden) {
        await this.endWith("forbidden", true);
        return;
      }
      if (!this.opened && this.qrCount > 0 && code === DisconnectReason.timedOut) {
        await this.endWith("qr_timeout", true);
        return;
      }
      // Qualquer outra queda: tenta de novo, esperando cada vez mais (até 1 minuto).
      const wait = code === DisconnectReason.restartRequired ? 500 : Math.min(60_000, 2000 * 2 ** this.retries);
      this.retries++;
      await setSession(this.storeId, { status: "connecting" });
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (!this.stopping) this.start().catch((err) => this.log.error({ err }, "falha ao reconectar"));
      }, wait);
    }
  }

  // Para de vez e mostra o motivo no app. O banco é atualizado antes, para o
  // gerenciador não religar a sessão no meio do caminho.
  private async endWith(reason: string, wipe: boolean) {
    this.stopping = true;
    await setSession(this.storeId, { status: "disconnected", qr: null, pair_code: null, wanted: false, last_error: reason });
    await this.stop({ logout: false, wipe });
  }

  // logout: tira o aparelho da lista do celular. wipe: apaga o login salvo no banco.
  async stop({ logout, wipe }: { logout: boolean; wipe: boolean }) {
    this.stopping = true;
    this.connected = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const sock = this.sock;
    this.sock = null;
    if (sock) {
      try {
        if (logout) await sock.logout();
        else await sock.end(undefined);
      } catch (err) {
        this.log.warn({ err }, "erro ao fechar conexão");
      }
    }
    if (this.auth) {
      if (wipe) await this.auth.removeAll().catch((err) => this.log.error({ err }, "falha ao apagar login"));
      await this.auth.flush();
    }
    if (wipe) this.auth = null;
    this.onEnded(this.storeId);
  }

  // Envia texto. Com typing, mostra "digitando..." por um tempo parecido com o de uma pessoa.
  async send(jid: string, text: string, opts: { typing?: boolean; markRead?: WAMessageKey[] } = {}): Promise<string> {
    const sock = this.sock;
    if (!sock || !this.connected) throw new Error("whatsapp_disconnected");
    if (opts.markRead?.length) await sock.readMessages(opts.markRead).catch(() => undefined);
    if (opts.typing) {
      await sock.sendPresenceUpdate("composing", jid).catch(() => undefined);
      await sleep(typingDelayMs(text));
      await sock.sendPresenceUpdate("paused", jid).catch(() => undefined);
    }
    const id = generateMessageIDV2(sock.user?.id);
    this.remember(id);
    await sock.sendMessage(jid, { text }, { messageId: id });
    return id;
  }

  // Descobre o endereço certo de um número no WhatsApp (resolve o 9º dígito dos celulares do Brasil).
  async resolveJid(phoneDigits: string): Promise<string | null> {
    const sock = this.sock;
    if (!sock) return null;
    const res = await sock.onWhatsApp(phoneDigits).catch(() => undefined);
    const hit = res?.find((r) => r.exists);
    return hit?.jid ?? null;
  }
}

// Liga e desliga as conexões conforme o que está no banco (whatsapp_sessions.wanted).
export class SessionManager {
  readonly sessions = new Map<string, StoreSession>();
  private busy = false;

  constructor(private log: Logger, private handlers: Handlers) {}

  get(storeId: string) {
    return this.sessions.get(storeId);
  }

  connectedCount() {
    let n = 0;
    for (const s of this.sessions.values()) if (s.connected) n++;
    return n;
  }

  async reconcile() {
    if (this.busy) return;
    this.busy = true;
    try {
      const { data, error } = await db.from("whatsapp_sessions").select("store_id, wanted, status, stores(status)");
      if (error) throw error;
      const rows = data as unknown as { store_id: string; wanted: boolean; status: string; stores: { status: string } | null }[];
      for (const row of rows) {
        const running = this.sessions.get(row.store_id);
        const shouldRun = row.wanted && row.stores?.status !== "canceled";
        if (shouldRun && !running) {
          const session = new StoreSession(row.store_id, this.log.child({ store: row.store_id }), this.handlers, (id) => {
            if (this.sessions.get(id) === session) this.sessions.delete(id);
          });
          this.sessions.set(row.store_id, session);
          await setSession(row.store_id, { status: "connecting", last_error: null });
          session.start().catch(async (err) => {
            this.log.error({ err, store: row.store_id }, "falha ao iniciar WhatsApp");
            this.sessions.delete(row.store_id);
            await setSession(row.store_id, { status: "disconnected", last_error: "start_failed" }).catch(() => undefined);
          });
        } else if (!shouldRun && running) {
          // Desconectar pelo app = sair de verdade (o aparelho some da lista do celular).
          await running.stop({ logout: true, wipe: true });
          await setSession(row.store_id, { status: "disconnected", qr: null, phone: null });
        } else if (!shouldRun && !running && row.status !== "disconnected") {
          await setSession(row.store_id, { status: "disconnected", qr: null });
        }
      }
    } finally {
      this.busy = false;
    }
  }

  // Desliga tudo sem sair (o login continua salvo para quando o servidor voltar).
  async shutdown() {
    await Promise.all([...this.sessions.values()].map((s) => s.stop({ logout: false, wipe: false })));
  }
}
