import type { Product } from '@/features/products/api';
import type { CartLine } from './api';

/** Pure cart operations: easy to test, no React inside. */
export function addToCart(cart: CartLine[], p: Product): CartLine[] {
  const existing = cart.find((l) => l.product_id === p.id);
  if (existing) return setQty(cart, p.id, existing.qty + 1);
  if (p.qty_on_hand <= 0) return cart;
  return [...cart, { product_id: p.id, name: p.name, unit_price: Number(p.sale_price), qty: 1, available: Number(p.qty_on_hand) }];
}

export function setQty(cart: CartLine[], productId: string, qty: number): CartLine[] {
  return cart
    .map((l) => (l.product_id === productId ? { ...l, qty: Math.max(0, Math.min(qty, l.available)) } : l))
    .filter((l) => l.qty > 0);
}

export const subtotal = (cart: CartLine[]) => cart.reduce((sum, l) => sum + Math.round(l.qty * l.unit_price * 100) / 100, 0);
