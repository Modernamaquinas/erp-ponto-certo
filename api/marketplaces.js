// POST /api/marketplaces { acao } — Mercado Livre (Shopee no mesmo modelo, depois). admin/financeiro.
//   status                       -> { configurado, config }
//   ml_ler_anuncios              -> lê os anúncios da Ponto Certo no ML e vincula pelo GTIN
//   ml_sincronizar               -> importa pedidos novos e envia o estoque dos anúncios pendentes
//   ml_importar_pedidos { desde } -> reimporta pedidos desde a data (ISO)
//   painel_enviar                -> envia as vendas dos dias encerrados ao painel de caixa (dez/2026 em diante)
//   shopee_conectar              -> { url } da autorização da loja na Shopee (volta em GET ?shopee_retorno=1)
//   shopee_ler_anuncios / shopee_sincronizar / shopee_importar_pedidos { desde }
//   shopee_emitir_nota { pedido_id } / shopee_enviar_nota { pedido_id }  -> NF-e do pedido e envio do XML à Shopee
// GET /api/marketplaces?shopee_retorno=1&estado&code&shop_id: retorno da autorização (estado assinado), volta para /#/marketplaces.
// POST /api/marketplaces?cron=1 com x-cron-secret = MARKETPLACE_CRON_SECRET: rotina agendada (pg_cron), sem usuário.
import { timingSafeEqual } from 'node:crypto';
import { supabaseServico, exigirUsuario, rota, ErroHttp } from './_lib/supabase.js';
import { mlConfigurado, lerAnunciosMl, sincronizarMl, importarPedidosMl, enviarEstoqueMl } from './_lib/marketplaces.js';
import { enviarCaixaPainel } from './_lib/painel.js';
import { shopeeConfigurada, urlAutorizacao, criarEstado, estadoValido, conectarLoja, lerConexao } from './_lib/shopee.js';
import { lerAnunciosShopee, sincronizarShopee, importarPedidosShopee, processarNotasShopee, emitirNotaPedidoShopee, enviarNotaShopee } from './_lib/shopeeLoja.js';

export const config = { maxDuration: 60 };

function cronOk(req) {
  const esperado = process.env.MARKETPLACE_CRON_SECRET || '';
  const veio = String(req.headers['x-cron-secret'] || '');
  return esperado.length >= 24 && veio.length === esperado.length && timingSafeEqual(Buffer.from(veio), Buffer.from(esperado));
}

const origem = (req) => `https://${req.headers['x-forwarded-host'] || req.headers.host}`;

async function retornoShopee(req, res) {
  const q = req.query;
  let destino = '/#/marketplaces?aba=shopee_anuncios&shopee=conectada';
  try {
    if (!estadoValido(q.estado)) throw new Error('Link de autorização vencido. Clique em "Conectar loja Shopee" de novo.');
    await conectarLoja(supabaseServico(), { code: q.code, shopId: q.shop_id });
  } catch (e) {
    destino = `/#/marketplaces?aba=shopee_anuncios&shopee_erro=${encodeURIComponent(String(e.message).slice(0, 300))}`;
  }
  res.setHeader('Location', destino);
  res.status(302).end();
}

export default rota(async (req, res) => {
  if (req.method === 'GET' && req.query?.shopee_retorno) return retornoShopee(req, res);
  if (req.method !== 'POST') throw new ErroHttp(405, 'Use POST');
  const sb = supabaseServico();
  if (req.query?.cron) {
    if (!cronOk(req)) throw new ErroHttp(401, 'Não autorizado');
    const desligado = Promise.resolve({ desligado: true });
    const [ml, painel, shopee] = await Promise.allSettled([mlConfigurado() ? sincronizarMl(sb) : desligado, mlConfigurado() ? enviarCaixaPainel(sb) : desligado,
      sincronizarShopee(sb, { notas: true })]);
    const r = (p) => (p.status === 'fulfilled' ? p.value : { erro: String(p.reason?.message || p.reason) });
    return res.json({ ok: true, mercadolivre: r(ml), painel: r(painel), shopee: r(shopee) });
  }
  const usuario = await exigirUsuario(req, ['admin', 'financeiro']);
  const c = req.body || {};
  switch (c.acao) {
    case 'status': {
      const { data } = await sb.from('marketplace_config').select('*').order('canal');
      return res.json({ configurado: mlConfigurado(), config: data || [],
        shopee: { configurado: shopeeConfigurada(), ambiente: process.env.SHOPEE_AMBIENTE === 'teste' ? 'teste' : 'producao', conexao: await lerConexao(sb) } });
    }
    case 'ml_ler_anuncios':
      return res.json(await lerAnunciosMl(sb));
    case 'ml_sincronizar': {
      const { data: cfg } = await sb.from('marketplace_config').select('importar_vendas').eq('canal', 'mercadolivre').single();
      const pedidos = cfg?.importar_vendas ? await importarPedidosMl(sb) : null;
      return res.json({ pedidos, estoque: await enviarEstoqueMl(sb) });
    }
    case 'ml_importar_pedidos': {
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(c.desde || ''))) throw new ErroHttp(400, 'Informe a data inicial');
      return res.json(await importarPedidosMl(sb, { desde: new Date(`${String(c.desde).slice(0, 10)}T00:00:00-03:00`).toISOString() }));
    }
    case 'shopee_conectar':
      return res.json({ url: urlAutorizacao(`${origem(req)}/api/marketplaces?shopee_retorno=1&estado=${criarEstado()}`) });
    case 'shopee_ler_anuncios':
      return res.json(await lerAnunciosShopee(sb));
    case 'shopee_sincronizar': {
      const r = await sincronizarShopee(sb);
      return res.json({ ...r, notas: await processarNotasShopee(sb) });
    }
    case 'shopee_importar_pedidos': {
      if (!/^d{4}-d{2}-d{2}/.test(String(c.desde || ''))) throw new ErroHttp(400, 'Informe a data inicial');
      return res.json(await importarPedidosShopee(sb, { desde: new Date(`${String(c.desde).slice(0, 10)}T00:00:00-03:00`).toISOString() }));
    }
    case 'shopee_emitir_nota':
      return res.json({ nota: await emitirNotaPedidoShopee(sb, c.pedido_id, { nome: usuario.nome }) });
    case 'shopee_enviar_nota':
      return res.json(await enviarNotaShopee(sb, c.pedido_id));
    case 'painel_enviar':
      return res.json(await enviarCaixaPainel(sb));
    default:
      throw new ErroHttp(400, 'Ação inválida');
  }
});
