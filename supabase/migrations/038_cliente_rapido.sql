-- 038 — Cadastro rápido de cliente pelo PDV (qualquer operador, também vendedor). Roda também no PGlite; permissões em 039.
-- Só os dados de identificação/entrega: sem limite de crédito, bloqueio ou observações (esses continuam com admin/financeiro
-- em Clientes). CPF/CNPJ repetido é barrado. A foto é enviada antes para clientes/novo-<...>.jpg e o caminho vem em p->>'foto'.
create or replace function cliente_rapido(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_nome text := upper(btrim(coalesce(p->>'nome', '')));
  v_doc  text := nullif(regexp_replace(coalesce(p->>'cpf_cnpj', ''), '\D', '', 'g'), '');
  v_foto text := nullif(p->>'foto', '');
  v_outro record;
  v_id bigint;
begin
  if not coalesce(rel_permitido('contar'), false) then
    raise exception 'Seu usuário não pode cadastrar clientes' using errcode = '42501';
  end if;
  if length(v_nome) < 3 then raise exception 'Informe o nome do cliente'; end if;
  if v_doc is not null and length(v_doc) not in (11, 14) then raise exception 'CPF com 11 dígitos ou CNPJ com 14'; end if;
  if v_doc is not null then
    select id, nome into v_outro from clientes where cpf_cnpj = v_doc limit 1;
    if found then raise exception 'CPF/CNPJ já está no cliente % - %', v_outro.id, v_outro.nome; end if;
  end if;
  if v_foto is not null and v_foto !~ '^clientes/novo-[0-9a-z-]+\.jpg$' then raise exception 'Caminho da foto inválido'; end if;

  insert into clientes (nome, tipo_pessoa, cpf_cnpj, celular, email, cep, endereco, numero, complemento, bairro, cidade_id, foto,
                        ativo, bloqueado, criado_em, alterado_erp)
  values (v_nome, case when length(v_doc) = 14 then 'J' else 'F' end, v_doc,
          nullif(regexp_replace(coalesce(p->>'celular', ''), '\D', '', 'g'), ''),
          nullif(lower(btrim(coalesce(p->>'email', ''))), ''),
          nullif(regexp_replace(coalesce(p->>'cep', ''), '\D', '', 'g'), ''),
          nullif(upper(btrim(coalesce(p->>'endereco', ''))), ''),
          nullif(upper(btrim(coalesce(p->>'numero', ''))), ''),
          nullif(upper(btrim(coalesce(p->>'complemento', ''))), ''),
          nullif(upper(btrim(coalesce(p->>'bairro', ''))), ''),
          nullif(p->>'cidade_id', '')::bigint, v_foto,
          true, false, current_date, true)
  returning id into v_id;
  return v_id;
end $$;
