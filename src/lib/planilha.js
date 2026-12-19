// Leitura de planilhas de preço de fornecedor no navegador, sem biblioteca: Excel .xlsx (zip + XML, descompactado com
// DecompressionStream) e CSV/TXT (; , ou tab; UTF-8 ou Windows-1252). Sem DOM: também roda no Node (tests/planilha.test.mjs).
// .xls antigo (binário) não é lido: pedir para salvar como .xlsx ou .csv.

// ---------------------------------------------------------------- zip (só leitura)
async function inflar(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const saida = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(saida).arrayBuffer());
}

/** Lê os arquivos de um zip: { 'caminho': Uint8Array } (só os pedidos em `quais`, se informado). */
export async function lerZip(buf, quais = null) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let fim = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw new Error('Arquivo não é um .xlsx válido');
  const total = dv.getUint16(fim + 10, true);
  let p = dv.getUint32(fim + 16, true);
  const dec = new TextDecoder();
  const arquivos = {};
  for (let k = 0; k < total; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true);
    const tamComp = dv.getUint32(p + 20, true);
    const nLen = dv.getUint16(p + 28, true); const eLen = dv.getUint16(p + 30, true); const cLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nome = dec.decode(b.subarray(p + 46, p + 46 + nLen));
    p += 46 + nLen + eLen + cLen;
    if (quais && !quais(nome)) continue;
    const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const dados = b.subarray(ini, ini + tamComp);
    if (metodo === 0) arquivos[nome] = dados;
    else if (metodo === 8) arquivos[nome] = await inflar(dados);
    else throw new Error('Compactação do .xlsx não suportada');
  }
  return arquivos;
}

// ---------------------------------------------------------------- xlsx
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e] ?? m)));
const textoDe = (xml) => desescapar([...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => m[1]).join(''));
const colunaIdx = (ref) => { let n = 0; for (const c of ref.replace(/\d+/g, '').toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };

async function lerXlsx(buf) {
  const dec = new TextDecoder();
  const arq = await lerZip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const txt = (n) => (arq[n] ? dec.decode(arq[n]) : '');
  // primeira aba, pela ordem do workbook
  let caminho = 'xl/worksheets/sheet1.xml';
  const rid = txt('xl/workbook.xml').match(/<(?:\w+:)?sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  if (rid) {
    const alvo = [...txt('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0])
      .find((r) => r.includes(`Id="${rid}"`))?.match(/Target="([^"]+)"/)?.[1];
    if (alvo) caminho = alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, '')}`;
  }
  if (!arq[caminho]) caminho = Object.keys(arq).find((n) => n.startsWith('xl/worksheets/')) || caminho;
  const folha = txt(caminho);
  if (!folha) throw new Error('Não encontrei a planilha dentro do .xlsx');
  const comp = [...txt('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textoDe(m[1]));
  const linhas = [];
  for (const m of folha.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const nLinha = Number(m[1].match(/\br="(\d+)"/)?.[1]) || linhas.length + 1;
    const linha = [];
    let auto = 0;
    for (const c of m[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const at = c[1]; const corpo = c[2] || '';
      const ref = at.match(/\br="([A-Z]+)\d*"/i)?.[1];
      const idx = ref ? colunaIdx(ref) : auto;
      auto = idx + 1;
      const tipo = at.match(/\bt="(\w+)"/)?.[1];
      const v = corpo.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let valor = '';
      if (tipo === 's') valor = comp[Number(v)] ?? '';
      else if (tipo === 'inlineStr') valor = textoDe(corpo);
      else if (tipo === 'str' || tipo === 'e') valor = desescapar(v ?? '');
      else if (tipo === 'b') valor = v === '1';
      else if (v !== undefined && v !== '') valor = Number(v);
      linha[idx] = valor;
    }
    linhas[nLinha - 1] = Array.from(linha, (x) => (x === undefined ? '' : x));
  }
  return Array.from(linhas, (l) => l || []);
}

// ---------------------------------------------------------------- csv
function decodificar(b) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^\uFEFF/, ''); } catch { return new TextDecoder('windows-1252').decode(b); }
}

export function lerCsv(texto) {
  const amostra = texto.split(/\r?\n/).slice(0, 20).join('\n');
  const conta = (c) => amostra.split(c).length;
  const sep = [';', '\t', ','].sort((a, b) => conta(b) - conta(a))[0];
  const linhas = []; let linha = []; let campo = ''; let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aspas) {
      if (ch === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += ch;
    } else if (ch === '"' && campo === '') aspas = true;
    else if (ch === sep) { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += ch;
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.map((l) => l.map((c) => c.trim()));
}

/** Lê o arquivo (ArrayBuffer/Uint8Array) e devolve as linhas (array de arrays). */
export async function lerPlanilha(buf, nome = '') {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const ext = String(nome).toLowerCase().split('.').pop();
  if (b[0] === 0x50 && b[1] === 0x4b) return lerXlsx(b); // "PK" = zip (.xlsx)
  if (ext === 'xls' || (b[0] === 0xd0 && b[1] === 0xcf)) throw new Error('Arquivo .xls antigo: abra no Excel e salve como .xlsx ou .csv.');
  return lerCsv(decodificar(b));
}

// ---------------------------------------------------------------- números e colunas
/** "1.234,56" | "1234.56" | "R$ 12,5" | 12.5 -> número (ou null) */
export function numeroBr(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/[R$\s%]/g, '').replace(/\u00a0/g, '');
  if (!s) return null;
  const neg = /^-|\(.*\)$/.test(s); s = s.replace(/[()-]/g, '');
  const ponto = s.lastIndexOf('.'); const virgula = s.lastIndexOf(',');
  if (ponto >= 0 && virgula >= 0) s = virgula > ponto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (virgula >= 0) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const CAMPOS = [
  { chave: 'codigo', rotulo: 'Código no fornecedor', obrigatorio: true },
  { chave: 'preco', rotulo: 'Preço', obrigatorio: true },
  { chave: 'descricao', rotulo: 'Descrição' },
  { chave: 'ean', rotulo: 'Código de barras (EAN)' },
  { chave: 'embalagem', rotulo: 'Embalagem (unid. por item)' },
  { chave: 'estoque', rotulo: 'Estoque no fornecedor' },
];

// pontuação de cada cabeçalho para cada campo (maior = mais provável)
function pontos(campo, h) {
  const t = norm(h);
  if (!t) return 0;
  switch (campo) {
    case 'ean': return /\b(ean|gtin)\b|barra/.test(t) ? 10 : 0;
    case 'codigo':
      if (/barra|ean|gtin|ncm|fabric|forn.*cnpj/.test(t)) return 0;
      if (/^(cod|codigo|cód)( do)?( produto| item| interno)?$/.test(t)) return 10;
      if (/^(ref|referencia|sku|item|cod prod|codprod|codigo produto)$/.test(t)) return 8;
      return /\bcod/.test(t) ? 5 : /\bref/.test(t) ? 4 : 0;
    case 'descricao': return /descri|^produto$|^nome|^item descricao/.test(t) ? 10 : /produto/.test(t) && !/cod/.test(t) ? 5 : 0;
    case 'preco':
      if (/sugerid|venda|consumidor|tabela anterior|antigo|ipi$|^ipi|st$|percent|%/.test(t)) return 0;
      if (/liq|final|c desc|com desc|promoc|net/.test(t) && /prec|valor|vlr|unit|custo/.test(t)) return 10;
      if (/^(preco|preco unitario|vlr unit|valor unitario|valor|custo|preco custo|unitario)$/.test(t)) return 8;
      return /prec|valor|vlr|custo|unit/.test(t) ? 5 : 0;
    case 'embalagem': return /embal|multipl|qtd emb|qt emb|qtde emb|cx c|caixa c|fator|unid por/.test(t) ? 10 : 0;
    case 'estoque': return /estoque|saldo|disponi|dispon/.test(t) ? 10 : 0;
    default: return 0;
  }
}

/** Acha a linha de cabeçalho (entre as 20 primeiras) e o índice provável de cada campo: { linha, mapa: { codigo: 2, preco: 5, ... } } */
export function detectarColunas(linhas) {
  let melhor = { linha: 0, mapa: {}, nota: -1 };
  for (let i = 0; i < Math.min(linhas.length, 20); i++) {
    const cab = linhas[i] || [];
    const mapa = {}; let nota = 0; const usados = new Set();
    for (const { chave } of CAMPOS) {
      let top = -1; let ponto = 0;
      cab.forEach((h, j) => { const p = typeof h === 'string' && !usados.has(j) ? pontos(chave, h) : 0; if (p > ponto) { ponto = p; top = j; } });
      if (top >= 0) { mapa[chave] = top; usados.add(top); nota += ponto; }
    }
    if (mapa.codigo !== undefined && mapa.preco !== undefined) nota += 20;
    if (nota > melhor.nota) melhor = { linha: i, mapa, nota };
  }
  return { linha: melhor.linha, mapa: melhor.mapa };
}

/** Linhas de dados -> itens para precos_fornecedor_importar (ignora sem código ou preço ≤ 0). */
export function montarItens(linhas, linhaCabecalho, mapa) {
  const pega = (l, k) => (mapa[k] === undefined || mapa[k] === '' || mapa[k] === null ? undefined : l[Number(mapa[k])]);
  const itens = [];
  for (const l of linhas.slice(linhaCabecalho + 1)) {
    if (!l || !l.length) continue;
    let codigo = pega(l, 'codigo');
    if (typeof codigo === 'number') codigo = Number.isInteger(codigo) ? String(codigo) : String(codigo);
    codigo = String(codigo ?? '').trim();
    const preco = numeroBr(pega(l, 'preco'));
    if (!codigo || !(preco > 0)) continue;
    const ean = pega(l, 'ean');
    itens.push({
      codigo,
      preco: Math.round(preco * 10000) / 10000,
      descricao: String(pega(l, 'descricao') ?? '').trim() || undefined,
      ean: ean === undefined || ean === '' ? undefined : (typeof ean === 'number' ? ean.toFixed(0) : String(ean).trim()),
      embalagem: numeroBr(pega(l, 'embalagem')) || undefined,
      estoque: pega(l, 'estoque') === undefined ? undefined : numeroBr(pega(l, 'estoque')) ?? undefined,
    });
  }
  return itens;
}
