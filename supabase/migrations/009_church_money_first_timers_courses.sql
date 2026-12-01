-- 009 · Church money, bacenta receipts, first timers and discipleship classes & lessons
-- Run in Supabase (SQL editor) BEFORE deploying the new backend. Safe to run more than once.

-- Helpers used by the row-level security policies (already present if 001 was run).
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS UUID LANGUAGE sql STABLE AS $$
    SELECT NULLIF(auth.jwt() -> 'app_metadata' ->> 'tenant_id', '')::uuid;
$$;
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') = 'PLATFORM_ADMIN', FALSE);
$$;

-- Bacenta / Campus money waits for Finance to confirm receipt before it counts as church money.
ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS receipt_status TEXT NOT NULL DEFAULT 'RECEIVED';
ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS confirmed_by   UUID;
ALTER TABLE public.finance_transactions ADD COLUMN IF NOT EXISTS confirmed_at   TIMESTAMP(3);

-- When a first timer became a member after their 4-Sunday follow-up.
ALTER TABLE public.members ADD COLUMN IF NOT EXISTS became_member_at TIMESTAMP(3);

-- Discipleship classes (courses) and their lessons.
CREATE TABLE IF NOT EXISTS public.discipleship_courses (
    id            UUID PRIMARY KEY,
    tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE ON UPDATE CASCADE,
    department_id UUID NOT NULL,
    name          TEXT NOT NULL,
    audience      TEXT NOT NULL DEFAULT '',
    created_by    UUID,
    created_at    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS discipleship_courses_tenant_id_idx ON public.discipleship_courses (tenant_id);

CREATE TABLE IF NOT EXISTS public.discipleship_lessons (
    id         UUID PRIMARY KEY,
    tenant_id  UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE ON UPDATE CASCADE,
    course_id  UUID NOT NULL REFERENCES public.discipleship_courses(id) ON DELETE CASCADE ON UPDATE CASCADE,
    position   INTEGER NOT NULL DEFAULT 1,
    title      TEXT NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS discipleship_lessons_tenant_id_course_id_idx ON public.discipleship_lessons (tenant_id, course_id);

-- Each session is one lesson of a class.
ALTER TABLE public.discipleship_classes ADD COLUMN IF NOT EXISTS course_id UUID;
ALTER TABLE public.discipleship_classes ADD COLUMN IF NOT EXISTS lesson_id UUID;

-- Tele Pastoring notes for each of a first timer's 4 Sundays.
CREATE TABLE IF NOT EXISTS public.first_timer_followups (
    id           UUID PRIMARY KEY,
    tenant_id    UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE ON UPDATE CASCADE,
    member_id    UUID NOT NULL,
    week_number  INTEGER NOT NULL,
    note         TEXT NOT NULL DEFAULT '',
    contact_mode TEXT NOT NULL DEFAULT '',
    completed_by UUID,
    completed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS first_timer_followups_member_id_week_number_key ON public.first_timer_followups (member_id, week_number);
CREATE INDEX IF NOT EXISTS first_timer_followups_tenant_id_idx ON public.first_timer_followups (tenant_id);

-- Tenant isolation for the new tables (the backend connects as the owner and is not affected).
DO $$
DECLARE tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['discipleship_courses', 'discipleship_lessons', 'first_timer_followups'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON public.%I;', tbl);
        EXECUTE format(
            'CREATE POLICY tenant_isolation_policy ON public.%I FOR ALL USING (public.is_platform_admin() OR tenant_id = public.current_tenant_id()) WITH CHECK (public.is_platform_admin() OR tenant_id = public.current_tenant_id());',
            tbl
        );
    END LOOP;
END $$;
