import { useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, Field, FormActions, Grid, Input, Modal, Money, PageHeader, ReasonAction, Select, Spinner } from '@/components/ui';
import { Can } from '@/auth/Guards';
import { useAuth } from '@/auth/AuthProvider';
import { toMessage } from '@/lib/errors';
import { fmtDate, fmtMoney, today } from '@/lib/format';
import { PAGE_SIZE } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { useOnline } from '@/lib/offline/network';
import { partyOptions } from '@/features/parties/api';
import { listPartners } from '@/features/partners/api';
import {
  createManualEntry, listAccounts, listEntries, REF_LABELS, REVERSIBLE, reverseJournalEntry, setOpeningBalance,
  type JournalEntry, type ManualLine,
} from './api';

const INVALIDATE = ['journal', 'dashboard', 'reports', 'customers', 'suppliers'];
/** Control accounts move only through their own documents. */
const BLOCKED = new Set(['1130', '2110', '1140', '3110', '3120', '3130']);

function ManualEntryForm({ onDone }: { onDone: () => void }) {
  const [date, setDate] = useState(today());
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<ManualLine[]>([{ a: '', d: 0, c: 0 }, { a: '', d: 0, c: 0 }]);
  const [idem] = useIdempotencyKey();
  const accounts = useQuery({ queryKey: ['accounts', 'all'], queryFn: listAccounts, staleTime: 10 * 60_000 });
  const partners = useQuery({ queryKey: ['partners'], queryFn: listPartners });
  const action = useAction(createManualEntry, { success: 'رُحّل القيد', invalidate: INVALIDATE, onSuccess: onDone });
  const options = (accounts.data ?? []).filter((a) => !BLOCKED.has(a.code)).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }));
  const debit = lines.reduce((s, l) => s + (Number(l.d) || 0), 0);
  const credit = lines.reduce((s, l) => s + (Number(l.c) || 0), 0);
  const balanced = Math.abs(debit - credit) < 0.005 && debit > 0;
  const update = (i: number, patch: Partial<ManualLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ date, memo, lines, idem }); };

  return (
    <form onSubmit={submit}>
      <Grid>
        <Field label="التاريخ"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></Field>
        <Field label="البيان"><Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} required /></Field>
      </Grid>
      <table className="table compact jv-lines">
        <thead><tr><th>الحساب</th><th>الشريك</th><th className="num">مدين</th><th className="num">دائن</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i}>
            <td><Select value={l.a} onChange={(e) => update(i, { a: e.target.value })} placeholder="اختر" options={options} /></td>
            <td>{l.a === '3150' ? <Select value={l.p ?? ''} onChange={(e) => update(i, { p: e.target.value })} placeholder="الشريك"
              options={(partners.data ?? []).map((p) => ({ value: p.id, label: p.name }))} /> : '—'}</td>
            <td className="num"><Input type="number" min={0} step="0.01" value={l.d || ''} onChange={(e) => update(i, { d: Number(e.target.value), c: 0 })} /></td>
            <td className="num"><Input type="number" min={0} step="0.01" value={l.c || ''} onChange={(e) => update(i, { c: Number(e.target.value), d: 0 })} /></td>
            <td>{lines.length > 2 && <button type="button" className="icon-btn" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="حذف">×</button>}</td>
          </tr>
        ))}</tbody>
        <tfoot><tr><th><button type="button" className="btn btn-ghost" onClick={() => setLines([...lines, { a: '', d: 0, c: 0 }])}>سطر جديد</button></th><th />
          <th className="num">{fmtMoney(debit)}</th><th className="num">{fmtMoney(credit)}</th><th /></tr></tfoot>
      </table>
      {!balanced && debit + credit > 0 && <p className="error">القيد غير متوازن: الفرق {fmtMoney(debit - credit)}</p>}
      <p className="muted small">حسابات العملاء والموردين والمخزون ورأس المال والمسحوبات تُحرَّك من شاشاتها (فواتير، سندات، جرد، شركاء) حتى تبقى الأرصدة التفصيلية مطابقة.</p>
      <FormActions><Button type="submit" busy={action.busy} disabled={!balanced || !memo.trim()}>ترحيل القيد</Button></FormActions>
    </form>
  );
}

function OpeningBalanceForm({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState<'cash' | 'bank' | 'customer' | 'supplier'>('cash');
  const [party, setParty] = useState('');
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const [idem] = useIdempotencyKey();
  const table = kind === 'customer' ? 'customers' : 'suppliers';
  const parties = useQuery({ queryKey: [table, 'options'], queryFn: () => partyOptions(table), enabled: kind === 'customer' || kind === 'supplier' });
  const action = useAction(setOpeningBalance, { success: 'سُجّل الرصيد الافتتاحي', invalidate: INVALIDATE, onSuccess: onDone });
  const needsParty = kind === 'customer' || kind === 'supplier';
  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ kind, party: needsParty ? party : null, amount, note, idem }); };
  return (
    <form onSubmit={submit}>
      <p className="muted small">يُقيَّد مقابل حساب «أرصدة افتتاحية» (3140)، ويُحوَّل إلى رأس مال الشركاء حسب نسبهم عند إقفال السنة.</p>
      <Field label="النوع">
        <Select value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setParty(''); }} options={[
          { value: 'cash', label: 'نقدية في الصندوق' }, { value: 'bank', label: 'رصيد البنك' },
          { value: 'customer', label: 'دين على عميل (مستحق لنا)' }, { value: 'supplier', label: 'دين لمورد (مستحق علينا)' },
        ]} />
      </Field>
      {needsParty && <Field label={kind === 'customer' ? 'العميل' : 'المورد'}><Select value={party} onChange={(e) => setParty(e.target.value)} placeholder="اختر" options={parties.data ?? []} required /></Field>}
      <Field label="المبلغ"><Input type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required /></Field>
      <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      <FormActions><Button type="submit" busy={action.busy} disabled={needsParty && !party}>تسجيل</Button></FormActions>
    </form>
  );
}

function EntryCard({ e }: { e: JournalEntry }) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const reverse = useAction(reverseJournalEntry, { success: 'عُكس القيد', invalidate: INVALIDATE, onSuccess: () => setOpen(false) });
  return (
    <Card className="entry">
      <header className="entry-head">
        <strong dir="ltr">{e.entry_no}</strong>
        <span>{fmtDate(e.entry_date)}</span>
        {e.ref_type && <Badge>{REF_LABELS[e.ref_type] ?? e.ref_type}</Badge>}
        <span className="muted">{e.memo}</span>
        {e.status === 'reversed' && <Badge tone="bad">معكوس</Badge>}
        {e.status === 'posted' && e.ref_type && REVERSIBLE.has(e.ref_type) && online && (
          <Can permission="accounting.journal"><button className="btn btn-ghost" onClick={() => setOpen(!open)}>عكس القيد</button></Can>
        )}
      </header>
      <table className="table compact">
        <thead><tr><th>الحساب</th><th className="num">مدين</th><th className="num">دائن</th></tr></thead>
        <tbody>
          {e.journal_lines.map((l) => (
            <tr key={l.id}>
              <td>{l.accounts?.code} {l.accounts?.name}</td>
              <td className="num">{Number(l.debit) ? <Money value={l.debit} /> : ''}</td>
              <td className="num">{Number(l.credit) ? <Money value={l.credit} /> : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {open && <ReasonAction label="عكس القيد" busy={reverse.busy} onConfirm={(reason) => reverse.run({ id: e.id, reason })} />}
    </Card>
  );
}

export function JournalPage() {
  const { can } = useAuth();
  const online = useOnline();
  const [page, setPage] = useState(0);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [dialog, setDialog] = useState<'manual' | 'opening' | null>(null);
  const { data, error, isFetching } = useQuery({
    queryKey: ['journal', page, from, to], queryFn: () => listEntries(page, from || undefined, to || undefined), placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="دفتر اليومية" actions={can('accounting.journal') && (
        <>
          <Button onClick={() => setDialog('manual')}>قيد يدوي</Button>
          <Button variant="ghost" disabled={!online} onClick={() => setDialog('opening')}>أرصدة افتتاحية</Button>
        </>
      )} />
      <Grid>
        <Field label="من تاريخ"><Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} /></Field>
        <Field label="إلى تاريخ"><Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} /></Field>
      </Grid>
      {error && <p className="error">{toMessage(error)}</p>}
      {!data && !error && <div className="center"><Spinner /></div>}
      {data && !data.length && <EmptyState title="لا توجد قيود" />}
      {data?.map((e) => <EntryCard key={e.id} e={e} />)}
      {data && (
        <div className="pager">
          <button className="btn btn-ghost" disabled={page === 0 || isFetching} onClick={() => setPage(page - 1)}>السابق</button>
          <span className="muted">صفحة {page + 1}</span>
          <button className="btn btn-ghost" disabled={data.length < PAGE_SIZE || isFetching} onClick={() => setPage(page + 1)}>التالي</button>
        </div>
      )}
      <Modal title="قيد يومية يدوي" open={dialog === 'manual'} onClose={() => setDialog(null)} wide>
        {dialog === 'manual' && <ManualEntryForm onDone={() => setDialog(null)} />}
      </Modal>
      <Modal title="رصيد افتتاحي" open={dialog === 'opening'} onClose={() => setDialog(null)}>
        {dialog === 'opening' && <OpeningBalanceForm onDone={() => setDialog(null)} />}
      </Modal>
    </>
  );
}
