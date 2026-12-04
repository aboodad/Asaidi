import { useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, Field, FormActions, Input, Modal, Money, PageHeader, ReasonAction, Select } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { Can } from '@/auth/Guards';
import { toMessage } from '@/lib/errors';
import { daysAgo, fmtDate, methodLabel, PAYMENT_METHODS, today, type PaymentMethod } from '@/lib/format';
import { useIdempotencyKey } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { useOnline } from '@/lib/offline/network';
import { expenseAccounts, listExpenses, recordExpense, reverseExpense, type Expense } from './api';

function ExpenseForm({ onDone }: { onDone: () => void }) {
  const [account, setAccount] = useState('');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [idem] = useIdempotencyKey();
  const accounts = useQuery({ queryKey: ['accounts', 'expense'], queryFn: expenseAccounts, staleTime: 10 * 60_000 });
  const action = useAction(recordExpense, { success: 'سُجّل المصروف', invalidate: ['expenses', 'dashboard', 'reports'], onSuccess: onDone });

  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ account, amount, method, note, date, idem }); };

  return (
    <form onSubmit={submit}>
      <Field label="بند المصروف"><Select value={account} onChange={(e) => setAccount(e.target.value)} placeholder="اختر" options={accounts.data ?? []} required /></Field>
      <Field label="المبلغ"><Input type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required /></Field>
      <Field label="التاريخ"><Input type="date" value={date} min={daysAgo(45)} max={today()} onChange={(e) => setDate(e.target.value)} required /></Field>
      <Field label="طريقة الدفع"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
      <Field label="البيان"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      <FormActions><Button type="submit" busy={action.busy}>حفظ</Button></FormActions>
    </form>
  );
}

function ExpenseDetails({ x, onDone }: { x: Expense; onDone: () => void }) {
  const online = useOnline();
  const reverse = useAction(reverseExpense, { success: 'أُلغي المصروف', invalidate: ['expenses', 'dashboard', 'reports'], onSuccess: onDone });
  return (
    <>
      <dl className="totals">
        <dt>البند</dt><dd>{x.accounts?.name}</dd>
        <dt>التاريخ</dt><dd>{fmtDate(x.expense_date)}</dd>
        <dt>المبلغ</dt><dd><Money value={x.amount} strong /></dd>
        <dt>البيان</dt><dd>{x.note ?? '—'}</dd>
      </dl>
      {x.status === 'reversed' && <p className="error">ملغى: {x.reverse_reason}</p>}
      {x.status === 'posted' && (
        <Can permission="accounting.journal">
          {online ? <ReasonAction label="إلغاء المصروف" busy={reverse.busy} onConfirm={(reason) => reverse.run({ id: x.id, reason })} />
            : <p className="muted small">الإلغاء يحتاج اتصالًا بالإنترنت.</p>}
        </Can>
      )}
    </>
  );
}

export function ExpensesPage() {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<Expense | null>(null);
  const list = useQuery({ queryKey: ['expenses', page], queryFn: () => listExpenses(page), placeholderData: keepPreviousData });

  const columns: Column<Expense>[] = [
    { header: 'التاريخ', cell: (x) => fmtDate(x.expense_date) },
    { header: 'البند', cell: (x) => x.accounts?.name ?? '—' },
    { header: 'المبلغ', cell: (x) => <Money value={x.amount} />, className: 'num' },
    { header: 'الطريقة', cell: (x) => methodLabel(x.method) },
    { header: 'البيان', cell: (x) => x.note ?? '' },
    { header: 'الحالة', cell: (x) => (x.status === 'reversed' ? <Badge tone="bad">ملغى</Badge> : '') },
  ];

  return (
    <>
      <PageHeader title="المصروفات" actions={<Can permission="expenses.create"><Button onClick={() => setOpen(true)}>مصروف جديد</Button></Can>} />
      <Modal title="تفاصيل المصروف" open={!!details} onClose={() => setDetails(null)}>
        {details && <ExpenseDetails x={details} onDone={() => setDetails(null)} />}
      </Modal>
      <DataTable rows={list.data} columns={columns} rowKey={(x) => x.id} loading={list.isFetching} onRowClick={setDetails}
        error={list.error ? toMessage(list.error) : undefined} page={page} onPage={setPage} />
      <Modal title="مصروف جديد" open={open} onClose={() => setOpen(false)}>
        {open && <ExpenseForm onDone={() => setOpen(false)} />}
      </Modal>
    </>
  );
}
