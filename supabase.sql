-- =====================================================================
-- TELA COMPARTILHADA — estrutura do banco no Supabase
-- Cole tudo no Supabase > SQL Editor > New query > Run
-- =====================================================================

-- ---------- PERFIS (apelido de cada usuário) ----------
create table if not exists public.perfis (
  id        uuid primary key references auth.users(id) on delete cascade,
  apelido   text not null,
  cor       text not null default '#4f8cff',
  criado_em timestamptz not null default now()
);

-- Cria o perfil automaticamente quando alguém se cadastra
create or replace function public.criar_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfis (id, apelido, cor)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'apelido', split_part(new.email, '@', 1)),
    (array['#4f8cff','#ff6b6b','#2ecc71','#f5a623','#a66bff','#ff4fa3','#1abc9c'])[1 + floor(random()*7)::int]
  );
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.criar_perfil();

-- ---------- SALAS ----------
create table if not exists public.salas (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null,
  codigo    text not null unique,
  dono      uuid not null references auth.users(id) on delete cascade,
  criado_em timestamptz not null default now()
);

create table if not exists public.salas_membros (
  sala_id   uuid references public.salas(id) on delete cascade,
  user_id   uuid references auth.users(id) on delete cascade,
  entrou_em timestamptz not null default now(),
  primary key (sala_id, user_id)
);

-- ---------- CHAT ----------
create table if not exists public.mensagens (
  id        bigint generated always as identity primary key,
  sala_id   uuid not null references public.salas(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  texto     text not null check (char_length(texto) between 1 and 1000),
  criado_em timestamptz not null default now()
);
create index if not exists mensagens_sala_idx on public.mensagens (sala_id, criado_em desc);

-- ---------- FUNÇÕES ----------
-- Verifica se o usuário logado é membro da sala (usada nas regras de acesso)
create or replace function public.sou_membro(p_sala uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from salas_membros where sala_id = p_sala and user_id = auth.uid());
$$;

-- Cria sala com código aleatório e já coloca o criador como membro
create or replace function public.criar_sala(p_nome text)
returns public.salas language plpgsql security definer set search_path = public as $$
declare
  v_sala salas;
  v_cod  text;
  v_alf  text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  loop
    v_cod := '';
    for i in 1..6 loop
      v_cod := v_cod || substr(v_alf, 1 + floor(random() * length(v_alf))::int, 1);
    end loop;
    exit when not exists (select 1 from salas where codigo = v_cod);
  end loop;
  insert into salas (nome, codigo, dono) values (p_nome, v_cod, auth.uid()) returning * into v_sala;
  insert into salas_membros (sala_id, user_id) values (v_sala.id, auth.uid());
  return v_sala;
end $$;

-- Entra numa sala pelo código
create or replace function public.entrar_sala(p_codigo text)
returns public.salas language plpgsql security definer set search_path = public as $$
declare v_sala salas;
begin
  select * into v_sala from salas where codigo = upper(trim(p_codigo));
  if v_sala.id is null then raise exception 'Sala não encontrada'; end if;
  insert into salas_membros (sala_id, user_id) values (v_sala.id, auth.uid())
    on conflict do nothing;
  return v_sala;
end $$;

-- ---------- REGRAS DE ACESSO (RLS) ----------
alter table public.perfis        enable row level security;
alter table public.salas         enable row level security;
alter table public.salas_membros enable row level security;
alter table public.mensagens     enable row level security;

drop policy if exists "perfis: logado lê"      on public.perfis;
drop policy if exists "perfis: edita o seu"    on public.perfis;
create policy "perfis: logado lê"   on public.perfis for select to authenticated using (true);
create policy "perfis: edita o seu" on public.perfis for update to authenticated using (id = auth.uid());

drop policy if exists "salas: membro lê"   on public.salas;
drop policy if exists "salas: dono apaga"  on public.salas;
create policy "salas: membro lê"  on public.salas for select to authenticated using (public.sou_membro(id));
create policy "salas: dono apaga" on public.salas for delete to authenticated using (dono = auth.uid());
drop policy if exists "salas: dono edita" on public.salas;
create policy "salas: dono edita" on public.salas for update to authenticated
  using (dono = auth.uid()) with check (dono = auth.uid());

drop policy if exists "membros: membro lê" on public.salas_membros;
drop policy if exists "membros: sai"       on public.salas_membros;
create policy "membros: membro lê" on public.salas_membros for select to authenticated using (public.sou_membro(sala_id));
create policy "membros: sai"       on public.salas_membros for delete to authenticated using (user_id = auth.uid());

drop policy if exists "msg: membro lê"     on public.mensagens;
drop policy if exists "msg: membro envia"  on public.mensagens;
create policy "msg: membro lê"    on public.mensagens for select to authenticated using (public.sou_membro(sala_id));
create policy "msg: membro envia" on public.mensagens for insert to authenticated
  with check (user_id = auth.uid() and public.sou_membro(sala_id));

-- ---------- TEMPO REAL pro chat ----------
do $$ begin
  alter publication supabase_realtime add table public.mensagens;
exception when duplicate_object then null; end $$;
