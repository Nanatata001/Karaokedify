declare module 'qrcode' {
  export interface QrToDataUrlOptions {
    type?: 'image/png' | 'image/jpeg' | 'image/webp';
    width?: number;
    margin?: number;
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
    color?: { dark?: string; light?: string };
  }

  export function toDataURL(text: string, options?: QrToDataUrlOptions): Promise<string>;
  export function toCanvas(
    canvas: HTMLCanvasElement,
    text: string,
    options?: QrToDataUrlOptions,
  ): Promise<HTMLCanvasElement>;

  const QRCode: {
    toDataURL: typeof toDataURL;
    toCanvas: typeof toCanvas;
  };
  export default QRCode;
}
