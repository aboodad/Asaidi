-- 10 — Accounting completion: local date, party sub-ledger on journal lines, cash guard,
-- per-partner equity, corrected sale cancel, returns, reversals, manual entries,
-- transfers, opening balances, year-end close, offline-safe dates/idempotency.

-- ───────── Local business date (Yemen) ─────────
alter database postgres set timezone to 'Asia/Aden';

create or replace function private.today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Aden')::date $$;

-- Date of a business operation: defaults to today; may be up to 45 days back (offline sync), never future.
create or replace function private.op_date(p date) returns date
language plpgsql stable set search_path = '' as $$
declare t date := private.today(); d date := coalesce(p, private.today());
begin
  if d > t then raise exception 'لا يمكن التسجيل بتاريخ مستقبلي'; end if;
  if d < t - 45 then raise exception 'تاريخ العملية أقدم من 45 يومًا'; end if;
  return d;
end $$;

-- ───────── Chart of accounts additions ─────────
insert into public.accounts(code, name, type, is_active) values
  ('3150', 'جاري الشركاء', 'equity', true),
  ('4120', 'مردودات المبيعات', 'revenue', true),
  ('4190', 'إيرادات أخرى', 'revenue', true)
on conflict (code) do nothing;

-- ───────── Schema ─────────
alter table public.journal_lines add column if not exists party_id uuid;
create index if not exists journal_lines_account_party_idx on public.journal_lines(account_id, party_id);
create index if not exists journal_entries_date_idx on public.journal_entries(entry_date);

-- Backfill the party of existing receivable/payable lines.
alter table public.journal_lines disable trigger journal_lines_immutable;
update public.journal_lines l set party_id = x.pid
from (
  select e.id eid, coalesce(pi.supplier_id, si.customer_id, pay.party_id) pid
  from public.journal_entries e
  left join public.purchase_invoices pi on e.ref_type = 'purchase' and pi.id = e.ref_id
  left join public.sales_invoices si on e.ref_type = 'sale' and si.id = e.ref_id
  left join public.payments pay on e.ref_type = 'payment' and pay.id = e.ref_id
) x, public.accounts a
where l.entry_id = x.eid and a.id = l.account_id and a.code in ('1130', '2110') and x.pid is not null and l.party_id is null;
alter table public.journal_lines enable trigger journal_lines_immutable;

alter table public.partners add column if not exists created_at timestamptz not null default now();
create unique index if not exists partners_user_unique on public.partners(user_id) where user_id is not null;
revoke insert, update on public.partners from authenticated;
grant insert (name, share_pct, is_active, user_id), update (name, share_pct, is_active, user_id) on public.partners to authenticated;

alter table public.partner_transactions add column if not exists idempotency_key uuid unique;
alter table public.partner_transactions add column if not exists status text not null default 'posted' check (status in ('posted', 'reversed'));
alter table public.partner_transactions add column if not exists reversed_at timestamptz;
alter table public.partner_transactions add column if not exists reverse_reason text;

alter table public.payments add column if not exists status text not null default 'posted' check (status in ('posted', 'reversed'));
alter table public.payments add column if not exists reversed_at timestamptz;
alter table public.payments add column if not exists reverse_reason text;
alter table public.expenses add column if not exists status text not null default 'posted' check (status in ('posted', 'reversed'));
alter table public.expenses add column if not exists reversed_at timestamptz;
alter table public.expenses add column if not exists reverse_reason text;

alter table public.purchase_invoices add column if not exists status text not null default 'posted' check (status in ('posted', 'cancelled'));
alter table public.purchase_invoices add column if not exists cancelled_at timestamptz;
alter table public.purchase_invoices add column if not exists cancel_reason text;
alter table public.purchase_invoices add column if not exists returned_total numeric not null default 0;
alter table public.sales_invoices add column if not exists returned_total numeric not null default 0;

alter table public.sales_items add column if not exists returned_qty numeric not null default 0;
alter table public.sales_items drop constraint if exists sales_items_returned_check;
alter table public.sales_items add constraint sales_items_returned_check check (returned_qty >= 0 and returned_qty <= qty);
alter table public.purchase_items add column if not exists returned_qty numeric not null default 0;
alter table public.purchase_items drop constraint if exists purchase_items_returned_check;
alter table public.purchase_items add constraint purchase_items_returned_check check (returned_qty >= 0 and returned_qty <= qty);

alter table public.stock_movements drop constraint if exists stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check
  check (kind in ('purchase', 'sale', 'sale_return', 'purchase_return', 'adjustment'));

create table if not exists public.sales_returns (
  id uuid primary key default gen_random_uuid(),
  return_no text not null unique,
  return_date date not null,
  invoice_id uuid not null references public.sales_invoices(id),
  customer_id uuid references public.customers(id),
  total numeric not null default 0,
  refund numeric not null default 0,
  method text not null check (method in ('cash', 'bank')),
  reason text not null,
  entry_id uuid references public.journal_entries(id),
  idempotency_key uuid unique,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.sales_return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references public.sales_returns(id),
  sale_item_id uuid not null references public.sales_items(id),
  product_id uuid not null references public.products(id),
  qty numeric not null check (qty > 0),
  unit_price numeric not null,
  unit_cost numeric not null
);
create table if not exists public.purchase_returns (
  id uuid primary key default gen_random_uuid(),
  return_no text not null unique,
  return_date date not null,
  invoice_id uuid not null references public.purchase_invoices(id),
  supplier_id uuid not null references public.suppliers(id),
  total numeric not null default 0,
  refund numeric not null default 0,
  method text not null check (method in ('cash', 'bank')),
  reason text not null,
  entry_id uuid references public.journal_entries(id),
  idempotency_key uuid unique,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.purchase_return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references public.purchase_returns(id),
  purchase_item_id uuid not null references public.purchase_items(id),
  product_id uuid not null references public.products(id),
  qty numeric not null check (qty > 0),
  unit_cost numeric not null
);
create table if not exists public.year_closings (
  year int primary key,
  net_profit numeric not null,
  entry_ids uuid[] not null default '{}',
  closed_by uuid default auth.uid(),
  closed_at timestamptz not null default now()
);
create table if not exists private.idempotency (
  key uuid primary key,
  fn text not null,
  result uuid,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['sales_returns', 'sales_return_items', 'purchase_returns', 'purchase_return_items', 'year_closings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy sales_returns_sel on public.sales_returns for select using ((select public.has_permission('sales.view')));
create policy sales_return_items_sel on public.sales_return_items for select using ((select public.has_permission('sales.view')));
create policy purchase_returns_sel on public.purchase_returns for select using ((select public.has_permission('purchases.view')));
create policy purchase_return_items_sel on public.purchase_return_items for select using ((select public.has_permission('purchases.view')));
create policy year_closings_sel on public.year_closings for select using ((select public.has_permission('accounting.view')) or (select public.has_permission('partners.view')));
create trigger audit_sales_returns after insert or update or delete on public.sales_returns for each row execute function private.audit();
create trigger audit_purchase_returns after insert or update or delete on public.purchase_returns for each row execute function private.audit();

-- ───────── New permissions ─────────
insert into public.permissions(key, name_ar) values
  ('accounting.journal', 'القيود اليدوية والأرصدة الافتتاحية وعكس السندات'),
  ('purchases.cancel', 'إلغاء ومرتجع المشتريات')
on conflict (key) do nothing;
insert into public.role_permissions(role_key, permission_key)
select r, p from unnest(array['sysadmin', 'partner', 'accountant']) r, unnest(array['accounting.journal', 'purchases.cancel']) p
on conflict do nothing;

-- ───────── Principal partner: the first registered partner has every permission ─────────
create or replace function private.principal_user() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.user_id from public.partners p
  where p.user_id is not null
  order by p.created_at, p.id limit 1
$$;

create or replace function private.is_principal() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
     and auth.uid() = private.principal_user()
     and exists (select 1 from public.partners where user_id = auth.uid() and is_active)
     and exists (select 1 from public.profiles where id = auth.uid() and active)
$$;

create or replace function public.has_permission(p text) returns boolean
language sql stable security definer set search_path = 'public' as $$
  select exists (
    select 1 from public.profiles pr
    join public.role_permissions rp on rp.role_key = pr.role_key
    where pr.id = auth.uid() and pr.active and rp.permission_key = p)
  or private.is_principal();
$$;

create or replace function public.my_permissions() returns text[]
language sql stable security definer set search_path = 'public' as $$
  select case when private.is_principal()
    then (select coalesce(array_agg(key), '{}') from public.permissions)
    else (select coalesce(array_agg(rp.permission_key), '{}')
          from public.profiles pr join public.role_permissions rp on rp.role_key = pr.role_key
          where pr.id = auth.uid() and pr.active) end;
$$;

-- Linking a user to a partner record decides who is principal: system managers only.
create or replace function private.guard_partner_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if (tg_op = 'INSERT' and new.user_id is not null) or (tg_op = 'UPDATE' and new.user_id is distinct from old.user_id) then
    if not public.has_permission('system.manage') then
      raise exception 'ربط الشريك بحساب مستخدم من صلاحية مدير النظام فقط' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_partner_link on public.partners;
create trigger guard_partner_link before insert or update on public.partners for each row execute function private.guard_partner_link();

-- ───────── Journal core ─────────
-- Accounts whose lines must name a party (customer, supplier or partner).
create or replace function private.party_required(p_code text) returns boolean
language sql immutable set search_path = '' as $$ select p_code in ('1130', '2110', '3110', '3120', '3150') $$;

create or replace function private.post_journal(p_date date, p_memo text, p_ref_type text, p_ref_id uuid, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; l jsonb; v_acc uuid; v_d numeric; v_c numeric; v_p uuid; v_n int := 0;
begin
  perform private.assert_period_open(p_date);
  insert into public.journal_entries(entry_no, entry_date, memo, ref_type, ref_id)
  values (private.next_doc_no('JV'), p_date, p_memo, p_ref_type, coalesce(p_ref_id, gen_random_uuid())) returning id into v_id;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_d := round(coalesce((l->>'d')::numeric, 0), 2);
    v_c := round(coalesce((l->>'c')::numeric, 0), 2);
    continue when v_d = 0 and v_c = 0;
    if v_d < 0 or v_c < 0 then raise exception 'مبلغ سالب في القيد'; end if;
    select id into v_acc from public.accounts where code = l->>'a';
    if v_acc is null then raise exception 'حساب غير معروف %', l->>'a'; end if;
    v_p := nullif(l->>'p', '')::uuid;
    if private.party_required(l->>'a') and v_p is null then raise exception 'الحساب % يتطلب تحديد الطرف', l->>'a'; end if;
    insert into public.journal_lines(entry_id, account_id, debit, credit, party_id) values (v_id, v_acc, v_d, v_c, v_p);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'القيد بلا مبالغ'; end if;
  return v_id;
end $$;

create or replace function private.reverse_entry(p_entry uuid, p_memo text) returns uuid
language plpgsql security definer set search_path = 'public', 'private' as $$
declare e public.journal_entries; v_new uuid; d date := private.today();
begin
  select * into e from public.journal_entries where id = p_entry for update;
  if not found or e.status <> 'posted' then raise exception 'القيد غير موجود أو معكوس مسبقًا'; end if;
  perform private.assert_period_open(d);
  insert into public.journal_entries(entry_no, entry_date, memo, ref_type, ref_id)
  values (private.next_doc_no('JV'), d, p_memo, e.ref_type, e.ref_id) returning id into v_new;
  insert into public.journal_lines(entry_id, account_id, debit, credit, party_id)
  select v_new, account_id, credit, debit, party_id from public.journal_lines where entry_id = p_entry;
  update public.journal_entries set status = 'reversed', reversed_by = v_new where id = p_entry;
  return v_new;
end $$;

-- Cash and bank may never go below zero (checked at commit, serialized per account).
create or replace function private.check_cash_non_negative() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_code text; v_bal numeric;
begin
  if new.credit <= 0 then return null; end if;
  select code into v_code from public.accounts where id = new.account_id;
  if v_code not in ('1110', '1120') then return null; end if;
  perform pg_advisory_xact_lock(hashtext('cash:' || v_code));
  select coalesce(sum(debit - credit), 0) into v_bal from public.journal_lines where account_id = new.account_id;
  if v_bal < 0 then
    raise exception 'الرصيد غير كافٍ في %: الرصيد بعد العملية سيكون %',
      case v_code when '1110' then 'الصندوق' else 'البنك' end, v_bal;
  end if;
  return null;
end $$;
drop trigger if exists cash_non_negative on public.journal_lines;
create constraint trigger cash_non_negative after insert on public.journal_lines
  deferrable initially deferred for each row execute function private.check_cash_non_negative();

-- ───────── Stock valuation helpers (weighted average) ─────────
-- Adds stock at a unit cost and re-weights the average. Returns the value added.
create or replace function private.stock_in(p_product uuid, p_qty numeric, p_cost numeric, p_kind text, p_ref_type text, p_ref_id uuid, p_note text)
returns numeric language plpgsql security definer set search_path = 'public' as $$
declare v_oh numeric; v_ac numeric;
begin
  select qty_on_hand into v_oh from public.products where id = p_product for update;
  if not found then raise exception 'منتج غير موجود'; end if;
  select avg_cost into v_ac from public.product_costs where product_id = p_product for update;
  update public.product_costs
    set avg_cost = round(case when v_oh + p_qty <= 0 then p_cost else (v_oh * v_ac + p_qty * p_cost) / (v_oh + p_qty) end, 4)
    where product_id = p_product;
  insert into public.stock_movements(product_id, kind, qty, ref_type, ref_id, note) values (p_product, p_kind, p_qty, p_ref_type, p_ref_id, p_note);
  return round(p_qty * p_cost, 2);
end $$;

-- Removes stock that is returned to the supplier at its purchase cost.
-- Returns the value taken out of inventory; any difference to qty*cost is an inventory variance.
create or replace function private.stock_out_at_cost(p_product uuid, p_qty numeric, p_cost numeric, p_ref_type text, p_ref_id uuid, p_note text)
returns numeric language plpgsql security definer set search_path = 'public' as $$
declare v_oh numeric; v_ac numeric; v_old numeric; v_rem numeric; v_new numeric;
begin
  select qty_on_hand into v_oh from public.products where id = p_product for update;
  if not found then raise exception 'منتج غير موجود'; end if;
  if v_oh < p_qty then raise exception 'الكمية المتاحة (%) لا تكفي للإرجاع', v_oh; end if;
  select avg_cost into v_ac from public.product_costs where product_id = p_product for update;
  v_old := v_oh * v_ac; v_rem := v_oh - p_qty;
  if v_rem > 0 and v_old - p_qty * p_cost >= 0 then
    v_new := round((v_old - p_qty * p_cost) / v_rem, 4);
    update public.product_costs set avg_cost = v_new where product_id = p_product;
  elsif v_rem > 0 then
    v_new := 0;
    update public.product_costs set avg_cost = 0 where product_id = p_product;
  else
    v_new := v_ac;
  end if;
  insert into public.stock_movements(product_id, kind, qty, ref_type, ref_id, note) values (p_product, 'purchase_return', -p_qty, p_ref_type, p_ref_id, p_note);
  if v_rem > 0 and v_new > 0 then return round(p_qty * p_cost, 2); end if;
  return round(v_old - v_rem * v_new, 2);
end $$;

-- ───────── Sales ─────────
drop function if exists public.create_sale(uuid, jsonb, numeric, numeric, text, text, uuid);
create or replace function public.create_sale(p_customer uuid, p_items jsonb, p_discount numeric default 0, p_paid numeric default null,
  p_method text default 'cash', p_note text default null, p_idem uuid default null, p_date date default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare
  v_id uuid; v_no text; it jsonb; p public.products; v_qty numeric; v_sub numeric := 0; v_total numeric;
  v_cogs numeric := 0; v_cost numeric; v_item uuid; v_paid numeric; v_max numeric; v_entry uuid; d date;
begin
  perform private.require('sales.create');
  perform private.rate_limit('create_sale', 40, 60);
  if p_idem is not null then
    select id into v_id from public.sales_invoices where idempotency_key = p_idem;
    if found then return v_id; end if;
  end if;
  d := private.op_date(p_date);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'الفاتورة فارغة'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'عدد البنود كبير جدًا'; end if;
  if p_method not in ('cash', 'bank') then raise exception 'طريقة دفع غير صحيحة'; end if;
  if p_customer is not null and not exists (select 1 from public.customers where id = p_customer) then raise exception 'عميل غير موجود'; end if;
  v_no := private.next_doc_no('S');
  insert into public.sales_invoices(invoice_no, invoice_date, customer_id, payment_method, note, idempotency_key)
  values (v_no, d, p_customer, p_method, p_note, p_idem) returning id into v_id;
  for it in select value from jsonb_array_elements(p_items) loop
    v_qty := (it->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'كمية غير صحيحة'; end if;
    select * into p from public.products where id = (it->>'product_id')::uuid and is_active for update;
    if not found then raise exception 'منتج غير موجود أو موقوف'; end if;
    if p.qty_on_hand < v_qty then raise exception 'الكمية غير كافية للمنتج: % (المتاح %)', p.name, p.qty_on_hand; end if;
    insert into public.sales_items(invoice_id, product_id, qty, unit_price, line_total)
    values (v_id, p.id, v_qty, p.sale_price, round(v_qty * p.sale_price, 2)) returning id into v_item;
    v_sub := v_sub + round(v_qty * p.sale_price, 2);
    insert into public.stock_movements(product_id, kind, qty, ref_type, ref_id) values (p.id, 'sale', -v_qty, 'sale', v_id);
    select avg_cost into v_cost from public.product_costs where product_id = p.id;
    insert into public.sale_item_costs(item_id, unit_cost) values (v_item, v_cost);
    v_cogs := v_cogs + round(v_qty * v_cost, 2);
  end loop;
  p_discount := coalesce(p_discount, 0);
  if p_discount < 0 or p_discount > v_sub then raise exception 'خصم غير صحيح'; end if;
  select max_discount_pct into v_max from public.settings;
  if p_discount > v_sub * v_max / 100 and not public.has_permission('sales.discount') then
    raise exception 'الخصم يتجاوز الحد المسموح (% %%)', v_max;
  end if;
  v_total := v_sub - p_discount;
  v_paid := coalesce(p_paid, v_total);
  if v_paid < 0 or v_paid > v_total then raise exception 'مبلغ مدفوع غير صحيح'; end if;
  if v_total - v_paid > 0 and p_customer is null then raise exception 'البيع الآجل يتطلب تحديد عميل'; end if;
  update public.sales_invoices set subtotal = v_sub, discount = p_discount, total = v_total, paid = v_paid where id = v_id;
  v_entry := private.post_journal(d, 'فاتورة بيع ' || v_no, 'sale', v_id, jsonb_build_array(
    jsonb_build_object('a', private.method_account(p_method), 'd', v_paid),
    jsonb_build_object('a', '1130', 'd', v_total - v_paid, 'p', p_customer),
    jsonb_build_object('a', '4110', 'c', v_total),
    jsonb_build_object('a', '5110', 'd', v_cogs),
    jsonb_build_object('a', '1140', 'c', v_cogs)));
  update public.sales_invoices set entry_id = v_entry where id = v_id;
  if v_total - v_paid > 0 then
    update public.customers set balance = balance + (v_total - v_paid) where id = p_customer;
  end if;
  return v_id;
end $$;

-- Full cancel: returns every item at its original cost (re-weighting the average) and reverses the entry.
create or replace function public.cancel_sale(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
declare s public.sales_invoices; r record;
begin
  perform private.require('sales.cancel');
  perform private.rate_limit('cancel_sale', 20, 60);
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب الإلغاء مطلوب'; end if;
  select * into s from public.sales_invoices where id = p_id for update;
  if not found then raise exception 'الفاتورة غير موجودة'; end if;
  if s.status <> 'posted' then raise exception 'الفاتورة ملغاة مسبقًا'; end if;
  if s.returned_total > 0 then raise exception 'للفاتورة مرتجعات سابقة؛ استخدم مرتجع المبيعات لبقية الأصناف'; end if;
  for r in select i.product_id, i.qty, c.unit_cost from public.sales_items i join public.sale_item_costs c on c.item_id = i.id where i.invoice_id = p_id loop
    perform private.stock_in(r.product_id, r.qty, r.unit_cost, 'sale_return', 'sale_cancel', p_id, p_reason);
  end loop;
  perform private.reverse_entry(s.entry_id, 'إلغاء فاتورة ' || s.invoice_no);
  if s.total - s.paid > 0 then
    update public.customers set balance = balance - (s.total - s.paid) where id = s.customer_id;
  end if;
  update public.sales_invoices set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason where id = p_id;
end $$;

-- Partial sales return. p_items: [{item_id, qty}]. p_refund defaults to the full value.
create or replace function public.create_sales_return(p_invoice uuid, p_items jsonb, p_refund numeric default null, p_method text default 'cash',
  p_reason text default null, p_date date default null, p_idem uuid default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare s public.sales_invoices; v_id uuid; v_no text; x jsonb; it record; q numeric; ratio numeric;
  v_val numeric; v_total numeric := 0; v_cost numeric := 0; v_refund numeric; v_entry uuid; d date;
begin
  perform private.require('sales.cancel');
  perform private.rate_limit('sales_return', 30, 60);
  if p_idem is not null then
    select id into v_id from public.sales_returns where idempotency_key = p_idem;
    if found then return v_id; end if;
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب الإرجاع مطلوب'; end if;
  if p_method not in ('cash', 'bank') then raise exception 'طريقة دفع غير صحيحة'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'لا أصناف للإرجاع'; end if;
  select * into s from public.sales_invoices where id = p_invoice for update;
  if not found or s.status <> 'posted' then raise exception 'الفاتورة غير موجودة أو ملغاة'; end if;
  d := private.op_date(p_date);
  if d < s.invoice_date then raise exception 'تاريخ المرتجع قبل تاريخ الفاتورة'; end if;
  ratio := case when s.subtotal > 0 then s.total / s.subtotal else 1 end;
  v_no := private.next_doc_no('SR');
  insert into public.sales_returns(return_no, return_date, invoice_id, customer_id, method, reason, idempotency_key)
  values (v_no, d, p_invoice, s.customer_id, p_method, p_reason, p_idem) returning id into v_id;
  for x in select value from jsonb_array_elements(p_items) loop
    q := (x->>'qty')::numeric;
    continue when q is null or q = 0;
    select i.*, c.unit_cost into it from public.sales_items i join public.sale_item_costs c on c.item_id = i.id
      where i.id = (x->>'item_id')::uuid and i.invoice_id = p_invoice for update of i;
    if not found then raise exception 'بند غير موجود في الفاتورة'; end if;
    if q < 0 or q > it.qty - it.returned_qty then raise exception 'كمية الإرجاع أكبر من المتبقي (%)', it.qty - it.returned_qty; end if;
    v_val := round(q * it.unit_price * ratio, 2);
    v_cost := v_cost + private.stock_in(it.product_id, q, it.unit_cost, 'sale_return', 'sale_return', v_id, p_reason);
    insert into public.sales_return_items(return_id, sale_item_id, product_id, qty, unit_price, unit_cost)
    values (v_id, it.id, it.product_id, q, it.unit_price, it.unit_cost);
    update public.sales_items set returned_qty = returned_qty + q where id = it.id;
    v_total := v_total + v_val;
  end loop;
  if v_total <= 0 then raise exception 'لا أصناف للإرجاع'; end if;
  v_refund := coalesce(p_refund, v_total);
  if v_refund < 0 or v_refund > v_total then raise exception 'المبلغ المردود غير صحيح'; end if;
  if v_total - v_refund > 0 and s.customer_id is null then raise exception 'مرتجع فاتورة نقدية يتطلب رد المبلغ كاملًا'; end if;
  update public.sales_returns set total = v_total, refund = v_refund where id = v_id;
  v_entry := private.post_journal(d, 'مرتجع مبيعات ' || v_no || ' للفاتورة ' || s.invoice_no, 'sale_return', v_id, jsonb_build_array(
    jsonb_build_object('a', '4120', 'd', v_total),
    jsonb_build_object('a', private.method_account(p_method), 'c', v_refund),
    jsonb_build_object('a', '1130', 'c', v_total - v_refund, 'p', s.customer_id),
    jsonb_build_object('a', '1140', 'd', v_cost),
    jsonb_build_object('a', '5110', 'c', v_cost)));
  update public.sales_returns set entry_id = v_entry where id = v_id;
  update public.sales_invoices set returned_total = returned_total + v_total where id = p_invoice;
  if v_total - v_refund > 0 then
    update public.customers set balance = balance - (v_total - v_refund) where id = s.customer_id;
  end if;
  return v_id;
end $$;

-- ───────── Purchases ─────────
drop function if exists public.create_purchase(uuid, jsonb, numeric, text, text, text, uuid);
create or replace function public.create_purchase(p_supplier uuid, p_items jsonb, p_paid numeric default 0, p_method text default 'cash',
  p_supplier_ref text default null, p_note text default null, p_idem uuid default null, p_date date default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; v_no text; it jsonb; v_pid uuid; v_qty numeric; v_cost numeric; v_total numeric := 0; v_entry uuid; d date;
begin
  perform private.require('purchases.create');
  perform private.rate_limit('create_purchase', 30, 60);
  if p_idem is not null then
    select id into v_id from public.purchase_invoices where idempotency_key = p_idem;
    if found then return v_id; end if;
  end if;
  d := private.op_date(p_date);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'الفاتورة فارغة'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'عدد البنود كبير جدًا'; end if;
  if p_method not in ('cash', 'bank') then raise exception 'طريقة دفع غير صحيحة'; end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and is_active) then raise exception 'مورد غير صحيح'; end if;
  v_no := private.next_doc_no('P');
  insert into public.purchase_invoices(invoice_no, invoice_date, supplier_id, supplier_ref, payment_method, note, idempotency_key)
  values (v_no, d, p_supplier, p_supplier_ref, p_method, p_note, p_idem) returning id into v_id;
  for it in select value from jsonb_array_elements(p_items) loop
    v_pid := (it->>'product_id')::uuid; v_qty := (it->>'qty')::numeric; v_cost := (it->>'unit_cost')::numeric;
    if v_qty is null or v_qty <= 0 or v_cost is null or v_cost < 0 then raise exception 'بيانات بند غير صحيحة'; end if;
    insert into public.purchase_items(invoice_id, product_id, qty, unit_cost) values (v_id, v_pid, v_qty, v_cost);
    v_total := v_total + private.stock_in(v_pid, v_qty, v_cost, 'purchase', 'purchase', v_id, null);
    update public.product_costs set last_cost = v_cost where product_id = v_pid;
  end loop;
  p_paid := coalesce(p_paid, 0);
  if p_paid < 0 or p_paid > v_total then raise exception 'مبلغ مدفوع غير صحيح'; end if;
  update public.purchase_invoices set total = v_total, paid = p_paid where id = v_id;
  v_entry := private.post_journal(d, 'فاتورة شراء ' || v_no, 'purchase', v_id, jsonb_build_array(
    jsonb_build_object('a', '1140', 'd', v_total),
    jsonb_build_object('a', private.method_account(p_method), 'c', p_paid),
    jsonb_build_object('a', '2110', 'c', v_total - p_paid, 'p', p_supplier)));
  update public.purchase_invoices set entry_id = v_entry where id = v_id;
  if v_total - p_paid > 0 then
    update public.suppliers set balance = balance + (v_total - p_paid) where id = p_supplier;
  end if;
  return v_id;
end $$;

-- Purchase return. p_items: [{item_id, qty}]. p_refund = cash/bank received back (default 0: reduces the debt).
create or replace function public.create_purchase_return(p_invoice uuid, p_items jsonb, p_refund numeric default 0, p_method text default 'cash',
  p_reason text default null, p_date date default null, p_idem uuid default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare pi public.purchase_invoices; v_id uuid; v_no text; x jsonb; it public.purchase_items; q numeric;
  v_total numeric := 0; v_inv numeric := 0; v_refund numeric; v_entry uuid; d date;
begin
  perform private.require('purchases.cancel');
  perform private.rate_limit('purchase_return', 30, 60);
  if p_idem is not null then
    select id into v_id from public.purchase_returns where idempotency_key = p_idem;
    if found then return v_id; end if;
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب الإرجاع مطلوب'; end if;
  if p_method not in ('cash', 'bank') then raise exception 'طريقة دفع غير صحيحة'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'لا أصناف للإرجاع'; end if;
  select * into pi from public.purchase_invoices where id = p_invoice for update;
  if not found or pi.status <> 'posted' then raise exception 'الفاتورة غير موجودة أو ملغاة'; end if;
  d := private.op_date(p_date);
  if d < pi.invoice_date then raise exception 'تاريخ المرتجع قبل تاريخ الفاتورة'; end if;
  v_no := private.next_doc_no('PR');
  insert into public.purchase_returns(return_no, return_date, invoice_id, supplier_id, method, reason, idempotency_key)
  values (v_no, d, p_invoice, pi.supplier_id, p_method, p_reason, p_idem) returning id into v_id;
  for x in select value from jsonb_array_elements(p_items) loop
    q := (x->>'qty')::numeric;
    continue when q is null or q = 0;
    select * into it from public.purchase_items where id = (x->>'item_id')::uuid and invoice_id = p_invoice for update;
    if not found then raise exception 'بند غير موجود في الفاتورة'; end if;
    if q < 0 or q > it.qty - it.returned_qty then raise exception 'كمية الإرجاع أكبر من المتبقي (%)', it.qty - it.returned_qty; end if;
    v_inv := v_inv + private.stock_out_at_cost(it.product_id, q, it.unit_cost, 'purchase_return', v_id, p_reason);
    insert into public.purchase_return_items(return_id, purchase_item_id, product_id, qty, unit_cost) values (v_id, it.id, it.product_id, q, it.unit_cost);
    update public.purchase_items set returned_qty = returned_qty + q where id = it.id;
    v_total := v_total + round(q * it.unit_cost, 2);
  end loop;
  if v_total <= 0 and v_inv <= 0 then raise exception 'لا أصناف للإرجاع'; end if;
  v_refund := coalesce(p_refund, 0);
  if v_refund < 0 or v_refund > v_total then raise exception 'المبلغ المسترد غير صحيح'; end if;
  update public.purchase_returns set total = v_total, refund = v_refund where id = v_id;
  v_entry := private.post_journal(d, 'مرتجع مشتريات ' || v_no || ' للفاتورة ' || pi.invoice_no, 'purchase_return', v_id, jsonb_build_array(
    jsonb_build_object('a', private.method_account(p_method), 'd', v_refund),
    jsonb_build_object('a', '2110', 'd', v_total - v_refund, 'p', pi.supplier_id),
    jsonb_build_object('a', '1140', 'c', v_inv),
    jsonb_build_object('a', '5130', 'c', greatest(v_total - v_inv, 0), 'd', greatest(v_inv - v_total, 0))));
  update public.purchase_returns set entry_id = v_entry where id = v_id;
  update public.purchase_invoices set returned_total = returned_total + v_total where id = p_invoice;
  if v_total - v_refund <> 0 then
    update public.suppliers set balance = balance - (v_total - v_refund) where id = pi.supplier_id;
  end if;
  return v_id;
end $$;

-- Cancel a purchase entered by mistake: all stock goes back out, the paid part comes back to cash/bank.
create or replace function public.cancel_purchase(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
declare pi public.purchase_invoices; r public.purchase_items; v_inv numeric := 0; v_entry uuid;
begin
  perform private.require('purchases.cancel');
  perform private.rate_limit('cancel_purchase', 20, 60);
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب الإلغاء مطلوب'; end if;
  select * into pi from public.purchase_invoices where id = p_id for update;
  if not found then raise exception 'الفاتورة غير موجودة'; end if;
  if pi.status <> 'posted' then raise exception 'الفاتورة ملغاة مسبقًا'; end if;
  if pi.returned_total > 0 then raise exception 'للفاتورة مرتجعات سابقة؛ استخدم مرتجع المشتريات لبقية الأصناف'; end if;
  for r in select * from public.purchase_items where invoice_id = p_id loop
    v_inv := v_inv + private.stock_out_at_cost(r.product_id, r.qty, r.unit_cost, 'purchase_cancel', p_id, p_reason);
  end loop;
  v_entry := private.post_journal(private.today(), 'إلغاء فاتورة شراء ' || pi.invoice_no, 'purchase', p_id, jsonb_build_array(
    jsonb_build_object('a', private.method_account(pi.payment_method), 'd', pi.paid),
    jsonb_build_object('a', '2110', 'd', pi.total - pi.paid, 'p', pi.supplier_id),
    jsonb_build_object('a', '1140', 'c', v_inv),
    jsonb_build_object('a', '5130', 'c', greatest(pi.total - v_inv, 0), 'd', greatest(v_inv - pi.total, 0))));
  update public.journal_entries set status = 'reversed', reversed_by = v_entry where id = pi.entry_id;
  if pi.total - pi.paid > 0 then
    update public.suppliers set balance = balance - (pi.total - pi.paid) where id = pi.supplier_id;
  end if;
  update public.purchase_invoices set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason where id = p_id;
end $$;

-- ───────── Payments, expenses, partners ─────────
drop function if exists public.record_payment(text, uuid, numeric, text, text, uuid);
create or replace function public.record_payment(p_type text, p_party uuid, p_amount numeric, p_method text default 'cash',
  p_note text default null, p_idem uuid default null, p_date date default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; v_bal numeric; v_entry uuid; v_cash text := private.method_account(p_method); d date;
begin
  perform private.require('payments.create');
  perform private.rate_limit('record_payment', 30, 60);
  if p_idem is not null then
    select id into v_id from public.payments where idempotency_key = p_idem;
    if found then return v_id; end if;
  end if;
  d := private.op_date(p_date);
  if v_cash is null then raise exception 'طريقة دفع غير صحيحة'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'المبلغ غير صحيح'; end if;
  insert into public.payments(party_type, party_id, amount, method, payment_date, note, idempotency_key)
  values (p_type, p_party, p_amount, p_method, d, p_note, p_idem) returning id into v_id;
  if p_type = 'customer' then
    select balance into v_bal from public.customers where id = p_party for update;
    if not found then raise exception 'عميل غير موجود'; end if;
    if p_amount > v_bal then raise exception 'المبلغ أكبر من الرصيد المستحق (%)', v_bal; end if;
    v_entry := private.post_journal(d, coalesce(p_note, 'تحصيل من عميل'), 'payment', v_id, jsonb_build_array(
      jsonb_build_object('a', v_cash, 'd', p_amount), jsonb_build_object('a', '1130', 'c', p_amount, 'p', p_party)));
    update public.customers set balance = balance - p_amount where id = p_party;
  elsif p_type = 'supplier' then
    select balance into v_bal from public.suppliers where id = p_party for update;
    if not found then raise exception 'مورد غير موجود'; end if;
    if p_amount > v_bal then raise exception 'المبلغ أكبر من الرصيد المستحق (%)', v_bal; end if;
    v_entry := private.post_journal(d, coalesce(p_note, 'سداد لمورد'), 'payment', v_id, jsonb_build_array(
      jsonb_build_object('a', '2110', 'd', p_amount, 'p', p_party), jsonb_build_object('a', v_cash, 'c', p_amount)));
    update public.suppliers set balance = balance - p_amount where id = p_party;
  else
    raise exception 'نوع الطرف غير صحيح';
  end if;
  update public.payments set entry_id = v_entry where id = v_id;
  return v_id;
end $$;

create or replace function public.reverse_payment(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
declare r public.payments;
begin
  perform private.require('accounting.journal');
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب الإلغاء مطلوب'; end if;
  select * into r from public.payments where id = p_id for update;
  if not found or r.status <> 'posted' then raise exception 'السند غير موجود أو ملغى'; end if;
  perform private.reverse_entry(r.entry_id, 'إلغاء سند: ' || p_reason);
  if r.party_type = 'customer' then update public.customers set balance = balance + r.amount where id = r.party_id;
  else update public.suppliers set balance = balance + r.amount where id = r.party_id; end if;
  update public.payments set status = 'reversed', reversed_at = now(), reverse_reason = p_reason where id = p_id;
end $$;

create or replace function public.record_expense(p_account text, p_amount numeric, p_method text default 'cash', p_note text default null,
  p_date date default null, p_idem uuid default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; v_acc uuid; v_entry uuid; v_cash text := private.method_account(p_method); d date;
begin
  perform private.require('expenses.create');
  perform private.rate_limit('record_expense', 30, 60);
  if p_idem is not null then
    select id into v_id from public.expenses where idempotency_key = p_idem;
    if found then return v_id; end if;
  end if;
  d := private.op_date(p_date);
  if v_cash is null then raise exception 'طريقة دفع غير صحيحة'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'المبلغ غير صحيح'; end if;
  select id into v_acc from public.accounts where code = p_account and type = 'expense' and code like '52%' and is_active;
  if v_acc is null then raise exception 'حساب مصروف غير صحيح'; end if;
  insert into public.expenses(expense_date, account_id, amount, method, note, idempotency_key)
  values (d, v_acc, p_amount, p_method, p_note, p_idem) returning id into v_id;
  v_entry := private.post_journal(d, coalesce(p_note, 'مصروف'), 'expense', v_id, jsonb_build_array(
    jsonb_build_object('a', p_account, 'd', p_amount), jsonb_build_object('a', v_cash, 'c', p_amount)));
  update public.expenses set entry_id = v_entry where id = v_id;
  return v_id;
end $$;

create or replace function public.reverse_expense(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
declare r public.expenses;
begin
  perform private.require('accounting.journal');
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب الإلغاء مطلوب'; end if;
  select * into r from public.expenses where id = p_id for update;
  if not found or r.status <> 'posted' then raise exception 'المصروف غير موجود أو ملغى'; end if;
  perform private.reverse_entry(r.entry_id, 'إلغاء مصروف: ' || p_reason);
  update public.expenses set status = 'reversed', reversed_at = now(), reverse_reason = p_reason where id = p_id;
end $$;

drop function if exists public.record_partner_txn(uuid, text, numeric, text, text);
create or replace function public.record_partner_txn(p_partner uuid, p_kind text, p_amount numeric, p_method text default 'cash',
  p_note text default null, p_idem uuid default null, p_date date default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; v_entry uuid; v_cash text := private.method_account(p_method); d date;
begin
  perform private.require('partners.manage');
  perform private.rate_limit('partner_txn', 20, 60);
  if p_idem is not null then
    select id into v_id from public.partner_transactions where idempotency_key = p_idem;
    if found then return v_id; end if;
  end if;
  d := private.op_date(p_date);
  if v_cash is null then raise exception 'طريقة دفع غير صحيحة'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'المبلغ غير صحيح'; end if;
  if not exists (select 1 from public.partners where id = p_partner and is_active) then raise exception 'شريك غير صحيح'; end if;
  insert into public.partner_transactions(partner_id, kind, amount, method, txn_date, note, idempotency_key)
  values (p_partner, p_kind, p_amount, p_method, d, p_note, p_idem) returning id into v_id;
  if p_kind = 'capital' then
    v_entry := private.post_journal(d, coalesce(p_note, 'إيداع رأس مال شريك'), 'partner', v_id, jsonb_build_array(
      jsonb_build_object('a', v_cash, 'd', p_amount), jsonb_build_object('a', '3110', 'c', p_amount, 'p', p_partner)));
  elsif p_kind = 'withdrawal' then
    v_entry := private.post_journal(d, coalesce(p_note, 'مسحوبات شريك'), 'partner', v_id, jsonb_build_array(
      jsonb_build_object('a', '3120', 'd', p_amount, 'p', p_partner), jsonb_build_object('a', v_cash, 'c', p_amount)));
  else
    raise exception 'نوع الحركة غير صحيح';
  end if;
  update public.partner_transactions set entry_id = v_entry where id = v_id;
  return v_id;
end $$;

create or replace function public.reverse_partner_txn(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
declare r public.partner_transactions;
begin
  perform private.require('partners.manage');
  perform private.require('accounting.journal');
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب الإلغاء مطلوب'; end if;
  select * into r from public.partner_transactions where id = p_id for update;
  if not found or r.status <> 'posted' then raise exception 'الحركة غير موجودة أو ملغاة'; end if;
  perform private.reverse_entry(r.entry_id, 'إلغاء حركة شريك: ' || p_reason);
  update public.partner_transactions set status = 'reversed', reversed_at = now(), reverse_reason = p_reason where id = p_id;
end $$;

-- ───────── Manual entries, transfers, opening balances ─────────
create or replace function private.idem_hit(p_key uuid) returns uuid
language sql stable security definer set search_path = '' as $$ select result from private.idempotency where key = p_key $$;

create or replace function public.create_manual_entry(p_date date, p_memo text, p_lines jsonb, p_idem uuid default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; l jsonb; v_code text; v_lines jsonb := '[]'; v_n int := 0;
begin
  perform private.require('accounting.journal');
  perform private.rate_limit('manual_entry', 30, 60);
  if p_idem is not null then v_id := private.idem_hit(p_idem); if v_id is not null then return v_id; end if; end if;
  if coalesce(trim(p_memo), '') = '' then raise exception 'البيان مطلوب'; end if;
  if p_date is null or p_date > private.today() then raise exception 'تاريخ غير صحيح'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then raise exception 'القيد يحتاج سطرين على الأقل'; end if;
  for l in select value from jsonb_array_elements(p_lines) loop
    v_code := l->>'a';
    if not exists (select 1 from public.accounts where code = v_code and is_active) then raise exception 'حساب غير صحيح %', v_code; end if;
    if v_code in ('1130', '2110', '1140', '3110', '3120', '3130') then
      raise exception 'الحساب % يُحرَّك من شاشته المخصصة (فواتير، سندات، جرد، شركاء)', v_code;
    end if;
    if v_code = '3150' and not exists (select 1 from public.partners where id = nullif(l->>'p', '')::uuid) then
      raise exception 'حساب جاري الشركاء يتطلب تحديد الشريك';
    end if;
    if coalesce((l->>'d')::numeric, 0) > 0 and coalesce((l->>'c')::numeric, 0) > 0 then raise exception 'السطر الواحد إما مدين أو دائن'; end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', v_code, 'd', coalesce((l->>'d')::numeric, 0), 'c', coalesce((l->>'c')::numeric, 0),
      'p', case when v_code = '3150' then l->>'p' end));
    v_n := v_n + 1;
  end loop;
  v_id := private.post_journal(p_date, p_memo, 'manual', null, v_lines);
  if p_idem is not null then insert into private.idempotency(key, fn, result) values (p_idem, 'manual', v_id); end if;
  return v_id;
end $$;

create or replace function public.transfer_funds(p_from text, p_to text, p_amount numeric, p_note text default null, p_date date default null, p_idem uuid default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; d date; a_from text := private.method_account(p_from); a_to text := private.method_account(p_to);
begin
  perform private.require('payments.create');
  perform private.rate_limit('transfer', 30, 60);
  if p_idem is not null then v_id := private.idem_hit(p_idem); if v_id is not null then return v_id; end if; end if;
  d := private.op_date(p_date);
  if a_from is null or a_to is null or a_from = a_to then raise exception 'اختر حسابين مختلفين'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'المبلغ غير صحيح'; end if;
  v_id := private.post_journal(d, coalesce(p_note, case when p_from = 'cash' then 'إيداع من الصندوق إلى البنك' else 'سحب من البنك إلى الصندوق' end),
    'transfer', null, jsonb_build_array(jsonb_build_object('a', a_to, 'd', p_amount), jsonb_build_object('a', a_from, 'c', p_amount)));
  if p_idem is not null then insert into private.idempotency(key, fn, result) values (p_idem, 'transfer', v_id); end if;
  return v_id;
end $$;

-- Opening balances against 3140 (cash, bank, a customer's debt, a supplier's credit).
create or replace function public.set_opening_balance(p_kind text, p_party uuid, p_amount numeric, p_note text default null, p_idem uuid default null)
returns uuid language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_id uuid; v_lines jsonb; v_memo text;
begin
  perform private.require('accounting.journal');
  if p_idem is not null then v_id := private.idem_hit(p_idem); if v_id is not null then return v_id; end if; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'المبلغ غير صحيح'; end if;
  if p_kind in ('cash', 'bank') then
    v_lines := jsonb_build_array(jsonb_build_object('a', private.method_account(p_kind), 'd', p_amount), jsonb_build_object('a', '3140', 'c', p_amount));
    v_memo := 'رصيد افتتاحي ' || case p_kind when 'cash' then 'الصندوق' else 'البنك' end;
  elsif p_kind = 'customer' then
    if not exists (select 1 from public.customers where id = p_party) then raise exception 'عميل غير موجود'; end if;
    v_lines := jsonb_build_array(jsonb_build_object('a', '1130', 'd', p_amount, 'p', p_party), jsonb_build_object('a', '3140', 'c', p_amount));
    v_memo := 'رصيد افتتاحي عميل';
    update public.customers set balance = balance + p_amount where id = p_party;
  elsif p_kind = 'supplier' then
    if not exists (select 1 from public.suppliers where id = p_party) then raise exception 'مورد غير موجود'; end if;
    v_lines := jsonb_build_array(jsonb_build_object('a', '3140', 'd', p_amount), jsonb_build_object('a', '2110', 'c', p_amount, 'p', p_party));
    v_memo := 'رصيد افتتاحي مورد';
    update public.suppliers set balance = balance + p_amount where id = p_party;
  else
    raise exception 'نوع غير صحيح';
  end if;
  v_id := private.post_journal(private.today(), coalesce(p_note, v_memo), 'opening_balance', null, v_lines);
  if p_idem is not null then insert into private.idempotency(key, fn, result) values (p_idem, 'opening', v_id); end if;
  return v_id;
end $$;

-- Reverses a manual entry, a transfer or an opening balance (documents use their own cancel).
create or replace function public.reverse_journal_entry(p_entry uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = 'public', 'private' as $$
declare e public.journal_entries; r record; v_new uuid;
begin
  perform private.require('accounting.journal');
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب العكس مطلوب'; end if;
  select * into e from public.journal_entries where id = p_entry;
  if not found then raise exception 'القيد غير موجود'; end if;
  if e.ref_type not in ('manual', 'transfer', 'opening_balance') then
    raise exception 'هذا القيد مرتبط بمستند؛ ألغِ المستند من شاشته';
  end if;
  v_new := private.reverse_entry(p_entry, 'عكس قيد ' || e.entry_no || ': ' || p_reason);
  for r in select a.code, l.debit, l.credit, l.party_id from public.journal_lines l join public.accounts a on a.id = l.account_id where l.entry_id = p_entry loop
    if r.code = '1130' then update public.customers set balance = balance - (r.debit - r.credit) where id = r.party_id; end if;
    if r.code = '2110' then update public.suppliers set balance = balance - (r.credit - r.debit) where id = r.party_id; end if;
  end loop;
  return v_new;
end $$;

-- ───────── Year-end close and profit distribution ─────────
create or replace function public.close_year(p_year int) returns jsonb
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_start date := make_date(p_year, 1, 1); v_end date := make_date(p_year, 12, 31);
  v_sum numeric; v_n int; v_lines jsonb := '[]'; v_net numeric := 0; r record; v_ids uuid[] := '{}'; v_e uuid;
  v_alloc numeric; v_left numeric; v_i int; v_eq numeric;
begin
  perform private.require('accounting.close');
  if p_year >= extract(year from private.today())::int then raise exception 'لا يمكن إقفال سنة لم تنتهِ بعد'; end if;
  if exists (select 1 from public.year_closings where year = p_year) then raise exception 'السنة % مقفلة مسبقًا', p_year; end if;
  if exists (select 1 from public.year_closings where year > p_year) then raise exception 'توجد سنة لاحقة مقفلة'; end if;
  select coalesce(sum(share_pct), 0), count(*) into v_sum, v_n from public.partners where is_active;
  if v_n = 0 or v_sum <> 100 then raise exception 'يجب تسجيل الشركاء النشطين ومجموع نسبهم 100%% (الحالي %)', v_sum; end if;

  -- 1) close revenue and expense accounts of the year into retained earnings
  for r in
    select a.code, sum(l.debit - l.credit) bal
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
    where a.type in ('revenue', 'expense') and e.entry_date between v_start and v_end and e.ref_type <> 'year_close'
    group by a.code having sum(l.debit - l.credit) <> 0
  loop
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', r.code, 'd', greatest(-r.bal, 0), 'c', greatest(r.bal, 0)));
    v_net := v_net - r.bal;
  end loop;
  if jsonb_array_length(v_lines) > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', '3130', 'c', greatest(v_net, 0), 'd', greatest(-v_net, 0)));
    v_e := private.post_journal(v_end, 'إقفال الإيرادات والمصروفات لسنة ' || p_year, 'year_close', null, v_lines);
    v_ids := v_ids || v_e;
  end if;

  -- 2) distribute the result to partners' current accounts by share
  if v_net <> 0 then
    v_lines := jsonb_build_array(jsonb_build_object('a', '3130', 'd', greatest(v_net, 0), 'c', greatest(-v_net, 0)));
    v_left := abs(v_net); v_i := 0;
    for r in select id, share_pct from public.partners where is_active order by created_at, id loop
      v_i := v_i + 1;
      v_alloc := case when v_i = v_n then v_left else round(abs(v_net) * r.share_pct / 100, 2) end;
      v_left := v_left - v_alloc;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', '3150', 'p', r.id,
        'c', case when v_net > 0 then v_alloc else 0 end, 'd', case when v_net < 0 then v_alloc else 0 end));
    end loop;
    v_e := private.post_journal(v_end, 'توزيع ' || case when v_net > 0 then 'أرباح' else 'خسائر' end || ' سنة ' || p_year || ' على الشركاء', 'year_close', null, v_lines);
    v_ids := v_ids || v_e;
  end if;

  -- 3) close each partner's withdrawals into his current account
  v_lines := '[]';
  for r in
    select l.party_id, sum(l.debit - l.credit) bal
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
    where a.code = '3120' and e.entry_date <= v_end group by l.party_id having sum(l.debit - l.credit) <> 0
  loop
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('a', '3150', 'p', r.party_id, 'd', greatest(r.bal, 0), 'c', greatest(-r.bal, 0)),
      jsonb_build_object('a', '3120', 'p', r.party_id, 'c', greatest(r.bal, 0), 'd', greatest(-r.bal, 0)));
  end loop;
  if jsonb_array_length(v_lines) > 0 then
    v_e := private.post_journal(v_end, 'إقفال مسحوبات الشركاء لسنة ' || p_year, 'year_close', null, v_lines);
    v_ids := v_ids || v_e;
  end if;

  -- 4) opening-balance equity belongs to the partners' capital, by share
  select coalesce(sum(l.credit - l.debit), 0) into v_eq
  from public.journal_lines l join public.journal_entries e on e.id = l.entry_id join public.accounts a on a.id = l.account_id
  where a.code = '3140' and e.entry_date <= v_end;
  if v_eq <> 0 then
    v_lines := jsonb_build_array(jsonb_build_object('a', '3140', 'd', greatest(v_eq, 0), 'c', greatest(-v_eq, 0)));
    v_left := abs(v_eq); v_i := 0;
    for r in select id, share_pct from public.partners where is_active order by created_at, id loop
      v_i := v_i + 1;
      v_alloc := case when v_i = v_n then v_left else round(abs(v_eq) * r.share_pct / 100, 2) end;
      v_left := v_left - v_alloc;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('a', '3110', 'p', r.id,
        'c', case when v_eq > 0 then v_alloc else 0 end, 'd', case when v_eq < 0 then v_alloc else 0 end));
    end loop;
    v_e := private.post_journal(v_end, 'تحويل الأرصدة الافتتاحية إلى رأس مال الشركاء', 'year_close', null, v_lines);
    v_ids := v_ids || v_e;
  end if;

  insert into public.year_closings(year, net_profit, entry_ids) values (p_year, v_net, v_ids);
  update public.settings set locked_until = greatest(coalesce(locked_until, v_end), v_end), updated_at = now();
  return jsonb_build_object('year', p_year, 'net_profit', v_net, 'entries', to_jsonb(v_ids));
end $$;

-- Re-create the remaining callers of post_journal on the business date.
create or replace function public.adjust_stock(p_product uuid, p_new_qty numeric, p_reason text) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_oh numeric; v_ac numeric; v_delta numeric; v_val numeric; v_id uuid := gen_random_uuid();
begin
  perform private.require('stock.adjust');
  perform private.rate_limit('adjust_stock', 60, 60);
  if coalesce(trim(p_reason), '') = '' then raise exception 'سبب التسوية مطلوب'; end if;
  if p_new_qty is null or p_new_qty < 0 then raise exception 'كمية غير صحيحة'; end if;
  select qty_on_hand into v_oh from public.products where id = p_product for update;
  if not found then raise exception 'منتج غير موجود'; end if;
  select avg_cost into v_ac from public.product_costs where product_id = p_product;
  v_delta := p_new_qty - v_oh;
  if v_delta = 0 then return; end if;
  insert into public.stock_movements(product_id, kind, qty, ref_type, ref_id, note) values (p_product, 'adjustment', v_delta, 'adjustment', v_id, p_reason);
  v_val := round(abs(v_delta) * v_ac, 2);
  if v_val = 0 then return; end if;
  perform private.post_journal(private.today(), 'تسوية مخزون: ' || p_reason, 'adjustment', v_id,
    case when v_delta < 0
      then jsonb_build_array(jsonb_build_object('a', '5130', 'd', v_val), jsonb_build_object('a', '1140', 'c', v_val))
      else jsonb_build_array(jsonb_build_object('a', '1140', 'd', v_val), jsonb_build_object('a', '5130', 'c', v_val)) end);
end $$;

create or replace function public.set_opening_stock(p_product uuid, p_qty numeric, p_unit_cost numeric) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
declare v_oh numeric; v_val numeric; v_id uuid := gen_random_uuid();
begin
  perform private.require('stock.adjust');
  perform private.rate_limit('opening_stock', 120, 60);
  if p_qty is null or p_qty <= 0 or p_unit_cost is null or p_unit_cost < 0 then raise exception 'بيانات غير صحيحة'; end if;
  select qty_on_hand into v_oh from public.products where id = p_product for update;
  if not found then raise exception 'منتج غير موجود'; end if;
  if v_oh <> 0 or exists (select 1 from public.stock_movements where product_id = p_product) then
    raise exception 'الرصيد الافتتاحي يُسجَّل مرة واحدة لصنف بلا حركات';
  end if;
  update public.product_costs set avg_cost = p_unit_cost, last_cost = p_unit_cost where product_id = p_product;
  insert into public.stock_movements(product_id, kind, qty, ref_type, ref_id, note) values (p_product, 'adjustment', p_qty, 'opening', v_id, 'رصيد افتتاحي');
  v_val := round(p_qty * p_unit_cost, 2);
  if v_val = 0 then return; end if;
  perform private.post_journal(private.today(), 'رصيد افتتاحي مخزون', 'opening', v_id, jsonb_build_array(
    jsonb_build_object('a', '1140', 'd', v_val), jsonb_build_object('a', '3140', 'c', v_val)));
end $$;

create or replace function public.close_period(p_until date) returns void
language plpgsql security definer set search_path = 'public', 'private' as $$
begin
  perform private.require('accounting.close');
  if p_until >= private.today() then raise exception 'لا يمكن إقفال تاريخ اليوم أو المستقبل'; end if;
  update public.settings set locked_until = greatest(coalesce(locked_until, p_until), p_until), updated_at = now();
end $$;

-- ───────── Grants ─────────
revoke all on function public.create_sale(uuid, jsonb, numeric, numeric, text, text, uuid, date) from public, anon;
revoke all on function public.create_purchase(uuid, jsonb, numeric, text, text, text, uuid, date) from public, anon;
revoke all on function public.record_payment(text, uuid, numeric, text, text, uuid, date) from public, anon;
revoke all on function public.record_partner_txn(uuid, text, numeric, text, text, uuid, date) from public, anon;
revoke all on function public.create_sales_return(uuid, jsonb, numeric, text, text, date, uuid) from public, anon;
revoke all on function public.create_purchase_return(uuid, jsonb, numeric, text, text, date, uuid) from public, anon;
revoke all on function public.cancel_purchase(uuid, text) from public, anon;
revoke all on function public.reverse_payment(uuid, text) from public, anon;
revoke all on function public.reverse_expense(uuid, text) from public, anon;
revoke all on function public.reverse_partner_txn(uuid, text) from public, anon;
revoke all on function public.create_manual_entry(date, text, jsonb, uuid) from public, anon;
revoke all on function public.transfer_funds(text, text, numeric, text, date, uuid) from public, anon;
revoke all on function public.set_opening_balance(text, uuid, numeric, text, uuid) from public, anon;
revoke all on function public.reverse_journal_entry(uuid, text) from public, anon;
revoke all on function public.close_year(int) from public, anon;
grant execute on function
  public.create_sale(uuid, jsonb, numeric, numeric, text, text, uuid, date),
  public.create_purchase(uuid, jsonb, numeric, text, text, text, uuid, date),
  public.record_payment(text, uuid, numeric, text, text, uuid, date),
  public.record_partner_txn(uuid, text, numeric, text, text, uuid, date),
  public.create_sales_return(uuid, jsonb, numeric, text, text, date, uuid),
  public.create_purchase_return(uuid, jsonb, numeric, text, text, date, uuid),
  public.cancel_purchase(uuid, text),
  public.reverse_payment(uuid, text),
  public.reverse_expense(uuid, text),
  public.reverse_partner_txn(uuid, text),
  public.create_manual_entry(date, text, jsonb, uuid),
  public.transfer_funds(text, text, numeric, text, date, uuid),
  public.set_opening_balance(text, uuid, numeric, text, uuid),
  public.reverse_journal_entry(uuid, text),
  public.close_year(int)
to authenticated;
revoke all on function private.today(), private.op_date(date), private.principal_user(), private.is_principal(),
  private.stock_in(uuid, numeric, numeric, text, text, uuid, text), private.stock_out_at_cost(uuid, numeric, numeric, text, uuid, text),
  private.idem_hit(uuid), private.party_required(text) from public, anon;
