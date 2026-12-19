import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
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

createRoot(document.getElementById('root')!).render(<App />);
