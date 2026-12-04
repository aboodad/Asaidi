import { supabase } from '@/lib/supabase';
import { pageRange, safeSearch, unwrap } from '@/lib/api';

export type PartyTable = 'customers' | 'suppliers';

export interface Party {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  balance: number;
  is_active: boolean;
}

export type PartyInput = Pick<Party, 'name' | 'phone' | 'address' | 'is_active'>;

export async function listParties(table: PartyTable, search: string, page: number): Promise<Party[]> {
  const [from, to] = pageRange(page);
  let q = supabase.from(table).select('id, name, phone, address, balance, is_active').order('name').range(from, to);
  const term = safeSearch(search);
  if (term) q = q.or(`name.ilike.%${term}%,phone.ilike.%${term}%`);
  return unwrap(await q);
}

/** Small active list for dropdowns. */
export async function partyOptions(table: PartyTable): Promise<Array<{ value: string; label: string; balance: number }>> {
  const rows = unwrap(await supabase.from(table).select('id, name, balance').eq('is_active', true).order('name').limit(500));
  return (rows ?? []).map((r) => ({ value: r.id, label: r.name, balance: Number(r.balance) }));
}

export async function saveParty(table: PartyTable, id: string | null, input: PartyInput): Promise<void> {
  const clean = { ...input, name: input.name.trim(), phone: input.phone?.trim() || null, address: input.address?.trim() || null };
  unwrap(id ? await supabase.from(table).update(clean).eq('id', id) : await supabase.from(table).insert(clean));
}
