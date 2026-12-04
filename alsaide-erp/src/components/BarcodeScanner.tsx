import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Called for each code read. Return a short label to show (e.g. the product name) or null if not found. */
  onDetected: (code: string) => string | null | void;
  /** Keep scanning after a read (point of sale); otherwise close after the first code. */
  continuous?: boolean;
  title?: string;
}

interface Detector { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> }
type DetectorCtor = new (opts?: { formats?: string[] }) => Detector;

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code'];

/** Back-camera barcode scanner: the browser's BarcodeDetector when present, otherwise ZXing (loaded on demand). */
export function BarcodeScanner({ open, onClose, onDetected, continuous, title = 'مسح الباركود' }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [last, setLast] = useState<{ code: string; label: string | null } | null>(null);
  const cb = useRef(onDetected);
  cb.current = onDetected;

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let zxingStop: (() => void) | null = null;
    let lastCode = '';
    let lastAt = 0;
    setError('');
    setLast(null);

    const handle = (code: string) => {
      const now = Date.now();
      if (code === lastCode && now - lastAt < 2500) return; // same label still in front of the camera
      lastCode = code;
      lastAt = now;
      try { navigator.vibrate?.(60); } catch { /* not supported */ }
      const label = cb.current(code);
      setLast({ code, label: label ?? null });
      if (!continuous) onClose();
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError('الكاميرا غير متاحة في هذا المتصفح'); return; }
      const Native = (window as unknown as { BarcodeDetector?: DetectorCtor & { getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
      try {
        if (Native) {
          const supported = (await Native.getSupportedFormats?.()) ?? FORMATS;
          const detector = new Native({ formats: FORMATS.filter((f) => supported.includes(f)) });
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
          if (stopped) return;
          const video = videoRef.current!;
          video.srcObject = stream;
          await video.play();
          const tick = async () => {
            if (stopped) return;
            try {
              const codes = await detector.detect(video);
              if (codes[0]?.rawValue) handle(codes[0].rawValue);
            } catch { /* frame not ready */ }
            if (!stopped) setTimeout(tick, 180);
          };
          void tick();
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          if (stopped) return;
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromConstraints(
            { video: { facingMode: { ideal: 'environment' } }, audio: false },
            videoRef.current!,
            (result) => { if (result) handle(result.getText()); },
          );
          zxingStop = () => controls.stop();
          if (stopped) zxingStop();
        }
      } catch (e) {
        const name = (e as { name?: string }).name;
        setError(name === 'NotAllowedError' ? 'لم يُسمح باستخدام الكاميرا. فعّل إذن الكاميرا للتطبيق ثم حاول مجددًا.' : 'تعذر تشغيل الكاميرا');
      }
    })();

    return () => {
      stopped = true;
      zxingStop?.();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, continuous, onClose]);

  if (!open) return null;
  return (
    <div className="scanner fade-in" role="dialog" aria-modal="true" aria-label={title}>
      <video ref={videoRef} playsInline muted />
      <div className="scanner-frame" aria-hidden />
      <header className="scanner-top">
        <strong>{title}</strong>
        <button className="icon-btn" onClick={onClose} aria-label="إغلاق"><X /></button>
      </header>
      <footer className="scanner-bottom">
        {error ? <p className="error">{error}</p>
          : last ? <p className={last.label ? 'scan-ok' : 'scan-miss'}>{last.label ? `✓ ${last.label}` : `غير موجود: ${last.code}`}</p>
          : <p>وجّه الكاميرا الخلفية نحو الباركود</p>}
        {continuous && <button className="btn btn-primary w-full" onClick={onClose}>تم</button>}
      </footer>
    </div>
  );
}
