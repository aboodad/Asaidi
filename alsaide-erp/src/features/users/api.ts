import { supabase } from '@/lib/supabase';
import { invoke, unwrap } from '@/lib/api';

export interface UserRow {
  id: string;
  full_name: string;
  username: string | null;
  role_key: string | null;
  active: boolean;
  created_at: string;
}

export interface NewUser { username: string; full_name: string; password: string; role_key: string }

export const listUsers = async (): Promise<UserRow[]> =>
  unwrap(await supabase.from('profiles').select('id, full_name, username, role_key, active, created_at').order('created_at'));

export async function updateUser(id: string, patch: Partial<Pick<UserRow, 'role_key' | 'active' | 'full_name'>>): Promise<void> {
  unwrap(await supabase.from('profiles').update(patch).eq('id', id));
}

export const createUser = (u: NewUser) => invoke<{ id: string }>('manage-users', { action: 'create', ...u });
export const setPassword = (a: { userId: string; password: string }) =>
  invoke<{ ok: true }>('manage-users', { action: 'set_password', user_id: a.userId, password: a.password });

export interface RoleMatrix { roles: Array<{ key: string; name_ar: string }>; permissions: Array<{ key: string; name_ar: string }>; grants: Set<string> }

export async function getRoleMatrix(): Promise<RoleMatrix> {
  const [roles, permissions, grants] = await Promise.all([
    supabase.from('app_roles').select('key, name_ar'),
    supabase.from('permissions').select('key, name_ar').order('key'),
    supabase.from('role_permissions').select('role_key, permission_key'),
  ]);
  return {
    roles: unwrap(roles),
    permissions: unwrap(permissions),
    grants: new Set(unwrap(grants).map((g) => `${g.role_key}:${g.permission_key}`)),
  };
}

export async function toggleGrant(a: { role: string; permission: string; on: boolean }): Promise<void> {
  const res = a.on
    ? await supabase.from('role_permissions').insert({ role_key: a.role, permission_key: a.permission })
    : await supabase.from('role_permissions').delete().eq('role_key', a.role).eq('permission_key', a.permission);
  unwrap(res);
}
