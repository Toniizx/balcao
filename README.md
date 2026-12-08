# Balcão

Plataforma para vender automação de atendimento para negócios locais: atendente de IA no WhatsApp e no site, chamada perdida, avaliações e reativação de clientes. Cada loja tem um app com tudo dela, e o admin controla planos e créditos.

## Partes

| Pasta | O que é | Status |
|---|---|---|
| `supabase/migrations` | Banco de dados (Supabase): lojas, planos, créditos, conversas, WhatsApp | Aplicado no projeto `balcao` |
| `supabase/functions` | Funções no servidor do Supabase (ex.: criar conta de loja) | Em construção |
| `web` | App: login, painel do admin e app da loja | Em construção |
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
- Admin da plataforma (tabela `admins`) vê tudo. O primeiro usuário que chamar `claim_first_admin()` vira admin.
- Dono da loja só vê os dados da própria loja e só edita o texto da IA (`update_store_settings`).
- Créditos só mudam por funções: `admin_adjust_credits` (admin) e `consume_credit` (só o servidor).
- Credenciais do WhatsApp (`whatsapp_auth`) só o servidor acessa.
