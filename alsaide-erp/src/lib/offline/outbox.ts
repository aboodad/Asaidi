import { useSyncExternalStore } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { toMessage } from '@/lib/errors';
import { isNetworkError, isOnline, setOnline, subscribeOnline } from './network';
import { outboxAll, outboxDelete, outboxPut, type OutboxItem } from './idb';

/**
 * Operations recorded while offline. Each one carries an idempotency key, so sending it twice
 * (e.g. the connection dropped after the server committed) still records it once.
 */
export const QUEUED_PREFIX = 'queued:';
export type Queued = `queued:${string}`;
export const isQueued = (v: unknown): v is Queued => typeof v === 'string' && v.startsWith(QUEUED_PREFIX);

export interface OutboxState { pending: number; failed: number; syncing: boolean; needsLogin: boolean; lastSync: string | null }
let state: OutboxState = { pending: 0, failed: 0, syncing: false, needsLogin: false, lastSync: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<OutboxState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };

export const useOutbox = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => state, () => state);

let currentUser: string | null = null;
let queryClient: QueryClient | null = null;

export function configureOutbox(qc: QueryClient) { queryClient = qc; }
export function setOutboxUser(userId: string | null) { currentUser = userId; void refreshCounts(); }

export async function listOutbox(): Promise<OutboxItem[]> {
  const all = await outboxAll().catch(() => [] as OutboxItem[]);
  return all.filter((i) => !currentUser || i.userId === currentUser).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function refreshCounts() {
  const items = await listOutbox();
  set({ pending: items.filter((i) => i.status === 'pending').length, failed: items.filter((i) => i.status === 'failed').length });
}

export async function enqueue(fn: string, args: Record<string, unknown>, label: string): Promise<Queued> {
  if (!currentUser) throw new Error('سجّل الدخول أولًا');
  const id = typeof args.p_idem === 'string' ? args.p_idem : crypto.randomUUID();
  await outboxPut({ id, userId: currentUser, fn, args, label, createdAt: new Date().toISOString(), status: 'pending', attempts: 0 });
  await refreshCounts();
  return `${QUEUED_PREFIX}${id}`;
}

export async function removeOutboxItem(id: string) { await outboxDelete(id); await refreshCounts(); }

export async function retryOutboxItem(id: string) {
  const item = (await listOutbox()).find((i) => i.id === id);
  if (item) await outboxPut({ ...item, status: 'pending', error: undefined });
  await refreshCounts();
  void syncNow();
}

let running: Promise<void> | null = null;

/** Sends pending operations in the order they were made. Stops at the first network failure. */
export function syncNow(): Promise<void> {
  if (running) return running;
  running = (async () => {
    if (!isOnline() || !currentUser) return;
    const items = (await listOutbox()).filter((i) => i.status === 'pending');
    if (!items.length) { set({ needsLogin: false }); return; }
    const { data } = await supabase.auth.getSession();
    if (!data.session) { set({ needsLogin: true }); return; }
    set({ syncing: true, needsLogin: false });
    let sent = 0;
    for (const item of items) {
      const { error } = await supabase.rpc(item.fn, item.args);
      if (!error) { await outboxDelete(item.id); sent++; continue; }
      if (isNetworkError(error)) { setOnline(false); break; }
      if ((error as { code?: string }).code === 'PGRST301' || /jwt/i.test(error.message)) { set({ needsLogin: true }); break; }
      await outboxPut({ ...item, status: 'failed', error: toMessage(error), attempts: item.attempts + 1 });
    }
    set({ syncing: false, lastSync: new Date().toISOString() });
    await refreshCounts();
    if (sent) queryClient?.invalidateQueries();
  })().finally(() => { running = null; set({ syncing: false }); });
  return running;
}

/** Starts background sync: on reconnect, on focus, and every 30 seconds. */
export function startSync() {
  void refreshCounts();
  subscribeOnline(() => { if (isOnline()) void syncNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
  setInterval(() => { void syncNow(); }, 30_000);
  void syncNow();
}
