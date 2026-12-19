import { useMemo, useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import { moeda, numero, data } from '../lib/formato.js';
import { lerPlanilha, detectarColunas, montarItens, CAMPOS } from '../lib/planilha.js';
import { Pagina, Campo, Tabela, Modal, Etiqueta, Aviso, useConsulta, useAtrasado, useAvisar } from '../componentes/ui.jsx';

// Preços dos fornecedores (042): tabela de preços importada da planilha do B2B (Excel/CSV) — ou, quando houver, pela API —
// usada na cotação da Lista de compras (modo "Menor preço"). Só admin/financeiro.
const LOTE = 2000;
const letra = (i) => { let s = ''; let n = i + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const num = (v) => { const n = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

export default function PrecosFornecedores() {
  const [importar, setImportar] = useState(null); // { fornecedor_id, fornecedor, mapeamento }
  const [configurar, setConfigurar] = useState(null);
  const [ver, setVer] = useState(null);
  const lista = useConsulta(async () => ({ dados: ou(await supabase.rpc('precos_fornecedor_resumo')).data || [] }), []);

  return (
    <Pagina titulo="Preços de fornecedores"
      subtitulo="Tabela de preços do B2B (Excel ou CSV) de cada fornecedor, para a Lista de compras separar os itens pelo menor preço"
      acoes={<a className="btn btn-sec" href="#/compras/lista">Lista de compras</a>}>
      <div className="painel-caixa">
        <h2>Importar tabela de preços</h2>
        <p className="texto-fraco">Baixe a tabela no B2B do fornecedor (ou use a que ele mandou) em Excel (.xlsx) ou CSV e escolha o fornecedor.
          As colunas são reconhecidas sozinhas e ficam guardadas para a próxima vez.</p>
        <BuscaFornecedor aoEscolher={(f) => {
          const ja = (lista.dados || []).find((x) => x.fornecedor_id === f.id);
          setImportar({ fornecedor_id: f.id, fornecedor: f.fantasia || f.nome, mapeamento: ja?.mapeamento || null });
        }} />
      </div>

      <Tabela carregando={lista.carregando} erro={lista.erro} linhas={lista.dados} chave="fornecedor_id"
        vazio="Nenhuma tabela importada ainda."
        colunas={[
          { titulo: 'Fornecedor', render: (f) => <strong>{f.fornecedor}</strong> },
          { titulo: 'Itens', alinhar: 'dir', render: (f) => numero(f.itens) },
          { titulo: 'Casados com produtos', alinhar: 'dir', render: (f) => (f.itens ? `${numero(f.casados)} (${Math.round((f.casados / f.itens) * 100)}%)` : '—') },
          { titulo: 'Atualizada', render: (f) => {
            if (!f.atualizado_em) return '—';
            const dias = Math.floor((Date.now() - new Date(f.atualizado_em)) / 86400000);
            return <>{data(f.atualizado_em)} {dias > (f.validade_dias || 60) ? <Etiqueta tipo="erro">vencida</Etiqueta> : <span className="texto-fraco">({dias} d)</span>}</>;
          } },
          { titulo: 'Acréscimo', alinhar: 'dir', render: (f) => `${numero(f.acrescimo_pct || 0)}%` },
          { titulo: 'Pedido mínimo', alinhar: 'dir', render: (f) => (f.pedido_minimo ? moeda(f.pedido_minimo) : '—') },
          { titulo: 'Origem', render: (f) => (f.api ? <Etiqueta tipo="ok">API</Etiqueta> : <Etiqueta>planilha</Etiqueta>) },
          { titulo: '', alinhar: 'dir', render: (f) => (
            <span className="acoes-linha">
              <button type="button" className="btn btn-pri btn-peq" onClick={() => setImportar({ fornecedor_id: f.fornecedor_id, fornecedor: f.fornecedor, mapeamento: f.mapeamento })}>Importar</button>
              <button type="button" className="btn btn-sec btn-peq" onClick={() => setConfigurar(f)}>Configurar</button>
              <button type="button" className="btn btn-sec btn-peq" disabled={!f.itens} onClick={() => setVer(f)}>Itens</button>
            </span>
          ) },
        ]} />
      <Aviso>A comparação é no custo por unidade de estoque: preço da tabela ÷ embalagem + o <strong>acréscimo</strong> do fornecedor (IPI, ST e frete que a
        tabela não traz). Sem tabela válida, vale o último preço pago a cada fornecedor na entrada de nota.</Aviso>

      {importar && <Importar alvo={importar} aoFechar={() => setImportar(null)} aoConcluir={() => { setImportar(null); lista.recarregar(); }} />}
      {configurar && <Configurar f={configurar} aoFechar={() => setConfigurar(null)} aoSalvar={() => { setConfigurar(null); lista.recarregar(); }} />}
      {ver && <VerItens f={ver} aoFechar={() => setVer(null)} />}
    </Pagina>
  );
}

function BuscaFornecedor({ aoEscolher }) {
  const [texto, setTexto] = useState('');
  const t = useAtrasado(texto.trim());
  const r = useConsulta(async () => {
    if (t.length < 2) return { dados: [] };
    const like = `%${t.replace(/[%,()]/g, ' ')}%`;
    return { dados: ou(await supabase.from('fornecedores').select('id, nome, fantasia, cpf_cnpj').or(`nome.ilike.${like},fantasia.ilike.${like}`).order('nome').limit(12)).data };
  }, [t]);
  return (
    <div className="busca-forn">
      <Campo rotulo="Fornecedor" largo><input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Digite o nome (ex.: CNX, Diferpan, Osten, Depecil)" /></Campo>
      {(r.dados || []).length > 0 && (
        <ul className="busca-forn-lista">
          {r.dados.map((f) => (
            <li key={f.id}><button type="button" onClick={() => { setTexto(''); aoEscolher(f); }}>
              <strong>{f.fantasia || f.nome}</strong> <span className="texto-fraco">{f.fantasia ? f.nome : ''} {f.cpf_cnpj || ''}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Importar({ alvo, aoFechar, aoConcluir }) {
  const avisar = useAvisar();
  const [arquivo, setArquivo] = useState(null);
  const [linhas, setLinhas] = useState(null);
  const [cab, setCab] = useState(0);
  const [mapa, setMapa] = useState({});
  const [substituir, setSubstituir] = useState(true);
  const [estado, setEstado] = useState(null); // { feito, total } durante o envio
  const [resultado, setResultado] = useState(null);
  const [erro, setErro] = useState(null);

  async function abrir(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setErro(null); setResultado(null);
    try {
      const l = await lerPlanilha(await f.arrayBuffer(), f.name);
      if (!l.length) throw new Error('A planilha está vazia.');
      // mapeamento guardado da última importação, se a planilha tiver o mesmo cabeçalho; senão detecta
      const salvo = alvo.mapeamento;
      const igual = salvo?.cabecalho && JSON.stringify((l[salvo.linha] || []).map(String)) === JSON.stringify(salvo.cabecalho);
      const det = igual ? { linha: salvo.linha, mapa: salvo.mapa } : detectarColunas(l);
      setArquivo(f.name); setLinhas(l); setCab(det.linha); setMapa(det.mapa);
    } catch (er) { setErro(er.message); setLinhas(null); }
  }

  const cabecalho = linhas?.[cab] || [];
  const nCol = linhas ? Math.max(...linhas.slice(cab, cab + 50).map((l) => l.length), 0) : 0;
  const itens = useMemo(() => (linhas && mapa.codigo !== undefined && mapa.preco !== undefined ? montarItens(linhas, cab, mapa) : []), [linhas, cab, mapa]);

  async function enviar() {
    setEstado({ feito: 0, total: itens.length });
    const soma = { importados: 0, casados: 0, sem_produto: 0, removidos: 0 };
    let inicio = null;
    try {
      for (let i = 0; i < itens.length; i += LOTE) {
        const ultimo = i + LOTE >= itens.length;
        const r = ou(await supabase.rpc('precos_fornecedor_importar', { p: {
          fornecedor_id: alvo.fornecedor_id, itens: itens.slice(i, i + LOTE), inicio, substituir: substituir && ultimo,
          mapeamento: { linha: cab, mapa, cabecalho: cabecalho.map(String), arquivo } } })).data;
        inicio = inicio || r.inicio;
        for (const k of Object.keys(soma)) soma[k] += Number(r[k] || 0);
        setEstado({ feito: Math.min(i + LOTE, itens.length), total: itens.length });
      }
      setResultado(soma);
      avisar(`Tabela de ${alvo.fornecedor} importada: ${numero(soma.importados)} itens.`);
    } catch (er) { setErro(er.message); }
    setEstado(null);
  }

  return (
    <Modal aberto largo titulo={`Importar tabela — ${alvo.fornecedor}`} aoFechar={aoFechar}
      rodape={resultado
        ? <button type="button" className="btn btn-pri" onClick={aoConcluir}>Concluir</button>
        : <>
          <button type="button" className="btn btn-sec" onClick={aoFechar}>Cancelar</button>
          <button type="button" className="btn btn-pri" disabled={!itens.length || !!estado} onClick={enviar}>
            {estado ? `Enviando ${numero(estado.feito)} de ${numero(estado.total)}…` : `Importar ${numero(itens.length)} itens`}
          </button>
        </>}>
      {resultado ? (
        <>
          <Aviso tipo="ok"><p><strong>{numero(resultado.importados)}</strong> preços importados.</p>
            <p><strong>{numero(resultado.casados)}</strong> casados com produtos do ERP (código no fornecedor, nota de compra ou código de barras);{' '}
              <strong>{numero(resultado.sem_produto)}</strong> sem produto correspondente{resultado.removidos ? <>; <strong>{numero(resultado.removidos)}</strong> itens antigos saíram</> : null}.</p></Aviso>
          {resultado.sem_produto > 0 && <p className="texto-fraco">Os itens sem produto passam a casar quando entrar uma nota desse fornecedor com eles (o código fica vinculado) ou
            quando o produto tiver o mesmo código de barras. Importar de novo depois disso atualiza o casamento.</p>}
        </>
      ) : (
        <>
          <Campo rotulo="Arquivo da tabela (.xlsx ou .csv)" largo><input type="file" accept=".xlsx,.csv,.txt" onChange={abrir} /></Campo>
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          {linhas && (
            <>
              <div className="form-grade">
                <Campo rotulo="Cabeçalho na linha">
                  <select value={cab} onChange={(e) => { const n = Number(e.target.value); setCab(n); setMapa(detectarColunas([linhas[n] || []]).mapa); }}>
                    {linhas.slice(0, 20).map((l, i) => <option key={i} value={i}>{i + 1}: {l.filter((x) => x !== '').slice(0, 4).join(' · ').slice(0, 60)}</option>)}
                  </select>
                </Campo>
                {CAMPOS.map((c) => (
                  <Campo key={c.chave} rotulo={`${c.rotulo}${c.obrigatorio ? ' *' : ''}`}>
                    <select value={mapa[c.chave] ?? ''} onChange={(e) => setMapa((m) => { const n = { ...m }; if (e.target.value === '') delete n[c.chave]; else n[c.chave] = Number(e.target.value); return n; })}>
                      <option value="">{c.obrigatorio ? '— escolha —' : '(não tem)'}</option>
                      {Array.from({ length: nCol }, (_, j) => <option key={j} value={j}>{letra(j)}: {String(cabecalho[j] ?? '').slice(0, 40)}</option>)}
                    </select>
                  </Campo>
                ))}
              </div>
              <label className="check"><input type="checkbox" checked={substituir} onChange={(e) => setSubstituir(e.target.checked)} />{' '}
                A planilha é a tabela completa: tirar os itens da tabela anterior que não vierem nesta</label>
              {(mapa.codigo === undefined || mapa.preco === undefined) && <Aviso tipo="alerta">Escolha as colunas de código e de preço.</Aviso>}
              {itens.length > 0 && <>
                <h3>Prévia — {numero(itens.length)} itens com código e preço</h3>
                <Tabela linhas={itens.slice(0, 8)} chave="codigo" colunas={[
                  { titulo: 'Código', campo: 'codigo', classe: 'cod' },
                  { titulo: 'Descrição', render: (i) => i.descricao || '' },
                  { titulo: 'EAN', render: (i) => i.ean || '' },
                  { titulo: 'Emb.', alinhar: 'dir', render: (i) => (i.embalagem ? numero(i.embalagem) : '') },
                  { titulo: 'Preço', alinhar: 'dir', render: (i) => moeda(i.preco) },
                  { titulo: 'Estoque', alinhar: 'dir', render: (i) => (i.estoque === undefined ? '' : numero(i.estoque)) },
                ]} />
              </>}
            </>
          )}
        </>
      )}
    </Modal>
  );
}

function Configurar({ f, aoFechar, aoSalvar }) {
  const avisar = useAvisar();
  const [c, setC] = useState({ acrescimo_pct: String(f.acrescimo_pct ?? 0).replace('.', ','), pedido_minimo: f.pedido_minimo ? String(f.pedido_minimo).replace('.', ',') : '',
    validade_dias: String(f.validade_dias ?? 60), observacao: f.observacao || '' });
  const set = (k) => (e) => setC({ ...c, [k]: e.target.value });
  async function salvar(e) {
    e.preventDefault();
    try {
      ou(await supabase.from('fornecedor_b2b').update({ acrescimo_pct: num(c.acrescimo_pct), pedido_minimo: c.pedido_minimo ? num(c.pedido_minimo) : null,
        validade_dias: Math.max(1, Math.round(num(c.validade_dias)) || 60), observacao: c.observacao.trim() || null, atualizado_em: new Date().toISOString() }).eq('fornecedor_id', f.fornecedor_id));
      avisar('Configuração salva.');
      aoSalvar();
    } catch (er) { avisar(er.message, 'erro'); }
  }
  return (
    <Modal aberto titulo={`Configurar — ${f.fornecedor}`} aoFechar={aoFechar} rodape={<>
      <button type="button" className="btn btn-sec" onClick={aoFechar}>Cancelar</button>
      <button type="submit" form="form-b2b" className="btn btn-pri">Salvar</button>
    </>}>
      <form id="form-b2b" className="form-grade" onSubmit={salvar}>
        <Campo rotulo="Acréscimo sobre a tabela (%)"><input inputMode="decimal" value={c.acrescimo_pct} onChange={set('acrescimo_pct')} /></Campo>
        <Campo rotulo="Pedido mínimo (R$)"><input inputMode="decimal" value={c.pedido_minimo} onChange={set('pedido_minimo')} placeholder="sem mínimo" /></Campo>
        <Campo rotulo="Tabela vale por (dias)"><input inputMode="numeric" value={c.validade_dias} onChange={set('validade_dias')} /></Campo>
        <Campo rotulo="Observação (prazo, frete, contato do B2B)" largo><input value={c.observacao} onChange={set('observacao')} /></Campo>
      </form>
      <p className="texto-fraco">Acréscimo: IPI, ST e frete que o preço da tabela não inclui, para comparar com o custo real das outras compras (que já tem tudo).
        Depois da validade, a tabela só vale se for mais nova que a última compra desse fornecedor.</p>
    </Modal>
  );
}

function VerItens({ f, aoFechar }) {
  const [busca, setBusca] = useState('');
  const [so, setSo] = useState('todos');
  const b = useAtrasado(busca.trim());
  const r = useConsulta(async () => {
    let q = supabase.from('fornecedor_precos').select('id, codigo, ean, descricao, preco, fator, estoque, como, produto_id, produtos(nome)', { count: 'exact' })
      .eq('fornecedor_id', f.fornecedor_id).order('descricao').limit(200);
    if (so === 'sem') q = q.is('produto_id', null);
    if (so === 'com') q = q.not('produto_id', 'is', null);
    if (b) { const like = `%${b.replace(/[%,()]/g, ' ')}%`; q = q.or(`codigo.ilike.${like},descricao.ilike.${like},ean.ilike.${like}`); }
    const x = ou(await q);
    return { dados: x.data, total: x.count };
  }, [b, so]);
  const COMO = { codigo_fornecedor: 'código', nota: 'nota', ean: 'EAN' };
  return (
    <Modal aberto largo titulo={`Tabela — ${f.fornecedor}`} aoFechar={aoFechar}>
      <div className="filtros">
        <Campo rotulo="Buscar"><input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="código, descrição ou EAN" /></Campo>
        <Campo rotulo="Mostrar"><select value={so} onChange={(e) => setSo(e.target.value)}>
          <option value="todos">Todos</option><option value="com">Casados com produto</option><option value="sem">Sem produto</option></select></Campo>
      </div>
      <p className="texto-fraco">{numero(r.total)} item(ns){r.total > 200 ? ' — mostrando 200, use a busca' : ''}</p>
      <Tabela carregando={r.carregando} erro={r.erro} linhas={r.dados} colunas={[
        { titulo: 'Código', campo: 'codigo', classe: 'cod' },
        { titulo: 'Descrição', render: (i) => i.descricao || '' },
        { titulo: 'Preço', alinhar: 'dir', render: (i) => moeda(i.preco) },
        { titulo: 'Fator', alinhar: 'dir', render: (i) => numero(i.fator) },
        { titulo: 'Produto no ERP', render: (i) => (i.produto_id ? <>{i.produtos?.nome} <Etiqueta>{COMO[i.como] || ''}</Etiqueta></> : <Etiqueta tipo="alerta">sem produto</Etiqueta>) },
      ]} />
    </Modal>
  );
}
