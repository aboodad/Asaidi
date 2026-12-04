import { useSyncExternalStore } from 'react';

/** Online state: the browser's flag, corrected by real request failures and successes. */
let online = typeof navigator === 'undefined' ? true : navigator.onLine;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setOnline(value: boolean) {
  if (online !== value) { online = value; emit(); }
}
export const isOnline = () => online;

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));
}

export function subscribeOnline(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export const useOnline = () => useSyncExternalStore(subscribeOnline, isOnline, () => true);

/** A request that never reached the server (as opposed to a server-side rejection). */
export function isNetworkError(e: unknown): boolean {
  const err = (e ?? {}) as { message?: string; code?: string; name?: string };
  if (err.code) return false;
  return err.name === 'TypeError' || /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(err.message ?? '');
}
