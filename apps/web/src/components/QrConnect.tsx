import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { IconCheck, IconCopy } from './Icons';

export interface QrConnectProps {
  pin: string;
  engineUrl: string | null;
  variant?: 'panel' | 'corner' | 'hero';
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
      width: variant === 'corner' ? 128 : 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#121210', light: '#f8f6f2' },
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
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setFailed(true);
    }
  };

  if (variant === 'corner') {
    return (
      <aside className="qr qr--corner" aria-label="สแกนเพื่อใช้รีโมท">
        <div className="qr__frame">
          {dataUrl ? (
            <img className="qr__image" src={dataUrl} alt="คิวอาร์โค้ดสำหรับรีโมท" width={96} height={96} />
          ) : (
            <span className="qr__image" aria-hidden="true" />
          )}
        </div>
        <span className="qr__caption">รีโมทมือถือ</span>
      </aside>
    );
  }

  return (
    <div className="qr">
      {dataUrl ? (
        <div className="qr__frame">
          <img className="qr__image" src={dataUrl} alt="คิวอาร์โค้ดเชื่อมต่อรีโมท" width={200} height={200} />
        </div>
      ) : (
        <p className="inline-note">{failed ? 'สร้างคิวอาร์โค้ดไม่สำเร็จ' : 'กำลังสร้างคิวอาร์โค้ด…'}</p>
      )}
      {pin && (
        <div>
          <p className="field__hint">รหัสห้อง (PIN)</p>
          <p className="qr__pin">{pin}</p>
        </div>
      )}
      <p className="field__hint">สแกนด้วยมือถือเพื่อค้นหาเพลง จัดคิว ปรับคีย์ และเลื่อนเนื้อเพลง</p>
      {remoteUrl && (
        <button type="button" className="btn btn--outline btn--sm" onClick={copy}>
          {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
          {copied ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์รีโมท'}
        </button>
      )}
    </div>
  );
}
