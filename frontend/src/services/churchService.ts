import { CORE_DEPT_LABEL, departmentLabel } from '@/shared/deptLook';
import {
  AbsenteeStatus,
  DepartmentCode,
  FellowshipUnitType,
  FinanceCategory,
  FinanceScope,
  FinanceType,
  ReachoutMode,
  RequisitionStatus,
  ServiceCategory,
  ServiceStatus,
  SoulSourceType,
  SoulStatus,
  UserRole,
  WorkflowStatus,
} from '@/shared/enums';
import { formatDate, formatPhoneNumber, getChildAgeGroup } from '@/shared/formatters';
import {
  AbsenteeFollowup,
  Child,
  ChildAttendance,
  Department,
  DeptContribution,
  FellowshipMeeting,
  FellowshipMeetingAttendance,
  FellowshipOutreach,
  FellowshipUnit,
  FinanceTransaction,
  Member,
  Partner,
  Requisition,
  RequisitionAccountability,
  DiscipleshipClass,
  DiscipleshipEnrollment,
  DiscipleshipAttendance,
  DiscipleshipSettings,
  DiscipleshipCourse,
  DiscipleshipLesson,
  FirstTimerFollowup,
  BenmpPayment,
  BenmpPledge,
  AccountabilityItem,
  RequisitionLineItem,
  Service,
  ServiceAttendance,
  ServingMember,
  SoulFollowupWeek,
  SoulWon,
  SubscriptionPayment,
  TeleReachout,
  Tenant,
  User,
  Workplan,
  WorkplanItem,
} from '@/shared/types';
import {
  buildInitialSeedDatabase,
  createDepartmentsForTenant,
  OpenChurchDatabase,
} from './seedData';
import { apiClient, getStoredToken } from './apiClient';
import { clearSyncQueueForTenant, enqueueSync, flushSync, getFailedOps, getPendingOps, retryFailedSync } from './syncQueue';

export interface PastorVerificationInfo {
  sent: boolean;
  status: 'INVITE_SENT' | 'MAGIC_LINK_SENT' | 'MISSING_SERVICE_KEY' | 'FAILED' | 'BACKEND_OFFLINE';
  recipientEmail: string;
  welcomeUrl?: string;
  message: string;
}

const LEGACY_STORAGE_KEY = 'open_church_multitenant_db_v1';
const STORAGE_KEY = 'open_church_multitenant_db_v2';

type Listener = () => void;
const listeners = new Set<Listener>();

const uid = (_prefix?: string): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

/** The amount a requisition asks Administration for: total cost minus the department's own contribution. */
export const requisitionAsk = (r: Pick<Requisition, 'totalAmount' | 'deptContributionAmount'>): number =>
  Math.max(0, Number(r.totalAmount) - Number(r.deptContributionAmount || 0));

const loadDb = (): OpenChurchDatabase => {
  try {
    // Purge legacy v1 demo cache if present
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as OpenChurchDatabase;
    }
  } catch (err) {
    console.error('Failed reading Open Church local store, initializing clean store:', err);
  }
  const clean = buildInitialSeedDatabase();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  return clean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Bring stores saved before subscriptions existed up to date: every church gets a fresh 7-day trial. */
const migrateDb = (db: OpenChurchDatabase): OpenChurchDatabase => {
  let changed = false;
  if (!Array.isArray(db.subscriptionPayments)) {
    db.subscriptionPayments = [];
    changed = true;
  }
  if (!Array.isArray(db.requisitionAccountabilities)) {
    db.requisitionAccountabilities = [];
    changed = true;
  }
  for (const k of ['discipleshipClasses', 'discipleshipEnrollments', 'discipleshipAttendance', 'discipleshipSettings', 'discipleshipCourses', 'discipleshipLessons', 'firstTimerFollowups', 'benmpPayments', 'benmpPledges'] as const) {
    if (!Array.isArray(db[k])) {
      (db as unknown as Record<string, unknown[]>)[k] = [];
      changed = true;
    }
  }
  if (!db.users.some((u) => u.email.toLowerCase() === 'tcollines004@gmail.com')) {
    db.users.unshift({
      id: 'u-platform-collines',
      tenantId: null,
      fullName: 'Collines (Network Council)',
      email: 'tcollines004@gmail.com',
      phoneNumber: '+256 770 000004',
      role: UserRole.PLATFORM_ADMIN,
      departmentId: null,
      fellowshipUnitId: null,
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    changed = true;
  }
  for (const t of db.tenants) {
    if (!t.subscriptionStatus) {
      t.subscriptionStatus = 'TRIALING';
      t.trialEndsAt = new Date(Date.now() + 7 * DAY_MS).toISOString();
      changed = true;
    }
    if (!t.monthlyFee) {
      t.monthlyFee = 50000;
      changed = true;
    }
  }
  if (changed) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      /* ignore */
    }
  }
  return db;
};

let dbCache: OpenChurchDatabase = migrateDb(loadDb());

/** Record lists that are saved to the server through the sync queue (see syncQueue.ts). */
const SYNCED_KEYS = [
  'members',
  'children',
  'servingMembers',
  'services',
  'serviceAttendance',
  'childAttendance',
  'partners',
  'deptContributions',
  'workplans',
  'requisitions',
  'financeTransactions',
  'fellowshipUnits',
  'fellowshipMeetings',
  'fellowshipMeetingAttendance',
  'fellowshipOutreaches',
  'teleReachouts',
  'absenteeFollowups',
  'soulsWon',
  'soulFollowupWeeks',
  'requisitionAccountabilities',
  'discipleshipClasses',
  'discipleshipEnrollments',
  'discipleshipAttendance',
  'discipleshipSettings',
  'discipleshipCourses',
  'discipleshipLessons',
  'firstTimerFollowups',
  'benmpPayments',
  'benmpPledges',
] as const;
type SyncedKey = (typeof SYNCED_KEYS)[number];
type WithId = { id: string; tenantId?: string };
const listOf = (db: OpenChurchDatabase, k: SyncedKey) => ((db[k] as unknown as WithId[] | undefined) ?? []);

/** While > 0, saves come from the server and must not be sent back to it. */
let applyingServerData = 0;
let lastFailedRetryAt = 0;

const snapshotSynced = () => {
  const snap = {} as Record<SyncedKey, Map<string, string>>;
  for (const k of SYNCED_KEYS) snap[k] = new Map(listOf(dbCache, k).map((r) => [r.id, JSON.stringify(r)]));
  return snap;
};

/** Queue every record that was added, changed or deleted by a save. */
const queueChanges = (before: Record<SyncedKey, Map<string, string>>) => {
  const ops: Parameters<typeof enqueueSync>[0] = [];
  for (const k of SYNCED_KEYS) {
    const prev = before[k];
    const seen = new Set<string>();
    for (const r of listOf(dbCache, k)) {
      if (!r?.id) continue;
      seen.add(r.id);
      const json = JSON.stringify(r);
      if (prev.get(r.id) !== json) ops.push({ entity: k, op: 'upsert', id: r.id, record: JSON.parse(json) });
    }
    for (const id of prev.keys()) if (!seen.has(id)) ops.push({ entity: k, op: 'delete', id });
  }
  enqueueSync(ops);
};

const saveDb = (updater: (draft: OpenChurchDatabase) => void): void => {
  const before = applyingServerData ? null : snapshotSynced();
  updater(dbCache);
  if (before) queueChanges(before);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(dbCache));
  } catch (err) {
    console.error('Failed persisting Open Church store:', err);
  }
  listeners.forEach((fn) => fn());
};

export const subscribeToChurchStore = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const resetDemoDatabase = (): void => {
  dbCache = migrateDb(buildInitialSeedDatabase());
  localStorage.setItem(STORAGE_KEY, JSON.stringify(dbCache));
  listeners.forEach((fn) => fn());
};

// ─── PLATFORM & MULTI-TENANT SERVICE ──────────────────────────────────────────

export const PlatformService = {
  getTenants(): Tenant[] {
    return [...dbCache.tenants].sort((a, b) => a.name.localeCompare(b.name));
  },

  getTenantById(tenantId: string | null): Tenant | null {
    if (!tenantId) return null;
    return dbCache.tenants.find((t) => t.id === tenantId) ?? null;
  },

  createTenant(input: {
    name: string;
    slug: string;
    currency: string;
    city: string;
    country: string;
    adminName: string;
    adminEmail: string;
    adminPhone: string;
    logoUrl?: string;
    shortName?: string;
    address?: string;
    phone?: string;
    email?: string;
    timezone?: string;
    launchDate?: string;
    /** Lead pastor — gets full church oversight (Administration dashboard). Skipped if same email as admin. */
    leadPastor?: { name: string; email: string; phone: string } | null;
    /** Optional department heads, created with that department's HOD login. */
    departmentHeads?: { code: DepartmentCode; name: string; email: string; phone: string }[];
  }): { tenant: Tenant; adminUser: User; users: User[] } {
    const tenantId = uid('t');
    const now = new Date().toISOString();
    const tenant: Tenant = {
      id: tenantId,
      name: input.name.trim(),
      slug: input.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-'),
      logoUrl: input.logoUrl || '/logo.jpg',
      currency: input.currency || 'UGX',
      city: input.city.trim(),
      country: input.country.trim(),
      status: 'ACTIVE',
      subscriptionStatus: 'TRIALING',
      monthlyFee: 50000,
      trialEndsAt: new Date(Date.now() + 7 * DAY_MS).toISOString(),
      createdAt: now,
      shortName: input.shortName?.trim() || undefined,
      address: input.address?.trim() || undefined,
      phone: input.phone ? formatPhoneNumber(input.phone) : undefined,
      email: input.email?.trim().toLowerCase() || undefined,
      timezone: input.timezone || undefined,
      launchDate: input.launchDate || undefined,
    };
    const depts = createDepartmentsForTenant(tenantId);
    const adminDept = depts.find((d) => d.code === DepartmentCode.ADMIN)!;
    const adminUser: User = {
      id: uid('u'),
      tenantId,
      fullName: input.adminName.trim(),
      email: input.adminEmail.trim().toLowerCase(),
      phoneNumber: formatPhoneNumber(input.adminPhone),
      role: UserRole.ADMIN,
      departmentId: adminDept.id,
      fellowshipUnitId: null,
      isActive: true,
      createdAt: now,
    };

    const HOD_ROLE: Partial<Record<DepartmentCode, UserRole>> = {
      [DepartmentCode.FINANCE]: UserRole.FINANCE_HOD,
      [DepartmentCode.BACENTA]: UserRole.BACENTA_HOD,
      [DepartmentCode.AIRPORT_STARS]: UserRole.AIRPORT_HOD,
      [DepartmentCode.TELE_PASTORING]: UserRole.TELE_HOD,
      [DepartmentCode.CHILDRENS_CHURCH]: UserRole.CHILDREN_HOD,
      [DepartmentCode.CAMPUSES]: UserRole.CAMPUS_HOD,
      [DepartmentCode.DISCIPLESHIP]: UserRole.DISCIPLESHIP_HOD,
      [DepartmentCode.ADMIN]: UserRole.ADMIN,
    };
    const taken = new Set([adminUser.email, ...dbCache.users.map((u) => u.email.toLowerCase())]);
    const extra: User[] = [];
    const makeUser = (name: string, email: string, phone: string, role: UserRole, departmentId: string) => {
      const e = email.trim().toLowerCase();
      if (!name.trim() || !e || taken.has(e)) return;
      taken.add(e);
      extra.push({
        id: uid('u'),
        tenantId,
        fullName: name.trim(),
        email: e,
        phoneNumber: formatPhoneNumber(phone || ''),
        role,
        departmentId,
        fellowshipUnitId: null,
        isActive: true,
        createdAt: now,
      });
    };
    if (input.leadPastor) {
      makeUser(input.leadPastor.name, input.leadPastor.email, input.leadPastor.phone, UserRole.ADMIN, adminDept.id);
    }
    for (const h of input.departmentHeads ?? []) {
      const dept = depts.find((d) => d.code === h.code);
      const role = HOD_ROLE[h.code];
      if (dept && role) makeUser(h.name, h.email, h.phone, role, dept.id);
    }

    saveDb((draft) => {
      draft.tenants.push(tenant);
      draft.departments.push(...depts);
      draft.users.push(adminUser, ...extra);
    });

    return { tenant, adminUser, users: [adminUser, ...extra] };
  },

  /** Merge backend-returned tenant, departments and users into the local store so fresh devices/sessions work immediately. */
  syncBackendEntities(payload: {
    tenant?: Tenant | null;
    departments?: Department[];
    users?: User[];
  }): User | null {
    let resolvedFirstUser: User | null = null;
    saveDb((draft) => {
      if (payload.tenant) {
        const normalizedTenant: Tenant = {
          ...payload.tenant,
          monthlyFee: Number(payload.tenant.monthlyFee ?? 50000),
          subscriptionStatus: (payload.tenant.subscriptionStatus || 'TRIALING') as Tenant['subscriptionStatus'],
          status: (payload.tenant.status || 'ACTIVE') as Tenant['status'],
        };
        const idx = draft.tenants.findIndex(
          (t) => t.id === normalizedTenant.id || t.slug === normalizedTenant.slug
        );
        if (idx >= 0) {
          draft.tenants[idx] = { ...draft.tenants[idx], ...normalizedTenant };
        } else {
          draft.tenants.push(normalizedTenant);
        }

        // Ensure all 7 departments exist for this tenant
        if (payload.departments && payload.departments.length > 0) {
          for (const d of payload.departments) {
            const dIdx = draft.departments.findIndex(
              (existing) =>
                existing.id === d.id ||
                (existing.tenantId === d.tenantId && existing.code === d.code)
            );
            if (dIdx >= 0) {
              draft.departments[dIdx] = d;
            } else {
              draft.departments.push(d);
            }
          }
        } else if (!draft.departments.some((d) => d.tenantId === normalizedTenant.id)) {
          draft.departments.push(...createDepartmentsForTenant(normalizedTenant.id));
        }
      }

      for (const u of payload.users ?? []) {
        const uIdx = draft.users.findIndex(
          (existing) =>
            existing.id === u.id || existing.email.toLowerCase() === u.email.toLowerCase()
        );
        if (uIdx >= 0) {
          draft.users[uIdx] = { ...draft.users[uIdx], ...u };
          if (!resolvedFirstUser) resolvedFirstUser = draft.users[uIdx];
        } else {
          draft.users.push(u);
          if (!resolvedFirstUser) resolvedFirstUser = u;
        }
      }
    });
    return resolvedFirstUser;
  },

  /** Provision church on Supabase PostgreSQL via backend API and dispatch Pastor verification invite email. */
  async provisionTenantRemote(input: {
    name: string;
    slug: string;
    currency: string;
    city: string;
    country: string;
    adminName: string;
    adminEmail: string;
    adminPhone: string;
    logoUrl?: string;
    shortName?: string;
    address?: string;
    phone?: string;
    email?: string;
    timezone?: string;
    launchDate?: string;
    leadPastor?: { name: string; email: string; phone: string } | null;
    departmentHeads?: { code: DepartmentCode; name: string; email: string; phone: string }[];
  }): Promise<{
    tenant: Tenant;
    adminUser: User;
    users: User[];
    verification: PastorVerificationInfo;
  }> {
    try {
      const res = await apiClient.post<{
        tenant: Tenant;
        departments: Department[];
        adminUser: User;
        users: User[];
        verification: PastorVerificationInfo;
      }>('/platform/tenants', input);

      const enrichedTenant: Tenant = {
        ...res.tenant,
        shortName: input.shortName?.trim() || undefined,
        address: input.address?.trim() || undefined,
        phone: input.phone ? formatPhoneNumber(input.phone) : undefined,
        email: input.email?.trim().toLowerCase() || undefined,
        timezone: input.timezone || undefined,
        launchDate: input.launchDate || undefined,
      };

      PlatformService.syncBackendEntities({
        tenant: enrichedTenant,
        departments: res.departments,
        users: res.users,
      });

      return {
        tenant: enrichedTenant,
        adminUser: res.adminUser,
        users: res.users,
        verification: res.verification,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // If it's a validation/auth error from the backend, surface it unless it's a network failure
      if (msg && !/failed to fetch|networkerror|load failed/i.test(msg)) {
        throw err;
      }
      // Offline fallback so local preview still works if backend server isn't running
      const local = PlatformService.createTenant(input);
      const pastorEmail = (input.leadPastor?.email || input.adminEmail).trim().toLowerCase();
      return {
        ...local,
        verification: {
          sent: false,
          status: 'BACKEND_OFFLINE',
          recipientEmail: pastorEmail,
          message:
            'Saved locally, but the backend server was unreachable so the verification email was not dispatched.',
        },
      };
    }
  },

  async resendPastorInvite(
    tenantId: string,
    email?: string
  ): Promise<PastorVerificationInfo> {
    const res = await apiClient.post<{ verification: PastorVerificationInfo }>(
      `/platform/tenants/${tenantId}/resend-invite`,
      email ? { email } : {}
    );
    return res.verification;
  },

  /**
   * Resets all roles, team logins, custom departments, members, services, attendance,
   * finances and ministry records for a church — keeping ONLY the signed-in Administrator,
   * core departments, church profile and subscription.
   */
  async resetChurchData(input: {
    tenantId: string;
    adminUserId: string;
    confirmChurchName: string;
  }): Promise<void> {
    const tenant = dbCache.tenants.find((t) => t.id === input.tenantId);
    if (!tenant) throw new Error('Church not found.');

    const normalizeName = (s?: string | null) =>
      (s || '')
        .trim()
        .toLowerCase()
        .replace(/[\u2013\u2014-]+/g, '-')
        .replace(/\s+/g, ' ');

    const typed = normalizeName(input.confirmChurchName);
    if (
      !typed ||
      (typed !== normalizeName(tenant.name) &&
        (!tenant.shortName || typed !== normalizeName(tenant.shortName)))
    ) {
      throw new Error(`Please type "${tenant.name}" accurately to confirm.`);
    }

    // Stop and clear any queued offline mutations for this church before resetting
    clearSyncQueueForTenant(input.tenantId);

    let remoteDepartments: Department[] | null = null;
    let remoteAdmin: User | null = null;

    if (getStoredToken()) {
      try {
        const res = await apiClient.post<{
          ok: boolean;
          tenant: Tenant;
          departments: Department[];
          adminUser: User;
        }>('/admin/reset-church-data', {
          confirmChurchName: input.confirmChurchName.trim(),
        });
        remoteDepartments = res.departments;
        remoteAdmin = res.adminUser;
      } catch (err) {
        if (!/failed to fetch|networkerror|load failed/i.test(err instanceof Error ? err.message : String(err))) {
          throw err;
        }
      }
    }

    applyingServerData++;
    try {
      saveDb((draft) => {
        const tid = input.tenantId;
        const keepOther = <T extends { tenantId: string }>(arr: T[] | undefined) =>
          (arr ?? []).filter((item) => item.tenantId !== tid);

        draft.members = keepOther(draft.members);
        draft.children = keepOther(draft.children);
        draft.servingMembers = keepOther(draft.servingMembers);
        draft.services = keepOther(draft.services);
        draft.serviceAttendance = keepOther(draft.serviceAttendance);
        draft.childAttendance = keepOther(draft.childAttendance);
        draft.partners = keepOther(draft.partners);
        draft.deptContributions = keepOther(draft.deptContributions);
        draft.workplans = keepOther(draft.workplans);
        draft.requisitions = keepOther(draft.requisitions);
        draft.requisitionAccountabilities = keepOther(draft.requisitionAccountabilities);
        draft.financeTransactions = keepOther(draft.financeTransactions);
        draft.fellowshipUnits = keepOther(draft.fellowshipUnits);
        draft.fellowshipMeetings = keepOther(draft.fellowshipMeetings);
        draft.fellowshipMeetingAttendance = keepOther(draft.fellowshipMeetingAttendance);
        draft.fellowshipOutreaches = keepOther(draft.fellowshipOutreaches);
        draft.teleReachouts = keepOther(draft.teleReachouts);
        draft.absenteeFollowups = keepOther(draft.absenteeFollowups);
        draft.soulsWon = keepOther(draft.soulsWon);
        draft.soulFollowupWeeks = keepOther(draft.soulFollowupWeeks);
        draft.discipleshipClasses = keepOther(draft.discipleshipClasses);
        draft.discipleshipEnrollments = keepOther(draft.discipleshipEnrollments);
        draft.discipleshipAttendance = keepOther(draft.discipleshipAttendance);
        draft.discipleshipSettings = keepOther(draft.discipleshipSettings);
        draft.discipleshipCourses = keepOther(draft.discipleshipCourses);
        draft.discipleshipLessons = keepOther(draft.discipleshipLessons);
        draft.firstTimerFollowups = keepOther(draft.firstTimerFollowups);
        draft.benmpPayments = keepOther(draft.benmpPayments);
        draft.benmpPledges = keepOther(draft.benmpPledges);

        // Keep core departments (remove custom departments for this church)
        if (remoteDepartments && remoteDepartments.length > 0) {
          draft.departments = [
            ...draft.departments.filter((d) => d.tenantId !== tid),
            ...remoteDepartments,
          ];
        } else {
          const keptCore = draft.departments.filter(
            (d) => d.tenantId === tid && d.code !== DepartmentCode.CUSTOM
          );
          draft.departments = [
            ...draft.departments.filter((d) => d.tenantId !== tid),
            ...(keptCore.length > 0 ? keptCore : createDepartmentsForTenant(tid)),
          ];
        }

        const adminDept = draft.departments.find(
          (d) => d.tenantId === tid && d.code === DepartmentCode.ADMIN
        );

        // Keep ONLY the signed-in Church Administrator for this church
        draft.users = draft.users
          .filter((u) => u.tenantId !== tid || u.id === input.adminUserId)
          .map((u) =>
            u.id === input.adminUserId
              ? remoteAdmin
                ? { ...u, ...remoteAdmin }
                : {
                    ...u,
                    role: UserRole.ADMIN,
                    departmentId: adminDept?.id ?? null,
                    fellowshipUnitId: null,
                    isActive: true,
                  }
              : u
          );
      });
    } finally {
      applyingServerData--;
    }

    try {
      localStorage.removeItem(`open_church_notifications_read_${input.adminUserId}`);
      window.dispatchEvent(new Event('oc-notifications-read'));
    } catch {
      /* ignore */
    }
  },

  /** Pull live multi-tenant snapshot from backend Prisma -> Supabase PostgreSQL once authenticated. */
  async hydrateFromBackendBootstrap(): Promise<void> {
    try {
      // Changes the server refused earlier get another go (at most every 5 minutes).
      if (Date.now() - lastFailedRetryAt > 5 * 60_000) {
        lastFailedRetryAt = Date.now();
        retryFailedSync();
      }
      // Send anything still waiting first, so the server's copy is up to date.
      await flushSync();
      const snap = await apiClient.get<Partial<OpenChurchDatabase>>('/bootstrap');
      if (!snap || !Array.isArray(snap.tenants) || !Array.isArray(snap.users)) return;
      applyingServerData++;
      try {
      saveDb((draft) => {
        draft.tenants = snap.tenants!.map((t) => ({
          ...t,
          monthlyFee: Number(t.monthlyFee ?? 50000),
        }));
        if (Array.isArray(snap.departments)) draft.departments = snap.departments;
        draft.users = snap.users!;
        if (Array.isArray(snap.members)) draft.members = snap.members;
        if (Array.isArray(snap.children)) draft.children = snap.children;
        if (Array.isArray(snap.servingMembers)) draft.servingMembers = snap.servingMembers;
        if (Array.isArray(snap.services)) draft.services = snap.services;
        if (Array.isArray(snap.serviceAttendance)) draft.serviceAttendance = snap.serviceAttendance;
        if (Array.isArray(snap.childAttendance)) draft.childAttendance = snap.childAttendance;
        if (Array.isArray(snap.partners)) draft.partners = snap.partners;
        if (Array.isArray(snap.deptContributions)) draft.deptContributions = snap.deptContributions;
        if (Array.isArray(snap.workplans)) draft.workplans = snap.workplans;
        if (Array.isArray(snap.requisitions)) draft.requisitions = snap.requisitions;
        if (Array.isArray(snap.financeTransactions)) draft.financeTransactions = snap.financeTransactions;
        if (Array.isArray(snap.fellowshipUnits)) draft.fellowshipUnits = snap.fellowshipUnits;
        if (Array.isArray(snap.fellowshipMeetings)) draft.fellowshipMeetings = snap.fellowshipMeetings;
        if (Array.isArray(snap.fellowshipMeetingAttendance)) {
          draft.fellowshipMeetingAttendance = snap.fellowshipMeetingAttendance;
        }
        if (Array.isArray(snap.fellowshipOutreaches)) draft.fellowshipOutreaches = snap.fellowshipOutreaches;
        if (Array.isArray(snap.teleReachouts)) draft.teleReachouts = snap.teleReachouts;
        if (Array.isArray(snap.absenteeFollowups)) draft.absenteeFollowups = snap.absenteeFollowups;
        if (Array.isArray(snap.soulsWon)) draft.soulsWon = snap.soulsWon;
        if (Array.isArray(snap.soulFollowupWeeks)) draft.soulFollowupWeeks = snap.soulFollowupWeeks;
        if (Array.isArray(snap.requisitionAccountabilities)) draft.requisitionAccountabilities = snap.requisitionAccountabilities;
        if (Array.isArray(snap.discipleshipClasses)) draft.discipleshipClasses = snap.discipleshipClasses;
        if (Array.isArray(snap.discipleshipEnrollments)) draft.discipleshipEnrollments = snap.discipleshipEnrollments;
        if (Array.isArray(snap.discipleshipAttendance)) draft.discipleshipAttendance = snap.discipleshipAttendance;
        if (Array.isArray(snap.discipleshipSettings)) draft.discipleshipSettings = snap.discipleshipSettings;
        if (Array.isArray(snap.discipleshipCourses)) draft.discipleshipCourses = snap.discipleshipCourses;
        if (Array.isArray(snap.discipleshipLessons)) draft.discipleshipLessons = snap.discipleshipLessons;
        if (Array.isArray(snap.firstTimerFollowups)) draft.firstTimerFollowups = snap.firstTimerFollowups;
        if (Array.isArray(snap.benmpPayments)) draft.benmpPayments = snap.benmpPayments;
        if (Array.isArray(snap.benmpPledges)) draft.benmpPledges = snap.benmpPledges.map((p) => ({ ...p, monthlyAmount: Number(p.monthlyAmount) }));
        if (Array.isArray(snap.subscriptionPayments)) {
          draft.subscriptionPayments = snap.subscriptionPayments.map((p) => ({
            ...p,
            amount: Number(p.amount),
          }));
        }
        // Changes made on this phone that haven't reached the server yet stay visible.
        // (Including ones the server refused, so nothing recorded here disappears from this phone.)
        for (const op of [...getFailedOps(), ...getPendingOps()]) {
          const k = op.entity as SyncedKey;
          if (!SYNCED_KEYS.includes(k)) continue;
          const list = listOf(draft, k).filter((r) => r.id !== op.id);
          if (op.op === 'upsert' && op.record) list.push(op.record as unknown as WithId);
          (draft as unknown as Record<string, WithId[]>)[k] = list;
        }
      });
      } finally {
        applyingServerData--;
      }
      // Changes the server refused earlier (e.g. a Bacenta whose leader login wasn't there yet) get another go.
    } catch {
      // Ignore if token expired or offline
    }
  },

  toggleTenantStatus(tenantId: string): void {
    saveDb((draft) => {
      const t = draft.tenants.find((item) => item.id === tenantId);
      if (t) {
        t.status = t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      }
    });
  },

  getAllUsers(): User[] {
    return [...dbCache.users];
  },

  getUsersForTenant(tenantId: string): User[] {
    return dbCache.users.filter((u) => u.tenantId === tenantId);
  },

  createUser(input: {
    tenantId: string;
    fullName: string;
    email: string;
    phoneNumber: string;
    role: UserRole;
    departmentId: string | null;
    fellowshipUnitId?: string | null;
    id?: string;
  }): User {
    const newUser: User = {
      id: input.id ?? uid('u'),
      tenantId: input.tenantId,
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      phoneNumber: formatPhoneNumber(input.phoneNumber),
      role: input.role,
      departmentId: input.departmentId,
      fellowshipUnitId: input.fellowshipUnitId ?? null,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.users.push(newUser);
    });

    // Persist to Supabase PostgreSQL & automatically email their department invite link
    void apiClient
      .post<{ user: User }>('/users', { ...input, id: newUser.id }, { tenantId: input.tenantId })
      .then((res) => {
        if (res?.user) {
          saveDb((draft) => {
            const idx = draft.users.findIndex(
              (u) => u.id === newUser.id || u.email.toLowerCase() === res.user.email.toLowerCase()
            );
            if (idx >= 0) {
              draft.users[idx] = { ...draft.users[idx], ...res.user };
            }
          });
        }
      })
      .catch(() => {
        // Offline preview fallback keeps local user entry
      });

    return newUser;
  },

  /**
   * Make a login and wait for the server to confirm it (it also emails the invite).
   * Used when other records point at the new login, so they never reach the server before it.
   */
  async createUserConfirmed(input: {
    tenantId: string;
    fullName: string;
    email: string;
    phoneNumber: string;
    role: UserRole;
    departmentId: string | null;
    fellowshipUnitId?: string | null;
  }): Promise<User> {
    const id = uid('u');
    let res: { user: User };
    try {
      res = await apiClient.post<{ user: User }>('/users', { ...input, id }, { tenantId: input.tenantId });
    } catch (err) {
      if (isOffline(err)) throw new Error('You’re offline. Connect to the internet to give them a login.');
      throw err;
    }
    const base: User = {
      id,
      tenantId: input.tenantId,
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      phoneNumber: formatPhoneNumber(input.phoneNumber),
      role: input.role,
      departmentId: input.departmentId,
      fellowshipUnitId: input.fellowshipUnitId ?? null,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    const user: User = res?.user ? { ...base, ...res.user } : base;
    saveDb((draft) => {
      draft.users = draft.users.filter((u) => u.id !== user.id);
      draft.users.push(user);
    });
    return user;
  },

  async updateUser(
    userId: string,
    input: {
      fullName?: string;
      email?: string;
      phoneNumber?: string;
      role?: UserRole;
      departmentId?: string | null;
      fellowshipUnitId?: string | null;
      isActive?: boolean;
    }
  ): Promise<{ user: User; invite?: DepartmentInviteResult | null }> {
    const existing = dbCache.users.find((u) => u.id === userId);
    if (!existing) throw new Error('Team member login not found');

    const payload = {
      ...input,
      ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
      ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() } : {}),
      ...(input.phoneNumber !== undefined
        ? { phoneNumber: input.phoneNumber.trim() ? formatPhoneNumber(input.phoneNumber) : '' }
        : {}),
    };

    if (payload.email !== undefined) {
      const conflict = dbCache.users.find(
        (u) => u.id !== userId && u.email.toLowerCase() === payload.email!.toLowerCase()
      );
      if (conflict) {
        throw new Error(`${payload.email} already has an Open Church login.`);
      }
    }

    let serverInvite: DepartmentInviteResult | null = null;
    let updatedFromServer: User | null = null;

    if (getStoredToken()) {
      try {
        const res = await apiClient.patch<{ user: User; invite?: DepartmentInviteResult | null }>(
          `/users/${userId}`,
          payload,
          existing.tenantId ? { tenantId: existing.tenantId } : undefined
        );
        updatedFromServer = res.user;
        serverInvite = res.invite ?? null;
      } catch (err) {
        if (!isOffline(err)) throw err;
      }
    }

    let finalUser: User = existing;
    saveDb((draft) => {
      const idx = draft.users.findIndex((u) => u.id === userId);
      if (idx >= 0) {
        draft.users[idx] = {
          ...draft.users[idx],
          ...(updatedFromServer ?? payload),
        };
        finalUser = draft.users[idx];
      }
      // Keep linked church Member record's name & phone aligned
      const linkedMemberIds = new Set(
        draft.servingMembers.filter((s) => s.userId === userId).map((s) => s.memberId)
      );
      if (linkedMemberIds.size > 0 && (payload.fullName || payload.phoneNumber)) {
        for (const m of draft.members) {
          if (linkedMemberIds.has(m.id)) {
            if (payload.fullName) m.fullName = payload.fullName;
            if (payload.phoneNumber) m.phoneNumber = payload.phoneNumber;
          }
        }
      }
    });

    return { user: finalUser, invite: serverInvite };
  },
};

// ─── DEPARTMENTS & UNIVERSAL HOD "MORE" SERVICE ───────────────────────────────

export const DepartmentService = {
  getDepartmentById(departmentId: string | null | undefined): Department | null {
    return departmentId ? dbCache.departments.find((d) => d.id === departmentId) ?? null : null;
  },

  /** The church's own departments (Choir, Ushering…), beyond the core ones. */
  getCustomDepartments(tenantId: string): Department[] {
    return dbCache.departments.filter((d) => d.tenantId === tenantId && d.code === DepartmentCode.CUSTOM).sort((a, b) => a.name.localeCompare(b.name));
  },

  /** Administration adds a department. Created on the server (Administration only), then kept locally. */
  async createDepartment(input: { tenantId: string; name: string; description: string; icon: string; color: string }): Promise<Department> {
    const name = input.name.trim();
    if (name.length < 2) throw new Error('Give the department a name.');
    const taken = dbCache.departments.some((d) => d.tenantId === input.tenantId && d.name.trim().toLowerCase() === name.toLowerCase());
    if (taken) throw new Error(`There’s already a department called ${name}.`);
    const res = await apiClient.post<{ department: Department }>(
      '/departments',
      { name, description: input.description.trim(), icon: input.icon, color: input.color },
      { tenantId: input.tenantId }
    );
    const dept = res.department;
    saveDb((draft) => {
      draft.departments = draft.departments.filter((d) => d.id !== dept.id);
      draft.departments.push(dept);
    });
    return dept;
  },

  /** Administration renames a department. Saved on the server first, then kept locally. */
  async renameDepartment(tenantId: string, departmentId: string, name: string): Promise<Department> {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (clean.length < 2) throw new Error('Give the department a name.');
    const dept = dbCache.departments.find((d) => d.id === departmentId && d.tenantId === tenantId);
    if (!dept) throw new Error('Department not found.');
    if (dbCache.departments.some((d) => d.tenantId === tenantId && d.id !== departmentId && d.name.trim().toLowerCase() === clean.toLowerCase())) {
      throw new Error(`There’s already a department called ${clean}.`);
    }
    const res = await apiClient.patch<{ department: Department }>(`/departments/${departmentId}`, { name: clean }, { tenantId });
    let out: Department = { ...dept, name: res.department?.name ?? clean };
    saveDb((draft) => {
      const d = draft.departments.find((x) => x.id === departmentId);
      if (d) {
        d.name = out.name;
        out = { ...d };
      }
    });
    return out;
  },

  /** What a built-in department is called in this church (its new name if Administration renamed it). */
  labelForCode(tenantId: string, code: string): string {
    const d = dbCache.departments.find((x) => x.tenantId === tenantId && x.code === code);
    return departmentLabel(d, CORE_DEPT_LABEL[code] ?? code);
  },

  getDepartments(tenantId: string): Department[] {
    return dbCache.departments.filter((d) => d.tenantId === tenantId);
  },

  getDepartmentByCode(tenantId: string, code: DepartmentCode): Department | null {
    return (
      dbCache.departments.find((d) => d.tenantId === tenantId && d.code === code) ?? null
    );
  },

  getServingMembers(tenantId: string, departmentId?: string): ServingMember[] {
    return dbCache.servingMembers.filter(
      (sm) => sm.tenantId === tenantId && (!departmentId || sm.departmentId === departmentId)
    );
  },

  addServingMember(input: {
    tenantId: string;
    departmentId: string;
    memberId: string;
    servingRole: 'HOD' | 'Coordinator' | 'Member';
    userId?: string | null;
  }): ServingMember {
    const existing = dbCache.servingMembers.find(
      (sm) => sm.departmentId === input.departmentId && sm.memberId === input.memberId
    );
    if (existing) return existing;

    const record: ServingMember = {
      id: uid('sm'),
      tenantId: input.tenantId,
      departmentId: input.departmentId,
      memberId: input.memberId,
      servingRole: input.servingRole,
      userId: input.userId ?? null,
      joinedDeptAt: new Date().toISOString().slice(0, 10),
    };
    saveDb((draft) => {
      draft.servingMembers.push(record);
    });
    return record;
  },

  updateServingMember(
    servingMemberId: string,
    input: {
      departmentId?: string;
      servingRole?: 'HOD' | 'Coordinator' | 'Member';
      userId?: string | null;
    }
  ): ServingMember | null {
    let result: ServingMember | null = null;
    saveDb((draft) => {
      const target = draft.servingMembers.find((s) => s.id === servingMemberId);
      if (!target) return;

      const nextDeptId = input.departmentId ?? target.departmentId;
      // Avoid violating unique (departmentId, memberId) if member already serves in target department
      const duplicateInDept = draft.servingMembers.find(
        (s) =>
          s.id !== servingMemberId &&
          s.departmentId === nextDeptId &&
          s.memberId === target.memberId
      );
      if (duplicateInDept) {
        if (input.servingRole !== undefined) duplicateInDept.servingRole = input.servingRole;
        if (input.userId !== undefined) duplicateInDept.userId = input.userId;
        draft.servingMembers = draft.servingMembers.filter((s) => s.id !== servingMemberId);
        result = { ...duplicateInDept };
        return;
      }

      target.departmentId = nextDeptId;
      if (input.servingRole !== undefined) target.servingRole = input.servingRole;
      if (input.userId !== undefined) target.userId = input.userId;
      result = { ...target };
    });
    return result;
  },

  removeServingMember(servingMemberId: string): void {
    saveDb((draft) => {
      draft.servingMembers = draft.servingMembers.filter((s) => s.id !== servingMemberId);
    });
  },

  getDeptContributions(tenantId: string, departmentId?: string): DeptContribution[] {
    return dbCache.deptContributions
      .filter(
        (dc) =>
          dc.tenantId === tenantId && (!departmentId || dc.departmentId === departmentId)
      )
      .sort((a, b) => b.contributionDate.localeCompare(a.contributionDate));
  },

  addDeptContribution(input: {
    tenantId: string;
    departmentId: string;
    memberId: string;
    amount: number;
    purpose: string;
    paymentMethod: 'Cash' | 'Mobile Money' | 'Bank Transfer';
    referenceCode?: string;
    contributionDate: string;
    recordedBy: string;
  }): DeptContribution {
    const now = new Date().toISOString();
    const record: DeptContribution = {
      id: uid('dc'),
      tenantId: input.tenantId,
      departmentId: input.departmentId,
      memberId: input.memberId,
      amount: input.amount,
      purpose: input.purpose.trim(),
      paymentMethod: input.paymentMethod,
      referenceCode: input.referenceCode?.trim() || `DC-${Date.now().toString().slice(-5)}`,
      contributionDate: input.contributionDate,
      recordedBy: input.recordedBy,
      createdAt: now,
    };

    const ledgerTx: FinanceTransaction = {
      id: uid('ft'),
      tenantId: input.tenantId,
      type: FinanceType.INCOME,
      category: FinanceCategory.DEPT_CONTRIBUTION,
      sourceScope: FinanceScope.DEPARTMENT,
      serviceId: null,
      departmentId: input.departmentId,
      partnerId: null,
      memberId: input.memberId,
      fellowshipUnitId: null,
      requisitionId: null,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      referenceCode: record.referenceCode,
      description: `Dept Contribution: ${record.purpose}`,
      isVerified: true,
      transactionDate: input.contributionDate,
      recordedBy: input.recordedBy,
      createdAt: now,
    };

    saveDb((draft) => {
      draft.deptContributions.unshift(record);
      draft.financeTransactions.unshift(ledgerTx);
    });
    return record;
  },

  getWorkplans(tenantId: string, departmentId?: string): Workplan[] {
    return dbCache.workplans
      .filter(
        (w) => w.tenantId === tenantId && (!departmentId || w.departmentId === departmentId)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  createWorkplan(input: {
    tenantId: string;
    departmentId: string;
    monthLabel: string;
    title: string;
    items: Omit<WorkplanItem, 'id' | 'totalCost'>[];
    deptContributionAmount: number;
    submittedBy: string;
  }): Workplan {
    const items: WorkplanItem[] = input.items.map((item) => ({
      id: uid('wpi'),
      activity: item.activity.trim(),
      itemName: item.itemName.trim(),
      quantity: item.quantity,
      unitCost: item.unitCost,
      totalCost: item.quantity * item.unitCost,
    }));
    const totalRequested = items.reduce((sum, item) => sum + item.totalCost, 0);
    const wp: Workplan = {
      id: uid('wp'),
      tenantId: input.tenantId,
      departmentId: input.departmentId,
      monthLabel: input.monthLabel,
      title: input.title.trim(),
      items,
      totalRequested,
      deptContributionAmount: input.deptContributionAmount || 0,
      totalApproved: 0,
      status: WorkflowStatus.SUBMITTED,
      reviewNotes: '',
      submittedBy: input.submittedBy,
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.workplans.unshift(wp);
    });
    return wp;
  },

  reviewWorkplan(
    workplanId: string,
    decision: WorkflowStatus.APPROVED | WorkflowStatus.REJECTED,
    approvedAmount: number,
    reviewNotes: string
  ): void {
    saveDb((draft) => {
      const wp = draft.workplans.find((w) => w.id === workplanId);
      if (!wp) return;
      wp.status = decision;
      wp.totalApproved = decision === WorkflowStatus.APPROVED ? approvedAmount : 0;
      wp.reviewNotes = reviewNotes.trim();
    });
  },

  getRequisitions(tenantId: string, departmentId?: string): Requisition[] {
    return dbCache.requisitions
      .filter(
        (r) => r.tenantId === tenantId && (!departmentId || r.departmentId === departmentId)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  createRequisition(input: {
    tenantId: string;
    departmentId: string;
    workplanId?: string | null;
    serviceId?: string | null;
    title: string;
    items: RequisitionLineItem[];
    requestedBy: string;
    deptContributionAmount?: number;
  }): Requisition {
    const totalAmount = input.items.reduce(
      (sum, item) => sum + item.quantity * item.unitCost,
      0
    );
    const deptContributionAmount = Math.min(totalAmount, Math.max(0, Math.round(input.deptContributionAmount || 0)));
    const nextNum = 1001 + dbCache.requisitions.length;
    const req: Requisition = {
      id: uid('req'),
      tenantId: input.tenantId,
      departmentId: input.departmentId,
      workplanId: input.workplanId ?? null,
      serviceId: input.serviceId ?? null,
      requisitionNumber: `REQ-${nextNum}`,
      title: input.title.trim(),
      items: input.items,
      totalAmount,
      deptContributionAmount,
      amountPaid: 0,
      status: RequisitionStatus.PENDING_ADMIN,
      rejectionReason: '',
      requestedBy: input.requestedBy,
      requestedAt: new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.requisitions.unshift(req);
    });
    return req;
  },

  /** A department fixes a rejected requisition and sends it back to Administration. */
  resubmitRequisition(
    requisitionId: string,
    input: {
      title: string;
      items: RequisitionLineItem[];
      workplanId?: string | null;
      serviceId?: string | null;
      deptContributionAmount?: number;
    }
  ): void {
    const totalAmount = input.items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0);
    saveDb((draft) => {
      const req = draft.requisitions.find((r) => r.id === requisitionId);
      if (!req || req.status !== RequisitionStatus.REJECTED) return;
      req.title = input.title.trim();
      req.items = input.items;
      req.totalAmount = totalAmount;
      req.deptContributionAmount = Math.min(totalAmount, Math.max(0, Math.round(input.deptContributionAmount || 0)));
      req.workplanId = input.workplanId ?? req.workplanId;
      req.serviceId = input.serviceId ?? req.serviceId;
      req.status = RequisitionStatus.PENDING_ADMIN;
      req.rejectionReason = '';
      req.requestedAt = new Date().toISOString().slice(0, 10);
    });
  },

  reviewRequisition(
    requisitionId: string,
    decision: RequisitionStatus.APPROVED | RequisitionStatus.REJECTED,
    rejectionReason = ''
  ): void {
    saveDb((draft) => {
      const req = draft.requisitions.find((r) => r.id === requisitionId);
      if (!req) return;
      req.status = decision;
      req.rejectionReason =
        decision === RequisitionStatus.REJECTED ? rejectionReason.trim() : '';
    });
  },
};

// ─── MEMBERS, CHILDREN, SERVICES & CHECK-IN SERVICE ───────────────────────────

export const AttendanceAndMemberService = {
  getMembers(tenantId: string): Member[] {
    return dbCache.members
      .filter((m) => m.tenantId === tenantId && m.isActive)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  registerMember(input: {
    tenantId: string;
    fullName: string;
    phoneNumber: string;
    gender: 'Male' | 'Female';
    residence: string;
    bacentaId?: string | null;
    campusId?: string | null;
    isFirstTimer: boolean;
    birthDay?: number | null;
    birthMonth?: number | null;
  }): Member {
    const now = new Date().toISOString();
    const bday = cleanBirthday(input.birthDay, input.birthMonth);
    const member: Member = {
      id: uid('m'),
      tenantId: input.tenantId,
      fullName: input.fullName.trim(),
      phoneNumber: formatPhoneNumber(input.phoneNumber),
      gender: input.gender,
      residence: input.residence.trim() || 'General',
      bacentaId: input.bacentaId ?? null,
      campusId: input.campusId ?? null,
      isFirstTimer: input.isFirstTimer,
      joinedAt: now.slice(0, 10),
      isActive: true,
      createdAt: now,
      ...bday,
    };
    saveDb((draft) => {
      draft.members.push(member);
    });
    void apiClient
      .post('/members', {
        id: member.id,
        fullName: member.fullName,
        phoneNumber: member.phoneNumber,
        gender: member.gender,
        residence: member.residence,
        bacentaId: member.bacentaId,
        campusId: member.campusId,
        isFirstTimer: member.isFirstTimer,
        birthDay: member.birthDay ?? null,
        birthMonth: member.birthMonth ?? null,
      })
      .catch(() => {});
    return member;
  },

  getChildren(tenantId: string): Child[] {
    return dbCache.children
      .filter((c) => c.tenantId === tenantId && c.isActive)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  /** Every child, including those marked as left (newest name order). */
  getAllChildren(tenantId: string): Child[] {
    return dbCache.children.filter((c) => c.tenantId === tenantId).sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  /** Correct a child's details (Head of Children’s Church or Administration). */
  updateChild(input: {
    tenantId: string;
    id: string;
    fullName: string;
    age: number;
    ageGroup?: string;
    guardianName: string;
    guardianPhone: string;
    parentMemberId: string | null;
  }): Child {
    const old = dbCache.children.find((c) => c.id === input.id && c.tenantId === input.tenantId);
    if (!old) throw new Error('This child was not found.');
    if (!input.fullName.trim()) throw new Error('Enter the child’s name.');
    if (!(input.age >= 0 && input.age <= 18)) throw new Error('Enter an age between 0 and 18.');
    if (!input.guardianName.trim()) throw new Error('Enter the guardian’s name.');
    const updated: Child = {
      ...old,
      fullName: input.fullName.trim(),
      age: Math.round(input.age),
      ageGroup: input.ageGroup || getChildAgeGroup(input.age),
      guardianName: input.guardianName.trim(),
      guardianPhone: input.guardianPhone.trim() ? formatPhoneNumber(input.guardianPhone) : '',
      parentMemberId: input.parentMemberId || null,
    };
    saveDb((draft) => {
      draft.children = draft.children.map((c) => (c.id === updated.id ? updated : c));
    });
    return updated;
  },

  /** Mark a child as left (moved, went up to the youth, stopped coming): hidden from check-in, history kept. */
  markChildLeft(tenantId: string, id: string, reason: string): void {
    saveDb((draft) => {
      draft.children = draft.children.map((c) =>
        c.id === id && c.tenantId === tenantId ? { ...c, isActive: false, leftAt: new Date().toISOString(), leftReason: reason.trim() } : c
      );
    });
  },

  /** Bring back a child who was marked as left. */
  restoreChild(tenantId: string, id: string): void {
    saveDb((draft) => {
      draft.children = draft.children.map((c) => (c.id === id && c.tenantId === tenantId ? { ...c, isActive: true, leftAt: null, leftReason: '' } : c));
    });
  },

  /** Delete a child for good (added by mistake or twice), with their check-ins. Also sent to the server straight away. */
  async deleteChild(tenantId: string, id: string): Promise<void> {
    saveDb((draft) => {
      draft.children = draft.children.filter((c) => c.id !== id);
      draft.childAttendance = draft.childAttendance.filter((a) => a.childId !== id);
      draft.absenteeFollowups = (draft.absenteeFollowups ?? []).filter((f) => f.childId !== id);
    });
    await apiClient.delete(`/children/${id}`, { tenantId }).catch(() => {});
  },

  registerChild(input: {
    tenantId: string;
    fullName: string;
    age: number;
    guardianName: string;
    guardianPhone: string;
    parentMemberId?: string | null;
  }): Child {
    const now = new Date().toISOString();
    const child: Child = {
      id: uid('c'),
      tenantId: input.tenantId,
      fullName: input.fullName.trim(),
      age: input.age,
      ageGroup: getChildAgeGroup(input.age),
      guardianName: input.guardianName.trim(),
      guardianPhone: formatPhoneNumber(input.guardianPhone),
      parentMemberId: input.parentMemberId ?? null,
      joinedAt: now.slice(0, 10),
      isActive: true,
      createdAt: now,
    };
    saveDb((draft) => {
      draft.children.push(child);
    });
    void apiClient
      .post('/children', {
        id: child.id,
        fullName: child.fullName,
        age: child.age,
        ageGroup: child.ageGroup,
        guardianName: child.guardianName,
        guardianPhone: child.guardianPhone,
        parentMemberId: child.parentMemberId,
      })
      .catch(() => {});
    return child;
  },

  getServices(tenantId: string): Service[] {
    return dbCache.services
      .filter((s) => s.tenantId === tenantId)
      .sort((a, b) => b.serviceDate.localeCompare(a.serviceDate));
  },

  /** What goes with a service if it is deleted (shown before confirming). */
  serviceDeleteImpact(tenantId: string, serviceId: string): { checkIns: number; firstTimers: number; children: number; money: number; moneyCount: number } {
    const att = dbCache.serviceAttendance.filter((a) => a.tenantId === tenantId && a.serviceId === serviceId);
    const money = dbCache.financeTransactions.filter((t) => t.tenantId === tenantId && t.serviceId === serviceId);
    return {
      checkIns: att.length,
      firstTimers: att.filter((a) => a.isFirstTimeVisit).length,
      children: dbCache.childAttendance.filter((c) => c.tenantId === tenantId && c.serviceId === serviceId).length,
      money: money.reduce((t, x) => t + Number(x.amount || 0), 0),
      moneyCount: money.length,
    };
  },

  /**
   * Delete a service (Head of Ushers & Airport Stars or Administration). Its member and children's check-ins
   * are removed; money recorded for it stays in Finance, marked "service deleted". Saved here, synced, and sent
   * to the server straight away.
   */
  async deleteService(tenantId: string, serviceId: string): Promise<void> {
    const srv = dbCache.services.find((s) => s.id === serviceId && s.tenantId === tenantId);
    if (!srv) return;
    const label = `${srv.title} · ${srv.serviceDate} (service deleted)`;
    saveDb((draft) => {
      draft.services = draft.services.filter((s) => s.id !== serviceId);
      draft.serviceAttendance = draft.serviceAttendance.filter((a) => a.serviceId !== serviceId);
      draft.childAttendance = draft.childAttendance.filter((c) => c.serviceId !== serviceId);
      draft.financeTransactions = draft.financeTransactions.map((t) =>
        t.serviceId === serviceId ? { ...t, serviceId: null, description: t.description ? `${t.description} · ${label}` : label } : t
      );
      draft.soulsWon = (draft.soulsWon ?? []).map((x) => (x.serviceId === serviceId ? { ...x, serviceId: null } : x));
      draft.teleReachouts = (draft.teleReachouts ?? []).map((x) => (x.serviceId === serviceId ? { ...x, serviceId: null } : x));
      draft.requisitions = (draft.requisitions ?? []).map((x) => (x.serviceId === serviceId ? { ...x, serviceId: null } : x));
    });
    await apiClient.delete(`/services/${serviceId}`, { tenantId }).catch(() => {});
  },

  createService(input: {
    tenantId: string;
    title: string;
    serviceDate: string;
    category: ServiceCategory;
    createdBy: string;
  }): Service {
    const srv: Service = {
      id: uid('srv'),
      tenantId: input.tenantId,
      title: input.title.trim(),
      serviceDate: input.serviceDate,
      category: input.category,
      status: ServiceStatus.OPEN,
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.services.unshift(srv);
    });
    void apiClient
      .post('/services', {
        id: srv.id,
        title: srv.title,
        serviceDate: srv.serviceDate,
        category: srv.category,
      })
      .catch(() => {});
    return srv;
  },

  toggleServiceStatus(serviceId: string): void {
    saveDb((draft) => {
      const srv = draft.services.find((s) => s.id === serviceId);
      if (srv) {
        srv.status =
          srv.status === ServiceStatus.OPEN ? ServiceStatus.CLOSED : ServiceStatus.OPEN;
      }
    });
  },

  getServiceAttendance(tenantId: string, serviceId?: string): ServiceAttendance[] {
    return dbCache.serviceAttendance.filter(
      (a) => a.tenantId === tenantId && (!serviceId || a.serviceId === serviceId)
    );
  },

  checkInMember(input: {
    tenantId: string;
    serviceId: string;
    memberId: string;
    checkedInBy: string;
    isServingCheckin?: boolean;
    servingDepartmentId?: string | null;
  }): ServiceAttendance {
    const existing = dbCache.serviceAttendance.find(
      (a) => a.serviceId === input.serviceId && a.memberId === input.memberId
    );
    if (existing) {
      if (input.isServingCheckin && !existing.isServingCheckin) {
        saveDb((draft) => {
          const target = draft.serviceAttendance.find((a) => a.id === existing.id);
          if (target) {
            target.isServingCheckin = true;
            target.servingDepartmentId = input.servingDepartmentId ?? null;
          }
        });
      }
      return existing;
    }

    const member = dbCache.members.find((m) => m.id === input.memberId);
    const priorVisits = dbCache.serviceAttendance.some((a) => a.memberId === input.memberId);
    const att: ServiceAttendance = {
      id: uid('att'),
      tenantId: input.tenantId,
      serviceId: input.serviceId,
      memberId: input.memberId,
      isFirstTimeVisit: Boolean(member?.isFirstTimer && !priorVisits),
      isServingCheckin: Boolean(input.isServingCheckin),
      servingDepartmentId: input.servingDepartmentId ?? null,
      checkedInAt: new Date().toISOString(),
      checkedInBy: input.checkedInBy,
    };

    saveDb((draft) => {
      draft.serviceAttendance.push(att);
      if (priorVisits && member?.isFirstTimer) {
        const m = draft.members.find((x) => x.id === input.memberId);
        if (m) m.isFirstTimer = false;
      }
    });
    return att;
  },

  undoMemberCheckIn(serviceId: string, memberId: string): void {
    saveDb((draft) => {
      draft.serviceAttendance = draft.serviceAttendance.filter(
        (a) => !(a.serviceId === serviceId && a.memberId === memberId)
      );
    });
  },

  getChildAttendance(tenantId: string, serviceId?: string): ChildAttendance[] {
    return dbCache.childAttendance.filter(
      (ca) => ca.tenantId === tenantId && (!serviceId || ca.serviceId === serviceId)
    );
  },

  checkInChild(input: {
    tenantId: string;
    serviceId: string;
    childId: string;
    checkedInBy: string;
  }): ChildAttendance {
    const existing = dbCache.childAttendance.find(
      (c) => c.serviceId === input.serviceId && c.childId === input.childId
    );
    if (existing) return existing;

    const record: ChildAttendance = {
      id: uid('ca'),
      tenantId: input.tenantId,
      serviceId: input.serviceId,
      childId: input.childId,
      checkedInAt: new Date().toISOString(),
      checkedOutAt: null,
      soulWon: false,
      checkedInBy: input.checkedInBy,
    };
    saveDb((draft) => {
      draft.childAttendance.push(record);
    });
    return record;
  },

  checkOutChild(serviceId: string, childId: string): void {
    saveDb((draft) => {
      const target = draft.childAttendance.find(
        (c) => c.serviceId === serviceId && c.childId === childId
      );
      if (target) {
        target.checkedOutAt = target.checkedOutAt ? null : new Date().toISOString();
      }
    });
  },

  markChildSoulWon(input: {
    tenantId: string;
    serviceId: string;
    child: Child;
    serviceTitle: string;
    notes?: string;
  }): void {
    saveDb((draft) => {
      const ca = draft.childAttendance.find(
        (x) => x.serviceId === input.serviceId && x.childId === input.child.id
      );
      if (ca) ca.soulWon = true;

      const alreadyLogged = draft.soulsWon.some(
        (s) => s.isChild && s.fullName.toLowerCase() === input.child.fullName.toLowerCase()
      );
      if (!alreadyLogged) {
        draft.soulsWon.unshift({
          id: uid('sw'),
          tenantId: input.tenantId,
          fullName: input.child.fullName,
          phoneNumber: input.child.guardianPhone,
          guardianName: input.child.guardianName,
          guardianPhone: input.child.guardianPhone,
          isChild: true,
          sourceType: SoulSourceType.CHILDRENS_CHURCH,
          sourceLabel: input.serviceTitle,
          serviceId: input.serviceId,
          fellowshipUnitId: null,
          wonDate: new Date().toISOString().slice(0, 10),
          status: SoulStatus.NEW,
          notes: input.notes?.trim() || "Saved during Children's Church service.",
          createdAt: new Date().toISOString(),
        });
      }
    });
  },

  getAttendancePercentageTrend(
    tenantId: string,
    limit = 8
  ): {
    serviceId: string;
    title: string;
    date: string;
    category: ServiceCategory;
    checkedIn: number;
    childrenCount: number;
    eligibleMembers: number;
    percentage: number;
  }[] {
    const services = [...dbCache.services]
      .filter((s) => s.tenantId === tenantId)
      .sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
      .slice(-limit);

    const tenantMembers = dbCache.members.filter((m) => m.tenantId === tenantId && m.isActive);

    return services.map((s) => {
      const eligible = Math.max(
        tenantMembers.filter((m) => m.joinedAt <= s.serviceDate).length,
        1
      );
      const checkedIn = dbCache.serviceAttendance.filter((a) => a.serviceId === s.id).length;
      const childrenCount = dbCache.childAttendance.filter((c) => c.serviceId === s.id).length;
      const percentage = Math.min(100, Math.round((checkedIn / eligible) * 1000) / 10);
      return {
        serviceId: s.id,
        title: s.title,
        date: s.serviceDate,
        category: s.category,
        checkedIn,
        childrenCount,
        eligibleMembers: eligible,
        percentage,
      };
    });
  },
};

// ─── FINANCE & PARTNER REGISTER SERVICE ───────────────────────────────────────

/** Midweek and special services' tithe & offertory go to the church pool. Sunday's are recorded only. */
export const isPoolService = (serviceId?: string | null): boolean => {
  if (!serviceId) return false;
  const svc = dbCache.services.find((s) => s.id === serviceId);
  return svc?.category === ServiceCategory.MIDWEEK || svc?.category === ServiceCategory.SPECIAL;
};
export const isPoolServiceCollection = (tx: FinanceTransaction): boolean =>
  tx.type === FinanceType.INCOME &&
  (tx.category === FinanceCategory.OFFERTORY || tx.category === FinanceCategory.TITHE) &&
  tx.sourceScope !== FinanceScope.BACENTA_MEETING &&
  tx.sourceScope !== FinanceScope.CAMPUS_MEETING &&
  tx.sourceScope !== FinanceScope.DEPARTMENT &&
  isPoolService(tx.serviceId);

/** Birthday is day + month only. Both or neither; an impossible date is dropped. */
export function cleanBirthday(day?: number | null, month?: number | null): { birthDay: number | null; birthMonth: number | null } {
  const d = Number(day);
  const m = Number(month);
  if (!day || !month || !Number.isInteger(d) || !Number.isInteger(m) || m < 1 || m > 12) return { birthDay: null, birthMonth: null };
  return d >= 1 && d <= new Date(2024, m, 0).getDate() ? { birthDay: d, birthMonth: m } : { birthDay: null, birthMonth: null };
}

function partnershipPositionOf(tenantId: string, from?: string, to?: string) {
  const txs = dbCache.financeTransactions.filter(
    (tx) => tx.tenantId === tenantId && (!from || tx.transactionDate >= from) && (!to || tx.transactionDate <= to)
  );
  const sum = (f: (tx: FinanceTransaction) => boolean) => txs.filter(f).reduce((t, x) => t + Number(x.amount || 0), 0);
  const partnershipIn = sum((tx) => tx.type === FinanceType.INCOME && tx.category === FinanceCategory.PARTNERSHIP);
  const offertory = sum((tx) => tx.type === FinanceType.INCOME && tx.category === FinanceCategory.OFFERTORY);
  const tithe = sum((tx) => tx.type === FinanceType.INCOME && tx.category === FinanceCategory.TITHE);
  const isUnitMoney = (tx: FinanceTransaction) =>
    tx.type === FinanceType.INCOME &&
    (tx.sourceScope === FinanceScope.BACENTA_MEETING || tx.sourceScope === FinanceScope.CAMPUS_MEETING);
  // Bacenta/Campus money counts once Finance confirms they received it (older records count as received).
  const bacentaIn = sum((tx) => isUnitMoney(tx) && (tx.receiptStatus ?? 'RECEIVED') === 'RECEIVED');
  const bacentaPending = sum((tx) => isUnitMoney(tx) && tx.receiptStatus === 'PENDING');
  // Midweek & special service collections and other income go to the church pool too.
  const poolServiceIn = sum((tx) => isPoolServiceCollection(tx));
  const otherIn = sum((tx) => tx.type === FinanceType.INCOME && tx.category === FinanceCategory.OTHER_INCOME);
  const spent = sum((tx) => tx.type === FinanceType.EXPENSE);
  const churchIn = partnershipIn + bacentaIn + poolServiceIn + otherIn;
  return {
    partnershipIn,
    bacentaIn,
    bacentaPending,
    poolServiceIn,
    otherIn,
    churchIn,
    spent,
    available: churchIn - spent,
    offertory,
    tithe,
    recorded: offertory + tithe,
  };
}

/** Church pool: partnership, confirmed Bacenta/Campus money, midweek & special service collections, other income. */
export const isChurchMoney = (tx: FinanceTransaction): boolean =>
  tx.type === FinanceType.INCOME &&
  (tx.category === FinanceCategory.PARTNERSHIP ||
    tx.category === FinanceCategory.OTHER_INCOME ||
    isPoolServiceCollection(tx) ||
    ((tx.sourceScope === FinanceScope.BACENTA_MEETING || tx.sourceScope === FinanceScope.CAMPUS_MEETING) &&
      (tx.receiptStatus ?? 'RECEIVED') === 'RECEIVED'));

export const INCOME_SOURCE_LABEL: Record<string, string> = {
  CONTRIBUTIONS: 'Contributions',
  FUNDRAISING: 'Fundraising',
  DONATION: 'Donation',
  OTHER: 'Other',
};

/** Church-pool money besides partnership & bacentas: midweek/special service collections and other income. */
function poolRows(list: FinanceTransaction[]) {
  const svc = new Map<string, { key: string; title: string; date: string; category: string; offertory: number; tithe: number; amount: number }>();
  list.filter(isPoolServiceCollection).forEach((tx) => {
    const s = dbCache.services.find((x) => x.id === tx.serviceId);
    const key = tx.serviceId || tx.id;
    const row = svc.get(key) ?? { key, title: s?.title ?? 'Service', date: s?.serviceDate ?? tx.transactionDate, category: s?.category ?? '', offertory: 0, tithe: 0, amount: 0 };
    const a = Number(tx.amount || 0);
    if (tx.category === FinanceCategory.TITHE) row.tithe += a;
    else row.offertory += a;
    row.amount += a;
    svc.set(key, row);
  });
  const other = list
    .filter((tx) => tx.type === FinanceType.INCOME && tx.category === FinanceCategory.OTHER_INCOME)
    .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate))
    .map((tx) => ({
      tx,
      source: INCOME_SOURCE_LABEL[tx.incomeSource || 'OTHER'] ?? 'Other',
      purpose: tx.description || 'Other income',
      from: tx.receivedFrom || '',
      amount: Number(tx.amount || 0),
    }));
  return { poolServices: [...svc.values()].sort((a, b) => a.date.localeCompare(b.date)), otherIncome: other };
}

/** Expenses in a list, each with its accountability status and department. */
function expenseRows(list: FinanceTransaction[]) {
  return list
    .filter((tx) => tx.type === FinanceType.EXPENSE)
    .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate))
    .map((tx) => {
      let status: { label: string; kind: 'ok' | 'warn' | 'bad' | 'neutral' } = { label: 'Recorded', kind: 'neutral' };
      if (tx.requisitionId) {
        const acc = (dbCache.requisitionAccountabilities ?? []).find((a) => a.requisitionId === tx.requisitionId);
        status = !acc
          ? { label: 'Awaiting accountability', kind: 'warn' }
          : acc.status === 'ACCEPTED'
            ? { label: 'Accounted', kind: 'ok' }
            : acc.status === 'QUERIED'
              ? { label: 'Queried', kind: 'bad' }
              : { label: 'To check', kind: 'warn' };
      } else if (tx.category === FinanceCategory.TELE_REACHOUT_EXPENSE) {
        status = { label: 'Reachout', kind: 'neutral' };
      }
      const dept = tx.departmentId ? dbCache.departments.find((x) => x.id === tx.departmentId) : null;
      const deptLabel = departmentLabel(dept);
      return { tx, status, department: deptLabel };
    });
}

export const FinanceService = {
  getPartners(tenantId: string): Partner[] {
    return dbCache.partners
      .filter((p) => p.tenantId === tenantId)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  createPartner(input: {
    tenantId: string;
    memberId?: string | null;
    fullName: string;
    phoneNumber: string;
    email: string;
    tierOrPledge: string;
    monthlyPledge: number;
    frequency: 'Weekly' | 'Monthly' | 'Quarterly' | 'One-Time';
  }): Partner {
    const partner: Partner = {
      id: uid('p'),
      tenantId: input.tenantId,
      memberId: input.memberId ?? null,
      fullName: input.fullName.trim(),
      phoneNumber: formatPhoneNumber(input.phoneNumber),
      email: input.email.trim(),
      tierOrPledge: input.tierOrPledge.trim() || 'Kingdom Partner',
      monthlyPledge: input.monthlyPledge || 0,
      frequency: input.frequency,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.partners.push(partner);
    });
    void apiClient
      .post('/partners', {
        id: partner.id,
        memberId: partner.memberId,
        fullName: partner.fullName,
        phoneNumber: partner.phoneNumber,
        email: partner.email,
        tierOrPledge: partner.tierOrPledge,
        monthlyPledge: partner.monthlyPledge,
        frequency: partner.frequency,
      })
      .catch(() => {});
    return partner;
  },

  getTransactions(tenantId: string, serviceId?: string | null): FinanceTransaction[] {
    return dbCache.financeTransactions
      .filter(
        (tx) => tx.tenantId === tenantId && (!serviceId || tx.serviceId === serviceId)
      )
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
  },

  recordServiceIncome(input: {
    tenantId: string;
    serviceId: string | null;
    category: FinanceCategory.OFFERTORY | FinanceCategory.TITHE | FinanceCategory.PARTNERSHIP;
    partnerId?: string | null;
    memberId?: string | null;
    amount: number;
    paymentMethod: 'Cash' | 'Mobile Money' | 'Bank Transfer';
    referenceCode?: string;
    description?: string;
    transactionDate: string;
    recordedBy: string;
  }): FinanceTransaction {
    if (input.category === FinanceCategory.OFFERTORY && !input.serviceId) {
      throw new Error('Offertory must be tied to a specific church service.');
    }
    if (input.category === FinanceCategory.PARTNERSHIP && !input.partnerId) {
      throw new Error('Partnership entries must be tied to a registered Partner.');
    }

    const finDept = DepartmentService.getDepartmentByCode(
      input.tenantId,
      DepartmentCode.FINANCE
    );
    const partner = input.partnerId
      ? dbCache.partners.find((p) => p.id === input.partnerId)
      : null;

    const tx: FinanceTransaction = {
      id: uid('ft'),
      tenantId: input.tenantId,
      type: FinanceType.INCOME,
      category: input.category,
      sourceScope: input.serviceId ? FinanceScope.SERVICE : FinanceScope.DEPARTMENT,
      serviceId: input.serviceId || null,
      departmentId: finDept?.id ?? null,
      partnerId: input.partnerId ?? null,
      memberId: input.memberId ?? partner?.memberId ?? null,
      fellowshipUnitId: null,
      requisitionId: null,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      referenceCode:
        input.referenceCode?.trim() ||
        `${input.category.slice(0, 3)}-${Date.now().toString().slice(-5)}`,
      description:
        input.description?.trim() ||
        (partner
          ? `Partnership — ${partner.fullName}`
          : input.serviceId
            ? `Service ${input.category}`
            : `${input.category}`),
      isVerified: true,
      transactionDate: input.transactionDate,
      recordedBy: input.recordedBy,
      createdAt: new Date().toISOString(),
    };

    saveDb((draft) => {
      draft.financeTransactions.unshift(tx);
    });
    void apiClient
      .post('/finance/service-income', {
        id: tx.id,
        serviceId: tx.serviceId,
        category: tx.category,
        partnerId: tx.partnerId,
        memberId: tx.memberId,
        amount: tx.amount,
        paymentMethod: tx.paymentMethod,
        referenceCode: tx.referenceCode,
        description: tx.description,
        transactionDate: tx.transactionDate,
      })
      .catch(() => {});
    return tx;
  },

  /**
   * Partnership can be recorded any day — no service needed. A pledge payment goes to a registered
   * partner; a one-time offering can come from someone new, who is kept as a one-time giver.
   */
  recordPartnership(input: {
    tenantId: string;
    kind: 'PLEDGE' | 'ONE_TIME';
    partnerId?: string | null;
    giverName?: string;
    giverPhone?: string;
    amount: number;
    paymentMethod: 'Cash' | 'Mobile Money' | 'Bank Transfer';
    referenceCode?: string;
    transactionDate: string;
    serviceId?: string | null;
    recordedBy: string;
  }): FinanceTransaction {
    if (!(input.amount > 0)) throw new Error('Enter an amount.');
    let partnerId = input.partnerId ?? null;
    if (!partnerId) {
      if (input.kind === 'PLEDGE') throw new Error('Pick the partner this pledge payment is from.');
      const name = (input.giverName ?? '').trim() || 'Well-wisher (no name)';
      const phone = (input.giverPhone ?? '').trim();
      const known = phone
        ? dbCache.partners.find((p) => p.tenantId === input.tenantId && p.phoneNumber === formatPhoneNumber(phone))
        : null;
      partnerId =
        known?.id ??
        FinanceService.createPartner({
          tenantId: input.tenantId,
          fullName: name,
          phoneNumber: phone,
          email: '',
          tierOrPledge: 'One-time giver',
          monthlyPledge: 0,
          frequency: 'One-Time',
        }).id;
    }
    const partner = dbCache.partners.find((p) => p.id === partnerId);
    return FinanceService.recordServiceIncome({
      tenantId: input.tenantId,
      serviceId: input.serviceId || null,
      category: FinanceCategory.PARTNERSHIP,
      partnerId,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      referenceCode: input.referenceCode,
      description: `${input.kind === 'ONE_TIME' ? 'One-time offering' : 'Pledge payment'} — ${partner?.fullName ?? input.giverName ?? ''}`,
      transactionDate: input.transactionDate,
      recordedBy: input.recordedBy,
    });
  },

  /** Bacenta/Campus money sent to Finance, waiting for Finance to confirm receipt. */
  getUnitMoney(tenantId: string, status?: 'PENDING' | 'RECEIVED' | 'REJECTED'): FinanceTransaction[] {
    return dbCache.financeTransactions
      .filter(
        (tx) =>
          tx.tenantId === tenantId &&
          tx.type === FinanceType.INCOME &&
          (tx.sourceScope === FinanceScope.BACENTA_MEETING || tx.sourceScope === FinanceScope.CAMPUS_MEETING) &&
          (!status || (tx.receiptStatus ?? 'RECEIVED') === status)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  /** Finance confirms it received (or didn't receive) money a Bacenta/Campus sent. */
  confirmUnitMoney(txId: string, received: boolean, confirmedBy: string): void {
    saveDb((draft) => {
      const tx = draft.financeTransactions.find((t) => t.id === txId);
      if (!tx) return;
      tx.receiptStatus = received ? 'RECEIVED' : 'REJECTED';
      tx.isVerified = received;
      tx.confirmedBy = confirmedBy;
      tx.confirmedAt = new Date().toISOString();
    });
  },

  /**
   * Church money = partnership + bacenta money Finance has confirmed. Tithe and offertory are never spent.
   * available = church money received − all expenses (optionally within a date range).
   */
  partnershipPosition(tenantId: string, from?: string, to?: string) {
    return partnershipPositionOf(tenantId, from, to);
  },

  /** Income & expense report for one week or month, for accountability. */
  buildReport(tenantId: string, kind: 'WEEKLY' | 'MONTHLY', anchor: string) {
    const d = new Date(`${anchor}T00:00:00`);
    let start: Date;
    let end: Date;
    if (kind === 'MONTHLY') {
      start = new Date(d.getFullYear(), d.getMonth(), 1);
      end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    } else {
      const dow = (d.getDay() + 6) % 7; // Monday = 0
      start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
      end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    }
    const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    const from = iso(start);
    const to = iso(end);
    const inRange = dbCache.financeTransactions.filter(
      (tx) => tx.tenantId === tenantId && tx.transactionDate >= from && tx.transactionDate <= to
    );
    const partnerRows = new Map<string, { partnerId: string; name: string; tier: string; amount: number; count: number }>();
    inRange
      .filter((tx) => tx.type === FinanceType.INCOME && tx.category === FinanceCategory.PARTNERSHIP)
      .forEach((tx) => {
        const p = dbCache.partners.find((x) => x.id === tx.partnerId);
        const key = tx.partnerId || tx.id;
        const row = partnerRows.get(key) ?? { partnerId: key, name: p?.fullName ?? tx.description, tier: p?.tierOrPledge ?? '', amount: 0, count: 0 };
        row.amount += Number(tx.amount || 0);
        row.count += 1;
        partnerRows.set(key, row);
      });
    const expenses = expenseRows(inRange);
    const period = partnershipPositionOf(tenantId, from, to);
    const unitRows = new Map<string, { unitId: string; name: string; amount: number; count: number }>();
    inRange
      .filter(
        (tx) =>
          tx.type === FinanceType.INCOME &&
          (tx.sourceScope === FinanceScope.BACENTA_MEETING || tx.sourceScope === FinanceScope.CAMPUS_MEETING) &&
          (tx.receiptStatus ?? 'RECEIVED') === 'RECEIVED'
      )
      .forEach((tx) => {
        const key = tx.fellowshipUnitId || tx.id;
        const unit = dbCache.fellowshipUnits.find((u) => u.id === tx.fellowshipUnitId);
        const row = unitRows.get(key) ?? { unitId: key, name: unit?.name ?? tx.description, amount: 0, count: 0 };
        row.amount += Number(tx.amount || 0);
        row.count += 1;
        unitRows.set(key, row);
      });
    return {
      kind,
      from,
      to,
      units: [...unitRows.values()].sort((a, b) => b.amount - a.amount),
      partners: [...partnerRows.values()].sort((a, b) => b.amount - a.amount),
      expenses,
      ...poolRows(inRange),
      ...period,
      balance: period.churchIn - period.spent,
      availableNow: partnershipPositionOf(tenantId).available,
    };
  },

  /**
   * Administration · income & expenditure: partnership, department contributions, confirmed bacenta money,
   * midweek & special service collections and other income in, and every expense out. Sunday tithe & offertory are left out.
   */
  buildIncomeExpenditure(tenantId: string, from: string, to: string) {
    const inRange = dbCache.financeTransactions.filter(
      (tx) => tx.tenantId === tenantId && tx.transactionDate >= from && tx.transactionDate <= to
    );
    const amt = (tx: FinanceTransaction) => Number(tx.amount || 0);
    const partners = FinanceService.buildCategoryReport(tenantId, 'PARTNERSHIP', from, to).partners;
    const partnershipIn = partners.reduce((t, p) => t + p.amount, 0);
    const deptRows = new Map<string, { key: string; code: string; name: string; amount: number; count: number }>();
    inRange
      .filter((tx) => tx.type === FinanceType.INCOME && tx.category === FinanceCategory.DEPT_CONTRIBUTION)
      .forEach((tx) => {
        const dept = tx.departmentId ? dbCache.departments.find((d) => d.id === tx.departmentId) : null;
        const key = tx.departmentId || 'none';
        const name = departmentLabel(dept, 'Department');
        const row = deptRows.get(key) ?? { key, code: dept?.code ?? '', name, amount: 0, count: 0 };
        row.amount += amt(tx);
        row.count += 1;
        deptRows.set(key, row);
      });
    const departments = [...deptRows.values()].sort((a, b) => b.amount - a.amount);
    const deptIn = departments.reduce((t, d) => t + d.amount, 0);

    const unitRows = new Map<string, { key: string; name: string; lastDate: string; amount: number; count: number }>();
    inRange
      .filter(
        (tx) =>
          tx.type === FinanceType.INCOME &&
          (tx.sourceScope === FinanceScope.BACENTA_MEETING || tx.sourceScope === FinanceScope.CAMPUS_MEETING) &&
          (tx.receiptStatus ?? 'RECEIVED') === 'RECEIVED'
      )
      .forEach((tx) => {
        const key = tx.fellowshipUnitId || tx.id;
        const unit = dbCache.fellowshipUnits.find((u) => u.id === tx.fellowshipUnitId);
        const row = unitRows.get(key) ?? { key, name: unit?.name ?? tx.description, lastDate: tx.transactionDate, amount: 0, count: 0 };
        row.amount += amt(tx);
        row.count += 1;
        if (tx.transactionDate > row.lastDate) row.lastDate = tx.transactionDate;
        unitRows.set(key, row);
      });
    const units = [...unitRows.values()].sort((a, b) => b.amount - a.amount);
    const bacentaIn = units.reduce((t, u) => t + u.amount, 0);

    const { poolServices, otherIncome } = poolRows(inRange);
    const poolServiceIn = poolServices.reduce((t, s) => t + s.amount, 0);
    const otherIn = otherIncome.reduce((t, o) => t + o.amount, 0);
    const expenses = expenseRows(inRange);
    const spent = expenses.reduce((t, e) => t + amt(e.tx), 0);
    const income = partnershipIn + deptIn + bacentaIn + poolServiceIn + otherIn;
    return {
      from,
      to,
      partners,
      partnershipIn,
      departments,
      deptIn,
      units,
      bacentaIn,
      poolServices,
      poolServiceIn,
      otherIncome,
      otherIn,
      income,
      expenses,
      spent,
      balance: income - spent,
    };
  },

  /**
   * Administration · financial report for one kind of money between two dates.
   * Partnership is listed by partner (pledge or one-time); tithe and offertory by service, one total each.
   */
  buildCategoryReport(tenantId: string, type: 'PARTNERSHIP' | 'TITHE' | 'OFFERTORY', from: string, to: string) {
    const category =
      type === 'PARTNERSHIP' ? FinanceCategory.PARTNERSHIP : type === 'TITHE' ? FinanceCategory.TITHE : FinanceCategory.OFFERTORY;
    const txs = dbCache.financeTransactions
      .filter(
        (tx) =>
          tx.tenantId === tenantId &&
          tx.type === FinanceType.INCOME &&
          tx.category === category &&
          tx.transactionDate >= from &&
          tx.transactionDate <= to
      )
      .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
    const total = txs.reduce((t, x) => t + Number(x.amount || 0), 0);

    // Partnership · by partner
    const isOneTime = (tx: FinanceTransaction) => {
      const p = dbCache.partners.find((x) => x.id === tx.partnerId);
      return /^one-time/i.test(tx.description || '') || p?.frequency === 'One-Time';
    };
    const partnerRows = new Map<
      string,
      { key: string; name: string; tier: string; oneTime: boolean; methods: string[]; lastDate: string; amount: number; count: number }
    >();
    const byMethod: Record<string, number> = {};
    let pledgeTotal = 0;
    let oneTimeTotal = 0;
    if (type === 'PARTNERSHIP') {
      txs.forEach((tx) => {
        const p = dbCache.partners.find((x) => x.id === tx.partnerId);
        const key = tx.partnerId || tx.id;
        const oneTime = isOneTime(tx);
        const amt = Number(tx.amount || 0);
        const row = partnerRows.get(key) ?? {
          key,
          name: p?.fullName ?? (tx.description || '').replace(/^.*?—\s*/, '') ?? 'Partner',
          tier: p?.tierOrPledge ?? '',
          oneTime,
          methods: [],
          lastDate: tx.transactionDate,
          amount: 0,
          count: 0,
        };
        row.amount += amt;
        row.count += 1;
        row.lastDate = tx.transactionDate;
        if (!row.methods.includes(tx.paymentMethod)) row.methods.push(tx.paymentMethod);
        partnerRows.set(key, row);
        byMethod[tx.paymentMethod] = (byMethod[tx.paymentMethod] ?? 0) + amt;
        if (oneTime) oneTimeTotal += amt;
        else pledgeTotal += amt;
      });
    }
    const pledged = dbCache.partners
      .filter((p) => p.tenantId === tenantId && p.status !== 'INACTIVE' && p.frequency !== 'One-Time')
      .reduce((t, p) => t + Number(p.monthlyPledge || 0), 0);

    // Tithe / offertory · one total per service
    const serviceRows = new Map<string, { key: string; title: string; date: string; category: string; amount: number }>();
    if (type !== 'PARTNERSHIP') {
      txs.forEach((tx) => {
        const svc = tx.serviceId ? dbCache.services.find((s) => s.id === tx.serviceId) : null;
        const key = svc?.id ?? `day-${tx.transactionDate}`;
        const row = serviceRows.get(key) ?? {
          key,
          title: svc?.title ?? 'Recorded without a service',
          date: svc?.serviceDate ?? tx.transactionDate,
          category: svc?.category ?? '',
          amount: 0,
        };
        row.amount += Number(tx.amount || 0);
        serviceRows.set(key, row);
      });
    }
    const services = [...serviceRows.values()].sort((a, b) => a.date.localeCompare(b.date));
    const highest = services.reduce<(typeof services)[number] | null>((h, s) => (!h || s.amount > h.amount ? s : h), null);
    const sumCat = (c: string) => services.filter((s) => s.category === c).reduce((t, s) => t + s.amount, 0);
    return {
      type,
      from,
      to,
      total,
      count: txs.length,
      partners: [...partnerRows.values()].sort((a, b) => b.amount - a.amount),
      pledgeTotal,
      oneTimeTotal,
      byMethod,
      pledged,
      services,
      highest,
      sundays: sumCat('SUNDAY'),
      midweek: sumCat('MIDWEEK'),
      special: sumCat('SPECIAL'),
    };
  },

  /* ── Administrator corrects or deletes a money entry ── */

  getTransaction(tenantId: string, id: string): FinanceTransaction | null {
    return dbCache.financeTransactions.find((t) => t.tenantId === tenantId && t.id === id) ?? null;
  },

  /** Correct an entry (Administrator only). Saves on this device, syncs, and tells the server directly. */
  updateEntry(input: {
    tenantId: string;
    id: string;
    editedBy: string | null;
    changes: Partial<Pick<FinanceTransaction, 'amount' | 'transactionDate' | 'category' | 'serviceId' | 'paymentMethod' | 'referenceCode' | 'description' | 'receivedFrom' | 'incomeSource'>>;
  }): FinanceTransaction {
    const old = FinanceService.getTransaction(input.tenantId, input.id);
    if (!old) throw new Error('This entry was not found. It may have been deleted.');
    const c = { ...input.changes };
    if (c.amount !== undefined && !(Number(c.amount) > 0)) throw new Error('Enter an amount more than zero.');
    if (old.category === FinanceCategory.REQUISITION_PAYOUT && c.amount !== undefined && Number(c.amount) !== old.amount) {
      throw new Error('A requisition payout keeps its amount. You can fix its date and details.');
    }
    if (c.serviceId) {
      const srv = dbCache.services.find((x) => x.id === c.serviceId && x.tenantId === input.tenantId);
      if (!srv) throw new Error('Pick the service this money was collected in.');
      c.transactionDate = srv.serviceDate.slice(0, 10);
    }
    if (c.transactionDate !== undefined && !/^\d{4}-\d{2}-\d{2}/.test(c.transactionDate)) throw new Error('Pick a valid date.');
    if (old.type === FinanceType.EXPENSE && c.amount !== undefined && Number(c.amount) > old.amount) {
      const available = partnershipPositionOf(input.tenantId).available + old.amount;
      if (Number(c.amount) > available) {
        throw new Error(`Not enough in the church pool. Only ${Math.max(0, available).toLocaleString('en-US')} can be spent here.`);
      }
    }
    const fmt = (d: string) => formatDate(d.slice(0, 10));
    const notes: string[] = [];
    if (c.transactionDate !== undefined && c.transactionDate.slice(0, 10) !== old.transactionDate.slice(0, 10)) notes.push(`Date was ${fmt(old.transactionDate)}`);
    if (c.amount !== undefined && Number(c.amount) !== old.amount) notes.push(`Amount was ${old.amount.toLocaleString('en-US')}`);
    if (c.category !== undefined && c.category !== old.category) notes.push(`Was ${old.category.toLowerCase()}`);
    if (c.serviceId !== undefined && c.serviceId !== old.serviceId) {
      const was = dbCache.services.find((x) => x.id === old.serviceId);
      if (was) notes.push(`Service was ${was.title}`);
    }
    const editNote = notes.length ? notes.join(' · ') : 'Details corrected';
    const updated: FinanceTransaction = {
      ...old,
      ...c,
      amount: c.amount !== undefined ? Number(c.amount) : old.amount,
      editedBy: input.editedBy,
      editedAt: new Date().toISOString(),
      editNote,
    };
    saveDb((draft) => {
      draft.financeTransactions = draft.financeTransactions.map((t) => (t.id === updated.id ? updated : t));
    });
    void apiClient
      .patch(`/finance/transactions/${updated.id}`, { ...c, editNote }, { tenantId: input.tenantId })
      .catch(() => {});
    return updated;
  },

  /** Delete an entry (Administrator only). A requisition payout gives its money back to the requisition. */
  async deleteEntry(tenantId: string, id: string): Promise<void> {
    const old = FinanceService.getTransaction(tenantId, id);
    if (!old) return;
    saveDb((draft) => {
      draft.financeTransactions = draft.financeTransactions.filter((t) => t.id !== id);
      if (old.requisitionId) {
        const req = draft.requisitions.find((r) => r.id === old.requisitionId);
        if (req) {
          const paid = draft.financeTransactions
            .filter((t) => t.requisitionId === req.id && t.type === FinanceType.EXPENSE)
            .reduce((sum, t) => sum + t.amount, 0);
          const ask = requisitionAsk(req);
          req.amountPaid = paid;
          if (req.status === RequisitionStatus.PAID && paid < ask) req.status = RequisitionStatus.APPROVED;
        }
      }
    });
    // Delete on the server straight away (the sync also sends the delete; both are safe together).
    await apiClient.delete(`/finance/transactions/${id}`, { tenantId }).catch(() => {});
  },

  recordExpense(input: {
    tenantId: string;
    serviceId?: string | null;
    departmentId?: string | null;
    requisitionId?: string | null;
    amount: number;
    paymentMethod: 'Cash' | 'Mobile Money' | 'Bank Transfer';
    referenceCode?: string;
    description: string;
    transactionDate: string;
    recordedBy: string;
  }): FinanceTransaction {
    const available = partnershipPositionOf(input.tenantId).available;
    if (Number(input.amount) > available) {
      throw new Error(
        `Not enough church money. Only ${Math.max(0, available).toLocaleString('en-US')} (partnership + bacenta money) is left to spend — tithe and offertory are never spent.`
      );
    }
    const tx: FinanceTransaction = {
      id: uid('ft'),
      tenantId: input.tenantId,
      type: FinanceType.EXPENSE,
      category: input.requisitionId
        ? FinanceCategory.REQUISITION_PAYOUT
        : FinanceCategory.OTHER_EXPENSE,
      sourceScope: input.serviceId ? FinanceScope.SERVICE : FinanceScope.DEPARTMENT,
      serviceId: input.serviceId ?? null,
      departmentId: input.departmentId ?? null,
      partnerId: null,
      memberId: null,
      fellowshipUnitId: null,
      requisitionId: input.requisitionId ?? null,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      referenceCode: input.referenceCode?.trim() || `EXP-${Date.now().toString().slice(-5)}`,
      description: input.description.trim(),
      isVerified: true,
      transactionDate: input.transactionDate,
      recordedBy: input.recordedBy,
      createdAt: new Date().toISOString(),
    };

    saveDb((draft) => {
      draft.financeTransactions.unshift(tx);
      if (input.requisitionId) {
        const req = draft.requisitions.find((r) => r.id === input.requisitionId);
        if (req) {
          const ask = requisitionAsk(req);
          req.amountPaid = Math.min(ask, req.amountPaid + input.amount);
          if (req.amountPaid >= ask) {
            req.status = RequisitionStatus.PAID;
          }
        }
      }
    });
    void apiClient
      .post('/finance/expenses', {
        id: tx.id,
        serviceId: tx.serviceId,
        departmentId: tx.departmentId,
        requisitionId: tx.requisitionId,
        amount: tx.amount,
        paymentMethod: tx.paymentMethod,
        referenceCode: tx.referenceCode,
        description: tx.description,
        transactionDate: tx.transactionDate,
      })
      .catch(() => {});
    return tx;
  },
};

// ─── FELLOWSHIP ENGINE (BACENTAS & CAMPUSES) ──────────────────────────────────

export const FellowshipService = {
  getUnits(tenantId: string, unitType: FellowshipUnitType): FellowshipUnit[] {
    return dbCache.fellowshipUnits
      .filter((u) => u.tenantId === tenantId && u.unitType === unitType)
      .sort((a, b) => a.name.localeCompare(b.name));
  },

  /** The unit a leader leads. Leaders only ever see their own; a head previewing sees the first one. */
  getMyUnit(tenantId: string, unitType: FellowshipUnitType, user: Pick<User, 'id' | 'role' | 'fellowshipUnitId'> | null): FellowshipUnit | null {
    const units = FellowshipService.getUnits(tenantId, unitType);
    if (!user) return null;
    const led = units.find((u) => u.leaderUserId === user.id);
    if (led) return led;
    const me = dbCache.users.find((u) => u.id === user.id);
    const linkedId = me?.fellowshipUnitId ?? user.fellowshipUnitId;
    const linked = units.find((u) => u.id === linkedId && (!u.leaderUserId || u.leaderUserId === user.id));
    if (linked) return linked;
    const isLeader = user.role === UserRole.BACENTA_LEADER || user.role === UserRole.CAMPUS_LEADER;
    return isLeader ? null : units[0] ?? null;
  },

  /** Leader logins in this church that don't lead a unit yet (e.g. given a login from the Team tab). */
  getUnassignedLeaders(tenantId: string, unitType: FellowshipUnitType): User[] {
    const role = unitType === FellowshipUnitType.BACENTA ? UserRole.BACENTA_LEADER : UserRole.CAMPUS_LEADER;
    const leading = new Set(dbCache.fellowshipUnits.map((u) => u.leaderUserId).filter(Boolean));
    return dbCache.users.filter((u) => u.tenantId === tenantId && u.role === role && u.isActive !== false && !leading.has(u.id));
  },

  getUnitById(unitId: string | null): FellowshipUnit | null {
    if (!unitId) return null;
    return dbCache.fellowshipUnits.find((u) => u.id === unitId) ?? null;
  },

  createUnit(input: {
    tenantId: string;
    unitType: FellowshipUnitType;
    name: string;
    locationOrInstitution: string;
    meetingDay: string;
    leaderName: string;
    leaderPhone: string;
    leaderEmail?: string;
    /** An existing leader login to appoint (instead of creating one). */
    leaderUserId?: string | null;
    assignedMemberIds?: string[];
  }): FellowshipUnit {
    const unitId = uid(input.unitType === FellowshipUnitType.BACENTA ? 'bac' : 'camp');
    const now = new Date().toISOString();
    const leaderRole = input.unitType === FellowshipUnitType.BACENTA ? UserRole.BACENTA_LEADER : UserRole.CAMPUS_LEADER;
    const dept = DepartmentService.getDepartmentByCode(
      input.tenantId,
      input.unitType === FellowshipUnitType.BACENTA ? DepartmentCode.BACENTA : DepartmentCode.CAMPUSES
    );

    // Who leads it: an existing login, a login matched by email, or a new login made on the server.
    const email = input.leaderEmail?.trim().toLowerCase() || '';
    let existingLeader = input.leaderUserId ? dbCache.users.find((u) => u.id === input.leaderUserId) ?? null : null;
    if (!existingLeader && email) {
      const byEmail = dbCache.users.find((u) => u.email.toLowerCase() === email) ?? null;
      if (byEmail && byEmail.tenantId !== input.tenantId) throw new Error(`${email} already has a login at another church.`);
      if (byEmail && byEmail.role !== leaderRole) {
        throw new Error(`${email} already signs in as ${byEmail.role.replace(/_/g, ' ').toLowerCase()}. Use a different email for the leader.`);
      }
      existingLeader = byEmail;
    }
    if (existingLeader && dbCache.fellowshipUnits.some((u) => u.leaderUserId === existingLeader!.id)) {
      throw new Error(`${existingLeader.fullName} already leads another ${input.unitType === FellowshipUnitType.BACENTA ? 'Bacenta' : 'Campus'}.`);
    }
    const leaderUserId = existingLeader?.id ?? (email ? uid('u') : null);

    const unit: FellowshipUnit = {
      id: unitId,
      tenantId: input.tenantId,
      unitType: input.unitType,
      name: input.name.trim(),
      locationOrInstitution: input.locationOrInstitution.trim(),
      meetingDay: input.meetingDay.trim() || 'Wednesday 6:00 PM',
      leaderUserId,
      leaderName: (existingLeader?.fullName ?? input.leaderName).trim(),
      leaderPhone: formatPhoneNumber(existingLeader?.phoneNumber || input.leaderPhone),
      createdAt: now,
    };

    saveDb((draft) => {
      draft.fellowshipUnits.push(unit);
      if (existingLeader) {
        const u = draft.users.find((x) => x.id === existingLeader!.id);
        if (u) u.fellowshipUnitId = unitId;
      }
      if (input.assignedMemberIds?.length) {
        draft.members.forEach((m) => {
          if (input.assignedMemberIds!.includes(m.id)) {
            if (input.unitType === FellowshipUnitType.BACENTA) {
              m.bacentaId = unitId;
            } else {
              m.campusId = unitId;
            }
          }
        });
      }
    });

    // New leader: make the real login on the server (same id), which also emails their invite.
    if (!existingLeader && leaderUserId && email) {
      PlatformService.createUser({
        id: leaderUserId,
        tenantId: input.tenantId,
        fullName: input.leaderName,
        email,
        phoneNumber: input.leaderPhone,
        role: leaderRole,
        departmentId: dept?.id ?? null,
        fellowshipUnitId: unitId,
      });
    }

    return unit;
  },

  assignMemberToUnit(
    memberId: string,
    unitId: string,
    unitType: FellowshipUnitType
  ): void {
    saveDb((draft) => {
      const m = draft.members.find((x) => x.id === memberId);
      if (!m) return;
      if (unitType === FellowshipUnitType.BACENTA) {
        m.bacentaId = unitId;
      } else {
        m.campusId = unitId;
      }
    });
  },

  getUnitMembers(tenantId: string, unitId: string, unitType: FellowshipUnitType): Member[] {
    return dbCache.members.filter(
      (m) =>
        m.tenantId === tenantId &&
        m.isActive &&
        (unitType === FellowshipUnitType.BACENTA
          ? m.bacentaId === unitId
          : m.campusId === unitId)
    );
  },

  getMeetings(tenantId: string, unitIds?: string[]): FellowshipMeeting[] {
    return dbCache.fellowshipMeetings
      .filter(
        (m) => m.tenantId === tenantId && (!unitIds || unitIds.includes(m.unitId))
      )
      .sort((a, b) => b.meetingDate.localeCompare(a.meetingDate));
  },

  getMeetingAttendance(tenantId: string, meetingId?: string): FellowshipMeetingAttendance[] {
    return dbCache.fellowshipMeetingAttendance.filter(
      (a) => a.tenantId === tenantId && (!meetingId || a.meetingId === meetingId)
    );
  },

  submitMeetingAndAttendance(input: {
    tenantId: string;
    unitId: string;
    unitName: string;
    unitType: FellowshipUnitType;
    meetingDate: string;
    title: string;
    checkedInMemberIds: string[];
    labourersCount: number;
    soulsWonCount: number;
    newSouls?: { fullName: string; phoneNumber: string }[];
    testimony: string;
    submittedBy: string;
  }): FellowshipMeeting {
    const now = new Date().toISOString();
    const meeting: FellowshipMeeting = {
      id: uid('fm'),
      tenantId: input.tenantId,
      unitId: input.unitId,
      meetingDate: input.meetingDate,
      title: input.title.trim() || `${input.unitName} Fellowship`,
      labourersCount: Math.max(1, input.labourersCount),
      soulsWonCount: Math.max(0, input.soulsWonCount),
      testimony: input.testimony.trim(),
      titheCollected: 0,
      offertoryCollected: 0,
      submittedBy: input.submittedBy,
      createdAt: now,
    };

    const attRows: FellowshipMeetingAttendance[] = input.checkedInMemberIds.map((mId) => ({
      id: uid('fma'),
      tenantId: input.tenantId,
      meetingId: meeting.id,
      memberId: mId,
      checkedInAt: now,
    }));

    saveDb((draft) => {
      draft.fellowshipMeetings.unshift(meeting);
      draft.fellowshipMeetingAttendance.push(...attRows);
      input.newSouls?.forEach((s) => {
        if (s.fullName.trim()) {
          draft.soulsWon.unshift({
            id: uid('sw'),
            tenantId: input.tenantId,
            fullName: s.fullName.trim(),
            phoneNumber: formatPhoneNumber(s.phoneNumber),
            guardianName: '',
            guardianPhone: '',
            isChild: false,
            sourceType:
              input.unitType === FellowshipUnitType.BACENTA
                ? SoulSourceType.BACENTA_MEETING
                : SoulSourceType.CAMPUS_MEETING,
            sourceLabel: `${input.unitName} Meeting`,
            serviceId: null,
            fellowshipUnitId: input.unitId,
            wonDate: input.meetingDate,
            status: SoulStatus.NEW,
            notes: input.testimony.trim(),
            createdAt: now,
          });
        }
      });
    });

    return meeting;
  },

  getOutreaches(tenantId: string, unitIds?: string[]): FellowshipOutreach[] {
    return dbCache.fellowshipOutreaches
      .filter(
        (o) => o.tenantId === tenantId && (!unitIds || unitIds.includes(o.unitId))
      )
      .sort((a, b) => b.outreachDate.localeCompare(a.outreachDate));
  },

  submitOutreachReport(input: {
    tenantId: string;
    unitId: string;
    unitName: string;
    unitType: FellowshipUnitType;
    outreachDate: string;
    location: string;
    labourersCount: number;
    soulsWonCount: number;
    newSouls?: { fullName: string; phoneNumber: string }[];
    testimony: string;
    submittedBy: string;
  }): FellowshipOutreach {
    const now = new Date().toISOString();
    const outreach: FellowshipOutreach = {
      id: uid('fo'),
      tenantId: input.tenantId,
      unitId: input.unitId,
      outreachDate: input.outreachDate,
      location: input.location.trim(),
      labourersCount: Math.max(1, input.labourersCount),
      soulsWonCount: Math.max(0, input.soulsWonCount),
      testimony: input.testimony.trim(),
      submittedBy: input.submittedBy,
      createdAt: now,
    };

    saveDb((draft) => {
      draft.fellowshipOutreaches.unshift(outreach);
      input.newSouls?.forEach((s) => {
        if (s.fullName.trim()) {
          draft.soulsWon.unshift({
            id: uid('sw'),
            tenantId: input.tenantId,
            fullName: s.fullName.trim(),
            phoneNumber: formatPhoneNumber(s.phoneNumber),
            guardianName: '',
            guardianPhone: '',
            isChild: false,
            sourceType:
              input.unitType === FellowshipUnitType.BACENTA
                ? SoulSourceType.BACENTA_OUTREACH
                : SoulSourceType.CAMPUS_OUTREACH,
            sourceLabel: `${input.unitName} Outreach`,
            serviceId: null,
            fellowshipUnitId: input.unitId,
            wonDate: input.outreachDate,
            status: SoulStatus.NEW,
            notes: input.testimony.trim(),
            createdAt: now,
          });
        }
      });
    });

    return outreach;
  },

  submitUnitFinance(input: {
    tenantId: string;
    unitId: string;
    unitName: string;
    unitType: FellowshipUnitType;
    category: FinanceCategory.OFFERTORY | FinanceCategory.TITHE;
    amount: number;
    paymentMethod: 'Cash' | 'Mobile Money' | 'Bank Transfer';
    referenceCode?: string;
    transactionDate: string;
    recordedBy: string;
  }): FinanceTransaction {
    const dept = DepartmentService.getDepartmentByCode(
      input.tenantId,
      input.unitType === FellowshipUnitType.BACENTA
        ? DepartmentCode.BACENTA
        : DepartmentCode.CAMPUSES
    );
    const tx: FinanceTransaction = {
      id: uid('ft'),
      tenantId: input.tenantId,
      type: FinanceType.INCOME,
      category: input.category,
      sourceScope:
        input.unitType === FellowshipUnitType.BACENTA
          ? FinanceScope.BACENTA_MEETING
          : FinanceScope.CAMPUS_MEETING,
      serviceId: null,
      departmentId: dept?.id ?? null,
      partnerId: null,
      memberId: null,
      fellowshipUnitId: input.unitId,
      requisitionId: null,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      referenceCode:
        input.referenceCode?.trim() || `FLW-${Date.now().toString().slice(-5)}`,
      description: `${input.unitName} Meeting ${input.category}`,
      isVerified: false,
      receiptStatus: 'PENDING',
      confirmedBy: null,
      confirmedAt: null,
      transactionDate: input.transactionDate,
      recordedBy: input.recordedBy,
      createdAt: new Date().toISOString(),
    };

    saveDb((draft) => {
      draft.financeTransactions.unshift(tx);
    });
    return tx;
  },
};

// ─── TELE PASTORING, 3-MISSED SERVICES & 4-WEEK SOULS SERVICE ─────────────────

export interface AbsenteeItem {
  personId: string;
  fullName: string;
  phoneNumber: string;
  secondaryLabel: string;
  missedServicesCount: number;
  lastAttendedDate: string | null;
  followup: AbsenteeFollowup | null;
}

export const TelePastoringService = {
  /**
   * Computes members or children who spent the last 3 consecutive services without attending
   */
  getThreeServiceAbsentees(
    tenantId: string,
    personType: 'ADULT' | 'CHILD'
  ): AbsenteeItem[] {
    const sortedServices = [...dbCache.services]
      .filter((s) => s.tenantId === tenantId)
      .sort((a, b) => b.serviceDate.localeCompare(a.serviceDate));

    if (sortedServices.length < 3) return [];

    const lastThree = sortedServices.slice(0, 3);
    const lastThreeIds = new Set(lastThree.map((s) => s.id));
    const oldestOfThreeDate = lastThree[lastThree.length - 1].serviceDate;

    if (personType === 'CHILD') {
      const eligibleKids = dbCache.children.filter(
        (c) => c.tenantId === tenantId && c.isActive && c.joinedAt <= oldestOfThreeDate
      );
      return eligibleKids
        .filter((child) => {
          const attendedAny = dbCache.childAttendance.some(
            (ca) => ca.childId === child.id && lastThreeIds.has(ca.serviceId)
          );
          return !attendedAny;
        })
        .map((child) => {
          const pastVisits = dbCache.childAttendance
            .filter((ca) => ca.childId === child.id)
            .map(
              (ca) => dbCache.services.find((s) => s.id === ca.serviceId)?.serviceDate ?? ''
            )
            .filter(Boolean)
            .sort()
            .reverse();

          const followup =
            dbCache.absenteeFollowups.find(
              (f) => f.tenantId === tenantId && f.childId === child.id
            ) ?? null;

          return {
            personId: child.id,
            fullName: child.fullName,
            phoneNumber: child.guardianPhone,
            secondaryLabel: `Guardian: ${child.guardianName} (${child.ageGroup})`,
            missedServicesCount: 3,
            lastAttendedDate: pastVisits[0] ?? null,
            followup,
          };
        });
    }

    const eligibleAdults = dbCache.members.filter(
      (m) => m.tenantId === tenantId && m.isActive && m.joinedAt <= oldestOfThreeDate
    );

    return eligibleAdults
      .filter((member) => {
        const attendedAny = dbCache.serviceAttendance.some(
          (sa) => sa.memberId === member.id && lastThreeIds.has(sa.serviceId)
        );
        return !attendedAny;
      })
      .map((member) => {
        const pastVisits = dbCache.serviceAttendance
          .filter((sa) => sa.memberId === member.id)
          .map(
            (sa) => dbCache.services.find((s) => s.id === sa.serviceId)?.serviceDate ?? ''
          )
          .filter(Boolean)
          .sort()
          .reverse();

        const followup =
          dbCache.absenteeFollowups.find(
            (f) => f.tenantId === tenantId && f.memberId === member.id
          ) ?? null;

        return {
          personId: member.id,
          fullName: member.fullName,
          phoneNumber: member.phoneNumber,
          secondaryLabel: member.residence || 'General',
          missedServicesCount: 3,
          lastAttendedDate: pastVisits[0] ?? null,
          followup,
        };
      });
  },

  saveAbsenteeFollowup(input: {
    tenantId: string;
    personType: 'ADULT' | 'CHILD';
    personId: string;
    status: AbsenteeStatus;
    comment: string;
    followedBy: string;
  }): AbsenteeFollowup {
    const now = new Date().toISOString();
    let result!: AbsenteeFollowup;

    saveDb((draft) => {
      const existing = draft.absenteeFollowups.find(
        (f) =>
          f.tenantId === input.tenantId &&
          (input.personType === 'ADULT'
            ? f.memberId === input.personId
            : f.childId === input.personId)
      );
      if (existing) {
        existing.status = input.status;
        existing.comment = input.comment.trim();
        existing.followedBy = input.followedBy;
        existing.updatedAt = now;
        result = existing;
      } else {
        result = {
          id: uid('af'),
          tenantId: input.tenantId,
          personType: input.personType,
          memberId: input.personType === 'ADULT' ? input.personId : null,
          childId: input.personType === 'CHILD' ? input.personId : null,
          missedServicesCount: 3,
          status: input.status,
          comment: input.comment.trim(),
          followedBy: input.followedBy,
          updatedAt: now,
        };
        draft.absenteeFollowups.unshift(result);
      }
    });

    return result;
  },

  getReachouts(tenantId: string, memberId?: string): TeleReachout[] {
    return dbCache.teleReachouts
      .filter((r) => r.tenantId === tenantId && (!memberId || r.memberId === memberId))
      .sort((a, b) => b.reachoutDate.localeCompare(a.reachoutDate));
  },

  submitReachout(input: {
    tenantId: string;
    memberId: string;
    serviceId?: string | null;
    mode: ReachoutMode;
    labourersCount?: number | null;
    amountSpentOrSent: number;
    comment: string;
    reachoutDate: string;
    reachedBy: string;
  }): TeleReachout {
    const now = new Date().toISOString();
    const teleDept = DepartmentService.getDepartmentByCode(
      input.tenantId,
      DepartmentCode.TELE_PASTORING
    );
    const member = dbCache.members.find((m) => m.id === input.memberId);

    let financeTxId: string | null = null;
    let expenseTx: FinanceTransaction | null = null;

    if (input.amountSpentOrSent > 0) {
      financeTxId = uid('ft');
      expenseTx = {
        id: financeTxId,
        tenantId: input.tenantId,
        type: FinanceType.EXPENSE,
        category: FinanceCategory.TELE_REACHOUT_EXPENSE,
        sourceScope: input.serviceId ? FinanceScope.SERVICE : FinanceScope.DEPARTMENT,
        serviceId: input.serviceId ?? null,
        departmentId: teleDept?.id ?? null,
        partnerId: null,
        memberId: input.memberId,
        fellowshipUnitId: null,
        requisitionId: null,
        amount: input.amountSpentOrSent,
        paymentMethod: input.mode === ReachoutMode.PHONE_CALL ? 'Mobile Money' : 'Cash',
        referenceCode: `TR-${Date.now().toString().slice(-5)}`,
        description: `Tele-Pastoring ${
          input.mode === ReachoutMode.PHYSICAL_VISIT ? 'Physical Visit' : 'Phone Support'
        } — ${member?.fullName ?? 'Member'}`,
        isVerified: true,
        transactionDate: input.reachoutDate,
        recordedBy: input.reachedBy,
        createdAt: now,
      };
    }

    const reachout: TeleReachout = {
      id: uid('tr'),
      tenantId: input.tenantId,
      memberId: input.memberId,
      serviceId: input.serviceId ?? null,
      mode: input.mode,
      labourersCount:
        input.mode === ReachoutMode.PHYSICAL_VISIT
          ? Math.max(1, input.labourersCount || 1)
          : null,
      amountSpent: Math.max(0, input.amountSpentOrSent || 0),
      comment: input.comment.trim(),
      financeTransactionId: financeTxId,
      reachedBy: input.reachedBy,
      reachoutDate: input.reachoutDate,
      createdAt: now,
    };

    saveDb((draft) => {
      draft.teleReachouts.unshift(reachout);
      if (expenseTx) {
        draft.financeTransactions.unshift(expenseTx);
      }
    });

    return reachout;
  },

  getSoulsWon(tenantId: string, options?: { onlyChildren?: boolean }): SoulWon[] {
    return dbCache.soulsWon
      .filter(
        (s) =>
          s.tenantId === tenantId &&
          (options?.onlyChildren === undefined || s.isChild === options.onlyChildren)
      )
      .sort((a, b) => b.wonDate.localeCompare(a.wonDate));
  },

  addSoulWon(input: {
    tenantId: string;
    fullName: string;
    phoneNumber: string;
    guardianName?: string;
    guardianPhone?: string;
    isChild: boolean;
    sourceType: SoulSourceType;
    sourceLabel: string;
    serviceId?: string | null;
    fellowshipUnitId?: string | null;
    wonDate: string;
    notes?: string;
  }): SoulWon {
    const record: SoulWon = {
      id: uid('sw'),
      tenantId: input.tenantId,
      fullName: input.fullName.trim(),
      phoneNumber: formatPhoneNumber(input.phoneNumber),
      guardianName: input.guardianName?.trim() || '',
      guardianPhone: input.guardianPhone ? formatPhoneNumber(input.guardianPhone) : '',
      isChild: input.isChild,
      sourceType: input.sourceType,
      sourceLabel: input.sourceLabel,
      serviceId: input.serviceId ?? null,
      fellowshipUnitId: input.fellowshipUnitId ?? null,
      wonDate: input.wonDate,
      status: SoulStatus.NEW,
      notes: input.notes?.trim() || '',
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.soulsWon.unshift(record);
    });
    return record;
  },

  /** Undo a "soul won" mark made by mistake (only before any follow-up has been logged). */
  removeSoul(soulId: string): void {
    saveDb((draft) => {
      draft.soulsWon = draft.soulsWon.filter((s) => s.id !== soulId);
    });
  },

  getSoulFollowupWeeks(tenantId: string, soulId?: string): SoulFollowupWeek[] {
    return dbCache.soulFollowupWeeks
      .filter((w) => w.tenantId === tenantId && (!soulId || w.soulId === soulId))
      .sort((a, b) => a.weekNumber - b.weekNumber);
  },

  recordSoulFollowupWeek(input: {
    tenantId: string;
    soulId: string;
    weekNumber: 1 | 2 | 3 | 4;
    contactMode: ReachoutMode;
    attendedService: boolean;
    comment: string;
    completedBy: string;
  }): void {
    const now = new Date().toISOString();
    saveDb((draft) => {
      const existing = draft.soulFollowupWeeks.find(
        (w) => w.soulId === input.soulId && w.weekNumber === input.weekNumber
      );
      if (existing) {
        existing.contactMode = input.contactMode;
        existing.attendedService = input.attendedService;
        existing.comment = input.comment.trim();
        existing.completedBy = input.completedBy;
        existing.completedAt = now;
      } else {
        draft.soulFollowupWeeks.push({
          id: uid('sfw'),
          tenantId: input.tenantId,
          soulId: input.soulId,
          weekNumber: input.weekNumber,
          contactMode: input.contactMode,
          attendedService: input.attendedService,
          comment: input.comment.trim(),
          completedBy: input.completedBy,
          completedAt: now,
        });
      }

      // Advance soul status up to INTEGRATED once all 4 weeks are logged
      const soul = draft.soulsWon.find((s) => s.id === input.soulId);
      if (soul) {
        const completedCount = draft.soulFollowupWeeks.filter(
          (w) => w.soulId === input.soulId
        ).length;
        if (completedCount >= 4) {
          soul.status = SoulStatus.INTEGRATED;
        } else {
          const maxWeek = Math.max(
            ...draft.soulFollowupWeeks
              .filter((w) => w.soulId === input.soulId)
              .map((w) => w.weekNumber)
          );
          const statusMap: Record<number, SoulStatus> = {
            1: SoulStatus.WEEK_1,
            2: SoulStatus.WEEK_2,
            3: SoulStatus.WEEK_3,
            4: SoulStatus.INTEGRATED,
          };
          soul.status = statusMap[maxWeek] ?? SoulStatus.WEEK_1;
        }
      }
    });
  },
};



// ─── SUBSCRIPTION (UGX 50,000 / month, 7-day trial) ──────────────────────────

export const SUBSCRIPTION_FEE = 50000;
export const TRIAL_DAYS = 7;
/** How many days before the end date the Admin starts seeing "payment due". */
export const DUE_SOON_DAYS = 3;

export type SubscriptionPhase = 'trial' | 'active' | 'due' | 'expired';

export interface SubscriptionState {
  phase: SubscriptionPhase;
  /** Still inside the free trial (phase may be 'trial', 'due' or 'expired'). */
  isTrial: boolean;
  /** When access ends (trial end or paid-until date). */
  endsAt: Date;
  /** Whole days left, never below 0. */
  daysLeft: number;
  /** Current day of the trial window (1..totalDays), meaningful while isTrial. */
  trialDay: number;
  /** Total days in the current trial or paid period (includes added Council offer days). */
  totalDays: number;
  /** Extra free days added via Network Council trial offers for the current period. */
  offerDaysAdded: number;
  /** True when at least one Council trial offer has extended the current period. */
  hasTrialOffer: boolean;
  fee: number;
}

const addOneMonth = (from: Date): Date => {
  const d = new Date(from);
  const day = d.getDate();
  d.setMonth(d.getMonth() + 1);
  if (d.getDate() < day) d.setDate(0); // 31 Jan → 28/29 Feb
  return d;
};

/* ── First timers · Tele Pastoring follows each one for 4 Sundays ─────────── */
export type FirstTimerWeek = { serviceId: string | null; date: string | null; state: 'CAME' | 'MISSED' | 'NEXT'; note: FirstTimerFollowup | null };
export type FirstTimerItem = {
  member: Member;
  firstDate: string;
  firstServiceTitle: string;
  weeks: FirstTimerWeek[];
  came: number;
  seen: number;
  ready: boolean;
};

export const FirstTimerService = {
  /** The 4 Sunday services from the person's first visit, with whether they came to each. */
  weeksFor(tenantId: string, member: Member): { firstDate: string; firstServiceTitle: string; weeks: FirstTimerWeek[] } {
    const services = [...dbCache.services].filter((s) => s.tenantId === tenantId).sort((a, b) => a.serviceDate.localeCompare(b.serviceDate));
    const attended = new Set(dbCache.serviceAttendance.filter((a) => a.memberId === member.id).map((a) => a.serviceId));
    const firstAtt = services.find((s) => attended.has(s.id));
    const firstDate = [member.joinedAt, firstAtt?.serviceDate].filter(Boolean).sort()[0] ?? member.joinedAt;
    const sundays = services.filter((s) => s.category === ServiceCategory.SUNDAY);
    const pool = (sundays.length ? sundays : services).filter((s) => s.serviceDate >= firstDate);
    // A first visit at a midweek service still counts as their first week.
    if (firstAtt && !pool.some((s) => s.id === firstAtt.id) && firstAtt.serviceDate >= firstDate) pool.unshift(firstAtt);
    const four = pool.slice(0, 4);
    const notes = (dbCache.firstTimerFollowups ?? []).filter((n) => n.memberId === member.id);
    const today = new Date().toISOString().slice(0, 10);
    const weeks: FirstTimerWeek[] = [0, 1, 2, 3].map((i) => {
      const svc = four[i];
      const note = notes.find((n) => n.weekNumber === i + 1) ?? null;
      if (!svc) return { serviceId: null, date: null, state: 'NEXT', note };
      const state = attended.has(svc.id) ? 'CAME' : svc.serviceDate < today || svc.status === 'CLOSED' ? 'MISSED' : 'NEXT';
      return { serviceId: svc.id, date: svc.serviceDate, state, note };
    });
    return { firstDate, firstServiceTitle: firstAtt?.title ?? four[0]?.title ?? '', weeks };
  },

  /** Everyone still in first-timer follow-up. */
  getFirstTimers(tenantId: string): FirstTimerItem[] {
    return dbCache.members
      .filter((m) => m.tenantId === tenantId && m.isActive && m.isFirstTimer)
      .map((member) => {
        const { firstDate, firstServiceTitle, weeks } = FirstTimerService.weeksFor(tenantId, member);
        const came = weeks.filter((w) => w.state === 'CAME').length;
        const seen = weeks.filter((w) => w.state !== 'NEXT').length;
        return { member, firstDate, firstServiceTitle, weeks, came, seen, ready: came >= 3 };
      })
      .sort((a, b) => Number(b.ready) - Number(a.ready) || b.firstDate.localeCompare(a.firstDate));
  },

  /** First timers who were made members (most recent first). */
  getBecameMembers(tenantId: string): Member[] {
    return dbCache.members
      .filter((m) => m.tenantId === tenantId && m.becameMemberAt)
      .sort((a, b) => String(b.becameMemberAt).localeCompare(String(a.becameMemberAt)));
  },

  logWeek(input: { tenantId: string; memberId: string; weekNumber: number; note: string; contactMode: string; completedBy: string }): FirstTimerFollowup {
    if (!input.note.trim()) throw new Error('Write a short note about this week.');
    const existing = (dbCache.firstTimerFollowups ?? []).find((n) => n.memberId === input.memberId && n.weekNumber === input.weekNumber);
    const record: FirstTimerFollowup = {
      id: existing?.id ?? uid('ftf'),
      tenantId: input.tenantId,
      memberId: input.memberId,
      weekNumber: input.weekNumber,
      note: input.note.trim(),
      contactMode: input.contactMode,
      completedBy: input.completedBy,
      completedAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.firstTimerFollowups = draft.firstTimerFollowups.filter((n) => n.id !== record.id);
      draft.firstTimerFollowups.push(record);
    });
    return record;
  },

  /** They kept coming — move them from first timers into the members list. */
  markAsMember(input: { tenantId: string; memberId: string; bacentaId: string | null; residence?: string; enrolInDiscipleship: boolean; by: string }): void {
    saveDb((draft) => {
      const m = draft.members.find((x) => x.id === input.memberId);
      if (!m) return;
      m.isFirstTimer = false;
      m.becameMemberAt = new Date().toISOString();
      if (input.bacentaId !== undefined) m.bacentaId = input.bacentaId;
      if (input.residence?.trim()) m.residence = input.residence.trim();
    });
    if (input.enrolInDiscipleship) DiscipleshipService.enroll(input.tenantId, input.memberId, input.by);
  },
};

export const SubscriptionService = {
  getState(tenant: Tenant | null, now: Date = new Date()): SubscriptionState | null {
    if (!tenant) return null;
    const fee = tenant.monthlyFee || SUBSCRIPTION_FEE;
    const isTrial = (tenant.subscriptionStatus ?? 'TRIALING') === 'TRIALING';
    const endIso = isTrial ? tenant.trialEndsAt : tenant.subscriptionEndsAt;
    const endsAt = endIso
      ? new Date(endIso)
      : new Date(new Date(tenant.createdAt).getTime() + TRIAL_DAYS * DAY_MS);
    const msLeft = endsAt.getTime() - now.getTime();
    const daysLeft = Math.max(0, Math.ceil(msLeft / DAY_MS));

    const lastPaidMs = tenant.lastPaidAt ? new Date(tenant.lastPaidAt).getTime() : 0;
    const offerDaysAdded = (dbCache.subscriptionPayments ?? [])
      .filter((p) => {
        if (p.tenantId !== tenant.id || p.status !== 'COMPLETED' || p.paymentMethod !== 'TRIAL_OFFER') {
          return false;
        }
        if (lastPaidMs > 0) {
          const offerTime = new Date(p.completedAt || p.createdAt).getTime();
          return offerTime >= lastPaidMs;
        }
        return true;
      })
      .reduce((sum, p) => {
        const span = Math.round(
          (new Date(p.periodEnd).getTime() - new Date(p.periodStart).getTime()) / DAY_MS
        );
        return sum + Math.max(1, span);
      }, 0);

    let totalDays: number;
    if (isTrial) {
      const baseStartIso = tenant.setupCompletedAt || tenant.createdAt;
      const spanDays = Math.max(
        TRIAL_DAYS,
        Math.round((endsAt.getTime() - new Date(baseStartIso).getTime()) / DAY_MS)
      );
      totalDays =
        offerDaysAdded > 0
          ? Math.max(TRIAL_DAYS + offerDaysAdded, daysLeft)
          : Math.max(TRIAL_DAYS, spanDays, daysLeft);
    } else {
      const paidStartIso = tenant.lastPaidAt || tenant.createdAt;
      const paidSpanDays = Math.max(
        30,
        Math.round((endsAt.getTime() - new Date(paidStartIso).getTime()) / DAY_MS)
      );
      totalDays = Math.max(30 + offerDaysAdded, paidSpanDays, daysLeft);
    }

    const hasTrialOffer = offerDaysAdded > 0 || (isTrial && totalDays > TRIAL_DAYS);
    const trialDay = Math.min(totalDays, Math.max(1, totalDays - daysLeft + 1));

    let phase: SubscriptionPhase;
    if (tenant.subscriptionStatus === 'PAST_DUE' || tenant.subscriptionStatus === 'SUSPENDED' || msLeft <= 0) {
      phase = 'expired';
    } else if (msLeft <= DUE_SOON_DAYS * DAY_MS) {
      phase = 'due';
    } else {
      phase = isTrial ? 'trial' : 'active';
    }
    return {
      phase,
      isTrial,
      endsAt,
      daysLeft,
      trialDay,
      totalDays,
      offerDaysAdded,
      hasTrialOffer,
      fee,
    };
  },

  getPayments(tenantId: string): SubscriptionPayment[] {
    return (dbCache.subscriptionPayments ?? [])
      .filter((p) => p.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  /** Syncs a backend-returned SubscriptionPayment (and optional updated Tenant) into the local reactive store. */
  syncPaymentAndTenant(payment: SubscriptionPayment, tenant?: Tenant | null): SubscriptionPayment {
    const normalizedPayment: SubscriptionPayment = {
      ...payment,
      amount: Number(payment.amount),
    };
    saveDb((draft) => {
      const list = [...(draft.subscriptionPayments ?? [])];
      const idx = list.findIndex(
        (p) => p.id === normalizedPayment.id || p.referenceNumber === normalizedPayment.referenceNumber
      );
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...normalizedPayment };
      } else {
        list.unshift(normalizedPayment);
      }
      draft.subscriptionPayments = list;

      if (tenant) {
        const tIdx = draft.tenants.findIndex((t) => t.id === tenant.id);
        if (tIdx >= 0) {
          draft.tenants[tIdx] = {
            ...draft.tenants[tIdx],
            ...tenant,
            monthlyFee: Number(tenant.monthlyFee ?? draft.tenants[tIdx].monthlyFee ?? 50000),
          };
        }
      }
    });
    return normalizedPayment;
  },

  /**
   * Initiates a real MarzPay Mobile Money (MTN / Airtel) or Card subscription collection via the backend.
   * Status starts as PENDING; never marks the church paid until MarzPay confirms completion.
   */
  async initiateMarzPayCollection(input: {
    method: 'MTN_MOMO' | 'AIRTEL_MONEY' | 'VISA';
    phoneNumber?: string;
  }): Promise<{
    payment: SubscriptionPayment;
    marzpayStatus: string;
    redirectUrl: string | null;
    sandboxMode: boolean;
    message: string;
  }> {
    const res = await apiClient.post<{
      payment: SubscriptionPayment;
      marzpayStatus: string;
      redirectUrl: string | null;
      sandboxMode: boolean;
      message: string;
    }>('/billing/subscription/collect', input);

    const synced = SubscriptionService.syncPaymentAndTenant(res.payment);
    return { ...res, payment: synced };
  },

  /** Polls the backend (which checks PostgreSQL + MarzPay GET /collect-money/{uuid}) for final confirmation. */
  async checkMarzPayPaymentStatus(referenceNumber: string): Promise<{
    status: SubscriptionPayment['status'];
    marzpayStatus: string;
    payment: SubscriptionPayment;
    tenant: Tenant | null;
  }> {
    const res = await apiClient.get<{
      status: SubscriptionPayment['status'];
      marzpayStatus: string;
      payment: SubscriptionPayment;
      tenant: Tenant | null;
    }>(`/billing/subscription/payments/${encodeURIComponent(referenceNumber)}/status`);

    const synced = SubscriptionService.syncPaymentAndTenant(res.payment, res.tenant);
    return { ...res, payment: synced };
  },

  /**
   * Offline fallback helper — records one month's payment locally.
   */
  recordPayment(input: {
    tenantId: string;
    method: SubscriptionPayment['paymentMethod'];
    phoneOrAccount: string;
    referenceNumber?: string;
    recordedBy?: string;
  }): SubscriptionPayment {
    const tenant = dbCache.tenants.find((t) => t.id === input.tenantId);
    if (!tenant) throw new Error('Church not found');
    const state = SubscriptionService.getState(tenant)!;
    const now = new Date();
    const start = state.phase !== 'expired' && state.endsAt > now ? state.endsAt : now;
    const end = addOneMonth(start);
    const payment: SubscriptionPayment = {
      id: uid('pay'),
      tenantId: tenant.id,
      amount: state.fee,
      currency: 'UGX',
      paymentMethod: input.method,
      referenceNumber:
        input.referenceNumber ||
        `MP${now.toISOString().slice(2, 10).replace(/-/g, '')}.${now.getHours()}${now.getMinutes()}.${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      phoneOrAccount: input.phoneOrAccount ? formatPhoneNumber(input.phoneOrAccount) : '',
      status: 'COMPLETED',
      periodStart: start.toISOString(),
      periodEnd: end.toISOString(),
      recordedBy: input.recordedBy,
      createdAt: now.toISOString(),
    };
    saveDb((draft) => {
      draft.subscriptionPayments = [...(draft.subscriptionPayments ?? []), payment];
      const t = draft.tenants.find((x) => x.id === tenant.id);
      if (t) {
        t.subscriptionStatus = 'ACTIVE';
        t.subscriptionEndsAt = end.toISOString();
        t.lastPaidAt = now.toISOString();
      }
    });
    return payment;
  },
};


// ─── GET STARTED (a new church's pastor finishes setup) ───────────────────────

const isOffline = (err: unknown) =>
  /failed to fetch|networkerror|load failed/i.test(err instanceof Error ? err.message : String(err));

export type ChurchProfileInput = {
  name: string;
  shortName: string;
  logoUrl?: string;
  city: string;
  country: string;
  currency: string;
  timezone: string;
  address: string;
  phone: string;
  email: string;
  launchDate: string;
};

export interface DepartmentInviteResult {
  sent: boolean;
  recipientEmail: string;
  signInUrl?: string;
  message: string;
}

export const SetupService = {
  /** Saves the church info the Network Council entered (edited by the pastor). */
  async saveChurch(tenantId: string, input: ChurchProfileInput): Promise<Tenant> {
    const clean = {
      ...input,
      name: input.name.trim(),
      shortName: input.shortName.trim(),
      city: input.city.trim(),
      address: input.address.trim(),
      phone: input.phone ? formatPhoneNumber(input.phone) : '',
      email: input.email.trim().toLowerCase(),
    };
    try {
      const res = await apiClient.patch<{ tenant: Tenant }>('/setup/church', clean);
      PlatformService.syncBackendEntities({ tenant: res.tenant });
      return res.tenant;
    } catch (err) {
      if (!isOffline(err)) throw err;
      let saved: Tenant | null = null;
      saveDb((draft) => {
        const t = draft.tenants.find((x) => x.id === tenantId);
        if (t) {
          Object.assign(t, clean, { logoUrl: clean.logoUrl || t.logoUrl });
          saved = { ...t };
        }
      });
      if (!saved) throw new Error('Church not found');
      return saved;
    }
  },

  /** Adds department heads; each signs in with Google using this email and receives an invite email. */
  async addDepartmentHeads(
    tenantId: string,
    heads: { code: DepartmentCode; name: string; email: string; phone: string }[]
  ): Promise<{ users: User[]; invites: DepartmentInviteResult[] }> {
    try {
      const res = await apiClient.post<{ users: User[]; invites?: DepartmentInviteResult[] }>(
        '/setup/department-heads',
        { heads }
      );
      PlatformService.syncBackendEntities({ users: res.users });
      return { users: res.users, invites: res.invites ?? [] };
    } catch (err) {
      if (!isOffline(err)) throw err;
      const users = heads.map((h) => {
        const dept = DepartmentService.getDepartmentByCode(tenantId, h.code);
        return PlatformService.createUser({
          tenantId,
          fullName: h.name,
          email: h.email,
          phoneNumber: h.phone,
          role: HEAD_ROLE_BY_DEPT[h.code],
          departmentId: dept?.id ?? null,
        });
      });
      const invites: DepartmentInviteResult[] = users.map((u) => ({
        sent: false,
        recipientEmail: u.email,
        signInUrl: `${window.location.origin}/login?email=${encodeURIComponent(u.email)}`,
        message: 'Saved offline — backend was unreachable so the invite email was not sent.',
      }));
      return { users, invites };
    }
  },

  /** Resends the department head welcome email for an already-added leader. */
  async resendDepartmentHeadInvite(userId: string): Promise<DepartmentInviteResult> {
    const res = await apiClient.post<{ invite: DepartmentInviteResult }>(
      `/setup/department-heads/${encodeURIComponent(userId)}/resend-invite`
    );
    return res.invite;
  },

  /** Starts the 7-day free trial from today (once). */
  async startTrial(tenantId: string): Promise<Tenant> {
    try {
      const res = await apiClient.post<{ tenant: Tenant }>('/setup/start-trial');
      PlatformService.syncBackendEntities({ tenant: res.tenant });
      return res.tenant;
    } catch (err) {
      if (!isOffline(err)) throw err;
      let saved: Tenant | null = null;
      saveDb((draft) => {
        const t = draft.tenants.find((x) => x.id === tenantId);
        if (t) {
          if (!t.setupCompletedAt) {
            t.setupCompletedAt = new Date().toISOString();
            t.subscriptionStatus = 'TRIALING';
            t.trialEndsAt = new Date(Date.now() + 7 * DAY_MS).toISOString();
          }
          saved = { ...t };
        }
      });
      if (!saved) throw new Error('Church not found');
      return saved;
    }
  },
};

export const HEAD_ROLE_BY_DEPT: Record<DepartmentCode, UserRole> = {
  [DepartmentCode.ADMIN]: UserRole.ADMIN,
  [DepartmentCode.FINANCE]: UserRole.FINANCE_HOD,
  [DepartmentCode.BACENTA]: UserRole.BACENTA_HOD,
  [DepartmentCode.AIRPORT_STARS]: UserRole.AIRPORT_HOD,
  [DepartmentCode.TELE_PASTORING]: UserRole.TELE_HOD,
  [DepartmentCode.CHILDRENS_CHURCH]: UserRole.CHILDREN_HOD,
  [DepartmentCode.CAMPUSES]: UserRole.CAMPUS_HOD,
  [DepartmentCode.DISCIPLESHIP]: UserRole.DISCIPLESHIP_HOD,
  [DepartmentCode.CUSTOM]: UserRole.DEPT_HOD,
};


// ─── NETWORK COUNCIL: subscriptions wallet ────────────────────────────────────

/** Read-only view of the local store (for summaries and dashboards). */
export const readStore = (): OpenChurchDatabase => dbCache;

export type ManualPaymentMethod = 'MTN_MOMO' | 'AIRTEL_MONEY' | 'BANK_TRANSFER' | 'CASH';

export const CouncilService = {
  /** Records a bank / MoMo Pay / cash payment for a church and unlocks it. */
  async recordManualPayment(
    tenantId: string,
    input: { months: number; method: ManualPaymentMethod; referenceNumber: string; paidOn: string }
  ): Promise<SubscriptionPayment> {
    try {
      const res = await apiClient.post<{ payment: SubscriptionPayment; tenant: Tenant }>(
        `/platform/tenants/${tenantId}/payments`,
        input
      );
      return SubscriptionService.syncPaymentAndTenant(res.payment, res.tenant);
    } catch (err) {
      if (!/failed to fetch|networkerror|load failed/i.test(err instanceof Error ? err.message : String(err))) throw err;
      const tenant = dbCache.tenants.find((t) => t.id === tenantId);
      if (!tenant) throw new Error('Church not found');
      const st = SubscriptionService.getState(tenant)!;
      const now = new Date();
      const start = st.phase !== 'expired' && st.endsAt > now ? st.endsAt : now;
      let end = start;
      for (let i = 0; i < Math.max(1, input.months); i++) end = addOneMonth(end);
      const paidAt = input.paidOn ? new Date(input.paidOn) : now;
      const payment: SubscriptionPayment = {
        id: uid('pay'),
        tenantId,
        amount: st.fee * Math.max(1, input.months),
        currency: tenant.currency || 'UGX',
        paymentMethod: (input.method === 'CASH' ? 'BANK_TRANSFER' : input.method) as SubscriptionPayment['paymentMethod'],
        referenceNumber: input.referenceNumber || `MANUAL-${Date.now().toString(36).toUpperCase()}`,
        phoneOrAccount: '',
        status: 'COMPLETED',
        periodStart: start.toISOString(),
        periodEnd: end.toISOString(),
        completedAt: paidAt.toISOString(),
        createdAt: paidAt.toISOString(),
      };
      return SubscriptionService.syncPaymentAndTenant(payment, {
        ...tenant,
        status: 'ACTIVE',
        subscriptionStatus: 'ACTIVE',
        subscriptionEndsAt: end.toISOString(),
        lastPaidAt: paidAt.toISOString(),
      });
    }
  },

  /** Suspends or reactivates a church (Network Council). */
  async toggleChurch(tenantId: string): Promise<void> {
    try {
      const res = await apiClient.patch<{ data: Tenant }>(`/platform/tenants/${tenantId}/toggle`);
      if (res?.data) PlatformService.syncBackendEntities({ tenant: { ...res.data, monthlyFee: Number(res.data.monthlyFee) } });
      else PlatformService.toggleTenantStatus(tenantId);
    } catch (err) {
      if (!/failed to fetch|networkerror|load failed/i.test(err instanceof Error ? err.message : String(err))) throw err;
      PlatformService.toggleTenantStatus(tenantId);
    }
  },

  /** Grants a free trial extension / promotional offer to a church (Network Council). */
  async extendTrialOffer(
    tenantId: string,
    input: { days: number; note?: string }
  ): Promise<{ offer: SubscriptionPayment; tenant: Tenant }> {
    const days = Math.min(365, Math.max(1, Math.floor(Number(input.days) || 7)));
    const cleanNote = (input.note || '').trim();
    try {
      const res = await apiClient.post<{ offer: SubscriptionPayment; tenant: Tenant }>(
        `/platform/tenants/${tenantId}/extend-trial`,
        { days, note: cleanNote }
      );
      const synced = SubscriptionService.syncPaymentAndTenant(res.offer, res.tenant);
      return { offer: synced, tenant: res.tenant };
    } catch (err) {
      if (!/failed to fetch|networkerror|load failed/i.test(err instanceof Error ? err.message : String(err))) throw err;
      const tenant = dbCache.tenants.find((t) => t.id === tenantId);
      if (!tenant) throw new Error('Church not found');
      const st = SubscriptionService.getState(tenant)!;
      const now = new Date();
      const start = st.phase !== 'expired' && st.endsAt > now ? st.endsAt : now;
      const end = new Date(start.getTime() + days * DAY_MS);
      const isPaidActive = !st.isTrial && st.phase !== 'expired';
      const offerSummary = cleanNote
        ? `+${days} day${days === 1 ? '' : 's'} · ${cleanNote}`
        : `+${days} day${days === 1 ? '' : 's'} trial extension`;
      const offer: SubscriptionPayment = {
        id: uid('offer'),
        tenantId,
        amount: 0,
        currency: tenant.currency || 'UGX',
        paymentMethod: 'TRIAL_OFFER',
        referenceNumber: `OFFER-${Date.now().toString(36).toUpperCase()}`,
        phoneOrAccount: offerSummary,
        status: 'COMPLETED',
        periodStart: start.toISOString(),
        periodEnd: end.toISOString(),
        completedAt: now.toISOString(),
        createdAt: now.toISOString(),
      };
      const updatedTenant: Tenant = isPaidActive
        ? { ...tenant, status: 'ACTIVE', subscriptionStatus: 'ACTIVE', subscriptionEndsAt: end.toISOString() }
        : { ...tenant, status: 'ACTIVE', subscriptionStatus: 'TRIALING', trialEndsAt: end.toISOString() };
      const synced = SubscriptionService.syncPaymentAndTenant(offer, updatedTenant);
      return { offer: synced, tenant: updatedTenant };
    }
  },
};

/** The church's shared member list, as managed by Administration and the Head of Ushers & Airport Stars. */
export const MemberDirectoryService = {
  /** Adds to the member list on this device and saves it to the server in the background. */
  async addMember(input: {
    tenantId: string;
    fullName: string;
    phoneNumber: string;
    gender: 'Male' | 'Female';
    residence: string;
    bacentaId?: string | null;
    isFirstTimer: boolean;
    birthDay?: number | null;
    birthMonth?: number | null;
  }): Promise<Member> {
    return AttendanceAndMemberService.registerMember(input);
  },

  /** Updates a church member's information across every department and syncs with the server. */
  async updateMember(
    memberId: string,
    input: {
      fullName: string;
      phoneNumber: string;
      gender: 'Male' | 'Female';
      residence: string;
      bacentaId?: string | null;
      campusId?: string | null;
      isFirstTimer?: boolean;
      birthDay?: number | null;
      birthMonth?: number | null;
    }
  ): Promise<Member> {
    const existing = dbCache.members.find((m) => m.id === memberId);
    if (!existing) throw new Error('Member not found');

    const cleanName = input.fullName.trim();
    const cleanPhone = formatPhoneNumber(input.phoneNumber.trim());
    if (!cleanName || !cleanPhone) {
      throw new Error('Full name and phone number are required.');
    }

    const patch = {
      fullName: cleanName,
      phoneNumber: cleanPhone,
      gender: input.gender,
      residence: input.residence.trim() || 'General',
      bacentaId: input.bacentaId ?? null,
      ...(input.campusId !== undefined ? { campusId: input.campusId ?? null } : {}),
      ...(input.isFirstTimer !== undefined ? { isFirstTimer: Boolean(input.isFirstTimer) } : {}),
      ...(input.birthDay !== undefined || input.birthMonth !== undefined ? cleanBirthday(input.birthDay, input.birthMonth) : {}),
    };

    let serverMember: Member | null = null;
    if (getStoredToken()) {
      try {
        const res = await apiClient.patch<{ data: Member }>(`/members/${memberId}`, patch, {
          tenantId: existing.tenantId,
        });
        serverMember = res.data;
      } catch (err) {
        if (!isOffline(err)) throw err;
      }
    }

    let updated: Member = existing;
    saveDb((draft) => {
      const m = draft.members.find((x) => x.id === memberId);
      if (!m) return;
      Object.assign(m, patch, serverMember ?? {});
      updated = { ...m };

      // Keep linked Partner & Team User login name/phone aligned in local cache
      for (const p of draft.partners) {
        if (p.memberId === memberId) {
          p.fullName = updated.fullName;
          p.phoneNumber = updated.phoneNumber;
        }
      }
      const linkedUserIds = new Set(
        draft.servingMembers
          .filter((s) => s.memberId === memberId && s.userId)
          .map((s) => s.userId as string)
      );
      for (const u of draft.users) {
        if (linkedUserIds.has(u.id) && u.role !== UserRole.PLATFORM_ADMIN) {
          u.fullName = updated.fullName;
          u.phoneNumber = updated.phoneNumber;
        }
      }
    });

    return updated;
  },

  /** Takes someone off the member list (or puts them back). Their attendance and giving records stay. */
  async setActive(memberId: string, active: boolean, reason = ''): Promise<void> {
    if (getStoredToken()) {
      try {
        await apiClient.patch(`/members/${memberId}/active`, { active, reason });
      } catch (err) {
        if (!isOffline(err)) throw err;
      }
    }
    saveDb((draft) => {
      const m = draft.members.find((x) => x.id === memberId);
      if (!m) return;
      m.isActive = active;
      m.removedReason = active ? undefined : reason;
      m.removedAt = active ? undefined : new Date().toISOString();
    });
  },

  getMember(memberId: string): Member | null {
    return dbCache.members.find((m) => m.id === memberId) ?? null;
  },
};

/* ── Requisition accountability ─────────────────────────────────────────────
   After Finance pays a requisition the department shows what it bought, with receipts.
   A department can't send a new requisition while a paid one is unaccounted for. */
export const AccountabilityService = {
  getAll(tenantId: string, departmentId?: string): RequisitionAccountability[] {
    return (dbCache.requisitionAccountabilities ?? [])
      .filter((a) => a.tenantId === tenantId && (!departmentId || a.departmentId === departmentId))
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  },

  forRequisition(requisitionId: string): RequisitionAccountability | null {
    return (dbCache.requisitionAccountabilities ?? []).find((a) => a.requisitionId === requisitionId) ?? null;
  },

  /** Paid requisitions of a department still waiting for an accountability (or queried by Finance). */
  dueFor(tenantId: string, departmentId: string): Requisition[] {
    return dbCache.requisitions
      .filter((r) => r.tenantId === tenantId && r.departmentId === departmentId && r.status === RequisitionStatus.PAID)
      .filter((r) => {
        const acc = AccountabilityService.forRequisition(r.id);
        return !acc || acc.status === 'QUERIED';
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  submit(input: {
    tenantId: string;
    requisition: Requisition;
    items: AccountabilityItem[];
    balanceMethod: string;
    receiptPaths: string[];
    notes: string;
    submittedBy: string;
  }): RequisitionAccountability {
    const received = Number(input.requisition.amountPaid || requisitionAsk(input.requisition));
    const spent = input.items.reduce((a, i) => a + Number(i.amount || 0), 0);
    // The department's own contribution is spent alongside Finance's payout; any leftover goes back to Finance (never more than it paid).
    const available = received + Number(input.requisition.deptContributionAmount || 0);
    const leftover = Math.min(received, Math.max(0, available - spent));
    const existing = AccountabilityService.forRequisition(input.requisition.id);
    const now = new Date().toISOString();
    const record: RequisitionAccountability = {
      id: existing?.id ?? uid('acc'),
      tenantId: input.tenantId,
      requisitionId: input.requisition.id,
      departmentId: input.requisition.departmentId,
      items: input.items,
      amountReceived: received,
      amountSpent: spent,
      balanceReturned: leftover,
      balanceMethod: leftover > 0 ? input.balanceMethod : '',
      receiptPaths: input.receiptPaths,
      notes: input.notes.trim(),
      status: 'SUBMITTED',
      reviewNote: '',
      submittedBy: input.submittedBy,
      submittedAt: now,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: existing?.createdAt ?? now,
    };
    saveDb((draft) => {
      draft.requisitionAccountabilities = draft.requisitionAccountabilities.filter((a) => a.id !== record.id);
      draft.requisitionAccountabilities.unshift(record);
    });
    return record;
  },

  review(accountabilityId: string, decision: 'ACCEPTED' | 'QUERIED', note: string, reviewedBy: string): void {
    saveDb((draft) => {
      const a = draft.requisitionAccountabilities.find((x) => x.id === accountabilityId);
      if (!a) return;
      a.status = decision;
      a.reviewNote = note.trim();
      a.reviewedBy = reviewedBy;
      a.reviewedAt = new Date().toISOString();
    });
  },
};

/* ── Discipleship ────────────────────────────────────────────────────────────
 * Classes belong to Discipleship only (never in service check-in). A member's
 * status comes from how many classes they attended as a student:
 * 0 → Enrolled, below the track length → In progress, at or above → Completed. */
export type DiscipleshipStage = 'ENROLLED' | 'IN_PROGRESS' | 'COMPLETED';
export interface DiscipleshipProgress {
  enrollment: DiscipleshipEnrollment;
  member: Member | null;
  attended: number;
  target: number;
  stage: DiscipleshipStage;
  lastClassDate: string | null;
  completedOn: string | null;
  missedLastTwo: boolean;
}
export const DEFAULT_CLASSES_TO_COMPLETE = 6;

export const DiscipleshipService = {
  getClasses(tenantId: string): DiscipleshipClass[] {
    return (dbCache.discipleshipClasses ?? [])
      .filter((c) => c.tenantId === tenantId)
      .sort((a, b) => (b.classDate + b.startTime).localeCompare(a.classDate + a.startTime));
  },

  createClass(input: { tenantId: string; departmentId: string; name: string; classDate: string; startTime: string; trainerMemberId: string | null; trainerName: string; createdBy: string; courseId?: string | null; lessonId?: string | null }): DiscipleshipClass {
    const course = input.courseId ? (dbCache.discipleshipCourses ?? []).find((c) => c.id === input.courseId) : null;
    const lesson = input.lessonId ? (dbCache.discipleshipLessons ?? []).find((l) => l.id === input.lessonId) : null;
    const name = (course && lesson ? `${course.name} · Lesson ${lesson.position}: ${lesson.title}` : course ? course.name : input.name).trim();
    if (!name) throw new Error('Give the class a name.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.classDate)) throw new Error('Pick the class date.');
    if (!/^\d{2}:\d{2}$/.test(input.startTime)) throw new Error('Pick the class time.');
    const trainerName = input.trainerName.trim();
    if (!trainerName) throw new Error('Choose who is teaching.');
    const record: DiscipleshipClass = {
      id: uid('dcls'),
      tenantId: input.tenantId,
      departmentId: input.departmentId,
      name,
      classDate: input.classDate,
      startTime: input.startTime,
      trainerMemberId: input.trainerMemberId,
      trainerName,
      courseId: course?.id ?? null,
      lessonId: lesson?.id ?? null,
      createdBy: input.createdBy,
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.discipleshipClasses.unshift(record);
    });
    return record;
  },

  /* ── Classes (courses) and their lessons ── */
  getCourses(tenantId: string): DiscipleshipCourse[] {
    return (dbCache.discipleshipCourses ?? []).filter((c) => c.tenantId === tenantId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  getLessons(courseId: string): DiscipleshipLesson[] {
    return (dbCache.discipleshipLessons ?? []).filter((l) => l.courseId === courseId).sort((a, b) => a.position - b.position);
  },

  createCourse(input: { tenantId: string; departmentId: string; name: string; audience: string; lessons: string[]; createdBy: string }): DiscipleshipCourse {
    const name = input.name.trim();
    if (!name) throw new Error('Give the class a name.');
    const titles = input.lessons.map((t) => t.trim()).filter(Boolean);
    if (titles.length === 0) throw new Error('Add at least one lesson.');
    if (DiscipleshipService.getCourses(input.tenantId).some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('There is already a class with that name.');
    }
    const now = new Date().toISOString();
    const course: DiscipleshipCourse = { id: uid('dcrs'), tenantId: input.tenantId, departmentId: input.departmentId, name, audience: input.audience.trim(), createdBy: input.createdBy, createdAt: now };
    const lessons: DiscipleshipLesson[] = titles.map((title, i) => ({ id: uid('dles'), tenantId: input.tenantId, courseId: course.id, position: i + 1, title, createdAt: now }));
    saveDb((draft) => {
      draft.discipleshipCourses.push(course);
      draft.discipleshipLessons.push(...lessons);
    });
    return course;
  },

  updateCourse(courseId: string, patch: { name?: string; audience?: string }): void {
    saveDb((draft) => {
      const c = draft.discipleshipCourses.find((x) => x.id === courseId);
      if (!c) return;
      if (patch.name?.trim()) c.name = patch.name.trim();
      if (patch.audience !== undefined) c.audience = patch.audience.trim();
    });
  },

  addLesson(courseId: string, title: string): DiscipleshipLesson {
    const course = (dbCache.discipleshipCourses ?? []).find((c) => c.id === courseId);
    if (!course) throw new Error('Class not found.');
    if (!title.trim()) throw new Error('Give the lesson a title.');
    const lesson: DiscipleshipLesson = {
      id: uid('dles'),
      tenantId: course.tenantId,
      courseId,
      position: DiscipleshipService.getLessons(courseId).length + 1,
      title: title.trim(),
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.discipleshipLessons.push(lesson);
    });
    return lesson;
  },

  renameLesson(lessonId: string, title: string): void {
    if (!title.trim()) return;
    saveDb((draft) => {
      const l = draft.discipleshipLessons.find((x) => x.id === lessonId);
      if (l) l.title = title.trim();
    });
  },

  /** Move a lesson up (-1) or down (+1) in its class. */
  moveLesson(lessonId: string, dir: -1 | 1): void {
    const lesson = (dbCache.discipleshipLessons ?? []).find((l) => l.id === lessonId);
    if (!lesson) return;
    const list = DiscipleshipService.getLessons(lesson.courseId);
    const i = list.findIndex((l) => l.id === lessonId);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const other = list[j];
    saveDb((draft) => {
      const a = draft.discipleshipLessons.find((x) => x.id === lesson.id);
      const b = draft.discipleshipLessons.find((x) => x.id === other.id);
      if (a && b) [a.position, b.position] = [b.position, a.position];
    });
  },

  removeLesson(lessonId: string): void {
    const lesson = (dbCache.discipleshipLessons ?? []).find((l) => l.id === lessonId);
    if (!lesson) return;
    saveDb((draft) => {
      draft.discipleshipLessons = draft.discipleshipLessons.filter((l) => l.id !== lessonId);
      draft.discipleshipLessons
        .filter((l) => l.courseId === lesson.courseId)
        .sort((a, b) => a.position - b.position)
        .forEach((l, i) => (l.position = i + 1));
      draft.discipleshipClasses.forEach((c) => {
        if (c.lessonId === lessonId) c.lessonId = null;
      });
    });
  },

  deleteCourse(courseId: string): void {
    saveDb((draft) => {
      draft.discipleshipCourses = draft.discipleshipCourses.filter((c) => c.id !== courseId);
      draft.discipleshipLessons = draft.discipleshipLessons.filter((l) => l.courseId !== courseId);
      draft.discipleshipClasses.forEach((c) => {
        if (c.courseId === courseId) {
          c.courseId = null;
          c.lessonId = null;
        }
      });
    });
  },

  /** Per member: the lessons of each class they attended, and the classes they completed. */
  courseProgress(tenantId: string): Map<string, { attendedCourses: Set<string>; completedCourses: Set<string>; lessonsByCourse: Map<string, Set<string>> }> {
    const classes = new Map(DiscipleshipService.getClasses(tenantId).map((c) => [c.id, c]));
    const out = new Map<string, { attendedCourses: Set<string>; completedCourses: Set<string>; lessonsByCourse: Map<string, Set<string>> }>();
    for (const a of DiscipleshipService.getAttendance(tenantId)) {
      if (a.isTeam) continue;
      const cls = classes.get(a.classId);
      if (!cls?.courseId) continue;
      const row = out.get(a.memberId) ?? { attendedCourses: new Set(), completedCourses: new Set(), lessonsByCourse: new Map() };
      row.attendedCourses.add(cls.courseId);
      const set = row.lessonsByCourse.get(cls.courseId) ?? new Set<string>();
      if (cls.lessonId) set.add(cls.lessonId);
      row.lessonsByCourse.set(cls.courseId, set);
      out.set(a.memberId, row);
    }
    for (const row of out.values()) {
      for (const [courseId, done] of row.lessonsByCourse) {
        const lessons = DiscipleshipService.getLessons(courseId);
        if (lessons.length > 0 && lessons.every((l) => done.has(l.id))) row.completedCourses.add(courseId);
      }
    }
    return out;
  },

  deleteClass(classId: string): void {
    saveDb((draft) => {
      draft.discipleshipClasses = draft.discipleshipClasses.filter((c) => c.id !== classId);
      draft.discipleshipAttendance = draft.discipleshipAttendance.filter((a) => a.classId !== classId);
    });
  },

  getEnrollments(tenantId: string): DiscipleshipEnrollment[] {
    return (dbCache.discipleshipEnrollments ?? []).filter((e) => e.tenantId === tenantId && e.status === 'ACTIVE');
  },

  isEnrolled(tenantId: string, memberId: string): boolean {
    return DiscipleshipService.getEnrollments(tenantId).some((e) => e.memberId === memberId);
  },

  enroll(tenantId: string, memberId: string, enrolledBy: string): DiscipleshipEnrollment {
    const existing = (dbCache.discipleshipEnrollments ?? []).find((e) => e.tenantId === tenantId && e.memberId === memberId);
    if (existing?.status === 'ACTIVE') return existing;
    const record: DiscipleshipEnrollment = existing
      ? { ...existing, status: 'ACTIVE', enrolledAt: new Date().toISOString(), enrolledBy }
      : { id: uid('denr'), tenantId, memberId, status: 'ACTIVE', enrolledAt: new Date().toISOString(), enrolledBy };
    saveDb((draft) => {
      draft.discipleshipEnrollments = draft.discipleshipEnrollments.filter((e) => e.id !== record.id);
      draft.discipleshipEnrollments.unshift(record);
    });
    return record;
  },

  withdraw(enrollmentId: string): void {
    saveDb((draft) => {
      const e = draft.discipleshipEnrollments.find((x) => x.id === enrollmentId);
      if (e) e.status = 'WITHDRAWN';
    });
  },

  getAttendance(tenantId: string, classId?: string): DiscipleshipAttendance[] {
    return (dbCache.discipleshipAttendance ?? []).filter((a) => a.tenantId === tenantId && (!classId || a.classId === classId));
  },

  checkIn(input: { tenantId: string; classId: string; memberId: string; checkedInBy: string; isTeam?: boolean }): void {
    const already = (dbCache.discipleshipAttendance ?? []).some((a) => a.classId === input.classId && a.memberId === input.memberId);
    if (already) return;
    const record: DiscipleshipAttendance = {
      id: uid('datt'),
      tenantId: input.tenantId,
      classId: input.classId,
      memberId: input.memberId,
      isTeam: Boolean(input.isTeam),
      checkedInBy: input.checkedInBy,
      checkedInAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.discipleshipAttendance.unshift(record);
    });
  },

  undoCheckIn(classId: string, memberId: string): void {
    saveDb((draft) => {
      draft.discipleshipAttendance = draft.discipleshipAttendance.filter((a) => !(a.classId === classId && a.memberId === memberId));
    });
  },

  classesToComplete(tenantId: string): number {
    const s = (dbCache.discipleshipSettings ?? []).find((x) => x.tenantId === tenantId);
    return s?.classesToComplete && s.classesToComplete > 0 ? s.classesToComplete : DEFAULT_CLASSES_TO_COMPLETE;
  },

  setClassesToComplete(tenantId: string, n: number): void {
    const value = Math.max(1, Math.min(52, Math.round(n)));
    const existing = (dbCache.discipleshipSettings ?? []).find((x) => x.tenantId === tenantId);
    const record: DiscipleshipSettings = { id: existing?.id ?? uid('dset'), tenantId, classesToComplete: value, updatedAt: new Date().toISOString() };
    saveDb((draft) => {
      draft.discipleshipSettings = draft.discipleshipSettings.filter((x) => x.id !== record.id);
      draft.discipleshipSettings.push(record);
    });
  },

  /** Everyone enrolled with how far they've got. */
  progress(tenantId: string): DiscipleshipProgress[] {
    const target = DiscipleshipService.classesToComplete(tenantId);
    const classes = DiscipleshipService.getClasses(tenantId);
    const dateOf = new Map(classes.map((c) => [c.id, c.classDate]));
    const today = new Date().toISOString().slice(0, 10);
    const pastIds = classes.filter((c) => c.classDate <= today).map((c) => c.id); // newest first
    const att = DiscipleshipService.getAttendance(tenantId).filter((a) => !a.isTeam);
    const members = new Map((dbCache.members ?? []).filter((m) => m.tenantId === tenantId).map((m) => [m.id, m]));
    return DiscipleshipService.getEnrollments(tenantId).map((enrollment) => {
      const mine = att
        .filter((a) => a.memberId === enrollment.memberId && dateOf.has(a.classId))
        .map((a) => dateOf.get(a.classId) as string)
        .sort();
      const attended = mine.length;
      const stage: DiscipleshipStage = attended === 0 ? 'ENROLLED' : attended >= target ? 'COMPLETED' : 'IN_PROGRESS';
      const startDay = [enrollment.enrolledAt.slice(0, 10), mine[0]].filter(Boolean).sort()[0] as string;
      const sinceEnrolled = pastIds.filter((id) => (dateOf.get(id) as string) >= startDay);
      const attendedIds = new Set(att.filter((a) => a.memberId === enrollment.memberId).map((a) => a.classId));
      const missedLastTwo = stage !== 'COMPLETED' && sinceEnrolled.length >= 2 && sinceEnrolled.slice(0, 2).every((id) => !attendedIds.has(id));
      return {
        enrollment,
        member: members.get(enrollment.memberId) ?? null,
        attended,
        target,
        stage,
        lastClassDate: mine[mine.length - 1] ?? null,
        completedOn: stage === 'COMPLETED' ? mine[target - 1] : null,
        missedLastTwo,
      };
    });
  },
};

/* ── Receipt photos → Supabase Storage (through the backend) ──────────────── */
const shrinkImage = (file: File, max = 1600): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the photo'));
    reader.onload = () => {
      const src = String(reader.result);
      if (!file.type.startsWith('image/')) return resolve(src);
      const img = new Image();
      img.onerror = () => resolve(src);
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });

export const ReceiptService = {
  /** Uploads a receipt and returns its storage path (offline: the photo itself as a data URL). */
  async upload(file: File): Promise<string> {
    if (file.size > 12 * 1024 * 1024) throw new Error('That file is too big. Use a photo or PDF under 12 MB.');
    const dataUrl = await shrinkImage(file);
    if (!getStoredToken()) return dataUrl;
    try {
      const res = await apiClient.post<{ path: string }>('/receipts', { dataUrl, fileName: file.name.replace(/\.[^.]+$/, '') });
      return res.path;
    } catch (err) {
      // Offline, or storage not set up on the server yet: keep the photo with the record so nobody is stuck.
      if (isOffline(err) || /not configured/i.test(err instanceof Error ? err.message : String(err))) return dataUrl;
      throw err;
    }
  },

  /** A short-lived link to view a stored receipt. */
  async viewUrl(path: string): Promise<string> {
    if (path.startsWith('data:') || path.startsWith('http')) return path;
    const res = await apiClient.get<{ url: string }>(`/receipts/url?path=${encodeURIComponent(path)}`);
    return res.url;
  },
};

// ─── ADMINISTRATION · DEPARTMENT HEADS, BACENTA LEADERS & BACENTA DETAILS ─────

const HOD_ROLE_BY_CODE: Partial<Record<DepartmentCode, UserRole>> = {
  [DepartmentCode.FINANCE]: UserRole.FINANCE_HOD,
  [DepartmentCode.BACENTA]: UserRole.BACENTA_HOD,
  [DepartmentCode.AIRPORT_STARS]: UserRole.AIRPORT_HOD,
  [DepartmentCode.TELE_PASTORING]: UserRole.TELE_HOD,
  [DepartmentCode.CHILDRENS_CHURCH]: UserRole.CHILDREN_HOD,
  [DepartmentCode.CAMPUSES]: UserRole.CAMPUS_HOD,
  [DepartmentCode.DISCIPLESHIP]: UserRole.DISCIPLESHIP_HOD,
  [DepartmentCode.CUSTOM]: UserRole.DEPT_HOD,
};
/** The team login a former head keeps (none for Bacentas / Campuses, whose team are unit leaders). */
const TEAM_ROLE_BY_CODE: Partial<Record<DepartmentCode, UserRole>> = {
  [DepartmentCode.FINANCE]: UserRole.FINANCE_OFFICER,
  [DepartmentCode.AIRPORT_STARS]: UserRole.AIRPORT_MEMBER,
  [DepartmentCode.TELE_PASTORING]: UserRole.TELE_PASTOR,
  [DepartmentCode.CHILDRENS_CHURCH]: UserRole.CHILDREN_WORKER,
  [DepartmentCode.DISCIPLESHIP]: UserRole.DISCIPLESHIP_MEMBER,
  [DepartmentCode.CUSTOM]: UserRole.DEPT_MEMBER,
};
const samePhone = (a?: string, b?: string) => {
  const d = (s?: string) => (s || '').replace(/\D/g, '').slice(-9);
  return !!d(a) && d(a) === d(b);
};

export type DepartmentHead = { user: User | null; member: Member | null; serving: ServingMember | null; name: string };

export const LeadershipService = {
  hodRoleFor(dept: Department): UserRole | null {
    return HOD_ROLE_BY_CODE[dept.code as DepartmentCode] ?? null;
  },

  /** Departments that have a head (everything except Administration). */
  departmentsWithHeads(tenantId: string): Department[] {
    return dbCache.departments.filter((d) => d.tenantId === tenantId && d.code !== DepartmentCode.ADMIN && HOD_ROLE_BY_CODE[d.code as DepartmentCode]);
  },

  getHead(tenantId: string, dept: Department): DepartmentHead | null {
    const role = HOD_ROLE_BY_CODE[dept.code as DepartmentCode];
    const user =
      dbCache.users.find((u) => u.tenantId === tenantId && u.isActive !== false && u.role === role && u.departmentId === dept.id) ??
      // Core departments: an older head login may not carry the department id.
      (dept.code !== DepartmentCode.CUSTOM
        ? dbCache.users.find((u) => u.tenantId === tenantId && u.isActive !== false && u.role === role && !u.departmentId) ?? null
        : null);
    const serving =
      dbCache.servingMembers.find((s) => s.tenantId === tenantId && s.departmentId === dept.id && (user ? s.userId === user.id : s.servingRole === 'HOD')) ??
      dbCache.servingMembers.find((s) => s.tenantId === tenantId && s.departmentId === dept.id && s.servingRole === 'HOD') ??
      null;
    const member = serving ? dbCache.members.find((m) => m.id === serving.memberId) ?? null : null;
    if (!user && !member) return null;
    return { user: user ?? null, member, serving, name: user?.fullName ?? member?.fullName ?? '' };
  },

  /** A church member's existing login in this church (linked through a team, or matched by phone). */
  loginForMember(tenantId: string, member: Member): User | null {
    const linked = dbCache.servingMembers.find((s) => s.tenantId === tenantId && s.memberId === member.id && s.userId);
    const byLink = linked ? dbCache.users.find((u) => u.id === linked.userId) : undefined;
    return byLink ?? dbCache.users.find((u) => u.tenantId === tenantId && samePhone(u.phoneNumber, member.phoneNumber)) ?? null;
  },

  /**
   * Make a church member head of a department. The old head either stays on the team or leaves it.
   * The new head signs in as that department's head (a login is made and invited if they have none).
   */
  async changeHead(input: { tenantId: string; departmentId: string; memberId: string; email?: string; oldHead: 'TEAM' | 'LEAVE' }): Promise<string> {
    const dept = dbCache.departments.find((d) => d.id === input.departmentId && d.tenantId === input.tenantId);
    if (!dept) throw new Error('Department not found.');
    const hodRole = HOD_ROLE_BY_CODE[dept.code as DepartmentCode];
    if (!hodRole) throw new Error('This department has no head.');
    const member = dbCache.members.find((m) => m.id === input.memberId && m.tenantId === input.tenantId);
    if (!member) throw new Error('Pick the new head.');
    const current = LeadershipService.getHead(input.tenantId, dept);
    const existingLogin = LeadershipService.loginForMember(input.tenantId, member);
    if (current?.member?.id === member.id || (existingLogin && current?.user?.id === existingLogin.id)) {
      throw new Error(`${member.fullName} is already head of ${dept.name}.`);
    }
    if (existingLogin && (existingLogin.role === UserRole.ADMIN || existingLogin.role === UserRole.PLATFORM_ADMIN)) {
      throw new Error(`${member.fullName} signs in as the Church Administrator — pick someone else.`);
    }
    if (existingLogin?.role === UserRole.BACENTA_LEADER || existingLogin?.role === UserRole.CAMPUS_LEADER) {
      if (dbCache.fellowshipUnits.some((u) => u.leaderUserId === existingLogin.id)) {
        throw new Error(`${member.fullName} leads a ${existingLogin.role === UserRole.BACENTA_LEADER ? 'bacenta' : 'campus'}. Change that leader first.`);
      }
    }
    const email = (input.email || '').trim().toLowerCase();
    if (!existingLogin) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`Enter ${member.fullName}’s email so they can sign in.`);
      const taken = dbCache.users.find((u) => u.email.toLowerCase() === email);
      if (taken) throw new Error(`${email} already signs in as ${taken.fullName}.`);
    }

    // 1. The old head
    if (current?.user) {
      const teamRole = TEAM_ROLE_BY_CODE[dept.code as DepartmentCode];
      if (input.oldHead === 'TEAM' && teamRole) await PlatformService.updateUser(current.user.id, { role: teamRole, departmentId: dept.id });
      else await PlatformService.updateUser(current.user.id, { isActive: false });
    }
    saveDb((draft) => {
      draft.servingMembers.forEach((s) => {
        if (s.departmentId === dept.id && s.servingRole === 'HOD') s.servingRole = 'Member';
      });
      if (input.oldHead === 'LEAVE' && current?.serving) {
        draft.servingMembers = draft.servingMembers.filter((s) => s.id !== current.serving!.id);
      }
    });

    // 2. The new head's login
    let userId: string;
    if (existingLogin) {
      await PlatformService.updateUser(existingLogin.id, { role: hodRole, departmentId: dept.id, fellowshipUnitId: null, isActive: true });
      userId = existingLogin.id;
    } else {
      userId = (
        await PlatformService.createUserConfirmed({
          tenantId: input.tenantId,
          fullName: member.fullName,
          email,
          phoneNumber: member.phoneNumber,
          role: hodRole,
          departmentId: dept.id,
        })
      ).id;
    }

    // 3. The new head's place on the team
    saveDb((draft) => {
      const s = draft.servingMembers.find((x) => x.departmentId === dept.id && x.memberId === member.id);
      if (s) {
        s.servingRole = 'HOD';
        s.userId = userId;
      } else {
        draft.servingMembers.push({
          id: uid('sm'),
          tenantId: input.tenantId,
          departmentId: dept.id,
          memberId: member.id,
          servingRole: 'HOD',
          userId,
          joinedDeptAt: new Date().toISOString().slice(0, 10),
        });
      }
    });
    const label = departmentLabel(dept);
    return `${member.fullName} is now head of ${label}.${existingLogin ? '' : ` A sign-in link was sent to ${email}.`}`;
  },

  /** Administration edits a bacenta's (or campus's) name, location and meeting time. */
  updateUnit(unitId: string, input: { name: string; locationOrInstitution: string; meetingDay: string }): FellowshipUnit {
    const unit = dbCache.fellowshipUnits.find((u) => u.id === unitId);
    if (!unit) throw new Error('Bacenta not found.');
    const name = input.name.trim();
    if (!name) throw new Error('Give the bacenta a name.');
    const clash = dbCache.fellowshipUnits.find(
      (u) => u.id !== unitId && u.tenantId === unit.tenantId && u.unitType === unit.unitType && u.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (clash) throw new Error(`There is already a ${name}.`);
    let out = unit;
    saveDb((draft) => {
      const u = draft.fellowshipUnits.find((x) => x.id === unitId);
      if (!u) return;
      u.name = name;
      u.locationOrInstitution = input.locationOrInstitution.trim();
      u.meetingDay = input.meetingDay.trim() || u.meetingDay;
      out = { ...u };
    });
    return out;
  },

  /**
   * Make a church member the leader of a bacenta (or campus). The old leader's login stops working;
   * they either stay in the bacenta as a member or simply stop leading it.
   */
  async changeLeader(input: { tenantId: string; unitId: string; memberId: string; email?: string; oldLeader: 'MEMBER' | 'NONE' }): Promise<string> {
    const unit = dbCache.fellowshipUnits.find((u) => u.id === input.unitId && u.tenantId === input.tenantId);
    if (!unit) throw new Error('Bacenta not found.');
    const isBacenta = unit.unitType === FellowshipUnitType.BACENTA;
    const leaderRole = isBacenta ? UserRole.BACENTA_LEADER : UserRole.CAMPUS_LEADER;
    const kind = isBacenta ? 'bacenta' : 'campus';
    const member = dbCache.members.find((m) => m.id === input.memberId && m.tenantId === input.tenantId);
    if (!member) throw new Error('Pick the new leader.');
    const oldUser = unit.leaderUserId ? dbCache.users.find((u) => u.id === unit.leaderUserId) ?? null : null;
    const existingLogin = LeadershipService.loginForMember(input.tenantId, member);
    if (existingLogin && oldUser && existingLogin.id === oldUser.id) throw new Error(`${member.fullName} already leads ${unit.name}.`);
    if (existingLogin && existingLogin.isActive !== false && existingLogin.role !== leaderRole) {
      throw new Error(`${member.fullName} already signs in as ${existingLogin.role.replace(/_/g, ' ').toLowerCase()}. Pick someone else, or change their role under Team first.`);
    }
    if (existingLogin && dbCache.fellowshipUnits.some((u) => u.id !== unit.id && u.leaderUserId === existingLogin.id)) {
      throw new Error(`${member.fullName} already leads another ${kind}.`);
    }
    const email = (input.email || '').trim().toLowerCase();
    if (!existingLogin) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`Enter ${member.fullName}’s email so they can sign in.`);
      const taken = dbCache.users.find((u) => u.email.toLowerCase() === email);
      if (taken) throw new Error(`${email} already signs in as ${taken.fullName}.`);
    }
    const dept = DepartmentService.getDepartmentByCode(input.tenantId, isBacenta ? DepartmentCode.BACENTA : DepartmentCode.CAMPUSES);

    // 1. The old leader's login stops working.
    if (oldUser) await PlatformService.updateUser(oldUser.id, { isActive: false, fellowshipUnitId: null });

    // 2. The new leader's login
    let userId: string;
    if (existingLogin) {
      await PlatformService.updateUser(existingLogin.id, { role: leaderRole, fellowshipUnitId: unit.id, departmentId: dept?.id ?? null, isActive: true });
      userId = existingLogin.id;
    } else {
      userId = (
        await PlatformService.createUserConfirmed({
          tenantId: input.tenantId,
          fullName: member.fullName,
          email,
          phoneNumber: member.phoneNumber,
          role: leaderRole,
          departmentId: dept?.id ?? null,
          fellowshipUnitId: unit.id,
        })
      ).id;
    }

    // 3. The bacenta itself, and who belongs to it
    saveDb((draft) => {
      const u = draft.fellowshipUnits.find((x) => x.id === unit.id);
      if (u) {
        u.leaderUserId = userId;
        u.leaderName = member.fullName;
        u.leaderPhone = member.phoneNumber;
      }
      const setUnit = (m: Member) => {
        if (isBacenta) m.bacentaId = unit.id;
        else m.campusId = unit.id;
      };
      const newM = draft.members.find((m) => m.id === member.id);
      if (newM) setUnit(newM);
      if (input.oldLeader === 'MEMBER' && oldUser) {
        const oldM = draft.members.find((m) => m.tenantId === input.tenantId && samePhone(m.phoneNumber, oldUser.phoneNumber || unit.leaderPhone));
        if (oldM) setUnit(oldM);
      }
    });
    return `${member.fullName} now leads ${unit.name}.${existingLogin ? '' : ` A sign-in link was sent to ${email}.`}`;
  },
};

// ─── FINANCE · OTHER INCOME (contributions, fundraising, donations…) ────────

export const OtherIncomeService = {
  list(tenantId: string, from?: string, to?: string): FinanceTransaction[] {
    return dbCache.financeTransactions
      .filter(
        (tx) =>
          tx.tenantId === tenantId &&
          tx.type === FinanceType.INCOME &&
          tx.category === FinanceCategory.OTHER_INCOME &&
          (!from || tx.transactionDate >= from) &&
          (!to || tx.transactionDate <= to)
      )
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate) || b.createdAt.localeCompare(a.createdAt));
  },

  /** Other income goes to the church pool for spending. */
  record(input: {
    tenantId: string;
    source: 'CONTRIBUTIONS' | 'FUNDRAISING' | 'DONATION' | 'OTHER';
    purpose: string;
    amount: number;
    transactionDate: string;
    paymentMethod: 'Cash' | 'Mobile Money' | 'Bank Transfer';
    receivedFrom?: string;
    recordedBy: string;
  }): FinanceTransaction {
    if (!(input.amount > 0)) throw new Error('Enter the amount received.');
    const purpose = input.purpose.trim();
    if (!purpose) throw new Error('Say what the income is for.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.transactionDate)) throw new Error('Pick the date it was received.');
    const finDept = DepartmentService.getDepartmentByCode(input.tenantId, DepartmentCode.FINANCE);
    const tx: FinanceTransaction = {
      id: uid('ft'),
      tenantId: input.tenantId,
      type: FinanceType.INCOME,
      category: FinanceCategory.OTHER_INCOME,
      sourceScope: FinanceScope.DEPARTMENT,
      serviceId: null,
      departmentId: finDept?.id ?? null,
      partnerId: null,
      memberId: null,
      fellowshipUnitId: null,
      requisitionId: null,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      referenceCode: `INC-${Date.now().toString().slice(-5)}`,
      description: purpose,
      isVerified: true,
      receiptStatus: 'RECEIVED',
      incomeSource: input.source,
      receivedFrom: (input.receivedFrom || '').trim(),
      transactionDate: input.transactionDate,
      recordedBy: input.recordedBy,
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.financeTransactions.push(tx);
    });
    return tx;
  },
};

// ─── TELE PASTORING · BENMP (a church partnership banked separately) ────────

export const BenmpService = {
  list(tenantId: string, from?: string, to?: string): BenmpPayment[] {
    return (dbCache.benmpPayments ?? [])
      .filter((p) => p.tenantId === tenantId && (!from || p.paidOn >= from) && (!to || p.paidOn <= to))
      .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.createdAt.localeCompare(a.createdAt));
  },

  forMember(tenantId: string, memberId: string): BenmpPayment[] {
    return BenmpService.list(tenantId).filter((p) => p.memberId === memberId);
  },

  total(list: BenmpPayment[]): number {
    return list.reduce((t, p) => t + Number(p.amount || 0), 0);
  },

  record(input: { tenantId: string; memberId: string; amount: number; paidOn: string; paymentMethod: string; note?: string; recordedBy: string | null }): BenmpPayment {
    const member = dbCache.members.find((m) => m.id === input.memberId && m.tenantId === input.tenantId);
    if (!member) throw new Error('Search for the member who paid.');
    if (!(input.amount > 0)) throw new Error('Enter the amount paid.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn)) throw new Error('Pick the date it was paid.');
    const today = new Date();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    if (input.paidOn > todayIso) throw new Error('The date paid can’t be in the future.');
    const payment: BenmpPayment = {
      id: uid('bn'),
      tenantId: input.tenantId,
      memberId: member.id,
      amount: input.amount,
      paidOn: input.paidOn,
      paymentMethod: input.paymentMethod || 'Cash',
      note: (input.note || '').trim(),
      recordedBy: input.recordedBy,
      createdAt: new Date().toISOString(),
    };
    saveDb((draft) => {
      draft.benmpPayments = [...(draft.benmpPayments ?? []), payment];
    });
    return payment;
  },

  /** Correct a BENMP payment (Administration or the Tele Pastoring head). Saves here, syncs, and tells the server directly. */
  updatePayment(input: {
    tenantId: string;
    id: string;
    editedBy: string | null;
    changes: Partial<Pick<BenmpPayment, 'memberId' | 'amount' | 'paidOn' | 'paymentMethod' | 'note'>>;
  }): BenmpPayment {
    const old = (dbCache.benmpPayments ?? []).find((p) => p.id === input.id && p.tenantId === input.tenantId);
    if (!old) throw new Error('This payment was not found. It may have been deleted.');
    const c = { ...input.changes };
    if (c.amount !== undefined && !(Number(c.amount) > 0)) throw new Error('Enter the amount paid.');
    if (c.paidOn !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.paidOn)) throw new Error('Pick the date it was paid.');
      const t = new Date();
      const todayIso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
      if (c.paidOn > todayIso) throw new Error('The date paid can’t be in the future.');
    }
    if (c.memberId !== undefined && !dbCache.members.some((m) => m.id === c.memberId && m.tenantId === input.tenantId)) {
      throw new Error('Pick the member who paid.');
    }
    const notes: string[] = [];
    if (c.paidOn !== undefined && c.paidOn !== old.paidOn) notes.push(`Date was ${formatDate(old.paidOn)}`);
    if (c.amount !== undefined && Number(c.amount) !== old.amount) notes.push(`Amount was ${old.amount.toLocaleString('en-US')}`);
    if (c.memberId !== undefined && c.memberId !== old.memberId) {
      const was = dbCache.members.find((m) => m.id === old.memberId);
      if (was) notes.push(`Member was ${was.fullName}`);
    }
    const editNote = notes.length ? notes.join(' · ') : 'Details corrected';
    const updated: BenmpPayment = {
      ...old,
      ...c,
      amount: c.amount !== undefined ? Number(c.amount) : old.amount,
      note: c.note !== undefined ? c.note.trim() : old.note,
      editedBy: input.editedBy,
      editedAt: new Date().toISOString(),
      editNote,
    };
    saveDb((draft) => {
      draft.benmpPayments = (draft.benmpPayments ?? []).map((p) => (p.id === updated.id ? updated : p));
    });
    void apiClient.patch(`/benmp/payments/${updated.id}`, { ...c, editNote }, { tenantId: input.tenantId }).catch(() => {});
    return updated;
  },

  /** Delete a BENMP payment here and on the server straight away (the sync also sends it; both are safe together). */
  async deletePayment(tenantId: string, id: string): Promise<void> {
    saveDb((draft) => {
      draft.benmpPayments = (draft.benmpPayments ?? []).filter((p) => p.id !== id);
    });
    await apiClient.delete(`/benmp/payments/${id}`, { tenantId }).catch(() => {});
  },

  remove(paymentId: string): void {
    saveDb((draft) => {
      draft.benmpPayments = (draft.benmpPayments ?? []).filter((p) => p.id !== paymentId);
    });
  },

  /* ── Pledges: what each member promises to give every month ── */

  /** The member's pledge, active or stopped (null if they never pledged). */
  pledgeFor(tenantId: string, memberId: string): BenmpPledge | null {
    return (dbCache.benmpPledges ?? []).find((p) => p.tenantId === tenantId && p.memberId === memberId) ?? null;
  },

  pledges(tenantId: string): BenmpPledge[] {
    return (dbCache.benmpPledges ?? []).filter((p) => p.tenantId === tenantId && p.active);
  },

  /** Set or change a member's monthly pledge (one pledge per member). */
  setPledge(input: { tenantId: string; memberId: string; monthlyAmount: number; startsOn: string; recordedBy: string | null }): BenmpPledge {
    const member = dbCache.members.find((m) => m.id === input.memberId && m.tenantId === input.tenantId);
    if (!member) throw new Error('Pick the member who is pledging.');
    if (!(input.monthlyAmount > 0)) throw new Error('Enter how much they pledge each month.');
    if (!/^\d{4}-\d{2}$/.test(input.startsOn)) throw new Error('Pick the month the pledge starts.');
    const now = new Date().toISOString();
    const existing = BenmpService.pledgeFor(input.tenantId, member.id);
    const pledge: BenmpPledge = {
      id: existing?.id ?? uid('bp'),
      tenantId: input.tenantId,
      memberId: member.id,
      monthlyAmount: input.monthlyAmount,
      startsOn: input.startsOn,
      active: true,
      recordedBy: input.recordedBy,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    saveDb((draft) => {
      draft.benmpPledges = [...(draft.benmpPledges ?? []).filter((p) => p.id !== pledge.id), pledge];
    });
    return pledge;
  },

  /** Stop a pledge: the member no longer shows under "Not cleared". Their payments stay. */
  stopPledge(tenantId: string, memberId: string): void {
    const existing = BenmpService.pledgeFor(tenantId, memberId);
    if (!existing) return;
    const stopped = { ...existing, active: false, updatedAt: new Date().toISOString() };
    saveDb((draft) => {
      draft.benmpPledges = (draft.benmpPledges ?? []).map((p) => (p.id === stopped.id ? stopped : p));
    });
  },

  /** What a member paid in a month (YYYY-MM). */
  paidIn(tenantId: string, memberId: string, ym: string): number {
    return BenmpService.total(BenmpService.forMember(tenantId, memberId).filter((p) => p.paidOn.startsWith(ym)));
  },

  /** Every active pledge for a month (YYYY-MM): pledged, paid and what's left. Shortest-paid first. */
  monthStatus(tenantId: string, ym: string): { memberId: string; pledge: BenmpPledge; paid: number; left: number; cleared: boolean }[] {
    return BenmpService.pledges(tenantId)
      .filter((p) => p.startsOn <= ym)
      .map((pledge) => {
        const paid = BenmpService.paidIn(tenantId, pledge.memberId, ym);
        const left = Math.max(0, pledge.monthlyAmount - paid);
        return { memberId: pledge.memberId, pledge, paid, left, cleared: left === 0 };
      })
      .sort((a, b) => Number(a.cleared) - Number(b.cleared) || b.left - a.left);
  },

  /** BENMP partners: members who have paid BENMP at least once. */
  partners(tenantId: string): { memberId: string; pledge: BenmpPledge | null; total: number; lastPaidOn: string }[] {
    const byMember = new Map<string, BenmpPayment[]>();
    for (const p of BenmpService.list(tenantId)) byMember.set(p.memberId, [...(byMember.get(p.memberId) ?? []), p]);
    return [...byMember.entries()].map(([memberId, list]) => {
      const pledge = BenmpService.pledgeFor(tenantId, memberId);
      return { memberId, pledge: pledge?.active ? pledge : null, total: BenmpService.total(list), lastPaidOn: list[0].paidOn };
    });
  },
};

// ─── TELE PASTORING · BIRTHDAYS (celebrated at the end of each month) ───────

export const BirthdayService = {
  /** Members whose birthday falls in a month (1–12), by day. */
  inMonth(tenantId: string, month: number): Member[] {
    return dbCache.members
      .filter((m) => m.tenantId === tenantId && m.isActive !== false && m.birthMonth === month && m.birthDay)
      .sort((a, b) => (a.birthDay ?? 0) - (b.birthDay ?? 0) || a.fullName.localeCompare(b.fullName));
  },

  withoutBirthday(tenantId: string): Member[] {
    return dbCache.members.filter((m) => m.tenantId === tenantId && m.isActive !== false && !(m.birthDay && m.birthMonth));
  },

  /** Last Sunday of a month — when the church celebrates that month's birthdays. */
  celebrationDay(year: number, month: number): Date {
    const last = new Date(year, month, 0);
    return new Date(year, month - 1, last.getDate() - last.getDay());
  },
};
