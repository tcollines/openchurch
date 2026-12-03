-- ============================================================================
-- 013 · BENMP pledges — how much each member promises to give each month.
-- Run BEFORE deploying the new backend. Safe to run more than once.
-- Needs 012 (benmp_payments and the row-level security helpers).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.benmp_pledges (
    id             UUID PRIMARY KEY,
    tenant_id      UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE ON UPDATE CASCADE,
    member_id      UUID NOT NULL,
    monthly_amount DOUBLE PRECISION NOT NULL CHECK (monthly_amount >= 0),
    starts_on      TEXT NOT NULL,
    active         BOOLEAN NOT NULL DEFAULT TRUE,
    recorded_by    UUID,
    created_at     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- One pledge per member in each church.
CREATE UNIQUE INDEX IF NOT EXISTS benmp_pledges_tenant_id_member_id_key ON public.benmp_pledges (tenant_id, member_id);

-- Tenant isolation (the backend connects as the owner and is not affected).
ALTER TABLE public.benmp_pledges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON public.benmp_pledges;
CREATE POLICY tenant_isolation_policy ON public.benmp_pledges FOR ALL
    USING (public.is_platform_admin() OR tenant_id = public.current_tenant_id())
    WITH CHECK (public.is_platform_admin() OR tenant_id = public.current_tenant_id());
