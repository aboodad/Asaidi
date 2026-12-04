import { useEffect, useState, type FormEvent } from 'react';
import { Button, Card, Field, FormActions, Input, PageHeader } from '@/components/ui';
import { Can } from '@/auth/Guards';
import { fmtDate } from '@/lib/format';
import { useAction } from '@/lib/useAction';
import { closePeriod, saveSettings, useSettings, type SettingsInput } from './api';

export function SettingsPage() {
  const settings = useSettings();
  const [form, setForm] = useState<SettingsInput>({ company_name: '', currency_code: 'YER', max_discount_pct: 5 });
  const [until, setUntil] = useState('');

  useEffect(() => {
    if (settings.data) {
      const { company_name, currency_code, max_discount_pct } = settings.data;
      setForm({ company_name, currency_code, max_discount_pct });
    }
  }, [settings.data]);

  const save = useAction(saveSettings, { success: 'حُفظت الإعدادات', invalidate: ['settings'] });
  const close = useAction(closePeriod, { success: 'أُقفلت الفترة', invalidate: ['settings'] });

  const submit = (e: FormEvent) => { e.preventDefault(); save.run({ ...form, company_name: form.company_name.trim() }); };

  return (
    <>
      <PageHeader title="الإعدادات" />
      <Card>
        <form onSubmit={submit}>
          <Field label="اسم المنشأة"><Input value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} maxLength={120} required /></Field>
          <Field label="رمز العملة"><Input value={form.currency_code} onChange={(e) => setForm({ ...form, currency_code: e.target.value.toUpperCase() })} maxLength={3} dir="ltr" required /></Field>
          <Field label="أقصى خصم للكاشير بدون صلاحية (%)">
            <Input type="number" min={0} max={100} value={form.max_discount_pct} onChange={(e) => setForm({ ...form, max_discount_pct: Number(e.target.value) })} />
          </Field>
          <FormActions><Button type="submit" busy={save.busy}>حفظ</Button></FormActions>
        </form>
      </Card>
      <Can permission="accounting.close">
        <Card>
          <h2>إقفال الفترات المحاسبية</h2>
          <p className="muted">مقفلة حتى: <strong>{fmtDate(settings.data?.locked_until)}</strong>. لا يُقبل أي قيد بتاريخ داخل فترة مقفلة، والإقفال لا يُلغى.</p>
          <div className="row">
            <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            <Button variant="danger" busy={close.busy} disabled={!until}
              onClick={() => window.confirm(`إقفال كل الفترات حتى ${until}؟ لا يمكن التراجع.`) && close.run(until)}>إقفال</Button>
          </div>
        </Card>
      </Can>
    </>
  );
}
