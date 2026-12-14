import React, { useState } from 'react';
import { ArrowRight, CalendarDays, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { AttendanceAndMemberService, PlatformService } from '@/services/churchService';
import { UserRole } from '@/shared/enums';
import { formatDate } from '@/shared/formatters';
import { MobileSheet, TextAreaInput, TextInput } from '@/components/ui/FormControls';
import { num, Tile } from '@/components/ui/kit';

/** Only the Head of Ushers & Airport Stars and Administration can delete a service. */
export const canDeleteService = (role?: string) =>
  role === UserRole.AIRPORT_HOD || role === UserRole.ADMIN || role === UserRole.PLATFORM_ADMIN;

const CAT: Record<string, string> = { SUNDAY: 'Sunday', MIDWEEK: 'Midweek', SPECIAL: 'Special' };

/** A service's options: open check-in, or (Head of Ushers / Administration) delete it after confirming. */
export const ServiceOptionsSheet: React.FC<{
  serviceId: string | null;
  onClose: () => void;
  onOpenCheckIn?: (serviceId: string) => void;
  onDeleted: (text: string, sub?: string) => void;
}> = ({ serviceId, onClose, onOpenCheckIn, onDeleted }) => {
  const { user, tenant, activeTenantId } = useAuth();
  const currency = tenant?.currency || 'UGX';
  const [mode, setMode] = useState<'view' | 'delete'>('view');
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [openFor, setOpenFor] = useState<string | null>(null);
  if (serviceId !== openFor) {
    setOpenFor(serviceId);
    setMode('view');
    setReason('');
    setTyped('');
  }
  const srv = serviceId ? AttendanceAndMemberService.getServices(activeTenantId).find((s) => s.id === serviceId) ?? null : null;
  if (!srv) return null;
  const impact = AttendanceAndMemberService.serviceDeleteImpact(activeTenantId, srv.id);
  const creator = PlatformService.getUsersForTenant(activeTenantId).find((u) => u.id === srv.createdBy)?.fullName.split(' ')[0];
  const canDelete = canDeleteService(user?.role);
  const head = (
    <div className="flex items-center gap-3">
      <Tile icon={CalendarDays} size={44} />
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="text-base font-semibold truncate">{srv.title}</span>
        <span className="oc-sub truncate">
          {formatDate(srv.serviceDate)} · {CAT[srv.category] ?? srv.category}
          {creator ? ` · created by ${creator}` : ''}
        </span>
      </span>
    </div>
  );
  const parts = [
    `${impact.checkIns} member check-in${impact.checkIns === 1 ? '' : 's'}`,
    impact.firstTimers ? `${impact.firstTimers} first-timer visit${impact.firstTimers === 1 ? '' : 's'}` : '',
    impact.children ? `${impact.children} children’s check-in${impact.children === 1 ? '' : 's'}` : '',
  ].filter(Boolean);

  if (mode === 'delete') {
    const ready = typed.trim().toUpperCase() === 'DELETE' && reason.trim().length > 0 && !busy;
    return (
      <MobileSheet open onClose={onClose} title="Delete this service?" subtitle={`${srv.title} · ${formatDate(srv.serviceDate)}`}>
        <div className="flex flex-col gap-4">
          {head}
          <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#FDECEA] text-[#8F1D14] text-sm leading-snug">
            <b>This removes the service and everything checked in to it:</b>
            <br />
            {parts.join(' · ')}.
            <br />
            Attendance percentages and reports update for everyone.
          </p>
          {impact.moneyCount > 0 && (
            <p className="m-0 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm leading-snug">
              {currency} {num(impact.money)} recorded for this service <b>stays in Finance</b>, marked “service deleted”, so your money records stay complete.
            </p>
          )}
          <TextAreaInput label="Reason" value={reason} onChange={setReason} placeholder="e.g. Created twice by mistake" rows={2} />
          <TextInput label="Type DELETE to confirm" value={typed} onChange={setTyped} placeholder="DELETE" />
          <button
            type="button"
            disabled={!ready}
            onClick={async () => {
              setBusy(true);
              try {
                await AttendanceAndMemberService.deleteService(activeTenantId, srv.id);
                onDeleted(
                  `Service deleted · ${srv.title}`,
                  `${formatDate(srv.serviceDate)} · ${impact.checkIns} check-in${impact.checkIns === 1 ? '' : 's'} removed.${impact.moneyCount ? ' Its money stays in Finance.' : ''}`
                );
              } finally {
                setBusy(false);
              }
            }}
            className="oc-press h-14 rounded-2xl bg-church-neg text-white font-bold text-base inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Trash2 className="w-5 h-5" /> {busy ? 'Deleting…' : 'Delete service'}
          </button>
          <button type="button" onClick={() => setMode('view')} className="self-center text-[15px] font-semibold text-church-muted">
            Keep it
          </button>
        </div>
      </MobileSheet>
    );
  }

  return (
    <MobileSheet open onClose={onClose} title="Service" subtitle={srv.title}>
      <div className="flex flex-col gap-4">
        {head}
        <div className="flex flex-col">
          {[
            ['Checked in', `${impact.checkIns} member${impact.checkIns === 1 ? '' : 's'}`],
            ['First timers', String(impact.firstTimers)],
            ['Children', String(impact.children)],
            ['Money recorded', impact.moneyCount ? `${currency} ${num(impact.money)}` : '—'],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2.5 border-t border-church-line text-[15px]">
              <span className="text-church-muted">{k}</span>
              <span className="font-semibold">{v}</span>
            </div>
          ))}
        </div>
        {onOpenCheckIn && (
          <button type="button" onClick={() => onOpenCheckIn(srv.id)} className="oc-btn-primary w-full !h-14 !text-base">
            <ArrowRight className="w-5 h-5" /> Open check-in
          </button>
        )}
        {canDelete && (
          <>
            <button
              type="button"
              onClick={() => setMode('delete')}
              className="oc-press h-[52px] rounded-2xl bg-[#FDECEA] text-church-neg font-bold text-base inline-flex items-center justify-center gap-2"
            >
              <Trash2 className="w-5 h-5" /> Delete service
            </button>
            <span className="oc-sub text-center text-[13px]">Only Administration and the Head of Ushers &amp; Airport Stars can delete a service.</span>
          </>
        )}
      </div>
    </MobileSheet>
  );
};
