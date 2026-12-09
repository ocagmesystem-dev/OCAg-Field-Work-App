import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldAlert,
  Trash2,
  User,
  UserCheck,
} from 'lucide-react';
import {
  CITY_AGRICULTURIST_OFFICE,
  isAssignedOffice,
  UNASSIGNED_OFFICE,
} from '../../data/maasinBarangays';
import {
  compressProfilePhoto,
  MAX_PHOTO_FILE_SIZE_MB,
  safeJpegDataUrl,
} from '../../lib/cameraGps';
import { fetchOfficesList, registerWorkerProfile } from '../../lib/firebase';
import { AdminRole, WorkerProfile } from '../../types/fieldWork';
import {
  BarangayCoverageDropdown,
  MAX_COVERAGE_BARANGAYS,
  parseBarangayCoverage,
} from '../shared/BarangayCoverageDropdown';

interface WorkerRegistrationCardProps {
  uid: string;
  email: string;
  displayName: string;
  isAdminUser: boolean;
  adminRole?: AdminRole | null;
  adminOffice?: string | null;
  existingProfile: WorkerProfile | null;
  onSaved: (profile: WorkerProfile) => void;
  onClose?: () => void;
}

export const WorkerRegistrationCard: React.FC<WorkerRegistrationCardProps> = ({
  uid,
  email,
  displayName,
  isAdminUser,
  adminRole,
  adminOffice,
  existingProfile,
  onSaved,
  onClose,
}) => {
  const isMainAdminUser = isAdminUser && adminRole !== 'office_admin';
  const isLockedOfficeAdmin =
    isAdminUser && adminRole === 'office_admin' && Boolean(adminOffice);

  const [fullName, setFullName] = useState(
    existingProfile?.fullName || displayName || ''
  );
  const [employeeId, setEmployeeId] = useState(
    existingProfile?.employeeId || `MSN-${uid.slice(0, 5).toUpperCase()}`
  );
  const [designation, setDesignation] = useState(
    existingProfile?.designation || 'Agricultural Field Technician'
  );
  const [department, setDepartment] = useState(
    isLockedOfficeAdmin
      ? adminOffice!
      : existingProfile?.department ||
          (isMainAdminUser ? CITY_AGRICULTURIST_OFFICE : UNASSIGNED_OFFICE)
  );
  const [createdOfficeNames, setCreatedOfficeNames] = useState<string[]>([]);

  useEffect(() => {
    if (!isMainAdminUser) return;
    let active = true;
    fetchOfficesList().then((list) => {
      if (active) {
        setCreatedOfficeNames(list.map((o) => o.name).filter(Boolean));
      }
    });
    return () => {
      active = false;
    };
  }, [isMainAdminUser]);
  const [contactNumber, setContactNumber] = useState(
    existingProfile?.contactNumber || ''
  );
  const [selectedBarangays, setSelectedBarangays] = useState<string[]>(() =>
    parseBarangayCoverage(existingProfile?.assignedZone)
  );
  const [profilePhotoData, setProfilePhotoData] = useState(
    existingProfile?.profilePhotoData || ''
  );
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const isApprovedLocked = Boolean(
    existingProfile && existingProfile.status === 'approved' && !isAdminUser
  );
  const isSuspendedLocked = Boolean(
    existingProfile && existingProfile.status === 'suspended' && !isAdminUser
  );
  const safePhotoSrc = safeJpegDataUrl(profilePhotoData);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setPhotoError('');
    setProcessingPhoto(true);
    try {
      const compressed = await compressProfilePhoto(file);
      setProfilePhotoData(compressed);
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : 'Failed to process profile photo.'
      );
    } finally {
      setProcessingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSavedNotice('');

    if (fullName.trim().length < 2) {
      setErrorMsg('Please enter your full name.');
      return;
    }
    if (employeeId.trim().length < 2) {
      setErrorMsg('Please enter your Employee ID.');
      return;
    }
    if (contactNumber.trim().length < 7) {
      setErrorMsg(
        'Please enter a valid contact number (at least 7 characters).'
      );
      return;
    }
    if (
      selectedBarangays.length < 1 ||
      selectedBarangays.length > MAX_COVERAGE_BARANGAYS
    ) {
      setErrorMsg(
        `Please select between 1 and ${MAX_COVERAGE_BARANGAYS} barangays for Area Coverage.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const saved = await registerWorkerProfile({
        uid,
        email,
        fullName,
        employeeId,
        designation,
        department: isLockedOfficeAdmin
          ? adminOffice!
          : isMainAdminUser
            ? department
            : existingProfile?.department || UNASSIGNED_OFFICE,
        contactNumber,
        assignedZone: selectedBarangays.join(', '),
        profilePhotoData,
        isAdminUser,
        adminRole,
        adminOffice,
        existingProfile,
      });
      setSavedNotice(
        existingProfile
          ? 'Profile updated successfully.'
          : isAdminUser
            ? 'Worker profile registered and activated.'
            : 'Registration submitted. Awaiting Admin approval.'
      );
      onSaved(saved);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to save registration.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-white border border-[#D9E2D6] rounded-2xl p-6 sm:p-8 max-w-2xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <div className="text-xs font-semibold text-[#166B1A]">
            {CITY_AGRICULTURIST_OFFICE} · Maasin City
          </div>
          <h2 className="text-xl font-bold text-[#0F1F14] mt-1">
            {existingProfile
              ? 'Employee Registration & Profile'
              : 'Field Worker Registration'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Exclusive registration for field personnel under the{' '}
            <span className="font-medium text-slate-800">
              {CITY_AGRICULTURIST_OFFICE}
            </span>
            . Access is managed by the system administrator.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-[#CBDAC7] text-xs font-medium text-[#145318] hover:bg-[#F5F9F2]"
          >
            Close
          </button>
        )}
      </div>

      {existingProfile && (
        <div
          className={`mb-6 p-4 rounded-xl border flex items-start gap-3 ${
            existingProfile.status === 'approved'
              ? 'bg-[#EFF7EF] border-[#BBD9BC] text-[#145318]'
              : existingProfile.status === 'pending'
                ? 'bg-[#FEF9E7] border-[#E9CA79] text-[#784905]'
                : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {existingProfile.status === 'approved' ? (
            <CheckCircle2 className="w-5 h-5 text-[#166B1A] shrink-0 mt-0.5" />
          ) : existingProfile.status === 'pending' ? (
            <Clock className="w-5 h-5 text-[#925808] shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          )}
          <div className="text-sm">
            <div className="font-semibold">
              Account Status:{' '}
              {existingProfile.status === 'approved'
                ? 'Approved for Field Work'
                : existingProfile.status === 'pending'
                  ? 'Pending Admin Approval'
                  : 'Access Suspended'}
            </div>
            <p className="text-xs opacity-85 mt-0.5">
              {existingProfile.status === 'approved'
                ? 'You can submit geotagged field work activities and sync offline reports.'
                : existingProfile.status === 'pending'
                  ? 'An administrator must approve your registration in the Admin Portal before you can upload field reports.'
                  : 'Your field submission access is currently suspended by the administrator.'}
            </p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Profile Photo Upload */}
        <div className="p-4 rounded-xl bg-[#F5F9F2] border border-[#CBDAC7] flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="w-20 h-20 rounded-2xl border border-[#CBDAC7] bg-white overflow-hidden flex items-center justify-center shrink-0">
            {safePhotoSrc ? (
              <img
                src={safePhotoSrc}
                alt="Worker profile portrait"
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-8 h-8 text-slate-400" />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div>
              <div className="text-xs font-semibold text-slate-800">
                Employee Profile Photo
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Upload a clear portrait photo (max {MAX_PHOTO_FILE_SIZE_MB} MB) so
                the administrator can verify your registration.
              </p>
            </div>

            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoSelect}
              className="hidden"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={processingPhoto || isSuspendedLocked}
                onClick={() => photoInputRef.current?.click()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                {processingPhoto ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5 text-teal-700" />
                )}
                {safePhotoSrc ? 'Change Photo' : 'Upload Photo'}
              </button>

              {safePhotoSrc && !isSuspendedLocked && (
                <button
                  type="button"
                  onClick={() => {
                    setProfilePhotoData('');
                    setPhotoError('');
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              )}
            </div>

            {photoError && (
              <div
                role="alert"
                className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
              >
                {photoError}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Full Name
            </label>
            <input
              type="text"
              required
              maxLength={100}
              disabled={isApprovedLocked || isSuspendedLocked}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Juan Dela Cruz"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Employee ID
            </label>
            <input
              type="text"
              required
              maxLength={40}
              disabled={Boolean(existingProfile)}
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              placeholder="MSN-AGR-042"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Designation / Position
            </label>
            <input
              type="text"
              required
              maxLength={80}
              disabled={isApprovedLocked || isSuspendedLocked}
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="Agricultural Field Technician"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Contact Number
            </label>
            <input
              type="tel"
              required
              maxLength={25}
              disabled={isSuspendedLocked}
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="0917-000-0000"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        {/* Office Assignment (Controlled by Admin upon Registration Approval) */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-slate-800">
              Assigned Office / Section
            </label>
            <span
              className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                isAssignedOffice(
                  isLockedOfficeAdmin
                    ? adminOffice
                    : existingProfile?.department || (isMainAdminUser ? department : '')
                )
                  ? 'bg-teal-50 border-teal-200 text-teal-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              {isLockedOfficeAdmin
                ? adminOffice
                : isMainAdminUser
                  ? department
                  : existingProfile?.department || UNASSIGNED_OFFICE}
            </span>
          </div>

          {isMainAdminUser ? (
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value={UNASSIGNED_OFFICE}>{UNASSIGNED_OFFICE}</option>
              <option value={CITY_AGRICULTURIST_OFFICE}>{CITY_AGRICULTURIST_OFFICE}</option>
              {createdOfficeNames
                .filter((office) => office !== CITY_AGRICULTURIST_OFFICE)
                .map((office) => (
                  <option key={office} value={office}>
                    {office}
                  </option>
                ))}
            </select>
          ) : isLockedOfficeAdmin ? (
            <p className="text-xs text-slate-600">
              As a Designated Office Admin, your profile is locked to{' '}
              <span className="font-semibold text-slate-800">{adminOffice}</span>.
            </p>
          ) : (
            <p className="text-xs text-slate-600">
              {isAssignedOffice(existingProfile?.department)
                ? `You are assigned to ${existingProfile?.department} by the administrator for record segregation.`
                : 'Your Office / Program assignment will be set by the administrator upon approving your registration.'}
            </p>
          )}
        </div>

        {/* Area Coverage: Dropdown of 70 Maasin City Barangays (Max 5) */}
        <BarangayCoverageDropdown
          selectedBarangays={selectedBarangays}
          onChange={setSelectedBarangays}
          disabled={isApprovedLocked || isSuspendedLocked}
        />

        {isApprovedLocked && (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
            After approval, your Full Name, Employee ID, Designation, Assigned Office, and Area Coverage are managed by the system administrator. You can still update your Contact Number and Profile Photo.
          </div>
        )}

        <div className="text-xs text-slate-500 pt-1">
          Registered Google Email:{' '}
          <span className="font-medium text-slate-700">{email}</span>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMsg}
          </div>
        )}

        {savedNotice && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {savedNotice}
          </div>
        )}

        <div className="pt-2 space-y-3">
          <button
            type="submit"
            disabled={submitting || processingPhoto || isSuspendedLocked}
            className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 transition-colors"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <UserCheck className="w-4 h-4" />
            )}
            {existingProfile
              ? 'Save Profile Changes'
              : 'Submit Worker Registration'}
          </button>

          <p className="text-[11px] text-slate-500">
            By submitting your profile and field reports, you agree to the{' '}
            <a
              href="/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#166B1A] underline underline-offset-2 hover:text-[#145318]"
            >
              Terms of Use
            </a>{' '}
            and{' '}
            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#166B1A] underline underline-offset-2 hover:text-[#145318]"
            >
              Privacy Policy
            </a>
            .
          </p>
        </div>
      </form>
    </div>
  );
};
