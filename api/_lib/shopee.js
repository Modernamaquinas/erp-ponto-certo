// Cliente da Shopee Open Platform v2 (loja da Ponto Certo). Variáveis (Vercel e .env):
//   SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY   do app "Seller In-House System" (open.shopee.com → App Management)
//   SHOPEE_AMBIENTE                          'producao' (padrão) ou 'teste' (sandbox, com o Partner ID/Key de teste)
//   SHOPEE_API_URL                           opcional: troca o host (ex.: https://partner.shopeemobile.com)
// Assinatura: HMAC-SHA256 (hex) com a Partner Key sobre partner_id + caminho + timestamp [+ access_token + shop_id nas APIs da loja].
// Tokens em shopee_auth (028): access_token ~4 h, refresh_token ~30 dias e muda a cada renovação (a rotina de 5 min mantém vivo).
// A documentação oficial (open.shopee.com) não abre para leitura automática: hosts, caminhos e campos seguem o SDK
// QuoVadis86/shopee-sdk e o relato do next_erp #1522. Conferir no sandbox antes de ligar em produção.
//   SHOPEE_PROXY_URL                         http://usuario:senha@IP:porta do servidor de IP fixo (IP Whitelist da Shopee)
import { createHmac, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

const HOSTS = {
  producao: 'https://openplatform.shopee.com.br',
  teste: 'https://openplatform.sandbox.test-stable.shopee.sg',
};
const RENOVAR_ANTES_MS = 15 * 60000;
const VALIDADE_ESTADO_MS = 30 * 60000;

export class ErroShopee extends Error {
  constructor(codigo, mensagem, status = 502) {
    super(`Shopee: ${mensagem || codigo}${codigo && mensagem ? ` (${codigo})` : ''}`);
    this.codigo = codigo;
    this.status = status;
  }
}

export function shopeeConfigurada() {
  return Boolean(process.env.SHOPEE_PARTNER_ID && process.env.SHOPEE_PARTNER_KEY);
}

function exigirConfig() {
  if (!shopeeConfigurada()) throw new ErroShopee('', 'integração não configurada (SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY)', 503);
  return { pid: Number(process.env.SHOPEE_PARTNER_ID), chave: process.env.SHOPEE_PARTNER_KEY };
}

export function hostShopee() {
  return (process.env.SHOPEE_API_URL || HOSTS[process.env.SHOPEE_AMBIENTE === 'teste' ? 'teste' : 'producao']).replace(/\/+$/, '');
}

/** HMAC-SHA256 em hex das partes concatenadas. */
export function assinar(chave, ...partes) {
  return createHmac('sha256', chave).update(partes.join('')).digest('hex');
}

/**
 * Chamada à API. `loja` = { shop_id, access_token } para as APIs da loja; sem ela, assinatura pública.
 * query aceita arrays (parâmetro repetido). corpo = JSON; form = FormData (multipart).
 */
export async function chamarShopee(caminho, { metodo = 'GET', query = {}, corpo, form, loja, tempo = 25000 } = {}) {
  const { pid, chave } = exigirConfig();
  const ts = Math.floor(Date.now() / 1000);
  const q = new URLSearchParams({ partner_id: String(pid), timestamp: String(ts) });
  if (loja) {
    q.set('access_token', loja.access_token);
    q.set('shop_id', String(loja.shop_id));
    q.set('sign', assinar(chave, pid, caminho, ts, loja.access_token, loja.shop_id));
  } else {
    q.set('sign', assinar(chave, pid, caminho, ts));
  }
  for (const [k, v] of Object.entries(query)) {
    if (v == null || v === '') continue;
    for (const x of Array.isArray(v) ? v : [v]) q.append(k, String(x));
  }
  let r, texto;
  try {
    const op = {
      method: metodo,
      headers: corpo ? { 'Content-Type': 'application/json' } : undefined,
      body: form || (corpo ? JSON.stringify(corpo) : undefined),
      signal: AbortSignal.timeout(tempo),
    };
    const url = `${hostShopee()}${caminho}?${q}`;
    r = process.env.SHOPEE_PROXY_URL ? await viaProxy(url, op, process.env.SHOPEE_PROXY_URL) : await fetch(url, op);
    texto = await r.text();
  } catch (e) {
    throw new ErroShopee('', e.name === 'TimeoutError' || e.name === 'AbortError' ? 'sem resposta (tempo esgotado)' : e.message);
  }
  let j;
  try { j = texto ? JSON.parse(texto) : {}; } catch { j = { error: `http_${r.status}`, message: texto.slice(0, 200) }; }
  if (j.error) throw new ErroShopee(j.error, j.message, r.status >= 500 ? 502 : 400);
  if (!r.ok) throw new ErroShopee(`http_${r.status}`, j.message || `HTTP ${r.status}`);
  return j;
}

// ---------------------------------------------------------------- túnel pelo servidor de IP fixo

/**
 * A Shopee só aceita chamadas de IPs cadastrados (IP Whitelist) e a Vercel não tem IP fixo. Com SHOPEE_PROXY_URL
 * (http://usuario:senha@IP:porta, tinyproxy no VPS: docs/shopee-vps.md) a chamada abre um túnel CONNECT até a Shopee e o
 * TLS vai de ponta a ponta: o servidor só repassa bytes cifrados, não vê a Partner Key nem os tokens.
 * Devolve um Response, como o fetch.
 */
export async function viaProxy(url, { method = 'GET', headers = {}, body, signal } = {}, proxyUrl) {
  const alvo = new URL(url);
  const px = new URL(proxyUrl);
  // FormData/Blob/texto → bytes + Content-Type (o multipart gera o boundary)
  const pronto = body == null ? null : new Response(body);
  const dados = pronto ? Buffer.from(await pronto.arrayBuffer()) : null;
  const cab = { ...headers, Host: alvo.host, Connection: 'close' };
  if (dados) {
    if (!cab['Content-Type'] && pronto.headers.get('content-type')) cab['Content-Type'] = pronto.headers.get('content-type');
    cab['Content-Length'] = String(dados.length);
  }
  const auth = px.username ? `Basic ${Buffer.from(`${decodeURIComponent(px.username)}:${decodeURIComponent(px.password)}`).toString('base64')}` : null;
  const porta = alvo.port || 443;

  return new Promise((resolve, reject) => {
    let feito = false;
    const falha = (e) => { if (!feito) { feito = true; reject(e); } };
    const conexao = http.request({
      host: px.hostname, port: px.port || 80, method: 'CONNECT', path: `${alvo.hostname}:${porta}`,
      headers: { Host: `${alvo.hostname}:${porta}`, ...(auth ? { 'Proxy-Authorization': auth } : {}) },
    });
    const abortar = () => { const e = new Error('tempo esgotado'); e.name = 'TimeoutError'; conexao.destroy(e); falha(e); };
    if (signal) { if (signal.aborted) return abortar(); signal.addEventListener('abort', abortar, { once: true }); }
    conexao.on('error', (e) => falha(new Error(`servidor de IP fixo: ${e.message}`)));
    conexao.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return falha(new Error(`servidor de IP fixo recusou (HTTP ${res.statusCode}${res.statusCode === 407 ? ': usuário/senha' : ''})`));
      }
      const req = https.request({
        host: alvo.hostname, port: porta, method, path: alvo.pathname + alvo.search, headers: cab,
        createConnection: () => tls.connect({ socket, servername: alvo.hostname }),
      }, (resp) => {
        const partes = [];
        resp.on('data', (c) => partes.push(c));
        resp.on('error', falha);
        resp.on('end', () => {
          if (feito) return;
          feito = true;
          resolve(new Response(Buffer.concat(partes), { status: resp.statusCode }));
        });
      });
      req.on('error', falha);
      req.end(dados || undefined);
    });
    conexao.end();
  });
}

// ---------------------------------------------------------------- autorização da loja

const ou = ({ data, error }) => { if (error) throw Object.assign(new Error(error.message), { status: 400 }); return data; };

/** `estado` assinado que volta no redirect da Shopee: impede que alguém troque a loja conectada com um link forjado. */
export function criarEstado(agora = Date.now()) {
  const { chave } = exigirConfig();
  const exp = String(agora + VALIDADE_ESTADO_MS);
  return `${exp}.${assinar(chave, 'shopee-auth.', exp).slice(0, 32)}`;
}

export function estadoValido(estado, agora = Date.now()) {
  const { chave } = exigirConfig();
  const [exp, sig] = String(estado || '').split('.');
  if (!/^\d{13}$/.test(exp || '') || Number(exp) < agora || !sig) return false;
  const esperado = Buffer.from(assinar(chave, 'shopee-auth.', exp).slice(0, 32));
  const veio = Buffer.from(sig);
  return veio.length === esperado.length && timingSafeEqual(veio, esperado);
}

/** URL da tela de autorização da Shopee; volta em `retorno` com ?code=&shop_id=. */
export function urlAutorizacao(retorno) {
  const { pid, chave } = exigirConfig();
  const caminho = '/api/v2/shop/auth_partner';
  const ts = Math.floor(Date.now() / 1000);
  const q = new URLSearchParams({ partner_id: String(pid), timestamp: String(ts), sign: assinar(chave, pid, caminho, ts), redirect: retorno });
  return `${hostShopee()}${caminho}?${q}`;
}

const expiraEm = (j) => new Date(Date.now() + (Number(j.expire_in) || 4 * 3600) * 1000).toISOString();
const resp = (j) => (j.access_token ? j : j.response || j);

/** Troca o `code` do redirect pelos tokens e grava a loja (substitui a anterior). */
export async function conectarLoja(sb, { code, shopId }) {
  const { pid } = exigirConfig();
  const shop = Number(shopId);
  if (!code || !(shop > 0)) throw new ErroShopee('', 'retorno da autorização sem code/shop_id', 400);
  const j = resp(await chamarShopee('/api/v2/auth/token/get', { metodo: 'POST', corpo: { code: String(code), shop_id: shop, partner_id: pid } }));
  if (!j.access_token || !j.refresh_token) throw new ErroShopee('', 'a Shopee não devolveu os tokens da loja');
  const loja = { shop_id: shop, access_token: j.access_token };
  let nome = null;
  try { nome = (await chamarShopee('/api/v2/shop/get_shop_info', { loja })).shop_name || null; } catch { /* nome é só para a nota/tela */ }
  ou(await sb.from('shopee_auth').upsert({ id: 1, shop_id: shop, shop_nome: nome, access_token: j.access_token, refresh_token: j.refresh_token,
    expira_em: expiraEm(j), conectado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() }));
  return { shop_id: shop, shop_nome: nome };
}

export async function lerConexao(sb) {
  return ou(await sb.from('shopee_auth').select('shop_id, shop_nome, expira_em, conectado_em, atualizado_em').eq('id', 1).maybeSingle());
}

/**
 * Loja com access_token válido (renova se faltar pouco). A troca é condicional ao refresh_token lido: se outra execução renovou
 * no meio, usa o que ela gravou em vez de gastar o refresh_token velho.
 */
export async function lojaShopee(sb, { forcar = false } = {}) {
  const { pid } = exigirConfig();
  let a = ou(await sb.from('shopee_auth').select('*').eq('id', 1).maybeSingle());
  if (!a) throw new ErroShopee('', 'loja não conectada. Clique em "Conectar loja Shopee" em Marketplaces.', 400);
  if (forcar || new Date(a.expira_em).getTime() - Date.now() < RENOVAR_ANTES_MS) {
    let j;
    try {
      j = resp(await chamarShopee('/api/v2/auth/access_token/get', { metodo: 'POST', corpo: { refresh_token: a.refresh_token, partner_id: pid, shop_id: Number(a.shop_id) } }));
    } catch (e) {
      const atual = ou(await sb.from('shopee_auth').select('*').eq('id', 1).maybeSingle());
      if (atual && atual.refresh_token !== a.refresh_token) return { shop_id: Number(atual.shop_id), access_token: atual.access_token, shop_nome: atual.shop_nome };
      throw new ErroShopee(e.codigo, `não foi possível renovar o acesso (${e.message}). Conecte a loja de novo em Marketplaces.`, 400);
    }
    const gravado = ou(await sb.from('shopee_auth').update({ access_token: j.access_token, refresh_token: j.refresh_token || a.refresh_token,
      expira_em: expiraEm(j), atualizado_em: new Date().toISOString() }).eq('id', 1).eq('refresh_token', a.refresh_token).select());
    a = gravado?.length ? gravado[0] : ou(await sb.from('shopee_auth').select('*').eq('id', 1).single());
  }
  return { shop_id: Number(a.shop_id), access_token: a.access_token, shop_nome: a.shop_nome };
}
