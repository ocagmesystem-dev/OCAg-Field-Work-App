import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  adminSaveMainDriveStorageConfig,
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  connectMainAccountDrive,
  db,
  fetchMainDriveStorageConfig,
} from './firebase';
import {
  getConnectedDriveEmail,
  getDriveAccessToken,
  setupMainAccountDriveFolder,
  uploadFieldPhotoToDrive,
} from './googleDrive';
import {
  DriveStorageConfig,
  GpsSource,
  VerificationStatus,
  WorkerProfile,
  WorkerStatus,
} from '../types/fieldWork';

export interface BundledBackupMeta {
  available: boolean;
  fileName?: string;
  version?: string | null;
  exportedAtIso?: string | null;
  sourceProjectId?: string | null;
  exportedByEmail?: string | null;
  counts?: Record<string, number>;
}

export interface BackupOffice {
  id: string;
  name: string;
  description?: string;
  adminUid?: string;
  adminEmail: string;
  adminName: string;
}

export interface BackupAdmin {
  uid: string;
  email: string;
  name: string;
  role?: 'main' | 'office_admin';
  assignedOffice?: string;
  officeId?: string;
}

export interface BackupWorker {
  uid: string;
  email: string;
  fullName: string;
  employeeId: string;
  designation: string;
  department: string;
  contactNumber: string;
  assignedZone: string;
  status: WorkerStatus;
  profilePhotoData?: string;
}

export interface BackupActivity {
  id: string;
  workerId: string;
  workerName: string;
  employeeId: string;
  department?: string;
  barangay: string;
  activityType: string;
  description: string;
  activityDate: string;
  timeLogged: string;
  latitude: number;
  longitude: number;
  gpsAccuracy: number;
  gpsSource: GpsSource;
  photoId: string;
  hasPhoto?: boolean;
  photoStorage?: string;
  driveFolderId?: string;
  driveFileId?: string;
  driveFilePath?: string;
  driveWebViewLink?: string;
  driveImageUrl?: string;
  verificationStatus?: VerificationStatus;
  adminNotes?: string;
}

export interface BackupActivityPhoto {
  id: string;
  activityId: string;
  workerId: string;
  barangay: string;
  latitude: number;
  longitude: number;
  capturedAtIso?: string;
  imageData: string;
}

export interface BackupPlan {
  id: string;
  workerId: string;
  workerName: string;
  employeeId: string;
  department?: string;
  planDate: string;
  planTime: string;
  planTimeOut?: string;
  activity: string;
  location: string;
}

export interface BackupAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetCollection: string;
  targetId: string;
  summary: string;
}

export interface FieldworkBackupPayload {
  version?: string;
  exportedAtIso?: string;
  sourceProjectId?: string;
  exportedByEmail?: string;
  counts?: Record<string, number>;
  collections: {
    offices?: BackupOffice[];
    admins?: BackupAdmin[];
    workers?: BackupWorker[];
    field_activities?: BackupActivity[];
    activity_photos?: BackupActivityPhoto[];
    field_work_plans?: BackupPlan[];
    audit_logs?: BackupAuditLog[];
  };
}

export interface MigrationProgress {
  phase: string;
  detail: string;
  completedSteps: number;
  totalSteps: number;
}

export interface MigrationSummary {
  driveFolderName: string;
  driveFolderUrl: string;
  officesImported: number;
  workersImported: number;
  adminsImported: number;
  photosUploadedToDrive: number;
  activitiesImported: number;
  plansImported: number;
  auditLogsImported: number;
  skippedExisting: number;
  warnings: string[];
}

export async function fetchBundledBackupMeta(): Promise<BundledBackupMeta> {
  const user = auth.currentUser;
  if (!user) return { available: false };
  const idToken = await user.getIdToken(false);
  const res = await fetch('/api/admin/bundled-backup/meta', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    return { available: false };
  }
  return (await res.json()) as BundledBackupMeta;
}

export async function fetchBundledBackupPayload(): Promise<FieldworkBackupPayload> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in as the Main Administrator to load the backup.');
  }
  const idToken = await user.getIdToken(false);
  const res = await fetch('/api/admin/bundled-backup', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Unable to load bundled backup (${res.status}).`);
  }
  return (await res.json()) as FieldworkBackupPayload;
}

function isValidId(value: string): boolean {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(value);
}

export async function runBackupMigrationToDriveAndFirebase(
  backup: FieldworkBackupPayload,
  onProgress?: (progress: MigrationProgress) => void
): Promise<MigrationSummary> {
  const currentUser = auth.currentUser;
  if (!currentUser?.uid || !currentUser.email) {
    throw new Error('Sign in as the Main Administrator before running migration.');
  }

  const offices = backup.collections?.offices || [];
  const workers = backup.collections?.workers || [];
  const admins = backup.collections?.admins || [];
  const activities = backup.collections?.field_activities || [];
  const photos = backup.collections?.activity_photos || [];
  const plans = backup.collections?.field_work_plans || [];
  const auditLogs = backup.collections?.audit_logs || [];

  const totalSteps =
    1 +
    offices.length +
    workers.length +
    admins.length +
    activities.length +
    plans.length +
    auditLogs.length;
  let completedSteps = 0;

  const report = (phase: string, detail: string) => {
    onProgress?.({ phase, detail, completedSteps, totalSteps });
  };

  report(
    'Preparing Main Account Google Drive',
    `Verifying central folder inside ${BOOTSTRAP_ADMIN_EMAIL}'s Google Drive...`
  );

  // Ensure Main Account Google Drive token is connected
  const activeEmail = (getConnectedDriveEmail() || '').trim().toLowerCase();
  if (
    !getDriveAccessToken() ||
    (activeEmail && activeEmail !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase())
  ) {
    const conn = await connectMainAccountDrive();
    if (
      conn.email &&
      conn.email.trim().toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
    ) {
      throw new Error(
        `Connected as ${conn.email}, but photos must be migrated exclusively into ${BOOTSTRAP_ADMIN_EMAIL}'s Google Drive.`
      );
    }
  }

  // Ensure app_settings/drive_storage exists in ocag-field-work-app
  let driveConfig: DriveStorageConfig | null = await fetchMainDriveStorageConfig();
  if (!driveConfig?.folderId) {
    const initialized = await setupMainAccountDriveFolder({
      expectedMainEmail: BOOTSTRAP_ADMIN_EMAIL,
      sharingMode: 'anyone_writer',
    });
    driveConfig = await adminSaveMainDriveStorageConfig({
      ownerEmail: initialized.ownerEmail,
      folderId: initialized.folderId,
      folderName: initialized.folderName,
      folderUrl: initialized.folderUrl,
      sharingMode: 'anyone_writer',
    });
  }
  completedSteps += 1;

  // Build email -> existing UID map so already signed-in users keep their new ocag-field-work-app UID
  const existingEmailToUid = new Map<string, string>();
  existingEmailToUid.set(currentUser.email.trim().toLowerCase(), currentUser.uid);

  const existingWorkersSnap = await getDocs(
    query(collection(db, 'workers'), limit(300))
  );
  for (const d of existingWorkersSnap.docs) {
    const data = d.data() as WorkerProfile;
    if (data.email) {
      existingEmailToUid.set(data.email.trim().toLowerCase(), d.id);
    }
  }

  const uidRemap = new Map<string, string>();
  const workerDeptByOldUid = new Map<string, string>();
  for (const w of workers) {
    const cleanEmail = (w.email || '').trim().toLowerCase();
    const mappedUid = existingEmailToUid.get(cleanEmail) || w.uid;
    uidRemap.set(w.uid, mappedUid);
    if (w.department) {
      workerDeptByOldUid.set(w.uid, w.department.trim().slice(0, 80));
    }
  }

  const warnings: string[] = [];
  let officesImported = 0;
  let workersImported = 0;
  let adminsImported = 0;
  let photosUploadedToDrive = 0;
  let activitiesImported = 0;
  let plansImported = 0;
  let auditLogsImported = 0;
  let skippedExisting = 0;

  // 1. Import Offices
  for (const office of offices) {
    report('Importing Offices', `Importing office "${office.name}"...`);
    if (!isValidId(office.id)) {
      warnings.push(`Skipped office with invalid ID: ${office.id}`);
      completedSteps += 1;
      continue;
    }
    const officeRef = doc(db, 'offices', office.id);
    const existingSnap = await getDoc(officeRef);
    if (existingSnap.exists()) {
      skippedExisting += 1;
      completedSteps += 1;
      continue;
    }
    const remappedAdminUid = office.adminUid
      ? uidRemap.get(office.adminUid) || office.adminUid
      : '';
    await setDoc(officeRef, {
      id: office.id,
      name: (office.name || 'Office').trim().slice(0, 80),
      description: (office.description || '').trim().slice(0, 200),
      adminUid: isValidId(remappedAdminUid) ? remappedAdminUid : '',
      adminEmail: (office.adminEmail || '').trim().toLowerCase().slice(0, 150),
      adminName: (office.adminName || '').trim().slice(0, 100),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    officesImported += 1;
    completedSteps += 1;
  }

  // 2. Import Workers
  for (const worker of workers) {
    const targetUid = uidRemap.get(worker.uid) || worker.uid;
    report('Importing Field Workers', `Importing ${worker.fullName}...`);
    if (!isValidId(targetUid)) {
      warnings.push(`Skipped worker with invalid UID: ${worker.fullName}`);
      completedSteps += 1;
      continue;
    }
    const workerRef = doc(db, 'workers', targetUid);
    const existingSnap = await getDoc(workerRef);
    if (existingSnap.exists()) {
      skippedExisting += 1;
      completedSteps += 1;
      continue;
    }
    const cleanPhoto =
      worker.profilePhotoData &&
      worker.profilePhotoData.startsWith('data:image/jpeg;base64,') &&
      worker.profilePhotoData.length <= 120000
        ? worker.profilePhotoData
        : '';

    const payload: Record<string, unknown> = {
      uid: targetUid,
      email: (worker.email || '').trim().toLowerCase().slice(0, 150),
      fullName: (worker.fullName || 'Field Worker').trim().slice(0, 100),
      employeeId: (worker.employeeId || 'OCA-001').trim().slice(0, 40),
      designation: (worker.designation || 'Field Staff').trim().slice(0, 80),
      department: (worker.department || 'Office of the City Agriculturist')
        .trim()
        .slice(0, 80),
      contactNumber: (worker.contactNumber || '09000000000').trim().slice(0, 25),
      assignedZone: (worker.assignedZone || 'Maasin City').trim().slice(0, 250),
      status:
        worker.status === 'approved' ||
        worker.status === 'pending' ||
        worker.status === 'suspended'
          ? worker.status
          : 'approved',
      profilePhotoData: cleanPhoto,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (targetUid !== worker.uid && isValidId(worker.uid)) {
      payload.legacyUid = worker.uid;
    }

    await setDoc(workerRef, payload);
    workersImported += 1;
    completedSteps += 1;
  }

  // 3. Import Admins
  for (const admin of admins) {
    const targetUid = uidRemap.get(admin.uid) || admin.uid;
    report('Importing Administrators', `Importing admin ${admin.name}...`);
    if (!isValidId(targetUid)) {
      warnings.push(`Skipped admin with invalid UID: ${admin.email}`);
      completedSteps += 1;
      continue;
    }
    const adminRef = doc(db, 'admins', targetUid);
    const existingSnap = await getDoc(adminRef);
    if (existingSnap.exists()) {
      skippedExisting += 1;
      completedSteps += 1;
      continue;
    }
    const payload: Record<string, unknown> = {
      uid: targetUid,
      email: (admin.email || '').trim().toLowerCase().slice(0, 150),
      name: (admin.name || admin.email || 'Admin').trim().slice(0, 100),
      role: admin.role === 'office_admin' ? 'office_admin' : 'main',
      createdAt: serverTimestamp(),
    };
    if (admin.role === 'office_admin' && admin.assignedOffice?.trim()) {
      payload.assignedOffice = admin.assignedOffice.trim().slice(0, 80);
    }
    if (admin.officeId && isValidId(admin.officeId)) {
      payload.officeId = admin.officeId;
    }
    await setDoc(adminRef, payload);
    adminsImported += 1;
    completedSteps += 1;
  }

  // Build photo lookup map (by photoId AND activityId)
  const photoById = new Map<string, BackupActivityPhoto>();
  const photoByActivityId = new Map<string, BackupActivityPhoto>();
  for (const p of photos) {
    if (p.id) photoById.set(p.id, p);
    if (p.activityId) photoByActivityId.set(p.activityId, p);
  }

  // 4. Migrate Photos to Main Account Google Drive & Import Link-Only Field Activities
  for (let i = 0; i < activities.length; i++) {
    const act = activities[i];
    report(
      'Migrating Photos to Main Google Drive',
      `Activity ${i + 1} of ${activities.length}: Brgy. ${act.barangay} (${act.activityDate})`
    );
    if (!isValidId(act.id)) {
      warnings.push(`Skipped activity with invalid ID: ${act.id}`);
      completedSteps += 1;
      continue;
    }

    const actRef = doc(db, 'field_activities', act.id);
    const existingSnap = await getDoc(actRef);
    if (existingSnap.exists() && existingSnap.data()?.driveFileId) {
      skippedExisting += 1;
      completedSteps += 1;
      continue;
    }

    const targetWorkerId = uidRemap.get(act.workerId) || act.workerId;
    const resolvedDepartment =
      (act.department && act.department.trim().length >= 2
        ? act.department.trim()
        : workerDeptByOldUid.get(act.workerId)) ||
      'Office of the City Agriculturist';

    let driveFolderId = act.driveFolderId || driveConfig.folderId;
    let driveFileId = act.driveFileId || '';
    let driveFilePath = act.driveFilePath || '';
    let driveWebViewLink = act.driveWebViewLink || '';
    let driveImageUrl = act.driveImageUrl || '';

    if (!driveFileId || !driveWebViewLink || !driveImageUrl) {
      const matchedPhoto =
        photoById.get(act.photoId) || photoByActivityId.get(act.id);
      if (!matchedPhoto?.imageData) {
        warnings.push(
          `Activity ${act.id} (${act.barangay}) had no photo data to migrate and was skipped to preserve link-only policy.`
        );
        completedSteps += 1;
        continue;
      }

      const uploaded = await uploadFieldPhotoToDrive(
        {
          id: act.id,
          workerId: targetWorkerId,
          workerName: act.workerName,
          employeeId: act.employeeId,
          department: resolvedDepartment,
          barangay: act.barangay,
          activityType: act.activityType,
          description: act.description,
          activityDate: act.activityDate,
          timeLogged: act.timeLogged,
          latitude: Number(act.latitude),
          longitude: Number(act.longitude),
          gpsAccuracy: Number(act.gpsAccuracy) || 20,
          gpsSource: act.gpsSource === 'approximate' ? 'approximate' : 'gps',
          photoId: act.photoId || matchedPhoto.id,
          capturedAtIso: matchedPhoto.capturedAtIso || new Date().toISOString(),
          imageData: matchedPhoto.imageData,
          queuedAtIso: new Date().toISOString(),
        },
        driveConfig
      );

      driveFolderId = uploaded.driveFolderId;
      driveFileId = uploaded.driveFileId;
      driveFilePath = uploaded.driveFilePath;
      driveWebViewLink = uploaded.driveWebViewLink;
      driveImageUrl = uploaded.driveImageUrl;
      photosUploadedToDrive += 1;
    }

    const verificationStatus: VerificationStatus =
      act.verificationStatus === 'verified' ||
      act.verificationStatus === 'flagged' ||
      act.verificationStatus === 'submitted'
        ? act.verificationStatus
        : 'submitted';

    const activityPayload: Record<string, unknown> = {
      id: act.id,
      workerId: targetWorkerId,
      workerName: (act.workerName || 'Field Worker').trim().slice(0, 100),
      employeeId: (act.employeeId || 'OCA-001').trim().slice(0, 40),
      department: resolvedDepartment.slice(0, 80),
      barangay: (act.barangay || 'Maasin City').trim().slice(0, 60),
      activityType: (act.activityType || 'Field Visit').trim().slice(0, 60),
      description: (act.description || 'Field activity').trim().slice(0, 1000),
      activityDate: /^\d{4}-\d{2}-\d{2}$/.test(act.activityDate || '')
        ? act.activityDate
        : '2026-12-06',
      timeLogged: /^\d{2}:\d{2}$/.test(act.timeLogged || '')
        ? act.timeLogged
        : '08:00',
      latitude: Number(Number(act.latitude || 10.1335).toFixed(6)),
      longitude: Number(Number(act.longitude || 124.8447).toFixed(6)),
      gpsAccuracy: Math.max(
        0,
        Math.min(50000, Math.round(Number(act.gpsAccuracy || 20)))
      ),
      gpsSource: act.gpsSource === 'approximate' ? 'approximate' : 'gps',
      photoId: isValidId(act.photoId) ? act.photoId : `pho_${act.id}`,
      hasPhoto: true,
      photoStorage: 'google_drive',
      driveFolderId,
      driveFileId,
      driveFilePath: driveFilePath.slice(0, 300),
      driveWebViewLink: driveWebViewLink.slice(0, 500),
      driveImageUrl: driveImageUrl.slice(0, 500),
      verificationStatus,
      adminNotes: (act.adminNotes || '').trim().slice(0, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(actRef, activityPayload);
    activitiesImported += 1;
    completedSteps += 1;
  }

  // 5. Import Field Work Plans
  for (const plan of plans) {
    report('Importing Field Work Plans', `Importing plan for ${plan.planDate}...`);
    if (!isValidId(plan.id)) {
      warnings.push(`Skipped plan with invalid ID: ${plan.id}`);
      completedSteps += 1;
      continue;
    }
    const planRef = doc(db, 'field_work_plans', plan.id);
    const existingSnap = await getDoc(planRef);
    if (existingSnap.exists()) {
      skippedExisting += 1;
      completedSteps += 1;
      continue;
    }
    const targetWorkerId = uidRemap.get(plan.workerId) || plan.workerId;
    const resolvedDepartment =
      (plan.department && plan.department.trim().length >= 2
        ? plan.department.trim()
        : workerDeptByOldUid.get(plan.workerId)) ||
      'Office of the City Agriculturist';

    const payload: Record<string, unknown> = {
      id: plan.id,
      workerId: targetWorkerId,
      workerName: (plan.workerName || 'Field Worker').trim().slice(0, 100),
      employeeId: (plan.employeeId || 'OCA-001').trim().slice(0, 40),
      department: resolvedDepartment.slice(0, 80),
      planDate: /^\d{4}-\d{2}-\d{2}$/.test(plan.planDate || '')
        ? plan.planDate
        : '2026-12-06',
      planTime: /^\d{2}:\d{2}$/.test(plan.planTime || '')
        ? plan.planTime
        : '08:00',
      activity: (plan.activity || 'Scheduled field work').trim().slice(0, 300),
      location: (plan.location || 'Maasin City').trim().slice(0, 150),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (plan.planTimeOut && /^\d{2}:\d{2}$/.test(plan.planTimeOut)) {
      payload.planTimeOut = plan.planTimeOut;
    }
    await setDoc(planRef, payload);
    plansImported += 1;
    completedSteps += 1;
  }

  // 6. Import Historical Audit Logs
  for (const log of auditLogs) {
    report('Importing Audit Logs', `Importing audit record ${log.id}...`);
    if (!isValidId(log.id) || !isValidId(log.targetId) || !isValidId(log.actorUid)) {
      warnings.push(`Skipped audit log with invalid ID: ${log.id}`);
      completedSteps += 1;
      continue;
    }
    const logRef = doc(db, 'audit_logs', log.id);
    const existingSnap = await getDoc(logRef);
    if (existingSnap.exists()) {
      skippedExisting += 1;
      completedSteps += 1;
      continue;
    }
    await setDoc(logRef, {
      id: log.id,
      actorUid: uidRemap.get(log.actorUid) || log.actorUid,
      actorEmail: (log.actorEmail || BOOTSTRAP_ADMIN_EMAIL).trim().slice(0, 150),
      action: (log.action || 'backup_record').trim().slice(0, 60),
      targetCollection: (log.targetCollection || 'system').trim().slice(0, 60),
      targetId: log.targetId,
      summary: (log.summary || 'Imported historical audit entry').trim().slice(0, 400),
      createdAt: serverTimestamp(),
    });
    auditLogsImported += 1;
    completedSteps += 1;
  }

  // Write final migration summary audit log
  try {
    const summaryBatch = writeBatch(db);
    const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    summaryBatch.set(doc(db, 'audit_logs', logId), {
      id: logId,
      actorUid: currentUser.uid,
      actorEmail: currentUser.email.trim().slice(0, 150),
      action: 'backup_restored_drive',
      targetCollection: 'field_activities',
      targetId: driveConfig.folderId,
      summary: `Restored backup (${backup.sourceProjectId || 'JSON'}): ${officesImported} offices, ${workersImported} workers, ${adminsImported} admins, ${activitiesImported} activities (${photosUploadedToDrive} photos uploaded to Main Google Drive), ${plansImported} plans, ${auditLogsImported} audit logs`,
      createdAt: serverTimestamp(),
    });
    await summaryBatch.commit();
  } catch {
    // Non-fatal
  }

  report('Migration Complete', 'All records restored and photos linked in Google Drive.');

  return {
    driveFolderName: driveConfig.folderName,
    driveFolderUrl: driveConfig.folderUrl,
    officesImported,
    workersImported,
    adminsImported,
    photosUploadedToDrive,
    activitiesImported,
    plansImported,
    auditLogsImported,
    skippedExisting,
    warnings,
  };
}
