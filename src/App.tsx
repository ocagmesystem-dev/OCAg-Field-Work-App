import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { Loader2, ShieldAlert } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  LegalDocumentPage,
  NotFoundPage,
} from './components/shared/LegalAndNotFoundPages';
import { StorageNoticeBanner } from './components/shared/StorageNoticeBanner';
import {
  auth,
  CachedSessionData,
  clearCachedSession,
  consumeGoogleRedirectResult,
  db,
  fetchMyWorkerProfile,
  FIRESTORE_DATABASE_ID,
  FIRESTORE_RULES_CONSOLE_URL,
  formatFirebaseAuthError,
  isPrimaryMainAccountEmail,
  loadCachedSession,
  resolveAdminAccess,
  saveCachedSession,
  setFirestoreNetworkEnabled,
  signOutUser,
} from './lib/firebase';
import { clearDriveAccessToken } from './lib/googleDrive';
import { AdminRole, AdminUser, WorkerProfile } from './types/fieldWork';

const AdminPortal = lazy(() =>
  import('./components/admin/AdminPortal').then((m) => ({
    default: m.AdminPortal,
  }))
);

const WorkerPortal = lazy(() =>
  import('./components/worker/WorkerPortal').then((m) => ({
    default: m.WorkerPortal,
  }))
);

type AppRoute = 'worker' | 'admin' | 'privacy' | 'terms' | 'notfound';

const BASE_PATH = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');

function getCurrentPathname(): string {
  if (typeof window === 'undefined') return '/';
  const raw = window.location.pathname || '/';
  if (BASE_PATH && raw.toLowerCase().startsWith(BASE_PATH.toLowerCase())) {
    const stripped = raw.slice(BASE_PATH.length);
    return stripped.startsWith('/') ? stripped || '/' : `/${stripped}`;
  }
  return raw;
}

function resolveRoute(pathname: string): AppRoute {
  const normalized =
    pathname.length > 1 ? pathname.replace(/\/+$/, '').toLowerCase() : '/';
  if (normalized === '/') return 'worker';
  if (normalized === '/admin' || normalized.startsWith('/admin/')) {
    return 'admin';
  }
  if (normalized === '/privacy') return 'privacy';
  if (normalized === '/terms') return 'terms';
  return 'notfound';
}

const ASSET_BASE = (import.meta.env.BASE_URL || '/').endsWith('/')
  ? import.meta.env.BASE_URL || '/'
  : `${import.meta.env.BASE_URL}/`;

function AppLoadingFallback({ message }: { message: string }) {
  return (
    <div className="min-h-screen bg-[#F7F9F4] flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-3 text-slate-600 text-center">
        <img
          src={`${ASSET_BASE}logo.png`}
          alt="Office of the City Agriculturist Seal"
          className="w-14 h-14 rounded-full object-cover"
        />
        <Loader2 className="w-5 h-5 animate-spin text-[#166B1A]" />
        <span className="text-sm font-medium text-slate-700">{message}</span>
      </div>
    </div>
  );
}

function AppContent() {
  const initialCached = loadCachedSession();
  const [authReady, setAuthReady] = useState(
    () =>
      typeof navigator !== 'undefined' &&
      !navigator.onLine &&
      Boolean(initialCached?.workerProfile)
  );
  const [user, setUser] = useState<User | null>(null);
  const [offlineSession, setOfflineSession] =
    useState<CachedSessionData | null>(() =>
      typeof navigator !== 'undefined' &&
      !navigator.onLine &&
      initialCached?.workerProfile
        ? initialCached
        : null
    );
  const [isAdminUser, setIsAdminUser] = useState(
    () => initialCached?.isAdminUser ?? false
  );
  const [adminRole, setAdminRole] = useState<AdminRole | null>(
    () => initialCached?.adminRole ?? null
  );
  const [adminOffice, setAdminOffice] = useState<string | null>(
    () => initialCached?.adminOffice ?? null
  );
  const [adminOfficeId, setAdminOfficeId] = useState<string | null>(
    () => initialCached?.adminOfficeId ?? null
  );
  const [workerProfile, setWorkerProfile] = useState<WorkerProfile | null>(
    () => initialCached?.workerProfile ?? null
  );
  const [loadingContext, setLoadingContext] = useState(false);
  const [authServiceError, setAuthServiceError] = useState<string | null>(null);
  const [firestoreRulesBlocked, setFirestoreRulesBlocked] = useState(false);
  const [rulesCopyStatus, setRulesCopyStatus] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');

  const [pathname, setPathname] = useState<string>(() => getCurrentPathname());
  const activeRoute = resolveRoute(pathname);

  useEffect(() => {
    const onPopState = () => {
      setPathname(getCurrentPathname());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const currentUrl = `${window.location.origin}${window.location.pathname}`;
    const canonicalLink = document.querySelector('link[rel="canonical"]');
    if (canonicalLink) {
      canonicalLink.setAttribute('href', currentUrl);
    }
    const ogUrlMeta = document.querySelector('meta[property="og:url"]');
    if (ogUrlMeta) {
      ogUrlMeta.setAttribute('content', currentUrl);
    }

    if (activeRoute === 'privacy') {
      document.title =
        'Privacy Policy · Office of the City Agriculturist Fieldwork APP';
    } else if (activeRoute === 'terms') {
      document.title =
        'Terms of Use · Office of the City Agriculturist Fieldwork APP';
    } else if (activeRoute === 'notfound') {
      document.title =
        'Page Not Found · Office of the City Agriculturist Fieldwork APP';
    } else {
      document.title = 'Office of the City Agriculturist Fieldwork APP';
    }
  }, [activeRoute, pathname]);

  const navigatePath = (targetPath: '/' | '/admin' | '/privacy' | '/terms') => {
    const fullTarget = BASE_PATH ? `${BASE_PATH}${targetPath}` : targetPath;
    if (window.location.pathname !== fullTarget) {
      window.history.pushState({}, '', fullTarget);
    }
    setPathname(targetPath);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    let active = true;
    consumeGoogleRedirectResult()
      .then(({ signedIn, targetPortal }) => {
        if (!active) return;
        if (signedIn && targetPortal === 'admin') {
          navigatePath('/admin');
        }
      })
      .catch((err) => {
        if (active) {
          setAuthServiceError(formatFirebaseAuthError(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      const cached = loadCachedSession();
      if (!firebaseUser) {
        clearDriveAccessToken();
        void setFirestoreNetworkEnabled(false);
        if (
          typeof navigator !== 'undefined' &&
          !navigator.onLine &&
          cached &&
          cached.workerProfile
        ) {
          setUser(null);
          setOfflineSession(cached);
          setIsAdminUser(cached.isAdminUser);
          setAdminRole(cached.adminRole ?? null);
          setAdminOffice(cached.adminOffice ?? null);
          setAdminOfficeId(cached.adminOfficeId ?? null);
          setWorkerProfile(cached.workerProfile);
          setAuthReady(true);
          return;
        }
        setUser(null);
        setOfflineSession(null);
        setIsAdminUser(false);
        setAdminRole(null);
        setAdminOffice(null);
        setAdminOfficeId(null);
        setWorkerProfile(null);
        setAuthReady(true);
        return;
      }

      setAuthServiceError(null);
      setFirestoreRulesBlocked(false);

      // Verify ID token health before mounting live Firestore listeners so
      // service-restricted or expired auth sessions do not loop Firestore token fetches.
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          await firebaseUser.getIdToken(false);
          await setFirestoreNetworkEnabled(true);
        } catch (tokenErr) {
          const errCode =
            typeof tokenErr === 'object' && tokenErr !== null && 'code' in tokenErr
              ? String((tokenErr as { code?: unknown }).code).toLowerCase()
              : '';
          const errMsg =
            tokenErr instanceof Error ? tokenErr.message.toLowerCase() : '';

          if (
            errCode.includes('permission-denied-on-the-service') ||
            errMsg.includes('permission-denied-on-the-service')
          ) {
            await setFirestoreNetworkEnabled(false);
            setAuthServiceError(
              'Firebase Authentication token refresh was rejected by Google Cloud (auth/permission-denied-on-the-service). Verify that Identity Toolkit API and Token Service API are enabled and allowed on your Firebase API key.'
            );
            setUser(null);
            if (cached && cached.workerProfile) {
              setOfflineSession(cached);
              setIsAdminUser(cached.isAdminUser);
              setAdminRole(cached.adminRole ?? null);
              setAdminOffice(cached.adminOffice ?? null);
              setAdminOfficeId(cached.adminOfficeId ?? null);
              setWorkerProfile(cached.workerProfile);
            } else {
              setOfflineSession(null);
            }
            setLoadingContext(false);
            setAuthReady(true);
            return;
          }

          if (
            errCode.includes('user-token-expired') ||
            errCode.includes('invalid-user-token') ||
            errCode.includes('user-disabled')
          ) {
            await setFirestoreNetworkEnabled(false);
            await signOutUser();
            setUser(null);
            setOfflineSession(null);
            setLoadingContext(false);
            setAuthReady(true);
            return;
          }
          await setFirestoreNetworkEnabled(true);
        }
      } else {
        await setFirestoreNetworkEnabled(false);
      }

      setUser(firebaseUser);
      setOfflineSession(null);

      // Immediately seed from cache for matching UID so offline / slow networks render smoothly
      if (cached && cached.uid === firebaseUser.uid) {
        setIsAdminUser(cached.isAdminUser);
        setAdminRole(cached.adminRole ?? null);
        setAdminOffice(cached.adminOffice ?? null);
        setAdminOfficeId(cached.adminOfficeId ?? null);
        setWorkerProfile(cached.workerProfile);
      }

      setLoadingContext(!cached || cached.uid !== firebaseUser.uid);
      try {
        const [adminResult, profileResult] = await Promise.allSettled([
          resolveAdminAccess(
            firebaseUser.uid,
            firebaseUser.email,
            firebaseUser.displayName
          ),
          fetchMyWorkerProfile(firebaseUser.uid, firebaseUser.email),
        ]);

        const adminCtx =
          adminResult.status === 'fulfilled'
            ? adminResult.value
            : {
                isAdmin: false,
                role: null,
                assignedOffice: null,
                officeId: null,
              };

        let resolvedProfile: WorkerProfile | null =
          cached && cached.uid === firebaseUser.uid
            ? cached.workerProfile
            : null;

        if (profileResult.status === 'fulfilled') {
          resolvedProfile = profileResult.value ?? resolvedProfile;
        } else {
          const errMsg =
            profileResult.reason instanceof Error
              ? profileResult.reason.message
              : String(profileResult.reason || '');
          if (errMsg.toLowerCase().includes('permission')) {
            setFirestoreRulesBlocked(true);
            setAuthServiceError(
              `Firestore Security Rules on database ${FIRESTORE_DATABASE_ID} are blocking access. Publish firestore.rules to that database in Firebase Console, then reload.`
            );
          }
        }

        setIsAdminUser(adminCtx.isAdmin);
        setAdminRole(adminCtx.role);
        setAdminOffice(adminCtx.assignedOffice);
        setAdminOfficeId(adminCtx.officeId);
        setWorkerProfile(resolvedProfile);

        saveCachedSession({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          displayName: firebaseUser.displayName || '',
          isAdminUser: adminCtx.isAdmin,
          adminRole: adminCtx.role,
          adminOffice: adminCtx.assignedOffice,
          adminOfficeId: adminCtx.officeId,
          workerProfile: resolvedProfile,
        });
      } catch {
        // Keep cached profile if network fails mid-check
      } finally {
        setLoadingContext(false);
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  // Mobile offline-to-online recovery: if the PWA launched offline (which disables
  // Firestore network) or slept while offline, automatically re-enable Firestore
  // network, refresh auth token, and restore live session when connectivity returns.
  useEffect(() => {
    let active = true;
    const recoverOnlineSession = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      try {
        await auth.authStateReady();
      } catch {
        // Ignore auth readiness errors
      }
      if (!active) return;
      const liveUser = auth.currentUser;
      if (!liveUser) return;

      try {
        await liveUser.getIdToken(false);
        await setFirestoreNetworkEnabled(true);
      } catch {
        try {
          await liveUser.getIdToken(true);
          await setFirestoreNetworkEnabled(true);
        } catch {
          return;
        }
      }
      if (!active) return;

      setUser(liveUser);
      setOfflineSession(null);

      try {
        const [adminResult, profileResult] = await Promise.allSettled([
          resolveAdminAccess(
            liveUser.uid,
            liveUser.email,
            liveUser.displayName
          ),
          fetchMyWorkerProfile(liveUser.uid, liveUser.email),
        ]);
        if (!active) return;

        const cached = loadCachedSession();
        const adminCtx =
          adminResult.status === 'fulfilled'
            ? adminResult.value
            : {
                isAdmin: cached?.uid === liveUser.uid ? cached.isAdminUser : false,
                role: cached?.uid === liveUser.uid ? (cached.adminRole ?? null) : null,
                assignedOffice:
                  cached?.uid === liveUser.uid ? (cached.adminOffice ?? null) : null,
                officeId:
                  cached?.uid === liveUser.uid ? (cached.adminOfficeId ?? null) : null,
              };
        const resolvedProfile =
          profileResult.status === 'fulfilled' && profileResult.value
            ? profileResult.value
            : cached?.uid === liveUser.uid
              ? cached.workerProfile
              : null;

        setIsAdminUser(adminCtx.isAdmin);
        setAdminRole(adminCtx.role);
        setAdminOffice(adminCtx.assignedOffice);
        setAdminOfficeId(adminCtx.officeId);
        if (resolvedProfile) {
          setWorkerProfile(resolvedProfile);
        }
        saveCachedSession({
          uid: liveUser.uid,
          email: liveUser.email || '',
          displayName: liveUser.displayName || '',
          isAdminUser: adminCtx.isAdmin,
          adminRole: adminCtx.role,
          adminOffice: adminCtx.assignedOffice,
          adminOfficeId: adminCtx.officeId,
          workerProfile: resolvedProfile,
        });
      } catch {
        // Keep existing profile if transient lookup fails
      }
    };

    const handleOnline = () => {
      void recoverOnlineSession();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void recoverOnlineSession();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Real-time admin revocation enforcement: if the Primary Main Account revokes
  // a delegated admin account, immediately strip their Admin Portal access.
  useEffect(() => {
    if (!user || !isAdminUser || isPrimaryMainAccountEmail(user.email)) {
      return;
    }
    const adminRef = doc(db, 'admins', user.uid);
    const unsub = onSnapshot(
      adminRef,
      (snap) => {
        if (!snap.exists()) {
          setIsAdminUser(false);
          setAdminRole(null);
          setAdminOffice(null);
          setAdminOfficeId(null);
          const cached = loadCachedSession();
          if (cached && cached.uid === user.uid) {
            saveCachedSession({
              ...cached,
              isAdminUser: false,
              adminRole: null,
              adminOffice: null,
              adminOfficeId: null,
            });
          }
          return;
        }
        const data = snap.data() as Partial<AdminUser>;
        const nextRole: AdminRole =
          data.role === 'office_admin' && data.assignedOffice
            ? 'office_admin'
            : 'main';
        setAdminRole(nextRole);
        setAdminOffice(nextRole === 'office_admin' ? data.assignedOffice || null : null);
        setAdminOfficeId(nextRole === 'office_admin' ? data.officeId || null : null);
      },
      () => {
        // Ignore transient offline listener errors
      }
    );
    return unsub;
  }, [user, isAdminUser]);

  const handleCopyFirestoreRules = async () => {
    if (!user) return;
    setRulesCopyStatus('copying');
    try {
      const idToken = await user.getIdToken(false);
      const res = await fetch('/api/admin/firestore-rules', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        throw new Error('Unable to load firestore.rules');
      }
      const data = (await res.json()) as { rules?: string };
      if (!data.rules) {
        throw new Error('Empty rules payload');
      }
      await navigator.clipboard.writeText(data.rules);
      setRulesCopyStatus('copied');
      window.setTimeout(() => setRulesCopyStatus('idle'), 3500);
    } catch {
      setRulesCopyStatus('error');
      window.setTimeout(() => setRulesCopyStatus('idle'), 3500);
    }
  };

  const handleFirestorePermissionDenied = useCallback(() => {
    setFirestoreRulesBlocked(true);
    setAuthServiceError(
      `Firestore Security Rules on database ${FIRESTORE_DATABASE_ID} denied access. Publish firestore.rules to that database in Firebase Console, then reload.`
    );
  }, []);

  const handleExplicitSignOut = async () => {
    clearCachedSession();
    setAuthServiceError(null);
    setFirestoreRulesBlocked(false);
    setOfflineSession(null);
    setWorkerProfile(null);
    setIsAdminUser(false);
    setAdminRole(null);
    setAdminOffice(null);
    setAdminOfficeId(null);
    await signOutUser();
  };

  const renderAuthErrorBanner = () => {
    if (!authServiceError) return null;
    return (
      <div className="bg-amber-50 border-b border-amber-300 text-amber-950 px-4 py-3 text-xs md:text-sm flex flex-wrap items-center justify-center gap-2.5">
        <span className="font-medium text-center">{authServiceError}</span>
        {firestoreRulesBlocked && isAdminUser && user && (
          <>
            <button
              type="button"
              onClick={() => void handleCopyFirestoreRules()}
              className="px-3 py-1.5 rounded-lg bg-[#0C3B1A] text-white text-xs font-semibold hover:bg-[#166B1A] cursor-pointer"
            >
              {rulesCopyStatus === 'copying'
                ? 'Copying...'
                : rulesCopyStatus === 'copied'
                  ? 'Copied firestore.rules!'
                  : rulesCopyStatus === 'error'
                    ? 'Copy Failed — Open File'
                    : 'Copy firestore.rules'}
            </button>
            <a
              href={FIRESTORE_RULES_CONSOLE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800"
            >
              Open Firebase Rules Console
            </a>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white text-amber-950 text-xs font-semibold hover:bg-amber-100 cursor-pointer"
            >
              Reload App
            </button>
          </>
        )}
        {!firestoreRulesBlocked && (
          <button
            type="button"
            onClick={() => {
              setAuthServiceError(null);
              void handleExplicitSignOut();
            }}
            className="px-3 py-1 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 cursor-pointer"
          >
            Reset Session
          </button>
        )}
      </div>
    );
  };

  if (activeRoute === 'privacy' || activeRoute === 'terms') {
    return (
      <>
        <LegalDocumentPage
          mode={activeRoute}
          onBackHome={() => navigatePath('/')}
          onNavigate={(path) => navigatePath(path)}
        />
        <StorageNoticeBanner onNavigate={(path) => navigatePath(path)} />
      </>
    );
  }

  if (activeRoute === 'notfound') {
    return (
      <>
        <NotFoundPage
          pathname={pathname}
          onGoHome={() => navigatePath('/')}
          onNavigate={(path) => navigatePath(path)}
        />
        <StorageNoticeBanner onNavigate={(path) => navigatePath(path)} />
      </>
    );
  }

  if (!authReady || loadingContext) {
    return (
      <AppLoadingFallback message="Loading Office of the City Agriculturist Fieldwork APP..." />
    );
  }

  const activeUid = user?.uid || offlineSession?.uid || '';
  const activeEmail = user?.email || offlineSession?.email || '';
  const activeDisplayName =
    user?.displayName || offlineSession?.displayName || '';

  if (!user && !offlineSession) {
    return (
      <>
        {authServiceError && (
          <div className="bg-red-50 border-b border-red-200 text-red-900 px-4 py-3 text-xs md:text-sm flex flex-wrap items-center justify-center gap-3">
            <span className="font-medium text-center">{authServiceError}</span>
            <button
              type="button"
              onClick={() => {
                setAuthServiceError(null);
                void handleExplicitSignOut();
              }}
              className="px-3 py-1 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 cursor-pointer"
            >
              Reset Session
            </button>
          </div>
        )}
        <AuthGate
          requestedAdminRoute={activeRoute === 'admin'}
          onSelectPortalPreference={(pref) =>
            navigatePath(pref === 'admin' ? '/admin' : '/')
          }
          onNavigate={(path) => navigatePath(path)}
        />
        <StorageNoticeBanner onNavigate={(path) => navigatePath(path)} />
      </>
    );
  }

  if (activeRoute === 'admin') {
    if (!isAdminUser || !user) {
      return (
        <div className="min-h-screen bg-[#F7F9F4] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#CBDAC7] rounded-2xl p-8 text-center space-y-4">
            <ShieldAlert className="w-10 h-10 text-[#925808] mx-auto" />
            <h1 className="text-lg font-bold text-[#0F1F14]">
              {user
                ? 'Administrator Access Required'
                : 'Internet Required for Admin Portal'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {user
                ? `Your signed-in account (${activeEmail}) is restricted to Field Worker access. Only authorized administrator accounts can open the Admin Web Portal.`
                : 'The Admin Web Portal requires an active internet connection and Google Sign-In. You can continue using the Field Worker App offline.'}
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2 justify-center">
              <button
                type="button"
                onClick={() => navigatePath('/')}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#145318] cursor-pointer"
              >
                {workerProfile ? 'Go to Field Worker App' : 'Register Profile'}
              </button>
              <button
                type="button"
                onClick={handleExplicitSignOut}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#CBDAC7] text-xs font-medium text-slate-700 hover:bg-[#F5F9F2] cursor-pointer"
              >
                Switch Account
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <>
        {renderAuthErrorBanner()}
        <Suspense
          fallback={<AppLoadingFallback message="Opening Admin Web Portal..." />}
        >
          <AdminPortal
            adminEmail={activeEmail}
            adminRole={adminRole || 'main'}
            adminOffice={adminOffice}
            onSwitchToWorkerApp={() => navigatePath('/')}
          />
        </Suspense>
      </>
    );
  }

  return (
    <>
      {renderAuthErrorBanner()}
      <Suspense
        fallback={<AppLoadingFallback message="Opening Field Worker App..." />}
      >
        <WorkerPortal
        uid={activeUid}
        email={activeEmail}
        displayName={activeDisplayName}
        isAdminUser={isAdminUser}
        adminRole={adminRole}
        adminOffice={adminOffice}
        isOfflineSession={!user}
        workerProfile={workerProfile}
        onProfileChange={(next) => {
          setWorkerProfile(next);
          if (activeUid) {
            saveCachedSession({
              uid: activeUid,
              email: activeEmail,
              displayName: activeDisplayName,
              isAdminUser,
              adminRole,
              adminOffice,
              adminOfficeId,
              workerProfile: next,
            });
          }
        }}
        onOpenAdminPortal={() => navigatePath('/admin')}
        onSignOut={handleExplicitSignOut}
        onFirestorePermissionDenied={handleFirestorePermissionDenied}
      />
    </Suspense>
    </>
  );
}

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () =>
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  return (
    <ErrorBoundary>
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <AppContent />
    </ErrorBoundary>
  );
}
