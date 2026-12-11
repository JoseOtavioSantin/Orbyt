-- =====================================================================
-- ORBYT — atualização v8: responder, editar e reagir a mensagens
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar mais de uma vez sem problema. (Precisa da v3 e da v7.)
-- =====================================================================

-- ---------- responder e editar ----------
alter table public.mensagens add column if not exists responde_a bigint
  references public.mensagens(id) on delete set null;
alter table public.mensagens add column if not exists editada_em timestamptz;

-- Editar: só a própria mensagem, e só o texto (ninguém troca autor, canal ou anexo)
revoke update on public.mensagens from anon, authenticated;
grant update (texto, editada_em) on public.mensagens to authenticated;
drop policy if exists "msg: edita a sua" on public.mensagens;
create policy "msg: edita a sua" on public.mensagens for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- reações com emoji ----------
create table if not exists public.reacoes (
  mensagem_id bigint not null references public.mensagens(id) on delete cascade,
  user_id     uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  emoji       text   not null check (char_length(emoji) between 1 and 16),
  sala_id     uuid   not null references public.salas(id) on delete cascade,
  criado_em   timestamptz not null default now(),
  primary key (mensagem_id, user_id, emoji)
);
create index if not exists reacoes_msg_idx on public.reacoes (mensagem_id);

alter table public.reacoes enable row level security;
drop policy if exists "reacoes: membro lê"    on public.reacoes;
drop policy if exists "reacoes: membro reage" on public.reacoes;
drop policy if exists "reacoes: tira a sua"   on public.reacoes;
create policy "reacoes: membro lê" on public.reacoes for select to authenticated
  using (public.sou_membro(sala_id));
-- só reage em mensagem da mesma comunidade, e em nome de si mesmo
create policy "reacoes: membro reage" on public.reacoes for insert to authenticated
  with check (
    user_id = auth.uid() and public.sou_membro(sala_id)
    and exists (select 1 from public.mensagens m where m.id = mensagem_id and m.sala_id = reacoes.sala_id)
  );
create policy "reacoes: tira a sua" on public.reacoes for delete to authenticated
  using (user_id = auth.uid());
