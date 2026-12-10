import type { Profile } from '@brain/shared';
let sessionRequest: Promise<Profile> | null = null;
const pendingDeletionKey = 'brain.pendingGuestDeletion';
const deletedGuestKey = 'brain.guestDeleted';
const allocationKey = 'brain.pendingAllocation';
const usedGuestKey = 'brain.usedGuest';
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
  localStorage.removeItem(usedGuestKey);
  localStorage.removeItem(pendingDeletionKey);
  localStorage.removeItem(allocationKey);
  localStorage.removeItem('brain.signupProof');
  return true;
}

export class RequestError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

export function ensureSession() {
  const state = browserDeletion();
  if (state.pending || state.deleted)
    return Promise.reject(new RequestError('Go to Home to check deletion or create a new guest profile.', 401, 'guest_missing'));
  sessionRequest ??= api<Profile>('/session').then((profile) => {
    try { localStorage.setItem(usedGuestKey, 'true'); } catch { /* Storage can be unavailable. */ }
    return profile;
  }).catch((error) => {
    if (error instanceof RequestError && error.code === 'guest_missing' && localStorage.getItem(usedGuestKey))
      throw new RequestError('This browser no longer has your guest credential.', 401, 'guest_terminal');
    throw error;
  }).finally(() => { sessionRequest = null; });
  return sessionRequest;
}

export async function createGuest() {
  const begin = async () => {
    if (browserDeletion().pending) throw new Error('Finish your account deletion first.');
    try {
      const existing = await api<Profile>('/session');
      localStorage.removeItem(deletedGuestKey);
      localStorage.setItem(usedGuestKey, 'true');
      localStorage.removeItem('brain.signupProof');
      return existing;
    } catch (error) {
      if (!(error instanceof RequestError) || error.code !== 'guest_missing') throw error;
      if (localStorage.getItem(usedGuestKey))
        throw new RequestError('This browser no longer has your guest credential.', 401, 'guest_terminal');
    }
    const key = 'brain.signupProof';
    const signupProof = localStorage.getItem(key) ?? crypto.randomUUID();
    localStorage.setItem(key, signupProof);
    const profile = await api<Profile>('/session', 'POST', { signupProof });
    localStorage.removeItem(key);
    localStorage.removeItem(deletedGuestKey);
    localStorage.setItem(usedGuestKey, 'true');
    return profile;
  };
  return navigator.locks ? navigator.locks.request('brain.guestSignup', begin) : begin();
}

export async function resetGuestSession() {
  await api('/session/end', 'POST');
  localStorage.removeItem(allocationKey);
  localStorage.removeItem(usedGuestKey);
  localStorage.removeItem('brain.signupProof');
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    if (key?.startsWith('brain.countDraft.')) localStorage.removeItem(key);
  }
}
export async function api<T>(path: string, method = 'GET', body?: unknown, retryKey?: string): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(retryKey ? { 'Idempotency-Key': retryKey } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // Gateways and load balancers can answer with HTML or an empty body; never surface parser errors.
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new RequestError(data?.error ?? 'Something went wrong. Please try again.', response.status, data?.code);
  if (data === null && response.status !== 204)
    throw new RequestError('Something went wrong. Please try again.', response.status);
  return data as T;
}

export async function allocateMatch<T>(path: string, body?: unknown): Promise<T> {
  const operation = JSON.stringify([path, body]);
  let saved: { operation: string; key: string; at: number } | null = null;
  try {
    const previous = localStorage.getItem(allocationKey);
    if (previous) saved = JSON.parse(previous);
  } catch { localStorage.removeItem(allocationKey); }
  const retry = saved?.operation === operation && Date.now() - saved.at < 55 * 60_000
    ? saved : { operation, key: crypto.randomUUID(), at: Date.now() };
  localStorage.setItem(allocationKey, JSON.stringify(retry));
  const result = await api<T>(path, 'POST', body, retry.key);
  if (localStorage.getItem(allocationKey) === JSON.stringify(retry)) localStorage.removeItem(allocationKey);
  return result;
}
