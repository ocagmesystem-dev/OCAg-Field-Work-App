import { QueuedFieldActivity } from '../types/fieldWork';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
] as const;

export const GOOGLE_DRIVE_FOLDER_NAME = 'OCA Fieldwork Photos';

export interface DriveUploadResult {
  driveFileId: string;
  driveFilePath: string;
  driveWebViewLink: string;
  driveImageUrl: string;
}

export class DriveAuthRequiredError extends Error {
  constructor(
    message = 'Connect your Google Drive account to upload field photos to Google Drive.'
  ) {
    super(message);
    this.name = 'DriveAuthRequiredError';
  }
}

// Strictly in-memory OAuth access token cache (never persisted to localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveEmail: string | null = null;
const cachedFolderIds = new Map<string, string>();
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
  cachedFolderIds.clear();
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
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleIdentityWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          prompt?: string;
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
  oAuthClientId: string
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

  const accessToken = await new Promise<string>((resolve, reject) => {
    const client = initTokenClient({
      client_id: oAuthClientId,
      scope: GOOGLE_DRIVE_SCOPES.join(' '),
      prompt: 'select_account',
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
    client.requestAccessToken({ prompt: 'select_account' });
  });

  setDriveAccessToken(accessToken, null);
  const email = await fetchDriveAccountEmail(accessToken);
  return { accessToken, email };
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

async function getOrCreateOcaFolder(accessToken: string): Promise<string> {
  const cacheKey = cachedDriveEmail || 'active';
  const existingCached = cachedFolderIds.get(cacheKey);
  if (existingCached) {
    return existingCached;
  }

  const query = `name='${GOOGLE_DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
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
      'Your Google Drive session expired. Please reconnect Google Drive and try again.'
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
  const foundId = searchJson.files?.[0]?.id;
  if (foundId) {
    cachedFolderIds.set(cacheKey, foundId);
    return foundId;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: GOOGLE_DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
      description:
        'Geotagged field activity photos for the Office of the City Agriculturist Fieldwork APP (Maasin City).',
    }),
  });

  if (createRes.status === 401) {
    clearDriveAccessToken();
    throw new DriveAuthRequiredError(
      'Your Google Drive session expired. Please reconnect Google Drive and try again.'
    );
  }

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(
      `Could not create "${GOOGLE_DRIVE_FOLDER_NAME}" folder in Google Drive (${createRes.status})${
        errText ? `: ${errText.slice(0, 120)}` : ''
      }`
    );
  }

  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error('Google Drive did not return a folder ID.');
  }
  cachedFolderIds.set(cacheKey, created.id);
  return created.id;
}

export async function uploadFieldPhotoToDrive(
  activity: QueuedFieldActivity
): Promise<DriveUploadResult> {
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new DriveAuthRequiredError();
  }

  const folderId = await getOrCreateOcaFolder(accessToken);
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
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,webContentLink,thumbnailLink',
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

  // Enable anyone-with-link read-only permission so designated Admins can inspect the photo
  try {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        uploaded.id
      )}/permissions`,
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
  const driveFilePath = `${GOOGLE_DRIVE_FOLDER_NAME}/${uploaded.name || fileName}`;

  return {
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
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`,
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
