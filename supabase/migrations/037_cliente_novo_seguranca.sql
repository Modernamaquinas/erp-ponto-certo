-- 037 — Cadastro de cliente novo pela tela Clientes (só Supabase: RLS). Quem edita cadastros (admin/financeiro) também
-- inclui, com as mesmas colunas liberadas no UPDATE de 011 (+ criado_em/alterado_erp). A foto entra logo depois pelo
-- UPDATE de `foto` (033). O id vem da identity (>= 1.000.000 = criado no ERP).
drop policy if exists fin_insere on clientes;
create policy fin_insere on clientes for insert to authenticated with check (pode_financeiro());
grant insert (nome, nome_fantasia, tipo_pessoa, cpf_cnpj, rg_ie, email, celular, telefone, contato, cep, endereco, numero,
  complemento, bairro, cidade_id, data_nascimento, limite_credito, bloqueado, ativo, observacoes, criado_em, alterado_erp)
  on clientes to authenticated;
