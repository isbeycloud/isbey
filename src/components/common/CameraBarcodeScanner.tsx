import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';

/**
 * Kameralı barkod okuma (2026-12-31).
 * Tercih sırası: BarcodeDetector API (varsa) → destek yoksa açık hata.
 * Klavye kaması (wedge) davranışı korunur; bu bileşen yalnız kamera yolunu ekler.
 * Kamera akışı bileşen kapanınca/çözülmede durdurulur (track.stop).
 */
declare global {
  interface BarcodeDetector {
    detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
  }
  interface BarcodeDetectorConstructor {
    new (options?: { formats: string[] }): BarcodeDetector;
    getSupportedFormats?: () => Promise<string[]>;
  }
  interface Window {
    BarcodeDetector?: BarcodeDetectorConstructor;
  }
}

export function CameraBarcodeScanner({ open, onClose, onDetected }: {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const detectedRef = useRef(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    detectedRef.current = false;
    setError('');
    setReady(false);
    const stop = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    };
    (async () => {
      try {
        if (!window.BarcodeDetector) {
          if (!cancelled) setError('Bu tarayıcı kameralı barkod okumayı desteklemiyor. Klavye barkod okuyucuyu kullanabilirsiniz.');
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          if (!cancelled) setError('Kamera erişimi bu cihazda kullanılamıyor.');
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        if (cancelled) return;
        setReady(true);
        const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code', 'itf', 'codabar'];
        const detector = new window.BarcodeDetector({ formats });
        const tick = async () => {
          if (cancelled || detectedRef.current) return;
          try {
            const codes = await detector.detect(video);
            const raw = codes?.[0]?.rawValue?.trim();
            if (raw) {
              detectedRef.current = true;
              onDetected(raw);
              return;
            }
          } catch {
            // Kare henüz çözümlenemedi; sonraki karede denenir.
          }
          rafRef.current = requestAnimationFrame(() => { void tick(); });
        };
        rafRef.current = requestAnimationFrame(() => { void tick(); });
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error && reason.name === 'NotAllowedError'
            ? 'Kamera izni verilmedi. Tarayıcı ayarlarından kamera iznini açabilirsiniz.'
            : 'Kamera açılamadı. Klavye barkod okuyucuyu kullanabilirsiniz.');
        }
      }
    })();
    return () => { cancelled = true; stop(); };
    // onDetected kimliği çağıranda sabitlenir; döngü yalnız açıkken kurulur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return <Modal isOpen={open} onClose={onClose} title="Kameradan Barkod Okut" size="medium"
    footer={<button type="button" className="btn btn-secondary" onClick={onClose}>Vazgeç</button>}>
    {error ? <p role="alert">{error}</p> : <>
      <video ref={videoRef} playsInline muted style={{ width: '100%', borderRadius: '8px', background: '#000', minHeight: '220px' }} />
      <p role="status">{ready ? 'Barkodu kameraya tutun…' : 'Kamera açılıyor…'}</p>
    </>}
  </Modal>;
}
