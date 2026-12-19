-- 041 — Tela de entregas (/entregas). Só Supabase (depende de perfis/papel_atual, 002, e de responsavel_entregas, 040).
-- Dia da entrega = entrega_data (marcada no PDV) ou, sem ela, a data da venda. A lista do dia traz as entregas daquele dia e,
-- quando o dia é hoje, também as pendentes de dias anteriores (ficam até alguém concluir).
-- Concluir/desfazer: responsável por entregas, admin ou financeiro (entrega_concluir, security definer).
alter table vendas add column if not exists entrega_concluida_em timestamptz;
alter table vendas add column if not exists entrega_concluida_por text;
create index if not exists vendas_entregas_pendentes on vendas (coalesce(entrega_data, data)) where entrega and entrega_concluida_em is null;

create or replace function entregas_do_dia(p_dia date) returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.concluida, x.dia, x.entrega_horario nulls last, x.id), '[]'::jsonb)
  from (
    select v.id, v.data, v.hora, coalesce(v.entrega_data, v.data) as dia, v.entrega_data, v.entrega_horario,
           coalesce(nullif(v.entrega_nome, ''), case when v.cliente_id is distinct from 1 then c.nome end, v.cliente_nome, 'AO CONSUMIDOR') as nome,
           coalesce(nullif(v.entrega_telefone, ''), c.celular, c.telefone) as telefone,
           v.endereco_entrega, v.total, v.valor_frete, v.observacao,
           v.entrega_concluida_em, v.entrega_concluida_por, v.entrega_concluida_em is not null as concluida
    from vendas v
    left join clientes c on c.id = v.cliente_id
    where v.entrega and v.situacao = 'finalizada'
      and (coalesce(v.entrega_data, v.data) = p_dia
           or (p_dia >= (now() at time zone 'America/Sao_Paulo')::date
               and v.entrega_concluida_em is null and coalesce(v.entrega_data, v.data) < p_dia))
  ) x
$$;

create or replace function entrega_concluir(p_venda bigint, p_concluida boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  eu perfis%rowtype;
  v vendas%rowtype;
begin
  select * into eu from perfis where user_id = auth.uid() and ativo;
  if not found or not (eu.responsavel_entregas or eu.papel in ('admin', 'financeiro')) then
    raise exception 'Só o responsável por entregas (ou admin/financeiro) conclui entregas';
  end if;
  select * into v from vendas where id = p_venda for update;
  if not found or not v.entrega then raise exception 'Venda % não tem entrega', p_venda; end if;
  if v.situacao <> 'finalizada' then raise exception 'Venda % não está finalizada', p_venda; end if;
  update vendas set entrega_concluida_em = case when p_concluida then now() end,
                    entrega_concluida_por = case when p_concluida then eu.nome end
   where id = p_venda;
  return jsonb_build_object('id', p_venda, 'concluida', p_concluida);
end $$;

revoke execute on function entregas_do_dia(date) from public, anon;
revoke execute on function entrega_concluir(bigint, boolean) from public, anon;
grant execute on function entregas_do_dia(date) to authenticated;
grant execute on function entrega_concluir(bigint, boolean) to authenticated;
