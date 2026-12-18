import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  FileJson,
  HardDrive,
  Loader2,
  Upload,
} from 'lucide-react';
import {
  BundledBackupMeta,
  fetchBundledBackupMeta,
  fetchBundledBackupPayload,
  FieldworkBackupPayload,
  MigrationProgress,
  MigrationSummary,
  runBackupMigrationToDriveAndFirebase,
} from '../../lib/backupMigration';
import { BOOTSTRAP_ADMIN_EMAIL } from '../../lib/firebase';

export const BackupMigrationPanel: React.FC = () => {
  const [bundledMeta, setBundledMeta] = useState<BundledBackupMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [customBackup, setCustomBackup] = useState<{
    fileName: string;
    payload: FieldworkBackupPayload;
  } | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmSource, setConfirmSource] = useState<'bundled' | 'custom'>('bundled');
  const [migrating, setMigrating] = useState(false);
  const [progress, setProgress] = useState<MigrationProgress | null>(null);
  const [summary, setSummary] = useState<MigrationSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchBundledBackupMeta()
      .then((meta) => {
        if (active) setBundledMeta(meta);
      })
      .catch(() => {
        if (active) setBundledMeta({ available: false });
      })
      .finally(() => {
        if (active) setLoadingMeta(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    setSummary(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as FieldworkBackupPayload;
      if (!parsed || typeof parsed !== 'object' || !parsed.collections) {
        throw new Error('Selected JSON file is not a valid OCAg Fieldwork backup.');
      }
      setCustomBackup({ fileName: file.name, payload: parsed });
    } catch (err) {
      setCustomBackup(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to read backup JSON file.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const openConfirmFor = (source: 'bundled' | 'custom') => {
    setErrorMsg(null);
    setConfirmSource(source);
    setConfirmOpen(true);
  };

  const handleRunConfirmedMigration = async () => {
    setConfirmOpen(false);
    setMigrating(true);
    setErrorMsg(null);
    setSummary(null);
    setProgress({
      phase: 'Loading Backup Package',
      detail: 'Reading backup records and preparing migration...',
      completedSteps: 0,
      totalSteps: 1,
    });

    try {
      const payload =
        confirmSource === 'custom' && customBackup
          ? customBackup.payload
          : await fetchBundledBackupPayload();

      const result = await runBackupMigrationToDriveAndFirebase(
        payload,
        (nextProgress) => setProgress(nextProgress)
      );
      setSummary(result);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Backup migration failed. Check your Firebase rules and Google Drive connection.'
      );
    } finally {
      setMigrating(false);
    }
  };

  const activeCounts =
    confirmSource === 'custom' && customBackup
      ? {
          offices: customBackup.payload.collections.offices?.length || 0,
          admins: customBackup.payload.collections.admins?.length || 0,
          workers: customBackup.payload.collections.workers?.length || 0,
          field_activities:
            customBackup.payload.collections.field_activities?.length || 0,
          activity_photos:
            customBackup.payload.collections.activity_photos?.length || 0,
          field_work_plans:
            customBackup.payload.collections.field_work_plans?.length || 0,
          audit_logs: customBackup.payload.collections.audit_logs?.length || 0,
        }
      : {
          offices: bundledMeta?.counts?.offices || 0,
          admins: bundledMeta?.counts?.admins || 0,
          workers: bundledMeta?.counts?.workers || 0,
          field_activities: bundledMeta?.counts?.field_activities || 0,
          activity_photos: bundledMeta?.counts?.activity_photos || 0,
          field_work_plans: bundledMeta?.counts?.field_work_plans || 0,
          audit_logs: bundledMeta?.counts?.audit_logs || 0,
        };

  const progressPercent =
    progress && progress.totalSteps > 0
      ? Math.min(100, Math.round((progress.completedSteps / progress.totalSteps) * 100))
      : 0;

  return (
    <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#E6ECE4] pb-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[#145318]">
            <Database className="w-4 h-4 text-[#166B1A]" />
            Firebase Backup Restore &amp; Google Drive Photo Migration
          </div>
          <h3 className="text-sm font-bold text-[#0F1F14]">
            Import Historical Records (Link-Only Firestore · Main Account Drive Storage)
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
            Imports offices, workers, admins, field activities, work plans, and audit logs
            into <span className="font-semibold text-[#0F1F14]">ocag-field-work-app</span>.
            Legacy embedded photos are uploaded directly to{' '}
            <span className="font-semibold text-[#0C3B1A]">{BOOTSTRAP_ADMIN_EMAIL}</span>
            &apos;s Google Drive folder and linked in Firebase — zero image binaries are saved
            to Firestore. Returning workers automatically claim their records on sign-in.
          </p>
        </div>

        <div className="shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={migrating}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBDAC7] bg-white text-xs font-semibold text-[#145318] hover:bg-[#F5F9F2] disabled:opacity-50 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#166B1A]" />
            Choose Another JSON Backup
          </button>
        </div>
      </div>

      {/* Bundled Backup Ready Card */}
      {loadingMeta ? (
        <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#166B1A]" />
          Checking bundled backup package...
        </div>
      ) : bundledMeta?.available ? (
        <div className="rounded-xl bg-[#F5F9F2] border border-[#CBDAC7] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="text-xs font-bold text-[#0C3B1A] flex items-center gap-1.5">
                <FileJson className="w-4 h-4 text-[#166B1A] shrink-0" />
                <span className="truncate">
                  Ready Backup: {bundledMeta.fileName}
                </span>
              </div>
              <div className="text-[11px] text-slate-600">
                Source: <span className="font-mono">{bundledMeta.sourceProjectId}</span>
                {bundledMeta.exportedAtIso
                  ? ` · Exported ${new Date(bundledMeta.exportedAtIso).toLocaleDateString()}`
                  : ''}
              </div>
            </div>
            <button
              type="button"
              disabled={migrating}
              onClick={() => openConfirmFor('bundled')}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <HardDrive className="w-4 h-4 text-[#F0B418]" />
              {migrating
                ? 'Migrating...'
                : 'Migrate Photos to Drive & Import to Firebase'}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-center">
            {[
              { label: 'Offices', value: bundledMeta.counts?.offices ?? 0 },
              { label: 'Admins', value: bundledMeta.counts?.admins ?? 0 },
              { label: 'Workers', value: bundledMeta.counts?.workers ?? 0 },
              { label: 'Activities', value: bundledMeta.counts?.field_activities ?? 0 },
              { label: 'Photos → Drive', value: bundledMeta.counts?.activity_photos ?? 0 },
              { label: 'Work Plans', value: bundledMeta.counts?.field_work_plans ?? 0 },
              { label: 'Audit Logs', value: bundledMeta.counts?.audit_logs ?? 0 },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg bg-white border border-[#D9E2D6] px-2.5 py-2"
              >
                <div className="text-sm font-bold text-[#0F1F14] tabular-nums">
                  {item.value}
                </div>
                <div className="text-[10px] font-medium text-slate-500">
                  {item.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Custom Uploaded Backup Card */}
      {customBackup && (
        <div className="rounded-xl bg-[#FEF9E7] border border-[#E9CA79] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-bold text-[#784905] truncate">
              Selected JSON File: {customBackup.fileName}
            </div>
            <div className="text-[11px] text-[#784905]/80">
              {customBackup.payload.collections.workers?.length || 0} workers ·{' '}
              {customBackup.payload.collections.field_activities?.length || 0} activities ·{' '}
              {customBackup.payload.collections.activity_photos?.length || 0} photos to
              migrate to Drive ·{' '}
              {customBackup.payload.collections.field_work_plans?.length || 0} plans
            </div>
          </div>
          <button
            type="button"
            disabled={migrating}
            onClick={() => openConfirmFor('custom')}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#784905] text-white text-xs font-semibold hover:bg-[#5E3803] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <HardDrive className="w-3.5 h-3.5" />
            Import Selected Backup
          </button>
        </div>
      )}

      {/* Live Progress Bar */}
      {migrating && progress && (
        <div className="rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#145318] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#166B1A]" />
              {progress.phase}
            </span>
            <span className="font-mono font-semibold text-[#145318] tabular-nums">
              {progressPercent}%
            </span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-white border border-[#CBDAC7] overflow-hidden">
            <div
              className="h-full bg-[#166B1A] transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="text-[11px] text-slate-700">{progress.detail}</div>
        </div>
      )}

      {/* Error Message */}
      {errorMsg && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold">Migration Error</div>
            <div>{errorMsg}</div>
          </div>
        </div>
      )}

      {/* Completed Summary */}
      {summary && (
        <div className="rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#145318]">
              <CheckCircle2 className="w-4 h-4 text-[#166B1A]" />
              Backup Restored to Firebase &amp; Photos Migrated to Main Google Drive
            </div>
            <a
              href={summary.driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0C3B1A] underline hover:text-[#166B1A]"
            >
              Open &ldquo;{summary.driveFolderName}&rdquo; in Drive
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-[#0F1F14]">
            <div className="rounded-lg bg-white border border-[#CBDAC7] p-2.5">
              <span className="font-bold tabular-nums">{summary.photosUploadedToDrive}</span>{' '}
              photos uploaded to Drive
            </div>
            <div className="rounded-lg bg-white border border-[#CBDAC7] p-2.5">
              <span className="font-bold tabular-nums">{summary.activitiesImported}</span>{' '}
              link-only activities saved
            </div>
            <div className="rounded-lg bg-white border border-[#CBDAC7] p-2.5">
              <span className="font-bold tabular-nums">{summary.workersImported}</span>{' '}
              workers ·{' '}
              <span className="font-bold tabular-nums">{summary.officesImported}</span>{' '}
              office ·{' '}
              <span className="font-bold tabular-nums">{summary.adminsImported}</span>{' '}
              admins
            </div>
            <div className="rounded-lg bg-white border border-[#CBDAC7] p-2.5">
              <span className="font-bold tabular-nums">{summary.plansImported}</span>{' '}
              plans ·{' '}
              <span className="font-bold tabular-nums">{summary.auditLogsImported}</span>{' '}
              audit logs
              {summary.skippedExisting > 0
                ? ` (${summary.skippedExisting} already existed)`
                : ''}
            </div>
          </div>

          {summary.warnings.length > 0 && (
            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 space-y-1">
              <div className="font-semibold">Notes ({summary.warnings.length}):</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {summary.warnings.slice(0, 6).map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Explicit Confirmation Dialog before writing to Google Drive & Firestore */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white border border-[#CBDAC7] rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] flex items-center justify-center shrink-0">
                <HardDrive className="w-5 h-5 text-[#166B1A]" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-[#0F1F14]">
                  Confirm Backup Restore &amp; Google Drive Upload
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  This will upload{' '}
                  <span className="font-semibold text-[#0F1F14]">
                    {activeCounts.activity_photos} field photo(s)
                  </span>{' '}
                  into{' '}
                  <span className="font-semibold text-[#0C3B1A]">
                    {BOOTSTRAP_ADMIN_EMAIL}
                  </span>
                  &apos;s Google Drive folder and import{' '}
                  <span className="font-semibold text-[#0F1F14]">
                    {activeCounts.offices} office, {activeCounts.admins} admin(s),{' '}
                    {activeCounts.workers} worker(s), {activeCounts.field_activities}{' '}
                    link-only field activities, {activeCounts.field_work_plans} work plans,
                    and {activeCounts.audit_logs} audit logs
                  </span>{' '}
                  into Firebase. Existing records with matching IDs are safely skipped.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[#CBDAC7] text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRunConfirmedMigration()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#115515]"
              >
                Confirm &amp; Start Migration
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
