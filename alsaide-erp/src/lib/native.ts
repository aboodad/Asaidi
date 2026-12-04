import { Capacitor, registerPlugin } from '@capacitor/core';

/** True inside the Android app (Capacitor), false in the browser. */
export const isNative = () => Capacitor.isNativePlatform();

interface PrinterPlugin { print(opts: { name: string }): Promise<void> }
/** Native Android print dialog for the current page (offers "Save as PDF"). See mobile/android/java/PrintPlugin.java. */
const Printer = registerPlugin<PrinterPlugin>('Printer');

export async function nativePrint(name: string) {
  await Printer.print({ name });
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Saves a file to the app cache and opens the Android share sheet (save to Files, WhatsApp, Drive…). */
export async function nativeSaveFile(fileName: string, bytes: Uint8Array, mime: string) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const safe = fileName.replace(/[\\/:*?"<>|]/g, '-');
  const res = await Filesystem.writeFile({ path: safe, data: toBase64(bytes), directory: Directory.Cache, recursive: true });
  await Share.share({ title: safe, url: res.uri, dialogTitle: 'حفظ أو مشاركة الملف' });
  void mime;
}

/** Android back button: go back inside the app, exit from the home screen. */
export async function initNativeShell() {
  if (!isNative()) return;
  const { App } = await import('@capacitor/app');
  App.addListener('backButton', ({ canGoBack }) => {
    const modalClose = document.querySelector<HTMLButtonElement>('.modal-header .icon-btn');
    if (modalClose) { modalClose.click(); return; }
    if (canGoBack && window.location.pathname !== '/') window.history.back();
    else void App.exitApp();
  });
}
