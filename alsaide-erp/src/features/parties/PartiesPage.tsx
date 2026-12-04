import { useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, Field, FormActions, Input, Modal, Money, PageHeader } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { Can } from '@/auth/Guards';
import { toMessage } from '@/lib/errors';
import { useDebounced } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { listParties, saveParty, type Party, type PartyInput, type PartyTable } from './api';

const TEXT: Record<PartyTable, { title: string; single: string; balance: string; perm: 'customers.manage' | 'suppliers.manage' }> = {
  customers: { title: 'العملاء', single: 'عميل', balance: 'مستحق لنا', perm: 'customers.manage' },
  suppliers: { title: 'الموردون', single: 'مورد', balance: 'مستحق علينا', perm: 'suppliers.manage' },
};

function PartyForm({ table, party, onDone }: { table: PartyTable; party: Party | null; onDone: () => void }) {
  const [form, setForm] = useState<PartyInput>({
    name: party?.name ?? '', phone: party?.phone ?? '', address: party?.address ?? '', is_active: party?.is_active ?? true,
  });
  const save = useAction(() => saveParty(table, party?.id ?? null, form), { success: 'تم الحفظ', invalidate: [table], onSuccess: onDone });
  const submit = (e: FormEvent) => { e.preventDefault(); save.run(undefined); };

  return (
    <form onSubmit={submit}>
      <Field label="الاسم"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} autoFocus /></Field>
      <Field label="الهاتف"><Input value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} dir="ltr" maxLength={30} /></Field>
      <Field label="العنوان"><Input value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value })} maxLength={200} /></Field>
      <label className="check"><input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> نشط</label>
      <FormActions><Button type="submit" busy={save.busy}>حفظ</Button></FormActions>
    </form>
  );
}

export function PartiesPage({ table }: { table: PartyTable }) {
  const t = TEXT[table];
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<Party | null | undefined>(undefined);
  const term = useDebounced(search);
  const list = useQuery({ queryKey: [table, term, page], queryFn: () => listParties(table, term, page), placeholderData: keepPreviousData });

  const columns: Column<Party>[] = [
    { header: 'الاسم', cell: (p) => <strong>{p.name}</strong> },
    { header: 'الهاتف', cell: (p) => <span dir="ltr">{p.phone ?? '—'}</span> },
    { header: t.balance, cell: (p) => <Money value={p.balance} strong={p.balance > 0} />, className: 'num' },
    { header: 'الحالة', cell: (p) => (p.is_active ? <Badge tone="good">نشط</Badge> : <Badge>موقوف</Badge>) },
    { header: '', cell: (p) => <Can permission={t.perm}><Button variant="ghost" onClick={() => setEditing(p)}>تعديل</Button></Can> },
  ];

  return (
    <>
      <PageHeader title={t.title} actions={<Can permission={t.perm}><Button onClick={() => setEditing(null)}>{t.single} جديد</Button></Can>} />
      <Input className="search" placeholder="بحث بالاسم أو الهاتف" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} maxLength={60} />
      <DataTable rows={list.data} columns={columns} rowKey={(p) => p.id} loading={list.isFetching}
        error={list.error ? toMessage(list.error) : undefined} page={page} onPage={setPage} />
      <Modal title={editing ? `تعديل ${t.single}` : `${t.single} جديد`} open={editing !== undefined} onClose={() => setEditing(undefined)}>
        {editing !== undefined && <PartyForm table={table} party={editing} onDone={() => setEditing(undefined)} />}
      </Modal>
    </>
  );
}
