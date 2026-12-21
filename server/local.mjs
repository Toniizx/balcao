// Liga o servidor do Balcão no seu próprio computador (Windows ou Mac), para testar sem VPS.
// Abra pelo "Iniciar no Windows.bat" ou pelo "Iniciar no Mac.command", nesta mesma pasta.
// Na primeira vez ele pede as chaves, instala o que precisa e guarda as chaves no arquivo .env.
// Para desligar, feche a janela (ou aperte Ctrl+C).

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = join(here, ".env");
const stamp = join(here, "node_modules", ".balcao-lock");
const SUPABASE_URL = "https://dxisauluzrgspazywwya.supabase.co";

function stop(msg) {
  console.error(`\n${msg}\n`);
  process.exit(1);
}

function run(args, what) {
  console.log(`\n${what}...`);
  // No Windows o npm é um .cmd e precisa do shell; os argumentos são fixos, escritos aqui.
  const r = process.platform === "win32"
    ? spawnSync(`npm ${args.join(" ")}`, { cwd: here, stdio: "inherit", shell: true })
    : spawnSync("npm", args, { cwd: here, stdio: "inherit" });
  if (r.status !== 0) stop(`Deu erro em: ${what}. Tire uma print desta janela e mande para o Claude (confira antes que nenhuma chave aparece nela).`);
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 9)) {
  stop(`O seu Node.js é a versão ${process.versions.node}, e precisa ser a 22.9 ou mais nova. Baixe a versão LTS em nodejs.org, instale e abra de novo.`);
}

function readEnv() {
  if (!existsSync(envFile)) return {};
  const out = {};
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

// Lê uma linha por vez do teclado (também funciona se as linhas vierem coladas de uma vez).
const lines = createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]();
async function readLine() {
  const { value, done } = await lines.next();
  if (done) stop("A entrada foi fechada antes de colar as chaves.");
  return value;
}

async function ask(question, prefix) {
  for (;;) {
    process.stdout.write(`\n${question}\n> `);
    const v = (await readLine()).trim();
    if (v.startsWith(prefix) && v.length > prefix.length + 10 && !/\s/.test(v)) return v;
    console.log(`Essa chave não parece certa: ela precisa começar com ${prefix}. Tente de novo.`);
  }
}

async function check(url, headers) {
  try {
    const res = await fetch(url, { headers });
    return res.status;
  } catch {
    return 0;
  }
}

console.log("Balcão: servidor do WhatsApp no seu computador\n");

const env = readEnv();
if (!env.SUPABASE_SECRET_KEY || !env.ANTHROPIC_API_KEY) {
  console.log("Primeira vez: preciso de duas chaves. Elas ficam guardadas só neste computador, no arquivo .env.");
  console.log("Não mande essas chaves para ninguém, nem no chat.");
  for (;;) {
    env.SUPABASE_SECRET_KEY ||= await ask("Cole a chave secreta do Supabase (Supabase > Project Settings > API Keys > Secret keys, começa com sb_secret_) e aperte Enter:", "sb_secret_");
    const s = await check(`${SUPABASE_URL}/rest/v1/plans?select=id&limit=1`, { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}` });
    if (s === 200) break;
    if (s === 0) { console.log("Não consegui falar com o Supabase. Confira a internet; vou seguir assim mesmo."); break; }
    console.log("O Supabase recusou essa chave. Confira se copiou a chave inteira (Secret keys, não a Publishable).");
    env.SUPABASE_SECRET_KEY = "";
  }
  for (;;) {
    env.ANTHROPIC_API_KEY ||= await ask("Cole a chave da API do Claude (console.anthropic.com > API Keys, começa com sk-ant-) e aperte Enter:", "sk-ant-");
    const s = await check("https://api.anthropic.com/v1/models?limit=1", { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" });
    if (s === 200) break;
    if (s === 0) { console.log("Não consegui falar com a Anthropic. Confira a internet; vou seguir assim mesmo."); break; }
    console.log("A Anthropic recusou essa chave. Confira se copiou a chave inteira.");
    env.ANTHROPIC_API_KEY = "";
  }
  writeFileSync(envFile, [
    "# Criado pelo local.mjs. Não mande este arquivo para ninguém.",
    `SUPABASE_URL=${SUPABASE_URL}`,
    `SUPABASE_SECRET_KEY=${env.SUPABASE_SECRET_KEY}`,
    `ANTHROPIC_API_KEY=${env.ANTHROPIC_API_KEY}`,
    "LOG_LEVEL=info",
    "",
  ].join("\n"), { mode: 0o600 });
  console.log("\nChaves guardadas.");
}

// Instala as dependências só quando mudaram, e monta o servidor.
const lockHash = createHash("sha256").update(readFileSync(join(here, "package-lock.json"))).digest("hex");
if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== lockHash) {
  run(["ci", "--no-audit", "--no-fund"], "Instalando (só demora na primeira vez)");
  writeFileSync(stamp, lockHash);
}
run(["run", "build", "--silent"], "Preparando o servidor");

console.log("\nPronto! O servidor está ligado. Deixe esta janela aberta e o computador sem entrar em repouso.");
console.log("Agora abra o app do Balcão, entre na loja e clique em Conectar WhatsApp.");
console.log("Para desligar, feche esta janela.\n");

const child = spawn(process.execPath, ["--env-file=.env", "dist/index.js"], { cwd: here, stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
