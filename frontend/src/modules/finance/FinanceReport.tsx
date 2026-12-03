import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronLeft, Download, FileText, Filter, Send } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { FinanceService, readStore } from '@/services/churchService';
import { UserRole } from '@/shared/enums';
import { MobileSheet, SelectInput } from '@/components/ui/FormControls';
import { Avatar, Badge, Card, Segment } from '@/components/ui/kit';

/* Income & expense report (weekly or monthly) for accountability.
   Church money = partnership, bacenta money Finance confirmed, midweek & special services and other income. Sunday tithe and offertory are never spent. */

export type ReportKind = 'WEEKLY' | 'MONTHLY';
export type ReportInclude = { partners: boolean; expenses: boolean; recorded: boolean; receipts: boolean };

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

export const reportPath = (kind: ReportKind, at: string, inc: ReportInclude, base = '/finance/partners/report') => {
  const flags = (Object.keys(inc) as (keyof ReportInclude)[]).filter((k) => inc[k]).join(',');
  return `${base}?kind=${kind}&at=${at}&inc=${flags}`;
};

const CheckRow: React.FC<{ label: string; on: boolean; onToggle: () => void }> = ({ label, on, onToggle }) => (
  <button type="button" role="checkbox" aria-checked={on} onClick={onToggle} className="w-full flex items-center gap-3 py-3 border-t border-church-line text-left text-[15px] font-semibold">
    <span className={`w-[22px] h-[22px] rounded-[7px] shrink-0 flex items-center justify-center ${on ? 'bg-church-forest text-church-lime' : 'border-[1.5px] border-[#C9CEC6]'}`}>
      {on && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
    </span>
    {label}
  </button>
);

/** Weekly / monthly picker plus what to include. */
export const ReportOptions: React.FC<{
  initialKind?: ReportKind;
  initialAt?: string;
  initialInc?: ReportInclude;
  cta?: string;
  onGenerate: (kind: ReportKind, at: string, inc: ReportInclude) => void;
}> = ({ initialKind = 'MONTHLY', initialAt, initialInc, cta = 'Generate report', onGenerate }) => {
  const months = useMemo(monthOptions, []);
  const weeks = useMemo(weekOptions, []);
  const [kind, setKind] = useState<ReportKind>(initialKind);
  const [at, setAt] = useState(initialAt || (initialKind === 'WEEKLY' ? weeks[0].value : months[0].value));
  const [inc, setInc] = useState<ReportInclude>(initialInc ?? { partners: true, expenses: true, recorded: true, receipts: false });
  const opts = kind === 'MONTHLY' ? months : weeks;
  const atValid = opts.some((o) => o.value === at) ? at : opts[0].value;
  const flip = (k: keyof ReportInclude) => setInc((x) => ({ ...x, [k]: !x[k] }));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="oc-label">Report period</span>
        <Segment
          options={[
            { value: 'WEEKLY', label: 'Weekly' },
            { value: 'MONTHLY', label: 'Monthly' },
          ]}
          value={kind}
          onChange={(v) => {
            setKind(v as ReportKind);
            setAt(v === 'WEEKLY' ? weeks[0].value : months[0].value);
          }}
        />
      </div>
      <SelectInput label={kind === 'MONTHLY' ? 'Month' : 'Week'} value={atValid} onChange={setAt} options={opts} />
      <div className="flex flex-col">
        <span className="oc-label pb-1">Include</span>
        <CheckRow label="Partnership received, by partner" on={inc.partners} onToggle={() => flip('partners')} />
        <CheckRow label="Expenses & payouts, with accountability status" on={inc.expenses} onToggle={() => flip('expenses')} />
        <CheckRow label="Other church money: bacentas, midweek &amp; special services, other income" on={inc.recorded} onToggle={() => flip('recorded')} />
        <CheckRow label="Receipts as attachments" on={inc.receipts} onToggle={() => flip('receipts')} />
      </div>
      <button type="button" onClick={() => onGenerate(kind, atValid, inc)} className="oc-btn-primary w-full !h-14 !text-base">
        <FileText className="w-5 h-5" /> {cta}
      </button>
    </div>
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

type Report = ReturnType<typeof FinanceService.buildReport>;

const periodLabel = (r: Report) =>
  r.kind === 'MONTHLY'
    ? new Date(`${r.from}T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
    : `${fmtDay(r.from)} – ${fmtDay(r.to, true)}`;

/** A print-ready page the browser can save as PDF. */
const printHtml = (r: Report, inc: ReportInclude, church: string, preparedBy: string, reviewer: string, currency: string, receipts: Record<string, string[]>) => {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
  const row = (l: string, rr: string, cls = '') => `<tr class="${cls}"><td>${esc(l)}</td><td class="n">${rr}</td></tr>`;
  const partners = inc.partners
    ? `<h3>Income · partnership</h3><table>${r.partners.map((p) => row(`${p.name}${p.tier ? ` · ${p.tier}` : ''}${p.count > 1 ? ` · ${p.count} gifts` : ''}`, n(p.amount))).join('') || row('No partnership received', '0')}${row('Total received', n(r.partnershipIn), 'tot')}</table>`
    : '';
  const expenses = inc.expenses
    ? `<h3>Expenses · paid from church money</h3><table>${r.expenses
        .map((e) => row(`${fmtDay(e.tx.transactionDate)} · ${e.tx.description}${e.department ? ` · ${e.department}` : ''} [${e.status.label}]`, `−${n(e.tx.amount)}`))
        .join('') || row('No expenses', '0')}${row('Total spent', n(r.spent), 'tot')}</table>`
    : '';
  const recorded = inc.recorded
    ? `<h3>Income · bacenta money</h3><table>${r.units.map((u) => row(`${u.name}${u.count > 1 ? ` · ${u.count} remittances` : ''}`, n(u.amount))).join('') || row('No bacenta money confirmed', '0')}${row('Total bacenta money', n(r.bacentaIn), 'tot')}</table>` +
      `<h3>Income · midweek &amp; special services</h3><table>${r.poolServices.map((sv) => row(`${fmtDay(sv.date)} · ${sv.title}`, n(sv.amount))).join('') || row('No midweek or special service collections', '0')}${row('Total midweek & special', n(r.poolServiceIn), 'tot')}</table>` +
      `<h3>Income · other income</h3><table>${r.otherIncome.map((o) => row(`${fmtDay(o.tx.transactionDate)} · ${o.purpose} · ${o.source}`, n(o.amount))).join('') || row('No other income', '0')}${row('Total other income', n(r.otherIn), 'tot')}</table>`
    : '';
  const att = inc.receipts
    ? Object.entries(receipts)
        .filter(([, list]) => list.length)
        .map(([label, list]) => `<h3>Receipts · ${esc(label)}</h3><div class="rc">${list.map((src) => `<img src="${esc(src)}" alt="">`).join('')}</div>`)
        .join('')
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Income &amp; expense report · ${esc(periodLabel(r))}</title>
<style>body{font:14px/1.45 system-ui,sans-serif;color:#18231C;margin:32px;max-width:720px}h1{font-size:22px;margin:0}h3{font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:#5D665F;margin:22px 0 6px}
table{width:100%;border-collapse:collapse}td{padding:7px 0;border-top:1px solid #E6E8E3}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}tr.tot td{font-weight:700}
.sum{display:flex;flex-wrap:wrap;gap:16px 24px;margin:16px 0;padding:14px 16px;border-radius:12px;background:#12251A;color:#fff}.sum div{flex:1;min-width:120px}.sum b{display:block;font-size:20px;color:#C9F08A}.sum span{font-size:12px;color:#A9B8AC}
.sig{display:flex;gap:24px;margin-top:36px}.sig div{flex:1;border-top:1px solid #999;padding-top:6px;font-size:12px}.rc img{width:160px;margin:4px;border:1px solid #ddd;border-radius:8px}.muted{color:#5D665F;font-size:12px}</style></head>
<body><h1>Income &amp; expense report</h1><div class="muted">${esc(church)} · ${r.kind === 'MONTHLY' ? 'Monthly' : 'Weekly'} · ${esc(fmtDay(r.from, true))} – ${esc(fmtDay(r.to, true))} · ${currency}</div>
<div class="sum"><div><span>Church money received</span><b>${n(r.churchIn)}</b></div><div><span>Spent</span><b style="color:#fff">${n(r.spent)}</b></div><div><span>Balance for the period</span><b>${n(r.balance)}</b></div><div><span>Left to spend now</span><b>${n(r.availableNow)}</b></div></div>
${partners}${recorded}${expenses}
<div class="sig"><div>Prepared by<br><b>${esc(preparedBy)} · Finance</b></div><div>Reviewed by<br><b>${esc(reviewer)} · Administration</b></div></div>
<p class="muted">Generated ${new Date().toLocaleString('en-GB')} · Open Church. Church money is partnership, bacenta money confirmed by Finance, midweek &amp; special service collections and other income; Sunday tithe and offertory are never spent.</p>${att}
<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`;
};

export const FinanceReportView: React.FC = () => {
  useChurchStoreRefresh();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const kind: ReportKind = params.get('kind') === 'WEEKLY' ? 'WEEKLY' : 'MONTHLY';
  const at = params.get('at') || iso(new Date());
  const flags = (params.get('inc') ?? 'partners,expenses,recorded').split(',');
  const inc: ReportInclude = { partners: flags.includes('partners'), expenses: flags.includes('expenses'), recorded: flags.includes('recorded'), receipts: flags.includes('receipts') };
  const [changeOpen, setChangeOpen] = useState(false);
  const [note, setNote] = useState('');

  const r = FinanceService.buildReport(activeTenantId, kind, at);
  const db = readStore();
  const church = tenant?.name || 'Our church';
  const preparedBy = user?.fullName || 'Finance';
  const reviewer = db.users.find((u) => u.tenantId === activeTenantId && u.role === UserRole.ADMIN)?.fullName || 'Church Administrator';
  const receipts: Record<string, string[]> = {};
  r.expenses.forEach((e) => {
    if (!e.tx.requisitionId) return;
    const acc = (db.requisitionAccountabilities ?? []).find((a) => a.requisitionId === e.tx.requisitionId);
    if (acc?.receiptPaths?.length) receipts[e.tx.description] = acc.receiptPaths.filter((p) => /^(data:|https?:)/.test(p));
  });

  const go = (k: ReportKind, a: string, i: ReportInclude) => {
    setChangeOpen(false);
    navigate(reportPath(k, a, i), { replace: true });
  };
  const download = () => {
    const w = window.open('', '_blank');
    if (!w) {
      setNote('Allow pop-ups to save the report as a PDF.');
      return;
    }
    w.document.open();
    w.document.write(printHtml(r, inc, church, preparedBy, reviewer, currency, receipts));
    w.document.close();
  };
  const summary = [
    `${church} · Income & expense report`,
    `${periodLabel(r)} (${r.kind === 'MONTHLY' ? 'monthly' : 'weekly'}) · ${currency}`,
    `Partnership received: ${n(r.partnershipIn)}`,
    `Spent from church money: ${n(r.spent)}`,
    `Balance for the period: ${n(r.balance)}`,
    `Left to spend now: ${n(r.availableNow)}`,
    inc.recorded ? `Bacenta money confirmed: ${n(r.bacentaIn)}` : '',
    inc.recorded ? `Midweek & special services: ${n(r.poolServiceIn)}` : '',
    inc.recorded ? `Other income: ${n(r.otherIn)}` : '',
    `Prepared by ${preparedBy}`,
  ]
    .filter(Boolean)
    .join('\n');
  const share = async () => {
    const nav = navigator as Navigator & { share?: (d: { title: string; text: string }) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title: 'Income & expense report', text: summary });
        return;
      } catch {
        /* cancelled */
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(summary)}`, '_blank');
  };

  const report = (
    <Card className="!gap-4 lg:!p-7">
      <div className="flex items-center gap-3">
        <img src="/logo.jpg" alt="" className="w-11 h-11 rounded-full object-cover" />
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="font-display text-lg font-bold leading-tight">Income &amp; expense report</span>
          <span className="oc-sub truncate">{church}</span>
        </span>
        <Badge kind="ink">{kind === 'MONTHLY' ? 'Monthly' : 'Weekly'}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 p-3 rounded-2xl bg-[#F6F7F3] text-[13px]">
        <span className="flex flex-col">
          <span className="oc-sub text-xs">Period</span>
          <span className="font-semibold">
            {fmtDay(r.from)} – {fmtDay(r.to, true)}
          </span>
        </span>
        <span className="flex flex-col min-w-0">
          <span className="oc-sub text-xs">Prepared by</span>
          <span className="font-semibold truncate">{preparedBy}</span>
        </span>
      </div>
      <section className="bg-church-forest text-[#EEF5E9] rounded-[20px] p-4 flex flex-col gap-2.5">
        <span className="text-[13px] font-semibold text-church-lime">Church money · church pool · {currency}</span>
        <div className="grid grid-cols-3 gap-2">
          {[
            ['Received', r.churchIn, true],
            ['Spent', r.spent, false],
            ['Balance', r.balance, true],
          ].map(([l, v, a]) => (
            <span key={l as string} className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs text-church-mist">{l as string}</span>
              <span className={`oc-num text-lg truncate ${a ? 'text-church-lime' : 'text-white'}`}>{n(v as number)}</span>
            </span>
          ))}
        </div>
        <span className="text-xs text-church-mist">Left to spend now · {n(r.availableNow)}</span>
      </section>
      {inc.partners && (
        <div>
          <Sec title="Income · partnership" aside={n(r.partnershipIn)} />
          {r.partners.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No partnership received in this period.</p>}
          {r.partners.map((p) => (
            <div key={p.partnerId} className="flex items-center gap-2.5 py-2.5 border-t border-church-line">
              <Avatar name={p.name} size={32} />
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="text-sm font-semibold truncate">{p.name}</span>
                <span className="oc-sub text-xs truncate">
                  {p.tier}
                  {p.count > 1 ? ` · ${p.count} gifts` : ''}
                </span>
              </span>
              <span className="font-display font-bold text-sm tabular-nums">{n(p.amount)}</span>
            </div>
          ))}
          <Line l="Total partnership" r={n(r.partnershipIn)} strong tone="text-church-pos" />
        </div>
      )}
      {inc.recorded && (
        <div>
          <Sec title="Income · bacenta money" aside={n(r.bacentaIn)} />
          {r.units.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No bacenta money confirmed in this period.</p>}
          {r.units.map((u) => (
            <Line key={u.unitId} l={`${u.name}${u.count > 1 ? ` · ${u.count} remittances` : ''}`} r={n(u.amount)} />
          ))}
          <Sec title="Income · midweek & special services" aside={n(r.poolServiceIn)} />
          {r.poolServices.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No midweek or special service collections in this period.</p>}
          {r.poolServices.map((sv) => (
            <Line key={sv.key} l={`${fmtDay(sv.date)} · ${sv.title}`} r={n(sv.amount)} />
          ))}
          <Sec title="Income · other income" aside={n(r.otherIn)} />
          {r.otherIncome.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No other income in this period.</p>}
          {r.otherIncome.map((o) => (
            <Line key={o.tx.id} l={`${o.purpose} · ${o.source}`} r={n(o.amount)} />
          ))}
          <Line l="Total church money received" r={n(r.churchIn)} strong tone="text-church-pos" />
        </div>
      )}
      {inc.expenses && (
        <div>
          <Sec title="Expenses · paid from church money" aside={n(r.spent)} />
          {r.expenses.length === 0 && <p className="oc-sub py-2.5 border-t border-church-line">No expenses in this period.</p>}
          {r.expenses.map((e) => (
            <div key={e.tx.id} className="flex items-center gap-2.5 py-2.5 border-t border-church-line">
              <span className="flex-1 min-w-0 flex flex-col gap-1">
                <span className="text-sm font-semibold">{e.tx.description}</span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  <span className="oc-sub text-xs">
                    {e.department ? `${e.department} · ` : ''}
                    {fmtDay(e.tx.transactionDate)}
                  </span>
                  <Badge kind={e.status.kind}>{e.status.label}</Badge>
                </span>
              </span>
              <span className="font-display font-bold text-sm tabular-nums text-church-neg whitespace-nowrap">−{n(e.tx.amount)}</span>
            </div>
          ))}
          <Line l="Total spent" r={n(r.spent)} strong tone="text-church-neg" />
        </div>
      )}
      {inc.receipts && (
        <span className="oc-sub text-xs">
          {Object.values(receipts).reduce((t, l) => t + l.length, 0)} receipt photo(s) attached to the PDF.
        </span>
      )}
      <div className="grid grid-cols-2 gap-3 pt-3 border-t border-dashed border-[#C9CEC6] text-xs text-church-muted">
        <span className="flex flex-col gap-4">
          Prepared by<span className="border-t border-[#C9CEC6] pt-1 text-church-text font-semibold">{preparedBy} · Finance</span>
        </span>
        <span className="flex flex-col gap-4">
          Reviewed by<span className="border-t border-[#C9CEC6] pt-1 text-church-text font-semibold">{reviewer} · Administration</span>
        </span>
      </div>
      <span className="oc-sub text-xs">Generated {new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · Open Church</span>
    </Card>
  );

  return (
    <>
      <div className="flex items-center gap-2.5">
        <button type="button" onClick={() => navigate('/finance/partners')} aria-label="Back to partners" className="oc-press w-11 h-11 rounded-2xl bg-white flex items-center justify-center">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <span className="flex-1 oc-sub text-sm">Partners › Report</span>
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
            <ReportOptions key={`${kind}${at}${flags.join()}`} initialKind={kind} initialAt={at} initialInc={inc} cta="Update report" onGenerate={go} />
          </Card>
        </div>
      </div>
      <MobileSheet open={changeOpen} onClose={() => setChangeOpen(false)} title="Income & expense report" subtitle="For accountability · weekly or monthly">
        <ReportOptions initialKind={kind} initialAt={at} initialInc={inc} cta="Update report" onGenerate={go} />
      </MobileSheet>
    </>
  );
};
