// Shopee (loja da Ponto Certo) no modelo dos marketplaces (022/028): lê anúncios e variações, envia o estoque calculado, registra os
// pedidos como vendas (marketplace_registrar_pedido), emite a NF-e do pedido (com a Shopee como intermediadora) e manda o XML à Shopee.
// Cliente da API em shopee.js. As funções puras (exportadas) têm testes em tests/shopee.test.mjs.
import { chamarShopee, lojaShopee, shopeeConfigurada } from './shopee.js';
import { emitirNota, consultarNota, xmlNota } from './fiscal/emitir.js';
import { documentoValido } from './fiscal/montar.js';

const CANAL = 'shopee';
export const CNPJ_SHOPEE = '35635824000112'; // SHPS Tecnologia e Serviços Ltda (Shopee Brasil), intermediadora na NF-e
const USUARIO_AUTO = { nome: 'SHOPEE (automático)' };
// campos opcionais do get_order_detail (buyer_cpf_id e invoice_data: pedidos do Brasil)
const CAMPOS_PEDIDO = 'buyer_user_id,buyer_username,recipient_address,item_list,total_amount,pay_time,payment_method,buyer_cpf_id,invoice_data';
// status que ainda precisam da NF-e antes do envio (a Shopee exige a nota antes do ship_order)
const AGUARDANDO_ENVIO = new Set(['READY_TO_SHIP', 'PROCESSED', 'RETRY_SHIP', 'INVOICE_PENDING']);

const ou = ({ data, error }) => { if (error) throw Object.assign(new Error(error.message), { status: 400 }); return data; };
const so = (v) => String(v ?? '').replace(/\D/g, '');
const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const lotes = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));

// ---------------------------------------------------------------- funções puras

/** Id do anúncio no ERP: item sem variação = '<item>', variação = '<item>:<model>'. */
export function anuncioId(itemId, modelId) {
  return Number(modelId) > 0 ? `${itemId}:${modelId}` : String(itemId);
}
export function separarAnuncioId(id) {
  const [item, model] = String(id).split(':');
  return { item_id: Number(item), model_id: Number(model) || 0 };
}

/** Status da Shopee -> status usado por marketplace_registrar_pedido ('paid' registra a venda, 'cancelled' estorna). */
export function statusPedido(s) {
  if (s === 'CANCELLED') return 'cancelled';
  if (s === 'UNPAID') return 'unpaid';
  return 'paid'; // READY_TO_SHIP, PROCESSED, SHIPPED, COMPLETED, IN_CANCEL (ainda não cancelou), TO_RETURN, INVOICE_PENDING...
}

/** Estoque informado pela Shopee (stock_info_v2 nas versões atuais; stock_info nas antigas). */
export function estoqueShopee(o) {
  const v2 = o?.stock_info_v2;
  if (v2?.summary_info?.total_available_stock != null) return Number(v2.summary_info.total_available_stock);
  if (Array.isArray(v2?.seller_stock) && v2.seller_stock.length) return v2.seller_stock.reduce((s, x) => s + Number(x.stock || 0), 0);
  const v1 = Array.isArray(o?.stock_info) ? o.stock_info[0] : null;
  if (v1) return Number(v1.normal_stock ?? v1.current_stock ?? 0);
  return null;
}
export function precoShopee(o) {
  const p = Array.isArray(o?.price_info) ? o.price_info[0] : o?.price_info;
  const v = p?.current_price ?? p?.original_price;
  return v == null ? null : Number(v);
}
const gtinOk = (v) => (/^\d{8,14}$/.test(String(v || '').trim()) && !/^0+$/.test(String(v).trim()) ? String(v).trim() : null);

/** Nome da variação: model_name ou as opções do tier_index. */
export function nomeVariacao(model, tiers = []) {
  if (model.model_name) return model.model_name;
  return (model.tier_index || []).map((ix, t) => tiers[t]?.option_list?.[ix]?.option).filter(Boolean).join(' / ');
}

/** Anúncios (no formato de marketplace_ler_anuncios) de um item, uma linha por variação. */
export function anunciosDoItem(item, models, tiers, shopId) {
  const status = item.item_status === 'NORMAL' ? 'active' : item.item_status === 'UNLIST' ? 'paused' : String(item.item_status || '').toLowerCase();
  const base = { status, link: `https://shopee.com.br/product/${shopId}/${item.item_id}`, foto: item.image?.image_url_list?.[0] || null };
  if (!item.has_model || !models?.length) {
    return [{ ...base, anuncio_id: anuncioId(item.item_id, 0), titulo: item.item_name, estoque: estoqueShopee(item), preco: precoShopee(item),
      gtin: gtinOk(item.gtin_code), sku: item.item_sku || null }];
  }
  return models.map((m) => ({ ...base, anuncio_id: anuncioId(item.item_id, m.model_id),
    titulo: [item.item_name, nomeVariacao(m, tiers)].filter(Boolean).join(' — '), estoque: estoqueShopee(m), preco: precoShopee(m),
    gtin: gtinOk(m.gtin_code) || null, sku: m.model_sku || item.item_sku || null }));
}

const UFS = { ACRE: 'AC', ALAGOAS: 'AL', AMAPA: 'AP', AMAZONAS: 'AM', BAHIA: 'BA', CEARA: 'CE', 'DISTRITO FEDERAL': 'DF', 'ESPIRITO SANTO': 'ES',
  GOIAS: 'GO', MARANHAO: 'MA', 'MATO GROSSO': 'MT', 'MATO GROSSO DO SUL': 'MS', 'MINAS GERAIS': 'MG', PARA: 'PA', PARAIBA: 'PB', PARANA: 'PR',
  PERNAMBUCO: 'PE', PIAUI: 'PI', 'RIO DE JANEIRO': 'RJ', 'RIO GRANDE DO NORTE': 'RN', 'RIO GRANDE DO SUL': 'RS', RONDONIA: 'RO', RORAIMA: 'RR',
  'SANTA CATARINA': 'SC', 'SAO PAULO': 'SP', SERGIPE: 'SE', TOCANTINS: 'TO' };
export function ufDoEstado(s) {
  const t = semAcento(s);
  if (/^[A-Z]{2}$/.test(t) && Object.values(UFS).includes(t)) return t;
  return UFS[t] || null;
}

/**
 * Endereço do destinatário a partir do recipient_address da Shopee. Logradouro/número/complemento vêm do full_address (texto
 * separado por vírgulas), tirando as partes que repetem bairro, cidade, UF, CEP e país. Sem número reconhecível: 'S/N'.
 */
export function enderecoShopee(a = {}) {
  const uf = ufDoEstado(a.state) || ufDoEstado(a.region);
  const cidade = String(a.city || '').trim();
  const bairro = String(a.district || a.town || '').trim();
  const cep = so(a.zipcode).slice(0, 8);
  const ignorar = new Set([bairro, cidade, a.state, a.town, 'BRASIL', 'BRAZIL', 'BR', uf].filter(Boolean).map(semAcento));
  const partes = String(a.full_address || '').split(',').map((p) => p.trim()).filter(Boolean)
    .filter((p) => !ignorar.has(semAcento(p)) && so(p) !== cep && !ignorar.has(semAcento(p.replace(/\s*[-/]\s*[A-Z]{2}$/i, ''))));
  const logradouro = partes.shift() || '';
  let numero = 'S/N';
  if (partes.length && /^(n[º°o.]?\s*)?\d+[a-z]?$|^s\/?n$/i.test(partes[0])) numero = partes.shift().replace(/^n[º°o.]?\s*/i, '').toUpperCase();
  return { logradouro, numero, complemento: partes.join(', ') || null, bairro: bairro || null, cidade, uf, cep };
}

/** Forma de pagamento da NF-e conforme o meio usado pelo comprador na Shopee. */
export function formaPagamentoShopee(metodo) {
  const m = semAcento(metodo);
  if (/PIX/.test(m)) return { forma: 'pix' };
  if (/BOLETO/.test(m)) return { forma: 'boleto' };
  if (/DEBIT/.test(m)) return { forma: 'debito' };
  if (/CREDIT|CARTAO|CARD/.test(m)) return { forma: 'credito' };
  return { forma: 'outros', descricao: 'SHOPEE' };
}

/** Pedido da Shopee (get_order_detail) -> corpo de marketplace_registrar_pedido + dados do comprador. */
export function pedidoDaShopee(o) {
  const itens = (o.item_list || []).map((i) => ({
    anuncio_id: anuncioId(i.item_id, i.model_id), titulo: [i.item_name, i.model_name].filter(Boolean).join(' — '),
    quantidade: Number(i.model_quantity_purchased || 0), preco_unitario: Number(i.model_discounted_price || i.model_original_price || 0),
  }));
  const quando = Number(o.pay_time || o.create_time || 0);
  const a = o.recipient_address || {};
  return {
    pedido: { canal: CANAL, pedido_id: String(o.order_sn), status: statusPedido(o.order_status), data: quando ? new Date(quando * 1000).toISOString() : null,
      total: r2(itens.reduce((s, i) => s + i.quantidade * i.preco_unitario, 0)), itens },
    status_canal: o.order_status || null,
    comprador: { nome: a.name || o.buyer_username || null, cpf: so(o.buyer_cpf_id) || null, telefone: so(a.phone) || null,
      usuario: o.buyer_username || null, pagamento: o.payment_method || null, endereco: enderecoShopee(a) },
    nota_canal_chave: so(o.invoice_data?.access_key) || null,
  };
}

// ---------------------------------------------------------------- anúncios e estoque

async function emParalelo(lista, n, fn) {
  const out = new Array(lista.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, lista.length) }, async () => {
    while (i < lista.length) { const k = i++; out[k] = await fn(lista[k], k); }
  }));
  return out;
}

/** Lê os anúncios (ativos e pausados) e as variações da loja e grava/atualiza no ERP (vincula pelo GTIN o que der). */
export async function lerAnunciosShopee(sb) {
  const loja = await lojaShopee(sb);
  const ids = [];
  for (let offset = 0, voltas = 0; voltas < 100; voltas++) {
    const r = (await chamarShopee('/api/v2/product/get_item_list', { loja, query: { offset, page_size: 100, item_status: ['NORMAL', 'UNLIST'] } })).response || {};
    ids.push(...(r.item || []).map((i) => i.item_id));
    if (!r.has_next_page) break;
    offset = r.next_offset;
  }
  const itens = (await emParalelo(lotes(ids, 50), 3, async (l) =>
    (await chamarShopee('/api/v2/product/get_item_base_info', { loja, query: { item_id_list: l.join(',') } })).response?.item_list || [])).flat();
  const lista = (await emParalelo(itens, 5, async (it) => {
    if (!it.has_model) return anunciosDoItem(it, null, null, loja.shop_id);
    const r = (await chamarShopee('/api/v2/product/get_model_list', { loja, query: { item_id: it.item_id } })).response || {};
    return anunciosDoItem(it, r.model || [], r.tier_variation || [], loja.shop_id);
  })).flat();
  return ou(await sb.rpc('marketplace_ler_anuncios', { p_canal: CANAL, p: lista }));
}

/** Envia à Shopee a quantidade calculada dos anúncios pendentes (agrupados por item). Devolve { enviados, erros }. */
export async function enviarEstoqueShopee(sb) {
  if (!shopeeConfigurada()) return { enviados: 0, erros: 0, desligado: true };
  const pend = ou(await sb.rpc('marketplace_pendentes', { p_canal: CANAL, p_limite: 60 }));
  if (!pend?.length) return { enviados: 0, erros: 0 };
  const loja = await lojaShopee(sb);
  const porItem = new Map();
  for (const p of pend) {
    const { item_id, model_id } = separarAnuncioId(p.anuncio_id);
    if (!porItem.has(item_id)) porItem.set(item_id, []);
    porItem.get(item_id).push({ anuncio_id: p.anuncio_id, model_id, quantidade: Math.max(Math.floor(Number(p.quantidade) || 0), 0) });
  }
  const resultados = (await emParalelo([...porItem], 4, async ([itemId, linhas]) => {
    try {
      const r = (await chamarShopee('/api/v2/product/update_stock', { loja, metodo: 'POST', corpo: {
        item_id: itemId, stock_list: linhas.map((l) => ({ model_id: l.model_id, seller_stock: [{ stock: l.quantidade }] })) } })).response || {};
      const falhas = new Map((r.failure_list || []).map((f) => [Number(f.model_id || 0), f.failed_reason || 'recusado']));
      return linhas.map((l) => (falhas.has(l.model_id)
        ? { anuncio_id: l.anuncio_id, ok: false, erro: falhas.get(l.model_id) }
        : { anuncio_id: l.anuncio_id, ok: true, quantidade: l.quantidade }));
    } catch (e) {
      return linhas.map((l) => ({ anuncio_id: l.anuncio_id, ok: false, erro: e.message }));
    }
  })).flat();
  ou(await sb.rpc('marketplace_registrar_envio', { p_canal: CANAL, p: resultados }));
  return { enviados: resultados.filter((r) => r.ok).length, erros: resultados.filter((r) => !r.ok).length };
}

// ---------------------------------------------------------------- pedidos

/** Importa os pedidos alterados desde a última leitura (com 15 min de folga) ou desde `desde`; registra as vendas no ERP. */
export async function importarPedidosShopee(sb, { desde } = {}) {
  const cfg = ou(await sb.from('marketplace_config').select('*').eq('canal', CANAL).single());
  if (!cfg.importar_vendas && !desde) return { lidos: 0, desligado: true };
  const loja = await lojaShopee(sb);
  const fim = Math.floor(Date.now() / 1000);
  let ini = Math.floor(new Date(desde || new Date(new Date(cfg.ultimo_pedido_em || Date.now() - 2 * 86400000).getTime() - 15 * 60000)).getTime() / 1000);
  ini = Math.max(ini, fim - 90 * 86400);
  const sns = new Set();
  for (let de = ini; de < fim; de += 14 * 86400) { // a Shopee aceita janelas de até 15 dias
    const ate = Math.min(de + 14 * 86400, fim);
    let cursor = '';
    for (let voltas = 0; voltas < 50; voltas++) {
      const r = (await chamarShopee('/api/v2/order/get_order_list', { loja, query: { time_range_field: 'update_time', time_from: de, time_to: ate, page_size: 100, cursor } })).response || {};
      for (const o of r.order_list || []) sns.add(o.order_sn);
      if (!r.more) break;
      cursor = r.next_cursor;
    }
  }
  const pedidos = (await emParalelo(lotes([...sns], 50), 3, async (l) =>
    (await chamarShopee('/api/v2/order/get_order_detail', { loja, query: { order_sn_list: l.join(','), response_optional_fields: CAMPOS_PEDIDO } })).response?.order_list || [])).flat();
  const resumo = { lidos: pedidos.length, registrados: 0, estornados: 0, pendentes_vinculo: 0 };
  for (const o of pedidos) {
    const p = pedidoDaShopee(o);
    const r = ou(await sb.rpc('marketplace_registrar_pedido', { p: p.pedido }));
    const extra = { status_canal: p.status_canal, comprador: p.comprador };
    if (p.nota_canal_chave) extra.nota_canal_chave = p.nota_canal_chave;
    ou(await sb.from('marketplace_pedidos').update(extra).eq('canal', CANAL).eq('pedido_id', p.pedido.pedido_id));
    if (r.acao === 'registrado') resumo.registrados += 1;
    if (r.acao === 'estornado') resumo.estornados += 1;
    if (r.acao === 'pendente_vinculo') resumo.pendentes_vinculo += 1;
  }
  if (!desde) ou(await sb.from('marketplace_config').update({ ultimo_pedido_em: new Date(fim * 1000).toISOString() }).eq('canal', CANAL));
  return resumo;
}

// ---------------------------------------------------------------- NF-e do pedido

/** Cliente do ERP para a NF-e: pelo CPF/CNPJ (completa o endereço se faltar) ou cadastrado com os dados da Shopee. */
async function clienteDoComprador(sb, c) {
  const doc = so(c.cpf);
  if (!documentoValido(doc)) throw new Error('Pedido sem CPF/CNPJ válido do comprador (a Shopee não informou)');
  const e = c.endereco || {};
  if (!e.uf || !e.cidade) throw new Error('Endereço do comprador sem cidade/UF');
  const cidades = ou(await sb.from('cidades').select('id, nome, ibge').eq('uf', e.uf));
  const cidade = cidades.find((x) => semAcento(x.nome) === semAcento(e.cidade) && x.ibge);
  if (!cidade) throw new Error(`Cidade não encontrada no cadastro: ${e.cidade}/${e.uf}`);
  const fmt = doc.length === 11 ? doc.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : doc.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  const endereco = { cep: e.cep || null, endereco: e.logradouro || null, numero: e.numero || 'S/N', complemento: e.complemento || null,
    bairro: e.bairro || null, cidade_id: cidade.id };
  const existente = ou(await sb.from('clientes').select('id, endereco, cidade_id').in('cpf_cnpj', [doc, fmt]).order('ativo', { ascending: false }).order('id').limit(1))[0];
  if (existente) {
    if (!existente.endereco || !existente.cidade_id) ou(await sb.from('clientes').update(endereco).eq('id', existente.id));
    return existente.id;
  }
  return ou(await sb.from('clientes').insert({ nome: String(c.nome || 'CLIENTE SHOPEE').toUpperCase().slice(0, 100), tipo_pessoa: doc.length === 14 ? 'J' : 'F',
    cpf_cnpj: doc, celular: c.telefone || null, ...endereco, observacoes: `Cadastrado pela Shopee${c.usuario ? ` (usuário ${c.usuario})` : ''}`,
    criado_em: new Date().toISOString().slice(0, 10) }).select('id').single()).id;
}

/** Emite a NF-e (modelo 55) de um pedido da Shopee já registrado como venda. Grava o resultado no pedido. */
export async function emitirNotaPedidoShopee(sb, pedidoId, usuario = USUARIO_AUTO) {
  const p = ou(await sb.from('marketplace_pedidos').select('*').eq('canal', CANAL).eq('pedido_id', String(pedidoId)).maybeSingle());
  if (!p) throw Object.assign(new Error('Pedido não encontrado'), { status: 400 });
  if (!p.venda_id || p.estornado_em) throw Object.assign(new Error('O pedido não tem venda registrada no ERP (vincule os anúncios ou confira se foi cancelado)'), { status: 400 });
  if (p.nota_canal_chave) throw Object.assign(new Error('A Shopee já tem uma NF-e neste pedido'), { status: 400 });
  if (p.nota_fiscal_id) {
    const n = ou(await sb.from('notas_fiscais').select('status, numero').eq('id', p.nota_fiscal_id).single());
    if (['autorizada', 'processando'].includes(n.status)) throw Object.assign(new Error(`O pedido já tem a NF-e ${n.numero} (${n.status})`), { status: 400 });
  }
  try {
    const conexao = ou(await sb.from('shopee_auth').select('shop_nome, shop_id').eq('id', 1).maybeSingle());
    const idLoja = String(conexao?.shop_nome || conexao?.shop_id || '').trim();
    const clienteId = await clienteDoComprador(sb, p.comprador || {});
    const itens = ou(await sb.from('venda_itens').select('produto_id, quantidade, preco_unitario').eq('venda_id', p.venda_id).order('item'));
    if (!itens.length) throw new Error('Venda sem itens');
    const total = r2(itens.reduce((s, i) => s + r2(Number(i.quantidade) * Number(i.preco_unitario)), 0));
    const pg = formaPagamentoShopee(p.comprador?.pagamento);
    ou(await sb.from('vendas').update({ cliente_id: clienteId, documento_fiscal: 'nfe' }).eq('id', p.venda_id));
    const nota = await emitirNota(sb, usuario, {
      modelo: 55, venda_id: p.venda_id, cliente_id: clienteId,
      itens: itens.map((i) => ({ produto_id: i.produto_id, quantidade: Number(i.quantidade), valor_unitario: Number(i.preco_unitario) })),
      pagamentos: [{ ...pg, valor: total }], inf_complementar: `PEDIDO SHOPEE ${p.pedido_id}`,
    }, { intermediador: { cnpj: CNPJ_SHOPEE, id: idLoja } });
    ou(await sb.from('marketplace_pedidos').update({ nota_fiscal_id: nota.id, nota_erro: ['rejeitada', 'erro', 'denegada'].includes(nota.status) ? nota.motivo : null })
      .eq('canal', CANAL).eq('pedido_id', p.pedido_id));
    if (nota.status === 'autorizada') ou(await sb.from('vendas').update({ numero_nfe: nota.numero }).eq('id', p.venda_id));
    return nota;
  } catch (e) {
    ou(await sb.from('marketplace_pedidos').update({ nota_erro: String(e.message).slice(0, 500) }).eq('canal', CANAL).eq('pedido_id', p.pedido_id));
    throw Object.assign(e, { status: e.status || 400 });
  }
}

/**
 * Manda o XML da NF-e autorizada à Shopee (upload_invoice_doc, file_type 4 = XML). A Shopee valida a nota na SEFAZ: só depois de
 * ~5 min da autorização, e só em produção. "Access Key duplicated" = a Shopee já tem a nota.
 */
export async function enviarNotaShopee(sb, pedidoId) {
  const p = ou(await sb.from('marketplace_pedidos').select('pedido_id, nota_fiscal_id, nota_canal_chave').eq('canal', CANAL).eq('pedido_id', String(pedidoId)).single());
  if (p.nota_canal_chave) return { ok: true, ja_tinha: true };
  if (!p.nota_fiscal_id) throw Object.assign(new Error('Pedido sem NF-e emitida'), { status: 400 });
  const n = ou(await sb.from('notas_fiscais').select('id, status, ambiente, chave, emitida_em').eq('id', p.nota_fiscal_id).single());
  if (n.status !== 'autorizada') throw Object.assign(new Error('A NF-e do pedido não está autorizada'), { status: 400 });
  if (n.ambiente !== 'producao') throw Object.assign(new Error('NF-e de homologação não vai para a Shopee (sem valor fiscal)'), { status: 400 });
  const loja = await lojaShopee(sb);
  const arq = await xmlNota(sb, n.id);
  const form = new FormData();
  form.append('order_sn', p.pedido_id);
  form.append('file_type', '4');
  form.append('file', new Blob([Buffer.from(arq.base64, 'base64')], { type: 'application/xml' }), arq.nome);
  const fim = (campos) => sb.from('marketplace_pedidos').update(campos).eq('canal', CANAL).eq('pedido_id', p.pedido_id);
  try {
    await chamarShopee('/api/v2/order/upload_invoice_doc', { loja, metodo: 'POST', form, tempo: 30000 });
  } catch (e) {
    if (!/duplicat/i.test(e.message)) { ou(await fim({ nota_canal_erro: String(e.message).slice(0, 500) })); throw e; }
  }
  ou(await fim({ nota_canal_chave: n.chave, nota_canal_enviada_em: new Date().toISOString(), nota_canal_erro: null }));
  return { ok: true };
}

/**
 * Rotina das notas (agendada): reconsulta as que ficaram processando, envia à Shopee as autorizadas há 5 min e, com a NF-e
 * automática ligada, emite as dos pedidos que aguardam envio. Erros ficam no pedido (nota_erro / nota_canal_erro), sem nova tentativa
 * automática de emissão: corrige-se o cadastro e emite pela tela.
 */
export async function processarNotasShopee(sb, { limiteEmissao = 2 } = {}) {
  const cfg = ou(await sb.from('marketplace_config').select('emitir_nfe').eq('canal', CANAL).single());
  const out = { consultadas: 0, enviadas: 0, emitidas: 0, erros: 0 };
  const comNota = ou(await sb.from('marketplace_pedidos').select('pedido_id, nota_fiscal_id, notas_fiscais(status, ambiente, emitida_em)')
    .eq('canal', CANAL).not('nota_fiscal_id', 'is', null).is('nota_canal_chave', null).is('estornado_em', null).order('data', { ascending: false }).limit(20));
  for (const p of comNota) {
    const n = p.notas_fiscais;
    // envio recusado: tenta de novo por 2 dias (a Shopee recusa nota recém-autorizada), depois fica para a tela
    if (n?.emitida_em && Date.now() - new Date(n.emitida_em).getTime() > 2 * 86400000) continue;
    try {
      if (n?.status === 'processando') { await consultarNota(sb, p.nota_fiscal_id); out.consultadas += 1; }
      else if (n?.status === 'autorizada' && n.ambiente === 'producao' && Date.now() - new Date(n.emitida_em).getTime() > 5 * 60000) {
        await enviarNotaShopee(sb, p.pedido_id); out.enviadas += 1;
      }
    } catch { out.erros += 1; }
  }
  if (!cfg.emitir_nfe) return out;
  const fila = ou(await sb.from('marketplace_pedidos').select('pedido_id, status_canal').eq('canal', CANAL).not('venda_id', 'is', null)
    .is('nota_fiscal_id', null).is('nota_canal_chave', null).is('nota_erro', null).is('estornado_em', null).order('data').limit(20))
    .filter((p) => AGUARDANDO_ENVIO.has(p.status_canal)).slice(0, limiteEmissao);
  for (const p of fila) {
    try { await emitirNotaPedidoShopee(sb, p.pedido_id); out.emitidas += 1; } catch { out.erros += 1; }
  }
  return out;
}

/** Rotina completa (agendada e depois das vendas do PDV): pedidos novos -> estoque; notas só quando `notas`. */
export async function sincronizarShopee(sb, { notas = false } = {}) {
  if (!shopeeConfigurada()) return { desligado: true };
  const conexao = ou(await sb.from('shopee_auth').select('id').eq('id', 1).maybeSingle());
  if (!conexao) return { desconectada: true };
  await lojaShopee(sb); // renova o acesso mesmo com tudo desligado (o refresh_token vence em ~30 dias sem uso)
  const cfg = ou(await sb.from('marketplace_config').select('sincronizar, importar_vendas').eq('canal', CANAL).single());
  const out = {};
  if (cfg.importar_vendas) out.pedidos = await importarPedidosShopee(sb);
  if (cfg.sincronizar) out.estoque = await enviarEstoqueShopee(sb);
  if (notas && cfg.importar_vendas) out.notas = await processarNotasShopee(sb);
  return out;
}
