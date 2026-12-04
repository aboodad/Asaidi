import { supabase } from './supabase';
import { takeToken } from './throttle';
import { isNetworkError, isOnline, setOnline } from './offline/network';
import { enqueue, type Queued } from './offline/outbox';

/** Calls a Postgres RPC through the flood guard and unwraps the result. */
export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  takeToken(`rpc:${fn}`);
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (isNetworkError(error)) setOnline(false);
    throw error;
  }
  setOnline(true);
  return data as T;
}

/**
 * A write that may be recorded while offline. Without a connection (or when the request cannot
 * reach the server) it is stored on this device with its idempotency key and sent later.
 * `args` must carry `p_idem` and the business date `p_date`.
 */
export async function rpcWrite<T>(fn: string, args: Record<string, unknown>, label: string): Promise<T | Queued> {
  if (!isOnline()) return enqueue(fn, args, label);
  try {
    return await rpc<T>(fn, args);
  } catch (e) {
    if (isNetworkError(e)) return enqueue(fn, args, label);
    throw e;
  }
}

/** Unwraps a PostgREST response. */
export function unwrap<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data as T;
}

/** Calls an Edge Function through the flood guard. */
export async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  takeToken(`fn:${fn}`, 4, 0.5);
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const payload = ctx ? await ctx.json().catch(() => null) : null;
    throw new Error(payload?.error ?? error.message);
  }
  return data as T;
}

export const PAGE_SIZE = 50;
export const pageRange = (page: number) => [page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1] as const;

/** Escapes characters that carry meaning inside a PostgREST `or`/`ilike` filter. */
export const safeSearch = (term: string) => term.replace(/[%_,().*\\]/g, ' ').trim().slice(0, 60);
