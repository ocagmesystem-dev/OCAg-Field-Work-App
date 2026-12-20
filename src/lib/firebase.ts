import { initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  disableNetwork,
  doc,
  enableNetwork,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from 'virtual:firebase-config';
import {
  CITY_AGRICULTURIST_OFFICE,
  UNASSIGNED_OFFICE,
} from '../data/maasinBarangays';
import {
  ActivityPhoto,
  AdminAccessContext,
  AdminRole,
  AdminUser,
  DriveFolderSharingMode,
  DriveStorageConfig,
  FieldActivity,
  FieldWorkPlan,
  OfficeRecord,
  PendingFieldWorkPlan,
  QueuedFieldActivity,
  VerificationStatus,
  WorkerProfile,
  WorkerStatus,
} from '../types/fieldWork';
import {
  activateMainAccountDriveRelay,
  clearDriveAccessToken,
  deleteDriveFileIfAccessible,
  fetchDriveAccountEmail,
  getConnectedDriveEmail,
  getDriveAccessToken,
  GOOGLE_DRIVE_SCOPES,
  MainDriveNotConfiguredError,
  requestSeparateDriveAccountToken,
  setDriveAccessToken,
  setFirebaseIdTokenProvider,
  setupMainAccountDriveFolder,
  uploadFieldPhotoToDrive,
} from './googleDrive';

export const BOOTSTRAP_ADMIN_EMAIL = 'ocagmesystem@gmail.com';
const BOOTSTRAP_MAIN_ADMIN_EMAILS = new Set([
  BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
]);

export function isPrimaryMainAccountEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
}

function assertPrimaryMainAccount(actionLabel: string): void {
  if (!isPrimaryMainAccountEmail(auth.currentUser?.email)) {
    throw new Error(
      `Only the Primary Main Account (${BOOTSTRAP_ADMIN_EMAIL}) can ${actionLabel}.`
    );
  }
}

const SESSION_CACHE_KEY = 'oca_cached_session_v1';
const ACTIVITIES_CACHE_PREFIX = 'oca_cached_activities_v1_';
const PLANS_CACHE_PREFIX = 'oca_cached_plans_v1_';
const PLANS_QUEUE_PREFIX = 'oca_pending_plans_v1_';

export interface CachedSessionData {
  uid: string;
  email: string;
  displayName: string;
  isAdminUser: boolean;
  adminRole?: AdminRole | null;
  adminOffice?: string | null;
  adminOfficeId?: string | null;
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

function sanitizePlanAmount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const clamped = Math.min(50000, Math.max(0, value));
  return Math.round(clamped * 100) / 100;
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
    transportationMode?: string;
    transportationRate?: number;
    mealAllowance?: number;
  }
): void {
  try {
    const cleanMode = updates.transportationMode?.trim().slice(0, 60);
    const cleanRate = sanitizePlanAmount(updates.transportationRate);
    const cleanMeal = sanitizePlanAmount(updates.mealAllowance);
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
            ...(cleanMode && cleanMode.length >= 2
              ? { transportationMode: cleanMode }
              : {}),
            ...(cleanRate !== undefined ? { transportationRate: cleanRate } : {}),
            ...(cleanMeal !== undefined ? { mealAllowance: cleanMeal } : {}),
          }
        : p
    );
    localStorage.setItem(`${PLANS_QUEUE_PREFIX}${uid}`, JSON.stringify(updated));
  } catch {
    // Ignore
  }
}

export const FIRESTORE_DATABASE_ID =
  firebaseConfig.firestoreDatabaseId || '(default)';
export const FIRESTORE_RULES_CONSOLE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${
  FIRESTORE_DATABASE_ID === '(default)' ? '-default-' : FIRESTORE_DATABASE_ID
}/rules`;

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
      FIRESTORE_DATABASE_ID
    );
  } catch {
    return getFirestore(app, FIRESTORE_DATABASE_ID);
  }
})();
export const auth = getAuth(app);

setFirebaseIdTokenProvider(async (forceRefresh = false) => {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    if (!forceRefresh) {
      try {
        return await auth.currentUser.getIdToken(true);
      } catch {
        return null;
      }
    }
    return null;
  }
});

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
    code.includes('permission-denied-on-the-service') ||
    lower.includes('permission-denied-on-the-service') ||
    lower.includes('fetching auth token failed')
  ) {
    return 'Firebase Auth service permission was denied for this project API key. Check Token Service / Identity Toolkit API access and sign in again.';
  }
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

let firestoreNetworkState: boolean | null = null;
let firestoreNetworkQueue: Promise<void> = Promise.resolve();

export function setFirestoreNetworkEnabled(enabled: boolean): Promise<void> {
  const run = async () => {
    if (firestoreNetworkState === enabled) return;
    try {
      if (enabled) {
        await enableNetwork(db);
      } else {
        await disableNetwork(db);
      }
      firestoreNetworkState = enabled;
    } catch {
      // Ignore transient network toggle errors
    }
  };
  firestoreNetworkQueue = firestoreNetworkQueue.then(run, run);
  return firestoreNetworkQueue;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setFirestoreNetworkEnabled(false);
    return;
  }
  try {
    await auth.authStateReady();
    if (!auth.currentUser) {
      return;
    }
    await auth.currentUser.getIdToken(false);
    await setFirestoreNetworkEnabled(true);
    await withTimeout(
      getDocFromServer(doc(db, 'test', 'connection')),
      5000,
      'Firestore connection test'
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code).toLowerCase()
        : '';
    if (
      code.includes('permission-denied-on-the-service') ||
      msg.includes('permission-denied-on-the-service')
    ) {
      await setFirestoreNetworkEnabled(false);
      console.warn('Firestore operating in offline cache mode.');
    }
  }
}

export const PENDING_PORTAL_STORAGE_KEY = 'oca_pending_portal_v1';

// Normal app sign-in requests ONLY basic Google identity (never Google Drive scopes),
// so field workers never see Google Drive permission warnings.
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

function captureGoogleDriveCredential(
  result: Awaited<ReturnType<typeof signInWithPopup>> | null
): string | null {
  if (!result) return null;
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    const signedInEmail = (result.user?.email || '').trim().toLowerCase();
    if (signedInEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      setDriveAccessToken(credential.accessToken, result.user?.email || null);
      void result.user
        .getIdToken(false)
        .then((idToken) => fetchDriveAccountEmail(credential.accessToken!, idToken))
        .catch(() => undefined);
      return credential.accessToken;
    }
  }
  return null;
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code).toLowerCase()
      : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();

  if (
    code.includes('permission-denied-on-the-service') ||
    lower.includes('permission-denied-on-the-service')
  ) {
    return 'Google Cloud rejected Firebase Authentication (auth/permission-denied-on-the-service). Verify that Identity Toolkit API and Token Service API are enabled and allowed on this project API key.';
  }
  if (code.includes('popup-blocked')) {
    return 'Sign-in popup was blocked by your browser. Please allow popups for this site or open the app in a new tab.';
  }
  if (code.includes('popup-closed-by-user')) {
    return 'Google sign-in was closed before completing login. Click Sign In to try again.';
  }
  if (code.includes('cancelled-popup-request')) {
    return 'Sign-in request was replaced. Please wait a moment and click Sign In again.';
  }
  if (code.includes('unauthorized-domain')) {
    const host =
      typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Domain "${host}" is not authorized in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code.includes('network-request-failed')) {
    return 'Network error while contacting Google Sign-In. Check your internet connection and try again.';
  }
  if (code.includes('operation-not-allowed')) {
    return 'Google Sign-In provider is not enabled in Firebase Authentication.';
  }
  if (code.includes('operation-not-supported-in-this-environment')) {
    return 'Sign-in popup is not supported in this embedded browser view. Open the app in a new browser tab to sign in.';
  }
  return msg || 'Google sign-in was cancelled or blocked.';
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signInWithGoogleRedirect(
  targetPortal: 'worker' | 'admin'
): Promise<void> {
  try {
    sessionStorage.setItem(PENDING_PORTAL_STORAGE_KEY, targetPortal);
  } catch {
    // Ignore storage restriction
  }
  await signInWithRedirect(auth, googleProvider);
}

export async function consumeGoogleRedirectResult(): Promise<{
  signedIn: boolean;
  targetPortal: 'worker' | 'admin' | null;
}> {
  let targetPortal: 'worker' | 'admin' | null = null;
  try {
    const raw = sessionStorage.getItem(PENDING_PORTAL_STORAGE_KEY);
    if (raw === 'admin' || raw === 'worker') {
      targetPortal = raw;
    }
  } catch {
    // Ignore
  }

  const result = await getRedirectResult(auth);
  if (result?.user) {
    try {
      sessionStorage.removeItem(PENDING_PORTAL_STORAGE_KEY);
    } catch {
      // Ignore
    }
    return { signedIn: true, targetPortal };
  }
  return { signedIn: false, targetPortal: null };
}

export async function switchGoogleAccount() {
  clearDriveAccessToken();
  return signInWithPopup(auth, googleProvider);
}

export async function connectCurrentAccountDrive(): Promise<{
  accessToken: string;
  email: string | null;
  relayActive?: boolean;
  connectedAtIso?: string | null;
}> {
  const currentUser = auth.currentUser;
  const clientId =
    (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';
  if (clientId) {
    return requestSeparateDriveAccountToken(
      clientId,
      currentUser?.email || undefined
    );
  }

  const driveProvider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    driveProvider.addScope(scope);
  }
  if (currentUser?.email) {
    driveProvider.setCustomParameters({
      login_hint: currentUser.email,
      prompt: 'consent',
    });
  } else {
    driveProvider.setCustomParameters({ prompt: 'select_account' });
  }

  const result = currentUser
    ? await reauthenticateWithPopup(currentUser, driveProvider)
    : await signInWithPopup(auth, driveProvider);
  const accessToken = captureGoogleDriveCredential(result);
  if (!accessToken) {
    throw new Error(
      'Google Drive permission was not granted. Please allow Google Drive access when prompted.'
    );
  }
  const relay = await activateMainAccountDriveRelay(accessToken);
  return {
    accessToken,
    email: relay.email || result.user?.email || null,
    relayActive: relay.relayActive,
    connectedAtIso: relay.connectedAtIso,
  };
}

export async function connectSeparateGoogleDriveAccount(
  loginHint?: string
): Promise<{
  accessToken: string;
  email: string | null;
}> {
  const clientId =
    (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';
  if (!clientId) {
    throw new Error(
      `To connect Google Drive, use the main "Connect Google Drive" button (or sign in directly as ${BOOTSTRAP_ADMIN_EMAIL}).`
    );
  }
  return requestSeparateDriveAccountToken(clientId, loginHint);
}

export async function connectMainAccountDrive(): Promise<{
  accessToken: string;
  email: string | null;
  relayActive?: boolean;
  connectedAtIso?: string | null;
}> {
  const clientId =
    (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';
  if (clientId) {
    return requestSeparateDriveAccountToken(clientId, BOOTSTRAP_ADMIN_EMAIL);
  }
  const currentUser = auth.currentUser;
  if (
    currentUser?.email &&
    currentUser.email.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
  ) {
    return connectCurrentAccountDrive();
  }
  return connectSeparateGoogleDriveAccount(BOOTSTRAP_ADMIN_EMAIL);
}

export async function signOutUser() {
  clearDriveAccessToken();
  clearCachedSession();
  return signOut(auth);
}

async function ensureBootstrapMainAdminDocument(
  uid: string,
  cleanEmail: string,
  displayName?: string | null
): Promise<void> {
  if (!uid || !cleanEmail) return;
  try {
    const adminRef = doc(db, 'admins', uid);
    const snap = await withTimeout(getDoc(adminRef), 5000, 'Main admin doc check');
    const resolvedName = (
      displayName?.trim() ||
      (cleanEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
        ? 'OCAg System Administrator'
        : cleanEmail)
    ).slice(0, 100);
    if (!snap.exists()) {
      await withTimeout(
        setDoc(adminRef, {
          uid,
          email: cleanEmail.slice(0, 150),
          name: resolvedName,
          role: 'main',
          createdAt: serverTimestamp(),
        }),
        5000,
        'Main admin doc create'
      );
    } else {
      const existing = snap.data() as Partial<AdminUser>;
      if (existing.role !== 'main' || existing.email?.toLowerCase() !== cleanEmail) {
        await withTimeout(
          updateDoc(adminRef, {
            email: cleanEmail.slice(0, 150),
            name: resolvedName,
            role: 'main',
          }),
          5000,
          'Main admin doc update'
        );
      }
    }
  } catch {
    // Non-fatal if offline or rules temporarily unavailable
  }
}

export async function resolveAdminAccess(
  uid: string,
  email?: string | null,
  displayName?: string | null
): Promise<AdminAccessContext> {
  const normalizedEmail = (email || '').trim().toLowerCase();
  if (normalizedEmail && BOOTSTRAP_MAIN_ADMIN_EMAILS.has(normalizedEmail)) {
    if (uid && (typeof navigator === 'undefined' || navigator.onLine)) {
      await ensureBootstrapMainAdminDocument(uid, normalizedEmail, displayName);
    }
    return {
      isAdmin: true,
      role: 'main',
      assignedOffice: null,
      officeId: null,
    };
  }
  if (!uid) {
    return {
      isAdmin: false,
      role: null,
      assignedOffice: null,
      officeId: null,
    };
  }

  const docRef = doc(db, 'admins', uid);
  const mapAdminDoc = (data: AdminUser): AdminAccessContext => {
    if (data.role === 'office_admin' && data.assignedOffice) {
      return {
        isAdmin: true,
        role: 'office_admin',
        assignedOffice: data.assignedOffice,
        officeId: data.officeId || null,
      };
    }
    return {
      isAdmin: true,
      role: 'main',
      assignedOffice: null,
      officeId: null,
    };
  };

  try {
    let snap = await withTimeout(getDoc(docRef), 7000, 'Admin access check');
    if (!snap.exists() && snap.metadata.fromCache && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        snap = await withTimeout(getDocFromServer(docRef), 5000, 'Admin server check');
      } catch {
        // Proceed with office email check or cache fallback
      }
    }
    if (snap.exists()) {
      return mapAdminDoc(snap.data() as AdminUser);
    }

    // Check if the user's email has been pre-designated for an Office by the Main Admin
    const cleanEmail = email?.trim().toLowerCase() || '';
    if (cleanEmail) {
      const officeSnap = await withTimeout(
        getDocs(
          query(collection(db, 'offices'), where('adminEmail', '==', cleanEmail), limit(1))
        ),
        7000,
        'Office admin check'
      );
      if (!officeSnap.empty) {
        const officeDoc = officeSnap.docs[0].data() as OfficeRecord;
        const batch = writeBatch(db);
        batch.set(docRef, {
          uid,
          email: cleanEmail.slice(0, 150),
          name: (displayName?.trim() || officeDoc.adminName || cleanEmail).slice(0, 100),
          role: 'office_admin',
          assignedOffice: officeDoc.name,
          officeId: officeDoc.id,
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'offices', officeDoc.id), {
          adminUid: uid,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        return {
          isAdmin: true,
          role: 'office_admin',
          assignedOffice: officeDoc.name,
          officeId: officeDoc.id,
        };
      }
    }

    return {
      isAdmin: false,
      role: null,
      assignedOffice: null,
      officeId: null,
    };
  } catch (error) {
    try {
      const cachedSnap = await getDocFromCache(docRef);
      if (cachedSnap.exists()) {
        return mapAdminDoc(cachedSnap.data() as AdminUser);
      }
    } catch {
      // Ignore cache miss
    }
    const cachedSession = loadCachedSession();
    if (cachedSession && cachedSession.uid === uid && cachedSession.isAdminUser) {
      return {
        isAdmin: true,
        role: cachedSession.adminRole || 'main',
        assignedOffice: cachedSession.adminOffice || null,
        officeId: cachedSession.adminOfficeId || null,
      };
    }
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      msg.includes('offline') ||
      msg.includes('unavailable')
    ) {
      return {
        isAdmin: false,
        role: null,
        assignedOffice: null,
        officeId: null,
      };
    }
    console.warn('Admin check fallback:', error);
    return {
      isAdmin: false,
      role: null,
      assignedOffice: null,
      officeId: null,
    };
  }
}

export async function checkIsAdmin(
  uid: string,
  email?: string | null
): Promise<boolean> {
  const ctx = await resolveAdminAccess(uid, email);
  return ctx.isAdmin;
}

async function relinkLegacyWorkerRecords(
  newUid: string,
  legacyUid: string
): Promise<void> {
  if (!legacyUid || legacyUid === newUid) return;
  try {
    const [actSnap, planSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'field_activities'), where('workerId', '==', legacyUid), limit(200))
      ),
      getDocs(
        query(collection(db, 'field_work_plans'), where('workerId', '==', legacyUid), limit(200))
      ),
    ]);
    const refsToRelink = [...actSnap.docs.map((d) => d.ref), ...planSnap.docs.map((d) => d.ref)];
    for (let i = 0; i < refsToRelink.length; i += 400) {
      const chunk = refsToRelink.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.update(ref, {
          workerId: newUid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    console.warn('Legacy record relink skipped:', err);
  }
}

export async function fetchMyWorkerProfile(
  uid: string,
  email?: string | null
): Promise<WorkerProfile | null> {
  const path = `workers/${uid}`;
  const docRef = doc(db, 'workers', uid);
  try {
    let snap = await withTimeout(getDoc(docRef), 7000, 'Worker profile lookup');
    if (!snap.exists() && snap.metadata.fromCache && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        snap = await withTimeout(getDocFromServer(docRef), 5000, 'Worker server lookup');
      } catch {
        // Fall through
      }
    }
    if (snap.exists()) {
      const existingProfile = snap.data() as WorkerProfile;
      if (existingProfile.legacyUid && (typeof navigator === 'undefined' || navigator.onLine)) {
        void relinkLegacyWorkerRecords(uid, existingProfile.legacyUid);
      }
      return existingProfile;
    }

    // Check if an imported backup profile exists under a legacy UID for this verified email
    const cleanEmail = email?.trim().toLowerCase() || '';
    if (cleanEmail && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        const legacySnap = await withTimeout(
          getDocs(
            query(collection(db, 'workers'), where('email', '==', cleanEmail), limit(1))
          ),
          6000,
          'Imported worker lookup'
        );
        if (!legacySnap.empty) {
          const legacyDoc = legacySnap.docs[0];
          const legacyData = legacyDoc.data() as WorkerProfile;
          const legacyUid = legacyDoc.id;
          if (legacyUid !== uid) {
            const migratedPayload: Record<string, unknown> = {
              uid,
              email: cleanEmail.slice(0, 150),
              fullName: legacyData.fullName.trim().slice(0, 100),
              employeeId: legacyData.employeeId.trim().slice(0, 40),
              designation: legacyData.designation.trim().slice(0, 80),
              department: legacyData.department.trim().slice(0, 80),
              contactNumber: legacyData.contactNumber.trim().slice(0, 25),
              assignedZone: legacyData.assignedZone.trim().slice(0, 250),
              status: legacyData.status,
              legacyUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (legacyData.profilePhotoData) {
              migratedPayload.profilePhotoData = legacyData.profilePhotoData;
            }
            const batch = writeBatch(db);
            batch.set(docRef, migratedPayload);
            batch.delete(legacyDoc.ref);
            await batch.commit();

            await relinkLegacyWorkerRecords(uid, legacyUid);

            return {
              ...legacyData,
              uid,
              email: cleanEmail,
              legacyUid,
            };
          }
        }
      } catch (claimErr) {
        console.warn('Imported worker profile claim skipped:', claimErr);
      }
    }

    return null;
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
  adminRole?: AdminRole | null;
  adminOffice?: string | null;
  existingProfile?: WorkerProfile | null;
}): Promise<WorkerProfile> {
  const path = `workers/${input.uid}`;
  const cleanName = input.fullName.trim().slice(0, 100);
  const cleanEmpId = input.employeeId.trim().slice(0, 40);
  const cleanDesignation = input.designation.trim().slice(0, 80);
  const requestedDepartment = input.department.trim().slice(0, 80);
  const isLockedOfficeAdmin =
    Boolean(input.isAdminUser) &&
    input.adminRole === 'office_admin' &&
    Boolean(input.adminOffice);
  const cleanDepartment = isLockedOfficeAdmin
    ? input.adminOffice!.trim().slice(0, 80)
    : input.existingProfile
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
      email: input.email.trim().toLowerCase().slice(0, 150),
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

const DRIVE_STORAGE_SETTING_REF = () => doc(db, 'app_settings', 'drive_storage');
const DRIVE_STORAGE_CACHE_KEY = 'oca_main_drive_config_v1';

export function loadCachedMainDriveStorageConfig(): DriveStorageConfig | null {
  try {
    const raw = localStorage.getItem(DRIVE_STORAGE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DriveStorageConfig;
    return parsed?.folderId ? parsed : null;
  } catch {
    return null;
  }
}

function saveCachedMainDriveStorageConfig(cfg: DriveStorageConfig | null): void {
  try {
    if (cfg?.folderId) {
      localStorage.setItem(DRIVE_STORAGE_CACHE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchMainDriveStorageConfig(): Promise<DriveStorageConfig | null> {
  const path = 'app_settings/drive_storage';
  const docRef = DRIVE_STORAGE_SETTING_REF();
  try {
    const snap = await withTimeout(
      getDoc(docRef),
      7000,
      'Main Drive storage settings lookup'
    );
    const data = snap.exists() ? (snap.data() as DriveStorageConfig) : null;
    if (data) {
      saveCachedMainDriveStorageConfig(data);
    }
    return data;
  } catch (error) {
    try {
      const cached = await getDocFromCache(docRef);
      if (cached.exists()) {
        const data = cached.data() as DriveStorageConfig;
        saveCachedMainDriveStorageConfig(data);
        return data;
      }
    } catch {
      // Ignore cache miss
    }
    const localCached = loadCachedMainDriveStorageConfig();
    if (localCached) {
      return localCached;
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

export function subscribeMainDriveStorageConfig(
  onUpdate: (config: DriveStorageConfig | null) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    DRIVE_STORAGE_SETTING_REF(),
    (snap) => {
      const data = snap.exists() ? (snap.data() as DriveStorageConfig) : null;
      if (data) {
        saveCachedMainDriveStorageConfig(data);
      }
      onUpdate(data);
    },
    (err) => {
      if (onError) {
        onError(err);
      }
    }
  );
}

export async function adminSaveMainDriveStorageConfig(input: {
  ownerEmail: string;
  folderId: string;
  folderName: string;
  folderUrl: string;
  sharingMode: DriveFolderSharingMode;
}): Promise<DriveStorageConfig> {
  const path = 'app_settings/drive_storage';
  assertPrimaryMainAccount('configure central Google Drive storage');
  const actorUid = auth.currentUser?.uid;
  const actorEmail = auth.currentUser?.email?.trim().toLowerCase();
  if (!actorUid || !actorEmail) {
    throw new Error(`Sign in as the Primary Main Account (${BOOTSTRAP_ADMIN_EMAIL}) to save Google Drive storage settings.`);
  }

  const cleanOwnerEmail = input.ownerEmail.trim().toLowerCase().slice(0, 150);
  const cleanFolderId = input.folderId.trim().slice(0, 128);
  const cleanFolderName = input.folderName.trim().slice(0, 150);
  const cleanFolderUrl = input.folderUrl.trim().slice(0, 500);

  const payload = {
    id: 'drive_storage' as const,
    ownerEmail: cleanOwnerEmail,
    folderId: cleanFolderId,
    folderName: cleanFolderName,
    folderUrl: cleanFolderUrl,
    sharingMode: input.sharingMode,
    updatedByUid: actorUid,
    updatedByEmail: actorEmail.slice(0, 150),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(DRIVE_STORAGE_SETTING_REF(), payload);
    appendAuditLogToBatch(
      batch,
      'drive_storage_configured',
      'app_settings',
      'drive_storage',
      `Configured Main Account Google Drive central folder "${cleanFolderName}" (${cleanFolderId}) owned by ${cleanOwnerEmail} (sharing=${input.sharingMode})`
    );
    await batch.commit();
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface FieldActivityUploadOutcome {
  recordSaved: boolean;
  photoUploaded: boolean;
  driveFields?: {
    hasPhoto: true;
    photoStorage: 'google_drive';
    driveFolderId?: string;
    driveFileId: string;
    driveFilePath: string;
    driveWebViewLink: string;
    driveImageUrl: string;
  };
}

/**
 * After a phone comes back online, the cached Firebase ID token can be expired or carry stale
 * claims (e.g. email_verified), and Firestore may attach it to the first write before a refresh.
 * Force a token refresh and re-enable the Firestore network before any queued write.
 */
async function ensureFreshAuthForWrite(force = false): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    // Only hit the network when the token is stale (>40 min) or a retry demands it.
    let stale = force;
    if (!stale) {
      const tr = await withTimeout(user.getIdTokenResult(false), 5000, 'Auth token check');
      stale = Date.now() - Date.parse(tr.issuedAtTime) > 40 * 60 * 1000;
    }
    if (stale) {
      await withTimeout(user.getIdToken(true), 8000, 'Auth token refresh');
    }
  } catch {
    // Keep going; the write will surface a clear error if the token is truly unusable
  }
  try {
    await setFirestoreNetworkEnabled(true);
  } catch {
    // Ignore network toggle errors
  }
}

async function readWorkerProfileAuthoritative(uid: string): Promise<WorkerProfile | null> {
  const ref = doc(db, 'workers', uid);
  try {
    const snap = await withTimeout(getDocFromServer(ref), 7000, 'Worker profile server lookup');
    if (snap.exists()) return snap.data() as WorkerProfile;
    return null;
  } catch {
    try {
      const snap = await withTimeout(getDoc(ref), 5000, 'Worker profile lookup');
      return snap.exists() ? (snap.data() as WorkerProfile) : null;
    } catch {
      return null;
    }
  }
}

/** Local mirror of firestore.rules isValidFieldActivity(); returns the clauses that fail. */
function findFieldActivityRuleViolations(d: Record<string, unknown>): string[] {
  const bad: string[] = [];
  const allowed = new Set([
    'id','workerId','workerName','employeeId','department','barangay','activityType','description',
    'activityDate','timeLogged','latitude','longitude','gpsAccuracy','gpsSource','photoId','hasPhoto',
    'photoStorage','driveFolderId','driveFileId','driveFilePath','driveWebViewLink','driveImageUrl',
    'transportationMode','transportationRate','mealAllowance','verificationStatus','adminNotes',
    'createdAt','updatedAt',
  ]);
  const required = [
    'id','workerId','workerName','employeeId','barangay','activityType','description','activityDate',
    'timeLogged','latitude','longitude','gpsAccuracy','gpsSource','photoId','hasPhoto','photoStorage',
    'verificationStatus','adminNotes','createdAt','updatedAt',
  ];
  for (const k of required) if (!(k in d)) bad.push(`missing field ${k}`);
  for (const k of Object.keys(d)) if (!allowed.has(k)) bad.push(`unexpected field ${k}`);
  const str = (k: string, min: number, max: number) => {
    const v = d[k];
    if (typeof v !== 'string' || v.length < min || v.length > max) {
      bad.push(`${k} invalid (${typeof v === 'string' ? `length ${v.length}` : typeof v})`);
    }
  };
  const num = (k: string, min: number, max: number) => {
    const v = d[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      bad.push(`${k} invalid (${String(v)})`);
    }
  };
  const idRe = /^[a-zA-Z0-9_\-]+$/;
  for (const k of ['id', 'workerId', 'photoId']) {
    const v = d[k];
    if (typeof v !== 'string' || v.length < 1 || v.length > 128 || !idRe.test(v)) {
      bad.push(`${k} is not a valid id (${String(v)})`);
    }
  }
  str('workerName', 2, 100);
  str('employeeId', 2, 40);
  if ('department' in d) str('department', 2, 80);
  str('barangay', 2, 60);
  str('activityType', 2, 60);
  str('description', 1, 1000);
  if (typeof d.activityDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.activityDate)) {
    bad.push(`activityDate invalid (${String(d.activityDate)})`);
  }
  if (typeof d.timeLogged !== 'string' || !/^\d{2}:\d{2}$/.test(d.timeLogged)) {
    bad.push(`timeLogged invalid (${String(d.timeLogged)})`);
  }
  num('latitude', -90, 90);
  num('longitude', -180, 180);
  num('gpsAccuracy', 0, 50000);
  if (d.gpsSource !== 'gps' && d.gpsSource !== 'approximate') bad.push(`gpsSource invalid (${String(d.gpsSource)})`);
  if (d.hasPhoto !== false) bad.push('hasPhoto must be false');
  if (d.photoStorage !== 'pending_drive') bad.push('photoStorage must be pending_drive');
  if ('transportationMode' in d) str('transportationMode', 2, 60);
  if ('transportationRate' in d) num('transportationRate', 0, 50000);
  if ('mealAllowance' in d) num('mealAllowance', 0, 50000);
  if (d.verificationStatus !== 'submitted') bad.push('verificationStatus must be submitted');
  if (d.adminNotes !== '') bad.push('adminNotes must be empty');
  return bad;
}

export async function uploadFieldActivityWithPhoto(
  activity: QueuedFieldActivity,
  preloadedDriveConfig?: DriveStorageConfig | null,
  options?: { skipDriveUpload?: boolean }
): Promise<FieldActivityUploadOutcome> {
  const liveUser = auth.currentUser;
  if (!liveUser) {
    throw new Error('Sign in to your account before saving field activities.');
  }
  const liveUid = liveUser.uid;
  const activityRef = doc(db, 'field_activities', activity.id);

  // Refresh the auth token first (fixes stale token / stale email_verified claim after reconnect),
  // then fetch the worker profile from the SERVER so workerName, employeeId, and department
  // match firestore.rules identityMatches() verbatim (a cached profile can be outdated after
  // an admin approves the account or changes the office).
  await ensureFreshAuthForWrite();
  let liveWorker: WorkerProfile | null = await readWorkerProfileAuthoritative(liveUid);

  const effectiveWorkerName = (
    liveWorker?.fullName && liveWorker.fullName.length >= 2
      ? liveWorker.fullName
      : activity.workerName.trim()
  ).slice(0, 100);
  const effectiveEmployeeId = (
    liveWorker?.employeeId && liveWorker.employeeId.length >= 2
      ? liveWorker.employeeId
      : activity.employeeId.trim()
  ).slice(0, 40);
  const effectiveDepartment = liveWorker
    ? liveWorker.department
    : activity.department?.trim().slice(0, 80);

  const safeBarangay = (activity.barangay.trim() || 'Maasin City').slice(0, 60);
  const safeActivityType = (activity.activityType.trim() || 'Field Activity').slice(
    0,
    60
  );
  const safeDescription = (activity.description.trim() || safeActivityType).slice(
    0,
    1000
  );
  const safeActivityDate = /^\d{4}-\d{2}-\d{2}$/.test(activity.activityDate)
    ? activity.activityDate
    : new Date().toISOString().slice(0, 10);
  const safeTimeLogged = /^\d{2}:\d{2}$/.test(activity.timeLogged)
    ? activity.timeLogged
    : '00:00';
  const safeLat = Number.isFinite(activity.latitude)
    ? Math.max(-90, Math.min(90, Number(activity.latitude.toFixed(6))))
    : 0;
  const safeLng = Number.isFinite(activity.longitude)
    ? Math.max(-180, Math.min(180, Number(activity.longitude.toFixed(6))))
    : 0;
  const safeAccuracy = Number.isFinite(activity.gpsAccuracy)
    ? Math.max(0, Math.min(50000, Math.round(activity.gpsAccuracy)))
    : 0;

  // PHASE 1: Confirm or create field_activities/{id} on the Firestore SERVER FIRST.
  // NEVER trigger Google Drive upload if the activity record is not safely written in Firestore!
  let existingActivity: Partial<FieldActivity> | null = null;
  try {
    const serverSnap = await withTimeout(
      getDocFromServer(activityRef),
      10000,
      'Field activity lookup'
    );
    if (serverSnap.exists()) {
      existingActivity = serverSnap.data() as FieldActivity;
    }
  } catch (lookupErr) {
    const lookupCode =
      typeof lookupErr === 'object' && lookupErr !== null && 'code' in lookupErr
        ? String((lookupErr as { code?: unknown }).code || '').toLowerCase()
        : '';
    // Only proceed to setDoc if lookup returned permission-denied (non-existent doc under
    // `resource != null` rule) or not-found. If offline/unavailable, abort before touching Drive.
    if (
      lookupCode.includes('unavailable') ||
      lookupCode.includes('deadline-exceeded') ||
      (lookupErr instanceof Error && lookupErr.message.toLowerCase().includes('timed out'))
    ) {
      throw new Error(
        'Cannot reach Firestore to save this activity record yet. Photo upload to Google Drive was skipped.'
      );
    }
  }

  if (existingActivity) {
    if (existingActivity.workerId && existingActivity.workerId !== liveUid) {
      throw new Error(
        'This activity ID belongs to a different user. Photo upload to Google Drive was skipped.'
      );
    }
    // Idempotency: if record AND Google Drive photo link are already saved, we are completely done.
    if (
      existingActivity.photoStorage === 'google_drive' &&
      Boolean(existingActivity.driveFileId)
    ) {
      return {
        recordSaved: true,
        photoUploaded: true,
        driveFields: {
          hasPhoto: true,
          photoStorage: 'google_drive',
          ...(existingActivity.driveFolderId
            ? { driveFolderId: existingActivity.driveFolderId }
            : {}),
          driveFileId: existingActivity.driveFileId as string,
          driveFilePath:
            existingActivity.driveFilePath ||
            `OCA Fieldwork Photos/${activity.id}.jpg`,
          driveWebViewLink:
            existingActivity.driveWebViewLink ||
            `https://drive.google.com/file/d/${existingActivity.driveFileId}/view`,
          driveImageUrl:
            existingActivity.driveImageUrl ||
            `https://drive.google.com/thumbnail?id=${existingActivity.driveFileId}&sz=w1600`,
        },
      };
    }
  } else {
    const pendingPayload: Record<string, unknown> = {
      id: activity.id,
      workerId: liveUid,
      workerName: effectiveWorkerName,
      employeeId: effectiveEmployeeId,
      barangay: safeBarangay,
      activityType: safeActivityType,
      description: safeDescription,
      activityDate: safeActivityDate,
      timeLogged: safeTimeLogged,
      latitude: safeLat,
      longitude: safeLng,
      gpsAccuracy: safeAccuracy,
      gpsSource: activity.gpsSource === 'gps' ? 'gps' : 'approximate',
      photoId: activity.photoId,
      hasPhoto: false,
      photoStorage: 'pending_drive',
      verificationStatus: 'submitted',
      adminNotes: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (
      effectiveDepartment &&
      effectiveDepartment.length >= 2 &&
      effectiveDepartment.length <= 80
    ) {
      pendingPayload.department = effectiveDepartment;
    }
    const cleanTransportMode = activity.transportationMode?.trim().toUpperCase().slice(0, 60);
    const cleanTransportRate = sanitizePlanAmount(activity.transportationRate);
    const cleanMealAllowance = sanitizePlanAmount(activity.mealAllowance);
    if (cleanTransportMode && cleanTransportMode.length >= 2) {
      pendingPayload.transportationMode = cleanTransportMode;
    }
    if (cleanTransportRate !== undefined) {
      pendingPayload.transportationRate = cleanTransportRate;
    }
    if (cleanMealAllowance !== undefined) {
      pendingPayload.mealAllowance = cleanMealAllowance;
    }

    try {
      try {
        await withTimeout(
          setDoc(activityRef, pendingPayload),
          12000,
          'Saving field activity record'
        );
      } catch (firstErr) {
        const firstCode =
          typeof firstErr === 'object' && firstErr !== null && 'code' in firstErr
            ? String((firstErr as { code?: unknown }).code || '').toLowerCase()
            : '';
        const firstMsg = firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
        const wasDenied =
          firstCode.includes('permission-denied') ||
          firstMsg.includes('missing or insufficient permissions');
        if (!wasDenied) throw firstErr;
        // One automatic retry: force-refresh the token (fresh claims) and re-read the worker
        // profile from the server, then rebuild the identity fields the rules compare against.
        console.warn('field_activities create denied; retrying with fresh token + server profile');
        await ensureFreshAuthForWrite(true);
        const retryWorker = await readWorkerProfileAuthoritative(liveUid);
        if (retryWorker) {
          liveWorker = retryWorker;
          pendingPayload.workerName = retryWorker.fullName.slice(0, 100);
          pendingPayload.employeeId = retryWorker.employeeId.slice(0, 40);
          if (retryWorker.department && retryWorker.department.length >= 2) {
            pendingPayload.department = retryWorker.department.slice(0, 80);
          } else {
            delete pendingPayload.department;
          }
        }
        await withTimeout(
          setDoc(activityRef, pendingPayload),
          12000,
          'Saving field activity record (retry)'
        );
      }
      // Confirm the document is genuinely committed on the Firestore server (not only local cache)
      // before allowing any Google Drive upload to run.
      const verifySnap = await withTimeout(
        getDocFromServer(activityRef),
        10000,
        'Verifying field activity record'
      );
      if (!verifySnap.exists()) {
        throw new Error(
          'Field activity record was not confirmed in Firestore. Photo upload to Google Drive was skipped.'
        );
      }
    } catch (error) {
      const errCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '').toLowerCase()
          : '';
      const errMsg = error instanceof Error ? error.message.toLowerCase() : '';
      const isPermissionDenied =
        errCode.includes('permission-denied') ||
        errMsg.includes('missing or insufficient permissions');

      if (isPermissionDenied) {
        const diagParts: string[] = [];
        if (!liveUser.emailVerified) diagParts.push('email not verified');
        if (!liveWorker) {
          diagParts.push(`no workers/${liveUid} profile in ${FIRESTORE_DATABASE_ID}`);
        } else {
          if (liveWorker.status !== 'approved') {
            diagParts.push(
              `worker status is "${liveWorker.status}" (must be "approved")`
            );
          }
          if (liveWorker.fullName.length < 2) diagParts.push('fullName too short');
          if (liveWorker.employeeId.length < 2) diagParts.push('employeeId too short');
          if (liveWorker.department && liveWorker.department.length < 2) {
            diagParts.push('department invalid');
          }
        }
        try {
          const tokenResult = await liveUser.getIdTokenResult(false);
          if (tokenResult.claims.email_verified !== true) {
            diagParts.push('sign-in token says email_verified=false (sign out and sign in again)');
          }
        } catch {
          diagParts.push('could not read sign-in token');
        }
        if (liveWorker) {
          const sentDept = String(pendingPayload.department ?? '');
          if (sentDept && sentDept !== liveWorker.department) {
            diagParts.push('office on record does not match your profile');
          }
        }
        // Local mirror of the rules' field validation
        const violations = findFieldActivityRuleViolations(pendingPayload);
        if (violations.length > 0) {
          diagParts.push(`record fields: ${violations.slice(0, 4).join(', ')}`);
        }
        // Compare identity values the rules check against the server worker profile
        let serverWorkerNote = 'worker: not readable';
        try {
          const ws = await withTimeout(
            getDocFromServer(doc(db, 'workers', liveUid)),
            6000,
            'Worker re-check'
          );
          if (ws.exists()) {
            const w = ws.data() as WorkerProfile;
            serverWorkerNote =
              `worker status=${w.status}, ` +
              `name=${pendingPayload.workerName === w.fullName ? 'match' : 'MISMATCH'}, ` +
              `empId=${pendingPayload.employeeId === w.employeeId ? 'match' : 'MISMATCH'}, ` +
              `dept=${(pendingPayload.department ?? '') === w.department ? 'match' : 'MISMATCH'}`;
          } else {
            serverWorkerNote = `worker doc workers/${liveUid} not found on server`;
          }
        } catch (wErr) {
          const c = (wErr as { code?: string })?.code || (wErr as Error)?.message || 'error';
          serverWorkerNote = `worker re-check failed (${c})`;
        }
        // Does the activity doc already exist on the server? (then create is evaluated as update)
        let existsNote = 'activity doc: unknown';
        try {
          const as = await withTimeout(getDocFromServer(activityRef), 6000, 'Activity re-check');
          existsNote = as.exists() ? 'activity doc ALREADY EXISTS on server' : 'activity doc does not exist yet';
        } catch (aErr) {
          const c = (aErr as { code?: string })?.code || 'error';
          existsNote = `activity doc read ${c}`;
        }
        diagParts.push(serverWorkerNote);
        diagParts.push(existsNote);
        diagParts.push(`raw=${errCode || errMsg.slice(0, 60)}`);
        diagParts.push(
          `writing to project=${firebaseConfig.projectId}, database=${FIRESTORE_DATABASE_ID}`
        );
        if (diagParts.length > 0) {
          throw new Error(
            `Firestore denied saving this activity (${diagParts.join('; ')}). Photo was NOT uploaded to Google Drive.`
          );
        }
      }
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `field_activities/${activity.id}`
      );
    }
  }

  // Record is now safely saved in Firestore! If Drive isn't ready yet, stop here and keep photo queued.
  if (options?.skipDriveUpload) {
    return { recordSaved: true, photoUploaded: false };
  }

  // PHASE 2: Resolve central Drive folder config and upload photo into the employee's distinct folder.
  let mainDriveConfig = preloadedDriveConfig?.folderId
    ? preloadedDriveConfig
    : await fetchMainDriveStorageConfig();

  if (!mainDriveConfig?.folderId) {
    const currentEmail = liveUser.email?.trim().toLowerCase() || '';
    const connectedDriveEmail = (getConnectedDriveEmail() || '').trim().toLowerCase();
    const isMainConnected =
      Boolean(getDriveAccessToken()) &&
      currentEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
      (!connectedDriveEmail || connectedDriveEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase());

    if (isMainConnected) {
      const initialized = await setupMainAccountDriveFolder({
        expectedMainEmail: BOOTSTRAP_ADMIN_EMAIL,
        sharingMode: 'anyone_writer',
      });
      mainDriveConfig = await adminSaveMainDriveStorageConfig({
        ownerEmail: initialized.ownerEmail,
        folderId: initialized.folderId,
        folderName: initialized.folderName,
        folderUrl: initialized.folderUrl,
        sharingMode: 'anyone_writer',
      });
    } else {
      throw new MainDriveNotConfiguredError(
        `Record saved in Field Activities, but Main Account Google Drive (${BOOTSTRAP_ADMIN_EMAIL}) is not initialized yet.`
      );
    }
  }

  const driveResult = await uploadFieldPhotoToDrive(
    {
      ...activity,
      workerId: liveUid,
      workerName: effectiveWorkerName,
      employeeId: effectiveEmployeeId,
      department: effectiveDepartment,
    },
    mainDriveConfig
  );

  // PHASE 3: Attach the Google Drive photo links onto the already-created field_activities document.
  const safeWebViewLink =
    driveResult.driveWebViewLink &&
    driveResult.driveWebViewLink.startsWith('https://drive.google.com/')
      ? driveResult.driveWebViewLink.slice(0, 500)
      : `https://drive.google.com/file/d/${driveResult.driveFileId}/view`;
  const safeImageUrl =
    driveResult.driveImageUrl &&
    /^https:\/\/(drive\.google\.com|lh3\.googleusercontent\.com)\//.test(
      driveResult.driveImageUrl
    )
      ? driveResult.driveImageUrl.slice(0, 500)
      : `https://drive.google.com/thumbnail?id=${driveResult.driveFileId}&sz=w1600`;
  const safeFilePath = (
    driveResult.driveFilePath || `OCA Fieldwork Photos/${activity.id}.jpg`
  ).slice(0, 300);

  const driveFields: NonNullable<FieldActivityUploadOutcome['driveFields']> = {
    hasPhoto: true,
    photoStorage: 'google_drive',
    driveFileId: driveResult.driveFileId,
    driveFilePath: safeFilePath,
    driveWebViewLink: safeWebViewLink,
    driveImageUrl: safeImageUrl,
    ...(driveResult.driveFolderId &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(driveResult.driveFolderId)
      ? { driveFolderId: driveResult.driveFolderId }
      : {}),
  };

  if (
    !driveResult.driveFileId ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(driveResult.driveFileId)
  ) {
    throw new Error(
      'Google Drive upload did not return a valid file ID to link in Firebase.'
    );
  }

  // If the server already committed and verified the Drive link on Firestore atomically,
  // skip the redundant client updateDoc round-trip!
  if (driveResult.firestoreLinked === true) {
    return { recordSaved: true, photoUploaded: true, driveFields };
  }

  const driveAttachPayload: Record<string, unknown> = {
    ...driveFields,
    updatedAt: serverTimestamp(),
  };

  try {
    await withTimeout(
      updateDoc(activityRef, driveAttachPayload),
      25000,
      'Linking Google Drive photo to field activity'
    );
    const verifiedSnap = await withTimeout(
      getDocFromServer(activityRef),
      10000,
      'Confirming photo link in Firestore'
    );
    const verifiedData = verifiedSnap.exists()
      ? (verifiedSnap.data() as FieldActivity)
      : null;
    if (
      !verifiedData ||
      verifiedData.photoStorage !== 'google_drive' ||
      !verifiedData.driveFileId ||
      !verifiedData.driveWebViewLink
    ) {
      throw new Error(
        'Firestore did not confirm the Google Drive photo link on this record.'
      );
    }
  } catch (error) {
    const serverNote = driveResult.firestoreLinkError
      ? ` (Server link: ${driveResult.firestoreLinkError})`
      : '';
    try {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `field_activities/${activity.id}`
      );
    } catch (wrappedErr) {
      const baseMsg =
        wrappedErr instanceof Error
          ? wrappedErr.message
          : 'Failed to link Google Drive photo in Firestore.';
      throw new Error(
        `Photo reached Google Drive, but linking to Field Activities failed: ${baseMsg}${serverNote}`
      );
    }
  }

  return { recordSaved: true, photoUploaded: true, driveFields };
}

export async function refreshWorkerActivitiesFromServer(
  workerId: string
): Promise<FieldActivity[]> {
  const q = query(
    collection(db, 'field_activities'),
    where('workerId', '==', workerId),
    limit(200)
  );
  const snap = await withTimeout(
    getDocsFromServer(q),
    12000,
    'Refreshing field activities from Firestore'
  );
  const list = snap.docs.map((d) => d.data() as FieldActivity);
  list.sort((a, b) =>
    `${b.activityDate} ${b.timeLogged}`.localeCompare(
      `${a.activityDate} ${a.timeLogged}`
    )
  );
  saveCachedWorkerActivities(workerId, list);
  return list;
}

export async function linkExistingDrivePhotoToActivity(
  activity: FieldActivity,
  driveFileId: string
): Promise<NonNullable<FieldActivityUploadOutcome['driveFields']>> {
  const cleanId = driveFileId.trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(cleanId)) {
    throw new Error('Please enter a valid Google Drive photo link or file ID.');
  }
  const employeeSegment =
    activity.workerName && activity.employeeId
      ? `${activity.workerName} (${activity.employeeId})`
      : activity.workerName || 'Field Employee';
  const safeFilePath = `OCA Fieldwork Photos/${employeeSegment}/${activity.id}.jpg`.slice(
    0,
    300
  );
  const driveFields: NonNullable<FieldActivityUploadOutcome['driveFields']> = {
    hasPhoto: true,
    photoStorage: 'google_drive',
    driveFileId: cleanId,
    driveFilePath: safeFilePath,
    driveWebViewLink: `https://drive.google.com/file/d/${cleanId}/view`,
    driveImageUrl: `https://drive.google.com/thumbnail?id=${cleanId}&sz=w1600`,
  };
  const path = `field_activities/${activity.id}`;
  try {
    await withTimeout(
      updateDoc(doc(db, 'field_activities', activity.id), {
        ...driveFields,
        updatedAt: serverTimestamp(),
      }),
      20000,
      'Linking Google Drive photo to field activity'
    );
    return driveFields;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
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
      limit(500)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as FieldActivity)
      .filter((a) => a.activityDate >= start && a.activityDate <= end)
      .sort((a, b) =>
        `${a.activityDate} ${a.timeLogged}`.localeCompare(
          `${b.activityDate} ${b.timeLogged}`
        )
      );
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
  },
  options?: { syncHistoricalRecords?: boolean }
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

    if (options?.syncHistoricalRecords && cleanDepartment !== UNASSIGNED_OFFICE) {
      const [actSnap, planSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'field_activities'), where('workerId', '==', workerId))
        ),
        getDocs(
          query(collection(db, 'field_work_plans'), where('workerId', '==', workerId))
        ),
      ]);
      const refsToSync = [
        ...actSnap.docs
          .filter((d) => d.data()?.department !== cleanDepartment)
          .map((d) => d.ref),
        ...planSnap.docs
          .filter((d) => d.data()?.department !== cleanDepartment)
          .map((d) => d.ref),
      ];
      for (let i = 0; i < refsToSync.length; i += 400) {
        const chunk = refsToSync.slice(i, i + 400);
        const syncBatch = writeBatch(db);
        for (const ref of chunk) {
          syncBatch.update(ref, {
            department: cleanDepartment,
            updatedAt: serverTimestamp(),
          });
        }
        await syncBatch.commit();
      }
    }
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
  photoId: string,
  driveFileId?: string
): Promise<void> {
  const path = `field_activities/${activityId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'field_activities', activityId));
    if (photoId && photoId !== 'none' && !driveFileId) {
      batch.delete(doc(db, 'activity_photos', photoId));
    }
    appendAuditLogToBatch(
      batch,
      'activity_deleted',
      'field_activities',
      activityId,
      driveFileId
        ? `Deleted field activity ${activityId} (Google Drive photo ${driveFileId})`
        : `Deleted field activity ${activityId} and linked photo ${photoId}`
    );
    await batch.commit();

    if (driveFileId) {
      await deleteDriveFileIfAccessible(driveFileId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminGrantAdminAccess(
  worker: WorkerProfile,
  options?: {
    role?: AdminRole;
    assignedOffice?: string;
    officeId?: string;
  }
): Promise<void> {
  assertPrimaryMainAccount('grant administrator access');
  const path = `admins/${worker.uid}`;
  const role: AdminRole = options?.role || 'main';
  const cleanOffice = options?.assignedOffice?.trim().slice(0, 80);
  try {
    const batch = writeBatch(db);
    const adminPayload: Record<string, unknown> = {
      uid: worker.uid,
      email: worker.email.trim().toLowerCase().slice(0, 150),
      name: worker.fullName.trim().slice(0, 100),
      role,
      createdAt: serverTimestamp(),
    };
    if (role === 'office_admin' && cleanOffice && cleanOffice.length >= 2) {
      adminPayload.assignedOffice = cleanOffice;
    }
    if (options?.officeId) {
      adminPayload.officeId = options.officeId.trim().slice(0, 128);
    }

    batch.set(doc(db, 'admins', worker.uid), adminPayload);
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
      role === 'office_admin' && cleanOffice
        ? `Granted Office Admin access (${cleanOffice}) to ${worker.fullName} (${worker.email})`
        : `Granted Main Admin Portal access to ${worker.fullName} (${worker.email})`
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
  assertPrimaryMainAccount('revoke administrator accounts');
  const cleanEmail = adminEmail.trim().toLowerCase();
  if (cleanEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('The primary main account cannot be revoked.');
  }
  const path = `admins/${adminUid}`;
  try {
    const [byEmailSnap, byUidSnap] = await Promise.all([
      cleanEmail
        ? getDocs(
            query(collection(db, 'offices'), where('adminEmail', '==', cleanEmail))
          )
        : Promise.resolve(null),
      getDocs(query(collection(db, 'offices'), where('adminUid', '==', adminUid))),
    ]);

    const officeRefsToClear = new Map<string, ReturnType<typeof doc>>();
    byEmailSnap?.forEach((d) => officeRefsToClear.set(d.id, d.ref));
    byUidSnap.forEach((d) => officeRefsToClear.set(d.id, d.ref));

    const batch = writeBatch(db);
    batch.delete(doc(db, 'admins', adminUid));

    for (const officeRef of officeRefsToClear.values()) {
      batch.update(officeRef, {
        adminUid: '',
        adminEmail: '',
        adminName: '',
        updatedAt: serverTimestamp(),
      });
    }

    appendAuditLogToBatch(
      batch,
      'admin_revoked',
      'admins',
      adminUid,
      officeRefsToClear.size > 0
        ? `Revoked admin portal access for ${cleanEmail} and cleared ${officeRefsToClear.size} assigned office admin slot(s)`
        : `Revoked admin portal access for ${cleanEmail}`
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
    throw new Error('The primary main account cannot be deleted.');
  }
  if (options?.hasAdminAccess) {
    assertPrimaryMainAccount('delete an administrator account');
  }

  const path = `workers/${worker.uid}`;
  let deletedActivities = 0;
  let deletedPlans = 0;

  try {
    const refsToDelete = [doc(db, 'workers', worker.uid)];
    const officeRefsToClear: Array<ReturnType<typeof doc>> = [];
    if (options?.hasAdminAccess) {
      refsToDelete.push(doc(db, 'admins', worker.uid));
      const cleanEmail = worker.email.trim().toLowerCase();
      const [byEmailSnap, byUidSnap] = await Promise.all([
        cleanEmail
          ? getDocs(
              query(collection(db, 'offices'), where('adminEmail', '==', cleanEmail))
            )
          : Promise.resolve(null),
        getDocs(query(collection(db, 'offices'), where('adminUid', '==', worker.uid))),
      ]);
      const seen = new Set<string>();
      byEmailSnap?.forEach((d) => {
        if (!seen.has(d.id)) {
          seen.add(d.id);
          officeRefsToClear.push(d.ref);
        }
      });
      byUidSnap.forEach((d) => {
        if (!seen.has(d.id)) {
          seen.add(d.id);
          officeRefsToClear.push(d.ref);
        }
      });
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
        for (const officeRef of officeRefsToClear) {
          batch.update(officeRef, {
            adminUid: '',
            adminEmail: '',
            adminName: '',
            updatedAt: serverTimestamp(),
          });
        }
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
  const cleanMode = plan.transportationMode?.trim().slice(0, 60);
  const cleanRate = sanitizePlanAmount(plan.transportationRate);
  const cleanMeal = sanitizePlanAmount(plan.mealAllowance);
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
    if (cleanMode && cleanMode.length >= 2) {
      payload.transportationMode = cleanMode;
    }
    if (cleanRate !== undefined) {
      payload.transportationRate = cleanRate;
    }
    if (cleanMeal !== undefined) {
      payload.mealAllowance = cleanMeal;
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
    transportationMode?: string;
    transportationRate?: number;
    mealAllowance?: number;
  }
): Promise<void> {
  const path = `field_work_plans/${planId}`;
  const cleanMode = updates.transportationMode?.trim().slice(0, 60);
  const cleanRate = sanitizePlanAmount(updates.transportationRate);
  const cleanMeal = sanitizePlanAmount(updates.mealAllowance);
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
    if (cleanMode && cleanMode.length >= 2) {
      updatePayload.transportationMode = cleanMode;
    }
    if (cleanRate !== undefined) {
      updatePayload.transportationRate = cleanRate;
    }
    if (cleanMeal !== undefined) {
      updatePayload.mealAllowance = cleanMeal;
    }
    await updateDoc(doc(db, 'field_work_plans', planId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminSaveOffice(input: {
  existingOffice?: OfficeRecord | null;
  name: string;
  description?: string;
  adminUid?: string;
  adminEmail: string;
  adminName: string;
  knownWorkers?: WorkerProfile[];
  knownAdmins?: AdminUser[];
}): Promise<OfficeRecord> {
  assertPrimaryMainAccount('create or update offices and office administrators');
  const cleanName = input.name.trim().slice(0, 80);
  const cleanDescription = (input.description || '').trim().slice(0, 200);
  const cleanAdminEmail = input.adminEmail.trim().toLowerCase().slice(0, 150);
  const cleanAdminName =
    input.adminName.trim().slice(0, 100) ||
    (cleanAdminEmail ? cleanAdminEmail.split('@')[0] : '');

  if (cleanName.length < 2 || cleanName === UNASSIGNED_OFFICE) {
    throw new Error('Please enter a valid Office name (at least 2 characters).');
  }
  if (!cleanAdminEmail || !cleanAdminEmail.includes('@') || cleanAdminEmail.length < 5) {
    throw new Error('Please enter a valid Google email address for the Designated Office Admin.');
  }
  if (cleanAdminEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    throw new Error(
      'The primary Main Administrator already has full access across all offices and cannot be restricted to a single office.'
    );
  }

  const officeId =
    input.existingOffice?.id ||
    `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `offices/${officeId}`;

  // Ensure each Designated Office Admin is assigned to only one unique office
  const existingEmailOffices = await getDocs(
    query(collection(db, 'offices'), where('adminEmail', '==', cleanAdminEmail), limit(5))
  );
  const conflictOffice = existingEmailOffices.docs
    .map((d) => d.data() as OfficeRecord)
    .find((o) => o.id !== officeId);
  if (conflictOffice) {
    throw new Error(
      `${cleanAdminEmail} is already the Designated Office Admin for "${conflictOffice.name}". Use a unique Google email for each Office.`
    );
  }

  // Resolve matching UID from registered workers or admins if email matches
  const matchedWorker = cleanAdminEmail
    ? input.knownWorkers?.find(
        (w) => w.email.trim().toLowerCase() === cleanAdminEmail
      )
    : undefined;
  const matchedAdmin = cleanAdminEmail
    ? input.knownAdmins?.find(
        (a) => a.email.trim().toLowerCase() === cleanAdminEmail
      )
    : undefined;

  const targetAdminUid = (
    input.adminUid?.trim() ||
    matchedWorker?.uid ||
    matchedAdmin?.uid ||
    ''
  ).slice(0, 128);

  if (
    matchedAdmin &&
    (!matchedAdmin.role || matchedAdmin.role === 'main') &&
    matchedAdmin.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
  ) {
    // Allow reassigning to office_admin explicitly only after revoking main role or proceed to update role cleanly
  }

  try {
    const batch = writeBatch(db);
    const oldOfficeName = input.existingOffice?.name || '';

    // Revoke any previous designated admin tied to this office if changed or cleared
    const previousAdminUids = new Set<string>();
    if (
      input.existingOffice?.adminUid &&
      input.existingOffice.adminUid !== targetAdminUid
    ) {
      previousAdminUids.add(input.existingOffice.adminUid);
    }
    if (input.knownAdmins) {
      for (const adm of input.knownAdmins) {
        if (
          adm.uid !== targetAdminUid &&
          adm.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
          (adm.officeId === officeId ||
            (oldOfficeName && adm.assignedOffice === oldOfficeName))
        ) {
          previousAdminUids.add(adm.uid);
        }
      }
    }
    for (const oldUid of previousAdminUids) {
      batch.delete(doc(db, 'admins', oldUid));
    }

    if (input.existingOffice) {
      batch.update(doc(db, 'offices', officeId), {
        name: cleanName,
        description: cleanDescription,
        adminUid: targetAdminUid,
        adminEmail: cleanAdminEmail,
        adminName: cleanAdminName,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'offices', officeId), {
        id: officeId,
        name: cleanName,
        description: cleanDescription,
        adminUid: targetAdminUid,
        adminEmail: cleanAdminEmail,
        adminName: cleanAdminName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // If the designated admin already has a registered UID, immediately activate their office_admin record
    if (targetAdminUid && cleanAdminEmail) {
      const existingAdminDoc = input.knownAdmins?.find(
        (a) => a.uid === targetAdminUid
      );
      if (existingAdminDoc) {
        batch.update(doc(db, 'admins', targetAdminUid), {
          email: cleanAdminEmail,
          name: cleanAdminName,
          role: 'office_admin',
          assignedOffice: cleanName,
          officeId,
        });
      } else {
        batch.set(doc(db, 'admins', targetAdminUid), {
          uid: targetAdminUid,
          email: cleanAdminEmail,
          name: cleanAdminName,
          role: 'office_admin',
          assignedOffice: cleanName,
          officeId,
          createdAt: serverTimestamp(),
        });
      }

      if (matchedWorker && matchedWorker.department !== cleanName) {
        batch.update(doc(db, 'workers', targetAdminUid), {
          department: cleanName,
          status: 'approved',
          updatedAt: serverTimestamp(),
        });
      }
    }

    appendAuditLogToBatch(
      batch,
      input.existingOffice ? 'office_updated' : 'office_created',
      'offices',
      officeId,
      `${input.existingOffice ? 'Updated' : 'Created'} office "${cleanName}"${
        cleanAdminEmail
          ? ` with designated Office Admin ${cleanAdminName} (${cleanAdminEmail})`
          : ' (no designated admin yet)'
      }`
    );

    await batch.commit();

    // If an existing office was renamed, propagate the new name to assigned workers & logs
    if (oldOfficeName && oldOfficeName !== cleanName) {
      const [wrkSnap, actSnap, planSnap] = await Promise.all([
        getDocs(
          query(collection(db, 'workers'), where('department', '==', oldOfficeName))
        ),
        getDocs(
          query(
            collection(db, 'field_activities'),
            where('department', '==', oldOfficeName)
          )
        ),
        getDocs(
          query(
            collection(db, 'field_work_plans'),
            where('department', '==', oldOfficeName)
          )
        ),
      ]);
      const refsToRename = [
        ...wrkSnap.docs.map((d) => d.ref),
        ...actSnap.docs.map((d) => d.ref),
        ...planSnap.docs.map((d) => d.ref),
      ];
      for (let i = 0; i < refsToRename.length; i += 400) {
        const chunk = refsToRename.slice(i, i + 400);
        const renameBatch = writeBatch(db);
        for (const ref of chunk) {
          renameBatch.update(ref, {
            department: cleanName,
            updatedAt: serverTimestamp(),
          });
        }
        await renameBatch.commit();
      }
    }

    return {
      id: officeId,
      name: cleanName,
      description: cleanDescription,
      adminUid: targetAdminUid,
      adminEmail: cleanAdminEmail,
      adminName: cleanAdminName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchOfficesList(): Promise<OfficeRecord[]> {
  const path = 'offices';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs
      .map((d) => d.data() as OfficeRecord)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function adminDeleteOffice(
  office: OfficeRecord,
  knownAdmins?: AdminUser[]
): Promise<void> {
  assertPrimaryMainAccount('delete offices and revoke office administrators');
  const path = `offices/${office.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'offices', office.id));

    const uidsToRevoke = new Set<string>();
    if (office.adminUid) {
      uidsToRevoke.add(office.adminUid);
    }
    if (knownAdmins) {
      for (const adm of knownAdmins) {
        if (
          adm.email.toLowerCase() !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
          (adm.officeId === office.id ||
            (office.name && adm.assignedOffice === office.name))
        ) {
          uidsToRevoke.add(adm.uid);
        }
      }
    }

    for (const uid of uidsToRevoke) {
      batch.delete(doc(db, 'admins', uid));
    }

    appendAuditLogToBatch(
      batch,
      'office_deleted',
      'offices',
      office.id,
      `Deleted office "${office.name}" (${office.id}) and revoked its designated office admin access`
    );

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
