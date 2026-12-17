-- Ejecuta esto en Supabase (SQL Editor) para guardar progreso/preferencias.
create table if not exists public.os_visualized_progress (
  user_key text primary key,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.os_visualized_progress enable row level security;

-- Demo pública (anon): cualquiera con una clave puede leer/escribir su fila.
-- Para producción, reemplaza por auth.uid() y políticas basadas en usuario.
create policy "anon read own progress" on public.os_visualized_progress
  for select to anon using (true);
create policy "anon upsert own progress" on public.os_visualized_progress
  for insert to anon with check (true);
create policy "anon update own progress" on public.os_visualized_progress
  for update to anon using (true) with check (true);
