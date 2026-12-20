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

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_MAIN_ADMIN_EMAIL = 'ocagmesystem@gmail.com';

function loadFirebaseServerConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(SERVER_DIR, 'firebase-applet-config.json');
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
