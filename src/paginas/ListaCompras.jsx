// Lista de compras (/compras/lista): itens em falta (estoque ≤ 0) ou no estoque mínimo, agrupados pelo último fornecedor, com
// sugestão de quantidade (repor até o maior entre o mínimo e a cobertura de N dias pela média de venda). A quantidade é editável,
// e a lista sai em CSV, impressa ou por WhatsApp para o fornecedor. Cálculo no banco: lista_compras (020).
// Modo "Menor preço" (042): cotacao_produtos traz as ofertas de cada item (tabela do B2B importada em Preços de fornecedores, ou o
// último preço pago a cada fornecedor) e os itens são separados pelo fornecedor mais barato; dá para trocar o fornecedor item a item.
import { useMemo, useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import { moeda, numero, data, linkWhatsApp, hoje } from '../lib/formato.js';
import { navegar } from '../lib/contexto.js';
import { Pagina, Campo, Aviso, Etiqueta, useConsulta } from '../componentes/ui.jsx';

const num = (v) => Number(String(v ?? '').replace(/\./g, '').replace(',', '.')) || 0;

function baixarCsv(nome, linhas) {
  const esc = (v) => { const s = v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const cab = ['Fornecedor', 'Código', 'Cód. fornecedor', 'Produto', 'Referência', 'EAN', 'Un', 'Estoque', 'Mínimo', 'Vendido no período', 'Comprar', 'Último custo', 'Custo cotado', 'Total estimado', 'Última compra'];
  const txt = [cab.join(';'), ...linhas.map((i) => [i.fornecedor || 'Sem fornecedor', i.id, i.codigo_fornecedor, i.nome, i.referencia, i.codigo_barras, i.unidade, Number(i.estoque),
    i.estoque_minimo === null ? '' : Number(i.estoque_minimo), Number(i.vendido), i.qtd, i.ultimo_custo === null ? '' : Number(i.ultimo_custo),
    i.custo === null ? '' : Number(i.custo), i.custo === null ? '' : Math.round(i.qtd * i.custo * 100) / 100, data(i.ultima_compra)].map(esc).join(';'))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`﻿${txt}`], { type: 'text/csv;charset=utf-8' }));
  a.download = `${nome}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export default function ListaCompras() {
  const [f, setF] = useState({ situacao: 'todos', grupo_id: '', fornecedor_id: '', dias: '90', cobertura: '30', incluir_sem_giro: false });
  const [qtds, setQtds] = useState({}); // id -> quantidade editada
  const [tirados, setTirados] = useState(new Set());
  const [modo, setModo] = useState('ultimo'); // 'ultimo' = último fornecedor | 'menor' = menor preço
  const [escolhas, setEscolhas] = useState({}); // id -> fornecedor_id escolhido à mão (modo menor preço)
  const grupos = useConsulta(async () => ({ dados: ou(await supabase.from('grupos_produto').select('id, nome').order('nome')).data }), []);
  const lista = useConsulta(async () => ({ dados: ou(await supabase.rpc('lista_compras', { p: {
    situacao: f.situacao, grupo_id: f.grupo_id || null, fornecedor_id: f.fornecedor_id || null, dias: Number(f.dias), cobertura: Number(f.cobertura), incluir_sem_giro: f.incluir_sem_giro } })) }), [f]);
  const ids = useMemo(() => (lista.dados?.itens || []).map((i) => i.id), [lista.dados]);
  const cotacao = useConsulta(async () => (ids.length ? { dados: ou(await supabase.rpc('cotacao_produtos', { p: { ids } })).data || {} } : { dados: {} }), [ids]);
  const mudar = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); setQtds({}); setTirados(new Set()); };

  const itens = useMemo(() => (lista.dados?.itens || []).filter((i) => !tirados.has(i.id)).map((i) => {
    const ofertas = cotacao.dados?.[i.id] || [];
    const ultimoCusto = i.ultimo_custo === null ? null : Number(i.ultimo_custo);
    const base = { ...i, qtd: qtds[i.id] !== undefined ? num(qtds[i.id]) : Number(i.sugestao), ofertas, ultimo_fornecedor_id: i.fornecedor_id, custo: ultimoCusto };
    // do último fornecedor: a oferta dele (tabela nova) vale como custo; senão o último custo
    const doUltimo = ofertas.find((o) => o.fornecedor_id === i.fornecedor_id);
    if (modo !== 'menor') return { ...base, custo: doUltimo ? Number(doUltimo.custo) : ultimoCusto, oferta: doUltimo || null };
    const o = ofertas.find((x) => x.fornecedor_id === escolhas[i.id]) || ofertas[0];
    if (!o) return { ...base, oferta: null };
    return { ...base, oferta: o, custo: Number(o.custo), fornecedor_id: o.fornecedor_id, fornecedor: o.fornecedor, fornecedor_celular: o.celular,
      codigo_fornecedor: o.codigo || (o.fornecedor_id === i.fornecedor_id ? i.codigo_fornecedor : null), pedido_minimo: o.pedido_minimo };
  }), [lista.dados, qtds, tirados, cotacao.dados, modo, escolhas]);
  const porFornecedor = useMemo(() => {
    const m = new Map();
    for (const i of itens) { const k = i.fornecedor_id || 0; if (!m.has(k)) m.set(k, { id: k, nome: i.fornecedor || 'Sem fornecedor identificado', celular: i.fornecedor_celular, pedido_minimo: null, itens: [] }); const g = m.get(k); if (i.pedido_minimo) g.pedido_minimo = Number(i.pedido_minimo); g.itens.push(i); }
    return [...m.values()];
  }, [itens]);
  const fornecedores = useMemo(() => {
    const m = new Map();
    for (const i of lista.dados?.itens || []) if (i.fornecedor_id) m.set(i.fornecedor_id, i.fornecedor);
    return [...m.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  }, [lista.dados]);
  const total = itens.reduce((s, i) => s + i.qtd * Number(i.custo || 0), 0);
  // economia do menor preço contra comprar tudo do último fornecedor (mesma base: oferta dele ou último custo)
  const economia = modo === 'menor' ? itens.reduce((s, i) => {
    const ref = i.ofertas.find((o) => o.fornecedor_id === i.ultimo_fornecedor_id);
    const custoRef = ref ? Number(ref.custo) : i.ultimo_custo === null ? null : Number(i.ultimo_custo);
    return custoRef === null || i.custo === null ? s : s + i.qtd * (custoRef - i.custo);
  }, 0) : 0;
  const comCotacao = itens.filter((i) => i.ofertas.length > 1).length;
  const r = lista.dados?.resumo;

  function pedidoWhatsApp(g) {
    const linhas = g.itens.filter((i) => i.qtd > 0).map((i) => `• ${numero(i.qtd)} ${i.unidade || 'UN'} — ${i.nome}${i.codigo_fornecedor ? ` (cód. ${i.codigo_fornecedor})` : ''}`);
    return linkWhatsApp(g.celular, `Olá! Pedido da Ponto Certo Ferragens (${hoje().split('-').reverse().join('/')}):\n\n${linhas.join('\n')}\n\nPor favor, confirme preços e prazo. Obrigado!`);
  }

  return (
    <Pagina titulo="Lista de compras" subtitulo="Itens em falta ou no estoque mínimo, com sugestão pela venda média"
      acoes={<>
        <button type="button" className="btn btn-sec" disabled={!itens.length} onClick={() => baixarCsv(`lista-compras-${hoje()}`, itens)}>Exportar CSV</button>
        <button type="button" className="btn btn-sec" onClick={() => window.print()}>Imprimir</button>
        <a className="btn btn-sec" href="#/compras/entrada">Entrada de nota</a>
      </>}>
      <div className="filtros">
        <Campo rotulo="Situação"><select value={f.situacao} onChange={mudar('situacao')}>
          <option value="todos">Em falta e no mínimo</option><option value="falta">Em falta (estoque ≤ 0)</option><option value="minimo">No mínimo (ainda tem)</option></select></Campo>
        <Campo rotulo="Grupo"><select value={f.grupo_id} onChange={mudar('grupo_id')}><option value="">Todos</option>{(grupos.dados || []).map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}</select></Campo>
        <Campo rotulo="Fornecedor"><select value={f.fornecedor_id} onChange={mudar('fornecedor_id')}><option value="">Todos</option>{fornecedores.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></Campo>
        <Campo rotulo="Média de venda dos últimos"><select value={f.dias} onChange={mudar('dias')}>{[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d} dias</option>)}</select></Campo>
        <Campo rotulo="Comprar para (cobertura)"><select value={f.cobertura} onChange={mudar('cobertura')}>{[7, 15, 30, 45, 60, 90].map((d) => <option key={d} value={d}>{d} dias</option>)}</select></Campo>
        <label className="campo-check"><input type="checkbox" checked={f.incluir_sem_giro} onChange={mudar('incluir_sem_giro')} /> <span>Incluir zerados sem venda e sem mínimo</span></label>
        <Campo rotulo="Separar por"><span className="modo-lista">
          <button type="button" className={modo === 'ultimo' ? 'ativo' : ''} onClick={() => setModo('ultimo')}>Último fornecedor</button>
          <button type="button" className={modo === 'menor' ? 'ativo' : ''} onClick={() => setModo('menor')}>Menor preço</button>
        </span></Campo>
      </div>
      {modo === 'menor' && <p className="texto-fraco">Preço de cada fornecedor: tabela importada em <a href="#/compras/precos">Preços de fornecedores</a> (com o acréscimo de IPI/ST/frete) ou, sem tabela, o último preço pago a ele. Troque o fornecedor de um item na coluna Cotação.{cotacao.carregando ? ' Cotando…' : ''}</p>}
      {cotacao.erro && <Aviso tipo="erro">Cotação: {cotacao.erro}</Aviso>}
      {lista.erro && <Aviso tipo="erro">{lista.erro}</Aviso>}
      {r && (
        <div className="indicadores">
          <div className="indicador ind-erro"><span className="ind-rotulo">Em falta</span><strong className="ind-valor">{numero(r.em_falta)}</strong></div>
          <div className="indicador ind-alerta"><span className="ind-rotulo">No mínimo</span><strong className="ind-valor">{numero(r.no_minimo)}</strong></div>
          <div className="indicador ind-info"><span className="ind-rotulo">Na lista</span><strong className="ind-valor">{numero(itens.length)}</strong><span className="ind-detalhe">{porFornecedor.length} fornecedor(es)</span></div>
          <div className="indicador"><span className="ind-rotulo">Valor estimado</span><strong className="ind-valor">{moeda(total)}</strong><span className="ind-detalhe">{modo === 'menor' ? 'pelo menor preço' : 'pelo último fornecedor'}</span></div>
          {modo === 'menor' && <div className="indicador ind-ok"><span className="ind-rotulo">Economia</span><strong className="ind-valor">{moeda(economia)}</strong><span className="ind-detalhe">vs. último fornecedor · {numero(comCotacao)} itens com 2+ ofertas</span></div>}
        </div>
      )}
      {lista.carregando && !lista.dados && <p className="texto-fraco">Calculando…</p>}
      {lista.dados && !itens.length && <Aviso tipo="ok">Nada em falta nem no estoque mínimo com esses filtros.</Aviso>}
      {porFornecedor.map((g) => {
        const zap = g.celular && pedidoWhatsApp(g);
        const sub = g.itens.reduce((s, i) => s + i.qtd * Number(i.custo || 0), 0);
        const abaixoMinimo = g.pedido_minimo && sub < g.pedido_minimo;
        return (
          <section key={g.id} className="painel-caixa lista-forn">
            <div className="grafico-topo">
              <h2>{g.nome} <small className="texto-fraco">— {g.itens.length} itens · {moeda(sub)}</small>
                {abaixoMinimo && <> <Etiqueta tipo="alerta">abaixo do pedido mínimo de {moeda(g.pedido_minimo)}</Etiqueta></>}</h2>
              {zap && <a className="btn btn-zap btn-peq" href={zap} target="_blank" rel="noopener noreferrer">Pedido por WhatsApp</a>}
            </div>
            <div className="tabela-caixa">
              <table className="tabela tabela-compacta">
                <thead><tr><th>Cód.</th><th>Produto</th><th>Cód. forn.</th><th className="al-dir">Estoque</th><th className="al-dir">Mínimo</th>
                  <th className="al-dir">Vendido</th><th className="al-dir">Comprar</th><th className="al-dir">Últ. custo</th><th>Última compra</th><th>Cotação</th><th /></tr></thead>
                <tbody>{g.itens.map((i) => (
                  <tr key={i.id}>
                    <td className="cod">{i.id}</td>
                    <td><button type="button" className="btn-link" onClick={() => navegar(`/produtos?id=${i.id}`)}>{i.nome}</button>
                      {' '}<Etiqueta tipo={i.situacao === 'falta' ? 'erro' : 'alerta'}>{i.situacao === 'falta' ? 'em falta' : 'no mínimo'}</Etiqueta></td>
                    <td>{i.codigo_fornecedor}</td>
                    <td className={`al-dir${Number(i.estoque) <= 0 ? ' texto-erro' : ''}`}>{numero(i.estoque)}</td>
                    <td className="al-dir">{i.estoque_minimo === null ? '—' : numero(i.estoque_minimo)}</td>
                    <td className="al-dir" title={`média ${numero(i.media_dia)}/dia`}>{numero(i.vendido)}</td>
                    <td className="al-dir"><input className="input-peq" inputMode="decimal" value={qtds[i.id] ?? String(i.sugestao)} onChange={(e) => setQtds((q) => ({ ...q, [i.id]: e.target.value }))} /> {i.unidade}</td>
                    <td className="al-dir">{i.ultimo_custo === null ? '—' : moeda(i.ultimo_custo)}</td>
                    <td>{data(i.ultima_compra)}</td>
                    <td><Cotacao i={i} modo={modo} aoEscolher={(fid) => setEscolhas((e) => ({ ...e, [i.id]: fid }))} /></td>
                    <td><button type="button" className="btn btn-sec btn-peq" title="Tirar da lista" onClick={() => setTirados((s) => new Set(s).add(i.id))}>✕</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        );
      })}
      {lista.dados?.itens?.length >= 3000 && <p className="texto-fraco">Mostrando os 3.000 itens mais vendidos: use os filtros.</p>}
    </Pagina>
  );
}

const origemTxt = (o) => (o.origem === 'compra' ? `compra ${data(o.data)}` : `tabela ${data(o.data)}${o.vencida ? ' (vencida)' : ''}`);

// Coluna "Cotação": no modo menor preço, escolhe o fornecedor do item; no outro, mostra se há oferta mais barata que a do último fornecedor
function Cotacao({ i, modo, aoEscolher }) {
  if (!i.ofertas.length) return <span className="texto-fraco">sem cotação</span>;
  const melhor = i.ofertas[0];
  if (modo !== 'menor') {
    if (melhor.fornecedor_id === i.ultimo_fornecedor_id || i.custo === null || Number(melhor.custo) >= i.custo) {
      return <span className="texto-fraco" title={origemTxt(melhor)}>{i.ofertas.length > 1 ? 'último é o menor' : origemTxt(melhor)}</span>;
    }
    const pct = Math.round((1 - Number(melhor.custo) / i.custo) * 100);
    return <span className="cot-economia" title={origemTxt(melhor)}>{melhor.fornecedor} {moeda(melhor.custo)} (−{pct}%)</span>;
  }
  return (
    <select className="cot-select" value={i.fornecedor_id || ''} onChange={(e) => aoEscolher(Number(e.target.value))}>
      {i.ofertas.map((o, k) => (
        <option key={o.fornecedor_id} value={o.fornecedor_id}>
          {k === 0 ? '★ ' : ''}{o.fornecedor} — {moeda(o.custo)} · {origemTxt(o)}{o.estoque !== null && o.estoque !== undefined && Number(o.estoque) <= 0 ? ' · sem estoque' : ''}
        </option>
      ))}
    </select>
  );
}
