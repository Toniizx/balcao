import {
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  isPnUser,
  jidNormalizedUser,
  normalizeMessageContent,
  type WACallEvent,
  type WAMessage,
} from "baileys";
import type { Logger } from "pino";
import { applyBooking, bookingContext, type BookingOutcome } from "./agenda.js";
import { generateReply, type BookingContext } from "./ai.js";
import { config } from "./config.js";
import { aiHealth } from "./health.js";
import {
  db,
  getStore,
  hasModule,
  insertMessage,
  openConversation,
  updateConversation,
  upsertContact,
  type ContactRow,
  type ConversationRow,
  type StoreRow,
} from "./db.js";
import {
  SlidingWindow,
  buildHistory,
  classifyAiError,
  decideAi,
  describeContent,
  isMissedCall,
  isOptOut,
  jidUser,
  kindWantsReply,
  normalizePhone,
  ownerQuietExpired,
  type HistoryRow,
  type MinimalContent,
} from "./rules.js";
import type { SessionManager, StoreSession } from "./whatsapp.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Compara pelos últimos 8 dígitos: resolve o 9º dígito dos celulares do Brasil e o código do país.
const samePhone = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.slice(-8) === b.slice(-8);

const OPT_OUT_REPLY: Record<string, string> = {
  "pt-BR": "Tudo bem! Você não vai receber mensagens nossas por aqui. Se precisar de algo, é só chamar.",
  en: "No problem! You won't get messages from us here. If you need anything, just write.",
};

type CallState = { from: string; callerPn?: string; offerAt: number; accepted: boolean; done: boolean };

// Recebe tudo o que chega do WhatsApp e decide o que fazer.
export class Brain {
  private timers = new Map<string, NodeJS.Timeout>();
  private running = new Set<string>();
  private rerun = new Set<string>();
  private storeWindows = new Map<string, SlidingWindow>();
  private calls = new Map<string, CallState>();

  constructor(private log: Logger, private manager: () => SessionManager) {}

  // ---------- Mensagens ----------

  onMessage = async (session: StoreSession, msg: WAMessage) => {
    const key = msg.key;
    const jid = key.remoteJid;
    if (!jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid)) return;
    if (!msg.message) return;
    const content = normalizeMessageContent(msg.message);
    // Edição, apagar, reação: não muda a conversa.
    if (!content || content.protocolMessage || content.reactionMessage) return;
    const described = describeContent(content as MinimalContent);
    if (described.kind === "ignore") return;

    const pn = isPnUser(jid) ? jid : key.remoteJidAlt && isPnUser(key.remoteJidAlt) ? key.remoteJidAlt : null;
    const phone = jidUser(pn ?? jid);
    const address = jidNormalizedUser(jid);
    if (session.phone && phone === session.phone) return; // conversa consigo mesmo

    const storeId = session.storeId;
    const store = await getStore(storeId);
    if (!store) return;
    // O dono respondendo o aviso que o sistema mandou para ele: não é cliente.
    if (samePhone(phone, store.notify_phone)) return;

    const at = msg.messageTimestamp ? new Date(Number(msg.messageTimestamp) * 1000) : new Date();

    if (key.fromMe) {
      if (session.isOwnSend(key.id)) return; // foi o próprio servidor que enviou
      await this.ownerWroteFromPhone(storeId, phone, address, described.body, key.id ?? null, at);
      return;
    }

    const contact = await upsertContact(storeId, phone, address, msg.pushName?.trim() || null);

    if (described.kind === "text" && isOptOut(described.body)) {
      if (contact.opted_out) return;
      const { error } = await db.from("contacts").update({ opted_out: true }).eq("id", contact.id);
      if (error) throw error;
      const conv = await openConversation(storeId, contact.id, config.conversationIdleHours);
      await insertMessage({ store_id: storeId, conversation_id: conv.id, author: "customer", body: described.body, wa_id: key.id, created_at: at.toISOString() });
      const text = OPT_OUT_REPLY[store.locale] ?? OPT_OUT_REPLY["pt-BR"];
      const waId = await session.send(address, text, { typing: true, markRead: [key] });
      await insertMessage({ store_id: storeId, conversation_id: conv.id, author: "system", body: text, wa_id: waId, send_status: "sent" });
      return;
    }

    const conv = await openConversation(storeId, contact.id, config.conversationIdleHours);
    const saved = await insertMessage({
      store_id: storeId, conversation_id: conv.id, author: "customer", body: described.body, wa_id: key.id, created_at: at.toISOString(),
    });
    if (!saved) return; // já tinha recebido esta mensagem
    session.lastCustomerKeys.set(conv.id, key);

    // O dono respondeu há muito tempo e sumiu: a IA volta a atender.
    if (conv.status === "human" && ownerQuietExpired(conv.last_owner_at, new Date(), config.ownerQuietHours)) {
      await updateConversation(conv.id, { status: "ai", needs_owner: false, handoff_reason: null });
    }
    if (kindWantsReply(described.kind)) this.schedule(session, conv.id);
  };

  // O dono digitou no celular: a IA para nessa conversa.
  // Se foi o dono que puxou a conversa com alguém novo, a IA nunca responde essa pessoa
  // (até o dono ligar no app). Assim a IA só atende quem procurou a loja.
  private async ownerWroteFromPhone(storeId: string, phone: string, address: string, body: string, waId: string | null, at: Date) {
    const existing = await db.from("contacts").select("id").eq("store_id", storeId).eq("phone", phone).maybeSingle();
    if (existing.error) throw existing.error;
    const contact = await upsertContact(storeId, phone, address, null);
    if (!existing.data) {
      const { error } = await db.from("contacts").update({ ai_ignore: true }).eq("id", contact.id);
      if (error) throw error;
    }
    const conv = await openConversation(storeId, contact.id, config.conversationIdleHours);
    const saved = await insertMessage({
      store_id: storeId, conversation_id: conv.id, author: "owner", body, wa_id: waId, send_status: "sent", created_at: at.toISOString(),
    });
    if (!saved) return;
    this.cancel(conv.id);
    await updateConversation(conv.id, { status: "human", needs_owner: false, last_owner_at: new Date().toISOString() });
  }

  // ---------- Resposta da IA ----------

  // Espera o cliente parar de digitar. Cada mensagem nova reinicia a espera.
  schedule(session: StoreSession, conversationId: string) {
    this.cancel(conversationId);
    this.timers.set(
      conversationId,
      setTimeout(() => {
        this.timers.delete(conversationId);
        void this.run(session, conversationId);
      }, config.replyDebounceMs),
    );
  }

  cancel(conversationId: string) {
    const t = this.timers.get(conversationId);
    if (t) clearTimeout(t);
    this.timers.delete(conversationId);
  }

  private async run(session: StoreSession, conversationId: string) {
    if (this.running.has(conversationId)) {
      this.rerun.add(conversationId);
      return;
    }
    this.running.add(conversationId);
    try {
      await this.reply(session, conversationId);
    } catch (err) {
      this.log.error({ err, conversationId }, "erro ao responder");
    } finally {
      this.running.delete(conversationId);
      if (this.rerun.delete(conversationId)) this.schedule(session, conversationId);
    }
  }

  private window(storeId: string) {
    let w = this.storeWindows.get(storeId);
    if (!w) this.storeWindows.set(storeId, (w = new SlidingWindow(60_000)));
    return w;
  }

  private async loadConversation(conversationId: string) {
    const [conv, msgs] = await Promise.all([
      db.from("conversations").select("*, contacts(*)").eq("id", conversationId).single(),
      db.from("messages").select("id, author, body, created_at, send_status").eq("conversation_id", conversationId)
        .order("created_at", { ascending: false }).limit(config.historyMessages),
    ]);
    if (conv.error) throw conv.error;
    if (msgs.error) throw msgs.error;
    const c = conv.data as ConversationRow & { contacts: ContactRow | null };
    const rows = ((msgs.data ?? []) as (HistoryRow & { id: string })[]).reverse();
    return { conv: c, contact: c.contacts, rows };
  }

  private async reply(session: StoreSession, conversationId: string) {
    const storeId = session.storeId;
    const store = await getStore(storeId);
    if (!store) return;
    const { conv, contact, rows } = await this.loadConversation(conversationId);
    if (!contact) return;
    const last = rows[rows.length - 1];
    const now = Date.now();
    const window = this.window(storeId);

    const decision = decideAi({
      storeStatus: store.status,
      aiEnabled: store.ai_enabled,
      planHasAttendant: hasModule(store, "atendente"),
      apiKeyConfigured: config.hasAnthropicKey,
      waConnected: session.connected,
      convStatus: conv.status,
      contactIgnored: contact.ai_ignore,
      aiReplies: conv.ai_replies,
      maxReplies: store.max_ai_replies_per_conversation,
      credits: store.credits_monthly + store.credits_extra,
      lastAuthor: last?.author,
      lastMessageAgeMinutes: last ? (now - new Date(last.created_at).getTime()) / 60_000 : Infinity,
      maxAgeMinutes: config.maxReplyAgeMinutes,
      customerMsgsLast2Min: rows.filter((r) => r.author === "customer" && now - new Date(r.created_at).getTime() < 120_000).length,
      floodLimit: config.floodMessagesPer2Min,
      storeRepliesLastMinute: window.count(now),
      storeRepliesPerMinute: config.storeRepliesPerMinute,
    });

    if (decision.action === "skip") {
      this.log.debug({ conversationId, reason: decision.reason }, "IA não respondeu");
      return;
    }
    if (decision.action === "handoff") {
      await this.handoff(session, store, conv, contact, decision.reason, last?.body ?? "");
      return;
    }

    window.add(now);
    const turns = buildHistory(rows, store.timezone, store.locale);
    let agenda: BookingContext | null = null;
    if (store.booking_enabled) {
      agenda = await bookingContext(store, contact).catch((err) => {
        this.log.warn({ err }, "não deu para ler a agenda; a IA responde sem marcar horário");
        return null;
      });
    }
    let ai: Awaited<ReturnType<typeof generateReply>>;
    try {
      ai = await generateReply(store, turns, agenda);
      aiHealth.worked();
    } catch (err) {
      // Sem saldo, chave errada ou API fora do ar: o cliente não pode ficar sem resposta.
      // A conversa vai para o dono (que recebe o aviso no WhatsApp) e o admin vê o problema no painel.
      const problem = classifyAiError(err);
      aiHealth.failed(problem);
      this.log.error({ err, conversationId, problem }, "a IA não respondeu");
      await this.handoff(session, store, conv, contact, "A IA está fora do ar no momento", last.body);
      return;
    }
    this.log.info({ conversationId, model: ai.model, cost: ai.costUsd, callOwner: ai.callOwner, ok: ai.ok }, "IA respondeu");

    // Enquanto a IA pensava, o cliente mandou mais coisa ou o dono assumiu? Descarta e deixa a próxima rodada responder.
    const check = await this.loadConversation(conversationId);
    const newest = check.rows[check.rows.length - 1];
    if (check.conv.status !== "ai" || newest?.id !== last.id) {
      this.log.info({ conversationId }, "conversa mudou durante a resposta; descartada");
      return;
    }

    if (!ai.ok) {
      await this.handoff(session, store, conv, contact, ai.reason, last.body);
      return;
    }

    // A IA pediu para marcar, remarcar ou desmarcar: confere o horário na agenda antes de confirmar ao cliente.
    let booked: BookingOutcome = {};
    if (agenda && ai.booking.action !== "none") {
      booked = await applyBooking(store, contact, conversationId, ai.booking).catch((err) => {
        this.log.error({ err, conversationId }, "erro ao marcar horário");
        return {
          reply: store.locale === "en"
            ? "I couldn't finish the booking right now. Someone from the team will confirm with you shortly."
            : "Não consegui concluir o agendamento agora. Alguém da equipe já vai confirmar com você.",
          failed: true,
        };
      });
      if (booked.notify) void this.sendToOwner(session, store, booked.notify).catch((err) => this.log.warn({ err }, "não deu para avisar o dono"));
      this.log.info({ conversationId, action: ai.booking.action, event: booked.event ?? null }, "agenda");
    }
    const text = booked.reply ?? ai.reply;

    const lastKey = session.lastCustomerKeys.get(conversationId);
    const to = contact.wa_jid ?? `${contact.phone}@s.whatsapp.net`;
    const waId = await session.send(to, text, { typing: true, markRead: lastKey ? [lastKey] : [] });
    const saved = await insertMessage({
      store_id: storeId, conversation_id: conversationId, author: "ai", body: text, wa_id: waId, send_status: "sent",
    });
    if (booked.event) {
      await insertMessage({ store_id: storeId, conversation_id: conversationId, author: "system", body: booked.event, send_status: null });
    }

    const { data: charged, error } = await db.rpc("consume_credit", {
      p_store: storeId,
      p_conversation: conversationId,
      p_message: saved?.id ?? null,
      p_model: ai.model,
      p_input_tokens: ai.usage.input,
      p_output_tokens: ai.usage.output,
      p_cache_read_tokens: ai.usage.cacheRead,
      p_cache_write_tokens: ai.usage.cacheWrite,
      p_cost_usd: ai.costUsd,
    });
    if (error) this.log.error({ err: error }, "falha ao descontar crédito");

    if (booked.failed) await this.handoff(session, store, conv, contact, "Erro ao marcar horário", last.body);
    else if (ai.callOwner) await this.handoff(session, store, conv, contact, ai.reason, last.body);
    else if (charged === false) await this.handoff(session, store, conv, contact, "Créditos acabaram", last.body);
  }

  // Passa a conversa para o dono e avisa no WhatsApp pessoal dele (uma vez por pedido).
  private async handoff(session: StoreSession, store: StoreRow, conv: ConversationRow, contact: ContactRow, reason: string, lastText: string) {
    await updateConversation(conv.id, { status: "human", needs_owner: true, handoff_reason: reason });
    if (conv.needs_owner) return;
    await this.notifyOwner(session, store, contact, reason, lastText).catch((err) =>
      this.log.warn({ err }, "não deu para avisar o dono"),
    );
  }

  // Mensagem para o WhatsApp pessoal do dono (o número de avisos que ele cadastrou).
  async sendToOwner(session: StoreSession, store: Pick<StoreRow, "notify_phone" | "locale">, text: string) {
    if (!store.notify_phone || !session.connected) return;
    const phone = normalizePhone(store.notify_phone, store.locale);
    if (!phone || samePhone(phone, session.phone)) return;
    const jid = await session.resolveJid(phone);
    if (!jid) return;
    await session.send(jid, text);
  }

  private async notifyOwner(session: StoreSession, store: StoreRow, contact: ContactRow, reason: string, lastText: string) {
    const who = contact.name ? `${contact.name} (${contact.phone})` : contact.phone;
    const quote = lastText.length > 200 ? `${lastText.slice(0, 200)}…` : lastText;
    const text =
      store.locale === "en"
        ? `🔔 *${who}* needs you on the store's WhatsApp.\nReason: ${reason}\nLast message: "${quote}"\n\nReply on the store's WhatsApp or in the app.`
        : `🔔 *${who}* precisa de você no WhatsApp da loja.\nMotivo: ${reason}\nÚltima mensagem: "${quote}"\n\nResponda pelo WhatsApp da loja ou pelo app.`;
    await this.sendToOwner(session, store, text);
  }

  // ---------- Chamadas ----------

  onCalls = async (session: StoreSession, calls: WACallEvent[]) => {
    for (const call of calls) {
      if (call.isGroup) continue;
      let state = this.calls.get(call.id);
      if (!state) {
        state = { from: call.from, callerPn: call.callerPn, offerAt: new Date(call.date ?? Date.now()).getTime(), accepted: false, done: false };
        this.calls.set(call.id, state);
        setTimeout(() => this.calls.delete(call.id), 15 * 60_000);
      }
      if (call.status === "accept") state.accepted = true;
      if (state.done || !["timeout", "reject", "terminate"].includes(call.status)) continue;
      state.done = true;
      // Ligação antiga que chegou depois que o servidor voltou: não manda nada.
      if (Date.now() - state.offerAt > config.maxReplyAgeMinutes * 60_000) continue;
      if (isMissedCall(call.status, state.accepted, Date.now() - state.offerAt)) {
        await this.missedCall(session, state);
      }
    }
  };

  private async missedCall(session: StoreSession, call: CallState) {
    const storeId = session.storeId;
    const store = await getStore(storeId);
    if (!store || store.status !== "active" || !store.missed_call_enabled || !hasModule(store, "chamadas")) return;
    const pn = call.callerPn ?? (isPnUser(call.from) ? call.from : null);
    const phone = jidUser(pn ?? call.from);
    if (samePhone(phone, store.notify_phone)) return;
    const address = jidNormalizedUser(call.from);
    const contact = await upsertContact(storeId, phone, address, null);
    if (contact.ai_ignore) return;
    const cooldown = config.missedCallCooldownHours * 3_600_000;
    if (contact.last_missed_call_at && Date.now() - new Date(contact.last_missed_call_at).getTime() < cooldown) return;
    const { error } = await db.from("contacts").update({ last_missed_call_at: new Date().toISOString() }).eq("id", contact.id);
    if (error) throw error;
    const conv = await openConversation(storeId, contact.id, config.conversationIdleHours);
    await sleep(3000);
    const text = store.missed_call_message;
    const waId = await session.send(address, text, { typing: true });
    await insertMessage({ store_id: storeId, conversation_id: conv.id, author: "system", body: text, wa_id: waId, send_status: "sent" });
    this.log.info({ store: storeId }, "mensagem de chamada perdida enviada");
  }

  // ---------- Mensagens que o dono escreveu no app ----------

  async processOutbox() {
    const { data, error } = await db.rpc("server_claim_outbox", { p_limit: 20 });
    if (error) throw error;
    for (const m of (data ?? []) as { id: string; store_id: string; conversation_id: string; body: string; created_at: string }[]) {
      const session = this.manager().get(m.store_id);
      try {
        if (!session?.connected) {
          // WhatsApp caiu: tenta de novo por até 5 minutos antes de marcar como falha.
          if (Date.now() - new Date(m.created_at).getTime() < 5 * 60_000) {
            await db.from("messages").update({ send_status: "pending" }).eq("id", m.id);
            continue;
          }
          throw new Error("whatsapp_disconnected");
        }
        const conv = await db.from("conversations").select("contacts(wa_jid, phone)").eq("id", m.conversation_id).single();
        if (conv.error) throw conv.error;
        const c = (conv.data as unknown as { contacts: { wa_jid: string | null; phone: string } | null }).contacts;
        if (!c) throw new Error("contact_not_found");
        this.cancel(m.conversation_id);
        const waId = await session.send(c.wa_jid ?? `${c.phone}@s.whatsapp.net`, m.body);
        await db.from("messages").update({ send_status: "sent", wa_id: waId, error: null }).eq("id", m.id);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        await db.from("messages").update({ send_status: "failed", error: reason }).eq("id", m.id);
        this.log.warn({ err, message: m.id }, "falha ao enviar mensagem do dono");
      }
    }
  }

  // Mensagens que estavam "enviando" quando o servidor caiu: não dá para saber se saíram.
  async markInterruptedSends() {
    const cutoff = new Date(Date.now() - 2 * 60_000).toISOString();
    await db.from("messages").update({ send_status: "failed", error: "interrupted" }).eq("send_status", "sending").lt("created_at", cutoff);
  }
}
