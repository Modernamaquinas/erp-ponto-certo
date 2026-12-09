-- 030 — Chave PIX da loja, enviada ao cliente pelo WhatsApp no fim da venda/orçamento (com o "PIX copia e cola" do valor).
-- A sincronização do DirectControl só grava as colunas que lê do EMITENTE: esta coluna não é sobrescrita.
alter table empresa add column if not exists pix_chave text;
