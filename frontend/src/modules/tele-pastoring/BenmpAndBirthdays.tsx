import React, { useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Check, ChevronRight, HandCoins, MessageCircle, Pencil, Phone, Plus, Search, Send, Sparkles, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { AttendanceAndMemberService, BenmpService, BirthdayService, FellowshipService, PlatformService, TelePastoringService } from '@/services/churchService';
import { FellowshipUnitType } from '@/shared/enums';
import { BenmpPayment, Member } from '@/shared/types';
import { DateInput, HeroAmountInput, MobileSheet, SelectInput, TextAreaInput, TextInput } from '@/components/ui/FormControls';
import { Avatar, Badge, Card, Chips, DarkCard, EmptyState, ListCard, num, PageHeader, Row, Segment, Stats } from '@/components/ui/kit';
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

/* ── Shared bits ────────────────────────────────────────────── */

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const ymLabel = (s: string) => {
  const [y, m] = s.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
};
const addMonths = (s: string, n: number) => {
  const [y, m] = s.split('-').map(Number);
  return ym(new Date(y, m - 1 + n, 1));
};
const firstName = (name: string) => name.split(' ').filter((w) => !/^(bro|sis|dr|pastor|elder|ps)\.?$/i.test(w))[0] ?? name;
/** Months a pledge can start from: this month and the next five (plus the current start, if earlier). */
const startOptions = (current?: string) => {
  const now = ym(new Date());
  const list = [0, 1, 2, 3, 4, 5].map((n) => addMonths(now, n));
  if (current && current < now) list.unshift(current);
  return list.map((v) => ({ value: v, label: current && v === current && v < now ? `${ymLabel(v)} (keep)` : ymLabel(v) }));
};
const reminderLink = (m: Member, monthLabel: string, pledge: number, paid: number, left: number, currency: string) =>
  `https://wa.me/${waOf(m.phoneNumber)}?text=${encodeURIComponent(
    `Hello ${firstName(m.fullName)}, a kind reminder about your BENMP pledge of ${currency} ${num(pledge)} for ${monthLabel}. ` +
      (paid > 0 ? `We have received ${num(paid)}, so ${num(left)} is still to come. ` : '') +
      'Thank you for partnering with us. God bless you.'
  )}`;

const RemindButton: React.FC<{ href: string; name: string }> = ({ href, name }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    aria-label={`Remind ${name} on WhatsApp`}
    className="oc-press h-10 px-3 shrink-0 rounded-xl bg-[#E3F1D4] text-[#2F5D10] inline-flex items-center gap-1.5 text-[13px] font-bold no-underline"
  >
    <MessageCircle className="w-4 h-4" /> Remind
  </a>
);

/* ── Set or change a pledge ─────────────────────────────────── */

export const PledgeSheet: React.FC<{ open: boolean; memberId: string; onClose: () => void; onSaved: (text: string) => void }> = ({ open, memberId, onClose, onSaved }) => {
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const member = AttendanceAndMemberService.getMembers(activeTenantId).find((m) => m.id === memberId);
  const existing = BenmpService.pledgeFor(activeTenantId, memberId);
  const live = existing?.active ? existing : null;
  const [amount, setAmount] = useState(live?.monthlyAmount ?? 0);
  const [starts, setStarts] = useState(live?.startsOn ?? ym(new Date()));
  const [error, setError] = useState('');
  if (!member) return null;
  const first = firstName(member.fullName);
  const save = () => {
    try {
      BenmpService.setPledge({ tenantId: activeTenantId, memberId, monthlyAmount: amount, startsOn: starts, recordedBy: user?.id ?? null });
      onSaved(`${first} pledges ${num(amount)} a month`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  const stop = () => {
    BenmpService.stopPledge(activeTenantId, memberId);
    onSaved(`${first}’s BENMP pledge was stopped`);
  };
  return (
    <MobileSheet open={open} onClose={onClose} title="BENMP pledge" subtitle={`How much ${first} pledges each month`}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-[#F6F7F3]">
          <Avatar name={member.fullName} size={36} />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-[15px] font-semibold truncate">{member.fullName}</span>
            <span className="oc-sub truncate">{member.phoneNumber}</span>
          </span>
        </div>
        <HeroAmountInput label="Pledge each month" currency={currency} value={amount} onChange={setAmount} required />
        <SelectInput label="Starting from" value={starts} onChange={setStarts} options={startOptions(live?.startsOn)} />
        <p className="oc-sub m-0 text-[13px] leading-snug">
          Each month we compare what they paid with their pledge. Anyone short shows under “Not cleared yet” so you can remind them.
        </p>
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" disabled={!(amount > 0)} onClick={save} className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50">
          <Check className="w-5 h-5" /> Save pledge
        </button>
        {live && (
          <button type="button" onClick={stop} className="self-center text-sm font-semibold text-church-neg">
            Stop BENMP pledge
          </button>
        )}
      </div>
    </MobileSheet>
  );
};

/** A member's pledge with this month's status. */
export const PledgeCard: React.FC<{ memberId: string; onChange: () => void }> = ({ memberId, onChange }) => {
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const pledge = BenmpService.pledgeFor(activeTenantId, memberId);
  const month = ym(new Date());
  const paid = BenmpService.paidIn(activeTenantId, memberId, month);
  const live = pledge?.active ? pledge : null;
  const due = live && live.startsOn <= month;
  const left = live ? Math.max(0, live.monthlyAmount - paid) : 0;
  return (
    <Card>
      <div className="flex justify-between items-center gap-3">
        <h2 className="oc-h2">Pledge</h2>
        <button type="button" onClick={onChange} className="oc-press h-9 px-3.5 rounded-xl bg-church-canvas text-sm font-semibold">
          {live ? 'Change' : 'Add pledge'}
        </button>
      </div>
      {live ? (
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-[14px] bg-[#E3F1D4] text-[#2F5D10] flex items-center justify-center shrink-0">
            <HandCoins className="w-[22px] h-[22px]" />
          </span>
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="font-display text-xl font-bold">
              {num(live.monthlyAmount)} a month
            </span>
            <span className="oc-sub">
              {due ? `${MONTHS[new Date().getMonth()]} · paid ${num(paid)}` : `Starts ${ymLabel(live.startsOn)}`}
            </span>
          </span>
          {due && (left === 0 ? <Badge kind="ok">Cleared</Badge> : <Badge kind="warn">{num(left)} left</Badge>)}
        </div>
      ) : (
        <p className="oc-sub m-0">
          No monthly pledge yet{pledge && !pledge.active ? ' (stopped)' : ''}. Add one to track whether they clear each month ({currency}).
        </p>
      )}
    </Card>
  );
};

/* ── Record BENMP ───────────────────────────────────────────── */

export const RecordBenmpSheet: React.FC<{ open: boolean; onClose: () => void; onSaved: (p: BenmpPayment, member: Member, newPledge: boolean) => void; memberId?: string }> = ({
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
  const [pledgeAmt, setPledgeAmt] = useState(0);
  const [pledgeStart, setPledgeStart] = useState(ym(new Date()));
  const [pledgeOpen, setPledgeOpen] = useState(false);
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
  const pledge = chosen ? BenmpService.pledgeFor(activeTenantId, chosen.id) : null;
  const livePledge = pledge?.active ? pledge : null;
  // A member who has never paid BENMP and has no pledge: set their monthly pledge in the same step.
  const firstTime = !!chosen && !livePledge && BenmpService.forMember(activeTenantId, chosen.id).length === 0;
  const payMonth = date.slice(0, 7);
  const paidBefore = chosen ? BenmpService.paidIn(activeTenantId, chosen.id, payMonth) : 0;
  const pledgeNow = livePledge ? livePledge.monthlyAmount : firstTime ? pledgeAmt : 0;
  const after = paidBefore + (amount || 0);
  const save = () => {
    try {
      if (firstTime && !(pledgeAmt > 0)) throw new Error(`Enter how much ${firstName(chosen!.fullName)} pledges each month.`);
      const p = BenmpService.record({ tenantId: activeTenantId, memberId: picked, amount, paidOn: date, paymentMethod: method, note, recordedBy: user?.id ?? null });
      if (firstTime) BenmpService.setPledge({ tenantId: activeTenantId, memberId: picked, monthlyAmount: pledgeAmt, startsOn: pledgeStart, recordedBy: user?.id ?? null });
      onSaved(p, chosen!, firstTime);
      setPicked(memberId ?? '');
      setQ('');
      setAmount(0);
      setNote('');
      setPledgeAmt(0);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <>
    <MobileSheet open={open && !pledgeOpen} onClose={onClose} title="Record BENMP" subtitle="Search the member, then the date and amount paid">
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
        {chosen && livePledge && (
          <div className="flex items-center gap-3 px-3.5 py-3 rounded-2xl bg-[#F6F7F3]">
            <HandCoins className="w-5 h-5 text-church-pos shrink-0" />
            <span className="flex-1 min-w-0 flex flex-col">
              <span className="text-sm font-semibold">Pledges {num(livePledge.monthlyAmount)} a month</span>
              <span className="oc-sub">
                {ymLabel(payMonth)} · {num(paidBefore)} paid · {paidBefore >= livePledge.monthlyAmount ? 'cleared' : `${num(livePledge.monthlyAmount - paidBefore)} left`}
              </span>
            </span>
            <button type="button" onClick={() => setPledgeOpen(true)} className="text-sm font-semibold text-church-pos">
              Change
            </button>
          </div>
        )}
        {chosen && !livePledge && !firstTime && (
          <div className="flex items-center gap-3 px-3.5 py-3 rounded-2xl bg-[#F6F7F3]">
            <HandCoins className="w-5 h-5 text-church-muted shrink-0" />
            <span className="flex-1 text-sm">No monthly pledge on record.</span>
            <button type="button" onClick={() => setPledgeOpen(true)} className="text-sm font-semibold text-church-pos">
              Add pledge
            </button>
          </div>
        )}
        {firstTime && (
          <div className="flex flex-col gap-3 p-3.5 rounded-[18px] bg-[#F3F9EC] border border-[#D7EBC2]">
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-5 h-5 text-church-pos shrink-0" />
              <span className="flex-1 flex flex-col">
                <span className="text-[15px] font-bold">New BENMP partner</span>
                <span className="oc-sub">{firstName(chosen!.fullName)} hasn’t paid BENMP before. How much do they pledge each month?</span>
              </span>
            </div>
            <HeroAmountInput label="Monthly pledge" currency={currency} value={pledgeAmt} onChange={setPledgeAmt} required />
            <SelectInput label="Pledge starts" value={pledgeStart} onChange={setPledgeStart} options={startOptions()} />
          </div>
        )}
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
        {chosen && pledgeNow > 0 && amount > 0 && (
          <span className="oc-sub text-[13px]">
            {after >= pledgeNow
              ? `Pays ${num(Math.min(after, pledgeNow))} of ${num(pledgeNow)} · ${MONTHS[Number(payMonth.slice(5)) - 1]} will show as cleared.`
              : `${num(after)} of ${num(pledgeNow)} · ${num(pledgeNow - after)} still to come for ${MONTHS[Number(payMonth.slice(5)) - 1]}.`}
          </span>
        )}
        <TextInput label="Note (optional)" value={note} onChange={setNote} placeholder="e.g. January in advance, bank slip no." />
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button
          type="button"
          disabled={!picked || !(amount > 0) || (firstTime && !(pledgeAmt > 0))}
          onClick={save}
          className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50"
        >
          <Check className="w-5 h-5" /> {firstTime ? 'Save partner & payment' : 'Save BENMP payment'}
        </button>
      </div>
    </MobileSheet>
    {open && pledgeOpen && chosen && (
      <PledgeSheet open memberId={chosen.id} onClose={() => setPledgeOpen(false)} onSaved={() => setPledgeOpen(false)} />
    )}
    </>
  );
};

/** A member's BENMP history — Tele Pastoring and the church Administrator see it. */
/* ── One BENMP payment: details → edit → or delete with a reason ── */

export const BenmpPaymentSheet: React.FC<{ paymentId: string | null; onClose: () => void; onDone: (text: string, sub?: string) => void }> = ({
  paymentId,
  onClose,
  onDone,
}) => {
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const canEdit = ['ADMIN', 'PLATFORM_ADMIN', 'TELE_HOD'].includes(String(user?.role || ''));
  const payment = paymentId ? BenmpService.list(activeTenantId).find((p) => p.id === paymentId) ?? null : null;
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const users = PlatformService.getUsersForTenant(activeTenantId);
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [memberId, setMemberId] = useState('');
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState('Cash');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (payment && loadedFor !== payment.id) {
    setLoadedFor(payment.id);
    setMode('view');
    setMemberId(payment.memberId);
    setDate(payment.paidOn);
    setAmount(payment.amount);
    setMethod(payment.paymentMethod || 'Cash');
    setNote(payment.note || '');
    setReason('');
    setError('');
  }
  if (!payment) return null;
  const member = members.find((m) => m.id === payment.memberId);
  const name = member?.fullName ?? 'Member';
  const who = (id?: string | null) => users.find((u) => u.id === id)?.fullName ?? '';
  const monthOf = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const head = (
    <div className="flex items-center gap-3">
      <Avatar name={name} size={44} />
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="text-base font-semibold truncate">{name}</span>
        <span className="oc-sub">BENMP · banked separately</span>
      </span>
      {mode !== 'edit' && <span className="font-display text-xl font-bold text-church-pos whitespace-nowrap">{num(payment.amount)}</span>}
    </div>
  );

  if (mode === 'delete') {
    return (
      <MobileSheet open onClose={onClose} title="Delete this payment?" subtitle={`${name} · ${num(payment.amount)} · ${fmtDay(payment.paidOn)}`}>
        <div className="flex flex-col gap-4">
          {head}
          <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#FDECEA] text-[#8F1D14] text-sm leading-snug">
            It will be removed from {name.split(' ')[0]}’s BENMP history and the totals. This can’t be undone.
          </p>
          <TextAreaInput label="Reason" value={reason} onChange={setReason} placeholder="e.g. Recorded twice by mistake" rows={2} />
          <button
            type="button"
            disabled={busy || !reason.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await BenmpService.deletePayment(activeTenantId, payment.id);
                onDone('BENMP payment deleted', `${name} · ${num(payment.amount)} · ${fmtDay(payment.paidOn)}. Reason: ${reason.trim()}`);
              } finally {
                setBusy(false);
              }
            }}
            className="oc-press h-14 rounded-2xl bg-church-neg text-white font-bold text-base inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Trash2 className="w-5 h-5" /> {busy ? 'Deleting…' : 'Delete payment'}
          </button>
          <button type="button" onClick={() => setMode('view')} className="self-center text-[15px] font-semibold text-church-muted">
            Keep it
          </button>
        </div>
      </MobileSheet>
    );
  }

  if (mode === 'edit') {
    const movesMonth = date.slice(0, 7) !== payment.paidOn.slice(0, 7);
    return (
      <MobileSheet open onClose={onClose} title="Edit payment" subtitle="Fix anything that was entered wrong">
        <div className="flex flex-col gap-4">
          {head}
          <SelectInput
            label="Member"
            value={memberId}
            onChange={setMemberId}
            options={[...members].sort((x, y) => x.fullName.localeCompare(y.fullName)).map((m) => ({ value: m.id, label: m.fullName }))}
          />
          <DateInput label="Date paid" value={date} onChange={setDate} required />
          {date !== payment.paidOn && <span className="oc-sub -mt-2 text-xs">Was {fmtDay(payment.paidOn)}</span>}
          <HeroAmountInput label="Amount paid" currency={currency} value={amount} onChange={setAmount} required />
          <div className="grid grid-cols-2 gap-3">
            <SelectInput label="Paid by" value={method} onChange={setMethod} options={['Mobile Money', 'Cash', 'Bank Transfer'].map((v) => ({ value: v, label: v }))} />
            <TextInput label="Note" value={note} onChange={setNote} placeholder="Optional" />
          </div>
          {movesMonth && /^\d{4}-\d{2}/.test(date) && (
            <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#FFF4E0] text-[#7A4500] text-sm leading-snug">
              This moves the payment to <b>{monthOf(date)}</b>. It will count toward that month’s pledge, not {MONTHS[Number(payment.paidOn.slice(5, 7)) - 1]}’s.
            </p>
          )}
          {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
          <button
            type="button"
            disabled={!(amount > 0) || !memberId}
            onClick={() => {
              setError('');
              try {
                const u = BenmpService.updatePayment({
                  tenantId: activeTenantId,
                  id: payment.id,
                  editedBy: user?.id ?? null,
                  changes: { memberId, paidOn: date, amount, paymentMethod: method, note },
                });
                onDone(
                  u.paidOn.slice(0, 7) !== payment.paidOn.slice(0, 7) ? `Payment updated · moved to ${MONTHS[Number(u.paidOn.slice(5, 7)) - 1]}` : 'Payment updated',
                  u.editNote && u.editNote !== 'Details corrected' ? `${u.editNote}. Pledges and totals are updated.` : 'Pledges and totals are updated.'
                );
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not save.');
              }
            }}
            className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50"
          >
            <Check className="w-5 h-5" /> Save changes
          </button>
        </div>
      </MobileSheet>
    );
  }

  const rows: [string, string][] = [
    ['Date paid', fmtDay(payment.paidOn)],
    ['Counts for', monthOf(payment.paidOn)],
    ['Paid by', payment.paymentMethod],
    ['Note', payment.note || '—'],
    ['Recorded by', [who(payment.recordedBy), payment.createdAt ? fmtDay(payment.createdAt.slice(0, 10), false) : ''].filter(Boolean).join(' · ') || '—'],
  ];
  return (
    <MobileSheet open onClose={onClose} title="BENMP payment" subtitle={name}>
      <div className="flex flex-col gap-4">
        {head}
        <div className="flex flex-col">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2.5 border-t border-church-line text-[15px]">
              <span className="text-church-muted">{k}</span>
              <span className="font-semibold text-right min-w-0 break-words">{v}</span>
            </div>
          ))}
        </div>
        {payment.editedAt && (
          <div className="flex gap-2.5 px-3.5 py-3 rounded-2xl bg-[#FFF4E0] text-[#7A4500]">
            <Pencil className="w-[18px] h-[18px] shrink-0 mt-0.5" />
            <span className="flex flex-col gap-0.5 text-sm">
              <b>
                Edited{who(payment.editedBy) ? ` by ${who(payment.editedBy)}` : ''} · {fmtDay(payment.editedAt.slice(0, 10))}
              </b>
              {payment.editNote && <span>{payment.editNote}</span>}
            </span>
          </div>
        )}
        {canEdit ? (
          <>
            <button type="button" onClick={() => setMode('edit')} className="oc-btn-primary w-full !h-14 !text-base">
              <Pencil className="w-5 h-5" /> Edit payment
            </button>
            <button
              type="button"
              onClick={() => setMode('delete')}
              className="oc-press h-[52px] rounded-2xl bg-[#FDECEA] text-church-neg font-bold text-base inline-flex items-center justify-center gap-2"
            >
              <Trash2 className="w-5 h-5" /> Delete payment
            </button>
            <span className="oc-sub text-center text-[13px]">Administration and the Tele Pastoring head can correct BENMP payments.</span>
          </>
        ) : (
          <span className="oc-sub text-center text-[13px]">Ask Administration or the Tele Pastoring head to correct this payment.</span>
        )}
      </div>
    </MobileSheet>
  );
};

/** A member's BENMP history. Tap a payment to see it, and (Administration / Tele Pastoring head) correct or delete it. */
export const BenmpHistoryCard: React.FC<{ memberId: string; limit?: number }> = ({ memberId, limit }) => {
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const [openId, setOpenId] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; sub?: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const list = BenmpService.forMember(activeTenantId, memberId);
  const shown = limit ? list.slice(0, limit) : list;
  const since = list.length ? new Date(`${list[list.length - 1].paidOn}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';
  return (
    <>
      {done && <Toast text={done.text} sub={done.sub} />}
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
                {list.length} payment{list.length === 1 ? '' : 's'} · tap one to see or edit
              </span>
            </div>
            <div>
              {shown.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setOpenId(p.id)}
                  className="w-full flex justify-between items-center gap-3 py-2.5 border-t border-church-line text-sm text-left"
                >
                  <span className="text-church-muted min-w-0 truncate">
                    {fmtDay(p.paidOn)}
                    {p.note ? ` · ${p.note}` : ''}
                    {p.editedAt && <span className="ml-1.5 px-1.5 py-0.5 rounded-lg bg-[#FFF4E0] text-[#7A4500] text-[11px] font-bold">Edited</span>}
                  </span>
                  <span className="flex items-center gap-1.5 font-display font-semibold tabular-nums">
                    {num(p.amount)}
                    <ChevronRight className="w-4 h-4 text-church-muted" />
                  </span>
                </button>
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
      <BenmpPaymentSheet
        paymentId={openId}
        onClose={() => setOpenId(null)}
        onDone={(text, sub) => {
          setOpenId(null);
          setDone({ text, sub });
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setDone(null), 6000);
        }}
      />
    </>
  );
};

/* ── BENMP: this month and partners ─────────────────────────── */

export const BenmpPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const [tab, setTab] = useState<'month' | 'partners'>('month');
  const nowYm = ym(new Date());
  const [month, setMonth] = useState(nowYm);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const { msg, flash } = useFlash();
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const memberOf = (id: string) => members.find((m) => m.id === id);
  const nameOf = (id: string) => memberOf(id)?.fullName ?? 'Member';
  const all = BenmpService.list(activeTenantId);
  const paidMonth = all.filter((p) => p.paidOn.startsWith(month));
  const year = all.filter((p) => p.paidOn.startsWith(month.slice(0, 4)));
  const status = BenmpService.monthStatus(activeTenantId, month);
  const pledged = status.reduce((t, r) => t + r.pledge.monthlyAmount, 0);
  const paidToPledges = status.reduce((t, r) => t + Math.min(r.paid, r.pledge.monthlyAmount), 0);
  const notCleared = status.filter((r) => !r.cleared);
  const clearedCount = status.length - notCleared.length;
  const pct = pledged > 0 ? Math.round((paidToPledges / pledged) * 100) : 0;
  const partners = BenmpService.partners(activeTenantId);
  const t = q.trim().toLowerCase();
  const monthName = MONTHS[Number(month.slice(5)) - 1];
  const monthChips = [-1, 0, 1].map((n) => addMonths(nowYm, n));
  const partnerRows = partners
    .filter((p) => !t || nameOf(p.memberId).toLowerCase().includes(t))
    .map((p) => {
      const paid = BenmpService.paidIn(activeTenantId, p.memberId, nowYm);
      const due = p.pledge && p.pledge.startsOn <= nowYm;
      return { ...p, paid, cleared: !!(due && paid >= p.pledge!.monthlyAmount), due };
    })
    .sort((a, b) => nameOf(a.memberId).localeCompare(nameOf(b.memberId)));
  const partnersPledged = partners.reduce((s, p) => s + (p.pledge?.monthlyAmount ?? 0), 0);
  const partnersDue = partnerRows.filter((p) => p.due);
  const thisMonthName = MONTHS[new Date().getMonth()];
  return (
    <>
      <BackRow label="More" onClick={() => navigate('/tele-pastoring/more')} />
      {msg && <Toast text={msg.text} sub={msg.sub} />}
      <PageHeader title="BENMP" subtitle="Each member’s monthly pledge, who has cleared this month, and every payment." />
      <div className="lg:max-w-[420px]">
        <Segment
          options={[
            { value: 'month', label: 'This month' },
            { value: 'partners', label: `Partners · ${partners.length}` },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === 'month' ? (
        <>
          <Chips items={monthChips.map((v) => ({ value: v, label: MONTHS[Number(v.slice(5)) - 1] }))} value={month} onChange={setMonth} />
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
            <div className="lg:col-span-2 flex flex-col gap-4 lg:order-last">
              <DarkCard
                eyebrow={`BENMP · ${monthName} · ${currency}`}
                title={pledged > 0 ? `${num(paidToPledges)} paid of ${num(pledged)} pledged` : `${num(BenmpService.total(paidMonth))} paid in ${monthName}`}
              >
                {pledged > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <div className="h-2 rounded-md bg-white/[0.12]">
                      <div className="h-2 rounded-md bg-church-lime" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-[13px] text-church-mist">
                      {pct}% cleared · {num(pledged - paidToPledges)} still to come
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-3 rounded-[14px] bg-white/[0.07]">
                    <span className="text-xs text-church-mist">Cleared</span>
                    <div className="oc-num text-xl text-church-lime">{status.length ? `${clearedCount} of ${status.length}` : '—'}</div>
                  </div>
                  <div className="p-3 rounded-[14px] bg-white/[0.07]">
                    <span className="text-xs text-church-mist">{month.slice(0, 4)}</span>
                    <div className="oc-num text-xl text-church-lime">{num(BenmpService.total(year))}</div>
                  </div>
                </div>
                <span className="text-[13px] leading-snug text-church-mist">BENMP is banked separately and isn’t added to church money.</span>
                <button type="button" onClick={() => setOpen(true)} className="oc-btn-primary self-start">
                  <Plus className="w-5 h-5" /> Record BENMP
                </button>
              </DarkCard>
            </div>
            <div className="lg:col-span-3 flex flex-col gap-4">
              {status.length === 0 ? (
                <Card>
                  <h2 className="oc-h2">Not cleared yet</h2>
                  <p className="oc-sub m-0">
                    No pledges yet. When you record a member’s first BENMP payment you’ll set their monthly pledge, and anyone short each month shows here.
                  </p>
                </Card>
              ) : (
                <Card>
                  <div className="flex justify-between items-baseline gap-3">
                    <h2 className="oc-h2">Not cleared yet</h2>
                    <span className="oc-sub">
                      {notCleared.length} of {status.length} · {monthName}
                    </span>
                  </div>
                  {notCleared.length === 0 ? (
                    <p className="oc-sub m-0">Everyone with a pledge has cleared {monthName}. 🎉</p>
                  ) : (
                    <div>
                      {notCleared.map((r) => {
                        const m = memberOf(r.memberId);
                        if (!m) return null;
                        return (
                          <div key={r.memberId} className="flex items-center gap-3 py-2.5 border-t border-church-line">
                            <button type="button" onClick={() => navigate(`/tele-pastoring/benmp/${m.id}`)} className="flex-1 min-w-0 flex items-center gap-3 text-left">
                              <Avatar name={m.fullName} />
                              <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                                <span className="text-[15px] font-semibold truncate">{m.fullName}</span>
                                <span className="oc-sub truncate">
                                  <span className="text-church-neg font-semibold">{num(r.left)} left</span> of {num(r.pledge.monthlyAmount)}
                                </span>
                              </span>
                            </button>
                            {m.phoneNumber && (
                              <RemindButton href={reminderLink(m, monthName, r.pledge.monthlyAmount, r.paid, r.left, currency)} name={firstName(m.fullName)} />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              )}
              <ListCard title={`Payments · ${monthName}`} aside={currency}>
                {paidMonth.length === 0 && <p className="oc-sub py-3">No BENMP recorded in {monthName} yet.</p>}
                {paidMonth.map((p) => (
                  <Row
                    key={p.id}
                    onClick={() => navigate(`/tele-pastoring/benmp/${p.memberId}`)}
                    lead={<Avatar name={nameOf(p.memberId)} />}
                    title={nameOf(p.memberId)}
                    sub={`${fmtDay(p.paidOn, false)} · ${p.paymentMethod}`}
                    trail={<span className="font-display font-bold text-[15px] tabular-nums">{num(p.amount)}</span>}
                  />
                ))}
              </ListCard>
            </div>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
          <div className="lg:col-span-2 flex flex-col gap-4 lg:order-last">
            <Card>
              <Stats
                items={[
                  { label: 'Partners', value: partners.length },
                  { label: 'Pledged / month', value: num(partnersPledged) },
                  { label: `Cleared · ${thisMonthName.slice(0, 3)}`, value: `${partnersDue.filter((p) => p.cleared).length} of ${partnersDue.length}`, color: '#116B43' },
                ]}
              />
            </Card>
          </div>
          <div className="lg:col-span-3 flex flex-col gap-4">
            <label className="flex items-center gap-2.5 h-[50px] px-4 rounded-2xl bg-white text-church-muted">
              <Search className="w-5 h-5 shrink-0" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search partners" aria-label="Search partners" className="flex-1 min-w-0 bg-transparent outline-none text-base text-church-text" />
            </label>
            <ListCard title="BENMP partners" aside={thisMonthName}>
              {partnerRows.length === 0 && <p className="oc-sub py-3">{t ? `No partner matches “${q}”.` : 'No one has paid BENMP yet.'}</p>}
              {partnerRows.map((p) => (
                <Row
                  key={p.memberId}
                  onClick={() => navigate(`/tele-pastoring/benmp/${p.memberId}`)}
                  lead={<Avatar name={nameOf(p.memberId)} />}
                  title={nameOf(p.memberId)}
                  sub={p.pledge ? `${num(p.pledge.monthlyAmount)} a month · ${num(p.total)} in all` : `No pledge · ${num(p.total)} in all`}
                  trail={!p.pledge ? <Badge>No pledge</Badge> : !p.due ? <Badge>Starts later</Badge> : p.cleared ? <Badge kind="ok">Cleared</Badge> : <Badge kind="warn">Not cleared</Badge>}
                />
              ))}
            </ListCard>
            <span className="oc-sub text-[13px] text-center">Only members who have paid BENMP show here.</span>
          </div>
        </div>
      )}
      <RecordBenmpSheet
        open={open}
        onClose={() => setOpen(false)}
        onSaved={(p, m, isNew) => {
          setOpen(false);
          const mName = MONTHS[Number(p.paidOn.slice(5, 7)) - 1];
          const pl = BenmpService.pledgeFor(activeTenantId, m.id);
          const cleared = pl?.active && BenmpService.paidIn(activeTenantId, m.id, p.paidOn.slice(0, 7)) >= pl.monthlyAmount;
          flash(
            `BENMP saved · ${m.fullName} · ${num(p.amount)}`,
            isNew ? `${firstName(m.fullName)} is now a BENMP partner.` : cleared ? `${mName} is now cleared for ${firstName(m.fullName)}.` : 'It’s on their BENMP history.'
          );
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
  const [pledgeOpen, setPledgeOpen] = useState(false);
  const { msg, flash } = useFlash();
  const member = AttendanceAndMemberService.getMembers(activeTenantId).find((m) => m.id === memberId);
  if (!member) return <Navigate to="/tele-pastoring/benmp" replace />;
  const first = firstName(member.fullName);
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
      <PledgeCard memberId={member.id} onChange={() => setPledgeOpen(true)} />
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
      {pledgeOpen && (
        <PledgeSheet
          open
          memberId={member.id}
          onClose={() => setPledgeOpen(false)}
          onSaved={(text) => {
            setPledgeOpen(false);
            flash('Pledge saved', text);
          }}
        />
      )}
    </>
  );
};

/* ── Tele Pastoring · one member: attendance, birthday and BENMP (as Administration sees) ── */

export const TeleMemberPage: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const { memberId } = useParams();
  const { activeTenantId } = useAuth();
  const [pledgeOpen, setPledgeOpen] = useState(false);
  const { msg, flash } = useFlash();
  const members = AttendanceAndMemberService.getMembers(activeTenantId);
  const member = members.find((m) => m.id === memberId);
  if (!member) return <Navigate to="/tele-pastoring/members" replace />;
  const services = AttendanceAndMemberService.getServices(activeTenantId);
  const att = AttendanceAndMemberService.getServiceAttendance(activeTenantId).filter((a) => a.memberId === member.id);
  const attended = new Set(att.map((a) => a.serviceId));
  const pct = services.length ? Math.round((attended.size / services.length) * 100) : 0;
  const reachouts = TelePastoringService.getReachouts(activeTenantId, member.id);
  const units = FellowshipService.getUnits(activeTenantId, FellowshipUnitType.BACENTA).concat(FellowshipService.getUnits(activeTenantId, FellowshipUnitType.CAMPUS));
  const unit = units.find((u) => u.id === (member.bacentaId || member.campusId))?.name;
  const sorted = [...services].sort((a, b) => b.serviceDate.localeCompare(a.serviceDate));
  return (
    <>
      <BackRow label="Members" onClick={() => navigate('/tele-pastoring/members')} />
      {msg && <Toast text={msg.text} sub={msg.sub} />}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-2 flex flex-col gap-4">
          <Card className="!gap-4">
            <div className="flex items-center gap-3.5">
              <Avatar name={member.fullName} size={56} />
              <span className="min-w-0 flex-1 flex flex-col gap-0.5">
                <span className="font-display text-2xl font-bold leading-tight">{member.fullName}</span>
                <span className="oc-sub">
                  {member.phoneNumber} · {member.residence}
                </span>
                {member.birthDay && member.birthMonth ? (
                  <span className="oc-sub">
                    🎂 Birthday · {member.birthDay} {MONTHS[member.birthMonth - 1]}
                  </span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <a href={`tel:${telOf(member.phoneNumber)}`} className="oc-btn !h-11 !px-2 !text-sm bg-church-canvas text-church-text no-underline">
                <Phone className="w-4 h-4" /> Call
              </a>
              <a href={`https://wa.me/${waOf(member.phoneNumber)}`} target="_blank" rel="noreferrer" className="oc-btn !h-11 !px-2 !text-sm bg-church-posSoft text-[#0E5A37] no-underline">
                <MessageCircle className="w-4 h-4" /> WhatsApp
              </a>
              <button type="button" onClick={() => navigate('/tele-pastoring/reachout')} className="oc-btn !h-11 !px-2 !text-sm bg-church-forest text-white">
                <Pencil className="w-4 h-4 text-church-lime" /> Note
              </button>
            </div>
            <div className="pt-3 border-t border-church-line">
              <Stats
                items={[
                  { label: 'Attendance', value: `${pct}%`, color: pct >= 75 ? '#116B43' : pct >= 50 ? '#A15C00' : '#B42318' },
                  { label: 'Services', value: `${attended.size} of ${services.length}` },
                  { label: unit ? 'Bacenta' : 'Area', value: unit ?? member.residence },
                ]}
              />
            </div>
          </Card>
          <PledgeCard memberId={member.id} onChange={() => setPledgeOpen(true)} />
          <BenmpHistoryCard memberId={member.id} limit={4} />
        </div>
        <div className="lg:col-span-3 flex flex-col gap-4">
          <section className="bg-white rounded-card px-4">
            <div className="pt-3.5 pb-1 flex items-baseline justify-between">
              <h2 className="oc-h2">Service history</h2>
              <span className="oc-sub">Newest first</span>
            </div>
            {sorted.length === 0 && <p className="oc-sub py-3">No services recorded yet.</p>}
            <div className="divide-y divide-church-line">
              {sorted.map((srv) => {
                const here = attended.has(srv.id);
                return (
                  <div key={srv.id} className="flex items-center gap-3 py-3">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${here ? 'bg-church-pos' : 'bg-church-border'}`} />
                    <span className="flex-1 min-w-0 flex flex-col">
                      <span className="text-[15px] font-semibold truncate">{srv.title}</span>
                      <span className="oc-sub">{fmtDay(srv.serviceDate)}</span>
                    </span>
                    {here ? <Badge kind="ok">Present</Badge> : <Badge kind="bad">Absent</Badge>}
                  </div>
                );
              })}
            </div>
          </section>
          <Card>
            <div className="flex justify-between items-baseline gap-3">
              <h2 className="oc-h2">Reach-out notes</h2>
              <span className="oc-sub">{reachouts.length}</span>
            </div>
            {reachouts.length === 0 ? (
              <p className="oc-sub m-0">No reach-out notes yet.</p>
            ) : (
              reachouts.map((r) => (
                <div key={r.id} className="py-2.5 border-t border-church-line flex flex-col gap-0.5">
                  <span className="flex justify-between gap-3 text-sm font-semibold">
                    <span>{r.mode.replace('_', ' ')}</span>
                    <span className="oc-sub">{fmtDay(r.reachoutDate.slice(0, 10))}</span>
                  </span>
                  {r.comment && <span className="oc-sub">{r.comment}</span>}
                </div>
              ))
            )}
          </Card>
        </div>
      </div>
      {pledgeOpen && (
        <PledgeSheet
          open
          memberId={member.id}
          onClose={() => setPledgeOpen(false)}
          onSaved={(text) => {
            setPledgeOpen(false);
            flash('Pledge saved', text);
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
