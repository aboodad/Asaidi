import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, PageHeader } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { supabase } from '@/lib/supabase';
import { pageRange, unwrap } from '@/lib/api';
import { toMessage } from '@/lib/errors';
import { fmtDateTime } from '@/lib/format';

interface AuditRow { id: number; at: string; user_id: string | null; table_name: string; row_id: string | null; action: string }

async function listAudit(page: number): Promise<AuditRow[]> {
  const [from, to] = pageRange(page);
  return unwrap(await supabase.from('audit_log').select('id, at, user_id, table_name, row_id, action').order('id', { ascending: false }).range(from, to));
}

async function userNames(): Promise<Map<string, string>> {
  const rows = unwrap(await supabase.from('profiles').select('id, full_name'));
  return new Map((rows ?? []).map((r) => [r.id, r.full_name]));
}

const ACTION_TONE: Record<string, 'good' | 'warn' | 'bad'> = { INSERT: 'good', UPDATE: 'warn', DELETE: 'bad' };

export function AuditPage() {
  const [page, setPage] = useState(0);
  const list = useQuery({ queryKey: ['audit', page], queryFn: () => listAudit(page), placeholderData: keepPreviousData });
  const names = useQuery({ queryKey: ['users', 'names'], queryFn: userNames });
  const columns: Column<AuditRow>[] = [
    { header: 'الوقت', cell: (r) => fmtDateTime(r.at) },
    { header: 'المستخدم', cell: (r) => (r.user_id ? names.data?.get(r.user_id) ?? '—' : 'النظام') },
    { header: 'الجدول', cell: (r) => <span dir="ltr">{r.table_name}</span> },
    { header: 'العملية', cell: (r) => <Badge tone={ACTION_TONE[r.action]}>{r.action}</Badge> },
    { header: 'السجل', cell: (r) => <span dir="ltr" className="muted small">{r.row_id}</span> },
  ];
  return (
    <>
      <PageHeader title="سجل التدقيق" />
      <DataTable rows={list.data} columns={columns} rowKey={(r) => String(r.id)} loading={list.isFetching}
        error={list.error ? toMessage(list.error) : undefined} page={page} onPage={setPage} />
    </>
  );
}
