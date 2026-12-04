import { ScanLine } from 'lucide-react';

/** Camera button shown next to search/barcode inputs. */
export const ScanButton = ({ onClick, label = 'مسح بالكاميرا' }: { onClick: () => void; label?: string }) => (
  <button type="button" className="icon-btn scan-btn" onClick={onClick} aria-label={label} title={label}><ScanLine /></button>
);
