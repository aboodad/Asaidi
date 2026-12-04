import { supabase } from '@/lib/supabase';
import { pageRange, rpc, rpcWrite, unwrap } from '@/lib/api';


export interface JournalEntry {
  id: string;
  entry_no: string;
  entry_date: string;
  memo: string | null;
  ref_type: string | null;
  status: 'posted' | 'reversed';
  journal_lines: Array<{ id: string; debit: number; credit: number; party_id: string | null; accounts: { code: string; name: string } | null }>;
}

export interface TrialRow { code: string; name: string; type: string; debit: number; credit: number }
export interface PnlRow { code: string; name: string; type: 'revenue' | 'expense'; amount: number }
export interface StockValueRow { product_id: string; name: string; qty: number; avg_cost: number; value: number }
export interface Account { code: string; name: string; type: string }

export async function listEntries(page: number, from?: string, to?: string): Promise<JournalEntry[]> {
  const [a, b] = pageRange(page);
  let q = supabase.from('journal_entries')
    .select('id, entry_no, entry_date, memo, ref_type, status, journal_lines(id, debit, credit, party_id, accounts(code, name))')
    .order('entry_date', { ascending: false }).order('created_at', { ascending: false }).range(a, b);
  if (from) q = q.gte('entry_date', from);
  if (to) q = q.lte('entry_date', to);
  return unwrap(await q) as unknown as JournalEntry[];
}

export const trialBalance = (to: string) => rpc<TrialRow[]>('report_trial_balance', { p_to: to });
export const profitLoss = (from: string, to: string) => rpc<PnlRow[]>('report_profit_loss', { p_from: from, p_to: to });
export const inventoryValue = () => rpc<StockValueRow[]>('report_inventory_value');
export const listAccounts = () => rpc<Account[]>('list_accounts');

export const netProfit = (rows: PnlRow[]) =>
  rows.reduce((s, r) => s + (r.type === 'revenue' ? Number(r.amount) : -Number(r.amount)), 0);

export interface ManualLine { a: string; d: number; c: number; p?: string | null }

export const createManualEntry = (x: { date: string; memo: string; lines: ManualLine[]; idem: string }) =>
  rpcWrite<string>('create_manual_entry', {
    p_date: x.date, p_memo: x.memo.trim(),
    p_lines: x.lines.filter((l) => l.a && (l.d || l.c)).map((l) => ({ a: l.a, d: l.d || 0, c: l.c || 0, p: l.p || null })),
    p_idem: x.idem,
  }, `قيد يدوي: ${x.memo.trim()}`);

export const setOpeningBalance = (x: { kind: 'cash' | 'bank' | 'customer' | 'supplier'; party: string | null; amount: number; note: string; idem: string }) =>
  rpc<string>('set_opening_balance', { p_kind: x.kind, p_party: x.party, p_amount: x.amount, p_note: x.note.trim() || null, p_idem: x.idem });

export const reverseJournalEntry = (x: { id: string; reason: string }) => rpc<string>('reverse_journal_entry', { p_entry: x.id, p_reason: x.reason });

export const REF_LABELS: Record<string, string> = {
  sale: 'بيع', sale_return: 'مرتجع بيع', purchase: 'شراء', purchase_return: 'مرتجع شراء', payment: 'سند', expense: 'مصروف',
  partner: 'شريك', manual: 'يدوي', transfer: 'تحويل', opening: 'افتتاحي مخزون', opening_balance: 'رصيد افتتاحي',
  adjustment: 'تسوية جرد', year_close: 'إقفال سنوي',
};

export const REVERSIBLE = new Set(['manual', 'transfer', 'opening_balance']);
