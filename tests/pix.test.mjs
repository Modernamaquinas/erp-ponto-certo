import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc16, brCodePix, normalizarChavePix } from '../src/lib/pix.js';
import { mensagemWhatsApp, foneWhatsApp } from '../src/lib/whatsapp.js';

test('PIX: CRC16 do BR Code confere com o exemplo do manual do Banco Central', () => {
  assert.equal(crc16('123456789'), '29B1');
  const exemplo = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
  assert.equal(crc16(exemplo), '1D3D');
});

test('PIX: copia e cola com valor, nome e cidade sem acento e tamanhos certos', () => {
  const c = brCodePix({ chave: '12.345.678/0001-95', nome: 'Ponto Certo Ferragens Ltda', cidade: 'São Marcos', valor: 10.5, txid: 'VENDA-123' });
  assert.equal(c, '00020126360014br.gov.bcb.pix011412345678000195520400005303986540510.505802BR5925PONTO CERTO FERRAGENS LTD6010SAO MARCOS62120508VENDA123'
    + '6304' + crc16(c.slice(0, -4)));
  assert.doesNotMatch(brCodePix({ chave: 'loja@x.com', nome: 'A', cidade: 'B' }), /54\d\d/); // sem valor: sem campo 54
  assert.throws(() => brCodePix({ chave: '123', nome: 'A', cidade: 'B' }), /inválida/);
});

test('PIX: normaliza a chave (CPF x celular, e-mail, aleatória)', () => {
  assert.equal(normalizarChavePix('529.982.247-25'), '52998224725');
  assert.equal(normalizarChavePix('(54) 99988-7766'), '+5554999887766');
  assert.equal(normalizarChavePix('+55 54 99988-7766'), '+5554999887766');
  assert.equal(normalizarChavePix('Loja@Email.com'), 'loja@email.com');
  assert.equal(normalizarChavePix('123E4567-E12B-12D1-A456-426655440000'), '123e4567-e12b-12d1-a456-426655440000');
  assert.equal(normalizarChavePix('111.111.111-11'), null);
});

test('WhatsApp: celular do cadastro e mensagem com orçamento, nota e PIX', () => {
  assert.equal(foneWhatsApp('(54) 99988-7766'), '5554999887766');
  assert.equal(foneWhatsApp('5554999887766'), '5554999887766');
  assert.equal(foneWhatsApp('9988-7766'), null);
  const msg = mensagemWhatsApp({
    cliente: 'JOÃO DA SILVA', loja: 'Ponto Certo Ferragens',
    orcamento: { id: 77, total: 30, validade: '2026-12-20', itens: [{ descricao: 'PARAFUSO', quantidade: 2, preco_unitario: 10, desconto: 0 }, { descricao: 'BUCHA', quantidade: 1, preco_unitario: 12, desconto: 2 }] },
    nota: { sigla: 'NF-e', numero: 15, danfe: 'https://x/danfe', xml: 'https://x/xml', dias: 60 },
    pix: { chave: '12345678000195', valor: 30, copiaECola: '000201ABC' },
  });
  assert.match(msg, /^Olá João!/);
  assert.match(msg, /Orçamento nº 77/);
  assert.match(msg, /2 x PARAFUSO — R\$\s?20,00/);
  assert.match(msg, /1 x BUCHA — R\$\s?10,00/);
  assert.match(msg, /Válido até 20\/12\/2026/);
  assert.match(msg, /NF-e nº 15/);
  assert.match(msg, /DANFE \(PDF\): https:\/\/x\/danfe/);
  assert.match(msg, /Chave PIX: 12345678000195/);
  assert.match(msg, /000201ABC/);
});
