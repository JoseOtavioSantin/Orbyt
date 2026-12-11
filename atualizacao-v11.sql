-- =====================================================================
-- ORBYT — atualização v11: fixar mensagens
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar mais de uma vez sem problema. (Precisa da v10.)
-- =====================================================================

alter table public.mensagens add column if not exists fixada_em  timestamptz;
alter table public.mensagens add column if not exists fixada_por uuid references auth.users(id) on delete set null;
create index if not exists mensagens_fixadas_idx on public.mensagens (canal_id, fixada_em desc)
  where fixada_em is not null;

-- Ninguém grava essas colunas direto (o update liberado continua só texto/editada_em):
-- fixar passa por esta função, que confere quem pode.
--   comunidade: só o dono · mensagem direta: qualquer um dos dois
create or replace function public.fixar_mensagem(p_id bigint, p_fixar boolean)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v_sala uuid; v_canal uuid; v_dm boolean; v_qtd int; v_quando timestamptz;
begin
  select m.sala_id, m.canal_id, coalesce(s.dm, false) into v_sala, v_canal, v_dm
    from public.mensagens m join public.salas s on s.id = m.sala_id
   where m.id = p_id;
  if v_sala is null then raise exception 'Mensagem não encontrada'; end if;
  if not (public.sou_dono(v_sala) or (v_dm and public.sou_membro(v_sala))) then
    raise exception 'Só o dono da comunidade pode fixar mensagens';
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
