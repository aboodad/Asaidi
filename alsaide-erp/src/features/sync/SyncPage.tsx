import { useEffect, useState } from 'react';
import { Badge, Button, Card, EmptyState, PageHeader } from '@/components/ui';
import { fmtDateTime } from '@/lib/format';
import { useOnline } from '@/lib/offline/network';
import { listOutbox, removeOutboxItem, retryOutboxItem, syncNow, useOutbox } from '@/lib/offline/outbox';
import type { OutboxItem } from '@/lib/offline/idb';

/** Operations recorded on this device that have not reached the server yet. */
export function SyncPage() {
  const online = useOnline();
  const box = useOutbox();
  const [items, setItems] = useState<OutboxItem[]>([]);

  useEffect(() => { listOutbox().then(setItems); }, [box]);

  return (
    <>
      <PageHeader title="المزامنة والعمل دون اتصال" actions={
        <Button disabled={!online || box.syncing || !box.pending} busy={box.syncing} onClick={() => void syncNow()}>مزامنة الآن</Button>
      } />
      <Card>
        <dl className="totals">
          <dt>الاتصال</dt><dd>{online ? <Badge tone="good">متصل</Badge> : <Badge tone="warn">غير متصل</Badge>}</dd>
          <dt>عمليات بانتظار الإرسال</dt><dd>{box.pending}</dd>
          <dt>عمليات رفضها الخادم</dt><dd>{box.failed ? <Badge tone="bad">{box.failed}</Badge> : 0}</dd>
          <dt>آخر مزامنة</dt><dd>{fmtDateTime(box.lastSync)}</dd>
        </dl>
        {box.needsLogin && <p className="error">انتهت الجلسة: سجّل الخروج ثم الدخول مجددًا (مع اتصال) لإرسال العمليات المحفوظة.</p>}
        <p className="muted small">
          دون اتصال يمكنك: البيع من نقطة البيع، فواتير الشراء، سندات القبض والصرف، المصروفات، حركات الشركاء، المرتجعات، القيود اليدوية والتحويل بين الصندوق والبنك.
          تُحفظ على هذا الجهاز بتاريخ يومها وتُرسل بالترتيب عند عودة الإنترنت، ولا تتكرر حتى لو أُرسلت مرتين.
          الإلغاءات وتعديل الأصناف والمستخدمين والإقفال تحتاج اتصالًا. الخادم يراجع كل عملية عند وصولها (الكميات، الأرصدة)، وما يرفضه يظهر هنا لتصحيحه.
        </p>
      </Card>
      <Card>
        <h2>العمليات المحفوظة على هذا الجهاز</h2>
        {!items.length ? <EmptyState title="لا توجد عمليات معلّقة" /> : (
          <table className="table compact">
            <thead><tr><th>الوقت</th><th>العملية</th><th>الحالة</th><th /></tr></thead>
            <tbody>{items.map((i) => (
              <tr key={i.id}>
                <td>{fmtDateTime(i.createdAt)}</td>
                <td>{i.label}</td>
                <td>{i.status === 'pending' ? <Badge tone="warn">بانتظار الإرسال</Badge> : <><Badge tone="bad">مرفوضة</Badge> <span className="small">{i.error}</span></>}</td>
                <td className="row">
                  {i.status === 'failed' && <Button variant="ghost" onClick={() => void retryOutboxItem(i.id)}>إعادة المحاولة</Button>}
                  <Button variant="danger" onClick={() => window.confirm('حذف هذه العملية من الجهاز؟ لن تُسجَّل في النظام.') && void removeOutboxItem(i.id)}>حذف</Button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
