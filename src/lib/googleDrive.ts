import {
  DriveFolderSharingMode,
  DriveStorageConfig,
  QueuedFieldActivity,
} from '../types/fieldWork';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
] as const;

export const GOOGLE_DRIVE_FOLDER_NAME = 'OCA Fieldwork Photos';

export interface DriveUploadResult {
  driveFolderId: string;
  driveFileId: string;
  driveFilePath: string;
  driveWebViewLink: string;
  driveImageUrl: string;
  firestoreLinked?: boolean;
  firestoreLinkError?: string;
}

export interface BackendDriveStatus {
  ready: boolean;
  mode: 'webhook' | 'main_session' | 'disconnected';
  ownerEmail: string;
  connectedAtIso: string | null;
  /** Why the status check failed (shown to help diagnose 'pending activation'). */
  error?: string;
}

export class DriveAuthRequiredError extends Error {
  constructor(
    message = 'Main Account Google Drive storage is not connected on the backend yet. Ask the Main Administrator to connect Google Drive in Admin Portal → Drive Storage.'
  ) {
    super(message);
    this.name = 'DriveAuthRequiredError';
  }
}

export class MainDriveNotConfiguredError extends Error {
  constructor(
    message = 'Main Account Google Drive photo storage has not been configured yet. Ask the Main Administrator to initialize the central Google Drive folder in Admin Portal → Drive Storage.'
  ) {
    super(message);
    this.name = 'MainDriveNotConfiguredError';
  }
}

class BackendHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'BackendHttpError';
    this.status = status;
  }
}

// Strictly in-memory OAuth access token cache for the Main Account ONLY (never persisted to storage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveEmail: string | null = null;
let firebaseIdTokenProvider:
  | ((forceRefresh?: boolean) => Promise<string | null>)
  | null = null;
const driveListeners = new Set<() => void>();

export function setFirebaseIdTokenProvider(
  provider: (forceRefresh?: boolean) => Promise<string | null>
): void {
  firebaseIdTokenProvider = provider;
}

async function getRequiredFirebaseIdToken(forceRefresh = false): Promise<string> {
  if (!firebaseIdTokenProvider) {
    throw new Error('Authentication provider is not initialized.');
  }
  const token = await firebaseIdTokenProvider(forceRefresh);
  if (!token) {
    throw new Error('Sign in to your account before calling backend Drive APIs.');
  }
  return token;
}

function notifyDriveListeners(): void {
  driveListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  });
}

export function subscribeDriveConnectionChange(listener: () => void): () => void {
  driveListeners.add(listener);
  return () => {
    driveListeners.delete(listener);
  };
}

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function getConnectedDriveEmail(): string | null {
  return cachedDriveEmail;
}

export function setDriveAccessToken(
  token: string | null,
  emailHint?: string | null
): void {
  cachedDriveAccessToken = token || null;
  if (!token) {
    cachedDriveEmail = null;
  } else if (emailHint) {
    cachedDriveEmail = emailHint;
  }
  notifyDriveListeners();
}

export function clearDriveAccessToken(): void {
  cachedDriveAccessToken = null;
  cachedDriveEmail = null;
  notifyDriveListeners();
}

async function callBackendDriveApi<T>(
  path: string,
  options: {
    method: 'GET' | 'POST' | 'DELETE';
    driveToken?: string | null;
    body?: Record<string, unknown>;
    firebaseIdToken?: string | null;
  },
  isTokenRetry = false
): Promise<T> {
  const idToken =
    options.firebaseIdToken || (await getRequiredFirebaseIdToken(isTokenRetry));

  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
  };
  if (options.driveToken) {
    headers['X-Google-Drive-Token'] = options.driveToken;
  }
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method: options.method,
    headers,
    cache: 'no-store',
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    error?: string;
    driveAuthExpired?: boolean;
    mainDriveNotConfigured?: boolean;
    mainDriveOffline?: boolean;
  } & T;

  if (!res.ok) {
    // On mobile wake/resume, cached Firebase ID tokens may expire; retry once with force refresh
    if (
      res.status === 401 &&
      !isTokenRetry &&
      !options.firebaseIdToken &&
      !payload.driveAuthExpired &&
      !payload.mainDriveOffline &&
      !payload.mainDriveNotConfigured
    ) {
      return callBackendDriveApi<T>(path, options, true);
    }
    if (payload.mainDriveNotConfigured) {
      throw new MainDriveNotConfiguredError(payload.error);
    }
    if ((res.status === 401 || res.status === 503) && (payload.driveAuthExpired || payload.mainDriveOffline)) {
      if (payload.driveAuthExpired && options.driveToken && cachedDriveAccessToken === options.driveToken) {
        clearDriveAccessToken();
      }
      throw new DriveAuthRequiredError(
        payload.error ||
          'Main Account Google Drive storage is currently offline on the backend.'
      );
    }
    if (res.status === 404 && !payload.error) {
      throw new BackendHttpError(
        404,
        `Backend API endpoint (${path}) returned 404. If you are on a published/shared link, republish the app so the latest backend routes are deployed, or reload the live preview.`
      );
    }
    throw new BackendHttpError(
      res.status,
      payload.error || `Backend Google Drive request failed (${res.status}).`
    );
  }

  return payload;
}

export async function fetchBackendDriveStatus(): Promise<BackendDriveStatus> {
  try {
    return await callBackendDriveApi<BackendDriveStatus>('/api/drive/status', {
      method: 'GET',
      driveToken: getDriveAccessToken(),
    });
  } catch (err) {
    return {
      ready: false,
      mode: 'disconnected',
      ownerEmail: 'ocagmesystem@gmail.com',
      connectedAtIso: null,
      error: err instanceof Error ? err.message : 'Backend status check failed.',
    };
  }
}

export async function activateMainAccountDriveRelay(
  accessToken: string,
  firebaseIdToken?: string | null
): Promise<{
  email: string;
  relayActive: boolean;
  connectedAtIso: string | null;
}> {
  let data: {
    ok?: boolean;
    email?: string | null;
    relayActive?: boolean;
    connectedAtIso?: string | null;
  };
  try {
    data = await callBackendDriveApi<{
      ok?: boolean;
      email?: string | null;
      relayActive?: boolean;
      connectedAtIso?: string | null;
    }>('/api/drive/activate-relay', {
      method: 'POST',
      driveToken: accessToken,
      firebaseIdToken,
    });
  } catch (err) {
    if (err instanceof BackendHttpError && err.status === 404) {
      // Compatibility fallback if the running server only exposes /api/drive/about
      data = await callBackendDriveApi<{
        email?: string | null;
        displayName?: string | null;
        relayActive?: boolean;
        connectedAtIso?: string | null;
      }>('/api/drive/about', {
        method: 'GET',
        driveToken: accessToken,
        firebaseIdToken,
      });
    } else {
      throw err;
    }
  }
  const email = (data?.email || '').trim();
  if (email && cachedDriveAccessToken === accessToken) {
    cachedDriveEmail = email;
    notifyDriveListeners();
  }
  return {
    email,
    relayActive: Boolean(data?.relayActive),
    connectedAtIso: data?.connectedAtIso || null,
  };
}

export async function fetchDriveAccountEmail(
  accessToken: string,
  firebaseIdToken?: string | null
): Promise<string | null> {
  try {
    const data = await callBackendDriveApi<{
      email?: string | null;
      displayName?: string | null;
    }>('/api/drive/about', {
      method: 'GET',
      driveToken: accessToken,
      firebaseIdToken,
    });
    const email = data?.email?.trim() || null;
    if (email && cachedDriveAccessToken === accessToken) {
      cachedDriveEmail = email;
      notifyDriveListeners();
    }
    return email;
  } catch (err) {
    if (err instanceof DriveAuthRequiredError) {
      return null;
    }
    return null;
  }
}

interface GisTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: {
    prompt?: string;
    hint?: string;
  }) => void;
}

interface GoogleIdentityWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          prompt?: string;
          hint?: string;
          callback: (response: GisTokenResponse) => void;
          error_callback?: (error: { type?: string; message?: string }) => void;
        }) => GisTokenClient;
      };
    };
  };
}

let gisScriptPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser window is unavailable.'));
  }
  const win = window as GoogleIdentityWindow;
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }
  if (gisScriptPromise) {
    return gisScriptPromise;
  }
  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google Sign-In script.')),
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Unable to load Google Identity Services.'));
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

export async function requestSeparateDriveAccountToken(
  oAuthClientId: string,
  loginHint?: string
): Promise<{
  accessToken: string;
  email: string | null;
  relayActive?: boolean;
  connectedAtIso?: string | null;
}> {
  if (!oAuthClientId) {
    throw new Error('Google Drive client configuration is missing.');
  }
  await loadGoogleIdentityScript();
  const win = window as GoogleIdentityWindow;
  const initTokenClient = win.google?.accounts?.oauth2?.initTokenClient;
  if (!initTokenClient) {
    throw new Error('Google account selector is not available in this browser.');
  }

  const cleanHint = loginHint?.trim() || undefined;
  const accessToken = await new Promise<string>((resolve, reject) => {
    const client = initTokenClient({
      client_id: oAuthClientId,
      scope: GOOGLE_DRIVE_SCOPES.join(' '),
      prompt: 'select_account',
      ...(cleanHint ? { hint: cleanHint } : {}),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                'Google Drive permission was cancelled.'
            )
          );
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(
          new Error(
            err?.message ||
              (err?.type === 'popup_closed'
                ? 'Google Drive sign-in window was closed.'
                : 'Google Drive popup could not be opened on this URL.')
          )
        );
      },
    });
    client.requestAccessToken({
      prompt: 'select_account',
      ...(cleanHint ? { hint: cleanHint } : {}),
    });
  });

  setDriveAccessToken(accessToken, cleanHint || null);
  try {
    const relay = await activateMainAccountDriveRelay(accessToken);
    return {
      accessToken,
      email: relay.email || cleanHint || null,
      relayActive: relay.relayActive,
      connectedAtIso: relay.connectedAtIso,
    };
  } catch (err) {
    clearDriveAccessToken();
    throw err;
  }
}

export function parseDriveFolderId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{8,128})/);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{8,128})/);
  if (idParamMatch?.[1]) {
    return idParamMatch[1];
  }
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function parseDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{8,128})/);
  if (fileMatch?.[1]) {
    return fileMatch[1];
  }
  const docMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{8,128})/);
  if (docMatch?.[1] && !trimmed.includes('/folders/')) {
    return docMatch[1];
  }
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{8,128})/);
  if (idParamMatch?.[1] && !trimmed.includes('/folders/')) {
    return idParamMatch[1];
  }
  if (/^[a-zA-Z0-9_-]{12,128}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export async function relinkActivityPhotoFromDrive(
  activityId: string
): Promise<DriveUploadResult> {
  return callBackendDriveApi<DriveUploadResult>('/api/drive/relink-photo', {
    method: 'POST',
    driveToken: getDriveAccessToken(),
    body: { activityId },
  });
}

export interface AutoSyncDriveLinksResult {
  checked: number;
  synced: Array<{
    activityId: string;
    driveFields: {
      hasPhoto: true;
      photoStorage: 'google_drive';
      driveFolderId: string;
      driveFileId: string;
      driveFilePath: string;
      driveWebViewLink: string;
      driveImageUrl: string;
    };
  }>;
  pending: string[];
  failed: Array<{ activityId: string; error: string }>;
}

export async function autoSyncPendingDriveLinks(
  activityIds: string[]
): Promise<AutoSyncDriveLinksResult> {
  return callBackendDriveApi<AutoSyncDriveLinksResult>(
    '/api/drive/auto-sync-links',
    {
      method: 'POST',
      driveToken: getDriveAccessToken(),
      body: { activityIds: activityIds.slice(0, 25) },
    }
  );
}

export async function shareMainDriveFolderWithWorkers(
  folderId: string,
  workerEmails: string[]
): Promise<{ shared: number; failed: number }> {
  const accessToken = getDriveAccessToken();
  return callBackendDriveApi<{ shared: number; failed: number }>(
    '/api/drive/share-folder',
    {
      method: 'POST',
      driveToken: accessToken,
      body: {
        folderId,
        workerEmails,
      },
    }
  );
}

export async function setupMainAccountDriveFolder(options: {
  expectedMainEmail: string;
  folderName?: string;
  existingFolderIdOrUrl?: string;
  sharingMode: DriveFolderSharingMode;
  approvedWorkerEmails?: string[];
}): Promise<{
  ownerEmail: string;
  folderId: string;
  folderName: string;
  folderUrl: string;
  sharedCount: number;
  failedShareCount: number;
}> {
  const accessToken = getDriveAccessToken();

  const result = await callBackendDriveApi<{
    ownerEmail: string;
    folderId: string;
    folderName: string;
    folderUrl: string;
    sharedCount: number;
    failedShareCount: number;
  }>('/api/drive/setup-folder', {
    method: 'POST',
    driveToken: accessToken,
    body: {
      expectedMainEmail: options.expectedMainEmail,
      folderName: options.folderName,
      existingFolderIdOrUrl: options.existingFolderIdOrUrl,
      sharingMode: options.sharingMode,
      approvedWorkerEmails: options.approvedWorkerEmails || [],
    },
  });

  if (result.ownerEmail && cachedDriveAccessToken === accessToken) {
    cachedDriveEmail = result.ownerEmail;
    notifyDriveListeners();
  }

  return result;
}

export async function uploadFieldPhotoToDrive(
  activity: QueuedFieldActivity,
  mainDriveConfig: DriveStorageConfig | null
): Promise<DriveUploadResult> {
  if (!mainDriveConfig?.folderId) {
    throw new MainDriveNotConfiguredError();
  }

  // Workers do NOT need a Google Drive token — the backend uploads strictly into
  // the Main Account's (ocagmesystem@gmail.com) Google Drive folder.
  const optionalMainAdminToken = getDriveAccessToken();

  return callBackendDriveApi<DriveUploadResult>('/api/drive/upload-photo', {
    method: 'POST',
    driveToken: optionalMainAdminToken,
    body: {
      folderId: mainDriveConfig.folderId,
      folderName: mainDriveConfig.folderName || GOOGLE_DRIVE_FOLDER_NAME,
      ownerEmail: mainDriveConfig.ownerEmail,
      activityId: activity.id,
      barangay: activity.barangay,
      activityType: activity.activityType,
      activityDate: activity.activityDate,
      timeLogged: activity.timeLogged,
      workerName: activity.workerName,
      employeeId: activity.employeeId,
      latitude: activity.latitude,
      longitude: activity.longitude,
      imageData: activity.imageData,
    },
  });
}

export interface EmployeeDriveFolderInfo {
  name: string;
  folderId: string;
  folderUrl: string;
}

export async function ensureEmployeeDriveFolders(
  workers: Array<{ fullName: string; employeeId: string }>,
  folderId?: string
): Promise<EmployeeDriveFolderInfo[]> {
  const data = await callBackendDriveApi<{
    folders?: EmployeeDriveFolderInfo[];
  }>('/api/drive/ensure-employee-folders', {
    method: 'POST',
    driveToken: getDriveAccessToken(),
    body: {
      folderId,
      workers,
    },
  });
  return Array.isArray(data.folders) ? data.folders : [];
}

export async function deleteDriveFileIfAccessible(
  driveFileId: string
): Promise<boolean> {
  if (!driveFileId) {
    return false;
  }
  try {
    const data = await callBackendDriveApi<{ deleted?: boolean }>(
      `/api/drive/files/${encodeURIComponent(driveFileId)}`,
      {
        method: 'DELETE',
        driveToken: getDriveAccessToken(),
      }
    );
    return Boolean(data.deleted);
  } catch {
    return false;
  }
}

export function getDriveImageCandidateUrls(
  driveFileId?: string,
  primaryUrl?: string
): string[] {
  const candidates: string[] = [];
  if (
    primaryUrl &&
    (primaryUrl.startsWith('https://drive.google.com/') ||
      primaryUrl.startsWith('https://lh3.googleusercontent.com/'))
  ) {
    candidates.push(primaryUrl);
  }
  if (driveFileId && /^[a-zA-Z0-9_-]+$/.test(driveFileId)) {
    const thumb = `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w1600`;
    const lh3 = `https://lh3.googleusercontent.com/d/${driveFileId}=w1600`;
    if (!candidates.includes(thumb)) candidates.push(thumb);
    if (!candidates.includes(lh3)) candidates.push(lh3);
  }
  return candidates;
}
