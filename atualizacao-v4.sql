-- =====================================================================
-- ATUALIZAÇÃO v4 — FOTO DE PERFIL
-- Supabase > SQL Editor > New query > cole tudo e clique em Run
-- Pode rodar mais de uma vez sem problema.
-- =====================================================================

-- Endereço da foto de cada pessoa
alter table public.perfis add column if not exists avatar_url text;

-- Pasta (bucket) pública para as fotos: até 2 MB, só imagens
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatares', 'avatares', true, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Cada pessoa só mexe na própria pasta: avatares/<id do usuário>/...
drop policy if exists "avatares: vê os seus"    on storage.objects;
drop policy if exists "avatares: envia o seu"   on storage.objects;
drop policy if exists "avatares: troca o seu"   on storage.objects;
drop policy if exists "avatares: apaga o seu"   on storage.objects;

create policy "avatares: vê os seus" on storage.objects for select to authenticated
  using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatares: envia o seu" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatares: troca o seu" on storage.objects for update to authenticated
  using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatares: apaga o seu" on storage.objects for delete to authenticated
  using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
