import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { QrCodeSvg } from './QrCodeSvg';

interface PWAInstallButtonProps {
  compact?: boolean;
  label?: string;
  variant?: 'default' | 'landing-ghost' | 'landing-link';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  label,
  variant = 'default',
}) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  const workerAppUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/` : '/';

  if (isInstalled && !label) {
    return null;
  }

  const handleAction = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(workerAppUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const buttonClassName =
    variant === 'landing-link'
      ? 'inline-flex items-center gap-1.5 text-[0.92rem] text-[#cfe0d5] underline underline-offset-4 hover:text-white cursor-pointer bg-transparent border-0 p-0 whitespace-nowrap shrink-0 focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]'
      : variant === 'landing-ghost'
        ? 'inline-flex items-center justify-center gap-2 px-[22px] py-[13px] rounded-full border-2 border-white/65 bg-white/[0.08] text-white text-base font-semibold hover:bg-white/20 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-3 focus-visible:outline-[#f2b632] focus-visible:outline-offset-[3px]'
        : compact
          ? 'min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0'
          : 'min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0';

  return (
    <>
      <button
        type="button"
        onClick={handleAction}
        className={buttonClassName}
      >
        {variant === 'default' &&
          (compact ? (
            <Download className="w-3.5 h-3.5 text-teal-700" />
          ) : (
            <Smartphone className="w-4 h-4 text-teal-700" />
          ))}
        <span>
          {label || (compact ? 'Install App' : 'Install App on Phone')}
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Mobile App on Phone"
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/logo.png"
                  alt="Office of the City Agriculturist Logo"
                  className="w-10 h-10 rounded-full object-cover shrink-0"
                />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 leading-snug">
                    Install Office of the City Agriculturist Fieldwork APP
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Installs directly to the Android home screen or iPhone without
                    an app store.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Close guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                Browser app installation is blocked inside preview frames. Open
                the direct app link below in Chrome on your phone (or scan the
                QR code) to install in one tap.
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="shrink-0">
                <QrCodeSvg value={workerAppUrl} size={148} />
              </div>
              <div className="space-y-3 text-xs text-slate-700 min-w-0 w-full">
                <div className="font-semibold text-slate-900">
                  Scan QR Code or Open Link on Phone
                </div>
                <div className="font-mono text-[11px] bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-700 truncate">
                  {workerAppUrl}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={workerAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Install Link
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-100 whitespace-nowrap"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {isIOS ? (
              <div className="space-y-2 text-xs text-slate-700 leading-relaxed">
                <div className="font-semibold text-slate-900">
                  iPhone / iPad (Safari):
                </div>
                <ol className="space-y-1.5 list-decimal pl-4">
                  <li>Open the link above in Safari.</li>
                  <li>Tap the Share icon in the bottom toolbar.</li>
                  <li>Tap Add to Home Screen.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-2 text-xs text-slate-700 leading-relaxed">
                <div className="font-semibold text-slate-900">
                  Android Phone (Chrome WebAPK Install):
                </div>
                <ol className="space-y-1.5 list-decimal pl-4">
                  <li>
                    Scan the QR code or tap{' '}
                    <span className="font-semibold">Open Install Link</span> on
                    your Android phone.
                  </li>
                  <li>
                    Tap <span className="font-semibold">Install App on Phone</span>{' '}
                    (or open Chrome Menu and tap{' '}
                    <span className="font-semibold">Install app</span>).
                  </li>
                  <li>
                    Android creates a standalone app icon with offline caching
                    and GPS camera support.
                  </li>
                </ol>
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1.5">
              <div className="font-semibold text-slate-800">
                Packaging a Signed .apk File (Optional)
              </div>
              <p>
                A signed Android <code>.apk</code> binary requires the Android
                SDK/JDK (not available inside browser sandboxes). To generate a
                distributable <code>.apk</code> on a PC, open{' '}
                <a
                  href="https://www.pwabuilder.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-teal-700 font-semibold underline"
                >
                  PWABuilder.com
                </a>{' '}
                and enter your live Worker App URL above.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};
