-- 11 — Reports: statements, daily/general ledgers, balance sheet, sales/purchase/stock analyses, reconciliation.

create or replace function private.party_name(p uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select name from public.customers where id = p), (select name from public.suppliers where id = p),
                  (select name from public.partners where id = p))
$$;

-- P&L excludes year-close entries so a closed year still shows its result.
create or replace function public.report_profit_loss(p_from date, p_to date)
returns table(code text, name text, type text, amount numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  return query
  select a.code, a.name, a.type,
         coalesce(sum(case when a.type = 'revenue' then x.credit - x.debit else x.debit - x.credit end), 0)
  from public.accounts a
  left join (select l.account_id, l.debit, l.credit from public.journal_lines l
             join public.journal_entries e on e.id = l.entry_id
             where e.entry_date between p_from and p_to and e.ref_type <> 'year_close') x on x.account_id = a.id
  where a.type in ('revenue', 'expense')
  group by a.code, a.name, a.type order by a.code;
end $$;

-- Trial balance with opening, period movement and closing per account.
create or replace function public.report_trial_balance_full(p_from date, p_to date)
returns table(code text, name text, type text, open_debit numeric, open_credit numeric, debit numeric, credit numeric, close_debit numeric, close_credit numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  return query
  with m as (
    select l.account_id,
      sum(case when e.entry_date < p_from then l.debit - l.credit else 0 end) ob,
      sum(case when e.entry_date between p_from and p_to then l.debit else 0 end) pd,
      sum(case when e.entry_date between p_from and p_to then l.credit else 0 end) pc
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where e.entry_date <= p_to group by l.account_id)
  select a.code, a.name, a.type,
    greatest(coalesce(m.ob, 0), 0), greatest(-coalesce(m.ob, 0), 0),
    coalesce(m.pd, 0), coalesce(m.pc, 0),
    greatest(coalesce(m.ob, 0) + coalesce(m.pd, 0) - coalesce(m.pc, 0), 0),
    greatest(-(coalesce(m.ob, 0) + coalesce(m.pd, 0) - coalesce(m.pc, 0)), 0)
  from public.accounts a left join m on m.account_id = a.id
  where m.account_id is not null
  order by a.code;
end $$;

-- Statement of one or more accounts (optionally one party): opening line + movements with running balance (debit - credit).
create or replace function public.report_account_statement(p_accounts text[], p_from date, p_to date, p_party uuid default null)
returns table(ord bigint, entry_date date, entry_no text, memo text, ref_type text, account_code text, party_name text, debit numeric, credit numeric, balance numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_open numeric;
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  select coalesce(sum(l.debit - l.credit), 0) into v_open
  from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
  where a.code = any(p_accounts) and (p_party is null or l.party_id = p_party) and e.entry_date < p_from;
  return query
  select 0::bigint, p_from, null::text, 'رصيد سابق'::text, null::text, null::text, null::text,
         greatest(v_open, 0), greatest(-v_open, 0), v_open
  union all
  select row_number() over w, e.entry_date, e.entry_no, e.memo, e.ref_type, a.code, private.party_name(l.party_id),
         l.debit, l.credit, v_open + sum(l.debit - l.credit) over (w rows between unbounded preceding and current row)
  from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
  where a.code = any(p_accounts) and (p_party is null or l.party_id = p_party) and e.entry_date between p_from and p_to
  window w as (order by e.entry_date, e.created_at, e.entry_no, l.id)
  order by 1;
end $$;

-- Daily journal: every line of every entry in the period.
create or replace function public.report_daily_journal(p_from date, p_to date)
returns table(entry_date date, entry_no text, memo text, status text, account_code text, account_name text, party_name text, debit numeric, credit numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('accounting.view');
  perform private.rate_limit('report', 120, 60);
  return query
  select e.entry_date, e.entry_no, e.memo, e.status, a.code, a.name, private.party_name(l.party_id), l.debit, l.credit
  from public.journal_entries e join public.journal_lines l on l.entry_id = e.id join public.accounts a on a.id = l.account_id
  where e.entry_date between p_from and p_to
  order by e.entry_date, e.created_at, e.entry_no, l.debit desc, a.code;
end $$;

-- One row per day: activity totals and cash/bank movement.
create or replace function public.report_daily_summary(p_from date, p_to date)
returns table(day date, sales numeric, sales_returns numeric, purchases numeric, purchase_returns numeric,
              receipts numeric, supplier_payments numeric, expenses numeric, cash_in numeric, cash_out numeric, bank_in numeric, bank_out numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  if p_to - p_from > 400 then raise exception 'الفترة طويلة جدًا (الحد 400 يوم)'; end if;
  return query
  with days as (select generate_series(p_from, p_to, interval '1 day')::date d),
  cash as (
    select e.entry_date d,
      sum(case when a.code = '1110' then l.debit else 0 end) ci, sum(case when a.code = '1110' then l.credit else 0 end) co,
      sum(case when a.code = '1120' then l.debit else 0 end) bi, sum(case when a.code = '1120' then l.credit else 0 end) bo
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
    where a.code in ('1110', '1120') and e.entry_date between p_from and p_to group by 1)
  select days.d,
    coalesce((select sum(si.total) from public.sales_invoices si where si.invoice_date = days.d and si.status = 'posted'), 0),
    coalesce((select sum(sr.total) from public.sales_returns sr where sr.return_date = days.d), 0),
    coalesce((select sum(pi.total) from public.purchase_invoices pi where pi.invoice_date = days.d and pi.status = 'posted'), 0),
    coalesce((select sum(pr.total) from public.purchase_returns pr where pr.return_date = days.d), 0),
    coalesce((select sum(py.amount) from public.payments py where py.payment_date = days.d and py.party_type = 'customer' and py.status = 'posted'), 0),
    coalesce((select sum(py.amount) from public.payments py where py.payment_date = days.d and py.party_type = 'supplier' and py.status = 'posted'), 0),
    coalesce((select sum(ex.amount) from public.expenses ex where ex.expense_date = days.d and ex.status = 'posted'), 0),
    coalesce(cash.ci, 0), coalesce(cash.co, 0), coalesce(cash.bi, 0), coalesce(cash.bo, 0)
  from days left join cash on cash.d = days.d
  order by 1;
end $$;

-- Balance sheet at a date. Unclosed result appears as a separate equity line.
create or replace function public.report_balance_sheet(p_to date)
returns table(section text, code text, name text, amount numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  return query
  with b as (
    select a.code, a.name, a.type, coalesce(sum(l.debit - l.credit), 0) bal
    from public.accounts a
    left join (select l2.account_id, l2.debit, l2.credit from public.journal_lines l2 join public.journal_entries e on e.id = l2.entry_id
               where e.entry_date <= p_to) l on l.account_id = a.id
    group by a.code, a.name, a.type)
  select 'asset'::text, b.code, b.name, b.bal from b where b.type = 'asset' and b.bal <> 0
  union all
  select 'liability', b.code, b.name, -b.bal from b where b.type = 'liability' and b.bal <> 0
  union all
  select 'equity', b.code, b.name, -b.bal from b where b.type = 'equity' and b.bal <> 0
  union all
  select 'equity', '9999', 'صافي ربح (خسارة) غير مقفل', -coalesce(sum(b.bal), 0) from b where b.type in ('revenue', 'expense')
  order by 1, 2;
end $$;

create or replace function public.report_sales_detail(p_from date, p_to date)
returns table(invoice_date date, invoice_no text, customer text, subtotal numeric, discount numeric, total numeric, paid numeric,
              credit numeric, returned numeric, method text, status text)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('sales.view');
  perform private.rate_limit('report', 120, 60);
  return query
  select s.invoice_date, s.invoice_no, coalesce(c.name, 'نقدي'), s.subtotal, s.discount, s.total, s.paid, s.total - s.paid,
         s.returned_total, s.payment_method, s.status
  from public.sales_invoices s left join public.customers c on c.id = s.customer_id
  where s.invoice_date between p_from and p_to
  order by s.invoice_date, s.invoice_no;
end $$;

create or replace function public.report_sales_by_product(p_from date, p_to date)
returns table(product text, category text, qty_sold numeric, qty_returned numeric, net_qty numeric, revenue numeric, cost numeric, profit numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_cost boolean := public.has_permission('cost.view');
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  return query
  with sold as (
    select i.product_id, sum(i.qty) q, sum(i.line_total * case when s.subtotal > 0 then s.total / s.subtotal else 1 end) rev, sum(i.qty * c.unit_cost) cst
    from public.sales_items i join public.sales_invoices s on s.id = i.invoice_id join public.sale_item_costs c on c.item_id = i.id
    where s.status = 'posted' and s.invoice_date between p_from and p_to group by 1),
  ret as (
    select ri.product_id, sum(ri.qty) q,
      sum(ri.qty * ri.unit_price * case when s.subtotal > 0 then s.total / s.subtotal else 1 end) rev, sum(ri.qty * ri.unit_cost) cst
    from public.sales_return_items ri join public.sales_returns r on r.id = ri.return_id join public.sales_invoices s on s.id = r.invoice_id
    where r.return_date between p_from and p_to group by 1)
  select p.name, coalesce(cat.name, 'بدون تصنيف'), coalesce(sold.q, 0), coalesce(ret.q, 0), coalesce(sold.q, 0) - coalesce(ret.q, 0),
    round(coalesce(sold.rev, 0) - coalesce(ret.rev, 0), 2),
    case when v_cost then round(coalesce(sold.cst, 0) - coalesce(ret.cst, 0), 2) end,
    case when v_cost then round(coalesce(sold.rev, 0) - coalesce(ret.rev, 0) - coalesce(sold.cst, 0) + coalesce(ret.cst, 0), 2) end
  from public.products p left join public.categories cat on cat.id = p.category_id
  left join sold on sold.product_id = p.id left join ret on ret.product_id = p.id
  where sold.product_id is not null or ret.product_id is not null
  order by 6 desc;
end $$;

create or replace function public.report_sales_by_customer(p_from date, p_to date)
returns table(customer text, invoices bigint, total numeric, paid numeric, returned numeric, balance numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  return query
  select coalesce(c.name, 'مبيعات نقدية'), count(*), sum(s.total), sum(s.paid), sum(s.returned_total), max(c.balance)
  from public.sales_invoices s left join public.customers c on c.id = s.customer_id
  where s.status = 'posted' and s.invoice_date between p_from and p_to
  group by c.id, c.name order by 3 desc;
end $$;

create or replace function public.report_purchases_detail(p_from date, p_to date)
returns table(invoice_date date, invoice_no text, supplier text, supplier_ref text, total numeric, paid numeric, credit numeric, returned numeric, method text, status text)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('purchases.view');
  perform private.rate_limit('report', 120, 60);
  return query
  select p.invoice_date, p.invoice_no, s.name, p.supplier_ref, p.total, p.paid, p.total - p.paid, p.returned_total, p.payment_method, p.status
  from public.purchase_invoices p join public.suppliers s on s.id = p.supplier_id
  where p.invoice_date between p_from and p_to order by p.invoice_date, p.invoice_no;
end $$;

create or replace function public.report_purchases_by_supplier(p_from date, p_to date)
returns table(supplier text, invoices bigint, total numeric, paid numeric, returned numeric, balance numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('purchases.view');
  perform private.rate_limit('report', 120, 60);
  return query
  select s.name, count(*), sum(p.total), sum(p.paid), sum(p.returned_total), max(s.balance)
  from public.purchase_invoices p join public.suppliers s on s.id = p.supplier_id
  where p.status = 'posted' and p.invoice_date between p_from and p_to
  group by s.id, s.name order by 3 desc;
end $$;

create or replace function public.report_expenses(p_from date, p_to date)
returns table(expense_date date, account text, amount numeric, method text, note text, status text)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('expenses.view');
  perform private.rate_limit('report', 120, 60);
  return query
  select x.expense_date, a.code || ' ' || a.name, x.amount, x.method, x.note, x.status
  from public.expenses x join public.accounts a on a.id = x.account_id
  where x.expense_date between p_from and p_to order by x.expense_date, x.created_at;
end $$;

create or replace function public.report_party_balances(p_type text)
returns table(id uuid, name text, phone text, balance numeric, last_activity date, is_active boolean)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.rate_limit('report', 120, 60);
  if p_type = 'customer' then
    perform private.require('customers.view');
    return query
    select c.id, c.name, c.phone, c.balance,
      (select max(e.entry_date) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id where l.party_id = c.id), c.is_active
    from public.customers c order by c.balance desc, c.name;
  elsif p_type = 'supplier' then
    perform private.require('suppliers.view');
    return query
    select s.id, s.name, s.phone, s.balance,
      (select max(e.entry_date) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id where l.party_id = s.id), s.is_active
    from public.suppliers s order by s.balance desc, s.name;
  else
    raise exception 'نوع غير صحيح';
  end if;
end $$;

-- Item card: movements of one product with running quantity.
create or replace function public.report_item_card(p_product uuid, p_from date, p_to date)
returns table(ord bigint, moved_at timestamptz, kind text, ref_type text, note text, qty_in numeric, qty_out numeric, balance numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_open numeric;
begin
  perform private.require('stock.view');
  perform private.rate_limit('report', 120, 60);
  select coalesce(sum(sm.qty), 0) into v_open from public.stock_movements sm
  where sm.product_id = p_product and (sm.created_at at time zone 'Asia/Aden')::date < p_from;
  return query
  select 0::bigint, null::timestamptz, 'opening'::text, null::text, 'رصيد سابق'::text, greatest(v_open, 0), greatest(-v_open, 0), v_open
  union all
  select row_number() over w, m.created_at, m.kind, m.ref_type, m.note, greatest(m.qty, 0), greatest(-m.qty, 0),
         v_open + sum(m.qty) over (w rows between unbounded preceding and current row)
  from public.stock_movements m
  where m.product_id = p_product and (m.created_at at time zone 'Asia/Aden')::date between p_from and p_to
  window w as (order by m.created_at, m.id)
  order by 1;
end $$;

-- Stock summary per product for a period.
create or replace function public.report_stock_summary(p_from date, p_to date)
returns table(product text, category text, opening numeric, purchased numeric, sold numeric, returns_in numeric, returns_out numeric,
              adjustments numeric, closing numeric, avg_cost numeric, value numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_cost boolean := public.has_permission('cost.view');
begin
  perform private.require('stock.view');
  perform private.rate_limit('report', 120, 60);
  return query
  with m as (
    select s.product_id,
      sum(case when s.d < p_from then s.qty else 0 end) op,
      sum(case when s.d between p_from and p_to and s.kind = 'purchase' then s.qty else 0 end) pu,
      sum(case when s.d between p_from and p_to and s.kind = 'sale' then -s.qty else 0 end) so,
      sum(case when s.d between p_from and p_to and s.kind = 'sale_return' then s.qty else 0 end) ri,
      sum(case when s.d between p_from and p_to and s.kind = 'purchase_return' then -s.qty else 0 end) ro,
      sum(case when s.d between p_from and p_to and s.kind = 'adjustment' then s.qty else 0 end) ad
    from (select sm.product_id, sm.kind, sm.qty, (sm.created_at at time zone 'Asia/Aden')::date d from public.stock_movements sm) s
    where s.d <= p_to group by s.product_id)
  select p.name, coalesce(c.name, 'بدون تصنيف'), coalesce(m.op, 0), coalesce(m.pu, 0), coalesce(m.so, 0), coalesce(m.ri, 0), coalesce(m.ro, 0),
    coalesce(m.ad, 0), coalesce(m.op, 0) + coalesce(m.pu, 0) - coalesce(m.so, 0) + coalesce(m.ri, 0) - coalesce(m.ro, 0) + coalesce(m.ad, 0),
    case when v_cost then pc.avg_cost end,
    case when v_cost then round((coalesce(m.op, 0) + coalesce(m.pu, 0) - coalesce(m.so, 0) + coalesce(m.ri, 0) - coalesce(m.ro, 0) + coalesce(m.ad, 0)) * pc.avg_cost, 2) end
  from public.products p left join public.categories c on c.id = p.category_id
  left join m on m.product_id = p.id left join public.product_costs pc on pc.product_id = p.id
  order by p.name;
end $$;

-- Partners' equity: capital, withdrawals, current account, share of the not-yet-closed result.
create or replace function public.report_partners(p_to date)
returns table(partner_id uuid, name text, share_pct numeric, capital numeric, withdrawals numeric, current_account numeric,
              unclosed_share numeric, equity numeric)
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_unclosed numeric;
begin
  perform private.require('partners.view');
  perform private.rate_limit('report', 120, 60);
  select coalesce(sum(l.credit - l.debit), 0) into v_unclosed
  from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
  where a.type in ('revenue', 'expense') and e.entry_date <= p_to;
  return query
  with b as (
    select l.party_id, a.code, sum(l.credit - l.debit) bal
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
    where a.code in ('3110', '3120', '3150') and e.entry_date <= p_to group by 1, 2)
  select p.id, p.name, p.share_pct,
    coalesce((select b.bal from b where b.party_id = p.id and b.code = '3110'), 0),
    -coalesce((select b.bal from b where b.party_id = p.id and b.code = '3120'), 0),
    coalesce((select b.bal from b where b.party_id = p.id and b.code = '3150'), 0),
    case when p.is_active then round(v_unclosed * p.share_pct / 100, 2) else 0 end,
    coalesce((select sum(b.bal) from b where b.party_id = p.id), 0) + case when p.is_active then round(v_unclosed * p.share_pct / 100, 2) else 0 end
  from public.partners p order by p.created_at;
end $$;

-- Ledger vs sub-ledgers and integrity checks.
create or replace function public.report_reconciliation()
returns table(check_name text, ledger numeric, subledger numeric, difference numeric, ok boolean)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('reports.view');
  perform private.rate_limit('report', 120, 60);
  return query
  with gl as (
    select a.code, coalesce(sum(l.debit - l.credit), 0) bal
    from public.accounts a left join public.journal_lines l on l.account_id = a.id group by a.code),
  r as (
    select 'المخزون: الدفتر مقابل الكميات × متوسط التكلفة'::text n, (select gl.bal from gl where gl.code = '1140') g,
           (select coalesce(round(sum(p.qty_on_hand * c.avg_cost), 2), 0) from public.products p join public.product_costs c on c.product_id = p.id) s, 1.0 tol
    union all select 'العملاء: الدفتر مقابل أرصدة العملاء', (select gl.bal from gl where gl.code = '1130'), (select coalesce(sum(cu.balance), 0) from public.customers cu), 0.01
    union all select 'الموردون: الدفتر مقابل أرصدة الموردين', -(select gl.bal from gl where gl.code = '2110'), (select coalesce(sum(su.balance), 0) from public.suppliers su), 0.01
    union all select 'الكميات: رصيد الأصناف مقابل مجموع الحركات',
      (select coalesce(sum(pr.qty_on_hand), 0) from public.products pr), (select coalesce(sum(sm.qty), 0) from public.stock_movements sm), 0
    union all select 'توازن القيود: مجموع المدين مقابل الدائن',
      (select coalesce(sum(jl.debit), 0) from public.journal_lines jl), (select coalesce(sum(jl.credit), 0) from public.journal_lines jl), 0
  )
  select r.n, r.g, r.s, r.g - r.s, abs(r.g - r.s) <= r.tol from r
  union all
  select 'الصندوق غير سالب', (select gl.bal from gl where gl.code = '1110'), 0::numeric, 0::numeric, (select gl.bal from gl where gl.code = '1110') >= 0
  union all
  select 'البنك غير سالب', (select gl.bal from gl where gl.code = '1120'), 0::numeric, 0::numeric, (select gl.bal from gl where gl.code = '1120') >= 0;
end $$;

-- Accounts list for pickers (statement, manual entry).
create or replace function public.list_accounts()
returns table(code text, name text, type text)
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  if not (public.has_permission('reports.view') or public.has_permission('accounting.view')) then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  return query select a.code, a.name, a.type from public.accounts a where a.is_active order by a.code;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.report_trial_balance_full(date, date)', 'public.report_account_statement(text[], date, date, uuid)',
    'public.report_daily_journal(date, date)', 'public.report_daily_summary(date, date)', 'public.report_balance_sheet(date)',
    'public.report_sales_detail(date, date)', 'public.report_sales_by_product(date, date)', 'public.report_sales_by_customer(date, date)',
    'public.report_purchases_detail(date, date)', 'public.report_purchases_by_supplier(date, date)', 'public.report_expenses(date, date)',
    'public.report_party_balances(text)', 'public.report_item_card(uuid, date, date)', 'public.report_stock_summary(date, date)',
    'public.report_partners(date)', 'public.report_reconciliation()', 'public.list_accounts()'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function private.party_name(uuid) from public, anon;
