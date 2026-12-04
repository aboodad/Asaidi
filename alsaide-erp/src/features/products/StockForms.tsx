import { useState, type FormEvent } from 'react';
import { Button, Field, FormActions, Input } from '@/components/ui';
import { useAction } from '@/lib/useAction';
import { adjustStock, setOpeningStock, type Product } from './api';

const INVALIDATE = ['products', 'catalog', 'stock', 'dashboard', 'reports'];

export function OpeningStockForm({ product, onDone }: { product: Product; onDone: () => void }) {
  const [qty, setQty] = useState(1);
  const [cost, setCost] = useState(0);
  const action = useAction(setOpeningStock, { success: 'سُجّل الرصيد الافتتاحي', invalidate: INVALIDATE, onSuccess: onDone });

  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ product: product.id, qty, cost }); };

  return (
    <form onSubmit={submit}>
      <p className="muted">يُسجَّل مرة واحدة للصنف الجديد، ويُقيَّد مقابل حساب الأرصدة الافتتاحية.</p>
      <Field label="الكمية"><Input type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} required /></Field>
      <Field label="تكلفة الوحدة"><Input type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(Number(e.target.value))} required /></Field>
      <FormActions><Button type="submit" busy={action.busy}>تسجيل</Button></FormActions>
    </form>
  );
}

export function AdjustStockForm({ product, onDone }: { product: Product; onDone: () => void }) {
  const [qty, setQty] = useState(Number(product.qty_on_hand));
  const [reason, setReason] = useState('');
  const action = useAction(adjustStock, { success: 'تمت تسوية الجرد', invalidate: INVALIDATE, onSuccess: onDone });

  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ product: product.id, newQty: qty, reason: reason.trim() }); };

  return (
    <form onSubmit={submit}>
      <p className="muted">الرصيد الحالي في النظام: <strong>{product.qty_on_hand}</strong>. الفرق يُقيَّد في حساب فروقات الجرد.</p>
      <Field label="الكمية الفعلية بعد العدّ"><Input type="number" min={0} value={qty} onChange={(e) => setQty(Number(e.target.value))} required /></Field>
      <Field label="السبب"><Input value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={200} placeholder="جرد دوري، تالف، فقد..." /></Field>
      <FormActions><Button type="submit" busy={action.busy}>حفظ التسوية</Button></FormActions>
    </form>
  );
}
