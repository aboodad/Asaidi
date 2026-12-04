import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, Field, FormActions, Grid, Input, Modal, Money, PageHeader, ReasonAction, Select } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { Can } from '@/auth/Guards';
import { toMessage } from '@/lib/errors';
import { fmtDate, fmtQty, methodLabel, PAYMENT_METHODS, type PaymentMethod } from '@/lib/format';
import { useDebounced, useIdempotencyKey } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { useOnline } from '@/lib/offline/network';
import { cancelSale, createSalesReturn, getSale, listSales, type SaleInvoice, type SaleItem } from './api';

const INVALIDATE = ['sales', 'products', 'catalog', 'dashboard', 'customers', 'reports'];

function ReturnForm({ invoice, items, onDone }: { invoice: SaleInvoice; items: SaleItem[]; onDone: () => void }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [refundInput, setRefundInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reason, setReason] = useState('');
  const [idem] = useIdempotencyKey();
  const action = useAction(createSalesReturn, { success: 'سُجّل المرتجع وأُعيدت الكميات للمخزون', invalidate: INVALIDATE, onSuccess: onDone });

  const ratio = Number(invoice.subtotal) > 0 ? Number(invoice.total) / Number(invoice.subtotal) : 1;
  const value = items.reduce((s, i) => s + (qty[i.id] ?? 0) * Number(i.unit_price) * ratio, 0);
  const lines = Object.entries(qty).filter(([, q]) => q > 0).map(([item_id, q]) => ({ item_id, qty: q }));
  const refund = refundInput === '' ? null : Number(refundInput);

  return (
    <>
      <h3>مرتجع جزئي</h3>
      <table className="table compact">
        <thead><tr><th>الصنف</th><th className="num">المتبقي</th><th className="num">كمية الإرجاع</th></tr></thead>
        <tbody>{items.map((i) => {
          const left = Number(i.qty) - Number(i.returned_qty);
          return (
            <tr key={i.id}>
              <td>{i.products?.name}</td>
              <td className="num">{fmtQty(left)}</td>
              <td className="num"><Input type="number" className="qty" min={0} max={left} disabled={left <= 0} value={qty[i.id] ?? 0}
                onChange={(e) => setQty({ ...qty, [i.id]: Math.max(0, Math.min(left, Number(e.target.value))) })} /></td>
            </tr>
          );
        })}</tbody>
      </table>
      <Grid cols={3}>
        <Field label="المبلغ المردود للعميل" hint={invoice.customers ? 'الباقي يُخصم من رصيده الآجل' : 'فاتورة نقدية: يُرد كامل المبلغ'}>
          <Input type="number" min={0} step="0.01" placeholder={value.toFixed(2)} value={refundInput} onChange={(e) => setRefundInput(e.target.value)} disabled={!invoice.customers} />
        </Field>
        <Field label="طريقة الرد"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
        <Field label="سبب الإرجاع"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
      </Grid>
      <p>قيمة المرتجع (بعد توزيع الخصم): <Money value={value} strong /></p>
      <FormActions>
        <Button busy={action.busy} disabled={!lines.length || !reason.trim()}
          onClick={() => action.run({ invoice: invoice.id, items: lines, refund, method, reason: reason.trim(), idem })}>تسجيل المرتجع</Button>
      </FormActions>
    </>
  );
}

function SaleDetails({ id, onDone }: { id: string; onDone: () => void }) {
  const online = useOnline();
  const [mode, setMode] = useState<'view' | 'return'>('view');
  const { data, error } = useQuery({ queryKey: ['sales', id], queryFn: () => getSale(id) });
  const cancel = useAction(cancelSale, { success: 'أُلغيت الفاتورة وأُعيدت الكميات', invalidate: INVALIDATE, onSuccess: onDone });

  if (error) return <p className="error">{toMessage(error)}</p>;
  if (!data) return null;
  const { invoice, items, returns } = data;
  const canReturn = invoice.status === 'posted' && items.some((i) => Number(i.qty) > Number(i.returned_qty));

  if (mode === 'return') return <ReturnForm invoice={invoice} items={items} onDone={onDone} />;

  return (
    <>
      <p className="muted">{fmtDate(invoice.invoice_date)} · {invoice.customers?.name ?? 'عميل نقدي'} · {methodLabel(invoice.payment_method)}</p>
      <table className="table">
        <thead><tr><th>الصنف</th><th className="num">الكمية</th><th className="num">مرتجع</th><th className="num">السعر</th><th className="num">الإجمالي</th></tr></thead>
        <tbody>{items.map((i) => (
          <tr key={i.id}><td>{i.products?.name}</td><td className="num">{fmtQty(i.qty)}</td><td className="num">{Number(i.returned_qty) ? fmtQty(i.returned_qty) : ''}</td>
            <td className="num"><Money value={i.unit_price} /></td><td className="num"><Money value={i.line_total} /></td></tr>
        ))}</tbody>
      </table>
      <dl className="totals">
        <dt>الخصم</dt><dd><Money value={invoice.discount} /></dd>
        <dt className="strong">الصافي</dt><dd><Money value={invoice.total} strong /></dd>
        <dt>المدفوع</dt><dd><Money value={invoice.paid} /></dd>
        {Number(invoice.returned_total) > 0 && <><dt>المرتجعات</dt><dd><Money value={invoice.returned_total} /></dd></>}
      </dl>
      {!!returns.length && (
        <table className="table compact">
          <thead><tr><th>رقم المرتجع</th><th>التاريخ</th><th className="num">القيمة</th><th className="num">المردود</th><th>السبب</th></tr></thead>
          <tbody>{returns.map((r) => (
            <tr key={r.id}><td dir="ltr">{r.return_no}</td><td>{fmtDate(r.return_date)}</td><td className="num"><Money value={r.total} /></td><td className="num"><Money value={r.refund} /></td><td>{r.reason}</td></tr>
          ))}</tbody>
        </table>
      )}
      {invoice.status === 'cancelled' && <p className="error">ملغاة: {invoice.cancel_reason}</p>}
      <Can permission="sales.cancel">
        {canReturn && <FormActions><Button variant="ghost" onClick={() => setMode('return')}>مرتجع جزئي</Button></FormActions>}
        {invoice.status === 'posted' && Number(invoice.returned_total) === 0 && (
          online ? <ReasonAction label="إلغاء الفاتورة كاملة" busy={cancel.busy} onConfirm={(reason) => cancel.run({ id, reason })} />
            : <p className="muted small">الإلغاء يحتاج اتصالًا بالإنترنت.</p>
        )}
      </Can>
    </>
  );
}

export function SalesPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<SaleInvoice | null>(null);
  const term = useDebounced(search);
  const list = useQuery({ queryKey: ['sales', 'list', term, page], queryFn: () => listSales(term, page), placeholderData: keepPreviousData });

  const columns: Column<SaleInvoice>[] = [
    { header: 'رقم الفاتورة', cell: (s) => <span dir="ltr">{s.invoice_no}</span> },
    { header: 'التاريخ', cell: (s) => fmtDate(s.invoice_date) },
    { header: 'العميل', cell: (s) => s.customers?.name ?? 'نقدي' },
    { header: 'الصافي', cell: (s) => <Money value={s.total} />, className: 'num' },
    { header: 'المدفوع', cell: (s) => <Money value={s.paid} />, className: 'num' },
    { header: 'الحالة', cell: (s) => (s.status === 'cancelled' ? <Badge tone="bad">ملغاة</Badge>
      : Number(s.returned_total) > 0 ? <Badge tone="warn">بها مرتجع</Badge> : <Badge tone="good">مرحّلة</Badge>) },
  ];

  return (
    <>
      <PageHeader title="فواتير المبيعات" />
      <Input className="search" placeholder="بحث برقم الفاتورة" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} maxLength={30} />
      <DataTable rows={list.data} columns={columns} rowKey={(s) => s.id} loading={list.isFetching} onRowClick={setOpen}
        error={list.error ? toMessage(list.error) : undefined} page={page} onPage={setPage} />
      <Modal title={`فاتورة ${open?.invoice_no ?? ''}`} open={!!open} onClose={() => setOpen(null)} wide>
        {open && <SaleDetails id={open.id} onDone={() => setOpen(null)} />}
      </Modal>
    </>
  );
}
