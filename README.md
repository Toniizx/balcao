# Balcão

Plataforma para vender automação de atendimento para negócios locais: atendente de IA no WhatsApp e no site, agenda que a IA preenche sozinha, funil de contatos, chamada perdida, lembretes e avaliações no Google. Cada loja tem um app com tudo dela, e o admin controla planos e créditos.

## Partes

| Pasta | O que é | Status |
|---|---|---|
| `supabase/migrations` | Banco de dados (Supabase): lojas, planos, créditos, conversas, WhatsApp | Aplicado no projeto `balcao` |
| `supabase/functions` | Funções no servidor do Supabase: `admin-create-store` (cria a loja e a conta do dono), `calendar-feed` (agenda no celular), `google-reviews` (nota e avaliações do Google) | Publicadas |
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

### Custo da IA e saldo da Anthropic

- Toda loja nova usa o **Claude Haiku 5.5**, o modelo mais barato: cerca de US$ 0,50 a US$ 1 a cada 1.000 respostas. O Opus 5.5 custa umas 40 vezes mais. Dá para trocar o modelo de uma loja específica no painel do admin (Haiku $, Sonnet $$, Opus $$$).
- Os créditos de cada plano limitam o gasto: uma loja nunca gasta mais que as respostas do plano dela. Com o Haiku, mesmo o plano Completo (6.000 respostas) usado até o fim fica em uns US$ 3 a US$ 6 por mês.
- O saldo da conta da Anthropic (console.anthropic.com > Billing) é um só para todas as lojas. Se ele acabar, a IA para em **todas** as lojas ao mesmo tempo: as conversas vão para os donos e o painel do admin mostra o aviso "A IA parou: acabou o saldo". Para não acontecer, deixe uma folga e ligue a recarga automática no Billing.
- O custo real de cada loja aparece no painel do admin. Confira na primeira semana e ajuste o saldo.

## Segurança (resumo)

- Row Level Security em todas as tabelas.
- Admin da plataforma (tabela `admins`) vê tudo. Para virar o primeiro admin é preciso o código de configuração secreto (fica em `private.setup`, fora da API e fora do GitHub, e é apagado quando o admin é criado).
- Dono da loja só vê os dados da própria loja e só edita o texto da IA (`update_store_settings`).
- Créditos só mudam por funções: `admin_adjust_credits` (admin) e `consume_credit` (só o servidor).
- Credenciais do WhatsApp (`whatsapp_auth`) só o servidor acessa.

## App da loja (CRM)

| Página | O que tem |
|---|---|
| Painel | Valor fechado, novos contatos, horários marcados, conversão, funil (chegaram → atendidos → agendaram → fecharam), contatos por dia, próximos horários e conversas que precisam do dono. Filtro de 7, 30 ou 90 dias. |
| Conversas | Caixa de entrada com os dados do contato ao lado: etapa, valor, etiquetas, anotações, próximo horário e botão para ligar ou desligar a IA naquele contato. Quando a IA marca um horário, aparece "Agendamento criado" no meio da conversa. |
| Contatos | Funil em colunas (Novo lead, Em atendimento, Agendado, Fechado, Perdido): arraste o cartão para mudar de etapa. Também tem a lista com busca e o botão "Novo contato". |
| Agenda | Semana com os horários de atendimento, os horários marcados (pela IA ou pelo dono) e a linha de "agora". Aba de horários de atendimento e serviços (duração e preço). Aba "No celular" com o link para assinar no iPhone ou no Google Agenda. |
| Agentes | Cada automação com status (Piloto automático, Pausado, Falta configurar), botão de ligar e a mensagem que ela manda: atendente IA, agendador, retorno de ligação, lembrete de horário, pedido de avaliação e reativação. |
| Reputação | Nota do Google, total de avaliações, as avaliações mais recentes, link para avaliar e pedidos de avaliação enviados. Só nos planos com o módulo Avaliações. |

O contato muda de etapa sozinho:
- chega como **Novo lead**;
- vai para **Em atendimento** quando a IA ou o dono responde;
- vai para **Agendado** quando um horário é marcado;
- vai para **Fechado** quando o dono marca o horário como "Veio". Se o contato não tem valor, ganha o preço do serviço.

O dono pode mudar a etapa na mão a qualquer momento.

### Como a IA marca horário

1. Na Agenda > Horários e serviços, o dono coloca os dias e horários de atendimento, os serviços com duração e preço, e liga "A IA marca horários sozinha".
2. Em cada conversa, a IA recebe os horários livres dos próximos dias (até 14), já descontando o que está marcado.
3. Quando o cliente confirma, a IA marca, remarca ou desmarca. O servidor confere de novo se o horário está livre antes de gravar. Se não estiver, a IA oferece outros três horários.
4. O dono recebe um aviso no WhatsApp pessoal a cada horário marcado, remarcado ou desmarcado.

Por enquanto é uma agenda por loja. Ainda não dá para separar por profissional (por exemplo, um barbeiro por agenda).

### Agenda no celular

Na Agenda > No celular tem um link secreto da agenda da loja.
- **iPhone ou Mac**: toque em "Abrir no iPhone ou Mac" e confirme.
- **Android ou Google Agenda**: no computador, abra o Google Agenda, clique no + ao lado de "Outras agendas" > "Do URL", cole o link e salve. Ela aparece no celular depois.

A agenda do celular só mostra os horários: ela não manda nada de volta para o Balcão. O iPhone atualiza a cada 15 minutos, mais ou menos. O Google pode levar algumas horas, por isso cada horário novo também chega como aviso no WhatsApp. Se o link vazar, clique em "Gerar link novo" e o antigo para de funcionar.

### Avaliações do Google

A página Reputação busca a loja no Google Maps e mostra a nota e as avaliações. Para funcionar, a plataforma precisa de uma chave da API do Google Maps (uma só, para todas as lojas):

1. Em console.cloud.google.com, crie um projeto e ative o faturamento. O Google dá um crédito mensal grátis que cobre bem o uso de várias lojas.
2. Em "APIs e serviços" > "Biblioteca", ative a **Places API (New)**.
3. Em "APIs e serviços" > "Credenciais", crie uma chave de API. Restrinja a chave à Places API (New).
4. No Supabase: Edge Functions > Secrets, crie o segredo `GOOGLE_MAPS_API_KEY` com a chave.

Limites do Google:
- ele mostra no máximo 5 avaliações por vez (as mais relevantes) e não dá quantas avaliações tem de cada nota;
- responder avaliação pelo app precisa da API do Perfil da Empresa no Google, que pede aprovação do Google. Por enquanto o botão "Responder no Google" abre a avaliação no Google.

O pedido de avaliação automático manda o link para o cliente pelo WhatsApp algumas horas depois que o horário termina (o dono escolhe quantas, na página Agentes). Quem foi marcado como "Faltou" ou desmarcou não recebe. Cada contato recebe no máximo um pedido a cada 60 dias.

### E o n8n?

O n8n é uma ferramenta para ligar sistemas diferentes com fluxos ("quando chegar mensagem, chama a IA, depois grava na planilha..."). Quem usa n8n geralmente junta várias ferramentas de fora.

No Balcão tudo isso já está dentro do próprio sistema: o servidor recebe a mensagem, chama a IA, marca na agenda, manda o lembrete e o pedido de avaliação. Não precisa de n8n, e fica mais barato e com menos coisa para quebrar. O n8n só faria sentido no futuro, para ligar o Balcão a um sistema de fora que algum cliente já usa.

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

Se depois de uma atualização a tela continuar igual, recarregue a página (no computador: Ctrl+Shift+R; no celular: feche a aba e abra de novo). O navegador pode guardar a versão antiga por até 10 minutos.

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
- Marca, remarca e desmarca horários na agenda quando a loja liga "A IA marca horários sozinha".
- Manda o lembrete de horário (entre 24 horas e 1 hora antes, só entre 8h e 21h) e o pedido de avaliação depois do atendimento, quando estão ligados na página Agentes. Lembretes e pedidos não gastam crédito.

### Proteções do número

- A IA só responde quem mandou mensagem. Ela nunca puxa conversa. A única exceção é a Reativação, que o dono liga na página Agentes (planos com o módulo "reativacao"). Ela segue estes limites:
  - só chama quem já mandou mensagem para a loja antes e sumiu há o tempo escolhido (30 a 180 dias, padrão 45), e nunca quem sumiu há mais de 1 ano;
  - nunca chama quem pediu para parar, quem está marcado como perdido, quem a IA ignora ou quem já tem horário marcado;
  - cada contato recebe no máximo uma a cada 120 dias;
  - só de segunda a sábado, das 9h às 19h no fuso da loja;
  - uma mensagem de cada vez, com pelo menos 7 minutos entre uma e outra (com variação ao acaso), até o limite diário (padrão 10);
  - a página Agentes mostra quantos foram chamados, quantos responderam e quantos marcaram horário em 30 dias.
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

### Colocar numa VPS (um comando só)

Você vai precisar de:
- uma VPS com Ubuntu e pelo menos 2 GB de memória, de preferência em São Paulo, perto do banco. A Hostinger, por exemplo, tem data center em São Paulo e um "Terminal do navegador" no painel, então não precisa instalar nada no seu computador;
- a chave secreta do Supabase: Supabase > Project Settings > API Keys > Secret keys (começa com `sb_secret_`);
- uma chave da API do Claude: console.anthropic.com > API Keys (começa com `sk-ant-`). A conta precisa ter crédito, que é cobrado à parte.

Passo a passo:
1. Contrate a VPS com **Ubuntu 24.04** e escolha São Paulo como local.
2. No painel da VPS, abra o terminal (na Hostinger: VPS > seu servidor > "Terminal do navegador").
3. Cole esta linha e aperte Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/Toniizx/balcao/main/server/install.sh | bash
```

4. Quando ele pedir, cole a chave do Supabase e aperte Enter. Depois a chave do Claude e Enter.
5. Espere aparecer "Pronto! O servidor está ligado." (uns 5 minutos na primeira vez).

O instalador:
- instala o Docker;
- baixa o Balcão em `/opt/balcao`;
- guarda as chaves só na VPS (`/opt/balcao/server/.env`);
- liga o servidor, que volta sozinho se a VPS reiniciar;
- liga a **atualização automática**: a cada 10 minutos a VPS confere se tem versão nova no GitHub e, se a pasta `server` mudou, se atualiza sozinha. Se a atualização der erro, a versão antiga continua ligada.

Depois de ligar, no painel do admin o quadro "Servidor do WhatsApp" fica verde. Então, no app da loja, clique em "Conectar WhatsApp" e leia o QR Code com o celular da loja.

Comandos úteis no terminal da VPS:

Ver o que o servidor está fazendo (para sair, Ctrl+C):
```bash
cd /opt/balcao/server && docker compose logs -f
```

Ver as atualizações automáticas:
```bash
journalctl -u balcao-update
```

Trocar as chaves (salve com Ctrl+O, Enter e saia com Ctrl+X; depois rode a linha de instalação de novo):
```bash
nano /opt/balcao/server/.env
```

Rodar a linha de instalação de novo não estraga nada: ela só atualiza.

Rode **só um** servidor por vez. Dois servidores com as mesmas lojas fazem o WhatsApp derrubar as sessões.

### Rodar no seu computador (para testar sem VPS)

Funciona no Windows e no Mac. O WhatsApp só responde enquanto o computador estiver ligado, com a janela aberta e sem entrar em repouso.

1. Instale o **Node.js** (versão LTS) em [nodejs.org](https://nodejs.org).
2. Baixe o Balcão: [github.com/Toniizx/balcao/archive/refs/heads/main.zip](https://github.com/Toniizx/balcao/archive/refs/heads/main.zip) e descompacte.
3. Abra a pasta `balcao-main`, depois `server`, e dê dois cliques em:
   - **Windows:** `Iniciar no Windows.bat`. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** > **Executar assim mesmo**.
   - **Mac:** `Iniciar no Mac.command`. Se o Mac bloquear, clique com o botão direito > **Abrir** > **Abrir**.
4. Na primeira vez ele pede a chave secreta do Supabase e a chave do Claude, confere se elas funcionam e instala o que precisa (uns minutos). As chaves ficam só no arquivo `.env` dessa pasta.
5. Quando aparecer **"Pronto! O servidor está ligado."**, abra o app, entre na loja e clique em **Conectar com QR Code**. Se a câmera do celular não ler o QR Code, digite o número da loja embaixo e clique em **Gerar código**: o app mostra um código de 8 letras, e no celular você toca em "Conectar com número de telefone" (embaixo da câmera) e digita o código.

Das próximas vezes é só dar dois cliques de novo. Para pegar uma versão nova, baixe o zip de novo e copie o arquivo `.env` da pasta antiga para a nova.

**Só pode ter um servidor ligado de cada vez.** Quando passar para a VPS, desligue o do computador antes. A conexão do WhatsApp fica guardada no banco, então a VPS continua de onde o computador parou, sem ler o QR Code de novo.

Para quem programa, dentro da pasta `server`: `npm install`, copie `.env.example` para `.env`, preencha e rode `npm run dev`.

Testes das regras (não precisa de internet):

```bash
npm test
```

### O que ainda precisa de teste com celular de verdade

- Ler o QR Code e conectar.
- A IA respondendo uma mensagem de outro celular.
- A chamada perdida. O WhatsApp avisa o servidor quando a ligação termina, mas o aviso de "atendeu" pode não chegar em todos os casos. Se ligar, atender e desligar em menos de 40 segundos, pode sair a mensagem de chamada perdida sem querer.
- Ligações para o número normal (não pelo WhatsApp) não aparecem para o servidor. Para isso precisa de um número VoIP, que fica para uma fase futura.

