import { useMemo, useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, Field, FormActions, Input, Modal, Money, PageHeader, ReasonAction, Select } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { Can } from '@/auth/Guards';
import { partyOptions } from '@/features/parties/api';
import { toMessage } from '@/lib/errors';
import { fmtDate, methodLabel, PAYMENT_METHODS, type PaymentMethod } from '@/lib/format';
import { useIdempotencyKey } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { useOnline } from '@/lib/offline/network';
import { cashBalances, listPayments, recordPayment, reversePayment, transferFunds, type Payment } from './api';
import { useAuth } from '@/auth/AuthProvider';

type PartyType = 'customer' | 'supplier';

function PaymentForm({ type, onDone }: { type: PartyType; onDone: () => void }) {
  const table = type === 'customer' ? 'customers' : 'suppliers';
  const [party, setParty] = useState('');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [idem] = useIdempotencyKey();
  const parties = useQuery({ queryKey: [table, 'options'], queryFn: () => partyOptions(table) });
  const due = parties.data?.filter((p) => p.balance > 0) ?? [];
  const selected = due.find((p) => p.value === party);
  const action = useAction(recordPayment, { success: 'سُجّل السند', invalidate: ['payments', table, 'dashboard', 'reports'], onSuccess: onDone });

  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ type, party, amount, method, note, idem }); };

  return (
    <form onSubmit={submit}>
      <Field label={type === 'customer' ? 'العميل' : 'المورد'}>
        <Select value={party} onChange={(e) => setParty(e.target.value)} placeholder="اختر" required
          options={due.map((p) => ({ value: p.value, label: `${p.label} — ${p.balance}` }))} />
      </Field>
      <Field label="المبلغ" hint={selected ? `الرصيد المستحق ${selected.balance}` : undefined}>
        <Input type="number" min={0.01} max={selected?.balance} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required />
      </Field>
      <Field label="طريقة الدفع"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
      <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      <FormActions><Button type="submit" busy={action.busy}>حفظ</Button></FormActions>
    </form>
  );
}

function TransferForm({ onDone }: { onDone: () => void }) {
  const { can } = useAuth();
  const [from, setFrom] = useState<PaymentMethod>('cash');
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const [idem] = useIdempotencyKey();
  const balances = useQuery({ queryKey: ['reports', 'cash-balances'], queryFn: cashBalances, enabled: can('reports.view') });
  const action = useAction(transferFunds, { success: 'تم التحويل', invalidate: ['payments', 'dashboard', 'reports'], onSuccess: onDone });
  const to: PaymentMethod = from === 'cash' ? 'bank' : 'cash';
  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ from, to, amount, note, idem }); };
  return (
    <form onSubmit={submit}>
      <Field label="الاتجاه">
        <Select value={from} onChange={(e) => setFrom(e.target.value as PaymentMethod)}
          options={[{ value: 'cash', label: 'من الصندوق إلى البنك (إيداع)' }, { value: 'bank', label: 'من البنك إلى الصندوق (سحب)' }]} />
      </Field>
      {balances.data && <p className="muted small">الصندوق {balances.data.cash.toLocaleString('en-US')} · البنك {balances.data.bank.toLocaleString('en-US')}</p>}
      <Field label="المبلغ"><Input type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required /></Field>
      <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      <FormActions><Button type="submit" busy={action.busy}>تحويل</Button></FormActions>
    </form>
  );
}

function PaymentDetails({ payment, name, onDone }: { payment: Payment; name: string; onDone: () => void }) {
  const online = useOnline();
  const reverse = useAction(reversePayment, { success: 'أُلغي السند وأُعيد الرصيد', invalidate: ['payments', 'customers', 'suppliers', 'dashboard', 'reports'], onSuccess: onDone });
  return (
    <>
      <dl className="totals">
        <dt>الطرف</dt><dd>{name}</dd>
        <dt>التاريخ</dt><dd>{fmtDate(payment.payment_date)}</dd>
        <dt>المبلغ</dt><dd><Money value={payment.amount} strong /></dd>
        <dt>الطريقة</dt><dd>{methodLabel(payment.method)}</dd>
        {payment.note && <><dt>ملاحظة</dt><dd>{payment.note}</dd></>}
      </dl>
      {payment.status === 'reversed' && <p className="error">ملغى: {payment.reverse_reason}</p>}
      {payment.status === 'posted' && (
        <Can permission="accounting.journal">
          {online ? <ReasonAction label="إلغاء السند" busy={reverse.busy} onConfirm={(reason) => reverse.run({ id: payment.id, reason })} />
            : <p className="muted small">الإلغاء يحتاج اتصالًا بالإنترنت.</p>}
        </Can>
      )}
    </>
  );
}

export function PaymentsPage() {
  const [page, setPage] = useState(0);
  const [dialog, setDialog] = useState<PartyType | 'transfer' | null>(null);
  const [open, setOpen] = useState<Payment | null>(null);
  const list = useQuery({ queryKey: ['payments', page], queryFn: () => listPayments(page), placeholderData: keepPreviousData });
  const customers = useQuery({ queryKey: ['customers', 'options'], queryFn: () => partyOptions('customers') });
  const suppliers = useQuery({ queryKey: ['suppliers', 'options'], queryFn: () => partyOptions('suppliers') });
  const names = useMemo(() => new Map([...(customers.data ?? []), ...(suppliers.data ?? [])].map((p) => [p.value, p.label])), [customers.data, suppliers.data]);

  const columns: Column<Payment>[] = [
    { header: 'التاريخ', cell: (p) => fmtDate(p.payment_date) },
    { header: 'النوع', cell: (p) => (p.party_type === 'customer' ? <Badge tone="good">قبض من عميل</Badge> : <Badge tone="warn">صرف لمورد</Badge>) },
    { header: 'الطرف', cell: (p) => names.get(p.party_id) ?? '—' },
    { header: 'المبلغ', cell: (p) => <Money value={p.amount} />, className: 'num' },
    { header: 'الطريقة', cell: (p) => methodLabel(p.method) },
    { header: 'ملاحظة', cell: (p) => p.note ?? '' },
    { header: 'الحالة', cell: (p) => (p.status === 'reversed' ? <Badge tone="bad">ملغى</Badge> : '') },
  ];

  return (
    <>
      <PageHeader title="سندات القبض والصرف" actions={
        <Can permission="payments.create">
          <Button onClick={() => setDialog('customer')}>سند قبض</Button>
          <Button variant="ghost" onClick={() => setDialog('supplier')}>سند صرف</Button>
          <Button variant="ghost" onClick={() => setDialog('transfer')}>تحويل صندوق/بنك</Button>
        </Can>
      } />
      <DataTable rows={list.data} columns={columns} rowKey={(p) => p.id} loading={list.isFetching} onRowClick={setOpen}
        error={list.error ? toMessage(list.error) : undefined} page={page} onPage={setPage} />
      <Modal title={dialog === 'customer' ? 'سند قبض من عميل' : dialog === 'supplier' ? 'سند صرف لمورد' : 'تحويل بين الصندوق والبنك'} open={!!dialog} onClose={() => setDialog(null)}>
        {dialog === 'transfer' ? <TransferForm onDone={() => setDialog(null)} /> : dialog && <PaymentForm type={dialog} onDone={() => setDialog(null)} />}
      </Modal>
      <Modal title="تفاصيل السند" open={!!open} onClose={() => setOpen(null)}>
        {open && <PaymentDetails payment={open} name={names.get(open.party_id) ?? '—'} onDone={() => setOpen(null)} />}
      </Modal>
    </>
  );
}
