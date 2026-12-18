import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

interface VerifiedAdminContext {
  uid: string;
  email: string;
  isMainAdmin: boolean;
}

interface IdentityLookupResponse {
  users?: Array<{
    localId?: string;
    email?: string;
    emailVerified?: boolean;
    disabled?: boolean;
  }>;
}

const PORT = Number(process.env.PORT) || 3000;
const BOOTSTRAP_ADMIN_EMAIL = (
  process.env.BOOTSTRAP_ADMIN_EMAIL || 'ocagmesystem@gmail.com'
)
  .trim()
  .toLowerCase();

const configPath = path.resolve(
  import.meta.dirname,
  'firebase-applet-config.json'
);
const firebaseConfig = JSON.parse(
  fs.readFileSync(configPath, 'utf8')
) as FirebaseAppletConfig;

const BUNDLED_BACKUP_PATH = path.resolve(
  import.meta.dirname,
  'data',
  'OCAg_Fieldwork_Backup_ninth-arbor-rg33w_2026-12-16.json'
);
const MAIN_ADMIN_EMAILS = new Set([
  BOOTSTRAP_ADMIN_EMAIL,
  'ehmcentuna19@gmail.com',
]);

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 90;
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

async function verifyFirebaseAdmin(
  req: Request
): Promise<
  { ok: true; admin: VerifiedAdminContext } | { ok: false; status: number; error: string }
> {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Missing Authorization Bearer token.' };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (idToken.length < 20 || idToken.length > 8192) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  const lookupUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;

  const requestReferer =
    (typeof req.headers.referer === 'string' && req.headers.referer.startsWith('http')
      ? req.headers.referer
      : typeof req.headers.origin === 'string' && req.headers.origin.startsWith('http')
        ? `${req.headers.origin}/`
        : (process.env.APP_URL || '').trim()
          ? `${(process.env.APP_URL || '').trim().replace(/\/+$/, '')}/`
          : `https://${firebaseConfig.projectId}.firebaseapp.com/`);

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
  if (!user?.localId || !user.email) {
    return { ok: false, status: 401, error: 'Unable to verify user identity.' };
  }
  if (user.disabled) {
    return { ok: false, status: 403, error: 'Account is disabled.' };
  }
  if (!user.emailVerified) {
    return { ok: false, status: 403, error: 'Verified email address required.' };
  }

  const normalizedEmail = user.email.trim().toLowerCase();
  if (MAIN_ADMIN_EMAILS.has(normalizedEmail)) {
    return {
      ok: true,
      admin: { uid: user.localId, email: normalizedEmail, isMainAdmin: true },
    };
  }

  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(
    databaseId
  )}/documents/admins/${encodeURIComponent(user.localId)}`;

  const adminCheckRes = await fetch(adminDocUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (!adminCheckRes.ok) {
    return {
      ok: false,
      status: 403,
      error: 'Administrator access is required for this endpoint.',
    };
  }

  const adminDocJson = (await adminCheckRes.json()) as {
    fields?: { role?: { stringValue?: string } };
  };
  const roleVal = adminDocJson.fields?.role?.stringValue || 'main';

  return {
    ok: true,
    admin: {
      uid: user.localId,
      email: normalizedEmail,
      isMainAdmin: roleVal !== 'office_admin',
    },
  };
}

async function startServer(): Promise<void> {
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

  app.get('/api/admin/bundled-backup/meta', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isMainAdmin) {
        res.status(403).json({ error: 'Main Administrator access is required.' });
        return;
      }
      if (!fs.existsSync(BUNDLED_BACKUP_PATH)) {
        res.json({ available: false });
        return;
      }
      const parsed = JSON.parse(
        fs.readFileSync(BUNDLED_BACKUP_PATH, 'utf8')
      ) as {
        version?: string;
        exportedAtIso?: string;
        sourceProjectId?: string;
        exportedByEmail?: string;
        counts?: Record<string, number>;
      };
      res.json({
        available: true,
        fileName: path.basename(BUNDLED_BACKUP_PATH),
        version: parsed.version || null,
        exportedAtIso: parsed.exportedAtIso || null,
        sourceProjectId: parsed.sourceProjectId || null,
        exportedByEmail: parsed.exportedByEmail || null,
        counts: parsed.counts || {},
      });
    } catch {
      res.status(500).json({ error: 'Unable to inspect bundled backup.' });
    }
  });

  app.get('/api/admin/bundled-backup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const verification = await verifyFirebaseAdmin(req);
      if (!verification.ok) {
        res.status(verification.status).json({ error: verification.error });
        return;
      }
      if (!verification.admin.isMainAdmin) {
        res.status(403).json({ error: 'Main Administrator access is required.' });
        return;
      }
      if (!fs.existsSync(BUNDLED_BACKUP_PATH)) {
        res.status(404).json({ error: 'Bundled backup file not found.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      fs.createReadStream(BUNDLED_BACKUP_PATH).pipe(res);
    } catch {
      res.status(500).json({ error: 'Unable to read bundled backup file.' });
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
      if (!verification.admin.isMainAdmin) {
        res.status(403).json({ error: 'Main Administrator access is required.' });
        return;
      }
      const rulesPath = path.resolve(import.meta.dirname, 'firestore.rules');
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

  if (process.env.NODE_ENV !== 'production') {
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
    const distDir = path.resolve(import.meta.dirname, 'dist');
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

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`OCA Fieldwork server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start OCA Fieldwork server:', err);
  process.exit(1);
});
