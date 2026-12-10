-- =====================================================================
-- ORBYT — atualização v6: imagens no chat
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar mais de uma vez sem problema.
-- =====================================================================

-- Dados da imagem anexada na mensagem
alter table public.mensagens add column if not exists anexo_url     text;
alter table public.mensagens add column if not exists anexo_nome    text;
alter table public.mensagens add column if not exists anexo_tipo    text;
alter table public.mensagens add column if not exists anexo_tamanho bigint;
alter table public.mensagens add column if not exists anexo_largura int;
alter table public.mensagens add column if not exists anexo_altura  int;

-- Mensagem pode ser só a imagem (sem texto)
alter table public.mensagens drop constraint if exists mensagens_texto_check;
alter table public.mensagens drop constraint if exists mensagens_texto_ou_anexo;
alter table public.mensagens add constraint mensagens_texto_ou_anexo
  check (char_length(texto) <= 2000 and (char_length(texto) >= 1 or anexo_url is not null));

-- Pasta pública "anexos": até 35 MB por imagem
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('anexos', 'anexos', true, 36700160,
        array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Funções que comparam o id da comunidade como texto (o nome da pasta é texto)
create or replace function public.sou_membro_txt(p_sala text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.salas_membros where sala_id::text = p_sala and user_id = auth.uid());
$$;
create or replace function public.sou_dono_txt(p_sala text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.salas where id::text = p_sala and dono = auth.uid());
$$;

-- Caminho: anexos/<comunidade>/<canal>/<arquivo>
drop policy if exists "anexos: membro vê"    on storage.objects;
drop policy if exists "anexos: membro envia" on storage.objects;
drop policy if exists "anexos: apaga"        on storage.objects;

create policy "anexos: membro vê" on storage.objects for select to authenticated
  using (bucket_id = 'anexos' and public.sou_membro_txt((storage.foldername(name))[1]));
create policy "anexos: membro envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'anexos' and public.sou_membro_txt((storage.foldername(name))[1]));
-- quem enviou apaga a sua; o dono da comunidade apaga qualquer uma (ao apagar canal/comunidade)
create policy "anexos: apaga" on storage.objects for delete to authenticated
  using (bucket_id = 'anexos' and (owner_id = auth.uid()::text or public.sou_dono_txt((storage.foldername(name))[1])));
