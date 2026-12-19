// Leitura de planilhas de preço de fornecedor (src/lib/planilha.js): xlsx montado aqui (zip com deflate), CSV Windows-1252.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { lerPlanilha, lerCsv, numeroBr, detectarColunas, montarItens } from '../src/lib/planilha.js';

// zip mínimo (deflate), igual ao que o Excel grava
function zip(arquivos) {
  const enc = new TextEncoder(); const locais = []; const centrais = []; let off = 0;
  for (const [nome, txt] of Object.entries(arquivos)) {
    const n = enc.encode(nome); const dados = enc.encode(txt); const comp = deflateRawSync(dados);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8);
    l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locais.push(l, n, comp); centrais.push(c, n); off += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrais);
  const fim = Buffer.alloc(22); fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(Object.keys(arquivos).length, 8);
  fim.writeUInt16LE(Object.keys(arquivos).length, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...locais, cd, fim]));
}

const XLSX = zip({
  'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Tabela" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>TABELA DE PREÇOS DEZ/2026</t></si><si><t>Cód.</t></si><si><t>Descrição</t></si><si><t>EAN</t></si>'
    + '<si><t>Qtd. Emb.</t></si><si><t>Preço Unit.</t></si><si><r><t>Preço </t></r><r><t>Líquido</t></r></si><si><t>DISCO CORTE 7&quot; &amp; FERRO</t></si><si><t>A-10</t></si>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c></row>'
    + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" t="s"><v>3</v></c><c r="D3" t="s"><v>4</v></c><c r="E3" t="s"><v>5</v></c><c r="F3" t="s"><v>6</v></c></row>'
    + '<row r="4"><c r="A4"><v>1020</v></c><c r="B4" t="s"><v>7</v></c><c r="C4"><v>7891234567895</v></c><c r="D4"><v>10</v></c><c r="E4"><v>12.5</v></c><c r="F4"><v>11.25</v></c></row>'
    + '<row r="5"><c r="A5" t="s"><v>8</v></c><c r="B5" t="inlineStr"><is><t>PARAFUSO</t></is></c><c r="F5"><v>0.4</v></c></row>'
    + '<row r="6"><c r="A6"><v>999</v></c><c r="F6"><v>0</v></c></row>'
    + '</sheetData></worksheet>',
});

test('xlsx: primeira aba, textos compartilhados (rich text, entidades), números, células vazias', async () => {
  const linhas = await lerPlanilha(XLSX, 'tabela.xlsx');
  assert.equal(linhas[0][0], 'TABELA DE PREÇOS DEZ/2026');
  assert.deepEqual(linhas[2], ['Cód.', 'Descrição', 'EAN', 'Qtd. Emb.', 'Preço Unit.', 'Preço Líquido']);
  assert.deepEqual(linhas[3], [1020, 'DISCO CORTE 7" & FERRO', 7891234567895, 10, 12.5, 11.25]);
  assert.deepEqual(linhas[4], ['A-10', 'PARAFUSO', '', '', '', 0.4]);
  const { linha, mapa } = detectarColunas(linhas);
  assert.equal(linha, 2);
  assert.deepEqual(mapa, { codigo: 0, preco: 5, descricao: 1, ean: 2, embalagem: 3 }, 'prefere o preço líquido ao unitário');
  assert.deepEqual(montarItens(linhas, linha, mapa), [
    { codigo: '1020', preco: 11.25, descricao: 'DISCO CORTE 7" & FERRO', ean: '7891234567895', embalagem: 10, estoque: undefined },
    { codigo: 'A-10', preco: 0.4, descricao: 'PARAFUSO', ean: undefined, embalagem: undefined, estoque: undefined },
  ], 'linha com preço 0 fica fora');
});

test('CSV em Windows-1252 com ; e números brasileiros', async () => {
  const txt = 'Código;Descrição;Preço;Saldo\r\n"00123";"TRENA 5M ""PRO""";1.234,50;12\r\nX9;LIXA;2,7;0\r\n';
  const bytes = Uint8Array.from([...txt].map((c) => c.charCodeAt(0))); // latin1 = 1252 para estes caracteres
  const linhas = await lerPlanilha(bytes, 'precos.csv');
  assert.deepEqual(linhas[0], ['Código', 'Descrição', 'Preço', 'Saldo']);
  assert.deepEqual(linhas[1], ['00123', 'TRENA 5M "PRO"', '1.234,50', '12']);
  const { linha, mapa } = detectarColunas(linhas);
  assert.deepEqual(mapa, { codigo: 0, preco: 2, descricao: 1, estoque: 3 });
  const itens = montarItens(linhas, linha, mapa);
  assert.deepEqual(itens.map((i) => [i.codigo, i.preco, i.estoque]), [['00123', 1234.5, 12], ['X9', 2.7, 0]]);
});

test('CSV com vírgula e ponto decimal; números', () => {
  assert.deepEqual(lerCsv('cod,preco\nA,1.5\n'), [['cod', 'preco'], ['A', '1.5']]);
  assert.equal(numeroBr('R$ 1.234,56'), 1234.56);
  assert.equal(numeroBr('1,234.56'), 1234.56);
  assert.equal(numeroBr('12,5'), 12.5);
  assert.equal(numeroBr('12.5'), 12.5);
  assert.equal(numeroBr(''), null);
  assert.equal(numeroBr('abc'), null);
});

test('.xls antigo é recusado com a orientação', async () => {
  await assert.rejects(lerPlanilha(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 'tabela.xls'), /salve como .xlsx ou .csv/);
});
