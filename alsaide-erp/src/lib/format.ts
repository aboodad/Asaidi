const number = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('ar', { year: 'numeric', month: '2-digit', day: '2-digit' });
const dateTime = new Intl.DateTimeFormat('ar', { dateStyle: 'short', timeStyle: 'short' });

export const fmtMoney = (v: number | string | null | undefined) => number.format(Number(v ?? 0));
export const fmtDate = (v: string | null | undefined) => (v ? date.format(new Date(v)) : '—');
export const fmtDateTime = (v: string | null | undefined) => (v ? dateTime.format(new Date(v)) : '—');
/** Local calendar date (YYYY-MM-DD), not UTC: a sale at 1am belongs to today. */
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => localDate();
export const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };
export const firstOfYear = () => today().slice(0, 5) + '01-01';
export const firstOfMonth = () => today().slice(0, 8) + '01';

export const PAYMENT_METHODS = [
  { value: 'cash', label: 'نقدًا' },
  { value: 'bank', label: 'بنك / تحويل' },
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]['value'];
export const fmtQty = (v: number | string | null | undefined) => number.format(Number(v ?? 0));
export const methodLabel = (m: string) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;
