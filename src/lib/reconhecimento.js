// Reconhecimento de produto pela câmera: o modelo DINOv2-small (transformers.js, ~24 MB, baixado na primeira vez e
// guardado no cache do navegador) transforma uma imagem em 384 números; fotos parecidas dão vetores próximos. Os vetores
// das fotos ficam em produto_fotos.embedding (pgvector) e a busca é a função reconhecer_produto (035).
import { supabase, ou } from './supabase.js';

export const MODELO = 'onnx-community/dinov2-small-ONNX';
const DIM = 384;
let carregando = null;

/** Carrega o modelo uma vez só (aoProgresso(0–100) durante o download). */
export function carregarModelo(aoProgresso) {
  if (!carregando) {
    carregando = (async () => {
      const { AutoProcessor, AutoModel, RawImage, env } = await import('@huggingface/transformers');
      env.allowLocalModels = false;
      const progresso = (p) => { if (p.status === 'progress' && p.file?.endsWith('.onnx')) aoProgresso?.(Math.round(p.progress)); };
      const [processador, modelo] = await Promise.all([
        AutoProcessor.from_pretrained(MODELO),
        AutoModel.from_pretrained(MODELO, { dtype: 'q8', progress_callback: progresso }),
      ]);
      return { processador, modelo, RawImage };
    })().catch((e) => { carregando = null; throw new Error(`Não foi possível carregar o reconhecimento: ${e.message}`); });
  }
  return carregando;
}

/** Vetor (384 números, norma 1) de uma imagem: Blob, <canvas> ou <video> (quadro atual). */
export async function vetorDaImagem(origem, aoProgresso) {
  const { processador, modelo, RawImage } = await carregarModelo(aoProgresso);
  let img;
  if (origem instanceof Blob) img = await RawImage.fromBlob(origem);
  else {
    let canvas = origem;
    if (origem instanceof HTMLVideoElement) {
      canvas = document.createElement('canvas');
      canvas.width = origem.videoWidth;
      canvas.height = origem.videoHeight;
      canvas.getContext('2d').drawImage(origem, 0, 0);
    }
    img = await RawImage.fromCanvas(canvas);
  }
  const saida = await modelo(await processador(img));
  const cls = Array.from(saida.last_hidden_state.data.slice(0, DIM)); // token [CLS] = resumo da imagem
  const norma = Math.sqrt(cls.reduce((s, x) => s + x * x, 0)) || 1;
  return cls.map((x) => x / norma);
}

export const textoVetor = (v) => `[${v.map((x) => x.toFixed(6)).join(',')}]`;

/** Grava o vetor de uma foto (linha de produto_fotos). */
export async function indexarFoto(fotoId, blob, aoProgresso) {
  const v = await vetorDaImagem(blob, aoProgresso);
  ou(await supabase.from('produto_fotos').update({ embedding: textoVetor(v), modelo: MODELO }).eq('id', fotoId));
}

// Só sugere o que é realmente parecido: abaixo de 40% é palpite (a busca sempre devolve "os mais próximos",
// mesmo que nada seja parecido) e o que fica muito atrás do melhor também sai da lista.
export const SIMILARIDADE_MINIMA = 0.4;
const DISTANCIA_DO_MELHOR = 0.15;
export function filtrarSugestoes(lista) {
  const ok = (lista || []).filter((p) => p.similaridade >= SIMILARIDADE_MINIMA);
  const melhor = ok[0]?.similaridade ?? 0;
  return ok.filter((p) => p.similaridade >= melhor - DISTANCIA_DO_MELHOR);
}

/** Vários recortes (<canvas>) da mesma imagem: as sugestões de cada um, na mesma ordem. aoAvancar(feitos) a cada recorte. */
export async function reconhecerRecortes(recortes, limite = 3, aoAvancar) {
  const r = [];
  for (let k = 0; k < recortes.length; k++) {
    const v = await vetorDaImagem(recortes[k]);
    r.push(filtrarSugestoes(ou(await supabase.rpc('reconhecer_produto', { consulta: textoVetor(v), limite })).data));
    aoAvancar?.(k + 1);
  }
  return r;
}

/** Os produtos mais parecidos com a imagem. */
export async function reconhecer(origem, limite = 5) {
  const v = await vetorDaImagem(origem);
  return filtrarSugestoes(ou(await supabase.rpc('reconhecer_produto', { consulta: textoVetor(v), limite })).data);
}
