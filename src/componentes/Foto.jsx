// Foto de produto/cliente: guardada no bucket privado "fotos" do Supabase Storage, caminho na coluna `foto` da tabela.
// Tira pela webcam (ou câmera do celular) ou escolhe um arquivo; reduz para no máx. 1280 px em JPEG antes de enviar.
import { useEffect, useRef, useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import { Modal, useConsulta, useAvisar } from './ui.jsx';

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
      const novo = `${tabela}/${id}-${Date.now()}.jpg`;
      ou(await supabase.storage.from(BUCKET).upload(novo, blob, { contentType: 'image/jpeg' }));
      ou(await supabase.from(tabela).update({ foto: novo }).eq('id', id));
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
