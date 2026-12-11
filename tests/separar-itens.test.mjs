// Separação de vários itens no balcão pela diferença com o fundo calibrado (src/lib/separarItens.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { separarItens, recorteQuadrado, agruparEscolhas } from '../src/lib/separarItens.js';

const W = 320;
const H = 180;
function imagem(cor, retangulos = [], ruido = 0) {
  const px = new Uint8ClampedArray(W * H * 4);
  let semente = 7;
  const aleatorio = () => ((semente = (semente * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let c = cor;
      for (const r of retangulos) if (x >= r.x && x < r.x + r.l && y >= r.y && y < r.y + r.a) c = r.cor;
      const p = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) px[p + k] = c[k] + ruido * aleatorio();
      px[p + 3] = 255;
    }
  }
  return px;
}
const VERDE = [40, 120, 60];

test('acha cada objeto separado, da esquerda para a direita, ignorando ruído da câmera', () => {
  const fundo = imagem(VERDE, [], 10);
  const atual = imagem(VERDE, [
    { x: 20, y: 30, l: 50, a: 40, cor: [200, 200, 200] },
    { x: 150, y: 20, l: 30, a: 90, cor: [180, 40, 40] },
    { x: 240, y: 110, l: 60, a: 50, cor: [30, 30, 30] },
  ], 10);
  const { caixas, cobertura } = separarItens(fundo, atual, W, H);
  assert.equal(caixas.length, 3);
  const [a, b, c] = caixas;
  assert.ok(Math.abs(b.x * W - 150) <= 4 && Math.abs(b.l * W - 30) <= 8, JSON.stringify(b));
  assert.ok(Math.abs(a.y * H - 30) <= 4 && Math.abs(c.x * W - 240) <= 4);
  assert.ok(cobertura > 0.1 && cobertura < 0.3);
});

test('câmera que escurece a imagem inteira não vira objeto; ponto pequeno é ignorado', () => {
  const fundo = imagem(VERDE, [], 6);
  const escura = imagem(VERDE.map((v) => v * 0.8), [{ x: 100, y: 100, l: 3, a: 3, cor: [255, 255, 255] }], 6);
  assert.equal(separarItens(fundo, escura, W, H).caixas.length, 0);
});

test('objetos encostados viram uma caixa só', () => {
  const fundo = imagem(VERDE);
  const atual = imagem(VERDE, [{ x: 50, y: 50, l: 40, a: 40, cor: [220, 220, 0] }, { x: 91, y: 60, l: 40, a: 30, cor: [0, 0, 220] }]);
  assert.equal(separarItens(fundo, atual, W, H).caixas.length, 1);
});

test('recorte quadrado com margem, dentro da imagem', () => {
  assert.deepEqual(recorteQuadrado({ x: 0.5, y: 0.5, l: 0.1, a: 0.2 }, 1280, 720), { x: 615, y: 343, lado: 179 });
  const borda = recorteQuadrado({ x: 0, y: 0, l: 0.05, a: 0.05 }, 1280, 720);
  assert.equal(borda.x, 0);
  assert.equal(borda.y, 0);
  assert.ok(recorteQuadrado({ x: 0, y: 0, l: 1, a: 1 }, 1280, 720).lado <= 720);
});

test('escolhas iguais somam quantidade; ignorados ficam de fora', () => {
  const t = { id: 1, nome: 'TORNEIRA' };
  const s = { id: 2, nome: 'SIFAO' };
  assert.deepEqual(agruparEscolhas([t, null, s, t]), [{ produto: t, quantidade: 2 }, { produto: s, quantidade: 1 }]);
});
