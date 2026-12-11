// Foto de produto/cliente: guardada no bucket privado "fotos" do Supabase Storage, caminho na coluna `foto` da tabela.
// Tira pela webcam (ou câmera do celular) ou escolhe um arquivo; reduz para no máx. 1280 px em JPEG antes de enviar.
import { useEffect, useRef, useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import { Modal, useConsulta, useAvisar } from './ui.jsx';
import { importar } from '../lib/versaoNova.js';

const BUCKET = 'fotos';
const LADO_MAX = 1280;

/** Link temporário (1 h) para mostrar a foto. */
export function useFotoUrl(caminho) {
  const r = useConsulta(async () => {
    if (!caminho) return { dados: null };
    const { data } = ou(await supabase.storage.from(BUCKET).createSignedUrl(caminho, 3600));
    return { dados: data.signedUrl };
  }, [caminho]);
  return r.dados;
}

// Miniaturas (PDV): links assinados pedidos em lote (um createSignedUrls por rodada) e guardados por 50 min.
const cacheUrls = new Map(); // caminho -> { url, ate } | Promise
let fila = null;
function urlEmLote(caminho) {
  const c = cacheUrls.get(caminho);
  if (c && !(c instanceof Promise) && c.ate > Date.now()) return Promise.resolve(c.url);
  if (c instanceof Promise) return c;
  if (!fila) {
    fila = new Map();
    setTimeout(async () => {
      const lote = fila;
      fila = null;
      const caminhos = [...lote.keys()];
      const { data } = await supabase.storage.from(BUCKET).createSignedUrls(caminhos, 3600).catch(() => ({ data: null }));
      for (const k of caminhos) {
        const url = data?.find((d) => d.path === k)?.signedUrl || null;
        if (url) cacheUrls.set(k, { url, ate: Date.now() + 50 * 60000 }); else cacheUrls.delete(k);
        lote.get(k)(url);
      }
    }, 30);
  }
  const p = new Promise((ok) => fila.set(caminho, ok));
  cacheUrls.set(caminho, p);
  return p;
}

/** Foto pequena do produto; com `ampliar`, clicar abre grande. Sem foto, não mostra nada. */
export function Miniatura({ caminho, ampliar, titulo = 'Foto' }) {
  const [url, setUrl] = useState(null);
  const [aberta, setAberta] = useState(false);
  useEffect(() => {
    let vivo = true;
    setUrl(null);
    if (caminho) urlEmLote(caminho).then((u) => { if (vivo) setUrl(u); });
    return () => { vivo = false; };
  }, [caminho]);
  if (!caminho || !url) return null;
  const img = <img className="foto-mini" src={url} alt="" loading="lazy" />;
  if (!ampliar) return img;
  return (
    <>
      <button type="button" className="foto-mini-btn" title="Ver foto" onClick={() => setAberta(true)}>{img}</button>
      {aberta && <Modal aberto largo titulo={titulo} aoFechar={() => setAberta(false)}><img className="foto-ampliada" src={url} alt={titulo} /></Modal>}
    </>
  );
}

function reduzir(origem, largura, altura) {
  const escala = Math.min(1, LADO_MAX / Math.max(largura, altura));
  const c = document.createElement('canvas');
  c.width = Math.round(largura * escala);
  c.height = Math.round(altura * escala);
  c.getContext('2d').drawImage(origem, 0, 0, c.width, c.height);
  return new Promise((ok, falha) => c.toBlob((b) => (b ? ok(b) : falha(new Error('Não foi possível gerar a imagem.'))), 'image/jpeg', 0.85));
}

async function reduzirArquivo(arquivo) {
  const bmp = await createImageBitmap(arquivo).catch(() => { throw new Error('Arquivo de imagem inválido.'); });
  try { return await reduzir(bmp, bmp.width, bmp.height); } finally { bmp.close?.(); }
}

/** Envia a foto de um cadastro que já existe e grava o caminho na coluna `foto`. Devolve o caminho. */
export async function enviarFoto(tabela, id, blob) {
  const caminho = `${tabela}/${id}-${Date.now()}.jpg`;
  ou(await supabase.storage.from(BUCKET).upload(caminho, blob, { contentType: 'image/jpeg' }));
  ou(await supabase.from(tabela).update({ foto: caminho }).eq('id', id));
  return caminho;
}

/** Foto de cliente novo do cadastro rápido do PDV: sobe antes do cadastro (o vendedor só pode enviar em clientes/novo-*, 039). */
export async function enviarFotoClienteNovo(blob) {
  const caminho = `clientes/novo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  ou(await supabase.storage.from(BUCKET).upload(caminho, blob, { contentType: 'image/jpeg' }));
  return caminho;
}

/** Foto de um cadastro ainda não salvo (ex.: novo cliente): só guarda a imagem; quem salva chama enviarFoto depois. */
export function FotoNova({ blob, aoMudar, rotulo = 'Foto' }) {
  const avisar = useAvisar();
  const [webcam, setWebcam] = useState(false);
  const [url, setUrl] = useState(null);
  const arquivo = useRef(null);
  useEffect(() => {
    if (!blob) { setUrl(null); return undefined; }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  async function escolheu(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try { aoMudar(await reduzirArquivo(f)); } catch (erro) { avisar(erro.message, 'erro'); }
  }
  return (
    <div className="foto-cadastro">
      <div className="foto-quadro">{url ? <img className="foto-previa" src={url} alt={rotulo} /> : <span>Sem foto</span>}</div>
      <div className="foto-acoes">
        <button type="button" className="btn btn-sec btn-peq" onClick={() => setWebcam(true)}>📷 Webcam</button>
        <button type="button" className="btn btn-sec btn-peq" onClick={() => arquivo.current.click()}>Arquivo…</button>
        {blob && <button type="button" className="btn btn-sec btn-peq" onClick={() => aoMudar(null)}>Remover</button>}
        <input ref={arquivo} type="file" accept="image/*" hidden onChange={escolheu} />
      </div>
      {webcam && <Webcam titulo={rotulo} aoFechar={() => setWebcam(false)} aoCapturar={(b) => { setWebcam(false); aoMudar(b); }} />}
    </div>
  );
}

/**
 * Mostra a foto e, se `podeEditar`, os botões Webcam / Arquivo / Remover.
 * tabela: 'produtos' | 'clientes'; aoMudar(novoCaminho) depois de gravar.
 */
export default function Foto({ tabela, id, caminho, podeEditar, aoMudar, rotulo = 'Foto' }) {
  const avisar = useAvisar();
  const url = useFotoUrl(caminho);
  const [webcam, setWebcam] = useState(false);
  const [ampliada, setAmpliada] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const arquivo = useRef(null);

  async function gravar(blob) {
    setEnviando(true);
    try {
      const novo = await enviarFoto(tabela, id, blob);
      if (caminho) await supabase.storage.from(BUCKET).remove([caminho]);
      avisar('Foto salva.');
      aoMudar(novo);
    } catch (e) {
      avisar(e.message, 'erro');
    } finally {
      setEnviando(false);
    }
  }

  async function remover() {
    if (!window.confirm('Remover a foto?')) return;
    try {
      ou(await supabase.from(tabela).update({ foto: null }).eq('id', id));
      await supabase.storage.from(BUCKET).remove([caminho]);
      aoMudar(null);
    } catch (e) {
      avisar(e.message, 'erro');
    }
  }

  async function escolheu(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try { await gravar(await reduzirArquivo(f)); } catch (erro) { avisar(erro.message, 'erro'); }
  }

  if (!caminho && !podeEditar) return null;
  return (
    <div className="foto-cadastro">
      <div className="foto-quadro">
        {caminho ? (url ? <button type="button" className="foto-img" onClick={() => setAmpliada(true)} title="Ampliar"><img src={url} alt={rotulo} /></button> : <span>Carregando…</span>)
          : <span>Sem foto</span>}
      </div>
      {podeEditar && (
        <div className="foto-acoes">
          <button type="button" className="btn btn-sec btn-peq" disabled={enviando} onClick={() => setWebcam(true)}>📷 Webcam</button>
          <button type="button" className="btn btn-sec btn-peq" disabled={enviando} onClick={() => arquivo.current.click()}>Arquivo…</button>
          {caminho && <button type="button" className="btn btn-sec btn-peq" disabled={enviando} onClick={remover}>Remover</button>}
          {enviando && <span className="texto-fraco">Enviando…</span>}
          <input ref={arquivo} type="file" accept="image/*" hidden onChange={escolheu} />
        </div>
      )}
      {webcam && <Webcam titulo={rotulo} aoFechar={() => setWebcam(false)} aoCapturar={(b) => { setWebcam(false); gravar(b); }} />}
      {ampliada && url && <Modal aberto largo titulo={rotulo} aoFechar={() => setAmpliada(false)}><img className="foto-ampliada" src={url} alt={rotulo} /></Modal>}
    </div>
  );
}

/**
 * Fotos do produto (várias, tabela produto_fotos). A principal fica também em produtos.foto (miniaturas do PDV).
 * Cada foto salva já ganha o vetor do reconhecimento pela câmera (src/lib/reconhecimento.js).
 */
export function FotosProduto({ produto, podeEditar, aoMudar }) {
  const avisar = useAvisar();
  const [webcam, setWebcam] = useState(false);
  const [ampliada, setAmpliada] = useState(null);
  const [status, setStatus] = useState('');
  const arquivo = useRef(null);
  const fotos = useConsulta(async () => {
    const r = ou(await supabase.from('produto_fotos').select('id, caminho, modelo').eq('produto_id', produto.id).order('id')).data;
    if (!r.length) return { dados: [] };
    const { data } = ou(await supabase.storage.from(BUCKET).createSignedUrls(r.map((f) => f.caminho), 3600));
    return { dados: r.map((f) => ({ ...f, url: data.find((d) => d.path === f.caminho)?.signedUrl })) };
  }, [produto.id]);
  const lista = fotos.dados || [];

  async function gravar(blob) {
    setStatus('Enviando…');
    try {
      const caminho = `produtos/${produto.id}-${Date.now()}.jpg`;
      ou(await supabase.storage.from(BUCKET).upload(caminho, blob, { contentType: 'image/jpeg' }));
      const linha = ou(await supabase.from('produto_fotos').insert({ produto_id: produto.id, caminho }).select('id').single()).data;
      if (!produto.foto) ou(await supabase.from('produtos').update({ foto: caminho }).eq('id', produto.id));
      setStatus('Preparando o reconhecimento…');
      const { indexarFoto } = await importar(() => import('../lib/reconhecimento.js'));
      await indexarFoto(linha.id, blob, (p) => setStatus(`Baixando o modelo de reconhecimento (só na 1ª vez): ${p}%`))
        .catch((e) => avisar(`Foto salva, mas sem reconhecimento: ${e.message}`, 'erro'));
      avisar('Foto salva.');
      fotos.recarregar();
      aoMudar();
    } catch (e) {
      avisar(e.message, 'erro');
    } finally {
      setStatus('');
    }
  }

  async function principal(f) {
    try { ou(await supabase.from('produtos').update({ foto: f.caminho }).eq('id', produto.id)); aoMudar(); } catch (e) { avisar(e.message, 'erro'); }
  }

  async function remover(f) {
    if (!window.confirm('Remover esta foto?')) return;
    try {
      ou(await supabase.from('produto_fotos').delete().eq('id', f.id));
      if (produto.foto === f.caminho) {
        const outra = lista.find((x) => x.id !== f.id);
        ou(await supabase.from('produtos').update({ foto: outra?.caminho || null }).eq('id', produto.id));
      }
      await supabase.storage.from(BUCKET).remove([f.caminho]);
      fotos.recarregar();
      aoMudar();
    } catch (e) {
      avisar(e.message, 'erro');
    }
  }

  async function escolheu(e) {
    const arqs = [...(e.target.files || [])];
    e.target.value = '';
    for (const f of arqs) {
      try { await gravar(await reduzirArquivo(f)); } catch (erro) { avisar(erro.message, 'erro'); }
    }
  }

  if (!lista.length && !podeEditar) return null;
  return (
    <div className="foto-cadastro">
      {lista.length === 0 && <div className="foto-quadro"><span>{fotos.carregando ? 'Carregando…' : 'Sem foto'}</span></div>}
      {lista.map((f) => (
        <div key={f.id} className={`foto-galeria-item${produto.foto === f.caminho ? ' principal' : ''}`}>
          <button type="button" className="foto-img" onClick={() => setAmpliada(f)} title="Ampliar">{f.url && <img src={f.url} alt="" />}</button>
          {podeEditar && (
            <div className="foto-galeria-acoes">
              {produto.foto === f.caminho ? <span title="Foto principal (aparece no PDV)">★</span>
                : <button type="button" className="btn-icone" title="Usar como principal" onClick={() => principal(f)}>☆</button>}
              {!f.modelo && <span className="texto-fraco" title="Sem reconhecimento: use 'Indexar fotos' em Produtos">sem índice</span>}
              <button type="button" className="btn-icone" title="Remover" onClick={() => remover(f)}>×</button>
            </div>
          )}
        </div>
      ))}
      {podeEditar && (
        <div className="foto-acoes">
          <button type="button" className="btn btn-sec btn-peq" disabled={!!status} onClick={() => setWebcam(true)}>📷 Webcam</button>
          <button type="button" className="btn btn-sec btn-peq" disabled={!!status} onClick={() => arquivo.current.click()}>Arquivo…</button>
          {status ? <span className="texto-fraco">{status}</span>
            : <span className="texto-fraco">Para o reconhecimento: 2 a 4 fotos de ângulos diferentes, com a câmera do caixa.</span>}
          <input ref={arquivo} type="file" accept="image/*" multiple hidden onChange={escolheu} />
        </div>
      )}
      {webcam && <Webcam titulo={produto.nome} aoFechar={() => setWebcam(false)} aoCapturar={(b) => { setWebcam(false); gravar(b); }} />}
      {ampliada && <Modal aberto largo titulo={produto.nome} aoFechar={() => setAmpliada(null)}><img className="foto-ampliada" src={ampliada.url} alt="" /></Modal>}
    </div>
  );
}

function Webcam({ titulo, aoFechar, aoCapturar }) {
  const video = useRef(null);
  const [cameras, setCameras] = useState([]);
  const [camera, setCamera] = useState('');
  const [erro, setErro] = useState('');
  const [previa, setPrevia] = useState(null); // { blob, url }

  useEffect(() => {
    if (previa) return undefined;
    let stream;
    let cancelado = false;
    (async () => {
      setErro('');
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não dá acesso à câmera (abra o ERP pelo endereço https).');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: camera ? { deviceId: { exact: camera }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        }).catch((e) => {
          throw new Error(e.name === 'NotAllowedError' ? 'Permita o uso da câmera para este site nas configurações do navegador.'
            : e.name === 'NotFoundError' ? 'Nenhuma câmera encontrada neste computador.' : `Câmera indisponível: ${e.message}`);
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
  }, [camera, previa]);

  useEffect(() => () => { if (previa) URL.revokeObjectURL(previa.url); }, [previa]);

  async function capturar() {
    const v = video.current;
    if (!v?.videoWidth) return;
    const blob = await reduzir(v, v.videoWidth, v.videoHeight);
    setPrevia({ blob, url: URL.createObjectURL(blob) });
  }

  return (
    <Modal aberto largo titulo={`${titulo} pela câmera`} aoFechar={aoFechar}
      rodape={previa ? <>
        <button type="button" className="btn btn-sec" onClick={() => setPrevia(null)}>Tirar outra</button>
        <button type="button" className="btn btn-pri" onClick={() => aoCapturar(previa.blob)}>Usar esta foto</button>
      </> : <>
        <button type="button" className="btn btn-sec" onClick={aoFechar}>Cancelar</button>
        <button type="button" className="btn btn-pri" disabled={!!erro} onClick={capturar}>Capturar</button>
      </>}>
      {erro && <p className="texto-erro">{erro}</p>}
      {cameras.length > 1 && !previa && (
        <select className="foto-camera" value={camera} onChange={(e) => setCamera(e.target.value)}>
          <option value="">Câmera padrão</option>
          {cameras.map((c, i) => <option key={c.deviceId || i} value={c.deviceId}>{c.label || `Câmera ${i + 1}`}</option>)}
        </select>
      )}
      {previa ? <img className="foto-ampliada" src={previa.url} alt="Prévia" /> : <video ref={video} className="foto-video" playsInline muted />}
    </Modal>
  );
}
