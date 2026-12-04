import type { Profile } from './AuthProvider';

/** Last known identity of the signed-in user, kept on the device for offline use. */
export interface CachedIdentity { userId: string; profile: Profile; permissions: string[] }
const KEY = 'alsaide-identity';

export function cachedIdentity(): CachedIdentity | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as CachedIdentity) : null;
  } catch {
    return null;
  }
}

export function saveIdentity(id: CachedIdentity) {
  try { localStorage.setItem(KEY, JSON.stringify(id)); } catch { /* storage unavailable */ }
}

export function clearIdentity() {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}
