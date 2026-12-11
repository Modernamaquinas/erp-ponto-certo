// Reconhecer produto pela câmera (PDV e pré-venda), comparando com as fotos cadastradas (src/lib/reconhecimento.js).
//  - Um item: o quadro inteiro → 5 sugestões; o operador escolhe (Espaço reconhece, 1–5 escolhe).
//  - Vários itens: com o fundo do balcão calibrado (vazio), separa cada objeto pela diferença com o fundo
//    (src/lib/separarItens.js); sem fundo, ou para corrigir, o operador toca em cada item. Cada recorte → 3 sugestões,
//    escolhas iguais somam quantidade, "Adicionar todos". Nunca adiciona sem o operador confirmar.
// aoEscolher(produto, quantidade) — quantidade numérica.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { moeda, numero } from '../lib/formato.js';
import { LARGURA_ANALISE, separarItens, recorteQuadrado, agruparEscolhas } from '../lib/separarItens.js';
import { Modal, Etiqueta, useAvisar } from './ui.jsx';
import { Miniatura } from './Foto.jsx';
import { importar } from '../lib/versaoNova.js';

const CHAVE_CAMERA = 'pc-camera-reconhecer';
const CHAVE_MODO = 'pc-reconhecer-modo';
const chaveFundo = (camera) => `pc-fundo-balcao:${camera || 'padrao'}`;

function capturarQuadro(video) {
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  return c;
}

function pixelsAnalise(origem) {
  const w = LARGURA_ANALISE;
  const h = Math.round((origem.height * w) / origem.width);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(origem, 0, 0, w, h);
  return { w, h, dados: g.getImageData(0, 0, w, h).data, canvas: c };
}

function lerFundo(camera) {
  const salvo = JSON.parse(localStorage.getItem(chaveFundo(camera)) || 'null');
  if (!salvo) return Promise.resolve(null);
  return new Promise((ok) => {
    const img = new Image();
    img.onload = () => { const p = pixelsAnalise(img); ok({ ...p, em: salvo.em }); };
    img.onerror = () => ok(null);
    img.src = salvo.url;
  });
}

function recortar(quadro, caixa) {
  const r = recorteQuadrado(caixa, quadro.width, quadro.height);
  const lado = Math.min(r.lado, 448);
  const c = document.createElement('canvas');
  c.width = lado;
  c.height = lado;
  c.getContext('2d').drawImage(quadro, r.x, r.y, r.lado, r.lado, 0, 0, lado, lado);
  return c;
}

export default function Reconhecer({ aoEscolher, aoFechar }) {
  const avisar = useAvisar();
  const video = useRef(null);
  const [cameras, setCameras] = useState([]);
  const [camera, setCamera] = useState(() => localStorage.getItem(CHAVE_CAMERA) || '');
  const [erro, setErro] = useState('');
  const [modelo, setModelo] = useState('carregando'); // carregando | pronto | <mensagem de erro>
  const [progresso, setProgresso] = useState(null);
  const [modo, setModo] = useState(() => localStorage.getItem(CHAVE_MODO) || 'um');
  const [buscando, setBuscando] = useState(false);
  const [sugestoes, setSugestoes] = useState(null);
  const [alvoRodape, setAlvoRodape] = useState(null);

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
  }, [camera, modo]); // trocar de modo troca o <video> de lugar

  const pronto = !erro && modelo === 'pronto';

  async function reconhecerAgora() {
    if (buscando || !pronto || !video.current?.videoWidth) return;
    setBuscando(true);
    try {
      const { reconhecer } = await importar(() => import('../lib/reconhecimento.js'));
      setSugestoes(await reconhecer(video.current, 5));
    } catch (e) {
      avisar(e.message, 'erro');
    } finally {
      setBuscando(false);
    }
  }

  // Clique na sugestão marca/desmarca (fica verde); "Selecionar itens" manda todos os marcados para a venda.
  // Os marcados continuam marcados ao reconhecer outro produto, para juntar vários antes de mandar.
  const [marcados, setMarcados] = useState([]);
  const estaMarcado = (p) => marcados.some((m) => m.id === p.id);
  const alternarMarcado = (p) => setMarcados((l) => (l.some((m) => m.id === p.id) ? l.filter((m) => m.id !== p.id) : [...l, p]));
  function selecionarItens() {
    if (!marcados.length) return;
    for (const p of marcados) aoEscolher(p, 1);
    avisar(marcados.length === 1 ? `${marcados[0].nome} adicionado.` : `${marcados.length} produtos adicionados.`);
    setMarcados([]);
    setSugestoes(null);
  }

  // modo um item: Espaço = reconhecer; 1 a 5 = marcar/desmarcar a sugestão; Enter = selecionar itens
  useEffect(() => {
    if (modo !== 'um') return undefined;
    const tecla = (e) => {
      if (['SELECT', 'INPUT'].includes(e.target.tagName)) return;
      if (e.key === ' ') { e.preventDefault(); reconhecerAgora(); }
      const n = Number(e.key);
      if (n >= 1 && n <= 5 && sugestoes?.[n - 1]) { e.preventDefault(); alternarMarcado(sugestoes[n - 1]); }
      if (e.key === 'Enter' && marcados.length && e.target.tagName !== 'BUTTON') { e.preventDefault(); selecionarItens(); }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  });

  const trocarModo = (m) => { localStorage.setItem(CHAVE_MODO, m); setModo(m); setSugestoes(null); };

  return (
    <Modal aberto largo titulo="Reconhecer produto pela câmera" aoFechar={aoFechar}
      rodape={modo === 'um' ? <>
        <button type="button" className="btn btn-sec" onClick={aoFechar}>Concluir</button>
        {marcados.length > 0 && <button type="button" className="btn btn-sec" onClick={() => setMarcados([])}>Desmarcar</button>}
        <button type="button" className="btn btn-sec" disabled={!pronto || buscando} onClick={reconhecerAgora}>
          {buscando ? 'Reconhecendo…' : 'Reconhecer (Espaço)'}</button>
        <button type="button" className="btn btn-ok rec-selecionar" disabled={!marcados.length} onClick={selecionarItens}>
          ✓ Selecionar itens ({marcados.length})</button>
      </> : <>
        <button type="button" className="btn btn-sec" onClick={aoFechar}>Concluir</button>
        {/* no modo vários, os botões da escolha (Selecionar itens…) aparecem aqui, no rodapé fixo da janela */}
        <span ref={setAlvoRodape} className="rec-rodape-alvo" />
      </>}>
      <div className="rec-topo">
        <div className="rec-modos" role="radiogroup" aria-label="Modo">
          <button type="button" role="radio" aria-checked={modo === 'um'} className={`btn btn-peq ${modo === 'um' ? 'btn-pri' : 'btn-sec'}`} onClick={() => trocarModo('um')}>Um item</button>
          <button type="button" role="radio" aria-checked={modo === 'varios'} className={`btn btn-peq ${modo === 'varios' ? 'btn-pri' : 'btn-sec'}`} onClick={() => trocarModo('varios')}>Vários itens</button>
        </div>
        {cameras.length > 1 && (
          <select className="foto-camera" value={camera} onChange={(e) => { localStorage.setItem(CHAVE_CAMERA, e.target.value); setCamera(e.target.value); }}>
            <option value="">Câmera padrão</option>
            {cameras.map((c, i) => <option key={c.deviceId || i} value={c.deviceId}>{c.label || `Câmera ${i + 1}`}</option>)}
          </select>
        )}
      </div>
      {modelo === 'carregando' && <p className="texto-fraco">Preparando o reconhecimento{progresso !== null ? ` (baixando o modelo, só na 1ª vez: ${progresso}%)` : '…'}</p>}
      {modelo !== 'carregando' && modelo !== 'pronto' && <p className="texto-erro">{modelo}</p>}
      {erro && <p className="texto-erro">{erro}</p>}

      {modo === 'um' ? (
        <div className="rec-grade">
          <div>
            {!erro && <video ref={video} className="foto-video" playsInline muted onClick={reconhecerAgora} />}
            <p className="texto-fraco">Coloque só o produto no centro da imagem, de perto, e toque em Reconhecer.</p>
          </div>
          <div>
            {sugestoes === null ? <p className="texto-fraco">As sugestões aparecem aqui.</p>
              : !sugestoes.length ? <p className="texto-fraco">Nenhum produto parecido. Aproxime o produto da câmera ou cadastre fotos dele em Produtos → 📷 Fotos e reconhecimento.</p>
                : (
                  <>
                    <ol className="rec-lista">
                      {sugestoes.map((p, k) => (
                        <li key={p.id}><button type="button" className={estaMarcado(p) ? 'marcada' : ''} aria-pressed={estaMarcado(p)}
                          title={estaMarcado(p) ? 'Clique de novo para desmarcar' : 'Clique para marcar'} onClick={() => alternarMarcado(p)}>
                          <span className="rec-check">{estaMarcado(p) ? '✓' : ''}</span>
                          <span className="rec-num">{k + 1}</span>
                          <Miniatura caminho={p.foto} />
                          <SugestaoTexto p={p} />
                        </button>
                        <button type="button" className="rec-del" title="Excluir esta sugestão da lista"
                          onClick={() => setSugestoes(sugestoes.filter((x) => x.id !== p.id))}>🗑</button></li>
                      ))}
                    </ol>
                    <button type="button" className="btn btn-sec btn-peq rec-limpar" onClick={() => setSugestoes(null)}>🗑 Excluir todas as sugestões</button>
                  </>
                )}
          </div>
        </div>
      ) : (
        <Varios video={video} camera={camera} pronto={pronto} aoEscolher={aoEscolher} alvoRodape={alvoRodape} />
      )}
    </Modal>
  );
}

function SugestaoTexto({ p }) {
  return (
    <span className="rec-texto"><span><span className="cod">{p.id}</span> {p.nome}</span>
      <span><strong>{moeda(p.preco_venda)}</strong> <span className="texto-fraco">estoque {numero(p.estoque)} · {Math.round(p.similaridade * 100)}% parecido</span>
        {!p.ncm && <> <Etiqueta tipo="erro">sem NCM</Etiqueta></>}</span></span>
  );
}

// ---------------------------------------------------------------- vários itens na mesma imagem
function Varios({ video, camera, pronto, aoEscolher, alvoRodape }) {
  const avisar = useAvisar();
  const [fundo, setFundo] = useState(null);
  const [fase, setFase] = useState('camera'); // camera | marcar | escolher
  const [quadro, setQuadro] = useState(null); // { canvas, url }
  const [caixas, setCaixas] = useState([]);
  const [tamanho, setTamanho] = useState(0.3); // lado do quadro de toque, fração do lado menor da imagem
  const [aviso, setAviso] = useState('');
  const [andamento, setAndamento] = useState(null);
  const [itens, setItens] = useState([]); // [{ url, sugestoes, escolha }]
  const area = useRef(null);

  useEffect(() => { lerFundo(camera).then(setFundo); }, [camera]);

  function calibrar() {
    if (!video.current?.videoWidth) return;
    const p = pixelsAnalise(capturarQuadro(video.current));
    const em = new Date().toISOString();
    try { localStorage.setItem(chaveFundo(camera), JSON.stringify({ url: p.canvas.toDataURL('image/png'), em })); } catch { /* sem espaço: vale só agora */ }
    setFundo({ ...p, em });
    avisar('Fundo calibrado. Agora coloque os itens separados uns dos outros.');
  }

  function esquecerFundo() {
    localStorage.removeItem(chaveFundo(camera));
    setFundo(null);
  }

  function capturar() {
    if (!video.current?.videoWidth) return;
    const canvas = capturarQuadro(video.current);
    let achadas = [];
    let msg = '';
    if (fundo) {
      const p = pixelsAnalise(canvas);
      if (p.w !== fundo.w || p.h !== fundo.h) msg = 'A câmera mudou de resolução: calibre o fundo de novo. Toque em cada item.';
      else {
        const r = separarItens(fundo.dados, p.dados, p.w, p.h);
        if (r.cobertura > 0.6) msg = 'A imagem está muito diferente do fundo calibrado (luz ou câmera mudaram?). Calibre de novo, ou toque em cada item.';
        else {
          achadas = r.caixas;
          if (!achadas.length) msg = 'Nenhum item separado do fundo. Toque em cada item na imagem.';
        }
      }
    }
    setCaixas(achadas);
    setAviso(msg);
    setQuadro({ canvas, url: canvas.toDataURL('image/jpeg', 0.85) });
    setFase('marcar');
  }

  function tocar(e) {
    const r = area.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const k = caixas.findIndex((c) => x >= c.x && x <= c.x + c.l && y >= c.y && y <= c.y + c.a);
    if (k >= 0) { setCaixas(caixas.filter((_, j) => j !== k)); return; }
    const { width: W, height: H } = quadro.canvas;
    const lado = tamanho * Math.min(W, H);
    const l = lado / W;
    const a = lado / H;
    setCaixas([...caixas, { x: Math.min(Math.max(x - l / 2, 0), 1 - l), y: Math.min(Math.max(y - a / 2, 0), 1 - a), l, a }]);
  }

  async function reconhecerTodos() {
    if (!caixas.length || !pronto) return;
    const recortes = caixas.map((c) => recortar(quadro.canvas, c));
    setAndamento(0);
    try {
      const { reconhecerRecortes } = await importar(() => import('../lib/reconhecimento.js'));
      const res = await reconhecerRecortes(recortes, 3, setAndamento);
      setItens(recortes.map((c, k) => ({ url: c.toDataURL('image/jpeg', 0.8), sugestoes: res[k], escolha: -1 })));  // nada vai para a venda sem o operador clicar
      setFase('escolher');
    } catch (e) {
      avisar(e.message, 'erro');
    } finally {
      setAndamento(null);
    }
  }

  // Excluir um item reconhecido (ou todos de um produto) antes de mandar para a venda.
  function excluirItem(k) {
    const resto = itens.filter((_, i) => i !== k);
    setItens(resto);
    if (!resto.length) setFase('camera');
  }
  function excluirProduto(id) {
    const resto = itens.filter((i) => !(i.escolha >= 0 && i.sugestoes[i.escolha]?.id === id));
    setItens(resto);
    if (!resto.length) setFase('camera');
  }
  // Clique no produto: seleciona para a venda; clique de novo: tira.
  const alternar = (k, j) => setItens(itens.map((x, i) => (i === k ? { ...x, escolha: x.escolha === j ? -1 : j } : x)));
  const selecionarPrimeiras = () => setItens(itens.map((x) => ({ ...x, escolha: x.sugestoes.length ? 0 : -1 })));
  const limparSelecao = () => setItens(itens.map((x) => ({ ...x, escolha: -1 })));
  const grupos = agruparEscolhas(itens.map((i) => (i.escolha >= 0 ? i.sugestoes[i.escolha] : null)));

  function adicionarTodos() {
    for (const g of grupos) aoEscolher(g.produto, g.quantidade);
    avisar(`${grupos.reduce((s, g) => s + g.quantidade, 0)} item(ns) adicionado(s).`);
    setItens([]);
    setCaixas([]);
    setQuadro(null);
    setFase('camera');
  }

  return (
    <div>
      {/* o vídeo continua ligado nas outras fases (só escondido) para não reabrir a câmera */}
      <div hidden={fase !== 'camera'}>
        <video ref={video} className="foto-video" playsInline muted />
        <div className="rec-barra">
          {fundo
            ? <span className="texto-fraco">✓ Fundo calibrado {new Date(fundo.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} — os itens serão separados sozinhos.</span>
            : <span className="texto-fraco">Sem fundo calibrado: depois de capturar, toque em cada item.</span>}
          <span className="rec-barra-acoes">
            <button type="button" className="btn btn-sec btn-peq" onClick={calibrar} title="Com o balcão vazio, só o fundo na imagem">{fundo ? 'Recalibrar fundo (vazio)' : 'Calibrar fundo (balcão vazio)'}</button>
            {fundo && <button type="button" className="btn btn-sec btn-peq" onClick={esquecerFundo}>Esquecer fundo</button>}
            <button type="button" className="btn btn-pri" disabled={!pronto} onClick={capturar}>Capturar itens</button>
          </span>
        </div>
        <p className="texto-fraco">Para separar sozinho: câmera parada, fundo liso de uma cor só, itens sem encostar uns nos outros.</p>
      </div>

      {fase === 'marcar' && quadro && (
        <div>
          {aviso && <p className="texto-erro">{aviso}</p>}
          <div ref={area} className="rec-quadro" onClick={tocar} role="presentation">
            <img src={quadro.url} alt="Imagem capturada" />
            {caixas.map((c, k) => (
              <span key={k} className="rec-caixa" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.l * 100}%`, height: `${c.a * 100}%` }}>{k + 1}</span>
            ))}
          </div>
          <div className="rec-barra">
            <span className="texto-fraco">Toque num item sem quadro para marcar; toque num quadro para tirar. {caixas.length} item(ns).</span>
            <label className="rec-tamanho">Tamanho do quadro
              <input type="range" min="0.12" max="0.7" step="0.02" value={tamanho} onChange={(e) => setTamanho(Number(e.target.value))} /></label>
          </div>
          <div className="rec-barra-acoes">
            <button type="button" className="btn btn-sec" onClick={() => setFase('camera')}>Voltar à câmera</button>
            <button type="button" className="btn btn-pri" disabled={!caixas.length || andamento !== null} onClick={reconhecerTodos}>
              {andamento !== null ? `Reconhecendo ${Math.min(andamento + 1, caixas.length)} de ${caixas.length}…` : `Reconhecer ${caixas.length} item(ns)`}</button>
          </div>
        </div>
      )}

      {fase === 'escolher' && (
        <div>
          <div className="rec-varios">
            {itens.map((it, k) => (
              <div key={k} className={`rec-item${it.escolha >= 0 ? ' selecionado' : ''}`}>
                <div className="rec-item-topo"><span className="rec-num">{k + 1}</span><img src={it.url} alt={`Item ${k + 1}`} />
                  <button type="button" className="btn btn-sec btn-peq rec-excluir" title="Excluir este item reconhecido" onClick={() => excluirItem(k)}>🗑 Excluir</button></div>
                {!it.sugestoes.length && <p className="texto-fraco">Nada parecido entre as fotos cadastradas.</p>}
                {it.sugestoes.map((p, j) => (
                  <button type="button" key={p.id} aria-pressed={it.escolha === j} className={`rec-opcao${it.escolha === j ? ' marcada' : ''}`}
                    title={it.escolha === j ? 'Clique de novo para tirar da venda' : 'Clique para levar este produto para a venda'}
                    onClick={() => alternar(k, j)}>
                    <span className="rec-check">{it.escolha === j ? '✓' : ''}</span>
                    <Miniatura caminho={p.foto} />
                    <span className="rec-texto"><span>{p.nome}</span><span><strong>{moeda(p.preco_venda)}</strong> <span className="texto-fraco">{Math.round(p.similaridade * 100)}%</span></span></span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="rec-resumo">
            {grupos.length ? grupos.map((g) => <div key={g.produto.id} className="rec-resumo-linha"><span><strong>{numero(g.quantidade)}×</strong> {g.produto.nome} <span className="texto-fraco">{moeda(g.produto.preco_venda)}</span></span>
              <button type="button" className="btn btn-sec btn-peq" title="Excluir este produto da lista" onClick={() => excluirProduto(g.produto.id)}>🗑</button></div>)
              : <span className="texto-fraco">Clique no produto certo de cada item para levá-lo à venda.</span>}
          </div>
          <div className="rec-barra-acoes">
            <button type="button" className="btn btn-sec" onClick={() => setFase('marcar')}>Voltar e corrigir os quadros</button>
            <button type="button" className="btn btn-sec" onClick={selecionarPrimeiras}>Selecionar a 1ª sugestão de todos</button>
          </div>
          {(() => {
            const botoes = <>
              {grupos.length > 0 && <button type="button" className="btn btn-sec" onClick={limparSelecao}>Desmarcar</button>}
              <button type="button" className="btn rec-selecionar" disabled={!grupos.length} onClick={adicionarTodos}>✓ Selecionar itens ({grupos.reduce((s, g) => s + g.quantidade, 0)})</button>
            </>;
            return alvoRodape ? createPortal(botoes, alvoRodape) : <div className="rec-barra-acoes">{botoes}</div>;
          })()}
        </div>
      )}
    </div>
  );
}
