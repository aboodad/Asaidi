import { supabase } from '@/lib/supabase';
import { pageRange, rpc, rpcWrite, unwrap } from '@/lib/api';
import { today, type PaymentMethod } from '@/lib/format';

export interface PurchaseLine { product_id: string; name: string; qty: number; unit_cost: number }

export interface PurchaseInput {
  supplier: string;
  lines: PurchaseLine[];
  paid: number;
  method: PaymentMethod;
  supplierRef: string;
  note: string;
  idem: string;
}

export interface PurchaseInvoice {
  id: string;
  invoice_no: string;
  invoice_date: string;
  supplier_ref: string | null;
  total: number;
  paid: number;
  payment_method: string;
  status: 'posted' | 'cancelled';
  returned_total: number;
  cancel_reason: string | null;
  note: string | null;
  suppliers: { name: string } | null;
}

export interface PurchaseItem { id: string; qty: number; returned_qty: number; unit_cost: number; products: { name: string } | null }

const COLS = 'id, invoice_no, invoice_date, supplier_ref, total, paid, payment_method, status, returned_total, cancel_reason, note, suppliers(name)';

export async function getPurchase(id: string): Promise<{ invoice: PurchaseInvoice; items: PurchaseItem[]; returns: Array<{ id: string; return_no: string; return_date: string; total: number; refund: number; reason: string }> }> {
  const [inv, items, returns] = await Promise.all([
    supabase.from('purchase_invoices').select(COLS).eq('id', id).single(),
    supabase.from('purchase_items').select('id, qty, returned_qty, unit_cost, products(name)').eq('invoice_id', id),
    supabase.from('purchase_returns').select('id, return_no, return_date, total, refund, reason').eq('invoice_id', id).order('created_at'),
  ]);
  return { invoice: unwrap(inv) as unknown as PurchaseInvoice, items: unwrap(items) as unknown as PurchaseItem[], returns: unwrap(returns) ?? [] };
}

export const createPurchaseReturn = (a: { invoice: string; items: Array<{ item_id: string; qty: number }>; refund: number; method: PaymentMethod; reason: string; idem: string }) =>
  rpcWrite<string>('create_purchase_return', {
    p_invoice: a.invoice, p_items: a.items, p_refund: a.refund, p_method: a.method, p_reason: a.reason, p_date: today(), p_idem: a.idem,
  }, 'مرتجع مشتريات');

export const cancelPurchase = (a: { id: string; reason: string }) => rpc<void>('cancel_purchase', { p_id: a.id, p_reason: a.reason });

export const createPurchase = (p: PurchaseInput) =>
  rpcWrite<string>('create_purchase', {
    p_supplier: p.supplier,
    p_items: p.lines.map((l) => ({ product_id: l.product_id, qty: l.qty, unit_cost: l.unit_cost })),
    p_paid: p.paid,
    p_method: p.method,
    p_supplier_ref: p.supplierRef.trim() || null,
    p_note: p.note.trim() || null,
    p_idem: p.idem,
    p_date: today(),
  }, `فاتورة شراء ${p.lines.length} صنف`);

export async function listPurchases(page: number): Promise<PurchaseInvoice[]> {
  const [from, to] = pageRange(page);
  const res = await supabase.from('purchase_invoices')
    .select(COLS)
    .order('created_at', { ascending: false }).range(from, to);
  return unwrap(res) as unknown as PurchaseInvoice[];
}
