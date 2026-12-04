import { supabase } from '@/lib/supabase';
import { pageRange, rpc, safeSearch, unwrap } from '@/lib/api';
import { rankSearch } from '@/lib/text';

export interface Product {
  id: string;
  sku: string | null;
  barcode: string | null;
  name: string;
  author: string | null;
  publisher: string | null;
  category_id: string | null;
  unit: string;
  sale_price: number;
  qty_on_hand: number;
  min_qty: number;
  is_active: boolean;
  categories?: { name: string } | null;
}

export type ProductInput = Omit<Product, 'id' | 'qty_on_hand' | 'categories'>;
export interface Category { id: string; name: string }

const COLUMNS = 'id, sku, barcode, name, author, publisher, category_id, unit, sale_price, qty_on_hand, min_qty, is_active, categories(name)';

export async function listProducts(search: string, page: number): Promise<Product[]> {
  const [from, to] = pageRange(page);
  let q = supabase.from('products').select(COLUMNS).order('name').range(from, to);
  const term = safeSearch(search);
  if (term) q = q.or(`name.ilike.%${term}%,barcode.eq.${term},sku.ilike.%${term}%,author.ilike.%${term}%`);
  return unwrap(await q) as unknown as Product[];
}

/** POS lookup: exact barcode first, otherwise name match. Active products only. */
export async function findForSale(term: string): Promise<Product[]> {
  const t = safeSearch(term);
  if (!t) return [];
  const res = await supabase.from('products').select(COLUMNS).eq('is_active', true)
    .or(`barcode.eq.${t},sku.eq.${t},name.ilike.%${t}%`).order('name').limit(20);
  return unwrap(res) as unknown as Product[];
}

/** Whole active catalog (a bookshop's list is small): the POS searches it locally when offline. */
export async function loadCatalog(): Promise<Product[]> {
  const res = await supabase.from('products').select(COLUMNS).eq('is_active', true).order('name').limit(10000);
  return unwrap(res) as unknown as Product[];
}

/** Local search from the first letter: exact barcode/SKU first, then names starting with the term, then any match. */
export function searchCatalog(catalog: Product[], term: string, limit = 60): Product[] {
  if (!term.trim()) return [];
  return rankSearch(catalog, term, (p) => ({ name: p.name, extra: `${p.author ?? ''} ${p.publisher ?? ''}`, codes: [p.barcode, p.sku] })).slice(0, limit);
}

/** Exact barcode or SKU match (scanner input). */
export const findByCode = (catalog: Product[], code: string) => {
  const c = code.trim();
  return c ? catalog.find((p) => p.barcode === c || p.sku === c) : undefined;
};

export async function saveProduct(id: string | null, input: ProductInput): Promise<void> {
  const res = id
    ? await supabase.from('products').update(input).eq('id', id)
    : await supabase.from('products').insert(input);
  unwrap(res);
}

export async function listCategories(): Promise<Category[]> {
  return unwrap(await supabase.from('categories').select('id, name').order('name'));
}

export async function createCategory(name: string): Promise<void> {
  unwrap(await supabase.from('categories').insert({ name: name.trim() }));
}

export async function getCosts(ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  const rows = unwrap(await supabase.from('product_costs').select('product_id, avg_cost').in('product_id', ids));
  return Object.fromEntries((rows ?? []).map((r) => [r.product_id, Number(r.avg_cost)]));
}

export const setOpeningStock = (a: { product: string; qty: number; cost: number }) =>
  rpc<void>('set_opening_stock', { p_product: a.product, p_qty: a.qty, p_unit_cost: a.cost });

export const adjustStock = (a: { product: string; newQty: number; reason: string }) =>
  rpc<void>('adjust_stock', { p_product: a.product, p_new_qty: a.newQty, p_reason: a.reason });
