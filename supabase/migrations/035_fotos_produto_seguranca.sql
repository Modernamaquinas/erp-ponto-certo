-- 035 — Reconhecimento de produto pela câmera (específico do Supabase: pgvector + RLS). Cada foto guarda o vetor de
-- 384 números do modelo DINOv2-small, calculado no navegador (src/lib/reconhecimento.js) ao salvar a foto.
create extension if not exists vector with schema extensions;

alter table produto_fotos add column if not exists embedding extensions.vector(384);
alter table produto_fotos add column if not exists modelo text;
create index if not exists produto_fotos_embedding on produto_fotos using hnsw (embedding extensions.vector_cosine_ops);

alter table produto_fotos enable row level security;
drop policy if exists pf_ler on produto_fotos;
drop policy if exists pf_insere on produto_fotos;
drop policy if exists pf_altera on produto_fotos;
drop policy if exists pf_apaga on produto_fotos;
create policy pf_ler on produto_fotos for select to authenticated using (pode_ler());
create policy pf_insere on produto_fotos for insert to authenticated with check (pode_financeiro());
create policy pf_altera on produto_fotos for update to authenticated using (pode_financeiro()) with check (pode_financeiro());
create policy pf_apaga on produto_fotos for delete to authenticated using (pode_financeiro());
grant select, insert, update, delete on produto_fotos to authenticated;

-- Os `limite` produtos mais parecidos com a imagem da câmera (melhor foto de cada produto). Similaridade de cosseno 0–1.
create or replace function reconhecer_produto(consulta extensions.vector(384), limite int default 5)
returns table (id bigint, nome text, preco_venda numeric, estoque numeric, ncm text, codigo_barras text, unidade text,
  foto text, similaridade double precision)
language sql stable set search_path = public, extensions as $$
  select p.id, p.nome, p.preco_venda, p.estoque, p.ncm, p.codigo_barras, p.unidade, p.foto, max(1 - f.distancia)
  from (select produto_id, embedding <=> consulta as distancia from produto_fotos
        where embedding is not null order by embedding <=> consulta limit 80) f
  join produtos p on p.id = f.produto_id
  where p.ativo
  group by p.id
  order by max(1 - f.distancia) desc
  limit limite
$$;

-- Números da tela "Fotos e reconhecimento".
create or replace function fotos_cobertura() returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'ativos', (select count(*) from produtos where ativo),
    'com_foto', (select count(distinct f.produto_id) from produto_fotos f join produtos p on p.id = f.produto_id where p.ativo),
    'fotos', (select count(*) from produto_fotos),
    'sem_indice', (select count(*) from produto_fotos where embedding is null),
    'sem_codigo_com_foto', (select count(distinct f.produto_id) from produto_fotos f join produtos p on p.id = f.produto_id
                            where p.ativo and coalesce(p.codigo_barras, '') = ''))
$$;
