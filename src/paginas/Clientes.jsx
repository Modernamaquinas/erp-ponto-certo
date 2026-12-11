import { useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import { moeda, documento, telefone, hoje, filtrarBusca } from '../lib/formato.js';
import { navegar, usePerfil, podeFinanceiro } from '../lib/contexto.js';
import { Pagina, Filtros, Campo, Tabela, Paginacao, Etiqueta, useConsulta, useAtrasado } from '../componentes/ui.jsx';
import EditarCadastro from '../componentes/EditarCadastro.jsx';
import { FotoNova, enviarFoto } from '../componentes/Foto.jsx';
import { camposCliente } from './ClienteDetalhe.jsx';

const POR_PAGINA = 50;

export default function Clientes() {
  const fin = podeFinanceiro(usePerfil());
  const [termo, setTermo] = useState('');
  const [filtro, setFiltro] = useState('ativos');
  const [pagina, setPagina] = useState(1);
  const busca = useAtrasado(termo);
  const [novo, setNovo] = useState(false);

  const lista = useConsulta(async () => {
    const de = (pagina - 1) * POR_PAGINA;
    let q = supabase.from('clientes').select('id, nome, nome_fantasia, cpf_cnpj, celular, telefone, ativo, bloqueado, cidades(nome, uf)', { count: 'exact' });
    if (filtro === 'ativos') q = q.eq('ativo', true);
    if (filtro === 'devendo') {
      const { data } = ou(await supabase.from('v_receber_por_cliente').select('cliente_id'));
      q = q.in('id', data.map((d) => d.cliente_id));
    }
    const r = ou(await filtrarBusca(q, busca).order('nome').range(de, de + POR_PAGINA - 1));
    let saldos = new Map();
    if (fin && r.data.length) {
      const s = ou(await supabase.from('v_receber_por_cliente').select('cliente_id, saldo, atrasado').in('cliente_id', r.data.map((c) => c.id)));
      saldos = new Map(s.data.map((x) => [x.cliente_id, x]));
    }
    return { dados: r.data.map((c) => ({ ...c, receber: saldos.get(c.id) })), total: r.count };
  }, [busca, filtro, pagina, fin]);

  return (
    <Pagina titulo="Clientes" subtitulo="Clique no cliente para ver a ficha, editar o cadastro e a foto"
      acoes={fin && <button type="button" className="btn btn-pri" onClick={() => setNovo(true)}>+ Novo cliente</button>}>
      <Filtros>
        <Campo rotulo="Buscar (nome, código, CPF/CNPJ, telefone)" largo>
          <input type="search" autoFocus value={termo} onChange={(e) => { setPagina(1); setTermo(e.target.value); }} />
        </Campo>
        <Campo rotulo="Mostrar">
          <select value={filtro} onChange={(e) => { setPagina(1); setFiltro(e.target.value); }}>
            <option value="ativos">Ativos</option>
            <option value="todos">Todos (inclui inativos)</option>
            {fin && <option value="devendo">Com crediário em aberto</option>}
          </select>
        </Campo>
      </Filtros>
      <Tabela carregando={lista.carregando} erro={lista.erro} linhas={lista.dados} aoClicar={(c) => navegar(`/clientes/${c.id}`)}
        colunas={[
          { titulo: 'Código', campo: 'id', classe: 'cod' },
          { titulo: 'Nome', render: (c) => <>{c.nome}{!c.ativo && <> <Etiqueta>Inativo</Etiqueta></>}{c.bloqueado && <> <Etiqueta tipo="erro">Bloqueado</Etiqueta></>}</> },
          { titulo: 'CPF/CNPJ', render: (c) => documento(c.cpf_cnpj) },
          { titulo: 'Celular', render: (c) => telefone(c.celular || c.telefone) },
          { titulo: 'Cidade', render: (c) => (c.cidades ? `${c.cidades.nome}/${c.cidades.uf}` : '') },
          ...(fin ? [{ titulo: 'Crediário', alinhar: 'dir', render: (c) => (c.receber
            ? <span className={Number(c.receber.atrasado) > 0 ? 'texto-erro' : undefined}>{moeda(c.receber.saldo)}</span> : '') }] : []),
        ]} />
      <Paginacao pagina={pagina} total={lista.total} porPagina={POR_PAGINA} aoMudar={setPagina} />
      {novo && <NovoCliente aoFechar={() => setNovo(false)} aoCriar={(id) => { setNovo(false); navegar(`/clientes/${id}`); }} />}
    </Pagina>
  );
}

// CPF/CNPJ já cadastrado em outro cliente: barra (o crediário e as notas são pelo documento). Ajusta o tipo de pessoa.
async function documentoLivre(dados) {
  if (!dados.cpf_cnpj) return;
  dados.tipo_pessoa = dados.cpf_cnpj.length === 14 ? 'J' : 'F';
  const outro = ou(await supabase.from('clientes').select('id, nome').eq('cpf_cnpj', dados.cpf_cnpj).limit(1)).data[0];
  if (outro) throw new Error(`CPF/CNPJ ${documento(dados.cpf_cnpj)} já está no cliente ${outro.id} - ${outro.nome}.`);
}

function NovoCliente({ aoFechar, aoCriar }) {
  const [foto, setFoto] = useState(null);
  return (
    <EditarCadastro titulo="Novo cliente" tabela="clientes" aoFechar={aoFechar} aoSalvar={aoCriar}
      valores={{ tipo_pessoa: 'F', ativo: true, bloqueado: false }}
      extras={{ alterado_erp: true, criado_em: hoje() }}
      topo={<FotoNova blob={foto} aoMudar={setFoto} rotulo="Foto do cliente" />}
      antesDeSalvar={documentoLivre}
      depoisDeCriar={async (id) => { if (foto) await enviarFoto('clientes', id, foto); }}
      campos={camposCliente} />
  );
}
