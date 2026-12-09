-- Migration 0013: Garante a coluna sort_order em public.projects para ordenação manual (drag-and-drop)
-- Idempotente e seguro: não altera nem apaga projetos existentes.
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS sort_order integer;
