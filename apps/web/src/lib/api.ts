import type { Profile } from '@brain/shared';
let sessionRequest: Promise<Profile> | null = null;
const pendingDeletionKey = 'brain.pendingGuestDeletion';
const deletedGuestKey = 'brain.guestDeleted';
export type BrowserDeletion = { receipt: string; playerId: string };

export function browserDeletion() {
  try {
    const saved = localStorage.getItem(pendingDeletionKey);
    return {
      pending: saved ? JSON.parse(saved) as BrowserDeletion : null,
      deleted: localStorage.getItem(deletedGuestKey) === 'true',
    };
  } catch {
    return { pending: null, deleted: false };
  }
}

export async function recordBrowserDeletion(playerId: string) {
  const save = () => {
    const existing = browserDeletion().pending;
    if (existing) return existing;
    const pending = { receipt: crypto.randomUUID(), playerId };
    localStorage.setItem(pendingDeletionKey, JSON.stringify(pending));
    return pending;
  };
  return navigator.locks ? navigator.locks.request(pendingDeletionKey, save) : save();
}

export async function finishBrowserDeletion(pending: BrowserDeletion) {
  const result = await api<{ status: 'pending' | 'deleted' }>('/profile', 'DELETE', { receipt: pending.receipt });
  if (result.status !== 'deleted') return false;
  const prefix = `brain.countDraft.${pending.playerId}.`;
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    if (key?.startsWith(prefix)) localStorage.removeItem(key);
  }
  localStorage.setItem(deletedGuestKey, 'true');
  localStorage.removeItem(pendingDeletionKey);
  return true;
}

export function ensureSession(startFresh = false) {
  const state = browserDeletion();
  if (state.pending || (state.deleted && !startFresh))
    return Promise.reject(new Error('Go to Home to check deletion or create a new guest profile.'));
  sessionRequest ??= api<Profile>('/session', 'POST').finally(() => {
    sessionRequest = null;
  });
  return startFresh ? sessionRequest.then((profile) => {
    localStorage.removeItem(deletedGuestKey);
    return profile;
  }) : sessionRequest;
}
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Something went wrong. Please try again.');
  return data as T;
}
