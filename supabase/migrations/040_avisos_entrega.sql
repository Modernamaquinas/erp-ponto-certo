-- 040 — Aviso de venda com entrega (Web Push). Só Supabase (depende de perfis, 002).
-- perfis.responsavel_entregas: marcado no cadastro de usuários (só admin altera perfis). Quem tem o campo ligado recebe uma
-- notificação no celular/PC a cada venda finalizada com entrega (api/pdv.js -> api/_lib/avisos.js), em todos os aparelhos em que
-- ativou os avisos (push_inscricoes). A tabela é só do servidor (api/avisos.js, service role): RLS ligada e sem política.
alter table perfis add column if not exists responsavel_entregas boolean not null default false;

create table if not exists push_inscricoes (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  aparelho    text,
  criado_em   timestamptz not null default now(),
  usado_em    timestamptz
);
create index if not exists push_inscricoes_user on push_inscricoes (user_id);
alter table push_inscricoes enable row level security;
revoke all on push_inscricoes from anon, authenticated;
