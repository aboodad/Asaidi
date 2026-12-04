import { rpc } from '@/lib/api';

export interface Analytics {
  monthly: Array<{ m: string; total: number; cogs: number }>;
  top_products: Array<{ name: string; qty: number; total: number }>;
  payment_mix: { cash: number; bank: number; credit: number };
  kpis: { today: number; yesterday: number; month: number; prev_month_to_date: number; invoices_month: number; month_cogs: number };
}

export interface Summary { cash: number; receivables: number; payables: number; low_stock: number }
export interface LowStock { id: string; name: string; qty_on_hand: number; min_qty: number }
export interface CheckRow { check_name: string; ledger: number; subledger: number; difference: number; ok: boolean }

export const getAnalytics = () => rpc<Analytics>('dashboard_analytics');
export const getSummary = () => rpc<Summary>('dashboard_summary');
export const getLowStock = () => rpc<LowStock[]>('report_low_stock');
export const getChecks = () => rpc<CheckRow[]>('report_reconciliation');

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym;

/** % change, or null when there is no base to compare against. */
export const pctChange = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : null);
