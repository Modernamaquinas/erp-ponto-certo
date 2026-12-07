-- 029 — Shopee: os tokens da loja só são lidos pela API (service role); pela tela, admin/financeiro ligam a NF-e automática.
alter table shopee_auth enable row level security;   -- sem políticas: nenhum acesso por anon/authenticated
revoke all on shopee_auth from anon, authenticated;

revoke update on marketplace_config from authenticated;
grant update (sincronizar, importar_vendas, reserva_padrao, emitir_nfe) on marketplace_config to authenticated;
