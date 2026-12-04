/**
 * Client-side flood guard (token bucket per key). The database enforces the real limits;
 * this stops a stuck key or a double-click storm before it reaches the network.
 */
interface Bucket {
  tokens: number;
  updatedAt: number;
}

const buckets = new Map<string, Bucket>();

export class ThrottledError extends Error {
  constructor() {
    super('RATE_LIMITED: طلبات متتالية كثيرة، انتظر ثانية');
  }
}

export function takeToken(key: string, capacity = 8, refillPerSecond = 1): void {
  const now = Date.now();
  const bucket = buckets.get(key) ?? { tokens: capacity, updatedAt: now };
  const refilled = Math.min(capacity, bucket.tokens + ((now - bucket.updatedAt) / 1000) * refillPerSecond);
  if (refilled < 1) {
    buckets.set(key, { tokens: refilled, updatedAt: now });
    throw new ThrottledError();
  }
  buckets.set(key, { tokens: refilled - 1, updatedAt: now });
}
