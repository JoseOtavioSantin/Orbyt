-- =====================================================================
-- ORBYT — atualização v12: soundboard (sons da comunidade na call)
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar mais de uma vez sem problema. (Precisa da v6.)
-- =====================================================================

create table if not exists public.sons (
  id        uuid primary key default gen_random_uuid(),
  sala_id   uuid not null references public.salas(id) on delete cascade,
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome      text not null check (char_length(nome) between 1 and 32),
  emoji     text not null default '🔊' check (char_length(emoji) between 1 and 16),
  url       text not null check (char_length(url) < 500),
  criado_em timestamptz not null default now()
);
create index if not exists sons_sala_idx on public.sons (sala_id, criado_em);

alter table public.sons enable row level security;
drop policy if exists "sons: membro lê"    on public.sons;
drop policy if exists "sons: membro envia" on public.sons;
drop policy if exists "sons: apaga"        on public.sons;
create policy "sons: membro lê" on public.sons for select to authenticated
  using (public.sou_membro(sala_id));
-- qualquer membro adiciona (até 40 sons por comunidade), em nome de si mesmo
create policy "sons: membro envia" on public.sons for insert to authenticated
  with check (
    user_id = auth.uid() and public.sou_membro(sala_id)
    and (select count(*) from public.sons s where s.sala_id = sons.sala_id) < 40
  );
-- quem enviou apaga o seu; o dono da comunidade apaga qualquer um
create policy "sons: apaga" on public.sons for delete to authenticated
  using (user_id = auth.uid() or public.sou_dono(sala_id));

-- Pasta pública "sons": até 1 MB por som. Caminho: sons/<comunidade>/<arquivo>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sons', 'sons', true, 1048576,
        array['audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/wave',
              'audio/webm', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/flac'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "sons: membro vê arquivo"    on storage.objects;
drop policy if exists "sons: membro envia arquivo" on storage.objects;
drop policy if exists "sons: apaga arquivo"        on storage.objects;
create policy "sons: membro vê arquivo" on storage.objects for select to authenticated
  using (bucket_id = 'sons' and public.sou_membro_txt((storage.foldername(name))[1]));
create policy "sons: membro envia arquivo" on storage.objects for insert to authenticated
  with check (bucket_id = 'sons' and public.sou_membro_txt((storage.foldername(name))[1]));
create policy "sons: apaga arquivo" on storage.objects for delete to authenticated
  using (bucket_id = 'sons' and (owner_id = auth.uid()::text or public.sou_dono_txt((storage.foldername(name))[1])));
