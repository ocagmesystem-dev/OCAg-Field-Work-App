import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import firebaseConfig from 'virtual:firebase-config';
import './index.css';

let lastNonQuotaMapsErrorAt = 0;

function markMapsFallbackForOrigin(): void {
  try {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('oca_gmp_fallback_origin', window.location.origin);
    }
  } catch {
    // Ignore storage restrictions
  }
  window.dispatchEvent(new CustomEvent('gmp-map-fallback'));
}

(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  markMapsFallbackForOrigin();
  window.setTimeout(() => {
    if (Date.now() - lastNonQuotaMapsErrorAt > 3000) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }, 150);
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    origConsoleError.apply(console, args);
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    markMapsFallbackForOrigin();
  } else if (
    msg.includes('RefererNotAllowedMapError') ||
    msg.includes('InvalidKeyMapError') ||
    msg.includes('ApiNotActivatedMapError') ||
    msg.includes('ApiProjectMapError')
  ) {
    lastNonQuotaMapsErrorAt = Date.now();
    console.warn('Google Maps fallback activated:', msg);
    markMapsFallbackForOrigin();
  } else if (
    msg.includes('@firebase/firestore') &&
    msg.includes('Detected an update time that is in the future:')
  ) {
    const match = msg.match(
      /Detected an update time that is in the future:\s*(\d+)\s*>\s*(\d+)/
    );
    const skewMs = match ? Number(match[1]) - Number(match[2]) : Infinity;
    if (Number.isFinite(skewMs) && skewMs >= 0 && skewMs <= 5000) {
      console.warn('Firestore multi-tab clock skew (auto-recovered):', msg);
    } else {
      origConsoleError.apply(console, args);
    }
  } else {
    origConsoleError.apply(console, args);
  }
};

if (import.meta.env.DEV) {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  }
} else {
  registerSW({ immediate: true });
}

// Ask the browser to keep offline data (queued photos/records) from being evicted.
if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
  navigator.storage.persisted().then((already) => {
    if (!already) void navigator.storage.persist().catch(() => {});
  }).catch(() => {});
}

const requiredFirebaseVars: Array<[keyof typeof firebaseConfig, string]> = [
  ['projectId', 'VITE_FIREBASE_PROJECT_ID'],
  ['appId', 'VITE_FIREBASE_APP_ID'],
  ['apiKey', 'VITE_FIREBASE_API_KEY'],
  ['authDomain', 'VITE_FIREBASE_AUTH_DOMAIN'],
];

const missingFirebaseVars = requiredFirebaseVars
  .filter(([key]) => !String(firebaseConfig[key] || '').trim())
  .map(([, envName]) => envName);

const root = createRoot(document.getElementById('root')!);

if (missingFirebaseVars.length > 0) {
  root.render(
    <div className="min-h-screen bg-[#F5F7F4] text-[#1A2419] flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-white border border-[#D9E2D6] rounded-2xl p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <img
            src="/logo.png"
            alt="OCA Logo"
            className="w-11 h-11 rounded-full object-contain shrink-0"
          />
          <div>
            <h1 className="text-lg font-bold leading-tight">
              App Configuration Required
            </h1>
            <p className="text-xs text-[#546353]">
              Office of the City Agriculturist Fieldwork APP
            </p>
          </div>
        </div>
        <p className="text-sm text-[#324031]">
          This deployment is missing required Firebase environment variables, so
          the app cannot connect to sign-in or Firestore yet. Add the following
          variables in your hosting settings (Vercel → Settings → Environment
          Variables → Production) and click <strong>Redeploy</strong>:
        </p>
        <ul className="bg-[#F5F7F4] border border-[#D9E2D6] rounded-xl p-3 text-xs font-mono space-y-1 text-[#1B431E]">
          {missingFirebaseVars.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
        <p className="text-xs text-[#546353]">
          Also verify <code>VITE_FIREBASE_DATABASE_ID</code> is set to{' '}
          <code>(default)</code> and your hosting URL is allowlisted in both
          Firebase Authentication and Google Cloud API key restrictions.
        </p>
      </div>
    </div>
  );
} else {
  import('./App.tsx')
    .then(({ default: App }) => {
      root.render(<App />);
    })
    .catch((err) => {
      const detail = err instanceof Error ? err.message : String(err);
      root.render(
        <div className="min-h-screen bg-[#F5F7F4] text-[#1A2419] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-red-200 rounded-2xl p-6 shadow-sm space-y-3">
            <h1 className="text-lg font-bold text-red-800">
              Unable to Start Application
            </h1>
            <p className="text-sm text-[#324031]">{detail}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-[#166B1A] text-white text-sm font-medium hover:bg-[#125515]"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    });
}
