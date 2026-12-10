-- =====================================================================
-- ATUALIZAÇÃO v2 — permite o dono renomear a sala
-- Supabase > SQL Editor > New query > cole e clique em Run
-- =====================================================================
drop policy if exists "salas: dono edita" on public.salas;
create policy "salas: dono edita" on public.salas for update to authenticated
  using (dono = auth.uid()) with check (dono = auth.uid());
