import { useCallback, useState, type FormEvent } from 'react';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ScanButton } from '@/components/ScanButton';
import { useQuery } from '@tanstack/react-query';
import { Button, Field, FormActions, Grid, Input, Select } from '@/components/ui';
import { useAction } from '@/lib/useAction';
import { createCategory, listCategories, saveProduct, type Product, type ProductInput } from './api';

const empty: ProductInput = {
  sku: '', barcode: '', name: '', author: '', publisher: '', category_id: null,
  unit: 'قطعة', sale_price: 0, min_qty: 0, is_active: true,
};

const clean = (v: string | null) => (v?.trim() ? v.trim() : null);

export function ProductForm({ product, onDone }: { product: Product | null; onDone: () => void }) {
  const [form, setForm] = useState<ProductInput>(() => (product ? { ...empty, ...product } : empty));
  const set = <K extends keyof ProductInput>(k: K, v: ProductInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const [scanning, setScanning] = useState(false);
  const onCode = useCallback((code: string) => { setForm((f) => ({ ...f, barcode: code })); return code; }, []);
  const closeScan = useCallback(() => setScanning(false), []);
  const categories = useQuery({ queryKey: ['categories'], queryFn: listCategories });

  const save = useAction(
    () => saveProduct(product?.id ?? null, {
      ...form,
      name: form.name.trim(),
      sku: clean(form.sku), barcode: clean(form.barcode), author: clean(form.author), publisher: clean(form.publisher),
    }),
    { success: 'تم حفظ الصنف', invalidate: ['products', 'catalog'], onSuccess: onDone },
  );
  const addCategory = useAction(createCategory, { success: 'أضيف التصنيف', invalidate: ['categories'] });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.run(undefined);
  }

  function promptCategory() {
    const name = window.prompt('اسم التصنيف الجديد')?.trim();
    if (name) addCategory.run(name.slice(0, 60));
  }

  return (
    <form onSubmit={submit}>
      <Field label="اسم الصنف / عنوان الكتاب">
        <Input value={form.name} onChange={(e) => set('name', e.target.value)} required maxLength={200} autoFocus />
      </Field>
      <Grid>
        <Field label="المؤلف"><Input value={form.author ?? ''} onChange={(e) => set('author', e.target.value)} maxLength={120} /></Field>
        <Field label="الناشر"><Input value={form.publisher ?? ''} onChange={(e) => set('publisher', e.target.value)} maxLength={120} /></Field>
        <Field label="الباركود / ISBN">
          <div className="search-row">
            <Input value={form.barcode ?? ''} onChange={(e) => set('barcode', e.target.value)} dir="ltr" maxLength={40} inputMode="numeric" />
            <ScanButton onClick={() => setScanning(true)} label="قراءة الباركود بالكاميرا" />
          </div>
          <BarcodeScanner open={scanning} onClose={closeScan} onDetected={onCode} title="قراءة باركود الصنف" />
        </Field>
        <Field label="رمز الصنف (SKU)"><Input value={form.sku ?? ''} onChange={(e) => set('sku', e.target.value)} dir="ltr" maxLength={40} /></Field>
        <Field label="التصنيف">
          <div className="row">
            <Select value={form.category_id ?? ''} onChange={(e) => set('category_id', e.target.value || null)}
              placeholder="بدون" options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
            <Button type="button" variant="ghost" onClick={promptCategory} busy={addCategory.busy}>+</Button>
          </div>
        </Field>
        <Field label="الوحدة"><Input value={form.unit} onChange={(e) => set('unit', e.target.value)} maxLength={20} /></Field>
        <Field label="سعر البيع"><Input type="number" min={0} step="0.01" value={form.sale_price} onChange={(e) => set('sale_price', Number(e.target.value))} required /></Field>
        <Field label="حد إعادة الطلب"><Input type="number" min={0} value={form.min_qty} onChange={(e) => set('min_qty', Number(e.target.value))} /></Field>
      </Grid>
      <label className="check">
        <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} /> صنف نشط
      </label>
      <FormActions><Button type="submit" busy={save.busy}>حفظ</Button></FormActions>
    </form>
  );
}
