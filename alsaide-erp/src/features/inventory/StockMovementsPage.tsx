import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, PageHeader } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { supabase } from '@/lib/supabase';
import { pageRange, unwrap } from '@/lib/api';
import { toMessage } from '@/lib/errors';
import { fmtDateTime } from '@/lib/format';

interface Movement {
  id: string;
  kind: 'purchase' | 'sale' | 'sale_return' | 'purchase_return' | 'adjustment';
  qty: number;
  note: string | null;
  created_at: string;
  products: { name: string } | null;
}

const KIND: Record<Movement['kind'], { label: string; tone: 'good' | 'bad' | 'warn' | 'neutral' }> = {
  purchase: { label: 'شراء', tone: 'good' },
  sale: { label: 'بيع', tone: 'neutral' },
  sale_return: { label: 'مرتجع بيع', tone: 'warn' },
  purchase_return: { label: 'مرتجع شراء', tone: 'warn' },
  adjustment: { label: 'تسوية', tone: 'bad' },
};

async function listMovements(page: number): Promise<Movement[]> {
  const [from, to] = pageRange(page);
  const res = await supabase.from('stock_movements').select('id, kind, qty, note, created_at, products(name)')
    .order('created_at', { ascending: false }).range(from, to);
  return unwrap(res) as unknown as Movement[];
}

export function StockMovementsPage() {
  const [page, setPage] = useState(0);
  const list = useQuery({ queryKey: ['stock', page], queryFn: () => listMovements(page), placeholderData: keepPreviousData });
  const columns: Column<Movement>[] = [
    { header: 'الوقت', cell: (m) => fmtDateTime(m.created_at) },
    { header: 'الصنف', cell: (m) => m.products?.name ?? '—' },
    { header: 'النوع', cell: (m) => <Badge tone={KIND[m.kind].tone}>{KIND[m.kind].label}</Badge> },
    { header: 'الكمية', cell: (m) => <span dir="ltr" className={m.qty < 0 ? 'neg' : 'pos'}>{m.qty > 0 ? `+${m.qty}` : m.qty}</span>, className: 'num' },
    { header: 'ملاحظة', cell: (m) => m.note ?? '' },
  ];
  return (
    <>
      <PageHeader title="حركة المخزون" />
      <DataTable rows={list.data} columns={columns} rowKey={(m) => m.id} loading={list.isFetching}
        error={list.error ? toMessage(list.error) : undefined} page={page} onPage={setPage} />
    </>
  );
}
