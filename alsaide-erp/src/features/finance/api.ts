import { supabase } from '@/lib/supabase';
import { pageRange, rpc, rpcWrite, unwrap } from '@/lib/api';
import { today, type PaymentMethod } from '@/lib/format';

export interface Payment {
  id: string;
  party_type: 'customer' | 'supplier';
  party_id: string;
  amount: number;
  method: string;
  payment_date: string;
  note: string | null;
  status: 'posted' | 'reversed';
  reverse_reason: string | null;
}

export interface Expense {
  id: string;
  expense_date: string;
  amount: number;
  method: string;
  note: string | null;
  status: 'posted' | 'reversed';
  reverse_reason: string | null;
  accounts: { code: string; name: string } | null;
}

export const recordPayment = (a: { type: 'customer' | 'supplier'; party: string; amount: number; method: PaymentMethod; note: string; idem: string }) =>
  rpcWrite<string>('record_payment', { p_type: a.type, p_party: a.party, p_amount: a.amount, p_method: a.method, p_note: a.note.trim() || null, p_idem: a.idem, p_date: today() },
    a.type === 'customer' ? `سند قبض ${a.amount}` : `سند صرف ${a.amount}`);

export const recordExpense = (a: { account: string; amount: number; method: PaymentMethod; note: string; date: string; idem: string }) =>
  rpcWrite<string>('record_expense', { p_account: a.account, p_amount: a.amount, p_method: a.method, p_note: a.note.trim() || null, p_date: a.date, p_idem: a.idem },
    `مصروف ${a.amount}`);

export const reversePayment = (a: { id: string; reason: string }) => rpc<void>('reverse_payment', { p_id: a.id, p_reason: a.reason });
export const reverseExpense = (a: { id: string; reason: string }) => rpc<void>('reverse_expense', { p_id: a.id, p_reason: a.reason });

export const transferFunds = (a: { from: PaymentMethod; to: PaymentMethod; amount: number; note: string; idem: string }) =>
  rpcWrite<string>('transfer_funds', { p_from: a.from, p_to: a.to, p_amount: a.amount, p_note: a.note.trim() || null, p_date: today(), p_idem: a.idem },
    `تحويل ${a.amount}`);

export interface CashBalances { cash: number; bank: number }
export async function cashBalances(): Promise<CashBalances> {
  const rows = await rpc<Array<{ code: string; close_debit: number; close_credit: number }>>('report_trial_balance_full', { p_from: today(), p_to: today() });
  const bal = (c: string) => { const r = rows.find((x) => x.code === c); return r ? Number(r.close_debit) - Number(r.close_credit) : 0; };
  return { cash: bal('1110'), bank: bal('1120') };
}

export async function listPayments(page: number): Promise<Payment[]> {
  const [from, to] = pageRange(page);
  return unwrap(await supabase.from('payments').select('id, party_type, party_id, amount, method, payment_date, note, status, reverse_reason')
    .order('created_at', { ascending: false }).range(from, to));
}

export async function listExpenses(page: number): Promise<Expense[]> {
  const [from, to] = pageRange(page);
  const res = await supabase.from('expenses').select('id, expense_date, amount, method, note, status, reverse_reason, accounts(code, name)')
    .order('created_at', { ascending: false }).range(from, to);
  return unwrap(res) as unknown as Expense[];
}

export async function expenseAccounts(): Promise<Array<{ value: string; label: string }>> {
  const rows = unwrap(await supabase.from('accounts').select('code, name').eq('type', 'expense').like('code', '52%').eq('is_active', true).order('code'));
  return (rows ?? []).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }));
}
