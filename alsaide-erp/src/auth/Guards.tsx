import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import type { Permission } from './permissions';
import { EmptyState, Spinner } from '@/components/ui';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, offline, enabled, loading, signOut } = useAuth();
  if (loading) return <div className="center"><Spinner /></div>;
  if (!session && !offline) return <Navigate to="/login" replace />;
  if (!enabled) {
    return (
      <div className="center">
        <EmptyState title="الحساب غير مفعّل" text="تواصل مع أحد الشريكين لتفعيل حسابك وتحديد دورك." />
        <button className="btn btn-ghost" onClick={signOut}>خروج</button>
      </div>
    );
  }
  return <>{children}</>;
}

export function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useAuth();
  if (!can(permission)) return <EmptyState title="غير مصرح" text="ليس لديك صلاحية لفتح هذه الصفحة." />;
  return <>{children}</>;
}

export function Can({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useAuth();
  return can(permission) ? <>{children}</> : null;
}
