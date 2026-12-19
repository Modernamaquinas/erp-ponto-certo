// Avisos no celular (Web Push) — qualquer usuário logado, para os próprios aparelhos.
//   GET  /api/avisos                                  -> { configurado, chave, aparelhos }   (chave pública VAPID)
//   POST /api/avisos { acao: 'inscrever', inscricao, aparelho? }   guarda a inscrição deste aparelho
//   POST /api/avisos { acao: 'cancelar', endpoint }               desliga os avisos neste aparelho
//   POST /api/avisos { acao: 'testar' }                           manda uma notificação de teste aos aparelhos do usuário
import { supabaseServico, exigirUsuario, rota, ErroHttp } from './_lib/supabase.js';
import { avisosConfigurados, enviarPush } from './_lib/avisos.js';

const TODOS = ['admin', 'financeiro', 'vendedor'];

export default rota(async (req, res) => {
  const usuario = await exigirUsuario(req, TODOS);
  const sb = supabaseServico();

  if (req.method === 'GET') {
    const { count } = await sb.from('push_inscricoes').select('id', { count: 'exact', head: true }).eq('user_id', usuario.id);
    return res.json({ configurado: avisosConfigurados(), chave: process.env.VAPID_PUBLIC_KEY || null, aparelhos: count || 0 });
  }
  if (req.method !== 'POST') throw new ErroHttp(405, 'Método não suportado');
  const c = req.body || {};

  switch (c.acao) {
    case 'inscrever': {
      const i = c.inscricao || {};
      if (!/^https:\/\//.test(i.endpoint || '') || !i.keys?.p256dh || !i.keys?.auth) throw new ErroHttp(400, 'Inscrição inválida');
      const { error } = await sb.from('push_inscricoes').upsert({ user_id: usuario.id, endpoint: i.endpoint, p256dh: i.keys.p256dh,
        auth: i.keys.auth, aparelho: String(c.aparelho || '').slice(0, 200) || null }, { onConflict: 'endpoint' });
      if (error) throw error;
      return res.json({ ok: true });
    }
    case 'cancelar': {
      if (c.endpoint) await sb.from('push_inscricoes').delete().eq('user_id', usuario.id).eq('endpoint', String(c.endpoint));
      return res.json({ ok: true });
    }
    case 'testar': {
      if (!avisosConfigurados()) throw new ErroHttp(400, 'Avisos não configurados no servidor (chaves VAPID)');
      const { data } = await sb.from('push_inscricoes').select('id, endpoint, p256dh, auth').eq('user_id', usuario.id);
      if (!data?.length) throw new ErroHttp(400, 'Nenhum aparelho com avisos ativos');
      const r = await enviarPush(sb, data, { titulo: '🔔 Teste de aviso', corpo: 'Os avisos de entrega estão funcionando neste aparelho.', url: '/#/', tag: 'teste' });
      return res.json(r);
    }
    default:
      throw new ErroHttp(400, 'Ação inválida');
  }
});
