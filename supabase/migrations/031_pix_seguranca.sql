-- 031 — Só o admin altera a chave PIX da loja (pela tela de envio por WhatsApp). Leitura: a de 002 (qualquer usuário ativo).
revoke update on empresa from authenticated;
grant update (pix_chave) on empresa to authenticated;
drop policy if exists admin_pix on empresa;
create policy admin_pix on empresa for update to authenticated using (papel_atual() = 'admin') with check (papel_atual() = 'admin');
