import { useState } from 'react';
import { supabase, ou } from '../lib/supabase.js';
import EditarCadastro from './EditarCadastro.jsx';
import { FotoNova, enviarFotoClienteNovo } from './Foto.jsx';
import { camposCliente } from '../paginas/ClienteDetalhe.jsx';

// Cadastro rápido de cliente no PDV (038/039): qualquer operador, só identificação, contato e endereço (crediário, limite e
// observações ficam em Clientes, com admin/financeiro). O banco barra CPF/CNPJ repetido. aoCriar(cliente) já com cidade e foto.
const CAMPOS = ['nome', 'cpf_cnpj', 'celular', 'email', 'cep', 'endereco', 'numero', 'complemento', 'bairro', 'cidade_id'];
// lido na hora (ClienteDetalhe ↔ NotasFiscais se importam: no carregamento do módulo camposCliente pode não existir ainda)
const camposRapidos = () => CAMPOS.map((c) => camposCliente.find((x) => x.campo === c));

export default function ClienteRapido({ termo = '', aoFechar, aoCriar }) {
  const [foto, setFoto] = useState(null);
  const digitos = termo.replace(/\D/g, '');
  const inicial = /^\d{11,14}$/.test(digitos) ? { cpf_cnpj: digitos } : { nome: termo.trim().toUpperCase() };

  async function gravar(dados) {
    // confere o documento antes de subir a foto (o banco confere de novo)
    if (dados.cpf_cnpj) {
      const outro = ou(await supabase.from('clientes').select('id, nome').eq('cpf_cnpj', dados.cpf_cnpj).limit(1)).data[0];
      if (outro) throw new Error(`CPF/CNPJ já está no cliente ${outro.id} - ${outro.nome}.`);
    }
    const caminho = foto ? await enviarFotoClienteNovo(foto) : null;
    return ou(await supabase.rpc('cliente_rapido', { p: { ...dados, foto: caminho } })).data;
  }
  async function criou(id) {
    const r = await supabase.from('clientes').select('id, nome, cpf_cnpj, foto, celular, cidades(nome, uf)').eq('id', id).single();
    aoCriar(r.data || { id, nome: `Cliente ${id}` });
  }

  return (
    <EditarCadastro titulo="Cadastro rápido de cliente" tabela="clientes" aoFechar={aoFechar} aoSalvar={criou} gravar={gravar}
      valores={inicial} campos={camposRapidos()}
      aviso="Limite de crédito, bloqueio e observações ficam na tela Clientes (administrador/financeiro)."
      topo={<FotoNova blob={foto} aoMudar={setFoto} rotulo="Foto do cliente" />} />
  );
}
