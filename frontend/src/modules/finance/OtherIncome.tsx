import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, HandCoins, Plus, Sparkles, Users, Gift, CircleDollarSign } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { INCOME_SOURCE_LABEL, OtherIncomeService } from '@/services/churchService';
import { DateInput, HeroAmountInput, MobileSheet, SelectInput, TextInput } from '@/components/ui/FormControls';
import { Chips, DarkCard, DarkRow, EmptyState, ListCard, num, PageHeader, Row, Segment, Tile, TileTone } from '@/components/ui/kit';

/* Finance · Collections → Other income: contributions, fundraising, donations… They go to the church pool. */

type Source = 'CONTRIBUTIONS' | 'FUNDRAISING' | 'DONATION' | 'OTHER';
const SOURCES: Source[] = ['CONTRIBUTIONS', 'FUNDRAISING', 'DONATION', 'OTHER'];
const LOOK: Record<Source, { icon: React.ElementType; tone: TileTone }> = {
  CONTRIBUTIONS: { icon: Users, tone: 'blue' },
  FUNDRAISING: { icon: Sparkles, tone: 'amber' },
  DONATION: { icon: Gift, tone: 'lime' },
  OTHER: { icon: CircleDollarSign, tone: 'neutral' },
};
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Collections → Service collections | Other income. */
export const CollectionsSwitch: React.FC<{ active: 'services' | 'income' }> = ({ active }) => {
  const navigate = useNavigate();
  const { activeTenantId } = useAuth();
  const n = OtherIncomeService.list(activeTenantId).length;
  return (
    <div className="lg:max-w-[440px]">
      <Segment
        options={[
          { value: 'services', label: 'Service collections' },
          { value: 'income', label: n ? `Other income · ${n}` : 'Other income' },
        ]}
        value={active}
        onChange={(v) => navigate(v === 'income' ? '/finance/income' : '/finance/collections')}
      />
    </div>
  );
};

export const RecordIncomeSheet: React.FC<{ open: boolean; onClose: () => void; onSaved: (msg: string) => void }> = ({ open, onClose, onSaved }) => {
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const [source, setSource] = useState<Source>('CONTRIBUTIONS');
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(iso(new Date()));
  const [method, setMethod] = useState<'Cash' | 'Mobile Money' | 'Bank Transfer'>('Cash');
  const [from, setFrom] = useState('');
  const [error, setError] = useState('');
  const save = () => {
    try {
      const tx = OtherIncomeService.record({
        tenantId: activeTenantId,
        source,
        purpose,
        amount,
        transactionDate: date,
        paymentMethod: method,
        receivedFrom: from,
        recordedBy: user?.id ?? '',
      });
      onSaved(`${currency} ${num(tx.amount)} saved — ${tx.description}`);
      setPurpose('');
      setAmount(0);
      setFrom('');
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  return (
    <MobileSheet open={open} onClose={onClose} title="Record income" subtitle="Contributions, fundraising, donations and other income">
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label="Source" className="flex flex-col gap-2">
          <span className="oc-label">Source</span>
          <div className="flex flex-wrap gap-2">
            {SOURCES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={source === s}
                onClick={() => setSource(s)}
                className={`h-10 px-4 rounded-full text-sm font-semibold ${source === s ? 'bg-church-forest text-white' : 'bg-[#F2F3EF] text-church-text'}`}
              >
                {INCOME_SOURCE_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        <TextInput label="Purpose or description" value={purpose} onChange={setPurpose} placeholder="e.g. Harvest fundraising · new chairs" required />
        <HeroAmountInput label="Amount received" currency={currency} value={amount} onChange={setAmount} required />
        <div className="grid grid-cols-2 gap-3">
          <DateInput label="Date" value={date} onChange={setDate} required />
          <SelectInput
            label="Received by"
            value={method}
            onChange={(v) => setMethod(v as typeof method)}
            options={['Cash', 'Mobile Money', 'Bank Transfer'].map((v) => ({ value: v, label: v }))}
          />
        </div>
        <TextInput label="Received from (optional)" value={from} onChange={setFrom} placeholder="e.g. Harvest committee" />
        <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm text-church-text">Goes to the church pool for spending.</p>
        {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
        <button type="button" disabled={!(amount > 0) || !purpose.trim()} onClick={save} className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50">
          <Check className="w-5 h-5" /> Save income
        </button>
      </div>
    </MobileSheet>
  );
};

export const OtherIncomeView: React.FC = () => {
  useChurchStoreRefresh();
  const { tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const now = new Date();
  const periods = [0, 1].map((back) => {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    return { value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleDateString('en-GB', { month: 'long' }) };
  });
  periods.push({ value: String(now.getFullYear()), label: 'This year' });
  const [period, setPeriod] = useState(periods[0].value);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const list = OtherIncomeService.list(activeTenantId).filter((tx) => tx.transactionDate.startsWith(period));
  const total = list.reduce((t, x) => t + Number(x.amount || 0), 0);
  const bySource = SOURCES.map((s) => {
    const rows = list.filter((tx) => (tx.incomeSource || 'OTHER') === s);
    return { s, n: rows.length, amount: rows.reduce((t, x) => t + Number(x.amount || 0), 0) };
  }).filter((x) => x.n > 0);
  const label = periods.find((p) => p.value === period)?.label ?? '';
  return (
    <>
      <PageHeader
        title="Collections"
        subtitle="Service collections, and other income like contributions and fundraising."
        actions={
          <button type="button" onClick={() => setOpen(true)} className="oc-btn-dark">
            <Plus className="w-[18px] h-[18px] text-church-lime" /> Record income
          </button>
        }
      />
      <CollectionsSwitch active="income" />
      <Chips items={periods} value={period} onChange={setPeriod} />
      {notice && (
        <p role="status" className="m-0 px-3.5 py-2.5 rounded-2xl bg-church-posSoft text-sm font-semibold text-[#0E5A37]">
          {notice}
        </p>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-5 items-start">
        <div className="lg:col-span-2 flex flex-col gap-4 lg:order-last">
          <DarkCard eyebrow={`Other income · ${label} · ${currency}`} title={<span className="tabular-nums">{num(total)}</span>}>
            {bySource.length > 0 && (
              <div className="flex flex-col gap-2 lg:gap-0 [&>div]:max-lg:rounded-[14px] [&>div]:max-lg:bg-white/[0.07] [&>div]:max-lg:px-3 [&>div]:max-lg:border-0">
                {bySource.map((x) => (
                  <DarkRow key={x.s} icon={LOOK[x.s].icon} title={INCOME_SOURCE_LABEL[x.s]} sub={`${x.n} entr${x.n === 1 ? 'y' : 'ies'}`} value={num(x.amount)} />
                ))}
              </div>
            )}
            <span className="text-[13px] leading-snug text-church-mist">Other income goes to the church pool for spending.</span>
            <button type="button" onClick={() => setOpen(true)} className="oc-btn-primary self-start lg:hidden">
              <Plus className="w-5 h-5" /> Record income
            </button>
          </DarkCard>
        </div>
        <div className="lg:col-span-3 flex flex-col gap-4">
          {list.length === 0 ? (
            <EmptyState icon={HandCoins} title={`No other income in ${label}`} sub="Record contributions, fundraising and donations here." />
          ) : (
            <ListCard title="Entries" aside={currency}>
              {list.map((tx) => {
                const src = (tx.incomeSource || 'OTHER') as Source;
                const look = LOOK[src] ?? LOOK.OTHER;
                return (
                  <Row
                    key={tx.id}
                    lead={<Tile icon={look.icon} tone={look.tone} />}
                    title={tx.description}
                    sub={`${INCOME_SOURCE_LABEL[src] ?? 'Other'} · ${fmtDay(tx.transactionDate)} · ${tx.paymentMethod}${tx.receivedFrom ? ` · from ${tx.receivedFrom}` : ''}`}
                    trail={<span className="font-display font-bold text-[15px] tabular-nums">{num(tx.amount)}</span>}
                  />
                );
              })}
            </ListCard>
          )}
        </div>
      </div>
      <RecordIncomeSheet
        open={open}
        onClose={() => setOpen(false)}
        onSaved={(m) => {
          setOpen(false);
          setNotice(m);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setNotice(''), 5000);
        }}
      />
    </>
  );
};
