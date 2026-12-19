import { useEffect, useRef, useState } from 'react';
import { supabase, api, ou } from '../lib/supabase.js';
import { moeda, numero, documento, hoje, somarDias, data, vencimentoCrediario } from '../lib/formato.js';
import { navegar } from '../lib/contexto.js';
import { imprimirNota, imprimirHtml, acaoAposEmitir, salvarArquivoNota } from '../lib/impressao.js';
import { htmlComprovante, htmlOrcamento } from '../lib/documentos.js';
import { Pagina, Campo, Tabela, Modal, Aviso, Etiqueta, useAvisar } from '../componentes/ui.jsx';
import { Miniatura } from '../componentes/Foto.jsx';
import Reconhecer from '../componentes/Reconhecer.jsx';
import { BuscaCliente } from './NotasFiscais.jsx';
import { PreVendasAbertas } from './PreVenda.jsx';
import EnviarWhatsApp from '../componentes/EnviarWhatsApp.jsx';
import { atualizarSeHouverVersaoNova } from '../lib/versaoNova.js';
import { cpfValido } from '../lib/pix.js';

function cnpjValido(d) {
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (n) => { let s = 0; let p = n - 7; for (let i = 0; i < n; i++) { s += Number(d[i]) * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
const docValido = (d) => (d.length === 11 ? cpfValido(d) : d.length === 14 ? cnpjValido(d) : false);

// PDV (venda no balcão) e orçamento. A tela só libera depois do código de 4 dígitos do operador,
// que vai junto em cada operação (o servidor confere permissões de desconto, estoque e custo).
const FORMAS = [['dinheiro', 'Dinheiro'], ['pix', 'PIX'], ['debito', 'Cartão de débito'], ['credito', 'Cartão de crédito'],
  ['crediario', 'Crediário'], ['boleto', 'Boleto'], ['cheque', 'Cheque']];
const num = (v) => Number(String(v ?? '').replace(',', '.')) || 0;
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const CFG = 'pc-pdv';
const lerCfg = () => { try { return { bloquearAposVenda: true, ...JSON.parse(localStorage.getItem(CFG) || '{}') }; } catch { return { bloquearAposVenda: true }; } };

export default function PDV({ params, modo = 'venda' }) {
  const [op, setOp] = useState(null); // { codigo, nome, desconto_maximo, ... }
  const orcamentoId = params.orcamento ? Number(params.orcamento) : null;
  const [preVendas, setPreVendas] = useState(false);
  // ao abrir o PDV (antes do código do operador), já pega a versão nova do ERP se tiver sido publicada
  useEffect(() => { if (!op) atualizarSeHouverVersaoNova(); }, [op]);
  const titulo = modo === 'orcamento' ? (params.editar ? `Orçamento ${params.editar}` : 'Novo orçamento') : orcamentoId ? `Venda do orçamento/pré-venda/consignado ${orcamentoId}` : 'Nova venda';
  return (
    <Pagina titulo={titulo} subtitulo={modo === 'orcamento' ? 'Orçamento, reserva ou consignado para o cliente' : 'PDV — venda no balcão com NFC-e'}
      acoes={op && <span className="pdv-operador">
        {modo === 'venda' && <BotaoPreVendas aoAbrir={() => setPreVendas(true)} />}
        Operador: <strong>{op.nome}</strong>
        <button type="button" className="btn btn-sec btn-peq" onClick={() => setOp(null)}>Trocar / bloquear</button></span>}>
      {preVendas && op && <PreVendasAbertas op={op} aoFechar={() => setPreVendas(false)}
        aoEscolher={(o) => { setPreVendas(false); navegar(`/pdv?orcamento=${o.id}`); }} />}
      {!op ? <Desbloqueio aoLiberar={setOp} /> : (
        <Carrinho key={`${modo}-${orcamentoId}-${params.editar}`} op={op} modo={modo} orcamentoId={orcamentoId} editarId={params.editar ? Number(params.editar) : null}
          aoBloquear={() => setOp(null)} />
      )}
    </Pagina>
  );
}

export function Desbloqueio({ aoLiberar }) {
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [conferindo, setConferindo] = useState(false);
  const campo = useRef(null);
  useEffect(() => { campo.current?.focus(); }, []);
  async function liberar(e) {
    e?.preventDefault();
    if (!/^\d{4}$/.test(codigo)) return setErro('O código tem 4 dígitos.');
    setConferindo(true); setErro('');
    try {
      const r = await api('pdv', { corpo: { acao: 'operador', codigo } });
      aoLiberar({ ...r.operador, codigo });
    } catch (e2) { setErro(e2.message); setCodigo(''); campo.current?.focus(); }
    setConferindo(false);
  }
  return (
    <form className="pdv-bloqueio" onSubmit={liberar}>
      <span className="pdv-cadeado" aria-hidden="true">🔒</span>
      <h2>Digite o seu número de cadastro</h2>
      <input ref={campo} className="pdv-codigo" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={codigo}
        onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); setCodigo(v); setErro(''); }}
        onKeyUp={(e) => { if (e.key !== 'Enter' && codigo.length === 4 && !conferindo) liberar(); }} aria-label="Número do cadastro" />
      {erro && <Aviso tipo="erro">{erro}</Aviso>}
      <button type="submit" className="btn btn-pri" disabled={conferindo}>{conferindo ? 'Conferindo…' : 'Liberar'}</button>
      <p className="texto-fraco">O número (4 dígitos) é cadastrado pelo administrador em Sistema → Usuários.</p>
    </form>
  );
}

function Carrinho({ op, modo, orcamentoId, editarId, aoBloquear }) {
  const avisar = useAvisar();
  // Rascunho da venda em andamento (só nesta aba): se a página recarregar sozinha por causa de uma versão nova
  // do ERP, ou se apertarem F5, o carrinho volta. Some ao finalizar ou cancelar (não passa para a próxima venda).
  const chaveRascunho = !(orcamentoId || editarId) ? `pdv-rascunho-${modo}` : null;
  const [rascunho] = useState(() => { try { return chaveRascunho ? JSON.parse(sessionStorage.getItem(chaveRascunho) || 'null') : null; } catch { return null; } });
  const [itens, setItens] = useState(() => rascunho?.itens || []);
  const [cliente, setCliente] = useState(() => rascunho?.cliente || null);
  const [nomeAvulso, setNomeAvulso] = useState(() => rascunho?.nomeAvulso || '');
  const [descGeral, setDescGeral] = useState(() => rascunho?.descGeral || '');
  const [termo, setTermo] = useState('');
  const [sugestoes, setSugestoes] = useState([]);
  const [finalizando, setFinalizando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [orc, setOrc] = useState({ validade: somarDias(hoje(), 10), observacao: '' });
  // tipo do orçamento: comum, reserva (separa o estoque) ou consignado (o cliente leva); pré-venda mantém o tipo
  const [tipoOrc, setTipoOrc] = useState('orcamento');
  // venda de um consignado/reserva: só os itens separados, até a quantidade separada; o resto volta ao estoque
  const [acerto, setAcerto] = useState(null); // { id, tipo, cliente }
  const [devolvendo, setDevolvendo] = useState(false);
  const [reconhecendo, setReconhecendo] = useState(false);
  const busca = useRef(null);
  const carregarId = orcamentoId || editarId;

  useEffect(() => {
    if (!chaveRascunho) return;
    if (!itens.length || acerto || resultado) sessionStorage.removeItem(chaveRascunho);
    else sessionStorage.setItem(chaveRascunho, JSON.stringify({ itens, cliente, nomeAvulso, descGeral }));
  }, [chaveRascunho, itens, cliente, nomeAvulso, descGeral, acerto, resultado]);

  // carrega o orçamento (para converter em venda ou editar)
  useEffect(() => {
    if (!carregarId) return;
    (async () => {
      const o = ou(await supabase.from('orcamentos').select('*, clientes(id, nome, cpf_cnpj, foto, cidades(nome, uf))').eq('id', carregarId).single()).data;
      const its = ou(await supabase.from('orcamento_itens').select('produto_id, descricao, quantidade, preco_unitario, desconto, produtos(nome, estoque, ncm, codigo_barras, unidade, foto)')
        .eq('orcamento_id', carregarId).order('item')).data;
      const separado = ['consignado', 'reservado'].includes(o.status);
      if (separado && modo === 'venda') setAcerto({ id: o.id, tipo: o.tipo, cliente: o.clientes?.nome || o.cliente_nome });
      else if (o.status !== 'aberto') avisar(`Orçamento ${o.status}: não pode ser alterado nem convertido.`, 'erro');
      setTipoOrc(o.tipo || 'orcamento');
      setItens(its.map((i) => ({ id: i.produto_id, nome: i.produtos?.nome || i.descricao, foto: i.produtos?.foto, estoque: i.produtos?.estoque, ncm: i.produtos?.ncm, maximo: separado ? Number(i.quantidade) : null,
        quantidade: String(i.quantidade).replace('.', ','), preco: String(i.preco_unitario).replace('.', ','), desconto: Number(i.desconto) ? String(i.desconto).replace('.', ',') : '' })));
      if (o.clientes) setCliente(o.clientes);
      else setNomeAvulso(o.cliente_nome || '');
      setOrc({ validade: o.validade || somarDias(hoje(), 10), observacao: o.observacao || '' });
      const descItens = its.reduce((s, i) => s + Number(i.desconto), 0);
      const dg = r2(Number(o.desconto) - descItens);
      if (dg > 0) setDescGeral(String(dg).replace('.', ','));
    })().catch((e) => avisar(e.message, 'erro'));
  }, [carregarId]);

  useEffect(() => { busca.current?.focus(); }, []);

  // pesquisa: "3*7891234567890" = 3 unidades; código de barras ou código interno exatos entram direto
  async function pesquisar(texto, adicionarSeUnico) {
    const m = /^(\d+(?:[.,]\d+)?)\*(.+)$/.exec(texto.trim());
    const qtd = m ? m[1].replace('.', ',') : '1';
    const t = (m ? m[2] : texto).trim();
    if (t.length < 2 && !/^\d+$/.test(t)) { setSugestoes([]); return; }
    let q = supabase.from('produtos').select('id, nome, preco_venda, estoque, ncm, codigo_barras, unidade, foto').eq('ativo', true);
    if (/^\d{8,14}$/.test(t)) q = q.eq('codigo_barras', t);
    else if (/^\d{1,7}$/.test(t)) q = q.eq('id', Number(t));
    else for (const parte of t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/)) q = q.ilike('busca', `%${parte.replace(/[%_]/g, '')}%`);
    const lista = ou(await q.order('nome').limit(12)).data;
    if (adicionarSeUnico && lista.length === 1 && /^\d+$/.test(t)) { adicionar(lista[0], qtd); return; }
    if (adicionarSeUnico && !lista.length) avisar('Produto não encontrado.', 'erro');
    setSugestoes(lista.map((p) => ({ ...p, qtd })));
  }
  useEffect(() => { const h = setTimeout(() => { if (termo && !/^\d+$/.test(termo.replace(/^\d+[.,]?\d*\*/, ''))) pesquisar(termo, false).catch(() => {}); }, 300); return () => clearTimeout(h); }, [termo]);

  function adicionar(p, qtd = '1') {
    setItens((l) => {
      const k = l.findIndex((x) => x.id === p.id && !num(x.desconto));
      if (k >= 0) return l.map((x, j) => (j === k ? { ...x, quantidade: String(r2(num(x.quantidade) + num(qtd))).replace('.', ',') } : x));
      return [...l, { id: p.id, nome: p.nome, foto: p.foto, estoque: p.estoque, ncm: p.ncm, quantidade: qtd, preco: String(p.preco_venda).replace('.', ','), desconto: '' }];
    });
    setTermo(''); setSugestoes([]); busca.current?.focus();
  }

  const bruto = (i) => r2(num(i.quantidade) * num(i.preco));
  const totalProdutos = r2(itens.reduce((s, i) => s + bruto(i), 0));
  const descItens = r2(itens.reduce((s, i) => s + num(i.desconto), 0));
  const total = r2(totalProdutos - descItens - num(descGeral));
  const descPerc = totalProdutos ? ((descItens + num(descGeral)) / totalProdutos) * 100 : 0;
  const setItem = (k, campo) => (e) => setItens((l) => l.map((x, j) => (j === k ? { ...x, [campo]: e.target.value } : x)));
  const payloadItens = () => itens.filter((i) => !acerto || num(i.quantidade) > 0)
    .map((i) => ({ produto_id: i.id, quantidade: num(i.quantidade), preco_unitario: num(i.preco), desconto: num(i.desconto) }));
  const nomesPayload = () => itens.filter((i) => !acerto || num(i.quantidade) > 0).map((i) => i.nome);
  const acimaDoSeparado = acerto && itens.some((i) => i.maximo !== null && num(i.quantidade) > i.maximo);
  const devolvidos = acerto ? r2(itens.reduce((s2, i) => s2 + Math.max((i.maximo || 0) - num(i.quantidade), 0), 0)) : 0;

  async function devolverTudo() {
    setDevolvendo(true);
    try {
      await api('pdv', { corpo: { acao: 'consignado_devolver', codigo: op.codigo, id: acerto.id } });
      avisar(acerto.tipo === 'consignado' ? 'Consignado devolvido: itens de volta ao estoque.' : 'Reserva liberada: itens de volta ao estoque.', 'ok');
      navegar('/orcamentos');
    } catch (e) { avisar(e.message, 'erro'); setDevolvendo(false); }
  }

  async function salvarOrcamento(gerarVenda = false) {
    if (tipoOrc === 'consignado' && !cliente) return avisar('Consignado exige o cliente cadastrado: o registro fica na ficha dele.', 'erro');
    if (tipoOrc === 'reserva' && !cliente) return avisar('Escolha o cliente da reserva.', 'erro');
    try {
      const r = await api('pdv', { corpo: { acao: 'orcamento_salvar', codigo: op.codigo, id: editarId || undefined, cliente_id: cliente?.id,
        validade: orc.validade || null, observacao: orc.observacao || null, desconto_geral: num(descGeral), itens: payloadItens(), tipo: tipoOrc } });
      if (gerarVenda) { avisar(`Orçamento ${r.id} salvo. Finalize a venda.`); navegar(`/pdv?orcamento=${r.id}`); return; }
      avisar(`${{ consignado: 'Consignado', reserva: 'Reserva' }[tipoOrc] || 'Orçamento'} ${r.id} salvo.`);
      const o = ou(await supabase.from('orcamentos').select('*').eq('id', r.id).single()).data;
      const nomes = nomesPayload();
      setResultado({ orcamento: o, itens: payloadItens().map((i, k) => ({ ...i, descricao: nomes[k] })) });
    } catch (e) { avisar(e.message, 'erro'); }
  }

  // atalhos do teclado
  useEffect(() => {
    const h = (e) => {
      if (e.key === 'F2') { e.preventDefault(); busca.current?.focus(); }
      if (e.key === 'F10' && itens.length && !finalizando && !resultado) { e.preventDefault(); if (modo === 'orcamento') salvarOrcamento(); else if (total > 0 && !acimaDoSeparado) { setReconhecendo(false); setFinalizando(true); } }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  function novaVenda() {
    setItens([]); setCliente(null); setNomeAvulso(''); setDescGeral(''); setResultado(null); setFinalizando(false);
    // nada da venda anterior passa para a próxima: fecha a câmera e limpa a busca e as sugestões
    setReconhecendo(false); setTermo(''); setSugestoes([]);
    atualizarSeHouverVersaoNova(); // carrinho já está vazio: pega a versão nova do ERP, se tiver
    if (orcamentoId || editarId) navegar(modo === 'orcamento' ? '/orcamentos' : '/pdv');
    if (modo === 'venda' && lerCfg().bloquearAposVenda) aoBloquear();
    else setTimeout(() => busca.current?.focus(), 50);
  }

  return (
    <div className="pdv">
      <div className="pdv-principal">
        <div className="busca-produto">
          <Campo rotulo="Produto — código de barras, código ou nome (F2). Quantidade: 3*código" largo>
            <input ref={busca} value={termo} onChange={(e) => setTermo(e.target.value)} autoComplete="off" className="pdv-busca" disabled={Boolean(acerto)}
              placeholder={acerto ? 'Acerto: só os itens separados (ajuste as quantidades abaixo)' : undefined}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (sugestoes.length === 1) adicionar(sugestoes[0], sugestoes[0].qtd); else pesquisar(termo, true).catch((x) => avisar(x.message, 'erro')); } }} />
          </Campo>
          {!acerto && <button type="button" className="btn btn-sec pdv-reconhecer" title="Reconhecer o produto pela câmera, comparando com as fotos cadastradas"
            onClick={() => setReconhecendo(true)}>📷 Reconhecer pela câmera</button>}
          {reconhecendo && <Reconhecer aoEscolher={(p, n = 1) => adicionar(p, String(n))} aoFechar={() => { setReconhecendo(false); busca.current?.focus(); }} />}
          {sugestoes.length > 0 && (
            <ul className="lista-escolha">
              {sugestoes.map((p) => (
                <li key={p.id}><button type="button" onClick={() => adicionar(p, p.qtd)}>
                  <Miniatura caminho={p.foto} /><span className="cod">{p.id}</span> {p.nome} — <strong>{moeda(p.preco_venda)}</strong>
                  <span className="texto-fraco"> estoque {numero(p.estoque)}</span>{!p.ncm && <Etiqueta tipo="erro">sem NCM</Etiqueta>}
                </button></li>
              ))}
            </ul>
          )}
        </div>
        <Tabela linhas={itens.map((x, k) => ({ ...x, k }))} chave="k" vazio="Passe o código de barras ou digite o produto."
          colunas={[
            { titulo: '#', render: (i) => i.k + 1 },
            { titulo: 'Produto', render: (i) => <><Miniatura caminho={i.foto} ampliar titulo={i.nome} /><span className="cod">{i.id}</span> {i.nome}
              {modo === 'venda' && !acerto && !op.vende_sem_estoque && num(i.quantidade) > Number(i.estoque) && <Etiqueta tipo="erro">estoque {numero(i.estoque)}</Etiqueta>}</> },
            ...(acerto ? [{ titulo: acerto.tipo === 'consignado' ? 'Levou' : 'Reservado', alinhar: 'dir', render: (i) => numero(i.maximo) }] : []),
            { titulo: acerto ? (acerto.tipo === 'consignado' ? 'Ficou (vende)' : 'Vende') : 'Qtd', render: (i) => <>
              <input className={`input-peq${acerto && num(i.quantidade) > i.maximo ? ' input-erro' : ''}`} inputMode="decimal" value={i.quantidade} onChange={setItem(i.k, 'quantidade')} />
              {acerto && num(i.quantidade) < i.maximo && <Etiqueta tipo="info">devolve {numero(r2(i.maximo - num(i.quantidade)))}</Etiqueta>}</> },
            { titulo: 'Unitário', render: (i) => <input className="input-peq" inputMode="decimal" value={i.preco} onChange={setItem(i.k, 'preco')} /> },
            { titulo: 'Desconto', render: (i) => <input className="input-peq" inputMode="decimal" value={i.desconto} onChange={setItem(i.k, 'desconto')} placeholder="0,00" /> },
            { titulo: 'Total', alinhar: 'dir', render: (i) => moeda(bruto(i) - num(i.desconto)) },
            { titulo: '', render: (i) => (acerto
              ? <button type="button" className="btn btn-sec btn-peq" title="Devolveu tudo deste item" onClick={() => setItens((l) => l.map((x, j) => (j === i.k ? { ...x, quantidade: '0' } : x)))}>0</button>
              : <button type="button" className="btn btn-sec btn-peq" title="Excluir este item da venda" onClick={() => setItens((l) => l.filter((_, j) => j !== i.k))}>🗑 Excluir</button>) },
          ]} />
      </div>

      <aside className="pdv-lateral">
        {!cliente && nomeAvulso && <div className="resumo-linha"><span>Cliente da pré-venda: <strong>{nomeAvulso}</strong></span></div>}
        <BuscaCliente cliente={cliente} aoEscolher={setCliente} cadastrar />
        {acerto && <Aviso tipo="alerta">{acerto.tipo === 'consignado' ? <>Acerto do <strong>consignado {acerto.id}</strong> de {acerto.cliente}: deixe em cada item a quantidade que o cliente <strong>ficou</strong>. O resto volta ao estoque.</>
          : <>Venda da <strong>reserva {acerto.id}</strong> ({acerto.cliente}): o que não for vendido volta ao estoque.</>}
          {devolvidos > 0 && <> Voltam ao estoque: <strong>{numero(devolvidos)}</strong> un.</>}</Aviso>}
        {acimaDoSeparado && <Aviso tipo="erro">Quantidade maior que a {acerto.tipo === 'consignado' ? 'levada' : 'reservada'}.</Aviso>}
        {modo === 'orcamento' && <>
          {tipoOrc === 'prevenda' ? <Etiqueta tipo="info">pré-venda</Etiqueta> : (
            <div className="pdv-tipo-orc" role="radiogroup" aria-label="Tipo">
              {[['orcamento', 'Orçamento', 'não mexe no estoque'], ['reserva', 'Reserva', 'separa o estoque para o cliente'], ['consignado', 'Consignado', 'o cliente leva; acerta depois']].map(([v, r, d]) => (
                <label key={v} className={`pdv-doc${tipoOrc === v ? ' ativo' : ''}`}><input type="radio" name="tipoorc" checked={tipoOrc === v} onChange={() => setTipoOrc(v)} />
                  <span><strong>{r}</strong><small>{d}</small></span></label>
              ))}
            </div>
          )}
          {tipoOrc === 'consignado' && <p className="texto-fraco">O estoque sai agora e o registro fica na ficha do cliente. No acerto (Orçamentos → Acertar), informe o que ele ficou: vira venda e o resto volta ao estoque.</p>}
          {tipoOrc === 'reserva' && <p className="texto-fraco">Os itens saem do estoque disponível até a venda ou até liberar a reserva.</p>}
          <div className="pdv-orc-linha">
            <Campo rotulo={{ consignado: 'Acerto até', reserva: 'Reservado até' }[tipoOrc] || 'Validade'}><input type="date" value={orc.validade} onChange={(e) => setOrc({ ...orc, validade: e.target.value })} /></Campo>
            <Campo rotulo="Observação"><input value={orc.observacao} maxLength={500} placeholder="opcional" onChange={(e) => setOrc({ ...orc, observacao: e.target.value })} /></Campo>
          </div>
        </>}
        <div className="pdv-totais">
          <div><span>Itens</span><strong>{itens.length}</strong></div>
          <div><span>Produtos</span><strong>{moeda(totalProdutos)}</strong></div>
          {descItens > 0 && <div><span>Desc. nos itens</span><strong>-{moeda(descItens)}</strong></div>}
          <Campo rotulo={`Desconto geral (máx. ${numero(op.desconto_maximo)}%)`}>
            <input inputMode="decimal" value={descGeral} onChange={(e) => setDescGeral(e.target.value)} placeholder="0,00" />
          </Campo>
          {descPerc > Number(op.desconto_maximo) + 0.001 && <Aviso tipo="erro">Desconto de {numero(descPerc.toFixed(2))}% acima do permitido para {op.nome}.</Aviso>}
          <div className="pdv-total"><span>TOTAL</span><strong>{moeda(total)}</strong></div>
        </div>
        {modo === 'orcamento'
          ? <>
            <button type="button" className="btn btn-pri pdv-finalizar" disabled={!itens.length} onClick={() => salvarOrcamento()}>
              {{ consignado: 'Entregar em consignado', reserva: 'Salvar reserva' }[tipoOrc] || 'Salvar orçamento'} (F10)</button>
            {tipoOrc === 'orcamento' && <button type="button" className="btn btn-sec pdv-finalizar" disabled={!itens.length} onClick={() => salvarOrcamento(true)}>Gerar venda</button>}
          </>
          : <>
            <button type="button" className="btn btn-pri pdv-finalizar" disabled={!itens.length || total <= 0 || acimaDoSeparado} onClick={() => { setReconhecendo(false); setFinalizando(true); }}>
              {acerto ? 'Finalizar acerto (F10)' : 'Finalizar venda (F10)'}</button>
            {acerto && <button type="button" className="btn btn-perigo" disabled={devolvendo} onClick={devolverTudo}>
              {devolvendo ? 'Devolvendo…' : acerto.tipo === 'consignado' ? 'Cliente devolveu tudo' : 'Liberar reserva'}</button>}
          </>}
        {itens.length > 0 && !acerto && <button type="button" className="btn btn-sec" onClick={() => { setItens([]); setDescGeral(''); setReconhecendo(false); setTermo(''); setSugestoes([]); }}>Cancelar itens</button>}
      </aside>

      {finalizando && !resultado && (
        <Pagamento op={op} total={total} cliente={cliente} descGeral={descGeral} setDescGeral={setDescGeral} totalProdutos={totalProdutos} descItens={descItens}
          aoFechar={() => setFinalizando(false)}
          aoConcluir={(r, pagamentos, extra) => { const nomes = nomesPayload(); setResultado({ ...r, pagamentos, ...extra, itens: payloadItens().map((i, k) => ({ ...i, descricao: nomes[k] })) }); }}
          enviar={(extra) => api('pdv', { corpo: { acao: 'finalizar', codigo: op.codigo, cliente_id: cliente?.id, cliente_nome: cliente ? undefined : nomeAvulso || undefined, orcamento_id: orcamentoId || undefined,
            desconto_geral: num(descGeral), itens: payloadItens(), ...extra } })} />
      )}
      {resultado?.venda_id && <ResultadoVenda r={resultado} op={op} cliente={cliente} nomeAvulso={nomeAvulso} descGeral={num(descGeral)} aoNova={novaVenda} />}
      {resultado?.orcamento && (
        <Modal aberto titulo={`${{ consignado: 'Consignado', reserva: 'Reserva' }[resultado.orcamento.tipo] || 'Orçamento'} ${resultado.orcamento.id} salvo`} aoFechar={() => { setResultado(null); navegar('/orcamentos'); }}
          rodape={<>
            <button type="button" className="btn btn-sec" onClick={() => { setResultado(null); navegar('/orcamentos'); }}>Fechar</button>
            <button type="button" className="btn btn-pri" autoFocus onClick={() => imprimirHtml(htmlOrcamento(resultado.orcamento, resultado.itens), { titulo: `Orçamento ${resultado.orcamento.id}` })}>{resultado.orcamento.tipo === 'consignado' ? 'Imprimir termo do consignado' : 'Imprimir'}</button>
          </>}>
          <p>Total: <strong>{moeda(resultado.orcamento.total)}</strong>{resultado.orcamento.validade && <> — válido até {resultado.orcamento.validade.split('-').reverse().join('/')}</>}</p>
          <EnviarWhatsApp cliente={cliente} nomeCliente={resultado.orcamento.cliente_nome || nomeAvulso} valor={resultado.orcamento.total}
            referencia={`ORC${resultado.orcamento.id}`} orcamento={{ ...resultado.orcamento, itens: resultado.itens }} />
        </Modal>
      )}
    </div>
  );
}

function Pagamento({ op, total: totalItens, cliente, descGeral, setDescGeral, totalProdutos, descItens, aoFechar, aoConcluir, enviar }) {
  const avisar = useAvisar();
  // campos opcionais da finalização: desconto em R$ (o mesmo "desconto geral" do carrinho), frete e endereço de entrega
  const [frete, setFrete] = useState('');
  const [endereco, setEndereco] = useState('');
  const [docFiscal, setDocFiscal] = useState('nfce');
  // Desconto, frete e endereço ficam sempre visíveis (todos opcionais; o frete soma no total). "Entrega" abre os
  // detalhes para o entregador: quem recebe, telefone, data e horário (preenchidos pelo cadastro quando há cliente)
  const [entrega, setEntrega] = useState(false);
  const [ent, setEnt] = useState({ nome: '', telefone: '', data: hoje(), horario: '', cpf: '', salvarCliente: true });
  const setE = (k) => (e) => setEnt((x) => ({ ...x, [k]: e.target.value }));
  // Endereço completo do cliente novo (frete sem cliente cadastrado): a NFC-e de entrega exige rua, número, bairro, cidade e CEP.
  const [end, setEnd] = useState({ cep: '', rua: '', numero: '', bairro: '', cidade_id: null, cidade: '', uf: '', nomeCidade: '' });
  const setEndC = (k) => (e) => setEnd((x) => ({ ...x, [k]: e.target.value }));
  const [buscandoCep, setBuscandoCep] = useState(false);
  async function buscarCep() {
    const cep = end.cep.replace(/\D/g, '');
    if (cep.length !== 8) return;
    setBuscandoCep(true);
    try {
      const r = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json();
      if (r.erro) throw new Error('CEP não encontrado');
      // o mesmo código IBGE vale para a cidade e os distritos dela: fica com a de mesmo nome (senão a 1ª cadastrada)
      const doIbge = r.ibge ? ou(await supabase.from('cidades').select('id, nome, uf').eq('ibge', Number(r.ibge)).order('id')).data : [];
      const cid = doIbge.find((c) => c.nome === semAcento(r.localidade).toUpperCase()) || doIbge[0] || null;
      setEnd((x) => ({ ...x, rua: x.rua || r.logradouro || '', bairro: x.bairro || r.bairro || '', cidade_id: cid?.id || null, cidade: cid ? `${cid.nome}/${cid.uf}` : `${r.localidade}/${r.uf}`, uf: cid?.uf || '', nomeCidade: cid?.nome || '' }));
      setCepAuto(false); setCepsAchados([]);
      if (!cid) avisar(`Cidade ${r.localidade}/${r.uf} não está na tabela de cidades do ERP.`, 'erro');
    } catch (e) {
      avisar(`CEP: ${e.message}. Confira o número.`, 'erro');
    } finally {
      setBuscandoCep(false);
    }
  }
  // Cidade digitada à mão (com sugestões da tabela de cidades) — começa com a cidade da loja (Caxias do Sul, IBGE 4305108)
  const [cidadesSug, setCidadesSug] = useState([]);
  const [cepsAchados, setCepsAchados] = useState([]);
  const [cepAuto, setCepAuto] = useState(false); // o CEP foi achado pela rua + cidade (pode ser trocado se mudar a rua)
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  useEffect(() => {
    supabase.from('cidades').select('id, nome, uf').eq('ibge', 4305108).eq('nome', 'CAXIAS DO SUL').maybeSingle()
      .then(({ data: c }) => { if (c) setEnd((x) => (x.cidade ? x : { ...x, cidade_id: c.id, cidade: `${c.nome}/${c.uf}`, uf: c.uf, nomeCidade: c.nome })); });
  }, []);
  async function digitarCidade(e) {
    const v = e.target.value;
    const alvo = semAcento(v).toUpperCase().trim();
    const achada = cidadesSug.find((c) => `${c.nome}/${c.uf}` === alvo || (c.nome === alvo && c.uf === 'RS'));
    // trocou a cidade: o CEP e o bairro achados para a cidade anterior não valem mais
    setEnd((x) => ({ ...x, cidade: v, cidade_id: achada?.id || null, uf: achada?.uf || '', nomeCidade: achada?.nome || '',
      ...(cepAuto ? { cep: '', bairro: '' } : {}) }));
    if (cepAuto) { setCepAuto(false); setCepsAchados([]); }
    const termo = semAcento(v.split('/')[0]).trim();
    if (achada || termo.length < 3) return;
    const { data: l } = await supabase.from('cidades').select('id, nome, uf').ilike('nome', `${termo}%`).order('nome').limit(30);
    // as do RS primeiro (clientes da loja)
    const sug = (l || []).sort((a, b) => (a.uf === 'RS' ? 0 : 1) - (b.uf === 'RS' ? 0 : 1)).slice(0, 12);
    setCidadesSug(sug);
    // nome digitado inteiro de uma cidade do RS: já aceita, sem precisar clicar na sugestão
    const exata = sug.find((c) => c.nome === alvo && c.uf === 'RS');
    if (exata) setEnd((x) => (semAcento(x.cidade).toUpperCase().trim() === alvo ? { ...x, cidade_id: exata.id, uf: exata.uf, nomeCidade: exata.nome } : x));
  }
  // Rua + cidade → CEP automático (ViaCEP por endereço). Cidade de CEP único devolve o CEP geral.
  useEffect(() => {
    const rua = semAcento(end.rua).replace(/[^\w\s]/g, ' ').trim();
    if (!end.cidade_id || !end.uf || rua.length < 3 || (end.cep && !cepAuto)) return undefined;
    const t = setTimeout(async () => {
      try {
        const url = `https://viacep.com.br/ws/${end.uf}/${encodeURIComponent(semAcento(end.nomeCidade))}/${encodeURIComponent(rua)}/json/`;
        let l = await (await fetch(url)).json();
        if (!Array.isArray(l)) l = [];
        const ruas = l.filter((r) => !r.unidade); // tira agências/caixas postais
        const lista = ruas.length ? ruas : l;
        const bairro = semAcento(end.bairro).toUpperCase().trim();
        const doBairro = bairro ? lista.filter((r) => semAcento(r.bairro).toUpperCase() === bairro) : [];
        const escolha = lista.length === 1 ? lista[0] : doBairro.length === 1 ? doBairro[0] : null;
        if (escolha) {
          setEnd((x) => ({ ...x, cep: escolha.cep, bairro: x.bairro || escolha.bairro || '', rua: x.rua }));
          setCepAuto(true); setCepsAchados([]);
        } else {
          setCepsAchados(lista.slice(0, 15));
          if (cepAuto) setEnd((x) => ({ ...x, cep: '' }));
        }
      } catch { setCepsAchados([]); }
    }, 700);
    return () => clearTimeout(t);
  }, [end.rua, end.cidade_id, end.bairro]); // eslint-disable-line react-hooks/exhaustive-deps
  const textoEnd = () => [[end.rua, end.numero].filter(Boolean).join(', '), end.bairro, end.cidade].filter(Boolean).join(' - ');
  async function marcarEntrega(v) {
    setEntrega(v);
    if (v) await enderecoDoCliente();
  }
  async function enderecoDoCliente() {
    if (cliente?.id && !endereco) {
      const { data: c } = await supabase.from('clientes').select('endereco, numero, complemento, bairro, celular, telefone, cidades(nome, uf)').eq('id', cliente.id).maybeSingle();
      if (c) {
        const end = [[c.endereco, c.numero].filter(Boolean).join(', '), c.complemento, c.bairro, c.cidades ? `${c.cidades.nome}/${c.cidades.uf}` : null].filter(Boolean).join(' - ');
        setEndereco(end);
        setEnt((x) => ({ ...x, nome: x.nome || cliente.nome, telefone: x.telefone || c.celular || c.telefone || '' }));
      }
    }
  }
  const total = r2(totalItens + Math.max(0, num(frete)));
  const valorTxt = (v) => String(v.toFixed(2)).replace('.', ',');
  const vencCrediario = vencimentoCrediario(hoje()); // regra da loja: dia 10 do mês seguinte (o servidor aplica sempre)
  const [pags, setPags] = useState([{ forma: 'dinheiro', valor: valorTxt(total), parcelas: '1', primeiro_vencimento: vencCrediario }]);
  // com uma forma só, o valor acompanha o total quando muda o desconto ou o frete
  useEffect(() => { setPags((l) => (l.length === 1 ? [{ ...l[0], valor: valorTxt(total) }] : l)); }, [total]);
  const [cpf, setCpf] = useState(cliente?.cpf_cnpj || '');
  const [enviando, setEnviando] = useState(false);
  const descPerc = totalProdutos ? ((descItens + num(descGeral)) / totalProdutos) * 100 : 0;
  const nfe = docFiscal === 'nfe';
  // dinheiro: "recebido" é a nota que o cliente entregou; o que passa do valor vira troco (o servidor já trata o excesso em dinheiro como troco)
  const efetivo = (p) => (p.forma === 'dinheiro' && num(p.recebido) > num(p.valor) ? num(p.recebido) : num(p.valor));
  const pago = r2(pags.reduce((s, p) => s + efetivo(p), 0));
  const falta = r2(total - pago);
  const troco = falta < 0 && pags.some((p) => p.forma === 'dinheiro') ? -falta : 0;
  const set = (k, c) => (e) => setPags((l) => l.map((x, j) => (j === k ? { ...x, [c]: e.target.value } : x)));

  async function concluir() {
    if (falta > 0) return avisar(`Faltam ${moeda(falta)}.`, 'erro');
    if (pags.some((p) => p.forma === 'dinheiro' && String(p.recebido || '').trim() && num(p.recebido) < num(p.valor))) {
      return avisar('O dinheiro recebido é menor que o valor em dinheiro: corrija o recebido ou divida o restante em outra forma.', 'erro');
    }
    if (pags.some((p) => p.forma === 'crediario') && !cliente) return avisar('Crediário exige cliente: escolha o cliente ao lado.', 'erro');
    if (nfe && !cliente) return avisar('NF-e exige cliente cadastrado: escolha o cliente ao lado (com CPF/CNPJ e endereço).', 'erro');
    if (num(frete) < 0) return avisar('Frete inválido.', 'erro');
    if (entrega) {
      if (!endereco.trim() && !textoEnd()) return avisar('Entrega: informe o endereço.', 'erro');
      if (!cliente && !ent.nome.trim()) return avisar('Entrega: informe o nome de quem recebe.', 'erro');
      if (!cliente && ent.telefone.replace(/\D/g, '').length < 10) return avisar('Entrega: informe o telefone com DDD.', 'erro');
      if (ent.data && ent.data < hoje()) return avisar('Entrega: a data já passou.', 'erro');
      const docEnt = ent.cpf.replace(/\D/g, '');
      if (!cliente && docEnt && !docValido(docEnt)) return avisar('Entrega: CPF (11 dígitos) ou CNPJ (14) inválido. Confira os números.', 'erro');
    }
    // Frete sem cliente cadastrado: cadastra o cliente (CPF + endereço completo) antes de transmitir a nota
    if (num(frete) > 0 && !cliente) {
      if (!entrega) return avisar('Venda com frete: marque 🚚 Entrega e preencha o CPF e o endereço do cliente.', 'erro');
      if (!docValido(ent.cpf.replace(/\D/g, ''))) return avisar('Venda com frete: informe o CPF/CNPJ do cliente (a nota de entrega leva o documento dele).', 'erro');
      if (!end.rua.trim() || !end.numero.trim() || !end.bairro.trim()) return avisar('Venda com frete: preencha rua, número e bairro do cliente.', 'erro');
      if (!end.cidade_id) return avisar('Venda com frete: escolha a cidade na lista de sugestões (ou digite o CEP).', 'erro');
    }
    if (descPerc > Number(op.desconto_maximo) + 0.001) return avisar(`Desconto acima do máximo de ${numero(op.desconto_maximo)}% para ${op.nome}.`, 'erro');
    setEnviando(true);
    try {
      // Entrega de cliente sem cadastro, com CPF: confirma e salva no cadastro de clientes (ou usa o que já existe com esse CPF)
      let novoCliente = null;
      const docEnt = ent.cpf.replace(/\D/g, '');
      const obrigaCadastro = num(frete) > 0 && !cliente;
      if (entrega && !cliente && docEnt && (ent.salvarCliente || obrigaCadastro)) {
        const existente = ou(await supabase.from('clientes').select('id, nome, cpf_cnpj').eq('cpf_cnpj', docEnt).limit(1)).data[0];
        if (existente) {
          if (!window.confirm(`O CPF/CNPJ ${documento(docEnt)} já está cadastrado em ${existente.nome} (cliente ${existente.id}). Usar esse cadastro nesta venda?`)) { setEnviando(false); return; }
          novoCliente = existente;
        } else {
          if (!window.confirm(`Salvar ${ent.nome.trim().toUpperCase()} (${documento(docEnt)}) no cadastro de clientes, com o telefone e o endereço da entrega?`)) { setEnviando(false); return; }
          const comEnd = end.rua.trim() ? { cep: end.cep, endereco: end.rua.trim(), numero: end.numero.trim(), bairro: end.bairro.trim(), cidade_id: end.cidade_id } : { endereco: endereco.trim() };
          const id = ou(await supabase.rpc('cliente_rapido', { p: { nome: ent.nome.trim(), cpf_cnpj: docEnt, celular: ent.telefone, ...comEnd } })).data;
          novoCliente = { id, nome: ent.nome.trim().toUpperCase(), cpf_cnpj: docEnt };
          avisar(`Cliente ${novoCliente.nome} salvo no cadastro (código ${id}).`);
        }
      }
      const pagamentos = pags.filter((p) => efetivo(p) > 0).map((p) => ({ forma: p.forma, valor: efetivo(p),
        ...(p.forma === 'crediario' ? { parcelas: Number(p.parcelas) || 1, primeiro_vencimento: p.primeiro_vencimento } : {}) }));
      const dadosEntrega = entrega ? { nome: ent.nome.trim() || cliente?.nome || '', telefone: ent.telefone.trim(), data: ent.data || null, horario: ent.horario.trim() } : null;
      const extra = { frete: num(frete), endereco_entrega: endereco.trim() || textoEnd() || undefined, documento_fiscal: docFiscal, entrega: dadosEntrega || undefined };
      const cpfNota = nfe ? undefined : cpf.replace(/\D/g, '') || docEnt || undefined;
      const r = await enviar({ pagamentos, cpf: cpfNota, ...extra, ...(novoCliente ? { cliente_id: novoCliente.id, cliente_nome: undefined } : {}) });
      aoConcluir(r, pagamentos, { frete: extra.frete, endereco: extra.endereco_entrega, entrega: dadosEntrega, documento_fiscal: docFiscal });
    } catch (e) { avisar(e.message, 'erro'); setEnviando(false); }
  }

  return (
    <Modal aberto largo titulo={`Pagamento — total ${moeda(total)}`} aoFechar={enviando ? () => {} : aoFechar}
      rodape={<>
        <button type="button" className="btn btn-sec" onClick={aoFechar} disabled={enviando}>Voltar</button>
        <button type="button" className="btn btn-pri" onClick={concluir} disabled={enviando || falta > 0}>{enviando ? `Finalizando e emitindo ${nfe ? 'NF-e' : 'NFC-e'}…` : 'Concluir venda'}</button>
      </>}>
      <div className="pdv-documento" role="radiogroup" aria-label="Documento fiscal">
        <label className={`pdv-doc${!nfe ? ' ativo' : ''}`}><input type="radio" name="docfiscal" checked={!nfe} onChange={() => setDocFiscal('nfce')} />
          <span><strong>NFC-e</strong><small>cupom na térmica (padrão)</small></span></label>
        <label className={`pdv-doc${nfe ? ' ativo' : ''}`}><input type="radio" name="docfiscal" checked={nfe} onChange={() => setDocFiscal('nfe')} />
          <span><strong>NF-e</strong><small>DANFE em folha A4 (empresa, entrega, garantia)</small></span></label>
      </div>
      {nfe && !cliente && <Aviso tipo="erro">NF-e precisa do cliente cadastrado com CPF/CNPJ e endereço completo: volte e escolha o cliente.</Aviso>}
      {nfe && cliente && <Aviso>A NF-e sai para <strong>{cliente.nome}</strong> com o endereço do cadastro. Se faltar algo, corrija em Clientes → Editar cadastro.</Aviso>}
      <div className="filtros">
        <Campo rotulo={`Desconto em R$ (opcional, máx. ${numero(op.desconto_maximo)}%)`}>
          <input inputMode="decimal" value={descGeral} onChange={(e) => setDescGeral(e.target.value)} placeholder="0,00" />
        </Campo>
        <Campo rotulo="Frete em R$ (opcional)">
          <input inputMode="decimal" value={frete} onChange={(e) => { setFrete(e.target.value); if (!cliente && num(e.target.value) > 0 && !entrega) setEntrega(true); }} onFocus={enderecoDoCliente} placeholder="0,00" />
        </Campo>
        <Campo rotulo="Endereço (opcional)" largo>
          <input value={endereco} onChange={(e) => setEndereco(e.target.value)} maxLength={300} placeholder="Rua, número, bairro, cidade, ponto de referência" />
        </Campo>
        <label className={`pdv-entrega-marca${entrega ? ' ativo' : ''}`}>
          <input type="checkbox" checked={entrega} onChange={(e) => marcarEntrega(e.target.checked)} /> <span>🚚 <strong>Entrega</strong> <small>(dados para o entregador)</small></span>
        </label>
      </div>
      {entrega && (
        <div className="pdv-entrega">
          <Campo rotulo={cliente ? 'Quem recebe' : 'Nome do cliente'}><input value={ent.nome} onChange={setE('nome')} maxLength={80} placeholder={cliente?.nome || 'Nome'} /></Campo>
          <Campo rotulo="Telefone"><input value={ent.telefone} onChange={setE('telefone')} inputMode="tel" maxLength={20} placeholder="(54) 99999-9999" /></Campo>
          {!cliente && <Campo rotulo="CPF/CNPJ do cliente"><input value={ent.cpf} onChange={setE('cpf')} inputMode="numeric" maxLength={18} placeholder="000.000.000-00" /></Campo>}
          <Campo rotulo="Data da entrega"><input type="date" value={ent.data} min={hoje()} onChange={setE('data')} /></Campo>
          <Campo rotulo="Horário"><input value={ent.horario} onChange={setE('horario')} maxLength={30} placeholder="ex.: 14h às 16h" list="pdv-horarios" />
            <datalist id="pdv-horarios"><option value="Manhã" /><option value="Tarde" /><option value="8h às 10h" /><option value="10h às 12h" /><option value="13h30 às 15h30" /><option value="15h30 às 18h" /></datalist></Campo>
          {!cliente && (num(frete) > 0 || ent.cpf.replace(/\D/g, '').length > 0) && (
            <div className="pdv-entrega-end">
              <strong className="pdv-entrega-end-tit">Endereço do cliente{num(frete) > 0 ? ' (obrigatório com frete)' : ''}</strong>
              <Campo rotulo="Cidade">
                <input value={end.cidade} onChange={digitarCidade} list="pdv-cidades" placeholder="Digite a cidade" className={end.cidade && !end.cidade_id ? 'input-erro' : undefined} />
                <datalist id="pdv-cidades">{cidadesSug.map((c) => <option key={c.id} value={`${c.nome}/${c.uf}`} />)}</datalist>
              </Campo>
              <Campo rotulo="Rua" largo><input value={end.rua} onChange={setEndC('rua')} maxLength={120} placeholder={buscandoCep ? 'Buscando CEP…' : 'Rua / avenida'} /></Campo>
              <Campo rotulo="Número"><input value={end.numero} onChange={setEndC('numero')} maxLength={20} /></Campo>
              <Campo rotulo="Bairro"><input value={end.bairro} onChange={setEndC('bairro')} maxLength={60} /></Campo>
              <Campo rotulo={cepAuto ? 'CEP (achado pela rua)' : 'CEP (se souber)'}>
                <input value={end.cep} onChange={(e) => { setCepAuto(false); setEndC('cep')(e); }} onBlur={buscarCep} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); buscarCep(); } }} inputMode="numeric" maxLength={9} placeholder="automático" /></Campo>
              {cepsAchados.length > 1 && (
                <Campo rotulo="Vários CEPs nessa rua: escolha pelo bairro" largo>
                  <select value="" onChange={(e) => { const r = cepsAchados[Number(e.target.value)]; if (r) { setEnd((x) => ({ ...x, cep: r.cep, bairro: r.bairro || x.bairro })); setCepAuto(true); setCepsAchados([]); } }}>
                    <option value="">— escolha —</option>
                    {cepsAchados.map((r, k) => <option key={k} value={k}>{r.cep} — {r.bairro}{r.complemento ? ` (${r.complemento})` : ''}</option>)}
                  </select>
                </Campo>
              )}
              {end.cidade && !end.cidade_id && <span className="texto-erro pdv-entrega-end-tit">Escolha a cidade na lista que aparece ao digitar.</span>}
            </div>
          )}
          {!cliente && ent.cpf.replace(/\D/g, '').length > 0 && num(frete) <= 0 && (
            <label className="campo-check pdv-entrega-salvar">
              <input type="checkbox" checked={ent.salvarCliente} onChange={(e) => setEnt((x) => ({ ...x, salvarCliente: e.target.checked }))} />
              Salvar no cadastro de clientes ao finalizar (nome, CPF, telefone e endereço)
              {ent.cpf.replace(/\D/g, '').length >= 11 && !docValido(ent.cpf.replace(/\D/g, '')) && <span className="texto-erro"> — CPF/CNPJ inválido</span>}
            </label>
          )}
        </div>
      )}
      {descPerc > Number(op.desconto_maximo) + 0.001 && <Aviso tipo="erro">Desconto de {numero(descPerc.toFixed(2))}% acima do permitido para {op.nome}.</Aviso>}
      {num(frete) > 0 && !cliente && <Aviso>Com frete, a SEFAZ exige o CPF/CNPJ e o endereço completo do cliente na nota. Preencha acima: ao concluir, o cliente é <strong>cadastrado primeiro</strong> e a nota sai em seguida.</Aviso>}
      {entrega && !num(frete) && !cliente && <p className="texto-fraco">Sem frete, a entrega vai só na observação da nota e no comprovante (que sai com o quadro de entrega para o entregador).</p>}
      {num(frete) > 0 && cliente && !nfe && <p className="texto-fraco">Com frete, a NFC-e sai como entrega a domicílio para o endereço do cadastro de {cliente.nome}; o frete soma no total.</p>}
      <h3 className="pdv-subtitulo">Pagamento</h3>
      {pags.map((p, k) => (
        <div key={k} className="filtros">
          <Campo rotulo="Forma"><select value={p.forma} onChange={set(k, 'forma')}>{FORMAS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></Campo>
          <Campo rotulo="Valor"><input inputMode="decimal" value={p.valor} onChange={set(k, 'valor')} autoFocus={k === 0 && p.forma !== 'dinheiro'} /></Campo>
          {p.forma === 'dinheiro' && <>
            <Campo rotulo="Dinheiro recebido (R$)">
              <input className="pdv-recebido" inputMode="decimal" value={p.recebido || ''} onChange={set(k, 'recebido')} placeholder="0,00" autoFocus={k === 0} />
            </Campo>
            {num(p.recebido) > 0 && (num(p.recebido) >= num(p.valor)
              ? <div className="pdv-troco-linha"><span>Troco</span><strong>{moeda(r2(num(p.recebido) - num(p.valor)))}</strong></div>
              : <div className="pdv-troco-linha falta"><span>Faltam</span><strong>{moeda(r2(num(p.valor) - num(p.recebido)))}</strong></div>)}
          </>}
          {p.forma === 'crediario' && <>
            <Campo rotulo="Parcelas"><select value={p.parcelas} onChange={set(k, 'parcelas')}>{Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}x</option>)}</select></Campo>
            <div className="pdv-venc"><span>1º vencimento</span><strong>{data(vencCrediario)}</strong><small>sempre dia 10 do mês seguinte</small></div>
          </>}
          {pags.length > 1 && <button type="button" className="btn btn-sec btn-peq" onClick={() => setPags((l) => l.filter((_, j) => j !== k))}>Remover</button>}
        </div>
      ))}
      <button type="button" className="btn btn-sec btn-peq" onClick={() => setPags((l) => [...l, { forma: 'pix', valor: falta > 0 ? String(falta.toFixed(2)).replace('.', ',') : '', parcelas: '1', primeiro_vencimento: vencCrediario }])}>
        + dividir em outra forma</button>
      {!nfe && <Campo rotulo="CPF/CNPJ na nota (opcional)"><input value={cpf} onChange={(e) => setCpf(e.target.value)} inputMode="numeric" /></Campo>}
      <div className="pdv-totais">
        {num(frete) > 0 && <div><span>Produtos{num(descGeral) > 0 ? ' (com desconto)' : ''}</span><strong>{moeda(totalItens)}</strong></div>}
        {num(frete) > 0 && <div><span>Frete</span><strong>{moeda(num(frete))}</strong></div>}
      </div>
      <div className="pdv-valores">
        <div className="pdv-valor v-total"><span>Total</span><strong>{moeda(total)}</strong></div>
        <div className="pdv-valor v-recebido"><span>Recebido</span><strong>{moeda(pago)}</strong></div>
        {falta > 0 && <div className="pdv-valor v-falta"><span>Falta</span><strong>{moeda(falta)}</strong></div>}
        {troco > 0 && <div className="pdv-valor v-troco"><span>Troco</span><strong>{moeda(troco)}</strong></div>}
      </div>
      <p className="texto-fraco">Cartão: passe na maquininha e confirme aqui. A venda é registrada no caixa e a {nfe ? 'NF-e' : 'NFC-e'} é emitida em seguida.</p>
    </Modal>
  );
}

function ResultadoVenda({ r, op, cliente, nomeAvulso, descGeral, aoNova }) {
  const avisar = useAvisar();
  const [nota, setNota] = useState(r.nota || null);
  const [erroNfce, setErroNfce] = useState(r.erro_nfce || (r.nota && r.nota.status !== 'autorizada' ? r.nota.motivo : null));
  const [tentando, setTentando] = useState(false);
  const autorizada = nota?.status === 'autorizada';
  const ehNfe = r.documento_fiscal === 'nfe';
  const sigla = ehNfe ? 'NF-e' : 'NFC-e';
  const comprovante = () => imprimirHtml(htmlComprovante({ venda_id: r.venda_id, itens: r.itens, pagamentos: r.pagamentos, desconto_geral: descGeral,
    frete: r.frete, endereco: r.endereco, entrega: r.entrega, total: r.total, troco: r.troco, operador: op.nome, cliente: cliente?.nome, nota }), { titulo: `Venda ${r.venda_id}` });
  const danfce = () => imprimirNota(nota.id).catch((e) => avisar(`Impressão: ${e.message}`, 'erro'));
  const salvar = (tipo) => salvarArquivoNota(nota.id, tipo).catch((e) => avisar(`Salvar: ${e.message}`, 'erro'));

  useEffect(() => { if (autorizada && acaoAposEmitir(ehNfe ? 55 : 65) === 'automatico') danfce(); }, []);

  async function tentarDeNovo() {
    setTentando(true);
    try {
      const x = await api('pdv', { corpo: { acao: 'emitir_nfce', venda_id: r.venda_id } });
      setNota(x.nota);
      setErroNfce(x.nota.status === 'autorizada' ? null : x.nota.motivo);
    } catch (e) { setErroNfce(e.message); }
    setTentando(false);
  }

  return (
    <Modal aberto titulo={`Venda ${r.venda_id} concluída`} aoFechar={aoNova}
      rodape={<>
        <button type="button" className="btn btn-sec" onClick={comprovante}>Imprimir comprovante</button>
        {autorizada && <button type="button" className="btn btn-sec" onClick={danfce}>{ehNfe ? 'Imprimir DANFE (A4)' : 'Imprimir nota (DANFCE)'}</button>}
        <button type="button" className="btn btn-pri" autoFocus onClick={aoNova}>Nova venda</button>
      </>}>
      <div className="pdv-valores">
        <div className="pdv-valor v-total"><span>Total</span><strong>{moeda(r.total)}</strong></div>
        {r.troco > 0 && <div className="pdv-valor v-troco"><span>Troco</span><strong>{moeda(r.troco)}</strong></div>}
      </div>
      {autorizada && <Aviso tipo="ok">{sigla} {nota.serie}/{nota.numero} autorizada pela SEFAZ{nota.ambiente === 'homologacao' ? ' (homologação, sem valor fiscal)' : ''}.</Aviso>}
      {autorizada && ehNfe && (
        <div className="pdv-nfe-acoes">
          <button type="button" className="btn btn-sec" onClick={() => salvar('danfe')}>Salvar PDF (DANFE)</button>
          <button type="button" className="btn btn-sec" onClick={() => salvar('xml')}>Salvar XML</button>
        </div>
      )}
      <EnviarWhatsApp cliente={cliente} nomeCliente={nomeAvulso} valor={r.total} referencia={`VENDA${r.venda_id}`}
        nota={nota ? { ...nota, sigla } : { status: 'pendente', sigla }} />
      {!autorizada && (
        <Aviso tipo="erro">A venda foi gravada e está no caixa, mas a {sigla} não foi autorizada: {erroNfce || 'sem resposta'}.{' '}
          {ehNfe && 'Se for cadastro do cliente (endereço, CPF/CNPJ, IE), corrija em Clientes e tente de novo. '}
          <button type="button" className="btn btn-sec btn-peq" onClick={tentarDeNovo} disabled={tentando}>{tentando ? 'Emitindo…' : `Emitir ${sigla} de novo`}</button></Aviso>
      )}
    </Modal>
  );
}

// Contador de pré-vendas aguardando o caixa (atualiza a cada 20 s).
function BotaoPreVendas({ aoAbrir }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let vivo = true;
    const contar = async () => {
      const { count } = await supabase.from('orcamentos').select('id', { count: 'exact', head: true }).eq('tipo', 'prevenda').eq('status', 'aberto')
        .gte('data', somarDias(hoje(), -30));
      if (vivo) setN(count || 0);
    };
    contar().catch(() => {});
    const t = setInterval(() => contar().catch(() => {}), 20000);
    return () => { vivo = false; clearInterval(t); };
  }, []);
  return <button type="button" className={`btn btn-peq ${n ? 'btn-pri' : 'btn-sec'}`} onClick={aoAbrir}>Pré-vendas{n ? ` (${n})` : ''}</button>;
}
