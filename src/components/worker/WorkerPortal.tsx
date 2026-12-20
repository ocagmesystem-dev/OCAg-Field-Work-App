import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  Calendar as CalendarIcon,
  CalendarPlus,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CloudOff,
  CloudUpload,
  FileText,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Shield,
  UserCircle2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { safeJpegDataUrl } from '../../lib/cameraGps';
import { formatMonthTitle, formatYearMonth, getDaysInMonth } from '../../lib/dtrUtils';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  createFieldWorkPlan,
  db,
  deleteFieldWorkPlan,
  enqueuePendingPlan,
  fetchMainDriveStorageConfig,
  FieldActivityUploadOutcome,
  getPendingPlans,
  loadCachedMainDriveStorageConfig,
  loadCachedWorkerActivities,
  loadCachedWorkerPlans,
  refreshWorkerActivitiesFromServer,
  removePendingPlan,
  saveCachedWorkerActivities,
  saveCachedWorkerPlans,
  setFirestoreNetworkEnabled,
  signOutUser,
  subscribeMainDriveStorageConfig,
  updateFieldWorkPlan,
  updatePendingPlan,
  updatePendingPlanError,
  uploadFieldActivityWithPhoto,
} from '../../lib/firebase';
import {
  autoSyncPendingDriveLinks,
  BackendDriveStatus,
  DriveAuthRequiredError,
  fetchBackendDriveStatus,
  fetchDriveAccountEmail,
  getDriveAccessToken,
  MainDriveNotConfiguredError,
} from '../../lib/googleDrive';
import {
  enqueueOfflineActivity,
  getQueuedActivities,
  removeQueuedActivity,
  updateQueuedActivityError,
} from '../../lib/offlineQueue';
import {
  AdminRole,
  DriveStorageConfig,
  FieldActivity,
  FieldWorkPlan,
  PendingFieldWorkPlan,
  QueuedFieldActivity,
  WorkerProfile,
} from '../../types/fieldWork';
import { DtrFormView } from '../shared/DtrFormView';
import {
  DisplayFieldWorkPlan,
  FieldWorkPlanCalendar,
  PlanCalendarViewMode,
} from '../shared/FieldWorkPlanCalendar';
import {
  FlaggedActivityBanner,
  FlaggedNotificationsBell,
} from '../shared/FlaggedNotificationsBell';
import { PhotoInspectorModal } from '../shared/PhotoInspectorModal';
import { PWAInstallButton } from '../shared/PWAInstallButton';
import { FieldWorkFormModal } from './FieldWorkFormModal';
import { FieldWorkPlanFormModal } from './FieldWorkPlanFormModal';
import { WorkerRegistrationCard } from './WorkerRegistrationCard';

type WorkerTab = 'field-work' | 'activities' | 'plan';

interface WorkerPortalProps {
  uid: string;
  email: string;
  displayName: string;
  isAdminUser: boolean;
  adminRole?: AdminRole | null;
  adminOffice?: string | null;
  isOfflineSession?: boolean;
  workerProfile: WorkerProfile | null;
  onProfileChange: (profile: WorkerProfile) => void;
  onOpenAdminPortal: () => void;
  onSignOut?: () => Promise<void>;
  onFirestorePermissionDenied?: () => void;
}

const UPLOAD_TIMEOUT_MS = 55000;

async function uploadWithTimeout(
  item: QueuedFieldActivity,
  mainDriveConfig?: DriveStorageConfig | null,
  options?: { skipDriveUpload?: boolean }
): Promise<FieldActivityUploadOutcome> {
  return Promise.race([
    uploadFieldActivityWithPhoto(item, mainDriveConfig, options),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error('Network timeout — queued locally for auto-upload')),
        UPLOAD_TIMEOUT_MS
      )
    ),
  ]);
}

// Safe even if vite.config.ts was not updated (never throws a ReferenceError).
const APP_BUILD_LABEL: string =
  typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : 'unstamped';

export const WorkerPortal: React.FC<WorkerPortalProps> = ({
  uid,
  email,
  displayName,
  isAdminUser,
  adminRole,
  adminOffice,
  isOfflineSession = false,
  workerProfile,
  onProfileChange,
  onOpenAdminPortal,
  onSignOut,
  onFirestorePermissionDenied,
}) => {
  const [activeTab, setActiveTab] = useState<WorkerTab>('field-work');
  const [showProfileEditor, setShowProfileEditor] = useState(false);
  const [showFieldWorkModal, setShowFieldWorkModal] = useState(false);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [planDefaultDate, setPlanDefaultDate] = useState<string | undefined>(undefined);
  const [planViewMode, setPlanViewMode] = useState<PlanCalendarViewMode>('calendar');
  const [planFocusDate, setPlanFocusDate] = useState<string | undefined>(undefined);

  // Connectivity & Auto-Upload Sync Queue
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [simulateOffline, setSimulateOffline] = useState(false);
  const isEffectivelyOnline = browserOnline && !simulateOffline;

  const [queuedItems, setQueuedItems] = useState<QueuedFieldActivity[]>([]);
  const [pendingPlans, setPendingPlans] = useState<PendingFieldWorkPlan[]>(() =>
    uid ? getPendingPlans(uid) : []
  );
  const [syncing, setSyncing] = useState(false);
  const syncInFlightRef = useRef(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [backendDriveStatus, setBackendDriveStatus] =
    useState<BackendDriveStatus>({
      ready: false,
      mode: 'disconnected',
      ownerEmail: BOOTSTRAP_ADMIN_EMAIL,
      connectedAtIso: null,
    });
  const backendDriveStatusRef = useRef<BackendDriveStatus>(backendDriveStatus);
  backendDriveStatusRef.current = backendDriveStatus;
  const [mainDriveConfig, setMainDriveConfig] =
    useState<DriveStorageConfig | null>(() => loadCachedMainDriveStorageConfig());
  const mainDriveConfigRef = useRef<DriveStorageConfig | null>(mainDriveConfig);
  mainDriveConfigRef.current = mainDriveConfig;
  const [mainDriveConfigLoaded, setMainDriveConfigLoaded] = useState(false);
  const centralDriveReady = Boolean(
    mainDriveConfig?.folderId && backendDriveStatus.ready
  );

  // Cloud Activities & Field Work Plans (initialized from localStorage offline cache)
  const [cloudActivities, setCloudActivities] = useState<FieldActivity[]>(() =>
    uid ? loadCachedWorkerActivities(uid) : []
  );
  const [cloudPlans, setCloudPlans] = useState<FieldWorkPlan[]>(() =>
    uid ? loadCachedWorkerPlans(uid) : []
  );
  const [loadingActivities, setLoadingActivities] = useState(
    () => (uid ? loadCachedWorkerActivities(uid).length === 0 : true)
  );
  const [refreshingCloud, setRefreshingCloud] = useState(false);
  const [autoSyncingLinks, setAutoSyncingLinks] = useState(false);
  const autoSyncInFlightRef = useRef(false);
  const attemptedAutoSyncRef = useRef<Map<string, number>>(new Map());
  const [activitySearch, setActivitySearch] = useState('');

  // Inspector & Calendar state
  const [inspectedActivity, setInspectedActivity] = useState<{
    activity: FieldActivity;
    offlineImageData?: string;
  } | null>(null);
  const [unreadFlaggedCount, setUnreadFlaggedCount] = useState(0);

  const today = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [selectedDateStr, setSelectedDateStr] = useState(
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(today.getDate()).padStart(2, '0')}`
  );
  const [activitiesSubView, setActivitiesSubView] = useState<
    'list' | 'calendar' | 'dtr'
  >('list');

  const checkLiveBackendDriveStatus = useCallback(async (): Promise<BackendDriveStatus> => {
    if (isOfflineSession || !auth.currentUser || !isEffectivelyOnline) {
      return backendDriveStatusRef.current;
    }
    let status = await fetchBackendDriveStatus();
    if (!status.ready && isAdminUser) {
      const localToken = getDriveAccessToken();
      if (localToken) {
        await fetchDriveAccountEmail(localToken);
        status = await fetchBackendDriveStatus();
      }
    }
    backendDriveStatusRef.current = status;
    setBackendDriveStatus(status);
    return status;
  }, [isOfflineSession, isEffectivelyOnline, isAdminUser]);

  useEffect(() => {
    if (isOfflineSession || !auth.currentUser || !isEffectivelyOnline) {
      return;
    }
    const refreshStatus = () => {
      void checkLiveBackendDriveStatus();
    };
    refreshStatus();
    const interval = window.setInterval(refreshStatus, 20000);
    window.addEventListener('focus', refreshStatus);
    const onVis = () => {
      if (document.visibilityState === 'visible') refreshStatus();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshStatus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [uid, isOfflineSession, isEffectivelyOnline, checkLiveBackendDriveStatus]);

  useEffect(() => {
    if (isOfflineSession || !auth.currentUser) {
      setMainDriveConfigLoaded(true);
      return;
    }
    const unsub = subscribeMainDriveStorageConfig(
      (cfg) => {
        setMainDriveConfig(cfg);
        setMainDriveConfigLoaded(true);
      },
      () => {
        setMainDriveConfigLoaded(true);
      }
    );
    return unsub;
  }, [uid, isOfflineSession]);

  const refreshQueue = useCallback(async () => {
    const items = await getQueuedActivities(uid);
    setQueuedItems(items);
    return items;
  }, [uid]);

  useEffect(() => {
    refreshQueue();
  }, [refreshQueue]);

  const applySyncedDriveFields = useCallback(
    (
      activityId: string,
      driveFields?: FieldActivityUploadOutcome['driveFields']
    ) => {
      if (!driveFields) return;
      setCloudActivities((prev) => {
        const next = prev.map((a) =>
          a.id === activityId ? { ...a, ...driveFields } : a
        );
        saveCachedWorkerActivities(uid, next);
        return next;
      });
    },
    [uid]
  );

  const unlinkedPendingActivities = useMemo(() => {
    const queuedIds = new Set(queuedItems.map((q) => q.id));
    return cloudActivities.filter(
      (a) =>
        a.photoStorage === 'pending_drive' &&
        !a.driveWebViewLink &&
        !queuedIds.has(a.id)
    );
  }, [cloudActivities, queuedItems]);

  const unlinkedPendingDriveCount = unlinkedPendingActivities.length;

  const runAutoSyncPendingLinks = useCallback(
    async (candidates: FieldActivity[], force = false) => {
      if (
        !uid ||
        isOfflineSession ||
        !auth.currentUser ||
        !isEffectivelyOnline ||
        autoSyncInFlightRef.current
      ) {
        return;
      }
      const nowMs = Date.now();
      const cooldownMs = 5 * 60 * 1000;
      const queuedIds = new Set(queuedItems.map((q) => q.id));
      const ids = candidates
        .filter(
          (a) =>
            a.photoStorage === 'pending_drive' &&
            !a.driveWebViewLink &&
            !queuedIds.has(a.id) &&
            (force ||
              nowMs - (attemptedAutoSyncRef.current.get(a.id) || 0) >= cooldownMs)
        )
        .map((a) => a.id)
        .slice(0, 25);

      if (ids.length === 0) return;

      for (const id of ids) {
        attemptedAutoSyncRef.current.set(id, nowMs);
      }

      autoSyncInFlightRef.current = true;
      setAutoSyncingLinks(true);
      try {
        const result = await autoSyncPendingDriveLinks(ids);
        for (const item of result.synced) {
          applySyncedDriveFields(item.activityId, item.driveFields);
        }
        if (result.synced.length > 0 && result.failed.length === 0) {
          setSyncMessage(
            `Automatically linked ${result.synced.length} Google Drive photo${
              result.synced.length === 1 ? '' : 's'
            } to Firebase.`
          );
        } else if (result.failed.length > 0) {
          const firstErr = result.failed[0].error;
          setSyncMessage(
            `Linked ${result.synced.length} photo${
              result.synced.length === 1 ? '' : 's'
            }; ${result.failed.length} failed to save link to Firebase: ${firstErr}`
          );
        } else if (force && result.pending.length > 0) {
          setSyncMessage(
            `${result.pending.length} pending photo${
              result.pending.length === 1 ? ' was' : 's were'
            } not yet returned by Google Drive search. Ensure your Apps Script supports action="find", or paste the Drive link manually on the activity card.`
          );
        }
      } catch (err) {
        if (force) {
          setSyncMessage(
            err instanceof Error
              ? err.message
              : 'Unable to auto-sync pending Google Drive photo links.'
          );
        }
      } finally {
        autoSyncInFlightRef.current = false;
        setAutoSyncingLinks(false);
      }
    },
    [uid, isOfflineSession, isEffectivelyOnline, queuedItems, applySyncedDriveFields]
  );

  // Automatically check Google Drive and write missing links to Firestore when online
  useEffect(() => {
    if (
      !isEffectivelyOnline ||
      isOfflineSession ||
      !auth.currentUser ||
      unlinkedPendingActivities.length === 0
    ) {
      return;
    }
    void runAutoSyncPendingLinks(unlinkedPendingActivities, false);
  }, [
    isEffectivelyOnline,
    isOfflineSession,
    unlinkedPendingActivities,
    runAutoSyncPendingLinks,
  ]);

  const handleRefreshCloudActivities = useCallback(async () => {
    if (!uid || isOfflineSession || !auth.currentUser || refreshingCloud) return;
    setRefreshingCloud(true);
    try {
      await setFirestoreNetworkEnabled(true);
      const fresh = await refreshWorkerActivitiesFromServer(auth.currentUser.uid);
      setCloudActivities(fresh);
      await runAutoSyncPendingLinks(fresh, true);
    } catch (err) {
      setSyncMessage(
        err instanceof Error
          ? err.message
          : 'Unable to refresh field activities from the server.'
      );
    } finally {
      setRefreshingCloud(false);
    }
  }, [uid, isOfflineSession, refreshingCloud, runAutoSyncPendingLinks]);

  // Only clear a queued activity once its Firestore record BOTH exists AND has the Google Drive photo linked.
  // Never delete a queued photo if the record is still `pending_drive`!
  useEffect(() => {
    if (queuedItems.length === 0 || cloudActivities.length === 0) return;
    const fullySyncedIds = new Set(
      cloudActivities
        .filter((a) => a.photoStorage === 'google_drive' && Boolean(a.driveFileId))
        .map((a) => a.id)
    );
    const alreadySynced = queuedItems.filter((item) => fullySyncedIds.has(item.id));
    if (alreadySynced.length === 0) return;
    void Promise.all(
      alreadySynced.map((item) => removeQueuedActivity(item.id))
    ).then(() => refreshQueue());
  }, [queuedItems, cloudActivities, refreshQueue]);

  useEffect(() => {
    const syncNetworkState = () => {
      setBrowserOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    };
    window.addEventListener('online', syncNetworkState);
    window.addEventListener('offline', syncNetworkState);
    window.addEventListener('focus', syncNetworkState);
    document.addEventListener('visibilitychange', syncNetworkState);
    return () => {
      window.removeEventListener('online', syncNetworkState);
      window.removeEventListener('offline', syncNetworkState);
      window.removeEventListener('focus', syncNetworkState);
      document.removeEventListener('visibilitychange', syncNetworkState);
    };
  }, []);

  // Subscribe to worker's synced field activities in Firestore
  useEffect(() => {
    if (!uid || !workerProfile) {
      setLoadingActivities(false);
      return;
    }
    const cached = loadCachedWorkerActivities(uid);
    if (cached.length > 0) {
      setCloudActivities(cached);
      setLoadingActivities(false);
    } else {
      setLoadingActivities(!isOfflineSession);
    }

    const activeAuthUid = auth.currentUser?.uid;
    if (isOfflineSession || !activeAuthUid || activeAuthUid !== uid) {
      setLoadingActivities(false);
      return;
    }

    const q = query(
      collection(db, 'field_activities'),
      where('workerId', '==', activeAuthUid),
      limit(200)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FieldActivity);
        list.sort((a, b) =>
          `${b.activityDate} ${b.timeLogged}`.localeCompare(
            `${a.activityDate} ${a.timeLogged}`
          )
        );
        setCloudActivities(list);
        saveCachedWorkerActivities(uid, list);
        setLoadingActivities(false);
      },
      (err) => {
        setLoadingActivities(false);
        const errCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '').toLowerCase()
            : '';
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          errCode.includes('unavailable') ||
          msg.includes('offline') ||
          msg.includes('unavailable')
        ) {
          return;
        }
        if (
          errCode.includes('permission-denied') ||
          msg.includes('permission-denied') ||
          msg.includes('missing or insufficient permissions')
        ) {
          onFirestorePermissionDenied?.();
          return;
        }
        console.error('Field activities listener error:', err);
      }
    );
    return unsub;
  }, [uid, workerProfile, isOfflineSession, onFirestorePermissionDenied]);

  // Subscribe to worker's Field Work Plans in Firestore
  useEffect(() => {
    if (!uid || !workerProfile) {
      return;
    }
    const cached = loadCachedWorkerPlans(uid);
    if (cached.length > 0) {
      setCloudPlans(cached);
    }
    setPendingPlans(getPendingPlans(uid));

    const activeAuthUid = auth.currentUser?.uid;
    if (isOfflineSession || !activeAuthUid || activeAuthUid !== uid) {
      return;
    }

    const plansQuery = query(
      collection(db, 'field_work_plans'),
      where('workerId', '==', activeAuthUid),
      limit(200)
    );
    const unsubPlans = onSnapshot(
      plansQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FieldWorkPlan);
        list.sort((a, b) =>
          `${a.planDate} ${a.planTime}`.localeCompare(`${b.planDate} ${b.planTime}`)
        );
        setCloudPlans(list);
        saveCachedWorkerPlans(uid, list);
      },
      (err) => {
        const errCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '').toLowerCase()
            : '';
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          errCode.includes('unavailable') ||
          msg.includes('offline') ||
          msg.includes('unavailable')
        ) {
          return;
        }
        if (
          errCode.includes('permission-denied') ||
          msg.includes('permission-denied') ||
          msg.includes('missing or insufficient permissions')
        ) {
          onFirestorePermissionDenied?.();
          return;
        }
        console.error('Field work plans listener error:', err);
      }
    );
    return unsubPlans;
  }, [uid, workerProfile, isOfflineSession, onFirestorePermissionDenied]);

  // Automatic Upload Engine when internet is connected
  // Remember which queued entries are already saved in Firestore, so a brief reload of the
  // live list cannot flip the card back to "Queued Offline" with an old error.
  const [savedRecordIds, setSavedRecordIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const ids = cloudActivities
      .filter((a) => a.photoStorage === 'pending_drive')
      .map((a) => a.id);
    if (ids.length === 0) return;
    setSavedRecordIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [cloudActivities]);

  const nextTryRef = useRef<Record<string, { at: number; fails: number }>>({});
  const syncPendingQueue = useCallback(async (manualArg?: unknown) => {
    const manual = manualArg === true;
    const liveOnline = typeof navigator === 'undefined' || navigator.onLine;
    if (!isEffectivelyOnline || !liveOnline || syncInFlightRef.current) return;
    if (!auth.currentUser) return;
    if (!workerProfile || (workerProfile.status !== 'approved' && !isAdminUser)) {
      return;
    }

    syncInFlightRef.current = true;
    try {
      const allItems = await getQueuedActivities(uid);
      // Entries that just failed or are only waiting on Google Drive are retried with
      // a back-off, so the screen is not redrawn and the network not hit every 15 seconds.
      const nowMs = Date.now();
      const items = manual
        ? allItems
        : allItems.filter((i) => (nextTryRef.current[i.id]?.at ?? 0) <= nowMs);
      const queuedPlansList = getPendingPlans(uid);
      if (items.length === 0 && queuedPlansList.length === 0) {
        return;
      }

      // Ensure Firestore network is enabled after mobile offline launches / sleep
      await setFirestoreNetworkEnabled(true);

      let activeDriveConfig = mainDriveConfigRef.current;
      let latestStatus = backendDriveStatusRef.current;

      if (items.length > 0) {
        if (!activeDriveConfig?.folderId) {
          try {
            const fetchedCfg = await fetchMainDriveStorageConfig();
            if (fetchedCfg?.folderId) {
              activeDriveConfig = fetchedCfg;
              mainDriveConfigRef.current = fetchedCfg;
              setMainDriveConfig(fetchedCfg);
              setMainDriveConfigLoaded(true);
            }
          } catch {
            // Keep existing config if transient read fails
          }
        }
        if (!latestStatus.ready) {
          latestStatus = await checkLiveBackendDriveStatus();
        }
      }

      const isDriveReadyNow = Boolean(
        activeDriveConfig?.folderId && latestStatus.ready
      );

      setSyncing(true);
      setSyncMessage('');
      let uploadedCount = 0;
      let recordOnlyCount = 0;
      let uploadedPlansCount = 0;
      let driveAuthBlocked = false;
      let lastUploadError = '';

      if (items.length > 0) {
        for (const item of items) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            break;
          }
          try {
            const outcome = await uploadWithTimeout(
              {
                ...item,
                workerName: workerProfile.fullName,
                employeeId: workerProfile.employeeId,
                department: workerProfile.department,
              },
              activeDriveConfig,
              { skipDriveUpload: !isDriveReadyNow }
            );
            if (outcome.photoUploaded) {
              applySyncedDriveFields(item.id, outcome.driveFields);
              await removeQueuedActivity(item.id);
              delete nextTryRef.current[item.id];
              uploadedCount++;
            } else if (outcome.recordSaved) {
              recordOnlyCount++;
              // Record is safe; only Drive is pending, so check again in a minute.
              nextTryRef.current[item.id] = { at: Date.now() + 60000, fails: 0 };
              // Record is in Firestore now; drop any stale error from an earlier failed attempt.
              if (item.lastError) {
                await updateQueuedActivityError(item.id, '');
              }
            }
          } catch (err) {
            if (err instanceof DriveAuthRequiredError) {
              driveAuthBlocked = true;
              await updateQueuedActivityError(item.id, err.message);
              break;
            }
            if (err instanceof MainDriveNotConfiguredError) {
              lastUploadError = err.message;
              await updateQueuedActivityError(item.id, err.message);
              break;
            }
            const msg = err instanceof Error ? err.message : 'Upload failed';
            lastUploadError = msg;
            {
              const prevFails = nextTryRef.current[item.id]?.fails ?? 0;
              const fails = prevFails + 1;
              nextTryRef.current[item.id] = {
                at: Date.now() + Math.min(300000, 20000 * 2 ** (fails - 1)),
                fails,
              };
            }
            await updateQueuedActivityError(item.id, msg);
            const lowerMsg = msg.toLowerCase();
            if (
              lowerMsg.includes('timeout') ||
              lowerMsg.includes('offline') ||
              lowerMsg.includes('unavailable') ||
              lowerMsg.includes('did not return a valid file id') ||
              lowerMsg.includes('upload relay')
            ) {
              // Connection-level problem: stop and retry the whole queue later.
              break;
            }
            // Any other error (e.g. a rejected record) only affects this item;
            // continue so the remaining queued activities still sync.
          }
        }
      }

      for (const plan of queuedPlansList) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          break;
        }
        try {
          await Promise.race([
            createFieldWorkPlan({
              ...plan,
              workerName: workerProfile.fullName,
              employeeId: workerProfile.employeeId,
              department: workerProfile.department,
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Network timeout')), UPLOAD_TIMEOUT_MS)
            ),
          ]);
          removePendingPlan(uid, plan.id);
          uploadedPlansCount++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Plan sync failed';
          updatePendingPlanError(uid, plan.id, msg);
          if (
            msg.toLowerCase().includes('timeout') ||
            msg.toLowerCase().includes('offline') ||
            msg.toLowerCase().includes('unavailable')
          ) {
            break;
          }
        }
      }

      await refreshQueue();
      setPendingPlans(getPendingPlans(uid));

      if (driveAuthBlocked) {
        setSyncMessage(
          `Field activity record is saved in Firebase, but central photo storage (${BOOTSTRAP_ADMIN_EMAIL}) is awaiting activation. Queued photos remain safely stored on this device.`
        );
      } else if (recordOnlyCount > 0 && uploadedCount === 0 && uploadedPlansCount === 0) {
        const reason = !activeDriveConfig?.folderId
          ? 'No Drive folder saved in Firestore (app_settings/drive_storage).'
          : latestStatus.error
            ? `Backend status check failed: ${latestStatus.error}`
            : 'Backend reports Google Drive webhook/relay is not connected.';
        setSyncMessage(
          `${recordOnlyCount} record${recordOnlyCount === 1 ? '' : 's'} saved in Field Activities. Photos stay queued for Google Drive: ${reason}`
        );
      } else if (uploadedCount > 0 || uploadedPlansCount > 0) {
        const parts: string[] = [];
        if (uploadedCount > 0) {
          parts.push(
            `${uploadedCount} field ${
              uploadedCount === 1 ? 'photo' : 'photos'
            } uploaded to ${BOOTSTRAP_ADMIN_EMAIL}'s Google Drive (links saved in Firebase)`
          );
        }
        if (uploadedPlansCount > 0) {
          parts.push(
            `${uploadedPlansCount} field work ${
              uploadedPlansCount === 1 ? 'plan' : 'plans'
            }`
          );
        }
        setSyncMessage(`Synced ${parts.join(' and ')}.`);
      } else if (lastUploadError) {
        setSyncMessage(`Auto-upload paused — ${lastUploadError}`);
      }
    } finally {
      syncInFlightRef.current = false;
      setSyncing(false);
    }
  }, [
    isEffectivelyOnline,
    workerProfile,
    isAdminUser,
    uid,
    refreshQueue,
    checkLiveBackendDriveStatus,
    applySyncedDriveFields,
  ]);

  useEffect(() => {
    if (
      isEffectivelyOnline &&
      !isOfflineSession &&
      (queuedItems.length > 0 || pendingPlans.length > 0)
    ) {
      void syncPendingQueue();
    }
  }, [
    isEffectivelyOnline,
    isOfflineSession,
    queuedItems.length,
    pendingPlans.length,
    centralDriveReady,
    mainDriveConfig?.folderId,
    syncPendingQueue,
  ]);

  // Immediate & periodic background retry when mobile OS regains signal or wakes from sleep
  useEffect(() => {
    if (!isEffectivelyOnline || isOfflineSession || (queuedItems.length === 0 && pendingPlans.length === 0)) {
      return;
    }
    const triggerSync = () => {
      void syncPendingQueue();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncPendingQueue();
      }
    };
    const timer = window.setInterval(triggerSync, 15000);
    window.addEventListener('online', triggerSync);
    window.addEventListener('focus', triggerSync);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', triggerSync);
      window.removeEventListener('focus', triggerSync);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isEffectivelyOnline, isOfflineSession, queuedItems.length, pendingPlans.length, syncPendingQueue]);

  const handleSubmitFieldWork = async (item: QueuedFieldActivity) => {
    const liveOnline = typeof navigator === 'undefined' || navigator.onLine;
    let activeDriveConfig = mainDriveConfigRef.current;
    let latestStatus = backendDriveStatusRef.current;

    if (isEffectivelyOnline && liveOnline && auth.currentUser) {
      await setFirestoreNetworkEnabled(true);
      if (!activeDriveConfig?.folderId) {
        try {
          const fetchedCfg = await fetchMainDriveStorageConfig();
          if (fetchedCfg?.folderId) {
            activeDriveConfig = fetchedCfg;
            mainDriveConfigRef.current = fetchedCfg;
            setMainDriveConfig(fetchedCfg);
            setMainDriveConfigLoaded(true);
          }
        } catch {
          // Proceed to queue fallback if transient network error occurs
        }
      }
      if (!latestStatus.ready) {
        latestStatus = await checkLiveBackendDriveStatus();
      }
    }

    const isDriveReadyNow = Boolean(
      activeDriveConfig?.folderId && latestStatus.ready
    );
    const canSaveRecordNow =
      isEffectivelyOnline &&
      liveOnline &&
      Boolean(auth.currentUser) &&
      (workerProfile?.status === 'approved' || isAdminUser);

    let immediateErrorMessage = '';
    let recordWasSaved = false;
    if (canSaveRecordNow) {
      try {
        const outcome = await uploadWithTimeout(item, activeDriveConfig, {
          skipDriveUpload: !isDriveReadyNow,
        });
        recordWasSaved = outcome.recordSaved;
        if (outcome.photoUploaded) {
          applySyncedDriveFields(item.id, outcome.driveFields);
          setSyncMessage(
            `Record saved in Field Activities and photo uploaded to your Google Drive folder (${
              activeDriveConfig?.ownerEmail || BOOTSTRAP_ADMIN_EMAIL
            }).`
          );
          setActiveTab('activities');
          return;
        }
      } catch (err) {
        immediateErrorMessage =
          err instanceof Error ? err.message : 'Failed to save field activity.';
      }
    }

    await enqueueOfflineActivity(
      immediateErrorMessage ? { ...item, lastError: immediateErrorMessage } : item
    );
    await refreshQueue();
    setSyncMessage(
      immediateErrorMessage
        ? `Saved to queue for auto-retry. ${immediateErrorMessage}`
        : recordWasSaved
          ? `Record saved in Field Activities. Photo stays queued and will upload to your Google Drive folder once ${
              !activeDriveConfig?.folderId
                ? 'the central Drive folder is configured'
                : latestStatus.error
                  ? `backend connects (${latestStatus.error})`
                  : 'central Drive storage is active'
            }.`
          : 'Saved to offline queue. It will save to Field Activities first, then upload the photo to your Google Drive folder when connected.'
    );
    setActiveTab('activities');
  };

  const savePlanRecord = async (plan: PendingFieldWorkPlan) => {
    const liveOnline = typeof navigator === 'undefined' || navigator.onLine;
    const canUploadNow =
      isEffectivelyOnline &&
      liveOnline &&
      Boolean(auth.currentUser) &&
      (workerProfile?.status === 'approved' || isAdminUser);

    if (canUploadNow) {
      try {
        await Promise.race([
          createFieldWorkPlan(plan),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Network timeout')), UPLOAD_TIMEOUT_MS)
          ),
        ]);
        setCloudPlans((prev) => {
          if (prev.some((p) => p.id === plan.id)) return prev;
          const next = [...prev, plan].sort((a, b) =>
            `${a.planDate} ${a.planTime}`.localeCompare(`${b.planDate} ${b.planTime}`)
          );
          saveCachedWorkerPlans(uid, next);
          return next;
        });
        return true;
      } catch {
        // Fall back immediately to offline queue
      }
    }

    enqueuePendingPlan(plan);
    setPendingPlans(getPendingPlans(uid));
    return false;
  };

  const handleSubmitPlan = async (plan: PendingFieldWorkPlan) => {
    const syncedNow = await savePlanRecord(plan);
    setPlanFocusDate(plan.planDate);
    setPlanViewMode('weekly-pdf');
    setSyncMessage(
      syncedNow
        ? 'Field Work Plan saved. Weekly Field Work Plan PDF form is ready to download or print.'
        : 'Field Work Plan saved offline and will automatically sync when connected. Weekly Field Work Plan PDF form is ready to download or print.'
    );
    setActiveTab('plan');
  };

  const handleUpdatePlan = async (
    plan: DisplayFieldWorkPlan,
    updates: {
      planDate: string;
      planTime: string;
      planTimeOut?: string;
      activity: string;
      location: string;
      transportationMode?: string;
      transportationRate?: number;
      mealAllowance?: number;
    }
  ) => {
    if (plan.isQueuedOffline) {
      updatePendingPlan(uid, plan.id, updates);
      setPendingPlans(getPendingPlans(uid));
      return;
    }

    // Optimistically reflect update locally, then persist to Firestore (offline cache handles reconnection sync)
    setCloudPlans((prev) =>
      prev.map((p) => (p.id === plan.id ? { ...p, ...updates } : p))
    );

    const liveOnline = typeof navigator === 'undefined' || navigator.onLine;
    if (isEffectivelyOnline && liveOnline && auth.currentUser) {
      try {
        await Promise.race([
          updateFieldWorkPlan(plan.id, updates),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Network timeout')), UPLOAD_TIMEOUT_MS)
          ),
        ]);
      } catch {
        // Firestore persistentLocalCache queues the doc update for reconnect sync
      }
    } else {
      void updateFieldWorkPlan(plan.id, updates).catch(() => {});
    }
  };

  const handleDeletePlan = async (plan: DisplayFieldWorkPlan) => {
    if (plan.isQueuedOffline) {
      removePendingPlan(uid, plan.id);
      setPendingPlans(getPendingPlans(uid));
      return;
    }
    await deleteFieldWorkPlan(plan.id);
  };

  const combinedPlans = useMemo<DisplayFieldWorkPlan[]>(() => {
    const cloudIds = new Set(cloudPlans.map((p) => p.id));
    const offlineOnly = pendingPlans
      .filter((p) => !cloudIds.has(p.id))
      .map((p) => ({
        ...p,
        isQueuedOffline: true,
      }));
    return [...offlineOnly, ...cloudPlans].sort((a, b) =>
      `${a.planDate} ${a.planTime}`.localeCompare(`${b.planDate} ${b.planTime}`)
    );
  }, [cloudPlans, pendingPlans]);

  // Combine synced cloud activities with queued offline items for dashboard metrics & calendar
  const combinedActivities = useMemo<
    Array<FieldActivity & { offlineImageData?: string; isQueuedOffline?: boolean }>
  >(() => {
    const cloudIds = new Set(cloudActivities.map((a) => a.id));
    const pendingAsActivities = queuedItems
      .filter((q) => !cloudIds.has(q.id))
      .map((q) => ({
        ...q,
        hasPhoto: true,
        verificationStatus: 'submitted' as const,
        adminNotes: '',
        offlineImageData: q.imageData,
        isQueuedOffline: true,
      }));
    return [...pendingAsActivities, ...cloudActivities];
  }, [cloudActivities, queuedItems]);

  // Filtered activities
  const filteredCloudActivities = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    if (!q) return cloudActivities;
    return cloudActivities.filter(
      (a) =>
        a.barangay.toLowerCase().includes(q) ||
        a.activityType.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.activityDate.includes(q)
    );
  }, [cloudActivities, activitySearch]);

  // Stats
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(today.getDate()).padStart(2, '0')}`;
  const currentYm = formatYearMonth(calYear, calMonth);
  const monthActivities = useMemo(
    () => combinedActivities.filter((a) => a.activityDate.startsWith(currentYm)),
    [combinedActivities, currentYm]
  );
  const todayCount = useMemo(
    () => combinedActivities.filter((a) => a.activityDate === todayStr).length,
    [combinedActivities, todayStr]
  );
  const coveredBarangays = useMemo(
    () => new Set(monthActivities.map((a) => a.barangay)),
    [monthActivities]
  );

  // Calendar grid computation
  const calendarDays = useMemo(() => {
    const daysCount = getDaysInMonth(calYear, calMonth);
    const firstWeekday = new Date(calYear, calMonth, 1).getDay();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysCount; d++) cells.push(d);
    return cells;
  }, [calYear, calMonth]);

  const activitiesByDate = useMemo(() => {
    const map = new Map<
      string,
      Array<FieldActivity & { offlineImageData?: string; isQueuedOffline?: boolean }>
    >();
    for (const act of combinedActivities) {
      const list = map.get(act.activityDate) || [];
      list.push(act);
      map.set(act.activityDate, list);
    }
    return map;
  }, [combinedActivities]);

  const selectedDayActivities = activitiesByDate.get(selectedDateStr) || [];

  const shiftMonth = (delta: number) => {
    const next = new Date(calYear, calMonth + delta, 1);
    setCalYear(next.getFullYear());
    setCalMonth(next.getMonth());
    setSelectedDateStr(
      `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`
    );
  };

  const handleSignOutClick = () => {
    if (onSignOut) {
      void onSignOut();
    } else {
      void signOutUser();
    }
  };

  // If worker has not registered yet, present registration UI directly
  if (!workerProfile || showProfileEditor) {
    return (
      <div className="min-h-screen bg-[#F7F9F4]">
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-[#D9E2D6] px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo.png"
              alt="Office of the City Agriculturist Logo"
              className="w-8 h-8 rounded-full object-cover shrink-0 ring-1 ring-[#F0B418]"
            />
            <span className="font-display text-sm sm:text-base font-bold tracking-tight text-[#0F1F14] truncate">
              Office of the City Agriculturist Fieldwork APP
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            {isAdminUser && (
              <button
                type="button"
                onClick={onOpenAdminPortal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBDAC7] bg-[#EFF7EF] text-xs font-semibold text-[#145318] hover:bg-[#DFEFDF] whitespace-nowrap shrink-0"
              >
                <Shield className="w-3.5 h-3.5 text-[#166B1A]" />
                Admin Portal
              </button>
            )}
            <button
              type="button"
              onClick={handleSignOutClick}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-[#EFF4EC] whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="max-w-4xl mx-auto p-4 sm:p-8">
          <WorkerRegistrationCard
            uid={uid}
            email={email}
            displayName={displayName}
            isAdminUser={isAdminUser}
            adminRole={adminRole}
            adminOffice={adminOffice}
            existingProfile={workerProfile}
            onSaved={(saved) => {
              onProfileChange(saved);
              setShowProfileEditor(false);
            }}
            onClose={
              workerProfile ? () => setShowProfileEditor(false) : undefined
            }
          />
        </main>
      </div>
    );
  }

  const canLogFieldWork =
    workerProfile.status === 'approved' || isAdminUser;

  return (
    <div className="min-h-screen bg-[#F7F9F4] pb-24">
      {/* Compact 56px Sticky Top Bar */}
      <header className="no-print sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-[#D9E2D6] px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo.png"
            alt="Office of the City Agriculturist Logo"
            className="w-8 h-8 rounded-full object-cover shrink-0 ring-1 ring-[#F0B418]"
          />
          <span className="font-display text-sm sm:text-base font-bold tracking-tight text-[#0F1F14] truncate">
            Office of the City Agriculturist Fieldwork APP
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />
          <FlaggedNotificationsBell
            activities={cloudActivities}
            scopeKey={`worker_${uid}`}
            onInspectActivity={(act) => setInspectedActivity({ activity: act })}
            onUnreadCountChange={setUnreadFlaggedCount}
          />
          <button
            type="button"
            onClick={() => setSimulateOffline((v) => !v)}
            title="Toggle offline queue test mode"
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              isEffectivelyOnline
                ? 'border-[#BBD9BC] bg-[#EFF7EF] text-[#145318]'
                : 'border-[#E9CA79] bg-[#FEF9E7] text-[#784905]'
            }`}
          >
            {isEffectivelyOnline ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {isEffectivelyOnline ? 'Online' : simulateOffline ? 'Offline (Test)' : 'Offline'}
            </span>
          </button>

          {isAdminUser && (
            <button
              type="button"
              onClick={onOpenAdminPortal}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-[#CBDAC7] bg-[#EFF7EF] text-xs font-semibold text-[#145318] hover:bg-[#DFEFDF] whitespace-nowrap shrink-0"
            >
              <Shield className="w-3.5 h-3.5 text-[#166B1A]" />
              Admin Web
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowProfileEditor(true)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#D9E2D6] bg-[#F5F9F2] text-xs font-medium text-[#0F1F14] hover:bg-[#E8F1E4] whitespace-nowrap shrink-0"
            aria-label="Worker Profile"
          >
            {safeJpegDataUrl(workerProfile.profilePhotoData) ? (
              <img
                src={safeJpegDataUrl(workerProfile.profilePhotoData)}
                alt={workerProfile.fullName}
                className="w-5 h-5 rounded-full object-cover"
              />
            ) : (
              <UserCircle2 className="w-4 h-4 text-[#166B1A]" />
            )}
            <span className="hidden md:inline max-w-[120px] truncate">
              {workerProfile.fullName}
            </span>
          </button>

          <button
            type="button"
            onClick={handleSignOutClick}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-[#0F1F14] hover:bg-[#EFF4EC]"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
        {syncMessage && (
          <div className="no-print p-3.5 rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] text-xs text-[#145318] flex items-center justify-between gap-3">
            <span>{syncMessage}</span>
            <button
              type="button"
              onClick={() => setSyncMessage('')}
              className="font-semibold text-[#166B1A] hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        <FlaggedActivityBanner
          activities={cloudActivities}
          scopeKey={`worker_${uid}`}
          onInspectActivity={(act) => setInspectedActivity({ activity: act })}
        />

        {/* TAB 1: FIELD WORK */}
        {activeTab === 'field-work' && (
          <div className="space-y-6">
            {/* Field Work Action Card */}
            <section className="bg-gradient-to-br from-[#EFF7EF] via-white to-[#FEF9E7] border border-[#BBD9BC] rounded-2xl p-5 sm:p-6">
              {!canLogFieldWork && (
                <div className="mb-4 p-4 rounded-xl bg-[#FEF9E7] border border-[#E9CA79] text-xs text-[#784905]">
                  Your worker registration is currently{' '}
                  <span className="font-semibold">{workerProfile.status}</span>. An
                  administrator must approve your account in the Admin Web Portal
                  before field submissions can sync to the cloud.
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-[#0C3B1A]">
                    Start New Field Deployment Log
                  </div>
                  <p className="text-xs text-[#2F5E34] mt-0.5">
                    Select any of the 70 Maasin City barangays, choose your field
                    activity, and capture a GPS-embedded photo.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!canLogFieldWork}
                  onClick={() => setShowFieldWorkModal(true)}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#166B1A] text-white text-sm font-semibold hover:bg-[#115515] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 shadow-xs"
                >
                  <Plus className="w-4 h-4 text-[#F0B418]" />
                  Log Field Work
                </button>
              </div>
            </section>

            {/* Quick Summary Metrics — Logo Color Palette Cards */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#EFF7EF] border border-[#BBD9BC] rounded-2xl p-4">
                <div className="text-xs font-semibold text-[#145318]">
                  Logged Today
                </div>
                <div className="text-2xl font-bold text-[#0C3B1A] mt-1 tabular-nums">
                  {todayCount}
                </div>
                <div className="text-xs text-[#2E6B34] mt-1 tabular-nums">
                  {todayStr}
                </div>
              </div>

              <div className="bg-[#FEF9E7] border border-[#E9CA79] rounded-2xl p-4">
                <div className="text-xs font-semibold text-[#784905]">
                  Pending Auto-Upload
                </div>
                <div className="text-2xl font-bold text-[#683E04] mt-1 tabular-nums">
                  {queuedItems.length}
                </div>
                <div className="text-xs text-[#925808] mt-1">
                  {queuedItems.length > 0 ? 'Waiting for sync' : 'All synced'}
                </div>
              </div>

              <div className="bg-[#EFF8FC] border border-[#BAE0F0] rounded-2xl p-4">
                <div className="text-xs font-semibold text-[#075985]">
                  This Month Logs
                </div>
                <div className="text-2xl font-bold text-[#0C4A6E] mt-1 tabular-nums">
                  {monthActivities.length}
                </div>
                <div className="text-xs text-[#0369A1] mt-1">
                  {formatMonthTitle(calYear, calMonth)}
                </div>
              </div>

              <div className="bg-[#FBF5F0] border border-[#E0C6B4] rounded-2xl p-4">
                <div className="text-xs font-semibold text-[#5C3422]">
                  Barangays Visited
                </div>
                <div className="text-2xl font-bold text-[#4A2819] mt-1 tabular-nums">
                  {coveredBarangays.size} / 70
                </div>
                <div className="text-xs text-[#7A4A31] mt-1">
                  Maasin City Coverage
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: FIELD ACTIVITIES (LIST, AUTO-UPLOAD QUEUE, CALENDAR & DTR) */}
        {activeTab === 'activities' && (
          <div className="space-y-6">
            {/* Fused Field Activities View Switcher */}
            <section className="no-print bg-[#F5F9F2] border border-[#CBDAC7] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#0F1F14]">
                  Field Activities
                </h2>
                <p className="text-xs text-[#2F5E34] mt-0.5">
                  View uploaded reports, auto-upload queue, monthly calendar, and DTR.
                </p>
              </div>
              <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#E6EFE3] rounded-xl w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setActivitiesSubView('list')}
                  className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activitiesSubView === 'list'
                      ? 'bg-[#166B1A] text-white shadow-xs'
                      : 'text-[#145318] hover:bg-white/70'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  Activities
                </button>
                <button
                  type="button"
                  onClick={() => setActivitiesSubView('calendar')}
                  className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activitiesSubView === 'calendar'
                      ? 'bg-[#166B1A] text-white shadow-xs'
                      : 'text-[#145318] hover:bg-white/70'
                  }`}
                >
                  <CalendarIcon className="w-3.5 h-3.5" />
                  Calendar
                </button>
                <button
                  type="button"
                  onClick={() => setActivitiesSubView('dtr')}
                  className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activitiesSubView === 'dtr'
                      ? 'bg-[#166B1A] text-white shadow-xs'
                      : 'text-[#145318] hover:bg-white/70'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  DTR Form
                </button>
              </div>
            </section>

            {activitiesSubView === 'list' && (
              <>
                {/* Offline Auto-Upload Queue Panel */}
                <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#0F1F14]">
                        Auto-Upload Queue ({queuedItems.length})
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Field logs captured offline are safely stored on your device and
                        automatically upload when connected to the internet.
                      </p>
                      <p className="text-[10px] text-slate-400 mt-1">
                        App build: {APP_BUILD_LABEL}
                      </p>
                    </div>
                      <button
                        type="button"
                        disabled={
                          !isEffectivelyOnline ||
                          syncing ||
                          queuedItems.length === 0
                        }
                        onClick={() => void syncPendingQueue(true)}
                        className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                        {syncing ? 'Uploading...' : 'Sync Now'}
                      </button>
                  </div>

                  {queuedItems.length > 0 && !centralDriveReady && isEffectivelyOnline && (
                    <div className="p-3.5 rounded-xl bg-[#FEF9E7] border border-[#E9CA79] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs text-[#784905] space-y-1">
                        <div>
                          <strong>Waiting for Main Account Drive storage:</strong>{' '}
                          {queuedItems.length} queued photo
                          {queuedItems.length === 1 ? '' : 's'} will upload
                          automatically into{' '}
                          {mainDriveConfig?.ownerEmail || BOOTSTRAP_ADMIN_EMAIL}
                          &apos;s Google Drive once connected.
                        </div>
                        {mainDriveConfigLoaded && (
                          <div className="text-[11px] font-mono text-[#925808] break-words">
                            Diagnostic:{' '}
                            {!mainDriveConfig?.folderId
                              ? 'no Drive folder saved in Firestore (app_settings/drive_storage).'
                              : backendDriveStatus.error
                                ? `backend status check failed: ${backendDriveStatus.error}`
                                : 'backend reports Drive not connected (webhook not configured).'}
                          </div>
                        )}
                      </div>
                      {isAdminUser && (
                        <button
                          type="button"
                          onClick={onOpenAdminPortal}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] whitespace-nowrap shrink-0"
                        >
                          Open Admin Drive Storage
                        </button>
                      )}
                    </div>
                  )}

                  {queuedItems.length === 0 ? (
                    unlinkedPendingDriveCount > 0 ? (
                      <div className="p-4 rounded-xl bg-[#FEF9E7] border border-[#E9CA79] text-xs text-[#784905] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <CloudOff className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                          <span>
                            {autoSyncingLinks ? (
                              <>
                                Auto-checking Google Drive for{' '}
                                <strong>{unlinkedPendingDriveCount}</strong> pending{' '}
                                {unlinkedPendingDriveCount === 1 ? 'photo' : 'photos'} and
                                linking to Firebase...
                              </>
                            ) : (
                              <>
                                {unlinkedPendingDriveCount} saved{' '}
                                {unlinkedPendingDriveCount === 1
                                  ? 'activity is'
                                  : 'activities are'}{' '}
                                still marked <strong>Photo Pending</strong> in Firestore
                                with no local queued copy. Tap{' '}
                                <strong>Refresh & Sync Links</strong> to retry automatic
                                Google Drive link retrieval, or tap the activity below to
                                paste its Drive link.
                              </>
                            )}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={
                            !isEffectivelyOnline || refreshingCloud || autoSyncingLinks
                          }
                          onClick={() => void handleRefreshCloudActivities()}
                          className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#E9CA79] bg-white text-xs font-semibold text-[#784905] hover:bg-[#FEF3C7] disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              refreshingCloud || autoSyncingLinks ? 'animate-spin' : ''
                            }`}
                          />
                          {refreshingCloud || autoSyncingLinks
                            ? 'Syncing Links...'
                            : 'Refresh & Sync Links'}
                        </button>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] text-xs text-[#145318] flex items-center gap-2.5">
                        <CloudUpload className="w-4 h-4 text-[#166B1A] shrink-0" />
                        All field activities are synchronized with Google Drive and Firebase.
                      </div>
                    )
                  ) : (
                    <div className="divide-y divide-[#E9CA79]/60 border border-[#E9CA79] rounded-xl bg-[#FEF9E7]/70 overflow-hidden">
                      {queuedItems.map((item) => {
                        const savedPendingDrive =
                          savedRecordIds.has(item.id) ||
                          cloudActivities.some(
                            (a) =>
                              a.id === item.id &&
                              a.photoStorage === 'pending_drive'
                          );
                        return (
                        <div
                          key={item.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs text-[#784905] font-semibold">
                              <CloudOff className="w-3.5 h-3.5 shrink-0" />
                              {savedPendingDrive
                                ? `Record Saved · Photo Pending Drive · Brgy. ${item.barangay}`
                                : `Queued Offline · Brgy. ${item.barangay}`}
                            </div>
                            <div className="text-sm font-semibold text-slate-900 mt-0.5">
                              {item.activityType}
                            </div>
                            <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
                              {item.activityDate} {item.timeLogged} · GPS:{' '}
                              {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
                            </div>
                            {savedPendingDrive ? (
                              <>
                                <div className="text-xs text-[#145318] mt-1">
                                  Your record is saved in Firestore. Only the photo is waiting for
                                  central Google Drive storage.
                                </div>
                                {(() => {
                                  const driveReason = item.lastError
                                    ? item.lastError
                                    : !mainDriveConfig?.folderId
                                      ? 'No central Drive folder is linked yet. The Main Admin must link it in Admin Portal → Main Drive Storage.'
                                      : !backendDriveStatus.ready
                                        ? backendDriveStatus.error ||
                                          'The Drive upload relay is not connected on the server.'
                                        : '';
                                  return driveReason ? (
                                    <div className="text-xs text-red-700 mt-1">
                                      Photo upload problem
                                      {item.lastError && item.lastErrorAtIso
                                        ? ` (${new Date(item.lastErrorAtIso).toLocaleTimeString([], {
                                            hour: '2-digit',
                                            minute: '2-digit',
                                          })})`
                                        : ''}
                                      : {driveReason}
                                    </div>
                                  ) : null;
                                })()}
                              </>
                            ) : (
                              item.lastError && (
                                <div className="text-xs text-red-700 mt-1">
                                  Last sync error
                                  {item.lastErrorAtIso
                                    ? ` (${new Date(item.lastErrorAtIso).toLocaleTimeString([], {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })})`
                                    : ''}
                                  : {item.lastError}
                                </div>
                              )
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setInspectedActivity({
                                activity: {
                                  ...item,
                                  hasPhoto: true,
                                  verificationStatus: 'submitted',
                                  adminNotes: '',
                                },
                                offlineImageData: item.imageData,
                              })
                            }
                            className="min-h-[40px] px-3.5 py-2 rounded-lg border border-[#CBDAC7] bg-white text-xs font-semibold text-[#145318] hover:bg-[#EFF7EF] whitespace-nowrap shrink-0"
                          >
                            View GPS Photo
                          </button>
                        </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Synced Cloud Field Activities */}
                <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#0F1F14]">
                        Uploaded Field Activities ({filteredCloudActivities.length})
                      </h2>
                      <p className="text-xs text-slate-600">
                        Real-time synchronized field reports stored in Firestore.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <input
                        type="text"
                        value={activitySearch}
                        onChange={(e) => setActivitySearch(e.target.value)}
                        placeholder="Filter by barangay, date, or activity..."
                        className="min-h-[40px] flex-1 sm:w-64 rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                      />
                      <button
                        type="button"
                        disabled={!isEffectivelyOnline || refreshingCloud}
                        onClick={() => void handleRefreshCloudActivities()}
                        title="Refresh latest field activities from Firestore"
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[#CBDAC7] bg-white text-[#145318] hover:bg-[#EFF7EF] disabled:opacity-40 shrink-0"
                        aria-label="Refresh field activities"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${
                            refreshingCloud ? 'animate-spin' : ''
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {loadingActivities ? (
                    <div className="space-y-2.5">
                      {[1, 2, 3].map((n) => (
                        <div
                          key={n}
                          className="h-16 rounded-xl bg-[#EFF4EC] animate-pulse"
                        />
                      ))}
                    </div>
                  ) : filteredCloudActivities.length === 0 ? (
                    <div className="text-center py-10 px-4 border border-dashed border-[#CBDAC7] bg-[#FAFCF8] rounded-xl">
                      <p className="text-sm text-slate-600">
                        No uploaded field activities match your filter yet.
                      </p>
                      {canLogFieldWork && (
                        <button
                          type="button"
                          onClick={() => setShowFieldWorkModal(true)}
                          className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#115515]"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          Log First Field Activity
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5ECE2] border border-[#D9E2D6] rounded-xl overflow-hidden">
                      {filteredCloudActivities.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => setInspectedActivity({ activity: act })}
                          className={`w-full text-left p-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            act.verificationStatus === 'flagged'
                              ? 'bg-red-50/75 hover:bg-red-50'
                              : 'hover:bg-[#F7FAF5]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-slate-500 tabular-nums">
                              Brgy. {act.barangay} · {act.activityDate} {act.timeLogged} ·{' '}
                              <span
                                className={`font-semibold capitalize ${
                                  act.verificationStatus === 'verified'
                                    ? 'text-[#166B1A]'
                                    : act.verificationStatus === 'flagged'
                                      ? 'text-red-700'
                                      : 'text-[#075985]'
                                }`}
                              >
                                {act.verificationStatus}
                              </span>
                            </div>
                            <div className="text-sm font-semibold text-slate-900 mt-0.5">
                              {act.activityType}
                            </div>
                            <p className="text-xs text-slate-600 truncate max-w-xl mt-0.5">
                              {act.description}
                            </p>
                            {act.verificationStatus === 'flagged' && (
                              <p className="text-xs text-red-700 font-medium mt-1 truncate max-w-xl">
                                Flagged Note:{' '}
                                {act.adminNotes?.trim() ||
                                  'Needs verification review. Tap to inspect.'}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {act.driveWebViewLink ||
                            (act.photoStorage === 'google_drive' &&
                              Boolean(act.driveFileId)) ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#BBD9BC] bg-[#EFF7EF] text-[11px] font-semibold text-[#145318]">
                                <CheckCircle2 className="w-3 h-3 text-[#166B1A]" />
                                Photo Linked
                              </span>
                            ) : act.photoStorage === 'pending_drive' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E9CA79] bg-[#FEF9E7] text-[11px] font-semibold text-[#784905]">
                                Photo Pending
                              </span>
                            ) : null}
                            <div className="flex items-center gap-1.5 text-xs font-mono text-[#166B1A] tabular-nums">
                              <MapPin className="w-3.5 h-3.5 text-[#0891C7]" />
                              {act.latitude.toFixed(4)}, {act.longitude.toFixed(4)}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}

            {activitiesSubView === 'calendar' && (
              <>
                <section className="no-print bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                    <div>
                      <h2 className="text-lg font-bold text-[#0F1F14]">
                        {formatMonthTitle(calYear, calMonth)}
                      </h2>
                      <p className="text-xs text-slate-600">
                        Tap a date to inspect your logged field work for that day.
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => shiftMonth(-1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                        aria-label="Previous month"
                      >
                        <ChevronLeft className="w-4 h-4 text-[#145318]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => shiftMonth(1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                        aria-label="Next month"
                      >
                        <ChevronRight className="w-4 h-4 text-[#145318]" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[#145318] mb-2">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                      <div key={d} className="py-1">
                        {d}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {calendarDays.map((dayNum, idx) => {
                      if (!dayNum) {
                        return <div key={`empty-${idx}`} className="h-14 sm:h-16" />;
                      }
                      const dateStr = `${currentYm}-${String(dayNum).padStart(2, '0')}`;
                      const dayLogs = activitiesByDate.get(dateStr) || [];
                      const isSelected = selectedDateStr === dateStr;
                      const isToday = dateStr === todayStr;

                      return (
                        <button
                          key={dateStr}
                          type="button"
                          onClick={() => setSelectedDateStr(dateStr)}
                          className={`h-14 sm:h-16 rounded-xl border p-1.5 flex flex-col items-center justify-between transition-colors tabular-nums ${
                            isSelected
                              ? 'border-[#166B1A] bg-[#EFF7EF] text-[#0C3B1A]'
                              : isToday
                                ? 'border-[#D99B06] bg-[#FEF9E7]/70 text-[#0F1F14]'
                                : 'border-[#D9E2D6] bg-white text-slate-800 hover:bg-[#F5F9F2]'
                          }`}
                        >
                          <span className="text-xs font-semibold">{dayNum}</span>
                          {dayLogs.length > 0 ? (
                            <span className="text-[10px] font-semibold text-[#166B1A]">
                              {dayLogs.length} {dayLogs.length === 1 ? 'log' : 'logs'}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-300">—</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="no-print bg-white border border-[#D9E2D6] rounded-2xl p-5 sm:p-6">
                  <h3 className="text-sm font-bold text-[#0F1F14] tabular-nums mb-3">
                    Activities on {selectedDateStr} ({selectedDayActivities.length})
                  </h3>
                  {selectedDayActivities.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No field activities recorded on this date.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5ECE2] border border-[#D9E2D6] rounded-xl overflow-hidden">
                      {selectedDayActivities.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() =>
                            setInspectedActivity({
                              activity: act,
                              offlineImageData: act.offlineImageData,
                            })
                          }
                          className="w-full text-left p-3.5 hover:bg-[#F7FAF5] flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-slate-500 tabular-nums">
                              {act.timeLogged} · Brgy. {act.barangay}
                              {act.isQueuedOffline ? ' · Queued Offline' : ''}
                            </div>
                            <div className="text-sm font-semibold text-slate-900">
                              {act.activityType}
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-[#166B1A] shrink-0">
                            Inspect Photo
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}

            {activitiesSubView === 'dtr' && (
              <>
                <section className="no-print bg-white border border-[#D9E2D6] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-[#0F1F14]">
                      {formatMonthTitle(calYear, calMonth)} — Field Work DTR
                    </h3>
                    <p className="text-xs text-slate-600">
                      Switch months to review or print your monthly field work record.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => shiftMonth(-1)}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                      aria-label="Previous month"
                    >
                      <ChevronLeft className="w-4 h-4 text-[#145318]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftMonth(1)}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                      aria-label="Next month"
                    >
                      <ChevronRight className="w-4 h-4 text-[#145318]" />
                    </button>
                  </div>
                </section>

                <DtrFormView
                  worker={workerProfile}
                  activities={cloudActivities}
                  plans={cloudPlans}
                  year={calYear}
                  monthIndex0={calMonth}
                />
              </>
            )}
          </div>
        )}

        {/* TAB 3: FIELD WORK PLAN (CALENDAR OF ACTIVITIES) */}
        {activeTab === 'plan' && (
          <FieldWorkPlanCalendar
            plans={combinedPlans}
            currentWorker={workerProfile}
            viewMode={planViewMode}
            onViewModeChange={setPlanViewMode}
            focusedDateStr={planFocusDate}
            title="Field Work Plan — Calendar of Activities"
            subtitle="View your scheduled field work dates, times, activities, and locations."
            canDeletePlan={() => true}
            onDeletePlan={handleDeletePlan}
            onAddPlan={
              canLogFieldWork
                ? (dateStr) => {
                    setPlanDefaultDate(dateStr);
                    setShowPlanModal(true);
                  }
                : undefined
            }
          />
        )}
      </main>

      {/* Bottom Navigation Bar: Field Work · Field Activities · Field Work Plan */}
      <nav
        aria-label="Primary Field Worker Navigation"
        className="no-print fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-white/95 backdrop-blur-md border-t border-[#D9E2D6]"
      >
        <div className="max-w-xl mx-auto h-full grid grid-cols-3 items-center">
          <button
            type="button"
            onClick={() => setActiveTab('field-work')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors ${
              activeTab === 'field-work'
                ? 'text-[#166B1A] font-semibold'
                : 'text-slate-500 hover:text-[#145318]'
            }`}
          >
            <Camera className="w-5 h-5" />
            <span className="text-[11px] tracking-tight whitespace-nowrap">
              Field Work
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('activities')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 relative transition-colors ${
              activeTab === 'activities'
                ? 'text-[#166B1A] font-semibold'
                : 'text-slate-500 hover:text-[#145318]'
            }`}
          >
            <div className="relative">
              <ClipboardList className="w-5 h-5" />
              {queuedItems.length > 0 && (
                <span
                  className={`absolute -top-1 ${
                    unreadFlaggedCount > 0 ? '-left-2.5' : '-right-2.5'
                  } px-1 min-w-[16px] h-4 rounded-md bg-[#D99B06] text-white text-[10px] font-bold flex items-center justify-center tabular-nums`}
                >
                  {queuedItems.length}
                </span>
              )}
              {unreadFlaggedCount > 0 && (
                <span
                  aria-label={`${unreadFlaggedCount} flagged activities`}
                  className="absolute -top-1 -right-2.5 px-1 min-w-[16px] h-4 rounded-md bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums"
                >
                  {unreadFlaggedCount}
                </span>
              )}
            </div>
            <span className="text-[11px] tracking-tight whitespace-nowrap">
              Field Activities
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('plan')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-1 relative transition-colors ${
              activeTab === 'plan'
                ? 'text-[#166B1A] font-semibold'
                : 'text-slate-500 hover:text-[#145318]'
            }`}
          >
            <div className="relative">
              <CalendarPlus className="w-5 h-5" />
              {pendingPlans.length > 0 && (
                <span className="absolute -top-1 -right-2.5 px-1 min-w-[16px] h-4 rounded-md bg-[#D99B06] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {pendingPlans.length}
                </span>
              )}
            </div>
            <span className="text-[11px] tracking-tight whitespace-nowrap">
              Field Work Plan
            </span>
          </button>
        </div>
      </nav>

      {/* Field Work Popup Form */}
      {showFieldWorkModal && (
        <FieldWorkFormModal
          worker={workerProfile}
          isOnline={isEffectivelyOnline}
          plans={combinedPlans}
          mainDriveConfig={mainDriveConfig}
          centralDriveReady={centralDriveReady}
          onClose={() => setShowFieldWorkModal(false)}
          onSubmitActivity={handleSubmitFieldWork}
          onUpdatePlan={handleUpdatePlan}
          onCreatePlan={async (plan) => {
            await savePlanRecord(plan);
          }}
        />
      )}

      {/* Field Work Plan Popup Form */}
      {showPlanModal && (
        <FieldWorkPlanFormModal
          worker={workerProfile}
          isOnline={isEffectivelyOnline}
          defaultDate={planDefaultDate}
          onClose={() => setShowPlanModal(false)}
          onSubmitPlan={handleSubmitPlan}
        />
      )}

      {/* Photo & GPS Location Inspector */}
      {inspectedActivity && (
        <PhotoInspectorModal
          activity={inspectedActivity.activity}
          offlineImageData={inspectedActivity.offlineImageData}
          onClose={() => setInspectedActivity(null)}
        />
      )}
    </div>
  );
};
