import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, NotebookPen, RefreshCw, UserPlus, X } from 'lucide-react';
import { Avatar, Badge, Card, Chips, ContactButtons, EmptyState, PageHeader, Segment, Stats } from '@/components/ui/kit';
import { MobileSheet, SelectInput, TextAreaInput, TextInput } from '@/components/ui/FormControls';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { FellowshipService, FirstTimerItem, FirstTimerService, DiscipleshipService } from '@/services/churchService';
import { FellowshipUnitType } from '@/shared/enums';
import { formatDate } from '@/shared/formatters';

/** Souls won ↔ First timers switch at the top of the Follow-up tab. */
export const FollowupSwitch: React.FC<{ active: 'souls' | 'first'; firstCount: number }> = ({ active, firstCount }) => {
  const navigate = useNavigate();
  const opt = (k: 'souls' | 'first', label: string, count: number | null, to: string) => (
    <button
      key={k}
      type="button"
      role="tab"
      aria-selected={active === k}
      onClick={() => navigate(to)}
      className={`flex-1 h-10 rounded-[11px] flex items-center justify-center gap-1.5 text-sm font-semibold ${
        active === k ? 'bg-white shadow-[0_1px_3px_rgba(15,36,24,0.12)] text-church-text' : 'text-church-muted'
      }`}
    >
      {label}
      {count !== null && (
        <span className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-5 text-center ${active === k ? 'bg-church-lime text-church-forest' : 'bg-[#E2E5DF] text-church-forest'}`}>{count}</span>
      )}
    </button>
  );
  return (
    <div role="tablist" className="flex gap-1 p-1 rounded-[14px] bg-[#E8EAE4] max-w-[420px]">
      {opt('souls', 'Souls won', null, '/tele-pastoring/souls')}
      {opt('first', 'First timers', firstCount, '/tele-pastoring/first-timers')}
    </div>
  );
};

const WeekCell: React.FC<{ i: number; state: 'CAME' | 'MISSED' | 'NEXT' }> = ({ i, state }) => {
  const look =
    state === 'CAME'
      ? { bg: 'bg-[#F1F9E6]', fg: 'text-[#2F5D10]', dot: 'bg-church-lime', label: 'Came' }
      : state === 'MISSED'
        ? { bg: 'bg-church-negSoft', fg: 'text-church-neg', dot: 'bg-[#F4C7C3]', label: 'Missed' }
        : { bg: 'bg-[#F6F7F3]', fg: 'text-church-muted', dot: 'bg-white', label: 'Next' };
  return (
    <span className={`flex flex-col items-center gap-1 py-2 rounded-[14px] ${look.bg}`}>
      <span className={`w-[26px] h-[26px] rounded-full flex items-center justify-center text-xs font-bold font-display text-church-forest ${look.dot}`}>
        {state === 'CAME' ? <Check className="w-3.5 h-3.5" /> : state === 'MISSED' ? <X className="w-3.5 h-3.5" /> : i}
      </span>
      <span className={`text-xs font-semibold ${look.fg}`}>Sun {i}</span>
      <span className={`text-[11px] ${look.fg}`}>{look.label}</span>
    </span>
  );
};

const FirstTimerCard: React.FC<{ item: FirstTimerItem; onLog: (week: number) => void; onMember: () => void }> = ({ item, onLog, onMember }) => {
  const nextWeek = Math.min(4, Math.max(1, item.weeks.findIndex((w) => !w.note) + 1 || 4));
  return (
    <Card className="!gap-3">
      <div className="flex items-center gap-3">
        <Avatar name={item.member.fullName} />
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="flex items-center gap-2 flex-wrap">
            <span className="text-base font-semibold">{item.member.fullName}</span>
            {item.ready ? <Badge kind="ok">Ready to join</Badge> : <Badge kind="warn">{`Week ${Math.max(1, item.seen)} of 4`}</Badge>}
          </span>
          <span className="oc-sub truncate">
            First came {formatDate(item.firstDate)}
            {item.firstServiceTitle ? ` · ${item.firstServiceTitle}` : ''}
          </span>
        </span>
        <ContactButtons phone={item.member.phoneNumber} name={item.member.fullName} />
      </div>
      <div className="flex justify-between">
        <span className="oc-sub">4 Sundays of follow-up</span>
        <span className="font-display text-sm font-bold">
          Came {item.came} of {Math.max(1, item.seen)}
        </span>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {item.weeks.map((w, i) => (
          <WeekCell key={i} i={i + 1} state={w.state} />
        ))}
      </div>
      {item.weeks.some((w) => w.note) && (
        <div className="flex flex-col gap-1.5">
          {item.weeks.map((w, i) =>
            w.note ? (
              <p key={i} className="text-sm leading-snug text-[#3E4741]">
                <b className="text-church-text">Wk {i + 1}</b> · {w.note.note}
              </p>
            ) : null
          )}
        </div>
      )}
      {item.ready ? (
        <button type="button" onClick={onMember} className="oc-btn-primary w-full !h-12">
          <UserPlus className="w-[18px] h-[18px]" /> Mark as member
        </button>
      ) : (
        <button type="button" onClick={() => onLog(nextWeek)} className="oc-btn w-full !h-12 bg-[#F2F3EF] text-church-text">
          <NotebookPen className="w-[18px] h-[18px]" /> Log this week’s follow-up
        </button>
      )}
    </Card>
  );
};

export const FirstTimersView: React.FC = () => {
  useChurchStoreRefresh();
  const { user, activeTenantId } = useAuth();
  const items = FirstTimerService.getFirstTimers(activeTenantId);
  const members = FirstTimerService.getBecameMembers(activeTenantId);
  const bacentas = FellowshipService.getUnits(activeTenantId, FellowshipUnitType.BACENTA);
  const hasCourses = DiscipleshipService.getCourses(activeTenantId).length > 0;
  const [filter, setFilter] = useState<'follow' | 'ready' | 'members'>('follow');

  const [logFor, setLogFor] = useState<{ item: FirstTimerItem; week: number } | null>(null);
  const [mode, setMode] = useState('PHONE_CALL');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const [memberFor, setMemberFor] = useState<FirstTimerItem | null>(null);
  const [bacentaId, setBacentaId] = useState('');
  const [area, setArea] = useState('');
  const [enrol, setEnrol] = useState(true);

  const following = items;
  const ready = items.filter((x) => x.ready);
  const shown = filter === 'ready' ? ready : following;

  const openLog = (item: FirstTimerItem, week: number) => {
    setLogFor({ item, week });
    setNote(item.weeks[week - 1]?.note?.note ?? '');
    setMode(item.weeks[week - 1]?.note?.contactMode || 'PHONE_CALL');
    setErr('');
  };
  const openMember = (item: FirstTimerItem) => {
    setMemberFor(item);
    setBacentaId(item.member.bacentaId ?? '');
    setArea(item.member.residence === 'General' ? '' : item.member.residence);
    setEnrol(true);
  };

  return (
    <>
      <PageHeader title="Follow-up" subtitle="Walk with every first timer for 4 Sundays. When they keep coming, make them a member." />
      <FollowupSwitch active="first" firstCount={items.length} />
      <Card>
        <Stats
          items={[
            { label: 'Following up', value: following.length, color: '#A15C00' },
            { label: 'Ready to join', value: ready.length, color: '#116B43' },
            { label: 'Became members', value: members.length },
          ]}
        />
      </Card>
      <Chips
        items={[
          { value: 'follow', label: 'In follow-up', count: following.length },
          { value: 'ready', label: 'Ready to join', count: ready.length },
          { value: 'members', label: 'Members', count: members.length },
        ]}
        value={filter}
        onChange={(v) => setFilter(v as typeof filter)}
      />
      {filter === 'members' ? (
        members.length === 0 ? (
          <EmptyState icon={UserPlus} title="No one yet" sub="First timers you mark as members show here." />
        ) : (
          <section className="bg-white rounded-[20px] px-4 py-1">
            <div className="divide-y divide-church-line">
              {members.map((m) => (
                <div key={m.id} className="flex items-center gap-3 min-h-[64px] py-2.5">
                  <Avatar name={m.fullName} />
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="text-[15px] font-semibold truncate">{m.fullName}</span>
                    <span className="oc-sub truncate">
                      Member since {formatDate(String(m.becameMemberAt).slice(0, 10))}
                      {m.bacentaId ? ` · ${bacentas.find((b) => b.id === m.bacentaId)?.name ?? ''}` : ' · no bacenta'}
                    </span>
                  </span>
                  <ContactButtons phone={m.phoneNumber} name={m.fullName} />
                </div>
              ))}
            </div>
          </section>
        )
      ) : shown.length === 0 ? (
        <EmptyState
          icon={UserPlus}
          title={filter === 'ready' ? 'No one ready yet' : 'No first timers in follow-up'}
          sub="First timers checked in at a service show up here on their own."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3 md:gap-4 items-start">
          {shown.map((item) => (
            <FirstTimerCard key={item.member.id} item={item} onLog={(w) => openLog(item, w)} onMember={() => openMember(item)} />
          ))}
        </div>
      )}
      <div className="flex items-start gap-3 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm leading-snug text-[#3E4741]">
        <RefreshCw className="w-5 h-5 text-church-emerald shrink-0 mt-px" />
        First timers checked in at a service show up here on their own. Attendance fills in from service check-in.
      </div>

      <MobileSheet open={Boolean(logFor)} onClose={() => setLogFor(null)} title="Log this week’s follow-up" subtitle={logFor ? `${logFor.item.member.fullName} · Sunday ${logFor.week} of 4` : ''}>
        {logFor && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!user) return;
              try {
                FirstTimerService.logWeek({ tenantId: activeTenantId, memberId: logFor.item.member.id, weekNumber: logFor.week, note, contactMode: mode, completedBy: user.id });
                setLogFor(null);
              } catch (ex) {
                setErr(ex instanceof Error ? ex.message : 'Could not save.');
              }
            }}
          >
            <SelectInput
              label="Which Sunday?"
              value={String(logFor.week)}
              onChange={(v) => openLog(logFor.item, Number(v))}
              options={[1, 2, 3, 4].map((w) => ({ value: String(w), label: `Sunday ${w}${logFor.item.weeks[w - 1]?.date ? ` · ${formatDate(logFor.item.weeks[w - 1].date as string)}` : ''}` }))}
            />
            <span className="oc-label -mb-2">How did you reach them?</span>
            <Segment
              options={[
                { value: 'PHONE_CALL', label: 'Call' },
                { value: 'WHATSAPP', label: 'WhatsApp' },
                { value: 'PHYSICAL_VISIT', label: 'Visit' },
              ]}
              value={mode}
              onChange={setMode}
            />
            <TextAreaInput label="Note" value={note} onChange={setNote} placeholder="How are they? Prayer points, next steps…" />
            {err && <p className="text-sm font-semibold text-church-neg">{err}</p>}
            <button type="submit" className="oc-btn-primary w-full !h-14 !text-base">
              Save note
            </button>
          </form>
        )}
      </MobileSheet>

      <MobileSheet open={Boolean(memberFor)} onClose={() => setMemberFor(null)} title="Mark as member" subtitle="They move from first timers into the members list.">
        {memberFor && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!user) return;
              FirstTimerService.markAsMember({
                tenantId: activeTenantId,
                memberId: memberFor.member.id,
                bacentaId: bacentaId || null,
                residence: area,
                enrolInDiscipleship: enrol,
                by: user.id,
              });
              setMemberFor(null);
              setFilter('members');
            }}
          >
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#F6F7F3]">
              <Avatar name={memberFor.member.fullName} />
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="text-[15px] font-semibold">{memberFor.member.fullName}</span>
                <span className="oc-sub">
                  Came {memberFor.came} of {Math.max(1, memberFor.seen)} Sundays · since {formatDate(memberFor.firstDate)}
                </span>
              </span>
              <Badge kind="ok">Consistent</Badge>
            </div>
            <SelectInput
              label="Bacenta"
              value={bacentaId}
              onChange={setBacentaId}
              options={[{ value: '', label: 'No bacenta yet' }, ...bacentas.map((b) => ({ value: b.id, label: b.name }))]}
            />
            <TextInput label="Area" value={area} onChange={setArea} placeholder="e.g. Ntinda" />
            <button
              type="button"
              role="checkbox"
              aria-checked={enrol}
              onClick={() => setEnrol(!enrol)}
              className="flex items-center gap-3 py-2.5 border-t border-church-line text-left"
            >
              <span className={`w-[22px] h-[22px] rounded-[7px] shrink-0 flex items-center justify-center ${enrol ? 'bg-church-forest text-church-lime' : 'border-[1.5px] border-[#C9CEC6]'}`}>
                {enrol && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
              </span>
              <span className="flex flex-col">
                <span className="text-[15px] font-semibold">Enrol in discipleship</span>
                <span className="oc-sub">{hasCourses ? 'They’ll start at the first lesson' : 'Discipleship sees them as enrolled'}</span>
              </span>
            </button>
            <button type="submit" className="oc-btn-primary w-full !h-14 !text-base">
              <UserPlus className="w-5 h-5" /> Mark as member
            </button>
          </form>
        )}
      </MobileSheet>
    </>
  );
};

/* ── Member filters (Members tab) ─────────────────────────────────────────── */
export type MemberFilters = {
  bacenta: 'any' | 'in' | 'none';
  disc: 'any' | 'none' | 'progress' | 'completed';
  courseId: string;
  courseStatus: 'attended' | 'completed';
  dept: 'any' | 'serving' | 'none';
  deptId: string;
};
export const NO_FILTERS: MemberFilters = { bacenta: 'any', disc: 'any', courseId: '', courseStatus: 'completed', dept: 'any', deptId: '' };

export const activeFilterLabels = (f: MemberFilters, courseName: (id: string) => string, deptName: (id: string) => string): { key: keyof MemberFilters; label: string }[] => {
  const out: { key: keyof MemberFilters; label: string }[] = [];
  if (f.bacenta === 'in') out.push({ key: 'bacenta', label: 'In a bacenta' });
  if (f.bacenta === 'none') out.push({ key: 'bacenta', label: 'No bacenta' });
  if (f.disc === 'none') out.push({ key: 'disc', label: 'Not taking classes' });
  if (f.disc === 'progress') out.push({ key: 'disc', label: 'Discipleship in progress' });
  if (f.disc === 'completed') out.push({ key: 'disc', label: 'Completed a class' });
  if (f.courseId) out.push({ key: 'courseId', label: `${f.courseStatus === 'completed' ? 'Completed' : 'Attended'} ${courseName(f.courseId)}` });
  if (f.dept === 'serving') out.push({ key: 'dept', label: 'Serving in a dept' });
  if (f.dept === 'none') out.push({ key: 'dept', label: 'Not in any dept' });
  if (f.deptId) out.push({ key: 'deptId', label: deptName(f.deptId) });
  return out;
};

const Pills: React.FC<{ options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }> = ({ options, value, onChange }) => (
  <div className="flex flex-wrap gap-2">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        aria-pressed={value === o.value}
        onClick={() => onChange(o.value)}
        className={`h-9 px-3.5 rounded-full text-sm font-semibold ${value === o.value ? 'bg-church-forest text-white' : 'bg-[#F2F3EF] text-church-text'}`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

export const MemberFilterForm: React.FC<{
  value: MemberFilters;
  onChange: (f: MemberFilters) => void;
  courses: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  resultCount: number;
  onDone?: () => void;
}> = ({ value, onChange, courses, departments, resultCount, onDone }) => {
  const set = <K extends keyof MemberFilters>(k: K, v: MemberFilters[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="oc-label">Bacenta</span>
        <Pills options={[{ value: 'any', label: 'Any' }, { value: 'in', label: 'In a bacenta' }, { value: 'none', label: 'No bacenta' }]} value={value.bacenta} onChange={(v) => set('bacenta', v as MemberFilters['bacenta'])} />
      </div>
      <div className="flex flex-col gap-2">
        <span className="oc-label">Discipleship</span>
        <Pills
          options={[
            { value: 'any', label: 'Any' },
            { value: 'none', label: 'Not taking classes' },
            { value: 'progress', label: 'In progress' },
            { value: 'completed', label: 'Completed a class' },
          ]}
          value={value.disc}
          onChange={(v) => set('disc', v as MemberFilters['disc'])}
        />
      </div>
      <div className="flex flex-col gap-2">
        <span className="oc-label">Class attended or completed</span>
        <div className="grid grid-cols-[1.4fr_1fr] gap-2.5">
          <SelectInput label="Class" value={value.courseId} onChange={(v) => set('courseId', v)} options={[{ value: '', label: 'Any class' }, ...courses.map((c) => ({ value: c.id, label: c.name }))]} />
          <SelectInput
            label="Status"
            value={value.courseStatus}
            onChange={(v) => set('courseStatus', v as MemberFilters['courseStatus'])}
            options={[
              { value: 'completed', label: 'Completed' },
              { value: 'attended', label: 'Attended' },
            ]}
          />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="oc-label">Department</span>
        <Pills
          options={[
            { value: 'any', label: 'Any' },
            { value: 'serving', label: 'Serving in a dept' },
            { value: 'none', label: 'Not in any dept' },
          ]}
          value={value.dept}
          onChange={(v) => onChange({ ...value, dept: v as MemberFilters['dept'], deptId: v === 'none' ? '' : value.deptId })}
        />
        {value.dept !== 'none' && (
          <SelectInput label="Which department" value={value.deptId} onChange={(v) => set('deptId', v)} options={[{ value: '', label: 'Any department' }, ...departments.map((d) => ({ value: d.id, label: d.name }))]} />
        )}
      </div>
      <div className="grid grid-cols-[1fr_1.6fr] gap-2.5">
        <button type="button" onClick={() => onChange(NO_FILTERS)} className="oc-btn-ghost !h-12">
          Clear
        </button>
        <button type="button" onClick={onDone} className="oc-btn-primary !h-12">
          Show {resultCount} {resultCount === 1 ? 'person' : 'people'}
        </button>
      </div>
    </div>
  );
};
