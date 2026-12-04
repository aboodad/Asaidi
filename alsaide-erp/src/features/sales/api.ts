import { supabase } from '@/lib/supabase';
import { pageRange, rpc, rpcWrite, safeSearch, unwrap } from '@/lib/api';
import { today, type PaymentMethod } from '@/lib/format';

export interface CartLine {
  product_id: string;
  name: string;
  unit_price: number;
  qty: number;
  available: number;
}

export interface SaleInput {
  customer: string | null;
  lines: CartLine[];
  discount: number;
  paid: number | null;
  method: PaymentMethod;
  note: string;
  idem: string;
}

export interface SaleInvoice {
  id: string;
  invoice_no: string;
  invoice_date: string;
  subtotal: number;
  discount: number;
  total: number;
  paid: number;
  payment_method: string;
  status: 'posted' | 'cancelled';
  returned_total: number;
  note: string | null;
  cancel_reason: string | null;
  created_at: string;
  customers: { name: string } | null;
}

export interface SaleItem {
  id: string;
  qty: number;
  returned_qty: number;
  unit_price: number;
  line_total: number;
  products: { name: string } | null;
}

export const createSale = (s: SaleInput) =>
  rpcWrite<string>('create_sale', {
    p_customer: s.customer,
    p_items: s.lines.map((l) => ({ product_id: l.product_id, qty: l.qty })),
    p_discount: s.discount,
    p_paid: s.paid,
    p_method: s.method,
    p_note: s.note.trim() || null,
    p_idem: s.idem,
    p_date: today(),
  }, `فاتورة بيع ${s.lines.length} صنف`);

export const cancelSale = (a: { id: string; reason: string }) => rpc<void>('cancel_sale', { p_id: a.id, p_reason: a.reason });

const INVOICE_COLS = 'id, invoice_no, invoice_date, subtotal, discount, total, paid, payment_method, status, returned_total, note, cancel_reason, created_at, customers(name)';

export async function listSales(search: string, page: number): Promise<SaleInvoice[]> {
  const [from, to] = pageRange(page);
  let q = supabase.from('sales_invoices').select(INVOICE_COLS).order('created_at', { ascending: false }).range(from, to);
  const term = safeSearch(search);
  if (term) q = q.ilike('invoice_no', `%${term}%`);
  return unwrap(await q) as unknown as SaleInvoice[];
}

export interface SaleReturn { id: string; return_no: string; return_date: string; total: number; refund: number; reason: string }

export async function getSale(id: string): Promise<{ invoice: SaleInvoice; items: SaleItem[]; returns: SaleReturn[] }> {
  const [inv, items, returns] = await Promise.all([
    supabase.from('sales_invoices').select(INVOICE_COLS).eq('id', id).single(),
    supabase.from('sales_items').select('id, qty, returned_qty, unit_price, line_total, products(name)').eq('invoice_id', id),
    supabase.from('sales_returns').select('id, return_no, return_date, total, refund, reason').eq('invoice_id', id).order('created_at'),
  ]);
  return {
    invoice: unwrap(inv) as unknown as SaleInvoice,
    items: unwrap(items) as unknown as SaleItem[],
    returns: (unwrap(returns) ?? []) as SaleReturn[],
  };
}

export const createSalesReturn = (a: { invoice: string; items: Array<{ item_id: string; qty: number }>; refund: number | null; method: PaymentMethod; reason: string; idem: string }) =>
  rpcWrite<string>('create_sales_return', {
    p_invoice: a.invoice, p_items: a.items, p_refund: a.refund, p_method: a.method, p_reason: a.reason, p_date: today(), p_idem: a.idem,
  }, 'مرتجع مبيعات');
