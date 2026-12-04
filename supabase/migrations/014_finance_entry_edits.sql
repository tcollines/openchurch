-- ============================================================================
-- 014 · Administrator corrects or deletes money entries.
-- Adds who edited an entry, when, and what it was before (e.g. "Date was 15 Nov 2026").
-- Run BEFORE deploying the new backend. Safe to run more than once.
-- ============================================================================

ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS edited_by UUID;
ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS edited_at TIMESTAMP(3);
ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS edit_note TEXT NOT NULL DEFAULT '';
