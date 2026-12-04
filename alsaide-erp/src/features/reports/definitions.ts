import { rpc } from '@/lib/api';
import type { Permission } from '@/auth/permissions';
import { methodLabel } from '@/lib/format';
import { REF_LABELS } from '@/features/accounting/api';

export type ParamKind = 'range' | 'asOf' | 'account' | 'customer' | 'supplier' | 'partner' | 'product';
export type ColType = 'text' | 'money' | 'qty' | 'date' | 'datetime';
export interface Col { key: string; header: string; type?: ColType }
export type Row = Record<string, unknown> & { _bold?: boolean; _skipTotal?: boolean };
export interface Params { from: string; to: string; account: string; party: string; product: string }

export interface ReportDef {
  id: string;
  group: string;
  title: string;
  perm: Permission;
  params: ParamKind[];
  columns: Col[];
  load: (p: Params) => Promise<Row[]>;
  /** Column keys summed into a totals row. */
  totals?: string[];
  note?: string;
}

const num = (v: unknown) => Number(v ?? 0);
const STATUS: Record<string, string> = { posted: 'مرحّل', cancelled: 'ملغى', reversed: 'ملغى' };
const KIND: Record<string, string> = {
  opening: 'رصيد سابق', purchase: 'شراء', sale: 'بيع', sale_return: 'مرتجع بيع', purchase_return: 'مرتجع شراء', adjustment: 'تسوية / افتتاحي',
};

interface StmtRow { ord: number; entry_date: string; entry_no: string | null; memo: string; ref_type: string | null; account_code: string | null; party_name: string | null; debit: number; credit: number; balance: number }

/** Account statement; `credit` nature accounts (suppliers, partners) show their balance as a positive credit. */
async function statement(accounts: string[], p: Params, party: string | null, creditNature = false): Promise<Row[]> {
  const rows = await rpc<StmtRow[]>('report_account_statement', { p_accounts: accounts, p_from: p.from, p_to: p.to, p_party: party });
  return rows.map((r) => ({
    date: r.entry_date, no: r.entry_no, memo: r.memo, type: r.ref_type ? REF_LABELS[r.ref_type] ?? r.ref_type : '',
    account: r.account_code, party: r.party_name, debit: num(r.debit), credit: num(r.credit),
    balance: creditNature ? -num(r.balance) : num(r.balance), _skipTotal: r.ord === 0, _bold: r.ord === 0,
  }));
}

const STMT_COLS = (balanceHeader = 'الرصيد (مدين)'): Col[] => [
  { key: 'date', header: 'التاريخ', type: 'date' }, { key: 'no', header: 'رقم القيد' }, { key: 'type', header: 'النوع' },
  { key: 'memo', header: 'البيان' }, { key: 'debit', header: 'مدين', type: 'money' }, { key: 'credit', header: 'دائن', type: 'money' },
  { key: 'balance', header: balanceHeader, type: 'money' },
];

export const REPORTS: ReportDef[] = [
  // ───── Accounts ─────
  {
    id: 'pnl', group: 'الحسابات الختامية', title: 'قائمة الدخل (الأرباح والخسائر)', perm: 'reports.view', params: ['range'],
    columns: [{ key: 'account', header: 'الحساب' }, { key: 'revenue', header: 'إيرادات', type: 'money' }, { key: 'expense', header: 'مصروفات', type: 'money' }],
    totals: ['revenue', 'expense'],
    load: async (p) => {
      const rows = await rpc<Array<{ code: string; name: string; type: string; amount: number }>>('report_profit_loss', { p_from: p.from, p_to: p.to });
      const body: Row[] = rows.filter((r) => num(r.amount)).map((r) => ({
        account: `${r.code} ${r.name}`, revenue: r.type === 'revenue' ? num(r.amount) : null, expense: r.type === 'expense' ? num(r.amount) : null,
      }));
      const net = rows.reduce((s, r) => s + (r.type === 'revenue' ? num(r.amount) : -num(r.amount)), 0);
      return [...body, { account: net >= 0 ? 'صافي الربح' : 'صافي الخسارة', revenue: net >= 0 ? net : null, expense: net < 0 ? -net : null, _bold: true, _skipTotal: true }];
    },
  },
  {
    id: 'bs', group: 'الحسابات الختامية', title: 'الميزانية العمومية (المركز المالي)', perm: 'reports.view', params: ['asOf'],
    columns: [{ key: 'section', header: 'القسم' }, { key: 'account', header: 'الحساب' }, { key: 'amount', header: 'المبلغ', type: 'money' }],
    load: async (p) => {
      const rows = await rpc<Array<{ section: string; code: string; name: string; amount: number }>>('report_balance_sheet', { p_to: p.to });
      const label: Record<string, string> = { asset: 'الأصول', liability: 'الخصوم', equity: 'حقوق الملكية' };
      const out: Row[] = [];
      let liabEq = 0;
      for (const sec of ['asset', 'liability', 'equity']) {
        const part = rows.filter((r) => r.section === sec && (num(r.amount) !== 0 || sec === 'equity'));
        const total = part.reduce((s, r) => s + num(r.amount), 0);
        if (sec !== 'asset') liabEq += total;
        part.forEach((r) => out.push({ section: label[sec], account: r.code === '9999' ? r.name : `${r.code} ${r.name}`, amount: num(r.amount) }));
        out.push({ section: label[sec], account: `إجمالي ${label[sec]}`, amount: total, _bold: true });
      }
      out.push({ section: '', account: 'إجمالي الخصوم وحقوق الملكية', amount: liabEq, _bold: true });
      return out;
    },
  },
  {
    id: 'tb', group: 'الحسابات الختامية', title: 'ميزان المراجعة', perm: 'reports.view', params: ['range'],
    columns: [
      { key: 'account', header: 'الحساب' }, { key: 'od', header: 'رصيد أول مدين', type: 'money' }, { key: 'oc', header: 'رصيد أول دائن', type: 'money' },
      { key: 'd', header: 'حركة مدين', type: 'money' }, { key: 'c', header: 'حركة دائن', type: 'money' },
      { key: 'cd', header: 'رصيد آخر مدين', type: 'money' }, { key: 'cc', header: 'رصيد آخر دائن', type: 'money' },
    ],
    totals: ['od', 'oc', 'd', 'c', 'cd', 'cc'],
    load: async (p) => (await rpc<Array<Record<string, number | string>>>('report_trial_balance_full', { p_from: p.from, p_to: p.to })).map((r) => ({
      account: `${r.code} ${r.name}`, od: num(r.open_debit), oc: num(r.open_credit), d: num(r.debit), c: num(r.credit), cd: num(r.close_debit), cc: num(r.close_credit),
    })),
  },
  {
    id: 'recon', group: 'الحسابات الختامية', title: 'مطابقة الحسابات وسلامة الدفاتر', perm: 'reports.view', params: [],
    columns: [{ key: 'check', header: 'الفحص' }, { key: 'ledger', header: 'الدفتر العام', type: 'money' }, { key: 'sub', header: 'التفصيلي', type: 'money' },
      { key: 'diff', header: 'الفرق', type: 'money' }, { key: 'ok', header: 'النتيجة' }],
    load: async () => (await rpc<Array<{ check_name: string; ledger: number; subledger: number; difference: number; ok: boolean }>>('report_reconciliation'))
      .map((r) => ({ check: r.check_name, ledger: num(r.ledger), sub: num(r.subledger), diff: num(r.difference), ok: r.ok ? 'سليم ✓' : 'يحتاج مراجعة ✗' })),
  },

  // ───── Journals & statements ─────
  {
    id: 'journal', group: 'اليوميات والكشوفات', title: 'دفتر اليومية العام', perm: 'accounting.view', params: ['range'],
    columns: [{ key: 'date', header: 'التاريخ', type: 'date' }, { key: 'no', header: 'رقم القيد' }, { key: 'memo', header: 'البيان' },
      { key: 'account', header: 'الحساب' }, { key: 'party', header: 'الطرف' }, { key: 'debit', header: 'مدين', type: 'money' }, { key: 'credit', header: 'دائن', type: 'money' }],
    totals: ['debit', 'credit'],
    load: async (p) => (await rpc<Array<Record<string, string | number | null>>>('report_daily_journal', { p_from: p.from, p_to: p.to })).map((r) => ({
      date: r.entry_date, no: r.entry_no, memo: `${r.memo ?? ''}${r.status === 'reversed' ? ' (معكوس)' : ''}`, account: `${r.account_code} ${r.account_name}`,
      party: r.party_name, debit: num(r.debit), credit: num(r.credit),
    })),
  },
  {
    id: 'daily', group: 'اليوميات والكشوفات', title: 'الملخص اليومي للحركة', perm: 'reports.view', params: ['range'],
    columns: [
      { key: 'day', header: 'اليوم', type: 'date' }, { key: 'sales', header: 'مبيعات', type: 'money' }, { key: 'sret', header: 'مرتجع مبيعات', type: 'money' },
      { key: 'purch', header: 'مشتريات', type: 'money' }, { key: 'pret', header: 'مرتجع مشتريات', type: 'money' }, { key: 'rec', header: 'تحصيل عملاء', type: 'money' },
      { key: 'pay', header: 'سداد موردين', type: 'money' }, { key: 'exp', header: 'مصروفات', type: 'money' },
      { key: 'ci', header: 'وارد الصندوق', type: 'money' }, { key: 'co', header: 'صادر الصندوق', type: 'money' },
      { key: 'bi', header: 'وارد البنك', type: 'money' }, { key: 'bo', header: 'صادر البنك', type: 'money' },
    ],
    totals: ['sales', 'sret', 'purch', 'pret', 'rec', 'pay', 'exp', 'ci', 'co', 'bi', 'bo'],
    load: async (p) => (await rpc<Array<Record<string, number | string>>>('report_daily_summary', { p_from: p.from, p_to: p.to })).map((r) => ({
      day: r.day, sales: num(r.sales), sret: num(r.sales_returns), purch: num(r.purchases), pret: num(r.purchase_returns), rec: num(r.receipts),
      pay: num(r.supplier_payments), exp: num(r.expenses), ci: num(r.cash_in), co: num(r.cash_out), bi: num(r.bank_in), bo: num(r.bank_out),
    })),
  },
  {
    id: 'cashbook', group: 'اليوميات والكشوفات', title: 'كشف الصندوق', perm: 'reports.view', params: ['range'],
    columns: STMT_COLS('الرصيد'), totals: ['debit', 'credit'], load: (p) => statement(['1110'], p, null),
    note: 'اختر يومًا واحدًا (من = إلى) ليصبح يومية الصندوق.',
  },
  {
    id: 'bankbook', group: 'اليوميات والكشوفات', title: 'كشف البنك', perm: 'reports.view', params: ['range'],
    columns: STMT_COLS('الرصيد'), totals: ['debit', 'credit'], load: (p) => statement(['1120'], p, null),
  },
  {
    id: 'account', group: 'اليوميات والكشوفات', title: 'كشف حساب (أي حساب)', perm: 'reports.view', params: ['account', 'range'],
    columns: [...STMT_COLS().slice(0, 4), { key: 'party', header: 'الطرف' }, ...STMT_COLS().slice(4)], totals: ['debit', 'credit'],
    load: (p) => statement([p.account], p, null),
  },
  {
    id: 'customer', group: 'العملاء والموردون والشركاء', title: 'كشف حساب عميل', perm: 'reports.view', params: ['customer', 'range'],
    columns: STMT_COLS('الرصيد المستحق لنا'), totals: ['debit', 'credit'], load: (p) => statement(['1130'], p, p.party),
  },
  {
    id: 'customers', group: 'العملاء والموردون والشركاء', title: 'أرصدة العملاء', perm: 'customers.view', params: [],
    columns: [{ key: 'name', header: 'العميل' }, { key: 'phone', header: 'الهاتف' }, { key: 'balance', header: 'المستحق لنا', type: 'money' }, { key: 'last', header: 'آخر حركة', type: 'date' }],
    totals: ['balance'],
    load: async () => (await rpc<Array<Record<string, string | number | null>>>('report_party_balances', { p_type: 'customer' }))
      .map((r) => ({ name: r.name, phone: r.phone, balance: num(r.balance), last: r.last_activity })),
  },
  {
    id: 'supplier', group: 'العملاء والموردون والشركاء', title: 'كشف حساب مورد', perm: 'reports.view', params: ['supplier', 'range'],
    columns: STMT_COLS('الرصيد المستحق للمورد'), totals: ['debit', 'credit'], load: (p) => statement(['2110'], p, p.party, true),
  },
  {
    id: 'suppliers', group: 'العملاء والموردون والشركاء', title: 'أرصدة الموردين', perm: 'suppliers.view', params: [],
    columns: [{ key: 'name', header: 'المورد' }, { key: 'phone', header: 'الهاتف' }, { key: 'balance', header: 'المستحق علينا', type: 'money' }, { key: 'last', header: 'آخر حركة', type: 'date' }],
    totals: ['balance'],
    load: async () => (await rpc<Array<Record<string, string | number | null>>>('report_party_balances', { p_type: 'supplier' }))
      .map((r) => ({ name: r.name, phone: r.phone, balance: num(r.balance), last: r.last_activity })),
  },
  {
    id: 'partner', group: 'العملاء والموردون والشركاء', title: 'كشف حساب شريك', perm: 'partners.view', params: ['partner', 'range'],
    columns: [...STMT_COLS('رصيد حقوقه').slice(0, 4), { key: 'account', header: 'الحساب' }, ...STMT_COLS('رصيد حقوقه').slice(4)], totals: ['debit', 'credit'],
    load: (p) => statement(['3110', '3120', '3150'], p, p.party, true),
    note: '3110 رأس المال · 3120 المسحوبات · 3150 الحساب الجاري (نصيبه من الأرباح بعد الإقفال).',
  },
  {
    id: 'partners', group: 'العملاء والموردون والشركاء', title: 'حقوق الشركاء', perm: 'partners.view', params: ['asOf'],
    columns: [{ key: 'name', header: 'الشريك' }, { key: 'share', header: 'النسبة %', type: 'qty' }, { key: 'capital', header: 'رأس المال', type: 'money' },
      { key: 'wd', header: 'المسحوبات', type: 'money' }, { key: 'cur', header: 'الحساب الجاري', type: 'money' }, { key: 'unc', header: 'نصيبه من الربح غير المقفل', type: 'money' },
      { key: 'eq', header: 'إجمالي الحقوق', type: 'money' }],
    totals: ['capital', 'wd', 'cur', 'unc', 'eq'],
    load: async (p) => (await rpc<Array<Record<string, string | number>>>('report_partners', { p_to: p.to })).map((r) => ({
      name: r.name, share: num(r.share_pct), capital: num(r.capital), wd: num(r.withdrawals), cur: num(r.current_account), unc: num(r.unclosed_share), eq: num(r.equity),
    })),
  },

  // ───── Sales & purchases ─────
  {
    id: 'sales', group: 'المبيعات والمشتريات', title: 'تفاصيل فواتير المبيعات', perm: 'sales.view', params: ['range'],
    columns: [{ key: 'date', header: 'التاريخ', type: 'date' }, { key: 'no', header: 'الفاتورة' }, { key: 'customer', header: 'العميل' },
      { key: 'subtotal', header: 'المجموع', type: 'money' }, { key: 'discount', header: 'الخصم', type: 'money' }, { key: 'total', header: 'الصافي', type: 'money' },
      { key: 'paid', header: 'المدفوع', type: 'money' }, { key: 'credit', header: 'آجل', type: 'money' }, { key: 'returned', header: 'مرتجع', type: 'money' },
      { key: 'method', header: 'الطريقة' }, { key: 'status', header: 'الحالة' }],
    totals: ['subtotal', 'discount', 'total', 'paid', 'credit', 'returned'],
    load: async (p) => (await rpc<Array<Record<string, string | number>>>('report_sales_detail', { p_from: p.from, p_to: p.to })).map((r) => ({
      date: r.invoice_date, no: r.invoice_no, customer: r.customer, subtotal: num(r.subtotal), discount: num(r.discount), total: num(r.total), paid: num(r.paid),
      credit: num(r.credit), returned: num(r.returned), method: methodLabel(String(r.method)), status: STATUS[String(r.status)] ?? r.status,
      _skipTotal: r.status === 'cancelled',
    })),
    note: 'الفواتير الملغاة لا تدخل في الإجماليات.',
  },
  {
    id: 'sales-product', group: 'المبيعات والمشتريات', title: 'المبيعات والأرباح حسب الصنف', perm: 'reports.view', params: ['range'],
    columns: [{ key: 'product', header: 'الصنف' }, { key: 'category', header: 'التصنيف' }, { key: 'sold', header: 'مباع', type: 'qty' }, { key: 'ret', header: 'مرتجع', type: 'qty' },
      { key: 'net', header: 'الصافي', type: 'qty' }, { key: 'revenue', header: 'صافي الإيراد', type: 'money' }, { key: 'cost', header: 'التكلفة', type: 'money' },
      { key: 'profit', header: 'مجمل الربح', type: 'money' }],
    totals: ['sold', 'ret', 'net', 'revenue', 'cost', 'profit'],
    load: async (p) => (await rpc<Array<Record<string, string | number | null>>>('report_sales_by_product', { p_from: p.from, p_to: p.to })).map((r) => ({
      product: r.product, category: r.category, sold: num(r.qty_sold), ret: num(r.qty_returned), net: num(r.net_qty), revenue: num(r.revenue),
      cost: r.cost === null ? null : num(r.cost), profit: r.profit === null ? null : num(r.profit),
    })),
  },
  {
    id: 'sales-customer', group: 'المبيعات والمشتريات', title: 'المبيعات حسب العميل', perm: 'reports.view', params: ['range'],
    columns: [{ key: 'customer', header: 'العميل' }, { key: 'n', header: 'عدد الفواتير', type: 'qty' }, { key: 'total', header: 'المبيعات', type: 'money' },
      { key: 'paid', header: 'المدفوع', type: 'money' }, { key: 'returned', header: 'المرتجع', type: 'money' }, { key: 'balance', header: 'رصيده الحالي', type: 'money' }],
    totals: ['n', 'total', 'paid', 'returned'],
    load: async (p) => (await rpc<Array<Record<string, string | number | null>>>('report_sales_by_customer', { p_from: p.from, p_to: p.to })).map((r) => ({
      customer: r.customer, n: num(r.invoices), total: num(r.total), paid: num(r.paid), returned: num(r.returned), balance: r.balance === null ? null : num(r.balance),
    })),
  },
  {
    id: 'purchases', group: 'المبيعات والمشتريات', title: 'تفاصيل فواتير المشتريات', perm: 'purchases.view', params: ['range'],
    columns: [{ key: 'date', header: 'التاريخ', type: 'date' }, { key: 'no', header: 'الفاتورة' }, { key: 'supplier', header: 'المورد' }, { key: 'ref', header: 'مرجع المورد' },
      { key: 'total', header: 'الإجمالي', type: 'money' }, { key: 'paid', header: 'المدفوع', type: 'money' }, { key: 'credit', header: 'آجل', type: 'money' },
      { key: 'returned', header: 'مرتجع', type: 'money' }, { key: 'method', header: 'الطريقة' }, { key: 'status', header: 'الحالة' }],
    totals: ['total', 'paid', 'credit', 'returned'],
    load: async (p) => (await rpc<Array<Record<string, string | number | null>>>('report_purchases_detail', { p_from: p.from, p_to: p.to })).map((r) => ({
      date: r.invoice_date, no: r.invoice_no, supplier: r.supplier, ref: r.supplier_ref, total: num(r.total), paid: num(r.paid), credit: num(r.credit),
      returned: num(r.returned), method: methodLabel(String(r.method)), status: STATUS[String(r.status)] ?? r.status, _skipTotal: r.status === 'cancelled',
    })),
  },
  {
    id: 'purchases-supplier', group: 'المبيعات والمشتريات', title: 'المشتريات حسب المورد', perm: 'purchases.view', params: ['range'],
    columns: [{ key: 'supplier', header: 'المورد' }, { key: 'n', header: 'عدد الفواتير', type: 'qty' }, { key: 'total', header: 'المشتريات', type: 'money' },
      { key: 'paid', header: 'المدفوع', type: 'money' }, { key: 'returned', header: 'المرتجع', type: 'money' }, { key: 'balance', header: 'رصيده الحالي', type: 'money' }],
    totals: ['n', 'total', 'paid', 'returned'],
    load: async (p) => (await rpc<Array<Record<string, string | number>>>('report_purchases_by_supplier', { p_from: p.from, p_to: p.to })).map((r) => ({
      supplier: r.supplier, n: num(r.invoices), total: num(r.total), paid: num(r.paid), returned: num(r.returned), balance: num(r.balance),
    })),
  },
  {
    id: 'expenses', group: 'المبيعات والمشتريات', title: 'المصروفات', perm: 'expenses.view', params: ['range'],
    columns: [{ key: 'date', header: 'التاريخ', type: 'date' }, { key: 'account', header: 'البند' }, { key: 'amount', header: 'المبلغ', type: 'money' },
      { key: 'method', header: 'الطريقة' }, { key: 'note', header: 'البيان' }, { key: 'status', header: 'الحالة' }],
    totals: ['amount'],
    load: async (p) => (await rpc<Array<Record<string, string | number | null>>>('report_expenses', { p_from: p.from, p_to: p.to })).map((r) => ({
      date: r.expense_date, account: r.account, amount: num(r.amount), method: methodLabel(String(r.method)), note: r.note, status: STATUS[String(r.status)] ?? r.status,
      _skipTotal: r.status === 'reversed',
    })),
  },

  // ───── Inventory ─────
  {
    id: 'stock', group: 'المخزون', title: 'ملخص حركة المخزون', perm: 'stock.view', params: ['range'],
    columns: [{ key: 'product', header: 'الصنف' }, { key: 'category', header: 'التصنيف' }, { key: 'open', header: 'أول المدة', type: 'qty' },
      { key: 'pu', header: 'مشتريات', type: 'qty' }, { key: 'so', header: 'مبيعات', type: 'qty' }, { key: 'ri', header: 'مرتجع بيع', type: 'qty' },
      { key: 'ro', header: 'مرتجع شراء', type: 'qty' }, { key: 'ad', header: 'تسويات', type: 'qty' }, { key: 'close', header: 'آخر المدة', type: 'qty' },
      { key: 'cost', header: 'متوسط التكلفة', type: 'money' }, { key: 'value', header: 'القيمة', type: 'money' }],
    totals: ['open', 'pu', 'so', 'ri', 'ro', 'ad', 'close', 'value'],
    load: async (p) => (await rpc<Array<Record<string, string | number | null>>>('report_stock_summary', { p_from: p.from, p_to: p.to })).map((r) => ({
      product: r.product, category: r.category, open: num(r.opening), pu: num(r.purchased), so: num(r.sold), ri: num(r.returns_in), ro: num(r.returns_out),
      ad: num(r.adjustments), close: num(r.closing), cost: r.avg_cost === null ? null : num(r.avg_cost), value: r.value === null ? null : num(r.value),
    })),
  },
  {
    id: 'item', group: 'المخزون', title: 'بطاقة صنف', perm: 'stock.view', params: ['product', 'range'],
    columns: [{ key: 'at', header: 'الوقت', type: 'datetime' }, { key: 'kind', header: 'الحركة' }, { key: 'note', header: 'ملاحظة' },
      { key: 'in', header: 'وارد', type: 'qty' }, { key: 'out', header: 'صادر', type: 'qty' }, { key: 'bal', header: 'الرصيد', type: 'qty' }],
    totals: ['in', 'out'],
    load: async (p) => (await rpc<Array<Record<string, string | number | null>>>('report_item_card', { p_product: p.product, p_from: p.from, p_to: p.to })).map((r) => ({
      at: r.moved_at, kind: KIND[String(r.kind)] ?? r.kind, note: r.note, in: num(r.qty_in), out: num(r.qty_out), bal: num(r.balance),
      _skipTotal: Number(r.ord) === 0, _bold: Number(r.ord) === 0,
    })),
  },
  {
    id: 'valuation', group: 'المخزون', title: 'تقييم المخزون الحالي', perm: 'cost.view', params: [],
    columns: [{ key: 'name', header: 'الصنف' }, { key: 'qty', header: 'الكمية', type: 'qty' }, { key: 'cost', header: 'متوسط التكلفة', type: 'money' }, { key: 'value', header: 'القيمة', type: 'money' }],
    totals: ['qty', 'value'],
    load: async () => (await rpc<Array<Record<string, string | number>>>('report_inventory_value')).map((r) => ({ name: r.name, qty: num(r.qty), cost: num(r.avg_cost), value: num(r.value) })),
  },
  {
    id: 'low', group: 'المخزون', title: 'أصناف تحت حد الطلب', perm: 'products.view', params: [],
    columns: [{ key: 'name', header: 'الصنف' }, { key: 'qty', header: 'المتاح', type: 'qty' }, { key: 'min', header: 'حد الطلب', type: 'qty' }],
    load: async () => (await rpc<Array<Record<string, string | number>>>('report_low_stock')).map((r) => ({ name: r.name, qty: num(r.qty_on_hand), min: num(r.min_qty) })),
  },
];
