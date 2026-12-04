import type { ReactNode } from 'react';
import { EmptyState, Spinner } from './ui';
import { PAGE_SIZE } from '@/lib/api';

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
}

interface Props<T> {
  rows: T[] | undefined;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string;
  emptyText?: string;
  onRowClick?: (row: T) => void;
  page?: number;
  onPage?: (page: number) => void;
}

/** A table on wide screens; each row becomes a labelled card on phones (`data-label`). */
export function DataTable<T>({ rows, columns, rowKey, loading, error, emptyText = 'لا توجد بيانات بعد', onRowClick, page, onPage }: Props<T>) {
  if (error) return <p className="error">{error}</p>;
  if (loading && !rows) return <div className="center pad"><Spinner /></div>;
  if (!rows?.length && !page) return <EmptyState title={emptyText} />;

  return (
    <>
      <div className="table-wrap">
        <table className="table responsive">
          <thead>
            <tr>{columns.map((c, i) => <th key={c.header || i} className={c.className}>{c.header}</th>)}</tr>
          </thead>
          <tbody>
            {rows?.map((row) => (
              <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} className={onRowClick ? 'clickable' : ''}>
                {columns.map((c, i) => <td key={c.header || i} data-label={c.header} className={c.className}>{c.cell(row)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {onPage && page !== undefined && (
        <div className="pager">
          <button className="btn btn-ghost" disabled={page === 0 || loading} onClick={() => onPage(page - 1)}>السابق</button>
          <span className="muted small">صفحة {page + 1}</span>
          <button className="btn btn-ghost" disabled={(rows?.length ?? 0) < PAGE_SIZE || loading} onClick={() => onPage(page + 1)}>التالي</button>
        </div>
      )}
    </>
  );
}
