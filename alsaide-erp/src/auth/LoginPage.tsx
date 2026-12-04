import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { useAuth } from './AuthProvider';
import { toMessage } from '@/lib/errors';
import { Button, Field, Input } from '@/components/ui';

export function LoginPage() {
  const { session, offline, signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (session || offline) return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await signIn(username, password);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <section className="login-art" aria-hidden>
        <div className="brand-lg">
          <img src="/logo.svg" alt="" />
          <div><b>مكتبة السعيد</b><div className="small" style={{ opacity: 0.7 }}>المحاسبة والمخازن</div></div>
        </div>
        <h2>كل كتاب على الرف له قيده في الدفتر.</h2>
      </section>
      <div className="login-form-wrap">
        <form className="login-card fade-in" onSubmit={submit}>
          <img src="/logo.svg" alt="" className="login-logo-sm" />
          <h1>تسجيل الدخول</h1>
          <p className="muted">أدخل اسم المستخدم وكلمة المرور التي أعطاك إياها أحد الشريكين.</p>
          <Field label="اسم المستخدم">
            <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" dir="ltr" maxLength={32} required autoCapitalize="none" />
          </Field>
          <Field label="كلمة المرور">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" dir="ltr" maxLength={72} required />
          </Field>
          {!navigator.onLine && <p className="muted small">أنت غير متصل. الدخول لأول مرة يحتاج إنترنت؛ بعده يعمل النظام دون اتصال.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <Button type="submit" busy={busy} className="w-full big" icon={<LogIn />}>دخول</Button>
        </form>
      </div>
    </div>
  );
}
