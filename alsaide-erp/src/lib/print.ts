import { isNative, nativePrint } from './native';

/** Prints only the thermal receipt (80mm), not the page behind it. */
export function printReceipt() {
  document.body.classList.add('print-receipt');
  const done = () => { document.body.classList.remove('print-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  if (isNative()) { nativePrint('إيصال').finally(() => setTimeout(done, 4000)); return; }
  window.print();
  setTimeout(done, 1500);
}

/** Prints the current page as an A4 report (the browser offers "Save as PDF"). */
export function printReport(title: string) {
  const prev = document.title;
  document.title = title;
  document.body.classList.remove('print-receipt');
  if (isNative()) { void nativePrint(title).finally(() => setTimeout(() => { document.title = prev; }, 500)); return; }
  window.print();
  setTimeout(() => { document.title = prev; }, 500);
}
