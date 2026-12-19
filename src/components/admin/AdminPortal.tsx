import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Calendar as CalendarIcon,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  HardDrive,
  LogOut,
  MapPin,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import {
  CITY_AGRICULTURIST_OFFICE,
  isAssignedOffice,
  MAASIN_BARANGAYS,
  resolveWorkerOffice,
  UNASSIGNED_OFFICE,
} from '../../data/maasinBarangays';
import { safeJpegDataUrl } from '../../lib/cameraGps';
import {
  downloadCsv,
  formatMonthTitle,
  formatYearMonth,
  getDaysInMonth,
} from '../../lib/dtrUtils';
import {
  adminDeleteActivity,
  adminDeleteWorker,
  adminGrantAdminAccess,
  adminRevokeAdminAccess,
  adminUpdateWorkerAccess,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  deleteFieldWorkPlan,
  isPrimaryMainAccountEmail,
  signOutUser,
  subscribeMainDriveStorageConfig,
  switchGoogleAccount,
} from '../../lib/firebase';
import { autoSyncPendingDriveLinks } from '../../lib/googleDrive';
import {
  AdminRole,
  AdminUser,
  DriveStorageConfig,
  FieldActivity,
  FieldWorkPlan,
  OfficeRecord,
  WorkerProfile,
  WorkerStatus,
} from '../../types/fieldWork';
import {
  BarangayCoverageDropdown,
  parseBarangayCoverage,
} from '../shared/BarangayCoverageDropdown';
import { DtrFormView } from '../shared/DtrFormView';
import { FieldWorkPlanCalendar } from '../shared/FieldWorkPlanCalendar';
import { FlaggedNotificationsBell } from '../shared/FlaggedNotificationsBell';
import { PhotoInspectorModal } from '../shared/PhotoInspectorModal';
import { PWAInstallButton } from '../shared/PWAInstallButton';
import { MaasinPhotoMap } from './MaasinPhotoMap';
import { MainDriveStoragePanel } from './MainDriveStoragePanel';
import { OfficesManagementPanel } from './OfficesManagementPanel';
import { ReportsAnalyticsPanel } from './ReportsAnalyticsPanel';

type AdminSection =
  | 'reports'
  | 'map'
  | 'workers'
  | 'offices'
  | 'storage'
  | 'plan'
  | 'calendar';

interface AdminPortalProps {
  adminEmail: string;
  adminRole?: AdminRole;
  adminOffice?: string | null;
  onSwitchToWorkerApp: () => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  adminEmail,
  adminRole = 'main',
  adminOffice = null,
  onSwitchToWorkerApp,
}) => {
  const isMainAdmin = adminRole !== 'office_admin';
  const isPrimaryMainAccount = isPrimaryMainAccountEmail(adminEmail);
  const lockedOffice = !isMainAdmin && adminOffice ? adminOffice : null;

  const [section, setSection] = useState<AdminSection>('reports');
  const [workers, setWorkers] = useState<WorkerProfile[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [offices, setOffices] = useState<OfficeRecord[]>([]);
  const [activities, setActivities] = useState<FieldActivity[]>([]);
  const [plans, setPlans] = useState<FieldWorkPlan[]>([]);
  const [driveStorageConfig, setDriveStorageConfig] =
    useState<DriveStorageConfig | null>(null);
  const [driveStorageLoaded, setDriveStorageLoaded] = useState(false);
  const [loading, setLoading] = useState(true);

  // Admin account selection & switching
  const [selectedAdminCandidateUid, setSelectedAdminCandidateUid] = useState('');
  const [adminBusyId, setAdminBusyId] = useState<string | null>(null);
  const [adminFeedback, setAdminFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [switchingAccount, setSwitchingAccount] = useState(false);

  // Filters & Office Data Segregation
  const [filterOffice, setFilterOffice] = useState(() => lockedOffice || 'all');
  const [searchText, setSearchText] = useState('');
  const [filterBarangay, setFilterBarangay] = useState('all');
  const [filterWorkerId, setFilterWorkerId] = useState('all');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');

  // Worker access filter, duplicate control, office approval, editor & deletion
  const [workerStatusFilter, setWorkerStatusFilter] = useState<
    'all' | WorkerStatus | 'duplicates'
  >('all');
  const [workerSearchText, setWorkerSearchText] = useState('');
  const [approvingWorker, setApprovingWorker] = useState<WorkerProfile | null>(null);
  const [approveOffice, setApproveOffice] = useState('');
  const [approveError, setApproveError] = useState('');
  const [approvingBusy, setApprovingBusy] = useState(false);
  const [editingWorker, setEditingWorker] = useState<WorkerProfile | null>(null);
  const [editWorkerError, setEditWorkerError] = useState('');
  const [savingWorker, setSavingWorker] = useState(false);
  const [deletingWorker, setDeletingWorker] = useState<WorkerProfile | null>(null);
  const [deleteCascadeRecords, setDeleteCascadeRecords] = useState(false);
  const [deletingWorkerBusy, setDeletingWorkerBusy] = useState(false);
  const [deleteWorkerError, setDeleteWorkerError] = useState('');
  const [workerControlFeedback, setWorkerControlFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [confirmDeleteActivityId, setConfirmDeleteActivityId] = useState<string | null>(null);
  const [deletingActivityId, setDeletingActivityId] = useState<string | null>(null);
  const [reportsError, setReportsError] = useState('');
  const [syncingPendingLinks, setSyncingPendingLinks] = useState(false);
  const [syncLinksNotice, setSyncLinksNotice] = useState('');
  const [listenerError, setListenerError] = useState('');

  // Photo inspector & map focus
  const [selectedMapActivityId, setSelectedMapActivityId] = useState<string | null>(null);
  const [inspectedActivity, setInspectedActivity] = useState<FieldActivity | null>(null);

  // Calendar & DTR state
  const now = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState(now.getMonth());
  const [selectedDateStr, setSelectedDateStr] = useState(
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`
  );
  const [dtrWorkerId, setDtrWorkerId] = useState('');
  const [calendarSubView, setCalendarSubView] = useState<'calendar' | 'dtr'>('calendar');

  useEffect(() => {
    if (lockedOffice) {
      setFilterOffice(lockedOffice);
    }
    if (!isPrimaryMainAccount && (section === 'offices' || section === 'storage')) {
      setSection('reports');
    }
  }, [lockedOffice, isPrimaryMainAccount, section]);

  useEffect(() => {
    const unsub = subscribeMainDriveStorageConfig(
      (cfg) => {
        setDriveStorageConfig(cfg);
        setDriveStorageLoaded(true);
      },
      () => {
        setDriveStorageLoaded(true);
      }
    );
    return unsub;
  }, []);

  // Real-time Firestore listeners (strictly office-scoped when Designated Office Admin)
  useEffect(() => {
    setLoading(true);
    setListenerError('');

    const workersQuery = lockedOffice
      ? query(
          collection(db, 'workers'),
          where('department', '==', lockedOffice),
          limit(200)
        )
      : query(collection(db, 'workers'), limit(200));

    const unsubWorkers = onSnapshot(
      workersQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as WorkerProfile);
        list.sort((a, b) => a.fullName.localeCompare(b.fullName));
        setWorkers(list);
        if (list.length > 0) {
          setDtrWorkerId((prev) => prev || list[0].uid);
        }
      },
      (err) => {
        console.error('Workers listener error:', err);
        setListenerError('Unable to sync registered workers. Check your connection or admin permissions.');
      }
    );

    let unsubAdmins: (() => void) | undefined;
    if (isPrimaryMainAccount) {
      const adminsQuery = query(collection(db, 'admins'), limit(100));
      unsubAdmins = onSnapshot(
        adminsQuery,
        (snap) => {
          const list = snap.docs.map((d) => d.data() as AdminUser);
          list.sort((a, b) => a.name.localeCompare(b.name));
          setAdminUsers(list);
        },
        (err) => {
          console.error('Admins listener error:', err);
        }
      );
    } else {
      setAdminUsers([]);
    }

    const officesQuery = lockedOffice
      ? query(
          collection(db, 'offices'),
          where('name', '==', lockedOffice),
          limit(10)
        )
      : query(collection(db, 'offices'), limit(100));

    const unsubOffices = onSnapshot(
      officesQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as OfficeRecord);
        list.sort((a, b) => a.name.localeCompare(b.name));
        setOffices(list);
      },
      (err) => {
        console.error('Offices listener error:', err);
      }
    );

    const activitiesQuery = lockedOffice
      ? query(
          collection(db, 'field_activities'),
          where('department', '==', lockedOffice),
          limit(400)
        )
      : query(
          collection(db, 'field_activities'),
          orderBy('activityDate', 'desc'),
          limit(400)
        );

    const unsubActivities = onSnapshot(
      activitiesQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FieldActivity);
        list.sort((a, b) =>
          `${b.activityDate} ${b.timeLogged}`.localeCompare(
            `${a.activityDate} ${a.timeLogged}`
          )
        );
        setActivities(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        console.error('Activities listener error:', err);
        setListenerError('Unable to sync field activities. Check your connection or admin permissions.');
      }
    );

    const plansQuery = lockedOffice
      ? query(
          collection(db, 'field_work_plans'),
          where('department', '==', lockedOffice),
          limit(400)
        )
      : query(
          collection(db, 'field_work_plans'),
          orderBy('planDate', 'desc'),
          limit(400)
        );

    const unsubPlans = onSnapshot(
      plansQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FieldWorkPlan);
        list.sort((a, b) =>
          `${a.planDate} ${a.planTime}`.localeCompare(`${b.planDate} ${b.planTime}`)
        );
        setPlans(list);
      },
      (err) => {
        console.error('Plans listener error:', err);
      }
    );

    return () => {
      unsubWorkers();
      if (unsubAdmins) unsubAdmins();
      unsubOffices();
      unsubActivities();
      unsubPlans();
    };
  }, [isMainAdmin, isPrimaryMainAccount, lockedOffice]);

  const workerByUid = useMemo(() => {
    const map = new Map<string, WorkerProfile>();
    for (const w of workers) {
      map.set(w.uid, w);
    }
    return map;
  }, [workers]);

  const resolveActivityOffice = (act: FieldActivity): string => {
    if (isAssignedOffice(act.department)) {
      return act.department!.trim();
    }
    return resolveWorkerOffice(workerByUid.get(act.workerId)?.department);
  };

  const officeFilteredWorkers = useMemo(() => {
    if (filterOffice === 'all') return workers;
    return workers.filter(
      (w) => resolveWorkerOffice(w.department) === filterOffice
    );
  }, [workers, filterOffice]);

  // Reset worker dropdown filter if selected worker belongs to a different segregated office
  useEffect(() => {
    if (
      filterWorkerId !== 'all' &&
      !officeFilteredWorkers.some((w) => w.uid === filterWorkerId)
    ) {
      setFilterWorkerId('all');
    }
  }, [officeFilteredWorkers, filterWorkerId]);

  useEffect(() => {
    if (
      officeFilteredWorkers.length > 0 &&
      !officeFilteredWorkers.some((w) => w.uid === dtrWorkerId)
    ) {
      setDtrWorkerId(officeFilteredWorkers[0].uid);
    }
  }, [officeFilteredWorkers, dtrWorkerId]);

  // Collect all distinct offices and live counts for fast Office segregation
  const officeStatsMap = useMemo(() => {
    const stats = new Map<
      string,
      { workersCount: number; activitiesCount: number }
    >();
    const ensure = (office: string) => {
      let item = stats.get(office);
      if (!item) {
        item = { workersCount: 0, activitiesCount: 0 };
        stats.set(office, item);
      }
      return item;
    };

    for (const off of offices) {
      if (off.name) ensure(off.name);
    }
    for (const w of workers) {
      ensure(resolveWorkerOffice(w.department)).workersCount++;
    }
    for (const act of activities) {
      const office = isAssignedOffice(act.department)
        ? act.department!.trim()
        : resolveWorkerOffice(workerByUid.get(act.workerId)?.department);
      ensure(office).activitiesCount++;
    }
    return stats;
  }, [offices, workers, activities, workerByUid]);

  const officeSummaryList = useMemo(() => {
    return Array.from(officeStatsMap.entries())
      .map(([office, counts]) => ({ office, ...counts }))
      .sort((a, b) => {
        if (a.office === UNASSIGNED_OFFICE) return -1;
        if (b.office === UNASSIGNED_OFFICE) return 1;
        return a.office.localeCompare(b.office);
      });
  }, [officeStatsMap]);

  const selectableOffices = useMemo(() => {
    const set = new Set<string>();
    for (const off of offices) {
      if (off.name && off.name !== UNASSIGNED_OFFICE) {
        set.add(off.name);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [offices]);

  const officeFilteredPlans = useMemo(() => {
    if (filterOffice === 'all') return plans;
    return plans.filter((p) => {
      const office = isAssignedOffice(p.department)
        ? p.department!.trim()
        : resolveWorkerOffice(workerByUid.get(p.workerId)?.department);
      return office === filterOffice;
    });
  }, [plans, filterOffice, workerByUid]);

  // Filtered activities (segregated by Office + Barangay + Worker + Date + Search)
  const filteredActivities = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return activities.filter((a) => {
      const actOffice = isAssignedOffice(a.department)
        ? a.department!.trim()
        : resolveWorkerOffice(workerByUid.get(a.workerId)?.department);
      if (filterOffice !== 'all' && actOffice !== filterOffice) return false;
      if (filterBarangay !== 'all' && a.barangay !== filterBarangay) return false;
      if (filterWorkerId !== 'all' && a.workerId !== filterWorkerId) return false;
      if (filterDateFrom && a.activityDate < filterDateFrom) return false;
      if (filterDateTo && a.activityDate > filterDateTo) return false;
      if (q) {
        const hit =
          a.workerName.toLowerCase().includes(q) ||
          a.employeeId.toLowerCase().includes(q) ||
          actOffice.toLowerCase().includes(q) ||
          a.barangay.toLowerCase().includes(q) ||
          a.activityType.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [
    activities,
    workerByUid,
    filterOffice,
    searchText,
    filterBarangay,
    filterWorkerId,
    filterDateFrom,
    filterDateTo,
  ]);

  // KPI metrics (respect active Office segregation; sidebar retains total pending count)
  const totalPendingWorkersCount = useMemo(
    () => workers.filter((w) => w.status === 'pending').length,
    [workers]
  );
  const approvedWorkersCount = useMemo(
    () => officeFilteredWorkers.filter((w) => w.status === 'approved').length,
    [officeFilteredWorkers]
  );
  const pendingWorkersCount = useMemo(
    () => officeFilteredWorkers.filter((w) => w.status === 'pending').length,
    [officeFilteredWorkers]
  );
  const uniqueBarangaysCovered = useMemo(
    () => new Set(filteredActivities.map((a) => a.barangay)).size,
    [filteredActivities]
  );

  // Barangay breakdown report
  const barangaySummary = useMemo(() => {
    const map = new Map<
      string,
      { barangay: string; count: number; workers: Set<string>; latest: string }
    >();
    for (const act of filteredActivities) {
      const entry = map.get(act.barangay) || {
        barangay: act.barangay,
        count: 0,
        workers: new Set<string>(),
        latest: act.activityDate,
      };
      entry.count++;
      entry.workers.add(act.workerName);
      if (act.activityDate > entry.latest) entry.latest = act.activityDate;
      map.set(act.barangay, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [filteredActivities]);

  // Admin access helpers
  const adminUidSet = useMemo(
    () => new Set(adminUsers.map((a) => a.uid)),
    [adminUsers]
  );

  const isWorkerAdmin = (w: WorkerProfile) =>
    adminUidSet.has(w.uid) ||
    w.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();

  const eligibleAdminCandidates = useMemo(
    () =>
      workers.filter(
        (w) =>
          !adminUidSet.has(w.uid) &&
          w.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      ),
    [workers, adminUidSet]
  );

  const secondaryAdmins = useMemo(
    () =>
      adminUsers.filter(
        (a) => a.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
      ),
    [adminUsers]
  );

  const handleGrantAdmin = async (worker: WorkerProfile) => {
    setAdminFeedback(null);
    setAdminBusyId(worker.uid);
    try {
      await adminGrantAdminAccess(worker);
      setSelectedAdminCandidateUid('');
      setAdminFeedback({
        type: 'ok',
        text: `${worker.fullName} (${worker.email}) now has Admin Portal access.`,
      });
    } catch (err) {
      setAdminFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not grant Admin access.',
      });
    } finally {
      setAdminBusyId(null);
    }
  };

  const handleRevokeAdmin = async (
    uid: string,
    email: string,
    label: string
  ) => {
    setAdminFeedback(null);
    setAdminBusyId(uid);
    try {
      await adminRevokeAdminAccess(uid, email);
      setAdminFeedback({
        type: 'ok',
        text: `Removed Admin Portal access for ${label}.`,
      });
    } catch (err) {
      setAdminFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not remove Admin access.',
      });
    } finally {
      setAdminBusyId(null);
    }
  };

  const handleSwitchAdminAccount = async () => {
    setSwitchingAccount(true);
    try {
      await switchGoogleAccount();
    } catch {
      // Cancelled or blocked popup keeps current session
    } finally {
      setSwitchingAccount(false);
    }
  };

  // Duplicate detection across registered workers (matching Name, Employee ID, or Email)
  const duplicateReasonsMap = useMemo(() => {
    const nameCounts = new Map<string, number>();
    const empIdCounts = new Map<string, number>();
    const emailCounts = new Map<string, number>();

    for (const w of workers) {
      const n = w.fullName.trim().toLowerCase();
      const eId = w.employeeId.trim().toLowerCase();
      const em = w.email.trim().toLowerCase();
      if (n) nameCounts.set(n, (nameCounts.get(n) || 0) + 1);
      if (eId) empIdCounts.set(eId, (empIdCounts.get(eId) || 0) + 1);
      if (em) emailCounts.set(em, (emailCounts.get(em) || 0) + 1);
    }

    const reasons = new Map<string, string[]>();
    for (const w of workers) {
      const r: string[] = [];
      if ((nameCounts.get(w.fullName.trim().toLowerCase()) || 0) > 1) {
        r.push('Duplicate Name');
      }
      if ((empIdCounts.get(w.employeeId.trim().toLowerCase()) || 0) > 1) {
        r.push('Duplicate ID');
      }
      if ((emailCounts.get(w.email.trim().toLowerCase()) || 0) > 1) {
        r.push('Duplicate Email');
      }
      if (r.length > 0) {
        reasons.set(w.uid, r);
      }
    }
    return reasons;
  }, [workers]);

  // Filtered workers list (segregated by Office + Status + Search)
  const filteredWorkers = useMemo(() => {
    const q = workerSearchText.trim().toLowerCase();
    return officeFilteredWorkers.filter((w) => {
      if (workerStatusFilter === 'duplicates') {
        if (!duplicateReasonsMap.has(w.uid)) return false;
      } else if (workerStatusFilter !== 'all' && w.status !== workerStatusFilter) {
        return false;
      }
      if (q) {
        const office = resolveWorkerOffice(w.department).toLowerCase();
        const hit =
          w.fullName.toLowerCase().includes(q) ||
          w.email.toLowerCase().includes(q) ||
          w.employeeId.toLowerCase().includes(q) ||
          w.designation.toLowerCase().includes(q) ||
          office.includes(q) ||
          w.assignedZone.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [officeFilteredWorkers, workerStatusFilter, workerSearchText, duplicateReasonsMap]);

  const openApproveModal = (worker: WorkerProfile) => {
    setApproveError('');
    setApprovingWorker(worker);
    if (lockedOffice) {
      setApproveOffice(lockedOffice);
      return;
    }
    if (isAssignedOffice(worker.department)) {
      setApproveOffice(worker.department);
    } else {
      setApproveOffice(selectableOffices.length === 1 ? selectableOffices[0] : '');
    }
  };

  const handleConfirmApproveWithOffice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvingWorker) return;
    setApproveError('');

    const chosenOffice = lockedOffice ? lockedOffice : approveOffice.trim();
    if (chosenOffice.length < 2 || chosenOffice === UNASSIGNED_OFFICE) {
      setApproveError(
        selectableOffices.length === 0
          ? 'No unique offices have been added yet. Create an Office in the Offices tab first.'
          : 'Please select an Office before approving this registrant.'
      );
      return;
    }

    setApprovingBusy(true);
    setWorkerControlFeedback(null);
    try {
      await adminUpdateWorkerAccess(
        approvingWorker.uid,
        {
          status: 'approved',
          employeeId: approvingWorker.employeeId,
          designation: approvingWorker.designation,
          department: chosenOffice,
          assignedZone: approvingWorker.assignedZone,
          fullName: approvingWorker.fullName,
          contactNumber: approvingWorker.contactNumber,
        },
        { syncHistoricalRecords: isMainAdmin }
      );
      setWorkerControlFeedback({
        type: 'ok',
        text: `Approved ${approvingWorker.fullName} and assigned to ${chosenOffice}.`,
      });
      setApprovingWorker(null);
    } catch (err) {
      setApproveError(
        err instanceof Error ? err.message : 'Failed to approve and assign office.'
      );
    } finally {
      setApprovingBusy(false);
    }
  };

  const handleQuickWorkerStatus = async (
    worker: WorkerProfile,
    nextStatus: WorkerStatus
  ) => {
    if (nextStatus === 'approved' && !isAssignedOffice(worker.department)) {
      openApproveModal(worker);
      return;
    }
    setWorkerControlFeedback(null);
    try {
      await adminUpdateWorkerAccess(worker.uid, {
        status: nextStatus,
        employeeId: worker.employeeId,
        designation: worker.designation,
        department: resolveWorkerOffice(worker.department),
        assignedZone: worker.assignedZone,
        fullName: worker.fullName,
        contactNumber: worker.contactNumber,
      });
      setWorkerControlFeedback({
        type: 'ok',
        text: `Updated ${worker.fullName} access status to ${nextStatus}.`,
      });
    } catch (err) {
      setWorkerControlFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update access status.',
      });
    }
  };

  const handleQuickWorkerOffice = async (
    worker: WorkerProfile,
    nextOffice: string
  ) => {
    if (!isMainAdmin) return;
    const cleanOffice = nextOffice.trim();
    if (cleanOffice.length < 2) return;
    setWorkerControlFeedback(null);
    try {
      await adminUpdateWorkerAccess(
        worker.uid,
        {
          status: worker.status,
          employeeId: worker.employeeId,
          designation: worker.designation,
          department: cleanOffice,
          assignedZone: worker.assignedZone,
          fullName: worker.fullName,
          contactNumber: worker.contactNumber,
        },
        { syncHistoricalRecords: true }
      );
      setWorkerControlFeedback({
        type: 'ok',
        text: `Assigned ${worker.fullName} to ${cleanOffice}.`,
      });
    } catch (err) {
      setWorkerControlFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to assign office.',
      });
    }
  };

  const handleConfirmDeleteWorker = async () => {
    if (!deletingWorker) return;
    setWorkerControlFeedback(null);
    setDeleteWorkerError('');
    setDeletingWorkerBusy(true);
    try {
      const hasAdmin = adminUidSet.has(deletingWorker.uid);
      const res = await adminDeleteWorker(deletingWorker, {
        cascadeRecords: deleteCascadeRecords,
        hasAdminAccess: hasAdmin,
      });
      const extraParts: string[] = [];
      if (res.deletedActivities > 0) {
        extraParts.push(`${res.deletedActivities} field activities`);
      }
      if (res.deletedPlans > 0) {
        extraParts.push(`${res.deletedPlans} field work plans`);
      }
      setWorkerControlFeedback({
        type: 'ok',
        text:
          extraParts.length > 0
            ? `Deleted registrant ${deletingWorker.fullName} along with ${extraParts.join(' and ')}.`
            : `Deleted registrant ${deletingWorker.fullName} (${deletingWorker.email}).`,
      });
      setDeletingWorker(null);
      setDeleteCascadeRecords(false);
    } catch (err) {
      setDeleteWorkerError(
        err instanceof Error ? err.message : 'Could not delete registrant.'
      );
    } finally {
      setDeletingWorkerBusy(false);
    }
  };

  const handleSaveEditedWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWorker) return;
    setEditWorkerError('');
    if (editingWorker.fullName.trim().length < 2) {
      setEditWorkerError('Full Name must be at least 2 characters.');
      return;
    }
    if (editingWorker.employeeId.trim().length < 2) {
      setEditWorkerError('Employee ID must be at least 2 characters.');
      return;
    }
    if (editingWorker.designation.trim().length < 2) {
      setEditWorkerError('Designation must be at least 2 characters.');
      return;
    }
    if (editingWorker.contactNumber.trim().length < 7) {
      setEditWorkerError('Contact Number must be at least 7 characters.');
      return;
    }

    const resolvedOffice = lockedOffice
      ? lockedOffice
      : editingWorker.department.trim();
    if (resolvedOffice.length < 2) {
      setEditWorkerError('Please select an Assigned Office (at least 2 characters).');
      return;
    }
    if (editingWorker.status === 'approved' && resolvedOffice === UNASSIGNED_OFFICE) {
      setEditWorkerError(
        'Please assign an Office before setting status to Approved.'
      );
      return;
    }

    const zone =
      editingWorker.assignedZone.trim().length >= 2
        ? editingWorker.assignedZone.trim()
        : MAASIN_BARANGAYS[0].name;
    setSavingWorker(true);
    setWorkerControlFeedback(null);
    try {
      await adminUpdateWorkerAccess(
        editingWorker.uid,
        {
          status: editingWorker.status,
          employeeId: editingWorker.employeeId,
          designation: editingWorker.designation,
          department: resolvedOffice,
          assignedZone: zone,
          fullName: editingWorker.fullName,
          contactNumber: editingWorker.contactNumber,
        },
        { syncHistoricalRecords: isMainAdmin }
      );
      setWorkerControlFeedback({
        type: 'ok',
        text: `Saved changes for ${editingWorker.fullName} (${resolvedOffice}).`,
      });
      setEditingWorker(null);
    } catch (err) {
      setEditWorkerError(
        err instanceof Error ? err.message : 'Failed to save worker profile.'
      );
    } finally {
      setSavingWorker(false);
    }
  };

  const handleConfirmDeleteActivity = async (act: FieldActivity) => {
    setReportsError('');
    setDeletingActivityId(act.id);
    try {
      await adminDeleteActivity(act.id, act.photoId, act.driveFileId);
      setConfirmDeleteActivityId(null);
    } catch (err) {
      setReportsError(
        err instanceof Error ? err.message : 'Could not delete activity record.'
      );
    } finally {
      setDeletingActivityId(null);
    }
  };

  const formatTimestampIso = (ts: unknown): string => {
    if (!ts) return '';
    if (ts instanceof Date) return ts.toISOString();
    if (typeof ts === 'string') return ts;
    if (typeof ts === 'object' && ts !== null) {
      const maybeTs = ts as { toDate?: () => Date; seconds?: number };
      if (typeof maybeTs.toDate === 'function') {
        return maybeTs.toDate().toISOString();
      }
      if (typeof maybeTs.seconds === 'number') {
        return new Date(maybeTs.seconds * 1000).toISOString();
      }
    }
    return '';
  };

  const pendingDriveActivities = useMemo(
    () =>
      filteredActivities.filter(
        (a) => a.photoStorage === 'pending_drive' && !a.driveWebViewLink
      ),
    [filteredActivities]
  );

  const handleAutoSyncPendingLinks = async () => {
    if (syncingPendingLinks || pendingDriveActivities.length === 0) return;
    setSyncingPendingLinks(true);
    setReportsError('');
    setSyncLinksNotice('');
    try {
      const ids = pendingDriveActivities.map((a) => a.id).slice(0, 25);
      const result = await autoSyncPendingDriveLinks(ids);
      if (result.synced.length > 0) {
        const syncedMap = new Map(
          result.synced.map((item) => [item.activityId, item.driveFields])
        );
        setActivities((prev) =>
          prev.map((a) => {
            const fields = syncedMap.get(a.id);
            return fields ? { ...a, ...fields } : a;
          })
        );
      }
      if (result.failed.length > 0) {
        setReportsError(
          `Linked ${result.synced.length} photo(s); ${result.failed.length} failed to write to Firestore: ${result.failed[0].error}`
        );
      } else if (result.synced.length > 0) {
        const remainingNote =
          result.pending.length > 0
            ? ` ${result.pending.length} still not found in Drive.`
            : '';
        setSyncLinksNotice(
          `Successfully retrieved and linked ${result.synced.length} Google Drive photo${
            result.synced.length === 1 ? '' : 's'
          } into Firestore.${remainingNote}`
        );
      } else {
        setSyncLinksNotice(
          `Checked ${result.checked} pending record${
            result.checked === 1 ? '' : 's'
          } — none were found automatically via the Drive relay yet. Confirm your Apps Script handles action="find", or open the activity to paste its Drive link.`
        );
      }
    } catch (err) {
      setReportsError(
        err instanceof Error
          ? err.message
          : 'Unable to auto-sync pending Google Drive photo links.'
      );
    } finally {
      setSyncingPendingLinks(false);
    }
  };

  const handleExportActivitiesCsv = () => {
    const headers = [
      'activity_id',
      'worker_uid',
      'employee_id',
      'worker_name',
      'worker_office',
      'worker_designation',
      'worker_assigned_zone',
      'barangay',
      'activity_date',
      'time_logged',
      'activity_type',
      'description',
      'latitude',
      'longitude',
      'gps_accuracy_m',
      'gps_source',
      'photo_id',
      'has_photo',
      'photo_storage',
      'drive_file_path',
      'drive_link',
      'verification_status',
      'admin_notes',
      'created_at_iso',
      'updated_at_iso',
    ];
    const rows = filteredActivities.map((a) => {
      const worker = workerByUid.get(a.workerId);
      const office = resolveActivityOffice(a);
      return [
        a.id,
        a.workerId,
        a.employeeId,
        a.workerName,
        office,
        worker?.designation || '',
        worker?.assignedZone || '',
        a.barangay,
        a.activityDate,
        a.timeLogged,
        a.activityType,
        a.description,
        a.latitude,
        a.longitude,
        a.gpsAccuracy,
        a.gpsSource,
        a.photoId,
        a.hasPhoto ? 'true' : 'false',
        a.photoStorage || 'google_drive',
        a.driveFilePath || '',
        a.driveWebViewLink || '',
        a.verificationStatus,
        a.adminNotes || '',
        formatTimestampIso(a.createdAt),
        formatTimestampIso(a.updatedAt),
      ];
    });
    const officeSlug =
      filterOffice !== 'all'
        ? `_${filterOffice.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`
        : '';
    downloadCsv(
      `Maasin_Field_Activities_DB${officeSlug}_${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    );
  };

  // Calendar calculations
  const currentYm = formatYearMonth(calYear, calMonth);
  const calendarDays = useMemo(() => {
    const count = getDaysInMonth(calYear, calMonth);
    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= count; d++) cells.push(d);
    return cells;
  }, [calYear, calMonth]);

  const calendarActivitiesByDate = useMemo(() => {
    const map = new Map<string, FieldActivity[]>();
    for (const act of activities) {
      const actOffice = isAssignedOffice(act.department)
        ? act.department!.trim()
        : resolveWorkerOffice(workerByUid.get(act.workerId)?.department);
      if (filterOffice !== 'all' && actOffice !== filterOffice) continue;
      if (filterWorkerId !== 'all' && act.workerId !== filterWorkerId) continue;
      if (!act.activityDate.startsWith(currentYm)) continue;
      const list = map.get(act.activityDate) || [];
      list.push(act);
      map.set(act.activityDate, list);
    }
    return map;
  }, [activities, workerByUid, filterOffice, filterWorkerId, currentYm]);

  const selectedDayLogs = calendarActivitiesByDate.get(selectedDateStr) || [];
  const selectedDtrWorker =
    officeFilteredWorkers.find((w) => w.uid === dtrWorkerId) ||
    officeFilteredWorkers[0] ||
    null;

  const shiftMonth = (delta: number) => {
    const next = new Date(calYear, calMonth + delta, 1);
    setCalYear(next.getFullYear());
    setCalMonth(next.getMonth());
    setSelectedDateStr(
      `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`
    );
  };

  return (
    <div className="min-h-screen bg-[#F7F9F4] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (256px) */}
      <aside className="no-print w-full lg:w-64 bg-[#0C3B1A] text-emerald-50 shrink-0 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#18592A]">
        <div>
          <div className="px-5 py-5 border-b border-[#18592A] flex items-center gap-3">
            <img
              src={`${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}logo.png`}
              alt="Office of the City Agriculturist Logo"
              className="w-10 h-10 rounded-full object-cover shrink-0 bg-white ring-2 ring-[#F0B418]/70"
            />
            <div className="min-w-0">
              <div className="font-display text-sm font-bold tracking-tight text-white leading-snug">
                Office of the City Agriculturist Fieldwork APP
              </div>
              <div className="text-xs text-[#E9CA79] font-medium mt-0.5 truncate">
                {isPrimaryMainAccount
                  ? 'Primary Main Account (Full Control)'
                  : isMainAdmin
                    ? 'Delegated Main Admin'
                    : `${lockedOffice} Admin`}
              </div>
            </div>
          </div>

          <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setSection('reports')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                section === 'reports'
                  ? 'bg-[#166B1A] text-white border border-[#F0B418]/60 shadow-xs'
                  : 'text-emerald-100/85 hover:bg-[#145318] hover:text-white'
              }`}
            >
              <BarChart3 className={`w-4 h-4 ${section === 'reports' ? 'text-[#F0B418]' : ''}`} />
              Real-Time Reports
            </button>

            <button
              type="button"
              onClick={() => setSection('map')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                section === 'map'
                  ? 'bg-[#166B1A] text-white border border-[#F0B418]/60 shadow-xs'
                  : 'text-emerald-100/85 hover:bg-[#145318] hover:text-white'
              }`}
            >
              <MapPin className={`w-4 h-4 ${section === 'map' ? 'text-[#F0B418]' : ''}`} />
              Photo Locations Map
            </button>

            <button
              type="button"
              onClick={() => setSection('workers')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-between gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                section === 'workers'
                  ? 'bg-[#166B1A] text-white border border-[#F0B418]/60 shadow-xs'
                  : 'text-emerald-100/85 hover:bg-[#145318] hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Users className={`w-4 h-4 ${section === 'workers' ? 'text-[#F0B418]' : ''}`} />
                Employees & Access
              </span>
              {totalPendingWorkersCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-[#F0B418] text-[#0F1F14] text-[10px] font-bold tabular-nums">
                  {totalPendingWorkersCount}
                </span>
              )}
            </button>

            {isPrimaryMainAccount && (
              <button
                type="button"
                onClick={() => setSection('offices')}
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-between gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                  section === 'offices'
                    ? 'bg-[#166B1A] text-white border border-[#F0B418]/60 shadow-xs'
                    : 'text-emerald-100/85 hover:bg-[#145318] hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Building2 className={`w-4 h-4 ${section === 'offices' ? 'text-[#F0B418]' : ''}`} />
                  Offices
                </span>
                {offices.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#18592A] text-[#E9CA79] text-[10px] font-bold tabular-nums">
                    {offices.length}
                  </span>
                )}
              </button>
            )}

            {isPrimaryMainAccount && (
              <button
                type="button"
                onClick={() => setSection('storage')}
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-between gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                  section === 'storage'
                    ? 'bg-[#166B1A] text-white border border-[#F0B418]/60 shadow-xs'
                    : 'text-emerald-100/85 hover:bg-[#145318] hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <HardDrive className={`w-4 h-4 ${section === 'storage' ? 'text-[#F0B418]' : ''}`} />
                  Drive Storage
                </span>
                {driveStorageLoaded && !driveStorageConfig && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F0B418] text-[#0F1F14] text-[10px] font-bold">
                    Setup
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setSection('plan')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                section === 'plan'
                  ? 'bg-[#166B1A] text-white border border-[#F0B418]/60 shadow-xs'
                  : 'text-emerald-100/85 hover:bg-[#145318] hover:text-white'
              }`}
            >
              <CalendarPlus className={`w-4 h-4 ${section === 'plan' ? 'text-[#F0B418]' : ''}`} />
              Field Work Plan
            </button>

            <button
              type="button"
              onClick={() => setSection('calendar')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                section === 'calendar'
                  ? 'bg-[#166B1A] text-white border border-[#F0B418]/60 shadow-xs'
                  : 'text-emerald-100/85 hover:bg-[#145318] hover:text-white'
              }`}
            >
              <CalendarIcon className={`w-4 h-4 ${section === 'calendar' ? 'text-[#F0B418]' : ''}`} />
              Field Work Activities
            </button>
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-[#18592A] space-y-2.5">
          <div className="text-[11px] text-emerald-200/75 truncate">
            Signed in as {adminEmail}
          </div>
          <button
            type="button"
            onClick={handleSwitchAdminAccount}
            disabled={switchingAccount}
            className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-[#166B1A]/75 border border-[#E9CA79]/40 text-emerald-50 text-xs font-medium hover:bg-[#166B1A] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#F0B418] ${switchingAccount ? 'animate-spin' : ''}`} />
            Switch Admin Account
          </button>
          <button
            type="button"
            onClick={onSwitchToWorkerApp}
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#145318] text-white text-xs font-medium hover:bg-[#1B6A20] inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Smartphone className="w-3.5 h-3.5" />
            Open Worker App
          </button>
          <button
            type="button"
            onClick={signOutUser}
            className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-[#246E36] text-emerald-100/85 text-xs font-medium hover:bg-[#145318] inline-flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="no-print h-14 bg-white border-b border-[#D9E2D6] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="text-sm font-semibold text-[#0F1F14] truncate">
            {isMainAdmin ? 'Admin Console' : `${lockedOffice} Console`} /{' '}
            <span className="text-[#166B1A]">
              {section === 'reports'
                ? 'Real-Time Field Reports'
                : section === 'map'
                  ? 'Uploaded Photo Locations'
                  : section === 'workers'
                    ? 'Worker Registration & Access'
                    : section === 'offices'
                      ? 'Offices & Designated Admins'
                      : section === 'storage'
                        ? 'Main Account Google Drive Storage'
                        : section === 'plan'
                          ? 'Field Work Plan — Calendar of Activities'
                          : 'Monthly Calendar & Field Work Activities'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <FlaggedNotificationsBell
              activities={activities}
              scopeKey={`admin_${adminEmail}`}
              showWorkerName={true}
              onInspectActivity={(act) => setInspectedActivity(act)}
            />
            <PWAInstallButton compact label="Phone App QR" />
            <button
              type="button"
              onClick={handleSwitchAdminAccount}
              disabled={switchingAccount}
              className="lg:hidden min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBDAC7] text-xs font-medium text-[#145318] hover:bg-[#F5F9F2] whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${switchingAccount ? 'animate-spin' : ''}`} />
              Switch Account
            </button>
            <button
              type="button"
              onClick={onSwitchToWorkerApp}
              className="lg:hidden min-h-[36px] px-3 py-1.5 rounded-lg border border-[#CBDAC7] text-xs font-medium text-[#145318] hover:bg-[#F5F9F2] whitespace-nowrap shrink-0"
            >
              Worker App
            </button>
            <button
              type="button"
              onClick={handleExportActivitiesCsv}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0C3B1A] text-white text-xs font-medium hover:bg-[#166B1A] whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#F0B418]" />
              Export CSV
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 space-y-6 max-w-7xl w-full mx-auto">
          {listenerError && (
            <div className="no-print rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3">
              <span>{listenerError}</span>
              <button
                type="button"
                onClick={() => setListenerError('')}
                className="font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {isPrimaryMainAccount &&
            driveStorageLoaded &&
            !driveStorageConfig &&
            section !== 'storage' && (
              <div className="no-print rounded-2xl border border-[#E9CA79] bg-[#FEF9E7] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-[#784905]">
                  <HardDrive className="w-4 h-4 text-[#925808] shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">
                      Set Up Main Account Google Drive Storage:
                    </span>{' '}
                    Initialize the central Google Drive folder under{' '}
                    <span className="font-semibold">{BOOTSTRAP_ADMIN_EMAIL}</span> so
                    all field photos upload there and only links are stored in Firebase.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSection('storage')}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] whitespace-nowrap shrink-0"
                >
                  Configure Drive Folder
                </button>
              </div>
            )}

          {/* Office Data Segregation Strip (Main Admin) or Locked Office Scope Banner (Designated Office Admin) */}
          {isMainAdmin ? (
            <section className="no-print bg-gradient-to-r from-[#F5FAF4] via-white to-[#FEF9E7]/85 border border-[#CBDAC7] rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] flex items-center justify-center shrink-0">
                    <Building2 className="w-4 h-4 text-[#166B1A]" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#0F1F14]">
                      Office Data Segregation
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Isolate reports, map markers, workers, plans, and CSV exports by assigned Office.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={filterOffice}
                    onChange={(e) => setFilterOffice(e.target.value)}
                    aria-label="Segregate portal data by Office"
                    className="min-h-[38px] rounded-xl border border-[#CBDAC7] px-3 py-1.5 text-xs font-medium text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                  >
                    <option value="all">
                      All Offices ({workers.length} staff · {activities.length} logs)
                    </option>
                    <option value={UNASSIGNED_OFFICE}>
                      {UNASSIGNED_OFFICE}
                    </option>
                    {selectableOffices.map((office) => (
                      <option key={office} value={office}>
                        {office}
                      </option>
                    ))}
                  </select>
                  {filterOffice !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setFilterOffice('all')}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#CBDAC7] bg-white text-xs font-medium text-[#145318] hover:bg-[#EFF7EF]"
                    >
                      Show All Offices
                    </button>
                  )}
                </div>
              </div>

              {officeSummaryList.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E3EAE0]">
                  <button
                    type="button"
                    onClick={() => setFilterOffice('all')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors tabular-nums ${
                      filterOffice === 'all'
                        ? 'bg-[#0C3B1A] text-white'
                        : 'bg-[#EFF4EC] text-[#145318] hover:bg-[#DFEAD9]'
                    }`}
                  >
                    All ({workers.length})
                  </button>
                  {officeSummaryList.map((item) => {
                    const isActive = filterOffice === item.office;
                    const isPendingOffice = item.office === UNASSIGNED_OFFICE;
                    return (
                      <button
                        key={item.office}
                        type="button"
                        onClick={() =>
                          setFilterOffice(isActive ? 'all' : item.office)
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors tabular-nums ${
                          isActive
                            ? 'bg-[#166B1A] border-[#166B1A] text-white'
                            : isPendingOffice
                              ? 'bg-[#FEF9E7] border-[#E9CA79] text-[#784905] hover:bg-[#FCF0C7]'
                              : 'bg-white border-[#D9E2D6] text-slate-700 hover:bg-[#F5F9F2]'
                        }`}
                      >
                        {item.office} · {item.workersCount}w / {item.activitiesCount}l
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <section className="no-print bg-gradient-to-r from-[#EFF7EF] via-white to-[#FEF9E7]/85 border border-[#BBD9BC] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#166B1A] text-white flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4 text-[#F0B418]" />
                </div>
                <div>
                  <div className="text-xs font-bold text-[#0C3B1A]">
                    Designated Office Admin · {lockedOffice}
                  </div>
                  <p className="text-[11px] text-[#2F5E34]">
                    Access is restricted exclusively to workers, field activities, map pins, field work plans, and DTR records within {lockedOffice}.
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-lg bg-[#EFF7EF] border border-[#BBD9BC] text-[11px] font-semibold text-[#145318] shrink-0">
                Office-Scoped Access
              </span>
            </section>
          )}

          {/* 4-Column KPI Row — Logo Color Palette Cards */}
          <section className="no-print grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#EFF7EF] border border-[#BBD9BC] rounded-2xl p-4">
              <div className="text-xs font-semibold text-[#145318]">
                Field Activities Logged
              </div>
              <div className="text-2xl font-bold text-[#0C3B1A] mt-1 tabular-nums">
                {filteredActivities.length}
              </div>
              <div className="text-xs text-[#2E6B34] mt-1 truncate">
                {filterOffice === 'all'
                  ? 'Real-time Firestore sync'
                  : `Office: ${filterOffice}`}
              </div>
            </div>

            <div className="bg-[#EFF8FC] border border-[#BAE0F0] rounded-2xl p-4">
              <div className="text-xs font-semibold text-[#075985]">
                Approved Workers
              </div>
              <div className="text-2xl font-bold text-[#0C4A6E] mt-1 tabular-nums">
                {approvedWorkersCount}
              </div>
              <div className="text-xs text-[#0369A1] mt-1 tabular-nums">
                {officeFilteredWorkers.length} in current office scope
              </div>
            </div>

            <div className="bg-[#FEF9E7] border border-[#E9CA79] rounded-2xl p-4">
              <div className="text-xs font-semibold text-[#784905]">
                Pending Approvals
              </div>
              <div className="text-2xl font-bold text-[#683E04] mt-1 tabular-nums">
                {pendingWorkersCount}
              </div>
              <div className="text-xs text-[#925808] mt-1">
                {filterOffice === 'all'
                  ? 'Awaiting access & office review'
                  : 'Pending in selected office'}
              </div>
            </div>

            <div className="bg-[#FBF5F0] border border-[#E0C6B4] rounded-2xl p-4">
              <div className="text-xs font-semibold text-[#5C3422]">
                Barangays Covered
              </div>
              <div className="text-2xl font-bold text-[#4A2819] mt-1 tabular-nums">
                {uniqueBarangaysCovered} / 70
              </div>
              <div className="text-xs text-[#7A4A31] mt-1">
                Maasin City, Southern Leyte
              </div>
            </div>
          </section>

          {/* Shared Filter Toolbar for Reports & Map */}
          {(section === 'reports' || section === 'map') && (
            <section className="no-print bg-white border border-[#D9E2D6] rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search worker, office, ID, notes..."
                className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              />
              <select
                value={filterBarangay}
                onChange={(e) => setFilterBarangay(e.target.value)}
                className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              >
                <option value="all">All 70 Barangays</option>
                {MAASIN_BARANGAYS.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name} ({b.classification})
                  </option>
                ))}
              </select>
              <select
                value={filterWorkerId}
                onChange={(e) => setFilterWorkerId(e.target.value)}
                className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              >
                <option value="all">
                  {filterOffice === 'all'
                    ? 'All Registered Workers'
                    : `All Workers (${officeFilteredWorkers.length})`}
                </option>
                {officeFilteredWorkers.map((w) => (
                  <option key={w.uid} value={w.uid}>
                    {w.fullName} ({w.employeeId})
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={filterDateFrom}
                onChange={(e) => setFilterDateFrom(e.target.value)}
                aria-label="Date from"
                className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              />
              <input
                type="date"
                value={filterDateTo}
                onChange={(e) => setFilterDateTo(e.target.value)}
                aria-label="Date to"
                className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
              />
            </section>
          )}

          {/* SECTION 1: REAL-TIME REPORTS */}
          {section === 'reports' && (
            <div className="space-y-6">
              <ReportsAnalyticsPanel
                activities={filteredActivities}
                loading={loading}
                filterOffice={filterOffice}
                resolveActivityOffice={resolveActivityOffice}
                onSelectOffice={(office) => {
                  if (isMainAdmin) {
                    setFilterOffice((prev) => (prev === office ? 'all' : office));
                  }
                }}
                onSelectBarangay={(barangay) =>
                  setFilterBarangay((prev) => (prev === barangay ? 'all' : barangay))
                }
                onSelectWorker={(workerId) =>
                  setFilterWorkerId((prev) => (prev === workerId ? 'all' : workerId))
                }
              />

              {/* Live Activity Table */}
              <section className="bg-white border border-[#D9E2D6] rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-[#D9E2D6] bg-[#F5F9F2] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-[#0F1F14]">
                      Real-Time Field Activity Log ({filteredActivities.length})
                    </h2>
                    <p className="text-xs text-slate-600">
                      Click View Photo & GPS to inspect uploaded field evidence and
                      verify coordinates.
                    </p>
                  </div>
                  <div className="no-print flex flex-wrap items-center gap-2 shrink-0">
                    {pendingDriveActivities.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleAutoSyncPendingLinks()}
                        disabled={syncingPendingLinks}
                        title="Search Google Drive for pending field photos and write their links into Firestore"
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E9CA79] bg-[#FEF9E7] text-xs font-semibold text-[#784905] hover:bg-[#FEF3C7] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            syncingPendingLinks ? 'animate-spin' : ''
                          }`}
                        />
                        {syncingPendingLinks
                          ? 'Syncing Drive Links...'
                          : `Auto-Sync Drive Links (${pendingDriveActivities.length})`}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleExportActivitiesCsv}
                      disabled={filteredActivities.length === 0}
                      title="Download normalized CSV file for database import"
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#166B1A] text-white text-xs font-medium hover:bg-[#115515] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Download CSV Report (Database)
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBDAC7] bg-white text-xs font-medium text-[#145318] hover:bg-[#EFF7EF] whitespace-nowrap shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print Page
                    </button>
                  </div>
                </div>

                {syncLinksNotice && (
                  <div className="no-print mx-5 mt-4 rounded-xl border border-[#BBD9BC] bg-[#EFF7EF] px-3.5 py-2.5 text-xs text-[#145318] flex items-center justify-between gap-2">
                    <span>{syncLinksNotice}</span>
                    <button
                      type="button"
                      onClick={() => setSyncLinksNotice('')}
                      className="font-semibold hover:underline shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {reportsError && (
                  <div className="no-print mx-5 mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-center justify-between gap-2">
                    <span>{reportsError}</span>
                    <button
                      type="button"
                      onClick={() => setReportsError('')}
                      className="font-semibold hover:underline shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {loading ? (
                  <div className="p-6 space-y-2.5">
                    {[1, 2, 3, 4].map((i) => (
                      <div
                        key={i}
                        className="h-11 rounded-lg bg-[#EFF4EC] animate-pulse"
                      />
                    ))}
                  </div>
                ) : filteredActivities.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No field activities match the current filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs tabular-nums">
                      <thead>
                        <tr className="bg-[#FAFDF8] border-b border-[#D9E2D6] text-[#145318]">
                          <th className="py-3 px-4 font-semibold">Date & Time</th>
                          <th className="py-3 px-4 font-semibold">Field Worker</th>
                          <th className="py-3 px-4 font-semibold">Barangay</th>
                          <th className="py-3 px-4 font-semibold">Field Activity</th>
                          <th className="py-3 px-4 font-semibold">GPS Location</th>
                          <th className="py-3 px-4 font-semibold">Status</th>
                          <th className="py-3 px-4 font-semibold text-right no-print">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5ECE2]">
                        {filteredActivities.map((act) => (
                          <tr key={act.id} className="hover:bg-[#F7FAF5]">
                            <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                              {act.activityDate} {act.timeLogged}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900">
                                {act.workerName}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {act.employeeId}
                              </div>
                              <div className="text-[10px] font-semibold text-[#5C3422] mt-0.5">
                                {resolveActivityOffice(act)}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-medium text-slate-900">
                              Brgy. {act.barangay}
                            </td>
                            <td className="py-3 px-4 max-w-xs">
                              <div className="font-semibold text-slate-800">
                                {act.activityType}
                              </div>
                              <div className="text-slate-500 truncate">
                                {act.description}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                              {act.latitude.toFixed(5)}, {act.longitude.toFixed(5)}
                            </td>
                            <td className="py-3 px-4">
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
                              {act.verificationStatus === 'flagged' &&
                                act.adminNotes?.trim() && (
                                  <div
                                    title={act.adminNotes.trim()}
                                    className="text-[11px] text-red-600 truncate max-w-[160px] mt-0.5"
                                  >
                                    {act.adminNotes.trim()}
                                  </div>
                                )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setInspectedActivity(act)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EFF7EF] border border-[#BBD9BC] text-[#145318] font-semibold hover:bg-[#DFEFDF]"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  Photo & GPS
                                </button>
                                {act.driveWebViewLink ? (
                                  <a
                                    href={act.driveWebViewLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDAC7] bg-white text-[#145318] font-medium hover:bg-[#F5F9F2]"
                                    title={act.driveFilePath || 'Open photo in Google Drive'}
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    Drive
                                  </a>
                                ) : act.photoStorage === 'pending_drive' ? (
                                  <span
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E9CA79] bg-[#FEF9E7] text-[#784905] font-medium"
                                    title="Activity recorded in Firestore; photo is pending upload to the employee's Google Drive folder."
                                  >
                                    Photo Pending
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedMapActivityId(act.id);
                                    setSection('map');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BAE0F0] bg-[#EFF8FC] text-[#075985] hover:bg-[#DFF1FA]"
                                  title="Locate on map"
                                >
                                  <MapPin className="w-3.5 h-3.5" />
                                </button>
                                {confirmDeleteActivityId === act.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={deletingActivityId === act.id}
                                      onClick={() => handleConfirmDeleteActivity(act)}
                                      title={
                                        act.driveFileId
                                          ? 'Delete activity record and remove linked photo from Google Drive if accessible'
                                          : 'Delete activity record and linked photo'
                                      }
                                      className="px-2 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 disabled:opacity-50"
                                    >
                                      {deletingActivityId === act.id
                                        ? 'Deleting...'
                                        : act.driveFileId
                                          ? 'Delete Record & Drive'
                                          : 'Confirm Delete'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingActivityId === act.id}
                                      onClick={() => setConfirmDeleteActivityId(null)}
                                      className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-100"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteActivityId(act.id)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50"
                                    title="Delete record"
                                    aria-label="Delete field activity record"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Barangay Coverage Report */}
              <section className="bg-white border border-[#D9E2D6] rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E9CA79]/60 bg-[#FEF9E7]/75">
                  <h3 className="text-sm font-bold text-[#683E04]">
                    Barangay Deployment Breakdown ({barangaySummary.length} Active
                    Barangays)
                  </h3>
                </div>
                {barangaySummary.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500">
                    No barangay deployment statistics available for current filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs tabular-nums">
                      <thead>
                        <tr className="bg-[#FDFBF5] border-b border-[#E5ECE2] text-[#784905]">
                          <th className="py-2.5 px-4 font-semibold">Barangay</th>
                          <th className="py-2.5 px-4 font-semibold text-right">
                            Total Logs
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-right">
                            Workers Deployed
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-right">
                            Latest Activity
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5ECE2]">
                        {barangaySummary.map((row) => (
                          <tr key={row.barangay} className="hover:bg-[#FEFDF7]">
                            <td className="py-2.5 px-4 font-semibold text-slate-900">
                              Brgy. {row.barangay}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-[#145318] font-semibold">
                              {row.count}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-[#075985]">
                              {row.workers.size}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-slate-600">
                              {row.latest}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* SECTION 2: PHOTO LOCATIONS MAP */}
          {section === 'map' && (
            <MaasinPhotoMap
              activities={filteredActivities}
              workers={officeFilteredWorkers}
              highlightedBarangay={filterBarangay !== 'all' ? filterBarangay : null}
              selectedActivityId={selectedMapActivityId}
              onSelectActivity={(act) => setSelectedMapActivityId(act.id)}
              onInspectPhoto={(act) => setInspectedActivity(act)}
            />
          )}

          {/* SECTION 3: WORKERS & ACCESS CONTROL */}
          {section === 'workers' && (
            <div className="space-y-6">
              {/* Administrator Accounts Panel (Primary Main Account Only) */}
              {isPrimaryMainAccount && (
                <section className="bg-white border border-[#D9E2D6] rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#0F1F14] flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#166B1A]" />
                        Administrator Accounts ({1 + secondaryAdmins.length})
                      </h2>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Exclusive to the Primary Main Account ({BOOTSTRAP_ADMIN_EMAIL}): grant or revoke any Main Admin or Office Admin account at any time. Revoking an admin takes effect immediately.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSwitchAdminAccount}
                      disabled={switchingAccount}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBDAC7] text-xs font-medium text-[#145318] hover:bg-[#F5F9F2] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${switchingAccount ? 'animate-spin' : ''}`} />
                      Switch Admin Account
                    </button>
                  </div>

                  {/* Choose another user account to promote */}
                  <div className="bg-[#F5F9F2] border border-[#CBDAC7] rounded-xl p-4 space-y-2.5">
                    <label className="block text-xs font-semibold text-[#145318]">
                      Choose Another Main Admin User Account
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <select
                        value={selectedAdminCandidateUid}
                        onChange={(e) => setSelectedAdminCandidateUid(e.target.value)}
                        className="flex-1 min-h-[42px] rounded-xl border border-[#CBDAC7] px-3 py-2 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                      >
                        <option value="">
                          {eligibleAdminCandidates.length > 0
                            ? 'Select a registered user account to grant Main Admin access...'
                            : 'No other registered user accounts available yet'}
                        </option>
                        {eligibleAdminCandidates.map((w) => (
                          <option key={w.uid} value={w.uid}>
                            {w.fullName} — {w.email} ({w.employeeId} · {w.status})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedAdminCandidateUid || adminBusyId !== null}
                        onClick={() => {
                          const target = eligibleAdminCandidates.find(
                            (w) => w.uid === selectedAdminCandidateUid
                          );
                          if (target) handleGrantAdmin(target);
                        }}
                        className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#115515] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Grant Main Admin
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      To restrict an admin to a single Office only, appoint them in the <button type="button" onClick={() => setSection('offices')} className="font-semibold text-[#166B1A] underline">Offices</button> tab.
                    </p>
                  </div>

                  {adminFeedback && (
                    <div
                      className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                        adminFeedback.type === 'ok'
                          ? 'bg-[#EFF7EF] border-[#BBD9BC] text-[#145318]'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      {adminFeedback.text}
                    </div>
                  )}

                  {/* Active Administrators List */}
                  <div className="divide-y divide-[#E5ECE2] border border-[#D9E2D6] rounded-xl overflow-hidden">
                    <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-white">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Primary Main Administrator
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {BOOTSTRAP_ADMIN_EMAIL}
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-[#166B1A]">
                        Protected Primary Main Admin
                      </span>
                    </div>

                    {secondaryAdmins.map((adm) => (
                      <div
                        key={adm.uid}
                        className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-white"
                      >
                        <div>
                          <div className="text-xs font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                            <span>{adm.name}</span>
                            {adm.role === 'office_admin' && adm.assignedOffice ? (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#EFF8FC] border border-[#BAE0F0] text-[#075985]">
                                Office Admin · {adm.assignedOffice}
                              </span>
                            ) : (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#EFF7EF] border border-[#BBD9BC] text-[#145318]">
                                Main Admin
                              </span>
                            )}
                            {adm.email.toLowerCase() === adminEmail.toLowerCase() && (
                              <span className="text-[11px] font-medium text-[#166B1A]">
                                (You)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {adm.email}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={adminBusyId === adm.uid}
                          onClick={() => handleRevokeAdmin(adm.uid, adm.email, adm.name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 disabled:opacity-50"
                        >
                          <ShieldOff className="w-3.5 h-3.5" />
                          {adminBusyId === adm.uid ? 'Revoking...' : 'Revoke Admin'}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="bg-white border border-[#D9E2D6] rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-[#D9E2D6] bg-[#F5F9F2] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#0F1F14]">
                        Employee Registration & Access Control ({filteredWorkers.length}
                        {filterOffice !== 'all' ? ` of ${workers.length}` : ''})
                      </h2>
                      <p className="text-xs text-slate-600">
                        Assign an Office upon registration approval for fast data segregation, or edit, suspend, and manage roles.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 p-1 bg-[#E6EFE3] rounded-xl">
                      {(['all', 'pending', 'approved', 'suspended', 'duplicates'] as const).map(
                        (st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setWorkerStatusFilter(st)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors whitespace-nowrap shrink-0 ${
                              workerStatusFilter === st
                                ? 'bg-[#166B1A] text-white shadow-xs'
                                : 'text-[#145318] hover:bg-white/70'
                            }`}
                          >
                            {st === 'duplicates'
                              ? `Duplicates (${duplicateReasonsMap.size})`
                              : st}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex flex-1 flex-wrap items-center gap-2.5">
                      <div className="relative flex-1 min-w-[220px] max-w-md">
                        <Search className="w-4 h-4 text-[#166B1A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={workerSearchText}
                          onChange={(e) => setWorkerSearchText(e.target.value)}
                          placeholder="Search registrant by name, office, email, ID, or barangay..."
                          className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-[#CBDAC7] bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                        />
                      </div>

                      {isMainAdmin ? (
                        <select
                          value={filterOffice}
                          onChange={(e) => setFilterOffice(e.target.value)}
                          aria-label="Filter workers by Office"
                          className="min-h-[38px] rounded-xl border border-[#CBDAC7] px-3 py-1.5 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                        >
                          <option value="all">All Offices</option>
                          <option value={UNASSIGNED_OFFICE}>{UNASSIGNED_OFFICE}</option>
                          {selectableOffices.map((office) => (
                            <option key={office} value={office}>
                              {office}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="min-h-[38px] inline-flex items-center px-3 py-1.5 rounded-xl border border-[#BBD9BC] bg-[#EFF7EF] text-xs font-semibold text-[#145318]">
                          {lockedOffice}
                        </span>
                      )}
                    </div>

                    {duplicateReasonsMap.size > 0 && workerStatusFilter !== 'duplicates' && (
                      <button
                        type="button"
                        onClick={() => setWorkerStatusFilter('duplicates')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E9CA79] bg-[#FEF9E7] text-[#784905] text-xs font-semibold hover:bg-[#FCF0C7] whitespace-nowrap shrink-0"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-[#925808]" />
                        {duplicateReasonsMap.size} Duplicate{' '}
                        {duplicateReasonsMap.size === 1 ? 'Profile' : 'Profiles'} Detected
                      </button>
                    )}
                  </div>

                  {isMainAdmin && offices.length === 0 && (
                    <div className="rounded-xl px-3.5 py-2.5 text-xs border border-[#E9CA79] bg-[#FEF9E7] text-[#784905] flex flex-wrap items-center justify-between gap-2">
                      <span>
                        No unique offices have been added yet. Create Offices in the Offices tab so they appear in the Assigned Office dropdown below.
                      </span>
                      <button
                        type="button"
                        onClick={() => setSection('offices')}
                        className="px-2.5 py-1 rounded-lg bg-[#0C3B1A] text-white text-[11px] font-semibold hover:bg-[#166B1A] shrink-0"
                      >
                        Add Office
                      </button>
                    </div>
                  )}

                  {workerControlFeedback && (
                    <div
                      className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-center justify-between gap-3 ${
                        workerControlFeedback.type === 'ok'
                          ? 'bg-[#EFF7EF] border-[#BBD9BC] text-[#145318]'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      <span>{workerControlFeedback.text}</span>
                      <button
                        type="button"
                        onClick={() => setWorkerControlFeedback(null)}
                        className="font-semibold hover:underline shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>

                {filteredWorkers.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No worker registrations match this filter.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs tabular-nums">
                      <thead>
                        <tr className="bg-[#FAFDF8] border-b border-[#D9E2D6] text-[#145318]">
                          <th className="py-3 px-4 font-semibold">Employee</th>
                          <th className="py-3 px-4 font-semibold">Assigned Office</th>
                          <th className="py-3 px-4 font-semibold">Contact</th>
                          <th className="py-3 px-4 font-semibold">Access Status</th>
                          <th className="py-3 px-4 font-semibold text-right">
                            Controls
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5ECE2]">
                        {filteredWorkers.map((w) => {
                          const hasAdmin = isWorkerAdmin(w);
                          const isBootstrap =
                            w.email.toLowerCase() ===
                            BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
                          const dupReasons = duplicateReasonsMap.get(w.uid);
                          const currentOffice = resolveWorkerOffice(w.department);
                          const hasAssignedOffice = isAssignedOffice(currentOffice);
                          return (
                            <tr key={w.uid} className="hover:bg-[#F7FAF5]">
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-3">
                                  {safeJpegDataUrl(w.profilePhotoData) ? (
                                    <img
                                      src={safeJpegDataUrl(w.profilePhotoData)}
                                      alt={w.fullName}
                                      className="w-9 h-9 rounded-xl object-cover border border-[#CBDAC7] shrink-0"
                                    />
                                  ) : (
                                    <div className="w-9 h-9 rounded-xl bg-[#EFF7EF] border border-[#BBD9BC] flex items-center justify-center text-xs font-bold text-[#145318] shrink-0">
                                      {w.fullName.slice(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                  <div>
                                    <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                                      <span>{w.fullName}</span>
                                      {hasAdmin && (
                                        <span className="text-[10px] font-semibold text-[#145318] bg-[#EFF7EF] border border-[#BBD9BC] px-1.5 py-0.5 rounded">
                                          Admin
                                        </span>
                                      )}
                                      {dupReasons && (
                                        <span className="text-[10px] font-semibold text-[#784905] bg-[#FEF9E7] border border-[#E9CA79] px-1.5 py-0.5 rounded">
                                          {dupReasons.join(' · ')}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] font-mono text-slate-500">
                                      {w.employeeId} · {w.designation}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                {isMainAdmin ? (
                                  <select
                                    value={currentOffice}
                                    onChange={(e) =>
                                      handleQuickWorkerOffice(w, e.target.value)
                                    }
                                    aria-label={`Assigned Office for ${w.fullName}`}
                                    className={`min-h-[30px] max-w-[240px] rounded-lg border px-2 py-1 text-[11px] font-semibold bg-white ${
                                      hasAssignedOffice
                                        ? 'border-[#CBDAC7] text-[#0F1F14]'
                                        : 'border-[#E9CA79] bg-[#FEF9E7] text-[#784905]'
                                    }`}
                                  >
                                    {!hasAssignedOffice && (
                                      <option value={UNASSIGNED_OFFICE}>
                                        {UNASSIGNED_OFFICE}
                                      </option>
                                    )}
                                    {!selectableOffices.includes(currentOffice) &&
                                      hasAssignedOffice && (
                                        <option value={currentOffice}>
                                          {currentOffice}
                                        </option>
                                      )}
                                    {selectableOffices.map((office) => (
                                      <option key={office} value={office}>
                                        {office}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <div className="text-[11px] font-semibold text-[#145318]">
                                    {currentOffice}
                                  </div>
                                )}
                                <div className="text-[11px] text-slate-500 mt-1">
                                  {w.assignedZone}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-mono text-slate-700">
                                  {w.contactNumber}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {w.email}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <select
                                  value={w.status}
                                  disabled={isBootstrap}
                                  onChange={(e) =>
                                    handleQuickWorkerStatus(
                                      w,
                                      e.target.value as WorkerStatus
                                    )
                                  }
                                  aria-label={`Access status for ${w.fullName}`}
                                  className={`min-h-[32px] rounded-lg border px-2 py-1 text-xs font-semibold capitalize bg-white disabled:opacity-70 ${
                                    w.status === 'approved'
                                      ? 'border-[#BBD9BC] bg-[#EFF7EF] text-[#145318]'
                                      : w.status === 'pending'
                                        ? 'border-[#E9CA79] bg-[#FEF9E7] text-[#784905]'
                                        : 'border-red-300 bg-red-50 text-red-700'
                                  }`}
                                >
                                  <option value="pending">Pending</option>
                                  <option value="approved">Approved</option>
                                  <option value="suspended">Suspended</option>
                                </select>
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {w.status !== 'approved' && (
                                    <button
                                      type="button"
                                      onClick={() => openApproveModal(w)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#166B1A] text-white font-semibold hover:bg-[#115515]"
                                    >
                                      <UserCheck className="w-3.5 h-3.5" />
                                      Approve
                                    </button>
                                  )}
                                  {w.status === 'approved' && !isBootstrap && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleQuickWorkerStatus(w, 'suspended')
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E9CA79] bg-[#FEF9E7] text-[#784905] font-semibold hover:bg-[#FCF0C7]"
                                    >
                                      <UserX className="w-3.5 h-3.5" />
                                      Suspend
                                    </button>
                                  )}
                                  {isPrimaryMainAccount &&
                                    (!hasAdmin ? (
                                      <button
                                        type="button"
                                        disabled={adminBusyId === w.uid}
                                        onClick={() => handleGrantAdmin(w)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BAE0F0] bg-[#EFF8FC] text-[#075985] font-semibold hover:bg-[#DFF1FA] disabled:opacity-50"
                                      >
                                        <ShieldCheck className="w-3.5 h-3.5" />
                                        Make Admin
                                      </button>
                                    ) : !isBootstrap ? (
                                      <button
                                        type="button"
                                        disabled={adminBusyId === w.uid}
                                        onClick={() =>
                                          handleRevokeAdmin(w.uid, w.email, w.fullName)
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CBDAC7] text-slate-700 hover:bg-[#F5F9F2] disabled:opacity-50"
                                      >
                                        <ShieldOff className="w-3.5 h-3.5" />
                                        Revoke Admin
                                      </button>
                                    ) : null)}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditWorkerError('');
                                      const resolved = resolveWorkerOffice(w.department);
                                      setEditingWorker({ ...w, department: resolved });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                  {isMainAdmin &&
                                    (!isBootstrap && (!hasAdmin || isPrimaryMainAccount) ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDeleteCascadeRecords(false);
                                          setDeleteWorkerError('');
                                          setDeletingWorker(w);
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 font-semibold hover:bg-red-100"
                                        title="Delete registrant or duplicate"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        Delete
                                      </button>
                                    ) : isBootstrap ? (
                                      <span className="text-[11px] font-medium text-slate-400 px-1.5">
                                        Primary
                                      </span>
                                    ) : null)}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* SECTION 3B: OFFICES & DESIGNATED ADMINS (PRIMARY MAIN ACCOUNT ONLY) */}
          {isPrimaryMainAccount && section === 'offices' && (
            <OfficesManagementPanel
              offices={offices}
              workers={workers}
              adminUsers={adminUsers}
              officeStats={officeStatsMap}
              onInspectOfficeData={(officeName) => {
                setFilterOffice(officeName);
                setSection('reports');
              }}
            />
          )}

          {/* SECTION 3C: MAIN ACCOUNT GOOGLE DRIVE STORAGE (PRIMARY MAIN ACCOUNT ONLY) */}
          {isPrimaryMainAccount && section === 'storage' && (
            <MainDriveStoragePanel
              adminEmail={adminEmail}
              config={driveStorageConfig}
              workers={workers}
              totalActivitiesCount={activities.length}
            />
          )}

          {/* SECTION 4: FIELD WORK PLAN (CALENDAR OF ACTIVITIES) */}
          {section === 'plan' && (
            <FieldWorkPlanCalendar
              plans={officeFilteredPlans}
              workers={officeFilteredWorkers}
              showWorkerName={true}
              canDeletePlan={() => true}
              onDeletePlan={async (plan) => {
                await deleteFieldWorkPlan(plan.id);
              }}
              title={
                filterOffice === 'all'
                  ? 'Field Work Plan — Calendar of Activities'
                  : `Field Work Plan — ${filterOffice}`
              }
              subtitle="Scheduled field work dates, times, activities, and locations submitted by field workers."
            />
          )}

          {/* SECTION 5: MONTHLY CALENDAR & WORKER DTR GENERATOR */}
          {section === 'calendar' && (
            <div className="space-y-6">
              <section className="no-print bg-white border border-[#D9E2D6] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4 text-[#145318]" />
                  </button>
                  <div className="px-2">
                    <h2 className="text-base font-bold text-[#0F1F14]">
                      {formatMonthTitle(calYear, calMonth)}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CBDAC7] hover:bg-[#F5F9F2]"
                    aria-label="Next month"
                  >
                    <ChevronRight className="w-4 h-4 text-[#145318]" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1 p-1 bg-[#EFF4EC] rounded-xl">
                    <button
                      type="button"
                      onClick={() => setCalendarSubView('calendar')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        calendarSubView === 'calendar'
                          ? 'bg-[#166B1A] text-white shadow-xs'
                          : 'text-[#145318] hover:bg-white/70'
                      }`}
                    >
                      Monthly Calendar
                    </button>
                    <button
                      type="button"
                      onClick={() => setCalendarSubView('dtr')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        calendarSubView === 'dtr'
                          ? 'bg-[#166B1A] text-white shadow-xs'
                          : 'text-[#145318] hover:bg-white/70'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Field Work Activities
                    </button>
                  </div>

                  {calendarSubView === 'calendar' ? (
                    <select
                      value={filterWorkerId}
                      onChange={(e) => setFilterWorkerId(e.target.value)}
                      className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-1.5 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                    >
                      <option value="all">
                        {filterOffice === 'all'
                          ? 'All Workers'
                          : `All Workers (${officeFilteredWorkers.length})`}
                      </option>
                      {officeFilteredWorkers.map((w) => (
                        <option key={w.uid} value={w.uid}>
                          {w.fullName} ({w.employeeId})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      value={dtrWorkerId || selectedDtrWorker?.uid || ''}
                      onChange={(e) => setDtrWorkerId(e.target.value)}
                      className="min-h-[40px] rounded-xl border border-[#CBDAC7] px-3 py-1.5 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#166B1A]"
                    >
                      {officeFilteredWorkers.map((w) => (
                        <option key={w.uid} value={w.uid}>
                          {w.fullName} ({w.employeeId})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </section>

              {calendarSubView === 'calendar' ? (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <div className="lg:col-span-2 bg-white border border-[#D9E2D6] rounded-2xl p-5">
                    <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[#145318] mb-2">
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(
                        (d) => (
                          <div key={d} className="py-1">
                            {d}
                          </div>
                        )
                      )}
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {calendarDays.map((dayNum, idx) => {
                        if (!dayNum) {
                          return <div key={`empty-${idx}`} className="h-20" />;
                        }
                        const dateStr = `${currentYm}-${String(dayNum).padStart(
                          2,
                          '0'
                        )}`;
                        const logs = calendarActivitiesByDate.get(dateStr) || [];
                        const isSelected = selectedDateStr === dateStr;
                        return (
                          <button
                            key={dateStr}
                            type="button"
                            onClick={() => setSelectedDateStr(dateStr)}
                            className={`h-20 rounded-xl border p-2 text-left flex flex-col justify-between transition-colors tabular-nums ${
                              isSelected
                                ? 'border-[#166B1A] bg-[#EFF7EF] text-[#0C3B1A]'
                                : 'border-[#D9E2D6] bg-white hover:bg-[#F5F9F2]'
                            }`}
                          >
                            <span className="text-xs font-bold text-slate-900">
                              {dayNum}
                            </span>
                            {logs.length > 0 ? (
                              <span className="text-[11px] font-semibold text-[#166B1A]">
                                {logs.length} {logs.length === 1 ? 'entry' : 'entries'}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-300">—</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-white border border-[#D9E2D6] rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-bold text-[#0F1F14] tabular-nums">
                      Logs on {selectedDateStr} ({selectedDayLogs.length})
                    </h3>
                    {selectedDayLogs.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Select a date with entries to inspect worker logs.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#E5ECE2] border border-[#D9E2D6] rounded-xl overflow-hidden">
                        {selectedDayLogs.map((act) => (
                          <div key={act.id} className="p-3 space-y-1 bg-white hover:bg-[#F7FAF5]">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-slate-900">
                                {act.workerName}
                              </span>
                              <span className="font-mono text-[#784905] bg-[#FEF9E7] px-1.5 py-0.5 rounded tabular-nums">
                                {act.timeLogged}
                              </span>
                            </div>
                            <div className="text-xs text-slate-600">
                              Brgy. {act.barangay} · {act.activityType}
                            </div>
                            <button
                              type="button"
                              onClick={() => setInspectedActivity(act)}
                              className="text-xs font-semibold text-[#166B1A] hover:text-[#115515]"
                            >
                              Inspect Photo & GPS
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : selectedDtrWorker ? (
                <DtrFormView
                  worker={selectedDtrWorker}
                  activities={activities}
                  plans={plans}
                  year={calYear}
                  monthIndex0={calMonth}
                  canVerify={true}
                />
              ) : (
                <div className="bg-white border border-[#D9E2D6] rounded-2xl p-8 text-center text-sm text-slate-500">
                  Register and approve at least one field worker to view Field Work Activities.
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Approve Registration & Assign Office Modal */}
      {approvingWorker && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Approve Registrant and Assign Office"
        >
          <form
            onSubmit={handleConfirmApproveWithOffice}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5 text-teal-700" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Approve Registration & Assign Office
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Assign this registrant to an Office for data segregation before activating field access.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-xs">
              <div className="font-bold text-slate-900">{approvingWorker.fullName}</div>
              <div className="font-mono text-slate-600">
                {approvingWorker.employeeId} · {approvingWorker.designation}
              </div>
              <div className="text-slate-600">{approvingWorker.email}</div>
              <div className="text-slate-500">
                Coverage: {approvingWorker.assignedZone}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-800">
                Assign Office (from Offices Tab)
              </label>
              {lockedOffice ? (
                <div className="w-full min-h-[42px] rounded-xl border border-[#BBD9BC] bg-[#EFF7EF] px-3 py-2 text-xs font-semibold text-[#145318] flex items-center">
                  {lockedOffice}
                </div>
              ) : selectableOffices.length === 0 ? (
                <div className="p-3 rounded-xl border border-[#E9CA79] bg-[#FEF9E7] text-xs text-[#784905] space-y-2">
                  <div>
                    No unique offices have been created yet. Add an Office in the Offices tab first before assigning workers.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setApprovingWorker(null);
                      setSection('offices');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A]"
                  >
                    Go to Offices Tab
                  </button>
                </div>
              ) : (
                <select
                  required
                  value={approveOffice}
                  onChange={(e) => setApproveOffice(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">Select created Office to assign...</option>
                  {selectableOffices.map((office) => (
                    <option key={office} value={office}>
                      {office}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {approveError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {approveError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={approvingBusy}
                onClick={() => {
                  setApproveError('');
                  setApprovingWorker(null);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={approvingBusy}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {approvingBusy ? 'Approving...' : 'Assign Office & Approve'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Worker Modal */}
      {editingWorker && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEditedWorker}
            className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Manage Worker Access & Profile
                </h3>
                <div className="text-[11px] text-teal-800 font-medium">
                  {CITY_AGRICULTURIST_OFFICE}
                </div>
              </div>
              <span className="text-xs font-mono text-slate-500">
                {editingWorker.email}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={editingWorker.fullName}
                  onChange={(e) =>
                    setEditingWorker({ ...editingWorker, fullName: e.target.value })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Employee ID
                </label>
                <input
                  type="text"
                  required
                  value={editingWorker.employeeId}
                  onChange={(e) =>
                    setEditingWorker({
                      ...editingWorker,
                      employeeId: e.target.value,
                    })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Access Status
                </label>
                <select
                  value={editingWorker.status}
                  onChange={(e) =>
                    setEditingWorker({
                      ...editingWorker,
                      status: e.target.value as WorkerStatus,
                    })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Contact Number
                </label>
                <input
                  type="text"
                  required
                  value={editingWorker.contactNumber}
                  onChange={(e) =>
                    setEditingWorker({
                      ...editingWorker,
                      contactNumber: e.target.value,
                    })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Assigned Office (from Offices Tab)
              </label>
              {lockedOffice ? (
                <div className="w-full min-h-[40px] rounded-xl border border-[#BBD9BC] bg-[#EFF7EF] px-3 py-2 text-xs font-semibold text-[#145318] flex items-center">
                  {lockedOffice}
                </div>
              ) : (
                <select
                  value={editingWorker.department}
                  onChange={(e) =>
                    setEditingWorker({
                      ...editingWorker,
                      department: e.target.value,
                    })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs text-slate-900 bg-white"
                >
                  <option value={UNASSIGNED_OFFICE}>{UNASSIGNED_OFFICE}</option>
                  {isAssignedOffice(editingWorker.department) &&
                    !selectableOffices.includes(editingWorker.department) && (
                      <option value={editingWorker.department}>
                        {editingWorker.department}
                      </option>
                    )}
                  {selectableOffices.map((office) => (
                    <option key={office} value={office}>
                      {office}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Designation
              </label>
              <input
                type="text"
                required
                value={editingWorker.designation}
                onChange={(e) =>
                  setEditingWorker({
                    ...editingWorker,
                    designation: e.target.value,
                  })
                }
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <BarangayCoverageDropdown
              selectedBarangays={parseBarangayCoverage(editingWorker.assignedZone)}
              onChange={(next) =>
                setEditingWorker({
                  ...editingWorker,
                  assignedZone: next.join(', '),
                })
              }
            />

            {editWorkerError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {editWorkerError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditWorkerError('');
                  setEditingWorker(null);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingWorker}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Registrant / Duplicate Confirmation Modal */}
      {deletingWorker && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Delete Registrant Confirmation"
        >
          <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-red-700" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Delete Registrant Account
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Remove unwanted or duplicate registration from Access Control.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-xs">
              <div className="font-bold text-slate-900">{deletingWorker.fullName}</div>
              <div className="font-mono text-slate-600">
                {deletingWorker.employeeId} · {deletingWorker.email}
              </div>
              <div className="text-slate-600 capitalize">
                Status: <span className="font-semibold">{deletingWorker.status}</span> ·{' '}
                {activities.filter((a) => a.workerId === deletingWorker.uid).length} logged
                activities ·{' '}
                {plans.filter((p) => p.workerId === deletingWorker.uid).length} scheduled plans
              </div>
              {duplicateReasonsMap.has(deletingWorker.uid) && (
                <div className="pt-1 text-amber-800 font-semibold">
                  Flagged: {duplicateReasonsMap.get(deletingWorker.uid)?.join(', ')}
                </div>
              )}
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs text-slate-700">
              <input
                type="checkbox"
                checked={deleteCascadeRecords}
                onChange={(e) => setDeleteCascadeRecords(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-red-600 focus:ring-red-600"
              />
              <span>
                <span className="font-semibold text-slate-900 block">
                  Also delete all Field Activities, Photos, and Field Work Plans
                </span>
                Leave unchecked to remove only the duplicate/unwanted registration while keeping historical field reports.
              </span>
            </label>

            {deleteWorkerError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {deleteWorkerError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingWorkerBusy}
                onClick={() => {
                  setDeleteWorkerError('');
                  setDeletingWorker(null);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingWorkerBusy}
                onClick={handleConfirmDeleteWorker}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingWorkerBusy ? 'Deleting...' : 'Delete Registrant'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Photo & GPS Inspector */}
      {inspectedActivity && (
        <PhotoInspectorModal
          activity={inspectedActivity}
          isAdmin={true}
          onClose={() => setInspectedActivity(null)}
        />
      )}
    </div>
  );
};
