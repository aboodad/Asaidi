import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,          // cached reads: navigating back and forth does not refetch
      gcTime: 7 * 24 * 60 * 60_000, // kept (and persisted on the device) for offline use
      retry: (count, error) => count < 2 && !String((error as Error)?.message).includes('RATE_LIMITED'),
      refetchOnWindowFocus: false, // no request storm when switching tabs
    },
    mutations: { retry: false, networkMode: 'always' }, // writes are never retried automatically; offline ones go to the outbox
  },
});
