import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { AuthProvider } from '@/auth/AuthProvider';
import { RequireAuth, RequirePermission } from '@/auth/Guards';
import { LoginPage } from '@/auth/LoginPage';
import { ToastProvider } from '@/components/Toast';
import { Layout } from './Layout';
import { ROUTES } from './routes';

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<RequireAuth><Layout /></RequireAuth>}>
                {ROUTES.map((r) => (
                  <Route key={r.path} path={r.path}
                    element={r.permission ? <RequirePermission permission={r.permission}>{r.element}</RequirePermission> : r.element} />
                ))}
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
