-- 043 — Permissões dos preços de fornecedores (042). Só Supabase. Admin/financeiro: leem as tabelas e editam a configuração do B2B
-- (acréscimo, pedido mínimo, validade); a tabela de preços só muda pela função de importação (security definer, rel_exigir('fin')).
alter table fornecedor_b2b enable row level security;
alter table fornecedor_precos enable row level security;

drop policy if exists fin_le on fornecedor_b2b;
drop policy if exists fin_insere on fornecedor_b2b;
drop policy if exists fin_altera on fornecedor_b2b;
drop policy if exists fin_le on fornecedor_precos;
drop policy if exists fin_exclui on fornecedor_precos;
create policy fin_le on fornecedor_b2b for select to authenticated using (pode_financeiro());
create policy fin_insere on fornecedor_b2b for insert to authenticated with check (pode_financeiro());
create policy fin_altera on fornecedor_b2b for update to authenticated using (pode_financeiro()) with check (pode_financeiro());
create policy fin_le on fornecedor_precos for select to authenticated using (pode_financeiro());
create policy fin_exclui on fornecedor_precos for delete to authenticated using (pode_financeiro());

do $$
declare f text;
begin
  foreach f in array array['precos_fornecedor_importar(jsonb)', 'cotacao_produtos(jsonb)', 'precos_fornecedor_resumo()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
