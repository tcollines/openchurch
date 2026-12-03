-- ============================================================================
-- 011 · "Other income" finance category (contributions, fundraising, donations…)
-- Run this file ON ITS OWN first (Postgres must commit a new enum value before it
-- can be used), then run 012_benmp_birthdays_other_income.sql. Safe to run more than once.
-- Handles both type names: finance_category (SQL schema) and "FinanceCategory" (Prisma db push).
-- ============================================================================

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['finance_category', 'FinanceCategory'] LOOP
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = t AND typtype = 'e') THEN
            EXECUTE format('ALTER TYPE public.%I ADD VALUE IF NOT EXISTS %L', t, 'OTHER_INCOME');
        END IF;
    END LOOP;
END $$;
