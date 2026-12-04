import { useCallback, useState } from 'react';
import { Search } from 'lucide-react';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ScanButton } from '@/components/ScanButton';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, Input, Modal, Money, PageHeader } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { useAuth } from '@/auth/AuthProvider';
import { Can } from '@/auth/Guards';
import { toMessage } from '@/lib/errors';
import { useDebounced } from '@/lib/hooks';
import { getCosts, listProducts, type Product } from './api';
import { ProductForm } from './ProductForm';
import { AdjustStockForm, OpeningStockForm } from './StockForms';

type Dialog = { kind: 'edit'; product: Product | null } | { kind: 'opening' | 'adjust'; product: Product } | null;

export function ProductsPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const term = useDebounced(search);
  const [scanning, setScanning] = useState(false);
  const onCode = useCallback((code: string) => { setSearch(code); setPage(0); return code; }, []);
  const closeScan = useCallback(() => setScanning(false), []);

  const products = useQuery({
    queryKey: ['products', term, page],
    queryFn: () => listProducts(term, page),
    placeholderData: keepPreviousData,
  });
  const ids = (products.data ?? []).map((p) => p.id);
  const costs = useQuery({
    queryKey: ['products', 'costs', ids],
    queryFn: () => getCosts(ids),
    enabled: can('cost.view') && ids.length > 0,
  });

  const columns: Column<Product>[] = [
    { header: 'الصنف', cell: (p) => <><strong>{p.name}</strong>{p.author && <div className="muted small">{p.author}</div>}</> },
    { header: 'الباركود', cell: (p) => <span dir="ltr">{p.barcode ?? '—'}</span> },
    { header: 'التصنيف', cell: (p) => p.categories?.name ?? '—' },
    { header: 'سعر البيع', cell: (p) => <Money value={p.sale_price} />, className: 'num' },
    ...(can('cost.view') ? [{ header: 'متوسط التكلفة', cell: (p: Product) => <Money value={costs.data?.[p.id]} />, className: 'num' }] : []),
    {
      header: 'الرصيد', className: 'num',
      cell: (p) => <Badge tone={p.qty_on_hand <= p.min_qty ? 'warn' : 'neutral'}>{p.qty_on_hand}</Badge>,
    },
    { header: 'الحالة', cell: (p) => (p.is_active ? <Badge tone="good">نشط</Badge> : <Badge>موقوف</Badge>) },
    {
      header: '', cell: (p) => (
        <div className="row" onClick={(e) => e.stopPropagation()}>
          <Can permission="products.manage"><Button variant="ghost" onClick={() => setDialog({ kind: 'edit', product: p })}>تعديل</Button></Can>
          <Can permission="stock.adjust">
            {Number(p.qty_on_hand) === 0 && <Button variant="ghost" onClick={() => setDialog({ kind: 'opening', product: p })}>رصيد افتتاحي</Button>}
            <Button variant="ghost" onClick={() => setDialog({ kind: 'adjust', product: p })}>جرد</Button>
          </Can>
        </div>
      ),
    },
  ];

  const close = () => setDialog(null);

  return (
    <>
      <PageHeader title="الأصناف" actions={
        <Can permission="products.manage"><Button onClick={() => setDialog({ kind: 'edit', product: null })}>صنف جديد</Button></Can>
      } />
      <div className="search-row toolbar">
        <div className="search-box">
          <Search className="search-icon" aria-hidden />
          <Input type="search" placeholder="بحث بالاسم أو الباركود أو المؤلف" value={search} aria-label="بحث"
            onChange={(e) => { setSearch(e.target.value); setPage(0); }} maxLength={60} />
        </div>
        <ScanButton onClick={() => setScanning(true)} />
      </div>
      <BarcodeScanner open={scanning} onClose={closeScan} onDetected={onCode} />
      <DataTable rows={products.data} columns={columns} rowKey={(p) => p.id} loading={products.isFetching}
        error={products.error ? toMessage(products.error) : undefined} page={page} onPage={setPage} />

      <Modal title={dialog?.kind === 'edit' && dialog.product ? 'تعديل صنف' : 'صنف جديد'} open={dialog?.kind === 'edit'} onClose={close} wide>
        {dialog?.kind === 'edit' && <ProductForm product={dialog.product} onDone={close} />}
      </Modal>
      <Modal title={`رصيد افتتاحي: ${dialog?.product?.name ?? ''}`} open={dialog?.kind === 'opening'} onClose={close}>
        {dialog?.kind === 'opening' && <OpeningStockForm product={dialog.product} onDone={close} />}
      </Modal>
      <Modal title={`تسوية جرد: ${dialog?.product?.name ?? ''}`} open={dialog?.kind === 'adjust'} onClose={close}>
        {dialog?.kind === 'adjust' && <AdjustStockForm product={dialog.product} onDone={close} />}
      </Modal>
    </>
  );
}
