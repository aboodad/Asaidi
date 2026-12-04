import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeftRight, BookOpen, BookText, CalendarDays, CircleCheck, CircleX, ChartPie, Minus, PackagePlus,
  PackageSearch, Percent, Receipt, ReceiptText, ScanBarcode, ShoppingBag, TrendingDown, TrendingUp, Users, Wallet,
} from 'lucide-react';
import { Card, EmptyState, Money, PageHeader, Spinner } from '@/components/ui';
import { useAuth } from '@/auth/AuthProvider';
import type { Permission } from '@/auth/permissions';
import { toMessage } from '@/lib/errors';
import { fmtMoney, fmtQty } from '@/lib/format';
import { useOutbox } from '@/lib/offline/outbox';
import { cashBalances } from '@/features/finance/api';
import { getAnalytics, getChecks, getLowStock, getSummary, monthName, pctChange } from './api';

const todayLabel = new Intl.DateTimeFormat('ar', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());

function Trend({ value, suffix }: { value: number | null; suffix: string }) {
  if (value === null) return <span className="trend flat"><Minus />لا توجد مقارنة</span>;
  const up = value >= 0;
  return (
    <span className={`trend ${Math.abs(value) < 0.5 ? 'flat' : up ? 'up' : 'down'}`}>
      {up ? <TrendingUp /> : <TrendingDown />}
      {Math.abs(value).toFixed(1)}% {suffix}
    </span>
  );
}

function Kpi({ icon, label, value, foot, to }: { icon: ReactNode; label: string; value: ReactNode; foot?: ReactNode; to?: string }) {
  const body = (
    <div className="kpi">
      <div className="kpi-top"><span>{label}</span><span className="kpi-icon">{icon}</span></div>
      <div className="kpi-value">{value}</div>
      {foot}
    </div>
  );
  return to ? <Link to={to} style={{ color: 'inherit', textDecoration: 'none' }}>{body}</Link> : body;
}

const QUICK: Array<{ to: string; label: string; icon: ReactNode; perm: Permission }> = [
  { to: '/purchases', label: 'شراء', icon: <PackagePlus />, perm: 'purchases.create' },
  { to: '/payments', label: 'قبض وصرف', icon: <Wallet />, perm: 'payments.create' },
  { to: '/expenses', label: 'مصروف', icon: <Receipt />, perm: 'expenses.create' },
  { to: '/products', label: 'الأصناف', icon: <BookOpen />, perm: 'products.view' },
  { to: '/customers', label: 'العملاء', icon: <Users />, perm: 'customers.view' },
  { to: '/stock', label: 'المخزون', icon: <ArrowLeftRight />, perm: 'stock.view' },
  { to: '/journal', label: 'اليومية', icon: <BookText />, perm: 'accounting.view' },
  { to: '/reports', label: 'التقارير', icon: <ChartPie />, perm: 'reports.view' },
];

function QuickActions() {
  const { can } = useAuth();
  const items = QUICK.filter((q) => can(q.perm));
  if (!items.length) return null;
  return <nav className="quick" aria-label="اختصارات">{items.map((q) => <Link key={q.to} to={q.to}><span className="quick-icon">{q.icon}</span>{q.label}</Link>)}</nav>;
}

function Checks() {
  const { data, error } = useQuery({ queryKey: ['dashboard', 'checks'], queryFn: getChecks, staleTime: 5 * 60_000 });
  if (error) return <p className="error">{toMessage(error)}</p>;
  if (!data) return <Spinner />;
  const bad = data.filter((c) => !c.ok);
  return (
    <>
      <p className={bad.length ? 'error' : 'muted small'}>{bad.length ? `${bad.length} فحص يحتاج مراجعة` : 'كل الحسابات متطابقة مع أرصدتها التفصيلية.'}</p>
      <ul className="checks">{data.map((c) => (
        <li key={c.check_name}><span>{c.check_name}</span>{c.ok ? <CircleCheck size={17} color="var(--good)" /> : <span className="neg">فرق {fmtMoney(c.difference)} <CircleX size={17} /></span>}</li>
      ))}</ul>
    </>
  );
}

export function DashboardPage() {
  const { can, profile } = useAuth();
  const box = useOutbox();
  const reports = can('reports.view');
  const analytics = useQuery({ queryKey: ['dashboard', 'analytics'], queryFn: getAnalytics, enabled: reports, refetchInterval: 120_000 });
  const summary = useQuery({ queryKey: ['dashboard', 'summary'], queryFn: getSummary, enabled: reports, refetchInterval: 120_000 });
  const cash = useQuery({ queryKey: ['dashboard', 'cash'], queryFn: cashBalances, enabled: reports });
  const low = useQuery({ queryKey: ['dashboard', 'low'], queryFn: getLowStock, enabled: can('products.view') });

  const firstName = profile?.full_name?.split(' ')[0] ?? '';
  const header = (
    <PageHeader title={`مرحبًا ${firstName}`} sub={<span className="row"><CalendarDays size={15} />{todayLabel}</span>}
      actions={can('sales.create') && <Link to="/pos" className="btn btn-primary hide-mobile"><ScanBarcode />بيع جديد</Link>} />
  );
  const pending = box.pending + box.failed > 0 && (
    <p className="offline-banner"><Link to="/sync">{box.pending + box.failed} عملية محفوظة على هذا الجهاز بانتظار الإرسال — عرض</Link></p>
  );

  const lowCard = (
    <Card>
      <div className="card-head"><h2>تحتاج إعادة طلب</h2>{!!low.data?.length && <Link to="/products" className="small">كل الأصناف</Link>}</div>
      {!low.data?.length ? <EmptyState title="كل الأصناف فوق حد الطلب" /> : (
        <table className="table compact">
          <tbody>{low.data.slice(0, 8).map((p) => (
            <tr key={p.id}><td>{p.name}</td><td className="num"><span className={`badge ${Number(p.qty_on_hand) <= 0 ? 'badge-bad' : 'badge-warn'}`}>{fmtQty(p.qty_on_hand)} / {fmtQty(p.min_qty)}</span></td></tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );

  if (!reports) {
    return <>{header}{pending}<QuickActions />{can('products.view') && lowCard}</>;
  }

  if (analytics.error && !analytics.data) return <>{header}{pending}<QuickActions /><p className="error">{toMessage(analytics.error)}</p></>;
  const a = analytics.data;
  const s = summary.data;
  const margin = a && a.kpis.month > 0 ? ((a.kpis.month - a.kpis.month_cogs) / a.kpis.month) * 100 : null;
  const avgBasket = a && a.kpis.invoices_month > 0 ? a.kpis.month / a.kpis.invoices_month : 0;
  const mix = a?.payment_mix;
  const mixTotal = mix ? Number(mix.cash) + Number(mix.bank) + Number(mix.credit) : 0;

  return (
    <>
      {header}
      {pending}
      {!a ? <div className="center pad"><Spinner /></div> : (
        <>
          <section className="hero" aria-label="ملخص اليوم">
            <Link to="/sales" className="hero-main">
              <span className="hero-label">مبيعات اليوم</span>
              <strong className="hero-value"><Money value={a.kpis.today} /></strong>
              <Trend value={pctChange(a.kpis.today, a.kpis.yesterday)} suffix="عن أمس" />
            </Link>
            <div className="hero-side">
              <div><span>الصندوق</span><strong className={cash.data && cash.data.cash < 0 ? 'neg-on-dark' : ''}><Money value={cash.data?.cash} /></strong></div>
              <div><span>البنك</span><strong><Money value={cash.data?.bank} /></strong></div>
            </div>
          </section>
          {cash.data && cash.data.cash < 0 && <p className="offline-banner">رصيد الصندوق سالب — سجّل رأس المال أو الرصيد الافتتاحي من صفحة الشركاء أو القبض والصرف.</p>}

          <QuickActions />

          <h2 className="section-title">هذا الشهر</h2>
          <div className="kpis kpis-3">
            <Kpi icon={<ShoppingBag />} label="المبيعات" value={<Money value={a.kpis.month} />} to="/sales"
              foot={<Trend value={pctChange(a.kpis.month, a.kpis.prev_month_to_date)} suffix="عن نفس الفترة" />} />
            <Kpi icon={<Percent />} label="هامش الربح" value={margin === null ? '—' : `${margin.toFixed(1)}%`}
              foot={<span className="muted small">مجمل الربح {fmtMoney(a.kpis.month - a.kpis.month_cogs)}</span>} />
            <Kpi icon={<ReceiptText />} label="متوسط الفاتورة" value={<Money value={avgBasket} />}
              foot={<span className="muted small">{a.kpis.invoices_month} فاتورة</span>} />
            <Kpi icon={<Users />} label="لنا عند العملاء" value={<Money value={s?.receivables} />} to="/customers" />
            <Kpi icon={<PackageSearch />} label="علينا للموردين" value={<Money value={s?.payables} />} to="/suppliers" />
            <Kpi icon={<AlertTriangle />} label="تحت حد الطلب" value={`${s?.low_stock ?? 0} صنف`} to="/products"
              foot={mix && mixTotal > 0 ? <span className="muted small">نقدًا {Math.round((Number(mix.cash) / mixTotal) * 100)}% · آجل {Math.round((Number(mix.credit) / mixTotal) * 100)}%</span> : undefined} />
          </div>

          <div className="grid grid-2">
            <Card>
              <div className="card-head"><h2>الأكثر مبيعًا</h2><span className="muted small">آخر 30 يومًا</span></div>
              {!a.top_products.length ? <EmptyState title="لا مبيعات خلال آخر 30 يومًا" /> : (
                <ol className="rank">{a.top_products.map((r, i) => (
                  <li key={r.name}><span className="rank-n">{i + 1}</span><span className="rank-name">{r.name}<span className="muted small"> · {fmtQty(r.qty)} قطعة</span></span><Money value={r.total} /></li>
                ))}</ol>
              )}
            </Card>
            {lowCard}
          </div>

          <div className="grid grid-2">
            <Card>
              <div className="card-head"><h2>آخر 6 أشهر</h2><Link to="/reports" className="small">تقارير مفصلة</Link></div>
              <table className="table compact">
                <thead><tr><th>الشهر</th><th className="num">المبيعات</th><th className="num">مجمل الربح</th></tr></thead>
                <tbody>{[...a.monthly].reverse().slice(0, 6).map((m) => (
                  <tr key={m.m}><td>{monthName(m.m)}</td><td className="num"><Money value={m.total} /></td><td className="num"><Money value={Number(m.total) - Number(m.cogs)} /></td></tr>
                ))}</tbody>
              </table>
            </Card>
            <Card>
              <div className="card-head"><h2>سلامة الحسابات</h2></div>
              <Checks />
            </Card>
          </div>
        </>
      )}
    </>
  );
}
