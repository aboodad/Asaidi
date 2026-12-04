import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/Toast';
import { toMessage } from './errors';
import { isQueued } from './offline/outbox';

interface Options<TResult> {
  success?: string;
  invalidate?: string[];
  onSuccess?: (result: TResult) => void;
}

/**
 * Wraps a write: single-flight (no second call while pending), Arabic error toast,
 * success toast and cache invalidation. Every page uses this for writes.
 */
export function useAction<TArgs, TResult = unknown>(fn: (args: TArgs) => Promise<TResult>, opts: Options<TResult> = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: fn,
    onSuccess: (result) => {
      opts.invalidate?.forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
      if (isQueued(result)) toast('لا يوجد اتصال: حُفظت العملية على هذا الجهاز وستُرسل تلقائيًا عند عودة الإنترنت');
      else if (opts.success) toast(opts.success);
      opts.onSuccess?.(result);
    },
    onError: (e) => toast(toMessage(e), 'bad'),
  });
  return {
    run: (args: TArgs) => { if (!m.isPending) m.mutate(args); },
    busy: m.isPending,
  };
}
