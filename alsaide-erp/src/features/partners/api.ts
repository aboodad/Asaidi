import { supabase } from '@/lib/supabase';
import { rpc, rpcWrite, unwrap } from '@/lib/api';
import { today, type PaymentMethod } from '@/lib/format';

export interface Partner { id: string; name: string; share_pct: number; is_active: boolean; user_id: string | null; created_at: string }
export interface PartnerTxn {
  id: string;
  partner_id: string;
  kind: 'capital' | 'withdrawal';
  amount: number;
  method: string;
  txn_date: string;
  note: string | null;
  status: 'posted' | 'reversed';
}
export interface PartnerEquity {
  partner_id: string; name: string; share_pct: number; capital: number; withdrawals: number;
  current_account: number; unclosed_share: number; equity: number;
}
export interface YearClosing { year: number; net_profit: number; closed_at: string }

export const listPartners = async (): Promise<Partner[]> =>
  unwrap(await supabase.from('partners').select('id, name, share_pct, is_active, user_id, created_at').order('created_at'));

export const listPartnerTxns = async (): Promise<PartnerTxn[]> =>
  unwrap(await supabase.from('partner_transactions').select('id, partner_id, kind, amount, method, txn_date, note, status')
    .order('created_at', { ascending: false }).limit(200));

export async function savePartner(id: string | null, input: Pick<Partner, 'name' | 'share_pct' | 'is_active' | 'user_id'>, linkable: boolean): Promise<void> {
  const clean: Record<string, unknown> = { name: input.name.trim(), share_pct: input.share_pct, is_active: input.is_active };
  if (linkable) clean.user_id = input.user_id || null;
  unwrap(id ? await supabase.from('partners').update(clean).eq('id', id) : await supabase.from('partners').insert(clean));
}

export const recordPartnerTxn = (a: { partner: string; kind: PartnerTxn['kind']; amount: number; method: PaymentMethod; note: string; idem: string }) =>
  rpcWrite<string>('record_partner_txn', {
    p_partner: a.partner, p_kind: a.kind, p_amount: a.amount, p_method: a.method, p_note: a.note.trim() || null, p_idem: a.idem, p_date: today(),
  }, a.kind === 'capital' ? `إيداع رأس مال ${a.amount}` : `مسحوبات شريك ${a.amount}`);

export const reversePartnerTxn = (a: { id: string; reason: string }) => rpc<void>('reverse_partner_txn', { p_id: a.id, p_reason: a.reason });

export const partnerEquity = (to: string) => rpc<PartnerEquity[]>('report_partners', { p_to: to });

export const closeYear = (year: number) => rpc<{ year: number; net_profit: number }>('close_year', { p_year: year });

export const listYearClosings = async (): Promise<YearClosing[]> =>
  unwrap(await supabase.from('year_closings').select('year, net_profit, closed_at').order('year', { ascending: false }));

/** Users that can be linked to a partner record (needs users.manage to read profiles). */
export async function userOptions(): Promise<Array<{ value: string; label: string }>> {
  const rows = unwrap(await supabase.from('profiles').select('id, full_name, username').order('full_name'));
  return (rows ?? []).map((r) => ({ value: r.id, label: `${r.full_name} (${r.username ?? ''})` }));
}
