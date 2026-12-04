import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query';
import { kvDel, kvGet, kvSet } from './idb';

/** Keeps the last successful reads on this device so pages open without a connection. */
const KEY = 'query-cache-v3';
const MAX_AGE = 14 * 24 * 60 * 60 * 1000;
interface Snapshot { at: number; userId: string; state: ReturnType<typeof dehydrate> }

export async function restoreQueryCache(qc: QueryClient, userId: string | null) {
  if (!userId) return;
  try {
    const snap = await kvGet<Snapshot>(KEY);
    if (snap && snap.userId === userId && Date.now() - snap.at < MAX_AGE) hydrate(qc, snap.state);
  } catch { /* storage unavailable: start empty */ }
}

export function persistQueryCache(qc: QueryClient, getUser: () => string | null) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const userId = getUser();
      if (!userId) return;
      const state = dehydrate(qc, { shouldDehydrateQuery: (q) => q.state.status === 'success' && q.queryKey[0] !== 'pos-search' });
      kvSet(KEY, { at: Date.now(), userId, state } satisfies Snapshot).catch(() => undefined);
    }, 2000);
  };
  return qc.getQueryCache().subscribe((e) => {
    if (e.type === 'updated' && e.action.type === 'success') save();
  });
}

export const clearQueryCache = () => kvDel(KEY).catch(() => undefined);
