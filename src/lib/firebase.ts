import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  CITY_AGRICULTURIST_OFFICE,
  UNASSIGNED_OFFICE,
} from '../data/maasinBarangays';
import {
  ActivityPhoto,
  FieldActivity,
  FieldWorkPlan,
  PendingFieldWorkPlan,
  QueuedFieldActivity,
  VerificationStatus,
  WorkerProfile,
  WorkerStatus,
} from '../types/fieldWork';

export const BOOTSTRAP_ADMIN_EMAIL = 'ehmcentuna19@gmail.com';

const SESSION_CACHE_KEY = 'oca_cached_session_v1';
const ACTIVITIES_CACHE_PREFIX = 'oca_cached_activities_v1_';
const PLANS_CACHE_PREFIX = 'oca_cached_plans_v1_';
const PLANS_QUEUE_PREFIX = 'oca_pending_plans_v1_';

export interface CachedSessionData {
  uid: string;
  email: string;
  displayName: string;
  isAdminUser: boolean;
  workerProfile: WorkerProfile | null;
}

export function saveCachedSession(data: CachedSessionData): void {
  try {
    localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private-mode restriction
  }
}

export function loadCachedSession(): CachedSessionData | null {
  try {
    const raw = localStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSessionData;
    return parsed && parsed.uid ? parsed : null;
  } catch {
    return null;
  }
}

export function clearCachedSession(): void {
  try {
    localStorage.removeItem(SESSION_CACHE_KEY);
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith(ACTIVITIES_CACHE_PREFIX) ||
          key.startsWith(PLANS_CACHE_PREFIX))
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore
  }
}

export function saveCachedWorkerActivities(
  uid: string,
  activities: FieldActivity[]
): void {
  try {
    localStorage.setItem(
      `${ACTIVITIES_CACHE_PREFIX}${uid}`,
      JSON.stringify(activities.slice(0, 150))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCachedWorkerActivities(uid: string): FieldActivity[] {
  try {
    const raw = localStorage.getItem(`${ACTIVITIES_CACHE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FieldActivity[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedWorkerPlans(uid: string, plans: FieldWorkPlan[]): void {
  try {
    localStorage.setItem(
      `${PLANS_CACHE_PREFIX}${uid}`,
      JSON.stringify(plans.slice(0, 200))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCachedWorkerPlans(uid: string): FieldWorkPlan[] {
  try {
    const raw = localStorage.getItem(`${PLANS_CACHE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FieldWorkPlan[]) : [];
  } catch {
    return [];
  }
}

export function getPendingPlans(uid: string): PendingFieldWorkPlan[] {
  try {
    const raw = localStorage.getItem(`${PLANS_QUEUE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingFieldWorkPlan[]) : [];
  } catch {
    return [];
  }
}

export function enqueuePendingPlan(plan: PendingFieldWorkPlan): void {
  try {
    const existing = getPendingPlans(plan.workerId).filter((p) => p.id !== plan.id);
    existing.push(plan);
    localStorage.setItem(
      `${PLANS_QUEUE_PREFIX}${plan.workerId}`,
      JSON.stringify(existing)
    );
  } catch {
    // Ignore
  }
}

export function removePendingPlan(uid: string, planId: string): void {
  try {
    const remaining = getPendingPlans(uid).filter((p) => p.id !== planId);
    localStorage.setItem(`${PLANS_QUEUE_PREFIX}${uid}`, JSON.stringify(remaining));
  } catch {
    // Ignore
  }
}

export function updatePendingPlanError(
  uid: string,
  planId: string,
  errorMsg: string
): void {
  try {
    const updated = getPendingPlans(uid).map((p) =>
      p.id === planId ? { ...p, lastError: errorMsg } : p
    );
    localStorage.setItem(`${PLANS_QUEUE_PREFIX}${uid}`, JSON.stringify(updated));
  } catch {
    // Ignore
  }
}

export function updatePendingPlan(
  uid: string,
  planId: string,
  updates: {
    planDate: string;
    planTime: string;
    planTimeOut?: string;
    activity: string;
    location: string;
  }
): void {
  try {
    const updated = getPendingPlans(uid).map((p) =>
      p.id === planId
        ? {
            ...p,
            planDate: updates.planDate,
            planTime: updates.planTime,
            ...(updates.planTimeOut && /^\d{2}:\d{2}$/.test(updates.planTimeOut)
              ? { planTimeOut: updates.planTimeOut }
              : {}),
            activity: updates.activity.trim().slice(0, 300),
            location: updates.location.trim().slice(0, 150),
          }
        : p
    );
    localStorage.setItem(`${PLANS_QUEUE_PREFIX}${uid}`, JSON.stringify(updated));
  } catch {
    // Ignore
  }
}

const app = initializeApp(firebaseConfig);
export const db = (() => {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
})();
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function getFriendlyFirestoreMessage(
  error: unknown,
  operationType: OperationType
): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const lower = rawMessage.toLowerCase();

  if (
    code.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions')
  ) {
    return 'You do not have permission for this action, or your account is awaiting approval.';
  }
  if (code.includes('unauthenticated') || lower.includes('unauthenticated')) {
    return 'Your sign-in session has expired. Please sign in again.';
  }
  if (
    code.includes('unavailable') ||
    lower.includes('offline') ||
    lower.includes('network')
  ) {
    return 'Unable to reach the server right now. Check your internet connection and try again.';
  }
  if (code.includes('not-found')) {
    return 'The requested record could not be found.';
  }
  if (code.includes('resource-exhausted')) {
    return 'Service quota limit reached temporarily. Please try again in a moment.';
  }
  if (code.includes('failed-precondition')) {
    return 'This operation could not be completed due to a database requirement.';
  }

  if (
    error instanceof Error &&
    !code &&
    !lower.includes('firebase') &&
    !lower.includes('firestore') &&
    rawMessage.length > 0 &&
    rawMessage.length <= 200
  ) {
    return rawMessage;
  }

  const actionLabel =
    operationType === OperationType.GET || operationType === OperationType.LIST
      ? 'load data'
      : operationType === OperationType.DELETE
        ? 'delete record'
        : 'save changes';
  return `Unable to ${actionLabel}. Please check your connection and try again.`;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : undefined;
  const rawMessage = error instanceof Error ? error.message : String(error);
  console.error('Firestore Error:', {
    operationType,
    path,
    code: errCode,
    message: rawMessage,
  });
  throw new Error(getFriendlyFirestoreMessage(error, operationType));
}

async function testConnection() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore operating in offline cache mode.');
    }
  }
}
testConnection();

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function switchGoogleAccount() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  clearCachedSession();
  return signOut(auth);
}

export async function checkIsAdmin(
  uid: string,
  email?: string | null
): Promise<boolean> {
  if (email && email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  if (!uid) return false;
  const docRef = doc(db, 'admins', uid);
  try {
    const snap = await getDoc(docRef);
    return snap.exists();
  } catch (error) {
    try {
      const cachedSnap = await getDocFromCache(docRef);
      if (cachedSnap.exists()) return true;
    } catch {
      // Ignore cache miss
    }
    const cachedSession = loadCachedSession();
    if (cachedSession && cachedSession.uid === uid) {
      return cachedSession.isAdminUser;
    }
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      msg.includes('offline') ||
      msg.includes('unavailable')
    ) {
      return false;
    }
    console.warn('Admin check fallback:', error);
    return false;
  }
}

export async function fetchMyWorkerProfile(uid: string): Promise<WorkerProfile | null> {
  const path = `workers/${uid}`;
  const docRef = doc(db, 'workers', uid);
  try {
    const snap = await getDoc(docRef);
    return snap.exists() ? (snap.data() as WorkerProfile) : null;
  } catch (error) {
    // Offline fallback: read from Firestore IndexedDB cache, then localStorage session cache
    try {
      const cachedSnap = await getDocFromCache(docRef);
      if (cachedSnap.exists()) {
        return cachedSnap.data() as WorkerProfile;
      }
    } catch {
      // Ignore cache miss
    }
    const cachedSession = loadCachedSession();
    if (cachedSession && cachedSession.uid === uid && cachedSession.workerProfile) {
      return cachedSession.workerProfile;
    }
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      msg.includes('offline') ||
      msg.includes('unavailable')
    ) {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function registerWorkerProfile(input: {
  uid: string;
  email: string;
  fullName: string;
  employeeId: string;
  designation: string;
  department: string;
  contactNumber: string;
  assignedZone: string;
  profilePhotoData?: string;
  isAdminUser?: boolean;
  existingProfile?: WorkerProfile | null;
}): Promise<WorkerProfile> {
  const path = `workers/${input.uid}`;
  const cleanName = input.fullName.trim().slice(0, 100);
  const cleanEmpId = input.employeeId.trim().slice(0, 40);
  const cleanDesignation = input.designation.trim().slice(0, 80);
  const requestedDepartment = input.department.trim().slice(0, 80);
  const cleanDepartment = input.existingProfile
    ? input.isAdminUser && requestedDepartment.length >= 2
      ? requestedDepartment
      : input.existingProfile.department || UNASSIGNED_OFFICE
    : input.isAdminUser
      ? requestedDepartment.length >= 2
        ? requestedDepartment
        : CITY_AGRICULTURIST_OFFICE
      : UNASSIGNED_OFFICE;
  const cleanContact = input.contactNumber.trim().slice(0, 25);
  const cleanZone = input.assignedZone.trim().slice(0, 250);
  const cleanPhoto =
    input.profilePhotoData &&
    input.profilePhotoData.startsWith('data:image/jpeg;base64,') &&
    input.profilePhotoData.length <= 120000
      ? input.profilePhotoData
      : '';

  try {
    if (input.existingProfile) {
      if (
        input.existingProfile.status === 'suspended' &&
        !input.isAdminUser
      ) {
        throw new Error(
          'Your account is currently suspended and profile changes are disabled.'
        );
      }

      if (
        input.existingProfile.status === 'approved' &&
        !input.isAdminUser
      ) {
        await updateDoc(doc(db, 'workers', input.uid), {
          contactNumber: cleanContact,
          profilePhotoData: cleanPhoto,
          updatedAt: serverTimestamp(),
        });
        return {
          ...input.existingProfile,
          contactNumber: cleanContact,
          profilePhotoData: cleanPhoto,
        };
      }

      const updateFields: Record<string, unknown> = {
        fullName: cleanName,
        designation: cleanDesignation,
        contactNumber: cleanContact,
        assignedZone: cleanZone,
        profilePhotoData: cleanPhoto,
        updatedAt: serverTimestamp(),
      };
      if (input.isAdminUser) {
        updateFields.department = cleanDepartment;
      }

      await updateDoc(doc(db, 'workers', input.uid), updateFields);
      return {
        ...input.existingProfile,
        fullName: cleanName,
        designation: cleanDesignation,
        department: cleanDepartment,
        contactNumber: cleanContact,
        assignedZone: cleanZone,
        profilePhotoData: cleanPhoto,
      };
    }

    const status: WorkerStatus = input.isAdminUser ? 'approved' : 'pending';
    const payload = {
      uid: input.uid,
      email: input.email.trim().slice(0, 150),
      fullName: cleanName,
      employeeId: cleanEmpId,
      designation: cleanDesignation,
      department: cleanDepartment,
      contactNumber: cleanContact,
      assignedZone: cleanZone,
      status,
      profilePhotoData: cleanPhoto,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'workers', input.uid), payload);
    return {
      ...payload,
      status,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function uploadFieldActivityWithPhoto(
  activity: QueuedFieldActivity
): Promise<void> {
  const batch = writeBatch(db);
  const activityRef = doc(db, 'field_activities', activity.id);
  const photoRef = doc(db, 'activity_photos', activity.photoId);
  const cleanDepartment = activity.department?.trim().slice(0, 80);

  const activityPayload: Record<string, unknown> = {
    id: activity.id,
    workerId: activity.workerId,
    workerName: activity.workerName.trim().slice(0, 100),
    employeeId: activity.employeeId.trim().slice(0, 40),
    barangay: activity.barangay.trim().slice(0, 60),
    activityType: activity.activityType.trim().slice(0, 60),
    description: activity.description.trim().slice(0, 1000),
    activityDate: activity.activityDate,
    timeLogged: activity.timeLogged,
    latitude: Number(activity.latitude.toFixed(6)),
    longitude: Number(activity.longitude.toFixed(6)),
    gpsAccuracy: Math.max(0, Math.min(50000, Math.round(activity.gpsAccuracy))),
    gpsSource: activity.gpsSource,
    photoId: activity.photoId,
    hasPhoto: true,
    verificationStatus: 'submitted',
    adminNotes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanDepartment && cleanDepartment.length >= 2) {
    activityPayload.department = cleanDepartment;
  }

  batch.set(activityRef, activityPayload);

  batch.set(photoRef, {
    id: activity.photoId,
    activityId: activity.id,
    workerId: activity.workerId,
    barangay: activity.barangay.trim().slice(0, 60),
    latitude: Number(activity.latitude.toFixed(6)),
    longitude: Number(activity.longitude.toFixed(6)),
    capturedAtIso: activity.capturedAtIso.slice(0, 40),
    imageData: activity.imageData,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `field_activities/${activity.id}`
    );
  }
}

export async function fetchActivityPhotoById(
  photoId: string
): Promise<ActivityPhoto | null> {
  const path = `activity_photos/${photoId}`;
  try {
    const snap = await getDoc(doc(db, 'activity_photos', photoId));
    return snap.exists() ? (snap.data() as ActivityPhoto) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchWorkerActivitiesForMonth(
  workerId: string,
  yearMonth: string
): Promise<FieldActivity[]> {
  const path = 'field_activities';
  try {
    const start = `${yearMonth}-01`;
    const end = `${yearMonth}-31`;
    const q = query(
      collection(db, path),
      where('workerId', '==', workerId),
      where('activityDate', '>=', start),
      where('activityDate', '<=', end),
      orderBy('activityDate', 'asc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as FieldActivity);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function appendAuditLogToBatch(
  batch: ReturnType<typeof writeBatch>,
  action: string,
  targetCollection: string,
  targetId: string,
  summary: string
): void {
  const actorUid = auth.currentUser?.uid;
  const actorEmail = auth.currentUser?.email;
  if (!actorUid || !actorEmail) return;
  const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    actorUid,
    actorEmail: actorEmail.trim().slice(0, 150),
    action: action.trim().slice(0, 60),
    targetCollection: targetCollection.trim().slice(0, 60),
    targetId: targetId.trim().slice(0, 128),
    summary: summary.trim().slice(0, 400),
    createdAt: serverTimestamp(),
  });
}

export async function adminUpdateWorkerAccess(
  workerId: string,
  updates: {
    status: WorkerStatus;
    employeeId: string;
    designation: string;
    department: string;
    assignedZone: string;
    fullName: string;
    contactNumber: string;
  }
): Promise<void> {
  const path = `workers/${workerId}`;
  const cleanDepartment =
    updates.department.trim().slice(0, 80) || UNASSIGNED_OFFICE;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'workers', workerId), {
      status: updates.status,
      employeeId: updates.employeeId.trim().slice(0, 40),
      designation: updates.designation.trim().slice(0, 80),
      department: cleanDepartment,
      assignedZone: updates.assignedZone.trim().slice(0, 250),
      fullName: updates.fullName.trim().slice(0, 100),
      contactNumber: updates.contactNumber.trim().slice(0, 25),
      updatedAt: serverTimestamp(),
    });
    appendAuditLogToBatch(
      batch,
      `worker_status_${updates.status}`,
      'workers',
      workerId,
      `Updated worker ${updates.fullName.trim()} (${updates.employeeId.trim()}) status=${updates.status}, office=${cleanDepartment}`
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminUpdateActivityVerification(
  activityId: string,
  verificationStatus: VerificationStatus,
  adminNotes: string
): Promise<void> {
  const path = `field_activities/${activityId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'field_activities', activityId), {
      verificationStatus,
      adminNotes: adminNotes.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
    appendAuditLogToBatch(
      batch,
      `activity_${verificationStatus}`,
      'field_activities',
      activityId,
      `Marked field activity ${activityId} as ${verificationStatus}`
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteActivity(
  activityId: string,
  photoId: string
): Promise<void> {
  const path = `field_activities/${activityId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'field_activities', activityId));
    if (photoId && photoId !== 'none') {
      batch.delete(doc(db, 'activity_photos', photoId));
    }
    appendAuditLogToBatch(
      batch,
      'activity_deleted',
      'field_activities',
      activityId,
      `Deleted field activity ${activityId} and linked photo ${photoId}`
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminGrantAdminAccess(
  worker: WorkerProfile
): Promise<void> {
  const path = `admins/${worker.uid}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'admins', worker.uid), {
      uid: worker.uid,
      email: worker.email.trim().slice(0, 150),
      name: worker.fullName.trim().slice(0, 100),
      createdAt: serverTimestamp(),
    });
    if (worker.status !== 'approved') {
      batch.update(doc(db, 'workers', worker.uid), {
        status: 'approved',
        updatedAt: serverTimestamp(),
      });
    }
    appendAuditLogToBatch(
      batch,
      'admin_granted',
      'admins',
      worker.uid,
      `Granted admin portal access to ${worker.fullName} (${worker.email})`
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminRevokeAdminAccess(
  adminUid: string,
  adminEmail: string
): Promise<void> {
  if (adminEmail.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('The primary administrator account cannot be removed.');
  }
  const path = `admins/${adminUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'admins', adminUid));
    appendAuditLogToBatch(
      batch,
      'admin_revoked',
      'admins',
      adminUid,
      `Revoked admin portal access for ${adminEmail}`
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminDeleteWorker(
  worker: WorkerProfile,
  options?: { cascadeRecords?: boolean; hasAdminAccess?: boolean }
): Promise<{ deletedActivities: number; deletedPlans: number }> {
  if (worker.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('The primary administrator account cannot be deleted.');
  }

  const path = `workers/${worker.uid}`;
  let deletedActivities = 0;
  let deletedPlans = 0;

  try {
    const refsToDelete = [doc(db, 'workers', worker.uid)];
    if (options?.hasAdminAccess) {
      refsToDelete.push(doc(db, 'admins', worker.uid));
    }

    if (options?.cascadeRecords) {
      const [actSnap, photoSnap, planSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'field_activities'), where('workerId', '==', worker.uid))
        ),
        getDocs(
          query(collection(db, 'activity_photos'), where('workerId', '==', worker.uid))
        ),
        getDocs(
          query(collection(db, 'field_work_plans'), where('workerId', '==', worker.uid))
        ),
      ]);

      deletedActivities = actSnap.size;
      deletedPlans = planSnap.size;

      actSnap.forEach((d) => refsToDelete.push(d.ref));
      photoSnap.forEach((d) => refsToDelete.push(d.ref));
      planSnap.forEach((d) => refsToDelete.push(d.ref));
    }

    // Commit in chunks of 399 to respect Firestore's 500-op batch ceiling (+1 audit log in chunk 0)
    for (let i = 0; i < refsToDelete.length; i += 399) {
      const chunk = refsToDelete.slice(i, i + 399);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      if (i === 0) {
        appendAuditLogToBatch(
          batch,
          'worker_deleted',
          'workers',
          worker.uid,
          `Deleted worker ${worker.fullName} (${worker.employeeId}); cascade=${Boolean(options?.cascadeRecords)} (${deletedActivities} activities, ${deletedPlans} plans)`
        );
      }
      await batch.commit();
    }

    return { deletedActivities, deletedPlans };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createFieldWorkPlan(plan: FieldWorkPlan): Promise<void> {
  const path = `field_work_plans/${plan.id}`;
  const cleanDepartment = plan.department?.trim().slice(0, 80);
  const cleanTimeOut =
    plan.planTimeOut && /^\d{2}:\d{2}$/.test(plan.planTimeOut)
      ? plan.planTimeOut
      : undefined;
  try {
    const payload: Record<string, unknown> = {
      id: plan.id,
      workerId: plan.workerId,
      workerName: plan.workerName.trim().slice(0, 100),
      employeeId: plan.employeeId.trim().slice(0, 40),
      planDate: plan.planDate,
      planTime: plan.planTime,
      activity: plan.activity.trim().slice(0, 300),
      location: plan.location.trim().slice(0, 150),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanTimeOut) {
      payload.planTimeOut = cleanTimeOut;
    }
    if (cleanDepartment && cleanDepartment.length >= 2) {
      payload.department = cleanDepartment;
    }
    await setDoc(doc(db, 'field_work_plans', plan.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteFieldWorkPlan(planId: string): Promise<void> {
  const path = `field_work_plans/${planId}`;
  try {
    await deleteDoc(doc(db, 'field_work_plans', planId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateFieldWorkPlan(
  planId: string,
  updates: {
    planDate: string;
    planTime: string;
    planTimeOut?: string;
    activity: string;
    location: string;
  }
): Promise<void> {
  const path = `field_work_plans/${planId}`;
  try {
    const updatePayload: Record<string, unknown> = {
      planDate: updates.planDate,
      planTime: updates.planTime,
      activity: updates.activity.trim().slice(0, 300),
      location: updates.location.trim().slice(0, 150),
      updatedAt: serverTimestamp(),
    };
    if (updates.planTimeOut && /^\d{2}:\d{2}$/.test(updates.planTimeOut)) {
      updatePayload.planTimeOut = updates.planTimeOut;
    }
    await updateDoc(doc(db, 'field_work_plans', planId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
