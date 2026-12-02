-- ============================================================================
-- 010 · Rename "Airport Stars" to "Ushers & Airport Stars"
-- Safe to run more than once. Only the display name changes; the code stays AIRPORT_STARS.
-- ============================================================================

-- 1. Existing churches: rename the core department (keeps any name a church set itself).
UPDATE public.departments
   SET name = 'Ushers & Airport Stars'
 WHERE code = 'AIRPORT_STARS' AND name = 'Airport Stars';

-- 2. New churches get the new name.
CREATE OR REPLACE FUNCTION public.fn_seed_tenant_departments()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    INSERT INTO public.departments (tenant_id, code, name, description)
    VALUES
        (NEW.id, 'ADMIN', 'Administration', 'Overall church oversight, attendance analytics, budgets, finance & serving members'),
        (NEW.id, 'FINANCE', 'Finance Department', 'Per-service Offertory, Tithe, Partner-linked Partnership, remittances & payouts'),
        (NEW.id, 'BACENTA', 'Bacenta Ministry', 'Micro-church home fellowships, outreach reports, member attendance & meeting offerings'),
        (NEW.id, 'AIRPORT_STARS', 'Ushers & Airport Stars', 'Service creation, rapid member check-in & first-timer registration'),
        (NEW.id, 'TELE_PASTORING', 'Tele Pastoring', '3-missed-services retention, physical/phone pastoral reachouts & 4-week soul follow-up'),
        (NEW.id, 'CHILDRENS_CHURCH', 'Children''s Church', 'Service-linked child check-in, child salvations & 3-missed-services guardian follow-up'),
        (NEW.id, 'CAMPUSES', 'Campuses Ministry', 'University & school campus fellowships, outreach reports, attendance & offerings'),
        (NEW.id, 'DISCIPLESHIP', 'Discipleship', 'Discipleship classes, member check-in and progress from enrolled to completed')
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END;
$$;
