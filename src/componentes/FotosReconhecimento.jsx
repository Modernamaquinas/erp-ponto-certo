// Produtos > "Fotos e reconhecimento": quantos produtos têm foto, indexar fotos sem vetor (ex.: salvas antes do
// reconhecimento ou se o modelo falhou) e a fila dos mais vendidos sem foto para fotografar.
import { useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import { numero } from '../lib/formato.js';
import { Modal, Tabela, Cartao, useConsulta, useAvisar } from './ui.jsx';
import { importar } from '../lib/versaoNova.js';

export default function FotosReconhecimento({ aoFechar, aoAbrir }) {
  const avisar = useAvisar();
  const [soSemCodigo, setSoSemCodigo] = useState(true);
  const [dias, setDias] = useState(90);
  const [indexando, setIndexando] = useState(null); // { feitas, total }
  const cob = useConsulta(async () => ({ dados: ou(await supabase.rpc('fotos_cobertura')).data }), []);
  const fila = useConsulta(async () => ({ dados: ou(await supabase.rpc('produtos_sem_foto', { dias, limite: 60, so_sem_codigo: soSemCodigo })).data }), [dias, soSemCodigo]);
  const c = cob.dados;

  async function indexarPendentes() {
    try {
      const pend = ou(await supabase.from('produto_fotos').select('id, caminho').is('embedding', null).order('id').limit(500)).data;
      if (!pend.length) { avisar('Todas as fotos já estão indexadas.'); return; }
      const { indexarFoto } = await importar(() => import('../lib/reconhecimento.js'));
      let erros = 0;
      for (let k = 0; k < pend.length; k++) {
        setIndexando({ feitas: k, total: pend.length });
        try {
          const { data, error } = await supabase.storage.from('fotos').download(pend[k].caminho);
          if (error) throw error;
          await indexarFoto(pend[k].id, data, (p) => setIndexando({ feitas: k, total: pend.length, modelo: p }));
        } catch { erros++; }
      }
      avisar(erros ? `Indexação concluída com ${erros} erro(s).` : 'Fotos indexadas.', erros ? 'erro' : 'ok');
    } catch (e) {
      avisar(e.message, 'erro');
    } finally {
      setIndexando(null);
      cob.recarregar();
    }
  }

  return (
    <Modal aberto largo titulo="Fotos e reconhecimento pela câmera" aoFechar={aoFechar}>
      {c && (
        <div className="cartoes">
          <Cartao rotulo="Produtos ativos com foto" valor={`${numero(c.com_foto)} de ${numero(c.ativos)}`} />
          <Cartao rotulo="Fotos cadastradas" valor={numero(c.fotos)} />
          <Cartao rotulo="Sem código de barras e com foto" valor={numero(c.sem_codigo_com_foto)} />
          <Cartao rotulo="Fotos sem índice" valor={numero(c.sem_indice)} tipo={c.sem_indice ? 'alerta' : undefined} />
        </div>
      )}
      <p>
        O PDV e a pré-venda têm o botão <strong>Reconhecer pela câmera</strong>: ele compara a imagem com estas fotos e sugere os 5 produtos
        mais parecidos. Funciona melhor com 2 a 4 fotos por produto, de ângulos diferentes, tiradas com a câmera do caixa e com o produto
        sozinho no centro. Itens que só mudam de medida (parafusos, brocas) ficam parecidos: o caixa escolhe a medida na lista.
      </p>
      {c?.sem_indice > 0 && (
        <p>
          <button type="button" className="btn btn-pri" disabled={!!indexando} onClick={indexarPendentes}>
            {indexando ? `Indexando ${indexando.feitas + 1} de ${indexando.total}${indexando.modelo !== undefined ? ` (modelo ${indexando.modelo}%)` : ''}…` : `Indexar ${c.sem_indice} foto(s) sem índice`}
          </button>
        </p>
      )}
      <h3>Para fotografar: mais vendidos sem foto</h3>
      <div className="filtros-linha">
        <label className="check"><input type="checkbox" checked={soSemCodigo} onChange={(e) => setSoSemCodigo(e.target.checked)} /> Só os sem código de barras</label>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))}>
          <option value={30}>Vendas dos últimos 30 dias</option><option value={90}>Últimos 90 dias</option><option value={365}>Último ano</option>
        </select>
      </div>
      <Tabela linhas={fila.dados} carregando={fila.carregando} erro={fila.erro} vazio="Nenhum produto vendido sem foto neste período."
        aoClicar={(p) => aoAbrir(p.id)}
        colunas={[
          { titulo: 'Código', campo: 'id', classe: 'cod' },
          { titulo: 'Produto', campo: 'nome' },
          { titulo: 'Cód. barras', campo: 'codigo_barras', classe: 'cod' },
          { titulo: 'Vendido', alinhar: 'dir', render: (p) => numero(p.vendido) },
          { titulo: 'Estoque', alinhar: 'dir', render: (p) => numero(p.estoque) },
        ]} />
      <p className="texto-fraco">Clique no produto para abrir o cadastro e tirar as fotos. Depois, feche e abra esta tela para atualizar a lista.</p>
    </Modal>
  );
}
