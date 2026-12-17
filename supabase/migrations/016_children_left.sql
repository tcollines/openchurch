-- ============================================================================
-- 016 · Children's Church: a child can be marked as left (moved, went up to the youth,
-- stopped coming). They're hidden from check-in but their history stays in reports.
-- Run BEFORE deploying the new backend. Safe to run more than once.
-- ============================================================================

ALTER TABLE public.children ADD COLUMN IF NOT EXISTS left_at TIMESTAMP(3);
ALTER TABLE public.children ADD COLUMN IF NOT EXISTS left_reason TEXT NOT NULL DEFAULT '';
