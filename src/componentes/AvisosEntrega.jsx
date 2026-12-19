import { useEffect, useState } from 'react';
import { situacaoAvisos, ativarAvisos, desativarAvisos, testarAvisos } from '../lib/avisos.js';
import { Aviso, useAvisar } from './ui.jsx';

// Avisos de venda com entrega, para quem está marcado como responsável por entregas no cadastro de usuários.
// <AvisosEntrega /> no topo da página: convite para ativar neste aparelho (some quando ativo).
// <AvisosEntrega rodape /> no rodapé do menu: situação + testar / desligar.
const EVENTO = 'pc-avisos-mudou';
const ADIADO = 'pc-avisos-adiado';

function useSituacao() {
  const [s, setS] = useState(null);
  useEffect(() => {
    let vivo = true;
    const ler = () => situacaoAvisos().then((x) => vivo && setS(x)).catch(() => vivo && setS('indisponivel'));
    ler();
    window.addEventListener(EVENTO, ler);
    return () => { vivo = false; window.removeEventListener(EVENTO, ler); };
  }, []);
  return s;
}
const mudou = () => window.dispatchEvent(new Event(EVENTO));

export default function AvisosEntrega({ rodape = false }) {
  const s = useSituacao();
  const avisar = useAvisar();
  const [ocupado, setOcupado] = useState(false);
  const [adiado, setAdiado] = useState(() => sessionStorage.getItem(ADIADO) === '1');

  async function fazer(acao, ok) {
    setOcupado(true);
    try { await acao(); if (ok) avisar(ok); } catch (e) { avisar(e.message, 'erro'); }
    setOcupado(false);
    mudou();
  }
  const ativar = () => fazer(async () => { await ativarAvisos(); await testarAvisos(); }, 'Avisos ativos neste aparelho. Mandamos uma notificação de teste.');

  if (rodape) {
    if (s === 'ativo') {
      return (
        <div className="avisos-rodape">
          <span>🔔 Avisos de entrega ativos</span>
          <span>
            <button type="button" className="link" disabled={ocupado} onClick={() => fazer(testarAvisos, 'Notificação de teste enviada.')}>Testar</button>
            {' · '}
            <button type="button" className="link" disabled={ocupado} onClick={() => fazer(desativarAvisos, 'Avisos desligados neste aparelho.')}>Desligar</button>
          </span>
        </div>
      );
    }
    if (s === 'inativo') return <button type="button" className="btn btn-sec btn-peq" disabled={ocupado} onClick={ativar}>🔔 Ativar avisos de entrega</button>;
    return null;
  }

  if (!s || s === 'ativo' || s === 'indisponivel' || adiado) return null;
  return (
    <div className="avisos-convite">
      <Aviso tipo="alerta">
        <p><strong>🚚 Você é responsável pelas entregas.</strong>{' '}
          {s === 'inativo' && 'Ative os avisos para receber uma notificação neste aparelho a cada venda com entrega, mesmo com o ERP fechado.'}
          {s === 'bloqueado' && 'As notificações deste site estão bloqueadas neste aparelho. Libere nas configurações do navegador (cadeado ao lado do endereço → Notificações → Permitir) e recarregue a página.'}
          {s === 'precisa-instalar' && 'No iPhone os avisos só chegam com o ERP na tela de início: toque em Compartilhar (□↑) → "Adicionar à Tela de Início", abra o ERP pelo ícone novo e ative os avisos lá.'}
        </p>
        <div className="avisos-acoes">
          {s === 'inativo' && <button type="button" className="btn btn-pri btn-peq" disabled={ocupado} onClick={ativar}>{ocupado ? 'Ativando…' : 'Ativar avisos neste aparelho'}</button>}
          <button type="button" className="btn btn-sec btn-peq" onClick={() => { sessionStorage.setItem(ADIADO, '1'); setAdiado(true); }}>Agora não</button>
        </div>
      </Aviso>
    </div>
  );
}
