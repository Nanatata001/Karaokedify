import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export interface QrConnectProps {
  pin: string;
  engineUrl: string | null;
  variant?: 'panel' | 'corner';
}

/** `/remote?engine=…&pin=…` — same-origin engines omit the redundant `engine`. */
export function buildRemoteUrl(origin: string, engineUrl: string | null, pin: string): string {
  const url = new URL('/remote', origin);
  const base = (engineUrl ?? '').replace(/\/+$/, '');
  if (base && base !== origin.replace(/\/+$/, '')) url.searchParams.set('engine', base);
  if (pin) url.searchParams.set('pin', pin);
  return url.toString();
}

export function QrConnect({ pin, engineUrl, variant = 'panel' }: QrConnectProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const remoteUrl = origin ? buildRemoteUrl(origin, engineUrl, pin) : '';

  useEffect(() => {
    if (!remoteUrl) return;
    let cancelled = false;
    QRCode.toDataURL(remoteUrl, {
      width: variant === 'corner' ? 148 : 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#08060f', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [remoteUrl, variant]);

  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(remoteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setFailed(true);
    }
  };

  if (variant === 'corner') {
    return (
      <aside className="qr qr--corner" aria-label="สแกนเพื่อใช้รีโมท">
        {dataUrl ? (
          <img className="qr__image" src={dataUrl} alt="คิวอาร์โค้ดสำหรับรีโมท" width={148} height={148} />
        ) : (
          <span className="qr__placeholder" aria-hidden="true" />
        )}
        <span className="qr__caption">สแกนเพื่อรีโมท</span>
      </aside>
    );
  }

  return (
    <section className="card qr" aria-labelledby="qr-heading">
      <h2 id="qr-heading" className="card__title">
        รีโมทมือถือ
      </h2>
      {dataUrl ? (
        <img className="qr__image" src={dataUrl} alt="คิวอาร์โค้ดเชื่อมต่อรีโมท" width={220} height={220} />
      ) : (
        <p className="notice">{failed ? 'สร้างคิวอาร์โค้ดไม่สำเร็จ' : 'กำลังสร้างคิวอาร์โค้ด…'}</p>
      )}
      <p className="field__hint">สแกนด้วยมือถือเพื่อควบคุมคิวเพลง เสียงร้อง และเนื้อเพลง</p>
      {remoteUrl && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={copy}>
          {copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์รีโมท'}
        </button>
      )}
      {!pin && <p className="notice notice--warn">ยังไม่มีรหัส PIN — รีโมทจะขอรหัสอีกครั้ง</p>}
    </section>
  );
}
