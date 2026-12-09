import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';

const STORAGE_NOTICE_ACK_KEY = 'oca_storage_notice_ack_v1';

interface StorageNoticeBannerProps {
  onNavigate: (path: '/privacy' | '/terms') => void;
}

export const StorageNoticeBanner: React.FC<StorageNoticeBannerProps> = ({
  onNavigate,
}) => {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_NOTICE_ACK_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (dismissed) {
    return null;
  }

  const handleAcknowledge = () => {
    try {
      localStorage.setItem(STORAGE_NOTICE_ACK_KEY, '1');
    } catch {
      // Ignore storage error
    }
    setDismissed(true);
  };

  return (
    <aside
      aria-label="Essential cookies and offline storage notice"
      className="fixed bottom-3 left-3 right-3 sm:left-auto sm:right-5 sm:bottom-5 sm:max-w-md z-40 bg-white border border-[#CBDAC7] rounded-2xl p-3.5 sm:p-4 shadow-lg"
    >
      <div className="flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#166B1A] shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0 space-y-2">
          <p className="text-xs text-slate-700 leading-relaxed">
            This app uses essential authentication cookies and local offline storage to keep your fieldwork synced without signal. No advertising cookies are used.{' '}
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy');
              }}
              className="font-semibold text-[#166B1A] underline underline-offset-2 hover:text-[#145318]"
            >
              Privacy Policy
            </a>
            {' · '}
            <a
              href="/terms"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms');
              }}
              className="font-semibold text-[#166B1A] underline underline-offset-2 hover:text-[#145318]"
            >
              Terms
            </a>
          </p>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleAcknowledge}
              className="min-h-[36px] px-4 py-1.5 rounded-full bg-[#166B1A] text-white text-xs font-semibold hover:bg-[#145318] transition-colors cursor-pointer"
            >
              Understood
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
