import { useQuery } from '@tanstack/react-query';
import { fmtDateTime, fmtMoney, methodLabel } from '@/lib/format';
import { useSettings } from '@/features/settings/api';
import { getSale } from './api';

/** Hidden on screen, shown only when printing (thermal 80mm friendly). */
export function Receipt({ saleId }: { saleId: string }) {
  const settings = useSettings();
  const { data } = useQuery({ queryKey: ['sales', saleId], queryFn: () => getSale(saleId) });
  if (!data) return null;
  const { invoice, items } = data;
  return (
    <div className="receipt">
      <h2>{settings.data?.company_name ?? 'المكتبة'}</h2>
      <p>فاتورة {invoice.invoice_no}<br />{fmtDateTime(invoice.created_at)}</p>
      <table>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}><td>{i.products?.name}</td><td>{i.qty}×{fmtMoney(i.unit_price)}</td><td>{fmtMoney(i.line_total)}</td></tr>
          ))}
        </tbody>
      </table>
      <p>المجموع: {fmtMoney(invoice.subtotal)}<br />الخصم: {fmtMoney(invoice.discount)}<br />
        <strong>الصافي: {fmtMoney(invoice.total)} {settings.data?.currency_code}</strong><br />
        المدفوع ({methodLabel(invoice.payment_method)}): {fmtMoney(invoice.paid)}</p>
      <p>شكرًا لزيارتكم</p>
    </div>
  );
}
