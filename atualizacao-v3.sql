-- =====================================================================
-- ATUALIZAÇÃO v3 — COMUNIDADES com CANAIS de texto e de voz
-- Supabase > SQL Editor > New query > cole tudo e clique em Run
-- Pode rodar mais de uma vez sem problema.
--
-- As "salas" antigas viram comunidades. Cada uma ganha um canal de texto
-- "geral" (com todo o chat antigo) e um canal de voz "Geral".
-- =====================================================================

-- ---------- CANAIS ----------
create table if not exists public.canais (
  id        uuid primary key default gen_random_uuid(),
  sala_id   uuid not null references public.salas(id) on delete cascade,  -- a comunidade
  nome      text not null check (char_length(nome) between 1 and 40),
  tipo      text not null check (tipo in ('texto', 'voz')),
  posicao   int  not null default 0,
  criado_em timestamptz not null default now()
);
create index if not exists canais_sala_idx on public.canais (sala_id, tipo, posicao);

-- Mensagens passam a pertencer a um canal
alter table public.mensagens add column if not exists canal_id uuid references public.canais(id) on delete cascade;
create index if not exists mensagens_canal_idx on public.mensagens (canal_id, criado_em desc);

-- Canais padrão para as comunidades que já existem
insert into public.canais (sala_id, nome, tipo, posicao)
select s.id, 'geral', 'texto', 0 from public.salas s
where not exists (select 1 from public.canais c where c.sala_id = s.id and c.tipo = 'texto');

insert into public.canais (sala_id, nome, tipo, posicao)
select s.id, 'Geral', 'voz', 0 from public.salas s
where not exists (select 1 from public.canais c where c.sala_id = s.id and c.tipo = 'voz');

-- O chat antigo vai para o canal de texto "geral"
update public.mensagens m
set canal_id = (select c.id from public.canais c
                where c.sala_id = m.sala_id and c.tipo = 'texto'
                order by c.posicao, c.criado_em limit 1)
where m.canal_id is null;

-- ---------- FUNÇÕES ----------
create or replace function public.sou_dono(p_sala uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from salas where id = p_sala and dono = auth.uid());
$$;

-- Criar comunidade já cria os canais padrão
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
  insert into canais (sala_id, nome, tipo, posicao) values
    (v_sala.id, 'geral', 'texto', 0),
    (v_sala.id, 'Geral', 'voz', 0);
  return v_sala;
end $$;

-- ---------- REGRAS DE ACESSO ----------
alter table public.canais enable row level security;

drop policy if exists "canais: membro lê"   on public.canais;
drop policy if exists "canais: dono cria"   on public.canais;
drop policy if exists "canais: dono edita"  on public.canais;
drop policy if exists "canais: dono apaga"  on public.canais;
create policy "canais: membro lê"  on public.canais for select to authenticated using (public.sou_membro(sala_id));
create policy "canais: dono cria"  on public.canais for insert to authenticated with check (public.sou_dono(sala_id));
create policy "canais: dono edita" on public.canais for update to authenticated
  using (public.sou_dono(sala_id)) with check (public.sou_dono(sala_id));
create policy "canais: dono apaga" on public.canais for delete to authenticated using (public.sou_dono(sala_id));

-- Mensagem nova precisa ir para um canal da própria comunidade
drop policy if exists "msg: membro envia" on public.mensagens;
create policy "msg: membro envia" on public.mensagens for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.sou_membro(sala_id)
    and exists (select 1 from public.canais c where c.id = canal_id and c.sala_id = mensagens.sala_id)
  );
