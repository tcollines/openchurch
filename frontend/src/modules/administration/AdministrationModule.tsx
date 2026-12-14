import React, { useRef, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowRight,
  Baby,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Coins,
  Download,
  Trash2,
  FileText,
  Footprints,
  GraduationCap,
  HeartHandshake,
  HeartPulse,
  Home,
  KeyRound,
  LogOut,
  MessageCircle,
  Pencil,
  Phone,
  Plane,
  Receipt,
  RefreshCw,
  RotateCcw,
  Sparkles,
  CalendarDays,
  UserPlus,
  Users,
  Wallet,
  BookOpen,
  Plus,
  X,
  Lock,
} from 'lucide-react';
import { AdminFinanceReportView, AdminReportSheet, adminReportPath } from './AdminFinanceReport';
import { AdminBacentaPage, AdminBacentasPage, HeadsAndLeaders } from './AdminLeadership';
import { BenmpHistoryCard } from '@/modules/tele-pastoring/BenmpAndBirthdays';

const BIRTH_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const birthdayText = (d: number, m: number) => `${d} ${BIRTH_MONTHS[m - 1] ?? ''}`;
import {
  Avatar,
  Badge,
  Card,
  Chips,
  DarkCard,
  DarkRow,
  DarkStats,
  EmptyState,
  ListCard,
  MiniBar,
  PageHeader,
  Row,
  SearchField,
  SectionTitle,
  Segment,
  Stats,
  Tile,
  TileTone,
  num,
} from '@/components/ui/kit';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import {
  AttendanceAndMemberService,
  DepartmentService,
  FinanceService,
  PlatformService,
  requisitionAsk,
  FellowshipService,
  isChurchMoney,
  isPoolServiceCollection,
  INCOME_SOURCE_LABEL,
} from '@/services/churchService';
import {
  DepartmentCode,
  FinanceCategory,
  FinanceType,
  RequisitionStatus,
  UserRole,
  WorkflowStatus,
  FellowshipUnitType,
  FinanceScope,
} from '@/shared/enums';
import { formatDate, getWhatsAppLink, ROLE_LABELS } from '@/shared/formatters';
import { Member } from '@/shared/types';
import { MobileSheet, SelectInput, TextInput } from '@/components/ui/FormControls';
import { EditMemberSheet, EditTeamMemberSheet, TeamEditTarget } from '@/components/EditPeopleSheets';
import { HodMoreTab } from '@/components/hod-more/HodMoreTab';
import { SubscriptionPage } from '@/modules/billing/SubscriptionPage';
import { DueBanner } from '@/modules/billing/BillingParts';
import { SubscriptionService } from '@/services/churchService';
import { INSPECT_KEY_BY_CODE } from './insights';
import { SoulsSummaryCard } from '@/modules/tele-pastoring/SoulsWon';
import { RejectSheet } from './RejectSheet';
import { BudgetCard } from './BudgetCard';
import { AddDepartmentSheet } from './AddDepartmentSheet';
import { customDeptLook, departmentLabel } from '@/shared/deptLook';
import { churchContributions, churchRequests, ChurchProfilePage, ContributionsPage, InspectDepartmentPage, RequestsPage, teamAttendance, TeamAttendancePage } from './AdminTools';
import { EntrySheet } from '@/modules/finance/EditEntry';
import { ServiceOptionsSheet } from '@/modules/airport-stars/ServiceManage';

/* ── shared bits ─────────────────────────────────────────────── */

const short = (n: number) =>
  n >= 1_000_000 ? `${Math.round(n / 10_000) / 100}M` : n >= 1_000 ? `${Math.round(n / 1_000)}K` : `${n}`;

const DEPT_META: Record<string, { icon: React.ElementType; tone: TileTone; to: string; dot: string }> = {
  [DepartmentCode.FINANCE]: { icon: Wallet, tone: 'amber', to: '/finance/collections', dot: '#A15C00' },
  [DepartmentCode.BACENTA]: { icon: Home, tone: 'lime', to: '/bacentas/hod', dot: '#2F5D10' },
  [DepartmentCode.AIRPORT_STARS]: { icon: Plane, tone: 'blue', to: '/airport-stars/checkin', dot: '#1D4E7A' },
  [DepartmentCode.TELE_PASTORING]: { icon: HeartPulse, tone: 'violet', to: '/tele-pastoring/absentees', dot: '#55307F' },
  [DepartmentCode.CHILDRENS_CHURCH]: { icon: Baby, tone: 'rose', to: '/children/checkin', dot: '#8A2B33' },
  [DepartmentCode.CAMPUSES]: { icon: GraduationCap, tone: 'indigo', to: '/campuses/hod', dot: '#33397F' },
  [DepartmentCode.DISCIPLESHIP]: { icon: BookOpen, tone: 'violet', to: '/discipleship/classes', dot: '#55307F' },
  [DepartmentCode.ADMIN]: { icon: Users, tone: 'neutral', to: '/admin/overview', dot: '#18231C' },
};
const DEPT_SHORT: Record<string, string> = {
  [DepartmentCode.FINANCE]: 'Finance',
  [DepartmentCode.BACENTA]: 'Bacentas',
  [DepartmentCode.AIRPORT_STARS]: 'Ushers & Airport Stars',
  [DepartmentCode.TELE_PASTORING]: 'Tele Pastoring',
  [DepartmentCode.CHILDRENS_CHURCH]: 'Children’s Church',
  [DepartmentCode.CAMPUSES]: 'Campuses',
  [DepartmentCode.DISCIPLESHIP]: 'Discipleship',
  [DepartmentCode.ADMIN]: 'Administration',
};
const DEPT_ORDER = [
  DepartmentCode.FINANCE,
  DepartmentCode.BACENTA,
  DepartmentCode.AIRPORT_STARS,
  DepartmentCode.TELE_PASTORING,
  DepartmentCode.CHILDRENS_CHURCH,
  DepartmentCode.CAMPUSES,
  DepartmentCode.DISCIPLESHIP,
];

/* ── 1. Overview ─────────────────────────────────────────────── */

const AdminOverviewTab: React.FC = () => {
  useChurchStoreRefresh();
  const { user, tenant, activeTenantId } = useAuth();
  const navigate = useNavigate();
  const currency = tenant?.currency || 'UGX';
  const subState = SubscriptionService.getState(tenant);
  const [addingDept, setAddingDept] = useState(false);
  const customDepts = DepartmentService.getCustomDepartments(activeTenantId);

  const trend = AttendanceAndMemberService.getAttendancePercentageTrend(activeTenantId, 5);
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const departments = DepartmentService.getDepartments(activeTenantId);
  const requisitions = DepartmentService.getRequisitions(activeTenantId);
  const workplans = DepartmentService.getWorkplans(activeTenantId);
  const txs = FinanceService.getTransactions(activeTenantId);

  const latest = trend[trend.length - 1];
  const prev = trend[trend.length - 2];
  const delta = latest && prev ? Math.round(latest.percentage - prev.percentage) : 0;
  const avg = trend.length ? Math.round(trend.reduce((t, x) => t + x.percentage, 0) / trend.length) : 0;

  const pendingReqs = requisitions.filter((r) => r.status === RequisitionStatus.PENDING_ADMIN);
  const pendingWps = workplans.filter((w) => w.status === WorkflowStatus.SUBMITTED);
  const waiting = pendingReqs.length + pendingWps.length;
  const deptName = (id: string) => {
    const d = departments.find((x) => x.id === id);
    return departmentLabel(d);
  };

  // Church pool = partnership, confirmed bacenta money, midweek & special services and other income.
  const pos = FinanceService.partnershipPosition(activeTenantId);
  const spentPct = pos.churchIn ? Math.round((pos.spent / pos.churchIn) * 100) : 0;
  void txs;

  const attendanceCard = (
    <Card>
      <SectionTitle title="Service attendance" aside={`Last ${trend.length} services`} />
      {latest && (
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span className="oc-num text-[28px]">
            {latest.checkedIn} of {latest.eligibleMembers}
          </span>
          {prev && (
            <span className={`text-[13px] font-semibold ${delta >= 0 ? 'text-church-pos' : 'text-church-neg'}`}>
              {delta >= 0 ? 'Up' : 'Down'} {Math.abs(delta)} pts on {formatDate(prev.date).replace(/\s\d{4}$/, '')}
            </span>
          )}
        </div>
      )}
      <div className="flex items-end gap-2 h-[120px]">
        {trend.map((t, i) => {
          const last = i === trend.length - 1;
          return (
            <div key={t.serviceId} className="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1.5" title={t.title}>
              <span className="text-xs font-bold text-church-muted tabular-nums">{Math.round(t.percentage)}%</span>
              <span
                className={`w-full rounded-[10px] ${last ? 'bg-church-lime' : 'bg-church-forest'}`}
                style={{ height: `${Math.max(8, t.percentage * 0.85)}%` }}
              />
              <span className="text-xs text-church-muted whitespace-nowrap">{formatDate(t.date).replace(/\s\d{4}$/, '')}</span>
            </div>
          );
        })}
      </div>
      <div className="pt-3 border-t border-church-line">
        <Stats
          items={[
            { label: 'Members', value: members.length },
            { label: 'Avg attendance', value: `${avg}%` },
            { label: 'Children', value: latest?.childrenCount ?? 0 },
          ]}
        />
      </div>
    </Card>
  );

  const approvalsCard = (
    <DarkCard
      eyebrow="Waiting on you"
      title={waiting ? `${waiting} request${waiting === 1 ? '' : 's'} need${waiting === 1 ? 's' : ''} your approval` : 'You’re all caught up'}
      onClick={() => navigate('/admin/approvals')}
    >
      {pendingReqs.slice(0, 2).map((r) => (
        <div key={r.id} className="flex items-center gap-3 p-3 rounded-[14px] bg-white/[0.07]">
          <FileText className="w-[18px] h-[18px] text-church-lime shrink-0" />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-sm font-semibold text-white truncate">{r.title}</span>
            <span className="text-xs text-church-mist truncate">
              {deptName(r.departmentId)} · {r.requisitionNumber}
            </span>
          </span>
          <span className="oc-num text-[15px] text-white">{short(requisitionAsk(r))}</span>
        </div>
      ))}
      {pendingWps.slice(0, 2).map((w) => (
        <div key={w.id} className="flex items-center gap-3 p-3 rounded-[14px] bg-white/[0.07]">
          <ClipboardList className="w-[18px] h-[18px] text-church-lime shrink-0" />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-sm font-semibold text-white truncate">{w.title}</span>
            <span className="text-xs text-church-mist truncate">
              {deptName(w.departmentId)} · {w.monthLabel}
            </span>
          </span>
          <span className="oc-num text-[15px] text-white">{short(w.totalRequested - w.deptContributionAmount)}</span>
        </div>
      ))}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          navigate('/admin/approvals');
        }}
        className="oc-btn-primary self-start !h-12"
      >
        Review approvals
      </button>
    </DarkCard>
  );

  const moneyCard = (
    <Card>
      <div className="flex items-baseline justify-between">
        <h2 className="oc-h2">Money</h2>
        <button type="button" onClick={() => navigate('/admin/finance')} className="text-sm font-semibold text-church-emerald">
          Finance ›
        </button>
      </div>
      <Stats
        items={[
          { label: 'Partnership', value: short(pos.partnershipIn), color: '#116B43' },
          { label: 'Other in', value: short(pos.bacentaIn + pos.poolServiceIn + pos.otherIn), color: '#116B43' },
          { label: 'Spent', value: short(pos.spent) },
          { label: 'Available', value: short(pos.available), color: pos.available < 0 ? '#B42318' : undefined },
        ]}
      />
      <div className="flex flex-col gap-1.5">
        <div className="h-2 rounded bg-church-line">
          <div className="h-2 rounded bg-church-forest" style={{ width: `${Math.min(100, spentPct)}%` }} />
        </div>
        <span className="text-xs text-church-muted">
          {spentPct}% of church money spent · church pool · {currency}
        </span>
      </div>
    </Card>
  );

  const deptGrid = (
    <div className="flex flex-col gap-3">
      <SectionTitle title="Departments" aside="Tap to inspect" />
      <div className="grid grid-cols-2 xl:grid-cols-3 gap-2.5 md:gap-3">
        {DEPT_ORDER.map((code) => {
          const m = DEPT_META[code];
          return (
            <button
              key={code}
              type="button"
              onClick={() => navigate(`/admin/inspect/${INSPECT_KEY_BY_CODE[code]}`)}
              className="oc-press text-left flex flex-col gap-3 p-4 rounded-[20px] bg-white"
            >
              <Tile icon={m.icon} tone={m.tone} size={36} />
              <span className="text-[15px] font-semibold">{DepartmentService.labelForCode(activeTenantId, code)}</span>
            </button>
          );
        })}
        {customDepts.map((d) => {
          const l = customDeptLook(d);
          return (
            <button key={d.id} type="button" onClick={() => navigate(`/admin/inspect/${d.id}`)} className="oc-press text-left flex flex-col gap-3 p-4 rounded-[20px] bg-white">
              <Tile icon={l.icon} colors={[l.bg, l.fg]} size={36} />
              <span className="text-[15px] font-semibold truncate">{d.name}</span>
            </button>
          );
        })}
        {user?.role === UserRole.ADMIN && (
          <button
            type="button"
            onClick={() => setAddingDept(true)}
            className="oc-press flex flex-col items-center justify-center gap-1.5 p-4 rounded-[20px] border-[1.5px] border-dashed border-church-border text-church-text min-h-[104px]"
          >
            <Plus className="w-[22px] h-[22px]" />
            <span className="text-[15px] font-semibold">Add a department</span>
          </button>
        )}
      </div>
      <AddDepartmentSheet
        open={addingDept}
        onClose={() => setAddingDept(false)}
        onAdded={(d) => {
          setAddingDept(false);
          navigate(`/admin/inspect/${d.id}`);
        }}
      />
    </div>
  );

  return (
    <>
      <PageHeader
        title="Church overview"
        subtitle={`${(tenant?.name ?? '').replace(/^1000 Micro Church\s*[—-]\s*/, '')} · services, money and approvals at a glance.`}
      />
      {user?.role === UserRole.ADMIN && tenant && !tenant.setupCompletedAt && (
        <button
          type="button"
          onClick={() => navigate('/setup')}
          className="oc-press w-full text-left flex items-center gap-3.5 px-4 py-3.5 rounded-[20px] bg-church-limeSoft text-[#1F4A08]"
        >
          <span className="w-10 h-10 rounded-[14px] bg-church-lime text-church-forest flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </span>
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-[15px] font-bold">Finish setting up {tenant.shortName || tenant.name}</span>
            <span className="text-[13px] opacity-85">Check church details, add department heads &amp; activate your 7-day free trial</span>
          </span>
          <ArrowRight className="w-5 h-5 shrink-0" />
        </button>
      )}
      {subState?.phase === 'due' && <DueBanner state={subState} onClick={() => navigate('/admin/subscription')} />}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-3 flex flex-col gap-4">
          {attendanceCard}
          <div className="hidden lg:block">{deptGrid}</div>
        </div>
        <div className="lg:col-span-2 flex flex-col gap-4">
          {approvalsCard}
          {moneyCard}
          <BudgetCard tenantId={activeTenantId} />
          <SoulsSummaryCard tenantId={activeTenantId} />
        </div>
        <div className="lg:hidden">{deptGrid}</div>
      </div>
    </>
  );
};

/* ── 1b. Approvals ───────────────────────────────────────────── */

const AdminApprovalsView: React.FC = () => {
  useChurchStoreRefresh();
  const { tenant, activeTenantId } = useAuth();
  const navigate = useNavigate();
  const currency = tenant?.currency || 'UGX';
  const departments = DepartmentService.getDepartments(activeTenantId);
  const requisitions = DepartmentService.getRequisitions(activeTenantId);
  const workplans = DepartmentService.getWorkplans(activeTenantId);
  const [tab, setTab] = useState<'reqs' | 'wps' | 'done'>('reqs');
  const [rejecting, setRejecting] = useState<{ title: string; sub: string; dept: string; run: (comment: string) => void } | null>(null);

  const pendingReqs = requisitions.filter((r) => r.status === RequisitionStatus.PENDING_ADMIN);
  const pendingWps = workplans.filter((w) => w.status === WorkflowStatus.SUBMITTED);
  const doneReqs = requisitions.filter((r) => r.status !== RequisitionStatus.PENDING_ADMIN && r.status !== RequisitionStatus.DRAFT);
  const doneWps = workplans.filter((w) => w.status !== WorkflowStatus.SUBMITTED && w.status !== WorkflowStatus.DRAFT);
  const deptName = (id: string) => {
    const d = departments.find((x) => x.id === id);
    return departmentLabel(d);
  };
  const statusBadge = (st: string) =>
    st === 'APPROVED' ? (
      <Badge kind="ok">Approved</Badge>
    ) : st === 'PAID' ? (
      <Badge kind="ok">Paid</Badge>
    ) : st === 'REJECTED' ? (
      <Badge kind="bad">Rejected</Badge>
    ) : (
      <Badge kind="warn">Pending</Badge>
    );

  const line = (left: string, right: string, key: React.Key) => (
    <div key={key} className="flex justify-between gap-3 py-2 border-t border-church-line text-sm">
      <span className="text-church-muted">{left}</span>
      <span className="font-display font-semibold tabular-nums whitespace-nowrap">{right}</span>
    </div>
  );

  const reqCard = (r: (typeof requisitions)[number], actions: boolean) => (
    <Card key={r.id}>
      <div className="flex justify-between gap-2.5">
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="oc-sub">
            {deptName(r.departmentId)} · {r.requisitionNumber}
          </span>
          <span className="font-display text-[17px] font-semibold leading-snug">{r.title}</span>
        </div>
        {statusBadge(r.status)}
      </div>
      <div>{r.items.map((it, i) => line(`${it.quantity}× ${it.description}`, `${currency} ${num(it.quantity * it.unitCost)}`, i))}</div>
      {Number(r.deptContributionAmount || 0) > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-sm">
            <span className="text-church-muted">Requisition total</span>
            <span className="font-display font-semibold tabular-nums">
              {currency} {short(r.totalAmount)}
            </span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-church-muted">{deptName(r.departmentId)} contributes</span>
            <span className="font-display font-semibold tabular-nums text-church-pos">
              − {currency} {short(Number(r.deptContributionAmount))}
            </span>
          </div>
          <div className="flex justify-between items-baseline pt-2 border-t border-church-line">
            <span className="oc-sub">Asking Administration for</span>
            <span className="oc-num text-[22px]">
              {currency} {short(requisitionAsk(r))}
            </span>
          </div>
        </div>
      ) : (
        <div className="flex justify-between items-baseline">
          <span className="oc-sub">Requisition total</span>
          <span className="oc-num text-[22px]">
            {currency} {short(r.totalAmount)}
          </span>
        </div>
      )}
      {r.rejectionReason && <p className="m-0 px-3 py-2.5 rounded-xl bg-church-negSoft text-sm text-[#8F1D14]">{r.rejectionReason}</p>}
      {actions && (
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() =>
              setRejecting({
                title: r.title,
                sub: `${deptName(r.departmentId)} · ${r.requisitionNumber} · ${currency} ${num(requisitionAsk(r))}`,
                dept: deptName(r.departmentId),
                run: (c) => DepartmentService.reviewRequisition(r.id, RequisitionStatus.REJECTED, c),
              })
            }
            className="oc-btn !h-12 bg-church-canvas text-church-text"
          >
            Reject
          </button>
          <button type="button" onClick={() => DepartmentService.reviewRequisition(r.id, RequisitionStatus.APPROVED)} className="oc-btn-primary !h-12">
            <Check className="w-[18px] h-[18px]" /> Approve
          </button>
        </div>
      )}
    </Card>
  );

  const wpCard = (w: (typeof workplans)[number], actions: boolean) => {
    const net = w.totalRequested - w.deptContributionAmount;
    return (
      <Card key={w.id}>
        <div className="flex justify-between gap-2.5">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="oc-sub">
              {deptName(w.departmentId)} · {w.monthLabel}
            </span>
            <span className="font-display text-[17px] font-semibold leading-snug">{w.title}</span>
          </div>
          {statusBadge(w.status)}
        </div>
        <div>{w.items.map((it, i) => line(`${it.activity ? `${it.activity} · ` : ''}${it.quantity}× ${it.itemName}`, `${currency} ${num(it.totalCost)}`, i))}</div>
        {w.status === WorkflowStatus.REJECTED && w.reviewNotes && (
          <p className="m-0 px-3 py-2.5 rounded-xl bg-church-negSoft text-sm text-[#8F1D14]">{w.reviewNotes}</p>
        )}
        {w.deptContributionAmount > 0 && (
          <div className="flex justify-between text-sm">
            <span className="text-church-muted">Team contribution</span>
            <span className="font-semibold text-church-pos">−{num(w.deptContributionAmount)}</span>
          </div>
        )}
        <div className="flex justify-between items-baseline">
          <span className="oc-sub">Workplan total</span>
          <span className="oc-num text-[22px]">
            {currency} {short(net)}
          </span>
        </div>
        {actions && (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() =>
                setRejecting({
                  title: w.title || `${w.monthLabel} workplan`,
                  sub: `${deptName(w.departmentId)} · ${w.monthLabel} · ${currency} ${num(net)}`,
                  dept: deptName(w.departmentId),
                  run: (c) => DepartmentService.reviewWorkplan(w.id, WorkflowStatus.REJECTED, 0, c),
                })
              }
              className="oc-btn !h-12 bg-church-canvas text-church-text"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={() => DepartmentService.reviewWorkplan(w.id, WorkflowStatus.APPROVED, net, 'Approved by Administration.')}
              className="oc-btn-primary !h-12"
            >
              <Check className="w-[18px] h-[18px]" /> Approve
            </button>
          </div>
        )}
      </Card>
    );
  };

  const list =
    tab === 'reqs'
      ? pendingReqs.map((r) => reqCard(r, true))
      : tab === 'wps'
        ? pendingWps.map((w) => wpCard(w, true))
        : [...doneReqs.map((r) => reqCard(r, false)), ...doneWps.map((w) => wpCard(w, false))];

  return (
    <>
      <PageHeader
        eyebrow={
          <button type="button" onClick={() => navigate('/admin/overview')} className="inline-flex items-center gap-1 font-semibold text-church-emerald">
            <ChevronLeft className="w-4 h-4" /> Overview
          </button>
        }
        title="Approvals"
        subtitle="Check every item, then approve or send it back with a comment."
      />
      <Chips
        items={[
          { value: 'reqs', label: 'Requisitions', count: pendingReqs.length },
          { value: 'wps', label: 'Workplans', count: pendingWps.length },
          { value: 'done', label: 'Done' },
        ]}
        value={tab}
        onChange={(v) => setTab(v as typeof tab)}
      />
      {list.length === 0 ? (
        <EmptyState icon={Check} title={tab === 'done' ? 'Nothing decided yet' : 'Nothing waiting'} sub={tab === 'done' ? undefined : 'You’re all caught up.'} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 md:gap-4 items-start">{list}</div>
      )}
      <RejectSheet
        target={rejecting}
        onClose={() => setRejecting(null)}
        onReject={(c) => {
          rejecting?.run(c);
          setRejecting(null);
        }}
      />
    </>
  );
};

/* ── 2. Members ──────────────────────────────────────────────── */

const AdminMembersAndServicesTab: React.FC = () => {
  useChurchStoreRefresh();
  const { activeTenantId } = useAuth();

  const [mode, setMode] = useState<'members' | 'by-service'>('members');
  const [search, setSearch] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [memberNotice, setMemberNotice] = useState('');

  const services = AttendanceAndMemberService.getServices(activeTenantId);
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const allAtt = AttendanceAndMemberService.getServiceAttendance(activeTenantId);
  const allKidsAtt = AttendanceAndMemberService.getChildAttendance(activeTenantId);

  const [pickedServiceId, setPickedServiceId] = useState(services[0]?.id || '');
  const [serviceOptions, setServiceOptions] = useState<string | null>(null);
  const activeServiceId = pickedServiceId || services[0]?.id || '';
  const pickedService = services.find((s) => s.id === activeServiceId) ?? null;

  const q = search.trim().toLowerCase();
  const filteredMembers = members.filter(
    (m) => !q || m.fullName.toLowerCase().includes(q) || m.phoneNumber.includes(q) || m.residence.toLowerCase().includes(q)
  );
  const selectedMember = members.find((m) => m.id === selectedMemberId) ?? null;

  const serviceAttList = allAtt.filter((a) => a.serviceId === activeServiceId);
  const serviceCheckedSet = new Set(serviceAttList.map((a) => a.memberId));
  const serviceKidsCount = allKidsAtt.filter((ca) => ca.serviceId === activeServiceId).length;
  const pctFor = (mid: string) =>
    services.length ? Math.round((allAtt.filter((a) => a.memberId === mid).length / services.length) * 100) : 0;
  const prettyPhone = (p: string) => p.replace(/^\+?256(\d{3})(\d{3})(\d{3})$/, '+256 $1 $2 $3');

  const exportServiceAttendance = () => {
    if (!pickedService) return;
    const rows = members.map((m) => ({
      'Member Name': m.fullName,
      Phone: m.phoneNumber,
      Gender: m.gender,
      Residence: m.residence,
      Status: serviceCheckedSet.has(m.id) ? 'PRESENT' : 'ABSENT',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Service Attendance');
    XLSX.writeFile(wb, `${pickedService.title}-${pickedService.serviceDate}.xlsx`);
  };

  /* Member detail page */
  if (selectedMember) {
    const attendedCount = allAtt.filter((a) => a.memberId === selectedMember.id).length;
    const pct = pctFor(selectedMember.id);
    return (
      <>
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => setSelectedMemberId(null)} className="inline-flex items-center gap-2.5 text-sm text-church-muted">
            <span className="w-11 h-11 rounded-full bg-white flex items-center justify-center text-church-text">
              <ChevronLeft className="w-5 h-5" />
            </span>
            Members
          </button>
          <button
            type="button"
            onClick={() => setEditingMember(selectedMember)}
            className="oc-btn-dark !h-10 !px-4 !text-sm"
          >
            <Pencil className="w-4 h-4 text-church-lime" /> Edit member
          </button>
        </div>
        {memberNotice && (
          <p role="status" className="m-0 px-3.5 py-2.5 rounded-2xl bg-church-posSoft text-sm font-semibold text-[#0E5A37]">
            {memberNotice}
          </p>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
          <Card className="lg:col-span-2 !gap-4">
            <div className="flex items-center gap-3.5">
              <Avatar name={selectedMember.fullName} size={56} />
              <span className="min-w-0 flex-1 flex flex-col gap-0.5">
                <span className="font-display text-2xl font-bold leading-tight">{selectedMember.fullName}</span>
                <span className="oc-sub">
                  {prettyPhone(selectedMember.phoneNumber)} · {selectedMember.residence}
                </span>
                {selectedMember.birthDay && selectedMember.birthMonth ? (
                  <span className="oc-sub">🎂 Birthday · {birthdayText(selectedMember.birthDay, selectedMember.birthMonth)}</span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <a href={`tel:${selectedMember.phoneNumber}`} className="oc-btn !h-11 !px-2 !text-sm bg-church-canvas text-church-text no-underline">
                <Phone className="w-4 h-4" /> Call
              </a>
              <a
                href={getWhatsAppLink(selectedMember.phoneNumber)}
                target="_blank"
                rel="noreferrer"
                className="oc-btn !h-11 !px-2 !text-sm bg-church-posSoft text-[#0E5A37] no-underline"
              >
                <MessageCircle className="w-4 h-4" /> WhatsApp
              </a>
              <button
                type="button"
                onClick={() => setEditingMember(selectedMember)}
                className="oc-btn !h-11 !px-2 !text-sm bg-church-forest text-white"
              >
                <Pencil className="w-4 h-4 text-church-lime" /> Edit
              </button>
            </div>
            <div className="pt-3 border-t border-church-line">
              <Stats
                items={[
                  { label: 'Attendance', value: `${pct}%`, color: pct >= 75 ? '#116B43' : pct >= 50 ? '#A15C00' : '#B42318' },
                  { label: 'Services', value: `${attendedCount} of ${services.length}` },
                  { label: 'Area', value: selectedMember.residence },
                ]}
              />
            </div>
          </Card>
          <div className="lg:col-span-3 flex flex-col gap-4">
          <section className="bg-white rounded-card px-4">
            <div className="pt-3.5 pb-1 flex items-baseline justify-between">
              <h2 className="oc-h2">Service history</h2>
              <span className="oc-sub">Newest first</span>
            </div>
            <div className="divide-y divide-church-line">
              {services.map((srv) => {
                const attended = allAtt.some((a) => a.serviceId === srv.id && a.memberId === selectedMember.id);
                return (
                  <div key={srv.id} className="flex items-center gap-3 py-3">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${attended ? 'bg-church-pos' : 'bg-church-border'}`} />
                    <span className="flex-1 min-w-0 flex flex-col">
                      <span className="text-[15px] font-semibold truncate">{srv.title}</span>
                      <span className="oc-sub">{formatDate(srv.serviceDate)}</span>
                    </span>
                    {attended ? <Badge kind="ok">Present</Badge> : <Badge kind="bad">Absent</Badge>}
                  </div>
                );
              })}
            </div>
          </section>
          <BenmpHistoryCard memberId={selectedMember.id} limit={4} />
          </div>
        </div>
        <EditMemberSheet
          member={editingMember}
          onClose={() => setEditingMember(null)}
          onSaved={(updated) => {
            setEditingMember(null);
            setMemberNotice(`${updated.fullName}’s information was updated.`);
            setTimeout(() => setMemberNotice(''), 4000);
          }}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Members"
        subtitle={`${members.length} members · attendance across the last ${services.length} services.`}
        actions={
          mode === 'by-service' ? (
            <span className="flex items-center gap-2">
              <button type="button" onClick={exportServiceAttendance} className="oc-btn-ghost">
                <Download className="w-[18px] h-[18px]" /> Export
              </button>
              {pickedService && (
                <button type="button" onClick={() => setServiceOptions(pickedService.id)} className="oc-btn-ghost !text-church-neg">
                  <Trash2 className="w-[18px] h-[18px]" /> Delete service
                </button>
              )}
            </span>
          ) : undefined
        }
      />
      <div className="max-w-md w-full">
        <Segment
          options={[
            { value: 'members', label: 'History' },
            { value: 'by-service', label: 'By service' },
          ]}
          value={mode}
          onChange={(v) => setMode(v as typeof mode)}
        />
      </div>

      {memberNotice && (
        <p role="status" className="m-0 px-3.5 py-2.5 rounded-2xl bg-church-posSoft text-sm font-semibold text-[#0E5A37]">
          {memberNotice}
        </p>
      )}

      {mode === 'members' ? (
        <>
          <SearchField value={search} onChange={setSearch} placeholder="Search name, phone or area" />
          {filteredMembers.length === 0 ? (
            <EmptyState icon={Users} title={`No one called “${search}”`} />
          ) : (
            <ListCard>
              {filteredMembers.map((m) => (
                <Row
                  key={m.id}
                  onClick={() => setSelectedMemberId(m.id)}
                  lead={<Avatar name={m.fullName} />}
                  title={m.fullName}
                  sub={`${prettyPhone(m.phoneNumber)} · ${m.residence}`}
                  trail={
                    <span className="flex items-center gap-2.5 shrink-0">
                      <span className="w-[76px] sm:w-36 shrink-0">
                        <MiniBar pct={pctFor(m.id)} />
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingMember(m);
                        }}
                        aria-label={`Edit ${m.fullName}`}
                        title="Edit member"
                        className="w-9 h-9 rounded-xl bg-church-canvas hover:bg-church-line text-church-text flex items-center justify-center shrink-0"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    </span>
                  }
                />
              ))}
            </ListCard>
          )}
        </>
      ) : (
        <>
          <Chips
            items={services.map((s) => ({ value: s.id, label: `${s.title.replace(/^Sunday\s/, 'Sun ')} · ${formatDate(s.serviceDate).replace(/\s\d{4}$/, '')}` }))}
            value={activeServiceId}
            onChange={setPickedServiceId}
          />
          <Card>
            <Stats
              items={[
                { label: 'Adults', value: `${serviceAttList.length} of ${members.length}` },
                { label: 'Attendance', value: `${members.length ? Math.round((serviceAttList.length / members.length) * 100) : 0}%`, color: '#116B43' },
                { label: 'Children', value: serviceKidsCount },
              ]}
            />
          </Card>
          <ListCard>
            {members.map((m) => (
              <Row
                key={m.id}
                onClick={() => setSelectedMemberId(m.id)}
                lead={<Avatar name={m.fullName} />}
                title={m.fullName}
                sub={`${prettyPhone(m.phoneNumber)} · ${m.residence}`}
                trail={serviceCheckedSet.has(m.id) ? <Badge kind="ok">Present</Badge> : <Badge kind="bad">Absent</Badge>}
              />
            ))}
          </ListCard>
        </>
      )}

      <ServiceOptionsSheet
        serviceId={serviceOptions}
        onClose={() => setServiceOptions(null)}
        onDeleted={(text, sub) => {
          setServiceOptions(null);
          setPickedServiceId('');
          setMemberNotice(`${text}. ${sub ?? ''}`.trim());
          setTimeout(() => setMemberNotice(''), 6000);
        }}
      />
      <EditMemberSheet
        member={editingMember}
        onClose={() => setEditingMember(null)}
        onSaved={(updated) => {
          setEditingMember(null);
          setMemberNotice(`${updated.fullName}’s information was updated.`);
          setTimeout(() => setMemberNotice(''), 4000);
        }}
      />
    </>
  );
};

/* ── 3. Finance ──────────────────────────────────────────────── */

const AdminFinanceOversightTab: React.FC = () => {
  useChurchStoreRefresh();
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const departments = DepartmentService.getDepartments(activeTenantId);
  const services = AttendanceAndMemberService.getServices(activeTenantId);
  const units = FellowshipService.getUnits(activeTenantId, FellowshipUnitType.BACENTA).concat(
    FellowshipService.getUnits(activeTenantId, FellowshipUnitType.CAMPUS)
  );
  const now = new Date();
  const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const periods = [
    { value: ym(now), label: now.toLocaleDateString('en-GB', { month: 'long' }) },
    { value: ym(new Date(now.getFullYear(), now.getMonth() - 1, 1)), label: new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleDateString('en-GB', { month: 'long' }) },
    { value: String(now.getFullYear()), label: 'This year' },
    { value: 'ALL', label: 'All time' },
  ];
  const [period, setPeriod] = useState<string>('ALL');
  const inPeriod = (d: string) => period === 'ALL' || d.startsWith(period);
  const navigate = useNavigate();
  const [reportOpen, setReportOpen] = useState(false);
  const thisMonth = `${ym(now)}-01`;

  // Only the church pool shows here: partnership, confirmed bacenta money, midweek & special services,
  // other income — and what was spent. Sunday tithe & offertory are recorded only.
  const allTx = FinanceService.getTransactions(activeTenantId).filter((t) => inPeriod(t.transactionDate));
  const txs = allTx.filter((t) => t.type === FinanceType.EXPENSE || isChurchMoney(t));
  // Every entry is listed so the Administrator can open and correct it; the totals above count the church pool only.
  const listTx = [...allTx].sort((a, b) => (b.transactionDate || '').localeCompare(a.transactionDate || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const [openTx, setOpenTx] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; sub?: string } | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pos = FinanceService.partnershipPosition(activeTenantId);
  const sum = (f: (t: (typeof txs)[number]) => boolean) => txs.filter(f).reduce((s, t) => s + t.amount, 0);
  const partIn = sum((t) => t.type === FinanceType.INCOME && t.category === FinanceCategory.PARTNERSHIP);
  const isUnit = (t: (typeof txs)[number]) =>
    t.sourceScope === FinanceScope.BACENTA_MEETING || t.sourceScope === FinanceScope.CAMPUS_MEETING;
  const bacIn = sum((t) => t.type === FinanceType.INCOME && isUnit(t));
  const svcIn = sum((t) => isPoolServiceCollection(t));
  const otherIn = sum((t) => t.type === FinanceType.INCOME && t.category === FinanceCategory.OTHER_INCOME);
  const spent = sum((t) => t.type === FinanceType.EXPENSE);

  const catLabel = (c: string) => c.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (x) => x.toUpperCase());
  const lead = (tx: (typeof txs)[number]): [React.ElementType, TileTone] =>
    tx.type === FinanceType.EXPENSE
      ? [tx.category === FinanceCategory.TELE_REACHOUT_EXPENSE ? Footprints : Receipt, 'red']
      : tx.category === FinanceCategory.PARTNERSHIP
        ? [HeartHandshake, 'green']
        : tx.category === FinanceCategory.OTHER_INCOME
          ? [Sparkles, 'green']
          : isPoolServiceCollection(tx)
            ? [CalendarDays, 'green']
            : [Home, 'green'];

  return (
    <>
      <PageHeader
        title="Finance"
        subtitle="The church pool — partnership, bacentas, midweek & special services and other income — and what was spent."
        actions={
          <button
            type="button"
            onClick={() => navigate(adminReportPath({ type: 'IE', period: 'MONTHLY', at: thisMonth }))}
            className="hidden lg:inline-flex oc-btn-dark"
          >
            <FileText className="w-[18px] h-[18px] text-church-lime" /> Financial report
          </button>
        }
      />
      <Chips items={periods} value={period} onChange={setPeriod} />
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-2 lg:order-last">
          <DarkCard eyebrow={`Church pool · ${periods.find((p) => p.value === period)?.label} · ${currency}`} title={`${num(pos.available)} available to spend`}>
            <DarkStats
              items={[
                { label: 'Partnership', value: num(partIn), accent: true },
                { label: 'Bacentas', value: num(bacIn), accent: true },
              ]}
            />
            <DarkStats
              items={[
                { label: 'Midweek & special', value: num(svcIn), accent: true },
                { label: 'Other income', value: num(otherIn), accent: true },
              ]}
            />
            <div className="rounded-[14px] bg-white/[0.07] px-3 [&>div]:border-t-0">
              <DarkRow icon={Receipt} title="Spent" sub="Requisitions & reachouts" value={num(spent)} />
            </div>
            {pos.bacentaPending > 0 && (
              <span className="text-[13px] leading-snug text-church-mist">
                {num(pos.bacentaPending)} of bacenta money is waiting for Finance to confirm receipt.
              </span>
            )}
            <span className="text-[13px] leading-snug text-church-mist">
              Church pool: partnership, bacenta money, midweek &amp; special service collections, and other income. Sunday tithe and offertory are recorded only.
            </span>
          </DarkCard>
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            className="lg:hidden oc-press w-full mt-4 flex items-center gap-3 px-4 py-3.5 rounded-[18px] bg-white text-left"
          >
            <Tile icon={FileText} tone="green" />
            <span className="flex-1 min-w-0 flex flex-col">
              <span className="text-[15px] font-semibold">Financial report</span>
              <span className="oc-sub">Income &amp; expenditure, partnership, tithe or offertory</span>
            </span>
            <ChevronRight className="w-[18px] h-[18px] text-church-muted" />
          </button>
        </div>
        <div className="lg:col-span-3">
          {done && (
            <div role="status" className="mb-4 flex items-center gap-2.5 px-3.5 py-3 rounded-2xl bg-church-forest text-white">
              <span className="w-[26px] h-[26px] rounded-full bg-church-lime text-church-forest flex items-center justify-center shrink-0">
                <Check className="w-4 h-4" strokeWidth={3} />
              </span>
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="text-sm font-bold">{done.text}</span>
                {done.sub && <span className="text-xs text-church-mist">{done.sub}</span>}
              </span>
            </div>
          )}
          {listTx.length === 0 ? (
            <EmptyState icon={Receipt} title="No church money recorded" sub="Partnership, bacenta money, midweek & special services, other income and expenses appear here." />
          ) : (
            <ListCard title="Transactions" aside={`Tap to view or edit · ${currency}`}>
              {listTx.map((tx) => {
                const [I, tone] = lead(tx);
                const income = tx.type === FinanceType.INCOME;
                const dept = departments.find((d) => d.id === tx.departmentId);
                const unit = units.find((u) => u.id === tx.fellowshipUnitId);
                const svc = income && tx.serviceId ? services.find((x) => x.id === tx.serviceId) : null;
                const isUnitTx = isUnit(tx);
                const what = income
                  ? tx.category === FinanceCategory.PARTNERSHIP
                    ? 'Partnership'
                    : tx.category === FinanceCategory.OTHER_INCOME
                      ? `Other income · ${(INCOME_SOURCE_LABEL[tx.incomeSource || 'OTHER'] ?? 'Other').toLowerCase()}`
                      : isUnitTx
                        ? tx.receiptStatus === 'PENDING'
                          ? 'Bacenta money · waiting for Finance'
                          : tx.receiptStatus === 'REJECTED'
                            ? 'Bacenta money · not received'
                            : 'Bacenta money · received by Finance'
                        : svc
                          ? `${svc.category === 'SPECIAL' ? 'Special' : svc.category === 'MIDWEEK' ? 'Midweek' : 'Sunday'} service · ${tx.category === FinanceCategory.TITHE ? 'tithe' : 'offertory'}${isPoolServiceCollection(tx) ? '' : ' · recorded only'}`
                          : `${catLabel(tx.category)} · recorded only`
                  : `${dept ? departmentLabel(dept) : catLabel(tx.category)} · from church money`;
                return (
                  <Row
                    key={tx.id}
                    onClick={() => setOpenTx(tx.id)}
                    lead={<Tile icon={I} tone={tone} />}
                    title={unit?.name ?? svc?.title ?? (tx.description || catLabel(tx.category))}
                    sub={`${tx.editedAt ? 'Edited · ' : ''}${what} · ${formatDate(tx.transactionDate).replace(/\s\d{4}$/, '')}`}
                    trail={
                      <span className={`oc-num text-[15px] whitespace-nowrap ${income ? 'text-church-pos' : 'text-church-neg'}`}>
                        {income ? '+' : '−'}
                        {num(tx.amount)}
                      </span>
                    }
                  />
                );
              })}
            </ListCard>
          )}
        </div>
      </div>
      <AdminReportSheet open={reportOpen} onClose={() => setReportOpen(false)} />
      <EntrySheet
        txId={openTx}
        onClose={() => setOpenTx(null)}
        onDone={(text, sub) => {
          setOpenTx(null);
          setDone({ text, sub });
          if (doneTimer.current) clearTimeout(doneTimer.current);
          doneTimer.current = setTimeout(() => setDone(null), 6000);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    </>
  );
};

/* ── 4. Serving team ─────────────────────────────────────────── */

const AdminServingMembersTab: React.FC = () => {
  useChurchStoreRefresh();
  const { activeTenantId } = useAuth();

  const serving = DepartmentService.getServingMembers(activeTenantId);
  const departments = DepartmentService.getDepartments(activeTenantId);
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const services = AttendanceAndMemberService.getServices(activeTenantId);
  const allAtt = AttendanceAndMemberService.getServiceAttendance(activeTenantId);
  const tenantUsers = PlatformService.getUsersForTenant(activeTenantId);
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [teamView, setTeamView] = useState<'heads' | 'serving'>('heads');
  const teamTimer = useRef<number | undefined>(undefined);

  const [assignOpen, setAssignOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<TeamEditTarget | null>(null);
  const [teamNotice, setTeamNotice] = useState('');
  const [memberId, setMemberId] = useState(members[0]?.id || '');
  const [deptId, setDeptId] = useState(departments[0]?.id || '');
  const [servingRole, setServingRole] = useState<'HOD' | 'Coordinator' | 'Member'>('Member');
  const [createLogin, setCreateLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [systemRole, setSystemRole] = useState<UserRole>(UserRole.AIRPORT_MEMBER);

  const handleAssign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberId || !deptId) return;
    const m = members.find((x) => x.id === memberId);
    let createdUserId: string | null = null;

    if (createLogin && email.trim() && m) {
      const u = PlatformService.createUser({
        tenantId: activeTenantId,
        fullName: m.fullName,
        email,
        phoneNumber: m.phoneNumber,
        role: systemRole,
        departmentId: deptId,
      });
      createdUserId = u.id;
    }

    DepartmentService.addServingMember({
      tenantId: activeTenantId,
      departmentId: deptId,
      memberId,
      servingRole,
      userId: createdUserId,
    });
    setEmail('');
    setCreateLogin(false);
    setAssignOpen(false);
  };


  const linkedLoginIds = new Set(serving.map((sm) => sm.userId).filter(Boolean) as string[]);
  const standaloneLogins = tenantUsers.filter(
    (u) => !linkedLoginIds.has(u.id) && (deptFilter === 'ALL' || u.departmentId === deptFilter)
  );
  const shown = serving.filter((sm) => deptFilter === 'ALL' || sm.departmentId === deptFilter);
  const deptsWithPeople = departments.filter(
    (d) => serving.some((sm) => sm.departmentId === d.id) || tenantUsers.some((u) => u.departmentId === d.id)
  );

  const flashTeam = (msg: string) => {
    setTeamNotice(msg);
    window.clearTimeout(teamTimer.current);
    teamTimer.current = window.setTimeout(() => setTeamNotice(''), 5000);
  };
  const viewSwitch = (
    <div className="lg:max-w-[420px]">
      <Segment
        options={[
          { value: 'heads', label: 'Heads & leaders' },
          { value: 'serving', label: `Serving team · ${serving.length}` },
        ]}
        value={teamView}
        onChange={(v) => setTeamView(v as 'heads' | 'serving')}
      />
    </div>
  );
  if (teamView === 'heads') {
    return (
      <>
        <PageHeader title="Team" subtitle="Department heads, bacenta leaders and who is serving." />
        {viewSwitch}
        {teamNotice && (
          <p role="status" className="m-0 px-3.5 py-2.5 rounded-2xl bg-church-posSoft text-sm font-semibold text-[#0E5A37]">
            {teamNotice}
          </p>
        )}
        <HeadsAndLeaders onNotice={flashTeam} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Team"
        subtitle={`${serving.length} people serving · ${tenantUsers.length} dashboard logins. Tap anyone to edit.`}
        actions={
          <button type="button" onClick={() => setAssignOpen(true)} className="oc-btn-dark">
            <UserPlus className="w-[18px] h-[18px] text-church-lime" /> Add to a team
          </button>
        }
      />
      {viewSwitch}
      {teamNotice && (
        <p role="status" className="m-0 px-3.5 py-2.5 rounded-2xl bg-church-posSoft text-sm font-semibold text-[#0E5A37]">
          {teamNotice}
        </p>
      )}
      <Chips
        items={[
          { value: 'ALL', label: 'All', count: serving.length + tenantUsers.filter((u) => !linkedLoginIds.has(u.id)).length },
          ...deptsWithPeople.map((d) => ({
            value: d.id,
            label: departmentLabel(d),
            count:
              serving.filter((sm) => sm.departmentId === d.id).length +
              tenantUsers.filter((u) => !linkedLoginIds.has(u.id) && u.departmentId === d.id).length,
          })),
        ]}
        value={deptFilter}
        onChange={setDeptFilter}
      />
      {shown.length === 0 && standaloneLogins.length === 0 ? (
        <EmptyState icon={Users} title="No one serving here yet" />
      ) : (
        <div className="flex flex-col gap-4">
          {shown.length > 0 && (
            <ListCard title={standaloneLogins.length > 0 ? 'Serving team' : undefined}>
              {shown.map((sm) => {
                const m = members.find((x) => x.id === sm.memberId);
                if (!m) return null;
                const d = departments.find((x) => x.id === sm.departmentId);
                const meta = d ? DEPT_META[d.code] : undefined;
                const login = tenantUsers.find((u) => u.id === sm.userId) ?? null;
                const attended = allAtt.filter((a) => a.memberId === m.id).length;
                return (
                  <Row
                    key={sm.id}
                    onClick={() => setEditTarget({ kind: 'serving', serving: sm, member: m, login })}
                    lead={<Avatar name={m.fullName} />}
                    title={m.fullName}
                    sub={
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: meta?.dot ?? '#5C655E' }} />
                        <span className="truncate">
                          {departmentLabel(d)}
                          <span className="hidden sm:inline">
                            {' '}
                            · {attended} of {services.length} services{login ? ` · ${login.email}` : ''}
                          </span>
                        </span>
                      </span>
                    }
                    trail={
                      <span className="flex items-center gap-2 shrink-0">
                        {sm.servingRole === 'HOD' ? (
                          <Badge kind="ink">
                            <span className="text-church-lime">HOD</span>
                          </Badge>
                        ) : sm.servingRole === 'Coordinator' ? (
                          <Badge>Coordinator</Badge>
                        ) : login ? (
                          <span title={`Signs in as ${login.email}`} className="text-church-muted">
                            <KeyRound className="w-[18px] h-[18px]" aria-label="Has a login" />
                          </span>
                        ) : null}
                        <span
                          aria-hidden="true"
                          className="w-8 h-8 rounded-xl bg-church-canvas text-church-text flex items-center justify-center"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </span>
                      </span>
                    }
                  />
                );
              })}
            </ListCard>
          )}

          {standaloneLogins.length > 0 && (
            <ListCard title="Dashboard logins & leaders" aside={`${standaloneLogins.length}`}>
              {standaloneLogins.map((u) => {
                const d = departments.find((x) => x.id === u.departmentId);
                const meta = d ? DEPT_META[d.code] : undefined;
                return (
                  <Row
                    key={u.id}
                    onClick={() => setEditTarget({ kind: 'login', login: u })}
                    lead={<Avatar name={u.fullName} />}
                    title={u.fullName}
                    sub={
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: meta?.dot ?? '#116B43' }} />
                        <span className="truncate">
                          {ROLE_LABELS[u.role] || u.role} · {u.email}
                        </span>
                      </span>
                    }
                    trail={
                      <span className="flex items-center gap-2 shrink-0">
                        {!u.isActive ? (
                          <Badge kind="warn">Paused</Badge>
                        ) : u.role === UserRole.ADMIN ? (
                          <Badge kind="lime">Admin</Badge>
                        ) : u.role.endsWith('_HOD') ? (
                          <Badge kind="ink">
                            <span className="text-church-lime">HOD</span>
                          </Badge>
                        ) : (
                          <KeyRound className="w-4 h-4 text-church-muted" />
                        )}
                        <span
                          aria-hidden="true"
                          className="w-8 h-8 rounded-xl bg-church-canvas text-church-text flex items-center justify-center"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </span>
                      </span>
                    }
                  />
                );
              })}
            </ListCard>
          )}
        </div>
      )}

      <EditTeamMemberSheet
        target={editTarget}
        allowDepartmentChange
        allowSystemRoleChange
        onClose={() => setEditTarget(null)}
        onSaved={(msg) => {
          setEditTarget(null);
          setTeamNotice(msg);
          setTimeout(() => setTeamNotice(''), 4000);
        }}
        onRemoved={(msg) => {
          setEditTarget(null);
          setTeamNotice(msg);
          setTimeout(() => setTeamNotice(''), 4000);
        }}
      />

      <MobileSheet
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Add someone to a team"
        subtitle="Link church member to a department & optional dashboard login"
      >
        <form onSubmit={handleAssign} className="space-y-4">
          <SelectInput
            label="Church Member"
            value={memberId}
            onChange={setMemberId}
            options={members.map((m) => ({
              value: m.id,
              label: `${m.fullName} (${m.phoneNumber})`,
            }))}
            required
          />
          <SelectInput
            label="Department"
            value={deptId}
            onChange={setDeptId}
            options={departments.map((d) => ({ value: d.id, label: d.name }))}
            required
          />
          <SelectInput
            label="Serving Role"
            value={servingRole}
            onChange={(v) => setServingRole(v as 'HOD' | 'Coordinator' | 'Member')}
            options={[
              { value: 'Member', label: 'Department Member' },
              { value: 'Coordinator', label: 'Coordinator / Leader' },
              { value: 'HOD', label: 'Head of Department (HOD)' },
            ]}
          />

          <label className="flex items-center gap-2.5 p-3 rounded-2xl bg-church-soft border border-church-line cursor-pointer">
            <input
              type="checkbox"
              checked={createLogin}
              onChange={(e) => setCreateLogin(e.target.checked)}
              className="w-4 h-4 accent-church-emerald"
            />
            <span className="text-xs font-bold text-church-text">
              Also grant System Dashboard Login
            </span>
          </label>

          {createLogin && (
            <div className="space-y-3 p-3 rounded-2xl bg-church-limeSoft border border-church-limeLine">
              <TextInput
                label="Login Email"
                type="email"
                value={email}
                onChange={setEmail}
                placeholder="worker@openchurch.org"
                required
              />
              <SelectInput
                label="System Role"
                value={systemRole}
                onChange={(v) => setSystemRole(v as UserRole)}
                options={Object.entries(ROLE_LABELS)
                  .filter(([k]) => k !== UserRole.PLATFORM_ADMIN)
                  .map(([value, label]) => ({ value, label }))}
              />
            </div>
          )}

          <button
            type="submit"
            className="oc-btn-primary w-full"
          >
            Save
          </button>
        </form>
      </MobileSheet>
    </>
  );
};

/* ── 5. More ─────────────────────────────────────────────────── */

const subscriptionSub = (tenant: ReturnType<typeof useAuth>['tenant']): string => {
  const st = SubscriptionService.getState(tenant);
  if (!st) return 'UGX 50,000 a month';
  const d = `${st.daysLeft} day${st.daysLeft === 1 ? '' : 's'}`;
  if (st.isTrial) return `Trial ends in ${d} · UGX ${st.fee.toLocaleString('en-US')}/mo`;
  if (st.phase === 'due') return `Payment due in ${d}`;
  return `Paid until ${formatDate(st.endsAt.toISOString())}`;
};

const ResetChurchDataModal: React.FC<{
  open: boolean;
  tenantName: string;
  shortName?: string;
  adminEmail: string;
  onClose: () => void;
  onConfirm: (typedName: string) => Promise<void>;
}> = ({ open, tenantName, shortName, adminEmail, onClose, onConfirm }) => {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const normalize = (s?: string) =>
    (s || '')
      .trim()
      .toLowerCase()
      .replace(/[\u2013\u2014-]+/g, '-')
      .replace(/\s+/g, ' ');

  const matches =
    Boolean(normalize(typed)) &&
    (normalize(typed) === normalize(tenantName) ||
      (Boolean(shortName?.trim()) && normalize(typed) === normalize(shortName)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm(typed.trim());
      setTyped('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset church data. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (busy) return;
    setTyped('');
    setError('');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-church-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
      onClick={close}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] bg-white rounded-[26px] p-5 md:p-6 shadow-[0_30px_80px_-20px_rgba(15,36,24,0.55)] flex flex-col gap-4 max-h-[90dvh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-2xl bg-church-negSoft text-[#8F1D14] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" strokeWidth={2} />
            </span>
            <div className="flex flex-col">
              <h2 id="reset-church-title" className="font-display text-xl font-bold leading-tight text-church-text">
                Reset church data?
              </h2>
              <span className="text-xs text-church-muted">This action cannot be undone</span>
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            disabled={busy}
            className="w-9 h-9 rounded-full bg-church-canvas flex items-center justify-center text-church-muted hover:text-church-text"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl bg-church-negSoft/70 border border-[#F5C2BE] p-3.5 flex flex-col gap-2 text-[13px] leading-relaxed text-[#6E160F]">
          <p className="m-0 font-semibold">Everything below will be permanently cleared so you can start fresh:</p>
          <ul className="m-0 pl-4 space-y-1">
            <li>All created roles, HODs &amp; team dashboard logins</li>
            <li>All custom departments &amp; serving team assignments</li>
            <li>All members, children, services, check-ins, finances, partners, requisitions, workplans, bacentas, campuses &amp; discipleship records</li>
          </ul>
        </div>

        <div className="rounded-2xl bg-[#F1F9E6] px-3.5 py-2.5 text-[13px] leading-snug text-[#2F6B0A]">
          <b>Kept intact:</b> Only your Administrator account (<b className="break-all">{adminEmail}</b>), church profile, core departments &amp; subscription.
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-church-text">
            Type <span className="px-1.5 py-0.5 rounded bg-church-canvas font-bold select-all">{tenantName}</span> to confirm
          </span>
          <input
            type="text"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              if (error) setError('');
            }}
            placeholder={tenantName}
            autoComplete="off"
            disabled={busy}
            className="oc-field"
          />
        </label>

        {error && (
          <p role="alert" className="m-0 px-3.5 py-2.5 rounded-xl bg-church-negSoft text-[13px] text-[#8F1D14]">
            {error}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={close}
            disabled={busy}
            className="oc-btn !h-12 bg-church-canvas text-church-text disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!matches || busy}
            className="oc-btn !h-12 bg-[#B42318] text-white font-semibold disabled:opacity-40"
          >
            {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
            {busy ? 'Resetting…' : 'Reset everything'}
          </button>
        </div>
      </form>
    </div>
  );
};

const AdminMoreView: React.FC = () => {
  useChurchStoreRefresh();
  const { user, tenant, logout } = useAuth();
  const navigate = useNavigate();
  const [resetOpen, setResetOpen] = useState(false);
  const [resetDoneMsg, setResetDoneMsg] = useState<string | null>(null);
  const tid = tenant?.id ?? '';
  const reqs = tid ? churchRequests(tid) : [];
  const m0 = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const pending = reqs.filter((r) => r.status === 'Pending').length;
  const approved = reqs.filter((r) => (r.status === 'Approved' || r.status === 'Paid') && new Date(r.at) >= m0).length;
  const given = tid ? churchContributions(tid, m0).reduce((a, c) => a + Number(c.amount), 0) : 0;
  const team = tid ? teamAttendance(tid) : null;
  const bacentaCount = tid ? FellowshipService.getUnits(tid, FellowshipUnitType.BACENTA).length : 0;
  const bacentaSub = `${bacentaCount} bacenta${bacentaCount === 1 ? '' : 's'} · leaders, meeting days & members`;
  const short = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 10_000) / 100}M` : n >= 1_000 ? `${Math.round(n / 1_000)}K` : `${n}`);
  const tools: { label: string; sub: string; icon: React.ElementType; to: string }[] = [
    { label: 'Requisitions & workplans', sub: `${pending} pending · ${approved} approved this month`, icon: FileText, to: '/admin/requests' },
    { label: 'Contributions', sub: `UGX ${short(given)} from all teams this month`, icon: Coins, to: '/admin/contributions' },
    { label: 'Bacentas', sub: bacentaSub, icon: Home, to: '/admin/bacentas' },
    { label: 'Team & duty', sub: team ? `${team.pct}% team attendance · ${team.people.length} serving` : 'Who serves, who’s on duty', icon: Users, to: '/admin/team' },
    ...(user?.role === UserRole.ADMIN ? [{ label: 'Church profile', sub: 'Name, logo, contact & location', icon: Building2, to: '/admin/profile' }] : []),
    { label: 'Subscription', sub: subscriptionSub(tenant), icon: Wallet, to: '/admin/subscription' },
  ];
  const toolList = (
    <div className="flex flex-col gap-3">
      <SectionTitle title="Administration tools" />
      <ListCard>
        {tools.map((t) => (
          <Row key={t.label} onClick={() => navigate(t.to)} lead={<Tile icon={t.icon} />} title={t.label} sub={t.sub} chevron />
        ))}
      </ListCard>
    </div>
  );
  const account = (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <SectionTitle title="Account" />
        <ListCard>
          <Row
            onClick={() => {
              logout();
              navigate('/login');
            }}
            lead={<Tile icon={LogOut} tone="red" />}
            title="Sign out"
            sub={user?.email}
          />
        </ListCard>
      </div>

      {user?.role === UserRole.ADMIN && tenant && (
        <div className="flex flex-col gap-3">
          <SectionTitle title="Danger zone" />
          <ListCard>
            <Row
              onClick={() => setResetOpen(true)}
              lead={<Tile icon={RotateCcw} tone="red" />}
              title="Reset church data"
              sub="Clear all created roles, team logins & records — keeps only you as Administrator"
              chevron
            />
          </ListCard>
        </div>
      )}
    </div>
  );
  return (
    <>
      <PageHeader title="More" subtitle="Administration tools. Departments are on Overview." />
      {resetDoneMsg && (
        <div role="status" className="p-4 rounded-[20px] bg-church-posSoft text-[#0E5A37] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-sm font-medium leading-snug">{resetDoneMsg}</span>
          <button
            type="button"
            onClick={() => navigate('/admin/serving')}
            className="oc-btn !h-10 !px-4 !text-sm bg-[#0E5A37] text-white shrink-0"
          >
            <UserPlus className="w-4 h-4" /> Assign new roles
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-4 lg:gap-5 items-start">
        {toolList}
        {account}
      </div>
      {user?.role === UserRole.ADMIN && tenant && (
        <ResetChurchDataModal
          open={resetOpen}
          tenantName={tenant.name}
          shortName={tenant.shortName}
          adminEmail={user.email}
          onClose={() => setResetOpen(false)}
          onConfirm={async (typedName) => {
            await PlatformService.resetChurchData({
              tenantId: tenant.id,
              adminUserId: user.id,
              confirmChurchName: typedName,
            });
            setResetOpen(false);
            setResetDoneMsg(
              `${tenant.shortName || tenant.name} has been reset. All created roles, logins and church records were cleared — only your Administrator account remains.`
            );
          }}
        />
      )}
    </>
  );
};

export const AdministrationModule: React.FC = () => {
  return (
    <Routes>
      <Route path="overview" element={<AdminOverviewTab />} />
      <Route path="approvals" element={<AdminApprovalsView />} />
      <Route path="members" element={<AdminMembersAndServicesTab />} />
      <Route path="finance" element={<AdminFinanceOversightTab />} />
      <Route path="finance/report" element={<AdminFinanceReportView />} />
      <Route path="serving" element={<AdminServingMembersTab />} />
      <Route path="more" element={<AdminMoreView />} />
      <Route path="subscription" element={<SubscriptionPage />} />
      <Route path="inspect/:key" element={<InspectDepartmentPage />} />
      <Route path="bacentas" element={<AdminBacentasPage />} />
      <Route path="bacentas/:id" element={<AdminBacentaPage />} />
      <Route path="requests" element={<RequestsPage />} />
      <Route path="contributions" element={<ContributionsPage />} />
      <Route path="team" element={<TeamAttendancePage />} />
      <Route path="profile" element={<ChurchProfilePage />} />
      <Route path="tools" element={<HodMoreTab departmentCode={DepartmentCode.ADMIN} />} />
      <Route path="*" element={<Navigate to="overview" replace />} />
    </Routes>
  );
};
