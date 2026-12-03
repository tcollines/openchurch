import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Baby, BookOpen, CalendarDays, Sparkles, ChevronLeft, Download, FileText, Filter, GraduationCap, HeartPulse, Home, Plane, Send, Users, Wallet } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { FinanceService, readStore } from '@/services/churchService';
import { UserRole } from '@/shared/enums';
import { DateInput, MobileSheet, SelectInput } from '@/components/ui/FormControls';
import { Avatar, Badge, Card, Chips, Segment } from '@/components/ui/kit';

/* Administration · financial report — pick Partnership, Tithe or Offertory, then a week, month or custom dates.
   Partnership is church money (by partner). Tithe and offertory are one total per service and are never spent. */

export type MoneyType = 'IE' | 'PARTNERSHIP' | 'TITHE' | 'OFFERTORY';
export type PeriodKind = 'WEEKLY' | 'MONTHLY' | 'CUSTOM';

const TYPES: { value: MoneyType; label: string; title: string; sub: string }[] = [
  { value: 'IE', label: 'Income & expenditure', title: 'Income & expenditure', sub: 'Partnership, contributions, bacentas, midweek & special services, other income · and expenses' },
  { value: 'PARTNERSHIP', label: 'Partnership', title: 'Partnership report', sub: 'By partner · pledges and one-time offerings' },
  { value: 'TITHE', label: 'Tithe', title: 'Tithe report', sub: 'One total per service' },
  { value: 'OFFERTORY', label: 'Offertory', title: 'Offertory report', sub: 'One total per service' },
];
const typeInfo = (t: MoneyType) => TYPES.find((x) => x.value === t) ?? TYPES[0];

const n = (v: number) => Math.round(v).toLocaleString('en-US');
const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
const fmtDay = (s: string, year = false) =>
  new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });

const monthOptions = () => {
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { value: iso(d), label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) };
  });
};
const weekOptions = () => {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  return Array.from({ length: 12 }, (_, i) => {
    const s = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * i);
    const e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6);
    return { value: iso(s), label: `${fmtDay(iso(s))} – ${fmtDay(iso(e), true)}${i === 0 ? ' · this week' : ''}` };
  });
};

/** The date range a week, month or custom choice covers. */
export const rangeFor = (period: PeriodKind, at: string, from?: string, to?: string) => {
  if (period === 'CUSTOM') {
    const a = from || at;
    const b = to || a;
    return a <= b ? { from: a, to: b } : { from: b, to: a };
  }
  const d = new Date(`${at}T00:00:00`);
  if (period === 'MONTHLY') return { from: iso(new Date(d.getFullYear(), d.getMonth(), 1)), to: iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)) };
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return { from: iso(s), to: iso(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6)) };
};

export type AdminReportQuery = { type: MoneyType; period: PeriodKind; at: string; from?: string; to?: string };
export const adminReportPath = (q: AdminReportQuery) => {
  const p = new URLSearchParams({ type: q.type, period: q.period, at: q.at });
  if (q.period === 'CUSTOM') {
    p.set('from', q.from || q.at);
    p.set('to', q.to || q.from || q.at);
  }
  return `/admin/finance/report?${p.toString()}`;
};

const TypeOption: React.FC<{ on: boolean; title: string; sub: string; onClick: () => void }> = ({ on, title, sub, onClick }) => (
  <button
    type="button"
    role="radio"
    aria-checked={on}
    onClick={onClick}
    className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left border-[1.5px] ${
      on ? 'bg-[#F1F9E6] border-church-lime' : 'bg-white border-church-line'
    }`}
  >
    <span className={`w-[22px] h-[22px] rounded-full shrink-0 box-border ${on ? 'border-[7px] border-church-forest' : 'border-[1.5px] border-[#C9CEC6]'}`} />
    <span className="flex-1 min-w-0 flex flex-col">
      <span className="text-[15px] font-semibold">{title}</span>
      <span className="oc-sub">{sub}</span>
    </span>
  </button>
);

/** What to report on (partnership, tithe or offertory) and the period. */
export const AdminReportOptions: React.FC<{
  initial?: Partial<AdminReportQuery>;
  cta?: string;
  onGenerate: (q: AdminReportQuery) => void;
}> = ({ initial, cta = 'Generate report', onGenerate }) => {
  const months = useMemo(monthOptions, []);
  const weeks = useMemo(weekOptions, []);
  const [type, setType] = useState<MoneyType>(initial?.type ?? 'IE');
  const [period, setPeriod] = useState<PeriodKind>(initial?.period ?? 'MONTHLY');
  const [at, setAt] = useState(initial?.at || (initial?.period === 'WEEKLY' ? weeks[0].value : months[0].value));
  const today = iso(new Date());
  const [from, setFrom] = useState(initial?.from || months[0].value);
  const [to, setTo] = useState(initial?.to || today);
  const opts = period === 'WEEKLY' ? weeks : months;
  const atValid = opts.some((o) => o.value === at) ? at : opts[0].value;
  const customBad = period === 'CUSTOM' && (!from || !to || from > to);
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Report on" className="flex flex-col gap-2">
        <span className="oc-label">Report on</span>
        {TYPES.map((t) => (
          <TypeOption key={t.value} on={type === t.value} title={t.label} sub={t.sub} onClick={() => setType(t.value)} />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <span className="oc-label">Period</span>
        <Segment
          options={[
            { value: 'WEEKLY', label: 'Weekly' },
            { value: 'MONTHLY', label: 'Monthly' },
            { value: 'CUSTOM', label: 'Custom' },
          ]}
          value={period}
          onChange={(v) => {
            setPeriod(v as PeriodKind);
            if (v === 'WEEKLY') setAt(weeks[0].value);
            if (v === 'MONTHLY') setAt(months[0].value);
          }}
        />
      </div>
      {period === 'CUSTOM' ? (
        <div className="grid grid-cols-2 gap-3">
          <DateInput label="From" value={from} onChange={setFrom} />
          <DateInput label="To" value={to} onChange={setTo} error={from && to && from > to ? 'Pick a date after “From”.' : undefined} />
        </div>
      ) : (
        <SelectInput label={period === 'MONTHLY' ? 'Month' : 'Week'} value={atValid} onChange={setAt} options={opts} />
      )}
      <button
        type="button"
        disabled={customBad}
        onClick={() => onGenerate({ type, period, at: period === 'CUSTOM' ? from : atValid, from, to })}
        className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50"
      >
        <FileText className="w-5 h-5" /> {cta}
      </button>
    </div>
  );
};

/** Sheet opened from Administration → Finance. */
export const AdminReportSheet: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const navigate = useNavigate();
  return (
    <MobileSheet open={open} onClose={onClose} title="Financial report" subtitle="Pick what to report on, then the period">
      <AdminReportOptions
        onGenerate={(q) => {
          onClose();
          navigate(adminReportPath(q));
        }}
      />
    </MobileSheet>
  );
};

const Sec: React.FC<{ title: string; aside?: string }> = ({ title, aside }) => (
  <div className="flex justify-between items-baseline pt-1.5">
    <span className="text-[13px] font-bold tracking-[0.04em] uppercase text-church-muted">{title}</span>
    {aside && <span className="oc-sub">{aside}</span>}
  </div>
);
const Line: React.FC<{ l: string; r: string; strong?: boolean; tone?: string }> = ({ l, r, strong, tone }) => (
  <div className="flex justify-between gap-3 py-2.5 border-t border-church-line text-sm">
    <span className={strong ? 'font-semibold text-church-text' : 'text-church-muted'}>{l}</span>
    <span className={`font-display tabular-nums whitespace-nowrap ${strong ? 'text-base font-bold' : 'font-semibold'} ${tone ?? ''}`}>{r}</span>
  </div>
);

type Report = ReturnType<typeof FinanceService.buildCategoryReport>;
const isWholeMonth = (r: { from: string; to: string }) => {
  const d = new Date(`${r.from}T00:00:00`);
  return d.getDate() === 1 && r.to === iso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};
const periodBadge = (p: PeriodKind) => (p === 'MONTHLY' ? 'Monthly' : p === 'WEEKLY' ? 'Weekly' : 'Custom');
const periodText = (r: Report, p: PeriodKind) =>
  p === 'MONTHLY' ? new Date(`${r.from}T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : `${fmtDay(r.from)} – ${fmtDay(r.to, true)}`;

/** Lines shared by the screen, the PDF and the share text. */
const reportLines = (r: Report, currency: string) => {
  const label = typeInfo(r.type).label;
  if (r.type === 'PARTNERSHIP') {
    const lines: [string, string][] = [
      ...r.partners.map((p): [string, string] => [`${p.name} · ${p.oneTime ? 'One-time' : 'Pledge'}${p.count > 1 ? ` · ${p.count} gifts` : ''}`, n(p.amount)]),
    ];
    return { label, lines, total: `Total partnership received (${currency})` };
  }
  return {
    label,
    lines: r.services.map((s): [string, string] => [`${fmtDay(s.date)} · ${s.title}`, n(s.amount)]),
    total: `Total ${label.toLowerCase()} (${currency})`,
  };
};

const printHtml = (r: Report, p: PeriodKind, church: string, preparedBy: string, reviewer: string, currency: string) => {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
  const row = (l: string, rr: string, cls = '') => `<tr class="${cls}"><td>${esc(l)}</td><td class="n">${rr}</td></tr>`;
  const info = typeInfo(r.type);
  const { lines, total } = reportLines(r, currency);
  const main = `<h3>${r.type === 'PARTNERSHIP' ? 'Received · by partner' : 'By service'}</h3><table>${
    lines.map(([l, v]) => row(l, v)).join('') || row('Nothing recorded in this period', '0')
  }${row(total, n(r.total), 'tot')}</table>`;
  const extra =
    r.type === 'PARTNERSHIP'
      ? `<h3>How it came in</h3><table>${row('Pledge payments', n(r.pledgeTotal))}${row('One-time offerings', n(r.oneTimeTotal))}${Object.entries(r.byMethod)
          .map(([m, v]) => row(m, n(v)))
          .join('')}</table>${
          isWholeMonth(r)
            ? `<h3>Pledges this month</h3><table>${row('Pledged', n(r.pledged))}${row('Given', n(r.pledgeTotal))}${row('Still to give', n(Math.max(0, r.pledged - r.pledgeTotal)), 'tot')}</table>`
            : ''
        }`
      : `<h3>At a glance</h3><table>${r.highest ? row('Highest service', `${esc(fmtDay(r.highest.date))} · ${n(r.highest.amount)}`) : ''}${row('Sundays', n(r.sundays))}${row('Midweek', n(r.midweek))}${
          r.special ? row('Special services', n(r.special)) : ''
        }</table><p class="muted">${info.label} is recorded as one total per service. Sunday’s is recorded only; midweek and special services’ goes to the church pool.</p>`;
  const cells =
    r.type === 'PARTNERSHIP'
      ? [['Received', n(r.total)], ['Partners', String(r.partners.length)], ['One-time', n(r.oneTimeTotal)]]
      : [['Recorded', n(r.total)], ['Services', String(r.services.length)], ['Per service', n(r.services.length ? r.total / r.services.length : 0)]];
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(info.title)} · ${esc(periodText(r, p))}</title>
<style>body{font:14px/1.45 system-ui,sans-serif;color:#18231C;margin:32px;max-width:720px}h1{font-size:22px;margin:0}h3{font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:#5D665F;margin:22px 0 6px}
table{width:100%;border-collapse:collapse}td{padding:7px 0;border-top:1px solid #E6E8E3}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}tr.tot td{font-weight:700}
.sum{display:flex;flex-wrap:wrap;gap:16px 24px;margin:16px 0;padding:14px 16px;border-radius:12px;background:#12251A;color:#fff}.sum div{flex:1;min-width:120px}.sum b{display:block;font-size:20px;color:#C9F08A}.sum span{font-size:12px;color:#A9B8AC}
.sig{display:flex;gap:24px;margin-top:36px}.sig div{flex:1;border-top:1px solid #999;padding-top:6px;font-size:12px}.muted{color:#5D665F;font-size:12px}</style></head>
<body><h1>${esc(info.title)}</h1><div class="muted">${esc(church)} · ${periodBadge(p)} · ${esc(fmtDay(r.from, true))} – ${esc(fmtDay(r.to, true))} · ${currency}</div>
<div class="sum">${cells.map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join('')}</div>
${main}${extra}
<div class="sig"><div>Prepared by<br><b>${esc(preparedBy)} · Finance</b></div><div>Reviewed by<br><b>${esc(reviewer)} · Administration</b></div></div>
<p class="muted">Generated ${new Date().toLocaleString('en-GB')} · Open Church</p>
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`;
};

type Ie = ReturnType<typeof FinanceService.buildIncomeExpenditure>;
const DEPT_ICON: Record<string, [React.ElementType, string]> = {
  BACENTA: [Home, 'bg-[#E3F1D4] text-[#2F5D10]'],
  FINANCE: [Wallet, 'bg-[#FCEFD9] text-[#7A4300]'],
  CAMPUSES: [GraduationCap, 'bg-[#E4E6F7] text-[#33397F]'],
  CHILDRENS_CHURCH: [Baby, 'bg-[#F7DEDF] text-[#8A2B33]'],
  AIRPORT_STARS: [Plane, 'bg-[#DDEBF7] text-[#1D4E7A]'],
  TELE_PASTORING: [HeartPulse, 'bg-[#ECE3F6] text-[#55307F]'],
  DISCIPLESHIP: [BookOpen, 'bg-[#ECE3F6] text-[#55307F]'],
};
const IeRow: React.FC<{ lead: React.ReactNode; title: string; sub: React.ReactNode; amount: string; neg?: boolean }> = ({ lead, title, sub, amount, neg }) => (
  <div className="flex items-center gap-2.5 py-2.5 border-t border-church-line">
    {lead}
    <span className="flex-1 min-w-0 flex flex-col gap-0.5">
      <span className="text-sm font-semibold">{title}</span>
      <span className="oc-sub text-xs flex items-center gap-1.5 flex-wrap">{sub}</span>
    </span>
    <span className={`font-display font-bold text-sm tabular-nums whitespace-nowrap ${neg ? 'text-church-neg' : ''}`}>{amount}</span>
  </div>
);
const SmallTile: React.FC<{ icon: React.ElementType; cls: string }> = ({ icon: I, cls }) => (
  <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${cls}`}>
    <I className="w-[18px] h-[18px]" />
  </span>
);

const IeBody: React.FC<{ ie: Ie; currency: string }> = ({ ie, currency }) => (
  <>
    <div>
      <Sec title="Income · partnership" aside={n(ie.partnershipIn)} />
      {ie.partners.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No partnership received in this period.</p>}
      {ie.partners.map((p) => (
        <IeRow key={p.key} lead={<Avatar name={p.name} size={32} />} title={p.name} sub={`${p.oneTime ? 'One-time' : 'Pledge'} · ${fmtDay(p.lastDate)}${p.count > 1 ? ` · ${p.count} gifts` : ''}`} amount={n(p.amount)} />
      ))}
    </div>
    <div>
      <Sec title="Income · department contributions" aside={n(ie.deptIn)} />
      {ie.departments.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No department contributions in this period.</p>}
      {ie.departments.map((d) => {
        const [I, cls] = DEPT_ICON[d.code] ?? [Users, 'bg-[#F2F3EF] text-church-text'];
        return <IeRow key={d.key} lead={<SmallTile icon={I} cls={cls} />} title={d.name} sub={`Team contributions${d.count > 1 ? ` · ${d.count} gifts` : ''}`} amount={n(d.amount)} />;
      })}
    </div>
    <div>
      <Sec title="Income · bacentas" aside={n(ie.bacentaIn)} />
      {ie.units.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No bacenta money confirmed in this period.</p>}
      {ie.units.map((u) => (
        <IeRow key={u.key} lead={<SmallTile icon={Home} cls="bg-[#E3F1D4] text-[#2F5D10]" />} title={u.name} sub={`Confirmed by Finance · ${fmtDay(u.lastDate)}${u.count > 1 ? ` · ${u.count} remittances` : ''}`} amount={n(u.amount)} />
      ))}
    </div>
    <div>
      <Sec title="Income · midweek & special services" aside={n(ie.poolServiceIn)} />
      {ie.poolServices.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No midweek or special service collections in this period.</p>}
      {ie.poolServices.map((sv) => (
        <IeRow
          key={sv.key}
          lead={<SmallTile icon={CalendarDays} cls="bg-[#F2F3EF] text-church-text" />}
          title={sv.title}
          sub={`${fmtDay(sv.date)} · offertory ${n(sv.offertory)} · tithe ${n(sv.tithe)}`}
          amount={n(sv.amount)}
        />
      ))}
    </div>
    <div>
      <Sec title="Income · other income" aside={n(ie.otherIn)} />
      {ie.otherIncome.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No other income in this period.</p>}
      {ie.otherIncome.map((o) => (
        <IeRow
          key={o.tx.id}
          lead={<SmallTile icon={Sparkles} cls="bg-[#FCEFD9] text-[#7A4300]" />}
          title={o.purpose}
          sub={`${o.source} · ${fmtDay(o.tx.transactionDate)}${o.from ? ` · from ${o.from}` : ''}`}
          amount={n(o.amount)}
        />
      ))}
      <Line l="Total income" r={n(ie.income)} strong tone="text-church-pos" />
    </div>
    <div>
      <Sec title="Expenses" aside={n(ie.spent)} />
      {ie.expenses.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No expenses in this period.</p>}
      {ie.expenses.map((e) => (
        <IeRow
          key={e.tx.id}
          lead={null}
          title={e.tx.description}
          sub={
            <>
              <span>
                {e.department ? `${e.department} · ` : ''}
                {fmtDay(e.tx.transactionDate)}
              </span>
              <Badge kind={e.status.kind}>{e.status.label}</Badge>
            </>
          }
          amount={`−${n(e.tx.amount)}`}
          neg
        />
      ))}
      <Line l="Total expenses" r={n(ie.spent)} strong tone="text-church-neg" />
    </div>
    <div className="flex justify-between items-baseline gap-3 px-4 py-3.5 rounded-2xl bg-[#F1F9E6]">
      <span className="text-[15px] font-bold">Income − expenses</span>
      <span className={`font-display text-xl font-bold tabular-nums ${ie.balance < 0 ? 'text-church-neg' : 'text-church-pos'}`}>
        {ie.balance < 0 ? '−' : ''}
        {n(Math.abs(ie.balance))}
      </span>
    </div>
    <span className="text-[13px] leading-snug text-church-muted">Sunday tithe and offertory aren’t included — pick them on their own above. Figures in {currency}.</span>
  </>
);

const printIeHtml = (ie: Ie, p: PeriodKind, church: string, preparedBy: string, reviewer: string, currency: string) => {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
  const row = (l: string, rr: string, cls = '') => `<tr class="${cls}"><td>${esc(l)}</td><td class="n">${rr}</td></tr>`;
  const sec = (h: string, rows: string, empty: string, tot?: [string, number]) =>
    `<h3>${esc(h)}</h3><table>${rows || row(empty, '0')}${tot ? row(tot[0], n(tot[1]), 'tot') : ''}</table>`;
  const label = new Date(`${ie.from}T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  return `<!doctype html><html><head><meta charset="utf-8"><title>Income &amp; expenditure · ${esc(p === 'MONTHLY' ? label : `${fmtDay(ie.from)} – ${fmtDay(ie.to, true)}`)}</title>
<style>body{font:14px/1.45 system-ui,sans-serif;color:#18231C;margin:32px;max-width:720px}h1{font-size:22px;margin:0}h3{font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:#5D665F;margin:22px 0 6px}
table{width:100%;border-collapse:collapse}td{padding:7px 0;border-top:1px solid #E6E8E3}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}tr.tot td{font-weight:700}
.sum{display:flex;flex-wrap:wrap;gap:16px 24px;margin:16px 0;padding:14px 16px;border-radius:12px;background:#12251A;color:#fff}.sum div{flex:1;min-width:120px}.sum b{display:block;font-size:20px;color:#C9F08A}.sum span{font-size:12px;color:#A9B8AC}
.bal{display:flex;justify-content:space-between;margin-top:16px;padding:12px 14px;border-radius:12px;background:#F1F9E6;font-weight:700}
.sig{display:flex;gap:24px;margin-top:36px}.sig div{flex:1;border-top:1px solid #999;padding-top:6px;font-size:12px}.muted{color:#5D665F;font-size:12px}</style></head>
<body><h1>Income &amp; expenditure</h1><div class="muted">${esc(church)} · ${periodBadge(p)} · ${esc(fmtDay(ie.from, true))} – ${esc(fmtDay(ie.to, true))} · ${currency}</div>
<div class="sum"><div><span>Income</span><b>${n(ie.income)}</b></div><div><span>Expenses</span><b style="color:#fff">${n(ie.spent)}</b></div><div><span>Balance</span><b>${n(ie.balance)}</b></div></div>
${sec('Income · partnership', ie.partners.map((x) => row(`${x.name} · ${x.oneTime ? 'One-time' : 'Pledge'}`, n(x.amount))).join(''), 'No partnership received', ['Total partnership', ie.partnershipIn])}
${sec('Income · department contributions', ie.departments.map((d) => row(d.name, n(d.amount))).join(''), 'No department contributions', ['Total department contributions', ie.deptIn])}
${sec('Income · bacentas', ie.units.map((u) => row(u.name, n(u.amount))).join(''), 'No bacenta money confirmed', ['Total bacentas', ie.bacentaIn])}
${sec('Income · midweek & special services', ie.poolServices.map((sv) => row(`${fmtDay(sv.date)} · ${sv.title}`, n(sv.amount))).join(''), 'No midweek or special service collections', ['Total midweek & special services', ie.poolServiceIn])}
${sec('Income · other income', ie.otherIncome.map((o) => row(`${fmtDay(o.tx.transactionDate)} · ${o.purpose} · ${o.source}`, n(o.amount))).join(''), 'No other income', ['Total other income', ie.otherIn])}
<table>${row('Total income', n(ie.income), 'tot')}</table>
${sec('Expenses', ie.expenses.map((e) => row(`${fmtDay(e.tx.transactionDate)} · ${e.tx.description}${e.department ? ` · ${e.department}` : ''} [${e.status.label}]`, `−${n(e.tx.amount)}`)).join(''), 'No expenses', ['Total expenses', ie.spent])}
<div class="bal"><span>Income − expenses</span><span>${n(ie.balance)}</span></div>
<p class="muted">Sunday tithe and offertory aren’t included.</p>
<div class="sig"><div>Prepared by<br><b>${esc(preparedBy)} · Finance</b></div><div>Reviewed by<br><b>${esc(reviewer)} · Administration</b></div></div>
<p class="muted">Generated ${new Date().toLocaleString('en-GB')} · Open Church</p>
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`;
};

export const AdminFinanceReportView: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const rawType = params.get('type');
  const type: MoneyType = rawType === 'TITHE' || rawType === 'OFFERTORY' || rawType === 'PARTNERSHIP' ? rawType : 'IE';
  const rawPeriod = params.get('period');
  const period: PeriodKind = rawPeriod === 'WEEKLY' || rawPeriod === 'CUSTOM' ? rawPeriod : 'MONTHLY';
  const at = params.get('at') || iso(new Date());
  const qFrom = params.get('from') || undefined;
  const qTo = params.get('to') || undefined;
  const range = rangeFor(period, at, qFrom, qTo);
  const [changeOpen, setChangeOpen] = useState(false);
  const [note, setNote] = useState('');

  const r = FinanceService.buildCategoryReport(activeTenantId, type === 'IE' ? 'PARTNERSHIP' : type, range.from, range.to);
  const ie = type === 'IE' ? FinanceService.buildIncomeExpenditure(activeTenantId, range.from, range.to) : null;
  const info = typeInfo(type);
  const db = readStore();
  const church = tenant?.name || 'Our church';
  const reviewer = db.users.find((u) => u.tenantId === activeTenantId && u.role === UserRole.ADMIN)?.fullName || 'Church Administrator';
  const preparedBy = db.users.find((u) => u.tenantId === activeTenantId && u.role === UserRole.FINANCE_HOD)?.fullName || 'Finance';
  const query: AdminReportQuery = { type, period, at, from: range.from, to: range.to };

  const go = (q: AdminReportQuery) => {
    setChangeOpen(false);
    navigate(adminReportPath(q), { replace: true });
  };
  const download = () => {
    const w = window.open('', '_blank');
    if (!w) {
      setNote('Allow pop-ups to save the report as a PDF.');
      return;
    }
    w.document.open();
    w.document.write(ie ? printIeHtml(ie, period, church, preparedBy, reviewer, currency) : printHtml(r, period, church, preparedBy, reviewer, currency));
    w.document.close();
  };
  const { lines, total } = reportLines(r, currency);
  const summary = (
    ie
      ? [
          `${church} · Income & expenditure`,
          `${periodText(r, period)} · ${currency}`,
          `Partnership: ${n(ie.partnershipIn)}`,
          `Department contributions: ${n(ie.deptIn)}`,
          `Bacentas: ${n(ie.bacentaIn)}`,
          `Midweek & special services: ${n(ie.poolServiceIn)}`,
          `Other income: ${n(ie.otherIn)}`,
          `Total income: ${n(ie.income)}`,
          `Expenses: ${n(ie.spent)}`,
          `Income − expenses: ${n(ie.balance)}`,
        ]
      : [`${church} · ${info.title}`, `${periodText(r, period)} · ${currency}`, ...lines.map(([l, v]) => `${l}: ${v}`), `${total}: ${n(r.total)}`]
  ).join('\n');
  const share = async () => {
    const nav = navigator as Navigator & { share?: (d: { title: string; text: string }) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title: info.title, text: summary });
        return;
      } catch {
        /* cancelled */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(summary)}`, '_blank');
  };

  const cells: [string, string, boolean][] = ie
    ? [
        ['Income', n(ie.income), true],
        ['Expenses', n(ie.spent), false],
        ['Balance', n(ie.balance), true],
      ]
    : type === 'PARTNERSHIP'
      ? [
          ['Received', n(r.total), true],
          ['Partners', String(r.partners.length), false],
          ['One-time', n(r.oneTimeTotal), false],
        ]
      : [
          ['Recorded', n(r.total), true],
          ['Services', String(r.services.length), false],
          ['Per service', n(r.services.length ? r.total / r.services.length : 0), false],
        ];

  const report = (
    <Card className="!gap-4 lg:!p-7">
      <div className="flex items-center gap-3">
        <img src="/logo.jpg" alt="" className="w-11 h-11 rounded-full object-cover" />
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="font-display text-lg font-bold leading-tight">{info.title}</span>
          <span className="oc-sub truncate">{church}</span>
        </span>
        <Badge kind="ink">{periodBadge(period)}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 p-3 rounded-2xl bg-[#F6F7F3] text-[13px]">
        <span className="flex flex-col">
          <span className="oc-sub text-xs">Period</span>
          <span className="font-semibold">
            {fmtDay(r.from)} – {fmtDay(r.to, true)}
          </span>
        </span>
        <span className="flex flex-col min-w-0">
          <span className="oc-sub text-xs">Prepared for</span>
          <span className="font-semibold truncate">{reviewer} · Administration</span>
        </span>
      </div>
      <section className="bg-church-forest text-[#EEF5E9] rounded-[20px] p-4 flex flex-col gap-2.5">
        <span className="text-[13px] font-semibold text-church-lime">
          {type === 'IE' ? 'Income & expenditure' : type === 'PARTNERSHIP' ? 'Partnership · church money' : `${info.label} · service totals`} · {currency}
        </span>
        <div className="grid grid-cols-3 gap-2">
          {cells.map(([l, v, a]) => (
            <span key={l} className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs text-church-mist">{l}</span>
              <span className={`oc-num text-lg truncate ${a ? 'text-church-lime' : 'text-white'}`}>{v}</span>
            </span>
          ))}
        </div>
      </section>

      {ie ? (
        <IeBody ie={ie} currency={currency} />
      ) : type === 'PARTNERSHIP' ? (
        <>
          <div>
            <Sec title="Received · by partner" aside={currency} />
            {r.partners.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No partnership received in this period.</p>}
            {r.partners.map((p) => (
              <div key={p.key} className="flex items-center gap-2.5 py-2.5 border-t border-church-line">
                <Avatar name={p.name} size={32} />
                <span className="flex-1 min-w-0 flex flex-col">
                  <span className="text-sm font-semibold truncate">{p.name}</span>
                  <span className="oc-sub text-xs">
                    {p.oneTime ? 'One-time' : 'Pledge'}
                    {p.tier && !p.oneTime ? ` · ${p.tier}` : ''} · {fmtDay(p.lastDate)} · {p.methods.join(', ')}
                    {p.count > 1 ? ` · ${p.count} gifts` : ''}
                  </span>
                </span>
                <span className="font-display font-bold text-sm tabular-nums">{n(p.amount)}</span>
              </div>
            ))}
            <Line l="Total partnership received" r={n(r.total)} strong tone="text-church-pos" />
          </div>
          <div>
            <Sec title="How it came in" />
            <Line l="Pledge payments" r={n(r.pledgeTotal)} />
            <Line l="One-time offerings" r={n(r.oneTimeTotal)} />
            {Object.entries(r.byMethod).map(([m, v]) => (
              <Line key={m} l={m} r={n(v)} />
            ))}
          </div>
          {isWholeMonth(r) && r.pledged > 0 && (
            <div>
              <Sec title="Pledges this month" />
              <Line l="Pledged" r={n(r.pledged)} />
              <Line l="Given" r={n(r.pledgeTotal)} />
              <Line l="Still to give" r={n(Math.max(0, r.pledged - r.pledgeTotal))} strong />
            </div>
          )}
        </>
      ) : (
        <>
          <div>
            <Sec title="By service" aside={currency} />
            {r.services.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No {info.label.toLowerCase()} recorded in this period.</p>}
            {r.services.map((s) => (
              <div key={s.key} className="flex items-center gap-2.5 py-2.5 border-t border-church-line">
                <span className="w-8 h-8 rounded-xl bg-[#F2F3EF] flex items-center justify-center shrink-0">
                  <CalendarDays className="w-[18px] h-[18px]" />
                </span>
                <span className="flex-1 min-w-0 flex flex-col">
                  <span className="text-sm font-semibold truncate">{s.title}</span>
                  <span className="oc-sub text-xs">{fmtDay(s.date)} · recorded by Finance</span>
                </span>
                <span className="font-display font-bold text-sm tabular-nums">{n(s.amount)}</span>
              </div>
            ))}
            <Line l={`Total ${info.label.toLowerCase()}`} r={n(r.total)} strong tone="text-church-pos" />
          </div>
          {r.services.length > 0 && (
            <div>
              <Sec title="At a glance" />
              {r.highest && <Line l="Highest service" r={`${fmtDay(r.highest.date)} · ${n(r.highest.amount)}`} />}
              <Line l="Sundays" r={n(r.sundays)} />
              <Line l="Midweek" r={n(r.midweek)} />
              {r.special > 0 && <Line l="Special services" r={n(r.special)} />}
            </div>
          )}
          <span className="text-[13px] leading-snug text-church-muted">
            {info.label} is recorded as one total per service. Sunday’s is recorded only; midweek and special services’ goes to the church pool.
          </span>
        </>
      )}

      <div className="grid grid-cols-2 gap-3 pt-3 border-t border-dashed border-[#C9CEC6] text-xs text-church-muted">
        <span className="flex flex-col gap-4">
          Prepared by<span className="border-t border-[#C9CEC6] pt-1 text-church-text font-semibold">{preparedBy} · Finance</span>
        </span>
        <span className="flex flex-col gap-4">
          Reviewed by<span className="border-t border-[#C9CEC6] pt-1 text-church-text font-semibold">{reviewer} · Administration</span>
        </span>
      </div>
      <span className="oc-sub text-xs">
        Generated {new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · Open Church
      </span>
    </Card>
  );

  return (
    <>
      <div className="flex items-center gap-2.5">
        <button type="button" onClick={() => navigate('/admin/finance')} aria-label="Back to finance" className="oc-press w-11 h-11 rounded-2xl bg-white flex items-center justify-center">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <span className="flex-1 oc-sub text-sm">
          <span className="lg:hidden">Finance</span>
          <span className="hidden lg:inline">Finance › Financial report · {periodText(r, period)}</span>
        </span>
        <button type="button" onClick={() => setChangeOpen(true)} className="lg:hidden oc-btn !h-10 !px-3.5 !text-sm bg-[#F2F3EF] text-church-text">
          <Filter className="w-4 h-4" /> Change
        </button>
        <div className="hidden lg:flex gap-2.5">
          <button type="button" onClick={share} className="oc-btn-ghost">
            <Send className="w-[18px] h-[18px]" /> Share
          </button>
          <button type="button" onClick={download} className="oc-btn-dark">
            <Download className="w-[18px] h-[18px] text-church-lime" /> Download PDF
          </button>
        </div>
      </div>
      {note && <Card className="!py-3 text-sm font-semibold text-church-neg">{note}</Card>}
      <div className="flex flex-col lg:flex-row gap-4 lg:gap-5 items-stretch lg:items-start">
        <div className="flex-[3] min-w-0 flex flex-col gap-4">
          <Chips items={TYPES.map((t) => ({ value: t.value, label: t.label }))} value={type} onChange={(v) => go({ ...query, type: v as MoneyType })} />
          {report}
          <div className="grid grid-cols-2 gap-2.5 lg:hidden">
            <button type="button" onClick={download} className="oc-btn-primary !h-14">
              <Download className="w-5 h-5" /> Download
            </button>
            <button type="button" onClick={share} className="oc-btn-ghost !h-14">
              <Send className="w-5 h-5" /> Share
            </button>
          </div>
        </div>
        <div className="hidden lg:flex flex-[2] min-w-0 flex-col gap-4 lg:sticky lg:top-6">
          <Card>
            <span className="oc-label">This report</span>
            <AdminReportOptions key={`${type}${period}${range.from}${range.to}`} initial={query} cta="Update report" onGenerate={go} />
          </Card>
        </div>
      </div>
      <MobileSheet open={changeOpen} onClose={() => setChangeOpen(false)} title="Financial report" subtitle="Pick what to report on, then the period">
        <AdminReportOptions key={`m${type}${period}${range.from}${range.to}`} initial={query} cta="Update report" onGenerate={go} />
      </MobileSheet>
    </>
  );
};
