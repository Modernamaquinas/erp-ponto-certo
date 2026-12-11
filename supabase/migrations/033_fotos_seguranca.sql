-- 033 — Fotos: bucket privado "fotos" (produtos/<id>-<data>.jpg, clientes/<id>-<data>.jpg). Qualquer usuário ativo vê;
-- quem edita cadastros (admin/financeiro) envia, troca e apaga. Depende de 002/011 e do schema storage do Supabase.
grant update (foto) on produtos to authenticated;
grant update (foto) on clientes to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists fotos_ler on storage.objects;
drop policy if exists fotos_enviar on storage.objects;
drop policy if exists fotos_trocar on storage.objects;
drop policy if exists fotos_apagar on storage.objects;
create policy fotos_ler on storage.objects for select to authenticated using (bucket_id = 'fotos' and public.pode_ler());
create policy fotos_enviar on storage.objects for insert to authenticated with check (bucket_id = 'fotos' and public.pode_financeiro());
create policy fotos_trocar on storage.objects for update to authenticated using (bucket_id = 'fotos' and public.pode_financeiro())
  with check (bucket_id = 'fotos' and public.pode_financeiro());
create policy fotos_apagar on storage.objects for delete to authenticated using (bucket_id = 'fotos' and public.pode_financeiro());
