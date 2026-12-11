// Reconhecer produto pela câmera (PDV e pré-venda): mostra a câmera, compara o quadro com as fotos cadastradas
// (src/lib/reconhecimento.js) e sugere os 5 produtos mais parecidos; o operador escolhe. Fica aberto para vários itens.
import { useEffect, useRef, useState } from 'react';
import { moeda, numero } from '../lib/formato.js';
import { Modal, Etiqueta, useAvisar } from './ui.jsx';
import { Miniatura } from './Foto.jsx';

const CHAVE_CAMERA = 'pc-camera-reconhecer';

export default function Reconhecer({ aoEscolher, aoFechar }) {
  const avisar = useAvisar();
  const video = useRef(null);
  const [cameras, setCameras] = useState([]);
  const [camera, setCamera] = useState(() => localStorage.getItem(CHAVE_CAMERA) || '');
  const [erro, setErro] = useState('');
  const [modelo, setModelo] = useState('carregando'); // carregando | pronto | <mensagem de erro>
  const [progresso, setProgresso] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [sugestoes, setSugestoes] = useState(null);

  useEffect(() => {
    import('../lib/reconhecimento.js').then((m) => m.carregarModelo(setProgresso))
      .then(() => setModelo('pronto')).catch((e) => setModelo(e.message));
  }, []);

  useEffect(() => {
    let stream;
    let cancelado = false;
    (async () => {
      setErro('');
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não dá acesso à câmera (abra o ERP pelo endereço https).');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: camera ? { deviceId: { exact: camera }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        }).catch((e) => {
          if (camera && e.name === 'OverconstrainedError') { localStorage.removeItem(CHAVE_CAMERA); setCamera(''); }
          throw new Error(e.name === 'NotAllowedError' ? 'Permita o uso da câmera para este site nas configurações do navegador.'
            : e.name === 'NotFoundError' ? 'Nenhuma câmera encontrada.' : `Câmera indisponível: ${e.message}`);
        });
        if (cancelado) return;
        video.current.srcObject = stream;
        await video.current.play();
        const todos = await navigator.mediaDevices.enumerateDevices();
        if (!cancelado) setCameras(todos.filter((d) => d.kind === 'videoinput'));
      } catch (e) {
        if (!cancelado) setErro(e.message);
      }
    })();
    return () => { cancelado = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera]);

  async function reconhecerAgora() {
    if (buscando || modelo !== 'pronto' || !video.current?.videoWidth) return;
    setBuscando(true);
    try {
      const { reconhecer } = await import('../lib/reconhecimento.js');
      const r = await reconhecer(video.current, 5);
      setSugestoes(r);
    } catch (e) {
      avisar(e.message, 'erro');
    } finally {
      setBuscando(false);
    }
  }

  function escolher(p) {
    aoEscolher(p);
    setSugestoes(null);
    avisar(`${p.nome} adicionado.`);
  }

  // Espaço = reconhecer; 1 a 5 = escolher a sugestão
  useEffect(() => {
    const tecla = (e) => {
      if (e.target.tagName === 'SELECT') return;
      if (e.key === ' ') { e.preventDefault(); reconhecerAgora(); }
      const n = Number(e.key);
      if (n >= 1 && n <= 5 && sugestoes?.[n - 1]) { e.preventDefault(); escolher(sugestoes[n - 1]); }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  });

  return (
    <Modal aberto largo titulo="Reconhecer produto pela câmera" aoFechar={aoFechar}
      rodape={<>
        <button type="button" className="btn btn-sec" onClick={aoFechar}>Concluir</button>
        <button type="button" className="btn btn-pri" disabled={!!erro || modelo !== 'pronto' || buscando} onClick={reconhecerAgora}>
          {buscando ? 'Reconhecendo…' : 'Reconhecer (Espaço)'}</button>
      </>}>
      <div className="rec-grade">
        <div>
          {cameras.length > 1 && (
            <select className="foto-camera" value={camera} onChange={(e) => { localStorage.setItem(CHAVE_CAMERA, e.target.value); setCamera(e.target.value); }}>
              <option value="">Câmera padrão</option>
              {cameras.map((c, i) => <option key={c.deviceId || i} value={c.deviceId}>{c.label || `Câmera ${i + 1}`}</option>)}
            </select>
          )}
          {erro ? <p className="texto-erro">{erro}</p> : <video ref={video} className="foto-video" playsInline muted onClick={reconhecerAgora} />}
          {modelo === 'carregando' && <p className="texto-fraco">Preparando o reconhecimento{progresso !== null ? ` (baixando o modelo, só na 1ª vez: ${progresso}%)` : '…'}</p>}
          {modelo !== 'carregando' && modelo !== 'pronto' && <p className="texto-erro">{modelo}</p>}
          <p className="texto-fraco">Coloque só o produto no centro da imagem, de perto, e toque em Reconhecer.</p>
        </div>
        <div>
          {sugestoes === null ? <p className="texto-fraco">As sugestões aparecem aqui.</p>
            : !sugestoes.length ? <p className="texto-fraco">Nenhum produto com foto para comparar. Cadastre fotos em Produtos.</p>
              : (
                <ol className="rec-lista">
                  {sugestoes.map((p, k) => (
                    <li key={p.id}><button type="button" onClick={() => escolher(p)}>
                      <span className="rec-num">{k + 1}</span>
                      <Miniatura caminho={p.foto} />
                      <span className="rec-texto"><span><span className="cod">{p.id}</span> {p.nome}</span>
                        <span><strong>{moeda(p.preco_venda)}</strong> <span className="texto-fraco">estoque {numero(p.estoque)} · {Math.round(p.similaridade * 100)}% parecido</span>
                          {!p.ncm && <> <Etiqueta tipo="erro">sem NCM</Etiqueta></>}</span></span>
                    </button></li>
                  ))}
                </ol>
              )}
        </div>
      </div>
    </Modal>
  );
}
