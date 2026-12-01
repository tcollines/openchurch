import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { AttendanceAndMemberService, FinanceService } from '@/services/churchService';
import { DateInput, HeroAmountInput, MobileSheet, PhoneInput, SelectInput, TextInput } from '@/components/ui/FormControls';
import { formatDate } from '@/shared/formatters';

/* Partnership can be recorded any day — no service needed.
   A pledge payment goes to a registered partner; a one-time offering can come from anyone. */

const today = () => new Date().toISOString().slice(0, 10);

const KindOption: React.FC<{ on: boolean; title: string; sub: string; onClick: () => void }> = ({ on, title, sub, onClick }) => (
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

export const RecordPartnershipSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  defaultPartnerId?: string | null;
}> = ({ open, onClose, defaultPartnerId }) => {
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const partners = FinanceService.getPartners(activeTenantId).filter((p) => p.status === 'ACTIVE');
  const pledged = partners.filter((p) => p.frequency !== 'One-Time');
  const services = AttendanceAndMemberService.getServices(activeTenantId).slice(0, 12);

  const [kind, setKind] = useState<'PLEDGE' | 'ONE_TIME'>('PLEDGE');
  const [partnerId, setPartnerId] = useState<string>(defaultPartnerId ?? '');
  const [giverName, setGiverName] = useState('');
  const [giverPhone, setGiverPhone] = useState('');
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState<'Cash' | 'Mobile Money' | 'Bank Transfer'>('Mobile Money');
  const [ref, setRef] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const reset = () => {
    setAmount(0);
    setRef('');
    setGiverName('');
    setGiverPhone('');
    setServiceId('');
    setError('');
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError('');
    try {
      const tx = FinanceService.recordPartnership({
        tenantId: activeTenantId,
        kind,
        partnerId: kind === 'PLEDGE' ? partnerId || null : partnerId || null,
        giverName,
        giverPhone,
        amount,
        paymentMethod: method,
        referenceCode: ref,
        transactionDate: date,
        serviceId: serviceId || null,
        recordedBy: user.id,
      });
      setSaved(`${currency} ${tx.amount.toLocaleString('en-US')} saved — ${tx.description}`);
      reset();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    }
  };

  return (
    <>
      {saved && !open && (
        <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-28 lg:bottom-8 z-50 flex items-center gap-2 px-4 py-3 rounded-2xl bg-church-forest text-white text-sm shadow-lg max-w-[92vw]">
          <Check className="w-4 h-4 text-church-lime shrink-0" />
          <span className="truncate">{saved}</span>
          <button type="button" onClick={() => setSaved('')} className="ml-2 text-church-lime font-semibold">
            OK
          </button>
        </div>
      )}
      <MobileSheet open={open} onClose={onClose} title="Record partnership" subtitle="Any day — it doesn’t need a service.">
        <form onSubmit={save} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span className="oc-label">What is it?</span>
            <KindOption on={kind === 'PLEDGE'} title="Pledge payment" sub="Towards a partner’s pledge" onClick={() => setKind('PLEDGE')} />
            <KindOption on={kind === 'ONE_TIME'} title="One-time offering" sub="A single gift — no pledge" onClick={() => setKind('ONE_TIME')} />
          </div>
          {kind === 'PLEDGE' ? (
            <SelectInput
              label="Partner"
              value={partnerId}
              onChange={setPartnerId}
              required
              options={[
                { value: '', label: pledged.length ? 'Choose a partner' : 'No partners yet — add one first' },
                ...pledged.map((p) => ({ value: p.id, label: `${p.fullName} — ${p.tierOrPledge}` })),
              ]}
            />
          ) : (
            <>
              <SelectInput
                label="Giver"
                value={partnerId}
                onChange={setPartnerId}
                options={[
                  { value: '', label: 'Someone new' },
                  ...partners.map((p) => ({ value: p.id, label: `${p.fullName}${p.frequency === 'One-Time' ? ' · gave before' : ''}` })),
                ]}
              />
              {!partnerId && (
                <div className="grid grid-cols-2 gap-3">
                  <TextInput label="Giver’s name" value={giverName} onChange={setGiverName} placeholder="Leave blank if anonymous" />
                  <PhoneInput label="Phone" value={giverPhone} onChange={setGiverPhone} />
                </div>
              )}
              {!partnerId && <span className="oc-sub -mt-2">They’ll be listed under One-time givers.</span>}
            </>
          )}
          <HeroAmountInput label="Amount" currency={currency} value={amount} onChange={setAmount} required />
          <div className="grid grid-cols-2 gap-3">
            <DateInput label="Date received" value={date} onChange={setDate} required />
            <SelectInput
              label="Channel"
              value={method}
              onChange={(v) => setMethod(v as typeof method)}
              options={[
                { value: 'Mobile Money', label: 'Mobile Money' },
                { value: 'Cash', label: 'Cash' },
                { value: 'Bank Transfer', label: 'Bank Transfer' },
              ]}
            />
          </div>
          <TextInput label="Reference" value={ref} onChange={setRef} placeholder="MM-PART-…" />
          <SelectInput
            label="Link to a service (optional)"
            value={serviceId}
            onChange={setServiceId}
            options={[
              { value: '', label: 'Not at a service' },
              ...services.map((s) => ({ value: s.id, label: `${s.title} · ${formatDate(s.serviceDate)}` })),
            ]}
          />
          {error && <p className="text-sm font-semibold text-church-neg">{error}</p>}
          <button type="submit" className="oc-btn-primary w-full !h-14 !text-base">
            <Check className="w-5 h-5" /> Save partnership
          </button>
        </form>
      </MobileSheet>
    </>
  );
};
