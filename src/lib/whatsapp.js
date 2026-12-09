// Mensagem ao cliente pelo WhatsApp no fim da venda/orçamento: orçamento (itens e total), nota fiscal (links) e PIX
// (chave + copia e cola com o valor). Funções puras, testadas em tests/pix.test.mjs; a tela é EnviarWhatsApp.jsx.
import { moeda, numero, data } from './formato.js';

const MAX_ITENS = 40; // mensagem longa demais não cabe no link do wa.me

/** Celular para o wa.me (55 + DDD + número) ou null se não tem DDD + número. */
export function foneWhatsApp(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return d.length >= 12 && d.length <= 13 && d.startsWith('55') ? d : null;
}

const primeiroNome = (nome) => {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
};

/**
 * cliente: nome; loja: nome da loja; orcamento: { id, tipo, total, validade, itens[] }; nota: { sigla, numero, danfe, xml, chave, dias };
 * pix: { chave, valor, copiaECola }. Cada parte é opcional.
 */
export function mensagemWhatsApp({ cliente, loja = 'Ponto Certo Ferragens', orcamento, nota, pix }) {
  const nome = primeiroNome(cliente);
  const partes = [`Olá${nome ? ` ${nome}` : ''}! Aqui é da ${loja}.`];

  if (orcamento) {
    const titulo = { consignado: 'Consignado', reserva: 'Reserva' }[orcamento.tipo] || 'Orçamento';
    const itens = orcamento.itens || [];
    const linhas = itens.slice(0, MAX_ITENS).map((i) => {
      const q = Number(i.quantidade); const t = q * Number(i.preco_unitario) - Number(i.desconto || 0);
      return `${numero(q)} x ${i.descricao || i.nome || `Produto ${i.produto_id}`} — ${moeda(t)}`;
    });
    if (itens.length > MAX_ITENS) linhas.push(`… e mais ${itens.length - MAX_ITENS} itens`);
    partes.push([`*${titulo} nº ${orcamento.id}*`, ...linhas, `*Total: ${moeda(orcamento.total)}*`,
      ...(orcamento.validade ? [`Válido até ${data(orcamento.validade)}`] : [])].join('\n'));
  }

  if (nota) {
    const l = [`*${nota.sigla} nº ${nota.numero}*`];
    if (nota.danfe) l.push(`DANFE (PDF): ${nota.danfe}`);
    if (nota.xml) l.push(`XML: ${nota.xml}`);
    if (nota.chave) l.push(`Chave de acesso: ${nota.chave}`);
    if (nota.dias) l.push(`(links válidos por ${nota.dias} dias)`);
    partes.push(l.join('\n'));
  }

  if (pix) {
    const l = ['*Pagamento por PIX*', `Chave PIX: ${pix.chave}`];
    if (Number(pix.valor) > 0) l.push(`Valor: ${moeda(pix.valor)}`);
    if (pix.copiaECola) l.push('PIX copia e cola (cole no app do banco, já vem com o valor):', pix.copiaECola);
    partes.push(l.join('\n'));
  }

  partes.push('Obrigado pela preferência!');
  return partes.join('\n\n');
}
