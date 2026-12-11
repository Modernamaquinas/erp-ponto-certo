-- 032 — Foto do produto e do cliente (caminho do arquivo no bucket "fotos" do Supabase Storage). A sincronização do
-- DirectControl não conhece estas colunas, então não as sobrescreve.
alter table produtos add column if not exists foto text;
alter table clientes add column if not exists foto text;
