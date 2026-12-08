# Balcão

Plataforma para vender automação de atendimento para negócios locais: atendente de IA no WhatsApp e no site, chamada perdida, avaliações e reativação de clientes. Cada loja tem um app com tudo dela, e o admin controla planos e créditos.

## Partes

| Pasta | O que é | Status |
|---|---|---|
| `supabase/migrations` | Banco de dados (Supabase): lojas, planos, créditos, conversas, WhatsApp | Aplicado no projeto `balcao` |
| `supabase/functions` | Funções no servidor do Supabase: `admin-create-store` cria a loja e a conta do dono | Publicada |
| `web` | App: login, painel do admin e app da loja | Pronto |
| `server` | Servidor 24h: WhatsApp (Baileys) + IA (Claude) | Pronto, falta ligar numa VPS |
| `prototipos` | Demo clicável do app e calculadora de planos | Pronto |

## Créditos

- 1 crédito = 1 resposta da IA (WhatsApp ou site).
- Cada plano dá um pacote de créditos por mês. O que sobra expira na renovação.
- Créditos extras (pacotes avulsos) não expiram e são usados depois dos do mês.
- Sem crédito, a IA para e a conversa vai para o dono da loja.
- Cada resposta guarda tokens e custo real em dólar (`credit_ledger`), para o admin ver o lucro por loja.
- A renovação roda todo dia às 03:17 UTC pelo `pg_cron` (`reset_monthly_credits`).

## Segurança (resumo)

- Row Level Security em todas as tabelas.
- Admin da plataforma (tabela `admins`) vê tudo. Para virar o primeiro admin é preciso o código de configuração secreto (fica em `private.setup`, fora da API e fora do GitHub, e é apagado quando o admin é criado).
- Dono da loja só vê os dados da própria loja e só edita o texto da IA (`update_store_settings`).
- Créditos só mudam por funções: `admin_adjust_credits` (admin) e `consume_credit` (só o servidor).
- Credenciais do WhatsApp (`whatsapp_auth`) só o servidor acessa.

## Como usar

### Rodar o app no computador

```bash
cd web
npm install
npm run dev
```

Abra o endereço que aparecer (normalmente http://localhost:5173).

### O app na internet

- **Página de vendas:** https://toniizx.github.io/balcao/ (pasta `landing`, um arquivo só: `landing/index.html`).
- **App (admin e lojas):** https://toniizx.github.io/balcao/app/ . Links antigos, como `/balcao/#/admin`, mandam sozinhos para o app.

A cada mudança nas pastas `web` ou `landing` enviada para a branch `main`, o GitHub monta tudo de novo e publica sozinho (arquivo `.github/workflows/site.yml`, aba **Actions** do repositório). Leva uns 2 minutos.

Na primeira vez, se o link não abrir: no GitHub, vá em **Settings > Pages**, em **Source** escolha **Deploy from a branch**, branch **gh-pages**, pasta **/ (root)**, e clique em **Save**.

Quem preenche o formulário da página de vendas aparece no admin, em **Interessados**, com botão pra chamar no WhatsApp e o status (novo, conversando, fechou, perdido). O formulário grava direto no banco: visitantes só conseguem enviar, nunca ler, e o mesmo número repetido em menos de 1 hora é ignorado.

Para outra hospedagem (Vercel, Netlify, Cloudflare Pages): monte o app com `npm run build` na pasta `web`, copie `landing/index.html` para a raiz do site e a pasta `web/dist` para `/app`.

### Primeiro acesso

1. Abra o app. Como ainda não existe admin, aparece a tela "Configure o administrador".
2. Preencha e-mail, senha e o código de configuração.
3. Se o Supabase pedir confirmação de e-mail, confirme e volte para a mesma tela com o mesmo e-mail, senha e código.
4. Depois de criar o admin, desligue os cadastros abertos: Supabase > Authentication > Sign In / Providers > "Allow new users to sign up". As contas das lojas continuam sendo criadas pelo painel.

### Criar uma loja

Painel > Lojas > Nova loja. O app mostra o e-mail e a senha temporária do dono para você mandar para ele. O dono pode trocar a senha em **Meu plano > Trocar senha**.

Na página da loja, no quadro **Acesso da loja**:
- **Abrir o app da loja** mostra o app do jeito que o dono vê, sem sair da sua conta de admin.
- **Gerar senha nova** cria outra senha temporária para o dono (a antiga para de valer na hora). Use quando ele esquecer ou a senha se perder.

## Servidor do WhatsApp (`server`)

Um programa Node.js que fica ligado 24 horas. Ele mantém o WhatsApp de cada loja conectado e faz a IA responder.

### O que ele faz

- Liga o WhatsApp de cada loja quando alguém clica em "Conectar WhatsApp" no app. O QR Code aparece no próprio app.
- Guarda o login de cada loja no banco (tabela `whatsapp_auth`). Se o servidor reiniciar, não precisa ler o QR de novo.
- Quando um cliente manda mensagem, espera uns 7 segundos (o cliente costuma mandar várias seguidas) e responde com a IA do modelo escolhido para a loja.
- Desconta 1 crédito por resposta e grava os tokens e o custo em dólar.
- Quando a IA chama o dono, a conversa vai para "Precisa de você" e o dono recebe um aviso no WhatsApp pessoal dele, se tiver configurado.
- Se alguém liga no WhatsApp da loja e ninguém atende, manda a mensagem de chamada perdida. Isso só vale nos planos com "Chamada perdida" e não gasta crédito.
- Envia as mensagens que o dono escreve na tela de conversas do app.

### Proteções do número

- A IA só responde quem mandou mensagem. Ela nunca puxa conversa.
- Se o dono puxa conversa com alguém novo pelo celular, a IA nunca responde essa pessoa. O dono pode ligar a IA para esse contato no app.
- Quando o dono responde (no celular ou no app), a IA para naquela conversa. Ela volta quando o dono clica em "Devolver para a IA" ou depois de 12 horas sem o dono responder.
- O servidor ignora grupos, status, canais e listas de transmissão.
- Mostra "digitando..." por um tempo parecido com o de uma pessoa e só marca a mensagem como lida quando vai responder. Assim o dono não perde mensagens no celular.
- Limites:
  - 40 respostas da IA por conversa (dá para mudar por loja no painel);
  - 20 respostas por minuto por loja;
  - quem manda mais de 15 mensagens em 2 minutos é tratado como robô e vai para o dono.
- Mensagens de mais de 2 horas atrás não recebem resposta automática. Isso acontece, por exemplo, quando o servidor ficou desligado.
- "Sair", "parar" ou "stop" sozinhos na mensagem marcam o contato como descadastrado.
- O celular do dono continua recebendo as notificações normalmente.

O WhatsApp não oficial (Baileys) sempre tem algum risco de bloqueio do número. As proteções acima diminuem esse risco, mas não zeram. Não use o sistema para disparo em massa.

### Colocar numa VPS (Ubuntu)

Você vai precisar de:
- uma VPS com 2 GB de memória, de preferência em São Paulo, perto do banco;
- a chave secreta do Supabase: Supabase > Project Settings > API Keys > Secret keys (começa com `sb_secret_`);
- uma chave da API do Claude: console.anthropic.com > API Keys. A conta precisa ter crédito, que é cobrado à parte.

No terminal da VPS (`ssh root@IP-DA-VPS`), rode estes comandos um depois do outro:

```bash
curl -fsSL https://get.docker.com | sh
```

```bash
git clone https://github.com/Toniizx/balcao.git
```

Se o repositório for privado, o GitHub pede seu usuário e um token (GitHub > Settings > Developer settings > Personal access tokens).

```bash
cd balcao/server && cp .env.example .env && nano .env
```

Preencha `SUPABASE_SECRET_KEY` e `ANTHROPIC_API_KEY`, salve (Ctrl+O, Enter) e saia (Ctrl+X).

```bash
docker compose up -d --build
```

Pronto. Para ver o que o servidor está fazendo:

```bash
docker compose logs -f
```

Para atualizar quando tiver versão nova:

```bash
git pull && docker compose up -d --build
```

No painel do admin, o quadro "Servidor do WhatsApp" mostra se ele está ligado.

Rode **só um** servidor por vez. Dois servidores com as mesmas lojas fazem o WhatsApp derrubar as sessões.

### Rodar no computador (para testar)

Precisa do Node.js 22 ou mais novo. Dentro da pasta `server`:

```bash
npm install
```

```bash
cp .env.example .env
```

Preencha o `.env` e depois:

```bash
npm run dev
```

Testes das regras (não precisa de internet):

```bash
npm test
```

### O que ainda precisa de teste com celular de verdade

- Ler o QR Code e conectar.
- A IA respondendo uma mensagem de outro celular.
- A chamada perdida. O WhatsApp avisa o servidor quando a ligação termina, mas o aviso de "atendeu" pode não chegar em todos os casos. Se ligar, atender e desligar em menos de 40 segundos, pode sair a mensagem de chamada perdida sem querer.
- Ligações para o número normal (não pelo WhatsApp) não aparecem para o servidor. Para isso precisa de um número VoIP, que fica para uma fase futura.

