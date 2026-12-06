import { useEffect, useRef } from 'preact/hooks';
import QRCode from 'qrcode';

export default function QR({ value, size = 220, margin = 2, bare = false }) {
  const ref = useRef();
  useEffect(() => {
    if (ref.current && value) QRCode.toCanvas(ref.current, value, { width: size, margin, errorCorrectionLevel: 'M' });
  }, [value, size]);
  return (
    <div class={bare ? 'inline-block' : 'inline-block rounded-box border border-base-300 bg-white p-2'}>
      <canvas ref={ref} width={size} height={size} class="block h-auto max-w-full" aria-label="Kode QR" />
    </div>
  );
}
