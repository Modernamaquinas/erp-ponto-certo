// Shopee (028/029, api/_lib/shopee.js e shopeeLoja.js): assinatura e autorização, renovação do acesso, conversão de anúncios,
// pedidos e endereço, registro do pedido no banco e NF-e com a Shopee como intermediadora.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { bancoDeTeste } from './pgteste.mjs';
import { chamarShopee, criarEstado, estadoValido, urlAutorizacao, lojaShopee } from '../api/_lib/shopee.js';
import { anuncioId, separarAnuncioId, statusPedido, estoqueShopee, anunciosDoItem, enderecoShopee, ufDoEstado, formaPagamentoShopee,
  pedidoDaShopee, CNPJ_SHOPEE } from '../api/_lib/shopeeLoja.js';
import { montarNota } from '../api/_lib/fiscal/montar.js';

process.env.SHOPEE_PARTNER_ID = '123456';
process.env.SHOPEE_PARTNER_KEY = 'chave-de-teste';
delete process.env.SHOPEE_API_URL;
const hmac = (s) => createHmac('sha256', 'chave-de-teste').update(s).digest('hex');

function simularFetch(resposta) {
  const chamadas = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, op = {}) => {
    chamadas.push({ url: new URL(url), op });
    const corpo = typeof resposta === 'function' ? resposta(new URL(url), op) : resposta;
    return new Response(JSON.stringify(corpo), { status: 200 });
  };
  return { chamadas, restaurar: () => { globalThis.fetch = original; } };
}

test('assinatura: pública (partner_id + caminho + timestamp) e da loja (+ access_token + shop_id)', async () => {
  const f = simularFetch({ error: '', response: { ok: 1 } });
  try {
    await chamarShopee('/api/v2/auth/token/get', { metodo: 'POST', corpo: { code: 'x' } });
    await chamarShopee('/api/v2/product/get_item_list', { loja: { shop_id: 777, access_token: 'tok' }, query: { item_status: ['NORMAL', 'UNLIST'], vazio: '' } });
    const [pub, loja] = f.chamadas.map((c) => c.url);
    assert.equal(pub.origin, 'https://openplatform.shopee.com.br');
    assert.equal(pub.searchParams.get('sign'), hmac(`123456/api/v2/auth/token/get${pub.searchParams.get('timestamp')}`));
    assert.equal(pub.searchParams.get('access_token'), null);
    assert.equal(loja.searchParams.get('sign'), hmac(`123456/api/v2/product/get_item_list${loja.searchParams.get('timestamp')}tok777`));
    assert.deepEqual(loja.searchParams.getAll('item_status'), ['NORMAL', 'UNLIST']);
    assert.equal(loja.searchParams.has('vazio'), false);
    assert.equal(f.chamadas[0].op.body, '{"code":"x"}');
  } finally { f.restaurar(); }
});

test('erro da Shopee vira exceção com o código', async () => {
  const f = simularFetch({ error: 'error_auth', message: 'Invalid access_token.' });
  try {
    await assert.rejects(chamarShopee('/api/v2/shop/get_shop_info', { loja: { shop_id: 1, access_token: 'x' } }), /Invalid access_token\. \(error_auth\)/);
  } finally { f.restaurar(); }
});

test('estado da autorização: assinado, expira e não aceita adulteração', () => {
  const e = criarEstado();
  assert.ok(estadoValido(e));
  assert.equal(estadoValido(e.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))), false);
  assert.equal(estadoValido(criarEstado(Date.now() - 31 * 60000)), false);
  assert.equal(estadoValido(''), false);
  const u = new URL(urlAutorizacao('https://erp/api/marketplaces?shopee_retorno=1&estado=x'));
  assert.equal(u.pathname, '/api/v2/shop/auth_partner');
  assert.equal(u.searchParams.get('redirect'), 'https://erp/api/marketplaces?shopee_retorno=1&estado=x');
  assert.equal(u.searchParams.get('sign'), hmac(`123456/api/v2/shop/auth_partner${u.searchParams.get('timestamp')}`));
});

// supabase-js mínimo para shopee_auth (select/update com eq e o retorno { data, error })
function sbFalso(linha) {
  const estado = { linha: { ...linha } };
  const consulta = (filtros = {}, op = 'select', valores = null) => {
    const q = {
      select: () => q, eq: (k, v) => { filtros[k] = v; return q; },
      update: (v) => consulta(filtros, 'update', v),
      then: (ok) => ok(resolver()),
      maybeSingle: async () => resolver(true), single: async () => resolver(true),
    };
    const resolver = (um) => {
      const casa = estado.linha && Object.entries(filtros).every(([k, v]) => String(estado.linha[k]) === String(v));
      if (op === 'update') { if (casa) estado.linha = { ...estado.linha, ...valores }; return { data: casa ? [estado.linha] : [], error: null }; }
      return { data: um ? (casa ? estado.linha : null) : (casa ? [estado.linha] : []), error: null };
    };
    return q;
  };
  return { estado, from: () => consulta() };
}

test('acesso da loja: usa o token válido e renova (com troca do refresh_token) quando está para vencer', async () => {
  const valido = sbFalso({ id: 1, shop_id: 9, access_token: 'A1', refresh_token: 'R1', expira_em: new Date(Date.now() + 3600000).toISOString() });
  assert.deepEqual(await lojaShopee(valido), { shop_id: 9, access_token: 'A1', shop_nome: undefined });

  const vencendo = sbFalso({ id: 1, shop_id: 9, access_token: 'A1', refresh_token: 'R1', expira_em: new Date(Date.now() + 60000).toISOString() });
  const f = simularFetch((url, op) => {
    assert.equal(url.pathname, '/api/v2/auth/access_token/get');
    assert.deepEqual(JSON.parse(op.body), { refresh_token: 'R1', partner_id: 123456, shop_id: 9 });
    return { error: '', access_token: 'A2', refresh_token: 'R2', expire_in: 14400 };
  });
  try {
    const l = await lojaShopee(vencendo);
    assert.equal(l.access_token, 'A2');
    assert.equal(vencendo.estado.linha.refresh_token, 'R2');
    assert.ok(new Date(vencendo.estado.linha.expira_em).getTime() > Date.now() + 3.9 * 3600000);
  } finally { f.restaurar(); }

  const sem = sbFalso(null);
  await assert.rejects(lojaShopee(sem), /loja não conectada/);
});

test('anúncios: item simples e variações viram uma linha cada, com estoque, preço, GTIN e status', () => {
  assert.equal(anuncioId(55, 0), '55');
  assert.equal(anuncioId(55, 901), '55:901');
  assert.deepEqual(separarAnuncioId('55:901'), { item_id: 55, model_id: 901 });
  assert.deepEqual(separarAnuncioId('55'), { item_id: 55, model_id: 0 });
  assert.equal(estoqueShopee({ stock_info_v2: { summary_info: { total_available_stock: 7 } } }), 7);
  assert.equal(estoqueShopee({ stock_info_v2: { seller_stock: [{ stock: 2 }, { stock: 3 }] } }), 5);
  assert.equal(estoqueShopee({ stock_info: [{ normal_stock: 4 }] }), 4);
  assert.equal(estoqueShopee({}), null);

  const simples = anunciosDoItem({ item_id: 10, item_name: 'Trena 5m', item_status: 'NORMAL', item_sku: 'TR5', gtin_code: '7891234567895',
    price_info: [{ current_price: 29.9 }], stock_info_v2: { summary_info: { total_available_stock: 3 } }, image: { image_url_list: ['https://img/1'] } }, null, null, 777);
  assert.deepEqual(simples, [{ status: 'active', link: 'https://shopee.com.br/product/777/10', foto: 'https://img/1', anuncio_id: '10', titulo: 'Trena 5m',
    estoque: 3, preco: 29.9, gtin: '7891234567895', sku: 'TR5' }]);

  const variacoes = anunciosDoItem({ item_id: 20, item_name: 'Broca', item_status: 'UNLIST', has_model: true, gtin_code: '00' },
    [{ model_id: 1, tier_index: [0], model_sku: 'B6', price_info: [{ current_price: 5 }], stock_info_v2: { summary_info: { total_available_stock: 9 } } },
      { model_id: 2, tier_index: [1], price_info: [{ current_price: 6 }], stock_info_v2: { summary_info: { total_available_stock: 0 } } }],
    [{ name: 'Medida', option_list: [{ option: '6 mm' }, { option: '8 mm' }] }], 777);
  assert.deepEqual(variacoes.map((a) => [a.anuncio_id, a.titulo, a.status, a.estoque, a.preco, a.sku, a.gtin]),
    [['20:1', 'Broca — 6 mm', 'paused', 9, 5, 'B6', null], ['20:2', 'Broca — 8 mm', 'paused', 0, 6, null, null]]);
});

test('status, UF, endereço e forma de pagamento', () => {
  assert.deepEqual(['UNPAID', 'READY_TO_SHIP', 'SHIPPED', 'IN_CANCEL', 'CANCELLED', 'COMPLETED'].map(statusPedido),
    ['unpaid', 'paid', 'paid', 'paid', 'cancelled', 'paid']);
  assert.deepEqual([ufDoEstado('São Paulo'), ufDoEstado('sp'), ufDoEstado('Rio Grande do Sul'), ufDoEstado('XX')], ['SP', 'SP', 'RS', null]);
  assert.deepEqual(enderecoShopee({ name: 'Ana', state: 'São Paulo', city: 'Campinas', district: 'Cambuí', zipcode: '13025-000',
    full_address: 'Rua Coronel Quirino, 1234, Apto 52 Bloco B, Cambuí, Campinas, SP, 13025000' }),
  { logradouro: 'Rua Coronel Quirino', numero: '1234', complemento: 'Apto 52 Bloco B', bairro: 'Cambuí', cidade: 'Campinas', uf: 'SP', cep: '13025000' });
  assert.deepEqual(enderecoShopee({ state: 'RS', city: 'Caxias do Sul', district: 'Centro', zipcode: '95020000', full_address: 'Av. Júlio de Castilhos sem número, Centro, Caxias do Sul - RS' }),
    { logradouro: 'Av. Júlio de Castilhos sem número', numero: 'S/N', complemento: null, bairro: 'Centro', cidade: 'Caxias do Sul', uf: 'RS', cep: '95020000' });
  assert.deepEqual([formaPagamentoShopee('Pix'), formaPagamentoShopee('Credit Card'), formaPagamentoShopee('Boleto Bancário'), formaPagamentoShopee('ShopeePay')],
    [{ forma: 'pix' }, { forma: 'credito' }, { forma: 'boleto' }, { forma: 'outros', descricao: 'SHOPEE' }]);
});

test('pedido da Shopee -> pedido do ERP com variação, total, comprador e chave da nota já informada', () => {
  const p = pedidoDaShopee({ order_sn: '2412060ABC', order_status: 'READY_TO_SHIP', pay_time: 1765000000, buyer_username: 'ana_compras', buyer_cpf_id: '111.444.777-35',
    payment_method: 'Pix', recipient_address: { name: 'Ana Souza', phone: '5511999990000', state: 'SP', city: 'Campinas', district: 'Cambuí', zipcode: '13025000',
      full_address: 'Rua A, 10, Cambuí, Campinas, SP' },
    item_list: [{ item_id: 20, model_id: 1, item_name: 'Broca', model_name: '6 mm', model_quantity_purchased: 3, model_discounted_price: 4.5, model_original_price: 5 },
      { item_id: 10, model_id: 0, item_name: 'Trena', model_quantity_purchased: 1, model_original_price: 29.9 }],
    invoice_data: { access_key: '' } });
  assert.deepEqual(p.pedido, { canal: 'shopee', pedido_id: '2412060ABC', status: 'paid', data: new Date(1765000000 * 1000).toISOString(), total: 43.4,
    itens: [{ anuncio_id: '20:1', titulo: 'Broca — 6 mm', quantidade: 3, preco_unitario: 4.5 }, { anuncio_id: '10', titulo: 'Trena', quantidade: 1, preco_unitario: 29.9 }] });
  assert.equal(p.status_canal, 'READY_TO_SHIP');
  assert.deepEqual([p.comprador.nome, p.comprador.cpf, p.comprador.usuario, p.comprador.pagamento, p.comprador.endereco.numero], ['Ana Souza', '11144477735', 'ana_compras', 'Pix', '10']);
  assert.equal(p.nota_canal_chave, null);
});

test('banco: pedido da Shopee com variação registra a venda e guarda comprador e NF-e', async () => {
  const db = await bancoDeTeste();
  try {
    await db.exec(`insert into produtos (id, nome, codigo_barras, preco_venda, custo, estoque) values (1, 'BROCA 6MM', '7891234567895', 5, 2, 20);`);
    await db.query(`select marketplace_ler_anuncios('shopee', $1)`, [JSON.stringify([{ anuncio_id: '20:1', titulo: 'Broca — 6 mm', estoque: 9, gtin: '7891234567895' }])]);
    assert.equal((await db.query(`select count(*)::int as n from marketplace_composicao where canal = 'shopee' and anuncio_id = '20:1'`)).rows[0].n, 1);
    const p = pedidoDaShopee({ order_sn: 'S1', order_status: 'READY_TO_SHIP', pay_time: 1765000000,
      item_list: [{ item_id: 20, model_id: 1, item_name: 'Broca', model_quantity_purchased: 3, model_discounted_price: 4.5 }] });
    const r = (await db.query('select marketplace_registrar_pedido($1) as r', [JSON.stringify(p.pedido)])).rows[0].r;
    assert.equal(r.acao, 'registrado');
    const v = (await db.query(`select canal, canal_pedido, total::text, cliente_nome from vendas where id = $1`, [r.venda_id])).rows[0];
    assert.deepEqual(v, { canal: 'shopee', canal_pedido: 'S1', total: '13.50', cliente_nome: 'SHOPEE #S1' });
    assert.equal(Number((await db.query('select estoque from produtos where id = 1')).rows[0].estoque), 17);
    assert.equal((await db.query(`select descricao from formas_pagamento fp join venda_pagamentos vp on vp.forma_pagamento_id = fp.id where vp.venda_id = $1`, [r.venda_id])).rows[0].descricao, 'SHOPEE');
    await db.query(`update marketplace_pedidos set status_canal = 'READY_TO_SHIP', comprador = $1, nota_erro = 'x' where canal = 'shopee' and pedido_id = 'S1'`, [JSON.stringify(p.comprador)]);
    await db.exec(`update marketplace_config set emitir_nfe = true where canal = 'shopee'`);
    const cancel = (await db.query('select marketplace_registrar_pedido($1) as r', [JSON.stringify({ ...p.pedido, status: 'cancelled' })])).rows[0].r;
    assert.equal(cancel.acao, 'estornado');
    assert.equal(Number((await db.query('select estoque from produtos where id = 1')).rows[0].estoque), 20);
  } finally { await db.close(); }
});

test('NF-e com intermediador: internet (indPres 2), indIntermed 1, CNPJ da Shopee e identificador da loja', () => {
  const destinatario = { nome: 'ANA SOUZA', cpf_cnpj: '11144477735',
    endereco: { logradouro: 'RUA A', numero: '10', bairro: 'CAMBUI', cMun: '3509502', municipio: 'CAMPINAS', uf: 'SP', cep: '13025000' } };
  const item = { codigo: 1, descricao: 'BROCA 6MM', ncm: '82075011', cfop: 5102, csosn: '102', unidade: 'UN', quantidade: 3, valor_unitario: 4.5 };
  const base = { modelo: 55, ambiente: 'producao', serie: 2, numero: 1, itens: [item], destinatario, pagamentos: [{ forma: 'pix', valor: 13.5 }] };
  const { nota } = montarNota({ ...base, intermediador: { cnpj: CNPJ_SHOPEE, id: 'pontocertoferragens' } });
  assert.deepEqual([nota.presenca_comprador, nota.indicador_intermediario, nota.cnpj_intermediario, nota.id_intermediario],
    [2, 1, '35635824000112', 'pontocertoferragens']);
  assert.equal(montarNota(base).nota.indicador_intermediario, undefined);
  assert.throws(() => montarNota({ ...base, intermediador: { cnpj: CNPJ_SHOPEE, id: '' } }), /identificador da loja/);
  assert.throws(() => montarNota({ ...base, intermediador: { cnpj: '35635824000100', id: 'loja' } }), /CNPJ do intermediador/);
  assert.throws(() => montarNota({ ...base, modelo: 65, intermediador: { cnpj: CNPJ_SHOPEE, id: 'loja' } }), /só por NF-e/);
});

test('Shopee: com SHOPEE_PROXY_URL a chamada abre túnel CONNECT autenticado no servidor de IP fixo', async () => {
  const http = await import('node:http');
  const vistos = [];
  const srv = http.createServer().on('connect', (req, cli) => {
    vistos.push({ alvo: req.url, auth: req.headers['proxy-authorization'] });
    cli.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const antes = { ...process.env };
  Object.assign(process.env, { SHOPEE_PARTNER_ID: '123', SHOPEE_PARTNER_KEY: 'k', SHOPEE_AMBIENTE: 'teste', SHOPEE_PROXY_URL: `http://erp:s%40nha@127.0.0.1:${srv.address().port}` });
  try {
    await assert.rejects(chamarShopee('/api/v2/shop/get_shop_info', { loja: { shop_id: 1, access_token: 'x' } }), /IP fixo recusou \(HTTP 407: usuário\/senha\)/);
    assert.equal(vistos[0].alvo, 'openplatform.sandbox.test-stable.shopee.sg:443');
    assert.equal(vistos[0].auth, 'Basic ' + Buffer.from('erp:s@nha').toString('base64'));
  } finally {
    for (const k of ['SHOPEE_PARTNER_ID', 'SHOPEE_PARTNER_KEY', 'SHOPEE_AMBIENTE', 'SHOPEE_PROXY_URL']) { if (k in antes) process.env[k] = antes[k]; else delete process.env[k]; }
    srv.close();
  }
});
