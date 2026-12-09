-- IA mais barata por padrão: Claude Haiku 5.5 (cerca de 40x mais barato que o Opus 5.5).
-- O admin ainda pode escolher Sonnet ou Opus para uma loja específica.
alter table public.stores alter column ai_model set default 'claude-haiku-5-5';
update public.stores set ai_model = 'claude-haiku-5-5' where ai_model = 'claude-opus-5-5';

-- O servidor avisa no sinal de vida quando a IA para por falta de saldo ou chave errada.
alter table public.server_heartbeat
  add column if not exists ai_error text check (ai_error in ('no_balance', 'bad_key')),
  add column if not exists ai_error_at timestamptz;
