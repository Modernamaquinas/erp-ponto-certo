// Fim da venda/orçamento no PDV: manda ao cliente, pelo WhatsApp (wa.me), o orçamento, a nota fiscal e/ou a chave PIX.
// Cliente com celular no cadastro: só o botão "Enviar para (xx) xxxxx-xxxx". Sem celular: campo para digitar.
// O WhatsApp abre com a mensagem pronta; o operador confere e aperta enviar.
import { useEffect, useState } from 'react';
import { supabase, api, ou } from '../lib/supabase.js';
import { telefone } from '../lib/formato.js';
import { usePerfil } from '../lib/contexto.js';
import { brCodePix, normalizarChavePix } from '../lib/pix.js';
import { mensagemWhatsApp, foneWhatsApp } from '../lib/whatsapp.js';
import { Campo, useAvisar } from './ui.jsx';

/**
 * cliente: { id, nome } (cadastrado) ou null; nomeCliente: nome sem cadastro; valor: total (para o PIX);
 * orcamento: { id, tipo, total, validade, itens } ; nota: { id, status, numero, chave, sigla } ; referencia: identificador do PIX.
 */
export default function EnviarWhatsApp({ cliente, nomeCliente, valor, orcamento, nota, referencia }) {
  const avisar = useAvisar();
  const perfil = usePerfil();
  const admin = perfil?.papel === 'admin';
  const notaOk = nota?.status === 'autorizada';
  const [loja, setLoja] = useState(null); // { nome, cidade, pix }
  const [foneCadastro, setFoneCadastro] = useState('');
  const [fone, setFone] = useState('');
  const [outroNumero, setOutroNumero] = useState(false);
  const [incluir, setIncluir] = useState({ orcamento: true, nota: true, pix: false });
  const [novaChave, setNovaChave] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const e = ou(await supabase.from('empresa').select('nome_fantasia, razao_social, cidade_id, pix_chave').maybeSingle()).data || {};
      const c = e.cidade_id ? (await supabase.from('cidades').select('nome').eq('id', e.cidade_id).maybeSingle()).data : null;
      let f = '';
      if (cliente?.id) {
        const { data } = await supabase.from('clientes').select('celular, celular_cobranca, telefone').eq('id', cliente.id).maybeSingle();
        f = [data?.celular, data?.celular_cobranca, data?.telefone].find((x) => foneWhatsApp(x)) || '';
      }
      if (!vivo) return;
      setLoja({ nome: e.nome_fantasia || e.razao_social || 'Ponto Certo Ferragens', cidade: c?.nome || '', pix: e.pix_chave || '' });
      setFoneCadastro(f);
    })().catch(() => vivo && setLoja({ nome: 'Ponto Certo Ferragens', cidade: '', pix: '' }));
    return () => { vivo = false; };
  }, [cliente?.id]);

  async function salvarChave() {
    if (!normalizarChavePix(novaChave)) return avisar('Chave PIX inválida (CNPJ, CPF, celular, e-mail ou chave aleatória).', 'erro');
    try {
      ou(await supabase.from('empresa').update({ pix_chave: novaChave.trim() }).eq('id', 1));
      setLoja((l) => ({ ...l, pix: novaChave.trim() }));
      setIncluir((x) => ({ ...x, pix: true }));
      avisar('Chave PIX da loja salva.', 'ok');
    } catch (e) { avisar(`Chave PIX: ${e.message}`, 'erro'); }
  }

  const usarCadastro = foneCadastro && !outroNumero;
  const algo = (orcamento && incluir.orcamento) || (notaOk && incluir.nota) || (loja?.pix && incluir.pix);

  async function enviar() {
    const destino = foneWhatsApp(usarCadastro ? foneCadastro : fone);
    if (!destino) return avisar('Informe o celular com DDD.', 'erro');
    if (!algo) return avisar('Marque o que enviar.', 'erro');
    // abre a janela já no clique (depois de um await o navegador bloqueia o pop-up) e coloca o endereço quando o texto fica pronto
    const janela = window.open('', '_blank');
    setEnviando(true);
    try {
      let partNota = null;
      if (notaOk && incluir.nota) {
        const l = await api('fiscal', { corpo: { acao: 'link', id: nota.id } });
        const nfe = nota.sigla === 'NF-e';
        partNota = { sigla: nota.sigla, numero: nota.numero, danfe: l.danfe, xml: nfe ? l.xml : null, chave: nfe ? null : nota.chave, dias: l.dias };
      }
      let partPix = null;
      if (loja?.pix && incluir.pix) {
        let copiaECola = null;
        try { copiaECola = brCodePix({ chave: loja.pix, nome: loja.nome, cidade: loja.cidade, valor, txid: referencia }); } catch { /* chave fora do padrão: vai só a chave */ }
        partPix = { chave: loja.pix, valor, copiaECola };
      }
      const texto = mensagemWhatsApp({ cliente: cliente?.nome || nomeCliente, loja: loja?.nome,
        orcamento: orcamento && incluir.orcamento ? orcamento : null, nota: partNota, pix: partPix });
      const url = `https://wa.me/${destino}?text=${encodeURIComponent(texto)}`;
      if (janela) { janela.opener = null; janela.location.href = url; } else window.open(url, '_blank', 'noopener');
    } catch (e) {
      janela?.close();
      avisar(`WhatsApp: ${e.message}`, 'erro');
    }
    setEnviando(false);
  }

  if (!loja) return null;
  const marca = (k) => (e) => setIncluir((x) => ({ ...x, [k]: e.target.checked }));

  return (
    <div className="pdv-zap">
      <strong className="pdv-zap-titulo">Enviar ao cliente pelo WhatsApp</strong>
      <div className="pdv-zap-opcoes">
        {orcamento && <label className="check"><input type="checkbox" checked={incluir.orcamento} onChange={marca('orcamento')} /> Orçamento</label>}
        {nota && <label className="check"><input type="checkbox" checked={notaOk && incluir.nota} disabled={!notaOk} onChange={marca('nota')} />
          {nota.sigla || 'Nota fiscal'}{notaOk ? '' : ' (não autorizada)'}</label>}
        <label className="check"><input type="checkbox" checked={Boolean(loja.pix) && incluir.pix} disabled={!loja.pix} onChange={marca('pix')} />
          Chave PIX{loja.pix ? '' : ' (não cadastrada)'}</label>
      </div>
      {!loja.pix && admin && (
        <div className="pdv-zap-linha">
          <Campo rotulo="Chave PIX da loja"><input value={novaChave} onChange={(e) => setNovaChave(e.target.value)} placeholder="CNPJ, celular, e-mail ou chave aleatória" /></Campo>
          <button type="button" className="btn btn-sec" onClick={salvarChave}>Salvar chave</button>
        </div>
      )}
      <div className="pdv-zap-linha">
        {usarCadastro ? (
          <>
            <button type="button" className="btn btn-zap" onClick={enviar} disabled={enviando || !algo}>
              {enviando ? 'Gerando…' : `Enviar para ${telefone(foneCadastro.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''))}`}
            </button>
            <button type="button" className="btn-link" onClick={() => { setOutroNumero(true); setFone(''); }}>outro número</button>
          </>
        ) : (
          <>
            <Campo rotulo="Celular do cliente (com DDD)"><input inputMode="tel" value={fone} onChange={(e) => setFone(e.target.value)} placeholder="(54) 99999-9999" /></Campo>
            <button type="button" className="btn btn-zap" onClick={enviar} disabled={enviando || !algo}>{enviando ? 'Gerando…' : 'Enviar pelo WhatsApp'}</button>
            {foneCadastro && <button type="button" className="btn-link" onClick={() => setOutroNumero(false)}>usar o do cadastro</button>}
          </>
        )}
      </div>
      <p className="texto-fraco">Abre o WhatsApp com a mensagem pronta{notaOk && incluir.nota ? ' (links da nota válidos por 60 dias)' : ''}. Confira e aperte enviar.</p>
    </div>
  );
}
