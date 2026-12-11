-- =====================================================================
-- ORBYT — atualização v10: mensagens diretas (DM)
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar mais de uma vez sem problema. (Precisa da v3 até a v9.)
--
-- Como funciona: uma DM é uma "sala" escondida (dm = true) com só as duas
-- pessoas como membros e um canal de texto. Assim ela usa as mesmas regras
-- de acesso do chat (só membro lê/escreve), imagens, reações, respostas...
-- =====================================================================

alter table public.salas add column if not exists dm boolean not null default false;
-- "<id menor>:<id maior>": garante uma conversa só por dupla
alter table public.salas add column if not exists dm_chave text;
create unique index if not exists salas_dm_chave_idx on public.salas (dm_chave) where dm_chave is not null;

-- DM não tem dono: ninguém apaga a mensagem do outro, renomeia, cria canal ou apaga a conversa
create or replace function public.sou_dono(p_sala uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from salas where id = p_sala and dono = auth.uid() and not dm);
$$;
create or replace function public.sou_dono_txt(p_sala text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.salas where id::text = p_sala and dono = auth.uid() and not dm);
$$;
drop policy if exists "salas: dono apaga" on public.salas;
create policy "salas: dono apaga" on public.salas for delete to authenticated using (dono = auth.uid() and not dm);
drop policy if exists "salas: dono edita" on public.salas;
create policy "salas: dono edita" on public.salas for update to authenticated
  using (dono = auth.uid() and not dm) with check (dono = auth.uid() and not dm);

-- Código de convite não serve pra entrar numa DM
create or replace function public.entrar_sala(p_codigo text)
returns public.salas language plpgsql security definer set search_path = public as $$
declare v_sala salas;
begin
  select * into v_sala from salas where codigo = upper(trim(p_codigo)) and not dm;
  if v_sala.id is null then raise exception 'Sala não encontrada'; end if;
  insert into salas_membros (sala_id, user_id) values (v_sala.id, auth.uid())
    on conflict do nothing;
  return v_sala;
end $$;

-- Abre (ou cria) a DM com outra pessoa. Só com quem está numa comunidade com você
-- (ou com quem você já tinha conversa). Devolve { sala, canal }.
create or replace function public.abrir_dm(p_outro uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_eu    uuid := auth.uid();
  v_chave text;
  v_sala  salas;
  v_canal uuid;
begin
  if v_eu is null then raise exception 'Faça login'; end if;
  if p_outro is null or p_outro = v_eu then raise exception 'Escolha outra pessoa'; end if;
  if not exists (select 1 from perfis where id = p_outro) then raise exception 'Pessoa não encontrada'; end if;

  v_chave := least(v_eu, p_outro)::text || ':' || greatest(v_eu, p_outro)::text;
  select * into v_sala from salas where dm_chave = v_chave;

  if v_sala.id is null then
    if not exists (
      select 1 from salas_membros a
      join salas_membros b on b.sala_id = a.sala_id and b.user_id = p_outro
      join salas s on s.id = a.sala_id and not s.dm
      where a.user_id = v_eu
    ) then
      raise exception 'Vocês precisam estar numa mesma comunidade';
    end if;
    insert into salas (nome, codigo, dono, dm, dm_chave)
      values ('Mensagem direta', 'DM-' || replace(gen_random_uuid()::text, '-', ''), v_eu, true, v_chave)
      returning * into v_sala;
    insert into canais (sala_id, nome, tipo, posicao) values (v_sala.id, 'conversa', 'texto', 0);
  end if;

  -- os dois sempre membros (se alguém tinha saído, volta)
  insert into salas_membros (sala_id, user_id) values (v_sala.id, v_eu), (v_sala.id, p_outro)
    on conflict do nothing;

  select id into v_canal from canais where sala_id = v_sala.id and tipo = 'texto' order by posicao, criado_em limit 1;
  if v_canal is null then
    insert into canais (sala_id, nome, tipo, posicao) values (v_sala.id, 'conversa', 'texto', 0) returning id into v_canal;
  end if;
  return json_build_object('sala', row_to_json(v_sala), 'canal', v_canal);
end $$;

revoke all on function public.abrir_dm(uuid) from anon;
grant execute on function public.abrir_dm(uuid) to authenticated;
