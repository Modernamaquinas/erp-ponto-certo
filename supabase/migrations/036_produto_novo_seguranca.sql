-- 036 — Cadastro de produto novo pela tela Produtos (só Supabase: RLS). Quem edita cadastros (admin/financeiro) também
-- inclui. O estoque não entra aqui (nasce 0; muda por compra/entrada de nota, contagem ou venda), por isso as colunas
-- são liberadas uma a uma, como no UPDATE de 011. O id vem da identity (>= 1.000.000 = criado no ERP).
drop policy if exists fin_insere on produtos;
create policy fin_insere on produtos for insert to authenticated with check (pode_financeiro());
grant insert (nome, marca, referencia, codigo_barras, unidade, grupo_id, subgrupo_id, preco_venda, preco_atacado, qtd_atacado,
  custo, margem, estoque_minimo, ativo, ncm, cest, cfop, cst_csosn, origem, utilizacao, criado_em, alterado_erp)
  on produtos to authenticated;
