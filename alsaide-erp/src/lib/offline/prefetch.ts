import type { QueryClient } from '@tanstack/react-query';
import type { Permission } from '@/auth/permissions';
import { loadCatalog } from '@/features/products/api';
import { partyOptions } from '@/features/parties/api';
import { expenseAccounts } from '@/features/finance/api';
import { getSettings } from '@/features/settings/api';
import { listAccounts } from '@/features/accounting/api';
import { listPartners } from '@/features/partners/api';

let last = 0;

/** Loads the lists the forms need, so selling, buying and recording work after the connection drops. */
export function prefetchForOffline(qc: QueryClient, can: (p: Permission) => boolean) {
  if (Date.now() - last < 60_000) return;
  last = Date.now();
  const opts = { staleTime: 5 * 60_000 };
  const jobs: Array<Promise<unknown>> = [qc.prefetchQuery({ queryKey: ['settings'], queryFn: getSettings, ...opts })];
  if (can('products.view')) jobs.push(qc.prefetchQuery({ queryKey: ['catalog'], queryFn: loadCatalog, ...opts }));
  if (can('customers.view')) jobs.push(qc.prefetchQuery({ queryKey: ['customers', 'options'], queryFn: () => partyOptions('customers'), ...opts }));
  if (can('suppliers.view')) jobs.push(qc.prefetchQuery({ queryKey: ['suppliers', 'options'], queryFn: () => partyOptions('suppliers'), ...opts }));
  if (can('expenses.create')) jobs.push(qc.prefetchQuery({ queryKey: ['accounts', 'expense'], queryFn: expenseAccounts, ...opts }));
  if (can('accounting.view') || can('reports.view')) jobs.push(qc.prefetchQuery({ queryKey: ['accounts', 'all'], queryFn: listAccounts, ...opts }));
  if (can('partners.view')) jobs.push(qc.prefetchQuery({ queryKey: ['partners'], queryFn: listPartners, ...opts }));
  void Promise.allSettled(jobs);
}
