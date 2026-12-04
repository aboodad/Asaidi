import { useCallback, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ScanButton } from '@/components/ScanButton';
import { useToast } from '@/components/Toast';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, Field, FormActions, Grid, Input, Modal, Money, PageHeader, ReasonAction, Select } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { Can } from '@/auth/Guards';
import { findByCode, searchCatalog, loadCatalog, type Product } from '@/features/products/api';
import { partyOptions } from '@/features/parties/api';
import { toMessage } from '@/lib/errors';
import { fmtDate, fmtQty, methodLabel, PAYMENT_METHODS, type PaymentMethod } from '@/lib/format';
import { useIdempotencyKey } from '@/lib/hooks';
import { useOnline } from '@/lib/offline/network';
import { useAction } from '@/lib/useAction';
import { cancelPurchase, createPurchase, createPurchaseReturn, getPurchase, listPurchases, type PurchaseInvoice, type PurchaseItem, type PurchaseLine } from './api';

const INVALIDATE = ['purchases', 'products', 'catalog', 'suppliers', 'dashboard', 'reports'];

/** Suggests products from the first letter (all of them while the box is focused and empty); camera adds by barcode. */
export function ProductPicker({ onPick, placeholder = 'ابحث عن صنف لإضافته' }: { onPick: (p: Product) => void; placeholder?: string }) {
  const toast = useToast();
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: loadCatalog, staleTime: 5 * 60_000 });
  const all = catalog.data ?? [];
  const list = term.trim() ? searchCatalog(all, term, 40) : all.slice(0, 40);
  const pick = (p: Product) => { onPick(p); setTerm(''); setOpen(false); };
  const allRef = useRef(all); allRef.current = all;
  const pickRef = useRef(onPick); pickRef.current = onPick;
  const onCode = useCallback((code: string) => {
    const hit = findByCode(allRef.current, code);
    if (hit) pickRef.current(hit);
    return hit ? hit.name : null;
  }, []);
  const close = useCallback(() => setScanning(false), []);
  return (
    <div className="picker">
      <form className="search-row" onSubmit={(e) => {
        e.preventDefault();
        const hit = findByCode(all, term) ?? (list.length === 1 ? list[0] : undefined);
        if (hit) pick(hit); else if (term.trim()) toast('لا يوجد صنف مطابق', 'bad');
      }}>
        <div className="search-box">
          <Search className="search-icon" aria-hidden />
          <Input type="search" placeholder={placeholder} value={term} maxLength={60} aria-label={placeholder}
            onChange={(e) => { setTerm(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)} />
        </div>
        <ScanButton onClick={() => setScanning(true)} />
      </form>
      {open && (
        <ul className="results suggest">
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                <span>{p.name}{p.author ? <span className="muted small"> · {p.author}</span> : null}</span>
                <span className={Number(p.qty_on_hand) <= 0 ? 'stock-out small' : 'muted small'}>المتاح {fmtQty(p.qty_on_hand)}</span>
              </button>
            </li>
          ))}
          {!list.length && <li className="muted pad">{catalog.isLoading ? 'جارٍ التحميل…' : 'لا نتائج'}</li>}
        </ul>
      )}
      <BarcodeScanner open={scanning} continuous onClose={close} onDetected={onCode} />
    </div>
  );
}

function PurchaseForm({ onDone }: { onDone: () => void }) {
  const [supplier, setSupplier] = useState('');
  const [lines, setLines] = useState<PurchaseLine[]>([]);
  const [paid, setPaid] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [supplierRef, setSupplierRef] = useState('');
  const [note, setNote] = useState('');
  const [idem] = useIdempotencyKey();
  const suppliers = useQuery({ queryKey: ['suppliers', 'options'], queryFn: () => partyOptions('suppliers') });
  const action = useAction(createPurchase, { success: 'حُفظت فاتورة الشراء', invalidate: INVALIDATE, onSuccess: onDone });

  const total = lines.reduce((s, l) => s + l.qty * l.unit_cost, 0);
  const update = (id: string, patch: Partial<PurchaseLine>) => setLines((ls) => ls.map((l) => (l.product_id === id ? { ...l, ...patch } : l)));
  const add = (p: Product) => setLines((ls) => (ls.some((l) => l.product_id === p.id)
    ? ls.map((l) => (l.product_id === p.id ? { ...l, qty: l.qty + 1 } : l))
    : [...ls, { product_id: p.id, name: p.name, qty: 1, unit_cost: 0 }]));

  return (
    <>
      <Grid>
        <Field label="المورد"><Select value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="اختر المورد" options={suppliers.data ?? []} /></Field>
        <Field label="رقم فاتورة المورد"><Input value={supplierRef} onChange={(e) => setSupplierRef(e.target.value)} maxLength={40} /></Field>
      </Grid>
      <ProductPicker onPick={add} />
      <table className="table">
        <thead><tr><th>الصنف</th><th className="num">الكمية</th><th className="num">تكلفة الوحدة</th><th className="num">الإجمالي</th><th /></tr></thead>
        <tbody>{lines.map((l) => (
          <tr key={l.product_id}>
            <td>{l.name}</td>
            <td className="num"><Input type="number" className="qty" min={1} value={l.qty} onChange={(e) => update(l.product_id, { qty: Number(e.target.value) })} /></td>
            <td className="num"><Input type="number" className="qty" min={0} step="0.01" value={l.unit_cost} onChange={(e) => update(l.product_id, { unit_cost: Number(e.target.value) })} /></td>
            <td className="num"><Money value={l.qty * l.unit_cost} /></td>
            <td><button className="icon-btn" onClick={() => setLines((ls) => ls.filter((x) => x.product_id !== l.product_id))} aria-label="حذف">×</button></td>
          </tr>
        ))}</tbody>
      </table>
      <Grid cols={3}>
        <Field label="المدفوع الآن"><Input type="number" min={0} max={total} step="0.01" value={paid} onChange={(e) => setPaid(Number(e.target.value))} /></Field>
        <Field label="طريقة الدفع"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
        <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      </Grid>
      <p>الإجمالي: <Money value={total} strong /> · آجل: <Money value={total - paid} /></p>
      <FormActions>
        <Button busy={action.busy} disabled={!supplier || !lines.length}
          onClick={() => action.run({ supplier, lines, paid, method, supplierRef, note, idem })}>حفظ الفاتورة</Button>
      </FormActions>
    </>
  );
}

function ReturnForm({ invoice, items, onDone }: { invoice: PurchaseInvoice; items: PurchaseItem[]; onDone: () => void }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [refund, setRefund] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reason, setReason] = useState('');
  const [idem] = useIdempotencyKey();
  const action = useAction(createPurchaseReturn, { success: 'سُجّل مرتجع المشتريات', invalidate: INVALIDATE, onSuccess: onDone });
  const value = items.reduce((s, i) => s + (qty[i.id] ?? 0) * Number(i.unit_cost), 0);
  const lines = Object.entries(qty).filter(([, q]) => q > 0).map(([item_id, q]) => ({ item_id, qty: q }));
  return (
    <>
      <h3>مرتجع إلى المورد</h3>
      <table className="table compact">
        <thead><tr><th>الصنف</th><th className="num">المتبقي</th><th className="num">التكلفة</th><th className="num">كمية الإرجاع</th></tr></thead>
        <tbody>{items.map((i) => {
          const left = Number(i.qty) - Number(i.returned_qty);
          return (
            <tr key={i.id}><td>{i.products?.name}</td><td className="num">{fmtQty(left)}</td><td className="num"><Money value={i.unit_cost} /></td>
              <td className="num"><Input type="number" className="qty" min={0} max={left} disabled={left <= 0} value={qty[i.id] ?? 0}
                onChange={(e) => setQty({ ...qty, [i.id]: Math.max(0, Math.min(left, Number(e.target.value))) })} /></td></tr>
          );
        })}</tbody>
      </table>
      <Grid cols={3}>
        <Field label="مبلغ مسترد نقدًا الآن" hint="الباقي يُخصم من رصيد المورد">
          <Input type="number" min={0} max={value} step="0.01" value={refund} onChange={(e) => setRefund(Number(e.target.value))} />
        </Field>
        <Field label="طريقة الاسترداد"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
        <Field label="السبب"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
      </Grid>
      <p>قيمة المرتجع: <Money value={value} strong /></p>
      <FormActions>
        <Button busy={action.busy} disabled={!lines.length || !reason.trim() || refund > value}
          onClick={() => action.run({ invoice: invoice.id, items: lines, refund, method, reason: reason.trim(), idem })}>تسجيل المرتجع</Button>
      </FormActions>
    </>
  );
}

function PurchaseDetails({ id, onDone }: { id: string; onDone: () => void }) {
  const online = useOnline();
  const [mode, setMode] = useState<'view' | 'return'>('view');
  const { data, error } = useQuery({ queryKey: ['purchases', 'one', id], queryFn: () => getPurchase(id) });
  const cancel = useAction(cancelPurchase, { success: 'أُلغيت فاتورة الشراء وأُخرجت الكميات', invalidate: INVALIDATE, onSuccess: onDone });
  if (error) return <p className="error">{toMessage(error)}</p>;
  if (!data) return null;
  const { invoice, items, returns } = data;
  if (mode === 'return') return <ReturnForm invoice={invoice} items={items} onDone={onDone} />;
  const canReturn = invoice.status === 'posted' && items.some((i) => Number(i.qty) > Number(i.returned_qty));
  return (
    <>
      <p className="muted">{fmtDate(invoice.invoice_date)} · {invoice.suppliers?.name} · {methodLabel(invoice.payment_method)} {invoice.supplier_ref ? `· مرجع ${invoice.supplier_ref}` : ''}</p>
      <table className="table">
        <thead><tr><th>الصنف</th><th className="num">الكمية</th><th className="num">مرتجع</th><th className="num">التكلفة</th><th className="num">الإجمالي</th></tr></thead>
        <tbody>{items.map((i) => (
          <tr key={i.id}><td>{i.products?.name}</td><td className="num">{fmtQty(i.qty)}</td><td className="num">{Number(i.returned_qty) ? fmtQty(i.returned_qty) : ''}</td>
            <td className="num"><Money value={i.unit_cost} /></td><td className="num"><Money value={Number(i.qty) * Number(i.unit_cost)} /></td></tr>
        ))}</tbody>
      </table>
      <dl className="totals">
        <dt className="strong">الإجمالي</dt><dd><Money value={invoice.total} strong /></dd>
        <dt>المدفوع</dt><dd><Money value={invoice.paid} /></dd>
        {Number(invoice.returned_total) > 0 && <><dt>المرتجعات</dt><dd><Money value={invoice.returned_total} /></dd></>}
      </dl>
      {!!returns.length && (
        <table className="table compact">
          <thead><tr><th>رقم المرتجع</th><th>التاريخ</th><th className="num">القيمة</th><th className="num">المسترد</th><th>السبب</th></tr></thead>
          <tbody>{returns.map((r) => (
            <tr key={r.id}><td dir="ltr">{r.return_no}</td><td>{fmtDate(r.return_date)}</td><td className="num"><Money value={r.total} /></td><td className="num"><Money value={r.refund} /></td><td>{r.reason}</td></tr>
          ))}</tbody>
        </table>
      )}
      {invoice.status === 'cancelled' && <p className="error">ملغاة: {invoice.cancel_reason}</p>}
      <Can permission="purchases.cancel">
        {canReturn && <FormActions><Button variant="ghost" onClick={() => setMode('return')}>مرتجع إلى المورد</Button></FormActions>}
        {invoice.status === 'posted' && Number(invoice.returned_total) === 0 && (
          online ? <ReasonAction label="إلغاء فاتورة الشراء" busy={cancel.busy} onConfirm={(reason) => cancel.run({ id, reason })} />
            : <p className="muted small">الإلغاء يحتاج اتصالًا بالإنترنت.</p>
        )}
      </Can>
    </>
  );
}

export function PurchasesPage() {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<PurchaseInvoice | null>(null);
  const list = useQuery({ queryKey: ['purchases', page], queryFn: () => listPurchases(page), placeholderData: keepPreviousData });

  const columns: Column<PurchaseInvoice>[] = [
    { header: 'رقم الفاتورة', cell: (p) => <span dir="ltr">{p.invoice_no}</span> },
    { header: 'التاريخ', cell: (p) => fmtDate(p.invoice_date) },
    { header: 'المورد', cell: (p) => p.suppliers?.name ?? '—' },
    { header: 'مرجع المورد', cell: (p) => p.supplier_ref ?? '—' },
    { header: 'الإجمالي', cell: (p) => <Money value={p.total} />, className: 'num' },
    { header: 'المدفوع', cell: (p) => <Money value={p.paid} />, className: 'num' },
    { header: 'الحالة', cell: (p) => (p.status === 'cancelled' ? <Badge tone="bad">ملغاة</Badge>
      : Number(p.returned_total) > 0 ? <Badge tone="warn">بها مرتجع</Badge> : <Badge tone="good">مرحّلة</Badge>) },
  ];

  return (
    <>
      <PageHeader title="المشتريات" actions={<Can permission="purchases.create"><Button onClick={() => setOpen(true)}>فاتورة شراء</Button></Can>} />
      <DataTable rows={list.data} columns={columns} rowKey={(p) => p.id} loading={list.isFetching} onRowClick={setDetails}
        error={list.error ? toMessage(list.error) : undefined} page={page} onPage={setPage} />
      <Modal title={`فاتورة شراء ${details?.invoice_no ?? ''}`} open={!!details} onClose={() => setDetails(null)} wide>
        {details && <PurchaseDetails id={details.id} onDone={() => setDetails(null)} />}
      </Modal>
      <Modal title="فاتورة شراء جديدة" open={open} onClose={() => setOpen(false)} wide>
        {open && <PurchaseForm onDone={() => setOpen(false)} />}
      </Modal>
    </>
  );
}
