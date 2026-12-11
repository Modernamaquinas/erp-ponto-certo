// Fotos de produto: fila "mais vendidos sem foto" (034) e busca por semelhança do reconhecimento pela câmera (035, pgvector).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { bancoDeTeste } from './pgteste.mjs';

test('produtos_sem_foto: mais vendidos primeiro, sem os que já têm foto', async () => {
  const db = await bancoDeTeste();
  await db.exec(`
    insert into produtos (id, nome, codigo_barras, preco_venda, estoque, foto) values
      (1, 'PARAFUSO', null, 1, 100, null), (2, 'MARTELO', '7890000000001', 30, 5, null), (3, 'SERROTE', null, 40, 2, 'produtos/3-1.jpg'),
      (4, 'INATIVO', null, 1, 1, null);
    update produtos set ativo = false where id = 4;
    insert into vendas (id, data, total, situacao) values (1, current_date - 3, 0, 'finalizada'), (2, current_date - 3, 0, 'estornada'),
      (3, current_date - 200, 0, 'finalizada');
    insert into venda_itens (venda_id, item, produto_id, quantidade) values
      (1, 1, 1, 50), (1, 2, 2, 3), (1, 3, 3, 9), (1, 4, 4, 9), (2, 1, 2, 999), (3, 1, 2, 999);
  `);
  const r = (await db.query('select id, vendido::float from produtos_sem_foto(90, 10)')).rows;
  assert.deepEqual(r, [{ id: 1, vendido: 50 }, { id: 2, vendido: 3 }]);
  const semCodigo = (await db.query('select id from produtos_sem_foto(90, 10, true)')).rows;
  assert.deepEqual(semCodigo, [{ id: 1 }]);
  // a foto principal gravada antes da 034 entra na tabela de fotos
  await db.exec(readFileSync(new URL('../supabase/migrations/034_fotos_produto.sql', import.meta.url), 'utf8'));
  assert.deepEqual((await db.query('select produto_id, caminho from produto_fotos')).rows, [{ produto_id: 3, caminho: 'produtos/3-1.jpg' }]);
});

test('reconhecer_produto: melhor foto de cada produto, mais parecido primeiro, só ativos', async () => {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`
    create schema extensions; create role authenticated;
    create function pode_ler() returns boolean language sql as 'select true';
    create function pode_financeiro() returns boolean language sql as 'select true';
    create table produtos (id bigint primary key, nome text, preco_venda numeric, estoque numeric, ncm text, codigo_barras text,
      unidade text, foto text, ativo boolean default true);
  `);
  await db.exec(readFileSync(new URL('../supabase/migrations/034_fotos_produto.sql', import.meta.url), 'utf8').replace(/create or replace function produtos_sem_foto[\s\S]*$/, ''));
  await db.exec(readFileSync(new URL('../supabase/migrations/035_fotos_produto_seguranca.sql', import.meta.url), 'utf8'));
  const v = (...xs) => `[${[...xs, ...Array(384 - xs.length).fill(0)].join(',')}]`;
  await db.exec(`
    insert into produtos (id, nome, ativo) values (1, 'ALICATE', true), (2, 'MARTELO', true), (3, 'VELHO', false);
    insert into produto_fotos (produto_id, caminho, embedding) values
      (1, 'a1', '${v(1, 0, 0)}'), (1, 'a2', '${v(0.9, 0.1, 0)}'), (2, 'm1', '${v(0, 1, 0)}'), (3, 'x1', '${v(1, 0, 0)}'),
      (2, 'sem', null);
  `);
  const r = (await db.query(`select id, round(similaridade::numeric, 3)::float s from reconhecer_produto($1, 5)`, [v(1, 0.05, 0)])).rows;
  assert.deepEqual(r.map((x) => x.id), [1, 2]);
  assert.ok(r[0].s > 0.99 && r[1].s < 0.1);
  const c = (await db.query('select fotos_cobertura() c')).rows[0].c;
  assert.equal(c.fotos, 5);
  assert.equal(c.sem_indice, 1);
  assert.equal(c.com_foto, 2);
});
