import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, usernameToEmail } from '@/lib/supabase';
import { clearQueryCache } from '@/lib/offline/persist';
import { setOutboxUser, syncNow } from '@/lib/offline/outbox';
import { isNetworkError, setOnline } from '@/lib/offline/network';
import { loginGuard } from './loginGuard';
import { cachedIdentity, clearIdentity, saveIdentity } from './identityCache';
import type { Permission } from './permissions';

export interface Profile {
  id: string;
  full_name: string;
  username: string | null;
  role_key: string | null;
  active: boolean;
}

interface AuthState {
  session: Session | null;
  /** Signed in from the device's saved identity while the server cannot be reached. */
  offline: boolean;
  userId: string | null;
  profile: Profile | null;
  loading: boolean;
  /** Has a role or, as principal partner, permissions without one. */
  enabled: boolean;
  can: (p: Permission) => boolean;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

async function loadIdentity(userId: string) {
  const [profile, perms] = await Promise.all([
    supabase.from('profiles').select('id, full_name, username, role_key, active').eq('id', userId).maybeSingle(),
    supabase.rpc('my_permissions'),
  ]);
  if (profile.error) throw profile.error;
  if (perms.error) throw perms.error;
  return {
    profile: (profile.data as Profile | null) ?? null,
    permissions: (perms.data as string[] | null) ?? [],
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [offline, setOffline] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [permissions, setPermissions] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  const restoreCached = useCallback(() => {
    const cached = cachedIdentity();
    if (!cached) return false;
    setProfile(cached.profile);
    setPermissions(new Set(cached.permissions));
    setOffline(true);
    setOutboxUser(cached.userId);
    return true;
  }, []);

  const applySession = useCallback(async (next: Session | null, error?: unknown) => {
    setSession(next);
    if (!next) {
      // The refresh failed because there is no network: keep working with the saved identity.
      if (error && isNetworkError(error) && restoreCached()) { setOnline(false); setLoading(false); return; }
      if (!navigator.onLine && restoreCached()) { setLoading(false); return; }
      setProfile(null);
      setPermissions(new Set());
      setOffline(false);
      setOutboxUser(null);
      setLoading(false);
      return;
    }
    setOutboxUser(next.user.id);
    try {
      const identity = await loadIdentity(next.user.id);
      setProfile(identity.profile);
      setPermissions(new Set(identity.permissions));
      setOffline(false);
      if (identity.profile) saveIdentity({ userId: next.user.id, profile: identity.profile, permissions: identity.permissions });
      void syncNow();
    } catch (e) {
      const cached = cachedIdentity();
      if (isNetworkError(e) && cached?.userId === next.user.id) restoreCached();
    }
    setLoading(false);
  }, [restoreCached]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data, error }) => applySession(data.session, error));
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        setTimeout(() => applySession(next), 0); // never await Supabase calls inside this callback
      } else if (event === 'TOKEN_REFRESHED' && next) {
        setTimeout(() => { setSession(next); setOffline(false); void syncNow(); }, 0);
      }
    });
    const onOnline = () => { supabase.auth.getSession().then(({ data: d }) => { if (d.session) applySession(d.session); }); };
    window.addEventListener('online', onOnline);
    return () => { data.subscription.unsubscribe(); window.removeEventListener('online', onOnline); };
  }, [applySession]);

  const signIn = useCallback(async (username: string, password: string) => {
    const wait = loginGuard.secondsLeft();
    if (wait > 0) throw new Error(`محاولات كثيرة، انتظر ${wait} ثانية`);
    const { error } = await supabase.auth.signInWithPassword({ email: usernameToEmail(username), password });
    if (error) {
      loginGuard.fail();
      throw error;
    }
    loginGuard.reset();
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut().catch(() => undefined);
    clearIdentity();
    await clearQueryCache();
    queryClient.clear();
    setOffline(false);
    setProfile(null);
    setPermissions(new Set());
    setOutboxUser(null);
  }, [queryClient]);

  const userId = session?.user.id ?? (offline ? cachedIdentity()?.userId ?? null : null);

  const value = useMemo<AuthState>(
    () => ({ session, offline, userId, profile, loading, enabled: !!profile?.active && (!!profile.role_key || permissions.size > 0), can: (p) => permissions.has(p), signIn, signOut }),
    [session, offline, userId, profile, loading, permissions, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
