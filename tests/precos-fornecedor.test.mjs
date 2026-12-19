// Preços dos fornecedores (042): importação com casamento (vínculo, nota, EAN), fator e acréscimo, cotação por produto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bancoDeTeste } from './pgteste.mjs';

const rpc = async (db, f, p) => (await db.query(`select ${f}($1::jsonb) as r`, [JSON.stringify(p)])).rows[0].r;

test('importa a tabela, casa os produtos e cota pelo menor custo por unidade de estoque', async () => {
  const db = await bancoDeTeste();
  try {
    await db.exec(`
      insert into fornecedores (id, nome, fantasia) values (1, 'CNX IMPORTACAO', 'CNX'), (2, 'DIFERPAN LTDA', 'DIFERPAN'), (3, 'OSTEN SA', 'OSTEN');
      insert into produtos (id, nome, unidade, codigo_barras, preco_venda, custo, estoque) values
        (10, 'DISCO CORTE', 'UN', '7891234567895', 10, 4, 0),
        (11, 'TRENA 5M', 'UN', '7890000000011', 30, 15, 0),
        (12, 'LIXA 100', 'UN', null, 3, 1, 0);
      insert into produto_fornecedores (produto_id, fornecedor_id, codigo_no_fornecedor, preco_custo, data) values (11, 1, 'T5', 14, '2026-10-01');
      -- última compra: disco na Diferpan a 4,10 (custo final por unidade), lixa na CNX em caixa com 50 (fator 50)
      insert into compras (id, fornecedor_id, data_entrada) values (1, 2, '2026-11-20'), (2, 1, '2026-09-01');
      insert into compra_itens (compra_id, item, produto_id, quantidade, custo_unitario, custo_final, codigo_fornecedor, fator) values
        (1, 1, 10, 10, 4.1, 4.1, 'D-7', 1), (2, 1, 12, 1, 0.9, 0.9, 'LX100', 50);
    `);
    const r = await rpc(db, 'precos_fornecedor_importar', { fornecedor_id: 1, mapeamento: { linha: 0 }, itens: [
      { codigo: 'D7', ean: '789.1234.567895', descricao: 'DISCO', preco: 38, embalagem: 10 }, // EAN, caixa com 10 => 3,80/un
      { codigo: 'T5', preco: 16 },                                                          // vínculo produto_fornecedores
      { codigo: 'LX100', preco: 40 },                                                       // código da nota, fator 50 da nota => 0,80
      { codigo: 'NOVO1', preco: 5 },                                                        // não casa
      { codigo: 'ZERO', preco: 0 },                                                         // ignorado
    ] });
    assert.ok(r.inicio); delete r.inicio;
    assert.deepEqual(r, { importados: 4, removidos: 0, casados: 3, sem_produto: 1, por_codigo: 2, por_ean: 1 });
    const fp = (await db.query(`select codigo, produto_id, como, fator::float from fornecedor_precos order by codigo`)).rows;
    assert.deepEqual(fp.map((x) => [x.codigo, x.produto_id && Number(x.produto_id), x.como, x.fator]), [
      ['D7', 10, 'ean', 10], ['LX100', 12, 'nota', 50], ['NOVO1', null, null, 1], ['T5', 11, 'codigo_fornecedor', 1]]);

    // acréscimo de 10% (IPI/frete) na CNX: disco 3,80 -> 4,18 (perde para a última compra na Diferpan a 4,10)
    await db.exec(`update fornecedor_b2b set acrescimo_pct = 10, pedido_minimo = 500 where fornecedor_id = 1`);
    const c = await rpc(db, 'cotacao_produtos', { ids: [10, 11, 12, 99] });
    assert.deepEqual(Object.keys(c).sort(), ['10', '11', '12']);
    assert.deepEqual(c['10'].map((o) => [o.fornecedor, Number(o.custo), o.origem]), [['DIFERPAN', 4.1, 'compra'], ['CNX', 4.18, 'planilha']]);
    assert.equal(c['10'][1].pedido_minimo, 500);
    assert.deepEqual(c['11'].map((o) => [o.fornecedor, Number(o.custo), o.origem, o.codigo]), [['CNX', 17.6, 'planilha', 'T5']], 'tabela válida vence a compra do mesmo fornecedor');
    assert.equal(Number(c['12'][0].custo), 0.88);

    // tabela vencida e mais velha que a última compra: vale a compra
    await db.exec(`update fornecedor_precos set atualizado_em = '2026-01-01' where codigo = 'LX100'; update fornecedor_b2b set validade_dias = 30`);
    const v = await rpc(db, 'cotacao_produtos', { ids: [12] });
    assert.deepEqual(v['12'].map((o) => [o.origem, Number(o.custo)]), [['compra', 0.9]]);

    // reimportação com substituir: o que não veio some
    const r2 = await rpc(db, 'precos_fornecedor_importar', { fornecedor_id: 1, substituir: true, itens: [{ codigo: 'T5', preco: 15 }] });
    assert.equal(r2.removidos, 3);
    // em partes: a 2ª parte com o inicio da 1ª não apaga a 1ª
    const a = await rpc(db, 'precos_fornecedor_importar', { fornecedor_id: 1, itens: [{ codigo: 'P1', preco: 1 }] });
    const b = await rpc(db, 'precos_fornecedor_importar', { fornecedor_id: 1, inicio: a.inicio, substituir: true, itens: [{ codigo: 'P2', preco: 2 }] });
    assert.equal(b.removidos, 1, 'só o T5, mais velho que a 1ª parte');
    assert.deepEqual((await db.query(`select codigo from fornecedor_precos order by codigo`)).rows.map((x) => x.codigo), ['P1', 'P2']);
    await rpc(db, 'precos_fornecedor_importar', { fornecedor_id: 1, substituir: true, itens: [{ codigo: 'T5', preco: 15 }] });
    assert.equal(Number((await db.query(`select count(*) from fornecedor_precos`)).rows[0].count), 1);
    const resumo = (await db.query(`select precos_fornecedor_resumo() as r`)).rows[0].r;
    assert.deepEqual(resumo.map((x) => [x.fornecedor, x.itens, x.casados, Number(x.acrescimo_pct)]), [['CNX', 1, 1, 10]]);
    assert.deepEqual(resumo[0].mapeamento, { linha: 0 }, 'mapeamento mantido quando a importação não manda outro');

    await assert.rejects(rpc(db, 'precos_fornecedor_importar', { fornecedor_id: 1, itens: [{ codigo: '', preco: 1 }] }), /Nenhum item/);
    await assert.rejects(rpc(db, 'precos_fornecedor_importar', { fornecedor_id: 77, itens: [{ codigo: 'A', preco: 1 }] }), /Fornecedor não encontrado/);
  } finally { await db.close(); }
});
