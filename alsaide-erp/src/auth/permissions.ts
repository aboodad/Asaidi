export type Permission =
  | 'products.view' | 'products.manage' | 'cost.view'
  | 'stock.view' | 'stock.adjust'
  | 'customers.view' | 'customers.manage'
  | 'suppliers.view' | 'suppliers.manage'
  | 'purchases.view' | 'purchases.create' | 'purchases.cancel'
  | 'sales.view' | 'sales.create' | 'sales.cancel' | 'sales.discount'
  | 'payments.view' | 'payments.create'
  | 'expenses.view' | 'expenses.create'
  | 'accounting.view' | 'accounting.close' | 'accounting.journal'
  | 'reports.view'
  | 'partners.view' | 'partners.manage'
  | 'users.manage' | 'audit.view'
  | 'system.manage';

export const ROLE_LABELS: Record<string, string> = {
  sysadmin: 'مدير النظام (شركة التطوير)',
  partner: 'شريك',
  accountant: 'محاسب',
  storekeeper: 'أمين مخزن',
  cashier: 'كاشير',
  auditor: 'مراجع',
};
