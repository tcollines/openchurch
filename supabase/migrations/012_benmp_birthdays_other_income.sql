-- ============================================================================
-- 012 · BENMP payments, member birthdays and other income
-- Run AFTER 011_other_income_enum.sql, and BEFORE deploying the new backend.
-- Safe to run more than once.
-- Midweek & special service collections joining the church pool needs no change here:
-- it is worked out from each service's category.
-- ============================================================================

-- Helpers used by the row-level security policies (already present if 001 was run).
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS UUID LANGUAGE sql STABLE AS $$
    SELECT NULLIF(auth.jwt() -> 'app_metadata' ->> 'tenant_id', '')::uuid;
$$;
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') = 'PLATFORM_ADMIN', FALSE);
$$;

-- 1. Birthdays: day and month only (no year), for the end-of-month celebration.
ALTER TABLE public.members ADD COLUMN IF NOT EXISTS birth_day   INTEGER;
ALTER TABLE public.members ADD COLUMN IF NOT EXISTS birth_month INTEGER;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'members_birthday_check') THEN
        ALTER TABLE public.members ADD CONSTRAINT members_birthday_check CHECK (
            (birth_day IS NULL AND birth_month IS NULL)
            OR (birth_day BETWEEN 1 AND 31 AND birth_month BETWEEN 1 AND 12)
        );
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS members_tenant_birth_month_idx ON public.members (tenant_id, birth_month);

-- 2. Other income: where it came from (the purpose goes in description).
ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS income_source TEXT;
ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS received_from TEXT NOT NULL DEFAULT '';

-- 3. BENMP — a church partnership banked separately, recorded per member by Tele Pastoring.
CREATE TABLE IF NOT EXISTS public.benmp_payments (
    id             UUID PRIMARY KEY,
    tenant_id      UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE ON UPDATE CASCADE,
    member_id      UUID NOT NULL,
    amount         DOUBLE PRECISION NOT NULL CHECK (amount > 0),
    paid_on        TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'Cash',
    note           TEXT NOT NULL DEFAULT '',
    recorded_by    UUID,
    created_at     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS benmp_payments_tenant_id_member_id_idx ON public.benmp_payments (tenant_id, member_id);
CREATE INDEX IF NOT EXISTS benmp_payments_tenant_id_paid_on_idx ON public.benmp_payments (tenant_id, paid_on);

-- Tenant isolation (the backend connects as the owner and is not affected).
ALTER TABLE public.benmp_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON public.benmp_payments;
CREATE POLICY tenant_isolation_policy ON public.benmp_payments FOR ALL
    USING (public.is_platform_admin() OR tenant_id = public.current_tenant_id())
    WITH CHECK (public.is_platform_admin() OR tenant_id = public.current_tenant_id());
