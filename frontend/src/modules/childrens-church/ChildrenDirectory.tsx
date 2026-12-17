import React, { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Check, MessageCircle, Pencil, Phone, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { AttendanceAndMemberService } from '@/services/churchService';
import { UserRole } from '@/shared/enums';
import { Child } from '@/shared/types';
import { formatDate, getChildAgeGroup } from '@/shared/formatters';
import { MobileSheet, SelectInput, TextAreaInput, TextInput } from '@/components/ui/FormControls';
import { Avatar, Badge, Card, Chips, EmptyState, ListCard, PageHeader, Row, Stats } from '@/components/ui/kit';
import { BackRow } from '@/modules/platform/CouncilPages';

/* Children's Church · the children database: list, a child's page, add, edit, mark as left or delete. */

const GROUPS = ['Toddlers (2–5 yrs)', 'Champions (6–9 yrs)', 'Pre-Teens (10–12 yrs)', 'Teens (13+ yrs)'];
const short = (g: string) => g.split(' (')[0];
const telOf = (p: string) => p.replace(/[^\d+]/g, '');
const waOf = (p: string) => telOf(p).replace(/^\+/, '').replace(/^0/, '256');

/** Only the Head of Children’s Church and Administration can edit or remove a child. */
export const canManageChildren = (role?: string) =>
  role === UserRole.CHILDREN_HOD || role === UserRole.ADMIN || role === UserRole.PLATFORM_ADMIN;

const useNotice = () => {
  const [notice, setNotice] = useState<{ text: string; sub?: string } | null>(null);
  const show = (text: string, sub?: string) => {
    setNotice({ text, sub });
    window.setTimeout(() => setNotice(null), 6000);
  };
  const el = notice ? (
    <div role="status" className="flex items-center gap-2.5 px-3.5 py-3 rounded-2xl bg-church-forest text-white">
      <span className="w-[26px] h-[26px] rounded-full bg-church-lime text-church-forest flex items-center justify-center shrink-0">
        <Check className="w-4 h-4" strokeWidth={3} />
      </span>
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="text-sm font-bold">{notice.text}</span>
        {notice.sub && <span className="text-xs text-church-mist">{notice.sub}</span>}
      </span>
    </div>
  ) : null;
  return { el, show };
};

/** Attendance over the last 4 services. */
const recentAttendance = (tenantId: string, childId: string) => {
  const last = AttendanceAndMemberService.getServices(tenantId).slice(0, 4);
  const att = AttendanceAndMemberService.getChildAttendance(tenantId);
  const came = last.filter((s) => att.some((a) => a.serviceId === s.id && a.childId === childId)).length;
  return { came, of: last.length, pct: last.length ? Math.round((came / last.length) * 100) : 0 };
};
const pctColor = (p: number) => (p >= 75 ? '#116B43' : p >= 50 ? '#A15C00' : '#B42318');

/* ── Add or edit a child (one sheet) ── */
export const ChildSheet: React.FC<{ open: boolean; child?: Child | null; onClose: () => void; onSaved: (c: Child, isNew: boolean) => void }> = ({
  open,
  child,
  onClose,
  onSaved,
}) => {
  const { activeTenantId } = useAuth();
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [group, setGroup] = useState('');
  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('');
  const [parent, setParent] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState<string | null>(null);
  const key = open ? child?.id ?? 'new' : null;
  if (key !== loaded) {
    setLoaded(key);
    setName(child?.fullName ?? '');
    setAge(child ? String(child.age) : '');
    setGroup(child?.ageGroup ?? '');
    setGName(child?.guardianName ?? '');
    setGPhone(child?.guardianPhone ?? '');
    setParent(child?.parentMemberId ?? '');
    setError('');
  }
  if (!open) return null;
  const ageN = Number(age);
  const autoGroup = age.trim() && ageN >= 0 ? getChildAgeGroup(ageN) : '';
  const save = () => {
    setError('');
    try {
      if (!name.trim()) throw new Error('Enter the child’s name.');
      if (!age.trim() || !(ageN >= 0 && ageN <= 18)) throw new Error('Enter an age between 0 and 18.');
      if (!gName.trim()) throw new Error('Enter the guardian’s name.');
      if (child) {
        const u = AttendanceAndMemberService.updateChild({
          tenantId: activeTenantId,
          id: child.id,
          fullName: name,
          age: ageN,
          ageGroup: group || autoGroup,
          guardianName: gName,
          guardianPhone: gPhone,
          parentMemberId: parent || null,
        });
        onSaved(u, false);
      } else {
        const c = AttendanceAndMemberService.registerChild({
          tenantId: activeTenantId,
          fullName: name,
          age: ageN,
          guardianName: gName,
          guardianPhone: gPhone,
          parentMemberId: parent || null,
        });
        onSaved(c, true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <MobileSheet
      open
      onClose={onClose}
      title={child ? 'Edit child' : 'Add a child'}
      subtitle={child ? 'Fix or update their details' : 'They’ll be ready for check-in straight away'}
    >
      <div className="flex flex-col gap-4">
        <TextInput label="Child’s full name" value={name} onChange={setName} placeholder="e.g. Joy Nansubuga" required />
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Age" value={age} onChange={(v) => setAge(v.replace(/[^\d]/g, '').slice(0, 2))} placeholder="e.g. 6" required />
          <SelectInput
            label="Class"
            value={group || autoGroup}
            onChange={setGroup}
            options={[...(autoGroup ? [] : [{ value: '', label: 'Picked from age' }]), ...GROUPS.map((g) => ({ value: g, label: g }))]}
          />
        </div>
        <TextInput label="Guardian’s name" value={gName} onChange={setGName} placeholder="Parent or guardian" required />
        <TextInput label="Guardian’s phone" value={gPhone} onChange={setGPhone} placeholder="+256…" />
        <SelectInput
          label="Guardian in our church (optional)"
          value={parent}
          onChange={setParent}
          options={[{ value: '', label: 'Not a member / not sure' }, ...[...members].sort((a, b) => a.fullName.localeCompare(b.fullName)).map((m) => ({ value: m.id, label: m.fullName }))]}
        />
        {child && (
          <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm leading-snug">
            The class follows the age. You can move a child to another class if they’re ready early.
          </p>
        )}
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" onClick={save} className="oc-btn-primary w-full !h-14 !text-base">
          <Check className="w-5 h-5" /> {child ? 'Save changes' : 'Add child'}
        </button>
      </div>
    </MobileSheet>
  );
};

/* ── Remove: mark as left (keeps history) or delete for good ── */
const RemoveChildSheet: React.FC<{ child: Child | null; onClose: () => void; onDone: (text: string, sub?: string, deleted?: boolean) => void }> = ({
  child,
  onClose,
  onDone,
}) => {
  const { activeTenantId } = useAuth();
  const [how, setHow] = useState<'left' | 'delete'>('left');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<string | null>(null);
  if ((child?.id ?? null) !== loaded) {
    setLoaded(child?.id ?? null);
    setHow('left');
    setReason('');
  }
  if (!child) return null;
  const checkIns = AttendanceAndMemberService.getChildAttendance(activeTenantId).filter((a) => a.childId === child.id).length;
  const first = child.fullName.split(' ')[0];
  const opt = (v: 'left' | 'delete', title: string, sub: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={how === v}
      onClick={() => setHow(v)}
      className={`flex gap-3 p-3.5 rounded-2xl text-left border-[1.5px] ${how === v ? 'border-church-lime bg-[#F3F9EC]' : 'border-church-line bg-white'}`}
    >
      <span className={`w-[22px] h-[22px] shrink-0 rounded-full border-2 flex items-center justify-center ${how === v ? 'border-church-forest' : 'border-[#C9CEC6]'}`}>
        {how === v && <span className="w-2.5 h-2.5 rounded-full bg-church-forest" />}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] font-semibold">{title}</span>
        <span className="oc-sub">{sub}</span>
      </span>
    </button>
  );
  return (
    <MobileSheet open onClose={onClose} title="Remove this child?" subtitle={child.fullName}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Avatar name={child.fullName} size={44} />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-base font-semibold truncate">{child.fullName}</span>
            <span className="oc-sub">
              {child.age} yrs · {short(child.ageGroup)} · {checkIns} check-in{checkIns === 1 ? '' : 's'}
            </span>
          </span>
        </div>
        <div role="radiogroup" aria-label="How to remove" className="flex flex-col gap-2.5">
          {opt('left', 'Mark as left', 'Moved, went up to the youth, or no longer comes. Hidden from check-in; their history stays in reports.')}
          {opt('delete', 'Delete for good', `Added by mistake or twice. Removes the child and their ${checkIns} check-in${checkIns === 1 ? '' : 's'}. Can’t be undone.`)}
        </div>
        <TextAreaInput label="Reason" value={reason} onChange={setReason} placeholder={how === 'left' ? 'e.g. Family moved to Mbarara' : 'e.g. Registered twice'} rows={2} />
        <button
          type="button"
          disabled={busy || !reason.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              if (how === 'left') {
                AttendanceAndMemberService.markChildLeft(activeTenantId, child.id, reason);
                onDone(`${first} was marked as left`, 'Hidden from check-in. Their history stays in reports.');
              } else {
                await AttendanceAndMemberService.deleteChild(activeTenantId, child.id);
                onDone(`${child.fullName} was deleted`, `${checkIns} check-in${checkIns === 1 ? '' : 's'} removed.`, true);
              }
            } finally {
              setBusy(false);
            }
          }}
          className="oc-press h-14 rounded-2xl bg-church-neg text-white font-bold text-base inline-flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <Trash2 className="w-5 h-5" /> {busy ? 'Removing…' : `Remove ${first}`}
        </button>
        <button type="button" onClick={onClose} className="self-center text-[15px] font-semibold text-church-muted">
          Keep
        </button>
        <span className="oc-sub text-center text-[13px]">Only the Head of Children’s Church and Administration can remove a child.</span>
      </div>
    </MobileSheet>
  );
};

/* ── The children database ── */
export const ChildrenListPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { activeTenantId } = useAuth();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<string>('all');
  const [adding, setAdding] = useState(false);
  const { el, show } = useNotice();
  const all = AttendanceAndMemberService.getAllChildren(activeTenantId);
  const active = all.filter((c) => c.isActive);
  const left = all.filter((c) => !c.isActive);
  const thisMonth = new Date().toISOString().slice(0, 7);
  const latest = AttendanceAndMemberService.getServices(activeTenantId)[0];
  const att = AttendanceAndMemberService.getChildAttendance(activeTenantId);
  const cameLatest = latest ? new Set(att.filter((a) => a.serviceId === latest.id).map((a) => a.childId)).size : 0;
  const t = q.trim().toLowerCase();
  const base = filter === 'left' ? left : active.filter((c) => filter === 'all' || c.ageGroup === filter);
  const shown = base.filter((c) => !t || c.fullName.toLowerCase().includes(t) || c.guardianName.toLowerCase().includes(t) || telOf(c.guardianPhone).includes(t.replace(/\s/g, '')));
  return (
    <>
      {el}
      <PageHeader
        title="Children"
        subtitle="Every child in Children’s Church, their guardian and how often they come."
        actions={
          <button type="button" onClick={() => setAdding(true)} className="oc-btn-dark">
            <Plus className="w-[18px] h-[18px] text-church-lime" /> Add a child
          </button>
        }
      />
      <Card>
        <Stats
          items={[
            { label: 'Children', value: active.length },
            { label: 'New this month', value: active.filter((c) => (c.joinedAt || '').startsWith(thisMonth)).length, color: '#116B43' },
            { label: latest ? 'Came last service' : 'Came last service', value: cameLatest },
          ]}
        />
      </Card>
      <label className="flex items-center gap-2.5 h-[50px] px-4 rounded-2xl bg-white text-church-muted">
        <Search className="w-5 h-5 shrink-0" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a child or guardian"
          aria-label="Search a child or guardian"
          className="flex-1 min-w-0 bg-transparent outline-none text-base text-church-text"
        />
      </label>
      <Chips
        items={[
          { value: 'all', label: 'All', count: active.length },
          ...GROUPS.map((g) => ({ value: g, label: short(g), count: active.filter((c) => c.ageGroup === g).length })),
          ...(left.length ? [{ value: 'left', label: 'Left', count: left.length }] : []),
        ]}
        value={filter}
        onChange={setFilter}
      />
      {shown.length === 0 ? (
        <EmptyState title={t ? `No child matches “${q}”` : 'No children here yet'} sub="Add a child or register them at check-in." />
      ) : (
        <ListCard>
          {shown.map((c) => {
            const r = recentAttendance(activeTenantId, c.id);
            return (
              <Row
                key={c.id}
                onClick={() => navigate(`/children/all/${c.id}`)}
                lead={<Avatar name={c.fullName} />}
                title={c.fullName}
                sub={`${c.age} yrs · ${short(c.ageGroup)} · ${c.guardianName}`}
                trail={
                  c.isActive ? (
                    <span className="flex flex-col items-end shrink-0">
                      <span className="font-display font-bold text-[15px]" style={{ color: pctColor(r.pct) }}>
                        {r.pct}%
                      </span>
                      <span className="oc-sub text-[11px]">last {r.of} services</span>
                    </span>
                  ) : (
                    <Badge>Left</Badge>
                  )
                }
              />
            );
          })}
        </ListCard>
      )}
      <ChildSheet
        open={adding}
        onClose={() => setAdding(false)}
        onSaved={(c) => {
          setAdding(false);
          show(`${c.fullName} was added`, 'Ready for check-in.');
        }}
      />
    </>
  );
};

/* ── One child ── */
export const ChildPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { childId } = useParams();
  const { user, activeTenantId } = useAuth();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { el, show } = useNotice();
  const child = AttendanceAndMemberService.getAllChildren(activeTenantId).find((c) => c.id === childId);
  if (!child) return <Navigate to="/children/all" replace />;
  const canManage = canManageChildren(user?.role);
  const r = recentAttendance(activeTenantId, child.id);
  const services = AttendanceAndMemberService.getServices(activeTenantId).slice(0, 8);
  const att = AttendanceAndMemberService.getChildAttendance(activeTenantId).filter((a) => a.childId === child.id);
  const parent = child.parentMemberId ? AttendanceAndMemberService.getMembers(activeTenantId).find((m) => m.id === child.parentMemberId) : null;
  const joined = child.joinedAt ? new Date(`${child.joinedAt.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '—';
  return (
    <>
      <BackRow label="Children" onClick={() => navigate('/children/all')} />
      {el}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-2 flex flex-col gap-4">
          <Card className="!gap-4">
            <div className="flex items-center gap-3.5">
              <Avatar name={child.fullName} size={56} />
              <span className="min-w-0 flex-1 flex flex-col gap-0.5">
                <span className="font-display text-[22px] font-bold leading-tight">{child.fullName}</span>
                <span className="oc-sub">
                  {child.age} years · {child.ageGroup}
                </span>
              </span>
              {!child.isActive && <Badge>Left</Badge>}
            </div>
            <div className="pt-3 border-t border-church-line">
              <Stats
                items={[
                  { label: 'Attendance', value: `${r.pct}%`, color: pctColor(r.pct) },
                  { label: 'Services', value: `${r.came} of ${r.of}` },
                  { label: 'Joined', value: joined },
                ]}
              />
            </div>
            {!child.isActive && (
              <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm leading-snug">
                Marked as left{child.leftAt ? ` on ${formatDate(child.leftAt.slice(0, 10))}` : ''}
                {child.leftReason ? ` · ${child.leftReason}` : ''}. Hidden from check-in.
              </p>
            )}
          </Card>
          <Card>
            <h2 className="oc-h2">Guardian</h2>
            <div className="flex items-center gap-3">
              <Avatar name={child.guardianName} size={44} />
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="text-base font-semibold truncate">{child.guardianName}</span>
                <span className="oc-sub truncate">
                  {child.guardianPhone || 'No phone'}
                  {parent ? ' · church member' : ''}
                </span>
              </span>
              {child.guardianPhone && (
                <span className="flex gap-1.5 shrink-0">
                  <a href={`tel:${telOf(child.guardianPhone)}`} aria-label={`Call ${child.guardianName}`} className="oc-press w-10 h-10 rounded-xl bg-[#F2F3EF] flex items-center justify-center">
                    <Phone className="w-[18px] h-[18px]" />
                  </a>
                  <a
                    href={`https://wa.me/${waOf(child.guardianPhone)}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`WhatsApp ${child.guardianName}`}
                    className="oc-press w-10 h-10 rounded-xl bg-[#E3F1D4] text-[#2F5D10] flex items-center justify-center"
                  >
                    <MessageCircle className="w-[18px] h-[18px]" />
                  </a>
                </span>
              )}
            </div>
          </Card>
          {canManage && (
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={() => setEditing(true)} className="oc-btn-ghost !h-[52px]">
                <Pencil className="w-[18px] h-[18px]" /> Edit details
              </button>
              {child.isActive ? (
                <button
                  type="button"
                  onClick={() => setRemoving(true)}
                  className="oc-press h-[52px] rounded-2xl bg-[#FDECEA] text-church-neg font-bold inline-flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-[18px] h-[18px]" /> Remove
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    AttendanceAndMemberService.restoreChild(activeTenantId, child.id);
                    show(`${child.fullName.split(' ')[0]} is back`, 'Showing at check-in again.');
                  }}
                  className="oc-btn-ghost !h-[52px]"
                >
                  <RotateCcw className="w-[18px] h-[18px]" /> Bring back
                </button>
              )}
            </div>
          )}
        </div>
        <div className="lg:col-span-3">
          <section className="bg-white rounded-card px-4">
            <div className="pt-3.5 pb-1 flex items-baseline justify-between">
              <h2 className="oc-h2">Check-ins</h2>
              <span className="oc-sub">Newest first</span>
            </div>
            {services.length === 0 && <p className="oc-sub py-3">No services yet.</p>}
            <div className="divide-y divide-church-line">
              {services.map((s) => {
                const here = att.some((a) => a.serviceId === s.id);
                return (
                  <div key={s.id} className="flex items-center gap-3 py-3">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${here ? 'bg-church-pos' : 'bg-church-border'}`} />
                    <span className="flex-1 min-w-0 flex flex-col">
                      <span className="text-[15px] font-semibold truncate">{s.title}</span>
                      <span className="oc-sub">{formatDate(s.serviceDate)}</span>
                    </span>
                    {here ? <Badge kind="ok">Present</Badge> : <Badge kind="bad">Absent</Badge>}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
      <ChildSheet
        open={editing}
        child={child}
        onClose={() => setEditing(false)}
        onSaved={(c) => {
          setEditing(false);
          show(`${c.fullName.split(' ')[0]}’s details were updated`, 'Check-in shows the new details.');
        }}
      />
      {removing && (
        <RemoveChildSheet
          child={child}
          onClose={() => setRemoving(false)}
          onDone={(text, sub, deleted) => {
            setRemoving(false);
            if (deleted) navigate('/children/all', { replace: true });
            else show(text, sub);
          }}
        />
      )}
    </>
  );
};
