import { FieldActivity } from '../types/fieldWork';

const READ_FLAGS_PREFIX = 'oca_read_flagged_v1_';
const NOTIFIED_FLAGS_PREFIX = 'oca_notified_flags_v1_';

export function getFlagSignature(activity: FieldActivity): string {
  const notePart = (activity.adminNotes || '').trim().slice(0, 120);
  return `${activity.id}::${activity.verificationStatus}::${notePart}`;
}

export function loadReadFlagSignatures(scopeKey: string): string[] {
  if (!scopeKey) return [];
  try {
    const raw = localStorage.getItem(`${READ_FLAGS_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

export function saveReadFlagSignatures(
  scopeKey: string,
  signatures: string[]
): string[] {
  const unique = Array.from(new Set(signatures)).slice(-300);
  try {
    if (scopeKey) {
      localStorage.setItem(
        `${READ_FLAGS_PREFIX}${scopeKey}`,
        JSON.stringify(unique)
      );
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('oca-read-flags-changed', { detail: scopeKey })
      );
    }
  } catch {
    // Ignore storage quota errors
  }
  return unique;
}

export function loadNotifiedFlagSignatures(scopeKey: string): string[] {
  if (!scopeKey) return [];
  try {
    const raw = localStorage.getItem(`${NOTIFIED_FLAGS_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

export function saveNotifiedFlagSignatures(
  scopeKey: string,
  signatures: string[]
): string[] {
  const unique = Array.from(new Set(signatures)).slice(-300);
  try {
    if (scopeKey) {
      localStorage.setItem(
        `${NOTIFIED_FLAGS_PREFIX}${scopeKey}`,
        JSON.stringify(unique)
      );
    }
  } catch {
    // Ignore storage quota errors
  }
  return unique;
}

export type BrowserNotificationState =
  | NotificationPermission
  | 'unsupported';

export function getBrowserNotificationPermission(): BrowserNotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function sendFlaggedActivityNotification(
  activity: FieldActivity,
  includeWorkerName: boolean
): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return;
  }

  const title = includeWorkerName
    ? `Flagged Activity: ${activity.workerName}`
    : `Flagged Field Activity — Brgy. ${activity.barangay}`;

  const noteText = activity.adminNotes?.trim()
    ? `Note: ${activity.adminNotes.trim()}`
    : 'Needs verification review.';

  const body = `${activity.activityType} (${activity.activityDate} ${activity.timeLogged})\n${noteText}`;
  const options: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: `flagged_${activity.id}`,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(title, options);
        return;
      }
    }
    new Notification(title, options);
  } catch {
    // Fallback silently if browser blocks background notification creation
  }
}
