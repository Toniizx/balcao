import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeFreeDays,
  fillTemplate,
  fits,
  freeDays,
  localToUtc,
  matchService,
  parseLocal,
  politeHour,
  suggest,
  whenFriendly,
  whenShort,
  type BookingRules,
} from "./booking.js";

const TZ = "America/Sao_Paulo";
const rules: BookingRules = {
  timeZone: TZ,
  slotMin: 30,
  noticeMin: 60,
  daysAhead: 7,
  hours: {
    "0": [],
    "1": [["09:00", "18:00"]],
    "2": [["09:00", "12:00"], ["14:00", "18:00"]],
    "3": [["09:00", "18:00"]],
    "4": [["09:00", "18:00"]],
    "5": [["09:00", "18:00"]],
    "6": [["09:00", "13:00"]],
  },
};
// Sábado 12/12/2026, 09:10 em São Paulo.
const now = Date.parse("2026-12-12T12:10:00Z");
const at = (iso: string) => Date.parse(iso);

test("localToUtc e parseLocal usam o fuso da loja", () => {
  assert.equal(localToUtc(2026, 12, 12, 11, 0, TZ), at("2026-12-12T14:00:00Z"));
  assert.equal(parseLocal("2026-12-12 11:00", TZ), at("2026-12-12T14:00:00Z"));
  assert.equal(parseLocal("2026-02-31 11:00", TZ), null);
  assert.equal(parseLocal("amanhã 11h", TZ), null);
  assert.equal(localToUtc(2026, 6, 1, 9, 0, "Europe/Lisbon"), at("2026-06-01T08:00:00Z")); // horário de verão
});

test("freeDays respeita antecedência, domingo fechado e horários marcados", () => {
  const busy = [{ start: at("2026-12-12T14:00:00Z"), end: at("2026-12-12T14:45:00Z") }]; // 11:00–11:45
  const days = freeDays(rules, busy, now, 30);
  assert.equal(days[0].date, "2026-12-12");
  // antecedência de 1h: começa 10:30 (próximo horário do grid depois de 10:10); 11:45 volta para 12:00
  assert.deepEqual(
    days[0].windows.map((w) => [w.start, w.end]),
    [
      [at("2026-12-12T13:30:00Z"), at("2026-12-12T14:00:00Z")],
      [at("2026-12-12T15:00:00Z"), at("2026-12-12T16:00:00Z")],
    ],
  );
  assert.equal(days.find((d) => d.date === "2026-12-13"), undefined); // domingo
  assert.equal(days[1].date, "2026-12-14");
  assert.equal(days.length, 6);
  // terça tem duas faixas
  assert.equal(days.find((d) => d.date === "2026-12-15")?.windows.length, 2);
});

test("fits confere grid, duração, ocupado e limite de dias", () => {
  const busy = [{ start: at("2026-12-12T14:00:00Z"), end: at("2026-12-12T14:45:00Z") }];
  assert.ok(fits(rules, busy, now, at("2026-12-12T13:30:00Z"), 30)); // 10:30
  assert.ok(!fits(rules, busy, now, at("2026-12-12T13:30:00Z"), 45)); // invade 11:00
  assert.ok(!fits(rules, busy, now, at("2026-12-12T14:00:00Z"), 30)); // ocupado
  assert.ok(!fits(rules, busy, now, at("2026-12-12T15:15:00Z"), 30)); // fora do grid
  assert.ok(!fits(rules, busy, now, at("2026-12-12T12:30:00Z"), 30)); // sem antecedência
  assert.ok(!fits(rules, busy, now, at("2026-12-12T15:30:00Z"), 60)); // passa das 13:00
  assert.ok(!fits(rules, busy, now, at("2026-12-13T13:00:00Z"), 30)); // domingo
  assert.ok(fits(rules, busy, now, at("2026-12-14T20:30:00Z"), 30)); // segunda 17:30
  assert.ok(!fits(rules, busy, now, at("2026-12-19T13:00:00Z"), 30)); // depois de 7 dias
});

test("suggest devolve os horários mais perto do pedido", () => {
  const busy = [{ start: at("2026-12-12T14:00:00Z"), end: at("2026-12-12T14:45:00Z") }];
  const s = suggest(rules, busy, now, 30, at("2026-12-12T14:00:00Z"), 3);
  assert.deepEqual(s, [at("2026-12-12T13:30:00Z"), at("2026-12-12T15:00:00Z"), at("2026-12-12T15:30:00Z")]);
});

test("textos de data", () => {
  assert.equal(whenShort(at("2026-12-12T14:00:00Z"), TZ, "pt-BR"), "sáb 12/12 11:00");
  assert.equal(whenShort(at("2026-12-12T14:00:00Z"), TZ, "en"), "Sat 12/12 11:00");
  assert.equal(whenFriendly(at("2026-12-12T18:00:00Z"), now, TZ, "pt-BR"), "hoje às 15:00");
  assert.equal(whenFriendly(at("2026-12-13T12:30:00Z"), now, TZ, "pt-BR"), "amanhã às 09:30");
  assert.equal(whenFriendly(at("2026-12-15T12:30:00Z"), now, TZ, "pt-BR"), "ter 15/12 às 09:30");
  const text = describeFreeDays(freeDays(rules, [], now, 30).slice(0, 1), TZ, "pt-BR");
  assert.equal(text, "sáb 12/12 (2026-12-12): 10:30–13:00");
});

test("matchService ignora maiúsculas e acentos", () => {
  const list = [{ name: "Corte" }, { name: "Barba" }, { name: "Corte + Barba" }];
  assert.equal(matchService(list, "corte")?.name, "Corte");
  assert.equal(matchService(list, "BARBA")?.name, "Barba");
  assert.equal(matchService(list, "pé"), null);
  assert.equal(matchService([{ name: "Consulta" }], "")?.name, "Consulta");
});

test("fillTemplate e politeHour", () => {
  assert.equal(
    fillTemplate("Oi, {nome}! Seu horário é {quando} ({servico}).", { nome: "Ana Souza", quando: "amanhã às 11:00", servico: "Corte" }, "pt-BR"),
    "Oi, Ana! Seu horário é amanhã às 11:00 (Corte).",
  );
  assert.equal(fillTemplate("Oi, {nome}! {link}", { nome: null, link: "https://x" }, "pt-BR"), "Oi, tudo bem! https://x");
  assert.ok(politeHour(now, TZ));
  assert.ok(!politeHour(at("2026-12-12T02:00:00Z"), TZ)); // 23:00
});
