import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Link2,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  adminSaveMainDriveStorageConfig,
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  connectMainAccountDrive,
  FIRESTORE_RULES_CONSOLE_URL,
} from '../../lib/firebase';
import {
  BackendDriveStatus,
  EmployeeDriveFolderInfo,
  ensureEmployeeDriveFolders,
  fetchBackendDriveStatus,
  getConnectedDriveEmail,
  getDriveAccessToken,
  GOOGLE_DRIVE_FOLDER_NAME,
  setupMainAccountDriveFolder,
  shareMainDriveFolderWithWorkers,
  subscribeDriveConnectionChange,
} from '../../lib/googleDrive';
import {
  DriveFolderSharingMode,
  DriveStorageConfig,
  WorkerProfile,
} from '../../types/fieldWork';
import { GoogleDriveButton } from '../shared/GoogleDriveButton';
import { BackupMigrationPanel } from './BackupMigrationPanel';

interface MainDriveStoragePanelProps {
  adminEmail: string;
  config: DriveStorageConfig | null;
  workers: WorkerProfile[];
  totalActivitiesCount: number;
}

export const MainDriveStoragePanel: React.FC<MainDriveStoragePanelProps> = ({
  adminEmail,
  config,
  workers,
  totalActivitiesCount,
}) => {
  const [driveConnected, setDriveConnected] = useState(() =>
    Boolean(getDriveAccessToken())
  );
  const [connectedEmail, setConnectedEmail] = useState<string | null>(() =>
    getConnectedDriveEmail()
  );
  const [connecting, setConnecting] = useState(false);

  const [folderName, setFolderName] = useState(
    config?.folderName || GOOGLE_DRIVE_FOLDER_NAME
  );
  const [existingFolderInput, setExistingFolderInput] = useState('');
  const [sharingMode, setSharingMode] = useState<DriveFolderSharingMode>(
    config?.sharingMode || 'anyone_writer'
  );
  const [saving, setSaving] = useState(false);
  const [syncingWorkers, setSyncingWorkers] = useState(false);
  const [creatingEmployeeFolders, setCreatingEmployeeFolders] = useState(false);
  const [employeeFolders, setEmployeeFolders] = useState<
    EmployeeDriveFolderInfo[]
  >([]);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [backendStatus, setBackendStatus] = useState<BackendDriveStatus>({
    ready: false,
    mode: 'disconnected',
    ownerEmail: BOOTSTRAP_ADMIN_EMAIL,
    connectedAtIso: null,
  });
  const [copiedScript, setCopiedScript] = useState(false);
  const [rulesCopyStatus, setRulesCopyStatus] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');

  const handleCopyLatestRules = async () => {
    setRulesCopyStatus('copying');
    try {
      const idToken = await auth.currentUser?.getIdToken(false);
      if (!idToken) throw new Error('Sign in required');
      const res = await fetch('/api/admin/firestore-rules', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) throw new Error('Unable to fetch firestore.rules');
      const data = (await res.json()) as { rules?: string };
      if (!data.rules) throw new Error('Empty rules payload');
      await navigator.clipboard.writeText(data.rules);
      setRulesCopyStatus('copied');
      window.setTimeout(() => setRulesCopyStatus('idle'), 3500);
    } catch {
      setRulesCopyStatus('error');
      window.setTimeout(() => setRulesCopyStatus('idle'), 3500);
    }
  };

  const refreshBackendStatus = () => {
    void fetchBackendDriveStatus().then(setBackendStatus);
  };

  useEffect(() => {
    const syncDrive = () => {
      setDriveConnected(Boolean(getDriveAccessToken()));
      setConnectedEmail(getConnectedDriveEmail());
      refreshBackendStatus();
    };
    syncDrive();
    const unsub = subscribeDriveConnectionChange(syncDrive);
    const interval = window.setInterval(refreshBackendStatus, 25000);
    window.addEventListener('focus', refreshBackendStatus);
    return () => {
      unsub();
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshBackendStatus);
    };
  }, []);

  useEffect(() => {
    if (config) {
      setFolderName(config.folderName || GOOGLE_DRIVE_FOLDER_NAME);
      setSharingMode(config.sharingMode || 'anyone_writer');
    }
  }, [config]);

  const approvedWorkerEmails = useMemo(
    () =>
      workers
        .filter((w) => w.status === 'approved' && w.email)
        .map((w) => w.email.trim().toLowerCase()),
    [workers]
  );

  const isMainDriveConnected =
    driveConnected &&
    (!connectedEmail ||
      connectedEmail.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase());

  const handleConnectMainDrive = async () => {
    setConnecting(true);
    setFeedback(null);
    try {
      const res = await connectMainAccountDrive();
      setDriveConnected(true);
      setConnectedEmail(res.email);
      if (res.relayActive) {
        setBackendStatus({
          ready: true,
          mode: 'main_session',
          ownerEmail: res.email || BOOTSTRAP_ADMIN_EMAIL,
          connectedAtIso: res.connectedAtIso || new Date().toISOString(),
        });
      }
      const liveStatus = await fetchBackendDriveStatus();
      if (liveStatus.ready || !res.relayActive) {
        setBackendStatus(liveStatus);
      }
      if (
        res.email &&
        res.email.trim().toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      ) {
        setFeedback({
          type: 'err',
          text: `Connected as ${res.email}, but central photo storage must use the Main Account (${BOOTSTRAP_ADMIN_EMAIL}). Please connect using ${BOOTSTRAP_ADMIN_EMAIL}.`,
        });
      } else if (res.relayActive || liveStatus.ready) {
        setFeedback({
          type: 'ok',
          text: `Backend relay is now ACTIVE for ${res.email || BOOTSTRAP_ADMIN_EMAIL}. Field workers can now upload and sync geotagged photos directly into your Google Drive.`,
        });
      } else {
        setFeedback({
          type: 'err',
          text: `Connected locally as ${res.email || BOOTSTRAP_ADMIN_EMAIL}, but the backend relay did not confirm active status. Please retry connecting.`,
        });
      }
    } catch (err) {
      setDriveConnected(Boolean(getDriveAccessToken()));
      setConnectedEmail(getConnectedDriveEmail());
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to connect Main Account Google Drive.',
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleInitializeFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      if (!getDriveAccessToken()) {
        await connectMainAccountDrive();
      }
      const setup = await setupMainAccountDriveFolder({
        expectedMainEmail: BOOTSTRAP_ADMIN_EMAIL,
        folderName: folderName.trim() || GOOGLE_DRIVE_FOLDER_NAME,
        existingFolderIdOrUrl: existingFolderInput.trim() || undefined,
        sharingMode,
        approvedWorkerEmails,
      });

      await adminSaveMainDriveStorageConfig({
        ownerEmail: setup.ownerEmail,
        folderId: setup.folderId,
        folderName: setup.folderName,
        folderUrl: setup.folderUrl,
        sharingMode,
      });

      const liveStatus = await fetchBackendDriveStatus();
      setBackendStatus(liveStatus);
      setExistingFolderInput('');
      setFeedback({
        type: 'ok',
        text: `Main Account Google Drive folder "${setup.folderName}" is linked in Firebase and the backend upload relay is ACTIVE. All approved field workers can now upload photos directly to ${setup.ownerEmail}'s Drive.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to configure Main Account Google Drive folder.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSyncApprovedWorkers = async () => {
    if (!config?.folderId) return;
    setSyncingWorkers(true);
    setFeedback(null);
    try {
      if (!getDriveAccessToken()) {
        await connectMainAccountDrive();
      }
      const emailsToShare = approvedWorkerEmails.filter(
        (email) => email !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      );
      if (emailsToShare.length === 0) {
        setFeedback({
          type: 'ok',
          text: 'No additional approved field worker emails to share right now.',
        });
        return;
      }
      const res = await shareMainDriveFolderWithWorkers(
        config.folderId,
        emailsToShare
      );
      setFeedback({
        type: 'ok',
        text: `Shared "${config.folderName}" with ${res.shared} approved worker(s)${
          res.failed > 0 ? ` (${res.failed} could not be shared)` : ''
        }.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to sync approved workers with the Google Drive folder.',
      });
    } finally {
      setSyncingWorkers(false);
    }
  };

  const approvedWorkersList = useMemo(
    () =>
      workers
        .filter((w) => w.status === 'approved')
        .map((w) => ({
          fullName: w.fullName,
          employeeId: w.employeeId,
        })),
    [workers]
  );

  const handleCreateEmployeeFolders = async () => {
    if (!config?.folderId) return;
    if (approvedWorkersList.length === 0) {
      setFeedback({
        type: 'ok',
        text: 'No approved employees found yet. Folders will be created automatically when workers are approved or upload photos.',
      });
      return;
    }
    setCreatingEmployeeFolders(true);
    setFeedback(null);
    try {
      if (backendStatus.mode !== 'webhook' && !getDriveAccessToken()) {
        await connectMainAccountDrive();
      }
      const folders = await ensureEmployeeDriveFolders(
        approvedWorkersList,
        config.folderId
      );
      setEmployeeFolders(folders);
      setFeedback({
        type: 'ok',
        text: `Verified/created ${folders.length} individual employee photo folder(s) inside "${config.folderName}". Every worker's uploaded photos will automatically store in their designated folder.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to create employee folders in Google Drive.',
      });
    } finally {
      setCreatingEmployeeFolders(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Architecture Summary Banner */}
      <section className="bg-gradient-to-br from-[#EFF7EF] via-white to-[#FEF9E7] border border-[#BBD9BC] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#145318]">
              <HardDrive className="w-4 h-4 text-[#166B1A]" />
              Main Account Google Drive Storage · Link-Only Firebase Database
            </div>
            <h2 className="font-display text-lg font-bold text-[#0F1F14]">
              Centralized Field Photo Storage ({BOOTSTRAP_ADMIN_EMAIL})
            </h2>
            <p className="text-xs text-slate-700 max-w-2xl leading-relaxed">
              Every geotagged field photo captured by any worker is uploaded through
              the backend exclusively into{' '}
              <span className="font-semibold text-[#0C3B1A]">
                {BOOTSTRAP_ADMIN_EMAIL}
              </span>
              &apos;s Google Drive. Field workers never connect their own Google Drive
              or see Drive permission prompts—Firebase Firestore stores only the
              Google Drive photo link and GPS metadata.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${
                config && backendStatus.ready
                  ? 'bg-[#EFF7EF] text-[#145318] border-[#BBD9BC]'
                  : 'bg-[#FEF9E7] text-[#784905] border-[#E9CA79]'
              }`}
            >
              {config && backendStatus.ready ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#166B1A]" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-[#925808]" />
              )}
              {config && backendStatus.ready
                ? backendStatus.mode === 'webhook'
                  ? '24/7 Main Account Relay Active'
                  : 'Backend Relay Active'
                : config
                  ? 'Connect Main Account to Activate Relay'
                  : 'Setup Required'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="rounded-xl bg-white border border-[#D9E2D6] p-3.5">
            <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#166B1A]" />
              Storage Owner · Signed-In Admin
            </div>
            <div className="text-xs font-bold text-[#0F1F14] mt-1 truncate">
              {config?.ownerEmail || BOOTSTRAP_ADMIN_EMAIL}
            </div>
            <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
              Signed in: {adminEmail}
            </div>
          </div>

          <div className="rounded-xl bg-white border border-[#D9E2D6] p-3.5">
            <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#166B1A]" />
              Firebase Database Policy
            </div>
            <div className="text-xs font-bold text-[#0F1F14] mt-1">
              Links Only · Zero Binary Photos
            </div>
          </div>

          <div className="rounded-xl bg-white border border-[#D9E2D6] p-3.5">
            <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-[#166B1A]" />
              Linked Field Photo Records
            </div>
            <div className="text-xs font-bold text-[#0F1F14] mt-1 tabular-nums">
              {totalActivitiesCount} activity link
              {totalActivitiesCount === 1 ? '' : 's'} in Firestore
            </div>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'bg-[#EFF7EF] border-[#BBD9BC] text-[#145318]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Current Linked Folder Card */}
      {config && (
        <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5 space-y-4">
          {!backendStatus.ready && (
            <div className="rounded-xl bg-[#FEF9E7] border border-[#E9CA79] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 text-xs text-[#784905]">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-[#925808]" />
                  Backend Upload Relay Is Currently Offline
                </div>
                <p className="leading-relaxed">
                  Your central folder is saved in Firebase, but the temporary
                  server Drive session cleared (after a server restart or 1-hour
                  OAuth expiry). Workers will see &ldquo;Waiting for Main Account
                  Drive Storage&rdquo; until you click{' '}
                  <strong>Reactivate Relay Now</strong> (or configure the
                  permanent 24/7 Apps Script Bridge below).
                </p>
              </div>
              <button
                type="button"
                disabled={connecting}
                onClick={() => void handleConnectMainDrive()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${connecting ? 'animate-spin' : ''}`} />
                {connecting ? 'Connecting...' : 'Reactivate Relay Now'}
              </button>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-bold text-[#145318] flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-[#166B1A]" />
                Linked Central Google Drive Folder
              </div>
              <div className="text-base font-bold text-[#0F1F14] truncate">
                {config.folderName}
              </div>
              <div className="text-[11px] font-mono text-slate-500 break-all">
                Folder ID: {config.folderId} · Owner: {config.ownerEmail}
              </div>
              <div className="text-xs text-slate-600">
                Backend Relay:{' '}
                <span
                  className={`font-semibold ${
                    backendStatus.ready ? 'text-[#145318]' : 'text-[#925808]'
                  }`}
                >
                  {backendStatus.ready
                    ? backendStatus.mode === 'webhook'
                      ? 'Permanent 24/7 Apps Script Bridge Active'
                      : 'Active Main Account Session (Uploads Live for All Workers)'
                    : 'Offline — Click "Reactivate Relay Now" above'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={config.folderUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#F0B418]" />
                Open Folder in Google Drive
              </a>
              <button
                type="button"
                disabled={creatingEmployeeFolders}
                onClick={() => void handleCreateEmployeeFolders()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#166B1A] bg-[#EFF7EF] text-xs font-semibold text-[#145318] hover:bg-[#E1F1E1] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[#166B1A]" />
                {creatingEmployeeFolders
                  ? 'Creating Folders...'
                  : `Create Employee Folders (${approvedWorkersList.length})`}
              </button>
              <button
                type="button"
                disabled={syncingWorkers}
                onClick={handleSyncApprovedWorkers}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBDAC7] bg-white text-xs font-semibold text-[#145318] hover:bg-[#F5F9F2] disabled:opacity-50 whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5 text-[#166B1A]" />
                {syncingWorkers
                  ? 'Sharing...'
                  : `Share with Approved Workers (${approvedWorkerEmails.length})`}
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#F7F9F4] border border-[#DCE6D8] p-3.5 space-y-2">
            <div className="text-xs font-semibold text-[#145318]">
              Automatic Per-Employee Photo Subfolders
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Every uploaded field photo is automatically routed into each
              employee&apos;s designated subfolder inside{' '}
              <span className="font-semibold">{config.folderName}</span>{' '}
              (named{' '}
              <span className="font-mono text-[10px]">
                Full Name (Employee ID)
              </span>
              ). Click <strong>Create Employee Folders</strong> above to
              pre-create folders for all approved employees right now.
            </p>
            {employeeFolders.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                {employeeFolders.map((folder) => (
                  <a
                    key={folder.folderId}
                    href={folder.folderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-[#CBDAC7] hover:bg-[#EFF7EF] text-xs text-[#0F1F14] transition-colors"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <FolderOpen className="w-3.5 h-3.5 text-[#166B1A] shrink-0" />
                      <span className="truncate font-medium">
                        {folder.name}
                      </span>
                    </span>
                    <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
                  </a>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Setup / Reconfigure Main Account Google Drive Form */}
      <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E6ECE4] pb-4">
          <div>
            <h3 className="text-sm font-bold text-[#0F1F14]">
              {config
                ? 'Update Main Account Google Drive Storage Folder'
                : 'Initialize Main Account Google Drive Photo Storage'}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Connect as <span className="font-semibold">{BOOTSTRAP_ADMIN_EMAIL}</span> to
              create or link the central Google Drive folder saved in Firebase.
            </p>
          </div>
          <div className="shrink-0">
            <GoogleDriveButton
              label={
                connecting
                  ? 'Connecting...'
                  : isMainDriveConnected
                    ? `Connected (${connectedEmail || BOOTSTRAP_ADMIN_EMAIL})`
                    : `Connect ${BOOTSTRAP_ADMIN_EMAIL}`
              }
              disabled={connecting}
              onClick={() => void handleConnectMainDrive()}
            />
          </div>
        </div>

        <form onSubmit={handleInitializeFolder} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="main-drive-folder-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Central Folder Name (in {BOOTSTRAP_ADMIN_EMAIL}&apos;s Drive)
              </label>
              <input
                id="main-drive-folder-name"
                type="text"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                maxLength={150}
                placeholder={GOOGLE_DRIVE_FOLDER_NAME}
                className="w-full rounded-xl border border-[#CBDAC7] px-3.5 py-2.5 text-sm text-[#0F1F14] focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              />
              <p className="text-[11px] text-slate-500">
                Automatically reuses an existing folder with this name in the Main
                Account&apos;s Drive or creates a new one.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="existing-drive-folder"
                className="block text-xs font-semibold text-slate-700"
              >
                Or Link an Existing Folder URL / ID (Optional)
              </label>
              <input
                id="existing-drive-folder"
                type="text"
                value={existingFolderInput}
                onChange={(e) => setExistingFolderInput(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="w-full rounded-xl border border-[#CBDAC7] px-3.5 py-2.5 text-sm text-[#0F1F14] focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              />
              <p className="text-[11px] text-slate-500">
                Leave blank to auto-create/use &ldquo;{folderName || GOOGLE_DRIVE_FOLDER_NAME}&rdquo;.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">
              Field Worker Upload Access to Main Account Folder
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  sharingMode === 'anyone_writer'
                    ? 'bg-[#EFF7EF] border-[#166B1A]'
                    : 'bg-white border-[#D9E2D6] hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="sharingMode"
                    value="anyone_writer"
                    checked={sharingMode === 'anyone_writer'}
                    onChange={() => setSharingMode('anyone_writer')}
                    className="mt-0.5 accent-[#166B1A]"
                  />
                  <div>
                    <div className="text-xs font-bold text-[#0F1F14]">
                      Seamless Field Uploads (Recommended)
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      Shares the central folder for uploads so newly approved workers
                      can immediately upload photos into {BOOTSTRAP_ADMIN_EMAIL}&apos;s
                      Drive without manual re-sharing.
                    </p>
                  </div>
                </div>
              </label>

              <label
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  sharingMode === 'approved_workers'
                    ? 'bg-[#EFF7EF] border-[#166B1A]'
                    : 'bg-white border-[#D9E2D6] hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="sharingMode"
                    value="approved_workers"
                    checked={sharingMode === 'approved_workers'}
                    onChange={() => setSharingMode('approved_workers')}
                    className="mt-0.5 accent-[#166B1A]"
                  />
                  <div>
                    <div className="text-xs font-bold text-[#0F1F14]">
                      Approved Worker Emails Only
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      Grants folder editor access only to approved workers&apos; Google
                      emails ({approvedWorkerEmails.length} currently approved).
                    </p>
                  </div>
                </div>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <p className="text-[11px] text-slate-500">
              Firebase rules block direct photo uploads to Firestore — only the Google
              Drive link is stored in each activity document.
            </p>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#115515] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${saving ? 'animate-spin' : ''}`} />
              {saving
                ? 'Configuring Google Drive...'
                : config
                  ? 'Save & Update Central Drive Folder'
                  : 'Create & Link Main Account Drive Folder'}
            </button>
          </div>
        </form>
      </section>

      {/* Permanent 24/7 Main Account Upload Bridge Setup */}
      <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-[#0F1F14]">
              Permanent 24/7 Main-Account Upload Bridge (Survives Server Restarts)
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Browser Drive OAuth sessions expire after ~1 hour or when the server
              restarts. For unattended 24/7 field worker uploads directly into each
              employee&apos;s designated subfolder inside{' '}
              <span className="font-semibold">{BOOTSTRAP_ADMIN_EMAIL}</span>&apos;s
              Drive, deploy this Google Apps Script under{' '}
              <span className="font-semibold">{BOOTSTRAP_ADMIN_EMAIL}</span> as a{' '}
              <strong>Web App</strong> (<strong>Execute as: Me</strong>,{' '}
              <strong>Who has access: Anyone</strong>) and set{' '}
              <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">
                MAIN_DRIVE_UPLOAD_WEBHOOK_URL
              </code>{' '}
              and{' '}
              <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">
                MAIN_DRIVE_UPLOAD_SECRET
              </code>{' '}
              in your hosting environment variables (such as Vercel Project Settings
              → Environment Variables or AI Studio Settings → Secrets). If you
              already deployed an earlier version, paste this updated code and
              redeploy a <strong>New version</strong> so photos route into each
              employee&apos;s subfolder.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const scriptCode = `const UPLOAD_SECRET = 'REPLACE_WITH_YOUR_SECRET';\nfunction getOrCreateSubfolder(parentFolder, subfolderName) {\n  const clean = String(subfolderName || '').trim();\n  if (!clean) return parentFolder;\n  const existing = parentFolder.getFoldersByName(clean);\n  if (existing.hasNext()) return existing.next();\n  return parentFolder.createFolder(clean);\n}\nfunction doPost(e) {\n  const body = JSON.parse(e.postData.contents);\n  if (!body.secret || body.secret !== UPLOAD_SECRET) {\n    return ContentService.createTextOutput(JSON.stringify({ error: 'Unauthorized' })).setMimeType(ContentService.MimeType.JSON);\n  }\n  const rootFolder = DriveApp.getFolderById(body.folderId);\n  if (body.action === 'ensure_folders' && Array.isArray(body.subfolderNames)) {\n    const folders = body.subfolderNames.map(function (name) {\n      const sub = getOrCreateSubfolder(rootFolder, name);\n      return { name: sub.getName(), folderId: sub.getId(), folderUrl: sub.getUrl() };\n    });\n    return ContentService.createTextOutput(JSON.stringify({ ok: true, folders: folders })).setMimeType(ContentService.MimeType.JSON);\n  }\n  const targetFolder = getOrCreateSubfolder(rootFolder, body.subfolderName);\n  const bytes = Utilities.base64Decode(body.imageBase64);\n  const blob = Utilities.newBlob(bytes, body.mimeType || 'image/jpeg', body.fileName);\n  const file = targetFolder.createFile(blob);\n  if (body.description) file.setDescription(body.description);\n  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);\n  return ContentService.createTextOutput(JSON.stringify({\n    fileId: file.getId(),\n    folderId: targetFolder.getId(),\n    folderName: targetFolder.getName(),\n    name: file.getName(),\n    webViewLink: file.getUrl()\n  })).setMimeType(ContentService.MimeType.JSON);\n}`;
              void navigator.clipboard.writeText(scriptCode).then(() => {
                setCopiedScript(true);
                window.setTimeout(() => setCopiedScript(false), 3000);
              });
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBDAC7] bg-[#F7F9F4] text-xs font-semibold text-[#145318] hover:bg-[#EFF7EF] whitespace-nowrap shrink-0"
          >
            {copiedScript ? (
              <Check className="w-3.5 h-3.5 text-[#166B1A]" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[#166B1A]" />
            )}
            {copiedScript ? 'Copied Apps Script' : 'Copy Apps Script Code'}
          </button>
        </div>
      </section>

      {/* Firestore Security Rules Sync (Primary Main Account Only) */}
      <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-[#0F1F14]">
              Firestore Security Rules (Main Account Exclusive Governance)
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Publish the latest{' '}
              <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">
                firestore.rules
              </code>{' '}
              in your Firebase Console so only{' '}
              <span className="font-semibold">{BOOTSTRAP_ADMIN_EMAIL}</span> can
              grant or revoke administrator accounts, configure offices, and update
              central Drive storage at the database level.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={rulesCopyStatus === 'copying'}
              onClick={() => void handleCopyLatestRules()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] disabled:opacity-50 whitespace-nowrap"
            >
              {rulesCopyStatus === 'copied' ? (
                <Check className="w-3.5 h-3.5 text-[#F0B418]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#F0B418]" />
              )}
              {rulesCopyStatus === 'copying'
                ? 'Copying...'
                : rulesCopyStatus === 'copied'
                  ? 'Copied firestore.rules!'
                  : rulesCopyStatus === 'error'
                    ? 'Copy Failed'
                    : 'Copy firestore.rules'}
            </button>
            <a
              href={FIRESTORE_RULES_CONSOLE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBDAC7] bg-white text-xs font-semibold text-[#145318] hover:bg-[#F5F9F2] whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#166B1A]" />
              Open Firebase Rules
            </a>
          </div>
        </div>
      </section>

      <BackupMigrationPanel />
    </div>
  );
};
