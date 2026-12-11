-- 039 — Permissões do cadastro rápido de cliente (038). Só Supabase. Qualquer usuário ativo chama cliente_rapido (rel_permitido
-- 'contar' = papel_atual() não nulo, 017) e pode ENVIAR foto nova só em fotos/clientes/novo-*; trocar e apagar continua com
-- admin/financeiro (033).
revoke execute on function cliente_rapido(jsonb) from public, anon;
grant execute on function cliente_rapido(jsonb) to authenticated;

drop policy if exists fotos_enviar_cliente_novo on storage.objects;
create policy fotos_enviar_cliente_novo on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and name like 'clientes/novo-%' and public.pode_ler());
