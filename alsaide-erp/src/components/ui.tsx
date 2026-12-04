import { useEffect, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { X } from 'lucide-react';
import { fmtMoney } from '@/lib/format';

type ButtonVariant = 'primary' | 'ghost' | 'danger' | 'accent';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  busy?: boolean;
  icon?: ReactNode;
}

/** Disabled while `busy`: one click = one request. */
export function Button({ variant = 'primary', busy, disabled, className = '', icon, children, ...rest }: ButtonProps) {
  return (
    <button {...rest} disabled={disabled || busy} aria-busy={busy} className={`btn btn-${variant} ${className}`}>
      {busy ? <Spinner small /> : icon}
      {children}
    </button>
  );
}

export const Input = (props: ComponentProps<'input'>) => <input {...props} className={`input ${props.className ?? ''}`} />;
export const Textarea = (props: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...props} className="input" />;

export function Select({ options, placeholder, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & {
  options: ReadonlyArray<{ value: string; label: string }>;
  placeholder?: string;
}) {
  return (
    <select {...rest} className="input">
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export const Card = ({ children, className = '', id }: { children: ReactNode; className?: string; id?: string }) => (
  <section id={id} className={`card ${className}`}>{children}</section>
);

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      <div className="page-actions">{actions}</div>
    </header>
  );
}

/** Centered dialog on desktop, bottom sheet on phones (CSS decides the layout). */
export function Modal({ title, open, onClose, children, wide }: {
  title: string; open: boolean; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="modal-backdrop fade-in" onMouseDown={onClose}>
      <div className={`modal ${wide ? 'modal-wide' : ''} rise-in`} role="dialog" aria-modal="true" aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}>
        <span className="sheet-grip" aria-hidden />
        <header className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="إغلاق"><X /></button>
        </header>
        {children}
      </div>
    </div>
  );
}

export const Badge = ({ tone = 'neutral', children }: { tone?: 'neutral' | 'good' | 'bad' | 'warn'; children: ReactNode }) => (
  <span className={`badge badge-${tone}`}>{children}</span>
);

export const Spinner = ({ small }: { small?: boolean }) => <span className={`spinner ${small ? 'spinner-sm' : ''}`} aria-label="جارٍ التحميل" />;

export const EmptyState = ({ title, text }: { title: string; text?: string }) => (
  <div className="empty">
    <strong>{title}</strong>
    {text && <p className="muted">{text}</p>}
  </div>
);

export const Money = ({ value, strong }: { value: number | string | null | undefined; strong?: boolean }) => (
  <span className={`money ${strong ? 'strong' : ''}`}>{fmtMoney(value)}</span>
);

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="kpi">
      <span className="kpi-top">{label}</span>
      <span className={`kpi-value ${tone === 'bad' ? 'neg' : tone === 'good' ? 'pos' : ''}`}>{value}</span>
    </div>
  );
}

export function SearchInput(props: ComponentProps<'input'>) {
  return (
    <div className="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <Input type="search" {...props} />
    </div>
  );
}

export const FormActions = ({ children }: { children: ReactNode }) => <div className="form-actions">{children}</div>;
export const Grid = ({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 | 4 }) => <div className={`grid grid-${cols}`}>{children}</div>;

/** A destructive action that needs a written reason and a confirmation (cancel, reverse). */
export function ReasonAction({ label, onConfirm, busy }: { label: string; onConfirm: (reason: string) => void; busy?: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <div className="row" style={{ alignItems: 'flex-end', marginTop: 12 }}>
      <div style={{ flex: 1, minWidth: 200 }}>
        <Field label={`سبب ${label}`}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
      </div>
      <div className="field">
        <Button variant="danger" busy={busy} disabled={!reason.trim()}
          onClick={() => window.confirm(`${label}؟ سيُسجَّل قيد عكسي بتاريخ اليوم ولا يمكن التراجع.`) && onConfirm(reason.trim())}>{label}</Button>
      </div>
    </div>
  );
}
