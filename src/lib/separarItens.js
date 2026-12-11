// Separa os objetos colocados no balcão comparando a imagem atual com a do fundo vazio (calibração), na resolução
// reduzida de análise. Sem DOM: recebe os pixels RGBA (ImageData.data) e devolve caixas normalizadas (0–1).
// Usado por componentes/ReconhecerVarios.jsx; testado em tests/separar-itens.test.mjs.

export const LARGURA_ANALISE = 320;

const brilhoMedio = (px) => {
  let s = 0;
  for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2];
  return s / (px.length / 4) / 3 || 1;
};

function erodir(m, w, h) {
  const r = new Uint8Array(m.length);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      r[i] = m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0;
    }
  }
  return r;
}

function dilatar(m, w, h) {
  const r = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      r[i] = m[i] || (x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w]) ? 1 : 0;
    }
  }
  return r;
}

const sobrepoe = (a, b, folga) => a.x0 - folga <= b.x1 && b.x0 - folga <= a.x1 && a.y0 - folga <= b.y1 && b.y0 - folga <= a.y1;

/**
 * fundo, atual: RGBA do mesmo tamanho (w × h). Devolve { caixas: [{x, y, l, a}] (0–1), cobertura (fração diferente) }.
 * limiar: diferença mínima (0–255, maior canal) para um pixel contar como objeto; areaMin: fração mínima da imagem.
 */
export function separarItens(fundo, atual, w, h, { limiar = 38, areaMin = 0.003, folga = 3 } = {}) {
  // compensa a câmera que muda a exposição sozinha
  const k = brilhoMedio(fundo) / brilhoMedio(atual);
  let m = new Uint8Array(w * h);
  let diferentes = 0;
  for (let i = 0, p = 0; i < m.length; i++, p += 4) {
    const d = Math.max(Math.abs(atual[p] * k - fundo[p]), Math.abs(atual[p + 1] * k - fundo[p + 1]), Math.abs(atual[p + 2] * k - fundo[p + 2]));
    if (d > limiar) { m[i] = 1; diferentes++; }
  }
  // tira ruído (pontos soltos) e junta partes do mesmo objeto
  m = dilatar(dilatar(dilatar(erodir(m, w, h), w, h), w, h), w, h);

  // componentes conectados
  const rotulo = new Int32Array(w * h);
  const pilha = new Int32Array(w * h);
  let caixas = [];
  let atualRot = 0;
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || rotulo[i]) continue;
    atualRot++;
    let topo = 0;
    pilha[topo++] = i;
    rotulo[i] = atualRot;
    const c = { x0: w, y0: h, x1: 0, y1: 0, n: 0 };
    while (topo) {
      const j = pilha[--topo];
      const x = j % w;
      const y = (j - x) / w;
      c.n++;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      const viz = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
      for (const v of viz) if (v >= 0 && m[v] && !rotulo[v]) { rotulo[v] = atualRot; pilha[topo++] = v; }
    }
    if (c.n >= areaMin * w * h) caixas.push(c);
  }

  // junta caixas que se tocam (sombra, objeto com partes separadas)
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (let a = 0; a < caixas.length && !mudou; a++) {
      for (let b = a + 1; b < caixas.length; b++) {
        if (sobrepoe(caixas[a], caixas[b], folga)) {
          const A = caixas[a];
          const B = caixas[b];
          caixas[a] = { x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1), n: A.n + B.n };
          caixas.splice(b, 1);
          mudou = true;
          break;
        }
      }
    }
  }
  caixas = caixas.sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0) // da esquerda para a direita
    .map((c) => ({ x: c.x0 / w, y: c.y0 / h, l: (c.x1 - c.x0 + 1) / w, a: (c.y1 - c.y0 + 1) / h }));
  return { caixas, cobertura: diferentes / (w * h) };
}

/**
 * Recorte quadrado (em pixels da imagem cheia W × H) em volta da caixa, com margem: o modelo corta a imagem no
 * quadrado central, então um recorte já quadrado não perde as pontas do objeto.
 */
export function recorteQuadrado(caixa, W, H, margem = 0.12) {
  const cx = (caixa.x + caixa.l / 2) * W;
  const cy = (caixa.y + caixa.a / 2) * H;
  let lado = Math.max(caixa.l * W, caixa.a * H) * (1 + 2 * margem);
  lado = Math.min(lado, W, H);
  const x = Math.min(Math.max(cx - lado / 2, 0), W - lado);
  const y = Math.min(Math.max(cy - lado / 2, 0), H - lado);
  return { x: Math.round(x), y: Math.round(y), lado: Math.round(lado) };
}

/** Agrupa as escolhas iguais: [{ produto, quantidade }], na ordem em que apareceram. */
export function agruparEscolhas(escolhas) {
  const mapa = new Map();
  for (const p of escolhas) {
    if (!p) continue;
    const g = mapa.get(p.id);
    if (g) g.quantidade++; else mapa.set(p.id, { produto: p, quantidade: 1 });
  }
  return [...mapa.values()];
}
