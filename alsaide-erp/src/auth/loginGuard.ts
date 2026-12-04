/** Exponential back-off after failed logins (on top of Supabase Auth's server-side limits). */
const KEY = 'login-guard';
const FREE_ATTEMPTS = 3;
const BASE_DELAY_MS = 5_000;
const MAX_DELAY_MS = 5 * 60_000;

interface GuardState {
  failures: number;
  lockedUntil: number;
}

function read(): GuardState {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '') as GuardState;
  } catch {
    return { failures: 0, lockedUntil: 0 };
  }
}

function write(state: GuardState) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable: guard stays in memory only for this attempt */
  }
}

export const loginGuard = {
  secondsLeft(): number {
    return Math.max(0, Math.ceil((read().lockedUntil - Date.now()) / 1000));
  },
  fail() {
    const failures = read().failures + 1;
    const extra = failures - FREE_ATTEMPTS;
    const delay = extra > 0 ? Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (extra - 1)) : 0;
    write({ failures, lockedUntil: Date.now() + delay });
  },
  reset() {
    write({ failures: 0, lockedUntil: 0 });
  },
};
