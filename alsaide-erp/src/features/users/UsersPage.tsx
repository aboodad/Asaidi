import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, Field, FormActions, Input, Modal, PageHeader, Select } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { useAuth } from '@/auth/AuthProvider';
import { ROLE_LABELS } from '@/auth/permissions';
import { toMessage } from '@/lib/errors';
import { fmtDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { createUser, getRoleMatrix, listUsers, setPassword, toggleGrant, updateUser, type NewUser, type UserRow } from './api';

function useRoleOptions() {
  const { profile } = useAuth();
  // The developer account and its role are visible only to the developer itself (the database enforces it too).
  return Object.entries(ROLE_LABELS)
    .filter(([key]) => key !== 'sysadmin' || profile?.role_key === 'sysadmin')
    .map(([value, label]) => ({ value, label }));
}

function NewUserForm({ onDone }: { onDone: () => void }) {
  const roles = useRoleOptions();
  const [form, setForm] = useState<NewUser>({ username: '', full_name: '', password: '', role_key: 'cashier' });
  const action = useAction(createUser, { success: 'أُنشئ المستخدم', invalidate: ['users'], onSuccess: onDone });
  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ ...form, username: form.username.trim().toLowerCase() }); };
  return (
    <form onSubmit={submit}>
      <Field label="الاسم الكامل"><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required maxLength={80} /></Field>
      <Field label="اسم الدخول" hint="حروف إنجليزية صغيرة وأرقام فقط">
        <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required pattern="[a-zA-Z0-9_.]{2,32}" dir="ltr" />
      </Field>
      <Field label="كلمة المرور" hint="8 أحرف على الأقل"><Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} maxLength={72} dir="ltr" autoComplete="new-password" /></Field>
      <Field label="الدور"><Select value={form.role_key} onChange={(e) => setForm({ ...form, role_key: e.target.value })} options={roles} /></Field>
      <FormActions><Button type="submit" busy={action.busy}>إنشاء</Button></FormActions>
    </form>
  );
}

function PasswordForm({ user, onDone }: { user: UserRow; onDone: () => void }) {
  const [password, setPw] = useState('');
  const action = useAction(setPassword, { success: 'تم تغيير كلمة المرور', onSuccess: onDone });
  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ userId: user.id, password }); };
  return (
    <form onSubmit={submit}>
      <Field label="كلمة المرور الجديدة"><Input type="password" value={password} onChange={(e) => setPw(e.target.value)} required minLength={8} maxLength={72} dir="ltr" autoComplete="new-password" /></Field>
      <FormActions><Button type="submit" busy={action.busy}>حفظ</Button></FormActions>
    </form>
  );
}

function RoleMatrixCard() {
  const { can } = useAuth();
  const editable = can('system.manage');
  const { data, error } = useQuery({ queryKey: ['users', 'matrix'], queryFn: getRoleMatrix });
  const toggle = useAction(toggleGrant, { invalidate: ['users'] });
  if (error) return <p className="error">{toMessage(error)}</p>;
  if (!data) return null;
  return (
    <Card>
      <h2>مصفوفة الصلاحيات</h2>
      {!editable && <p className="muted small">تعديل تعريف الأدوار من صلاحيات مدير النظام (شركة التطوير).</p>}
      <div className="table-wrap">
        <table className="table compact matrix">
          <thead><tr><th>الصلاحية</th>{data.roles.map((r) => <th key={r.key}>{r.name_ar}</th>)}</tr></thead>
          <tbody>
            {data.permissions.map((p) => (
              <tr key={p.key}>
                <td>{p.name_ar}</td>
                {data.roles.map((r) => {
                  const on = data.grants.has(`${r.key}:${p.key}`);
                  return (
                    <td key={r.key} style={{ textAlign: 'center' }}>
                      <input type="checkbox" checked={on} disabled={!editable || r.key === 'sysadmin' || toggle.busy}
                        onChange={() => toggle.run({ role: r.key, permission: p.key, on: !on })} aria-label={`${r.name_ar} ${p.name_ar}`} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function UsersPage() {
  const { profile } = useAuth();
  const roles = useRoleOptions();
  const [creating, setCreating] = useState(false);
  const [pwUser, setPwUser] = useState<UserRow | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: listUsers });
  const update = useAction(({ id, patch }: { id: string; patch: Parameters<typeof updateUser>[1] }) => updateUser(id, patch), { success: 'تم التحديث', invalidate: ['users'] });

  const lockedRow = (u: UserRow) => u.id === profile?.id || (u.role_key === 'sysadmin' && profile?.role_key !== 'sysadmin');

  const columns: Column<UserRow>[] = [
    { header: 'الاسم', cell: (u) => <strong>{u.full_name}</strong> },
    { header: 'اسم الدخول', cell: (u) => <span dir="ltr">{u.username}</span> },
    {
      header: 'الدور', cell: (u) => lockedRow(u)
        ? ROLE_LABELS[u.role_key ?? ''] ?? '—'
        : <Select value={u.role_key ?? ''} placeholder="بدون" options={roles} disabled={update.busy}
            onChange={(e) => update.run({ id: u.id, patch: { role_key: e.target.value || null } })} />,
    },
    {
      header: 'الحالة', cell: (u) => (
        <button className="link" disabled={lockedRow(u) || update.busy} onClick={() => update.run({ id: u.id, patch: { active: !u.active } })}>
          {u.active ? <Badge tone="good">مفعّل</Badge> : <Badge tone="bad">موقوف</Badge>}
        </button>
      ),
    },
    { header: 'أُنشئ', cell: (u) => fmtDate(u.created_at) },
    { header: '', cell: (u) => (u.role_key === 'sysadmin' && profile?.role_key !== 'sysadmin' ? null : <Button variant="ghost" onClick={() => setPwUser(u)}>كلمة المرور</Button>) },
  ];

  return (
    <>
      <PageHeader title="المستخدمون والصلاحيات" actions={<Button onClick={() => setCreating(true)}>مستخدم جديد</Button>} />
      <Card>
        <DataTable rows={users.data} columns={columns} rowKey={(u) => u.id} loading={users.isFetching} error={users.error ? toMessage(users.error) : undefined} />
      </Card>
      <RoleMatrixCard />
      <Modal title="مستخدم جديد" open={creating} onClose={() => setCreating(false)}>
        {creating && <NewUserForm onDone={() => setCreating(false)} />}
      </Modal>
      <Modal title={`كلمة مرور: ${pwUser?.full_name ?? ''}`} open={!!pwUser} onClose={() => setPwUser(null)}>
        {pwUser && <PasswordForm user={pwUser} onDone={() => setPwUser(null)} />}
      </Modal>
    </>
  );
}
