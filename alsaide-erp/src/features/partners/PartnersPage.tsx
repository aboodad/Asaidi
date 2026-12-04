import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, Field, FormActions, Input, Modal, Money, PageHeader, ReasonAction, Select } from '@/components/ui';
import { DataTable, type Column } from '@/components/DataTable';
import { useAuth } from '@/auth/AuthProvider';
import { Can } from '@/auth/Guards';
import { toMessage } from '@/lib/errors';
import { fmtDate, fmtMoney, methodLabel, PAYMENT_METHODS, today, type PaymentMethod } from '@/lib/format';
import { useIdempotencyKey } from '@/lib/hooks';
import { useAction } from '@/lib/useAction';
import { useOnline } from '@/lib/offline/network';
import {
  closeYear, listPartners, listPartnerTxns, listYearClosings, partnerEquity, recordPartnerTxn, reversePartnerTxn, savePartner, userOptions,
  type Partner, type PartnerEquity, type PartnerTxn,
} from './api';

const INVALIDATE = ['partners', 'dashboard', 'reports'];

function PartnerForm({ partner, onDone }: { partner: Partner | null; onDone: () => void }) {
  const { can } = useAuth();
  const linkable = can('system.manage');
  const [name, setName] = useState(partner?.name ?? '');
  const [share, setShare] = useState(partner?.share_pct ?? 50);
  const [active, setActive] = useState(partner?.is_active ?? true);
  const [userId, setUserId] = useState(partner?.user_id ?? '');
  const users = useQuery({ queryKey: ['users', 'options'], queryFn: userOptions, enabled: linkable && can('users.manage') });
  const save = useAction(() => savePartner(partner?.id ?? null, { name, share_pct: share, is_active: active, user_id: userId || null }, linkable),
    { success: 'تم الحفظ', invalidate: ['partners'], onSuccess: onDone });
  const submit = (e: FormEvent) => { e.preventDefault(); save.run(undefined); };
  return (
    <form onSubmit={submit}>
      <Field label="اسم الشريك"><Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></Field>
      <Field label="نسبة الشراكة %"><Input type="number" min={0.01} max={100} step="0.01" value={share} onChange={(e) => setShare(Number(e.target.value))} required /></Field>
      {linkable && (
        <Field label="حساب المستخدم المرتبط" hint="أول شريك يُسجَّل ويُربط بحساب مستخدم يحصل على كامل صلاحيات مدير النظام.">
          <Select value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="بدون ربط" options={users.data ?? []} />
        </Field>
      )}
      <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> نشط</label>
      <FormActions><Button type="submit" busy={save.busy}>حفظ</Button></FormActions>
    </form>
  );
}

function TxnForm({ partners, onDone }: { partners: Partner[]; onDone: () => void }) {
  const [partner, setPartner] = useState('');
  const [kind, setKind] = useState<PartnerTxn['kind']>('capital');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [idem] = useIdempotencyKey();
  const action = useAction(recordPartnerTxn, { success: 'سُجّلت الحركة', invalidate: INVALIDATE, onSuccess: onDone });
  const submit = (e: FormEvent) => { e.preventDefault(); action.run({ partner, kind, amount, method, note, idem }); };
  return (
    <form onSubmit={submit}>
      <Field label="الشريك"><Select value={partner} onChange={(e) => setPartner(e.target.value)} placeholder="اختر" required options={partners.filter((p) => p.is_active).map((p) => ({ value: p.id, label: p.name }))} /></Field>
      <Field label="النوع"><Select value={kind} onChange={(e) => setKind(e.target.value as PartnerTxn['kind'])} options={[{ value: 'capital', label: 'إيداع رأس مال' }, { value: 'withdrawal', label: 'مسحوبات' }]} /></Field>
      <Field label="المبلغ"><Input type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required /></Field>
      <Field label="طريقة الدفع"><Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} options={PAYMENT_METHODS} /></Field>
      <Field label="ملاحظة"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      <FormActions><Button type="submit" busy={action.busy}>حفظ</Button></FormActions>
    </form>
  );
}

function TxnDetails({ txn, name, onDone }: { txn: PartnerTxn; name: string; onDone: () => void }) {
  const online = useOnline();
  const reverse = useAction(reversePartnerTxn, { success: 'أُلغيت الحركة', invalidate: INVALIDATE, onSuccess: onDone });
  return (
    <>
      <dl className="totals">
        <dt>الشريك</dt><dd>{name}</dd>
        <dt>النوع</dt><dd>{txn.kind === 'capital' ? 'إيداع رأس مال' : 'مسحوبات'}</dd>
        <dt>المبلغ</dt><dd><Money value={txn.amount} strong /></dd>
        <dt>التاريخ</dt><dd>{fmtDate(txn.txn_date)}</dd>
      </dl>
      {txn.status === 'posted' && (
        <Can permission="accounting.journal">
          {online ? <ReasonAction label="إلغاء الحركة" busy={reverse.busy} onConfirm={(reason) => reverse.run({ id: txn.id, reason })} />
            : <p className="muted small">الإلغاء يحتاج اتصالًا بالإنترنت.</p>}
        </Can>
      )}
    </>
  );
}

function YearClose() {
  const closings = useQuery({ queryKey: ['partners', 'closings'], queryFn: listYearClosings });
  const lastYear = Number(today().slice(0, 4)) - 1;
  const [year, setYear] = useState(lastYear);
  const action = useAction(closeYear, { success: 'أُقفلت السنة ووُزّعت النتيجة على الشركاء', invalidate: [...INVALIDATE, 'settings', 'journal'] });
  return (
    <Card>
      <h2>إقفال السنة وتوزيع الأرباح</h2>
      <p className="muted small">
        يُقفل حسابات الإيرادات والمصروفات للسنة، ويوزّع صافي الربح أو الخسارة على الحسابات الجارية للشركاء حسب نسبهم،
        ويُقفل المسحوبات في الحساب الجاري، ويحوّل الأرصدة الافتتاحية إلى رأس مال الشركاء، ثم يُقفل الفترة حتى 31/12. لا يمكن التراجع.
      </p>
      <div className="row">
        <Input type="number" min={2000} max={lastYear} value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ maxWidth: 140 }} />
        <Button variant="danger" busy={action.busy} disabled={year > lastYear}
          onClick={() => window.confirm(`إقفال سنة ${year} وتوزيع نتيجتها؟ لا يمكن التراجع.`) && action.run(year)}>إقفال السنة</Button>
      </div>
      {!!closings.data?.length && (
        <table className="table compact" style={{ marginTop: 14 }}>
          <thead><tr><th>السنة</th><th className="num">صافي النتيجة</th><th>تاريخ الإقفال</th></tr></thead>
          <tbody>{closings.data.map((c) => (
            <tr key={c.year}><td>{c.year}</td><td className="num"><Money value={c.net_profit} /></td><td>{fmtDate(c.closed_at)}</td></tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

export function PartnersPage() {
  const { can } = useAuth();
  const [editing, setEditing] = useState<Partner | null | undefined>(undefined);
  const [txnOpen, setTxnOpen] = useState(false);
  const [txn, setTxn] = useState<PartnerTxn | null>(null);
  const partners = useQuery({ queryKey: ['partners'], queryFn: listPartners });
  const txns = useQuery({ queryKey: ['partners', 'txns'], queryFn: listPartnerTxns });
  const equity = useQuery({ queryKey: ['partners', 'equity'], queryFn: () => partnerEquity(today()) });

  const names = new Map((partners.data ?? []).map((p) => [p.id, p.name]));
  const byId = new Map((partners.data ?? []).map((p) => [p.id, p]));
  const shareTotal = (partners.data ?? []).filter((p) => p.is_active).reduce((s, p) => s + Number(p.share_pct), 0);
  const principal = (partners.data ?? []).find((p) => p.user_id);

  const columns: Column<PartnerEquity>[] = [
    { header: 'الشريك', cell: (p) => <strong>{p.name}{principal?.id === p.partner_id && <> <Badge tone="good">الشريك الرئيسي</Badge></>}</strong> },
    { header: 'النسبة', cell: (p) => `${p.share_pct}%`, className: 'num' },
    { header: 'رأس المال', cell: (p) => <Money value={p.capital} />, className: 'num' },
    { header: 'المسحوبات', cell: (p) => <Money value={p.withdrawals} />, className: 'num' },
    { header: 'الحساب الجاري', cell: (p) => <Money value={p.current_account} />, className: 'num' },
    { header: 'نصيبه من الربح غير المقفل', cell: (p) => <Money value={p.unclosed_share} />, className: 'num' },
    { header: 'إجمالي حقوقه', cell: (p) => <Money value={p.equity} strong />, className: 'num' },
    { header: 'الحالة', cell: (p) => (byId.get(p.partner_id)?.is_active ? <Badge tone="good">نشط</Badge> : <Badge>موقوف</Badge>) },
    { header: '', cell: (p) => <Can permission="partners.manage"><Button variant="ghost" onClick={() => setEditing(byId.get(p.partner_id) ?? null)}>تعديل</Button></Can> },
  ];

  const txnColumns: Column<PartnerTxn>[] = [
    { header: 'التاريخ', cell: (t) => fmtDate(t.txn_date) },
    { header: 'الشريك', cell: (t) => names.get(t.partner_id) ?? '—' },
    { header: 'النوع', cell: (t) => (t.kind === 'capital' ? <Badge tone="good">رأس مال</Badge> : <Badge tone="warn">مسحوبات</Badge>) },
    { header: 'المبلغ', cell: (t) => <Money value={t.amount} />, className: 'num' },
    { header: 'الطريقة', cell: (t) => methodLabel(t.method) },
    { header: 'الحالة', cell: (t) => (t.status === 'reversed' ? <Badge tone="bad">ملغاة</Badge> : '') },
  ];

  const totalEquity = (equity.data ?? []).reduce((s, p) => s + Number(p.equity), 0);

  return (
    <>
      <PageHeader title="الشركاء" sub={equity.data?.length ? `إجمالي حقوق الشركاء ${fmtMoney(totalEquity)}` : undefined} actions={
        <Can permission="partners.manage">
          <Button onClick={() => setTxnOpen(true)}>حركة شريك</Button>
          <Button variant="ghost" onClick={() => setEditing(null)}>شريك جديد</Button>
        </Can>
      } />
      {shareTotal !== 100 && !!partners.data?.length && <p className="error">مجموع نسب الشركاء النشطين {shareTotal}% ويجب أن يساوي 100%.</p>}
      <Card>
        <DataTable rows={equity.data} columns={columns} rowKey={(p) => p.partner_id} loading={equity.isFetching}
          error={equity.error ? toMessage(equity.error) : undefined} emptyText="أضف الشريكين ونسبهما" />
        <p className="muted small">الحساب الجاري يُغذّى عند إقفال السنة بنصيب الشريك من الربح مطروحًا منه مسحوباته. كشف حساب كل شريك من صفحة التقارير.</p>
      </Card>
      <Card><h2>آخر الحركات</h2><DataTable rows={txns.data} columns={txnColumns} rowKey={(t) => t.id} loading={txns.isFetching} onRowClick={setTxn} /></Card>
      {can('accounting.close') && <YearClose />}
      <Modal title={editing ? 'تعديل شريك' : 'شريك جديد'} open={editing !== undefined} onClose={() => setEditing(undefined)}>
        {editing !== undefined && <PartnerForm partner={editing} onDone={() => setEditing(undefined)} />}
      </Modal>
      <Modal title="حركة شريك" open={txnOpen} onClose={() => setTxnOpen(false)}>
        {txnOpen && <TxnForm partners={partners.data ?? []} onDone={() => setTxnOpen(false)} />}
      </Modal>
      <Modal title="تفاصيل الحركة" open={!!txn} onClose={() => setTxn(null)}>
        {txn && <TxnDetails txn={txn} name={names.get(txn.partner_id) ?? '—'} onDone={() => setTxn(null)} />}
      </Modal>
    </>
  );
}
