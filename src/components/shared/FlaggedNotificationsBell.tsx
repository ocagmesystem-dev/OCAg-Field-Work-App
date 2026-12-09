import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  Eye,
  Flag,
  X,
} from 'lucide-react';
import {
  BrowserNotificationState,
  getBrowserNotificationPermission,
  getFlagSignature,
  loadNotifiedFlagSignatures,
  loadReadFlagSignatures,
  requestBrowserNotificationPermission,
  saveNotifiedFlagSignatures,
  saveReadFlagSignatures,
  sendFlaggedActivityNotification,
} from '../../lib/notifications';
import { FieldActivity } from '../../types/fieldWork';

interface FlaggedNotificationsBellProps {
  activities: FieldActivity[];
  scopeKey: string;
  showWorkerName?: boolean;
  onInspectActivity: (activity: FieldActivity) => void;
  onUnreadCountChange?: (count: number) => void;
}

export const FlaggedNotificationsBell: React.FC<
  FlaggedNotificationsBellProps
> = ({
  activities,
  scopeKey,
  showWorkerName = false,
  onInspectActivity,
  onUnreadCountChange,
}) => {
  const [open, setOpen] = useState(false);
  const [readSignatures, setReadSignatures] = useState<string[]>(() =>
    loadReadFlagSignatures(scopeKey)
  );
  const [permission, setPermission] = useState<BrowserNotificationState>(() =>
    getBrowserNotificationPermission()
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setReadSignatures(loadReadFlagSignatures(scopeKey));
    const syncRead = () => setReadSignatures(loadReadFlagSignatures(scopeKey));
    window.addEventListener('oca-read-flags-changed', syncRead);
    window.addEventListener('focus', syncRead);
    return () => {
      window.removeEventListener('oca-read-flags-changed', syncRead);
      window.removeEventListener('focus', syncRead);
    };
  }, [scopeKey]);

  const flaggedActivities = useMemo(() => {
    return activities
      .filter((a) => a.verificationStatus === 'flagged')
      .sort((a, b) =>
        `${b.activityDate} ${b.timeLogged}`.localeCompare(
          `${a.activityDate} ${a.timeLogged}`
        )
      );
  }, [activities]);

  const readSet = useMemo(() => new Set(readSignatures), [readSignatures]);

  const unreadActivities = useMemo(
    () =>
      flaggedActivities.filter((act) => !readSet.has(getFlagSignature(act))),
    [flaggedActivities, readSet]
  );

  useEffect(() => {
    onUnreadCountChange?.(unreadActivities.length);
  }, [unreadActivities.length, onUnreadCountChange]);

  // Dispatch browser/PWA notification once per newly detected unread flagged item
  useEffect(() => {
    if (permission !== 'granted' || unreadActivities.length === 0 || !scopeKey) {
      return;
    }
    const alreadyNotified = new Set(loadNotifiedFlagSignatures(scopeKey));
    const toNotify = unreadActivities.filter(
      (act) => !alreadyNotified.has(getFlagSignature(act))
    );
    if (toNotify.length === 0) return;

    const updatedNotified = saveNotifiedFlagSignatures(scopeKey, [
      ...alreadyNotified,
      ...toNotify.map(getFlagSignature),
    ]);
    void updatedNotified;

    for (const act of toNotify.slice(0, 3)) {
      void sendFlaggedActivityNotification(act, showWorkerName);
    }
  }, [permission, unreadActivities, scopeKey, showWorkerName]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const handleMarkRead = (act: FieldActivity) => {
    const sig = getFlagSignature(act);
    setReadSignatures((prev) => saveReadFlagSignatures(scopeKey, [...prev, sig]));
  };

  const handleMarkAllRead = () => {
    const allSigs = flaggedActivities.map(getFlagSignature);
    setReadSignatures((prev) =>
      saveReadFlagSignatures(scopeKey, [...prev, ...allSigs])
    );
  };

  const handleEnableBrowserAlerts = async () => {
    const next = await requestBrowserNotificationPermission();
    setPermission(next);
  };

  const unreadCount = unreadActivities.length;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Flagged activity notifications (${unreadCount} unread)`}
        aria-expanded={open}
        className={`relative min-h-[36px] min-w-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
          unreadCount > 0
            ? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
      >
        {unreadCount > 0 ? (
          <BellRing className="w-4 h-4 text-red-600 shrink-0" />
        ) : (
          <Bell className="w-4 h-4 text-slate-600 shrink-0" />
        )}
        {unreadCount > 0 && (
          <span className="px-1.5 min-w-[18px] h-[18px] rounded-md bg-red-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[calc(100vw-2rem)] sm:w-96 max-w-sm rounded-2xl border border-slate-200 bg-white shadow-2xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
            <div className="flex items-center gap-2 min-w-0">
              <Flag className="w-4 h-4 text-red-600 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900">
                  Flagged Activity Alerts
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {unreadCount} unread · {flaggedActivities.length} total flagged
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-teal-700 hover:bg-teal-50"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Mark all read
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
                aria-label="Close notifications"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {permission !== 'unsupported' && (
            <div className="px-4 py-2.5 border-b border-slate-100 bg-white flex items-center justify-between gap-2 text-[11px]">
              {permission === 'granted' ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <BellRing className="w-3.5 h-3.5 shrink-0" />
                  Device pop-up alerts enabled
                </span>
              ) : permission === 'denied' ? (
                <span className="inline-flex items-center gap-1.5 text-slate-500">
                  <BellOff className="w-3.5 h-3.5 shrink-0" />
                  Browser alerts blocked in site settings
                </span>
              ) : (
                <>
                  <span className="text-slate-600">
                    Get instant pop-up alerts when entries are flagged
                  </span>
                  <button
                    type="button"
                    onClick={handleEnableBrowserAlerts}
                    className="px-2.5 py-1 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 whitespace-nowrap shrink-0"
                  >
                    Enable Alerts
                  </button>
                </>
              )}
            </div>
          )}

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {flaggedActivities.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No flagged fieldwork activities right now.
              </div>
            ) : (
              flaggedActivities.map((act) => {
                const isUnread = !readSet.has(getFlagSignature(act));
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      handleMarkRead(act);
                      setOpen(false);
                      onInspectActivity(act);
                    }}
                    className={`w-full text-left p-3.5 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3 ${
                      isUnread ? 'bg-red-50/60' : 'bg-white'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                        {isUnread && (
                          <span
                            className="w-2 h-2 rounded-full bg-red-600 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-semibold text-red-700">
                          Brgy. {act.barangay}
                        </span>
                        <span>·</span>
                        <span>
                          {act.activityDate} {act.timeLogged}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {showWorkerName
                          ? `${act.workerName} — ${act.activityType}`
                          : act.activityType}
                      </div>
                      <p className="text-[11px] text-slate-600 line-clamp-2">
                        {act.adminNotes?.trim() ||
                          'Flagged for verification review. Tap to inspect.'}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 shrink-0 mt-0.5">
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface FlaggedActivityBannerProps {
  activities: FieldActivity[];
  scopeKey: string;
  onInspectActivity: (activity: FieldActivity) => void;
}

export const FlaggedActivityBanner: React.FC<FlaggedActivityBannerProps> = ({
  activities,
  scopeKey,
  onInspectActivity,
}) => {
  const [readSignatures, setReadSignatures] = useState<string[]>(() =>
    loadReadFlagSignatures(scopeKey)
  );

  useEffect(() => {
    setReadSignatures(loadReadFlagSignatures(scopeKey));
  }, [scopeKey]);

  // Listen for storage updates if user marks read from header bell or another tab
  useEffect(() => {
    const syncRead = () => setReadSignatures(loadReadFlagSignatures(scopeKey));
    window.addEventListener('oca-read-flags-changed', syncRead);
    window.addEventListener('focus', syncRead);
    return () => {
      window.removeEventListener('oca-read-flags-changed', syncRead);
      window.removeEventListener('focus', syncRead);
    };
  }, [scopeKey]);

  const readSet = useMemo(() => new Set(readSignatures), [readSignatures]);

  const unreadFlagged = useMemo(() => {
    return activities
      .filter(
        (a) =>
          a.verificationStatus === 'flagged' &&
          !readSet.has(getFlagSignature(a))
      )
      .sort((a, b) =>
        `${b.activityDate} ${b.timeLogged}`.localeCompare(
          `${a.activityDate} ${a.timeLogged}`
        )
      );
  }, [activities, readSet]);

  if (unreadFlagged.length === 0) return null;

  const latest = unreadFlagged[0];

  const handleDismissAll = () => {
    const sigs = unreadFlagged.map(getFlagSignature);
    setReadSignatures((prev) =>
      saveReadFlagSignatures(scopeKey, [...prev, ...sigs])
    );
  };

  const handleInspectLatest = () => {
    const sig = getFlagSignature(latest);
    setReadSignatures((prev) =>
      saveReadFlagSignatures(scopeKey, [...prev, sig])
    );
    onInspectActivity(latest);
  };

  return (
    <div
      role="alert"
      className="no-print p-4 rounded-2xl border border-red-300 bg-red-50 text-red-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-start gap-3 min-w-0">
        <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
        <div className="min-w-0 space-y-0.5">
          <div className="text-xs sm:text-sm font-bold text-red-900">
            {unreadFlagged.length === 1
              ? '1 Flagged Field Activity Needs Your Attention'
              : `${unreadFlagged.length} Flagged Field Activities Need Your Attention`}
          </div>
          <p className="text-xs text-red-800">
            Brgy. {latest.barangay} ({latest.activityDate} {latest.timeLogged}) —{' '}
            {latest.adminNotes?.trim() ||
              `${latest.activityType} was flagged during admin review.`}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={handleInspectLatest}
          className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-700 text-white text-xs font-semibold hover:bg-red-800 whitespace-nowrap"
        >
          <Eye className="w-3.5 h-3.5" />
          Inspect Entry
        </button>
        <button
          type="button"
          onClick={handleDismissAll}
          className="min-h-[36px] px-3 py-1.5 rounded-xl border border-red-300 bg-white text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
};
