import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react';
import { Minus, Plus, Search } from 'lucide-react';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ScanButton } from '@/components/ScanButton';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Field, Input, Money, PageHeader, Select } from '@/components/ui';
import { useToast } from '@/components/Toast';
import { findByCode, loadCatalog, searchCatalog, type Product } from '@/features/products/api';
import { partyOptions } from '@/features/parties/api';
import { fmtDateTime, fmtMoney, methodLabel, PAYMENT_METHODS, type PaymentMethod } from '@/lib/format';
import { useIdempotencyKey } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { isQueued } from '@/lib/offline/outbox';
import { printReceipt } from '@/lib/print';
import { useSettings } from '@/features/settings/api';
import { createSale, type CartLine } from './api';
import { addToCart, setQty, subtotal } from './cart';
import { Receipt } from './Receipt';

interface LocalReceipt { at: string; lines: CartLine[]; subtotal: number; discount: number; total: number; paid: number; method: PaymentMethod }

/** Provisional receipt for a sale recorded offline (its number is assigned when it syncs). */
function OfflineReceipt({ r }: { r: LocalReceipt }) {
  const settings = useSettings();
  return (
    <div className="receipt">
      <h2>{settings.data?.company_name ?? 'المكتبة'}</h2>
      <p>إيصال مؤقت (بانتظار المزامنة)<br />{fmtDateTime(r.at)}</p>
      <table><tbody>{r.lines.map((l) => (
        <tr key={l.product_id}><td>{l.name}</td><td>{l.qty}×{fmtMoney(l.unit_price)}</td><td>{fmtMoney(l.qty * l.unit_price)}</td></tr>
      ))}</tbody></table>
      <p>المجموع: {fmtMoney(r.subtotal)}<br />الخصم: {fmtMoney(r.discount)}<br />
        <strong>الصافي: {fmtMoney(r.total)} {settings.data?.currency_code}</strong><br />
        المدفوع ({methodLabel(r.method)}): {fmtMoney(r.paid)}</p>
      <p>شكرًا لزيارتكم</p>
    </div>
  );
}

export function PosPage() {
  const toast = useToast();
  const scanRef = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState('');
  const [discount, setDiscount] = useState(0);
  const [paidInput, setPaidInput] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [lastSale, setLastSale] = useState<string | null>(null);
  const [offlineReceipt, setOfflineReceipt] = useState<LocalReceipt | null>(null);
  const qc = useQueryClient();
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: loadCatalog, staleTime: 60_000 });
  const [idem, renewIdem] = useIdempotencyKey();
  const customers = useQuery({ queryKey: ['customers', 'options'], queryFn: () => partyOptions('customers') });

  // The whole catalog lives on the device, so suggestions appear from the first letter, online or offline.
  const all = catalog.data ?? [];
  const shown = useMemo(() => {
    const base = onlyAvailable ? all.filter((p) => Number(p.qty_on_hand) > 0) : all;
    return term.trim() ? searchCatalog(base, term, 120) : base.slice(0, 120);
  }, [all, term, onlyAvailable]);
  const inCart = useMemo(() => new Map(cart.map((l) => [l.product_id, l.qty])), [cart]);

  const sub = subtotal(cart);
  const total = Math.max(0, sub - discount);
  const paid = paidInput === '' ? null : Number(paidInput);
  const count = cart.reduce((n, l) => n + l.qty, 0);

  const sale = useAction(createSale, {
    success: 'تم حفظ الفاتورة',
    invalidate: ['sales', 'products', 'catalog', 'dashboard', 'customers', 'reports'],
    onSuccess: (id) => {
      if (isQueued(id)) {
        // Offline: keep the local catalog honest until the sale syncs.
        const sold = new Map(cart.map((l) => [l.product_id, l.qty]));
        qc.setQueryData<Product[]>(['catalog'], (old) => old?.map((p) => (sold.has(p.id) ? { ...p, qty_on_hand: Number(p.qty_on_hand) - (sold.get(p.id) ?? 0) } : p)));
        setOfflineReceipt({ at: new Date().toISOString(), lines: cart, subtotal: sub, discount, total, paid: paid ?? total, method });
        setLastSale(null);
      } else {
        setOfflineReceipt(null);
        setLastSale(id);
      }
      setCart([]); setDiscount(0); setPaidInput(''); setNote(''); setCustomer('');
      renewIdem();
    },
  });

  function add(p: Product) {
    if (Number(p.qty_on_hand) <= 0) { toast('الصنف غير متوفر في المخزون', 'bad'); return false; }
    if ((inCart.get(p.id) ?? 0) >= Number(p.qty_on_hand)) { toast(`المتاح من «${p.name}» ${p.qty_on_hand} فقط`, 'bad'); return false; }
    setCart((c) => addToCart(c, p));
    return true;
  }

  /** Enter in the search box: a scanned code adds its item; a name with a single match adds it too. */
  function onEnter(e: FormEvent) {
    e.preventDefault();
    const hit = findByCode(all, term) ?? (shown.length === 1 ? shown[0] : undefined);
    if (hit) { if (add(hit)) setTerm(''); }
    else if (term.trim()) toast('لا يوجد صنف بهذا الباركود أو الاسم', 'bad');
  }

  const catalogRef = useRef(all); catalogRef.current = all;
  const addRef = useRef(add); addRef.current = add;
  const onCamera = useCallback((code: string) => {
    const hit = findByCode(catalogRef.current, code);
    if (!hit) return null;
    return addRef.current(hit) ? hit.name : `${hit.name} (غير متوفر)`;
  }, []);
  const closeScanner = useCallback(() => setScanning(false), []);

  function checkout() {
    if (!cart.length) return;
    sale.run({ customer: customer || null, lines: cart, discount, paid, method, note, idem });
  }

  return (
    <>
      <PageHeader title="نقطة البيع" sub={`${all.length} صنف · ${all.filter((p) => Number(p.qty_on_hand) > 0).length} متوفر`} />
      <div className="pos-layout">
        <section className="pos-catalog">
          <form className="search-row" onSubmit={onEnter}>
            <div className="search-box">
              <Search className="search-icon" aria-hidden />
              <Input ref={scanRef} type="search" enterKeyHint="search" placeholder="ابحث بالاسم أو المؤلف أو امسح الباركود" value={term}
                onChange={(e) => setTerm(e.target.value)} maxLength={60} aria-label="بحث عن صنف" />
            </div>
            <ScanButton onClick={() => setScanning(true)} />
          </form>
          <div className="chips">
            <button type="button" className={`chip ${onlyAvailable ? 'on' : ''}`} onClick={() => setOnlyAvailable(true)}>المتوفر فقط</button>
            <button type="button" className={`chip ${!onlyAvailable ? 'on' : ''}`} onClick={() => setOnlyAvailable(false)}>كل الأصناف</button>
            <span className="muted small">{term.trim() ? `${shown.length} نتيجة` : ''}</span>
          </div>
          {catalog.isLoading ? <p className="muted pad" style={{ textAlign: 'center' }}>جارٍ تحميل الأصناف…</p> : (
            <div className="product-grid">
              {shown.map((p) => {
                const q = inCart.get(p.id) ?? 0;
                const out = Number(p.qty_on_hand) <= 0;
                return (
                  <button type="button" key={p.id} className={`product-tile ${q ? 'picked' : ''} ${out ? 'out' : ''}`} onClick={() => add(p)}>
                    {q > 0 && <span className="tile-badge">{q}</span>}
                    <span className="tile-name">{p.name}</span>
                    {p.author && <span className="tile-sub">{p.author}</span>}
                    <span className="tile-foot">
                      <strong><Money value={p.sale_price} /></strong>
                      <span className={out ? 'stock-out' : Number(p.qty_on_hand) <= Number(p.min_qty) ? 'stock-low' : 'stock-ok'}>
                        {out ? 'نفد' : `متاح ${p.qty_on_hand}`}
                      </span>
                    </span>
                  </button>
                );
              })}
              {!shown.length && <p className="muted pad grid-empty">{term ? 'لا يوجد صنف مطابق' : 'لا توجد أصناف متوفرة'}</p>}
            </div>
          )}
        </section>

        <Card className="checkout" id="checkout">
          <div className="cart-head"><strong>السلة</strong><span className="muted small">{count} قطعة</span>
            {cart.length > 0 && <button type="button" className="link-btn" onClick={() => setCart([])}>تفريغ</button>}</div>
          <ul className="cart-list">
            {cart.map((l) => (
              <li key={l.product_id}>
                <div className="cart-name"><span>{l.name}</span><span className="muted small"><Money value={l.unit_price} /> × {l.qty}</span></div>
                <div className="stepper">
                  <button type="button" aria-label="زيادة" onClick={() => setCart((c) => setQty(c, l.product_id, l.qty + 1))} disabled={l.qty >= l.available}><Plus /></button>
                  <input type="number" inputMode="numeric" min={0} max={l.available} value={l.qty} aria-label="الكمية"
                    onChange={(e) => setCart((c) => setQty(c, l.product_id, Number(e.target.value)))} />
                  <button type="button" aria-label="إنقاص" onClick={() => setCart((c) => setQty(c, l.product_id, l.qty - 1))}><Minus /></button>
                </div>
                <strong className="cart-line-total"><Money value={l.qty * l.unit_price} /></strong>
              </li>
            ))}
            {!cart.length && <li className="cart-empty muted">السلة فارغة — اضغط على أي صنف لإضافته</li>}
          </ul>
          <div className="checkout-fields">
            <Field label="العميل (مطلوب للبيع الآجل)">
              <Select value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="عميل نقدي" options={customers.data ?? []} />
            </Field>
            <Field label="طريقة الدفع"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
            <Field label="الخصم"><Input type="number" inputMode="decimal" min={0} max={sub} step="0.01" value={discount || ''} placeholder="0" onChange={(e) => setDiscount(Number(e.target.value))} /></Field>
            <Field label="المدفوع" hint="فارغ = كامل المبلغ">
              <Input type="number" inputMode="decimal" min={0} max={total} step="0.01" value={paidInput} onChange={(e) => setPaidInput(e.target.value)} />
            </Field>
          </div>
          <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
          <dl className="totals">
            <dt>المجموع</dt><dd><Money value={sub} /></dd>
            {discount > 0 && <><dt>الخصم</dt><dd><Money value={discount} /></dd></>}
            <dt className="strong">الصافي</dt><dd><Money value={total} strong /></dd>
            {paid !== null && <><dt>المتبقي (آجل)</dt><dd><Money value={total - paid} /></dd></>}
          </dl>
          <Button className="w-full big" onClick={checkout} busy={sale.busy} disabled={!cart.length}>إتمام البيع{cart.length ? ` · ${fmtMoney(total)}` : ''}</Button>
          {(lastSale || offlineReceipt) && <Button variant="ghost" className="w-full" onClick={printReceipt}>طباعة آخر إيصال</Button>}
        </Card>
      </div>
      {cart.length > 0 && (
        <button type="button" className="cart-bar" onClick={() => document.getElementById('checkout')?.scrollIntoView({ behavior: 'smooth' })}>
          <span className="cart-bar-count">{count}</span><span>عرض السلة والدفع</span><strong><Money value={total} /></strong>
        </button>
      )}
      <BarcodeScanner open={scanning} continuous onClose={closeScanner} onDetected={onCamera} title="مسح الباركود للبيع" />
      {lastSale && <Receipt saleId={lastSale} />}
      {offlineReceipt && <OfflineReceipt r={offlineReceipt} />}
    </>
  );
}
