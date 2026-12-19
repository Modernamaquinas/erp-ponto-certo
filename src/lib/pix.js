// PIX "copia e cola" estático (BR Code, padrão EMV do Banco Central) para a chave da loja, com o valor da venda/orçamento.
// O cliente cola no app do banco e o pagamento já vem com a chave, o nome da loja e o valor preenchidos.
// Estrutura: campos ID(2) + tamanho(2) + valor; no fim o CRC16-CCITT (0x1021, início 0xFFFF) sobre tudo, incluindo "6304".

export function cpfValido(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  for (const n of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    if (((soma * 10) % 11) % 10 !== Number(d[n])) return false;
  }
  return true;
}

const campo = (id, valor) => `${id}${String(valor.length).padStart(2, '0')}${valor}`;

/** Sem acento, maiúsculo, só caracteres aceitos no BR Code, cortado no tamanho máximo. */
const ascii = (s, max) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .-]/g, ' ')
  .replace(/\s+/g, ' ').trim().toUpperCase().slice(0, max);

export function crc16(texto) {
  let crc = 0xffff;
  for (let i = 0; i < texto.length; i++) {
    crc ^= texto.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Chave no formato que o PIX espera: e-mail em minúsculas; CPF/CNPJ só dígitos; celular com +55; aleatória como está.
 * 11 dígitos: CPF se os dígitos verificadores conferem, senão celular (9 depois do DDD). Devolve null se não é chave.
 */
export function normalizarChavePix(chave) {
  const c = String(chave || '').trim();
  if (!c) return null;
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c)) return c.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c)) return c.toLowerCase();
  const d = c.replace(/\D/g, '');
  if (c.startsWith('+')) return d.length >= 12 && d.length <= 13 ? `+${d}` : null;
  if (d.length === 14) return d;
  if (d.length === 11 && cpfValido(d)) return d;
  if (d.length === 11 && d[2] === '9') return `+55${d}`;
  if (d.length === 13 && d.startsWith('55')) return `+${d}`;
  return null;
}

/** BR Code estático. valor em reais (number); sem valor, o cliente digita no banco. */
export function brCodePix({ chave, nome, cidade, valor, txid = '***' }) {
  const k = normalizarChavePix(chave);
  if (!k) throw new Error('Chave PIX inválida');
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', k);
  let s = campo('00', '01') + campo('26', conta) + campo('52', '0000') + campo('53', '986');
  if (Number(valor) > 0) s += campo('54', Number(valor).toFixed(2));
  s += campo('58', 'BR') + campo('59', ascii(nome, 25) || 'LOJA') + campo('60', ascii(cidade, 15) || 'BRASIL');
  s += campo('62', campo('05', String(txid).replace(/[^A-Za-z0-9*]/g, '').slice(0, 25) || '***'));
  s += '6304';
  return s + crc16(s);
}
