import { lazy, Suspense, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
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
  fetchMyWorkerProfile,
  loadCachedSession,
  resolveAdminAccess,
  saveCachedSession,
  signOutUser,
} from './lib/firebase';
import { AdminRole, WorkerProfile } from './types/fieldWork';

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

function getCurrentPathname(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname || '/';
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

function AppLoadingFallback({ message }: { message: string }) {
  return (
    <div className="min-h-screen bg-[#F7F9F4] flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-3 text-slate-600 text-center">
        <img
          src="/logo.png"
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
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setPathname(targetPath);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      const cached = loadCachedSession();
      if (!firebaseUser) {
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
        const [adminCtx, profile] = await Promise.all([
          resolveAdminAccess(
            firebaseUser.uid,
            firebaseUser.email,
            firebaseUser.displayName
          ),
          fetchMyWorkerProfile(firebaseUser.uid),
        ]);
        const resolvedProfile =
          profile ??
          (cached && cached.uid === firebaseUser.uid
            ? cached.workerProfile
            : null);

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

  const handleExplicitSignOut = async () => {
    clearCachedSession();
    setOfflineSession(null);
    setWorkerProfile(null);
    setIsAdminUser(false);
    setAdminRole(null);
    setAdminOffice(null);
    setAdminOfficeId(null);
    await signOutUser();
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
    );
  }

  return (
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
      />
    </Suspense>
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
