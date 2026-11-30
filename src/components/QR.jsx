import { useEffect, useRef } from 'preact/hooks';
import QRCode from 'qrcode';

export default function QR({ value, size = 220, margin = 2 }) {
  const ref = useRef();
  useEffect(() => {
    if (ref.current && value) QRCode.toCanvas(ref.current, value, { width: size, margin, errorCorrectionLevel: 'M' });
  }, [value, size]);
  return <div class="qrbox"><canvas ref={ref} width={size} height={size} aria-label="Kode QR" /></div>;
}
