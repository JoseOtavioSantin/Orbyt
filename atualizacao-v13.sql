-- =====================================================================
-- ORBYT — atualização v13: cargos e permissões
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar mais de uma vez sem problema. (Precisa da v10, v11 e v12.)
--
-- O dono cria cargos (nome, cor, permissões) e dá pra quem quiser.
-- Permissões:
--   canais     criar, renomear e apagar canais
--   mensagens  apagar mensagem de qualquer pessoa
--   fixar      fixar e desafixar mensagens
--   expulsar   tirar alguém da comunidade (menos o dono e quem também expulsa)
--   sons       apagar sons do soundboard de qualquer pessoa
-- Só o dono mexe nos cargos (ninguém dá permissão pra si mesmo).
-- =====================================================================

create table if not exists public.cargos (
  id         uuid primary key default gen_random_uuid(),
  sala_id    uuid not null references public.salas(id) on delete cascade,
  nome       text not null check (char_length(nome) between 1 and 24),
  cor        text not null default '#5a7cff' check (cor ~ '^#[0-9a-fA-F]{6}$'),
  posicao    int  not null default 0,
  permissoes text[] not null default '{}'
             check (permissoes <@ array['canais', 'mensagens', 'fixar', 'expulsar', 'sons']::text[]),
  criado_em  timestamptz not null default now()
);
create index if not exists cargos_sala_idx on public.cargos (sala_id, posicao);

create table if not exists public.cargos_membros (
  sala_id  uuid not null references public.salas(id) on delete cascade,
  cargo_id uuid not null references public.cargos(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  primary key (cargo_id, user_id)
);
create index if not exists cargos_membros_sala_idx on public.cargos_membros (sala_id, user_id);

-- ---------- a pergunta que as regras fazem: "posso fazer isso aqui?" ----------
create or replace function public.tenho_permissao(p_sala uuid, p_perm text)
returns boolean language sql security definer stable set search_path = public as $$
  select public.sou_dono(p_sala) or (
    public.sou_membro(p_sala) and exists (
      select 1 from public.cargos_membros cm join public.cargos c on c.id = cm.cargo_id
       where cm.sala_id = p_sala and c.sala_id = p_sala and cm.user_id = auth.uid()
         and p_perm = any (c.permissoes)
    )
  );
$$;
-- versão pro storage (o nome da pasta é texto)
create or replace function public.tenho_permissao_txt(p_sala text, p_perm text)
returns boolean language sql security definer stable set search_path = public as $$
  select case when p_sala ~ '^[0-9a-fA-F-]{36}$' then public.tenho_permissao(p_sala::uuid, p_perm) else false end;
$$;
-- alguém (não eu) tem essa permissão por cargo nesta comunidade?
create or replace function public.tem_permissao_cargo(p_sala uuid, p_user uuid, p_perm text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.cargos_membros cm join public.cargos c on c.id = cm.cargo_id
     where cm.sala_id = p_sala and c.sala_id = p_sala and cm.user_id = p_user and p_perm = any (c.permissoes)
  );
$$;
revoke execute on function public.tenho_permissao(uuid, text)              from public, anon;
revoke execute on function public.tenho_permissao_txt(text, text)          from public, anon;
revoke execute on function public.tem_permissao_cargo(uuid, uuid, text)    from public, anon;
grant  execute on function public.tenho_permissao(uuid, text)              to authenticated;
grant  execute on function public.tenho_permissao_txt(text, text)          to authenticated;
grant  execute on function public.tem_permissao_cargo(uuid, uuid, text)    to authenticated;

-- ---------- regras dos cargos ----------
alter table public.cargos         enable row level security;
alter table public.cargos_membros enable row level security;

drop policy if exists "cargos: membro lê"   on public.cargos;
drop policy if exists "cargos: dono cria"   on public.cargos;
drop policy if exists "cargos: dono edita"  on public.cargos;
drop policy if exists "cargos: dono apaga"  on public.cargos;
create policy "cargos: membro lê"  on public.cargos for select to authenticated using (public.sou_membro(sala_id));
create policy "cargos: dono cria"  on public.cargos for insert to authenticated
  with check (public.sou_dono(sala_id) and (select count(*) from public.cargos c where c.sala_id = cargos.sala_id) < 20);
create policy "cargos: dono edita" on public.cargos for update to authenticated
  using (public.sou_dono(sala_id)) with check (public.sou_dono(sala_id));
create policy "cargos: dono apaga" on public.cargos for delete to authenticated using (public.sou_dono(sala_id));

drop policy if exists "cargos_membros: membro lê"  on public.cargos_membros;
drop policy if exists "cargos_membros: dono dá"    on public.cargos_membros;
drop policy if exists "cargos_membros: dono tira"  on public.cargos_membros;
create policy "cargos_membros: membro lê" on public.cargos_membros for select to authenticated
  using (public.sou_membro(sala_id));
-- o cargo é desta comunidade e a pessoa é membro dela
create policy "cargos_membros: dono dá" on public.cargos_membros for insert to authenticated
  with check (
    public.sou_dono(sala_id)
    and exists (select 1 from public.cargos c where c.id = cargo_id and c.sala_id = cargos_membros.sala_id)
    and exists (select 1 from public.salas_membros m where m.sala_id = cargos_membros.sala_id and m.user_id = cargos_membros.user_id)
  );
create policy "cargos_membros: dono tira" on public.cargos_membros for delete to authenticated
  using (public.sou_dono(sala_id));

-- saiu ou foi expulso: perde os cargos daquela comunidade
create or replace function public.limpar_cargos_ao_sair()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.cargos_membros where sala_id = old.sala_id and user_id = old.user_id;
  return old;
end $$;
drop trigger if exists limpar_cargos_ao_sair on public.salas_membros;
create trigger limpar_cargos_ao_sair after delete on public.salas_membros
  for each row execute function public.limpar_cargos_ao_sair();

-- ---------- canais: dono ou cargo com "canais" ----------
drop policy if exists "canais: dono cria"   on public.canais;
drop policy if exists "canais: dono edita"  on public.canais;
drop policy if exists "canais: dono apaga"  on public.canais;
create policy "canais: dono cria"  on public.canais for insert to authenticated
  with check (public.tenho_permissao(sala_id, 'canais'));
create policy "canais: dono edita" on public.canais for update to authenticated
  using (public.tenho_permissao(sala_id, 'canais')) with check (public.tenho_permissao(sala_id, 'canais'));
create policy "canais: dono apaga" on public.canais for delete to authenticated
  using (public.tenho_permissao(sala_id, 'canais'));

-- ---------- mensagens: quem mandou, o dono ou cargo com "mensagens" ----------
drop policy if exists "msg: apaga" on public.mensagens;
create policy "msg: apaga" on public.mensagens for delete to authenticated
  using (user_id = auth.uid() or public.tenho_permissao(sala_id, 'mensagens'));

-- imagens do chat: quem enviou, o dono, ou quem apaga mensagens / canais
drop policy if exists "anexos: apaga" on storage.objects;
create policy "anexos: apaga" on storage.objects for delete to authenticated
  using (bucket_id = 'anexos' and (
    owner_id = auth.uid()::text
    or public.tenho_permissao_txt((storage.foldername(name))[1], 'mensagens')
    or public.tenho_permissao_txt((storage.foldername(name))[1], 'canais')
  ));

-- ---------- fixar: dono ou cargo com "fixar" (numa DM, os dois) ----------
create or replace function public.fixar_mensagem(p_id bigint, p_fixar boolean)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v_sala uuid; v_canal uuid; v_dm boolean; v_qtd int; v_quando timestamptz;
begin
  select m.sala_id, m.canal_id, coalesce(s.dm, false) into v_sala, v_canal, v_dm
    from public.mensagens m join public.salas s on s.id = m.sala_id
   where m.id = p_id;
  if v_sala is null then raise exception 'Mensagem não encontrada'; end if;
  if not ((not v_dm and public.tenho_permissao(v_sala, 'fixar')) or (v_dm and public.sou_membro(v_sala))) then
    raise exception 'Você não tem permissão pra fixar mensagens aqui';
  end if;

  if p_fixar then
    select count(*) into v_qtd from public.mensagens
     where canal_id is not distinct from v_canal and sala_id = v_sala and fixada_em is not null and id <> p_id;
    if v_qtd >= 50 then raise exception 'Este canal já tem 50 mensagens fixadas'; end if;
    update public.mensagens
       set fixada_em = coalesce(fixada_em, now()), fixada_por = coalesce(fixada_por, auth.uid())
     where id = p_id
    returning fixada_em into v_quando;
  else
    update public.mensagens set fixada_em = null, fixada_por = null where id = p_id;
  end if;
  return v_quando;
end $$;
revoke execute on function public.fixar_mensagem(bigint, boolean) from public, anon;
grant  execute on function public.fixar_mensagem(bigint, boolean) to authenticated;

-- ---------- sons: quem enviou, o dono ou cargo com "sons" ----------
drop policy if exists "sons: apaga" on public.sons;
create policy "sons: apaga" on public.sons for delete to authenticated
  using (user_id = auth.uid() or public.tenho_permissao(sala_id, 'sons'));
drop policy if exists "sons: apaga arquivo" on storage.objects;
create policy "sons: apaga arquivo" on storage.objects for delete to authenticated
  using (bucket_id = 'sons' and (owner_id = auth.uid()::text or public.tenho_permissao_txt((storage.foldername(name))[1], 'sons')));

-- ---------- expulsar: dono ou cargo com "expulsar" ----------
-- ninguém expulsa o dono; só o dono expulsa quem também tem "expulsar"; DM não tem expulsão
drop policy if exists "membros: expulsa" on public.salas_membros;
create policy "membros: expulsa" on public.salas_membros for delete to authenticated
  using (
    user_id <> auth.uid()
    and public.tenho_permissao(sala_id, 'expulsar')
    and not exists (select 1 from public.salas s where s.id = sala_id and (s.dono = salas_membros.user_id or s.dm))
    and (public.sou_dono(sala_id) or not public.tem_permissao_cargo(sala_id, user_id, 'expulsar'))
  );
