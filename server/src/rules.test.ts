import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyAiError,
  SlidingWindow,
  buildHistory,
  cleanReply,
  costUsd,
  decideAi,
  describeContent,
  isMissedCall,
  isOptOut,
  jidUser,
  normalizePhone,
  ownerQuietExpired,
  stamp,
  typingDelayMs,
  type DecisionInput,
} from "./rules.js";

test("describeContent: texto, legenda, áudio e figurinha", () => {
  assert.deepEqual(describeContent({ conversation: " oi " }), { kind: "text", body: "oi" });
  assert.deepEqual(describeContent({ extendedTextMessage: { text: "tem azul?" } }), { kind: "text", body: "tem azul?" });
  assert.deepEqual(describeContent({ imageMessage: { caption: "essa" } }), { kind: "image", body: "[Foto] essa" });
  assert.deepEqual(describeContent({ imageMessage: {} }), { kind: "image", body: "[Foto sem legenda]" });
  assert.deepEqual(describeContent({ audioMessage: {} }), { kind: "audio", body: "[Áudio]" });
  assert.equal(describeContent({ stickerMessage: {} }).kind, "sticker");
  assert.equal(describeContent({}).kind, "ignore");
  assert.equal(describeContent(null).kind, "ignore");
});

test("isOptOut só com a palavra sozinha", () => {
  assert.ok(isOptOut("SAIR"));
  assert.ok(isOptOut(" parar! "));
  assert.ok(!isOptOut("quero sair mais cedo, vocês abrem 8h?"));
});

test("typingDelayMs fica entre 1,5 e 9 segundos", () => {
  assert.equal(typingDelayMs("ok"), 1500);
  assert.equal(typingDelayMs("x".repeat(1000)), 9000);
});

test("costUsd: Opus 5.5 com cache", () => {
  // 2000 entrada, 100 saída, 1500 lidos do cache: 0,008 + 0,002 + 0,0003
  assert.equal(costUsd("claude-opus-5-5", { input: 2000, output: 100, cacheRead: 1500, cacheWrite: 0 }), 0.0103);
  // Modelo desconhecido usa o preço do modelo pedido
  assert.equal(
    costUsd("modelo-x", { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, "claude-haiku-5-5"),
    0.1,
  );
});

test("buildHistory: junta mensagens seguidas, marca dono e começa pelo cliente", () => {
  const turns = buildHistory(
    [
      { author: "system", body: "Vi que você ligou", created_at: "2026-12-07T17:00:00Z" },
      { author: "customer", body: "oi", created_at: "2026-12-07T17:01:00Z" },
      { author: "customer", body: "tem camisa azul?", created_at: "2026-12-07T17:01:20Z" },
      { author: "ai", body: "Tem sim!", created_at: "2026-12-07T17:01:40Z" },
      { author: "owner", body: "Separei pra você", created_at: "2026-12-07T17:05:00Z" },
      { author: "customer", body: "obrigado", created_at: "2026-12-07T17:06:00Z" },
    ],
    "America/Sao_Paulo",
    "pt-BR",
  );
  assert.equal(turns.length, 5);
  assert.equal(turns[0].role, "user");
  assert.equal(turns[1].content, "[Aviso automático] Vi que você ligou");
  assert.match(turns[2].content, /^\[.* 14:01\] oi\n\[.* 14:01\] tem camisa azul\?$/);
  assert.equal(turns[3].content, "Tem sim!\n[Dono] Separei pra você");
  assert.equal(turns[4].role, "user");
});

test("buildHistory: registro da agenda e rótulos em inglês", () => {
  const rows = [
    { author: "customer" as const, body: "can I book Saturday 11?", created_at: "2026-12-07T17:00:00Z", send_status: null },
    { author: "ai" as const, body: "Done!", created_at: "2026-12-07T17:01:00Z", send_status: "sent" },
    { author: "system" as const, body: "Appointment booked", created_at: "2026-12-07T17:01:01Z", send_status: null },
    { author: "owner" as const, body: "See you", created_at: "2026-12-07T17:02:00Z", send_status: "sent" },
    { author: "system" as const, body: "Reminder", created_at: "2026-12-07T17:03:00Z", send_status: "sent" },
  ];
  const turns = buildHistory(rows, "America/New_York", "en");
  assert.equal(turns[1].content, "Done!\n[Store calendar] Appointment booked\n[Owner] See you\n[Automatic notice] Reminder");
  assert.match(buildHistory(rows, "America/Sao_Paulo", "pt-BR")[1].content, /\[Agenda da loja\] Appointment booked/);
});

test("stamp usa o fuso da loja", () => {
  assert.match(stamp("2026-12-07T17:01:00Z", "America/Sao_Paulo", "pt-BR"), /07\/12 14:01$/);
});

test("cleanReply tira colchetes copiados do histórico", () => {
  assert.equal(cleanReply("[Dono] [sáb 07/12 14:01] Oi!"), "Oi!");
  assert.equal(cleanReply("Oi [nome]!"), "Oi [nome]!");
});

const base: DecisionInput = {
  storeStatus: "active", aiEnabled: true, planHasAttendant: true, apiKeyConfigured: true, waConnected: true,
  convStatus: "ai", contactIgnored: false, aiReplies: 0, maxReplies: 40, credits: 10, lastAuthor: "customer",
  lastMessageAgeMinutes: 0.1, maxAgeMinutes: 120, customerMsgsLast2Min: 1, floodLimit: 15,
  storeRepliesLastMinute: 0, storeRepliesPerMinute: 20,
};

test("decideAi: responde no caso normal", () => {
  assert.deepEqual(decideAi(base), { action: "reply" });
});

test("decideAi: fica quieta quando não deve responder", () => {
  assert.equal(decideAi({ ...base, convStatus: "human" }).action, "skip");
  assert.equal(decideAi({ ...base, contactIgnored: true }).action, "skip");
  assert.equal(decideAi({ ...base, aiEnabled: false }).action, "skip");
  assert.equal(decideAi({ ...base, planHasAttendant: false }).action, "skip");
  assert.equal(decideAi({ ...base, lastAuthor: "owner" }).action, "skip");
  assert.equal(decideAi({ ...base, storeStatus: "paused" }).action, "skip");
  assert.equal(decideAi({ ...base, lastMessageAgeMinutes: 500 }).action, "skip");
});

test("decideAi: passa para o dono nos limites", () => {
  assert.equal(decideAi({ ...base, credits: 0 }).action, "handoff");
  assert.equal(decideAi({ ...base, aiReplies: 40 }).action, "handoff");
  assert.equal(decideAi({ ...base, customerMsgsLast2Min: 16 }).action, "handoff");
  assert.equal(decideAi({ ...base, storeRepliesLastMinute: 20 }).action, "handoff");
  assert.equal(decideAi({ ...base, apiKeyConfigured: false }).action, "handoff");
});

test("ownerQuietExpired", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  assert.equal(ownerQuietExpired(null, now, 12), false);
  assert.equal(ownerQuietExpired("2026-12-08T11:00:00Z", now, 12), false);
  assert.equal(ownerQuietExpired("2026-12-07T23:00:00Z", now, 12), true);
});

test("telefones", () => {
  assert.equal(jidUser("5511999999999:12@s.whatsapp.net"), "5511999999999");
  assert.equal(normalizePhone("(11) 98888-7777", "pt-BR"), "5511988887777");
  assert.equal(normalizePhone("+1 415 555 0100", "en"), "14155550100");
  assert.equal(normalizePhone("123", "pt-BR"), null);
});

test("isMissedCall", () => {
  assert.ok(isMissedCall("timeout", false, 45_000));
  assert.ok(isMissedCall("reject", false, 5_000));
  assert.ok(isMissedCall("terminate", false, 10_000));
  assert.ok(!isMissedCall("terminate", false, 120_000));
  assert.ok(!isMissedCall("terminate", true, 10_000));
});

test("SlidingWindow conta só o último minuto", () => {
  const w = new SlidingWindow(60_000);
  w.add(0);
  w.add(30_000);
  assert.equal(w.count(59_000), 2);
  assert.equal(w.count(61_000), 1);
});

test("classifica falhas da IA", () => {
  assert.equal(classifyAiError({ status: 402, type: "billing_error" }), "no_balance");
  assert.equal(
    classifyAiError({ status: 400, message: '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}' }),
    "no_balance",
  );
  assert.equal(classifyAiError({ status: 401, error: { error: { type: "authentication_error" } } }), "bad_key");
  assert.equal(classifyAiError({ status: 403 }), "bad_key");
  assert.equal(classifyAiError({ status: 529, type: "overloaded_error" }), "unavailable");
  assert.equal(classifyAiError(new Error("fetch failed")), "unavailable");
  assert.equal(classifyAiError(undefined), "unavailable");
});
