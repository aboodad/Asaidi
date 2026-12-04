import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CloudOff, LayoutGrid, LogOut, Moon, RefreshCw, ScanBarcode, Sun, Wifi } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { ROLE_LABELS } from '@/auth/permissions';
import { Modal } from '@/components/ui';
import { useTheme } from '@/lib/theme';
import { useOnline } from '@/lib/offline/network';
import { useOutbox } from '@/lib/offline/outbox';
import { prefetchForOffline } from '@/lib/offline/prefetch';
import { ROUTES } from './routes';

/** Connection and sync state; opens the sync page. */
function NetStatus() {
  const online = useOnline();
  const box = useOutbox();
  const waiting = box.pending + box.failed;
  if (!online) return <Link to="/sync" className="net net-off"><CloudOff />دون اتصال{waiting ? ` · ${waiting} بانتظار الإرسال` : ''}</Link>;
  if (box.syncing) return <Link to="/sync" className="net net-pending"><RefreshCw />جارٍ المزامنة</Link>;
  if (waiting) return <Link to="/sync" className="net net-pending"><RefreshCw />{waiting} بانتظار الإرسال</Link>;
  return <Link to="/sync" className="net net-on" aria-label="متصل"><Wifi />متصل</Link>;
}

function ThemeButton() {
  const [theme, toggle] = useTheme();
  return (
    <button className="icon-btn" onClick={toggle} aria-label={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}>
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  );
}

function PageOutlet() {
  const location = useLocation();
  const outlet = useOutlet();
  return <div key={location.pathname} className="fade-in">{outlet}</div>;
}

export function Layout() {
  const { profile, can, signOut, session } = useAuth();
  const qc = useQueryClient();
  const online = useOnline();
  useEffect(() => {
    if (online && session) prefetchForOffline(qc, can);
  }, [online, session, qc, can]);
  const [moreOpen, setMoreOpen] = useState(false);
  const location = useLocation();
  const visible = ROUTES.filter((r) => !r.permission || can(r.permission));
  const groups = [...new Set(visible.map((r) => r.group))];
  const current = visible.find((r) => r.path === location.pathname)?.label ?? '';
  const tabs = visible.filter((r) => r.tab);
  const canSell = can('sales.create');
  const initial = profile?.full_name?.trim().charAt(0) ?? '؟';

  return (
    <div className="shell">
      <aside className="sidebar no-print">
        <div className="brand">
          <img src="/logo.svg" alt="" />
          <div><b>مكتبة السعيد</b><span>المحاسبة والمخازن</span></div>
        </div>
        <nav aria-label="القائمة الرئيسية">
          {groups.map((g) => (
            <div key={g} className="nav-group">
              <span className="nav-group-title">{g}</span>
              {visible.filter((r) => r.group === g).map((r) => (
                <NavLink key={r.path} to={r.path} end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  <r.icon aria-hidden />{r.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <NetStatus />
        <div className="side-foot">
          <span className="avatar" aria-hidden>{initial}</span>
          <div className="who"><b>{profile?.full_name}</b><span>{ROLE_LABELS[profile?.role_key ?? ''] ?? ''}</span></div>
          <ThemeButton />
          <button className="icon-btn" onClick={signOut} aria-label="تسجيل الخروج"><LogOut /></button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar no-print">
          <img src="/logo.svg" alt="" />
          <span className="topbar-title">{current}</span>
          <NetStatus />
          <ThemeButton />
        </header>
        <main className="content">{!online && <p className="offline-banner no-print">تعمل الآن دون اتصال: تُعرض آخر بيانات محفوظة، والعمليات الجديدة تُحفظ على الجهاز وتُرسل عند عودة الإنترنت.</p>}<PageOutlet /></main>
      </div>

      <nav className="bottom-nav no-print" aria-label="التنقل السريع">
        {tabs.slice(0, 2).map((r) => (
          <NavLink key={r.path} to={r.path} end className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
            <r.icon aria-hidden />{r.label}
          </NavLink>
        ))}
        {canSell ? (
          <NavLink to="/pos" className="tab tab-fab" aria-label="نقطة البيع">
            <span className="fab"><ScanBarcode /></span>
          </NavLink>
        ) : <span />}
        {tabs.slice(2, 3).map((r) => (
          <NavLink key={r.path} to={r.path} end className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
            <r.icon aria-hidden />{r.label}
          </NavLink>
        ))}
        {tabs.length < 3 && <span />}
        <button className="tab" onClick={() => setMoreOpen(true)}><LayoutGrid aria-hidden />المزيد</button>
      </nav>

      <div className="more-sheet">
        <Modal title="كل الأقسام" open={moreOpen} onClose={() => setMoreOpen(false)}>
          <div className="more-grid">
            {visible.map((r) => (
              <NavLink key={r.path} to={r.path} end className="more-item" onClick={() => setMoreOpen(false)}>
                <r.icon aria-hidden />{r.label}
              </NavLink>
            ))}
          </div>
          <button className="btn btn-ghost w-full" style={{ marginTop: 14 }} onClick={signOut}><LogOut />تسجيل الخروج ({profile?.full_name})</button>
        </Modal>
      </div>
    </div>
  );
}
