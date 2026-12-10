-- =====================================================================
-- ORBYT — atualização v5: foto da comunidade
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run.
-- (Precisa da v4 antes, que criou a pasta "avatares" no Storage.)
-- =====================================================================

alter table public.salas add column if not exists foto_url text;

-- A foto fica na pasta do dono dentro de "avatares" (a política da v4 já cobre isso),
-- e só o dono consegue gravar a coluna (a política de update de "salas" já é do dono).
