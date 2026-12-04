import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowLeftRight, BookOpen, BookText, ChartPie, CloudCog, Handshake, LayoutDashboard, PackagePlus, Receipt,
  ReceiptText, ScanBarcode, Settings, ShieldCheck, Truck, UserCog, Users, Wallet,
} from 'lucide-react';
import type { Permission } from '@/auth/permissions';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { PosPage } from '@/features/sales/PosPage';
import { SalesPage } from '@/features/sales/SalesPage';
import { ProductsPage } from '@/features/products/ProductsPage';
import { StockMovementsPage } from '@/features/inventory/StockMovementsPage';
import { PurchasesPage } from '@/features/purchases/PurchasesPage';
import { PartiesPage } from '@/features/parties/PartiesPage';
import { PaymentsPage } from '@/features/finance/PaymentsPage';
import { ExpensesPage } from '@/features/finance/ExpensesPage';
import { JournalPage } from '@/features/accounting/JournalPage';
import { ReportsPage } from '@/features/reports/ReportsPage';
import { SyncPage } from '@/features/sync/SyncPage';
import { PartnersPage } from '@/features/partners/PartnersPage';
import { UsersPage } from '@/features/users/UsersPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { AuditPage } from '@/features/audit/AuditPage';

export interface AppRoute {
  path: string;
  label: string;
  group: string;
  icon: LucideIcon;
  permission?: Permission;
  /** Shown as a tab in the phone bottom bar. */
  tab?: boolean;
  element: ReactNode;
}

/** Single source of truth: router, sidebar, bottom bar and the "more" sheet are all built from this list. */
export const ROUTES: AppRoute[] = [
  { path: '/', label: 'الرئيسية', group: 'عام', icon: LayoutDashboard, tab: true, element: <DashboardPage /> },
  { path: '/pos', label: 'نقطة البيع', group: 'المبيعات', icon: ScanBarcode, permission: 'sales.create', element: <PosPage /> },
  { path: '/sales', label: 'الفواتير', group: 'المبيعات', icon: ReceiptText, permission: 'sales.view', tab: true, element: <SalesPage /> },
  { path: '/customers', label: 'العملاء', group: 'المبيعات', icon: Users, permission: 'customers.view', element: <PartiesPage table="customers" /> },
  { path: '/products', label: 'الأصناف', group: 'المخزون', icon: BookOpen, permission: 'products.view', tab: true, element: <ProductsPage /> },
  { path: '/stock', label: 'حركة المخزون', group: 'المخزون', icon: ArrowLeftRight, permission: 'stock.view', element: <StockMovementsPage /> },
  { path: '/purchases', label: 'المشتريات', group: 'المخزون', icon: PackagePlus, permission: 'purchases.view', element: <PurchasesPage /> },
  { path: '/suppliers', label: 'الموردون', group: 'المخزون', icon: Truck, permission: 'suppliers.view', element: <PartiesPage table="suppliers" /> },
  { path: '/payments', label: 'القبض والصرف', group: 'المالية', icon: Wallet, permission: 'payments.view', element: <PaymentsPage /> },
  { path: '/expenses', label: 'المصروفات', group: 'المالية', icon: Receipt, permission: 'expenses.view', element: <ExpensesPage /> },
  { path: '/journal', label: 'دفتر اليومية', group: 'المالية', icon: BookText, permission: 'accounting.view', element: <JournalPage /> },
  { path: '/reports', label: 'التقارير', group: 'المالية', icon: ChartPie, permission: 'reports.view', element: <ReportsPage /> },
  { path: '/partners', label: 'الشركاء', group: 'الإدارة', icon: Handshake, permission: 'partners.view', element: <PartnersPage /> },
  { path: '/users', label: 'المستخدمون', group: 'الإدارة', icon: UserCog, permission: 'users.manage', element: <UsersPage /> },
  { path: '/settings', label: 'الإعدادات', group: 'الإدارة', icon: Settings, permission: 'users.manage', element: <SettingsPage /> },
  { path: '/sync', label: 'المزامنة', group: 'الإدارة', icon: CloudCog, element: <SyncPage /> },
  { path: '/audit', label: 'سجل التدقيق', group: 'الإدارة', icon: ShieldCheck, permission: 'audit.view', element: <AuditPage /> },
];
