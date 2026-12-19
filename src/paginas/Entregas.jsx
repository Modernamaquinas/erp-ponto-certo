import { useEffect, useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import { moeda, numero, data, hoje, somarDias } from '../lib/formato.js';
import { usePerfil, podeFinanceiro } from '../lib/contexto.js';
import { Pagina, Filtros, Campo, Tabela, Modal, Detalhes, Etiqueta, Aviso, useConsulta, useAvisar } from '../componentes/ui.jsx';

// Entregas do dia (041): linha amarela = pendente, verde = entregue. No dia de hoje, as pendentes de dias anteriores
// continuam na lista (com "atrasada") até alguém concluir. Concluir: responsável por entregas, admin ou financeiro.
const hora = (ts) => (ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');
const dataHora = (ts) => (ts ? `${new Date(ts).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} ${hora(ts)}` : '');
const soNumeros = (t) => String(t || '').replace(/\D/g, '');

export default function Entregas() {
  const perfil = usePerfil();
  const avisar = useAvisar();
  const pode = perfil.responsavel_entregas || podeFinanceiro(perfil);
  const [dia, setDia] = useState(hoje());
  const [aberta, setAberta] = useState(null);
  const [gravando, setGravando] = useState(null);
  const ehHoje = dia === hoje();

  const lista = useConsulta(async () => {
    const r = ou(await supabase.rpc('entregas_do_dia', { p_dia: dia }));
    return { dados: r.data || [] };
  }, [dia]);

  // atualiza sozinha (o caixa pode lançar uma venda com entrega a qualquer momento)
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') lista.recarregar(); }, 30000);
    const voltar = () => document.visibilityState === 'visible' && lista.recarregar();
    document.addEventListener('visibilitychange', voltar);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', voltar); };
  }, [lista.recarregar]);

  async function concluir(e, concluida) {
    if (!concluida && !window.confirm(`Voltar a venda ${e.id} para pendente?`)) return;
    setGravando(e.id);
    try {
      ou(await supabase.rpc('entrega_concluir', { p_venda: e.id, p_concluida: concluida }));
      avisar(concluida ? `Entrega da venda ${e.id} concluída.` : `Venda ${e.id} voltou para pendente.`);
      setAberta(null);
      await lista.recarregar();
    } catch (erro) {
      avisar(erro.message, 'erro');
    }
    setGravando(null);
  }

  const linhas = lista.dados || [];
  const pendentes = linhas.filter((e) => !e.concluida).length;
  const atrasadas = linhas.filter((e) => !e.concluida && e.dia < hoje()).length;

  const botao = (e) => {
    if (!pode) return null;
    return e.concluida
      ? <button type="button" className="btn btn-sec btn-peq" disabled={gravando === e.id} onClick={(ev) => { ev.stopPropagation(); concluir(e, false); }}>Desfazer</button>
      : <button type="button" className="btn btn-ok btn-peq" disabled={gravando === e.id} onClick={(ev) => { ev.stopPropagation(); concluir(e, true); }}>{gravando === e.id ? 'Gravando…' : '✔ Entregue'}</button>;
  };

  return (
    <Pagina titulo="Entregas" subtitulo="Amarelo = pendente · verde = entregue. Pendentes de dias anteriores ficam na lista até serem entregues.">
      <Filtros>
        <button type="button" className="btn btn-sec btn-peq" onClick={() => setDia(somarDias(dia, -1))}>◀ Dia anterior</button>
        <Campo rotulo="Dia"><input type="date" value={dia} onChange={(ev) => ev.target.value && setDia(ev.target.value)} /></Campo>
        <button type="button" className="btn btn-sec btn-peq" onClick={() => setDia(somarDias(dia, 1))}>Próximo dia ▶</button>
        {!ehHoje && <button type="button" className="btn btn-sec btn-peq" onClick={() => setDia(hoje())}>Hoje</button>}
        <button type="button" className="btn btn-sec btn-peq" onClick={lista.recarregar}>↻ Atualizar</button>
      </Filtros>
      <div className="resumo-linha">
        <span><strong>{linhas.length}</strong> entrega(s)</span>
        <span>Pendentes: <strong>{pendentes}</strong>{atrasadas > 0 && <> (<strong>{atrasadas}</strong> de dias anteriores)</>}</span>
        <span>Entregues: <strong>{linhas.length - pendentes}</strong></span>
      </div>
      {!pode && <Aviso>Só o responsável por entregas (ou admin/financeiro) marca a entrega como concluída.</Aviso>}
      <Tabela carregando={lista.carregando} erro={lista.erro} linhas={lista.dados} aoClicar={setAberta}
        vazio={ehHoje ? 'Nenhuma entrega para hoje.' : 'Nenhuma entrega neste dia.'}
        classeLinha={(e) => (e.concluida ? 'linha-entregue' : 'linha-pendente')}
        colunas={[
          { titulo: 'Situação', render: (e) => (e.concluida
            ? <Etiqueta tipo="ok">Entregue {hora(e.entrega_concluida_em)}</Etiqueta>
            : e.dia < hoje() ? <Etiqueta tipo="erro">Atrasada · {data(e.dia)}</Etiqueta> : <Etiqueta tipo="alerta">Pendente</Etiqueta>) },
          { titulo: 'Venda', campo: 'id', classe: 'cod' },
          { titulo: 'Horário', render: (e) => e.entrega_horario || '' },
          { titulo: 'Cliente', campo: 'nome' },
          { titulo: 'Endereço', render: (e) => e.endereco_entrega || '—' },
          { titulo: 'Telefone', render: (e) => (e.telefone ? <a href={`tel:${soNumeros(e.telefone)}`} onClick={(ev) => ev.stopPropagation()}>{e.telefone}</a> : '') },
          { titulo: 'Total', alinhar: 'dir', render: (e) => moeda(e.total) },
          { titulo: '', alinhar: 'dir', render: botao },
        ]} />
      {aberta && <DetalheEntrega e={aberta} botao={botao(aberta)} aoFechar={() => setAberta(null)} />}
    </Pagina>
  );
}

function DetalheEntrega({ e, botao, aoFechar }) {
  const itens = useConsulta(async () => {
    const r = ou(await supabase.from('venda_itens').select('item, descricao, quantidade, produtos(descricao, unidade)').eq('venda_id', e.id).order('item'));
    return { dados: r.data };
  }, [e.id]);
  const mapa = e.endereco_entrega ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.endereco_entrega)}` : null;
  const zap = soNumeros(e.telefone);

  return (
    <Modal aberto largo titulo={`Entrega — venda ${e.id}`} aoFechar={aoFechar} rodape={<>
      <button type="button" className="btn btn-sec" onClick={aoFechar}>Fechar</button>
      {botao}
    </>}>
      <Detalhes itens={[
        ['Situação', e.concluida ? `Entregue em ${dataHora(e.entrega_concluida_em)}${e.entrega_concluida_por ? ` por ${e.entrega_concluida_por}` : ''}` : 'Pendente'],
        ['Entregar em', `${data(e.dia)}${e.entrega_horario ? ` · ${e.entrega_horario}` : ''}`],
        ['Recebe', e.nome],
        ['Telefone', e.telefone || '—'],
        ['Endereço', e.endereco_entrega || '—'],
        ['Venda', `${data(e.data)} ${e.hora ? e.hora.slice(0, 5) : ''} · ${moeda(e.total)}${Number(e.valor_frete) > 0 ? ` (frete ${moeda(e.valor_frete)})` : ''}`],
        ...(e.observacao ? [['Observação', e.observacao]] : []),
      ]} />
      <div className="entrega-atalhos">
        {mapa && <a className="btn btn-sec btn-peq" href={mapa} target="_blank" rel="noreferrer">📍 Abrir no mapa</a>}
        {e.telefone && <a className="btn btn-sec btn-peq" href={`tel:${zap}`}>📞 Ligar</a>}
        {zap.length >= 10 && <a className="btn btn-sec btn-peq" href={`https://wa.me/${zap.length <= 11 ? `55${zap}` : zap}`} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
      </div>
      <h3>Itens</h3>
      <Tabela carregando={itens.carregando} erro={itens.erro} linhas={itens.dados} chave="item"
        colunas={[
          { titulo: 'Qtd.', alinhar: 'dir', render: (i) => `${numero(i.quantidade)} ${i.produtos?.unidade || ''}` },
          { titulo: 'Produto', render: (i) => i.produtos?.descricao || i.descricao || '' },
        ]} />
    </Modal>
  );
}
