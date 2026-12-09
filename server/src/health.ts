import type { AiProblem } from "./rules.js";

// Último problema grave da IA (sem saldo ou chave errada). Vai no sinal de vida do servidor,
// para o painel do admin mostrar o aviso. Some na primeira resposta da IA que der certo.
let problem: { code: AiProblem; at: string } | null = null;

export const aiHealth = {
  failed(code: AiProblem) {
    if (code !== "unavailable") problem = { code, at: new Date().toISOString() };
  },
  worked() {
    problem = null;
  },
  current: () => problem,
};
