-- ============================================================================
-- 015 · BENMP payments can be corrected or deleted (Administration & Tele Pastoring head).
-- Adds who edited a payment, when, and what it was before (e.g. "Date was 03 Dec 2026").
-- Run BEFORE deploying the new backend. Safe to run more than once.
-- ============================================================================

ALTER TABLE public.benmp_payments ADD COLUMN IF NOT EXISTS edited_by UUID;
ALTER TABLE public.benmp_payments ADD COLUMN IF NOT EXISTS edited_at TIMESTAMP(3);
ALTER TABLE public.benmp_payments ADD COLUMN IF NOT EXISTS edit_note TEXT NOT NULL DEFAULT '';
