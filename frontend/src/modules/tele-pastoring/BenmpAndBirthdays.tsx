import React, { useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Check, MessageCircle, Phone, Plus, Search, Send } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { AttendanceAndMemberService, BenmpService, BirthdayService, FellowshipService } from '@/services/churchService';
import { FellowshipUnitType } from '@/shared/enums';
import { BenmpPayment, Member } from '@/shared/types';
import { DateInput, HeroAmountInput, MobileSheet, SelectInput, TextInput } from '@/components/ui/FormControls';
import { Avatar, Badge, Card, Chips, DarkCard, EmptyState, ListCard, num, PageHeader, Row } from '@/components/ui/kit';
import { BackRow } from '@/modules/platform/CouncilPages';

/* Tele Pastoring · BENMP (a church partnership banked separately) and Birthdays (celebrated at month end). */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (s: string, year = true) =>
  new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
const monthRange = (y: number, m: number) => ({ from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) });
const telOf = (p: string) => (p || '').replace(/\s/g, '');
const waOf = (p: string) => telOf(p).replace(/^\+/, '').replace(/^0/, '256');

const Toast: React.FC<{ text: string; sub?: string }> = ({ text, sub }) => (
  <div role="status" className="flex items-center gap-2.5 px-3.5 py-3 rounded-2xl bg-church-forest text-white">
    <span className="w-[26px] h-[26px] rounded-full bg-church-lime text-church-forest flex items-center justify-center shrink-0">
      <Check className="w-4 h-4" strokeWidth={3} />
    </span>
    <span className="flex-1 min-w-0 flex flex-col">
      <span className="text-sm font-bold">{text}</span>
      {sub && <span className="text-xs text-church-mist">{sub}</span>}
    </span>
  </div>
);
const useFlash = () => {
  const [msg, setMsg] = useState<{ text: string; sub?: string } | null>(null);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = (text: string, sub?: string) => {
    setMsg({ text, sub });
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => setMsg(null), 5000);
  };
  return { msg, flash };
};

/* ── Record BENMP ───────────────────────────────────────────── */

export const RecordBenmpSheet: React.FC<{ open: boolean; onClose: () => void; onSaved: (p: BenmpPayment, member: Member) => void; memberId?: string }> = ({
  open,
  onClose,
  onSaved,
  memberId,
}) => {
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(memberId ?? '');
  const [date, setDate] = useState(iso(new Date()));
  const [method, setMethod] = useState('Mobile Money');
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const t = q.trim().toLowerCase();
  const matches = useMemo(
    () =>
      t
        ? members
            .filter((m) => m.isActive !== false && (m.fullName.toLowerCase().includes(t) || telOf(m.phoneNumber).includes(t.replace(/\s/g, ''))))
            .slice(0, 8)
        : [],
    [members, t]
  );
  const chosen = members.find((m) => m.id === picked) ?? null;
  const save = () => {
    try {
      const p = BenmpService.record({ tenantId: activeTenantId, memberId: picked, amount, paidOn: date, paymentMethod: method, note, recordedBy: user?.id ?? null });
      onSaved(p, chosen!);
      setPicked(memberId ?? '');
      setQ('');
      setAmount(0);
      setNote('');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <MobileSheet open={open} onClose={onClose} title="Record BENMP" subtitle="Search the member, then the date and amount paid">
      <div className="flex flex-col gap-4">
        <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm leading-snug text-church-text">BENMP is banked separately. It isn’t added to church money.</p>
        <div className="flex flex-col gap-2">
          <span className="oc-label">Member</span>
          {chosen ? (
            <div className="flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-[#F1F9E6] border-[1.5px] border-church-lime">
              <Avatar name={chosen.fullName} size={36} />
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="text-[15px] font-semibold truncate">{chosen.fullName}</span>
                <span className="oc-sub truncate">
                  {chosen.phoneNumber} · {chosen.residence}
                </span>
              </span>
              {!memberId && (
                <button type="button" onClick={() => setPicked('')} className="text-sm font-semibold text-church-pos">
                  Change
                </button>
              )}
            </div>
          ) : (
            <>
              <label className="flex items-center gap-2.5 h-12 px-4 rounded-2xl bg-[#F6F7F3] text-church-muted">
                <Search className="w-5 h-5 shrink-0" />
                <input
                  type="search"
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search name or phone"
                  aria-label="Search name or phone"
                  className="flex-1 min-w-0 bg-transparent outline-none text-base text-church-text"
                />
              </label>
              {t && matches.length === 0 && <p className="oc-sub m-0 px-1">No member matches “{q}”.</p>}
              <div className="flex flex-col gap-1">
                {matches.map((m) => (
                  <button key={m.id} type="button" onClick={() => setPicked(m.id)} className="flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left hover:bg-[#F6F7F3]">
                    <Avatar name={m.fullName} size={36} />
                    <span className="flex-1 min-w-0 flex flex-col">
                      <span className="text-[15px] font-semibold truncate">{m.fullName}</span>
                      <span className="oc-sub truncate">
                        {m.phoneNumber} · {m.residence}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <DateInput label="Date paid" value={date} onChange={setDate} required />
          <SelectInput
            label="Paid by"
            value={method}
            onChange={setMethod}
            options={['Mobile Money', 'Cash', 'Bank Transfer'].map((v) => ({ value: v, label: v }))}
          />
        </div>
        <HeroAmountInput label="Amount paid" currency={currency} value={amount} onChange={setAmount} required />
        <TextInput label="Note (optional)" value={note} onChange={setNote} placeholder="e.g. December, bank slip no." />
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" disabled={!picked || !(amount > 0)} onClick={save} className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50">
          <Check className="w-5 h-5" /> Save BENMP payment
        </button>
      </div>
    </MobileSheet>
  );
};

/** A member's BENMP history — Tele Pastoring and the church Administrator see it. */
export const BenmpHistoryCard: React.FC<{ memberId: string; limit?: number }> = ({ memberId, limit }) => {
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const list = BenmpService.forMember(activeTenantId, memberId);
  const shown = limit ? list.slice(0, limit) : list;
  const since = list.length ? new Date(`${list[list.length - 1].paidOn}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';
  return (
    <Card>
      <div className="flex justify-between items-baseline gap-3">
        <h2 className="oc-h2">BENMP</h2>
        <span className="oc-sub">{list.length ? `Since ${since}` : 'Banked separately'}</span>
      </div>
      {list.length === 0 ? (
        <p className="oc-sub m-0">No BENMP payments recorded yet.</p>
      ) : (
        <>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="oc-num text-2xl">
              {currency} {num(BenmpService.total(list))}
            </span>
            <span className="oc-sub">
              {list.length} payment{list.length === 1 ? '' : 's'}
            </span>
          </div>
          <div>
            {shown.map((p) => (
              <div key={p.id} className="flex justify-between gap-3 py-2.5 border-t border-church-line text-sm">
                <span className="text-church-muted">
                  {fmtDay(p.paidOn)}
                  {p.note ? ` · ${p.note}` : ''}
                </span>
                <span className="font-display font-semibold tabular-nums">{num(p.amount)}</span>
              </div>
            ))}
            {limit && list.length > limit && (
              <p className="oc-sub m-0 pt-2.5 border-t border-church-line">
                Recorded by Tele Pastoring · {list.length - limit} older payment{list.length - limit === 1 ? '' : 's'}
              </p>
            )}
          </div>
        </>
      )}
    </Card>
  );
};

/* ── BENMP list ─────────────────────────────────────────────── */

export const BenmpPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const { msg, flash } = useFlash();
  const now = new Date();
  const thisM = monthRange(now.getFullYear(), now.getMonth());
  const lastM = monthRange(now.getFullYear(), now.getMonth() - 1);
  const all = BenmpService.list(activeTenantId);
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.fullName ?? 'Member';
  const month = all.filter((p) => p.paidOn >= thisM.from && p.paidOn <= thisM.to);
  const last = all.filter((p) => p.paidOn >= lastM.from && p.paidOn <= lastM.to);
  const year = all.filter((p) => p.paidOn.startsWith(String(now.getFullYear())));
  const payers = new Set(month.map((p) => p.memberId)).size;
  const t = q.trim().toLowerCase();
  const shown = t ? all.filter((p) => nameOf(p.memberId).toLowerCase().includes(t)) : month;
  const monthName = MONTHS[now.getMonth()];
  return (
    <>
      <BackRow label="More" onClick={() => navigate('/tele-pastoring/more')} />
      {msg && <Toast text={msg.text} sub={msg.sub} />}
      <PageHeader title="BENMP" subtitle="Record what each member paid. Every member’s history is kept, and Administration can see it." />
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-2 flex flex-col gap-4 lg:order-last">
          <DarkCard
            eyebrow={`BENMP · ${monthName} · ${currency}`}
            title={`${num(BenmpService.total(month))} paid by ${payers} member${payers === 1 ? '' : 's'}`}
          >
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-[14px] bg-white/[0.07]">
                <span className="text-xs text-church-mist">{MONTHS[(now.getMonth() + 11) % 12]}</span>
                <div className="oc-num text-xl text-church-lime">{num(BenmpService.total(last))}</div>
              </div>
              <div className="p-3 rounded-[14px] bg-white/[0.07]">
                <span className="text-xs text-church-mist">This year</span>
                <div className="oc-num text-xl text-church-lime">{num(BenmpService.total(year))}</div>
              </div>
            </div>
            <span className="text-[13px] leading-snug text-church-mist">BENMP is a church partnership banked separately. It isn’t added to Finance’s church money.</span>
            <button type="button" onClick={() => setOpen(true)} className="oc-btn-primary self-start">
              <Plus className="w-5 h-5" /> Record BENMP
            </button>
          </DarkCard>
        </div>
        <div className="lg:col-span-3 flex flex-col gap-4">
          <label className="flex items-center gap-2.5 h-[50px] px-4 rounded-2xl bg-white text-church-muted">
            <Search className="w-5 h-5 shrink-0" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a member" aria-label="Search a member" className="flex-1 min-w-0 bg-transparent outline-none text-base text-church-text" />
          </label>
          <ListCard title={t ? 'Payments · all time' : `Payments · ${monthName}`} aside={currency}>
            {shown.length === 0 && <p className="oc-sub py-3">{t ? `No BENMP payments for “${q}”.` : `No BENMP recorded in ${monthName} yet.`}</p>}
            {shown.map((p) => (
              <Row
                key={p.id}
                onClick={() => navigate(`/tele-pastoring/benmp/${p.memberId}`)}
                lead={<Avatar name={nameOf(p.memberId)} />}
                title={nameOf(p.memberId)}
                sub={`${fmtDay(p.paidOn, !!t)} · ${p.paymentMethod}`}
                trail={<span className="font-display font-bold text-[15px] tabular-nums">{num(p.amount)}</span>}
              />
            ))}
          </ListCard>
        </div>
      </div>
      <RecordBenmpSheet
        open={open}
        onClose={() => setOpen(false)}
        onSaved={(p, m) => {
          setOpen(false);
          flash(`BENMP saved · ${m.fullName} · ${num(p.amount)}`, 'It’s on their BENMP history.');
        }}
      />
    </>
  );
};

export const BenmpMemberPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { memberId } = useParams();
  const { activeTenantId } = useAuth();
  const [open, setOpen] = useState(false);
  const { msg, flash } = useFlash();
  const member = AttendanceAndMemberService.getMembers(activeTenantId).find((m) => m.id === memberId);
  if (!member) return <Navigate to="/tele-pastoring/benmp" replace />;
  const first = member.fullName.split(' ').filter((w) => !/^(bro|sis|dr|pastor|elder)\.?$/i.test(w))[0];
  return (
    <>
      <BackRow label="BENMP" onClick={() => navigate('/tele-pastoring/benmp')} />
      {msg && <Toast text={msg.text} sub={msg.sub} />}
      <Card>
        <div className="flex items-center gap-3.5">
          <Avatar name={member.fullName} size={56} />
          <span className="flex-1 min-w-0 flex flex-col gap-1">
            <span className="font-display text-[22px] font-bold leading-tight truncate">{member.fullName}</span>
            <span className="oc-sub truncate">
              {member.phoneNumber} · {member.residence}
            </span>
          </span>
          {member.phoneNumber && (
            <span className="flex gap-1.5 shrink-0">
              <a href={`tel:${telOf(member.phoneNumber)}`} aria-label={`Call ${member.fullName}`} className="oc-press w-10 h-10 rounded-xl bg-[#F2F3EF] flex items-center justify-center">
                <Phone className="w-[18px] h-[18px]" />
              </a>
              <a href={`https://wa.me/${waOf(member.phoneNumber)}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${member.fullName}`} className="oc-press w-10 h-10 rounded-xl bg-[#E3F1D4] text-[#2F5D10] flex items-center justify-center">
                <MessageCircle className="w-[18px] h-[18px]" />
              </a>
            </span>
          )}
        </div>
      </Card>
      <BenmpHistoryCard memberId={member.id} />
      <button type="button" onClick={() => setOpen(true)} className="oc-btn-ghost w-full !h-14">
        <Plus className="w-5 h-5" /> Record a payment for {first}
      </button>
      {open && (
        <RecordBenmpSheet
          open
          memberId={member.id}
          onClose={() => setOpen(false)}
          onSaved={(p) => {
            setOpen(false);
            flash(`BENMP saved · ${num(p.amount)}`, 'Added to the history below.');
          }}
        />
      )}
    </>
  );
};

/* ── Birthdays ──────────────────────────────────────────────── */

export const BirthdaysPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { activeTenantId, tenant } = useAuth();
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const year = month < now.getMonth() + 1 - 6 ? now.getFullYear() + 1 : now.getFullYear();
  const list = BirthdayService.inMonth(activeTenantId, month);
  const missing = BirthdayService.withoutBirthday(activeTenantId).length;
  const units = FellowshipService.getUnits(activeTenantId, FellowshipUnitType.BACENTA).concat(FellowshipService.getUnits(activeTenantId, FellowshipUnitType.CAMPUS));
  const unitOf = (m: Member) => units.find((u) => u.id === (m.bacentaId || m.campusId))?.name ?? m.residence ?? 'No bacenta yet';
  const celebrate = BirthdayService.celebrationDay(year, month);
  const isToday = (m: Member) => m.birthMonth === now.getMonth() + 1 && m.birthDay === now.getDate();
  const counts = MONTHS.map((_, i) => BirthdayService.inMonth(activeTenantId, i + 1).length);
  const chipMonths = [-1, 0, 1, 2].map((d) => ((now.getMonth() + d + 12) % 12) + 1);
  const monthName = MONTHS[month - 1];
  const share = async () => {
    const text = [
      `${tenant?.name ?? 'Church'} · ${monthName} birthdays`,
      `Celebration: ${celebrate.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`,
      ...list.map((m) => `${m.birthDay} ${monthName.slice(0, 3)} — ${m.fullName}`),
    ].join('\n');
    const nav = navigator as Navigator & { share?: (d: { title: string; text: string }) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title: `${monthName} birthdays`, text });
        return;
      } catch {
        /* cancelled */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };
  return (
    <>
      <BackRow label="More" onClick={() => navigate('/tele-pastoring/more')} />
      <PageHeader title="Birthdays" subtitle="Members’ birthdays by month, so the church can celebrate them together at the end of the month." />
      <Chips
        items={chipMonths.map((m) => ({ value: String(m), label: MONTHS[m - 1], count: counts[m - 1] }))}
        value={String(month)}
        onChange={(v) => setMonth(Number(v))}
      />
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-2 flex flex-col gap-4 lg:order-last">
          <DarkCard eyebrow={`Birthdays · ${monthName}`} title={`${list.length} member${list.length === 1 ? '' : 's'} to celebrate`}>
            <div className="flex items-center gap-3 p-3 rounded-[14px] bg-white/[0.07]">
              <CalendarDays className="w-[22px] h-[22px] text-church-lime shrink-0" />
              <span className="flex-1 flex flex-col">
                <span className="text-[15px] font-semibold text-white">End-of-month celebration</span>
                <span className="text-[13px] text-church-mist">
                  Last Sunday · {celebrate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                </span>
              </span>
            </div>
            {list.length > 0 && (
              <button type="button" onClick={share} className="oc-btn-primary self-start">
                <Send className="w-5 h-5" /> Share the list
              </button>
            )}
          </DarkCard>
        </div>
        <div className="lg:col-span-3 flex flex-col gap-4">
          {list.length === 0 ? (
            <EmptyState icon={CalendarDays} title={`No birthdays in ${monthName}`} sub="Birthdays show here once they’re added to members’ profiles." />
          ) : (
            <ListCard title={monthName} aside="By date">
              {list.map((m) => (
                <div key={m.id} className="flex items-center gap-3 py-2.5 border-t border-church-line first:border-t-0">
                  <span
                    className={`w-[46px] h-[46px] shrink-0 rounded-[14px] flex flex-col items-center justify-center leading-none ${isToday(m) ? 'bg-church-lime' : 'bg-[#F2F3EF]'} text-church-forest`}
                  >
                    <span className="font-display text-[17px] font-bold">{m.birthDay}</span>
                    <span className="text-[11px] font-semibold uppercase tracking-[0.04em]">{monthName.slice(0, 3)}</span>
                  </span>
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="text-[15px] font-semibold flex items-center gap-1.5">
                      <span className="truncate">{m.fullName}</span>
                      {isToday(m) && <Badge kind="ok">Today</Badge>}
                    </span>
                    <span className="oc-sub truncate">{unitOf(m)}</span>
                  </span>
                  {m.phoneNumber && (
                    <a
                      href={`https://wa.me/${waOf(m.phoneNumber)}?text=${encodeURIComponent(`Happy birthday, ${m.fullName.split(' ')[0]}! 🎉 From all of us at ${tenant?.name ?? 'church'}.`)}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Send ${m.fullName} birthday wishes on WhatsApp`}
                      className="oc-press w-10 h-10 shrink-0 rounded-xl bg-[#E3F1D4] text-[#2F5D10] flex items-center justify-center"
                    >
                      <MessageCircle className="w-[18px] h-[18px]" />
                    </a>
                  )}
                </div>
              ))}
            </ListCard>
          )}
          {missing > 0 && (
            <p className="oc-sub text-center m-0 text-[13px]">
              {missing} member{missing === 1 ? ' has' : 's have'} no birthday yet · add it on their profile
            </p>
          )}
        </div>
      </div>
    </>
  );
};

/** Members page banner: this month's birthdays. */
export const BirthdayBanner: React.FC = () => {
  const navigate = useNavigate();
  const { activeTenantId } = useAuth();
  const now = new Date();
  const list = BirthdayService.inMonth(activeTenantId, now.getMonth() + 1);
  if (list.length === 0) return null;
  const today = list.filter((m) => m.birthDay === now.getDate());
  const day = BirthdayService.celebrationDay(now.getFullYear(), now.getMonth() + 1);
  return (
    <button type="button" onClick={() => navigate('/tele-pastoring/birthdays')} className="oc-press w-full flex items-center gap-3 px-3.5 py-3 rounded-[18px] bg-[#FCEFD9] text-left">
      <span className="text-[22px]" aria-hidden>
        🎂
      </span>
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="text-[15px] font-semibold">
          {list.length} birthday{list.length === 1 ? '' : 's'} in {MONTHS[now.getMonth()]}
        </span>
        <span className="oc-sub truncate">
          {today.length ? `${today.map((m) => m.fullName).join(', ')} today · ` : ''}celebrate on {day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
        </span>
      </span>
      <span className="text-church-faint">›</span>
    </button>
  );
};
