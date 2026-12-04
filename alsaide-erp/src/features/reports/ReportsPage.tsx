import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Printer } from 'lucide-react';
import { Button, Card, EmptyState, Field, Input, PageHeader, Select, Spinner } from '@/components/ui';
import { useAuth } from '@/auth/AuthProvider';
import { toMessage } from '@/lib/errors';
import { daysAgo, firstOfMonth, firstOfYear, fmtDate, fmtDateTime, fmtMoney, fmtQty, today } from '@/lib/format';
import { downloadXlsx, type Cell } from '@/lib/export/xlsx';
import { printReport } from '@/lib/print';
import { useSettings } from '@/features/settings/api';
import { listAccounts } from '@/features/accounting/api';
import { partyOptions } from '@/features/parties/api';
import { listPartners } from '@/features/partners/api';
import { loadCatalog } from '@/features/products/api';
import { REPORTS, type Col, type Params, type ReportDef, type Row } from './definitions';

const PRESETS: Array<{ label: string; range: () => [string, string] }> = [
  { label: 'اليوم', range: () => [today(), today()] },
  { label: 'أمس', range: () => [daysAgo(1), daysAgo(1)] },
  { label: 'آخر 7 أيام', range: () => [daysAgo(6), today()] },
  { label: 'هذا الشهر', range: () => [firstOfMonth(), today()] },
  { label: 'هذه السنة', range: () => [firstOfYear(), today()] },
];

function show(col: Col, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  switch (col.type) {
    case 'money': return fmtMoney(v as number);
    case 'qty': return fmtQty(v as number);
    case 'date': return fmtDate(String(v));
    case 'datetime': return fmtDateTime(String(v));
    default: return String(v);
  }
}

function exportCell(col: Col, v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (col.type === 'money' || col.type === 'qty') return Number(v);
  if (col.type === 'datetime') return fmtDateTime(String(v));
  return String(v);
}

function totalsRow(def: ReportDef, rows: Row[]): Row | null {
  if (!def.totals?.length) return null;
  const t: Row = { _bold: true };
  for (const c of def.columns) t[c.key] = def.totals.includes(c.key) ? rows.filter((r) => !r._skipTotal && !r._bold).reduce((s, r) => s + Number(r[c.key] ?? 0), 0) : null;
  t[def.columns[0].key] = 'الإجمالي';
  return t;
}

function periodText(def: ReportDef, p: Params): string {
  if (def.params.includes('range')) return p.from === p.to ? `يوم ${fmtDate(p.from)}` : `من ${fmtDate(p.from)} إلى ${fmtDate(p.to)}`;
  if (def.params.includes('asOf')) return `حتى ${fmtDate(p.to)}`;
  return `بتاريخ ${fmtDate(today())}`;
}

function ParamFields({ def, p, set, names }: { def: ReportDef; p: Params; set: (patch: Partial<Params>) => void; names: (n: string) => void }) {
  const accounts = useQuery({ queryKey: ['accounts', 'all'], queryFn: listAccounts, enabled: def.params.includes('account'), staleTime: 10 * 60_000 });
  const customers = useQuery({ queryKey: ['customers', 'options'], queryFn: () => partyOptions('customers'), enabled: def.params.includes('customer') });
  const suppliers = useQuery({ queryKey: ['suppliers', 'options'], queryFn: () => partyOptions('suppliers'), enabled: def.params.includes('supplier') });
  const partners = useQuery({ queryKey: ['partners'], queryFn: listPartners, enabled: def.params.includes('partner') });
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: loadCatalog, enabled: def.params.includes('product'), staleTime: 60_000 });

  const partySelect = (label: string, options: Array<{ value: string; label: string }>) => (
    <Field label={label}><Select value={p.party} placeholder="اختر" options={options}
      onChange={(e) => { set({ party: e.target.value }); names(options.find((o) => o.value === e.target.value)?.label ?? ''); }} /></Field>
  );

  return (
    <div className="report-controls">
      {def.params.includes('account') && (
        <Field label="الحساب"><Select value={p.account} placeholder="اختر" options={(accounts.data ?? []).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }))}
          onChange={(e) => { set({ account: e.target.value }); names(accounts.data?.find((a) => a.code === e.target.value)?.name ?? ''); }} /></Field>
      )}
      {def.params.includes('customer') && partySelect('العميل', customers.data ?? [])}
      {def.params.includes('supplier') && partySelect('المورد', suppliers.data ?? [])}
      {def.params.includes('partner') && partySelect('الشريك', (partners.data ?? []).map((x) => ({ value: x.id, label: x.name })))}
      {def.params.includes('product') && (
        <Field label="الصنف"><Select value={p.product} placeholder="اختر" options={(catalog.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
          onChange={(e) => { set({ product: e.target.value }); names(catalog.data?.find((x) => x.id === e.target.value)?.name ?? ''); }} /></Field>
      )}
      {def.params.includes('range') && (
        <>
          <Field label="من"><Input type="date" value={p.from} max={p.to} onChange={(e) => set({ from: e.target.value })} /></Field>
          <Field label="إلى"><Input type="date" value={p.to} min={p.from} onChange={(e) => set({ to: e.target.value })} /></Field>
          <div className="field">
            <div className="seg" role="group" aria-label="فترة سريعة">
              {PRESETS.map((x) => {
                const [f, t] = x.range();
                return <button key={x.label} type="button" aria-pressed={p.from === f && p.to === t} onClick={() => set({ from: f, to: t })}>{x.label}</button>;
              })}
            </div>
          </div>
        </>
      )}
      {def.params.includes('asOf') && <Field label="حتى تاريخ"><Input type="date" value={p.to} onChange={(e) => set({ to: e.target.value })} /></Field>}
    </div>
  );
}

function ReportView({ def }: { def: ReportDef }) {
  const settings = useSettings();
  const [p, setP] = useState<Params>({ from: firstOfMonth(), to: today(), account: '', party: '', product: '' });
  const [subject, setSubject] = useState('');
  const set = (patch: Partial<Params>) => setP((x) => ({ ...x, ...patch }));
  const missing = (def.params.includes('account') && !p.account) || (def.params.some((k) => k === 'customer' || k === 'supplier' || k === 'partner') && !p.party)
    || (def.params.includes('product') && !p.product);
  const q = useQuery({ queryKey: ['reports', def.id, p], queryFn: () => def.load(p), enabled: !missing });

  const rows = q.data ?? [];
  const total = useMemo(() => totalsRow(def, rows), [def, rows]);
  const all = total ? [...rows, total] : rows;
  const title = subject ? `${def.title} — ${subject}` : def.title;
  const period = periodText(def, p);

  const exportXlsx = () => downloadXlsx({
    title: `${settings.data?.company_name ?? ''} — ${title}`,
    subtitle: period,
    headers: def.columns.map((c) => c.header),
    rows: all.map((r) => def.columns.map((c) => exportCell(c, r[c.key]))),
    moneyCols: def.columns.map((c, i) => (c.type === 'money' ? i : -1)).filter((i) => i >= 0),
    boldRows: all.map((r, i) => (r._bold ? i : -1)).filter((i) => i >= 0),
  }, `${def.title} ${p.from === p.to || !def.params.includes('range') ? p.to : `${p.from} - ${p.to}`}`);

  return (
    <Card>
      <div className="report-head">
        <h1>{settings.data?.company_name}</h1>
        <h2>{title}</h2>
        <p>{period}</p>
      </div>
      <div className="card-head no-print">
        <h2>{def.title}</h2>
        <div className="row">
          <Button variant="ghost" icon={<FileSpreadsheet />} disabled={!rows.length} onClick={exportXlsx}>Excel</Button>
          <Button variant="ghost" icon={<Printer />} disabled={!rows.length} onClick={() => printReport(title)}>PDF / طباعة</Button>
        </div>
      </div>
      <ParamFields def={def} p={p} set={set} names={setSubject} />
      {def.note && <p className="muted small no-print">{def.note}</p>}
      {missing ? <EmptyState title="اختر المطلوب أعلاه لعرض التقرير" /> : q.error ? <p className="error">{toMessage(q.error)}</p> : q.isLoading ? <div className="center pad"><Spinner /></div> : !rows.length ? (
        <EmptyState title="لا توجد بيانات في هذه الفترة" />
      ) : (
        <div className="table-wrap">
          <table className="table compact responsive">
            <thead><tr>{def.columns.map((c) => <th key={c.key} className={c.type === 'money' || c.type === 'qty' ? 'num' : ''}>{c.header}</th>)}</tr></thead>
            <tbody>{all.map((r, i) => (
              <tr key={i} className={r._bold ? 'report-total' : ''}>
                {def.columns.map((c) => (
                  <td key={c.key} data-label={c.header} className={c.type === 'money' || c.type === 'qty' ? 'num' : ''}
                    dir={c.key === 'no' ? 'ltr' : undefined}>{show(c, r[c.key])}</td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="muted small print-only">طُبع في {fmtDateTime(new Date().toISOString())}</p>
    </Card>
  );
}

export function ReportsPage() {
  const { can } = useAuth();
  const available = REPORTS.filter((r) => can(r.perm));
  const [id, setId] = useState(available[0]?.id ?? '');
  const def = available.find((r) => r.id === id) ?? available[0];
  const groups = [...new Set(available.map((r) => r.group))];

  if (!def) return <EmptyState title="لا توجد تقارير متاحة لصلاحياتك" />;
  return (
    <>
      <div className="no-print"><PageHeader title="التقارير" sub="كل تقرير يُصدَّر إلى Excel أو يُحفظ PDF من نافذة الطباعة" /></div>
      <div className="report-layout">
        <Card className="report-menu no-print">
          {groups.map((g) => (
            <div key={g}>
              <h3>{g}</h3>
              {available.filter((r) => r.group === g).map((r) => (
                <button key={r.id} aria-current={r.id === def.id} onClick={() => setId(r.id)}>{r.title}</button>
              ))}
            </div>
          ))}
        </Card>
        <ReportView key={def.id} def={def} />
      </div>
    </>
  );
}
