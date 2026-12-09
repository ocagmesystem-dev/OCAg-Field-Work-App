import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  Mail,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { UNASSIGNED_OFFICE } from '../../data/maasinBarangays';
import {
  adminDeleteOffice,
  adminSaveOffice,
  BOOTSTRAP_ADMIN_EMAIL,
} from '../../lib/firebase';
import {
  AdminUser,
  OfficeRecord,
  WorkerProfile,
} from '../../types/fieldWork';

interface OfficesManagementPanelProps {
  offices: OfficeRecord[];
  workers: WorkerProfile[];
  adminUsers: AdminUser[];
  officeStats: Map<string, { workersCount: number; activitiesCount: number }>;
  onInspectOfficeData: (officeName: string) => void;
}

export const OfficesManagementPanel: React.FC<OfficesManagementPanelProps> = ({
  offices,
  workers,
  adminUsers,
  officeStats,
  onInspectOfficeData,
}) => {
  const [editingOffice, setEditingOffice] = useState<OfficeRecord | null>(null);
  const [officeName, setOfficeName] = useState('');
  const [officeDescription, setOfficeDescription] = useState('');
  const [assignMode, setAssignMode] = useState<'manual' | 'existing'>('manual');
  const [selectedWorkerUid, setSelectedWorkerUid] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');

  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const nonBootstrapWorkers = useMemo(
    () =>
      workers.filter(
        (w) => w.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      ),
    [workers]
  );

  const adminByUid = useMemo(() => {
    const map = new Map<string, AdminUser>();
    for (const adm of adminUsers) {
      map.set(adm.uid, adm);
    }
    return map;
  }, [adminUsers]);

  const adminByEmail = useMemo(() => {
    const map = new Map<string, AdminUser>();
    for (const adm of adminUsers) {
      map.set(adm.email.trim().toLowerCase(), adm);
    }
    return map;
  }, [adminUsers]);

  const resetForm = () => {
    setEditingOffice(null);
    setOfficeName('');
    setOfficeDescription('');
    setAssignMode('manual');
    setSelectedWorkerUid('');
    setAdminName('');
    setAdminEmail('');
  };

  const handleSelectExistingWorker = (uid: string) => {
    setSelectedWorkerUid(uid);
    const matched = nonBootstrapWorkers.find((w) => w.uid === uid);
    if (matched) {
      setAdminName(matched.fullName);
      setAdminEmail(matched.email);
    }
  };

  const handleEditOffice = (office: OfficeRecord) => {
    setFeedback(null);
    setEditingOffice(office);
    setOfficeName(office.name);
    setOfficeDescription(office.description || '');
    const matchedWorker = nonBootstrapWorkers.find(
      (w) =>
        (office.adminUid && w.uid === office.adminUid) ||
        (office.adminEmail &&
          w.email.trim().toLowerCase() === office.adminEmail.trim().toLowerCase())
    );
    if (matchedWorker) {
      setAssignMode('existing');
      setSelectedWorkerUid(matchedWorker.uid);
    } else {
      setAssignMode('manual');
      setSelectedWorkerUid('');
    }
    setAdminName(office.adminName || '');
    setAdminEmail(office.adminEmail || '');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const trimmedName = officeName.trim();
    if (trimmedName.length < 2 || trimmedName === UNASSIGNED_OFFICE) {
      setFeedback({
        type: 'err',
        text: 'Please enter a valid Office / Division name (at least 2 characters).',
      });
      return;
    }

    const trimmedEmail = adminEmail.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes('@') || trimmedEmail.length < 5) {
      setFeedback({
        type: 'err',
        text: 'Please enter the Google email address of the Designated Office Admin.',
      });
      return;
    }

    const duplicate = offices.find(
      (o) =>
        o.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
        o.id !== editingOffice?.id
    );
    if (duplicate) {
      setFeedback({
        type: 'err',
        text: `An office named "${duplicate.name}" already exists. Each office must have a unique name.`,
      });
      return;
    }

    const duplicateAdmin = offices.find(
      (o) =>
        o.adminEmail.trim().toLowerCase() === trimmedEmail &&
        o.id !== editingOffice?.id
    );
    if (duplicateAdmin) {
      setFeedback({
        type: 'err',
        text: `${trimmedEmail} is already assigned as Designated Admin for "${duplicateAdmin.name}". Appoint a unique admin email per office.`,
      });
      return;
    }

    setSaving(true);
    try {
      const saved = await adminSaveOffice({
        existingOffice: editingOffice,
        name: trimmedName,
        description: officeDescription,
        adminUid: assignMode === 'existing' ? selectedWorkerUid : undefined,
        adminEmail,
        adminName,
        knownWorkers: workers,
        knownAdmins: adminUsers,
      });
      setFeedback({
        type: 'ok',
        text: saved.adminEmail
          ? `${editingOffice ? 'Updated' : 'Added'} office "${saved.name}" with Designated Admin ${saved.adminName} (${saved.adminEmail}).`
          : `${editingOffice ? 'Updated' : 'Added'} office "${saved.name}".`,
      });
      resetForm();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save office.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOffice = async (office: OfficeRecord) => {
    setFeedback(null);
    setDeletingId(office.id);
    try {
      await adminDeleteOffice(office, adminUsers);
      if (editingOffice?.id === office.id) {
        resetForm();
      }
      setConfirmDeleteId(null);
      setFeedback({
        type: 'ok',
        text: `Removed office "${office.name}" and revoked its designated office admin access.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to delete office.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const matchedEmailWorker = useMemo(() => {
    const clean = adminEmail.trim().toLowerCase();
    if (!clean) return null;
    return (
      nonBootstrapWorkers.find((w) => w.email.trim().toLowerCase() === clean) ||
      null
    );
  }, [adminEmail, nonBootstrapWorkers]);

  return (
    <div className="space-y-6">
      {/* Add / Edit Office & Designated Admin Card */}
      <section className="bg-white border border-[#D9E2D6] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#D9E2D6] bg-gradient-to-r from-[#EFF7EF] via-white to-[#FEF9E7] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#166B1A] text-white flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4 text-[#F0B418]" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F1F14]">
                {editingOffice
                  ? `Edit Office: ${editingOffice.name}`
                  : 'Add Office & Designate Office Admin'}
              </h2>
              <p className="text-xs text-slate-600">
                Create an Office and assign its Designated Admin. Designated Office Admins can only view and manage records within their assigned Office.
              </p>
            </div>
          </div>
          {editingOffice && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#CBDAC7] bg-white text-xs font-semibold text-[#145318] hover:bg-[#F5F9F2]"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#0F1F14] mb-1.5">
                Office / Section Name
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={officeName}
                onChange={(e) => setOfficeName(e.target.value)}
                placeholder="e.g., Fisheries & Aquaculture Division"
                className="w-full min-h-[42px] rounded-xl border border-[#CBDAC7] px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F1F14] mb-1.5">
                Office Mandate / Notes (Optional)
              </label>
              <input
                type="text"
                maxLength={200}
                value={officeDescription}
                onChange={(e) => setOfficeDescription(e.target.value)}
                placeholder="e.g., Coastal monitoring & aquaculture operations"
                className="w-full min-h-[42px] rounded-xl border border-[#CBDAC7] px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#F5F9F2] border border-[#CBDAC7] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-[#145318] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#166B1A]" />
                  Designated Office Admin
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Pick a registered personnel account or manually enter a Google email address.
                </p>
              </div>

              <div className="inline-flex items-center gap-1 p-1 bg-[#E6EFE3] rounded-xl self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setAssignMode('manual')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    assignMode === 'manual'
                      ? 'bg-[#166B1A] text-white'
                      : 'text-[#145318] hover:bg-white/70'
                  }`}
                >
                  Enter Manually
                </button>
                <button
                  type="button"
                  onClick={() => setAssignMode('existing')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    assignMode === 'existing'
                      ? 'bg-[#166B1A] text-white'
                      : 'text-[#145318] hover:bg-white/70'
                  }`}
                >
                  Select Registered User
                </button>
              </div>
            </div>

            {assignMode === 'existing' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Registered Employee Account
                </label>
                <select
                  value={selectedWorkerUid}
                  onChange={(e) => handleSelectExistingWorker(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                >
                  <option value="">
                    {nonBootstrapWorkers.length > 0
                      ? 'Choose a registered worker to designate as Office Admin...'
                      : 'No registered workers yet — use Enter Manually'}
                  </option>
                  {nonBootstrapWorkers.map((w) => (
                    <option key={w.uid} value={w.uid}>
                      {w.fullName} — {w.email} ({w.employeeId} · {w.department})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Designated Admin Full Name
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  placeholder="e.g., Maria Santos"
                  className="w-full min-h-[40px] rounded-xl border border-[#CBDAC7] bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Designated Admin Google Email
                </label>
                <input
                  type="email"
                  required
                  maxLength={150}
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin.office@gmail.com"
                  className="w-full min-h-[40px] rounded-xl border border-[#CBDAC7] bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                />
              </div>
            </div>

            {adminEmail.trim() && (
              <div className="text-[11px] flex items-center gap-1.5">
                {matchedEmailWorker ? (
                  <span className="text-[#145318] font-medium inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#166B1A]" />
                    Matches registered user ({matchedEmailWorker.fullName}) — Office Admin access activates immediately.
                  </span>
                ) : (
                  <span className="text-[#784905] font-medium inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-[#925808]" />
                    Not registered yet — Office Admin access will activate automatically on first Google sign-in.
                  </span>
                )}
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`rounded-xl px-4 py-3 text-xs border ${
                feedback.type === 'ok'
                  ? 'bg-[#EFF7EF] border-[#BBD9BC] text-[#145318]'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#115515] disabled:opacity-50 transition-colors"
            >
              {editingOffice ? (
                <CheckCircle2 className="w-4 h-4 text-[#F0B418]" />
              ) : (
                <Plus className="w-4 h-4 text-[#F0B418]" />
              )}
              {saving
                ? 'Saving Office...'
                : editingOffice
                  ? 'Save Office Changes'
                  : 'Add Office & Assign Admin'}
            </button>

            {editingOffice && (
              <button
                type="button"
                onClick={resetForm}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-[#CBDAC7] text-xs font-semibold text-slate-700 hover:bg-[#F5F9F2]"
              >
                Reset Form
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Configured Offices Directory */}
      <section className="bg-white border border-[#D9E2D6] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#D9E2D6] bg-[#F5F9F2] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0F1F14]">
              Configured Offices & Designated Admins ({offices.length})
            </h2>
            <p className="text-xs text-slate-600">
              Each Designated Office Admin is strictly isolated to their office’s workers, field reports, GPS map pins, field work plans, and DTR exports.
            </p>
          </div>
        </div>

        {offices.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              No unique offices added yet
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Add a unique Office above and appoint its Designated Office Admin. Created offices will automatically populate the Assigned Office dropdown in Employees &amp; Access.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E5ECE2]">
            {offices.map((office) => {
              const stats = officeStats.get(office.name) || {
                workersCount: 0,
                activitiesCount: 0,
              };
              const emailKey = office.adminEmail.trim().toLowerCase();
              const activeAdmin =
                (office.adminUid ? adminByUid.get(office.adminUid) : undefined) ||
                (emailKey ? adminByEmail.get(emailKey) : undefined);

              return (
                <div
                  key={office.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#FAFDF8]"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#0F1F14]">
                        {office.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-[#EFF7EF] border border-[#BBD9BC] text-[11px] font-semibold text-[#145318] tabular-nums">
                        {stats.workersCount} staff · {stats.activitiesCount} logs
                      </span>
                      {!office.adminEmail ? (
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600">
                          No Admin Assigned
                        </span>
                      ) : activeAdmin ? (
                        <span className="px-2 py-0.5 rounded-md bg-[#EFF8FC] border border-[#BAE0F0] text-[11px] font-semibold text-[#075985] inline-flex items-center gap-1">
                          <UserCheck className="w-3 h-3" />
                          Active Office Admin
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-[#FEF9E7] border border-[#E9CA79] text-[11px] font-semibold text-[#784905] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Pending First Sign-In
                        </span>
                      )}
                    </div>

                    {office.description && (
                      <p className="text-xs text-slate-600">{office.description}</p>
                    )}

                    {office.adminEmail && (
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 pt-0.5">
                        <span className="font-semibold text-[#0F1F14]">
                          Admin: {office.adminName || office.adminEmail}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 inline-flex items-center gap-1">
                          <Mail className="w-3 h-3 text-[#166B1A]" />
                          {office.adminEmail}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onInspectOfficeData(office.name)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EFF7EF] border border-[#BBD9BC] text-xs font-semibold text-[#145318] hover:bg-[#DFEFDF]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View Office Data
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEditOffice(office)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>

                    {confirmDeleteId === office.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingId === office.id}
                          onClick={() => handleDeleteOffice(office)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                        >
                          {deletingId === office.id ? 'Removing...' : 'Confirm Remove'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === office.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(office.id)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
