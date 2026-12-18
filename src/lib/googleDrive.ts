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
}

export class DriveAuthRequiredError extends Error {
  constructor(
    message = 'Connect Google Drive to upload field photos to the main account Google Drive folder.'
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

// Strictly in-memory OAuth access token cache (never persisted to localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveEmail: string | null = null;
const driveListeners = new Set<() => void>();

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

export async function fetchDriveAccountEmail(
  accessToken: string
): Promise<string | null> {
  try {
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    if (res.status === 401 || res.status === 403) {
      if (cachedDriveAccessToken === accessToken) {
        clearDriveAccessToken();
      }
      return null;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as {
      user?: { emailAddress?: string; displayName?: string };
    };
    const email = data?.user?.emailAddress?.trim() || null;
    if (email && cachedDriveAccessToken === accessToken) {
      cachedDriveEmail = email;
      notifyDriveListeners();
    }
    return email;
  } catch {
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
): Promise<{ accessToken: string; email: string | null }> {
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
  const email = await fetchDriveAccountEmail(accessToken);
  return { accessToken, email };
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

function sanitizeFileSegment(value: string): string {
  return (
    value
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'Maasin'
  );
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Invalid JPEG photo data URL.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch?.[1] || 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function shareMainDriveFolderWithWorkers(
  folderId: string,
  workerEmails: string[]
): Promise<{ shared: number; failed: number }> {
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new DriveAuthRequiredError(
      'Connect the Main Account Google Drive before sharing folder access.'
    );
  }

  const uniqueEmails = Array.from(
    new Set(
      workerEmails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.length >= 5 && e.includes('@'))
    )
  );

  let shared = 0;
  let failed = 0;

  for (const emailAddress of uniqueEmails) {
    try {
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          folderId
        )}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            role: 'writer',
            type: 'user',
            emailAddress,
          }),
        }
      );
      if (res.status === 401) {
        clearDriveAccessToken();
        throw new DriveAuthRequiredError(
          'Your Google Drive session expired. Reconnect the Main Account Google Drive and try again.'
        );
      }
      if (res.ok) {
        shared += 1;
      } else {
        failed += 1;
      }
    } catch (err) {
      if (err instanceof DriveAuthRequiredError) {
        throw err;
      }
      failed += 1;
    }
  }

  return { shared, failed };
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
  if (!accessToken) {
    throw new DriveAuthRequiredError(
      `Connect the Main Account Google Drive (${options.expectedMainEmail}) first.`
    );
  }

  const activeEmail = (
    (await fetchDriveAccountEmail(accessToken)) ||
    getConnectedDriveEmail() ||
    ''
  )
    .trim()
    .toLowerCase();
  const expectedEmail = options.expectedMainEmail.trim().toLowerCase();

  if (!activeEmail) {
    throw new DriveAuthRequiredError(
      `Unable to verify the connected Google Drive account. Please reconnect using ${options.expectedMainEmail}.`
    );
  }

  if (activeEmail !== expectedEmail) {
    throw new Error(
      `Connected Google Drive account is ${activeEmail}, but central storage must use the Main Account (${options.expectedMainEmail}). Click "Connect Main Account Google Drive" and choose ${options.expectedMainEmail}.`
    );
  }

  const desiredName = (options.folderName || GOOGLE_DRIVE_FOLDER_NAME)
    .trim()
    .slice(0, 150) || GOOGLE_DRIVE_FOLDER_NAME;

  let folderId = '';
  let resolvedFolderName = desiredName;

  if (options.existingFolderIdOrUrl?.trim()) {
    const parsedId = parseDriveFolderId(options.existingFolderIdOrUrl);
    if (!parsedId) {
      throw new Error(
        'Enter a valid Google Drive folder URL (https://drive.google.com/drive/folders/...) or folder ID.'
      );
    }

    const inspectRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        parsedId
      )}?fields=id,name,mimeType,trashed,owners(emailAddress)&supportsAllDrives=true`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    if (inspectRes.status === 401) {
      clearDriveAccessToken();
      throw new DriveAuthRequiredError(
        'Your Google Drive session expired. Please reconnect the Main Account Google Drive.'
      );
    }
    if (!inspectRes.ok) {
      throw new Error(
        `Could not access that Google Drive folder (${inspectRes.status}). Make sure it exists in ${options.expectedMainEmail}'s Google Drive.`
      );
    }

    const info = (await inspectRes.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      trashed?: boolean;
      owners?: Array<{ emailAddress?: string }>;
    };

    if (!info.id || info.trashed || info.mimeType !== 'application/vnd.google-apps.folder') {
      throw new Error('The provided Google Drive link is not an active folder.');
    }

    const ownedByMain = (info.owners || []).some(
      (o) => (o.emailAddress || '').trim().toLowerCase() === expectedEmail
    );
    if (!ownedByMain) {
      throw new Error(
        `That folder is not owned by the Main Account (${options.expectedMainEmail}). Select a folder inside ${options.expectedMainEmail}'s Google Drive.`
      );
    }

    folderId = info.id;
    resolvedFolderName = (info.name || desiredName).slice(0, 150);
  } else {
    const escapedName = desiredName.replace(/'/g, "\\'");
    const query = `name='${escapedName}' and mimeType='application/vnd.google-apps.folder' and trashed=false and 'me' in owners`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      query
    )}&fields=files(id,name)&spaces=drive&pageSize=5`;

    const searchRes = await fetch(searchUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (searchRes.status === 401) {
      clearDriveAccessToken();
      throw new DriveAuthRequiredError(
        'Your Google Drive session expired. Please reconnect the Main Account Google Drive.'
      );
    }
    if (!searchRes.ok) {
      const errText = await searchRes.text().catch(() => '');
      throw new Error(
        `Google Drive folder lookup failed (${searchRes.status})${
          errText ? `: ${errText.slice(0, 120)}` : ''
        }`
      );
    }

    const searchJson = (await searchRes.json()) as {
      files?: Array<{ id?: string; name?: string }>;
    };

    if (searchJson.files?.[0]?.id) {
      folderId = searchJson.files[0].id;
      resolvedFolderName = (searchJson.files[0].name || desiredName).slice(0, 150);
    } else {
      const createRes = await fetch(
        'https://www.googleapis.com/drive/v3/files?fields=id,name',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: desiredName,
            mimeType: 'application/vnd.google-apps.folder',
            description: `Central Main Account (${options.expectedMainEmail}) field photo storage for Office of the City Agriculturist Fieldwork APP.`,
          }),
        }
      );

      if (createRes.status === 401) {
        clearDriveAccessToken();
        throw new DriveAuthRequiredError(
          'Your Google Drive session expired. Please reconnect the Main Account Google Drive.'
        );
      }
      if (!createRes.ok) {
        const errText = await createRes.text().catch(() => '');
        throw new Error(
          `Could not create "${desiredName}" folder in ${options.expectedMainEmail}'s Google Drive (${createRes.status})${
            errText ? `: ${errText.slice(0, 120)}` : ''
          }`
        );
      }

      const created = (await createRes.json()) as { id?: string; name?: string };
      if (!created.id) {
        throw new Error('Google Drive did not return a folder ID.');
      }
      folderId = created.id;
      resolvedFolderName = (created.name || desiredName).slice(0, 150);
    }
  }

  let sharedCount = 0;
  let failedShareCount = 0;

  if (options.sharingMode === 'anyone_writer') {
    const permRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}/permissions?supportsAllDrives=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'writer',
          type: 'anyone',
        }),
      }
    );
    if (!permRes.ok) {
      const errText = await permRes.text().catch(() => '');
      throw new Error(
        `Folder created in ${options.expectedMainEmail}'s Drive, but sharing it for worker uploads failed (${permRes.status})${
          errText ? `: ${errText.slice(0, 140)}` : ''
        }. Try switching to "Approved Workers Only" mode or check your Google Workspace sharing settings.`
      );
    }
  } else {
    // Share specifically with approved worker emails (excluding main owner)
    const workerEmails = (options.approvedWorkerEmails || []).filter(
      (e) => e.trim().toLowerCase() !== expectedEmail
    );
    if (workerEmails.length > 0) {
      const result = await shareMainDriveFolderWithWorkers(folderId, workerEmails);
      sharedCount = result.shared;
      failedShareCount = result.failed;
    }
  }

  const folderUrl = `https://drive.google.com/drive/folders/${folderId}`;
  return {
    ownerEmail: activeEmail,
    folderId,
    folderName: resolvedFolderName,
    folderUrl,
    sharedCount,
    failedShareCount,
  };
}

export async function uploadFieldPhotoToDrive(
  activity: QueuedFieldActivity,
  mainDriveConfig: DriveStorageConfig | null
): Promise<DriveUploadResult> {
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new DriveAuthRequiredError();
  }

  if (!mainDriveConfig?.folderId) {
    throw new MainDriveNotConfiguredError();
  }

  const folderId = mainDriveConfig.folderId;
  const folderName = mainDriveConfig.folderName || GOOGLE_DRIVE_FOLDER_NAME;
  const barangaySlug = sanitizeFileSegment(activity.barangay);
  const timeSlug = activity.timeLogged.replace(/[^0-9]/g, '') || '0000';
  const fileName = `OCA_${barangaySlug}_${activity.activityDate}_${timeSlug}_${activity.id}.jpg`;

  const metadata = {
    name: fileName,
    parents: [folderId],
    mimeType: 'image/jpeg',
    description: `Brgy. ${activity.barangay} | ${activity.activityType} | ${activity.workerName} (${activity.employeeId}) | GPS ${activity.latitude.toFixed(6)}, ${activity.longitude.toFixed(6)}`,
  };

  const photoBlob = dataUrlToBlob(activity.imageData);
  const boundary = `oca_drive_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const multipartBody = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`,
      photoBlob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  const uploadRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,webContentLink,thumbnailLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (uploadRes.status === 401) {
    clearDriveAccessToken();
    throw new DriveAuthRequiredError(
      'Your Google Drive session expired. Please reconnect Google Drive and try again.'
    );
  }

  if (uploadRes.status === 403 || uploadRes.status === 404) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(
      `Unable to upload to the Main Account's Google Drive folder (${mainDriveConfig.ownerEmail} / "${folderName}"). Ask the Main Administrator to verify folder sharing in Admin Portal → Drive Storage or connect directly with ${mainDriveConfig.ownerEmail}.${
        errText ? ` (${uploadRes.status})` : ''
      }`
    );
  }

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(
      `Google Drive photo upload failed (${uploadRes.status})${
        errText ? `: ${errText.slice(0, 140)}` : ''
      }`
    );
  }

  const uploaded = (await uploadRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
  };
  if (!uploaded.id) {
    throw new Error('Google Drive upload completed without returning a file ID.');
  }

  // Enable anyone-with-link read-only permission so Admins can inspect the photo via the link stored in Firebase
  try {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        uploaded.id
      )}/permissions?supportsAllDrives=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
        }),
      }
    );
  } catch {
    // Non-fatal if organization domain restricts anyone-with-link sharing
  }

  const driveFileId = uploaded.id;
  const driveWebViewLink =
    uploaded.webViewLink && uploaded.webViewLink.startsWith('https://drive.google.com/')
      ? uploaded.webViewLink
      : `https://drive.google.com/file/d/${driveFileId}/view`;
  const driveImageUrl = `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w1600`;
  const driveFilePath = `${folderName}/${uploaded.name || fileName}`;

  return {
    driveFolderId: folderId,
    driveFileId,
    driveFilePath,
    driveWebViewLink,
    driveImageUrl,
  };
}

export async function deleteDriveFileIfAccessible(
  driveFileId: string
): Promise<boolean> {
  const accessToken = getDriveAccessToken();
  if (!accessToken || !driveFileId) {
    return false;
  }
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        driveFileId
      )}?supportsAllDrives=true`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    return res.ok || res.status === 404;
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
