import { BirthdayInput } from '@/components/BirthdayInput';
import React, { useEffect, useState } from 'react';
import { Check, KeyRound, Mail, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import {
  DepartmentService,
  FellowshipService,
  MemberDirectoryService,
  PlatformService,
  SetupService,
} from '@/services/churchService';
import { DepartmentCode, FellowshipUnitType, UserRole } from '@/shared/enums';
import { ROLE_LABELS } from '@/shared/formatters';
import { Department, Member, ServingMember, User } from '@/shared/types';
import { Avatar, Segment } from '@/components/ui/kit';
import { MobileSheet, PhoneInput, SelectInput, TextInput } from '@/components/ui/FormControls';

/* ── 1. Edit Church Member Sheet ─────────────────────────────────────────── */

export const EditMemberSheet: React.FC<{
  member: Member | null;
  onClose: () => void;
  onSaved?: (updated: Member) => void;
}> = ({ member, onClose, onSaved }) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState<'Male' | 'Female'>('Female');
  const [area, setArea] = useState('');
  const [bacentaId, setBacentaId] = useState('');
  const [campusId, setCampusId] = useState('');
  const [isFirstTimer, setIsFirstTimer] = useState(false);
  const [bday, setBday] = useState<{ d: number | null; m: number | null }>({ d: null, m: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!member) return;
    setName(member.fullName);
    setPhone(member.phoneNumber);
    setGender(member.gender || 'Female');
    setArea(member.residence || '');
    setBacentaId(member.bacentaId || '');
    setCampusId(member.campusId || '');
    setIsFirstTimer(Boolean(member.isFirstTimer));
    setBday({ d: member.birthDay ?? null, m: member.birthMonth ?? null });
    setError('');
  }, [member]);

  if (!member) return null;

  const bacentas = FellowshipService.getUnits(member.tenantId, FellowshipUnitType.BACENTA);
  const campuses = FellowshipService.getUnits(member.tenantId, FellowshipUnitType.CAMPUS);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      setError('Full name and phone number are required.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const updated = await MemberDirectoryService.updateMember(member.id, {
        fullName: name,
        phoneNumber: phone,
        gender,
        residence: area,
        bacentaId: bacentaId || null,
        campusId: campusId || null,
        isFirstTimer,
        birthDay: bday.d,
        birthMonth: bday.m,
      });
      onSaved?.(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update member information.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <MobileSheet
      open={Boolean(member)}
      onClose={onClose}
      title="Edit member"
      subtitle="Changes update everywhere across the church immediately."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
        <div className="flex items-center gap-3 px-3.5 py-3 rounded-2xl bg-[#F6F7F3]">
          <Avatar name={name || member.fullName} size={42} />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-[15px] font-semibold truncate">{name || member.fullName}</span>
            <span className="oc-sub truncate">{phone || member.phoneNumber}</span>
          </span>
        </div>

        <TextInput
          label="Full name"
          value={name}
          onChange={setName}
          placeholder="e.g. Faith Namutebi"
          required
        />
        <PhoneInput
          label="Phone number"
          value={phone}
          onChange={setPhone}
          placeholder="+256 7…"
          required
        />
        <div className="grid grid-cols-2 gap-3">
          <SelectInput
            label="Gender"
            value={gender}
            onChange={(v) => setGender(v as 'Male' | 'Female')}
            options={[
              { value: 'Female', label: 'Female' },
              { value: 'Male', label: 'Male' },
            ]}
          />
          <TextInput
            label="Area / Residence"
            value={area}
            onChange={setArea}
            placeholder="e.g. Ntinda"
          />
        </div>

        <BirthdayInput day={bday.d} month={bday.m} onChange={(d, m) => setBday({ d, m })} />

        <SelectInput
          label="Bacenta"
          value={bacentaId}
          onChange={setBacentaId}
          options={[
            { value: '', label: 'Unassigned' },
            ...bacentas.map((b) => ({ value: b.id, label: b.name })),
          ]}
        />

        {campuses.length > 0 && (
          <SelectInput
            label="Campus (optional)"
            value={campusId}
            onChange={setCampusId}
            options={[
              { value: '', label: 'None' },
              ...campuses.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        )}

        <label className="flex items-center gap-3 p-3.5 rounded-2xl bg-[#F1F9E6] cursor-pointer">
          <input
            type="checkbox"
            checked={isFirstTimer}
            onChange={(e) => setIsFirstTimer(e.target.checked)}
            className="w-5 h-5 accent-church-forest"
          />
          <span className="flex-1 flex flex-col gap-0.5">
            <span className="text-[15px] font-semibold">First time at church</span>
            <span className="oc-sub">Tele Pastoring follows up first-timers</span>
          </span>
        </label>

        {error && (
          <p role="alert" className="m-0 px-3.5 py-2.5 rounded-xl bg-church-negSoft text-sm text-[#8F1D14]">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy} className="oc-btn-primary w-full disabled:opacity-60">
          {busy ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </form>
    </MobileSheet>
  );
};

/* ── 2. Edit Team Member Sheet (ServingMember + User dashboard login) ───── */

const DEFAULT_DEPT_LOGIN_ROLES: Record<string, { hod: UserRole; member: UserRole }> = {
  [DepartmentCode.ADMIN]: { hod: UserRole.ADMIN, member: UserRole.ADMIN },
  [DepartmentCode.FINANCE]: { hod: UserRole.FINANCE_HOD, member: UserRole.FINANCE_OFFICER },
  [DepartmentCode.BACENTA]: { hod: UserRole.BACENTA_HOD, member: UserRole.BACENTA_LEADER },
  [DepartmentCode.AIRPORT_STARS]: { hod: UserRole.AIRPORT_HOD, member: UserRole.AIRPORT_MEMBER },
  [DepartmentCode.TELE_PASTORING]: { hod: UserRole.TELE_HOD, member: UserRole.TELE_PASTOR },
  [DepartmentCode.CHILDRENS_CHURCH]: { hod: UserRole.CHILDREN_HOD, member: UserRole.CHILDREN_WORKER },
  [DepartmentCode.CAMPUSES]: { hod: UserRole.CAMPUS_HOD, member: UserRole.CAMPUS_LEADER },
  [DepartmentCode.DISCIPLESHIP]: { hod: UserRole.DISCIPLESHIP_HOD, member: UserRole.DISCIPLESHIP_MEMBER },
  [DepartmentCode.CUSTOM]: { hod: UserRole.DEPT_HOD, member: UserRole.DEPT_MEMBER },
};

export type TeamEditTarget =
  | {
      kind: 'serving';
      serving: ServingMember;
      member: Member;
      login?: User | null;
    }
  | {
      kind: 'login';
      login: User;
    };

export const EditTeamMemberSheet: React.FC<{
  target: TeamEditTarget | null;
  allowDepartmentChange?: boolean;
  allowSystemRoleChange?: boolean;
  allowRemoveFromTeam?: boolean;
  onClose: () => void;
  onSaved?: (message: string) => void;
  onRemoved?: (message: string) => void;
}> = ({
  target,
  allowDepartmentChange = false,
  allowSystemRoleChange = false,
  allowRemoveFromTeam = true,
  onClose,
  onSaved,
  onRemoved,
}) => {
  const { user: currentUser, activeTenantId } = useAuth();

  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [gender, setGender] = useState<'Male' | 'Female'>('Female');
  const [residence, setResidence] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [servingRole, setServingRole] = useState<'HOD' | 'Coordinator' | 'Member'>('Member');
  const [hasLogin, setHasLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [systemRole, setSystemRole] = useState<UserRole>(UserRole.AIRPORT_MEMBER);
  const [loginActive, setLoginActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [inviteNote, setInviteNote] = useState('');
  const [error, setError] = useState('');

  const tenantId =
    target?.kind === 'serving'
      ? target.serving.tenantId
      : target?.login.tenantId || activeTenantId;

  const departments: Department[] = tenantId ? DepartmentService.getDepartments(tenantId) : [];

  useEffect(() => {
    if (!target) return;
    setError('');
    setInviteNote('');
    if (target.kind === 'serving') {
      setFullName(target.member.fullName);
      setPhoneNumber(target.member.phoneNumber);
      setGender(target.member.gender || 'Female');
      setResidence(target.member.residence || '');
      setDepartmentId(target.serving.departmentId);
      setServingRole(target.serving.servingRole);
      if (target.login) {
        setHasLogin(true);
        setEmail(target.login.email);
        setSystemRole(target.login.role);
        setLoginActive(target.login.isActive);
      } else {
        setHasLogin(false);
        setEmail('');
        const dept = departments.find((d) => d.id === target.serving.departmentId);
        const mapped = DEFAULT_DEPT_LOGIN_ROLES[dept?.code ?? DepartmentCode.CUSTOM];
        setSystemRole(target.serving.servingRole === 'HOD' ? mapped.hod : mapped.member);
        setLoginActive(true);
      }
    } else {
      setFullName(target.login.fullName);
      setPhoneNumber(target.login.phoneNumber || '');
      setDepartmentId(target.login.departmentId || '');
      setHasLogin(true);
      setEmail(target.login.email);
      setSystemRole(target.login.role);
      setLoginActive(target.login.isActive);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  if (!target) return null;

  const existingLogin = target.kind === 'serving' ? target.login ?? null : target.login;
  const isEditingSelf = Boolean(existingLogin && currentUser?.id === existingLogin.id);
  const isSelfAdmin = isEditingSelf && existingLogin?.role === UserRole.ADMIN;

  const emailChanged =
    Boolean(existingLogin) && email.trim().toLowerCase() !== existingLogin!.email.toLowerCase();

  const resolveDefaultRoleForDept = (deptId: string, sRole: 'HOD' | 'Coordinator' | 'Member'): UserRole => {
    const dept = departments.find((d) => d.id === deptId);
    const mapped = DEFAULT_DEPT_LOGIN_ROLES[dept?.code ?? DepartmentCode.CUSTOM] ?? {
      hod: UserRole.DEPT_HOD,
      member: UserRole.DEPT_MEMBER,
    };
    return sRole === 'HOD' ? mapped.hod : mapped.member;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setError('Full name is required.');
      return;
    }
    if (target.kind === 'serving' && !phoneNumber.trim()) {
      setError('Phone number is required.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if ((target.kind === 'login' || hasLogin) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      setError('Enter a valid Google email address.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      let sentNewInvite = false;

      if (target.kind === 'serving') {
        // 1. Update underlying church Member record
        const updatedMember = await MemberDirectoryService.updateMember(target.member.id, {
          fullName,
          phoneNumber,
          gender,
          residence,
        });

        let linkedUserId: string | null = existingLogin?.id ?? target.serving.userId ?? null;
        const chosenRole = allowSystemRoleChange
          ? systemRole
          : resolveDefaultRoleForDept(departmentId, servingRole);

        // 2. Update or create dashboard login if enabled
        if (existingLogin) {
          const res = await PlatformService.updateUser(existingLogin.id, {
            fullName: updatedMember.fullName,
            phoneNumber: updatedMember.phoneNumber,
            email: cleanEmail,
            role: isSelfAdmin ? UserRole.ADMIN : chosenRole,
            departmentId: departmentId || null,
            isActive: isEditingSelf ? true : hasLogin ? loginActive : false,
          });
          if (res.invite?.sent) sentNewInvite = true;
        } else if (hasLogin && cleanEmail) {
          const created = PlatformService.createUser({
            tenantId: target.serving.tenantId,
            fullName: updatedMember.fullName,
            email: cleanEmail,
            phoneNumber: updatedMember.phoneNumber,
            role: chosenRole,
            departmentId: departmentId || null,
          });
          linkedUserId = created.id;
          sentNewInvite = true;
        }

        // 3. Update ServingMember assignment
        DepartmentService.updateServingMember(target.serving.id, {
          departmentId,
          servingRole,
          userId: linkedUserId,
        });

        onSaved?.(
          sentNewInvite
            ? `${updatedMember.fullName}’s team details were saved and a sign-in invite was sent to ${cleanEmail}.`
            : `${updatedMember.fullName}’s team details were updated.`
        );
      } else {
        // Standalone User dashboard login
        const res = await PlatformService.updateUser(target.login.id, {
          fullName,
          phoneNumber,
          email: cleanEmail,
          role: isSelfAdmin ? UserRole.ADMIN : systemRole,
          departmentId: departmentId || null,
          isActive: isEditingSelf ? true : loginActive,
        });
        if (res.invite?.sent) sentNewInvite = true;

        onSaved?.(
          sentNewInvite
            ? `${res.user.fullName}’s login was updated and an invite email was sent to ${res.user.email}.`
            : `${res.user.fullName}’s team login was updated.`
        );
      }

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save team member changes.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendInvite = async () => {
    if (!existingLogin) return;
    setResending(true);
    setError('');
    setInviteNote('');
    try {
      const res = await SetupService.resendDepartmentHeadInvite(existingLogin.id);
      setInviteNote(res.message || `Invite sent to ${existingLogin.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend invite email.');
    } finally {
      setResending(false);
    }
  };

  const handleRemoveFromTeam = () => {
    if (target.kind !== 'serving') return;
    const personName = target.member.fullName;
    DepartmentService.removeServingMember(target.serving.id);
    onRemoved?.(`${personName} was removed from this team.`);
    onClose();
  };

  return (
    <MobileSheet
      open={Boolean(target)}
      onClose={onClose}
      title="Edit team member"
      subtitle="Update their contact details, team role or dashboard login."
    >
      <form onSubmit={(e) => void handleSave(e)} className="flex flex-col gap-4">
        <div className="flex items-center gap-3 px-3.5 py-3 rounded-2xl bg-[#F6F7F3]">
          <Avatar name={fullName || 'Team'} size={42} />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="text-[15px] font-semibold truncate">{fullName || 'Team member'}</span>
            <span className="oc-sub truncate">
              {email || phoneNumber || 'No dashboard email'}
            </span>
          </span>
        </div>

        <TextInput
          label="Full name"
          value={fullName}
          onChange={setFullName}
          placeholder="e.g. Grace Akello"
          required
        />

        <PhoneInput
          label="Phone number"
          value={phoneNumber}
          onChange={setPhoneNumber}
          placeholder="+256 7…"
          required={target.kind === 'serving'}
        />

        {target.kind === 'serving' && (
          <div className="grid grid-cols-2 gap-3">
            <SelectInput
              label="Gender"
              value={gender}
              onChange={(v) => setGender(v as 'Male' | 'Female')}
              options={[
                { value: 'Female', label: 'Female' },
                { value: 'Male', label: 'Male' },
              ]}
            />
            <TextInput
              label="Area / Residence"
              value={residence}
              onChange={setResidence}
              placeholder="e.g. Entebbe"
            />
          </div>
        )}

        {(allowDepartmentChange || target.kind === 'login') && departments.length > 0 && (
          <SelectInput
            label="Department"
            value={departmentId}
            onChange={(nextDeptId) => {
              setDepartmentId(nextDeptId);
              if (target.kind === 'serving' && !allowSystemRoleChange) {
                setSystemRole(resolveDefaultRoleForDept(nextDeptId, servingRole));
              }
            }}
            options={[
              ...(target.kind === 'login' ? [{ value: '', label: 'Church-wide / Administration' }] : []),
              ...departments.map((d) => ({ value: d.id, label: d.name })),
            ]}
          />
        )}

        {target.kind === 'serving' && (
          <div className="flex flex-col gap-1.5">
            <span className="oc-label">Role in team</span>
            <Segment
              options={[
                { value: 'Member', label: 'Member' },
                { value: 'Coordinator', label: 'Coordinator' },
                { value: 'HOD', label: 'HOD' },
              ]}
              value={servingRole}
              onChange={(v) => {
                const nextRole = v as 'HOD' | 'Coordinator' | 'Member';
                setServingRole(nextRole);
                if (!allowSystemRoleChange) {
                  setSystemRole(resolveDefaultRoleForDept(departmentId, nextRole));
                }
              }}
            />
          </div>
        )}

        {/* Dashboard Login Section */}
        {target.kind === 'serving' && !existingLogin ? (
          <div className="flex items-center gap-3 px-3.5 py-3 rounded-2xl bg-church-soft">
            <KeyRound className="w-5 h-5 text-church-muted shrink-0" />
            <span className="flex-1 flex flex-col">
              <span className="text-[15px] font-semibold">Give them a dashboard login</span>
              <span className="oc-sub">They’ll sign in with Google to access their dashboard.</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={hasLogin}
              aria-label="Give a dashboard login"
              onClick={() => setHasLogin((v) => !v)}
              className={`w-[50px] h-[30px] rounded-full p-[3px] flex shrink-0 transition-colors ${
                hasLogin ? 'bg-church-lime justify-end' : 'bg-[#DADDD6] justify-start'
              }`}
            >
              <span className="w-6 h-6 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.2)]" />
            </button>
          </div>
        ) : null}

        {(target.kind === 'login' || hasLogin || existingLogin) && (
          <div className="flex flex-col gap-3 p-3.5 rounded-2xl bg-church-limeSoft/65 border border-church-limeLine">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#2F6B0A]">
                <Mail className="w-3.5 h-3.5" /> Dashboard login
              </span>
              {existingLogin && !isEditingSelf && (
                <button
                  type="button"
                  onClick={() => void handleResendInvite()}
                  disabled={resending}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-church-emerald hover:underline disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                  {resending ? 'Sending…' : 'Resend invite'}
                </button>
              )}
            </div>

            <TextInput
              label="Google sign-in email"
              type="email"
              value={email}
              onChange={setEmail}
              placeholder="name@gmail.com"
              helperText={
                emailChanged
                  ? 'Saving will send a fresh sign-in invite to this new Google email.'
                  : undefined
              }
              required
            />

            {(allowSystemRoleChange || target.kind === 'login') && !isSelfAdmin && (
              <SelectInput
                label="Dashboard access role"
                value={systemRole}
                onChange={(v) => setSystemRole(v as UserRole)}
                options={Object.entries(ROLE_LABELS)
                  .filter(([k]) => k !== UserRole.PLATFORM_ADMIN)
                  .map(([value, label]) => ({ value, label }))}
              />
            )}

            {existingLogin && !isEditingSelf && (
              <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
                <span className="flex flex-col">
                  <span className="text-sm font-semibold text-church-text">Login active</span>
                  <span className="text-xs text-church-muted">
                    Turn off to pause their dashboard access without deleting records
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={loginActive && hasLogin}
                  onChange={(e) => {
                    setLoginActive(e.target.checked);
                    setHasLogin(e.target.checked || Boolean(existingLogin));
                  }}
                  className="w-5 h-5 accent-church-forest shrink-0"
                />
              </label>
            )}
          </div>
        )}

        {inviteNote && (
          <p role="status" className="m-0 px-3.5 py-2.5 rounded-xl bg-church-posSoft text-sm font-medium text-[#0E5A37] flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" /> {inviteNote}
          </p>
        )}

        {error && (
          <p role="alert" className="m-0 px-3.5 py-2.5 rounded-xl bg-church-negSoft text-sm text-[#8F1D14]">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy} className="oc-btn-primary w-full disabled:opacity-60">
          {busy ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
          {busy ? 'Saving…' : 'Save changes'}
        </button>

        {target.kind === 'serving' && allowRemoveFromTeam && (
          <button
            type="button"
            onClick={handleRemoveFromTeam}
            disabled={busy}
            className="oc-btn w-full bg-white text-church-neg border-[1.5px] border-[#F4C7C3]"
          >
            <Trash2 className="w-4 h-4" /> Remove from team
          </button>
        )}
      </form>
    </MobileSheet>
  );
};
