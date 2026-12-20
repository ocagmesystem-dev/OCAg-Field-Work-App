import { QueuedFieldActivity } from '../types/fieldWork';

const DB_NAME = 'maasin_fieldtrack_offline';
const STORE_NAME = 'pending_activities';
const LS_FALLBACK_KEY = 'maasin_fieldtrack_pending_queue_v1';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function getQueuedActivities(workerId?: string): Promise<QueuedFieldActivity[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as QueuedFieldActivity[]) || [];
        const filtered = workerId ? items.filter((i) => i.workerId === workerId) : items;
        filtered.sort((a, b) => b.queuedAtIso.localeCompare(a.queuedAtIso));
        resolve(filtered);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      const items: QueuedFieldActivity[] = raw ? JSON.parse(raw) : [];
      return workerId ? items.filter((i) => i.workerId === workerId) : items;
    } catch {
      return [];
    }
  }
}

export async function enqueueOfflineActivity(item: QueuedFieldActivity): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = await getQueuedActivities();
    const next = [item, ...existing.filter((x) => x.id !== item.id)];
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(next));
  }
}

export async function removeQueuedActivity(id: string): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = await getQueuedActivities();
    const next = existing.filter((x) => x.id !== id);
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(next));
  }
}

export async function updateQueuedActivityError(id: string, lastError: string): Promise<void> {
  const items = await getQueuedActivities();
  const target = items.find((i) => i.id === id);
  if (!target) return;
  await enqueueOfflineActivity({
    ...target,
    lastError,
    lastErrorAtIso: lastError ? new Date().toISOString() : undefined,
  });
}
