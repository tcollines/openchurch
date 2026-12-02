import React, { useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Check, Home, MessageCircle, Pencil, Phone, Search, UserCheck } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import {
  AttendanceAndMemberService,
  DepartmentService,
  FellowshipService,
  FinanceService,
  LeadershipService,
} from '@/services/churchService';
import { customDeptLook, departmentLabel } from '@/shared/deptLook';
import { DepartmentCode, FellowshipUnitType, FinanceScope, FinanceType } from '@/shared/enums';
import { Department, FellowshipUnit, Member } from '@/shared/types';
import { MobileSheet, SelectInput, TextInput } from '@/components/ui/FormControls';
import { Avatar, Card, EmptyState, ListCard, num, PageHeader, Row, Stats, Tile } from '@/components/ui/kit';
import { BackRow } from '@/modules/platform/CouncilPages';
import { DEPT_LOOK } from './AdminTools';

/* Administration · change department heads and bacenta leaders (Team), and edit bacentas (More → Bacentas). */

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const TIMES = Array.from({ length: 31 }, (_, i) => {
  const mins = 6 * 60 + i * 30; // 6:00 AM → 9:00 PM
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
});
/** "Wednesday 6:00 PM" → ["Wednesday", "6:00 PM"]. */
const splitMeeting = (s: string): [string, string] => {
  const day = WEEKDAYS.find((d) => s.toLowerCase().startsWith(d.toLowerCase())) ?? '';
  return [day || 'Wednesday', (day ? s.slice(day.length) : s).trim() || '6:00 PM'];
};

const deptLabel = (d: Department) => departmentLabel(d);
const DeptTile: React.FC<{ d: Department }> = ({ d }) => {
  if (d.code === DepartmentCode.CUSTOM) {
    const look = customDeptLook(d);
    return <Tile icon={look.icon} colors={[look.bg, look.fg]} />;
  }
  const look = DEPT_LOOK[d.code];
  return <Tile icon={look?.icon ?? Home} tone={look?.tone ?? 'neutral'} />;
};
const SmallBtn: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button type="button" onClick={onClick} className="oc-press shrink-0 h-10 px-3.5 rounded-xl bg-[#F2F3EF] text-church-text text-sm font-bold flex items-center gap-1.5">
    {children}
  </button>
);
const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex items-start gap-3 px-3.5 py-3 rounded-2xl bg-[#F6F7F3]">
    <UserCheck className="w-5 h-5 text-church-pos shrink-0 mt-0.5" />
    <span className="text-sm leading-snug text-church-text">{children}</span>
  </div>
);
const Pills = <T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) => (
  <div role="radiogroup" className="flex flex-wrap gap-2">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        role="radio"
        aria-checked={value === o.value}
        onClick={() => onChange(o.value)}
        className={`h-9 px-3.5 rounded-full text-sm font-semibold ${value === o.value ? 'bg-church-forest text-white' : 'bg-[#F2F3EF] text-church-text'}`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

/** Search church members and pick one. `first` floats to the top (that team / that bacenta). */
const MemberPicker: React.FC<{ members: Member[]; first: Set<string>; firstLabel: string; value: string; onChange: (id: string) => void; exclude?: Set<string> }> = ({
  members,
  first,
  firstLabel,
  value,
  onChange,
  exclude,
}) => {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return members
      .filter((m) => m.isActive !== false && !exclude?.has(m.id))
      .filter((m) => !t || m.fullName.toLowerCase().includes(t) || m.phoneNumber.replace(/\s/g, '').includes(t.replace(/\s/g, '')))
      .sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)) || a.fullName.localeCompare(b.fullName))
      .slice(0, 30);
  }, [members, first, q, exclude]);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2.5 h-12 px-4 rounded-2xl bg-[#F6F7F3] text-church-muted">
        <Search className="w-5 h-5 shrink-0" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search church members" aria-label="Search church members" className="flex-1 min-w-0 bg-transparent outline-none text-base text-church-text" />
      </label>
      <div role="radiogroup" aria-label="Church members" className="flex flex-col gap-1 max-h-[260px] overflow-y-auto">
        {list.length === 0 && <p className="oc-sub px-1 py-3">No one matches “{q}”.</p>}
        {list.map((m) => {
          const on = m.id === value;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(m.id)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left border-[1.5px] ${on ? 'bg-[#F1F9E6] border-church-lime' : 'border-transparent'}`}
            >
              <Avatar name={m.fullName} size={36} />
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="text-[15px] font-semibold truncate">{m.fullName}</span>
                <span className="oc-sub truncate">{first.has(m.id) ? firstLabel : m.phoneNumber || 'Church member'}</span>
              </span>
              <span className={`w-[22px] h-[22px] rounded-full shrink-0 box-border ${on ? 'border-[7px] border-church-forest' : 'border-[1.5px] border-[#C9CEC6]'}`} />
            </button>
          );
        })}
      </div>
    </div>
  );
};

/* ── Change a department head ───────────────────────────────── */

/** Members on that department's team. */
const readTeam = (tenantId: string, deptId: string) => DepartmentService.getServingMembers(tenantId, deptId).map((s) => s.memberId);

export const ChangeHeadSheet: React.FC<{ dept: Department | null; onClose: () => void; onDone: (msg: string) => void }> = ({ dept, onClose, onDone }) => {
  const { activeTenantId } = useAuth();
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const head = dept ? LeadershipService.getHead(activeTenantId, dept) : null;
  const team = useMemo(() => new Set(dept ? readTeam(activeTenantId, dept.id) : []), [activeTenantId, dept]);
  const [memberId, setMemberId] = useState('');
  const [email, setEmail] = useState('');
  const [oldHead, setOldHead] = useState<'TEAM' | 'LEAVE'>('TEAM');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!dept) return null;
  const label = deptLabel(dept);
  const picked = members.find((m) => m.id === memberId) ?? null;
  const login = picked ? LeadershipService.loginForMember(activeTenantId, picked) : null;
  const first = picked?.fullName.split(' ')[0] ?? '';
  const hasTeamLogin = ![DepartmentCode.BACENTA, DepartmentCode.CAMPUSES].includes(dept.code as DepartmentCode);
  const exclude = new Set(head?.member ? [head.member.id] : []);
  const save = async () => {
    if (!picked) return setError('Pick the new head.');
    setBusy(true);
    setError('');
    try {
      const msg = await LeadershipService.changeHead({ tenantId: activeTenantId, departmentId: dept.id, memberId: picked.id, email, oldHead });
      onDone(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the head.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <MobileSheet open onClose={onClose} title={`${head ? 'Change' : 'Assign'} head of ${label}`} subtitle={`Pick who leads ${label} from now on`}>
      <div className="flex flex-col gap-4">
        <Note>{head ? `${head.name} is head of ${label} now.` : `${label} has no head yet.`}</Note>
        <div className="flex flex-col gap-2">
          <span className="oc-label">New head</span>
          <MemberPicker members={members} first={team} firstLabel={`${label} team`} value={memberId} onChange={setMemberId} exclude={exclude} />
        </div>
        {picked && !login && (
          <TextInput label={`Email for ${first}’s login`} type="email" value={email} onChange={setEmail} placeholder="name@gmail.com" helperText="They get a sign-in link by email." />
        )}
        {head && (
          <div className="flex flex-col gap-2">
            <span className="oc-label">{head.name} becomes</span>
            <Pills
              value={oldHead}
              onChange={setOldHead}
              options={[
                { value: 'TEAM', label: `${label} team member` },
                { value: 'LEAVE', label: `Leaves ${label}` },
              ]}
            />
          </div>
        )}
        {picked && (
          <span className="oc-sub text-[13px] leading-snug">
            {first} signs in as Head of {label} from their next sign-in.
            {head?.user ? (oldHead === 'TEAM' && hasTeamLogin ? ` ${head.name} keeps a login as a team member.` : ` ${head.name}’s head login stops working.`) : ''}
          </span>
        )}
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" disabled={busy || !picked} onClick={save} className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50">
          <Check className="w-5 h-5" /> {busy ? 'Saving…' : picked ? `Make ${first} head of ${label}` : 'Pick the new head'}
        </button>
      </div>
    </MobileSheet>
  );
};

/* ── Change a bacenta leader ────────────────────────────────── */

export const ChangeLeaderSheet: React.FC<{ unit: FellowshipUnit | null; onClose: () => void; onDone: (msg: string) => void }> = ({ unit, onClose, onDone }) => {
  const { activeTenantId } = useAuth();
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const [memberId, setMemberId] = useState('');
  const [email, setEmail] = useState('');
  const [oldLeader, setOldLeader] = useState<'MEMBER' | 'NONE'>('MEMBER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!unit) return null;
  const isBacenta = unit.unitType === FellowshipUnitType.BACENTA;
  const kind = isBacenta ? 'Bacenta' : 'Campus';
  const inUnit = new Set(members.filter((m) => (isBacenta ? m.bacentaId : m.campusId) === unit.id).map((m) => m.id));
  const picked = members.find((m) => m.id === memberId) ?? null;
  const login = picked ? LeadershipService.loginForMember(activeTenantId, picked) : null;
  const first = picked?.fullName.split(' ').filter((w) => !/^(bro|sis|dr|pastor|elder)\.?$/i.test(w))[0] ?? '';
  const save = async () => {
    if (!picked) return setError('Pick the new leader.');
    setBusy(true);
    setError('');
    try {
      const msg = await LeadershipService.changeLeader({ tenantId: activeTenantId, unitId: unit.id, memberId: picked.id, email, oldLeader });
      onDone(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the leader.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <MobileSheet open onClose={onClose} title={unit.leaderName ? 'Change leader' : 'Assign a leader'} subtitle={unit.name}>
      <div className="flex flex-col gap-4">
        <Note>{unit.leaderName ? `${unit.leaderName} leads ${unit.name} now.` : `${unit.name} has no leader yet.`}</Note>
        <div className="flex flex-col gap-2">
          <span className="oc-label">New leader</span>
          <MemberPicker members={members} first={inUnit} firstLabel={`${unit.name} member`} value={memberId} onChange={setMemberId} />
        </div>
        {picked && !login && (
          <TextInput label={`Email for ${first}’s login`} type="email" value={email} onChange={setEmail} placeholder="name@gmail.com" helperText="They get a sign-in link by email." />
        )}
        {unit.leaderName && (
          <div className="flex flex-col gap-2">
            <span className="oc-label">{unit.leaderName} becomes</span>
            <Pills
              value={oldLeader}
              onChange={setOldLeader}
              options={[
                { value: 'MEMBER', label: `${kind} member` },
                { value: 'NONE', label: 'No longer a leader' },
              ]}
            />
          </div>
        )}
        {picked && (
          <span className="oc-sub text-[13px] leading-snug">
            {first} {login ? 'signs in' : 'gets a sign-in link by email'} and lands on this {kind.toLowerCase()}’s check-in.
            {unit.leaderUserId ? ` ${unit.leaderName}’s leader login stops working.` : ''}
          </span>
        )}
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" disabled={busy || !picked} onClick={save} className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50">
          <Check className="w-5 h-5" /> {busy ? 'Saving…' : picked ? `Make ${first} the leader` : 'Pick the new leader'}
        </button>
      </div>
    </MobileSheet>
  );
};

/* ── Edit a bacenta ─────────────────────────────────────────── */

export const EditUnitSheet: React.FC<{ unit: FellowshipUnit | null; onClose: () => void; onSaved: (msg: string) => void; onChangeLeader: () => void }> = ({
  unit,
  onClose,
  onSaved,
  onChangeLeader,
}) => {
  const [d0, t0] = splitMeeting(unit?.meetingDay ?? '');
  const [name, setName] = useState(unit?.name ?? '');
  const [loc, setLoc] = useState(unit?.locationOrInstitution ?? '');
  const [day, setDay] = useState(d0);
  const [time, setTime] = useState(t0);
  const [error, setError] = useState('');
  if (!unit) return null;
  const times = TIMES.includes(time) ? TIMES : [time, ...TIMES];
  const save = () => {
    try {
      LeadershipService.updateUnit(unit.id, { name, locationOrInstitution: loc, meetingDay: `${day} ${time}` });
      onSaved('Changes saved. The leader and Head of Bacentas see the new details.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <MobileSheet open onClose={onClose} title={`Edit ${unit.unitType === FellowshipUnitType.BACENTA ? 'bacenta' : 'campus'}`} subtitle="Changes show for the leader and Head of Bacentas">
      <div className="flex flex-col gap-4">
        <TextInput label="Bacenta name" value={name} onChange={setName} required />
        <TextInput label="Location" value={loc} onChange={setLoc} placeholder="Area, landmark" />
        <div className="grid grid-cols-2 gap-3">
          <SelectInput label="Meets on" value={day} onChange={setDay} options={WEEKDAYS.map((d) => ({ value: d, label: d }))} />
          <SelectInput label="Time" value={time} onChange={setTime} options={times.map((t) => ({ value: t, label: t }))} />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="oc-label">Leader</span>
          <button type="button" onClick={onChangeLeader} className="flex items-center gap-3 px-3 py-2.5 rounded-2xl border-[1.5px] border-church-line text-left">
            <Avatar name={unit.leaderName || '?'} />
            <span className="flex-1 min-w-0 flex flex-col">
              <span className="text-[15px] font-semibold truncate">{unit.leaderName || 'No leader yet'}</span>
              <span className="oc-sub truncate">{unit.leaderPhone || 'Pick a leader'}</span>
            </span>
            <span className="text-sm font-semibold text-church-pos">{unit.leaderName ? 'Change' : 'Assign'}</span>
          </button>
        </div>
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" onClick={save} className="oc-btn-primary w-full !h-14 !text-base">
          <Check className="w-5 h-5" /> Save changes
        </button>
      </div>
    </MobileSheet>
  );
};

/* ── Team → heads & leaders ─────────────────────────────────── */

export const HeadsAndLeaders: React.FC<{ onNotice: (msg: string) => void }> = ({ onNotice }) => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { activeTenantId } = useAuth();
  const depts = LeadershipService.departmentsWithHeads(activeTenantId);
  const units = FellowshipService.getUnits(activeTenantId, FellowshipUnitType.BACENTA);
  const [headFor, setHeadFor] = useState<Department | null>(null);
  const [leaderFor, setLeaderFor] = useState<FellowshipUnit | null>(null);
  const withHead = depts.filter((d) => LeadershipService.getHead(activeTenantId, d)).length;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-5 items-start">
      <ListCard title="Department heads" aside={`${withHead} of ${depts.length}`}>
        {depts.map((d) => {
          const head = LeadershipService.getHead(activeTenantId, d);
          return (
            <Row
              key={d.id}
              lead={<DeptTile d={d} />}
              title={deptLabel(d)}
              sub={head ? `Head · ${head.name}` : <span className="text-[#7A4300]">No head yet</span>}
              trail={<SmallBtn onClick={() => setHeadFor(d)}>{head ? 'Change' : 'Assign'}</SmallBtn>}
            />
          );
        })}
      </ListCard>
      <ListCard
        title="Bacenta leaders"
        aside={
          <button type="button" onClick={() => navigate('/admin/bacentas')} className="text-sm font-semibold text-church-pos">
            All bacentas ›
          </button>
        }
      >
        {units.length === 0 && <p className="oc-sub py-3">No bacentas yet. The Head of Bacentas adds them.</p>}
        {units.map((u) => (
          <Row
            key={u.id}
            lead={<Tile icon={Home} tone="lime" />}
            title={u.name}
            sub={u.leaderName ? `Leader · ${u.leaderName}` : <span className="text-[#7A4300]">No leader yet</span>}
            trail={<SmallBtn onClick={() => setLeaderFor(u)}>{u.leaderName ? 'Change' : 'Assign'}</SmallBtn>}
          />
        ))}
      </ListCard>
      {headFor && (
        <ChangeHeadSheet
          key={headFor.id}
          dept={headFor}
          onClose={() => setHeadFor(null)}
          onDone={(m) => {
            setHeadFor(null);
            onNotice(m);
          }}
        />
      )}
      {leaderFor && (
        <ChangeLeaderSheet
          key={leaderFor.id}
          unit={leaderFor}
          onClose={() => setLeaderFor(null)}
          onDone={(m) => {
            setLeaderFor(null);
            onNotice(m);
          }}
        />
      )}
    </div>
  );
};

/* ── More → Bacentas ─────────────────────────────────────────── */

const unitStats = (tenantId: string, unit: FellowshipUnit) => {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const members = FellowshipService.getUnitMembers(tenantId, unit.id, unit.unitType);
  const meetings = FellowshipService.getMeetings(tenantId, [unit.id]).filter((m) => m.meetingDate.startsWith(ym));
  const att = meetings.reduce((t, m) => t + FellowshipService.getMeetingAttendance(tenantId, m.id).length, 0);
  const pct = meetings.length && members.length ? Math.round((att / (meetings.length * members.length)) * 100) : null;
  const money = FinanceService.getTransactions(tenantId)
    .filter(
      (tx) =>
        tx.fellowshipUnitId === unit.id &&
        tx.type === FinanceType.INCOME &&
        (tx.sourceScope === FinanceScope.BACENTA_MEETING || tx.sourceScope === FinanceScope.CAMPUS_MEETING) &&
        (tx.receiptStatus ?? 'RECEIVED') === 'RECEIVED' &&
        tx.transactionDate.startsWith(ym)
    )
    .reduce((t, tx) => t + Number(tx.amount || 0), 0);
  return { members, meetings: meetings.length, pct, money, month: now.toLocaleDateString('en-GB', { month: 'long' }) };
};
const shortDay = (s: string) => {
  const [d, t] = splitMeeting(s);
  return `${d.slice(0, 3)} ${t}`;
};

export const AdminBacentasPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { activeTenantId } = useAuth();
  const [q, setQ] = useState('');
  const units = FellowshipService.getUnits(activeTenantId, FellowshipUnitType.BACENTA).sort((a, b) => a.name.localeCompare(b.name));
  const counts = new Map(units.map((u) => [u.id, FellowshipService.getUnitMembers(activeTenantId, u.id, u.unitType).length]));
  const total = [...counts.values()].reduce((t, n) => t + n, 0);
  const t = q.trim().toLowerCase();
  const shown = units.filter((u) => !t || u.name.toLowerCase().includes(t) || u.leaderName.toLowerCase().includes(t) || u.locationOrInstitution.toLowerCase().includes(t));
  return (
    <>
      <BackRow label="More" onClick={() => navigate('/admin/more')} />
      <PageHeader title="Bacentas" subtitle={`${units.length} bacenta${units.length === 1 ? '' : 's'} · ${total} members. Open one to change its details or leader.`} />
      <label className="flex items-center gap-2.5 h-[50px] px-4 rounded-2xl bg-white text-church-muted">
        <Search className="w-5 h-5 shrink-0" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bacentas or leaders" aria-label="Search bacentas or leaders" className="flex-1 min-w-0 bg-transparent outline-none text-base text-church-text" />
      </label>
      {units.length === 0 ? (
        <EmptyState icon={Home} title="No bacentas yet" sub="The Head of Bacentas adds bacentas. They show here for you to edit." />
      ) : (
        <ListCard>
          {shown.length === 0 && <p className="oc-sub py-3">No bacenta matches “{q}”.</p>}
          {shown.map((u) => (
            <Row
              key={u.id}
              onClick={() => navigate(`/admin/bacentas/${u.id}`)}
              lead={<Tile icon={Home} tone="lime" />}
              title={u.name}
              sub={`${u.leaderName || 'No leader yet'} · ${shortDay(u.meetingDay)} · ${counts.get(u.id) ?? 0} members`}
              chevron
            />
          ))}
        </ListCard>
      )}
    </>
  );
};

export const AdminBacentaPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { id } = useParams();
  const { activeTenantId } = useAuth();
  const [editOpen, setEditOpen] = useState(false);
  const [leaderOpen, setLeaderOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unit = FellowshipService.getUnitById(id ?? null);
  if (!unit || unit.tenantId !== activeTenantId) return <Navigate to="/admin/bacentas" replace />;
  const s = unitStats(activeTenantId, unit);
  const [day, time] = splitMeeting(unit.meetingDay);
  const tel = unit.leaderPhone.replace(/\s/g, '');
  const flash = (m: string) => {
    setNotice(m);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(''), 5000);
  };
  return (
    <>
      <BackRow label="Bacentas" onClick={() => navigate('/admin/bacentas')} />
      {notice && (
        <div role="status" className="flex items-center gap-2.5 px-3.5 py-3 rounded-2xl bg-church-forest text-white">
          <span className="w-[26px] h-[26px] rounded-full bg-church-lime text-church-forest flex items-center justify-center shrink-0">
            <Check className="w-4 h-4" strokeWidth={3} />
          </span>
          <span className="text-sm font-semibold">{notice}</span>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Tile icon={Home} tone="lime" size={52} />
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="font-display text-[22px] font-bold leading-tight tracking-[-0.015em] truncate">{unit.name}</span>
          <span className="oc-sub truncate">{unit.locationOrInstitution || 'No location yet'}</span>
        </span>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-3 flex flex-col gap-4">
          <Card>
            <div className="flex justify-between items-center gap-3">
              <h2 className="oc-h2">Leader</h2>
              <SmallBtn onClick={() => setLeaderOpen(true)}>{unit.leaderName ? 'Change leader' : 'Assign a leader'}</SmallBtn>
            </div>
            {unit.leaderName ? (
              <div className="flex items-center gap-3">
                <Avatar name={unit.leaderName} size={48} />
                <span className="flex-1 min-w-0 flex flex-col">
                  <span className="text-base font-semibold truncate">{unit.leaderName}</span>
                  <span className="oc-sub truncate">{unit.leaderPhone || 'No phone'}</span>
                </span>
                {tel && (
                  <span className="flex gap-1.5 shrink-0">
                    <a href={`tel:${tel}`} aria-label={`Call ${unit.leaderName}`} className="oc-press w-10 h-10 rounded-xl bg-[#F2F3EF] flex items-center justify-center">
                      <Phone className="w-[18px] h-[18px]" />
                    </a>
                    <a href={`https://wa.me/${tel.replace(/^\+/, '')}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${unit.leaderName}`} className="oc-press w-10 h-10 rounded-xl bg-[#E3F1D4] text-[#2F5D10] flex items-center justify-center">
                      <MessageCircle className="w-[18px] h-[18px]" />
                    </a>
                  </span>
                )}
              </div>
            ) : (
              <p className="oc-sub m-0">No leader yet.</p>
            )}
          </Card>
          <Card>
            <div className="flex justify-between items-center gap-3">
              <h2 className="oc-h2">Details</h2>
              <SmallBtn onClick={() => setEditOpen(true)}>
                <Pencil className="w-4 h-4" /> Edit
              </SmallBtn>
            </div>
            <div>
              {[
                ['Meets', `${day} · ${time}`],
                ['Location', unit.locationOrInstitution || '—'],
                ['Members', String(s.members.length)],
                ['Started', new Date(unit.createdAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })],
              ].map(([k, v], i) => (
                <div key={k} className={`flex justify-between gap-3 py-2.5 text-sm ${i ? 'border-t border-church-line' : ''}`}>
                  <span className="text-church-muted">{k}</span>
                  <span className="font-semibold text-right">{v}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
        <div className="lg:col-span-2 flex flex-col gap-4">
          <Card>
            <div className="flex justify-between items-baseline">
              <h2 className="oc-h2">This month</h2>
              <span className="oc-sub">{s.month}</span>
            </div>
            <Stats
              items={[
                { label: 'Attendance', value: s.pct === null ? '—' : `${s.pct}%`, color: s.pct !== null ? '#0E7A45' : undefined },
                { label: 'Meetings', value: s.meetings },
                { label: 'Money in', value: num(s.money), color: s.money ? '#0E7A45' : undefined },
              ]}
            />
          </Card>
          <ListCard title="Members" aside={`${s.members.length}`}>
            {s.members.length === 0 && <p className="oc-sub py-3">No members in this bacenta yet.</p>}
            {s.members.map((m) => (
              <Row key={m.id} lead={<Avatar name={m.fullName} />} title={m.fullName} sub={m.phoneNumber || m.residence} />
            ))}
          </ListCard>
        </div>
      </div>
      {editOpen && (
        <EditUnitSheet
          unit={unit}
          onClose={() => setEditOpen(false)}
          onSaved={(m) => {
            setEditOpen(false);
            flash(m);
          }}
          onChangeLeader={() => {
            setEditOpen(false);
            setLeaderOpen(true);
          }}
        />
      )}
      {leaderOpen && (
        <ChangeLeaderSheet
          unit={unit}
          onClose={() => setLeaderOpen(false)}
          onDone={(m) => {
            setLeaderOpen(false);
            flash(m);
          }}
        />
      )}
    </>
  );
};

/* ── Department overview → edit name & head ────────────────── */

export const EditDepartmentSheet: React.FC<{ dept: Department; onClose: () => void; onSaved: (msg: string) => void; onChangeHead: () => void }> = ({ dept, onClose, onSaved, onChangeHead }) => {
  const { activeTenantId } = useAuth();
  const head = LeadershipService.getHead(activeTenantId, dept);
  const label = deptLabel(dept);
  const [name, setName] = useState(label);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    const clean = name.trim();
    if (clean === label) return onClose();
    setBusy(true);
    setError('');
    try {
      await DepartmentService.renameDepartment(activeTenantId, dept.id, clean);
      onSaved(`Renamed to ${clean}. It shows in menus, reports and the department’s own screens.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not rename the department.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <MobileSheet open onClose={onClose} title="Edit department" subtitle={`${label} · changes show for everyone in the church`}>
      <div className="flex flex-col gap-4">
        <TextInput label="Department name" value={name} onChange={setName} required helperText="Shows in menus, reports and the department’s own screens." />
        <div className="flex flex-col gap-1.5">
          <span className="oc-label">Head of department</span>
          <button type="button" onClick={onChangeHead} className="flex items-center gap-3 px-3 py-2.5 rounded-2xl border-[1.5px] border-church-line text-left">
            <Avatar name={head?.name || '?'} />
            <span className="flex-1 min-w-0 flex flex-col">
              <span className="text-[15px] font-semibold truncate">{head?.name || 'No head yet'}</span>
              <span className="oc-sub truncate">{head ? `Signs in as head of ${label}` : 'Pick who leads this department'}</span>
            </span>
            <span className="text-sm font-semibold text-church-pos">{head ? 'Change' : 'Assign'}</span>
          </button>
        </div>
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" disabled={busy || name.trim().length < 2} onClick={save} className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50">
          <Check className="w-5 h-5" /> {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </MobileSheet>
  );
};

/** Head of department card + Edit, for the department overview (Inspect). */
export const useDepartmentEditing = (dept: Department | null) => {
  const { activeTenantId } = useAuth();
  const [editOpen, setEditOpen] = useState(false);
  const [headOpen, setHeadOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = (m: string) => {
    setNotice(m);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(''), 5000);
  };
  const head = dept ? LeadershipService.getHead(activeTenantId, dept) : null;
  const phone = (head?.user?.phoneNumber || head?.member?.phoneNumber || '').replace(/\s/g, '');
  const editButton = dept ? (
    <SmallBtn onClick={() => setEditOpen(true)}>
      <Pencil className="w-4 h-4" /> Edit
    </SmallBtn>
  ) : null;
  const headCard = dept ? (
    <Card>
      <div className="flex justify-between items-center gap-3">
        <h2 className="oc-h2">Head of department</h2>
        <SmallBtn onClick={() => setHeadOpen(true)}>{head ? 'Change' : 'Assign'}</SmallBtn>
      </div>
      {head ? (
        <div className="flex items-center gap-3">
          <Avatar name={head.name} size={44} />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-base font-semibold truncate">{head.name}</span>
            <span className="oc-sub truncate">{head.user ? `Signs in as head of ${deptLabel(dept)}` : 'Head on the team list · no login yet'}</span>
          </span>
          {phone && (
            <span className="flex gap-1.5 shrink-0">
              <a href={`tel:${phone}`} aria-label={`Call ${head.name}`} className="oc-press w-10 h-10 rounded-xl bg-[#F2F3EF] flex items-center justify-center">
                <Phone className="w-[18px] h-[18px]" />
              </a>
              <a href={`https://wa.me/${phone.replace(/^\+/, '')}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${head.name}`} className="oc-press w-10 h-10 rounded-xl bg-[#E3F1D4] text-[#2F5D10] flex items-center justify-center">
                <MessageCircle className="w-[18px] h-[18px]" />
              </a>
            </span>
          )}
        </div>
      ) : (
        <p className="oc-sub m-0">No head yet. Assign someone to lead {deptLabel(dept)}.</p>
      )}
    </Card>
  ) : null;
  const banner = notice ? (
    <div role="status" className="flex items-center gap-2.5 px-3.5 py-3 rounded-2xl bg-church-forest text-white">
      <span className="w-[26px] h-[26px] rounded-full bg-church-lime text-church-forest flex items-center justify-center shrink-0">
        <Check className="w-4 h-4" strokeWidth={3} />
      </span>
      <span className="text-sm font-semibold">{notice}</span>
    </div>
  ) : null;
  const sheets = dept ? (
    <>
      {editOpen && (
        <EditDepartmentSheet
          dept={dept}
          onClose={() => setEditOpen(false)}
          onSaved={(m) => {
            setEditOpen(false);
            flash(m);
          }}
          onChangeHead={() => {
            setEditOpen(false);
            setHeadOpen(true);
          }}
        />
      )}
      {headOpen && (
        <ChangeHeadSheet
          dept={dept}
          onClose={() => setHeadOpen(false)}
          onDone={(m) => {
            setHeadOpen(false);
            flash(m);
          }}
        />
      )}
    </>
  ) : null;
  return { editButton, headCard, banner, sheets };
};
