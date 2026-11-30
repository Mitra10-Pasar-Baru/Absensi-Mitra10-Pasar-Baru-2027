import { useEffect, useRef, useState } from 'preact/hooks';
import QrScanner from 'qr-scanner';

/**
 * Kamera pemindai QR.
 * camera: 'user' (kamera depan, untuk tablet di pintu) | 'environment' (kamera belakang, untuk HP atasan)
 * onScan(text, videoEl) dipanggil saat QR terbaca.
 */
export default function Scanner({ camera = 'environment', onScan, paused = false, hint, height = 300 }) {
  const video = useRef();
  const scanner = useRef();
  const cb = useRef(onScan);
  cb.current = onScan;
  const [err, setErr] = useState(null);

  useEffect(() => {
    let stopped = false;
    const s = new QrScanner(video.current, (res) => cb.current && cb.current(res.data, video.current), {
      preferredCamera: camera,
      maxScansPerSecond: 6,
      highlightScanRegion: false,
      returnDetailedScanResult: true,
    });
    scanner.current = s;
    s.start().catch((e) => {
      if (stopped) return;
      setErr(/NotAllowed|Permission/i.test(String(e))
        ? 'Izin kamera ditolak. Buka pengaturan browser dan izinkan kamera untuk situs ini.'
        : 'Kamera tidak bisa dibuka. Pastikan perangkat punya kamera dan halaman dibuka lewat https.');
    });
    return () => { stopped = true; s.stop(); s.destroy(); };
  }, [camera]);

  useEffect(() => {
    const s = scanner.current; if (!s) return;
    if (paused) s.pause(); else s.start().catch(() => {});
  }, [paused]);

  return (
    <div class="scanner" style={{ height }}>
      <video ref={video} muted playsInline class={camera === 'user' ? 'mirror' : ''} />
      <div class="frame"><div class="laser" /></div>
      <div class="hint">{err || hint}</div>
    </div>
  );
}

// Ambil foto kecil dari video kamera (dipakai tablet sebagai bukti siapa yang scan).
export function snapshot(videoEl, width = 240) {
  try {
    if (!videoEl || !videoEl.videoWidth) return null;
    const c = document.createElement('canvas');
    c.width = width;
    c.height = Math.round((videoEl.videoHeight / videoEl.videoWidth) * width);
    c.getContext('2d').drawImage(videoEl, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.6);
  } catch { return null; }
}
