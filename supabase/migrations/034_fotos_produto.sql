-- 034 — Várias fotos por produto (para o reconhecimento pela câmera). produtos.foto continua sendo a foto principal
-- (miniaturas do PDV/pré-venda). A coluna do vetor (pgvector) e a busca por semelhança ficam em 035, só no Supabase.
create table if not exists produto_fotos (
  id          bigint generated always as identity primary key,
  produto_id  bigint not null references produtos(id) on delete cascade,
  caminho     text not null unique,
  criado_em   timestamptz not null default now()
);
create index if not exists produto_fotos_produto on produto_fotos (produto_id);

-- fotos principais gravadas antes desta migração
insert into produto_fotos (produto_id, caminho)
select id, foto from produtos where foto is not null
on conflict (caminho) do nothing;

-- Produtos ativos sem foto, dos mais vendidos (quantidade nos últimos `dias`) para os menos: a fila para fotografar.
create or replace function produtos_sem_foto(dias int default 90, limite int default 50, so_sem_codigo boolean default false)
returns table (id bigint, nome text, codigo_barras text, estoque numeric, vendido numeric)
language sql stable as $$
  select p.id, p.nome, p.codigo_barras, p.estoque, sum(i.quantidade)
  from venda_itens i
  join vendas v on v.id = i.venda_id
  join produtos p on p.id = i.produto_id
  where v.situacao = 'finalizada' and v.data >= current_date - dias and p.ativo and p.foto is null
    and (not so_sem_codigo or coalesce(p.codigo_barras, '') = '')
  group by p.id
  order by sum(i.quantidade) desc
  limit limite
$$;
