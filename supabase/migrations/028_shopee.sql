-- 028 — Shopee (loja da Ponto Certo) pela Open Platform v2, no mesmo modelo do Mercado Livre (022): anúncios ↔ produtos, estoque
-- enviado aos anúncios e pedidos registrados como vendas. Aqui: tokens da loja, NF-e dos pedidos e envio da nota à Shopee.
-- Roda também no PGlite. Permissões em 029. Código: api/_lib/shopee.js (cliente da API) e api/_lib/shopeeLoja.js (rotinas).
--
-- Anúncio da Shopee = item sem variação ('<item_id>') ou cada variação ('<item_id>:<model_id>'), porque o estoque é por variação.

create table shopee_auth (
  id             int primary key default 1 check (id = 1),   -- uma loja só
  shop_id        bigint not null,
  shop_nome      text,                                       -- vai na NF-e como identificador no intermediador (idCadIntTran)
  access_token   text not null,                              -- vale ~4 h; renovado pela rotina de 5 min
  refresh_token  text not null,                              -- vale ~30 dias e muda a cada renovação
  expira_em      timestamptz not null,
  conectado_em   timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);

alter table marketplace_config add column emitir_nfe boolean not null default false;  -- Shopee: NF-e automática dos pedidos a enviar

alter table marketplace_pedidos
  add column status_canal          text,         -- status original do canal (Shopee: READY_TO_SHIP, SHIPPED, ...)
  add column comprador             jsonb,        -- { nome, cpf, telefone, usuario, endereco: { logradouro, numero, complemento, bairro, cidade, uf, cep } }
  add column nota_fiscal_id        bigint references notas_fiscais(id),
  add column nota_erro             text,         -- por que a NF-e não foi emitida (corrigir e emitir de novo pela tela)
  add column nota_canal_chave      text,         -- chave da NF-e que a Shopee já tem no pedido (enviada pelo ERP ou pelo Seller Centre)
  add column nota_canal_enviada_em timestamptz,
  add column nota_canal_erro       text;
