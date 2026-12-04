import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { rpc, unwrap } from '@/lib/api';

export interface Settings {
  company_name: string;
  currency_code: string;
  max_discount_pct: number;
  locked_until: string | null;
}

export type SettingsInput = Pick<Settings, 'company_name' | 'currency_code' | 'max_discount_pct'>;

export const getSettings = async (): Promise<Settings> =>
  unwrap(await supabase.from('settings').select('company_name, currency_code, max_discount_pct, locked_until').single());

export const useSettings = () => useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 5 * 60_000 });

export async function saveSettings(input: SettingsInput): Promise<void> {
  unwrap(await supabase.from('settings').update(input).eq('id', true));
}

export const closePeriod = (until: string) => rpc<void>('close_period', { p_until: until });
