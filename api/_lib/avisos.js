// Avisos por Web Push (notificação do sistema no celular/PC, mesmo com o ERP fechado).
// Chaves VAPID na Vercel: VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY (scripts/configurar-avisos.mjs). Trocar as chaves invalida
// as inscrições: cada aparelho precisa ativar de novo.
import webpush from 'web-push';

const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const avisosConfigurados = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

let pronto = false;
function configurar() {
  if (pronto) return;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://erp-ponto-certo.vercel.app', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  pronto = true;
}

/** Envia { titulo, corpo, url, tag } para as inscrições dadas; apaga as que o navegador já descartou (404/410). */
export async function enviarPush(sb, inscricoes, mensagem) {
  if (!avisosConfigurados() || !inscricoes.length) return { enviados: 0, falhas: 0 };
  configurar();
  const carga = JSON.stringify(mensagem);
  let enviados = 0; let falhas = 0;
  const mortas = []; const usadas = [];
  await Promise.all(inscricoes.map(async (i) => {
    try {
      await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, carga, { TTL: 86400, urgency: 'high' });
      enviados++; usadas.push(i.id);
    } catch (e) {
      falhas++;
      if (e.statusCode === 404 || e.statusCode === 410) mortas.push(i.id);
      else console.error('push', e.statusCode, e.body || e.message);
    }
  }));
  if (mortas.length) await sb.from('push_inscricoes').delete().in('id', mortas);
  if (usadas.length) await sb.from('push_inscricoes').update({ usado_em: new Date().toISOString() }).in('id', usadas);
  return { enviados, falhas };
}

/** Texto da notificação de uma venda com entrega (testado em tests/avisos.test.mjs). */
export function mensagemEntrega(v) {
  const [a, m, d] = String(v.entrega_data || '').split('-');
  const quando = [v.entrega_data ? `${d}/${m}/${a}` : '', v.entrega_horario || ''].filter(Boolean).join(' ');
  const corpo = [
    v.entrega_nome || v.cliente_nome || '',
    v.endereco_entrega || '',
    quando ? `Entregar: ${quando}` : 'Sem data marcada',
    v.entrega_telefone ? `Tel.: ${v.entrega_telefone}` : '',
    `Total ${moeda(v.total)}`,
  ].filter(Boolean).join('\n');
  return { titulo: `🚚 Nova entrega — venda ${v.id}`, corpo, url: `/#/vendas?numero=${v.id}`, tag: `entrega-${v.id}` };
}

/** Avisa todos os responsáveis por entregas (ativos) de uma venda com entrega. Nunca lança erro. */
export async function avisarEntrega(sb, vendaId) {
  try {
    if (!avisosConfigurados()) return { erro: 'avisos não configurados' };
    const { data: v } = await sb.from('vendas').select('id, total, entrega, entrega_nome, entrega_telefone, entrega_data, entrega_horario, endereco_entrega, clientes(nome)')
      .eq('id', vendaId).maybeSingle();
    if (!v?.entrega) return null;
    const { data: resp } = await sb.from('perfis').select('user_id').eq('responsavel_entregas', true).eq('ativo', true);
    const ids = (resp || []).map((p) => p.user_id);
    if (!ids.length) return { enviados: 0, falhas: 0 };
    const { data: inscricoes } = await sb.from('push_inscricoes').select('id, endpoint, p256dh, auth').in('user_id', ids);
    return await enviarPush(sb, inscricoes || [], mensagemEntrega({ ...v, cliente_nome: v.clientes?.nome }));
  } catch (e) {
    console.error('aviso de entrega', e);
    return { erro: e.message };
  }
}
