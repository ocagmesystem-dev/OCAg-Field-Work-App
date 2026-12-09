import React, { useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import {
  formatFirebaseAuthError,
  signInWithGoogle,
  signInWithGoogleRedirect,
} from '../lib/firebase';
import { PWAInstallButton } from './shared/PWAInstallButton';

interface AuthGateProps {
  requestedAdminRoute: boolean;
  onSelectPortalPreference: (portal: 'worker' | 'admin') => void;
  onNavigate?: (path: '/privacy' | '/terms') => void;
}

interface ProgramItem {
  name: string;
  bgClass: string;
  icon: React.ReactNode;
}

interface DemoQueueItem {
  id: number;
  uploaded: boolean;
}

const REGULAR_PROGRAMS: ProgramItem[] = [
  {
    name: 'Rice Program',
    bgClass: 'bg-[#d9ad55]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M12 21V9M12 9C9.5 8 8.5 6 8.5 3.5 11 4.5 12 6.5 12 9zM12 9c2.5-1 3.5-3 3.5-5.5-2.5 1-3.5 3-3.5 5.5zM12 15c-2.5-1-3.5-3-3.5-5M12 15c2.5-1 3.5-3 3.5-5" />
      </svg>
    ),
  },
  {
    name: 'High Value Crops',
    bgClass: 'bg-[#1f7f12]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <ellipse
          cx="12"
          cy="12"
          rx="4.8"
          ry="8.5"
          transform="rotate(40 12 12)"
        />
        <path d="M7.5 17.5l9-11M10 18.5l7-8.5M6.5 14l7-8.5" />
      </svg>
    ),
  },
  {
    name: 'Livestock and Poultry',
    bgClass: 'bg-[#ad6a47]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M7.5 8.5H16.5L15.5 16c-.3 2.5-1.8 4-3.5 4s-3.2-1.5-3.5-4z" />
        <path d="M7.5 8.5C5 8.5 3.5 7 3.5 5c2.2 0 4 .8 5 2.5M16.5 8.5C19 8.5 20.5 7 20.5 5c-2.2 0-4 .8-5 2.5" />
        <path d="M10 16.5v.01M14 16.5v.01" />
      </svg>
    ),
  },
  {
    name: 'Corn & Cassava',
    bgClass: 'bg-[#ffd21a]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#7a4f00"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M12 3c3 3 4 8 3 12-1 3-2 4-3 4s-2-1-3-4c-1-4 0-9 3-12zM12 8v10M9.2 11h5.6M9.5 14.5h5" />
        <path d="M6 21c0-4 2.5-6 6-6M18 21c0-4-2.5-6-6-6" />
      </svg>
    ),
  },
  {
    name: 'Abaca and Coconut',
    bgClass: 'bg-[#3f6650]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#e4eee7"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M12 21C7 17 6 10 9 4c4 4 5 10 3 17zM12 21c5-4 6-11 3-17-4 4-5 10-3 17z" />
      </svg>
    ),
  },
  {
    name: 'Farm Mechanization',
    bgClass: 'bg-[#c9161b]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <circle cx="7" cy="16.5" r="3.5" />
        <circle cx="18" cy="17.5" r="2.5" />
        <path d="M3.5 16.5V8H9l2 4h5V6h3v9.5M11 12H5.5" />
      </svg>
    ),
  },
];

const SUPPORT_SECTIONS: ProgramItem[] = [
  {
    name: 'Agricultural Production',
    bgClass: 'bg-[#228a0f]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M6 12.5V8.5M12 12.5V6M18 12.5V8.5M6 8.5c-1.5 0-2-1-2-2.5 1.5 0 2 1 2 2.5zM12 6c-1.5 0-2-1-2-2.5 1.5 0 2 1 2 2.5zM18 8.5c1.5 0 2-1 2-2.5-1.5 0-2 1-2 2.5z" />
        <rect x="3" y="14.5" width="18" height="5.5" rx="2.75" />
        <path d="M8 17.25v.01M12 17.25v.01M16 17.25v.01" />
      </svg>
    ),
  },
  {
    name: 'Agricultural and Biosystem Engineering',
    bgClass: 'bg-[#c9161b]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <circle cx="7" cy="16.5" r="3.5" />
        <circle cx="18" cy="17.5" r="2.5" />
        <path d="M3.5 16.5V8H9l2 4h5V6h3v9.5M11 12H5.5" />
      </svg>
    ),
  },
  {
    name: 'Agribusiness, Marketing and Livelihood',
    bgClass: 'bg-[#25801a]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M4 20h16M6 20v-5M11 20v-8M16 20v-6" />
        <path d="M4 10l5-4 3 2.5 7-5.5M15 3h4.5v4.5" />
      </svg>
    ),
  },
  {
    name: 'Institutional Development',
    bgClass: 'bg-[#2a7be4]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M3 10l9-6 9 6M3 20h18M5.5 10v8M10 10v8M14 10v8M18.5 10v8" />
      </svg>
    ),
  },
  {
    name: 'Fisheries',
    bgClass: 'bg-[#1a1f9c]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M3 12c3-5 8-6 12-3l4.5-3v12L15 15c-4 3-9 2-12-3z" />
        <path d="M7.5 11.5v.01" />
      </svg>
    ),
  },
  {
    name: 'Environment',
    bgClass: 'bg-[#0f5c3f]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M12 13V8M12 10c-3 0-4-2-4-4.5 3 0 4 2 4 4.5zM12 8c0-2.5 1.5-4 4-4 0 2.5-1.5 4-4 4M3 16h4l4 2h4.5l5-3a1.6 1.6 0 0 0-2-2.5l-3.5 1.5" />
      </svg>
    ),
  },
  {
    name: 'Philippine Crop Insurance Corporation (PCIC)',
    bgClass: 'bg-[#a9d3f2]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#1d5f93"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
        <path d="M12 17v-6M12 13.5c-2 0-3-1-3-3 2 0 3 1 3 3zM12 12c2 0 3-1 3-3-2 0-3 1-3 3z" />
      </svg>
    ),
  },
  {
    name: 'Organic Farming',
    bgClass: 'bg-[#35b81a]',
    icon: (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="w-[50px] h-[50px] sm:w-[58px] sm:h-[58px]"
      >
        <path d="M19.5 12a7.5 7.5 0 0 1-13 5M4.5 12a7.5 7.5 0 0 1 13-5M18 3v4h-4M6 21v-4h4" />
        <path d="M12 16c-2.8 0-4-1.8-4-4.5 2.8 0 4 1.8 4 4.5zM12 16v-4" />
      </svg>
    ),
  },
];

const OPERATIONS_STEPS = [
  {
    step: '1',
    title: 'Capture',
    description:
      'Open the camera and shoot. Barangay, coordinates, accuracy and timestamp are stamped on the image.',
  },
  {
    step: '2',
    title: 'Queue',
    description:
      'No signal in the upland barangay? The activity is saved on the phone.',
  },
  {
    step: '3',
    title: 'Sync',
    description:
      'When the phone reconnects, queued activities upload to the cloud automatically.',
  },
  {
    step: '4',
    title: 'Review',
    description:
      'Admins inspect every photo’s location on the Maasin City map.',
  },
];

const BASE_URL = (import.meta.env.BASE_URL || '/').endsWith('/')
  ? import.meta.env.BASE_URL || '/'
  : `${import.meta.env.BASE_URL}/`;

export const AuthGate: React.FC<AuthGateProps> = ({
  requestedAdminRoute,
  onSelectPortalPreference,
  onNavigate,
}) => {
  const [signingInTarget, setSigningInTarget] = useState<'worker' | 'admin' | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [offerNewTab, setOfferNewTab] = useState(false);
  const [demoOnline, setDemoOnline] = useState(true);
  const [demoCount, setDemoCount] = useState(0);
  const [demoQueue, setDemoQueue] = useState<DemoQueueItem[]>([]);

  const signingIn = signingInTarget !== null;

  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const handleSignIn = async (targetPortal: 'worker' | 'admin') => {
    setErrorMsg('');
    setOfferNewTab(false);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg(
        'An internet connection is needed for first-time Google Sign-In. Once signed in, field visits can be logged offline.'
      );
      return;
    }

    setSigningInTarget(targetPortal);
    try {
      await signInWithGoogle();
      onSelectPortalPreference(targetPortal);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code).toLowerCase()
          : '';
      const isPopupBlocked =
        code.includes('popup-blocked') ||
        code.includes('operation-not-supported-in-this-environment');

      if (isPopupBlocked && !isInIframe) {
        try {
          await signInWithGoogleRedirect(targetPortal);
          return;
        } catch (redirectErr) {
          setErrorMsg(formatFirebaseAuthError(redirectErr));
          return;
        }
      }

      if (
        isInIframe &&
        (isPopupBlocked ||
          code.includes('popup-closed-by-user') ||
          code.includes('cancelled-popup-request') ||
          code.includes('unauthorized-domain'))
      ) {
        setOfferNewTab(true);
      }

      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setSigningInTarget(null);
    }
  };

  const handleDemoToggle = () => {
    const nextOnline = !demoOnline;
    setDemoOnline(nextOnline);
    if (nextOnline) {
      setDemoQueue((prev) => prev.map((item) => ({ ...item, uploaded: true })));
    }
  };

  const handleDemoLogVisit = () => {
    const nextId = demoCount + 1;
    setDemoCount(nextId);
    setDemoQueue((prev) => [
      { id: nextId, uploaded: demoOnline },
      ...prev.slice(0, 3),
    ]);
  };

  return (
    <div className="min-h-screen font-landing-sans bg-[#f5f7f2] dark:bg-[#0d1a14] text-[#10231b] dark:text-[#e8f1ea] leading-[1.6]">
      {errorMsg && (
        <div
          role="alert"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[min(94vw,680px)] rounded-2xl border border-red-300/60 bg-red-950/95 backdrop-blur-md px-4 py-3 text-xs sm:text-sm text-red-50 shadow-xl flex flex-wrap items-center justify-between gap-3"
        >
          <span className="flex-1 min-w-[200px] leading-snug">{errorMsg}</span>
          <div className="flex items-center gap-2.5 shrink-0">
            {offerNewTab && typeof window !== 'undefined' && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#f2b632] text-[#10231b] text-xs font-bold hover:bg-[#ffc94d] no-underline"
              >
                Open in New Tab
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorMsg('');
                setOfferNewTab(false);
              }}
              className="text-xs font-semibold text-red-200 hover:text-white underline cursor-pointer bg-transparent border-0 p-1"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <header className="relative min-h-screen min-h-[100svh] text-white flex flex-col overflow-hidden bg-[#07241a]">
        <img
          src={`${BASE_URL}hero-bg.jpg`}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover object-[30%_center] lg:object-center pointer-events-none select-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none bg-[linear-gradient(180deg,rgba(7,36,26,0.9)_0%,rgba(7,36,26,0.8)_55%,rgba(7,36,26,0.6)_100%)] lg:bg-[linear-gradient(95deg,rgba(7,36,26,0.94)_0%,rgba(7,36,26,0.82)_38%,rgba(7,36,26,0.25)_72%,rgba(7,36,26,0.1)_100%)]"
        />
        <nav
          aria-label="Main"
          className="relative z-10 flex items-center gap-7 py-[18px] px-[clamp(20px,5vw,64px)]"
        >
          <a
            href="#top"
            className="flex items-center gap-3 font-landing-display font-bold text-[1.05rem] no-underline leading-[1.15] text-white focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]"
          >
            <span
              className="w-[38px] h-[38px] rounded-full bg-[#f2b632] grid place-items-center shrink-0"
              aria-hidden="true"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#0c3b2b"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 21V11" />
                <path d="M12 11C12 7 9 5 5 5c0 4 2 6 7 6z" />
                <path d="M12 14c0-3 2.5-5 7-5 0 3.5-2.5 5-7 5z" />
              </svg>
            </span>
            <span>
              Office of the City Agriculturist
              <br />
              <small className="font-medium opacity-80">Fieldwork App</small>
            </span>
          </a>

          <div className="hidden lg:flex gap-[26px] ml-auto font-medium text-[0.95rem]">
            <a
              href="#operations"
              className="no-underline opacity-[0.88] hover:opacity-100 hover:underline hover:underline-offset-[6px]"
            >
              Field Operations
            </a>
            <a
              href="#barangays"
              className="no-underline opacity-[0.88] hover:opacity-100 hover:underline hover:underline-offset-[6px]"
            >
              70 Barangays
            </a>
            <a
              href="#activities"
              className="no-underline opacity-[0.88] hover:opacity-100 hover:underline hover:underline-offset-[6px]"
            >
              Field Work Activities
            </a>
          </div>

          <button
            type="button"
            disabled={signingIn}
            onClick={() =>
              handleSignIn(requestedAdminRoute ? 'admin' : 'worker')
            }
            className="ml-auto lg:ml-0 inline-flex items-center justify-center gap-2 px-[18px] py-[9px] rounded-full font-semibold border-2 border-transparent text-[0.92rem] bg-[#f2b632] text-[#10231b] hover:bg-[#ffc94d] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]"
          >
            {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
            Sign In
          </button>
        </nav>

        <div
          id="top"
          className="relative z-10 flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] gap-12 items-end pt-[clamp(24px,6vh,72px)] px-[clamp(20px,5vw,64px)] pb-[clamp(48px,9vh,96px)] max-w-[1360px] w-full mx-auto"
        >
          <div>
            <p className="font-semibold text-[#f2b632] m-0 mb-4">
              Maasin City, Southern Leyte · Field Operation and Activities
            </p>
            <h1 className="font-landing-display text-[clamp(2.5rem,6.2vw,5.2rem)] font-extrabold tracking-[-0.025em] leading-[1.08] m-0 max-w-[13ch] animate-ocag-rise">
              Every field visit, on the map and on record.
            </h1>
            <p className="text-[1.15rem] max-w-[52ch] mt-[22px] mb-[30px] text-[#e6efe8]">
              Agriculturists capture geotagged photos in the field, even without
              signal. Reports sync when the phone reconnects, and monthly Field
              Work Activities forms are ready to print.
            </p>

            <div className="flex flex-wrap items-center gap-4" id="signin">
              <button
                type="button"
                disabled={signingIn}
                onClick={() =>
                  handleSignIn(requestedAdminRoute ? 'admin' : 'worker')
                }
                className="inline-flex items-center justify-center gap-2 px-[24px] py-[13px] rounded-full font-semibold border-2 border-transparent text-base bg-[#f2b632] text-[#10231b] hover:bg-[#ffc94d] disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]"
              >
                {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
                {requestedAdminRoute
                  ? 'Sign in to Admin Portal'
                  : 'Register / Sign in as Field Worker'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-4">
              <PWAInstallButton
                label="Install app on phone"
                variant="landing-link"
              />
              <span aria-hidden="true" className="text-[#cfe0d5]/50">
                ·
              </span>
              <button
                type="button"
                disabled={signingIn}
                onClick={() =>
                  handleSignIn(requestedAdminRoute ? 'worker' : 'admin')
                }
                className="inline-flex items-center gap-2 text-[0.92rem] text-[#cfe0d5] underline underline-offset-4 hover:text-white disabled:opacity-60 cursor-pointer bg-transparent border-0 p-0 focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]"
              >
                {requestedAdminRoute
                  ? 'Field Worker sign-in'
                  : 'Admin web portal login'}
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 max-w-lg rounded-2xl border border-red-300/40 bg-red-950/75 backdrop-blur-md px-4 py-3 text-sm text-red-100"
              >
                {errorMsg}
              </div>
            )}
          </div>

          <aside
            aria-label="Sample geotagged photo"
            className="self-end justify-self-start lg:justify-self-end w-[min(100%,330px)] bg-[rgba(8,32,23,0.72)] backdrop-blur-[12px] border border-white/[0.22] rounded-[18px] p-3 lg:rotate-[1.5deg] shadow-[0_18px_40px_rgba(0,0,0,0.35)] animate-ocag-rise-delayed"
          >
            <div className="h-[120px] rounded-[10px] bg-[linear-gradient(160deg,#3f9e5f,#1d6b3f_60%,#0f4a2e)] grid place-items-center relative">
              <span className="absolute inset-[10px] border-[1.5px] border-white/55 rounded-[6px]" />
              <svg
                width="46"
                height="46"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#fff"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 21V11" />
                <path d="M12 11C12 7 9 5 5 5c0 4 2 6 7 6z" />
                <path d="M12 14c0-3 2.5-5 7-5 0 3.5-2.5 5-7 5z" />
              </svg>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-[3px] mt-3 mx-1 mb-1 text-[0.85rem]">
              <dt className="text-[#f2b632] font-semibold">Barangay</dt>
              <dd className="m-0 tabular-nums">Mahayahay, Maasin City</dd>
              <dt className="text-[#f2b632] font-semibold">Location</dt>
              <dd className="m-0 tabular-nums">10.1303° N, 124.8452° E</dd>
              <dt className="text-[#f2b632] font-semibold">Accuracy</dt>
              <dd className="m-0 tabular-nums">± 4 m</dd>
              <dt className="text-[#f2b632] font-semibold">Time</dt>
              <dd className="m-0 tabular-nums">06 Dec 2026 · 09:41</dd>
            </dl>
            <p className="mt-2 mx-1 mb-0.5 text-[0.78rem] text-[#bcd2c3]">
              Sample of the stamp on every field photo
            </p>
          </aside>
        </div>
      </header>

      <main>
        <section
          id="programs"
          className="py-[clamp(56px,9vw,112px)] px-[clamp(20px,5vw,64px)] max-w-[1360px] mx-auto"
        >
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.2fr] gap-10 mb-8">
            <h2 className="font-landing-display text-[clamp(2rem,4vw,3.2rem)] leading-[1.08] tracking-[-0.02em] m-0">
              Programs we serve in the field
            </h2>
            <p className="text-[#4c5f55] dark:text-[#a3b8aa] text-[1.1rem] m-0 self-end max-w-[56ch]">
              Every field activity supports one of the city’s Regular Programs
              or Support Sections.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-y-6 gap-x-10 py-8 border-t-2 border-[#10231b] dark:border-[#e8f1ea]">
            <h3 className="font-landing-display text-[1.5rem] leading-[1.08] m-0">
              Regular Programs
            </h3>
            <ul className="list-none m-0 p-0 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-y-[34px] gap-x-4">
              {REGULAR_PROGRAMS.map((program) => (
                <li
                  key={program.name}
                  className="flex flex-col items-center text-center gap-3.5"
                >
                  <span
                    className={`w-24 h-24 sm:w-28 sm:h-28 rounded-full grid place-items-center shadow-[0_0_0_5px_#ffffff,0_10px_22px_rgba(12,59,43,0.25)] dark:shadow-[0_0_0_5px_#14271d,0_10px_22px_rgba(0,0,0,0.45)] ${program.bgClass}`}
                  >
                    {program.icon}
                  </span>
                  <span className="font-semibold text-base leading-[1.3] max-w-[17ch]">
                    {program.name}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-y-6 gap-x-10 py-8 border-t border-[#d9e2d6] dark:border-[#25402f]">
            <h3 className="font-landing-display text-[1.5rem] leading-[1.08] m-0">
              Support Sections
            </h3>
            <ul className="list-none m-0 p-0 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-y-[34px] gap-x-4">
              {SUPPORT_SECTIONS.map((section) => (
                <li
                  key={section.name}
                  className="flex flex-col items-center text-center gap-3.5"
                >
                  <span
                    className={`w-24 h-24 sm:w-28 sm:h-28 rounded-full grid place-items-center shadow-[0_0_0_5px_#ffffff,0_10px_22px_rgba(12,59,43,0.25)] dark:shadow-[0_0_0_5px_#14271d,0_10px_22px_rgba(0,0,0,0.45)] ${section.bgClass}`}
                  >
                    {section.icon}
                  </span>
                  <span className="font-semibold text-base leading-[1.3] max-w-[17ch]">
                    {section.name}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section
          id="barangays"
          className="pt-[clamp(56px,9vw,112px)] pb-0 px-[clamp(20px,5vw,64px)] max-w-[1360px] mx-auto"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-0 border-t-2 border-[#10231b] dark:border-[#e8f1ea] border-b border-b-[#d9e2d6] dark:border-b-[#25402f]">
            <div className="py-7 pr-6 pl-0">
              <strong className="font-landing-display text-[clamp(2.6rem,6vw,4.6rem)] leading-none block text-[#17734a] dark:text-[#4cc38a]">
                70
              </strong>
              <span className="text-[#4c5f55] dark:text-[#a3b8aa]">
                barangays covered
              </span>
            </div>
            <div className="py-7 pr-6 pl-0 sm:pl-6 border-t sm:border-t-0 sm:border-l border-[#d9e2d6] dark:border-[#25402f]">
              <strong className="font-landing-display text-[clamp(2.6rem,6vw,4.6rem)] leading-none block text-[#17734a] dark:text-[#4cc38a]">
                10 + 60
              </strong>
              <span className="text-[#4c5f55] dark:text-[#a3b8aa]">
                urban and rural barangays in the registry
              </span>
            </div>
            <div className="py-7 pr-6 pl-0 sm:pl-6 border-t sm:border-t-0 sm:border-l border-[#d9e2d6] dark:border-[#25402f]">
              <strong className="font-landing-display text-[clamp(2.6rem,6vw,4.6rem)] leading-none block text-[#17734a] dark:text-[#4cc38a]">
                0 bars
              </strong>
              <span className="text-[#4c5f55] dark:text-[#a3b8aa]">
                of signal needed to log a visit
              </span>
            </div>
          </div>
        </section>

        <section
          id="operations"
          className="py-[clamp(56px,9vw,112px)] px-[clamp(20px,5vw,64px)] max-w-[1360px] mx-auto"
        >
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.2fr] gap-10 mb-12">
            <h2 className="font-landing-display text-[clamp(2rem,4vw,3.2rem)] leading-[1.08] tracking-[-0.02em] m-0">
              From the rice field to the monthly report
            </h2>
            <p className="text-[#4c5f55] dark:text-[#a3b8aa] text-[1.1rem] m-0 self-end max-w-[56ch]">
              Field workers only have to take the photo. The app handles
              location, timing and filing.
            </p>
          </div>
          <ol className="list-none m-0 p-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {OPERATIONS_STEPS.map((item) => (
              <li
                key={item.step}
                className="bg-white dark:bg-[#14271d] border border-[#d9e2d6] dark:border-[#25402f] rounded-[18px] p-6 relative"
              >
                <span
                  aria-hidden="true"
                  className="grid place-items-center w-[34px] h-[34px] rounded-full bg-[#0c3b2b] text-white font-bold mb-4"
                >
                  {item.step}
                </span>
                <h3 className="font-landing-display text-[1.2rem] leading-[1.08] m-0 mb-2">
                  {item.title}
                </h3>
                <p className="m-0 text-[#4c5f55] dark:text-[#a3b8aa] text-[0.95rem]">
                  {item.description}
                </p>
              </li>
            ))}
          </ol>
        </section>

        <section
          id="offline"
          className="py-[clamp(56px,9vw,112px)] px-[clamp(20px,5vw,64px)] max-w-[1360px] mx-auto"
        >
          <div className="bg-[#0c3b2b] text-white rounded-[28px] p-[clamp(28px,5vw,64px)] grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-10 items-center">
            <div>
              <h2 className="font-landing-display text-[clamp(1.8rem,3.6vw,2.8rem)] leading-[1.08] m-0 mb-3.5">
                No signal in the upland barangay? Keep working.
              </h2>
              <p className="text-[#cfe0d5] m-0 max-w-[46ch]">
                Visits are saved on the phone and upload by themselves once it’s
                back online. Try it.
              </p>
            </div>

            <div className="bg-white text-[#10231b] rounded-[24px] p-[18px] grid gap-3 shadow-[0_20px_50px_rgba(0,0,0,0.35)]">
              <div className="flex justify-between items-center">
                <b>Signal</b>
                <button
                  type="button"
                  role="switch"
                  aria-checked={demoOnline}
                  onClick={handleDemoToggle}
                  className={`border-0 rounded-full py-1.5 px-3.5 font-semibold cursor-pointer text-white transition-colors focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px] ${
                    demoOnline ? 'bg-[#17734a]' : 'bg-[#8a3b2e]'
                  }`}
                >
                  {demoOnline ? 'Online' : 'Offline'}
                </button>
              </div>

              <ul
                aria-live="polite"
                className="list-none m-0 p-0 grid gap-2 min-h-[96px] content-start"
              >
                {demoQueue.length === 0 ? (
                  <li className="text-[#5b6b61] py-1.5">
                    No visits logged yet.
                  </li>
                ) : (
                  demoQueue.map((item) => (
                    <li
                      key={item.id}
                      className="flex justify-between bg-[#eef3ec] rounded-[10px] py-[9px] px-3 text-[0.92rem]"
                    >
                      <span>Visit {item.id}</span>
                      <i
                        className={`not-italic font-semibold ${
                          item.uploaded ? 'text-[#17734a]' : 'text-[#8a5a00]'
                        }`}
                      >
                        {item.uploaded ? 'Uploaded' : 'Waiting for signal'}
                      </i>
                    </li>
                  ))
                )}
              </ul>

              <button
                type="button"
                onClick={handleDemoLogVisit}
                className="w-full inline-flex items-center justify-center gap-2 py-[9px] px-[18px] rounded-full font-semibold border-2 border-transparent text-[0.92rem] bg-[#f2b632] text-[#10231b] hover:bg-[#ffc94d] transition-colors cursor-pointer focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]"
              >
                Log a visit
              </button>
            </div>
          </div>
        </section>

        <section
          id="activities"
          className="pt-0 pb-[clamp(56px,9vw,112px)] px-[clamp(20px,5vw,64px)] max-w-[1360px] mx-auto"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <article className="lg:row-span-2 p-7 rounded-[18px] bg-[#0c3b2b] text-white border border-[#0c3b2b]">
              <h3 className="font-landing-display text-[2rem] leading-[1.08] m-0 mb-2.5">
                Field Work Activities, ready to sign
              </h3>
              <p className="m-0 text-[#cfe0d5]">
                View each worker’s activity log by month, then generate the
                printable Field Work Activities form or a CSV report without
                retyping a thing.
              </p>
              <div className="flex flex-wrap gap-2 mt-5">
                <span className="border border-white/35 rounded-full py-1 px-3 text-[0.88rem]">
                  Monthly calendar
                </span>
                <span className="border border-white/35 rounded-full py-1 px-3 text-[0.88rem]">
                  Printable form
                </span>
                <span className="border border-white/35 rounded-full py-1 px-3 text-[0.88rem]">
                  CSV export
                </span>
              </div>
            </article>

            <article className="p-7 rounded-[18px] bg-white dark:bg-[#14271d] border border-[#d9e2d6] dark:border-[#25402f]">
              <h3 className="font-landing-display text-[1.5rem] leading-[1.08] m-0 mb-2.5">
                For field workers
              </h3>
              <p className="m-0 text-[#4c5f55] dark:text-[#a3b8aa]">
                Register with your Google account, install the app on your phone
                and start logging visits.
              </p>
            </article>

            <article className="p-7 rounded-[18px] bg-white dark:bg-[#14271d] border border-[#d9e2d6] dark:border-[#25402f]">
              <h3 className="font-landing-display text-[1.5rem] leading-[1.08] m-0 mb-2.5">
                For administrators
              </h3>
              <p className="m-0 text-[#4c5f55] dark:text-[#a3b8aa]">
                Manage field personnel, check photo coordinates on the map and
                compile monthly reports through the web portal.
              </p>
            </article>
          </div>
        </section>

        <section className="pt-0 pb-[clamp(56px,9vw,112px)] px-[clamp(20px,5vw,64px)] max-w-[1360px] mx-auto">
          <div className="bg-[#0c3b2b] text-white rounded-[28px] p-[clamp(32px,6vw,72px)] space-y-5">
            <div className="flex flex-wrap gap-6 items-center justify-between">
              <h2 className="font-landing-display text-[clamp(1.8rem,4vw,3rem)] leading-[1.08] m-0 max-w-[18ch]">
                Ready for your next field visit?
              </h2>
              <div className="flex flex-wrap items-center gap-5">
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => handleSignIn('worker')}
                  className="inline-flex items-center justify-center gap-2 px-[24px] py-[13px] rounded-full font-semibold border-2 border-transparent text-base bg-[#f2b632] text-[#10231b] hover:bg-[#ffc94d] disabled:opacity-60 transition-colors cursor-pointer focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]"
                >
                  {signingInTarget === 'worker' && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  Register / Sign in as Field Worker
                </button>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => handleSignIn('admin')}
                  className="inline-flex items-center gap-2 text-[0.95rem] text-[#cfe0d5] underline underline-offset-4 hover:text-white disabled:opacity-60 cursor-pointer bg-transparent border-0 p-0 focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]"
                >
                  {signingInTarget === 'admin' && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  Admin web portal
                </button>
              </div>
            </div>
            {errorMsg && (
              <div
                role="alert"
                className="rounded-2xl border border-red-300/40 bg-red-950/75 px-4 py-3 text-sm text-red-100"
              >
                {errorMsg}
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="pt-7 px-[clamp(20px,5vw,64px)] pb-12 text-[#4c5f55] dark:text-[#a3b8aa] text-[0.9rem] flex flex-col sm:flex-row items-center justify-between gap-3 max-w-[1360px] mx-auto border-t border-[#d9e2d6] dark:border-[#25402f]">
        <span>
          Office of the City Agriculturist · Maasin City, Southern Leyte ·
          Fieldwork App
        </span>
        <nav aria-label="Legal" className="flex items-center gap-5">
          <a
            href={`${BASE_URL}privacy`}
            onClick={(e) => {
              if (onNavigate) {
                e.preventDefault();
                onNavigate('/privacy');
              }
            }}
            className="underline underline-offset-4 hover:text-[#10231b] dark:hover:text-white"
          >
            Privacy Policy
          </a>
          <a
            href={`${BASE_URL}terms`}
            onClick={(e) => {
              if (onNavigate) {
                e.preventDefault();
                onNavigate('/terms');
              }
            }}
            className="underline underline-offset-4 hover:text-[#10231b] dark:hover:text-white"
          >
            Terms of Use
          </a>
        </nav>
      </footer>
    </div>
  );
};
