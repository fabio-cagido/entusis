-- Migration 0012: Adiciona coluna is_focused em item_nodes para persistir tarefas marcadas "Em foco"
-- Não altera nem apaga dados existentes.
ALTER TABLE public.item_nodes
  ADD COLUMN IF NOT EXISTS is_focused boolean NOT NULL DEFAULT false;
