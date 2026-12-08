# Balcão

Plataforma para vender automação de atendimento para negócios locais: atendente de IA no WhatsApp e no site, chamada perdida, avaliações e reativação de clientes. Cada loja tem um app com tudo dela, e o admin controla planos e créditos.

## Partes

| Pasta | O que é | Status |
|---|---|---|
| `supabase/migrations` | Banco de dados (Supabase): lojas, planos, créditos, conversas, WhatsApp | Aplicado no projeto `balcao` |
| `supabase/functions` | Funções no servidor do Supabase: `admin-create-store` cria a loja e a conta do dono | Publicada |
| `web` | App: login, painel do admin e app da loja | Pronto (falta o WhatsApp) |
| `server` | Servidor 24h: WhatsApp (Baileys) + IA (Claude) | Próxima fase |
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

### Colocar o app na internet

`npm run build` gera a pasta `web/dist`, que funciona em qualquer hospedagem de site estático (Vercel, Netlify, Cloudflare Pages, GitHub Pages). Na Vercel ou Netlify: importe o repositório, pasta raiz `web`, comando `npm run build`, pasta de saída `dist`.

Depois, no Supabase, em Authentication > URL Configuration, troque o Site URL pelo endereço do app.

### Primeiro acesso

1. Abra o app. Como ainda não existe admin, aparece a tela "Configure o administrador".
2. Preencha e-mail, senha e o código de configuração.
3. Se o Supabase pedir confirmação de e-mail, confirme e volte para a mesma tela com o mesmo e-mail, senha e código.
4. Depois de criar o admin, desligue os cadastros abertos: Supabase > Authentication > Sign In / Providers > "Allow new users to sign up". As contas das lojas continuam sendo criadas pelo painel.

### Criar uma loja

Painel > Lojas > Nova loja. O app mostra o e-mail e a senha temporária do dono para você mandar para ele.

