-- =====================================================================
-- ORBYT — atualização v9: ninguém vê comunidade de que não é membro
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Apaga qualquer regra de acesso que não seja do Orbyt (ex.: criada pelo
-- painel do Supabase) nas tabelas das comunidades, e religa a proteção.
-- Pode rodar mais de uma vez sem problema. (Precisa da v3, v7 e v8.)
-- =====================================================================

-- quem é membro (de novo, do jeito certo)
create or replace function public.sou_membro(p_sala uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from salas_membros where sala_id = p_sala and user_id = auth.uid());
$$;

-- proteção ligada em todas as tabelas
alter table public.salas          enable row level security;
alter table public.salas_membros  enable row level security;
alter table public.canais         enable row level security;
alter table public.mensagens      enable row level security;
alter table public.perfis         enable row level security;
alter table public.reacoes        enable row level security;

-- apaga toda regra que não está nesta lista
do $$
declare r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('salas', 'salas_membros', 'canais', 'mensagens', 'perfis', 'reacoes')
      and policyname not in (
        'salas: membro lê', 'salas: dono apaga', 'salas: dono edita',
        'membros: membro lê', 'membros: sai',
        'canais: membro lê', 'canais: dono cria', 'canais: dono edita', 'canais: dono apaga',
        'msg: membro lê', 'msg: membro envia', 'msg: apaga', 'msg: edita a sua',
        'perfis: logado lê', 'perfis: edita o seu',
        'reacoes: membro lê', 'reacoes: membro reage', 'reacoes: tira a sua'
      )
  loop
    raise notice 'Apagando regra estranha: % em %', r.policyname, r.tablename;
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- as de leitura, recriadas do jeito certo (só membro)
drop policy if exists "salas: membro lê"   on public.salas;
create policy "salas: membro lê"   on public.salas         for select to authenticated using (public.sou_membro(id));
drop policy if exists "membros: membro lê" on public.salas_membros;
create policy "membros: membro lê" on public.salas_membros for select to authenticated using (public.sou_membro(sala_id));
drop policy if exists "canais: membro lê"  on public.canais;
create policy "canais: membro lê"  on public.canais        for select to authenticated using (public.sou_membro(sala_id));
drop policy if exists "msg: membro lê"     on public.mensagens;
create policy "msg: membro lê"     on public.mensagens     for select to authenticated using (public.sou_membro(sala_id));

-- visitante sem login não mexe em nada
revoke all on public.salas, public.salas_membros, public.canais, public.mensagens, public.reacoes from anon;

-- mostra como ficou (confira: em "salas", a leitura tem que ser sou_membro)
select tablename as tabela, policyname as regra, cmd as acao, qual as condicao
from pg_policies
where schemaname = 'public' and tablename in ('salas', 'salas_membros', 'canais', 'mensagens', 'perfis', 'reacoes')
order by tablename, cmd;
