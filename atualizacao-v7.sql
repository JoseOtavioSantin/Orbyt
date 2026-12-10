-- =====================================================================
-- ORBYT — atualização v7: apagar mensagens
-- Supabase > SQL Editor > New query > cole tudo > Run.
-- Pode rodar mais de uma vez sem problema. (Precisa da v3.)
-- =====================================================================

-- Quem mandou apaga a própria mensagem; o dono da comunidade apaga qualquer uma
drop policy if exists "msg: apaga" on public.mensagens;
create policy "msg: apaga" on public.mensagens for delete to authenticated
  using (user_id = auth.uid() or public.sou_dono(sala_id));
