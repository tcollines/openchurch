import React, { useEffect, useState } from 'react';
import { CalendarDays, Check, Footprints, HeartHandshake, Home, Pencil, Receipt, Sparkles, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { FinanceService, AttendanceAndMemberService, FellowshipService, PlatformService, INCOME_SOURCE_LABEL } from '@/services/churchService';
import { FellowshipUnitType, FinanceCategory, FinanceScope, FinanceType } from '@/shared/enums';
import { FinanceTransaction } from '@/shared/types';
import { formatDate } from '@/shared/formatters';
import { DateInput, HeroAmountInput, MobileSheet, SelectInput, TextAreaInput, TextInput } from '@/components/ui/FormControls';
import { num, Segment, Tile, TileTone } from '@/components/ui/kit';

/* Administration corrects or deletes any money entry: details → edit → or delete with a reason. */

type Kind = 'collection' | 'partnership' | 'other' | 'unit' | 'expense' | 'misc';

const kindOf = (tx: FinanceTransaction): Kind =>
  tx.type === FinanceType.EXPENSE
    ? 'expense'
    : tx.category === FinanceCategory.PARTNERSHIP
      ? 'partnership'
      : tx.category === FinanceCategory.OTHER_INCOME
        ? 'other'
        : tx.sourceScope === FinanceScope.BACENTA_MEETING || tx.sourceScope === FinanceScope.CAMPUS_MEETING
          ? 'unit'
          : tx.category === FinanceCategory.OFFERTORY || tx.category === FinanceCategory.TITHE
            ? 'collection'
            : 'misc';

const KIND_LABEL: Record<Kind, string> = {
  collection: 'Service collection',
  partnership: 'Partnership',
  other: 'Other income',
  unit: 'Bacenta money',
  expense: 'Expense · from church money',
  misc: 'Income',
};

const leadOf = (tx: FinanceTransaction): [React.ElementType, TileTone] => {
  const k = kindOf(tx);
  if (k === 'expense') return [tx.category === FinanceCategory.TELE_REACHOUT_EXPENSE ? Footprints : Receipt, 'red'];
  if (k === 'partnership') return [HeartHandshake, 'green'];
  if (k === 'other') return [Sparkles, 'green'];
  if (k === 'collection') return [CalendarDays, 'green'];
  return [Home, 'green'];
};

const METHODS = ['Cash', 'Mobile Money', 'Bank Transfer'].map((v) => ({ value: v, label: v }));
const day = (d: string) => formatDate(d.slice(0, 10));
const monthName = (d: string) => new Date(`${d.slice(0, 7)}-01T00:00:00`).toLocaleString('en-GB', { month: 'long', year: 'numeric' });

const KV: React.FC<{ rows: [string, React.ReactNode][] }> = ({ rows }) => (
  <div className="flex flex-col">
    {rows
      .filter(([, v]) => v !== '' && v !== null && v !== undefined)
      .map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 py-2.5 border-t border-church-line text-[15px]">
          <span className="text-church-muted">{k}</span>
          <span className="font-semibold text-right min-w-0 break-words">{v}</span>
        </div>
      ))}
  </div>
);

export const EntrySheet: React.FC<{
  txId: string | null;
  onClose: () => void;
  onDone: (text: string, sub?: string) => void;
}> = ({ txId, onClose, onDone }) => {
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'PLATFORM_ADMIN';
  const tx = txId ? FinanceService.getTransaction(activeTenantId, txId) : null;
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [error, setError] = useState('');
  // Edit form
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState(0);
  const [category, setCategory] = useState<string>('OFFERTORY');
  const [serviceId, setServiceId] = useState('');
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [receivedFrom, setReceivedFrom] = useState('');
  const [source, setSource] = useState('OTHER');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMode('view');
    setError('');
    setReason('');
    if (!tx) return;
    setDate(tx.transactionDate.slice(0, 10));
    setAmount(tx.amount);
    setCategory(tx.category);
    setServiceId(tx.serviceId ?? '');
    setMethod(tx.paymentMethod || 'Cash');
    setReference(tx.referenceCode || '');
    setDescription(tx.description || '');
    setReceivedFrom(tx.receivedFrom || '');
    setSource(tx.incomeSource || 'OTHER');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txId]);

  if (!tx) return null;
  const kind = kindOf(tx);
  const [Icon, tone] = leadOf(tx);
  const income = tx.type === FinanceType.INCOME;
  const services = AttendanceAndMemberService.getServices(activeTenantId)
    .slice()
    .sort((a, b) => b.serviceDate.localeCompare(a.serviceDate));
  const service = services.find((s) => s.id === tx.serviceId);
  const unit = tx.fellowshipUnitId
    ? [...FellowshipService.getUnits(activeTenantId, FellowshipUnitType.BACENTA), ...FellowshipService.getUnits(activeTenantId, FellowshipUnitType.CAMPUS)].find((u) => u.id === tx.fellowshipUnitId)
    : null;
  const users = PlatformService.getUsersForTenant(activeTenantId);
  const who = (id?: string | null) => users.find((u) => u.id === id)?.fullName ?? '';
  const payout = tx.category === FinanceCategory.REQUISITION_PAYOUT;
  const title = unit?.name ?? service?.title ?? (tx.description || KIND_LABEL[kind]);
  const sub =
    kind === 'collection'
      ? `${tx.category === FinanceCategory.TITHE ? 'Tithe' : 'Offertory'}${service ? ` · ${service.category === 'SUNDAY' ? 'Sunday' : service.category === 'MIDWEEK' ? 'Midweek' : 'Special'} service` : ''}`
      : kind === 'other'
        ? `Other income · ${(INCOME_SOURCE_LABEL[tx.incomeSource || 'OTHER'] ?? 'Other').toLowerCase()}`
        : kind === 'misc'
          ? tx.category.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (x) => x.toUpperCase())
          : KIND_LABEL[kind];
  const head = (
    <div className="flex items-center gap-3">
      <Tile icon={Icon} tone={tone} size={44} />
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="text-base font-semibold truncate">{title}</span>
        <span className="oc-sub truncate">{sub}</span>
      </span>
      {mode !== 'edit' && (
        <span className={`font-display text-xl font-bold whitespace-nowrap ${income ? 'text-church-pos' : 'text-church-neg'}`}>
          {income ? '+' : '−'}
          {num(tx.amount)}
        </span>
      )}
    </div>
  );

  const pickedService = services.find((s) => s.id === serviceId);
  const newDate = kind === 'collection' && pickedService ? pickedService.serviceDate.slice(0, 10) : date;
  const movesMonth = newDate.slice(0, 7) !== tx.transactionDate.slice(0, 7);

  const save = () => {
    setError('');
    try {
      const changes: Parameters<typeof FinanceService.updateEntry>[0]['changes'] = {
        amount,
        paymentMethod: method as FinanceTransaction['paymentMethod'],
        referenceCode: reference,
      };
      if (kind === 'collection') {
        changes.category = category as FinanceCategory;
        if (serviceId) changes.serviceId = serviceId;
        else changes.transactionDate = date;
      } else {
        changes.transactionDate = date;
        changes.description = description;
      }
      if (kind === 'other') {
        changes.incomeSource = source;
        changes.receivedFrom = receivedFrom;
      }
      const u = FinanceService.updateEntry({ tenantId: activeTenantId, id: tx.id, editedBy: user?.id ?? null, changes });
      onDone(
        u.transactionDate.slice(0, 7) !== tx.transactionDate.slice(0, 7) ? `Entry updated · moved to ${monthName(u.transactionDate)}` : 'Entry updated',
        u.editNote && u.editNote !== 'Details corrected' ? `${u.editNote}. Reports and the pool are updated.` : 'Reports and the pool are updated.'
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await FinanceService.deleteEntry(activeTenantId, tx.id);
      onDone('Entry deleted', `${title} · ${num(tx.amount)} · removed from ${monthName(tx.transactionDate)}.${reason.trim() ? ` Reason: ${reason.trim()}` : ''}`);
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'delete') {
    return (
      <MobileSheet open onClose={onClose} title="Delete this entry?" subtitle={`${title} · ${num(tx.amount)}`}>
        <div className="flex flex-col gap-4">
          {head}
          <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#FDECEA] text-[#8F1D14] text-sm leading-snug">
            It will be removed from reports and the church pool. This can’t be undone.
            {payout ? ' The requisition goes back to waiting for its payout.' : ''}
          </p>
          <TextAreaInput label="Reason" value={reason} onChange={setReason} placeholder="e.g. Entered twice by mistake" rows={2} />
          <button
            type="button"
            disabled={busy || !reason.trim()}
            onClick={remove}
            className="oc-press h-14 rounded-2xl bg-church-neg text-white font-bold text-base inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Trash2 className="w-5 h-5" /> {busy ? 'Deleting…' : 'Delete entry'}
          </button>
          <button type="button" onClick={() => setMode('view')} className="self-center text-[15px] font-semibold text-church-muted">
            Keep it
          </button>
        </div>
      </MobileSheet>
    );
  }

  if (mode === 'edit') {
    return (
      <MobileSheet open onClose={onClose} title="Edit entry" subtitle="Fix anything that was entered wrong">
        <div className="flex flex-col gap-4">
          {head}
          {kind === 'collection' && (
            <>
              <Segment
                options={[
                  { value: 'OFFERTORY', label: 'Offertory' },
                  { value: 'TITHE', label: 'Tithe' },
                ]}
                value={category}
                onChange={setCategory}
              />
              {tx.serviceId ? (
                <>
                  <SelectInput
                    label="Service"
                    value={serviceId}
                    onChange={setServiceId}
                    options={services.map((s) => ({ value: s.id, label: `${s.title} · ${day(s.serviceDate)}` }))}
                  />
                  <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm leading-snug">The date follows the service. Pick the right service to move it.</p>
                </>
              ) : (
                <DateInput label="Date received" value={date} onChange={setDate} required />
              )}
            </>
          )}
          {kind !== 'collection' && (
            <DateInput label={kind === 'expense' ? 'Date paid' : 'Date received'} value={date} onChange={setDate} required helperText={date !== tx.transactionDate.slice(0, 10) ? `Was ${day(tx.transactionDate)}` : undefined} />
          )}
          {payout ? (
            <div className="flex justify-between items-center px-3.5 py-3 rounded-2xl bg-[#F6F7F3]">
              <span className="text-sm text-church-muted">Amount · tied to the requisition</span>
              <span className="font-display font-bold text-lg">{num(tx.amount)}</span>
            </div>
          ) : (
            <HeroAmountInput label="Amount" currency={currency} value={amount} onChange={setAmount} required />
          )}
          {kind === 'other' && (
            <SelectInput label="Source" value={source} onChange={setSource} options={Object.entries(INCOME_SOURCE_LABEL).map(([value, label]) => ({ value, label }))} />
          )}
          {kind !== 'collection' && (
            <TextInput label={kind === 'expense' ? 'What it was for' : kind === 'other' ? 'Purpose' : 'Description'} value={description} onChange={setDescription} />
          )}
          {kind === 'other' && <TextInput label="Received from" value={receivedFrom} onChange={setReceivedFrom} />}
          <div className="grid grid-cols-2 gap-3">
            <SelectInput label="Paid by" value={method} onChange={setMethod} options={METHODS} />
            <TextInput label="Reference" value={reference} onChange={setReference} />
          </div>
          {movesMonth && (
            <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#FFF4E0] text-[#7A4500] text-sm leading-snug">
              Changing the date moves this entry to <b>{monthName(newDate)}</b> in reports and the church pool.
            </p>
          )}
          {error && <p role="alert" className="m-0 text-sm font-semibold text-church-neg">{error}</p>}
          <button type="button" onClick={save} disabled={!(amount > 0)} className="oc-btn-primary w-full !h-14 !text-base disabled:opacity-50">
            <Check className="w-5 h-5" /> Save changes
          </button>
        </div>
      </MobileSheet>
    );
  }

  return (
    <MobileSheet open onClose={onClose} title="Entry details" subtitle={`Recorded under ${monthName(tx.transactionDate)}`}>
      <div className="flex flex-col gap-4">
        {head}
        <KV
          rows={[
            ['Date', day(tx.transactionDate)],
            ['Service', service ? service.title : ''],
            ['Bacenta', unit?.name ?? ''],
            ['Source', kind === 'other' ? INCOME_SOURCE_LABEL[tx.incomeSource || 'OTHER'] ?? 'Other' : ''],
            ['Received from', tx.receivedFrom || ''],
            ['Details', kind !== 'collection' && tx.description !== title ? tx.description : ''],
            ['Paid by', tx.paymentMethod],
            ['Reference', tx.referenceCode],
            ['Recorded by', [who(tx.recordedBy), day(tx.createdAt)].filter(Boolean).join(' · ')],
          ]}
        />
        {tx.editedAt && (
          <div className="flex gap-2.5 px-3.5 py-3 rounded-2xl bg-[#FFF4E0] text-[#7A4500]">
            <Pencil className="w-[18px] h-[18px] shrink-0 mt-0.5" />
            <span className="flex flex-col gap-0.5 text-sm">
              <b>
                Edited{who(tx.editedBy) ? ` by ${who(tx.editedBy)}` : ''} · {day(tx.editedAt)}
              </b>
              {tx.editNote && <span>{tx.editNote}</span>}
            </span>
          </div>
        )}
        {isAdmin ? (
          <>
            <button type="button" onClick={() => setMode('edit')} className="oc-btn-primary w-full !h-14 !text-base">
              <Pencil className="w-5 h-5" /> Edit entry
            </button>
            <button
              type="button"
              onClick={() => setMode('delete')}
              className="oc-press h-[52px] rounded-2xl bg-[#FDECEA] text-church-neg font-bold text-base inline-flex items-center justify-center gap-2"
            >
              <Trash2 className="w-5 h-5" /> Delete entry
            </button>
            <span className="oc-sub text-center text-[13px]">Only Administration can edit or delete entries.</span>
          </>
        ) : (
          <span className="oc-sub text-center text-[13px]">Ask the church Administrator to correct this entry.</span>
        )}
      </div>
    </MobileSheet>
  );
};
