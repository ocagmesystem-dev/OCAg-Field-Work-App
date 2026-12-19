import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const SERVER_DIR = (() => {
  if (typeof import.meta !== 'undefined' && import.meta.dirname) {
    return import.meta.dirname;
  }
  if (typeof import.meta !== 'undefined' && import.meta.url) {
    try {
      return path.dirname(fileURLToPath(import.meta.url));
    } catch {
      // Fall back to process.cwd()
    }
  }
  return process.cwd();
})();

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

interface VerifiedUserContext {
  uid: string;
  email: string;
  idToken: string;
}

interface VerifiedAdminContext {
  uid: string;
  email: string;
  isMainAdmin: boolean;
  isPrimaryMainAccount: boolean;
}

interface IdentityLookupResponse {
  users?: Array<{
    localId?: string;
    email?: string;
    emailVerified?: boolean;
    disabled?: boolean;
    providerUserInfo?: Array<{
      providerId?: string;
      email?: string;
    }>;
  }>;
}

interface MainDriveRelaySession {
  accessToken: string;
  ownerEmail: string;
  connectedAtIso: string;
}

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_MAIN_ADMIN_EMAIL = 'ocagmesystem@gmail.com';
const BOOTSTRAP_ADMIN_EMAIL = PRIMARY_MAIN_ADMIN_EMAIL;
const DEFAULT_DRIVE_FOLDER_NAME = 'OCA Fieldwork Photos';

function loadFirebaseServerConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(
    SERVER_DIR,
    'firebase-applet-config.json'
  );
  let fileConfig: Partial<FirebaseAppletConfig> = {};
  if (fs.existsSync(configPath)) {
    fileConfig = JSON.parse(
      fs.readFileSync(configPath, 'utf8')
    ) as Partial<FirebaseAppletConfig>;
  }
  const pick = (fileVal: string | undefined, ...envKeys: string[]) => {
    const trimmed = typeof fileVal === 'string' ? fileVal.trim() : '';
    if (trimmed) return trimmed;
    for (const key of envKeys) {
      const envVal = (process.env[key] || '').trim();
      if (envVal) return envVal;
    }
    return '';
  };
  return {
    projectId: pick(
      fileConfig.projectId,
      'FIREBASE_PROJECT_ID',
      'VITE_FIREBASE_PROJECT_ID'
    ),
    apiKey: pick(fileConfig.apiKey, 'FIREBASE_API_KEY', 'VITE_FIREBASE_API_KEY'),
    firestoreDatabaseId:
      pick(
        fileConfig.firestoreDatabaseId,
        'FIREBASE_DATABASE_ID',
        'VITE_FIREBASE_DATABASE_ID'
      ) || '(default)',
  };
}

const firebaseConfig = loadFirebaseServerConfig();

const MAIN_ADMIN_EMAILS = new Set([PRIMARY_MAIN_ADMIN_EMAIL]);

// Strictly in-memory Main Account Google Drive relay session (never written to disk or DB).
// Populated ONLY when the verified Main Admin connects ocagmesystem@gmail.com's Google Drive.
let mainAccountDriveRelay: MainDriveRelaySession | null = null;

function getConfiguredMainDriveWebhook(): {
  url: string;
  secret: string;
} | null {
  const rawUrl = (process.env.MAIN_DRIVE_UPLOAD_WEBHOOK_URL || '').trim();
  const secret = (process.env.MAIN_DRIVE_UPLOAD_SECRET || '').trim();
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      parsed.pathname.startsWith('/macros/s/')
    ) {
      return { url: parsed.toString(), secret };
    }
  } catch {
    // Ignore invalid webhook URL
  }
  return null;
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 400;
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

function apiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  if (rateLimitStore.size > 1000) {
    for (const [key, entry] of rateLimitStore.entries()) {
      if (entry.resetAt <= now) {
        rateLimitStore.delete(key);
      }
    }
  }

  const clientIp =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.ip) || 'unknown';

  const current = rateLimitStore.get(clientIp);
  if (!current || current.resetAt <= now) {
    rateLimitStore.set(clientIp, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
    next();
    return;
  }

  if (current.count >= RATE_LIMIT_MAX_REQUESTS) {
    res.status(429).json({
      error: 'Too many API requests. Please wait a moment and try again.',
    });
    return;
  }

  current.count += 1;
  next();
}

function isValidDriveId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(id)
  );
}

function parseDriveFolderIdServer(input: string): string | null {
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

function sanitizeFileSegmentServer(value: string): string {
  return (
    value
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'Maasin'
  );
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function extractReadableRelayError(raw: string): string {
  return raw
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

async function callAppsScriptWebhook(
  webhookUrl: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; status: number; text: string; finalUrl: string }> {
  let currentUrl = webhookUrl;
  let cookies: string[] = [];

  let response = await fetch(currentUrl, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
    },
    body: JSON.stringify(payload),
  });

  const collectCookies = (res: globalThis.Response) => {
    const getSetCookie = (
      res.headers as unknown as { getSetCookie?: () => string[] }
    ).getSetCookie;
    const rawSetCookies =
      typeof getSetCookie === 'function'
        ? getSetCookie.call(res.headers)
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie') as string]
          : [];
    for (const entry of rawSetCookies) {
      const pair = entry.split(';')[0]?.trim();
      if (pair) cookies.push(pair);
    }
  };

  for (let hop = 0; hop < 5; hop++) {
    if (
      response.status !== 301 &&
      response.status !== 302 &&
      response.status !== 303 &&
      response.status !== 307 &&
      response.status !== 308
    ) {
      break;
    }
    const location = response.headers.get('location');
    if (!location) break;
    collectCookies(response);
    currentUrl = new URL(location, currentUrl).toString();
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
    };
    if (cookies.length > 0) {
      headers.Cookie = cookies.join('; ');
    }
    response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers,
    });
  }

  const text = await response.text().catch(() => '');
  return {
    ok: response.ok,
    status: response.status,
    text,
    finalUrl: currentUrl,
  };
}

function extractGoogleDriveToken(req: Request): string | null {
  const raw = req.headers['x-google-drive-token'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 20 || trimmed.length > 4096) return null;
  if (/[\r\n\s]/.test(trimmed)) return null;
  return trimmed;
}

function decodeDataUrlImage(
  dataUrl: string
): { buffer: Buffer; mimeType: string; base64: string } | null {
  const match = dataUrl.match(
    /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!match) return null;
  const mimeType =
    match[1].toLowerCase() === 'image/jpg'
      ? 'image/jpeg'
      : match[1].toLowerCase();
  const base64 = match[2];
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0 || buffer.length > 4 * 1024 * 1024) {
    return null;
  }
  return { buffer, mimeType, base64 };
}

function normalizeEmailList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const unique = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const email = item.trim().toLowerCase();
    if (
      email.length >= 5 &&
      email.length <= 150 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      unique.add(email);
      if (unique.size >= 200) break;
    }
  }
  return Array.from(unique);
}

async function fetchDriveAboutServer(
  driveToken: string
): Promise<
  | { ok: true; email: string | null; displayName: string | null }
  | { ok: false; status: number; driveAuthExpired: boolean }
> {
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
    {
      headers: {
        Authorization: `Bearer ${driveToken}`,
      },
    }
  );
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, driveAuthExpired: true };
  }
  if (!res.ok) {
    return { ok: false, status: res.status, driveAuthExpired: false };
  }
  const data = (await res.json()) as {
    user?: { emailAddress?: string; displayName?: string };
  };
  return {
    ok: true,
    email: data?.user?.emailAddress?.trim() || null,
    displayName: data?.user?.displayName?.trim() || null,
  };
}

async function verifyAndCacheMainAccountDriveToken(
  driveToken: string
): Promise<
  | { ok: true; email: string }
  | { ok: false; status: number; error: string; driveAuthExpired: boolean }
> {
  const about = await fetchDriveAboutServer(driveToken);
  if (!about.ok || !about.email) {
    return {
      ok: false,
      status: 401,
      error: `Unable to verify the connected Google Drive account. Please reconnect using ${BOOTSTRAP_ADMIN_EMAIL}.`,
      driveAuthExpired: true,
    };
  }
  const activeEmail = about.email.trim().toLowerCase();
  if (activeEmail !== BOOTSTRAP_ADMIN_EMAIL) {
    return {
      ok: false,
      status: 403,
      error: `Connected Google Drive account is ${activeEmail}, but all geotagged photos must be stored exclusively in the Main Account (${BOOTSTRAP_ADMIN_EMAIL}). Please connect using ${BOOTSTRAP_ADMIN_EMAIL}.`,
      driveAuthExpired: false,
    };
  }
  mainAccountDriveRelay = {
    accessToken: driveToken,
    ownerEmail: activeEmail,
    connectedAtIso: new Date().toISOString(),
  };
  return { ok: true, email: activeEmail };
}

async function shareDriveFolderWithEmailsServer(
  driveToken: string,
  folderId: string,
  emails: string[]
): Promise<{ shared: number; failed: number; authExpired: boolean }> {
  let shared = 0;
  let failed = 0;

  for (const emailAddress of emails) {
    try {
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          folderId
        )}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${driveToken}`,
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
        return { shared, failed, authExpired: true };
      }
      if (res.ok) {
        shared += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return { shared, failed, authExpired: false };
}

async function verifyFirebaseUser(
  req: Request
): Promise<
  | { ok: true; user: VerifiedUserContext }
  | { ok: false; status: number; error: string }
> {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Missing Authorization Bearer token.',
    };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (idToken.length < 20 || idToken.length > 8192) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    return {
      ok: false,
      status: 503,
      error:
        'Firebase server configuration is missing. Set FIREBASE_PROJECT_ID and FIREBASE_API_KEY in environment variables.',
    };
  }

  const lookupUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;

  const rawReferer =
    typeof req.headers.referer === 'string' &&
    req.headers.referer.startsWith('http')
      ? req.headers.referer
      : typeof req.headers.origin === 'string' &&
          req.headers.origin.startsWith('http')
        ? `${req.headers.origin}/`
        : '';

  const isLocalReferer =
    /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(
      rawReferer
    );

  const requestReferer =
    rawReferer && !isLocalReferer
      ? rawReferer
      : (process.env.APP_URL || '').trim()
        ? `${(process.env.APP_URL || '').trim().replace(/\/+$/, '')}/`
        : `https://${firebaseConfig.projectId}.firebaseapp.com/`;

  const authRes = await fetch(lookupUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: requestReferer,
    },
    body: JSON.stringify({ idToken }),
  });

  if (!authRes.ok) {
    return { ok: false, status: 401, error: 'Authentication token rejected.' };
  }

  const authJson = (await authRes.json()) as IdentityLookupResponse;
  const user = authJson.users?.[0];
  const resolvedEmail = (
    user?.email ||
    user?.providerUserInfo?.find((p) => p.providerId === 'google.com')?.email ||
    user?.providerUserInfo?.[0]?.email ||
    ''
  )
    .trim()
    .toLowerCase();

  if (!user?.localId || !resolvedEmail) {
    return { ok: false, status: 401, error: 'Unable to verify user identity.' };
  }
  if (user.disabled) {
    return { ok: false, status: 403, error: 'Account is disabled.' };
  }
  if (!user.emailVerified) {
    return { ok: false, status: 403, error: 'Verified email address required.' };
  }

  return {
    ok: true,
    user: {
      uid: user.localId,
      email: resolvedEmail,
      idToken,
    },
  };
}

function getFirestoreDocumentUrl(collectionPath: string, docId: string): string {
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(
    databaseId
  )}/documents/${collectionPath}/${encodeURIComponent(docId)}`;
}

async function linkDrivePhotoToFirestoreActivity(params: {
  idToken: string;
  uid?: string;
  activityId: string;
  driveFolderId: string;
  driveFileId: string;
  driveFilePath: string;
  driveWebViewLink: string;
  driveImageUrl: string;
  existingFields?: Record<string, unknown>;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit`;
  const documentName = `projects/${firebaseConfig.projectId}/databases/${databaseId}/documents/field_activities/${params.activityId}`;

  const safePath = (
    params.driveFilePath.trim().length >= 2
      ? params.driveFilePath.trim()
      : `${DEFAULT_DRIVE_FOLDER_NAME}/${params.activityId}.jpg`
  ).slice(0, 300);
  const safeViewLink = (
    params.driveWebViewLink.startsWith('https://drive.google.com/') &&
    params.driveWebViewLink.length >= 15
      ? params.driveWebViewLink
      : `https://drive.google.com/file/d/${params.driveFileId}/view`
  ).slice(0, 500);
  const safeImageUrl = (
    /^https:\/\/(drive\.google\.com|lh3\.googleusercontent\.com)\//.test(
      params.driveImageUrl
    ) && params.driveImageUrl.length >= 15
      ? params.driveImageUrl
      : `https://drive.google.com/thumbnail?id=${params.driveFileId}&sz=w1600`
  ).slice(0, 500);

  if (!isValidDriveId(params.driveFileId)) {
    return {
      ok: false,
      error: 'Invalid Google Drive file ID returned from upload.',
    };
  }

  const fields: Record<string, { booleanValue?: boolean; stringValue?: string }> = {
    hasPhoto: { booleanValue: true },
    photoStorage: { stringValue: 'google_drive' },
    driveFileId: { stringValue: params.driveFileId },
    driveFilePath: { stringValue: safePath },
    driveWebViewLink: { stringValue: safeViewLink },
    driveImageUrl: { stringValue: safeImageUrl },
  };
  const fieldPaths = [
    'hasPhoto',
    'photoStorage',
    'driveFileId',
    'driveFilePath',
    'driveWebViewLink',
    'driveImageUrl',
  ];
  if (isValidDriveId(params.driveFolderId)) {
    fields.driveFolderId = { stringValue: params.driveFolderId };
    fieldPaths.push('driveFolderId');
  }

  const payloadJson = JSON.stringify({
    writes: [
      {
        update: {
          name: documentName,
          fields,
        },
        updateMask: { fieldPaths },
        updateTransforms: [
          {
            fieldPath: 'updatedAt',
            setToServerValue: 'REQUEST_TIME',
          },
        ],
      },
    ],
  });

  let lastError = 'Unknown Firestore link error';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(commitUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.idToken}`,
          'Content-Type': 'application/json',
        },
        body: payloadJson,
      });
      if (res.ok) {
        const commitData = (await res.json().catch(() => ({}))) as {
          writeResults?: Array<unknown>;
        };
        if (
          Array.isArray(commitData.writeResults) &&
          commitData.writeResults.length > 0
        ) {
          return { ok: true };
        }
        lastError =
          'Firestore commit returned 200 without confirming writeResults.';
      } else {
        const detail = await res.text().catch(() => '');
        const snippet = detail.replace(/\s+/g, ' ').trim().slice(0, 260);
        let diag = '';
        if (res.status === 403 && params.existingFields) {
          const ef = params.existingFields as Record<
            string,
            {
              stringValue?: string;
              integerValue?: string;
              doubleValue?: number;
              booleanValue?: boolean;
              nullValue?: unknown;
            }
          >;
          const requiredKeys = [
            'id', 'workerId', 'workerName', 'employeeId', 'barangay',
            'activityType', 'description', 'activityDate', 'timeLogged',
            'latitude', 'longitude', 'gpsAccuracy', 'gpsSource',
            'photoId', 'hasPhoto', 'photoStorage', 'verificationStatus',
            'adminNotes', 'createdAt', 'updatedAt',
          ];
          const allowedKeys = new Set([
            ...requiredKeys,
            'department',
            'driveFolderId',
            'driveFileId',
            'driveFilePath',
            'driveWebViewLink',
            'driveImageUrl',
          ]);
          const existingKeys = Object.keys(ef);
          const missingKeys = requiredKeys.filter((k) => !(k in ef));
          const extraKeys = existingKeys.filter((k) => !allowedKeys.has(k));
          const photoStorage = ef.photoStorage?.stringValue ?? '(missing)';
          const driveFileIdExisting =
            'driveFileId' in ef
              ? ef.driveFileId?.nullValue !== undefined
                ? 'null'
                : `"${String(ef.driveFileId?.stringValue ?? '').slice(0, 8)}"`
              : 'absent';
          const workerId = ef.workerId?.stringValue || '';
          const workerMatch = params.uid ? workerId === params.uid : 'unknown';
          const folderOk =
            !params.driveFolderId || isValidDriveId(params.driveFolderId);
          const dept = ef.department?.stringValue;
          const deptOk = dept === undefined || (dept.length >= 2 && dept.length <= 80);
          diag = ` [diag: db=${databaseId}, photoStorage=${photoStorage}, existingDriveFileId=${driveFileIdExisting}, workerMatch=${workerMatch}, folderOk=${folderOk}, fileIdOk=${isValidDriveId(params.driveFileId)}, deptOk=${deptOk}, pathLen=${safePath.length}, missing=${missingKeys.join('|') || 'none'}, extra=${extraKeys.join('|') || 'none'}]`;
        }
        lastError = `Firestore link failed (HTTP ${res.status})${
          snippet ? `: ${snippet}` : ''
        }${diag}`;
        console.error(
          `Failed to link Drive photo to field_activities/${params.activityId} (attempt ${attempt}, HTTP ${res.status}):`,
          `${snippet}${diag}`
        );
        // Only retry transient 429 / 5xx responses
        if (res.status < 500 && res.status !== 429) {
          return { ok: false, error: lastError };
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `Firestore link network error: ${msg}`;
      console.error(
        `Network error linking Drive photo to field_activities/${params.activityId} (attempt ${attempt}):`,
        msg
      );
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  return { ok: false, error: lastError };
}

async function verifyFirebaseAdmin(
  req: Request
): Promise<
  | { ok: true; admin: VerifiedAdminContext; idToken: string }
  | { ok: false; status: number; error: string }
> {
  const userVerification = await verifyFirebaseUser(req);
  if (!userVerification.ok) {
    return userVerification;
  }

  const { uid, email: normalizedEmail, idToken } = userVerification.user;
  if (MAIN_ADMIN_EMAILS.has(normalizedEmail)) {
    return {
      ok: true,
      admin: {
        uid,
        email: normalizedEmail,
        isMainAdmin: true,
        isPrimaryMainAccount: true,
      },
      idToken,
    };
  }

  const adminCheckRes = await fetch(getFirestoreDocumentUrl('admins', uid), {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (!adminCheckRes.ok) {
    return {
      ok: false,
      status: 403,
      error: `Administrator access is required for this endpoint (signed in as ${normalizedEmail}). Sign in as ${PRIMARY_MAIN_ADMIN_EMAIL} or have the Main Account grant admin access.`,
    };
  }

  const adminDocJson = (await adminCheckRes.json()) as {
    fields?: { role?: { stringValue?: string } };
  };
  const roleVal = adminDocJson.fields?.role?.stringValue || 'main';

  return {
    ok: true,
    admin: {
      uid,
      email: normalizedEmail,
      isMainAdmin: roleVal !== 'office_admin',
      isPrimaryMainAccount: false,
    },
    idToken,
  };
}

async function verifyAuthorizedUploader(
  user: VerifiedUserContext
): Promise<
  | {
      ok: true;
      isMainAdmin: boolean;
      isOfficeAdmin?: boolean;
      workerName?: string;
      employeeId?: string;
    }
  | { ok: false; error: string }
> {
  if (MAIN_ADMIN_EMAILS.has(user.email)) {
    return { ok: true, isMainAdmin: true, isOfficeAdmin: false };
  }

  // Check if user is an admin
  const adminRes = await fetch(getFirestoreDocumentUrl('admins', user.uid), {
    method: 'GET',
    headers: { Authorization: `Bearer ${user.idToken}` },
  });
  if (adminRes.ok) {
    const adminJson = (await adminRes.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    const roleVal = adminJson.fields?.role?.stringValue || 'main';
    return {
      ok: true,
      isMainAdmin: roleVal !== 'office_admin',
      isOfficeAdmin: roleVal === 'office_admin',
    };
  }

  // Otherwise require an approved worker profile
  const workerRes = await fetch(getFirestoreDocumentUrl('workers', user.uid), {
    method: 'GET',
    headers: { Authorization: `Bearer ${user.idToken}` },
  });
  if (!workerRes.ok) {
    const detail = await workerRes.text().catch(() => '');
    console.error(
      `Uploader check: workers/${user.uid} lookup failed with HTTP ${workerRes.status}`,
      detail.slice(0, 300)
    );
    const reason =
      workerRes.status === 404
        ? 'no worker profile found in the database the server uses'
        : workerRes.status === 403
          ? 'database rules denied reading the worker profile'
          : 'database lookup failed';
    return {
      ok: false,
      error: `Only approved field workers and administrators can upload field photos. (${reason}; HTTP ${workerRes.status}; db ${
        firebaseConfig.firestoreDatabaseId || '(default)'
      })`,
    };
  }
  const workerJson = (await workerRes.json()) as {
    fields?: {
      status?: { stringValue?: string };
      fullName?: { stringValue?: string };
      employeeId?: { stringValue?: string };
    };
  };
  if (workerJson.fields?.status?.stringValue !== 'approved') {
    return {
      ok: false,
      error: 'Your field worker account must be approved before uploading photos.',
    };
  }
  return {
    ok: true,
    isMainAdmin: false,
    isOfficeAdmin: false,
    workerName: workerJson.fields?.fullName?.stringValue,
    employeeId: workerJson.fields?.employeeId?.stringValue,
  };
}

function buildEmployeeDriveFolderName(
  workerName: string,
  employeeId: string
): string {
  const cleanName = workerName
    .replace(/[/\\:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const cleanId = employeeId
    .replace(/[/\\:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
  if (cleanName && cleanId && cleanId.toUpperCase() !== 'OCA') {
    return `${cleanName} (${cleanId})`.slice(0, 115);
  }
  return cleanName || cleanId || 'Field Employee';
}

const employeeSubfolderCache = new Map<
  string,
  { id: string; name: string; webViewLink: string }
>();

async function findOrCreateDriveSubfolderServer(
  accessToken: string,
  parentFolderId: string,
  subfolderName: string
): Promise<
  | { ok: true; id: string; name: string; webViewLink: string }
  | { ok: false; status: number; error: string }
> {
  const cleanName = subfolderName.trim().slice(0, 115) || 'Field Employee';
  const cacheKey = `${parentFolderId}::${cleanName.toLowerCase()}`;
  const cached = employeeSubfolderCache.get(cacheKey);
  if (cached) {
    return { ok: true, ...cached };
  }

  const escapedName = cleanName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const query = encodeURIComponent(
    `name='${escapedName}' and '${parentFolderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name,webViewLink)&pageSize=1`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (searchRes.status === 401) {
    return { ok: false, status: 401, error: 'Google Drive session expired.' };
  }
  if (!searchRes.ok) {
    const errText = await searchRes.text().catch(() => '');
    return {
      ok: false,
      status: searchRes.status,
      error: `Unable to look up employee folder "${cleanName}" (${searchRes.status})${
        errText ? `: ${errText.slice(0, 120)}` : ''
      }`,
    };
  }
  const searchJson = (await searchRes.json()) as {
    files?: Array<{ id?: string; name?: string; webViewLink?: string }>;
  };
  const existing = searchJson.files?.[0];
  if (existing?.id && isValidDriveId(existing.id)) {
    const result = {
      id: existing.id,
      name: existing.name || cleanName,
      webViewLink:
        existing.webViewLink &&
        existing.webViewLink.startsWith('https://drive.google.com/')
          ? existing.webViewLink
          : `https://drive.google.com/drive/folders/${existing.id}`,
    };
    employeeSubfolderCache.set(cacheKey, result);
    return { ok: true, ...result };
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentFolderId],
      }),
    }
  );
  if (createRes.status === 401) {
    return { ok: false, status: 401, error: 'Google Drive session expired.' };
  }
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    return {
      ok: false,
      status: createRes.status,
      error: `Unable to create employee folder "${cleanName}" (${createRes.status})${
        errText ? `: ${errText.slice(0, 120)}` : ''
      }`,
    };
  }
  const created = (await createRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
  };
  if (!created.id || !isValidDriveId(created.id)) {
    return {
      ok: false,
      status: 502,
      error: `Google Drive did not return a valid folder ID for "${cleanName}".`,
    };
  }
  const result = {
    id: created.id,
    name: created.name || cleanName,
    webViewLink:
      created.webViewLink &&
      created.webViewLink.startsWith('https://drive.google.com/')
        ? created.webViewLink
        : `https://drive.google.com/drive/folders/${created.id}`,
  };
  employeeSubfolderCache.set(cacheKey, result);
  return { ok: true, ...result };
}

async function fetchStoredDriveConfigFromFirestore(
  idToken: string
): Promise<{
  folderId: string;
  folderName: string;
  ownerEmail: string;
} | null> {
  try {
    const res = await fetch(
      getFirestoreDocumentUrl('app_settings', 'drive_storage'),
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      fields?: {
        folderId?: { stringValue?: string };
        folderName?: { stringValue?: string };
        ownerEmail?: { stringValue?: string };
      };
    };
    const folderId = json.fields?.folderId?.stringValue || '';
    if (!isValidDriveId(folderId)) return null;
    return {
      folderId,
      folderName:
        json.fields?.folderName?.stringValue || DEFAULT_DRIVE_FOLDER_NAME,
      ownerEmail:
        json.fields?.ownerEmail?.stringValue || BOOTSTRAP_ADMIN_EMAIL,
    };
  } catch {
    return null;
  }
}

export async function createApp(): Promise<{
  app: express.Express;
  httpServer: http.Server;
}> {
  const app = express();
  const httpServer = http.createServer(app);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const configuredAppOrigin = (() => {
    const raw = (process.env.APP_URL || '').trim();
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:') return parsed.origin;
    } catch {
      // ignore invalid APP_URL
    }
    return null;
  })();

  app.use((req, res, next) => {
    const forwardedProtoHeader = req.headers['x-forwarded-proto'];
    const forwardedProto =
      typeof forwardedProtoHeader === 'string'
        ? forwardedProtoHeader.split(',')[0].trim().toLowerCase()
        : '';
    const hostHeader = (req.get('host') || '').trim();
    const hostname = hostHeader.split(':')[0].toLowerCase();
    const isLocalHost =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0';
    const safePath =
      req.originalUrl.startsWith('/') && !req.originalUrl.startsWith('//')
        ? req.originalUrl
        : '/';

    if (forwardedProto === 'http' && !isLocalHost) {
      if (configuredAppOrigin) {
        res.redirect(301, `${configuredAppOrigin}${safePath}`);
        return;
      }
      if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(hostHeader)) {
        res.redirect(301, `https://${hostHeader}${safePath}`);
        return;
      }
    }

    if (
      req.secure ||
      forwardedProto === 'https' ||
      process.env.NODE_ENV === 'production'
    ) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), geolocation=(self), microphone=()'
    );
    next();
  });

  app.use('/api', apiRateLimiter);
  app.use('/api/drive/upload-photo', express.json({ limit: '6mb' }));
  app.use('/api', express.json({ limit: '512kb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'oca-fieldwork-api' });
  });

  app.get('/api/maps/config', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }

      const apiKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();

      res.json({
        configured: Boolean(apiKey),
        apiKey: apiKey || null,
      });
    } catch {
      res.status(500).json({
        error: 'Unable to load Google Maps configuration from backend.',
      });
    }
  });

  // Central Main-Account-Only Google Drive Backend Routes:
  // ONLY the Main Account (ocagmesystem@gmail.com) connects Google Drive.
  // Field workers NEVER authenticate with Google Drive — they send photos to the backend
  // with their Firebase Auth token and the backend uploads strictly to ocagmesystem@gmail.com's Drive.

  app.get('/api/drive/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const userVerification = await verifyFirebaseUser(req);
      if (!userVerification.ok) {
        res
          .status(userVerification.status)
          .json({ error: userVerification.error });
        return;
      }

      const webhook = getConfiguredMainDriveWebhook();
      if (webhook) {
        res.json({
          ready: true,
          mode: 'webhook',
          ownerEmail: BOOTSTRAP_ADMIN_EMAIL,
          connectedAtIso: null,
        });
        return;
      }

      if (!mainAccountDriveRelay) {
        const headerDriveToken = extractGoogleDriveToken(req);
        if (
          headerDriveToken &&
          MAIN_ADMIN_EMAILS.has(userVerification.user.email)
        ) {
          await verifyAndCacheMainAccountDriveToken(headerDriveToken);
        }
      }

      if (mainAccountDriveRelay) {
        res.json({
          ready: true,
          mode: 'main_session',
          ownerEmail: mainAccountDriveRelay.ownerEmail,
          connectedAtIso: mainAccountDriveRelay.connectedAtIso,
        });
        return;
      }

      res.json({
        ready: false,
        mode: 'disconnected',
        ownerEmail: BOOTSTRAP_ADMIN_EMAIL,
        connectedAtIso: null,
      });
    } catch {
      res
        .status(500)
        .json({ error: 'Unable to check central Google Drive status.' });
    }
  });

  app.post('/api/drive/activate-relay', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isPrimaryMainAccount) {
        res.status(403).json({
          error: `Only the Primary Main Account (${PRIMARY_MAIN_ADMIN_EMAIL}) can activate central Google Drive storage.`,
        });
        return;
      }

      const driveToken = extractGoogleDriveToken(req);
      if (!driveToken) {
        res.status(401).json({
          error: 'Google Drive access token is missing.',
          driveAuthExpired: true,
        });
        return;
      }

      const mainCheck = await verifyAndCacheMainAccountDriveToken(driveToken);
      if (!mainCheck.ok) {
        if (mainCheck.driveAuthExpired) {
          mainAccountDriveRelay = null;
        }
        res.status(mainCheck.status).json({
          error: mainCheck.error,
          driveAuthExpired: mainCheck.driveAuthExpired,
        });
        return;
      }

      res.json({
        ok: true,
        email: mainCheck.email,
        relayActive: true,
        connectedAtIso: mainAccountDriveRelay?.connectedAtIso || new Date().toISOString(),
      });
    } catch {
      res.status(500).json({
        error: 'Unable to activate Main Account Google Drive relay on backend.',
      });
    }
  });

  app.get('/api/drive/about', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isPrimaryMainAccount) {
        res.status(403).json({
          error: `Only the Primary Main Account (${PRIMARY_MAIN_ADMIN_EMAIL}) can connect central Google Drive storage.`,
        });
        return;
      }

      const driveToken = extractGoogleDriveToken(req);
      if (!driveToken) {
        res.status(401).json({
          error: 'Google Drive access token is missing.',
          driveAuthExpired: true,
        });
        return;
      }

      const about = await fetchDriveAboutServer(driveToken);
      if (!about.ok) {
        res.status(about.driveAuthExpired ? 401 : 502).json({
          error: about.driveAuthExpired
            ? 'Your Google Drive session expired. Please reconnect Google Drive.'
            : `Google Drive account check failed (${about.status}).`,
          driveAuthExpired: about.driveAuthExpired,
        });
        return;
      }

      const normalized = (about.email || '').trim().toLowerCase();
      if (normalized === BOOTSTRAP_ADMIN_EMAIL) {
        mainAccountDriveRelay = {
          accessToken: driveToken,
          ownerEmail: normalized,
          connectedAtIso: new Date().toISOString(),
        };
      }

      res.json({
        email: about.email,
        displayName: about.displayName,
        relayActive: normalized === BOOTSTRAP_ADMIN_EMAIL,
        connectedAtIso: mainAccountDriveRelay?.connectedAtIso || null,
      });
    } catch {
      res
        .status(500)
        .json({ error: 'Unable to verify Google Drive account on backend.' });
    }
  });

  app.post('/api/drive/setup-folder', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isPrimaryMainAccount) {
        res.status(403).json({
          error: `Only the Primary Main Account (${PRIMARY_MAIN_ADMIN_EMAIL}) can configure central Google Drive storage.`,
        });
        return;
      }

      const driveToken =
        extractGoogleDriveToken(req) || mainAccountDriveRelay?.accessToken || null;
      if (!driveToken) {
        res.status(401).json({
          error: `Connect the Main Account Google Drive (${BOOTSTRAP_ADMIN_EMAIL}) first.`,
          driveAuthExpired: true,
        });
        return;
      }

      const mainCheck = await verifyAndCacheMainAccountDriveToken(driveToken);
      if (!mainCheck.ok) {
        if (mainCheck.driveAuthExpired) {
          mainAccountDriveRelay = null;
        }
        res.status(mainCheck.status).json({
          error: mainCheck.error,
          driveAuthExpired: mainCheck.driveAuthExpired,
        });
        return;
      }

      const body = (req.body || {}) as {
        expectedMainEmail?: unknown;
        folderName?: unknown;
        existingFolderIdOrUrl?: unknown;
        sharingMode?: unknown;
        approvedWorkerEmails?: unknown;
      };

      const sharingMode =
        body.sharingMode === 'approved_workers'
          ? 'approved_workers'
          : 'anyone_writer';
      const expectedEmail = BOOTSTRAP_ADMIN_EMAIL;
      const activeEmail = mainCheck.email;

      const desiredName =
        (typeof body.folderName === 'string'
          ? body.folderName.trim().slice(0, 150)
          : '') || DEFAULT_DRIVE_FOLDER_NAME;

      let folderId = '';
      let resolvedFolderName = desiredName;

      const existingInput =
        typeof body.existingFolderIdOrUrl === 'string'
          ? body.existingFolderIdOrUrl.trim()
          : '';

      if (existingInput) {
        const parsedId = parseDriveFolderIdServer(existingInput);
        if (!parsedId) {
          res.status(400).json({
            error:
              'Enter a valid Google Drive folder URL (https://drive.google.com/drive/folders/...) or folder ID.',
          });
          return;
        }

        const inspectRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            parsedId
          )}?fields=id,name,mimeType,trashed,owners(emailAddress)&supportsAllDrives=true`,
          {
            headers: {
              Authorization: `Bearer ${driveToken}`,
            },
          }
        );

        if (inspectRes.status === 401) {
          mainAccountDriveRelay = null;
          res.status(401).json({
            error:
              'Your Google Drive session expired. Please reconnect the Main Account Google Drive.',
            driveAuthExpired: true,
          });
          return;
        }
        if (!inspectRes.ok) {
          res.status(400).json({
            error: `Could not access that Google Drive folder (${inspectRes.status}). Make sure it exists in ${expectedEmail}'s Google Drive.`,
          });
          return;
        }

        const info = (await inspectRes.json()) as {
          id?: string;
          name?: string;
          mimeType?: string;
          trashed?: boolean;
          owners?: Array<{ emailAddress?: string }>;
        };

        if (
          !info.id ||
          info.trashed ||
          info.mimeType !== 'application/vnd.google-apps.folder'
        ) {
          res.status(400).json({
            error: 'The provided Google Drive link is not an active folder.',
          });
          return;
        }

        const ownedByMain = (info.owners || []).some(
          (o) => (o.emailAddress || '').trim().toLowerCase() === expectedEmail
        );
        if (!ownedByMain) {
          res.status(403).json({
            error: `That folder is not owned by the Main Account (${expectedEmail}). Select a folder inside ${expectedEmail}'s Google Drive.`,
          });
          return;
        }

        folderId = info.id;
        resolvedFolderName = (info.name || desiredName).slice(0, 150);
      } else {
        const escapedName = escapeDriveQueryValue(desiredName);
        const query = `name='${escapedName}' and mimeType='application/vnd.google-apps.folder' and trashed=false and 'me' in owners`;
        const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
          query
        )}&fields=files(id,name)&spaces=drive&pageSize=5`;

        const searchRes = await fetch(searchUrl, {
          headers: {
            Authorization: `Bearer ${driveToken}`,
          },
        });

        if (searchRes.status === 401) {
          mainAccountDriveRelay = null;
          res.status(401).json({
            error:
              'Your Google Drive session expired. Please reconnect the Main Account Google Drive.',
            driveAuthExpired: true,
          });
          return;
        }
        if (!searchRes.ok) {
          const errText = await searchRes.text().catch(() => '');
          res.status(502).json({
            error: `Google Drive folder lookup failed (${searchRes.status})${
              errText ? `: ${errText.slice(0, 120)}` : ''
            }`,
          });
          return;
        }

        const searchJson = (await searchRes.json()) as {
          files?: Array<{ id?: string; name?: string }>;
        };

        if (searchJson.files?.[0]?.id) {
          folderId = searchJson.files[0].id;
          resolvedFolderName = (searchJson.files[0].name || desiredName).slice(
            0,
            150
          );
        } else {
          const createRes = await fetch(
            'https://www.googleapis.com/drive/v3/files?fields=id,name',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${driveToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                name: desiredName,
                mimeType: 'application/vnd.google-apps.folder',
                description: `Central Main Account (${expectedEmail}) field photo storage for Office of the City Agriculturist Fieldwork APP.`,
              }),
            }
          );

          if (createRes.status === 401) {
            mainAccountDriveRelay = null;
            res.status(401).json({
              error:
                'Your Google Drive session expired. Please reconnect the Main Account Google Drive.',
              driveAuthExpired: true,
            });
            return;
          }
          if (!createRes.ok) {
            const errText = await createRes.text().catch(() => '');
            res.status(502).json({
              error: `Could not create "${desiredName}" folder in ${expectedEmail}'s Google Drive (${createRes.status})${
                errText ? `: ${errText.slice(0, 120)}` : ''
              }`,
            });
            return;
          }

          const created = (await createRes.json()) as {
            id?: string;
            name?: string;
          };
          if (!created.id) {
            res.status(502).json({
              error: 'Google Drive did not return a folder ID.',
            });
            return;
          }
          folderId = created.id;
          resolvedFolderName = (created.name || desiredName).slice(0, 150);
        }
      }

      let sharedCount = 0;
      let failedShareCount = 0;

      if (sharingMode === 'approved_workers') {
        const workerEmails = normalizeEmailList(body.approvedWorkerEmails).filter(
          (e) => e !== expectedEmail
        );
        if (workerEmails.length > 0) {
          const shareResult = await shareDriveFolderWithEmailsServer(
            driveToken,
            folderId,
            workerEmails
          );
          if (shareResult.authExpired) {
            mainAccountDriveRelay = null;
            res.status(401).json({
              error:
                'Your Google Drive session expired. Reconnect the Main Account Google Drive and try again.',
              driveAuthExpired: true,
            });
            return;
          }
          sharedCount = shareResult.shared;
          failedShareCount = shareResult.failed;
        }
      }

      res.json({
        ownerEmail: activeEmail,
        folderId,
        folderName: resolvedFolderName,
        folderUrl: `https://drive.google.com/drive/folders/${folderId}`,
        sharedCount,
        failedShareCount,
      });
    } catch {
      res.status(500).json({
        error: 'Failed to configure Main Account Google Drive folder on backend.',
      });
    }
  });

  app.post('/api/drive/share-folder', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isPrimaryMainAccount) {
        res.status(403).json({
          error: `Only the Primary Main Account (${PRIMARY_MAIN_ADMIN_EMAIL}) can share central Google Drive folder permissions.`,
        });
        return;
      }

      const driveToken =
        extractGoogleDriveToken(req) || mainAccountDriveRelay?.accessToken || null;
      if (!driveToken) {
        res.status(401).json({
          error:
            'Connect the Main Account Google Drive before sharing folder access.',
          driveAuthExpired: true,
        });
        return;
      }

      const body = (req.body || {}) as {
        folderId?: unknown;
        workerEmails?: unknown;
      };
      if (!isValidDriveId(body.folderId)) {
        res.status(400).json({ error: 'Valid Google Drive folderId is required.' });
        return;
      }

      const emails = normalizeEmailList(body.workerEmails);
      const shareResult = await shareDriveFolderWithEmailsServer(
        driveToken,
        body.folderId,
        emails
      );

      if (shareResult.authExpired) {
        mainAccountDriveRelay = null;
        res.status(401).json({
          error:
            'Your Google Drive session expired. Reconnect the Main Account Google Drive and try again.',
          driveAuthExpired: true,
        });
        return;
      }

      res.json({
        shared: shareResult.shared,
        failed: shareResult.failed,
      });
    } catch {
      res.status(500).json({
        error: 'Unable to share Google Drive folder from backend.',
      });
    }
  });

  app.post('/api/drive/upload-photo', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const userVerification = await verifyFirebaseUser(req);
      if (!userVerification.ok) {
        res
          .status(userVerification.status)
          .json({ error: userVerification.error });
        return;
      }

      const uploaderCheck = await verifyAuthorizedUploader(userVerification.user);
      if (!uploaderCheck.ok) {
        res.status(403).json({ error: uploaderCheck.error });
        return;
      }

      const webhook = getConfiguredMainDriveWebhook();

      // If webhook is not configured and Main Admin sent a fresh Drive token, verify it belongs to BOOTSTRAP_ADMIN_EMAIL and refresh server relay
      const headerDriveToken = extractGoogleDriveToken(req);
      if (!webhook && headerDriveToken && uploaderCheck.isMainAdmin) {
        const mainCheck =
          await verifyAndCacheMainAccountDriveToken(headerDriveToken);
        if (!mainCheck.ok) {
          res.status(mainCheck.status).json({
            error: mainCheck.error,
            driveAuthExpired: mainCheck.driveAuthExpired,
          });
          return;
        }
      }

      const body = (req.body || {}) as {
        folderId?: unknown;
        folderName?: unknown;
        ownerEmail?: unknown;
        activityId?: unknown;
        barangay?: unknown;
        activityType?: unknown;
        activityDate?: unknown;
        timeLogged?: unknown;
        workerName?: unknown;
        employeeId?: unknown;
        latitude?: unknown;
        longitude?: unknown;
        imageData?: unknown;
      };

      // Resolve authoritative central folder from Firestore app_settings/drive_storage
      const storedConfig = await fetchStoredDriveConfigFromFirestore(
        userVerification.user.idToken
      );
      const targetFolderId =
        storedConfig?.folderId ||
        (uploaderCheck.isMainAdmin && isValidDriveId(body.folderId)
          ? body.folderId
          : '');
      const folderName =
        storedConfig?.folderName ||
        (typeof body.folderName === 'string'
          ? body.folderName.trim().slice(0, 150)
          : '') ||
        DEFAULT_DRIVE_FOLDER_NAME;

      if (!isValidDriveId(targetFolderId)) {
        res.status(503).json({
          error: `Main Account Google Drive storage (${BOOTSTRAP_ADMIN_EMAIL}) has not been initialized yet. Ask the Main Administrator to set up the central folder in Admin Portal → Drive Storage.`,
          mainDriveNotConfigured: true,
        });
        return;
      }

      if (!isValidDriveId(body.activityId)) {
        res.status(400).json({ error: 'Valid activityId is required.' });
        return;
      }

      // Enforce record-first invariant: NEVER upload a photo to Google Drive unless
      // the corresponding field_activities/{activityId} record is already committed in Firestore.
      const activityDocRes = await fetch(
        getFirestoreDocumentUrl('field_activities', body.activityId),
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${userVerification.user.idToken}` },
        }
      );
      if (!activityDocRes.ok) {
        const detail = await activityDocRes.text().catch(() => '');
        console.error(
          `Blocked Drive upload: field_activities/${body.activityId} lookup returned HTTP ${activityDocRes.status}`,
          detail.slice(0, 200)
        );
        res.status(activityDocRes.status === 404 ? 409 : 403).json({
          error:
            activityDocRes.status === 404
              ? 'Activity record must be saved in Field Activities before uploading the photo to Google Drive.'
              : 'You do not have permission to attach a photo to this Field Activity record.',
          activityRecordMissing: activityDocRes.status === 404,
        });
        return;
      }

      const activityDocJson = (await activityDocRes.json()) as {
        fields?: {
          workerId?: { stringValue?: string };
          workerName?: { stringValue?: string };
          employeeId?: { stringValue?: string };
          photoStorage?: { stringValue?: string };
          driveFolderId?: { stringValue?: string };
          driveFileId?: { stringValue?: string };
          driveFilePath?: { stringValue?: string };
          driveWebViewLink?: { stringValue?: string };
          driveImageUrl?: { stringValue?: string };
        };
      };
      const savedFields = activityDocJson.fields || {};
      if (
        !uploaderCheck.isMainAdmin &&
        savedFields.workerId?.stringValue &&
        savedFields.workerId.stringValue !== userVerification.user.uid
      ) {
        res.status(403).json({
          error: 'You can only upload photos for your own Field Activity records.',
        });
        return;
      }

      // Idempotency guard: if this record already has a linked Drive photo, return it without re-uploading.
      const existingDriveFileId = savedFields.driveFileId?.stringValue;
      if (
        savedFields.photoStorage?.stringValue === 'google_drive' &&
        existingDriveFileId &&
        isValidDriveId(existingDriveFileId)
      ) {
        res.json({
          driveFolderId:
            savedFields.driveFolderId?.stringValue &&
            isValidDriveId(savedFields.driveFolderId.stringValue)
              ? savedFields.driveFolderId.stringValue
              : targetFolderId,
          driveFileId: existingDriveFileId,
          driveFilePath:
            savedFields.driveFilePath?.stringValue ||
            `${folderName}/${body.activityId}.jpg`,
          driveWebViewLink:
            savedFields.driveWebViewLink?.stringValue ||
            `https://drive.google.com/file/d/${existingDriveFileId}/view`,
          driveImageUrl:
            savedFields.driveImageUrl?.stringValue ||
            `https://drive.google.com/thumbnail?id=${existingDriveFileId}&sz=w1600`,
          firestoreLinked: true,
        });
        return;
      }

      if (typeof body.imageData !== 'string') {
        res.status(400).json({ error: 'Photo data is required.' });
        return;
      }

      const decoded = decodeDataUrlImage(body.imageData);
      if (!decoded) {
        res.status(400).json({
          error: 'Photo must be a valid base64 JPEG/PNG/WebP image under 4MB.',
        });
        return;
      }

      const barangay =
        typeof body.barangay === 'string'
          ? body.barangay.trim().slice(0, 80)
          : 'Maasin';
      const activityType =
        typeof body.activityType === 'string'
          ? body.activityType.trim().slice(0, 80)
          : 'Field Activity';
      const activityDate =
        typeof body.activityDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(body.activityDate)
          ? body.activityDate
          : new Date().toISOString().slice(0, 10);
      const timeLogged =
        typeof body.timeLogged === 'string'
          ? body.timeLogged.replace(/[^0-9]/g, '').slice(0, 4) || '0000'
          : '0000';
      const workerName =
        (savedFields.workerName?.stringValue &&
          savedFields.workerName.stringValue.trim()) ||
        (uploaderCheck.workerName && uploaderCheck.workerName.trim()) ||
        (typeof body.workerName === 'string' && body.workerName.trim()) ||
        userVerification.user.email;
      const employeeId =
        (savedFields.employeeId?.stringValue &&
          savedFields.employeeId.stringValue.trim()) ||
        (uploaderCheck.employeeId && uploaderCheck.employeeId.trim()) ||
        (typeof body.employeeId === 'string' && body.employeeId.trim()) ||
        'OCA';
      const safeWorkerName = workerName.slice(0, 100);
      const safeEmployeeId = employeeId.slice(0, 40);
      const employeeFolderName = buildEmployeeDriveFolderName(
        safeWorkerName,
        safeEmployeeId
      );
      const latitude =
        typeof body.latitude === 'number' && Number.isFinite(body.latitude)
          ? body.latitude
          : 0;
      const longitude =
        typeof body.longitude === 'number' && Number.isFinite(body.longitude)
          ? body.longitude
          : 0;

      const barangaySlug = sanitizeFileSegmentServer(barangay);
      const fileName = `OCA_${barangaySlug}_${activityDate}_${timeLogged}_${body.activityId}.jpg`;
      const description = `Brgy. ${barangay} | ${activityType} | ${safeWorkerName} (${safeEmployeeId}) | GPS ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;

      // Path 1: Permanent server-side Google Apps Script uploader owned by ocagmesystem@gmail.com (if configured)
      if (webhook) {
        const hookRes = await callAppsScriptWebhook(webhook.url, {
          action: 'upload',
          secret: webhook.secret,
          folderId: targetFolderId,
          subfolderName: employeeFolderName,
          fileName,
          mimeType: decoded.mimeType,
          description,
          imageBase64: decoded.base64,
        });
        if (!hookRes.ok) {
          const readableErr = extractReadableRelayError(hookRes.text);
          console.error(
            `Drive relay returned HTTP ${hookRes.status} (finalUrl ${hookRes.finalUrl}, folder ${targetFolderId}):`,
            readableErr
          );
          res.status(502).json({
            error: `Central Google Drive upload relay returned ${hookRes.status}.${
              readableErr ? ` Relay said: ${readableErr}` : ''
            }`,
          });
          return;
        }
        const hookText = hookRes.text;
        let hookData: {
          fileId?: string;
          folderId?: string;
          folderName?: string;
          name?: string;
          webViewLink?: string;
          error?: string;
        } = {};
        try {
          hookData = JSON.parse(hookText);
        } catch {
          hookData = {};
        }
        if (!hookData.fileId || !isValidDriveId(hookData.fileId)) {
          const snippet = extractReadableRelayError(hookText);
          console.error(
            `Drive relay did not return a file ID (HTTP ${hookRes.status}, finalUrl ${hookRes.finalUrl}, folder ${targetFolderId}):`,
            snippet
          );
          res.status(502).json({
            error: `Central Google Drive upload relay did not return a valid file ID. Relay said: ${
              hookData.error || snippet || '(empty response)'
            }`,
          });
          return;
        }
        const driveFileId = hookData.fileId;
        const resolvedFolderId =
          hookData.folderId && isValidDriveId(hookData.folderId)
            ? hookData.folderId
            : targetFolderId;
        const resolvedSubfolderSegment =
          hookData.folderId && isValidDriveId(hookData.folderId)
            ? (hookData.folderName || employeeFolderName).trim()
            : '';
        const driveFilePath = resolvedSubfolderSegment
          ? `${folderName}/${resolvedSubfolderSegment}/${hookData.name || fileName}`.slice(
              0,
              300
            )
          : `${folderName}/${hookData.name || fileName}`.slice(0, 300);
        const driveWebViewLink = (
          hookData.webViewLink &&
          hookData.webViewLink.startsWith('https://drive.google.com/')
            ? hookData.webViewLink
            : `https://drive.google.com/file/d/${driveFileId}/view`
        ).slice(0, 500);
        const driveImageUrl = `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w1600`;

        const linkResult = await linkDrivePhotoToFirestoreActivity({
          idToken: userVerification.user.idToken,
          uid: userVerification.user.uid,
          activityId: body.activityId,
          driveFolderId: resolvedFolderId,
          driveFileId,
          driveFilePath,
          driveWebViewLink,
          driveImageUrl,
          existingFields: savedFields as Record<string, unknown>,
        });

        res.json({
          driveFolderId: resolvedFolderId,
          driveFileId,
          driveFilePath,
          driveWebViewLink,
          driveImageUrl,
          firestoreLinked: linkResult.ok,
          ...(!linkResult.ok ? { firestoreLinkError: linkResult.error } : {}),
        });
        return;
      }

      // Path 2: Active Main Account (ocagmesystem@gmail.com) Drive relay token held in backend memory
      const mainDriveToken = mainAccountDriveRelay?.accessToken || null;
      if (!mainDriveToken) {
        res.status(503).json({
          error: `Main Account Google Drive (${BOOTSTRAP_ADMIN_EMAIL}) is not connected on the backend yet. Ask the Main Administrator to connect Google Drive in Admin Portal → Drive Storage. Your photo is safely saved in the offline queue.`,
          driveAuthExpired: uploaderCheck.isMainAdmin,
          mainDriveOffline: true,
        });
        return;
      }

      // Automatically find or create the employee's designated subfolder inside the central folder
      const employeeSubfolder = await findOrCreateDriveSubfolderServer(
        mainDriveToken,
        targetFolderId,
        employeeFolderName
      );
      if (!employeeSubfolder.ok) {
        if (employeeSubfolder.status === 401) {
          mainAccountDriveRelay = null;
          res.status(503).json({
            error: `Main Account Google Drive (${BOOTSTRAP_ADMIN_EMAIL}) session expired. Ask the Main Administrator to reconnect Google Drive in Admin Portal → Drive Storage.`,
            driveAuthExpired: uploaderCheck.isMainAdmin,
            mainDriveOffline: true,
          });
          return;
        }
        res.status(employeeSubfolder.status >= 400 ? employeeSubfolder.status : 502).json({
          error: employeeSubfolder.error,
        });
        return;
      }

      const uploadParentFolderId = employeeSubfolder.id;
      const uploadSubfolderName = employeeSubfolder.name;

      const metadata = {
        name: fileName,
        parents: [uploadParentFolderId],
        mimeType: decoded.mimeType,
        description,
      };

      const boundary = `oca_srv_boundary_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 10)}`;
      const preamble = Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
          metadata
        )}\r\n--${boundary}\r\nContent-Type: ${decoded.mimeType}\r\n\r\n`,
        'utf8'
      );
      const closing = Buffer.from(`\r\n--${boundary}--`, 'utf8');
      const multipartBody = Buffer.concat([preamble, decoded.buffer, closing]);

      const uploadRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,webContentLink,thumbnailLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${mainDriveToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
        }
      );

      if (uploadRes.status === 401) {
        mainAccountDriveRelay = null;
        res.status(503).json({
          error: `Main Account Google Drive (${BOOTSTRAP_ADMIN_EMAIL}) session expired. Ask the Main Administrator to reconnect Google Drive in Admin Portal → Drive Storage.`,
          driveAuthExpired: uploaderCheck.isMainAdmin,
          mainDriveOffline: true,
        });
        return;
      }

      if (uploadRes.status === 403 || uploadRes.status === 404) {
        res.status(uploadRes.status).json({
          error: `Unable to upload into ${BOOTSTRAP_ADMIN_EMAIL}'s Google Drive folder ("${folderName}"). Ask the Main Administrator to verify the folder in Admin Portal → Drive Storage. (${uploadRes.status})`,
        });
        return;
      }

      if (!uploadRes.ok) {
        const errText = await uploadRes.text().catch(() => '');
        res.status(502).json({
          error: `Google Drive photo upload failed (${uploadRes.status})${
            errText ? `: ${errText.slice(0, 140)}` : ''
          }`,
        });
        return;
      }

      const uploaded = (await uploadRes.json()) as {
        id?: string;
        name?: string;
        webViewLink?: string;
      };
      if (!uploaded.id || !isValidDriveId(uploaded.id)) {
        res.status(502).json({
          error: 'Google Drive upload completed without returning a file ID.',
        });
        return;
      }

      // Grant anyone-with-link read-only permission so Admins can inspect the photo via the Firestore link
      try {
        await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            uploaded.id
          )}/permissions?supportsAllDrives=true`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${mainDriveToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              role: 'reader',
              type: 'anyone',
            }),
          }
        );
      } catch {
        // Non-fatal if domain restricts anyone-with-link sharing
      }

      const driveFileId = uploaded.id;
      const driveWebViewLink = (
        uploaded.webViewLink &&
        uploaded.webViewLink.startsWith('https://drive.google.com/')
          ? uploaded.webViewLink
          : `https://drive.google.com/file/d/${driveFileId}/view`
      ).slice(0, 500);
      const driveImageUrl = `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w1600`;
      const driveFilePath = `${folderName}/${uploadSubfolderName}/${
        uploaded.name || fileName
      }`.slice(0, 300);

      const linkResult = await linkDrivePhotoToFirestoreActivity({
        idToken: userVerification.user.idToken,
        uid: userVerification.user.uid,
        activityId: body.activityId,
        driveFolderId: uploadParentFolderId,
        driveFileId,
        driveFilePath,
        driveWebViewLink,
        driveImageUrl,
        existingFields: savedFields as Record<string, unknown>,
      });

      res.json({
        driveFolderId: uploadParentFolderId,
        driveFileId,
        driveFilePath,
        driveWebViewLink,
        driveImageUrl,
        firestoreLinked: linkResult.ok,
        ...(!linkResult.ok ? { firestoreLinkError: linkResult.error } : {}),
      });
    } catch {
      res.status(500).json({
        error: 'Unable to upload field photo to Main Account Google Drive via backend.',
      });
    }
  });

  interface DriveRelinkResult {
    status: 'synced' | 'pending' | 'failed';
    activityId: string;
    httpStatus: number;
    error?: string;
    driveFields?: {
      hasPhoto: true;
      photoStorage: 'google_drive';
      driveFolderId: string;
      driveFileId: string;
      driveFilePath: string;
      driveWebViewLink: string;
      driveImageUrl: string;
    };
  }

  async function findAndLinkDrivePhotoServer(params: {
    activityId: string;
    user: VerifiedUserContext;
    uploader: {
      isMainAdmin: boolean;
      workerName?: string;
      employeeId?: string;
    };
    allowOfficeAdminScope: boolean;
    storedConfig: { folderId: string; folderName: string } | null;
  }): Promise<DriveRelinkResult> {
    const { activityId, user, uploader, allowOfficeAdminScope, storedConfig } = params;

    const activityDocRes = await fetch(
      getFirestoreDocumentUrl('field_activities', activityId),
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${user.idToken}` },
      }
    );
    if (!activityDocRes.ok) {
      return {
        status: 'failed',
        activityId,
        httpStatus: activityDocRes.status === 404 ? 404 : 403,
        error:
          activityDocRes.status === 404
            ? 'Field activity record was not found in Firestore.'
            : 'You do not have permission to access this Field Activity record.',
      };
    }

    const activityDocJson = (await activityDocRes.json()) as {
      fields?: {
        workerId?: { stringValue?: string };
        workerName?: { stringValue?: string };
        employeeId?: { stringValue?: string };
        photoStorage?: { stringValue?: string };
        driveFolderId?: { stringValue?: string };
        driveFileId?: { stringValue?: string };
        driveFilePath?: { stringValue?: string };
        driveWebViewLink?: { stringValue?: string };
        driveImageUrl?: { stringValue?: string };
      };
    };
    const savedFields = activityDocJson.fields || {};
    if (
      !uploader.isMainAdmin &&
      !allowOfficeAdminScope &&
      savedFields.workerId?.stringValue &&
      savedFields.workerId.stringValue !== user.uid
    ) {
      return {
        status: 'failed',
        activityId,
        httpStatus: 403,
        error: 'You can only link photos for your own Field Activity records.',
      };
    }

    const existingDriveFileId = savedFields.driveFileId?.stringValue;
    if (
      savedFields.photoStorage?.stringValue === 'google_drive' &&
      existingDriveFileId &&
      isValidDriveId(existingDriveFileId)
    ) {
      return {
        status: 'synced',
        activityId,
        httpStatus: 200,
        driveFields: {
          hasPhoto: true,
          photoStorage: 'google_drive',
          driveFolderId:
            savedFields.driveFolderId?.stringValue &&
            isValidDriveId(savedFields.driveFolderId.stringValue)
              ? savedFields.driveFolderId.stringValue
              : '',
          driveFileId: existingDriveFileId,
          driveFilePath:
            savedFields.driveFilePath?.stringValue ||
            `${DEFAULT_DRIVE_FOLDER_NAME}/${activityId}.jpg`,
          driveWebViewLink:
            savedFields.driveWebViewLink?.stringValue ||
            `https://drive.google.com/file/d/${existingDriveFileId}/view`,
          driveImageUrl:
            savedFields.driveImageUrl?.stringValue ||
            `https://drive.google.com/thumbnail?id=${existingDriveFileId}&sz=w1600`,
        },
      };
    }

    const targetFolderId = storedConfig?.folderId || '';
    const folderName = storedConfig?.folderName || DEFAULT_DRIVE_FOLDER_NAME;
    const workerName =
      (savedFields.workerName?.stringValue &&
        savedFields.workerName.stringValue.trim()) ||
      uploader.workerName ||
      user.email;
    const employeeId =
      (savedFields.employeeId?.stringValue &&
        savedFields.employeeId.stringValue.trim()) ||
      uploader.employeeId ||
      'OCA';
    const employeeFolderName = buildEmployeeDriveFolderName(
      workerName,
      employeeId
    );

    let foundFileId = '';
    let foundFileName = '';
    let foundFolderId = targetFolderId;
    let foundSubfolderName = '';
    let foundWebViewLink = '';

    const webhook = getConfiguredMainDriveWebhook();
    if (webhook && isValidDriveId(targetFolderId)) {
      const hookRes = await callAppsScriptWebhook(webhook.url, {
        action: 'find',
        secret: webhook.secret,
        folderId: targetFolderId,
        subfolderName: employeeFolderName,
        activityId,
      });
      if (hookRes.ok) {
        let hookData: {
          fileId?: string;
          folderId?: string;
          folderName?: string;
          name?: string;
          webViewLink?: string;
          error?: string;
        } = {};
        try {
          hookData = JSON.parse(hookRes.text);
        } catch {
          hookData = {};
        }
        if (hookData.fileId && isValidDriveId(hookData.fileId)) {
          foundFileId = hookData.fileId;
          foundFileName = hookData.name || `${activityId}.jpg`;
          if (hookData.folderId && isValidDriveId(hookData.folderId)) {
            foundFolderId = hookData.folderId;
            foundSubfolderName = (hookData.folderName || employeeFolderName).trim();
          }
          if (
            hookData.webViewLink &&
            hookData.webViewLink.startsWith('https://drive.google.com/')
          ) {
            foundWebViewLink = hookData.webViewLink;
          }
        }
      }
    }

    const mainDriveToken = mainAccountDriveRelay?.accessToken || null;
    if (!foundFileId && mainDriveToken) {
      const escapedActId = escapeDriveQueryValue(activityId);
      const q = encodeURIComponent(
        `name contains '${escapedActId}' and mimeType contains 'image/' and trashed = false`
      );
      const listRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name,parents,webViewLink)&pageSize=5`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${mainDriveToken}` },
        }
      );
      if (listRes.ok) {
        const listJson = (await listRes.json()) as {
          files?: Array<{
            id?: string;
            name?: string;
            parents?: string[];
            webViewLink?: string;
          }>;
        };
        const match = listJson.files?.find((f) => f.id && isValidDriveId(f.id));
        if (match?.id) {
          foundFileId = match.id;
          foundFileName = match.name || `${activityId}.jpg`;
          const parentId = match.parents?.[0];
          if (parentId && isValidDriveId(parentId)) {
            foundFolderId = parentId;
            foundSubfolderName =
              parentId !== targetFolderId ? employeeFolderName : '';
          }
          foundWebViewLink =
            match.webViewLink &&
            match.webViewLink.startsWith('https://drive.google.com/')
              ? match.webViewLink
              : '';
        }
      }
    }

    if (!foundFileId) {
      return {
        status: 'pending',
        activityId,
        httpStatus: 404,
        error:
          'Could not automatically locate this photo via the Drive relay. Open the photo in Google Drive, copy its link, and paste it below to attach it directly.',
      };
    }

    const driveWebViewLink = (
      foundWebViewLink || `https://drive.google.com/file/d/${foundFileId}/view`
    ).slice(0, 500);
    const driveImageUrl = `https://drive.google.com/thumbnail?id=${foundFileId}&sz=w1600`;
    const driveFilePath = (
      foundSubfolderName
        ? `${folderName}/${foundSubfolderName}/${foundFileName}`
        : `${folderName}/${foundFileName}`
    ).slice(0, 300);

    const linkResult = await linkDrivePhotoToFirestoreActivity({
      idToken: user.idToken,
      uid: user.uid,
      activityId,
      driveFolderId: foundFolderId,
      driveFileId: foundFileId,
      driveFilePath,
      driveWebViewLink,
      driveImageUrl,
      existingFields: savedFields as Record<string, unknown>,
    });

    if (!linkResult.ok) {
      return {
        status: 'failed',
        activityId,
        httpStatus: 502,
        error: linkResult.error,
      };
    }

    return {
      status: 'synced',
      activityId,
      httpStatus: 200,
      driveFields: {
        hasPhoto: true,
        photoStorage: 'google_drive',
        driveFolderId: foundFolderId,
        driveFileId: foundFileId,
        driveFilePath,
        driveWebViewLink,
        driveImageUrl,
      },
    };
  }

  app.post('/api/drive/relink-photo', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const userVerification = await verifyFirebaseUser(req);
      if (!userVerification.ok) {
        res
          .status(userVerification.status)
          .json({ error: userVerification.error });
        return;
      }

      const uploaderCheck = await verifyAuthorizedUploader(userVerification.user);
      if (!uploaderCheck.ok) {
        res.status(403).json({ error: uploaderCheck.error });
        return;
      }

      const body = (req.body || {}) as { activityId?: unknown };
      if (!isValidDriveId(body.activityId)) {
        res.status(400).json({ error: 'Valid activityId is required.' });
        return;
      }

      const storedConfig = await fetchStoredDriveConfigFromFirestore(
        userVerification.user.idToken
      );

      const result = await findAndLinkDrivePhotoServer({
        activityId: body.activityId,
        user: userVerification.user,
        uploader: uploaderCheck,
        allowOfficeAdminScope: Boolean(uploaderCheck.isOfficeAdmin),
        storedConfig,
      });

      if (result.status === 'synced' && result.driveFields) {
        res.json({
          found: true,
          firestoreLinked: true,
          driveFolderId: result.driveFields.driveFolderId,
          driveFileId: result.driveFields.driveFileId,
          driveFilePath: result.driveFields.driveFilePath,
          driveWebViewLink: result.driveFields.driveWebViewLink,
          driveImageUrl: result.driveFields.driveImageUrl,
        });
        return;
      }

      if (result.status === 'pending') {
        res.status(404).json({
          found: false,
          error: result.error,
        });
        return;
      }

      res.status(result.httpStatus).json({
        ...(result.httpStatus === 502
          ? { found: true, firestoreLinked: false }
          : {}),
        error: result.error,
      });
    } catch {
      res.status(500).json({
        error: 'Unable to search Google Drive for this field photo.',
      });
    }
  });

  app.post('/api/drive/auto-sync-links', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const userVerification = await verifyFirebaseUser(req);
      if (!userVerification.ok) {
        res
          .status(userVerification.status)
          .json({ error: userVerification.error });
        return;
      }

      const uploaderCheck = await verifyAuthorizedUploader(userVerification.user);
      if (!uploaderCheck.ok) {
        res.status(403).json({ error: uploaderCheck.error });
        return;
      }

      const body = (req.body || {}) as { activityIds?: unknown };
      if (!Array.isArray(body.activityIds)) {
        res.status(400).json({ error: 'activityIds array is required.' });
        return;
      }

      const uniqueIds = Array.from(
        new Set(
          body.activityIds.filter((id): id is string => isValidDriveId(id))
        )
      ).slice(0, 25);

      if (uniqueIds.length === 0) {
        res.json({
          checked: 0,
          synced: [],
          pending: [],
          failed: [],
        });
        return;
      }

      const storedConfig = await fetchStoredDriveConfigFromFirestore(
        userVerification.user.idToken
      );

      // Firestore rules enforce office_admin scope using the caller's idToken.
      const allowOfficeAdminScope = Boolean(uploaderCheck.isOfficeAdmin);

      const synced: Array<{
        activityId: string;
        driveFields: NonNullable<DriveRelinkResult['driveFields']>;
      }> = [];
      const pending: string[] = [];
      const failed: Array<{ activityId: string; error: string }> = [];

      const concurrency = 4;
      for (let i = 0; i < uniqueIds.length; i += concurrency) {
        const chunk = uniqueIds.slice(i, i + concurrency);
        const results = await Promise.all(
          chunk.map((activityId) =>
            findAndLinkDrivePhotoServer({
              activityId,
              user: userVerification.user,
              uploader: uploaderCheck,
              allowOfficeAdminScope,
              storedConfig,
            }).catch(
              (): DriveRelinkResult => ({
                status: 'failed',
                activityId,
                httpStatus: 500,
                error: 'Unexpected error while syncing photo link from Drive.',
              })
            )
          )
        );
        for (const r of results) {
          if (r.status === 'synced' && r.driveFields) {
            synced.push({ activityId: r.activityId, driveFields: r.driveFields });
          } else if (r.status === 'pending') {
            pending.push(r.activityId);
          } else {
            failed.push({
              activityId: r.activityId,
              error: r.error || 'Failed to sync photo link.',
            });
          }
        }
      }

      res.json({
        checked: uniqueIds.length,
        synced,
        pending,
        failed,
      });
    } catch {
      res.status(500).json({
        error: 'Unable to auto-sync pending Google Drive photo links.',
      });
    }
  });

  app.post('/api/drive/ensure-employee-folders', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isPrimaryMainAccount) {
        res.status(403).json({
          error: `Only the Primary Main Account (${PRIMARY_MAIN_ADMIN_EMAIL}) can create employee folders in central Google Drive.`,
        });
        return;
      }

      const body = (req.body || {}) as {
        folderId?: unknown;
        workers?: unknown;
      };
      const rawWorkers = Array.isArray(body.workers) ? body.workers : [];
      const subfolderNames = Array.from(
        new Set(
          rawWorkers
            .slice(0, 200)
            .map((entry) => {
              if (!entry || typeof entry !== 'object') return '';
              const rec = entry as { fullName?: unknown; employeeId?: unknown };
              const fullName =
                typeof rec.fullName === 'string' ? rec.fullName.trim() : '';
              const employeeId =
                typeof rec.employeeId === 'string' ? rec.employeeId.trim() : '';
              if (!fullName && !employeeId) return '';
              return buildEmployeeDriveFolderName(fullName, employeeId);
            })
            .filter(Boolean)
        )
      );

      if (subfolderNames.length === 0) {
        res.json({ folders: [] });
        return;
      }

      const storedConfig = await fetchStoredDriveConfigFromFirestore(
        verification.idToken
      );
      const targetFolderId =
        (isValidDriveId(body.folderId) ? body.folderId : '') ||
        storedConfig?.folderId ||
        '';
      if (!isValidDriveId(targetFolderId)) {
        res.status(400).json({
          error:
            'Central Google Drive folder is not initialized yet. Link the central folder first.',
        });
        return;
      }

      const webhook = getConfiguredMainDriveWebhook();
      if (webhook) {
        const hookRes = await callAppsScriptWebhook(webhook.url, {
          action: 'ensure_folders',
          secret: webhook.secret,
          folderId: targetFolderId,
          subfolderNames,
        });
        if (hookRes.ok) {
          const hookText = hookRes.text;
          try {
            const hookJson = JSON.parse(hookText) as {
              ok?: boolean;
              folders?: Array<{
                name?: string;
                folderId?: string;
                folderUrl?: string;
              }>;
              error?: string;
            };
            if (hookJson.ok && Array.isArray(hookJson.folders)) {
              const sanitized = hookJson.folders
                .filter((f) => f.folderId && isValidDriveId(f.folderId))
                .map((f) => ({
                  name: String(f.name || ''),
                  folderId: String(f.folderId),
                  folderUrl:
                    f.folderUrl &&
                    f.folderUrl.startsWith('https://drive.google.com/')
                      ? f.folderUrl
                      : `https://drive.google.com/drive/folders/${f.folderId}`,
                }));
              res.json({ folders: sanitized, mode: 'webhook' });
              return;
            }
          } catch {
            // Fall through to direct Drive token if older Apps Script doesn't support ensure_folders yet
          }
        }
      }

      const headerDriveToken = extractGoogleDriveToken(req);
      if (headerDriveToken) {
        const mainCheck =
          await verifyAndCacheMainAccountDriveToken(headerDriveToken);
        if (!mainCheck.ok) {
          res.status(mainCheck.status).json({
            error: mainCheck.error,
            driveAuthExpired: mainCheck.driveAuthExpired,
          });
          return;
        }
      }

      const mainDriveToken = mainAccountDriveRelay?.accessToken || null;
      if (!mainDriveToken) {
        res.status(503).json({
          error: webhook
            ? `Update your Google Apps Script Web App with the latest code in Admin Portal → Drive Storage (or click "Connect ${BOOTSTRAP_ADMIN_EMAIL}") to create all employee folders.`
            : `Connect ${BOOTSTRAP_ADMIN_EMAIL} Google Drive first to create employee folders.`,
          driveAuthExpired: true,
          mainDriveOffline: true,
        });
        return;
      }

      const folders: Array<{
        name: string;
        folderId: string;
        folderUrl: string;
      }> = [];
      for (const name of subfolderNames) {
        const result = await findOrCreateDriveSubfolderServer(
          mainDriveToken,
          targetFolderId,
          name
        );
        if (!result.ok) {
          if (result.status === 401) {
            mainAccountDriveRelay = null;
            res.status(503).json({
              error: `Main Account Google Drive (${BOOTSTRAP_ADMIN_EMAIL}) session expired. Reconnect Google Drive and try again.`,
              driveAuthExpired: true,
              mainDriveOffline: true,
            });
            return;
          }
          res.status(result.status >= 400 ? result.status : 502).json({
            error: result.error,
          });
          return;
        }
        folders.push({
          name: result.name,
          folderId: result.id,
          folderUrl: result.webViewLink,
        });
      }

      res.json({ folders, mode: 'main_session' });
    } catch {
      res.status(500).json({
        error: 'Unable to create employee Google Drive folders.',
      });
    }
  });

  app.delete('/api/drive/files/:fileId', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }

      const headerDriveToken = extractGoogleDriveToken(req);
      if (headerDriveToken && verification.admin.isPrimaryMainAccount) {
        const mainCheck =
          await verifyAndCacheMainAccountDriveToken(headerDriveToken);
        if (!mainCheck.ok && mainCheck.driveAuthExpired) {
          mainAccountDriveRelay = null;
        }
      }

      const mainDriveToken = mainAccountDriveRelay?.accessToken || null;
      if (!mainDriveToken) {
        res.json({ deleted: false });
        return;
      }

      const { fileId } = req.params;
      if (!isValidDriveId(fileId)) {
        res.status(400).json({ error: 'Invalid Google Drive fileId.' });
        return;
      }

      const deleteRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?supportsAllDrives=true`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${mainDriveToken}`,
          },
        }
      );

      if (deleteRes.status === 401) {
        mainAccountDriveRelay = null;
        res.json({ deleted: false });
        return;
      }

      res.json({ deleted: deleteRes.ok || deleteRes.status === 404 });
    } catch {
      res
        .status(500)
        .json({ error: 'Unable to delete Google Drive file via backend.' });
    }
  });

  app.get('/api/admin/firestore-rules', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isPrimaryMainAccount) {
        res.status(403).json({
          error: `Only the Primary Main Account (${PRIMARY_MAIN_ADMIN_EMAIL}) can retrieve Firestore rules.`,
        });
        return;
      }
      const rulesPath = path.resolve(SERVER_DIR, 'firestore.rules');
      if (!fs.existsSync(rulesPath)) {
        res.status(404).json({ error: 'firestore.rules file not found.' });
        return;
      }
      const rules = fs.readFileSync(rulesPath, 'utf8');
      res.json({
        projectId: firebaseConfig.projectId,
        databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
        rules,
      });
    } catch {
      res.status(500).json({ error: 'Unable to read firestore.rules.' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.VERCEL) {
    /* Vercel serves dist/ itself */
  } else if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr:
          process.env.DISABLE_HMR === 'true'
            ? false
            : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(SERVER_DIR, 'dist');
    const knownSpaRoutes = new Set(['/', '/admin', '/privacy', '/terms']);
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      const normalizedPath =
        req.path.length > 1 ? req.path.replace(/\/+$/, '').toLowerCase() : '/';
      const isKnownRoute =
        knownSpaRoutes.has(normalizedPath) ||
        normalizedPath.startsWith('/admin/');
      if (!isKnownRoute) {
        res.status(404);
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, httpServer };
}

if (!process.env.VERCEL) {
  createApp()
    .then(({ httpServer }) =>
      httpServer.listen(PORT, '0.0.0.0', () =>
        console.log(`OCA Fieldwork server listening on http://0.0.0.0:${PORT}`)
      )
    )
    .catch((err) => {
      console.error('Failed to start OCA Fieldwork server:', err);
      process.exit(1);
    });
}
